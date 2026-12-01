import type { TaskMeta } from "vitest";
import { hfDatasetUrl, type HfSplitRef } from "./hf-dataset";

// 평가 결과를 vitest 작업 메타데이터에 실어 보낸다.
// scripts/test-metrics/vitest-reporter.mjs 가 이를 읽어 docs/test-metrics 에 업데이트별로 기록한다.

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
  /** 평가한 표본 수 */
  samples: number;
  /** AI 호출이 오류 없이 결과를 낸 표본 수 → 호출 성공률(신뢰성) */
  succeeded: number;
  model?: string;
  /** 세부 지표 (CER, 상관계수, 평균 응답 시간 등) */
  details: Record<string, number | string>;
}

declare module "vitest" {
  interface TaskMeta {
    aiEval?: AiEvalRecord;
  }
}

export function recordAiEval(
  task: { meta: TaskMeta },
  ref: HfSplitRef,
  rec: Omit<AiEvalRecord, "dataset" | "datasetUrl" | "split">,
) {
  const full: AiEvalRecord = {
    ...rec,
    dataset: ref.config === "default" ? ref.dataset : `${ref.dataset} (${ref.config})`,
    datasetUrl: hfDatasetUrl(ref),
    split: ref.split,
    // 성공한 표본이 없으면 점수를 매길 수 없으므로 0점으로 남긴다(빈 비교의 CER 0 → 100점 방지)
    score: rec.succeeded ? Math.round(rec.score * 10) / 10 : 0,
  };
  task.meta.aiEval = full;
  console.log(
    `[ai-eval] ${full.feature} · ${full.title}: ${full.scoreLabel} ${full.score} ` +
      `(성공 ${full.succeeded}/${full.samples}) ${JSON.stringify(full.details)}`,
  );
}

/** 평가 표본 수: EVAL_SAMPLES (기본 30) */
export const evalSampleCount = () => Math.max(1, Number(process.env.EVAL_SAMPLES) || 30);

export interface SampleOutcome<I, O> {
  input: I;
  output?: O;
  error?: string;
  ms: number;
}

/**
 * 표본을 하나씩 실제 기능에 넣어 본다. 한 표본이 실패해도 나머지는 계속 평가하고,
 * 실패는 호출 성공률(신뢰성)에 반영한다. AI 호출은 서버 공용 대기열이 동시 1건으로 제한하므로 순서대로 돈다.
 */
export async function runSamples<I, O>(inputs: I[], fn: (input: I) => Promise<O>): Promise<SampleOutcome<I, O>[]> {
  const out: SampleOutcome<I, O>[] = [];
  for (const input of inputs) {
    const started = performance.now();
    try {
      const output = await fn(input);
      out.push({ input, output, ms: performance.now() - started });
    } catch (err) {
      out.push({ input, error: err instanceof Error ? err.message : String(err), ms: performance.now() - started });
    }
  }
  return out;
}

/** 실패 표본의 오류 메시지 앞부분 (원인 파악용, 최대 3종) */
export function errorSummary(outcomes: Array<{ error?: string }>): string | undefined {
  const messages = [...new Set(outcomes.map((o) => o.error).filter((e): e is string => !!e))];
  return messages.length ? messages.slice(0, 3).map((m) => m.slice(0, 120)).join(" / ") : undefined;
}
