// Vitest 리포터: 테스트 실행이 끝나면 기능별 정확도·신뢰성을 docs/test-metrics 에 자동 기록한다.
// 각 패키지의 vitest.config.ts 의 reporters 에 등록되어 있어 `pnpm test`만 해도 기록된다.
// 끄려면 TEST_METRICS=0, CI에서 켜려면 TEST_METRICS=1.

import path from "node:path";
import { featureOf } from "./features.mjs";
import { REPO_ROOT, recordEvals, recordRun, recordingEnabled } from "./store.mjs";

const toRepoPath = (abs) => path.relative(REPO_ROOT, abs).replace(/\\/g, "/");
// 실패 원인을 README에서 바로 볼 수 있도록 오류 메시지 첫 줄만 남긴다.
const firstLine = (errors) => {
  const msg = errors?.[0]?.message;
  return msg ? String(msg).split("\n")[0].trim().slice(0, 160) : undefined;
};

export default class TestMetricsReporter {
  /** @param {{ mode?: "test" | "eval" }} [options] eval: AI 정확도 평가(vitest.eval.config.ts) 결과를 기록 */
  constructor(options = {}) {
    this.mode = options.mode ?? "test";
  }

  onInit(vitest) {
    this.root = vitest.config?.root ?? process.cwd();
  }

  async onTestRunEnd(testModules, _unhandledErrors, reason) {
    if (!recordingEnabled() || reason === "interrupted") return;
    if (this.mode === "eval") return this.recordEvalRun(testModules);

    const files = [];
    for (const mod of testModules) {
      const file = toRepoPath(mod.moduleId);
      const feature = featureOf(file);
      const tests = [];
      for (const tc of mod.children.allTests()) {
        const result = tc.result();
        if (result.state === "pending") continue;
        tests.push({
          name: tc.fullName,
          feature,
          state: result.state,
          durationMs: tc.diagnostic()?.duration ?? 0,
          error: result.state === "failed" ? firstLine(result.errors) : undefined,
        });
      }
      // 불러오다 실패한 테스트 파일은 테스트가 0개로 보이므로, 실패 1건으로 남긴다.
      if (tests.length === 0 && mod.state() === "failed") {
        tests.push({
          name: "(테스트 파일 불러오기 실패)",
          feature,
          state: "failed",
          durationMs: 0,
          error: firstLine(mod.errors()),
        });
      }
      if (tests.length) files.push({ file, tests });
    }
    if (!files.length) return;

    try {
      const { label, summary } = await recordRun({ package: toRepoPath(this.root), files });
      const pct = (v) => (v == null ? "—" : `${v.toFixed(1)}%`);
      console.log(
        `\n[test-metrics] ${label} 기록 · 정확도 ${pct(summary.accuracy)} · 신뢰성 ${pct(summary.reliability)}` +
          ` (반복 ${summary.runs}회, 불안정 ${summary.flaky}건) → docs/test-metrics/README.md`,
      );
    } catch (err) {
      // 기록 실패가 테스트 결과를 바꾸지 않도록 경고만 남긴다.
      console.warn(`[test-metrics] 기록하지 못했습니다: ${err?.message ?? err}`);
    }
  }

  /** AI 평가: 각 평가 테스트가 task.meta.aiEval 에 실은 결과를 기록한다. 건너뛰거나 실패한 평가는 이유를 남긴다. */
  async recordEvalRun(testModules) {
    const evals = [];
    for (const mod of testModules) {
      const file = toRepoPath(mod.moduleId);
      const tests = [...mod.children.allTests()];
      if (tests.length === 0 && mod.state() === "failed") {
        evals.push({ key: file, file, feature: featureOf(file), title: path.basename(file), state: "failed", error: firstLine(mod.errors()) });
      }
      for (const tc of tests) {
        const result = tc.result();
        if (result.state === "pending") continue;
        const meta = tc.meta()?.aiEval;
        evals.push({
          key: `${file} > ${tc.fullName}`,
          file,
          feature: meta?.feature ?? featureOf(file),
          // 건너뛰거나 실패해 결과가 없으면 describe("AI 정확도 평가: <제목>") 의 제목을 쓴다
          title: meta?.title ?? tc.parent?.name?.split(": ")[1] ?? tc.name,
          state: result.state,
          ...(meta ? { result: meta } : {}),
          ...(result.state === "failed" ? { error: firstLine(result.errors) } : {}),
          ...(result.state === "skipped" && result.note ? { note: result.note } : {}),
        });
      }
    }
    if (!evals.length) return;
    try {
      const { label } = await recordEvals(evals);
      console.log(`\n[test-metrics] ${label} AI 정확도 평가 ${evals.filter((e) => e.result).length}건 기록 → docs/test-metrics/README.md`);
    } catch (err) {
      console.warn(`[test-metrics] AI 평가를 기록하지 못했습니다: ${err?.message ?? err}`);
    }
  }
}
