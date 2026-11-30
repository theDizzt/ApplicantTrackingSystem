// 녹음 전 마이크·음성 인식 테스트: 샘플 문장, 인식 정확도 계산, 건너뛰기 설정

export const MIC_CHECK_SENTENCE = "성공을 얻는 데 중요한 열쇠는 자신감이고, 자신감을 얻는 데 중요한 열쇠는 준비성이다."
export const MIC_CHECK_AUTHOR = "Arthur Ashe"

/** 테스트 녹음 최대 길이 (넘으면 자동으로 멈추고 확인) */
export const MIC_CHECK_MAX_SECONDS = 15

/** 띄어쓰기·문장부호는 STT마다 달라서 비교에서 뺀다 */
export function normalizeForCompare(text: string): string {
  return text.replace(/[\s.,!?…·~"'“”‘’()[\]\-—:;]/g, "")
}

/**
 * 샘플 문장의 글자마다 인식 결과에 있었는지 표시한다 (최장 공통 부분열 정렬).
 * 화면에서 빠지거나 잘못 들린 부분을 강조하는 데 쓴다.
 */
export function alignSample(sample: string, transcript: string): { char: string; matched: boolean }[] {
  const a = Array.from(sample)
  const keepA = a.map((c) => normalizeForCompare(c) !== "")
  const aChars = a.filter((_, i) => keepA[i])
  const b = Array.from(normalizeForCompare(transcript))
  const n = aChars.length
  const m = b.length
  // dp[i][j] = aChars[i..], b[j..]의 LCS 길이
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      dp[i][j] = aChars[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  const matched = new Array<boolean>(n).fill(false)
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (aChars[i] === b[j]) { matched[i] = true; i += 1; j += 1 }
    else if (dp[i + 1][j] >= dp[i][j + 1]) i += 1
    else j += 1
  }
  let k = 0
  // 띄어쓰기·문장부호는 비교 대상이 아니므로 맞은 것으로 표시
  return a.map((char, idx) => ({ char, matched: keepA[idx] ? matched[k++] : true }))
}

/** 글자 편집 거리 기반 인식 정확도 (0~100). 샘플보다 더 말한 군더더기도 감점한다 */
export function recognitionAccuracy(sample: string, transcript: string): number {
  const a = Array.from(normalizeForCompare(sample))
  const b = Array.from(normalizeForCompare(transcript))
  if (a.length === 0) return 0
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i]
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    }
    prev = cur
  }
  const distance = prev[b.length]
  return Math.max(0, Math.round((1 - distance / a.length) * 100))
}

export type MicCheckGrade = "good" | "fair" | "poor"

export function gradeAccuracy(accuracy: number): MicCheckGrade {
  if (accuracy >= 85) return "good"
  if (accuracy >= 60) return "fair"
  return "poor"
}

// ── 건너뛰기 설정 ─────────────────────────────────────────────────────────
// 한 번 테스트(또는 건너뛰기)하면 이 탭을 닫을 때까지 다시 묻지 않는다.
// "다음부터 건너뛰기"를 고르면 이 브라우저에서는 계속 묻지 않는다.
const SESSION_KEY = "ats.micCheck.done"
const SKIP_KEY = "ats.micCheck.skip"

function read(storage: () => Storage, key: string): boolean {
  try { return storage().getItem(key) === "1" } catch { return false }
}
function write(storage: () => Storage, key: string, on: boolean): void {
  try {
    if (on) storage().setItem(key, "1")
    else storage().removeItem(key)
  } catch { /* 저장소를 못 쓰면 매번 묻는다 */ }
}

export function shouldAskMicCheck(): boolean {
  return !read(() => window.localStorage, SKIP_KEY) && !read(() => window.sessionStorage, SESSION_KEY)
}

export function markMicCheckDone(alwaysSkip: boolean): void {
  write(() => window.sessionStorage, SESSION_KEY, true)
  write(() => window.localStorage, SKIP_KEY, alwaysSkip)
}

export function resetMicCheckPreference(): void {
  write(() => window.sessionStorage, SESSION_KEY, false)
  write(() => window.localStorage, SKIP_KEY, false)
}
