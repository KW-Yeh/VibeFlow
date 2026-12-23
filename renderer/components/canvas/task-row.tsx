import { Button } from '@/components/ui/button'
import { canvasApi } from '@/lib/api'
import { STEP_STATE_LABELS, finishedAt, outcomeLine, statusLine, stepsOf, typeLabel, type FactoryItem, type StepState } from '@/lib/canvas-view'
import type { CanvasState } from '@/lib/types'
import { cn } from '@/lib/utils'

export type DrawerTab = 'info' | 'terminal' | 'diff' | 'history' | 'taste'
export type OpenItem = (id: string, tab?: DrawerTab) => void

export const STEP_CLASS: Record<StepState, string> = {
  done: 'text-success',
  now: 'bg-primary/20 font-semibold text-primary',
  wait: 'bg-warning/20 font-semibold text-warning',
  todo: 'text-muted-foreground',
}

/** One line of 進行中: where it stands, every step, and its terminal one click away. */
export function TaskRow({ item, state, now, selected, onOpen, run, connected }: {
  item: FactoryItem
  state: CanvasState
  now: number
  selected: boolean
  onOpen: OpenItem
  run: (work: () => Promise<unknown> | undefined) => void
  connected: boolean
}) {
  const task = item.kind === 'task' ? item.task : null
  const startable = task && !task.adjustment && (task.placement?.queued === 'held' || (task.status === 'confirmed' && state.templates.some((t) => t.id === task.suggestedLoop)))
  return (
    <li data-canvas-row={item.id} className={cn('flex flex-wrap items-center gap-2 border-t border-border', selected && 'bg-accent')}>
      <button
        type="button"
        data-canvas-open={item.id}
        aria-label={`打開「${item.title}」`}
        onClick={() => onOpen(item.id)}
        className="flex min-w-0 flex-[1_1_260px] flex-wrap items-center gap-x-6 gap-y-2 rounded-md px-3 py-3.5 text-left outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="flex min-w-0 flex-[1_1_240px] flex-col gap-0.5">
          <span className="break-words text-[15px] font-semibold">{item.title}</span>
          <span className="text-xs text-muted-foreground">
            {typeLabel(item, state.templates)} · {item.projectName} · <span data-canvas-status>{statusLine(item, state.tasks, now)}</span>
            {task?.night?.afterStep ? ' · 做完這一步後排進夜班' : ''}
          </span>
        </span>
        <span className="flex min-w-0 flex-[2_1_360px] flex-wrap items-center gap-1">
          {stepsOf(item, state.templates).map((s) => (
            <span key={s.id} aria-current={s.state === 'now' || s.state === 'wait' ? 'step' : undefined} className={cn('rounded-full px-2 py-0.5 text-xs', STEP_CLASS[s.state])}>
              {s.label}
              {STEP_STATE_LABELS[s.state] && <span className="sr-only">（{STEP_STATE_LABELS[s.state]}）</span>}
            </span>
          ))}
        </span>
      </button>
      <span className="flex items-center gap-2 px-3 pb-3 sm:pb-0">
        {startable && (
          <Button
            size="sm"
            disabled={!connected}
            aria-label={`開始「${item.title}」`}
            onClick={() => run(() => (task.placement ? canvasApi()?.nightStartNow(task.id) : canvasApi()?.place({ taskId: task.id, templateId: task.suggestedLoop! })))}
          >
            開始
          </Button>
        )}
        <Button size="sm" variant="outline" aria-label={`打開「${item.title}」的 Terminal`} onClick={() => onOpen(item.id, 'terminal')}>Terminal</Button>
      </span>
    </li>
  )
}

export function DoneRow({ item, state, selected, onOpen }: { item: FactoryItem; state: CanvasState; selected: boolean; onOpen: OpenItem }) {
  const at = finishedAt(item)
  return (
    <li data-canvas-done={item.id} className={cn('border-t border-border', selected && 'bg-accent')}>
      <button
        type="button"
        data-canvas-open={item.id}
        aria-label={`打開「${item.title}」`}
        onClick={() => onOpen(item.id)}
        className="flex w-full flex-wrap gap-x-6 gap-y-1 rounded-md px-3 py-3 text-left outline-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="min-w-0 flex-[1_1_260px] break-words font-semibold">{item.title}</span>
        <span className="text-xs leading-6 text-muted-foreground">
          {typeLabel(item, state.templates)} · {item.projectName} · {outcomeLine(item)}
          {at ? ` · ${new Date(at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })}` : ''}
        </span>
      </button>
    </li>
  )
}
