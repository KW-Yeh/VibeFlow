import {
  ChevronDown,
  CircleCheckBig,
  CircleDot,
  GitBranch,
  GitPullRequest,
  GitPullRequestDraft,
  GripVertical,
  Layers,
  Loader2,
  Moon,
  MoreHorizontal,
  Network,
  Pencil,
  Redo2,
  Plus,
  Tag,
  Trash2,
  Terminal,
  X,
  Search,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence, LayoutGroup, motion, useReducedMotion, type Variants } from 'motion/react'
import { jevResultLabel, jevRoutingLabel } from '@/lib/jev'

import { Button } from '@/components/ui/button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { IconButton } from '@/components/ui/icon-button'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { itemsFor, KIND_LABELS, pinWaiting, waitingTaskIds, type AttentionItem } from '@/lib/attention'
import { useAttention } from '@/lib/attention-context'
import { CARD_BUSY_DETAIL, CARD_BUSY_LABEL, useCardBusy, useCardBusyMap } from '@/lib/card-busy'
import { openExternal, setTaskStatus } from '@/lib/api'
import { RedoDialog } from '@/components/autonomous'
import { taskStatus } from '@/lib/status'
import { cardMove } from '@/lib/board-moves'
import { COLUMN_LABELS } from '@/lib/column-labels'
import { GITHUB_STATE_CLASS, GITHUB_STATE_LABEL } from '@/lib/github-display'
import { cn } from '@/lib/utils'
import type {
  BoardState,
  ColumnId,
  GithubLink,
  GithubTaskLinks,
  Task,
  TaskProgress,
} from '@/lib/types'
import { StatusMark, TaskProgressBadge } from '@/components/task-progress'
import { AnimatedNumber } from '@/components/ui/animated-number'
import { createEnterVariants, MOTION_INSTANT, MOTION_SPRING, timed } from '@/lib/motion'
import type { GridTerminal } from '@/components/terminal-grid'
import { AppHeaderActions } from '@/components/app-header-actions'
import { HoldButton } from '@/components/ui/hold-button'
import { TagChips, TagPicker, useTags } from '@/components/task-tags'
import { GithubFilterMenu } from '@/components/github-filter-menu'
import {
  EMPTY_BOARD_FILTERS,
  UNTAGGED,
  boardFilterOptions,
  hasBoardFilters,
  isBoardNarrowed,
  liveBoardFilters,
  masterMatch,
  matchesBoardFilters,
  matchesBoardSearch,
  projectLabel,
  type BoardFilters,
  type BoardSearch,
} from '@/lib/board-filter'
import { readBoardFilters, readDoneCollapsed, writeBoardFilters, writeDoneCollapsed } from '@/lib/view-persistence'
import { cardState, cardStateMark } from '@/lib/card-state'

const COLUMNS: ColumnId[] = ['backlog', 'in_progress', 'done']

const COLUMN_LABEL = COLUMN_LABELS

const COLUMN_DOT: Record<ColumnId, string> = {
  backlog: 'bg-muted-foreground/60',
  in_progress: 'bg-warning animate-pulse',
  done: 'bg-success',
}

export { projectLabel }

/** What to show where a card's branch goes; a card made without one says so. */
export function branchLabel(task: Task): string {
  if (task.branch) return task.branch
  if (task.inPlace) return '無分支（直接在資料夾）'
  if (task.noBranch) return '無分支（detached）'
  return ''
}

/** Popover that closes on outside click or Esc. Shared by the card and filter menus. */
export function useDismissible(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) close()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, close])
  return ref
}

export const MENU_ITEM =
  'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none transition-colors motion-reduce:transition-none'

/** w-52 plus the room the menu needs; used to keep it inside the viewport. */
const MENU_WIDTH = 208
const MENU_HEIGHT = 260

