import { describe, expect, it } from "vitest";
import { getAI, getAIConfig } from "../lib/openai";
import { spellcheckTexts } from "../lib/spellcheck";
import { hfSampleRows, type HfSplitRef } from "./hf-dataset";
import { bootstrapCi, cerCounts, mean, normalizeSpacing, pooledCer, round } from "./metrics";
import { aiBlockedNow, errorSummary, evalSampleCount, recordAiEval, runSamples } from "./record";

// 맞춤법 검토: 이력서 화면의 맞춤법 검토와 같은 프롬프트·모델로 교정한다.
// 데이터: 한국어 맞춤법·띄어쓰기 오류 문장과 정답 문장 쌍의 검증(val) 세트.
const REF: HfSplitRef = { dataset: "jaban/err_spelling_kor", config: "default", split: "val" };
// 일치율(0/1 비율)은 표본 300개일 때 95% 신뢰구간이 약 ±5.5%p
const DEFAULT_SAMPLES = 300;
const SOURCES = ["lib/spellcheck.ts", "lib/spellcheck-prompt.ts"];

interface SpellRow {
  err: string;
  cor: string;
}

describe("AI 정확도 평가: 맞춤법 검토", () => {
  it("오류 문장 교정 결과가 정답 문장과 일치하는 비율", async (ctx) => {
    const blocked = aiBlockedNow();
    if (blocked) return ctx.skip(`평가 전 확인: ${blocked}`);
    const { apiKey } = await getAIConfig();
    if (!apiKey) return ctx.skip("AI API 키가 없어 건너뜀");
    const { model } = await getAI("light");

    const rows = await hfSampleRows<SpellRow>(REF, evalSampleCount(DEFAULT_SAMPLES));
    const { outcomes, aborted } = await runSamples(rows, async ({ row }) => (await spellcheckTexts(row.err, "")).contentCorrected);
    const ok = outcomes.filter((o) => o.output !== undefined);
    const matches = ok.map((o) => (normalizeSpacing(o.output!) === normalizeSpacing(o.input.row.cor) ? 1 : 0));
    // 띄어쓰기도 정답의 일부이므로 공백을 남긴 채 글자 오류율을 비교한다.
    const before = pooledCer(ok.map((o) => cerCounts(o.input.row.cor, o.input.row.err, normalizeSpacing)));
    const afterCounts = ok.map((o) => cerCounts(o.input.row.cor, o.output!, normalizeSpacing));
    const after = pooledCer(afterCounts);

    const result = await recordAiEval(ctx.task, REF, {
      feature: "이력서 관리",
      title: "맞춤법 검토",
      scoreLabel: "정답 문장 일치율",
      score: mean(matches),
      ci: bootstrapCi(matches, mean),
      samples: rows.length,
      succeeded: ok.length,
      aborted,
      model,
      sources: SOURCES,
      details: {
        cerBefore: round(before),
        cerAfter: round(after),
        errorReduction: before ? round(1 - after / before) : "—",
        avgMs: Math.round(mean(outcomes.map((o) => o.ms))),
        ...(errorSummary(outcomes) ? { errors: errorSummary(outcomes)! } : {}),
      },
    });
    expect(result.valid, result.invalidReason).toBe(true);
  });
});
