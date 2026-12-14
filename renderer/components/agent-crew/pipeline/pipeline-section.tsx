import { Settings2, Workflow } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { pipelineCards, pipelineRow, pipelineWaiting, sortPipelineCards, GATE_COPY } from '@/lib/pipeline'
import type { AgentSeat, BoardState, SeatStatus, Task, TaskProgress } from '@/lib/types'
import { cn } from '@/lib/utils'

import { cardLine, memberName, MemberMark, StageCells, todoLine } from './pipeline-parts'

const GRID = 'grid grid-cols-[minmax(180px,1.3fr)_minmax(300px,2fr)_minmax(170px,1fr)_128px] gap-x-5'

/** The Agent page's 流程 area (agent-pipeline D5): one row per pipeline card, waiting rows first. */
export function PipelineSection({
  board,
  seats,
  statuses,
  progress,
  openId,
  onOpen,
  onDispatch,
  onSettings,
}: {
  board: BoardState
  seats: AgentSeat[]
  statuses: Map<string, SeatStatus>
  progress: Record<string, TaskProgress | null | undefined>
  openId: string | null
  onOpen: (taskId: string) => void
  onDispatch: () => void
  onSettings: () => void
}) {
  const cards = sortPipelineCards(pipelineCards(board))
  const waiting = cards.filter(pipelineWaiting).length

  return (
    <section aria-label="流程" className="overflow-hidden rounded-xl border border-border bg-[var(--crew-surface)]">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-border px-4 py-3">
        <h3 className="flex items-center gap-1.5 text-[15px] font-semibold"><Workflow className="size-4 text-muted-foreground" aria-hidden />流程</h3>
        {cards.length > 0 && <span className="text-xs text-muted-foreground">{cards.length - waiting} 張進行中</span>}
        {waiting > 0 && <span className="rounded-full bg-warning px-2 py-px text-xs font-semibold text-background">{waiting} 張等你</span>}
        <span className="flex-1" />
        <Button variant="ghost" size="sm" onClick={onSettings}><Settings2 />流程設定</Button>
        <Button size="sm" onClick={onDispatch} disabled={seats.length === 0} title={seats.length === 0 ? '先新增成員' : undefined}>流程派工</Button>
      </div>
      {cards.length === 0 ? (
        <p className="px-4 py-5 text-sm text-muted-foreground">
          把一張待辦卡片交給流程，規劃、實作、驗收、開 PR、PR 回饋會由不同成員依序接手，需要你決定時停在這裡。master 卡會先拆分，子卡再各自走流程。
        </p>
      ) : (
        <div className="overflow-x-auto">
          <div className={cn(GRID, 'min-w-[860px] border-b border-border/60 px-4 py-2 text-[11px] text-muted-foreground')}>
            <span>卡片</span><span>階段</span><span>目前</span><span />
          </div>
          <ul className="min-w-[860px]">
            {cards.map((task) => (
              <PipelineRowItem
                key={task.id}
                task={task}
                board={board}
                seats={seats}
                statuses={statuses}
                progress={progress[task.id]}
                open={openId === task.id}
                onOpen={() => onOpen(task.id)}
              />
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function subLine(task: Task, board: BoardState, seats: AgentSeat[], statuses: Map<string, SeatStatus>, progress: TaskProgress | null | undefined): string {
  const p = task.pipeline!
  const row = pipelineRow(task, board)!
  const name = memberName(seats, row.memberId)
  if (p.phase === 'watching') return `沒有 session · 已處理 ${p.feedback} 次回饋`
  if (p.phase === 'waiting_children') return '沒有 session · 子卡都開了 PR 就整合驗收'
  if (p.phase === 'scheduled') return '按下班派工才開始'
  if (p.phase === 'waiting_deps') return '前置子卡還沒完成'
  if (p.phase === 'waiting_slot') {
    const s = row.memberId ? statuses.get(row.memberId) : undefined
    return s ? `${name} ${s.running}/${s.limit} 執行中` : name
  }
  if (p.phase === 'gate' && p.gate?.reason) return `${name} · ${p.gate.reason}`
  if (p.phase === 'running') return [name, todoLine(progress)].filter(Boolean).join(' · ')
  return name
}

function PipelineRowItem({
  task,
  board,
  seats,
  statuses,
  progress,
  open,
  onOpen,
}: {
  task: Task
  board: BoardState
  seats: AgentSeat[]
  statuses: Map<string, SeatStatus>
  progress: TaskProgress | null | undefined
  open: boolean
  onOpen: () => void
}) {
  const row = pipelineRow(task, board)!
  const waiting = pipelineWaiting(task)
  const tool = row.tone === 'working' ? progress?.activity?.tool : undefined
  return (
    <li
      className={cn(
        GRID,
        'items-center border-b border-border/60 px-4 py-3 last:border-b-0',
        waiting && 'bg-warning/[0.06]',
        open && 'bg-accent'
      )}
    >
      <button
        type="button"
        onClick={onOpen}
        className="min-w-0 rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="block truncate font-medium">{task.title}</span>
        <span className="block truncate text-xs text-muted-foreground">{cardLine(task, board)}</span>
      </button>
      <StageCells row={row} />
      <div className="flex min-w-0 items-center gap-2">
        <MemberMark name={memberName(seats, row.memberId)} tone={row.tone} />
        <div className="min-w-0">
          <p
            className={cn(
              'truncate text-[13px]',
              row.tone === 'waiting' ? 'text-warning' : row.tone === 'error' ? 'text-destructive' : row.tone === 'slot' ? 'text-muted-foreground' : 'text-foreground'
            )}
          >
            {row.tone === 'working' && <span aria-hidden className="mr-1 text-[var(--crew-working)]">●</span>}
            {task.pipeline?.phase === 'gate' && task.pipeline.gate ? `等你：${GATE_COPY[task.pipeline.gate.kind].title}` : row.status}
            {tool ? ` · ${tool}` : ''}
          </p>
          <p className="truncate text-xs text-muted-foreground">{subLine(task, board, seats, statuses, progress)}</p>
        </div>
      </div>
      <Button variant={waiting ? 'default' : 'outline'} size="sm" onClick={onOpen} className="justify-self-end">
        {row.action}
      </Button>
    </li>
  )
}
