// 음성 업로드 → WAV 변환 → STT. 음성 자기소개서와 실시간 면접이 함께 쓴다.
import { execFile } from "child_process";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { promisify } from "util";
import type { RequestHandler } from "express";
import multer from "multer";
import OpenAI, { toFile } from "openai";
import { DEFAULT_STT_MODEL, createAIClient, getSetting } from "./openai";

const execFileAsync = promisify(execFile);
export const MAX_AUDIO_BYTES = 50 * 1024 * 1024;
const MAX_AUDIO_SECONDS = 10 * 60;
const MAX_CONCURRENT_AUDIO_JOBS = 2;
const ALLOWED_EXTENSIONS = new Set([".webm", ".wav", ".mp3", ".m4a", ".mp4", ".ogg", ".oga", ".aac", ".flac"]);
let activeAudioJobs = 0;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AUDIO_BYTES },
  fileFilter(_req, file, callback) {
    const extension = path.extname(file.originalname).toLowerCase();
    if (file.mimetype.startsWith("audio/") || ALLOWED_EXTENSIONS.has(extension)) callback(null, true);
    else callback(new Error("지원하지 않는 오디오 형식입니다."));
  },
});

/** multipart의 `audio` 필드 하나를 받아 req.file에 둔다. 크기·형식 오류는 413·415로 알린다. */
export const handleAudioUpload: RequestHandler = (req, res, next) => {
  upload.single("audio")(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      res.status(413).json({ error: "오디오 파일은 50MB 이하만 업로드할 수 있습니다." });
      return;
    }
    if (error instanceof Error && error.message === "지원하지 않는 오디오 형식입니다.") {
      res.status(415).json({ error: error.message });
      return;
    }
    req.log.warn({ err: error }, "Audio upload rejected");
    res.status(400).json({ error: "오디오 파일을 업로드하지 못했습니다." });
  });
};

/** ffmpeg·STT 작업이 서버를 막지 않도록 동시에 처리하는 음성 작업 수를 제한한다. */
export const limitConcurrentAudioJobs: RequestHandler = (_req, res, next) => {
  if (activeAudioJobs >= MAX_CONCURRENT_AUDIO_JOBS) {
    res.setHeader("Retry-After", "15");
    res.status(429).json({ error: "현재 음성 처리가 많습니다. 잠시 후 다시 시도해주세요." });
    return;
  }

  activeAudioJobs += 1;
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    activeAudioJobs = Math.max(0, activeAudioJobs - 1);
  };
  res.once("finish", release);
  res.once("close", release);
  next();
};

function getTranscriptionClient(): OpenAI {
  const apiKey = process.env.AI_INTEGRATIONS_OPENAI_API_KEY;
  const baseURL = process.env.AI_INTEGRATIONS_OPENAI_BASE_URL;
  if (!apiKey || !baseURL) throw new Error("음성 인식 서비스가 설정되지 않았습니다.");
  return createAIClient({ apiKey, baseURL });
}

// STT 정확도를 높이는 전처리 (16kHz 모노로 변환하면서 적용)
//   highpass      — 80Hz 아래 웅웅거림(에어컨·책상 진동·바람) 제거
//   afftdn        — 일정한 배경 소음(팬·화이트노이즈) 감소
//   silenceremove — 1초 넘는 무음을 0.4초로 줄임. 긴 무음·잡음 구간은 STT가
//                   "이제, 이제, …"처럼 같은 말을 끝없이 반복해 적는 주원인이다
//   dynaudnorm    — 작은 목소리를 고르게 키움 (무음 제거 뒤에 적용해 잡음은 키우지 않음)
export const STT_AUDIO_FILTER = [
  "highpass=f=80",
  "afftdn=nf=-25",
  "silenceremove=start_periods=1:start_duration=0.1:start_threshold=-50dB:stop_periods=-1:stop_duration=1:stop_threshold=-50dB:stop_silence=0.4",
  "dynaudnorm=f=150:g=15",
].join(",");

/** 전처리 결과가 이보다 짧으면(거의 다 무음으로 잘림) 원본을 STT에 보낸다 */
const MIN_CLEAN_SECONDS = 0.5;

