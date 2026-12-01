import { getAI } from "./openai";
import { buildSpellcheckPrompt, detectSpellcheckLanguages } from "./spellcheck-prompt";

// 맞춤법 검토 AI 호출. 라우트(routes/spellcheck.ts)와 정확도 평가(evals/spellcheck.eval.ts)가 함께 쓴다.

export interface SpellcheckResult {
  corrections: Array<{ field: string; original: string; corrected: string; reason: string }>;
  contentCorrected: string;
  coverLetterCorrected: string;
}

/** 순수 텍스트(HTML 제거됨)를 교정한다. AI 호출·응답 해석에 실패하면 throw 한다. */
export async function spellcheckTexts(contentText: string, coverLetterText: string): Promise<SpellcheckResult> {
  // 편집 중(미저장) 내용을 검토하므로 저장된 language가 아니라 요청 본문에서 필드별로 판정한다.
  const systemPrompt = buildSpellcheckPrompt(detectSpellcheckLanguages(contentText, coverLetterText));

  const userPrompt = [
    contentText     ? `## 이력서 내용\n${contentText.slice(0, 3000)}` : "",
    coverLetterText ? `## 자기소개서\n${coverLetterText.slice(0, 2000)}` : "",
  ].filter(Boolean).join("\n\n");

  const ai = await getAI("light");
  const completion = await ai.openai.chat.completions.create({
    model: ai.model,
    messages: [
      { role: "system", content: systemPrompt },
      { role: "user",   content: userPrompt },
    ],
    max_completion_tokens: 3000,
  });

  const raw = completion.choices[0]?.message?.content ?? "{}";
  const jsonMatch = raw.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error("JSON 파싱 실패");

  const parsed = JSON.parse(jsonMatch[0]) as Partial<SpellcheckResult>;
  return {
    corrections: parsed.corrections ?? [],
    contentCorrected: parsed.contentCorrected ?? contentText,
    coverLetterCorrected: parsed.coverLetterCorrected ?? coverLetterText,
  };
}
