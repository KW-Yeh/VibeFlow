import { useState } from 'react'

import { SCOPE_LABELS, scopeSize } from '../../../packages/core/src/canvas'
import { CanvasDecisionBar } from '@/components/canvas/canvas-decision-bar'
import type { OpenItem } from '@/components/canvas/task-row'
import { Button } from '@/components/ui/button'
import { canvasApi } from '@/lib/api'
import { canvasAttentionItem, typeLabel, type CanvasDecisions, type FactoryItem } from '@/lib/canvas-view'
import type { CanvasState, PlanSchedule, Research } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'

/** The two ways to say yes to a plan, the one asked for at the start last and primary. */
export function confirmChoices(plan: Research, startable: number): PlanSchedule[] {
  if (!startable) return ['now']
  return plan.schedule === 'night' ? ['now', 'night'] : ['night', 'now']
}

export const confirmLabel = (schedule: PlanSchedule, startable: number, total: number) =>
  startable === 0 ? `確認，產出 ${total} 張任務` : schedule === 'night' ? `確認並排進夜班 ${startable} 張` : `確認並開始 ${startable} 張任務`

function PlanDecision({ plan, onOpen }: { plan: Research; onOpen: OpenItem }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const act = (run: () => Promise<unknown> | undefined) => {
    setBusy(true)
    setError(null)
    Promise.resolve(run()).catch((err: unknown) => setError(errorText(err))).finally(() => setBusy(false))
  }
  const proposals = plan.proposals ?? []
  const startable = proposals.filter((p) => p.loop).length
  const questions = plan.scope?.questions ?? []
  const ready = plan.status === 'awaiting_confirm'
  const reason = plan.kindHistory?.at(-1)?.reason
  return (
    <>
      <div className="text-lg font-semibold tracking-tight">
        {!ready ? '規劃停下來了，要繼續嗎？' : questions.length ? `規格好了，有 ${questions.length} 個假設要你確認` : '規格好了，請你確認'}
      </div>
      <div className="flex flex-col gap-1 text-sm">
        {!ready && <p className="break-words">{plan.waiting?.reason}{plan.waiting?.files?.length ? `：${plan.waiting.files.join('、')}` : ''}</p>}
        {ready && questions.map((q) => <p key={q.question} className="break-words">{q.question} <span className="text-muted-foreground">建議：</span>{q.suggestion}</p>)}
        {ready && (
          <p className="text-muted-foreground">
            {[plan.scope ? `範圍${SCOPE_LABELS[scopeSize(plan.scope, proposals.length)]}，預計改 ${plan.scope.files?.length ?? '？'} 個檔案` : null, reason ? `選這個流程的理由：${reason}` : null].filter(Boolean).join(' · ')}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => onOpen(plan.id)}>{ready ? '看內容或調整' : '看內容'}</Button>
        <fieldset disabled={busy} className="contents">
          {!ready && <Button size="sm" onClick={() => act(() => canvasApi()?.continueResearch({ researchId: plan.id }))}>繼續規劃</Button>}
          {ready && proposals.length > 0 && confirmChoices(plan, startable).map((schedule, i, all) => (
            <Button
              key={schedule}
              size="sm"
              variant={i === all.length - 1 ? 'default' : 'outline'}
              onClick={() => act(() => canvasApi()?.confirmResearch({ researchId: plan.id, proposals, start: true, schedule }))}
            >
              {confirmLabel(schedule, startable, proposals.length)}
            </Button>
          ))}
        </fieldset>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </>
  )
}

/** One thing only the person can settle: what, why, and the buttons that settle it. */
export function DecisionCard({ item, state, decisions, onOpen, connected }: { item: FactoryItem; state: CanvasState; decisions: CanvasDecisions; onOpen: OpenItem; connected: boolean }) {
  const asked = item.kind === 'task' ? canvasAttentionItem(item.task, decisions) : null
  return (
    <li data-canvas-decision={item.id} className="flex flex-col gap-3 rounded-xl border border-warning/50 bg-card px-4 py-4 sm:px-5">
      <button
        type="button"
        data-canvas-open={item.id}
        aria-label={`打開「${item.title}」`}
        onClick={() => onOpen(item.id)}
        className="self-start break-words rounded-sm text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="font-medium text-foreground">{item.title}</span> · {typeLabel(item, state.templates)} · {item.projectName}
      </button>
      <fieldset disabled={!connected} className="contents">
        {item.kind === 'plan' ? (
          <PlanDecision plan={item.plan} onOpen={onOpen} />
        ) : asked && (
          <>
            <CanvasDecisionBar card item={asked} message={item.task.waiting?.message} onOpenTerminal={() => onOpen(item.id, 'terminal')} />
            {item.task.waiting?.kind === 'adjust' && <Button size="sm" variant="ghost" className="self-start" onClick={() => onOpen(item.id)}>看規格差異</Button>}
          </>
        )}
      </fieldset>
    </li>
  )
}
