import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { TaskMeta } from "vitest";
import { aiBlockedMessage, getAIConfig } from "../lib/openai";
import { hfDatasetUrl, type HfSplitRef } from "./hf-dataset";
import { wilsonInterval } from "./metrics";

// 평가 결과를 vitest 작업 메타데이터에 실어 보낸다.
// scripts/test-metrics/vitest-reporter.mjs 가 이를 읽어 docs/test-metrics 에 업데이트별로 기록한다.

const SRC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export interface AiEvalRecord {
  /** 기능 이름 (scripts/test-metrics/features.mjs 의 기능 이름과 맞춘다) */
  feature: string;
  /** 평가 항목 이름 */
  title: string;
  dataset: string;
  datasetUrl: string;
  split: string;
  /** 대표 점수의 이름 (예: "문자 정확도 (1-CER)") */
  scoreLabel: string;
  /** 대표 점수 0~100, 높을수록 좋음 */
  score: number;
  /** 대표 점수의 95% 신뢰구간 (부트스트랩, 0~100). 표본이 부족하면 null */
  ci: [number, number] | null;
  /** 평가한 표본 수 */
  samples: number;
  /** AI 호출이 오류 없이 결과를 낸 표본 수 → 호출 성공률(신뢰성) */
  succeeded: number;
  /** 호출 성공률의 95% 신뢰구간 (윌슨, 0~100) */
  successCi: [number, number] | null;
  model: string;
  /** AI 서버 주소의 호스트 (키 등 비밀값은 남기지 않는다) */
  endpoint: string;
  /** 평가 대상 코드(프롬프트 포함) 파일 내용의 해시 */
  sourcesHash: string;
  /**
   * 평가 설정 지문 = 모델 + 서버 + 평가 대상 코드 + 데이터·표본.
   * 같으면 점수 차이는 AI 응답의 흔들림이고, 다르면 설정 변경의 영향이다.
   */
  configHash: string;
  /**
   * 점수를 믿을 수 있는 회차인지. AI 서버 차단으로 중단됐거나 호출 성공률이 기준(EVAL_MIN_SUCCESS, 기본 90%)보다
   * 낮으면 false — 일부 표본만으로 낸 점수라 품질이 아니라 장애를 재게 되므로 반복 통계·추이에서 뺀다.
   */
  valid: boolean;
  invalidReason?: string;
  /** 세부 지표 (CER, 상관계수, 평균 응답 시간 등) */
  details: Record<string, number | string>;
}

declare module "vitest" {
  interface TaskMeta {
    aiEval?: AiEvalRecord;
  }
}

const sha = (text: string) => createHash("sha1").update(text).digest("hex").slice(0, 10);

/** 평가 대상 파일들(src 기준 경로)의 내용 해시. 프롬프트·전처리가 바뀌면 달라진다. */
function hashSources(sources: string[]): string {
  const hash = createHash("sha1");
  for (const rel of [...sources].sort()) {
    hash.update(rel);
    hash.update(readFileSync(path.join(SRC_ROOT, rel)));
  }
  return hash.digest("hex").slice(0, 10);
}

/** 관리자 설정(없으면 .env)의 AI 서버 호스트 */
export async function aiEndpointHost(): Promise<string> {
  const { baseUrl } = await getAIConfig();
  return hostOf(baseUrl) ?? "api.openai.com";
}

