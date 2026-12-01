import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({ db: {}, settingsTable: {} }));

import { recordAiEval, runSamples } from "./record";

const REF = { dataset: "org/data", config: "default", split: "validation" };
const base = {
  feature: "이력서 관리",
  title: "테스트 평가",
  scoreLabel: "점수",
  score: 0.8,
  ci: [0.7, 0.9] as [number, number],
  model: "test-model",
  endpoint: "ai.example.com",
  sources: ["lib/similarity.ts"],
  details: {},
};
const task = () => ({ meta: {} as Record<string, unknown> });

describe("AI 평가 실행·기록", () => {
  it("AI 서버 차단 오류가 나면 남은 표본을 부르지 않고 멈춘다", async () => {
    const fn = vi.fn(async (n: number) => {
      if (n === 2) throw new Error('403 "security_policy_blocked"');
      return n;
    });
    const { outcomes, aborted } = await runSamples([1, 2, 3, 4], fn);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(outcomes).toHaveLength(2);
    expect(aborted).toContain("security_policy_blocked");
  });

  it("일반 오류는 그 표본만 실패로 두고 계속한다", async () => {
    const { outcomes, aborted } = await runSamples([1, 2, 3], async (n) => {
      if (n === 2) throw new Error("JSON 파싱 실패");
      return n;
    });
    expect(outcomes.map((o) => o.error ?? o.output)).toEqual([1, "JSON 파싱 실패", 3]);
    expect(aborted).toBeUndefined();
  });

  it("차단으로 중단되거나 호출 성공률이 90% 미만이면 무효로 기록한다", async () => {
    const aborted = await recordAiEval(task(), REF, { ...base, samples: 10, succeeded: 3, aborted: "일시 차단" });
    expect(aborted.valid).toBe(false);
    expect(aborted.invalidReason).toContain("차단");

    const low = await recordAiEval(task(), REF, { ...base, samples: 10, succeeded: 8 });
    expect(low.valid).toBe(false);
    expect(low.invalidReason).toContain("80%");

    const ok = await recordAiEval(task(), REF, { ...base, samples: 10, succeeded: 9 });
    expect(ok.valid).toBe(true);
    expect(ok.score).toBe(80);
    expect(ok.ci).toEqual([70, 90]);
    expect(ok.successCi![1]).toBeCloseTo(98.2, 1); // 9/10 성공의 윌슨 상한
  });

  it("성공한 표본이 없으면 0점이고, 설정이 같으면 지문도 같다", async () => {
    const none = await recordAiEval(task(), REF, { ...base, samples: 5, succeeded: 0 });
    expect(none.score).toBe(0);
    expect(none.ci).toBeNull();

    const a = await recordAiEval(task(), REF, { ...base, samples: 10, succeeded: 10 });
    const b = await recordAiEval(task(), REF, { ...base, samples: 10, succeeded: 10, score: 0.5 });
    const otherModel = await recordAiEval(task(), REF, { ...base, samples: 10, succeeded: 10, model: "other" });
    const otherSamples = await recordAiEval(task(), REF, { ...base, samples: 20, succeeded: 20 });
    expect(a.configHash).toBe(b.configHash);
    expect(otherModel.configHash).not.toBe(a.configHash);
    expect(otherSamples.configHash).not.toBe(a.configHash);
  });
});
