import { RESEARCH_KIND_LABELS, templateById } from '../../../packages/core/src/canvas'
import { loopLabel, quotaLine } from '@/lib/canvas-view'
import type { CanvasState, CanvasTask, Research, ResearchStatus } from '@/lib/types'
import { cn } from '@/lib/utils'

const STATUS: Record<ResearchStatus, { label: string; dot: string; text: string }> = {
  researching: { label: '研究中', dot: 'bg-primary motion-safe:animate-pulse', text: 'text-primary' },
  awaiting_confirm: { label: '等你確認', dot: 'bg-warning', text: 'text-warning' },
  waiting: { label: '停下等你', dot: 'bg-warning', text: 'text-warning' },
  concluded: { label: '調查完成', dot: 'bg-muted-foreground', text: 'text-muted-foreground' },
  confirmed: { label: '已確認', dot: 'bg-success', text: 'text-success' },
}

function researchLine(r: Research): string {
  if (r.status === 'waiting') return r.waiting?.reason ?? '停下等你'
  if (r.quotaWait) return quotaLine(r.quotaWait)
  if (r.status === 'researching' && r.problems?.length) return `還缺：${r.problems.join('、')}`
  if (r.status === 'researching') return r.kind ? '研究進行中' : '判斷類型中'
  if (r.status === 'awaiting_confirm') return r.proposals?.length ? `spec · plan · 拆成 ${r.proposals.length} 張` : 'spec · plan 已寫好'
  if (r.status === 'concluded') return '結論已寫好'
  return `產出 ${r.taskIds?.length ?? 0} 張任務`
}

const CARD = 'flex w-full flex-col gap-1.5 rounded-lg border px-3 py-2.5 text-left outline-none transition-colors motion-reduce:transition-none'

export function ResearchCard({ research, selected, onOpen }: { research: Research; selected: boolean; onOpen: () => void }) {
  const status = STATUS[research.status]
  const attention = research.status === 'awaiting_confirm' || research.status === 'waiting'
  return (
    <button
      type="button"
      data-no-pan
      data-canvas-research={research.id}
      onClick={onOpen}
      className={cn(
        CARD,
        'focus-visible:ring-[3px] focus-visible:ring-ring/50',
        'cursor-pointer bg-card hover:border-primary/70',
        selected ? 'border-primary bg-accent' : attention ? 'border-warning/45' : 'border-border'
      )}
    >
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', status.dot)} />
        <span className={cn('text-xs font-semibold', status.text)}>{status.label}</span>
        <span className="flex-1" />
        <span className="rounded-full bg-muted px-2 py-px text-xs text-muted-foreground">
          {research.kind ? RESEARCH_KIND_LABELS[research.kind] : '判斷中'}
        </span>
      </span>
      <span className="text-sm font-semibold">{research.title}</span>
      <span className="line-clamp-2 text-xs text-muted-foreground">{researchLine(research)}</span>
    </button>
  )
}

export function TaskCard({
  task,
  state,
  selected,
  dragging,
  onOpen,
  onDragStart,
  onDragEnd,
}: {
  task: CanvasTask
  state: CanvasState
  selected: boolean
  dragging: boolean
  onOpen: () => void
  onDragStart: (event: React.DragEvent) => void
  onDragEnd: () => void
}) {
  const loop = task.suggestedLoop ? templateById(state, task.suggestedLoop) : undefined
  const deps = task.after
    .map((id) => state.tasks.find((t) => t.id === id))
    .filter((t): t is CanvasTask => Boolean(t) && t!.status !== 'done')
  const line = task.launchError
    ? `沒能開始：${task.launchError}`
    : [loop ? `建議：${loopLabel(loop.name)}` : null, task.pr ? `PR #${task.pr.number}` : null, deps.length ? `等${deps.map((d) => `「${d.title}」`).join('、')}收工` : null]
        .filter(Boolean)
        .join(' · ')
  return (
    <button
      type="button"
      data-no-pan
      draggable
      data-canvas-task={task.id}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      className={cn(
        CARD,
        'focus-visible:ring-[3px] focus-visible:ring-ring/50',
        'cursor-grab border-dashed bg-card active:cursor-grabbing',
        selected ? 'border-primary bg-accent' : task.launchError ? 'border-destructive/60' : 'border-success/55',
        dragging && 'opacity-40'
      )}
    >
      <span className="flex items-center gap-2">
        <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-success" />
        <span className="text-xs font-semibold text-success">待開始 · 可拖曳</span>
      </span>
      <span className="text-sm font-semibold">{task.title}</span>
      {line && <span className={cn('line-clamp-2 text-xs', task.launchError ? 'text-destructive' : 'text-muted-foreground')}>{line}</span>}
    </button>
  )
}
