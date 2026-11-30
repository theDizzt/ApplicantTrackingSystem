// 음성 자기소개서·실시간 면접 공용 녹음 설정 (음성 인식 정확도 우선)

/**
 * 마이크 입력 설정. 브라우저 내장 처리로 주변 소음·스피커 울림을 줄이고
 * 목소리 크기를 고르게 맞춘다. 지원하지 않는 항목은 브라우저가 무시한다.
 */
export const MIC_CONSTRAINTS: MediaStreamConstraints = {
  audio: {
    noiseSuppression: true,
    echoCancellation: true, // 면접관 질문을 스피커로 읽어줄 때 그 소리가 다시 녹음되지 않게
    autoGainControl: true,
    channelCount: 1,
  },
}

/** 녹음 비트레이트. 기본값(브라우저마다 다름, 낮으면 32kbps)보다 높여 자음이 뭉개지지 않게 한다 */
const AUDIO_BITS_PER_SECOND = 128_000

export function getSupportedMimeType(): string {
  if (typeof MediaRecorder === "undefined") return ""
  for (const type of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus", "audio/ogg"]) {
    if (MediaRecorder.isTypeSupported(type)) return type
  }
  return ""
}

export function openMicrophone(): Promise<MediaStream> {
  return navigator.mediaDevices.getUserMedia(MIC_CONSTRAINTS)
}

export function createAudioRecorder(stream: MediaStream): MediaRecorder {
  const mimeType = getSupportedMimeType()
  return new MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    audioBitsPerSecond: AUDIO_BITS_PER_SECOND,
  })
}
