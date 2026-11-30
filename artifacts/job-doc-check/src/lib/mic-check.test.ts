import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  MIC_CHECK_SENTENCE,
  alignSample,
  gradeAccuracy,
  markMicCheckDone,
  recognitionAccuracy,
  resetMicCheckPreference,
  shouldAskMicCheck,
} from "./mic-check"

describe("마이크 테스트 인식 정확도", () => {
  it("띄어쓰기·문장부호만 다르면 100%", () => {
    expect(recognitionAccuracy(MIC_CHECK_SENTENCE, "성공을 얻는데 중요한 열쇠는 자신감이고 자신감을 얻는데 중요한 열쇠는 준비성이다")).toBe(100)
  })

  it("일부를 잘못 들으면 그만큼 낮아지고, 아무것도 없으면 0%", () => {
    const misheard = "성공을 얻는 데 중요한 열세는 자신감이고, 자신감을 얻는 데 중요한 열세는 준비성이다."
    const accuracy = recognitionAccuracy(MIC_CHECK_SENTENCE, misheard)
    expect(accuracy).toBeGreaterThan(90)
    expect(accuracy).toBeLessThan(100)
    expect(recognitionAccuracy(MIC_CHECK_SENTENCE, "")).toBe(0)
    expect(gradeAccuracy(accuracy)).toBe("good")
    expect(gradeAccuracy(70)).toBe("fair")
    expect(gradeAccuracy(30)).toBe("poor")
  })

  it("반복 환각처럼 군더더기가 많으면 감점한다", () => {
    expect(recognitionAccuracy(MIC_CHECK_SENTENCE, MIC_CHECK_SENTENCE + " 이제".repeat(30))).toBe(0)
  })

  it("인식되지 않은 글자만 표시한다", () => {
    const marks = alignSample("열쇠는 준비성", "열세는 준비성")
    expect(marks.filter((m) => !m.matched).map((m) => m.char)).toEqual(["쇠"])
    // 띄어쓰기는 비교하지 않음
    expect(marks.find((m) => m.char === " ")?.matched).toBe(true)
  })
})

/** 테스트 환경(jsdom)에 저장소가 없을 수 있어 메모리 저장소로 대신한다 */
function memoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => Array.from(map.keys())[i] ?? null,
    removeItem: (k) => { map.delete(k) },
    setItem: (k, v) => { map.set(k, String(v)) },
  }
}

describe("마이크 테스트 건너뛰기", () => {
  beforeEach(() => {
    Object.defineProperty(window, "localStorage", { value: memoryStorage(), configurable: true })
    Object.defineProperty(window, "sessionStorage", { value: memoryStorage(), configurable: true })
  })
  afterEach(() => resetMicCheckPreference())

  it("저장소를 쓸 수 없으면 매번 묻는다", () => {
    Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked") }, configurable: true })
    markMicCheckDone(true)
    expect(shouldAskMicCheck()).toBe(false) // 세션 저장소는 동작
    Object.defineProperty(window, "sessionStorage", { get() { throw new Error("blocked") }, configurable: true })
    expect(shouldAskMicCheck()).toBe(true)
  })

  it("한 번 하면 이 탭에서는 다시 묻지 않고, '다음부터 건너뛰기'는 탭이 바뀌어도 유지된다", () => {
    expect(shouldAskMicCheck()).toBe(true)
    markMicCheckDone(false)
    expect(shouldAskMicCheck()).toBe(false)
    window.sessionStorage.clear() // 새 탭
    expect(shouldAskMicCheck()).toBe(true)
    markMicCheckDone(true)
    window.sessionStorage.clear()
    expect(shouldAskMicCheck()).toBe(false)
  })
})
