import { Router, type IRouter } from "express";
import { requireAuth } from "../middlewares/auth";
import { handleAudioUpload, limitConcurrentAudioJobs, transcribeUploadDetailed } from "../lib/audio-transcription";

// ── 마이크·음성 인식 테스트 ─────────────────────────────────────────────────
// 녹음을 시작하기 전에 샘플 문장을 읽게 해 마이크 소리와 인식 결과를 미리 확인한다.
// 정확도 비교는 화면에서 하고, 서버는 실제 녹음과 같은 전처리·STT 경로로 받아 적기만 한다.
// 결과는 저장하지 않는다.

/** 샘플 문장 한 줄이면 충분하므로 앞 30초만 받아 적는다 (STT 비용 제한) */
export const MIC_CHECK_MAX_SECONDS = 30;

const router: IRouter = Router();

router.post(
  "/speech/mic-check",
  requireAuth,
  limitConcurrentAudioJobs,
  handleAudioUpload,
  async (req, res): Promise<void> => {
    if (!req.file) {
      res.status(400).json({ error: "녹음한 오디오를 첨부해주세요." });
      return;
    }
    try {
      const result = await transcribeUploadDetailed(req.file, req.log, { maxSeconds: MIC_CHECK_MAX_SECONDS });
      res.json({ transcript: result.text, durationSeconds: result.durationSeconds });
    } catch (err) {
      req.log.error({ err }, "Mic check transcription failed");
      res.status(502).json({
        error: err instanceof Error && err.message.includes("설정되지 않았습니다")
          ? err.message
          : "음성을 글로 옮기지 못했습니다. 잠시 후 다시 시도해주세요.",
      });
    }
  },
);

export default router;
