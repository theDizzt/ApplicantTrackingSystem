import { describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({ db: {}, settingsTable: {} }));

import { collapseRunawayRepeats, RUNAWAY_REPEAT_MIN } from "./audio-transcription";

describe("STT 반복 환각 정리", () => {
  it("화면에서 본 '이제, 이제, …'·'바, 바, …' 반복을 한 번으로 접는다", () => {
    const text =
      "그걸 찾는 것도 이제 컨트롤 F를 해가지고, 이제 일일이 찾았어야 됐는데, 이제 단순하게 " +
      "이제 바, ".repeat(17) + "바, ".repeat(60) + "바,, 바,, 제가, " + "이제, ".repeat(200);
    const { text: out, maxRepeat } = collapseRunawayRepeats(text);
    expect(maxRepeat).toBeGreaterThanOrEqual(RUNAWAY_REPEAT_MIN);
    expect(out).toBe(
      "그걸 찾는 것도 이제 컨트롤 F를 해가지고, 이제 일일이 찾았어야 됐는데, 이제 단순하게 이제 바, 바, 제가, 이제,",
    );
  });

  it("말버릇으로 몇 번 반복한 것은 그대로 둔다", () => {
    const text = "음 저는 이제 API를 맡았고 이제 이제 일정도 조율한 것 같습니다. 네 네 네.";
    expect(collapseRunawayRepeats(text)).toEqual({ text, maxRepeat: 3 });
  });

  it("여러 어절 구절이 반복돼도 접는다", () => {
    const text = "결과적으로 " + "시간이 줄었습니다. ".repeat(8) + "끝입니다.";
    expect(collapseRunawayRepeats(text).text).toBe("결과적으로 시간이 줄었습니다. 끝입니다.");
  });
});
