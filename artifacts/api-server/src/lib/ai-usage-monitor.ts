// ── AI 요청 사용량 모니터 (관리자 사이드바 위젯용) ───────────────────────────
// 이 프로세스의 공용 AI 대기열(openai.ts limitedFetch)을 지나는 요청을
// 분 단위 버킷(최근 60분)으로 집계한다. 메모리에만 두며 재시작하면 초기화된다.
// AI 동시 실행 제한 자체가 프로세스 단위이므로 집계도 프로세스 단위로 맞춘다.

export type AIRequestOutcome =
  | "success"     // 2xx
  | "client_error" // 4xx (차단 403 포함)
  | "server_error" // 5xx (예비 모델 재시도 후에도 실패)
  | "network_error" // 응답 없이 예외
  | "rejected";    // 차단 쉬는 시간이라 AI 서버에 보내지 않고 거절

const BUCKET_MS = 60_000;
const WINDOW_BUCKETS = 60;
const RECENT_ERRORS = 5;

interface Bucket {
  minute: number; // epoch 분
  requests: number;
  errors: number;
  rejected: number;
  latencyTotalMs: number;
  latencyCount: number;
  inputTokens: number;
  outputTokens: number;
}

export interface AIRecentError {
  at: string;
  outcome: Exclude<AIRequestOutcome, "success">;
  status?: number;
}

const buckets = new Map<number, Bucket>();
const recentErrors: AIRecentError[] = [];
const startedAt = Date.now();
let totalRequests = 0;

function bucketFor(now: number): Bucket {
  const minute = Math.floor(now / BUCKET_MS);
  let b = buckets.get(minute);
  if (!b) {
    b = { minute, requests: 0, errors: 0, rejected: 0, latencyTotalMs: 0, latencyCount: 0, inputTokens: 0, outputTokens: 0 };
    buckets.set(minute, b);
    // 창 밖의 오래된 버킷 정리 (최대 WINDOW_BUCKETS개 유지)
    for (const key of buckets.keys()) {
      if (key <= minute - WINDOW_BUCKETS) buckets.delete(key);
    }
  }
  return b;
}

export function recordAIRequest(
  outcome: AIRequestOutcome,
  opts: { status?: number; latencyMs?: number; now?: number } = {},
): void {
  const now = opts.now ?? Date.now();
  const b = bucketFor(now);
  if (outcome === "rejected") {
    b.rejected += 1;
  } else {
    b.requests += 1;
    totalRequests += 1;
    if (outcome !== "success") b.errors += 1;
    if (typeof opts.latencyMs === "number") {
      b.latencyTotalMs += opts.latencyMs;
      b.latencyCount += 1;
    }
  }
  if (outcome !== "success") {
    recentErrors.unshift({ at: new Date(now).toISOString(), outcome, ...(opts.status ? { status: opts.status } : {}) });
    recentErrors.length = Math.min(recentErrors.length, RECENT_ERRORS);
  }
}

export function recordAITokens(inputTokens: number, outputTokens: number, now: number = Date.now()): void {
  const b = bucketFor(now);
  b.inputTokens += Math.max(0, inputTokens || 0);
  b.outputTokens += Math.max(0, outputTokens || 0);
}

export interface AIUsageSnapshot {
  /** 분당 요청 수 (오래된 것 → 최근, 길이 WINDOW 분) */
  perMinute: number[];
  lastMinute: { requests: number; errors: number; rejected: number };
  lastHour: {
    requests: number;
    errors: number;
    rejected: number;
    avgLatencyMs: number | null;
    inputTokens: number;
    outputTokens: number;
  };
  totalRequests: number;
  since: string;
  recentErrors: AIRecentError[];
}

export function getAIUsageSnapshot(now: number = Date.now(), sparkMinutes = 30): AIUsageSnapshot {
  const current = Math.floor(now / BUCKET_MS);
  const hour = { requests: 0, errors: 0, rejected: 0, latencyTotalMs: 0, latencyCount: 0, inputTokens: 0, outputTokens: 0 };
  for (const b of buckets.values()) {
    if (b.minute <= current - WINDOW_BUCKETS || b.minute > current) continue;
    hour.requests += b.requests;
    hour.errors += b.errors;
    hour.rejected += b.rejected;
    hour.latencyTotalMs += b.latencyTotalMs;
    hour.latencyCount += b.latencyCount;
    hour.inputTokens += b.inputTokens;
    hour.outputTokens += b.outputTokens;
  }
  const perMinute: number[] = [];
  for (let m = current - sparkMinutes + 1; m <= current; m += 1) {
    const b = buckets.get(m);
    perMinute.push(b ? b.requests + b.rejected : 0);
  }
  const last = buckets.get(current);
  return {
    perMinute,
    lastMinute: { requests: last?.requests ?? 0, errors: last?.errors ?? 0, rejected: last?.rejected ?? 0 },
    lastHour: {
      requests: hour.requests,
      errors: hour.errors,
      rejected: hour.rejected,
      avgLatencyMs: hour.latencyCount ? Math.round(hour.latencyTotalMs / hour.latencyCount) : null,
      inputTokens: hour.inputTokens,
      outputTokens: hour.outputTokens,
    },
    totalRequests,
    since: new Date(startedAt).toISOString(),
    recentErrors: [...recentErrors],
  };
}

/** 테스트용 초기화 */
export function resetAIUsageForTest(): void {
  buckets.clear();
  recentErrors.length = 0;
  totalRequests = 0;
}
