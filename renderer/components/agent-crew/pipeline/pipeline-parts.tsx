import type { AgentSeat, BoardState, Task, TaskProgress } from '@/lib/types'
import { PIPELINE_STAGES, STAGE_LABELS, type PipelineRowModel, type StageCellState } from '@/lib/pipeline'
import { cn } from '@/lib/utils'

export function memberName(seats: readonly AgentSeat[], memberId: string | undefined): string {
  if (!memberId) return '未指定成員'
  return seats.find((s) => s.id === memberId)?.name ?? '已移除的成員'
}

/** The member's initial in a small circle: the row's 目前 column and the stage list. */
export function MemberMark({ name, tone }: { name: string; tone?: PipelineRowModel['tone'] }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
        tone === 'waiting' ? 'bg-warning/15 text-warning' : tone === 'error' ? 'bg-destructive/15 text-destructive' : tone === 'working' ? 'bg-[var(--crew-working)]/15 text-[var(--crew-working)]' : 'bg-muted text-muted-foreground'
      )}
    >
      {name.slice(0, 1)}
    </span>
  )
}

const BAR: Record<StageCellState, string> = {
  done: 'bg-muted-foreground/50',
  running: 'bg-[var(--crew-working)]',
  gate: 'bg-warning',
  waiting_slot: 'bg-[repeating-linear-gradient(90deg,var(--muted-foreground)_0_4px,transparent_4px_7px)]',
  watching: 'bg-primary/60',
  skipped: 'h-0 border-t border-dashed border-muted-foreground/40 bg-transparent my-0.5',
  pending: 'bg-muted',
}

const CELL_NAME: Record<StageCellState, string> = {
  done: '已完成',
  running: '進行中',
  gate: '等你',
  waiting_slot: '等成員空位',
  watching: '監聽中',
  skipped: '跳過',
  pending: '未開始',
}

/** The six stage cells of one pipeline card (D4). */
export function StageCells({ row }: { row: PipelineRowModel }) {
  return (
    <ol aria-label="階段" className="flex gap-1">
      {row.cells.map(({ stage, state }) => {
        const current = state !== 'done' && state !== 'skipped' && state !== 'pending'
        const label = STAGE_LABELS[stage] + (current && row.round > 1 && (stage === 'implement' || stage === 'verify') ? ` · 第 ${row.round} 輪` : '')
        return (
          <li key={stage} className="flex min-w-0 flex-1 flex-col gap-1" aria-label={`${STAGE_LABELS[stage]}：${CELL_NAME[state]}`}>
            <span className={cn('block h-1 rounded-full', BAR[state])} />
            <span
              className={cn(
                'truncate text-[11px]',
                state === 'gate' ? 'font-semibold text-warning' : current ? 'font-semibold text-foreground' : state === 'skipped' ? 'text-muted-foreground/50 line-through' : 'text-muted-foreground'
              )}
            >
              {label}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

export function todoLine(progress: TaskProgress | null | undefined): string | null {
  const todos = progress?.todos
  if (!todos?.length) return null
  return `todo ${todos.filter((t) => t.status === 'completed').length}/${todos.length}`
}

export function cardLine(task: Task, board?: BoardState): string {
  if (task.pipeline?.kind === 'master') return ['Master', `${task.projects?.length ?? 0} 個專案`].join(' · ')
  const master = task.masterId && board ? [...board.backlog, ...board.in_progress, ...board.done].find((t) => t.id === task.masterId) : undefined
  return [master ? `子卡 · ${master.title}` : null, task.projectName, task.branch].filter(Boolean).join(' · ')
}

export const STAGE_ORDER = PIPELINE_STAGES
