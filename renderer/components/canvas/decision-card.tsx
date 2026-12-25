import { useEffect, useState } from 'react'

import { CanvasDecisionBar } from '@/components/canvas/canvas-decision-bar'
import { PlanQuestions } from '@/components/canvas/plan-questions'
import type { OpenItem } from '@/components/canvas/task-row'
import { MarkdownContent } from '@/components/markdown-content'
import { Button } from '@/components/ui/button'
import { canvasApi } from '@/lib/api'
import { attentionOf, confirmChoices, confirmLabel, planAsk, typeLabel, waitedFor, type CanvasDecisions, type FactoryItem } from '@/lib/canvas-view'
import { usePlanDraft } from '@/lib/plan-draft'
import type { CanvasState, Research, TaskProposal } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

/** What the person is about to say yes to, one click away instead of in the drawer. */
function PlanDigest({ plan, proposals, state }: { plan: Research; proposals: TaskProposal[]; state: CanvasState }) {
  const [open, setOpen] = useState(false)
  const [criteria, setCriteria] = useState<string | null>(null)
  const { id, reportedAt } = plan
  useEffect(() => {
    if (!open) return
    let active = true
    void canvasApi()?.researchFiles(id).then((files) => { if (active) setCriteria(files.criteria) }, () => { if (active) setCriteria('') })
    return () => {
      active = false
    }
  }, [open, id, reportedAt])
  return (
    <details className="rounded-md border border-border px-3 py-2 text-sm" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer select-none rounded-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">驗收條件與 {proposals.length} 張任務</summary>
      <div className="flex flex-col gap-3 pt-2">
        {criteria === null ? <p className="text-xs text-muted-foreground">讀取中…</p>
          : criteria ? <MarkdownContent source={criteria} compact /> : <p className="text-xs text-muted-foreground">讀不到驗收條件，請打開完整規格。</p>}
        <ol className="flex flex-col gap-1 border-t border-border pt-2">
          {proposals.map((p, i) => {
            const after = p.after.flatMap((key) => proposals.find((o) => o.key === key)?.title ?? [])
            return (
              <li key={p.key} className="break-words">
                <span className="tabular-nums text-muted-foreground">{i + 1}. </span>{p.title}
                <span className="text-xs text-muted-foreground">
                  {' · '}{state.templates.find((t) => t.id === p.loop)?.name ?? '先不開始'}{after.length ? ` · 等${after.map((t) => `「${t}」`).join('、')}` : ''}
                </span>
              </li>
            )
          })}
        </ol>
      </div>
    </details>
  )
}

function PlanReady({ plan, state, onOpen }: { plan: Research; state: CanvasState; onOpen: OpenItem }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const draft = usePlanDraft(plan)
  const act = (run: () => Promise<unknown> | undefined) => {
    setBusy(true)
    setError(null)
    Promise.resolve(run()).catch((err: unknown) => setError(errorText(err))).finally(() => setBusy(false))
  }
  const { proposals } = draft
  const startable = proposals.filter((p) => p.loop).length
  const asked = planAsk(plan)
  return (
    <>
      <h3 className="text-lg font-semibold tracking-tight">{asked.title}</h3>
      <PlanQuestions draft={draft} />
      {asked.summary && <p className="break-words text-sm text-muted-foreground">{asked.summary}</p>}
      <PlanDigest plan={plan} proposals={proposals} state={state} />
      {draft.blocker && <p className="text-sm text-warning">{draft.blocker}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <fieldset disabled={busy} className="contents">
          {draft.changed ? (
            <>
              <Button size="sm" className="text-sm" onClick={() => act(() => canvasApi()?.continueResearch({ researchId: plan.id, text: draft.text }))}>送出答案，更新規格</Button>
              <Button size="sm" variant="outline" className="text-sm" onClick={draft.resetAnswers}>還原成建議</Button>
            </>
          ) : proposals.length > 0 && [...confirmChoices(plan, startable)].reverse().map((schedule, i) => (
            <Button
              key={schedule}
              size="sm"
              variant={i === 0 ? 'default' : 'outline'}
              className="text-sm"
              disabled={Boolean(draft.blocker)}
              onClick={() => act(() => canvasApi()?.confirmResearch({ researchId: plan.id, proposals, start: true, schedule }))}
            >
              {confirmLabel(schedule, startable, proposals.length)}
            </Button>
          ))}
        </fieldset>
        <Button size="sm" variant="ghost" className="text-sm" onClick={() => onOpen(plan.id)}>看完整規格或調整</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </>
  )
}

/** One thing only the person can settle: what, why, and the buttons that settle it. */
export function DecisionCard({ item, state, now, hidden, decisions, onOpen, connected }: {
  item: FactoryItem
  state: CanvasState
  now: number
  /** Left out by the search; it stays, with what the person began to write on it. */
  hidden: boolean
  decisions: CanvasDecisions
  onOpen: OpenItem
  connected: boolean
}) {
  const asked = attentionOf(item, decisions)
  const waiting = item.kind === 'task' ? item.task.waiting : item.plan.waiting
  return (
    <li data-canvas-decision={item.id} className={cn('flex flex-col gap-3 rounded-xl border border-warning/40 bg-card px-4 py-3.5 sm:px-5', hidden && 'hidden')}>
      <div className="flex items-start gap-3">
        <button
          type="button"
          data-canvas-open={item.id}
          aria-label={`打開「${item.title}」`}
          onClick={() => onOpen(item.id)}
          className="min-w-0 break-words rounded-sm text-left text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="font-medium text-foreground">{item.title}</span> · {typeLabel(item, state.templates)} · {item.projectName}
        </button>
        <span className="ml-auto shrink-0 text-xs leading-5 text-muted-foreground">{waitedFor(item, now)}</span>
      </div>
      <fieldset disabled={!connected} className="contents">
        {asked ? (
          <>
            <CanvasDecisionBar key={`${asked.key}:${asked.since}`} card item={asked} message={waiting?.message} request={waiting?.request?.text} onOpenTerminal={() => onOpen(item.id, 'terminal')} />
            {item.kind === 'task' && item.task.waiting?.kind === 'adjust' && <Button size="sm" variant="ghost" className="self-start text-sm" onClick={() => onOpen(item.id)}>看規格差異</Button>}
          </>
        ) : item.kind === 'plan' && <PlanReady plan={item.plan} state={state} onOpen={onOpen} />}
      </fieldset>
    </li>
  )
}
