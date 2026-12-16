import { useEffect, useState, type DragEvent } from 'react'
import { ChevronDown, ChevronRight, Loader2, Network, PanelLeftClose, PanelLeftOpen } from 'lucide-react'

import { SlaveList, TaskId, type SlaveEntry } from '@/components/board-columns'
import { StatusMark } from '@/components/task-progress'
import { IconButton } from '@/components/ui/icon-button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { TagChips } from '@/components/task-tags'
import { cardState, cardStateLine, cardStateMark, needsAttention, type CardState } from '@/lib/card-state'
import { isStopUnread, useSeenStops } from '@/lib/seen-stops'
import { waitingTaskIds } from '@/lib/attention'
import { useAttention } from '@/lib/attention-context'
import { CARD_BUSY_DETAIL, useCardBusyMap } from '@/lib/card-busy'
import { taskStatus } from '@/lib/status'
import { cn } from '@/lib/utils'
import { readRailBacklogOpen, writeRailBacklogOpen } from '@/lib/view-persistence'
import type { Task, TaskProgress } from '@/lib/types'

interface WorkspaceTaskRailProps {
  /** The In Progress column, in board order. */
  running: Task[]
  backlog: Task[]
  done: Task[]
  selectedTaskId: string | null
  progress: Record<string, TaskProgress>
  /** Unread card messages waiting for each card. */
  onSelect: (taskId: string) => void
  /** Reorder a card within its column; `beforeId` null = the column's end. */
  onMoveTask: (taskId: string, beforeId: string | null) => void
  /** A Backlog card dropped on the In Progress list. */
  onStartTask: (taskId: string) => void
  collapsed: boolean
  onCollapsedChange: (collapsed: boolean) => void
  /** In the multi-card workspace: where each running card sits, e.g. 「2·左」. */
  positions?: Record<string, string>
}

type Branch = 'none' | 'middle' | 'last'

/** Running cards first, each master followed by its own running slaves. */
function orderRunning(running: Task[]): { task: Task; branch: Branch }[] {
  const ids = new Set(running.map((t) => t.id))
  const nested = (t: Task) => Boolean(t.masterId && ids.has(t.masterId))
  return running
    .filter((t) => !nested(t))
    .flatMap((t) => {
      const slaves = running.filter((s) => s.masterId === t.id)
      return [
        { task: t, branch: 'none' as const },
        ...slaves.map((s, i) => ({ task: s, branch: i === slaves.length - 1 ? ('last' as const) : ('middle' as const) })),
      ]
    })
}

/**
 * The Backlog section: cards of a running master stay under that master in the
 * In Progress list; a Backlog master carries its Backlog cards under it here.
 */
function orderBacklog(backlog: Task[], running: Task[]): { task: Task; nested: boolean }[] {
  const runningIds = new Set(running.map((t) => t.id))
  const backlogIds = new Set(backlog.map((t) => t.id))
  const listed = backlog.filter((t) => !(t.masterId && runningIds.has(t.masterId)))
  return listed
    .filter((t) => !(t.masterId && backlogIds.has(t.masterId)))
    .flatMap((t) => [
      { task: t, nested: false },
      ...listed.filter((s) => s.masterId === t.id).map((s) => ({ task: s, nested: true })),
    ])
}

/** The file-tree connector from a master down to one of its slaves. */
function TreeLine({ branch }: { branch: Exclude<Branch, 'none'> }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute -top-1 left-[18px] w-2.5 border-l border-master/50',
        branch === 'last' ? 'h-6' : '-bottom-1'
      )}
    >
      <span className="absolute left-0 top-[23px] w-full border-t border-master/50" />
    </span>
  )
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}

const SUB_TONE: Record<CardState['kind'], string> = {
  working: 'text-primary',
  background: 'text-primary',
  handoff: 'text-primary',
  stuck: 'text-warning',
  verify_needs_you: 'text-warning',
  verifying: 'text-primary',
  quota: 'text-warning',
  stopped: 'text-muted-foreground',
}

