import { useCallback, useEffect, useState } from 'react'
import { useDismissible } from '@/components/board-columns'
import { PrChip, PrDetails } from '@/components/pr-status-panel'
import { StatusMark } from '@/components/task-progress'
import { useAttention } from '@/lib/attention-context'
import { ago, cardState, cardStateMark, type CardState } from '@/lib/card-state'
import { useSeenPrComments } from '@/lib/seen-pr-comments'
import { usePrPanel } from '@/lib/use-pr-panel'
import { cn } from '@/lib/utils'
import type { Task, TaskProgress } from '@/lib/types'

const PILL_TONE: Record<CardState['kind'], string> = {
  working: 'bg-primary/15 text-primary',
  background: 'bg-primary/15 text-primary',
  handoff: 'bg-primary/15 text-primary',
  stuck: 'bg-warning/15 text-warning',
  verifying: 'bg-primary/15 text-primary',
  verify_needs_you: 'bg-warning/15 text-warning',
  quota: 'bg-warning/15 text-warning',
  stopped: 'bg-muted text-foreground/80',
}

function stateDetail(state: CardState, progress: TaskProgress | null): string | null {
  switch (state.kind) {
    case 'working':
      return state.detail ?? null
    case 'background': {
      const when = ago(state.at)
      return `回合已結束${when ? `（${when}）` : ''}，它在背景啟動的工作還沒回報`
    }
    case 'handoff':
    case 'stuck':
    case 'verify_needs_you':
      return state.detail ?? null
    case 'verifying':
      return null
    case 'quota':
      return `${state.detail ? `${state.detail}，` : ''}恢復後 VibeFlow 會自動接著做`
    case 'stopped': {
      const when = ago(state.at)
      return progress && when ? `${when}結束回合` : null
    }
  }
}

/** Where a running card stands, one line above its terminal. */
export function ResumeSummary({ task, progress }: { task: Task; progress: TaskProgress | null }) {
  const state = cardState(task, progress)
  const mark = cardStateMark(state)
  const passed = task.tasteVerify?.status === 'passed' && state.kind !== 'verifying' && state.kind !== 'verify_needs_you'
  const detail = [stateDetail(state, progress), passed ? '驗收通過' : null].filter(Boolean).join('・') || null
  const note = state.kind !== 'stuck' ? task.statusNote?.reason : undefined
  const pr = usePrPanel(task.id)
  const seen = useSeenPrComments()[task.id]
  const [prOpen, setPrOpen] = useState(false)
  const commentsRequest = useAttention().commentsRequest
  useEffect(() => {
    if (commentsRequest?.taskId === task.id) setPrOpen(true)
  }, [commentsRequest, task.id])
  const closePr = useCallback(() => setPrOpen(false), [])
  const prRef = useDismissible(prOpen, closePr)

  return (
    <section aria-label="接續摘要" className="shrink-0 border-b border-border bg-card/60">
      <div className="flex min-w-0 items-center gap-2.5 px-4 py-2">
        <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full py-0.5 pl-2 pr-2.5 text-xs font-semibold', PILL_TONE[state.kind])}>
          <StatusMark {...mark} />
          {state.label}
        </span>
        {detail && <span className="min-w-0 truncate text-xs text-muted-foreground" title={detail}>{detail}</span>}
        {note && <span className="min-w-0 truncate text-xs text-muted-foreground" title={note}>· {note}</span>}
        <div ref={prRef} className="relative ml-auto flex min-w-0">
          <PrChip
            panel={pr}
            seen={seen}
            expanded={prOpen}
            onToggle={() => setPrOpen((open) => !open)}
            canHavePr={task.role !== 'master' && !task.noBranch && !task.inPlace}
          />
          {prOpen && <PrDetails taskId={task.id} panel={pr} seen={seen} />}
        </div>
      </div>
    </section>
  )
}