/**
 * 업로드 오디오를 16kHz·모노 WAV 두 개로 만든다.
 *   raw   — 원본 길이 그대로 (녹음 길이·말 속도 계산용)
 *   clean — STT용 전처리본. 필터를 못 쓰는 ffmpeg이거나 결과가 비면 raw를 쓴다.
 */
async function convertToWav(
  buffer: Buffer,
  originalName: string,
  maxSeconds: number = MAX_AUDIO_SECONDS,
): Promise<{ raw: Buffer; clean: Buffer }> {
  const id = `${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const inputExtension = path.extname(originalName).toLowerCase() || ".webm";
  // 입력이 .wav 여도 변환 결과(rawPath)와 같은 파일이 되지 않도록 이름을 따로 둔다
  const inputPath = path.join(os.tmpdir(), `audio_${id}_input${inputExtension}`);
  const rawPath = path.join(os.tmpdir(), `audio_${id}.wav`);
  const cleanPath = path.join(os.tmpdir(), `audio_${id}_clean.wav`);
  const wavArgs = (output: string) => ["-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", output];
  const run = (args: string[]) => execFileAsync("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y",
    "-i", inputPath,
    "-t", String(Math.min(maxSeconds, MAX_AUDIO_SECONDS)),
    ...args,
  ], { maxBuffer: 1024 * 1024, timeout: 90_000 });
  try {
    await fs.writeFile(inputPath, buffer);
    let filtered = true;
    try {
      // 한 번의 디코딩으로 원본·전처리본을 함께 만든다
      await run([...wavArgs(rawPath), "-af", STT_AUDIO_FILTER, ...wavArgs(cleanPath)]);
    } catch {
      // 오래된 ffmpeg 등으로 필터가 실패하면 변환만 한다
      filtered = false;
      await run(wavArgs(rawPath));
    }
    const raw = await fs.readFile(rawPath);
    if (raw.length > MAX_AUDIO_BYTES) throw new Error("변환된 오디오가 허용 크기를 초과했습니다.");
    let clean = raw;
    if (filtered) {
      const candidate = await fs.readFile(cleanPath).catch(() => null);
      if (candidate && (wavDurationSeconds(candidate) ?? 0) >= MIN_CLEAN_SECONDS) clean = candidate;
    }
    return { raw, clean };
  } finally {
    await Promise.all([
      fs.unlink(inputPath).catch(() => {}),
      fs.unlink(rawPath).catch(() => {}),
      fs.unlink(cleanPath).catch(() => {}),
    ]);
  }
}

// ── 반복 환각 처리 ─────────────────────────────────────────────────────────
// STT 모델은 무음·잡음 구간에서 직전 단어를 끝없이 반복해 적곤 한다
// ("이제, 이제, 이제, …"). 사람이 같은 말을 연달아 이만큼 반복하는 일은 없으므로
// 1~4어절 단위가 RUNAWAY_REPEAT_MIN번 이상 연속되면 환각으로 본다.
export const RUNAWAY_REPEAT_MIN = 5;
const MAX_UNIT_WORDS = 4;

const normalizeWord = (word: string) => word.replace(/[.,!?…·~"'()[\]\-]+/g, "");

/**
 * 연속 반복을 한 번으로 접는다. 실제 말버릇("이제 … 이제")은 연속이 아니므로 그대로 남는다.
 * @returns 정리한 문장과 가장 긴 연속 반복 횟수
 */
export function collapseRunawayRepeats(text: string): { text: string; maxRepeat: number } {
  const words = text.split(/\s+/).filter(Boolean);
  const keys = words.map(normalizeWord);
  const out: string[] = [];
  let maxRepeat = 1;
  let i = 0;
  while (i < words.length) {
    let best = { size: 1, repeats: 1 };
    for (let size = 1; size <= MAX_UNIT_WORDS && i + size <= words.length; size += 1) {
      const unit = keys.slice(i, i + size);
      if (unit.some((k) => !k)) break;
      let repeats = 1;
      while (
        i + (repeats + 1) * size <= words.length &&
        unit.every((k, j) => keys[i + repeats * size + j] === k)
      ) repeats += 1;
      // 덮는 길이가 같으면 더 짧은 단위를 우선한다
      if (repeats * size > best.repeats * best.size) best = { size, repeats };
    }
    maxRepeat = Math.max(maxRepeat, best.repeats);
    if (best.repeats >= RUNAWAY_REPEAT_MIN) {
      out.push(...words.slice(i, i + best.size));
      i += best.size * best.repeats;
    } else {
      out.push(words[i]);
      i += 1;
    }
  }
  return { text: out.join(" "), maxRepeat };
}

async function transcribeWav(
  client: OpenAI,
  wav: Buffer,
  model: string,
  prompt?: string,
): Promise<{ text: string; usedModel: string }> {
  const transcribe = async (selectedModel: string) => client.audio.transcriptions.create({
    file: await toFile(wav, "recording.wav", { type: "audio/wav" }),
    model: selectedModel,
    language: "ko",
    response_format: "json",
    ...(prompt ? { prompt } : {}),
  });

  try {
    const result = await transcribe(model);
    return { text: result.text, usedModel: model };
  } catch (error) {
    const unsupportedModel =
      error instanceof OpenAI.APIError &&
      (error.code === "UNSUPPORTED_MODEL" || error.message.toLowerCase().includes("not supported"));
    if (!unsupportedModel || model === DEFAULT_STT_MODEL) throw error;

    const result = await transcribe(DEFAULT_STT_MODEL);
    return { text: result.text, usedModel: DEFAULT_STT_MODEL };
  }
}

/**
 * 업로드된 오디오를 한국어 텍스트로 옮긴다. 관리자가 정한 STT 모델을 쓰고,
 * 그 모델을 지원하지 않으면 기본 모델로 다시 시도한다(경고 로그).
 */
export async function transcribeUpload(
  file: { buffer: Buffer; originalname: string },
  log: { warn: (obj: object, msg: string) => void },
): Promise<string> {
  return (await transcribeUploadDetailed(file, log)).text;
}

/** 16kHz · 모노 · 16bit PCM WAV(헤더 44바이트)의 재생 시간(초). 알 수 없으면 null */
export function wavDurationSeconds(wav: Buffer): number | null {
  const seconds = (wav.length - 44) / (16_000 * 2);
  return seconds > 0 ? Math.round(seconds * 10) / 10 : null;
}

/**
 * transcribeUpload와 같고, 녹음 길이도 함께 돌려준다.
 * prompt는 STT에 주는 받아쓰기 문체 예시다(예: 군말까지 그대로 적게 하기).
 */
export async function transcribeUploadDetailed(
  file: { buffer: Buffer; originalname: string },
  log: { warn: (obj: object, msg: string) => void },
  options: { prompt?: string; maxSeconds?: number } = {},
): Promise<{ text: string; durationSeconds: number | null }> {
  const { raw, clean } = await convertToWav(file.buffer, file.originalname, options.maxSeconds);
  const client = getTranscriptionClient();
  const sttModel = (await getSetting("ai_stt_model"))?.trim() || DEFAULT_STT_MODEL;
  const transcription = await transcribeWav(client, clean, sttModel, options.prompt);
  if (transcription.usedModel !== sttModel) {
    log.warn(
      { configuredModel: sttModel, fallbackModel: transcription.usedModel },
      "Configured STT model unsupported; used default model",
    );
  }

  // 성공 응답인데 text가 없으면 상위 서버 오류로 본다 (빈 답변과 구분)
  if (typeof transcription.text !== "string") throw new Error("STT response did not include a transcript");
  let cleaned = collapseRunawayRepeats(transcription.text.trim());
  if (cleaned.maxRepeat >= RUNAWAY_REPEAT_MIN) {
    // 반복 환각: 받아쓰기 예시(prompt)가 반복을 부추기는 경우가 많아 예시 없이 한 번 더 받아 적는다
    log.warn({ maxRepeat: cleaned.maxRepeat, withPrompt: Boolean(options.prompt) }, "STT repetition loop detected; retrying");
    try {
      const retry = await transcribeWav(client, clean, transcription.usedModel);
      const retried = collapseRunawayRepeats(typeof retry.text === "string" ? retry.text.trim() : "");
      // 반복이 줄었으면 재시도 결과를 쓴다
      if (retried.text && retried.maxRepeat < cleaned.maxRepeat) cleaned = retried;
    } catch (error) {
      log.warn({ err: error }, "STT retry after repetition loop failed; using collapsed transcript");
    }
  }
  return { text: cleaned.text, durationSeconds: wavDurationSeconds(raw) };
}