export function WorkspaceTaskRail({
  running,
  backlog,
  done,
  selectedTaskId,
  progress,
  onSelect,
  onMoveTask,
  onStartTask,
  collapsed,
  onCollapsedChange,
  positions,
}: WorkspaceTaskRailProps) {
  const rows = orderRunning(running)
  const backlogRows = orderBacklog(backlog, running)
  const seen = useSeenStops()
  const now = useNow(30_000)
  const busyMap = useCardBusyMap()
  const busySpinner = <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
  const [backlogOpen, setBacklogOpen] = useState(true)
  useEffect(() => setBacklogOpen(readRailBacklogOpen()), [])
  const toggleBacklog = () => {
    writeRailBacklogOpen(!backlogOpen)
    setBacklogOpen(!backlogOpen)
  }

  const stateOf = (task: Task) => cardState(task, progress[task.id])
  const unreadStop = (task: Task, state: CardState) =>
    state.kind === 'stopped' && task.id !== selectedTaskId && isStopUnread(seen, task.id, state.at)
  const { items } = useAttention()
  const runningIds = new Set(rows.map(({ task }) => task.id))
  const waitingIds = waitingTaskIds(items).filter((id) => runningIds.has(id))
  const jumpNext = () => {
    const at = selectedTaskId ? waitingIds.indexOf(selectedTaskId) : -1
    const next = waitingIds[(at + 1) % waitingIds.length]
    if (next) onSelect(next)
  }

  const waitingOf = (masterId: string): SlaveEntry[] => [
    ...backlog.filter((t) => t.masterId === masterId).map((task) => ({ task, column: 'backlog' as const })),
    ...done.filter((t) => t.masterId === masterId).map((task) => ({ task, column: 'done' as const })),
  ]
  const masterLine = (masterId: string) => {
    const all = [...running, ...backlog, ...done].filter((t) => t.masterId === masterId)
    const finished = done.filter((t) => t.masterId === masterId).length
    return all.length ? `Master · 子卡 ${finished}/${all.length} 完成` : 'Master'
  }

  // Dragging a running card reorders In Progress; dragging a Backlog card
  // reorders Backlog, or starts it when dropped on the In Progress list.
  const [drag, setDrag] = useState<{ id: string; from: 'running' | 'backlog' } | null>(null)
  const [aim, setAim] = useState<{ group: string; before: string | null } | null>(null)
  const [startAim, setStartAim] = useState(false)

  const ids = new Set(running.map((t) => t.id))
  const groupOf = (t: Task) => (t.masterId && ids.has(t.masterId) ? t.masterId : '')
  const members = (group: string) => running.filter((t) => groupOf(t) === group)
  const draggedRunning = drag?.from === 'running' ? running.find((t) => t.id === drag.id) : undefined
  const backlogGroup = (t: Task) => `backlog:${t.masterId && backlog.some((b) => b.id === t.masterId) ? t.masterId : ''}`
  const backlogMembers = (group: string) => backlogRows.map((r) => r.task).filter((t) => backlogGroup(t) === group)
  const draggedBacklog = drag?.from === 'backlog' ? backlog.find((t) => t.id === drag.id) : undefined

  const endDrag = () => {
    setDrag(null)
    setAim(null)
    setStartAim(false)
  }
  const aimAt = (event: DragEvent<HTMLDivElement>, task: Task, list: 'running' | 'backlog') => {
    const dragged = list === 'running' ? draggedRunning : draggedBacklog
    const group = list === 'running' ? groupOf(task) : backlogGroup(task)
    if (!dragged || (list === 'running' ? groupOf(dragged) : backlogGroup(dragged)) !== group) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = 'move'
    const rect = event.currentTarget.getBoundingClientRect()
    const peers = list === 'running' ? members(group) : backlogMembers(group)
    const before = event.clientY < rect.top + rect.height / 2 ? task.id : peers[peers.indexOf(task) + 1]?.id ?? null
    if (aim?.group !== group || aim.before !== before) setAim({ group, before })
  }
  const dropReorder = (column: Task[], dragged: Task | undefined, peersOf: (group: string) => Task[]) => {
    if (!dragged || !aim) return
    const rest = column.filter((t) => t.id !== dragged.id)
    let beforeId = aim.before
    if (beforeId === null) {
      const last = peersOf(aim.group).filter((t) => t.id !== dragged.id).at(-1)
      beforeId = last ? rest[rest.indexOf(last) + 1]?.id ?? null : null
    }
    const next = column[column.indexOf(dragged) + 1]?.id ?? null
    if (beforeId !== dragged.id && beforeId !== next) onMoveTask(dragged.id, beforeId)
  }
  const onRunningListDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!draggedBacklog) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (!startAim) setStartAim(true)
  }
  const onRunningListDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!draggedBacklog) return
    event.preventDefault()
    onStartTask(draggedBacklog.id)
    endDrag()
  }
  const groupEndRow = (group: string) =>
    group === '' ? rows.at(-1)?.task.id : group.startsWith('backlog:') ? backlogMembers(group).at(-1)?.id : members(group).at(-1)?.id

  if (collapsed) {
    const dot = (task: Task) => {
      const state = stateOf(task)
      const selected = task.id === selectedTaskId
      const unread = unreadStop(task, state)
      const busy = busyMap[task.id]
      return (
        <button
          key={task.id}
          type="button"
          aria-label={unread ? `${task.title}，未讀` : task.title}
          aria-current={selected ? 'page' : undefined}
          aria-busy={busy ? true : undefined}
          disabled={Boolean(busy)}
          title={`${task.title} · ${busy ? CARD_BUSY_DETAIL[busy] : cardStateLine(state, now)}`}
          onClick={() => onSelect(task.id)}
          className={cn(
            'relative flex size-8 shrink-0 items-center justify-center rounded-md outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
            busy ? 'cursor-wait opacity-60' : selected ? 'bg-primary/15' : 'hover:bg-accent'
          )}
        >
          {busy ? busySpinner : task.role === 'master' ? (
            <Network className="size-3.5 text-master" />
          ) : (
            <StatusMark {...cardStateMark(state)} className="size-2" />
          )}
          {unread ? <span className="absolute -right-0.5 -top-0.5 size-2 rounded-full bg-primary" /> : null}
        </button>
      )
    }
    return (
      <nav
        aria-label="進行中的任務"
        className="flex w-11 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-border bg-card/40 py-1.5"
      >
        <IconButton
          aria-label="展開任務清單"
          title="展開任務清單"
          className="mb-1 size-8 rounded-md"
          onClick={() => onCollapsedChange(false)}
        >
          <PanelLeftOpen className="size-4" />
        </IconButton>
        {rows.map(({ task }) => dot(task))}
        {backlogRows.length > 0 && <span aria-hidden="true" className="my-1 h-px w-6 shrink-0 bg-border" />}
        {backlogRows.map(({ task }) => (
          <button
            key={task.id}
            type="button"
            aria-label={`待辦：${task.title}`}
            aria-current={task.id === selectedTaskId ? 'page' : undefined}
            title={`待辦 · ${task.title}`}
            onClick={() => onSelect(task.id)}
            className={cn(
              'flex size-8 shrink-0 items-center justify-center rounded-md outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
              task.id === selectedTaskId ? 'bg-primary/15' : 'hover:bg-accent'
            )}
          >
            <span className="size-2 rounded-full border border-muted-foreground/70" />
          </button>
        ))}
      </nav>
    )
  }

  const details = (task: Task) =>
    (task.tags?.length ?? 0) > 0 && (
    <span className="flex flex-col gap-1 pl-[22px]">
      <TagChips task={task} />
    </span>
  )

  const row = (task: Task, branch: Branch) => {
    const selected = task.id === selectedTaskId
    const isMaster = task.role === 'master'
    const state = stateOf(task)
    const stuck = needsAttention(state)
    const unread = unreadStop(task, state)
    const waiting = isMaster ? waitingOf(task.id) : []
    const runningSlaves = isMaster && running.some((t) => t.masterId === task.id)
    const busy = busyMap[task.id]
    const button = (
      <button
        type="button"
        aria-current={selected ? 'page' : undefined}
        aria-busy={busy ? true : undefined}
        disabled={Boolean(busy)}
        onClick={() => onSelect(task.id)}
        className={cn(
          'flex w-full min-w-0 flex-col gap-1 rounded-md border px-2.5 py-2 text-left outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
          busy && 'cursor-wait opacity-60',
          selected
            ? 'border-primary/60 bg-accent text-foreground'
            : stuck
              ? 'border-transparent bg-warning/10 hover:bg-warning/15'
              : 'border-transparent hover:bg-accent/60',
          stuck && 'shadow-[inset_3px_0_0_var(--warning)]'
        )}
      >
        <span className="flex min-w-0 items-center gap-2 text-sm">
          {busy ? busySpinner : isMaster ? (
            <Network className="size-3.5 shrink-0 text-master" />
          ) : (
            <span className="flex w-3.5 shrink-0 justify-center">
              <StatusMark {...cardStateMark(state)} />
            </span>
          )}
          <span className={cn('min-w-0 flex-1 truncate', unread ? 'font-semibold text-foreground' : 'font-medium text-foreground/90')}>
            {task.title}
          </span>
          {unread && <span role="img" aria-label="有新的回覆" className="size-1.5 shrink-0 rounded-full bg-primary" />}
          {positions?.[task.id] ? (
            <span title="在多卡工作區的位置" className="shrink-0 text-xs tabular-nums text-muted-foreground">{positions[task.id]}</span>
          ) : (
            <TaskId id={task.id} className="font-normal" />
          )}
        </span>
        <span className={cn('min-w-0 truncate pl-[22px] text-xs', busy || isMaster ? 'text-muted-foreground' : SUB_TONE[state.kind])}>
          {busy ? CARD_BUSY_DETAIL[busy] : isMaster ? masterLine(task.id) : cardStateLine(state, now)}
        </span>
        {details(task)}
      </button>
    )
    const lineBefore = aim?.before === task.id
    const lineAfter = aim !== null && aim.before === null && groupEndRow(aim.group) === task.id
    return (
      <div
        key={task.id}
        draggable={!busy}
        title={task.title}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', task.id)
          setDrag({ id: task.id, from: 'running' })
        }}
        onDragEnd={endDrag}
        onDragOver={(event) => aimAt(event, task, 'running')}
        onDrop={(event) => {
          if (!draggedRunning) return
          event.preventDefault()
          event.stopPropagation()
          dropReorder(running, draggedRunning, members)
          endDrag()
        }}
        className={cn('group relative', branch !== 'none' && 'pl-7', drag?.id === task.id && 'opacity-50')}
      >
        {branch !== 'none' && <TreeLine branch={branch} />}
        {lineBefore && <span aria-hidden="true" className="pointer-events-none absolute -top-[3px] inset-x-0 h-0.5 rounded-full bg-primary" />}
        {button}
        {waiting.length > 0 && (
          <div className="relative mt-1 pl-7">
            <span
              aria-hidden="true"
              className={cn('pointer-events-none absolute -top-1 left-[18px] border-l border-master/50', runningSlaves ? 'bottom-0' : 'bottom-3')}
            />
            <SlaveList
              slaves={waiting}
              progress={progress}
              selectedTaskId={selectedTaskId}
              onSelectTask={onSelect}
              className=""
              itemClassName="relative before:pointer-events-none before:absolute before:-left-2.5 before:top-1/2 before:w-2.5 before:border-t before:border-master/50"
            />
          </div>
        )}
        {lineAfter && <span aria-hidden="true" className="pointer-events-none absolute -bottom-[3px] inset-x-0 h-0.5 rounded-full bg-primary" />}
      </div>
    )
  }

  const backlogRow = (task: Task, nested: boolean) => {
    const selected = task.id === selectedTaskId
    const isMaster = task.role === 'master'
    const ready = taskStatus(task) === 'ready'
    const busy = busyMap[task.id]
    const lineBefore = aim?.before === task.id
    const lineAfter = aim !== null && aim.before === null && groupEndRow(aim.group) === task.id
    return (
      <div
        key={task.id}
        draggable={!busy}
        title={task.title}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData('text/plain', task.id)
          setDrag({ id: task.id, from: 'backlog' })
        }}
        onDragEnd={endDrag}
        onDragOver={(event) => aimAt(event, task, 'backlog')}
        onDrop={(event) => {
          if (!draggedBacklog) return
          event.preventDefault()
          dropReorder(backlog, draggedBacklog, backlogMembers)
          endDrag()
        }}
        className={cn('group relative', nested && 'pl-5', drag?.id === task.id && 'opacity-50')}
      >
        {lineBefore && <span aria-hidden="true" className="pointer-events-none absolute -top-[3px] inset-x-0 h-0.5 rounded-full bg-primary" />}
        <button
          type="button"
          aria-current={selected ? 'page' : undefined}
          aria-busy={busy ? true : undefined}
          disabled={Boolean(busy)}
          onClick={() => onSelect(task.id)}
          className={cn(
            'flex w-full min-w-0 flex-col gap-1 rounded-md border px-2.5 py-2 text-left outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
            busy ? 'cursor-wait opacity-60' : 'cursor-grab',
            selected ? 'border-primary/60 bg-accent' : 'border-transparent hover:bg-accent/60'
          )}
        >
          <span className="flex min-w-0 items-center gap-2 text-sm">
            {busy ? busySpinner : isMaster ? (
              <Network className="size-3.5 shrink-0 text-master" />
            ) : (
              <span className="flex w-3.5 shrink-0 justify-center">
                <span className={cn('size-2 rounded-full border', task.launchError ? 'border-warning bg-warning' : 'border-muted-foreground/70')} />
              </span>
            )}
            <span className="min-w-0 flex-1 truncate text-foreground/90">{task.title}</span>
            {ready && <span className="shrink-0 rounded-xs bg-success/15 px-1.5 py-px text-[11px] text-success">準備開工</span>}
            <TaskId id={task.id} className="font-normal" />
          </span>
          {busy ? (
            <span className="min-w-0 truncate pl-[22px] text-xs text-muted-foreground">{CARD_BUSY_DETAIL[busy]}</span>
          ) : (task.launchError || isMaster) && (
            <span className={cn('min-w-0 truncate pl-[22px] text-xs', task.launchError ? 'text-warning' : 'text-muted-foreground')}>
              {task.launchError ? `開始失敗：${task.launchError}` : 'Master'}
            </span>
          )}
        </button>
        {lineAfter && <span aria-hidden="true" className="pointer-events-none absolute -bottom-[3px] inset-x-0 h-0.5 rounded-full bg-primary" />}
      </div>
    )
  }

  return (
    <nav aria-label="進行中的任務" data-glass="" className="flex w-80 shrink-0 flex-col border-r border-border bg-glass">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b border-border pl-3 pr-1.5">
        <span className="size-1.5 shrink-0 rounded-full bg-warning" />
        <h2 className={cn(SECTION_LABEL, 'text-warning')}>進行中</h2>
        <span className="text-xs tabular-nums text-muted-foreground/80">{running.length}</span>
        <span className="flex-1" />
        <IconButton
          aria-label="收合任務清單"
          title="收合任務清單，讓終端機更寬"
          className="p-1"
          onClick={() => onCollapsedChange(true)}
        >
          <PanelLeftClose className="size-3.5" />
        </IconButton>
      </div>
      {waitingIds.length > 0 && (
        <button
          type="button"
          onClick={jumpNext}
          className="mx-1.5 mt-1.5 flex shrink-0 items-center gap-2 rounded-md bg-muted px-2.5 py-1.5 text-left text-xs outline-none transition-colors motion-reduce:transition-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="font-semibold text-warning">等你 {waitingIds.length}</span>
          <span className="flex-1" />
          <span className="text-muted-foreground">下一張 ↓</span>
        </button>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
        <div
          onDragOver={onRunningListDragOver}
          onDragLeave={(event) => {
            const to = event.relatedTarget
            if (!(to instanceof Node && event.currentTarget.contains(to))) setStartAim(false)
          }}
          onDrop={onRunningListDrop}
          className={cn('min-h-12 space-y-1 rounded-md', startAim && 'bg-primary/10 ring-1 ring-primary/50')}
        >
          {rows.map(({ task, branch }) => row(task, branch))}
          {rows.length === 0 && (
            <p className="px-2 py-3 text-sm text-muted-foreground">
              {draggedBacklog ? '放開以開始執行' : '目前沒有進行中的任務'}
            </p>
          )}
          {startAim && rows.length > 0 && <p className="px-2 py-2 text-xs text-primary">放開以開始執行</p>}
        </div>

        <section aria-label="待辦" className="mt-3 border-t border-border pt-1">
          <button
            type="button"
            aria-expanded={backlogOpen}
            onClick={toggleBacklog}
            className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left outline-none transition-colors motion-reduce:transition-none hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {backlogOpen ? <ChevronDown className="size-3.5 text-muted-foreground" /> : <ChevronRight className="size-3.5 text-muted-foreground" />}
            <span className="size-1.5 shrink-0 rounded-full bg-muted-foreground" />
            <span className={SECTION_LABEL}>待辦</span>
            <span className="text-xs tabular-nums text-muted-foreground/80">{backlogRows.length}</span>
            <span className="flex-1" />
            {backlogOpen && backlogRows.length > 0 && <span className="text-[11px] text-muted-foreground/70">拖到上方即開始</span>}
          </button>
          {backlogOpen && (
            <div className="mt-1 space-y-1">
              {backlogRows.map(({ task, nested }) => backlogRow(task, nested))}
              {backlogRows.length === 0 && <p className="px-2 py-2 text-sm text-muted-foreground">沒有待辦的卡片</p>}
            </div>
          )}
        </section>
      </div>
    </nav>
  )
}
