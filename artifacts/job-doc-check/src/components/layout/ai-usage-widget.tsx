import { Link } from "wouter"
import { useQuery } from "@tanstack/react-query"
import { Activity } from "lucide-react"
import { cn } from "@/lib/utils"

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "")

export interface AIUsageResponse {
  queue: { active: number; waiting: number; maxConcurrency: number; blockedUntil: string | null }
  usage: {
    perMinute: number[]
    lastMinute: { requests: number; errors: number; rejected: number }
    lastHour: {
      requests: number
      errors: number
      rejected: number
      avgLatencyMs: number | null
      inputTokens: number
      outputTokens: number
    }
    totalRequests: number
    since: string
    recentErrors: { at: string; outcome: string; status?: number }[]
  }
  health: { ok: boolean; code: string; checkedAt: string } | null
}

async function fetchAIUsage(): Promise<AIUsageResponse> {
  const res = await fetch(`${BASE}/api/admin/ai-usage`, { credentials: "include" })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

function fmtTokens(n: number) {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(1, ...values)
  return (
    <div className="flex h-6 items-end gap-px" aria-hidden>
      {values.map((v, i) => (
        <div
          key={i}
          className={cn("flex-1 rounded-sm", v > 0 ? "bg-primary/70" : "bg-muted")}
          style={{ height: `${Math.max(8, (v / max) * 100)}%` }}
        />
      ))}
    </div>
  )
}

/** 관리자 계정에만 보이는 AI 요청 모니터 (10초마다 갱신) */
export function AIUsageWidget({ onNavigate }: { onNavigate?: () => void }) {
  const { data, isError } = useQuery({
    queryKey: ["admin", "ai-usage"],
    queryFn: fetchAIUsage,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
    retry: false,
  })

  const blockedMin = data?.queue.blockedUntil
    ? Math.max(1, Math.ceil((new Date(data.queue.blockedUntil).getTime() - Date.now()) / 60_000))
    : 0

  let status: { label: string; dot: string }
  if (isError || !data) status = { label: isError ? "조회 실패" : "불러오는 중", dot: "bg-slate-400" }
  else if (blockedMin) status = { label: `차단됨 · 약 ${blockedMin}분`, dot: "bg-rose-500" }
  else if (data.health && !data.health.ok) status = { label: "AI 서버 이상", dot: "bg-amber-500" }
  else if (data.queue.active > 0) status = { label: "처리 중", dot: "bg-emerald-500 animate-pulse" }
  else status = { label: "정상", dot: "bg-emerald-500" }

  const hour = data?.usage.lastHour

  return (
    <Link
      href="/admin"
      onClick={onNavigate}
      className="mt-3 block rounded-lg border bg-muted/30 p-3 text-xs transition-colors hover:bg-muted/60"
      aria-label="AI 요청 모니터 — 관리자 페이지로 이동"
    >
      <div className="mb-2 flex items-center gap-1.5 font-semibold text-foreground">
        <Activity className="h-3.5 w-3.5" />
        AI 요청 모니터
        <span className="ml-auto flex items-center gap-1 font-medium text-muted-foreground">
          <span className={cn("h-2 w-2 rounded-full", status.dot)} />
          {status.label}
        </span>
      </div>

      {data && hour ? (
        <>
          <Sparkline values={data.usage.perMinute} />
          <div className="mt-1 text-[10px] text-muted-foreground">최근 30분 · 분당 요청</div>
          <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1">
            <dt className="text-muted-foreground">진행 / 대기</dt>
            <dd className="text-right font-medium tabular-nums">
              {data.queue.active}/{data.queue.maxConcurrency} · {data.queue.waiting}
            </dd>
            <dt className="text-muted-foreground">1시간 요청</dt>
            <dd className="text-right font-medium tabular-nums">{hour.requests}</dd>
            <dt className="text-muted-foreground">오류 / 거절</dt>
            <dd className={cn("text-right font-medium tabular-nums", (hour.errors || hour.rejected) && "text-rose-600")}>
              {hour.errors} / {hour.rejected}
            </dd>
            <dt className="text-muted-foreground">평균 응답</dt>
            <dd className="text-right font-medium tabular-nums">
              {hour.avgLatencyMs == null ? "-" : `${(hour.avgLatencyMs / 1000).toFixed(1)}초`}
            </dd>
            <dt className="text-muted-foreground">토큰 (입/출)</dt>
            <dd className="text-right font-medium tabular-nums">
              {fmtTokens(hour.inputTokens)} / {fmtTokens(hour.outputTokens)}
            </dd>
          </dl>
        </>
      ) : null}
    </Link>
  )
}
