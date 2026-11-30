import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@workspace/db", () => ({ db: {}, settingsTable: {} }));

import { getAIUsageSnapshot, recordAIRequest, recordAITokens, resetAIUsageForTest } from "./ai-usage-monitor";
import { createAIClient, getAIQueueState, resetAIBlockForTest, setAIFallbackModelsForTest } from "./openai";

const MIN = 60_000;

describe("AI 사용량 모니터", () => {
  beforeEach(() => { resetAIUsageForTest(); resetAIBlockForTest(); setAIFallbackModelsForTest([]); });
  afterEach(() => { vi.unstubAllGlobals(); resetAIUsageForTest(); resetAIBlockForTest(); });

  it("최근 60분만 합산하고 분당 요청을 순서대로 돌려준다", () => {
    const now = 1_000 * MIN;
    recordAIRequest("success", { latencyMs: 1000, now: now - 90 * MIN }); // 창 밖
    recordAIRequest("success", { latencyMs: 1000, now: now - 2 * MIN });
    recordAIRequest("server_error", { status: 500, latencyMs: 3000, now });
    recordAIRequest("rejected", { now });
    recordAITokens(100, 20, now);

    const snap = getAIUsageSnapshot(now, 3);
    expect(snap.lastHour).toMatchObject({ requests: 2, errors: 1, rejected: 1, avgLatencyMs: 2000, inputTokens: 100, outputTokens: 20 });
    expect(snap.lastMinute).toEqual({ requests: 1, errors: 1, rejected: 1 });
    expect(snap.perMinute).toEqual([1, 0, 2]);
    expect(snap.recentErrors[0]).toMatchObject({ outcome: "rejected" });
    expect(snap.recentErrors[1]).toMatchObject({ outcome: "server_error", status: 500 });
  });

  it("AI 대기열을 지난 요청과 토큰 사용량이 집계된다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      id: "x", object: "chat.completion", created: 0, model: "m",
      choices: [{ index: 0, message: { role: "assistant", content: "{}" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
    }), { status: 200, headers: { "Content-Type": "application/json" } })));
    const client = createAIClient({ apiKey: "k", baseURL: "https://ai.example/v1" });
    await client.chat.completions.create({ model: "m", messages: [{ role: "user", content: "hi" }] });
    await new Promise((r) => setTimeout(r, 0)); // usage 비동기 파싱 대기

    const snap = getAIUsageSnapshot();
    expect(snap.lastHour).toMatchObject({ requests: 1, errors: 0, inputTokens: 12, outputTokens: 3 });
    expect(getAIQueueState()).toMatchObject({ active: 0, waiting: 0, blockedUntil: null });
  });
});
