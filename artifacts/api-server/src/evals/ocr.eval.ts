import { describe, expect, it } from "vitest";
import { mistralOcrAvailable } from "../lib/mistral-ocr";
import { getAI, getAIConfig } from "../lib/openai";
import { ocrImageBuffer } from "../lib/vision-ocr";
import { hfAsset, hfSampleRows, type HfSplitRef } from "./hf-dataset";
import { bootstrapCi, cerCounts, mean, pooledCer, round } from "./metrics";
import { aiBlockedNow, aiEndpointHost, errorSummary, evalSampleCount, recordAiEval, runSamples } from "./record";

// 이미지 OCR: 스캔·이미지 공고에 쓰는 경로(Mistral OCR 우선, 실패 시 비전 모델)를 그대로 거친다.
// 데이터: 한국어 문장을 여러 배경·글꼴로 렌더링한 OCR 검증 세트(이미지 + 정답 문장).
const REF: HfSplitRef = { dataset: "Jiwon-Kang/OCR-Synthetic-Rendered-Korean-200K", config: "default", split: "validation" };
const DEFAULT_SAMPLES = 100;
const SOURCES = ["lib/vision-ocr.ts", "lib/mistral-ocr.ts"];

interface OcrRow {
  answer: string;
  image: unknown;
}

describe("AI 정확도 평가: 이미지 OCR", () => {
  it("한국어 문장 이미지 OCR 문자 정확도", async (ctx) => {
    const blocked = aiBlockedNow();
    if (blocked) return ctx.skip(`평가 전 확인: ${blocked}`);
    const { apiKey } = await getAIConfig();
    if (!mistralOcrAvailable() && !apiKey) return ctx.skip("MISTRAL_API_KEY 와 AI API 키가 모두 없어 건너뜀");
    const visionModel = apiKey ? (await getAI("vision")).model : null;
    const visionHost = apiKey ? await aiEndpointHost() : null;
    const model = mistralOcrAvailable()
      ? `mistral-ocr-latest${visionModel ? ` (실패 시 ${visionModel})` : ""}`
      : visionModel!;
    const endpoint = mistralOcrAvailable() ? ["api.mistral.ai", visionHost].filter(Boolean).join(" + ") : visionHost!;

    const rows = await hfSampleRows<OcrRow>(REF, evalSampleCount(DEFAULT_SAMPLES));
    const { outcomes, aborted } = await runSamples(rows, async (sample) => {
      const image = await hfAsset(REF, sample, "image");
      return ocrImageBuffer(image, "image/jpeg");
    });
    const ok = outcomes.filter((o) => o.output !== undefined);
    const counts = ok.map((o) => cerCounts(o.input.row.answer, o.output!));
    const cer = pooledCer(counts);

    const result = await recordAiEval(ctx.task, REF, {
      feature: "지원 회사·공고 수집",
      title: "이미지 OCR",
      scoreLabel: "문자 정확도 (1-CER)",
      score: Math.max(0, 1 - cer),
      ci: bootstrapCi(counts, (s) => 1 - pooledCer(s)),
      samples: rows.length,
      succeeded: ok.length,
      aborted,
      model,
      endpoint,
      sources: SOURCES,
      details: {
        cer: round(cer),
        avgMs: Math.round(mean(outcomes.map((o) => o.ms))),
        ...(errorSummary(outcomes) ? { errors: errorSummary(outcomes)! } : {}),
      },
    });
    expect(result.valid, result.invalidReason).toBe(true);
  });
});
