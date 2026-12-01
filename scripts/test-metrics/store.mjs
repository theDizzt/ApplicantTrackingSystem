// 테스트 품질 지표 저장소: 업데이트별 기록 파일 읽기·쓰기와 요약 문서(README.md) 생성.
//
// 지표 정의 (기능별로 묶어 계산, 건너뛴 테스트는 제외)
//   정확도 = 가장 최근 실행에서 통과한 테스트 / 전체 테스트
//   신뢰성 = 같은 코드 상태에서 반복 실행한 모든 회차에 매번 통과한 테스트 / 전체 테스트
//   불안정 = 같은 코드 상태에서 통과와 실패가 섞여 나온 테스트 수
// "같은 코드 상태"는 HEAD 커밋 + 작업 트리 변경 내용의 해시로 판단한다. 코드가 바뀌면 반복 횟수를 새로 센다.
//
// 업데이트 번호는 커밋 제목 "Update N"에서 읽는다. 커밋되지 않은 변경이 있으면 다음 업데이트(N+1)로 기록한다.
// TEST_METRICS_UPDATE=53 처럼 직접 정할 수도 있다.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FEATURES, OTHER_FEATURE } from "./features.mjs";

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const METRICS_DIR = path.join(REPO_ROOT, "docs", "test-metrics");
const UPDATES_DIR = path.join(METRICS_DIR, "updates");
const LOCK_DIR = path.join(METRICS_DIR, ".lock");
const METRICS_PATHSPEC = ":(exclude)docs/test-metrics";
const HISTORY_COLUMNS = 10;

/** 기록할지 여부: TEST_METRICS=0 이면 끄고, CI에서는 TEST_METRICS=1 일 때만 켠다. */
export function recordingEnabled() {
  const flag = process.env.TEST_METRICS;
  if (flag === "0" || flag === "false") return false;
  if (process.env.CI && flag !== "1" && flag !== "true") return false;
  return true;
}

