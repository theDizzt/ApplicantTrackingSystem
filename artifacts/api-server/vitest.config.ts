import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 30_000,
    // 기능별 정확도·신뢰성 자동 기록 (docs/test-metrics). 끄기: TEST_METRICS=0
    reporters: ["default", path.resolve(import.meta.dirname, "../../scripts/test-metrics/vitest-reporter.mjs")],
  },
});
