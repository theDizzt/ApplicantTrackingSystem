import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

const mocks = vi.hoisted(() => ({ transcribe: vi.fn() }));

vi.mock("../middlewares/auth", () => ({
  requireAuth: (req: { headers: Record<string, string> }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => {
    if (!req.headers["x-user-id"]) {
      res.status(401).json({ error: "인증이 필요합니다." });
      return;
    }
    next();
  },
}));

vi.mock("../lib/audio-transcription", async () => {
  const multer = (await import("multer")).default;
  const upload = multer({ storage: multer.memoryStorage() });
  return {
    handleAudioUpload: upload.single("audio"),
    limitConcurrentAudioJobs: (_req: unknown, _res: unknown, next: () => void) => next(),
    transcribeUploadDetailed: mocks.transcribe,
  };
});

import router, { MIC_CHECK_MAX_SECONDS } from "./speech-check";

function makeApp() {
  const app = express();
  app.use((req, _res, next) => {
    (req as unknown as { log: object }).log = { error: vi.fn(), warn: vi.fn() };
    next();
  });
  app.use(router);
  return app;
}

describe("POST /speech/mic-check", () => {
  beforeEach(() => { mocks.transcribe.mockReset(); });

  it("transcribes only the first seconds of the test recording and returns the text", async () => {
    mocks.transcribe.mockResolvedValue({ text: "성공을 얻는 데 중요한 열쇠는", durationSeconds: 4.2 });
    const res = await request(makeApp())
      .post("/speech/mic-check")
      .set("x-user-id", "1")
      .attach("audio", Buffer.from("a"), { filename: "mic-check.webm", contentType: "audio/webm" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ transcript: "성공을 얻는 데 중요한 열쇠는", durationSeconds: 4.2 });
    expect(mocks.transcribe.mock.calls[0][2]).toEqual({ maxSeconds: MIC_CHECK_MAX_SECONDS });
  });

  it("requires login and an audio file", async () => {
    expect((await request(makeApp()).post("/speech/mic-check")).status).toBe(401);
    expect((await request(makeApp()).post("/speech/mic-check").set("x-user-id", "1")).status).toBe(400);
    expect(mocks.transcribe).not.toHaveBeenCalled();
  });

  it("reports STT failure as 502 without leaking details", async () => {
    mocks.transcribe.mockRejectedValue(new Error("upstream secret detail"));
    const res = await request(makeApp())
      .post("/speech/mic-check")
      .set("x-user-id", "1")
      .attach("audio", Buffer.from("a"), { filename: "mic-check.webm", contentType: "audio/webm" });
    expect(res.status).toBe(502);
    expect(res.body.error).not.toContain("secret");
  });
});
