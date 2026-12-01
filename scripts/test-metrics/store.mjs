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
 * 같은 평가 설정(모델·서버·평가 대상 코드·데이터·표본 수 = result.configHash)으로 여러 번 평가하면
 * 점수를 모아 평균·표준편차·범위로 보여 준다(AI 응답의 흔들림 = 신뢰성). 설정이 바뀌면 새로 모은다.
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
      // 무효 회차(AI 서버 차단·호출 성공률 미달)는 품질이 아니라 장애를 잰 것이므로
      // 점수 통계·대표 결과에 넣지 않고 invalidRuns 에만 남긴다. valid 가 없는 예전 기록은 유효로 본다.
      const valid = e.result ? e.result.valid !== false : false;
      const configHash = valid ? e.result.configHash : old?.configHash;
      const sameConfig = old && old.configHash === configHash;
      const scores = sameConfig ? [...(old.scores ?? [])] : [];
      if (valid) scores.push(e.result.score);
      const invalidRuns = [...(old?.invalidRuns ?? [])];
      if (e.result && !valid) {
        invalidRuns.push({
          at: now,
          reason: e.result.invalidReason,
          succeeded: e.result.succeeded,
          samples: e.result.samples,
          configHash: e.result.configHash,
        });
      }
      const rec = {
        feature: e.feature,
        title: e.title,
        file: e.file,
        state: e.state,
        lastRunAt: now,
        fingerprint: state.fingerprint,
        configHash,
        scores,
        result: valid ? e.result : old?.result,
        invalidRuns: invalidRuns.slice(-20),
      };
      if (e.error) rec.error = e.error;
      if (e.note) rec.note = e.note;
      if (!rec.result) delete rec.result;
      if (!rec.invalidRuns.length) delete rec.invalidRuns;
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
      aiEvals: Object.fromEntries(evals.map((e) => [e.title, historyEntry(e)])),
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
  lines.push("| 항목 | 뜻 |", "|---|---|");
  lines.push("| **점수 [95% CI]** | 대표 지표(0~100, 높을수록 좋음)와 부트스트랩 95% 신뢰구간. 표본을 다시 뽑아도 점수가 대체로 이 범위 안에 든다는 뜻 |");
  lines.push("| **반복 평가** | 같은 평가 설정으로 여러 번 평가한 점수의 평균 ± 표준편차 (AI 응답의 흔들림). `pnpm run eval -- --runs 3` |");
  lines.push("| **이전 대비** | ▲/▼ 신뢰구간이 겹치지 않는 의미 있는 변화 · ≈ 구간이 겹쳐 우연일 수 있는 차이 · ⚙ 평가 설정이 바뀜 |");
  lines.push("| **호출 성공률** | 오류 없이 결과를 낸 표본 ÷ 전체 표본과 윌슨 95% 신뢰구간 (AI 호출 신뢰성) |");
  lines.push("| **무효 회차** | AI 서버 차단으로 중단됐거나 호출 성공률이 90% 미만인 회차. 일부 표본만으로 낸 점수라 점수·반복 통계·추이에서 빼고 횟수만 센다 |");
  lines.push("| **설정** | 모델 · AI 서버 · 평가 대상 코드(프롬프트 포함) 해시 · 데이터 · 표본 수를 묶은 지문. 같으면 점수 차이는 AI의 흔들림, 다르면 설정 변경의 영향 |", "");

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
  /** 이 업데이트보다 앞에서 같은 평가를 마지막으로 측정한 결과 */
  const previousEval = (title, update) => {
    const idx = history.findIndex((h) => h.update === update);
    for (let i = idx - 1; i >= 0; i--) if (history[i].aiEvals[title]) return history[i].aiEvals[title];
    return null;
  };

  if (!latestEval.size) {
    lines.push("아직 평가 기록이 없습니다. `pnpm run eval`을 실행하세요.", "");
  } else {
    lines.push("### 평가별 최신 결과", "");
    lines.push("| 기능 | 평가 | 점수 [95% CI] | 반복 평가 | 이전 대비 | 호출 성공률 | 세부 지표 | 설정 | 데이터 (표본) | 측정 |");
    lines.push("|---|---|---:|---|---|---:|---|---|---|---|");
    const entries = [...latestEval.values()].sort((a, b) => byFeatureOrder(a.feature, b.feature));
    for (const e of entries) {
      const r = e.result;
      const status =
        e.state === "skipped" ? `건너뜀: ${e.note ?? ""}` : e.state === "failed" ? `실패: ${e.error ?? ""}` : "";
      if (!r) {
        lines.push(`| ${e.feature} | ${e.title} | — | — | — | — | — | — | — | ${e.update} ${escapeCell(status)}${invalidNote(e)} |`);
        continue;
      }
      const details = Object.entries(r.details ?? {})
        .filter(([k]) => k !== "errors")
        .map(([k, v]) => `${DETAIL_LABELS[k] ?? k} ${v}`)
        .join(", ");
      const repeat = repeatStats(e.scores);
      const repeatCell = repeat && repeat.n > 1
        ? `${repeat.mean.toFixed(1)} ± ${repeat.sd.toFixed(1)}<br><sub>${repeat.n}회, ${repeat.min.toFixed(1)}~${repeat.max.toFixed(1)}</sub>`
        : "1회";
      const cmp = compareEval(previousEval(e.title, e.resultUpdate), historyEntry(e));
      const success = `${fmtPct(successRate(r))}${r.successCi ? `<br><sub>${fmtRange(r.successCi)}</sub>` : ""}`;
      const config = `${escapeCell(r.model ?? "")}${r.configHash ? `<br><sub>${escapeCell(r.endpoint ?? "")} · \`${r.configHash}\`</sub>` : ""}`;
      // 무효 회차는 이유가 길어 실패 메시지 대신 무효 요약만 보여 준다
      const shownStatus = e.state === "failed" && e.invalidRuns?.length ? "" : status;
      const measured = `${e.resultUpdate}${shownStatus ? ` (최근 실행 ${e.update} ${shownStatus})` : ""}`;
      lines.push(
        `| ${e.feature} | ${e.title} | **${r.score.toFixed(1)}** ${r.ci ? `[${fmtRange(r.ci)}]` : ""}<br><sub>${r.scoreLabel}</sub> | ${repeatCell} | ${escapeCell(cmp.text)} | ${success} | ${escapeCell(details)} | ${config} | [${r.dataset}](${r.datasetUrl}) ${r.split} (${r.samples}) | ${escapeCell(measured)}${invalidNote(e)} |`,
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
      lines.push(`### 업데이트별 추이 (점수 [95% CI], 최근 ${evalHistory.length}개)`, "");
      lines.push(`| 평가 | ${evalHistory.map((h) => h.update.replace("Update ", "#")).join(" | ")} |`);
      lines.push(`|---|${evalHistory.map(() => "---:").join("|")}|`);
      for (const e of entries) {
        const cells = evalHistory.map((h) => {
          const m = h.aiEvals[e.title];
          if (!m) return "—";
          const mark = compareEval(previousEval(e.title, h.update), m).mark;
          return `${m.score.toFixed(1)}${m.ci ? ` [${fmtRange(m.ci)}]` : ""}${mark ? ` ${mark}` : ""}`;
        });
        lines.push(`| ${e.title} | ${cells.join(" | ")} |`);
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

/** 최신 업데이트에서 무효로 처리된 회차 요약 */
function invalidNote(e) {
  const runs = e.invalidRuns ?? [];
  if (!runs.length) return "";
  return `<br><sub>⚠ 무효 ${runs.length}회 (${escapeCell(e.update)}) — 최근: ${escapeCell(runs.at(-1).reason ?? "")}</sub>`;
}

/** 업데이트 기록의 평가 항목 → history.json 에 남기는 요약 */
function historyEntry(e) {
  const r = e.result;
  return {
    feature: e.feature,
    score: r.score,
    ci: r.ci ?? null,
    scoreLabel: r.scoreLabel,
    successRate: successRate(r),
    successCi: r.successCi ?? null,
    repeat: repeatStats(e.scores),
    samples: r.samples,
    model: r.model,
    endpoint: r.endpoint ?? null,
    configHash: r.configHash ?? null,
    dataset: r.dataset,
  };
}

function successRate(result) {
  return result.samples ? Math.round((result.succeeded / result.samples) * 1000) / 10 : null;
}

const fmtRange = ([lo, hi]) => `${lo.toFixed(1)}–${hi.toFixed(1)}`;

/** 같은 설정으로 반복 평가한 점수의 평균·표본 표준편차·범위 */
function repeatStats(scores) {
  if (!scores?.length) return null;
  const n = scores.length;
  const mean = scores.reduce((s, v) => s + v, 0) / n;
  const sd = n > 1 ? Math.sqrt(scores.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1)) : 0;
  const r = (v) => Math.round(v * 100) / 100;
  return { n, mean: r(mean), sd: r(sd), min: Math.min(...scores), max: Math.max(...scores) };
}

/**
 * 이전 측정과 비교. 두 95% 신뢰구간이 겹치지 않으면 의미 있는 변화로 본다(보수적인 기준이라 작은 변화는 ≈로 남는다).
 * 평가 설정 지문이 다르면 ⚙ 를 붙여 모델·코드·데이터 변경의 영향일 수 있음을 알린다.
 */
function compareEval(prev, cur) {
  if (!prev) return { mark: "", text: "첫 측정" };
  const diff = cur.score - prev.score;
  const delta = `${diff >= 0 ? "+" : ""}${diff.toFixed(1)}`;
  const configChanged = prev.configHash && cur.configHash && prev.configHash !== cur.configHash;
  const cfg = configChanged ? "⚙" : "";
  const cfgText = configChanged ? " · 평가 설정 변경" : !prev.configHash ? " · 이전 설정 기록 없음" : "";
  if (!prev.ci || !cur.ci) return { mark: cfg, text: `${delta} (신뢰구간 없음)${cfgText}` };
  const overlap = cur.ci[0] <= prev.ci[1] && prev.ci[0] <= cur.ci[1];
  if (overlap) return { mark: `≈${cfg}`, text: `≈ ${delta} (구간 겹침)${cfgText}` };
  return { mark: `${diff > 0 ? "▲" : "▼"}${cfg}`, text: `${diff > 0 ? "▲" : "▼"} ${delta} (의미 있는 ${diff > 0 ? "상승" : "하락"})${cfgText}` };
}
