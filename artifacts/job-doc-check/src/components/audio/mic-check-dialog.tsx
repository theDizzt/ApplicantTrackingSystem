import { useCallback, useEffect, useRef, useState } from "react"
import { AlertCircle, CheckCircle2, Loader2, Mic, RotateCcw, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { LiveWaveform } from "@/components/audio/live-waveform"
import { createAudioRecorder, openMicrophone } from "@/lib/audio-recording"
import {
  MIC_CHECK_AUTHOR,
  MIC_CHECK_MAX_SECONDS,
  MIC_CHECK_SENTENCE,
  alignSample,
  gradeAccuracy,
  markMicCheckDone,
  recognitionAccuracy,
  shouldAskMicCheck,
  type MicCheckGrade,
} from "@/lib/mic-check"
import { cn } from "@/lib/utils"

const BASE = import.meta.env.BASE_URL.replace(/\/$/, "")

/** 이보다 작은 소리만 들어왔으면 마이크 문제로 안내한다 (RMS, 0~1) */
const QUIET_PEAK_LEVEL = 0.03

type Step = "ready" | "recording" | "processing" | "result" | "error"

interface MicCheckResult {
  transcript: string
  accuracy: number
  grade: MicCheckGrade
  tooQuiet: boolean
}

const GRADE_VIEW: Record<MicCheckGrade, { label: string; className: string; tip: string }> = {
  good: {
    label: "잘 인식됩니다",
    className: "text-emerald-700 bg-emerald-50 border-emerald-200",
    tip: "이 환경 그대로 녹음하시면 됩니다.",
  },
  fair: {
    label: "대체로 인식되지만 일부를 놓쳤습니다",
    className: "text-amber-700 bg-amber-50 border-amber-200",
    tip: "마이크에 조금 더 가까이, 한 글자씩 또렷하게 말해 보세요. 주변 소음을 줄이면 더 좋아집니다.",
  },
  poor: {
    label: "인식이 잘 되지 않습니다",
    className: "text-rose-700 bg-rose-50 border-rose-200",
    tip: "주변이 시끄럽거나 다른 마이크가 선택되어 있을 수 있습니다. 조용한 곳으로 옮기거나 이어폰 마이크를 써 보세요.",
  },
}

async function uploadMicCheck(blob: Blob): Promise<string> {
  const type = blob.type || "audio/webm"
  const ext = type.includes("mp4") ? "mp4" : type.includes("ogg") ? "ogg" : "webm"
  const form = new FormData()
  form.append("audio", blob, `mic-check.${ext}`)
  const res = await fetch(`${BASE}/api/speech/mic-check`, { method: "POST", body: form, credentials: "include" })
  const body = await res.json().catch(() => ({})) as { transcript?: string; error?: string }
  if (!res.ok) throw new Error(body.error ?? "음성을 글로 옮기지 못했습니다. 잠시 후 다시 시도해주세요.")
  return body.transcript ?? ""
}

/** 녹음 중 가장 큰 소리 크기(RMS)를 잰다. 반환 함수로 측정을 멈추고 값을 얻는다 */
function measurePeak(stream: MediaStream): () => number {
  const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return () => 1
  const ctx = new AudioCtx()
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 1024
  ctx.createMediaStreamSource(stream).connect(analyser)
  const data = new Float32Array(analyser.fftSize)
  let peak = 0
  const timer = window.setInterval(() => {
    analyser.getFloatTimeDomainData(data)
    let sum = 0
    for (const v of data) sum += v * v
    peak = Math.max(peak, Math.sqrt(sum / data.length))
  }, 100)
  return () => {
    window.clearInterval(timer)
    void ctx.close().catch(() => {})
    return peak
  }
}

/**
 * 녹음 전에 샘플 문장을 읽게 해 마이크와 음성 인식 상태를 확인하는 창.
 * 언제든 건너뛸 수 있고, 계속하기·건너뛰기 모두 onContinue로 원래 하려던 녹음을 이어 간다.
 */
export function MicCheckDialog({
  open,
  onOpenChange,
  onContinue,
  continueLabel = "녹음 시작하기",
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onContinue: () => void
  /** 테스트 뒤 이어서 할 동작 이름 (직접 연 테스트면 "확인") */
  continueLabel?: string
}) {
  const [step, setStep] = useState<Step>("ready")
  const [seconds, setSeconds] = useState(0)
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [result, setResult] = useState<MicCheckResult | null>(null)
  const [error, setError] = useState("")
  const [alwaysSkip, setAlwaysSkip] = useState(false)

  const recorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const timerRef = useRef<number | null>(null)
  const stopPeakRef = useRef<(() => number) | null>(null)
  const discardRef = useRef(false)

  const cleanup = useCallback(() => {
    if (timerRef.current) window.clearInterval(timerRef.current)
    timerRef.current = null
    stopPeakRef.current?.()
    stopPeakRef.current = null
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      discardRef.current = true
      recorderRef.current.stop()
    }
    recorderRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setStream(null)
  }, [])

  // 창을 열 때마다 처음 상태로, 닫으면 마이크를 끈다
  useEffect(() => {
    if (open) {
      setStep("ready")
      setResult(null)
      setError("")
      setSeconds(0)
      setAlwaysSkip(false)
    } else {
      cleanup()
    }
  }, [open, cleanup])

  useEffect(() => cleanup, [cleanup])

  const stop = () => {
    if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop()
  }

  const start = async () => {
    setError("")
    setResult(null)
    try {
      const mic = await openMicrophone()
      streamRef.current = mic
      setStream(mic)
      stopPeakRef.current = measurePeak(mic)
      const recorder = createAudioRecorder(mic)
      recorderRef.current = recorder
      discardRef.current = false
      const chunks: Blob[] = []
      recorder.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data) }
      recorder.onstop = () => {
        const peak = stopPeakRef.current?.() ?? 1
        stopPeakRef.current = null
        if (timerRef.current) window.clearInterval(timerRef.current)
        timerRef.current = null
        streamRef.current?.getTracks().forEach((t) => t.stop())
        streamRef.current = null
        setStream(null)
        recorderRef.current = null
        if (discardRef.current) return
        setStep("processing")
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" })
        uploadMicCheck(blob)
          .then((transcript) => {
            const accuracy = recognitionAccuracy(MIC_CHECK_SENTENCE, transcript)
            setResult({ transcript, accuracy, grade: gradeAccuracy(accuracy), tooQuiet: peak < QUIET_PEAK_LEVEL })
            setStep("result")
          })
          .catch((err: unknown) => {
            setError(err instanceof Error ? err.message : "음성을 글로 옮기지 못했습니다.")
            setStep("error")
          })
      }
      recorder.start()
      setSeconds(0)
      setStep("recording")
      timerRef.current = window.setInterval(() => {
        setSeconds((s) => {
          if (s + 1 >= MIC_CHECK_MAX_SECONDS) stop()
          return s + 1
        })
      }, 1000)
    } catch {
      cleanup()
      setError("마이크를 사용할 수 없습니다. 브라우저 주소창의 마이크 권한을 허용하고, 마이크가 연결되어 있는지 확인해주세요.")
      setStep("error")
    }
  }

  const proceed = () => {
    cleanup()
    markMicCheckDone(alwaysSkip)
    onContinue() // 닫기보다 먼저: 닫기 처리에서 대기 중인 녹음 동작을 지우기 때문
    onOpenChange(false)
  }

  const busy = step === "processing"
  const grade = result ? GRADE_VIEW[result.grade] : null

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>마이크·음성 인식 테스트</DialogTitle>
          <DialogDescription>
            녹음 전에 아래 문장을 소리 내어 읽어 보세요. 실제 녹음과 같은 방식으로 받아 적어 얼마나 잘 인식되는지 알려 드립니다.
          </DialogDescription>
        </DialogHeader>

        <figure className="rounded-lg border bg-muted/40 p-4">
          <blockquote className="text-base font-medium leading-relaxed text-foreground">
            {result
              ? alignSample(MIC_CHECK_SENTENCE, result.transcript).map((c, i) => (
                  <span key={i} className={cn(!c.matched && "rounded-sm bg-rose-100 text-rose-700 underline decoration-wavy decoration-rose-400")}>
                    {c.char}
                  </span>
                ))
              : `“${MIC_CHECK_SENTENCE}”`}
          </blockquote>
          <figcaption className="mt-2 text-right text-xs text-muted-foreground">— {MIC_CHECK_AUTHOR}</figcaption>
        </figure>

        {step === "recording" && (
          <div className="space-y-2">
            <LiveWaveform stream={stream} height={56} />
            <p className="text-center text-xs text-muted-foreground">
              읽기를 마치면 <b>멈추기</b>를 눌러 주세요 · {MIC_CHECK_MAX_SECONDS - seconds}초 뒤 자동으로 멈춥니다
            </p>
          </div>
        )}

        {step === "processing" && (
          <div className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />받아 적는 중입니다…
          </div>
        )}

        {step === "result" && result && grade && (
          <div className="space-y-3 text-sm">
            <div className={cn("flex items-start gap-2 rounded-lg border p-3", grade.className)}>
              {result.grade === "good" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />}
              <div>
                <div className="font-semibold">인식 정확도 {result.accuracy}% · {grade.label}</div>
                <p className="mt-0.5 text-xs leading-relaxed">
                  {result.tooQuiet
                    ? "마이크 소리가 거의 들어오지 않았습니다. 마이크가 음소거되어 있거나 다른 장치가 선택되어 있지 않은지 확인해주세요."
                    : grade.tip}
                </p>
              </div>
            </div>
            <div>
              <div className="mb-1 text-xs font-medium text-muted-foreground">인식된 문장</div>
              <p className="rounded-md border bg-background p-2 leading-relaxed">
                {result.transcript || <span className="text-muted-foreground">(인식된 내용이 없습니다)</span>}
              </p>
            </div>
            <p className="text-xs text-muted-foreground">문장에서 <span className="rounded-sm bg-rose-100 px-0.5 text-rose-700">붉게 표시된 글자</span>는 인식되지 않은 부분입니다.</p>
          </div>
        )}

        {step === "error" && (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Checkbox checked={alwaysSkip} onCheckedChange={(v) => setAlwaysSkip(v === true)} />
          다음부터 이 테스트 건너뛰기
        </label>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button variant="ghost" onClick={proceed} disabled={busy || step === "recording"}>
            건너뛰기
          </Button>
          {step === "recording" ? (
            <Button variant="destructive" onClick={stop}>
              <Square className="mr-2 h-4 w-4 fill-current" />멈추기
            </Button>
          ) : step === "result" ? (
            <>
              <Button variant="outline" onClick={() => void start()}>
                <RotateCcw className="mr-2 h-4 w-4" />다시 테스트
              </Button>
              <Button onClick={proceed}>
                <Mic className="mr-2 h-4 w-4" />{continueLabel}
              </Button>
            </>
          ) : (
            <Button onClick={() => void start()} disabled={busy}>
              {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : step === "error" ? <RotateCcw className="mr-2 h-4 w-4" /> : <Mic className="mr-2 h-4 w-4" />}
              {step === "error" ? "다시 시도" : "테스트 녹음 시작"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * 녹음 버튼 앞에 테스트 창을 끼우는 훅.
 * `guard(action)`: 이번 탭에서 아직 테스트하지 않았으면 창을 띄우고, 계속/건너뛰기 후 action을 실행한다.
 */
export function useMicCheckGate(actionLabel = "녹음 시작하기") {
  const [open, setOpen] = useState(false)
  const [manual, setManual] = useState(false)
  const pendingRef = useRef<(() => void) | null>(null)

  const guard = useCallback((action: () => void) => {
    if (!shouldAskMicCheck()) {
      action()
      return
    }
    pendingRef.current = action
    setManual(false)
    setOpen(true)
  }, [])

  /** 건너뛰기를 골랐어도 언제든 직접 테스트할 수 있게 여는 함수 */
  const openTest = useCallback(() => {
    pendingRef.current = null
    setManual(true)
    setOpen(true)
  }, [])

  const dialog = (
    <MicCheckDialog
      open={open}
      continueLabel={manual ? "확인" : actionLabel}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next && pendingRef.current) pendingRef.current = null
      }}
      onContinue={() => {
        const action = pendingRef.current
        pendingRef.current = null
        action?.()
      }}
    />
  )

  return { guard, openTest, dialog }
}
