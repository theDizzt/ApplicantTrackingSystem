import { Router, type IRouter } from "express";
import { eq, and } from "drizzle-orm";
import { db, resumesTable } from "@workspace/db";
import { requireAuth } from "../middlewares/auth";
import { spellcheckTexts } from "../lib/spellcheck";

const router: IRouter = Router();

// HTML 태그 제거 유틸
function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();
}

router.post("/resumes/:id/spellcheck", requireAuth, async (req, res): Promise<void> => {
  const rawId = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
  const id = parseInt(rawId, 10);
  if (isNaN(id)) { res.status(400).json({ error: "유효하지 않은 ID입니다." }); return; }

  const [resume] = await db.select().from(resumesTable)
    .where(and(eq(resumesTable.id, id), eq(resumesTable.userId, req.session.userId!)));
  if (!resume) { res.status(404).json({ error: "이력서를 찾을 수 없습니다." }); return; }

  const { content, coverLetter } = req.body as { content?: string; coverLetter?: string };

  const contentText     = content     ? stripHtml(content)     : "";
  const coverLetterText = coverLetter ? stripHtml(coverLetter) : "";

  if (!contentText && !coverLetterText) {
    res.json({ corrections: [], contentCorrected: content ?? "", coverLetterCorrected: coverLetter ?? "" });
    return;
  }

  try {
    res.json(await spellcheckTexts(contentText, coverLetterText));
  } catch {
    // AI 오류 시 원문 그대로 반환
    res.json({ corrections: [], contentCorrected: contentText, coverLetterCorrected: coverLetterText });
  }
});

export default router;