function git(args) {
  return execFileSync("git", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** 현재 코드 상태(업데이트 번호, 기준 커밋, 코드 지문)를 구한다. */
export function currentCodeState() {
  let head = "unknown";
  let subjects = [];
  let dirty = false;
  const hash = createHash("sha1");
  try {
    head = git(["rev-parse", "--short", "HEAD"]).trim();
    subjects = git(["log", "-50", "--format=%s"]).split("\n");
    const status = git(["status", "--porcelain", "--", ".", METRICS_PATHSPEC]);
    dirty = status.trim().length > 0;
    hash.update(head);
    hash.update(git(["diff", "HEAD", "--", ".", METRICS_PATHSPEC]));
    const untracked = git(["ls-files", "--others", "--exclude-standard", "--", ".", METRICS_PATHSPEC])
      .split("\n")
      .filter(Boolean);
    for (const rel of untracked) {
      hash.update(rel);
      try {
        const abs = path.join(REPO_ROOT, rel);
        const st = fs.statSync(abs);
        hash.update(st.size > 5 * 1024 * 1024 ? `${st.size}:${st.mtimeMs}` : fs.readFileSync(abs));
      } catch {
        // 읽는 사이 지워진 파일은 무시
      }
    }
  } catch {
    hash.update(String(Date.now()));
  }

  let number = null;
  const override = process.env.TEST_METRICS_UPDATE;
  if (override && /\d+/.test(override)) {
    number = Number(override.match(/\d+/)[0]);
  } else {
    const found = subjects.map((s) => s.match(/^Update\s+(\d+)/i)).find(Boolean);
    // HEAD가 "Update N" 커밋이고 변경이 없으면 N, 그 밖에는 다음 업데이트(N+1)를 만드는 중으로 본다.
    if (found) number = Number(found[1]) + (dirty || !/^Update\s+\d+/i.test(subjects[0] ?? "") ? 1 : 0);
  }
  return {
    number,
    label: number == null ? "Update ?" : `Update ${number}`,
    baseCommit: head,
    inProgress: dirty,
    fingerprint: hash.digest("hex").slice(0, 16),
  };
}

function updateFile(number) {
  const name = number == null ? "update-unknown.json" : `update-${String(number).padStart(3, "0")}.json`;
  return path.join(UPDATES_DIR, name);
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n");
  fs.renameSync(tmp, file);
}

/** 두 패키지 테스트가 동시에 끝나도 기록이 섞이지 않도록 디렉터리 잠금을 건다. */
async function withLock(fn) {
  fs.mkdirSync(METRICS_DIR, { recursive: true });
  const deadline = Date.now() + 20_000;
  for (;;) {
    try {
      fs.mkdirSync(LOCK_DIR);
      break;
    } catch (err) {
      if (err.code !== "EEXIST") throw err;
      try {
        if (Date.now() - fs.statSync(LOCK_DIR).mtimeMs > 60_000) fs.rmSync(LOCK_DIR, { recursive: true, force: true });
      } catch {}
      if (Date.now() > deadline) throw new Error("test-metrics 잠금을 얻지 못했습니다");
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  try {
    return await fn();
  } finally {
    fs.rmSync(LOCK_DIR, { recursive: true, force: true });
  }
}

function openUpdate(file, state, now) {
  const data = readJson(file, null) ?? { update: state.label, number: state.number, firstRunAt: now };
  data.tests ??= {};
  data.evals ??= {};
  data.baseCommit = state.baseCommit;
  data.inProgress = state.inProgress;
  data.lastRunAt = now;
  return data;
}

/**
 * AI 정확도 평가 결과를 현재 업데이트 기록에 합친다.
 * 같은 코드 상태에서 여러 번 평가하면 점수를 모아 범위(최저~최고)로 보여 준다(AI 응답의 흔들림 = 신뢰성).
 * 건너뛰거나 실패한 평가는 이번 업데이트의 이전 결과를 남겨 두고 상태·이유만 바꾼다.
 * @param {{ key: string; file: string; feature: string; title: string; state: string; result?: any; error?: string; note?: string }[]} evals
 */
export async function recordEvals(evals) {
  const state = currentCodeState();
  return withLock(() => {
    const file = updateFile(state.number);
    const now = new Date().toISOString();
    const data = openUpdate(file, state, now);
    for (const e of evals) {
      const old = data.evals[e.key];
      const sameCode = old && old.fingerprint === state.fingerprint;
      const scores = sameCode ? [...(old.scores ?? [])] : [];
      if (e.result) scores.push(e.result.score);
      const rec = {
        feature: e.feature,
        title: e.title,
        file: e.file,
        state: e.state,
        lastRunAt: now,
        fingerprint: state.fingerprint,
        scores,
        result: e.result ?? old?.result,
      };
      if (e.error) rec.error = e.error;
      if (e.note) rec.note = e.note;
      if (!rec.result) delete rec.result;
      data.evals[e.key] = rec;
    }
    writeJson(file, data);
    renderReport();
    return { label: state.label };
  });
}

/**
 * 한 번의 테스트 실행 결과를 현재 업데이트 기록에 합친다.
 * @param {{ package: string; files: { file: string; tests: { name: string; feature: string; state: string; durationMs: number; error?: string }[] }[] }} run
 */
export async function recordRun(run) {
  const state = currentCodeState();
  return withLock(() => {
    const file = updateFile(state.number);
    const now = new Date().toISOString();
    const data = openUpdate(file, state, now);

    for (const { file: testFile, tests } of run.files) {
      // 이번에 실행한 파일의 기존 기록은 새 결과로 바꾼다(지워진 테스트가 남지 않도록).
      const previous = {};
      for (const [key, rec] of Object.entries(data.tests)) {
        if (rec.file === testFile) {
          previous[key] = rec;
          delete data.tests[key];
        }
      }
      for (const t of tests) {
        const key = `${testFile} > ${t.name}`;
        const old = previous[key];
        const sameCode = old && old.fingerprint === state.fingerprint;
        const rec = {
          feature: t.feature,
          package: run.package,
          file: testFile,
          name: t.name,
          state: t.state,
          durationMs: Math.round(t.durationMs * 10) / 10,
          lastRunAt: now,
          fingerprint: state.fingerprint,
          runs: sameCode ? old.runs : 0,
          passed: sameCode ? old.passed : 0,
          failed: sameCode ? old.failed : 0,
        };
        if (t.state === "passed" || t.state === "failed") {
          rec.runs += 1;
          rec[t.state] += 1;
        }
        if (t.error) rec.error = t.error;
        data.tests[key] = rec;
      }
    }

    // 더 이상 없는 테스트 파일의 기록은 지운다.
    for (const [key, rec] of Object.entries(data.tests)) {
      if (!fs.existsSync(path.join(REPO_ROOT, rec.file))) delete data.tests[key];
    }

    data.tests = Object.fromEntries(Object.entries(data.tests).sort(([a], [b]) => a.localeCompare(b)));
    data.summary = summarize(Object.values(data.tests));
    writeJson(file, data);
    renderReport();
    return { label: state.label, summary: data.summary.total };
  });
}

/** 테스트 기록 목록 → 지표 */
export function computeMetrics(records) {
  const counted = records.filter((r) => r.state === "passed" || r.state === "failed");
  const total = counted.length;
  const passed = counted.filter((r) => r.state === "passed").length;
  const stable = counted.filter((r) => r.state === "passed" && r.failed === 0 && r.passed === r.runs).length;
  const flaky = counted.filter((r) => r.passed > 0 && r.failed > 0).length;
  const runs = counted.length ? Math.min(...counted.map((r) => r.runs)) : 0;
  const duration = counted.reduce((s, r) => s + (r.durationMs || 0), 0);
  const pct = (n) => (total ? Math.round((n / total) * 1000) / 10 : null);
  return {
    tests: total,
    passed,
    failed: total - passed,
    skipped: records.length - total,
    accuracy: pct(passed),
    reliability: pct(stable),
    flaky,
    runs,
    avgDurationMs: total ? Math.round((duration / total) * 10) / 10 : 0,
  };
}

function summarize(records) {
  const byFeature = {};
  for (const r of records) (byFeature[r.feature] ??= []).push(r);
  const order = [...FEATURES.map((f) => f.name), OTHER_FEATURE];
  const features = {};
  for (const name of order) if (byFeature[name]) features[name] = computeMetrics(byFeature[name]);
  return { total: computeMetrics(records), features };
}

function loadAllUpdates() {
  if (!fs.existsSync(UPDATES_DIR)) return [];
  return fs
    .readdirSync(UPDATES_DIR)
    .filter((f) => /^update-.*\.json$/.test(f))
    .map((f) => readJson(path.join(UPDATES_DIR, f), null))
    .filter(Boolean)
    .sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity));
}

const fmtPct = (v) => (v == null ? "—" : `${v.toFixed(1)}%`);
const escapeCell = (s) => String(s ?? "").replace(/\|/g, "\\|");

/** history.json 과 README.md 를 모든 업데이트 기록에서 다시 만든다. */
export function renderReport() {
  const updates = loadAllUpdates();
  const order = [...FEATURES.map((f) => f.name), OTHER_FEATURE];
  const byFeatureOrder = (a, b) => order.indexOf(a) - order.indexOf(b);

  const history = updates.map((u) => {
    const tests = Object.values(u.tests ?? {});
    const evals = Object.values(u.evals ?? {}).filter((e) => e.result);
    return {
      update: u.update,
      number: u.number,
      baseCommit: u.baseCommit,
      inProgress: u.inProgress,
      lastRunAt: u.lastRunAt,
      ...(tests.length ? u.summary ?? summarize(tests) : { total: null, features: {} }),
      aiEvals: Object.fromEntries(
        evals.map((e) => [
          e.title,
          {
            feature: e.feature,
            score: e.result.score,
            scoreLabel: e.result.scoreLabel,
            successRate: successRate(e.result),
            scoreRange: scoreRange(e.scores),
            samples: e.result.samples,
            model: e.result.model,
            dataset: e.result.dataset,
          },
        ]),
      ),
    };
  });
  writeJson(path.join(METRICS_DIR, "history.json"), history);

  const lines = [];
  lines.push("# 테스트 품질 기록", "");
  lines.push("> 이 문서는 테스트·평가를 실행할 때마다 자동으로 다시 만들어집니다. 직접 고치지 마세요.");
  lines.push("> 생성: [`scripts/test-metrics`](../../scripts/test-metrics) · 원본 데이터: [`updates/`](updates) · [`history.json`](history.json)", "");
  lines.push("- [기능 테스트](#기능-테스트) — 기능별 테스트 통과율(정확도)과 반복 실행 안정성(신뢰성), `pnpm test`");
  lines.push("- [AI 정확도 평가](#ai-정확도-평가) — Hugging Face 검증 데이터로 실제 AI 기능을 채점, `pnpm run eval`", "");

  // ── 기능 테스트 ──
  lines.push("## 기능 테스트", "");
  lines.push("| 지표 | 계산 방법 |", "|---|---|");
  lines.push("| **정확도** | 가장 최근 실행에서 통과한 테스트 ÷ 전체 테스트 (건너뛴 테스트 제외) |");
  lines.push("| **신뢰성** | 같은 코드 상태로 반복 실행한 모든 회차에서 매번 통과한 테스트 ÷ 전체 테스트 |");
  lines.push("| **불안정** | 같은 코드 상태에서 통과·실패가 섞여 나온 테스트 수 |");
  lines.push("| **반복** | 같은 코드 상태에서 실행된 횟수(기능 안에서 가장 적은 값). 1회면 신뢰성은 정확도와 같으므로 `pnpm run test:metrics`로 반복 측정하세요 |", "");

  const testUpdates = updates.filter((u) => Object.keys(u.tests ?? {}).length);
  const latest = testUpdates.at(-1);
  if (!latest) {
    lines.push("아직 기록이 없습니다. `pnpm run test:metrics`를 실행하세요.", "");
  } else {
    const s = latest.summary ?? summarize(Object.values(latest.tests));
    lines.push(`### 최신: ${latest.update}${latest.inProgress ? " (커밋 전)" : ""}`, "");
    lines.push(`기준 커밋 \`${latest.baseCommit}\` · 마지막 실행 ${latest.lastRunAt}`, "");
    lines.push("| 기능 | 테스트 | 통과 | 실패 | 정확도 | 신뢰성 | 불안정 | 반복 | 평균 시간 |");
    lines.push("|---|---:|---:|---:|---:|---:|---:|---:|---:|");
    const row = (name, m) =>
      `| ${name} | ${m.tests} | ${m.passed} | ${m.failed} | ${fmtPct(m.accuracy)} | ${fmtPct(m.reliability)} | ${m.flaky} | ${m.runs}회 | ${m.avgDurationMs}ms |`;
    for (const [name, m] of Object.entries(s.features)) lines.push(row(name, m));
    lines.push(row("**전체**", s.total), "");

    const problems = Object.values(latest.tests).filter((r) => r.state === "failed" || (r.passed > 0 && r.failed > 0));
    if (problems.length) {
      lines.push("#### 실패·불안정 테스트", "");
      lines.push("| 기능 | 테스트 | 최근 결과 | 통과/반복 | 오류 |", "|---|---|---|---:|---|");
      for (const r of problems) {
        lines.push(
          `| ${r.feature} | \`${r.file}\` › ${escapeCell(r.name)} | ${r.state === "failed" ? "실패" : "통과"} | ${r.passed}/${r.runs} | ${escapeCell(r.error)} |`,
        );
      }
      lines.push("");
    }

    const recent = history.filter((h) => h.total).slice(-HISTORY_COLUMNS);
    const featureNames = [...new Set(recent.flatMap((h) => Object.keys(h.features)))].sort(byFeatureOrder);
    lines.push(`### 업데이트별 추이 (정확도 / 신뢰성, 최근 ${recent.length}개)`, "");
    lines.push(`| 기능 | ${recent.map((h) => h.update.replace("Update ", "#")).join(" | ")} |`);
    lines.push(`|---|${recent.map(() => "---:").join("|")}|`);
    const cell = (m) => (m ? `${fmtPct(m.accuracy)} / ${fmtPct(m.reliability)}` : "—");
    for (const name of featureNames) lines.push(`| ${name} | ${recent.map((h) => cell(h.features[name])).join(" | ")} |`);
    lines.push(`| **전체** | ${recent.map((h) => cell(h.total)).join(" | ")} |`);
    lines.push(`| 테스트 수 | ${recent.map((h) => h.total.tests).join(" | ")} |`, "");
  }

  // ── AI 정확도 평가 ──
  lines.push("## AI 정확도 평가", "");
  lines.push("Hugging Face 공개 검증 데이터의 정답과 실제 AI 기능(서비스와 같은 코드·프롬프트·모델)의 결과를 비교합니다.");
  lines.push("표본은 검증 세트 전체에서 고르게 뽑은 같은 행을 매번 쓰므로 업데이트끼리 비교할 수 있습니다. 실제 API를 호출하므로 비용이 듭니다.", "");
  lines.push("| 지표 | 계산 방법 |", "|---|---|");
  lines.push("| **점수** | 평가마다 대표 지표 (0~100, 높을수록 좋음). 문자 정확도 = 1 − CER(공백·문장부호를 뺀 글자 오류율) |");
  lines.push("| **호출 성공률** | 오류 없이 결과를 낸 표본 ÷ 전체 표본 (AI 호출 신뢰성) |");
  lines.push("| **점수 범위** | 같은 코드로 여러 번 평가했을 때 점수의 최저~최고 (AI 응답의 흔들림) |", "");

  // 평가마다 가장 최근에 결과가 있는 업데이트의 값을 보여 준다.
  const latestEval = new Map();
  for (const u of updates) {
    for (const e of Object.values(u.evals ?? {})) {
      const prev = latestEval.get(e.title);
      latestEval.set(e.title, {
        ...e,
        result: e.result ?? prev?.result,
        resultUpdate: e.result ? u.update : prev?.resultUpdate,
        scores: e.result ? e.scores : prev?.scores,
        update: u.update,
      });
    }
  }
  if (!latestEval.size) {
    lines.push("아직 평가 기록이 없습니다. `pnpm run eval`을 실행하세요.", "");
  } else {
    lines.push("### 평가별 최신 결과", "");
    lines.push("| 기능 | 평가 | 점수 | 호출 성공률 | 점수 범위 | 세부 지표 | 모델 | 데이터 (표본) | 측정 |");
    lines.push("|---|---|---:|---:|---|---|---|---|---|");
    const entries = [...latestEval.values()].sort((a, b) => byFeatureOrder(a.feature, b.feature));
    for (const e of entries) {
      const r = e.result;
      const status =
        e.state === "skipped" ? `건너뜀: ${e.note ?? ""}` : e.state === "failed" ? `실패: ${e.error ?? ""}` : "";
      if (!r) {
        lines.push(`| ${e.feature} | ${e.title} | — | — | — | — | — | — | ${e.update} ${escapeCell(status)} |`);
        continue;
      }
      const details = Object.entries(r.details ?? {})
        .filter(([k]) => k !== "errors")
        .map(([k, v]) => `${DETAIL_LABELS[k] ?? k} ${v}`)
        .join(", ");
      const measured = `${e.resultUpdate}${status ? ` (최근 실행 ${e.update} ${status})` : ""}`;
      lines.push(
        `| ${e.feature} | ${e.title} | **${r.score.toFixed(1)}**<br><sub>${r.scoreLabel}</sub> | ${fmtPct(successRate(r))} | ${scoreRange(e.scores) ?? "1회"} | ${escapeCell(details)} | ${escapeCell(r.model ?? "")} | [${r.dataset}](${r.datasetUrl}) ${r.split} (${r.samples}) | ${escapeCell(measured)} |`,
      );
    }
    lines.push("");

    const failures = entries.filter((e) => e.result?.details?.errors);
    if (failures.length) {
      lines.push("#### 호출 실패 원인", "");
      for (const e of failures) lines.push(`- ${e.title}: ${e.result.details.errors}`);
      lines.push("");
    }

    const evalHistory = history.filter((h) => Object.keys(h.aiEvals).length).slice(-HISTORY_COLUMNS);
    if (evalHistory.length) {
      lines.push(`### 업데이트별 추이 (점수 / 호출 성공률, 최근 ${evalHistory.length}개)`, "");
      lines.push(`| 평가 | ${evalHistory.map((h) => h.update.replace("Update ", "#")).join(" | ")} |`);
      lines.push(`|---|${evalHistory.map(() => "---:").join("|")}|`);
      for (const e of entries) {
        const cells = evalHistory.map((h) => h.aiEvals[e.title]);
        lines.push(`| ${e.title} | ${cells.map((m) => (m ? `${m.score.toFixed(1)} / ${fmtPct(m.successRate)}` : "—")).join(" | ")} |`);
      }
      lines.push("");
    }
  }

  fs.mkdirSync(METRICS_DIR, { recursive: true });
  fs.writeFileSync(path.join(METRICS_DIR, "README.md"), lines.join("\n"));
}

const DETAIL_LABELS = {
  cer: "CER",
  cerBefore: "교정 전 CER",
  cerAfter: "교정 후 CER",
  errorReduction: "오류 감소율",
  pearson: "피어슨",
  spearman: "스피어만",
  avgMs: "평균 ms",
  realtimeFactor: "처리시간/음성길이",
};

function successRate(result) {
  return result.samples ? Math.round((result.succeeded / result.samples) * 1000) / 10 : null;
}

function scoreRange(scores) {
  if (!scores || scores.length < 2) return null;
  return `${Math.min(...scores).toFixed(1)}~${Math.max(...scores).toFixed(1)} (${scores.length}회)`;
}