function CardMenu({
  task,
  anchor,
  onEdit,
  onTonight,
  onRedo,
  onTags,
  onDelete,
  onClose,
}: {
  task: Task
  /** Viewport rect of the card. The menu is fixed-positioned because the
      column it lives in scrolls, and an absolute menu would be clipped. */
  anchor: { top: number; right: number }
  /** Absent = the card is read-only (only Backlog cards are editable). */
  onEdit?: () => void
  /** 待辦 cards: put on or take off tonight's list. */
  onTonight?: () => void
  /** Running cards: go out again with the next 下班派工. */
  onRedo?: () => void
  onTags: () => void
  onDelete: () => void
  onClose: () => void
}) {
  const ref = useDismissible(true, onClose)
  // Keep the menu on screen for cards near the right edge or the splitter.
  const left = Math.max(8, Math.min(anchor.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8))
  const top = Math.max(8, Math.min(anchor.top, window.innerHeight - MENU_HEIGHT))

  // Portaled: the card is a [data-glass] surface, and its backdrop-filter makes
  // it the containing block of a fixed descendant.
  return createPortal(
    <div
      ref={ref}
      role="menu"
      style={{ top, left }}
      // The menu is a DOM child of the card, which is itself clickable.
      onClick={(event) => event.stopPropagation()}
      data-glass=""
      className="fixed z-50 w-52 rounded-md border border-border bg-glass-strong p-1 text-popover-foreground shadow-lg"
    >
      {onEdit && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onEdit()
            onClose()
          }}
          className={cn('focus-visible:ring-[3px] focus-visible:ring-ring/50', MENU_ITEM, 'hover:bg-accent hover:text-accent-foreground')}
        >
          <Pencil className="size-3.5 shrink-0" />
          編輯任務
        </button>
      )}

      {onTonight && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onTonight()
            onClose()
          }}
          className={cn('focus-visible:ring-[3px] focus-visible:ring-ring/50', MENU_ITEM, 'hover:bg-accent hover:text-accent-foreground')}
        >
          <Moon className="size-3.5 shrink-0" />
          {taskStatus(task) === 'ready' ? '取消排進今晚' : '排進今晚'}
        </button>
      )}

      {onRedo && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onRedo()
            onClose()
          }}
          className={cn('focus-visible:ring-[3px] focus-visible:ring-ring/50', MENU_ITEM, 'hover:bg-accent hover:text-accent-foreground')}
        >
          <Redo2 className="size-3.5 shrink-0" />
          改方向重派…
        </button>
      )}

      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onTags()
          onClose()
        }}
        className={cn('focus-visible:ring-[3px] focus-visible:ring-ring/50', MENU_ITEM, 'hover:bg-accent hover:text-accent-foreground')}
      >
        <Tag className="size-3.5 shrink-0" />
        標籤…
      </button>

      <HoldButton
        role="menuitem"
        onConfirm={() => {
          onDelete()
          onClose()
        }}
        className={cn(MENU_ITEM, 'text-destructive hover:bg-destructive/15')}
        title={`按住以刪除任務「${task.title}」（清理 worktree）`}
      >
        <Trash2 className="size-3.5 shrink-0" />
        按住刪除任務
      </HoldButton>
    </div>,
    document.body
  )
}

function GithubLinkButton({ link }: { link: GithubLink }) {
  const Icon =
    link.kind === 'issue' ? CircleDot : link.state === 'draft' ? GitPullRequestDraft : GitPullRequest
  const kind = link.kind === 'issue' ? 'Issue' : 'PR'
  return (
    <button
      type="button"
      title={`${kind} #${link.number} · ${GITHUB_STATE_LABEL[link.state]}（在 GitHub 開啟）`}
      aria-label={`在 GitHub 開啟 ${kind} #${link.number}`}
      onClick={(event) => {
        event.stopPropagation()
        void openExternal(link.url)
      }}
      className={cn(
        'flex shrink-0 items-center gap-0.5 rounded-xs outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50',
        GITHUB_STATE_CLASS[link.state]
      )}
    >
      <Icon className="size-3" />#{link.number}
    </button>
  )
}

/** The id a master and its notes call a card by — shown wherever cards are listed so the two can be matched. */
export function TaskId({ id, className }: { id: string; className?: string }) {
  return (
    <span className={cn('shrink-0 font-mono text-[11px] text-muted-foreground/80', className)} title={`任務 id：${id}`}>
      {id}
    </span>
  )
}

/** Where a dispatched card stands, as one mark: its column, sharpened by what its agent is doing. */
export function slaveState(
  column: ColumnId,
  task: Task,
  progress: TaskProgress | undefined,
  /** The master's cards that are Done, for telling what a card still waits on. */
  doneIds?: ReadonlySet<string>
): { dot: string; label: string; spinning?: boolean } {
  if (column === 'done') return { dot: 'bg-success', label: COLUMN_LABELS.done }
  if (column === 'backlog') {
    if (task.launchError) return { dot: 'bg-destructive', label: '開始失敗' }
    const waitingOn = (task.after ?? []).filter((id) => !doneIds?.has(id))
    if (task.after?.length && doneIds) {
      return waitingOn.length
        ? { dot: 'bg-muted-foreground/60', label: `等待 ${waitingOn.join('、')}` }
        : { dot: 'bg-primary', label: '可開始' }
    }
    return { dot: 'bg-muted-foreground/60', label: COLUMN_LABELS.backlog }
  }
  const mark = cardStateMark(cardState(task, progress))
  return { dot: mark.dot, label: mark.label, spinning: mark.spinning }
}

export interface SlaveEntry {
  task: Task
  column: ColumnId
}

export function todoCount(progress: TaskProgress | undefined): string | null {
  const todos = progress?.todos
  if (!todos?.length) return null
  return `${todos.filter((t) => t.status === 'completed').length}/${todos.length}`
}

