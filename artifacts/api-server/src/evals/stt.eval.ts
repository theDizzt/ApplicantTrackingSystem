import { describe, expect, it } from "vitest";
import { transcribeUploadDetailed } from "../lib/audio-transcription";
import { DEFAULT_STT_MODEL, getSetting } from "../lib/openai";
import { hfAsset, hfSampleRows, type HfSplitRef } from "./hf-dataset";
import { corpusCer, mean, round } from "./metrics";
import { errorSummary, evalSampleCount, recordAiEval, runSamples } from "./record";

// 음성 인식(STT): 음성 자기소개서·면접 음성 답변에 쓰는 받아쓰기 경로(ffmpeg 전처리 + STT 모델)를 그대로 거친다.
// 데이터: Google FLEURS 한국어 검증 세트 — 낭독 음성과 정답 문장.
const REF: HfSplitRef = { dataset: "google/fleurs", config: "ko_kr", split: "validation" };

interface FleursRow {
  raw_transcription: string;
  transcription: string;
  audio: unknown;
}

const silentLog = { warn: () => {} };

describe("AI 정확도 평가: 음성 받아쓰기", () => {
  it("FLEURS 한국어 낭독 음성 받아쓰기 문자 정확도", async (ctx) => {
    if (!process.env.AI_INTEGRATIONS_OPENAI_API_KEY || !process.env.AI_INTEGRATIONS_OPENAI_BASE_URL) {
      return ctx.skip("AI_INTEGRATIONS_OPENAI_API_KEY·BASE_URL 이 없어 건너뜀");
    }
    const model = (await getSetting("ai_stt_model"))?.trim() || DEFAULT_STT_MODEL;
    const rows = await hfSampleRows<FleursRow>(REF, evalSampleCount());

    const outcomes = await runSamples(rows, async (sample) => {
      const audio = await hfAsset(REF, sample, "audio");
      const { text, durationSeconds } = await transcribeUploadDetailed({ buffer: audio, originalname: "sample.wav" }, silentLog);
      return { text, durationSeconds: durationSeconds ?? 0 };
    });
    const ok = outcomes.filter((o) => o.output !== undefined);
    // 정답은 숫자·문장부호가 살아 있는 raw_transcription 을 쓰고, 비교 전에 공백·문장부호를 뺀다.
    const cer = corpusCer(ok.map((o) => ({ reference: o.input.row.raw_transcription, hypothesis: o.output!.text })));
    const audioSeconds = ok.reduce((s, o) => s + o.output!.durationSeconds, 0);
    const workSeconds = ok.reduce((s, o) => s + o.ms / 1000, 0);

    recordAiEval(ctx.task, REF, {
      feature: "음성 자기소개서·음성 인식",
      title: "음성 받아쓰기",
      scoreLabel: "문자 정확도 (1-CER)",
      score: Math.max(0, 1 - cer) * 100,
      samples: outcomes.length,
      succeeded: ok.length,
      model,
      details: {
        cer: round(cer),
        avgMs: Math.round(mean(outcomes.map((o) => o.ms))),
        realtimeFactor: audioSeconds ? round(workSeconds / audioSeconds, 2) : "—",
        ...(errorSummary(outcomes) ? { errors: errorSummary(outcomes)! } : {}),
      },
    });
    expect(ok.length, errorSummary(outcomes)).toBeGreaterThan(0);
  });
});
