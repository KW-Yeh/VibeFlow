import { Check, ExternalLink, Loader2 } from 'lucide-react'
import { useState } from 'react'

import { inCloud } from '../../../packages/core/src/canvas'
import { batchViews, orderOf, planUsages } from '../../../packages/core/src/canvas-stages'
import { ProgressBar, formatTokens, usageTotal } from '@/components/task-progress'
import { Button } from '@/components/ui/button'
import { canvasApi, openExternal } from '@/lib/api'
import {
  LEFT_WORK, STEP_STATE_LABELS, TONE_DOT, cloudSessionOf, doingNow, duration, finishedAt, leftWork, outcomeLine, sessionOf, spent, statusLine, stepsOf, tokenView, typeLabel, workedFor,
  type FactoryItem, type StepState, type StepView, type TokenTone,
} from '@/lib/canvas-view'
import type { CanvasState, CanvasTask, Research } from '@/lib/types'
import { useSessionProgress } from '@/lib/use-session-progress'
import { cn } from '@/lib/utils'

export type DrawerTab = 'info' | 'terminal' | 'diff' | 'files' | 'history' | 'taste'
export type OpenItem = (id: string, tab?: DrawerTab) => void

export const STEP_CLASS: Record<StepState, string> = {
  done: 'text-success',
  now: 'bg-primary/20 font-semibold text-primary',
  wait: 'bg-warning/20 font-semibold text-warning',
  todo: 'text-muted-foreground',
  skipped: 'text-muted-foreground line-through',
}

const SEGMENT: Record<StepState, string> = { done: 'bg-success', now: 'bg-primary', wait: 'bg-warning', todo: 'bg-foreground/12', skipped: 'bg-foreground/12' }

/** Every step of a flow: by name where there is room, as one bar where there is not. */
export function StepTrack({ steps, className }: { steps: readonly StepView[]; className?: string }) {
  const current = steps.find((s) => s.state === 'now' || s.state === 'wait')
  return (
    <span className={cn('min-w-0', className)}>
      <span className="hidden flex-wrap items-center gap-x-0.5 gap-y-1 @min-[920px]/list:flex">
        {steps.map((s) => (
          <span key={s.id} aria-current={s === current ? 'step' : undefined} className={cn('flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-xs', STEP_CLASS[s.state])}>
            {s.state === 'done' && <Check aria-hidden="true" className="size-3" />}
            {s.label}
            {STEP_STATE_LABELS[s.state] && <span className="sr-only">（{STEP_STATE_LABELS[s.state]}）</span>}
          </span>
        ))}
      </span>
      <span className="flex items-center gap-2 text-xs text-muted-foreground @min-[920px]/list:hidden">
        {/* One step is all that is known of a plan before its kind: a full bar would read as finished. */}
        {steps.length > 1 && <span aria-hidden="true" className="flex w-40 max-w-full shrink-0 gap-0.5">
          {steps.map((s) => <span key={s.id} title={s.label} className={cn('h-1 flex-1 rounded-full', SEGMENT[s.state])} />)}
        </span>}
        <span>{[current?.label, steps.length > 1 && `${steps.filter((s) => s.state === 'done').length}／${steps.length} 步`].filter(Boolean).join(' · ')}</span>
      </span>
    </span>
  )
}

/** A spinner while an agent is at work, otherwise a dot in the state's colour. */
function StateMark({ tone }: { tone: TokenTone }) {
  return (
    <span aria-hidden="true" className="flex size-4 shrink-0 items-center justify-center">
      {tone === 'run' || tone === 'retry' || tone === 'fresh'
        ? <Loader2 className={cn('size-3.5 animate-spin motion-reduce:animate-none', tone === 'retry' ? 'text-tag-purple' : 'text-primary')} />
        : <span className={cn('size-1.5 rounded-full', TONE_DOT[tone])} />}
    </span>
  )
}

const planTone = (plan: Research): TokenTone => (plan.status === 'waiting' ? 'wait' : plan.quotaWait ? 'idle' : 'run')

export function PrLink({ pr }: { pr: NonNullable<CanvasTask['pr']> }) {
  return (
    <a href={pr.url} target="_blank" rel="noreferrer" className="rounded-sm text-xs text-primary outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">PR #{pr.number}</a>
  )
}

