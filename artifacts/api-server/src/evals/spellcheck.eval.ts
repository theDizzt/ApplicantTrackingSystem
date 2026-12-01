import { describe, expect, it } from "vitest";
import { getAI, getAIConfig } from "../lib/openai";
import { spellcheckTexts } from "../lib/spellcheck";
import { hfSampleRows, type HfSplitRef } from "./hf-dataset";
import { corpusCer, mean, normalizeSpacing, round } from "./metrics";
import { errorSummary, evalSampleCount, recordAiEval, runSamples } from "./record";

// 맞춤법 검토: 이력서 화면의 맞춤법 검토와 같은 프롬프트·모델로 교정한다.
// 데이터: 한국어 맞춤법·띄어쓰기 오류 문장과 정답 문장 쌍의 검증(val) 세트.
const REF: HfSplitRef = { dataset: "jaban/err_spelling_kor", config: "default", split: "val" };

interface SpellRow {
  err: string;
  cor: string;
}

describe("AI 정확도 평가: 맞춤법 검토", () => {
  it("오류 문장 교정 결과가 정답 문장과 일치하는 비율", async (ctx) => {
    const { apiKey } = await getAIConfig();
    if (!apiKey) return ctx.skip("AI API 키가 없어 건너뜀");
    const { model } = await getAI("light");

    const rows = await hfSampleRows<SpellRow>(REF, evalSampleCount());
    const outcomes = await runSamples(rows, async ({ row }) => (await spellcheckTexts(row.err, "")).contentCorrected);
    const ok = outcomes.filter((o) => o.output !== undefined);
    const exact = ok.filter((o) => normalizeSpacing(o.output!) === normalizeSpacing(o.input.row.cor)).length;
    // 띄어쓰기도 정답의 일부이므로 공백을 남긴 채 글자 오류율을 비교한다.
    const before = corpusCer(ok.map((o) => ({ reference: o.input.row.cor, hypothesis: o.input.row.err })), normalizeSpacing);
    const after = corpusCer(ok.map((o) => ({ reference: o.input.row.cor, hypothesis: o.output! })), normalizeSpacing);

    recordAiEval(ctx.task, REF, {
      feature: "이력서 관리",
      title: "맞춤법 검토",
      scoreLabel: "정답 문장 일치율",
      score: ok.length ? (exact / ok.length) * 100 : 0,
      samples: outcomes.length,
      succeeded: ok.length,
      model,
      details: {
        cerBefore: round(before),
        cerAfter: round(after),
        errorReduction: before ? round(1 - after / before) : "—",
        avgMs: Math.round(mean(outcomes.map((o) => o.ms))),
        ...(errorSummary(outcomes) ? { errors: errorSummary(outcomes)! } : {}),
      },
    });
    expect(ok.length, errorSummary(outcomes)).toBeGreaterThan(0);
  });
});