/** A master's dispatched cards, nested under it whichever column each is in. */
export function SlaveList({
  slaves,
  shown = slaves,
  progress,
  selectedTaskId,
  onSelectTask,
  className = 'ml-3 mt-1 border-l-2 border-master/40 pl-2',
  itemClassName,
}: {
  slaves: SlaveEntry[]
  /** The ones the board filter lets through; waits still resolve against every slave. */
  shown?: SlaveEntry[]
  className?: string
  itemClassName?: string
  progress: Record<string, TaskProgress>
  selectedTaskId: string | null
  onSelectTask: (taskId: string) => void
}) {
  const doneIds = new Set(slaves.filter((s) => s.column === 'done').map((s) => s.task.id))
  return (
    <ul className={cn('space-y-0.5', className)} aria-label="Slave 卡片">
      {shown.map(({ task, column }) => {
        const state = slaveState(column, task, progress[task.id], doneIds)
        const waiting = column === 'backlog' && Boolean(task.after?.length) && !task.launchError
        const todos = column === 'in_progress' ? todoCount(progress[task.id]) : null
        return (
          <li key={task.id} className={itemClassName}>
            <button
              type="button"
              onClick={() => onSelectTask(task.id)}
              title={`${task.title} · ${projectLabel(task)} · ${state.label}`}
              className={cn(
                'flex w-full items-center gap-2 rounded-sm px-1.5 py-1 text-left text-xs outline-none transition-colors motion-reduce:transition-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50',
                task.id === selectedTaskId && 'bg-accent'
              )}
            >
              <StatusMark {...state} />
              <TaskId id={task.id} />
              <span
                className={cn(
                  'min-w-0 flex-1 truncate',
                  column === 'done' ? 'text-muted-foreground' : 'text-foreground'
                )}
              >
                {task.title}
              </span>
              <span className="max-w-[40%] shrink-0 truncate text-muted-foreground">
                {waiting ? state.label : projectLabel(task)}
              </span>
              {todos && <span className="shrink-0 tabular-nums text-muted-foreground">{todos}</span>}
            </button>
          </li>
        )
      })}
    </ul>
  )
}

function MasterSummary({ slaves }: { slaves: SlaveEntry[] }) {
  const done = slaves.filter((s) => s.column === 'done').length
  const running = slaves.filter((s) => s.column === 'in_progress').length
  return (
    <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
      <Network className="size-3 shrink-0 text-master" />
      <span className="min-w-0 flex-1 truncate">
        {slaves.length === 0
          ? '還沒有 slave 卡片'
          : `${slaves.length} 個 slave · ${running} 執行中 · ${done} 完成`}
      </span>
    </div>
  )
}