export function hostOf(url: string | undefined | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

const toPct = (range: [number, number] | null): [number, number] | null =>
  range ? [Math.round(range[0] * 1000) / 10, Math.round(range[1] * 1000) / 10] : null;

export async function recordAiEval(
  task: { meta: TaskMeta },
  ref: HfSplitRef,
  rec: {
    feature: string;
    title: string;
    scoreLabel: string;
    /** 대표 점수 0~1 */
    score: number;
    /** 대표 점수의 신뢰구간 0~1 */
    ci: [number, number] | null;
    /** 평가하려던 표본 수 (중단돼 못 부른 표본도 포함) */
    samples: number;
    succeeded: number;
    /** runSamples 가 AI 서버 차단으로 중단한 경우 그 이유 */
    aborted?: string;
    model: string;
    /** 생략하면 관리자 AI 설정의 서버 */
    endpoint?: string;
    /** 평가 대상 코드 파일 (src 기준 경로) */
    sources: string[];
    details: Record<string, number | string>;
  },
) {
  const endpoint = rec.endpoint ?? (await aiEndpointHost());
  const sourcesHash = hashSources(rec.sources);
  const dataset = ref.config === "default" ? ref.dataset : `${ref.dataset} (${ref.config})`;
  // 성공한 표본이 없으면 점수를 매길 수 없으므로 0점으로 남긴다(빈 비교의 CER 0 → 100점 방지)
  const scored = rec.succeeded > 0;
  const successRate = rec.samples ? rec.succeeded / rec.samples : 0;
  const invalidReason = rec.aborted
    ? `AI 서버 차단으로 중단 (${rec.succeeded}/${rec.samples}개만 평가): ${rec.aborted.slice(0, 100)}`
    : successRate < minSuccessRate()
      ? `호출 성공률 ${Math.round(successRate * 1000) / 10}%가 기준 ${minSuccessRate() * 100}%보다 낮음`
      : undefined;
  const full: AiEvalRecord = {
    feature: rec.feature,
    title: rec.title,
    dataset,
    datasetUrl: hfDatasetUrl(ref),
    split: ref.split,
    scoreLabel: rec.scoreLabel,
    score: scored ? Math.round(rec.score * 1000) / 10 : 0,
    ci: scored ? toPct(rec.ci) : null,
    samples: rec.samples,
    succeeded: rec.succeeded,
    successCi: toPct(wilsonInterval(rec.succeeded, rec.samples)),
    model: rec.model,
    endpoint,
    sourcesHash,
    configHash: sha([rec.model, endpoint, sourcesHash, dataset, ref.split, rec.samples].join("|")),
    valid: !invalidReason,
    ...(invalidReason ? { invalidReason } : {}),
    details: rec.details,
  };
  task.meta.aiEval = full;
  const ci = full.ci ? ` [95% CI ${full.ci[0]}–${full.ci[1]}]` : "";
  console.log(
    `[ai-eval] ${full.feature} · ${full.title}: ${full.scoreLabel} ${full.score}${ci} ` +
      `(성공 ${full.succeeded}/${full.samples}, 설정 ${full.configHash})${full.valid ? "" : ` [무효: ${invalidReason}]`} ` +
      JSON.stringify(full.details),
  );
  return full;
}

/** 점수를 인정하는 최소 호출 성공률 (EVAL_MIN_SUCCESS, 기본 0.9) */
function minSuccessRate(): number {
  const v = Number(process.env.EVAL_MIN_SUCCESS);
  return v > 0 && v <= 1 ? v : 0.9;
}

/** AI 서버가 이미 차단(쉬는 시간) 중이면 그 안내 문구. 평가를 시작하기 전에 확인해 차단 중 재호출을 막는다. */
export function aiBlockedNow(): string | null {
  return aiBlockedMessage();
}

/** AI 서버의 보안 정책 차단·쉬는 시간 응답인지 */
function isAiBlockError(message: string): boolean {
  return /security_policy_blocked|ai_temporarily_blocked|일시 차단/.test(message);
}

/**
 * 평가 표본 수. EVAL_SAMPLES 가 있으면 모든 평가에 그 값을 쓰고, 없으면 평가마다 정한 기본값을 쓴다.
 * 기본값은 95% 신뢰구간 폭이 업데이트 간 비교에 쓸 만한 수준(대략 ±5%p 안팎)이 되도록 잡았다.
 */
export const evalSampleCount = (defaultCount: number) => {
  const n = Number(process.env.EVAL_SAMPLES);
  return n > 0 ? n : defaultCount;
};

export interface SampleOutcome<I, O> {
  input: I;
  output?: O;
  error?: string;
  ms: number;
}

/**
 * 표본을 하나씩 실제 기능에 넣어 본다. 한 표본이 실패해도 나머지는 계속 평가하고,
 * 실패는 호출 성공률(신뢰성)에 반영한다. AI 호출은 서버 공용 대기열이 동시 1건으로 제한하므로 순서대로 돈다.
 * AI 서버가 차단하면 바로 멈춘다 — 차단 중에 계속 부르면 서버가 경고를 쌓아 차단을 늘리고,
 * 같은 키를 쓰는 실제 서비스까지 막히기 때문이다.
 */
export async function runSamples<I, O>(
  inputs: I[],
  fn: (input: I) => Promise<O>,
): Promise<{ outcomes: SampleOutcome<I, O>[]; aborted?: string }> {
  const outcomes: SampleOutcome<I, O>[] = [];
  for (const input of inputs) {
    const started = performance.now();
    try {
      const output = await fn(input);
      outcomes.push({ input, output, ms: performance.now() - started });
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      outcomes.push({ input, error, ms: performance.now() - started });
      if (isAiBlockError(error)) return { outcomes, aborted: error };
    }
  }
  return { outcomes };
}

/** 실패 표본의 오류 메시지 앞부분 (원인 파악용, 최대 3종) */
export function errorSummary(outcomes: Array<{ error?: string }>): string | undefined {
  const messages = [...new Set(outcomes.map((o) => o.error).filter((e): e is string => !!e))];
  return messages.length ? messages.slice(0, 3).map((m) => m.slice(0, 120)).join(" / ") : undefined;
}
