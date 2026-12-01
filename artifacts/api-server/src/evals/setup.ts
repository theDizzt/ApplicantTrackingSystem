import { vi } from "vitest";

// AI 평가 공통 설정.
// DB에 연결되면 관리자 페이지의 AI 설정(모델·키)을 그대로 써서 실제 서비스와 같은 조건으로 평가한다.
// DATABASE_URL 이 없거나 DB가 꺼져 있으면 설정 테이블을 빈 것으로 흉내 내어
// .env 의 AI_INTEGRATIONS_OPENAI_* 와 기본 모델로 평가한다.
vi.mock("@workspace/db", async (importOriginal) => {
  const emptySettings = () => {
    const query = { from: () => query, where: () => Promise.resolve([]) };
    return { db: { select: () => query }, settingsTable: { key: "key", value: "value" } };
  };
  if (!process.env.DATABASE_URL) {
    console.log("[ai-eval] DATABASE_URL 없음 → .env 의 AI 설정과 기본 모델로 평가");
    return emptySettings();
  }
  const actual = await importOriginal<typeof import("@workspace/db")>();
  try {
    await Promise.race([
      actual.db.select().from(actual.settingsTable).limit(1),
      new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 5_000)),
    ]);
    console.log("[ai-eval] DB 연결됨 → 관리자 AI 설정으로 평가");
    return actual;
  } catch {
    console.log("[ai-eval] DB에 연결하지 못함 → .env 의 AI 설정과 기본 모델로 평가");
    return emptySettings();
  }
});