/** One line of 進行中: what its agent is doing now, where it stands, and its terminal one click away. */
export function TaskRow({ item, state, now, selected, onOpen, run, connected }: {
  item: FactoryItem
  state: CanvasState
  now: number
  selected: boolean
  onOpen: OpenItem
  run: (work: () => Promise<unknown> | undefined) => Promise<void>
  connected: boolean
}) {
  const [busy, setBusy] = useState(false)
  const task = item.kind === 'task' ? item.task : null
  const order = orderOf(item.kind === 'task' ? item.task.researchId : item.id, state.researches)
  const tone = item.kind === 'task' ? tokenView(item.task, state.tasks, now).tone
    // A confirmed order has no session: it is as busy as its batches.
    : item.plan.status === 'confirmed' ? (batchViews(item.plan, state).some((v) => v.state === 'running' || v.state === 'planning') ? 'run' : 'idle') : planTone(item.plan)
  const progress = useSessionProgress(tone === 'run' || tone === 'retry' ? sessionOf(item) : null)
  const doing = doingNow(progress)
  const tokens = progress ? usageTotal(progress.runUsage) : 0
  const cloud = task && cloudSessionOf(task)
  const startable = task && !task.adjustment && (task.parked || task.placement?.queued === 'held' || (task.status === 'confirmed' && state.templates.some((t) => t.id === task.suggestedLoop)))
  const start = () => {
    const api = canvasApi()
    if (!api || !task) return undefined
    return task.parked ? api.continueTask(task.id) : task.placement ? api.nightStartNow(task.id) : api.place({ taskId: task.id, templateId: task.suggestedLoop! })
  }
  return (
    <li data-canvas-row={item.id} className={cn('flex flex-wrap items-center gap-x-2 rounded-md border-t border-border first:border-t-0', selected && 'bg-accent')}>
      <button
        type="button"
        data-canvas-open={item.id}
        aria-label={`打開「${item.title}」`}
        aria-current={selected || undefined}
        onClick={() => onOpen(item.id)}
        className="flex min-w-0 flex-[1_1_260px] flex-wrap items-center gap-x-6 gap-y-2 rounded-md px-3 py-3 text-left outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="flex min-w-0 flex-[1_1_280px] gap-2">
          <span className="mt-0.5"><StateMark tone={tone} /></span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="break-words text-[15px] font-semibold">{item.title}</span>
            <span className="text-xs text-muted-foreground">
              {typeLabel(item, state.templates)} · {item.projectName}{order && order.id !== item.id ? ` · 屬於「${order.title}」` : ''} · <span data-canvas-status>{statusLine(item, state.tasks, now, state.researches)}</span>
              {tokens > 0 && ` · ${formatTokens(tokens)} tok`}
              {task?.night?.afterStep ? ' · 做完這一步後排進夜班' : ''}
            </span>
            {doing && (
              <span data-canvas-doing className="flex items-center gap-2 text-xs">
                {(doing.text || doing.done === doing.total) && <span className="min-w-0 truncate">{doing.text || '待辦都完成了'}</span>}
                {doing.total > 0 && (
                  <>
                    <ProgressBar done={doing.done} total={doing.total} className="w-16 shrink-0" />
                    <span className="shrink-0 tabular-nums text-muted-foreground">{doing.done}/{doing.total}</span>
                  </>
                )}
              </span>
            )}
          </span>
        </span>
        <StepTrack steps={stepsOf(item, state.templates, state)} className="flex-[1_1_300px]" />
      </button>
      <span className="flex items-center gap-2 px-3 pb-3 @min-[560px]/list:pb-0">
        {task?.pr && <PrLink pr={task.pr} />}
        {startable && (
          <Button
            size="sm"
            className="text-sm"
            disabled={!connected || busy}
            aria-label={`${task.parked ? '接著做' : '開始'}「${item.title}」`}
            onClick={() => {
              setBusy(true)
              void run(start).finally(() => setBusy(false))
            }}
          >
            {task.parked ? '接著做' : '開始'}
          </Button>
        )}
        {task && inCloud(task) && cloud && <Button size="sm" variant="outline" className="text-sm" aria-label={`在瀏覽器打開「${item.title}」的雲端 session`} onClick={() => void openExternal(cloud.url)}><ExternalLink className="size-4" />雲端</Button>}
        <Button size="sm" variant="outline" className="text-sm" aria-label={`打開「${item.title}」的 Terminal`} onClick={() => onOpen(item.id, 'terminal')}>Terminal</Button>
      </span>
    </li>
  )
}

export function DoneRow({ item, state, selected, onOpen }: { item: FactoryItem; state: CanvasState; selected: boolean; onOpen: OpenItem }) {
  const at = finishedAt(item)
  const task = item.kind === 'task' ? item.task : null
  const planned = task && state.researches.find((r) => r.id === task.researchId)
  const cost = task && spent([...task.runs.map((r) => r.usage), ...(planned ? planUsages(planned) : [])])
  const facts = [
    typeLabel(item, state.templates),
    item.projectName,
    outcomeLine(item),
    task?.runs.length ? `執行 ${duration(workedFor(task, at))}` : null,
    cost ? `${formatTokens(usageTotal(cost))} tok` : null,
    at ? new Date(at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : null,
  ]
  return (
    <li data-canvas-done={item.id} className={cn('rounded-md border-t border-border first:border-t-0', selected && 'bg-accent')}>
      <button
        type="button"
        data-canvas-open={item.id}
        aria-label={`打開「${item.title}」`}
        aria-current={selected || undefined}
        onClick={() => onOpen(item.id)}
        className="flex w-full flex-wrap gap-x-6 gap-y-1 rounded-md px-3 py-2.5 text-left outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="min-w-0 flex-[1_1_260px] break-words text-[15px] font-medium">{item.title}</span>
        <span className="text-xs leading-6 text-muted-foreground">
          {leftWork(item) && <span className="mr-2 rounded-xs bg-warning/15 px-1.5 py-0.5 font-semibold text-warning">{LEFT_WORK}</span>}{' '}
          {facts.filter(Boolean).join(' · ')}
        </span>
      </button>
    </li>
  )
}
