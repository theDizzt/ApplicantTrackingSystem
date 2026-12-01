// 반복 실행: 같은 코드로 테스트·AI 평가를 여러 번 돌려 결과가 흔들리는지 기록한다.
//   pnpm run test:metrics                     # 기능 테스트, 모든 패키지 3회
//   pnpm run test:metrics -- --runs 5         # 5회
//   pnpm run test:metrics -- --only api-server
//   pnpm run test:metrics -- --report         # 테스트 없이 README.md 만 다시 만들기
//   pnpm run eval                             # AI 정확도 평가 1회 (실제 API 호출 → 비용)
//   pnpm run eval -- --runs 3                 # 3회 반복해 점수 평균·표준편차(AI 응답의 흔들림) 기록
//   pnpm run eval -- --only stt               # 평가 하나만 (stt, ocr, spellcheck, similarity)
// 실제 기록은 각 패키지 vitest 설정에 등록된 리포터(vitest-reporter.mjs)가 한다.

import { spawnSync } from "node:child_process";
import path from "node:path";
import { REPO_ROOT, renderReport } from "./store.mjs";

// 패키지 폴더 → 그 패키지의 "test" 스크립트와 같은 vitest 인자. pnpm 없이도 돌도록 vitest를 직접 부른다.
const PACKAGES = {
  "api-server": ["run"],
  "job-doc-check": ["run", "--config", "vitest.config.ts"],
};
const EVALS = ["stt", "ocr", "spellcheck", "similarity"];

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

if (args.includes("--report")) {
  renderReport();
  console.log("[test-metrics] docs/test-metrics/README.md 를 다시 만들었습니다.");
  process.exit(0);
}

const evalMode = args.includes("--eval");
const defaultRuns = evalMode ? Number(process.env.EVAL_RUNS ?? 1) : Number(process.env.TEST_METRICS_RUNS ?? 3);
const runs = Math.max(1, Number(opt("--runs") ?? defaultRuns) || 1);
const only = opt("--only");

/** @type {[string, string, string[]][]} [이름, 패키지 폴더, vitest 인자] */
let targets;
if (evalMode) {
  if (only && !EVALS.includes(only)) {
    console.error(`알 수 없는 평가: ${only} (가능: ${EVALS.join(", ")})`);
    process.exit(2);
  }
  const files = only ? [`src/evals/${only}.eval.ts`] : [];
  targets = [["AI 평가", "api-server", ["run", "--config", "vitest.eval.config.ts", ...files]]];
} else {
  targets = Object.entries(PACKAGES)
    .filter(([short]) => !only || short === only)
    .map(([short, vitestArgs]) => [short, short, vitestArgs]);
  if (!targets.length) {
    console.error(`알 수 없는 패키지: ${only} (가능: ${Object.keys(PACKAGES).join(", ")})`);
    process.exit(2);
  }
}

let failedRuns = 0;
for (let i = 1; i <= runs; i++) {
  for (const [label, pkg, vitestArgs] of targets) {
    console.log(`\n=== [test-metrics] ${label} ${i}/${runs}회 ===`);
    const cwd = path.join(REPO_ROOT, "artifacts", pkg);
    const r = spawnSync(process.execPath, [path.join(cwd, "node_modules", "vitest", "vitest.mjs"), ...vitestArgs], {
      cwd,
      stdio: "inherit",
      env: { ...process.env, TEST_METRICS: process.env.TEST_METRICS ?? "1" },
    });
    if (r.status !== 0) failedRuns++;
  }
}

console.log(`\n[test-metrics] ${runs}회 반복 완료 (실패한 실행 ${failedRuns}건). 결과: docs/test-metrics/README.md`);
process.exit(failedRuns ? 1 : 0);