function TaskCard({
  task,
  column,
  progress,
  links,
  selected,
  onSelect,
  onEdit,
  onDelete,
  onOpenTerminal,
  terminals,
  onShowTerminal,
  slaves,
  waiting,
  onDragStart,
  onDragEnd,
}: {
  task: Task
  column: ColumnId
  /** The card's first item in 等你: its reason is written at the card's foot. */
  waiting?: AttentionItem
  /** Present only for a master card: the cards it dispatched. */
  slaves?: SlaveEntry[]
  progress: TaskProgress | null
  links?: GithubTaskLinks
  selected: boolean
  onSelect: () => void
  onEdit?: () => void
  onDelete: () => void
  onOpenTerminal: () => void
  terminals: GridTerminal[]
  onShowTerminal: (sessionKey: string) => void
  onDragStart: () => void
  onDragEnd: () => void
}) {
  const cardRef = useRef<HTMLDivElement>(null)
  const [menuAnchor, setMenuAnchor] = useState<{ top: number; right: number } | null>(
    null
  )
  const menuOpen = menuAnchor !== null
  const [tagAnchor, setTagAnchor] = useState<{ top: number; right: number } | null>(null)
  const [redoOpen, setRedoOpen] = useState(false)
  const running = column === 'in_progress'
  const done = column === 'done'
  const isMaster = task.role === 'master'
  const busy = useCardBusy(task.id)
  const terminalDirectory = isMaster ? '工作' : running || (done && task.worktreePath) ? '分支' : '專案'

  const status = taskStatus(task)
  const canTonight = !isMaster && column === 'backlog'
  const toggleTonight = () => {
    const off = status === 'ready'
    void setTaskStatus(task.id, off ? null : 'ready', off ? undefined : '排進今晚').catch(() => {})
  }

  return (
    <>
    <div
      ref={cardRef}
      role="button"
      tabIndex={0}
      aria-label={`開啟任務：${task.title}`}
      aria-busy={busy ? true : undefined}
      aria-disabled={busy ? true : undefined}
      title={busy ? CARD_BUSY_DETAIL[busy] : undefined}
      onClick={busy ? undefined : onSelect}
      onKeyDown={(event) => {
        // Only when the card itself has focus — Enter on the actions menu
        // inside it must not also open the task.
        if (busy || event.target !== event.currentTarget) return
        if (event.key !== 'Enter' && event.key !== ' ') return
        event.preventDefault()
        onSelect()
      }}
      data-glass=""
      className={cn(
        'relative rounded-md border bg-glass p-3 outline-none transition-[border-color,opacity] motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        busy ? 'cursor-wait opacity-60 [&_button]:pointer-events-none' : 'cursor-pointer',
        done && 'bg-glass/60',
        isMaster && 'bg-master/5',
        isMaster && !selected && 'border-master/50 hover:border-master/70',
        selected
          ? 'border-primary shadow-[0_0_0_2px] shadow-primary/20'
          : 'border-border hover:border-input'
      )}
    >
      {/* Header: keep the terminal and menu actions in fixed positions. */}
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span
          draggable={!busy}
          title={busy ? undefined : '拖拉以移動卡片'}
          onClick={(event) => event.stopPropagation()}
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = 'move'
            event.dataTransfer.setData('text/plain', task.id)
            if (cardRef.current) event.dataTransfer.setDragImage(cardRef.current, 12, 12)
            onDragStart()
          }}
          onDragEnd={onDragEnd}
          className={cn(
            '-my-1 -ml-1 flex shrink-0 touch-none items-center rounded-xs py-1 text-muted-foreground/60 transition-colors motion-reduce:transition-none',
            busy ? 'cursor-wait' : 'cursor-grab hover:bg-accent hover:text-foreground active:cursor-grabbing'
          )}
        >
          <GripVertical className="size-3.5" />
        </span>
        {isMaster ? (
          <Network className="size-3 shrink-0 text-master" />
        ) : (
          <Layers className="size-3 shrink-0" />
        )}
        <span className={cn('min-w-0 flex-1 truncate', isMaster && 'font-medium text-master')}>
          {projectLabel(task)}
        </span>

        <TaskId id={task.id} />
        <IconButton
          aria-label={`在${terminalDirectory}目錄開啟 Terminal：${task.title}`}
          title={`在${terminalDirectory}目錄開啟額外 Terminal`}
          disabled={Boolean(busy)}
          onClick={(event) => { event.stopPropagation(); onOpenTerminal() }}
          className="size-6 shrink-0 p-1"
        >
          <Terminal className="size-3.5" />
        </IconButton>
        {busy ? (
          <span className="flex shrink-0 items-center gap-1 rounded-xs bg-muted px-1.5 py-0.5 font-medium text-muted-foreground">
            <Loader2 className="size-2.5 animate-spin" />
            {CARD_BUSY_LABEL[busy]}
          </span>
        ) : done ? (
          <span className="flex shrink-0 items-center gap-1 rounded-xs bg-primary/15 px-1.5 py-0.5 font-medium text-primary">
            <CircleCheckBig className="size-2.5" />
            complete
          </span>
        ) : (
          <IconButton
            aria-label={`任務選項：${task.title}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            title="移動、編輯或刪除"
            onClick={(event) => {
              event.stopPropagation()
              if (menuOpen) {
                setMenuAnchor(null)
                return
              }
              const rect = cardRef.current?.getBoundingClientRect()
              if (!rect) return
              setMenuAnchor({ top: rect.top + 32, right: rect.right - 4 })
            }}
            className="size-5 shrink-0 p-0.5"
          >
            <MoreHorizontal className="size-3.5" />
          </IconButton>
        )}
      </div>

      {/* Body: the whole card selects the task; the menu above stops propagation. */}
      <div className="mt-2" title={task.title}>
        <span
          className={cn(
            'line-clamp-2 text-[15px] font-medium leading-[1.4]',
            done ? 'text-muted-foreground' : 'text-foreground'
          )}
        >
          {task.title}
        </span>
      </div>

      {!done && <TagChips task={task} className="mt-2" />}

      {isMaster ? (
        <MasterSummary slaves={slaves ?? []} />
      ) : (
        <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
          <GitBranch className="size-3 shrink-0" />
          <span
            className="min-w-0 flex-1 truncate"
            title={column === 'backlog' && !task.worktreePath && !task.noBranch ? '分支會在開始執行時建立' : undefined}
          >
            {branchLabel(task)}
            {column === 'backlog' && !task.worktreePath && !task.noBranch && (
              <span className="text-muted-foreground/70">（開始時建立）</span>
            )}
          </span>
          {links?.issue && <GithubLinkButton link={links.issue} />}
          {links?.pr && <GithubLinkButton link={links.pr} />}
        </div>
      )}

      {terminals.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5" aria-label="已開啟的 Terminal">
          {terminals.map((terminal) => (
            <button
              key={terminal.sessionKey}
              type="button"
              aria-label={`查看 Terminal：${terminal.title}`}
              title={terminal.title}
              onClick={(event) => { event.stopPropagation(); onShowTerminal(terminal.sessionKey) }}
              className="flex max-w-full items-center gap-1 rounded-sm bg-muted px-1.5 py-0.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <Terminal className="size-3 shrink-0" />
              <span className="min-w-0 truncate">{terminal.title}</span>
            </button>
          ))}
        </div>
      )}

      {(running || done) && <TaskProgressBadge progress={progress} usage={task.usage} />}

      {waiting && (
        <p className="mt-1.5 truncate text-xs font-medium text-warning" title={waiting.evidence[0]}>
          {KIND_LABELS[waiting.kind] ?? waiting.kind}{waiting.evidence[0] ? `：${waiting.evidence[0]}` : ''}
        </p>
      )}

      {busy && (
        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
          <Loader2 className="size-3 shrink-0 animate-spin" />
          <span className="min-w-0 truncate">{CARD_BUSY_DETAIL[busy]}</span>
        </p>
      )}

      {task.jevRoute?.status === 'routing' && (
        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
          <Loader2 className="size-3 shrink-0 animate-spin" />
          <span className="min-w-0 truncate">Jev：{jevRoutingLabel(task.jevRoute)}</span>
        </p>
      )}

      {task.jevRoute && task.jevRoute.status !== 'routing' && (
        <p className="mt-1.5 truncate text-xs text-muted-foreground" title={task.jevRoute.reason}>
          {jevResultLabel(task.jevRoute, task.model)}
        </p>
      )}

      {running && task.statusNote?.reason && task.tags?.includes(`status:${task.statusNote.status}`) && (
        <p className="mt-1.5 truncate text-xs text-muted-foreground" title={task.statusNote.reason}>
          {task.statusNote.reason}
        </p>
      )}

      {task.quotaWait && (
        <p className="mt-1.5 truncate text-xs text-muted-foreground" role="status">
          {task.quotaWait.resetsAt
            ? `額度重置：${new Date(task.quotaWait.resetsAt).toLocaleString()}`
            : '額度重置時間未知，定時探測中'}
        </p>
      )}

      {column === 'backlog' && task.launchError && (
        <p className="mt-1.5 truncate text-xs text-destructive" title={task.launchError}>
          開始失敗：{task.launchError}
        </p>
      )}

      {menuAnchor && (
        <CardMenu
          task={task}
          anchor={menuAnchor}
          onEdit={onEdit}
          onTonight={canTonight ? toggleTonight : undefined}
          onRedo={running && !isMaster && task.launchedAt && task.worktreePath ? () => setRedoOpen(true) : undefined}
          onTags={() => setTagAnchor(menuAnchor)}
          onDelete={onDelete}
          onClose={() => setMenuAnchor(null)}
        />
      )}

      {tagAnchor && <TagPicker task={task} anchor={tagAnchor} onClose={() => setTagAnchor(null)} />}
    </div>
    <RedoDialog task={redoOpen ? task : null} onClose={() => setRedoOpen(false)} />
    </>
  )
}

export interface BoardColumnsProps {
  board: BoardState
  progress: Record<string, TaskProgress>
  selectedTaskId: string | null
  onSelectTask: (taskId: string) => void
  onDropCard: (task: Task, from: ColumnId, to: ColumnId) => void
  /** Reorder a card within its column; `beforeId` null = the column's end. */
  onMoveTask: (taskId: string, beforeId: string | null) => void
  onEditTask: (taskId: string) => void
  onDeleteTask: (taskId: string) => void
  onOpenTaskTerminal: (taskId: string) => void
  taskTerminals: GridTerminal[]
  onShowTaskTerminal: (sessionKey: string) => void
  onNewTask: () => void
  view: BoardView
  onViewChange: (next: BoardView) => void
  taskLinks: Record<string, GithubTaskLinks>
  /** Board-wide controls shown in the header before the new-task button (the release switch). */
}

export function BoardColumns({
  board,
  progress,
  view,
  onViewChange,
  taskLinks,
  selectedTaskId,
  onSelectTask,
  onDropCard,
  onMoveTask,
  onEditTask,
  onDeleteTask,
  onOpenTaskTerminal,
  taskTerminals,
  onShowTaskTerminal,
  onNewTask,
}: BoardColumnsProps) {
  const [dragging, setDragging] = useState<{ task: Task; from: ColumnId } | null>(null)
  const [dropTarget, setDropTarget] = useState<ColumnId | null>(null)
  // Where a card dragged within its own column would land: before this card, or at the end (null).
  const [insertAt, setInsertAt] = useState<{ column: ColumnId; beforeId: string | null } | null>(null)
  const endDrag = () => {
    setDragging(null)
    setDropTarget(null)
    setInsertAt(null)
  }
  const aimInsert = (column: ColumnId, beforeId: string | null) => {
    if (insertAt?.column !== column || insertAt.beforeId !== beforeId) setInsertAt({ column, beforeId })
  }
  const dropInColumn = (column: ColumnId) => {
    if (!dragging || !insertAt || insertAt.column !== column) return
    const order = board[column].map((t) => t.id)
    const next = order[order.indexOf(dragging.task.id) + 1] ?? null
    if (insertAt.beforeId !== dragging.task.id && insertAt.beforeId !== next) {
      onMoveTask(dragging.task.id, insertAt.beforeId)
    }
  }
  const { items: attentionItems } = useAttention()
  const waitingIds = waitingTaskIds(attentionItems)
  const busyMap = useCardBusyMap()
  const finishingCount = board.done.filter((t) => busyMap[t.id] === 'finishing').length
  const [doneCollapsed, setDoneCollapsed] = useState(readDoneCollapsed)
  const changeDoneCollapsed = (collapsed: boolean) => {
    setDoneCollapsed(collapsed)
    writeDoneCollapsed(collapsed)
  }
  const { tags } = useTags()
  const [savedFilters, setSavedFilters] = useState<BoardFilters>(EMPTY_BOARD_FILTERS)
  const filtersRead = useRef(false)
  useEffect(() => {
    setSavedFilters(readBoardFilters())
    filtersRead.current = true
  }, [])
  const setFilters = (next: BoardFilters) => {
    setSavedFilters(next)
    if (filtersRead.current) writeBoardFilters(next)
  }
  // Run times are shown to the minute, so a 30s tick is enough to keep them honest.

  const allTasks = [...board.backlog, ...board.in_progress, ...board.done]
  const reducedMotion = useReducedMotion() ?? false
  const allIds = new Set(allTasks.map((task) => task.id))
  // Cards already on the board when it first showed any are not "new": only a
  // card that arrives later (CLI, master, Jira) animates in.
  const knownIds = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (knownIds.current === null && allIds.size === 0) return
    knownIds.current = new Set([...(knownIds.current ?? []), ...allIds])
  })
  const isNew = (id: string) => knownIds.current !== null && !knownIds.current.has(id)
  const cardVariants = (id: string): Variants => ({
    ...createEnterVariants({ timing: 'spatial', transform: { y: -8, scale: 0.98 }, reducedMotion }),
    // A card still on the board is travelling to another column (or under a
    // master): its shared layout carries it, so the copy left here just goes.
    exit: (ids: Set<string>) =>
      ids.has(id)
        ? { opacity: 0, transition: MOTION_INSTANT }
        : { opacity: 0, scale: reducedMotion ? 1 : 0.96, transition: timed('micro', reducedMotion, 'exit') },
  })
  const filters = liveBoardFilters(savedFilters, tags)
  const [query, setQuery] = useState('')
  const search: BoardSearch = { query, prNumberOf: (task) => taskLinks[task.id]?.pr?.number }
  const filterOptions = boardFilterOptions(allTasks, tags, filters)
  const tagName = (id: string) => (id === UNTAGGED ? '無標籤' : tags.find((t) => t.id === id)?.name ?? id)

  // A finished master's cards are history: folded unless someone opens them.
  const [masterFolded, setMasterFolded] = useState<Record<string, boolean>>({})
  const isFolded = (id: string, column: ColumnId) => masterFolded[id] ?? column === 'done'
  const masterIds = new Set(allTasks.filter((t) => t.role === 'master').map((t) => t.id))
  const slavesOf = (masterId: string): SlaveEntry[] =>
    COLUMNS.flatMap((column) =>
      board[column].filter((t) => t.masterId === masterId).map((task) => ({ task, column }))
    )
  // A dispatched card lives under its master, not loose in its own column; one
  // whose master is gone is an ordinary card again.
  const nested = (task: Task) => Boolean(task.masterId && masterIds.has(task.masterId))
  const visible = (column: ColumnId) =>
    board[column].filter((task) => {
      if (nested(task)) return false
      if (task.role === 'master') return masterMatch(task, slavesOf(task.id), filters, search).visible
      return matchesBoardFilters(task, filters) && matchesBoardSearch(task, search)
    })
  const narrowed = isBoardNarrowed(filters, search)
  const clearNarrowing = () => {
    setQuery('')
    setFilters(EMPTY_BOARD_FILTERS)
  }
  const shownIn: Record<ColumnId, Task[]> = {
    backlog: visible('backlog'),
    in_progress: visible('in_progress'),
    done: visible('done'),
  }
  const hiddenDoneMatches = narrowed && doneCollapsed ? shownIn.done.length : 0
  const nothingOnScreen =
    narrowed && allTasks.length > 0 && COLUMNS.every((column) => shownIn[column].length === 0 || (column === 'done' && doneCollapsed))
  const emptyText = (column: ColumnId) => {
    if (narrowed && board[column].some((task) => !nested(task))) return '沒有符合的卡片'
    return column === 'backlog' ? null : '尚無任務'
  }
  const toggleMaster = (id: string, column: ColumnId) =>
    setMasterFolded((current) => ({ ...current, [id]: !(current[id] ?? column === 'done') }))

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-5">
        <ViewTabs value={view} onChange={onViewChange} />
        <AppHeaderActions onNewTask={onNewTask} />
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-border px-5 py-2">
        <label title="搜尋卡片（按 / 跳到這裡）" className="flex h-8 w-64 min-w-0 shrink items-center gap-2 rounded-md border border-input bg-glass px-2.5 text-sm focus-within:ring-[3px] focus-within:ring-ring/50">
          <Search aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="sr-only">搜尋卡片</span>
          <input
            type="search"
            data-board-search=""
            aria-keyshortcuts="/"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setQuery('')
            }}
            placeholder="搜尋標題、描述、分支、id、PR"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              aria-label="清除搜尋"
              onClick={() => setQuery('')}
              className="shrink-0 rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <X className="size-3.5" />
            </button>
          )}
        </label>
        <GithubFilterMenu
          name="專案"
          allLabel="所有專案"
          icon={Layers}
          options={filterOptions.projects}
          value={filters.projects}
          onChange={(projects) => setFilters({ ...filters, projects })}
        />
        <GithubFilterMenu
          name="標籤"
          allLabel="所有標籤"
          icon={Tag}
          options={filterOptions.tags}
          value={filters.tags}
          onChange={(next) => setFilters({ ...filters, tags: next })}
          optionLabel={tagName}
        />
        {hasBoardFilters(filters) && (
          <button
            type="button"
            onClick={clearNarrowing}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted-foreground outline-none transition-colors motion-reduce:transition-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <X className="size-3" />
            清除篩選
          </button>
        )}
      </div>

      {nothingOnScreen && (
        <div role="status" className="flex shrink-0 items-center gap-3 px-5 pt-3 text-sm">
          <span>{hiddenDoneMatches > 0 ? `符合的 ${hiddenDoneMatches} 張卡片都在收合的「${COLUMN_LABEL.done}」欄` : '沒有符合的卡片'}</span>
          {hiddenDoneMatches > 0 && (
            <Button size="sm" variant="outline" className="rounded-full" onClick={() => changeDoneCollapsed(false)}>
              展開查看
            </Button>
          )}
          <Button size="sm" variant="outline" className="rounded-full" onClick={clearNarrowing}>
            清除篩選
          </Button>
        </div>
      )}

      {/* Hidden columns have no measurable layout. Recreate their animation
          tree on return so workspace updates cannot leave stale projections.
          Filter and master expansion state stay in BoardColumns. */}
      {view === 'board' && <LayoutGroup id="board-cards">
      <div
        className="grid min-h-0 flex-1 gap-4 overflow-hidden px-5 pb-4 pt-3"
        style={{ gridTemplateColumns: doneCollapsed ? 'minmax(0,1fr) minmax(0,1fr) 5rem' : 'repeat(3, minmax(0,1fr))' }}
      >
        {COLUMNS.map((column) => {
          const shown = shownIn[column]
          const tasks = column === 'in_progress' ? pinWaiting(shown, waitingIds) : shown
          const pinned = column === 'in_progress' ? new Set(tasks.filter((t) => waitingIds.includes(t.id)).map((t) => t.id)) : new Set<string>()
          const folded = column === 'done' && doneCollapsed
          const droppable = dragging !== null && cardMove(dragging.from, column) !== null
          return (
            <section
              key={column}
              data-column={column}
              onDragOver={(event) => {
                if (dragging?.from === column) {
                  if (pinned.has(dragging.task.id)) return
                  event.preventDefault()
                  event.dataTransfer.dropEffect = 'move'
                  // Below the last card: the end of the column. Cards aim for themselves.
                  if (!(event.target as Element).closest('[data-card-id]')) aimInsert(column, null)
                  return
                }
                if (!droppable) return
                event.preventDefault()
                event.dataTransfer.dropEffect = 'move'
                if (dropTarget !== column) setDropTarget(column)
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                  setDropTarget((current) => (current === column ? null : current))
                }
              }}
              onDrop={(event) => {
                if (dragging?.from === column) {
                  if (pinned.has(dragging.task.id)) return
                  event.preventDefault()
                  dropInColumn(column)
                  endDrag()
                  return
                }
                if (!droppable || !dragging) return
                event.preventDefault()
                onDropCard(dragging.task, dragging.from, column)
                endDrag()
              }}
              className={cn(
                'flex min-h-0 flex-col gap-2 rounded-md transition-[background-color,opacity,box-shadow] motion-reduce:transition-none',
                droppable && 'bg-accent/30',
                dropTarget === column && 'bg-accent/60 shadow-[0_0_0_2px] shadow-primary/40',
                dragging && !droppable && dragging.from !== column && 'opacity-40'
              )}
            >
              <div className={cn('flex shrink-0 items-center gap-2 px-1', folded && 'flex-col gap-1.5 pt-1')}>
                <span
                  className={cn('size-1.5 shrink-0 rounded-full', COLUMN_DOT[column])}
                />
                <h2
                  className={cn(SECTION_LABEL, column === 'in_progress' && 'text-warning')}
                >
                  {COLUMN_LABEL[column]}
                </h2>
                <AnimatedNumber value={tasks.length} className="text-xs tabular-nums text-muted-foreground/80" />
                {folded && hiddenDoneMatches > 0 && (
                  <span className="text-xs font-medium text-primary">張符合</span>
                )}
                {column === 'in_progress' && pinned.size > 0 && (
                  <span className="text-xs font-medium text-warning">· {pinned.size} 張等你</span>
                )}
                {column === 'done' && !folded && (
                  <button
                    type="button"
                    onClick={() => changeDoneCollapsed(true)}
                    className="ml-auto rounded-sm px-1.5 py-0.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    收合
                  </button>
                )}
              </div>

              {folded ? (
                <>
                  <button
                    type="button"
                    onClick={() => changeDoneCollapsed(false)}
                    aria-label="展開已完成"
                    className="mx-auto rounded-sm px-1.5 py-0.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    展開
                  </button>
                  {finishingCount > 0 && (
                    <p
                      role="status"
                      title={CARD_BUSY_DETAIL.finishing}
                      className="mx-auto mt-2 flex flex-col items-center gap-1 text-center text-xs text-muted-foreground"
                    >
                      <Loader2 className="size-3.5 animate-spin" />
                      {CARD_BUSY_LABEL.finishing} {finishingCount}
                    </p>
                  )}
                </>
              ) : (
              <motion.div layoutScroll className="min-h-0 flex-1 space-y-2 overflow-y-auto rounded-md p-1">
                <AnimatePresence initial={false} custom={allIds}>
                {tasks.map((task, index) => {
                  const slaves = task.role === 'master' ? slavesOf(task.id) : undefined
                  const listed = slaves && masterMatch(task, slaves, filters, search).slaves
                  const collapsed = isFolded(task.id, column)
                  const aiming = insertAt?.column === column
                  const lineBefore = aiming && insertAt.beforeId === task.id
                  const lineAfter = aiming && insertAt.beforeId === null && index === tasks.length - 1
                  return (
                    <motion.div
                      key={task.id}
                      layout="position"
                      layoutId={`card-${task.id}`}
                      transition={MOTION_SPRING.layout}
                      variants={cardVariants(task.id)}
                      custom={allIds}
                      initial={isNew(task.id) ? 'hidden' : false}
                      animate="visible"
                      exit="exit"
                      className="relative"
                      data-card-id={task.id}
                      onDragOver={(event) => {
                        if (dragging?.from !== column || pinned.has(dragging.task.id)) return
                        const rect = event.currentTarget.getBoundingClientRect()
                        const upper = event.clientY < rect.top + rect.height / 2
                        aimInsert(column, upper ? task.id : tasks[index + 1]?.id ?? null)
                      }}
                    >
                      {lineBefore && <span aria-hidden="true" className="pointer-events-none absolute -top-[5px] inset-x-0 h-0.5 rounded-full bg-primary" />}
                      {lineAfter && <span aria-hidden="true" className="pointer-events-none absolute -bottom-[5px] inset-x-0 h-0.5 rounded-full bg-primary" />}
                      <TaskCard
                        task={task}
                        column={column}
                        slaves={slaves}
                        waiting={column === 'in_progress' ? itemsFor(attentionItems, task.id)?.first : undefined}
                        progress={column === 'in_progress' ? progress[task.id] ?? null : null}
                        links={taskLinks[task.id]}
                        selected={task.id === selectedTaskId}
                        onSelect={() => onSelectTask(task.id)}
                        onEdit={column === 'backlog' ? () => onEditTask(task.id) : undefined}
                        onDelete={() => onDeleteTask(task.id)}
                        onOpenTerminal={() => onOpenTaskTerminal(task.id)}
                        terminals={taskTerminals.filter((terminal) => terminal.taskId === task.id)}
                        onShowTerminal={onShowTaskTerminal}
                        onDragStart={() => setDragging({ task, from: column })}
                        onDragEnd={endDrag}
                      />
                      {listed && listed.length > 0 && (
                        <>
                          <button
                            type="button"
                            aria-expanded={!collapsed}
                            onClick={() => toggleMaster(task.id, column)}
                            className="ml-3 mt-1 flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs text-muted-foreground outline-none transition-colors motion-reduce:transition-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                          >
                            <ChevronDown
                              className={cn('size-3 transition-transform motion-reduce:transition-none', collapsed && '-rotate-90')}
                            />
                            {collapsed ? `展開 ${listed.length} 個 slave` : '收合'}
                          </button>
                          {!collapsed && (
                            <SlaveList
                              slaves={slaves}
                              shown={listed}
                              progress={progress}
                              selectedTaskId={selectedTaskId}
                              onSelectTask={onSelectTask}
                            />
                          )}
                        </>
                      )}
                    </motion.div>
                  )
                })}
                </AnimatePresence>

                {tasks.length === 0 && emptyText(column) && (
                  <p className="px-2 py-1 text-sm text-muted-foreground">{emptyText(column)}</p>
                )}

                {column === 'backlog' && (
                  <button
                    type="button"
                    onClick={onNewTask}
                    className="flex w-full items-center justify-center gap-1.5 rounded-md px-3 py-2.5 text-sm text-muted-foreground outline-none transition-colors motion-reduce:transition-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <Plus className="size-3.5" />
                    新增任務
                  </button>
                )}
              </motion.div>
              )}
            </section>
          )
        })}
      </div>
      </LayoutGroup>}
    </div>
  )
}
