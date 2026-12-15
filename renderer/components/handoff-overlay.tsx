import { useEffect, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { HANDOFF_STEP_LABELS, type PipelineHandoff, type PipelineHandoffStep } from '@/lib/pipeline'
import { cn } from '@/lib/utils'

const STEPS: PipelineHandoffStep[] = ['wrapping', 'waiting_slot', 'starting']

const EXPLAIN: Record<PipelineHandoffStep, string> = {
  wrapping: 'VibeFlow 正在檢查前一階段的回報與 commit。',
  waiting_slot: '這個階段的成員目前額滿，空出來就會自動開始，不用你處理。',
  starting: '新的 agent 正在冷啟動：載入專案說明、技能與交接摘要。它一開始動作，這裡就會換回終端機。',
}

function elapsed(since: number, now: number): string {
  const s = Math.max(0, Math.floor((now - since) / 1000))
  const m = Math.floor(s / 60)
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

/** Covers a pipeline card's terminal between two sessions, where the screen has nothing live to show. */
export function HandoffOverlay({ handoff, onDismiss }: { handoff: PipelineHandoff; onDismiss: () => void }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const at = STEPS.indexOf(handoff.step)

  return (
    <div
      role="status"
      aria-label="階段交接中"
      className="absolute inset-0 z-10 flex items-center justify-center bg-background/95 p-6"
    >
      <div className="flex w-full max-w-sm flex-col gap-4">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-primary">交接中</span>
          <h2 className="m-0 text-base font-semibold text-foreground">
            {handoff.from && handoff.to ? `${handoff.from} → ${handoff.to}` : handoff.from ?? handoff.to}
          </h2>
        </div>
        <ol className="m-0 flex list-none flex-col gap-2 p-0">
          {STEPS.map((step, i) => {
            const done = i < at
            const current = i === at
            return (
              <li
                key={step}
                aria-current={current ? 'step' : undefined}
                className={cn(
                  'flex items-center gap-2 text-sm',
                  current ? 'font-medium text-foreground' : done ? 'text-muted-foreground' : 'text-muted-foreground/60'
                )}
              >
                <span className="flex size-4 shrink-0 items-center justify-center">
                  {done ? (
                    <Check aria-hidden className="size-3.5" />
                  ) : current ? (
                    <Loader2 aria-hidden className="size-3.5 animate-spin text-primary motion-reduce:animate-none" />
                  ) : (
                    <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground/40" />
                  )}
                </span>
                <span>{HANDOFF_STEP_LABELS[step]}</span>
                {current && <span className="ml-auto font-mono text-xs tabular-nums text-muted-foreground">{elapsed(handoff.since, now)}</span>}
              </li>
            )
          })}
        </ol>
        <p className="m-0 text-xs leading-relaxed text-muted-foreground">{EXPLAIN[handoff.step]}</p>
        <Button variant="outline" size="sm" className="h-7 self-start px-2.5 text-xs" onClick={onDismiss}>
          先看終端機
        </Button>
      </div>
    </div>
  )
}
