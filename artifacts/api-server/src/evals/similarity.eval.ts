import { describe, expect, it } from "vitest";
import { getAIConfig, getSetting } from "../lib/openai";
import { jobSimilarityScore } from "../lib/similarity";
import { hfSampleRows, type HfSplitRef } from "./hf-dataset";
import { mean, pearson, round, spearman } from "./metrics";
import { errorSummary, evalSampleCount, recordAiEval, runSamples } from "./record";

// 직무 문장 유사도(서류 심사에 쓰는 임베딩 점수)가 사람이 매긴 문장 유사도와 얼마나 같은 방향인지 본다.
// 데이터: KLUE-STS 검증 세트 — 문장 쌍마다 사람 평가 유사도 0~5.
const REF: HfSplitRef = { dataset: "klue/klue", config: "sts", split: "validation" };

interface StsRow {
  sentence1: string;
  sentence2: string;
  labels: { label: number };
}

async function embeddingModel(): Promise<string | null> {
  const configured = (await getSetting("ai_embedding_model"))?.trim();
  if (configured) return configured;
  const { baseUrl } = await getAIConfig();
  return !baseUrl || baseUrl.toLowerCase().includes("openai") ? "text-embedding-3-small" : null;
}

describe("AI 정확도 평가: 직무 문장 유사도", () => {
  it("KLUE-STS 사람 평가와 유사도 점수의 상관", async (ctx) => {
    const { apiKey } = await getAIConfig();
    if (!apiKey) return ctx.skip("AI API 키가 없어 건너뜀");
    const model = await embeddingModel();
    if (!model) return ctx.skip("임베딩 모델이 설정되지 않아 건너뜀 (관리자 AI 설정 ai_embedding_model)");

    const rows = await hfSampleRows<StsRow>(REF, evalSampleCount());
    const outcomes = await runSamples(rows, async ({ row }) => {
      const score = await jobSimilarityScore(row.sentence1, row.sentence2);
      if (score == null) throw new Error("유사도 점수를 받지 못함");
      return score;
    });
    const ok = outcomes.filter((o) => o.output !== undefined);
    const predicted = ok.map((o) => o.output!);
    const gold = ok.map((o) => o.input.row.labels.label);
    const r = pearson(predicted, gold);
    const rho = spearman(predicted, gold);

    recordAiEval(ctx.task, REF, {
      feature: "AI 서류 심사",
      title: "직무 문장 유사도",
      scoreLabel: "피어슨 상관×100",
      score: Math.max(0, r) * 100,
      samples: outcomes.length,
      succeeded: ok.length,
      model,
      details: {
        pearson: round(r),
        spearman: round(rho),
        avgMs: Math.round(mean(outcomes.map((o) => o.ms))),
        ...(errorSummary(outcomes) ? { errors: errorSummary(outcomes)! } : {}),
      },
    });
    expect(ok.length, errorSummary(outcomes)).toBeGreaterThan(1);
  });
});
