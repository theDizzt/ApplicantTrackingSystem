import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

// AI 정확도 평가 (Hugging Face 검증 데이터로 실제 AI 기능을 호출). 비용이 드는 실제 API 호출이므로
// 일반 테스트(pnpm test)와 분리해 `pnpm run eval` 로만 돈다. 결과는 docs/test-metrics 에 업데이트별로 기록된다.
const rootEnv = path.resolve(import.meta.dirname, "../../.env");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv); // 이미 설정된 환경 변수는 덮어쓰지 않는다

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.eval.ts"],
    setupFiles: ["src/evals/setup.ts"],
    // 개발 서버와 AI 차단 상태(쉬는 시간)를 공유한다 (lib/openai.ts PERSIST_AI_BLOCK)
    env: { AI_EVAL: "1" },
    // AI 호출은 서버 공용 대기열로 순서대로 돌기 때문에 파일도 하나씩 실행한다.
    fileParallelism: false,
    testTimeout: 60 * 60_000,
    reporters: [
      "default",
      [path.resolve(import.meta.dirname, "../../scripts/test-metrics/vitest-reporter.mjs"), { mode: "eval" }],
    ],
  },
});
