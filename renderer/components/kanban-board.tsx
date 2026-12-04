import {
  AnimatePresence,
  motion,
  useAnimationControls,
  useReducedMotion,
} from 'motion/react'
import { AlertTriangle, Loader2, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'

import { BacklogTaskPane } from '@/components/backlog-task-pane'
import { BoardColumns } from '@/components/board-columns'
import { MessageCenter } from '@/components/message-center'
import { MessageLayer } from '@/components/message-layer'
import { AppHeaderActions } from '@/components/app-header-actions'
import type { GridTerminal } from '@/components/terminal-grid'
import { TaskWorkspacePanel } from '@/components/task-workspace-panel'
import { LayoutMenu } from '@/components/layout-menu'
import { DragGrip, dragHandleFor } from '@/components/quadrant-grid'
import {
  GRID_PRESETS,
  applyPreset,
  applyToAll,
  groupCards,
  moveToHalf,
  reconcileGrid,
  runningOrder,
  swapCards,
  type GridArea,
  type GridGroup,
} from '@/lib/workspace-grid'
import { WorkspaceTaskRail } from '@/components/workspace-task-rail'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import {
  resetTaskRun,
  continueTask,
  termSessionExists,
} from '@/lib/api'
import { cardMove } from '@/lib/board-moves'
import { cardState, needsAttention } from '@/lib/card-state'
import { isStopUnread, markStopSeen, pruneSeenStops, useSeenStops } from '@/lib/seen-stops'
import { pruneSeenPrComments } from '@/lib/seen-pr-comments'
import { createEnterVariants } from '@/lib/motion'
import { useCardMessages } from '@/lib/use-card-messages'
import { cn } from '@/lib/utils'
import {
  readWorkspaceRailCollapsed,
  writeWorkspaceRailCollapsed,
} from '@/lib/view-persistence'
import type {
  BoardState,
  ColumnId,
  GithubTaskLinks,
  LaunchIntent,
  WorkspaceGrid,
  Task,
  TaskProgress,
} from '@/lib/types'

interface KanbanBoardProps {
  board: BoardState
  onBoardChange: (board: BoardState) => void
  /** Reorder a card within its column; `beforeId` null = the column's end. */
  onMoveTask: (taskId: string, beforeId: string | null) => void
  onEditTask: (taskId: string) => void
  onTaskDone: (taskId: string) => Promise<void> | void
  onDeleteTask: (taskId: string) => void
  onOpenTaskTerminal: (taskId: string) => void
  taskTerminals: GridTerminal[]
  onShowTaskTerminal: (sessionKey: string) => void
  /** Live progress of running cards keyed by task id (from core's transcript reader). */
  progress: Record<string, TaskProgress>
  /** Currently selected task id (shown on the workspace page). */
  selectedTaskId?: string | null
  /** Select a task and show its workspace. */
  onSelectTask: (taskId: string) => void
  /** A click on a board card: its sheet, not the workspace. */
  onOpenTaskSheet: (taskId: string) => void
  /** A Backlog card to start, staying on the current page; null once taken. */
  startRequest: string | null
  onStartRequest: (taskId: string | null) => void
  /** Board-wide controls for the board header (the release switch). */
  boardToolbar?: ReactNode
  /** Open the new-task dialog. */
  onNewTask: () => void
  /** 'workspace' shows the task workspace; 'board' and 'github' show the board page. */
  view: BoardView
  onViewChange: (next: BoardView) => void
  /** Rendered instead of the board columns while `view` is 'github'. */
  githubView: ReactNode
  /** Each card's Issue/PR, keyed by task id. */
  taskLinks: Record<string, GithubTaskLinks>
  /** The workspace shows every running card at once (an experimental switch). */
  multiCard: boolean
  onMultiCardChange: (next: boolean) => void
  workspaceGrid: WorkspaceGrid
  onWorkspaceGridChange: (grid: WorkspaceGrid) => void
}

interface LaunchEntry {
  launch: LaunchIntent
  nonce: number
}

/** Below this width the task rail starts folded: open beside a docked inspector, it would leave the terminal narrower than its toolbar. */
const RAIL_ROOMY_QUERY = '(min-width: 1280px)'

/** A drag backwards, waiting for the user to accept what it costs. */
interface PullBack {
  task: Task
  from: ColumnId
  to: ColumnId
}

function pullBackCopy({ task, from, to }: PullBack) {
  if (from === 'in_progress') {
    return {
      title: `退回「${task.title}」到待辦？`,
      body: '這會停止 Agent，並捨棄這張卡在本地的 commit、未 commit 的變更、artifacts 與對話（遠端分支不動）。此操作無法復原。',
      confirm: '退回待辦',
      destructive: true,
    }
  }
  if (to === 'backlog') {
    return {
      title: `把「${task.title}」移回待辦？`,
      body: '卡片回到待辦後可以再編輯。之後開始時會重新建立 worktree，並重新跑一次任務。',
      confirm: '移回待辦',
      destructive: false,
    }
  }
  return {
    title: `重新執行「${task.title}」？`,
    body: '這會重新建立 worktree，並用同樣的標題與描述重新啟動 Agent。',
    confirm: '重新執行',
    destructive: false,
  }
}

function initialRailCollapsed(): boolean {
  if (typeof window === 'undefined') return false
  return readWorkspaceRailCollapsed() ?? !window.matchMedia(RAIL_ROOMY_QUERY).matches
}

function WorkspaceSurface({
  active,
  children,
  placement,
  taskId,
  dropTarget,
  onDragOver,
  onDrop,
  onFocus,
  waiting,
}: {
  active: boolean
  children: ReactNode
  /** Set in the multi-card workspace: where this pane sits in the grid. */
  placement?: CSSProperties
  taskId: string
  dropTarget?: boolean
  onDragOver?: (event: DragEvent) => void
  onDrop?: (event: DragEvent) => void
  onFocus?: () => void
  waiting?: boolean
}) {
  const controls = useAnimationControls()
  const reducedMotion = useReducedMotion() ?? false
  const variants = createEnterVariants({
    timing: 'standard',
    initialOpacity: 0.96,
    transform: { x: 4 },
    reducedMotion,
  })

  useEffect(() => {
    controls.stop()
    controls.set('hidden')
    if (active) void controls.start('visible')
  }, [active, controls, reducedMotion])

  return (
    <motion.div
      initial="hidden"
      animate={controls}
      variants={variants}
      inert={!active}
      aria-hidden={!active || undefined}
      data-workspace-pane={taskId}
      style={placement}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onFocusCapture={onFocus}
      className={cn(
        placement ? 'relative flex min-h-0 min-w-0 flex-col overflow-hidden rounded-md border border-border' : 'h-full',
        !active && 'hidden pointer-events-none',
        waiting && 'border-warning/70',
        dropTarget && 'ring-2 ring-primary'
      )}
    >
      {children}
    </motion.div>
  )
}

export function KanbanBoard({
  board,
  onBoardChange,
  onMoveTask,
  onEditTask,
  onTaskDone,
  onDeleteTask,
  onOpenTaskTerminal,
  taskTerminals,
  onShowTaskTerminal,
  progress,
  selectedTaskId,
  onSelectTask,
  onOpenTaskSheet,
  startRequest,
  onStartRequest,
  onNewTask,
  view,
  onViewChange,
  githubView,
  taskLinks,
  boardToolbar,
  multiCard,
  onMultiCardChange,
  workspaceGrid,
  onWorkspaceGridChange,
}: KanbanBoardProps) {
  // Tasks whose terminal has ever been opened. A mounted TaskTerminal stays in
  // the DOM (just hidden) while the card is in progress, so PTY state survives
  // switching tasks and pages.
  const [mounted, setMounted] = useState<Set<string>>(new Set())
  // Per-task armed terminal launch command; bumping `nonce` fires a new launch.
  const [terminalLaunch, setTerminalLaunch] = useState<Record<string, LaunchEntry>>({})
  // Always-current ref so async callbacks (termSessionExists .then) read the
  // latest terminalLaunch without depending on a stale closure.
  const terminalLaunchRef = useRef(terminalLaunch)
  terminalLaunchRef.current = terminalLaunch
  const reducedMotion = useReducedMotion() ?? false
  const surfaceEnterVariants = createEnterVariants({
    timing: 'standard',
    initialOpacity: 0.96,
    transform: { x: 4 },
    reducedMotion,
  })

  const markMounted = (taskId: string) =>
    setMounted((prev) => (prev.has(taskId) ? prev : new Set(prev).add(taskId)))

  const [confirmDone, setConfirmDone] = useState<Task | null>(null)
  const [completeSlaves, setCompleteSlaves] = useState(false)
  const [pullBack, setPullBack] = useState<PullBack | null>(null)
  const [pullingBack, setPullingBack] = useState(false)
  const [pullBackError, setPullBackError] = useState<string | null>(null)

  const wasLaunched = (task: Task) => task.launchedAt != null

  // Arm a launch for the task's terminal; bumping the nonce fires it. Core
  // builds the command (library, board CLI, prompts) at launch time, so an
  // entry enabled in the library takes effect on the very next run.
  const armLaunch = async (task: Task, launch: LaunchIntent = {}) => {
    markMounted(task.id)
    setTerminalLaunch((prev) => ({
      ...prev,
      [task.id]: { launch, nonce: (prev[task.id]?.nonce ?? 0) + 1 },
    }))
  }

  // Resume in-progress tasks that were previously launched (app restart recovery).
  // Only arm a resume if the terminal hasn't already received a pending command
  // in this session — avoids double-sending on re-selection.
  const resumeIfLaunched = (taskId: string, cancelled: () => boolean) => {
    if (terminalLaunchRef.current[taskId]) return
    const task = board.in_progress.find((t) => t.id === taskId)
    if (!task || !wasLaunched(task) || !task.worktreePath) return
    // Selecting a task must not start a fresh run. Auto-resume only when the
    // pinned conversation actually exists on disk; otherwise leave it for the
    // user with an interactive terminal for manual commands.
    void termSessionExists(task.id).then((exists) => {
      if (cancelled() || !exists || terminalLaunchRef.current[task.id]) return
      void armLaunch(task, { resume: true })
    })
  }

  // Auto-mount the selected task terminal so TaskWorkspacePanel renders it immediately.
  useEffect(() => {
    if (!selectedTaskId) return
    markMounted(selectedTaskId)
    let cancelled = false
    resumeIfLaunched(selectedTaskId, () => cancelled)
    return () => {
      cancelled = true
    }
  }, [selectedTaskId]) // eslint-disable-line react-hooks/exhaustive-deps

  const runningKey = board.in_progress.map((t) => t.id).join('\n')
  const multiOnScreen = multiCard && view === 'workspace'
  // The multi-card workspace shows every running card, so each mounts (and resumes) once it is on screen.
  useEffect(() => {
    if (!multiOnScreen) return
    let cancelled = false
    for (const task of board.in_progress) {
      markMounted(task.id)
      resumeIfLaunched(task.id, () => cancelled)
    }
    return () => {
      cancelled = true
    }
  }, [multiOnScreen, runningKey]) // eslint-disable-line react-hooks/exhaustive-deps

  const moveTask = (task: Task, to: ColumnId) => {
    const next: BoardState = {
      backlog: board.backlog.filter((t) => t.id !== task.id),
      in_progress: board.in_progress.filter((t) => t.id !== task.id),
      done: board.done.filter((t) => t.id !== task.id),
    }
    next[to] = [task, ...next[to]]
    onBoardChange(next)

    if (to === 'done') {
      onTaskDone(task.id)
    }
  }

  const startTask = (task: Task) => {
    const withStamp = { ...task, launchedAt: Date.now() }
    onBoardChange({
      backlog: board.backlog.filter((t) => t.id !== task.id),
      in_progress: [withStamp, ...board.in_progress],
      done: board.done,
    })
    void armLaunch(withStamp)
  }

  useEffect(() => {
    if (!startRequest) return
    const task = board.backlog.find((t) => t.id === startRequest)
    if (task) startTask(task)
    onStartRequest(null)
  }, [startRequest]) // eslint-disable-line react-hooks/exhaustive-deps

  // Send a running card back to Backlog instead of relaunching it on the spot.
  // Everything the run produced is thrown away — code, artifacts,
  // conversation — so the later 開始 starts over from the base branch. The
  // control that calls this is held to confirm, so no dialog asks again.
  const returnTaskToBacklog = async (task: Task) => {
    await resetTaskBackToBacklog(task)
    return true
  }

  const resetTaskBackToBacklog = async (task: Task) => {
    const result = await resetTaskRun(task.id)
    if (!result) throw new Error('未連線到 VibeFlow core')
    const next = result.state.board
    onBoardChange({
      backlog: [result.task, ...next.backlog.filter((t) => t.id !== task.id)],
      in_progress: next.in_progress.filter((t) => t.id !== task.id),
      done: next.done.filter((t) => t.id !== task.id),
    })
  }

  const launchAgentOnly = async (task: Task) => {
    await armLaunch(task, { includeTaskPrompt: false })
  }

  // The control that calls this is held to confirm, so a working agent is
  // interrupted on purpose; core builds the new session's brief itself.
  const continueTaskSession = async (task: Task) => {
    const result = await continueTask({ taskId: task.id, force: true })
    if (!result) throw new Error('未連線到 VibeFlow core')
  }

  // Completing a card tears down the worktree that holds the work, so the user
  // confirms before anything is moved — the card stays put until they do.
  const completeTask = (task: Task) => {
    setCompleteSlaves(false)
    setConfirmDone(task)
  }

  // Only running slaves are offered: a Backlog slave has no worktree to clean up
  // and can still be handed to another master.
  const runningSlaves = confirmDone?.role === 'master'
    ? board.in_progress.filter((t) => t.masterId === confirmDone.id)
    : []
  const backlogSlaves = confirmDone?.role === 'master'
    ? board.backlog.filter((t) => t.masterId === confirmDone.id)
    : []

  const confirmTaskDone = async () => {
    if (!confirmDone) return
    const task = confirmDone
    const finishing = completeSlaves ? [task, ...runningSlaves] : [task]
    setConfirmDone(null)
    if (finishing.length === 1) {
      moveTask(task, 'done')
      return
    }
    const ids = new Set(finishing.map((t) => t.id))
    onBoardChange({
      backlog: board.backlog,
      in_progress: board.in_progress.filter((t) => !ids.has(t.id)),
      done: [...finishing, ...board.done],
    })
    // Slaves usually share a project checkout, and cleanup switches and pulls
    // its base branch, so they must not be cleaned up concurrently.
    for (const t of finishing) await onTaskDone(t.id)
  }

  const dropCard = (task: Task, from: ColumnId, to: ColumnId) => {
    const move = cardMove(from, to)
    if (move === 'start') startTask(task)
    else if (move === 'complete') completeTask(task)
    else if (move) {
      setPullBackError(null)
      setPullBack({ task, from, to })
    }
  }

  const confirmPullBack = async () => {
    if (!pullBack) return
    setPullingBack(true)
    setPullBackError(null)
    try {
      await resetTaskBackToBacklog(pullBack.task)
      if (pullBack.to === 'in_progress') onStartRequest(pullBack.task.id)
      setPullBack(null)
    } catch (err) {
      setPullBackError(err instanceof Error ? err.message : String(err))
    } finally {
      setPullingBack(false)
    }
  }

  const pullBackText = pullBack ? pullBackCopy(pullBack) : null

  const [railCollapsed, setRailCollapsed] = useState(initialRailCollapsed)
  const changeRailCollapsed = (collapsed: boolean) => {
    setRailCollapsed(collapsed)
    writeWorkspaceRailCollapsed(collapsed)
  }

  const onWorkspace = view === 'workspace'

  const selectedRunning = selectedTaskId ? board.in_progress.find((t) => t.id === selectedTaskId) ?? null : null
  const selectedState = selectedRunning ? cardState(selectedRunning, progress[selectedRunning.id]) : null
  const seenId = onWorkspace && selectedState?.kind === 'stopped' ? selectedRunning?.id : undefined
  const seenAt = selectedState?.at
  useEffect(() => {
    if (seenId) markStopSeen(seenId, seenAt)
  }, [seenId, seenAt])

  const boardIds = useMemo(
    () => new Set([...board.backlog, ...board.in_progress, ...board.done].map((t) => t.id)),
    [board]
  )
  useEffect(() => pruneSeenStops(boardIds), [boardIds])
  useEffect(() => pruneSeenPrComments(boardIds), [boardIds])

  const selectedBacklog = selectedTaskId ? board.backlog.find((t) => t.id === selectedTaskId) ?? null : null
  const startFromWorkspace = (taskId: string) => {
    onSelectTask(taskId)
    onStartRequest(taskId)
  }

  const grid = useMemo(
    () => reconcileGrid(workspaceGrid, runningOrder(board.in_progress)),
    [workspaceGrid, board.in_progress]
  )
  const groups = useMemo(() => groupCards(grid), [grid])
  const paneOf = useMemo(() => {
    const map = new Map<string, { group: GridGroup; area: GridArea }>()
    for (const group of groups) for (const pane of group.panes) map.set(pane.taskId, { group, area: pane.area })
    return map
  }, [groups])
  const seenStops = useSeenStops()
  const waitingOnPerson = useMemo(() => new Set(board.in_progress
    .filter((task) => task.role !== 'master')
    .filter((task) => {
      const state = cardState(task, progress[task.id])
      return needsAttention(state) || (state.kind === 'stopped' && task.id !== selectedTaskId && isStopUnread(seenStops, task.id, state.at))
    })
    .map((task) => task.id)), [board.in_progress, progress, seenStops, selectedTaskId])
  const positions = useMemo(() => Object.fromEntries(
    [...paneOf].map(([taskId, { group, area }]) => [taskId, `${group.index + 1}·${area.label}`])
  ), [paneOf])
  const [onScreen, setOnScreen] = useState<ReadonlySet<string>>(new Set())
  const [paneDrag, setPaneDrag] = useState<string | null>(null)
  const [paneDropOn, setPaneDropOn] = useState<string | null>(null)
  const workspaceMainRef = useRef<HTMLElement>(null)

  const scrollToPane = (taskId: string) => {
    const place = paneOf.get(taskId)
    if (!place) return
    workspaceMainRef.current
      ?.querySelector(`[data-workspace-group="${place.group.index}"]`)
      ?.scrollIntoView({ block: 'start', behavior: 'smooth' })
  }

  const measureOnScreen = () => {
    const main = workspaceMainRef.current
    if (!main) return
    const box = main.getBoundingClientRect()
    const shown = new Set<string>()
    for (const pane of main.querySelectorAll<HTMLElement>('[data-workspace-pane]')) {
      const r = pane.getBoundingClientRect()
      if (r.height > 0 && r.bottom > box.top + 40 && r.top < box.bottom - 40) shown.add(pane.dataset.workspacePane!)
    }
    setOnScreen((prev) => (prev.size === shown.size && [...shown].every((id) => prev.has(id)) ? prev : shown))
  }
  useEffect(() => {
    if (!multiCard) return
    measureOnScreen()
    window.addEventListener('resize', measureOnScreen)
    return () => window.removeEventListener('resize', measureOnScreen)
  }, [multiCard, groups, view]) // eslint-disable-line react-hooks/exhaustive-deps
  const waitingOffScreen = [...waitingOnPerson].filter((id) => paneOf.has(id) && !onScreen.has(id))
  const firstWaitingGroup = waitingOffScreen.length ? Math.min(...waitingOffScreen.map((id) => paneOf.get(id)!.group.index)) : -1

  const paneMenu = (taskId: string, group: GridGroup) => (
    <LayoutMenu
      groupNumber={group.index + 1}
      preset={group.preset}
      auto={group.auto}
      onMove={(side) => onWorkspaceGridChange(moveToHalf(grid, taskId, side))}
      onPreset={(preset) => onWorkspaceGridChange(applyPreset(grid, group.index, preset))}
      onApplyAll={() => onWorkspaceGridChange(applyToAll(grid, group.auto ? null : group.preset))}
      onResetAuto={() => onWorkspaceGridChange(applyToAll(grid, null))}
    />
  )

  const messages = useCardMessages()
  const messageTasks = useMemo(() => {
    const map = new Map<string, { task: Task; running: boolean }>()
    for (const column of ['backlog', 'in_progress', 'done'] as const) {
      for (const task of board[column]) map.set(task.id, { task, running: column === 'in_progress' })
    }
    return map
  }, [board])
  const messageCenter = (
    <MessageCenter threads={messages.threads} totalUnread={messages.totalUnread} onOpen={messages.setOpen} />
  )

  return (
    <div className="relative flex h-full overflow-hidden text-foreground">
      <div className={cn('min-h-0 min-w-0 flex-1 overflow-hidden', onWorkspace && 'hidden')}>
        {view === 'github' ? (
          githubView
        ) : (
          <BoardColumns
            board={board}
            progress={progress}
            selectedTaskId={selectedTaskId ?? null}
            onSelectTask={onOpenTaskSheet}
            onDropCard={dropCard}
            onMoveTask={onMoveTask}
            onEditTask={onEditTask}
            onDeleteTask={onDeleteTask}
            onOpenTaskTerminal={onOpenTaskTerminal}
            taskTerminals={taskTerminals}
            onShowTaskTerminal={onShowTaskTerminal}
            onNewTask={onNewTask}
            view={view}
            onViewChange={onViewChange}
            taskLinks={taskLinks}
            toolbar={<>{boardToolbar}{messageCenter}</>}
          />
        )}
      </div>

      {(() => {
        const allTasks: { task: Task; column: ColumnId }[] = [
          ...board.in_progress.map((t) => ({
            task: t,
            column: 'in_progress' as const,
          })),
          ...board.backlog.map((t) => ({
            task: t,
            column: 'backlog' as const,
          })),
          ...board.done.map((t) => ({
            task: t,
            column: 'done' as const,
          })),
        ]

        const selected = selectedTaskId
          ? allTasks.find(({ task, column }) => column === 'in_progress' && task.id === selectedTaskId)
          : null

        // The workspace is for running cards only. A mounted panel stays in the
        // DOM (hidden when not selected) so its PTY survives switching tasks or
        // pages; a card that leaves In Progress drops its panel, which kills its
        // shell and stops the pollers every panel runs.
        const renderIds = new Set<string>()
        for (const taskId of mounted) {
          const entry = allTasks.find(({ task }) => task.id === taskId)
          if (entry?.column === 'in_progress') renderIds.add(taskId)
        }
        if (selected) renderIds.add(selected.task.id)
        if (multiCard) for (const task of board.in_progress) renderIds.add(task.id)
        const multiShown = multiCard && !selectedBacklog && groups.length > 0

        return (
          <div className={cn('min-h-0 min-w-0 flex-1 flex-col', onWorkspace ? 'flex' : 'hidden')}>
            <div className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-5">
              <ViewTabs value={view} onChange={onViewChange} />
              <div role="radiogroup" aria-label="工作區模式" className="flex items-center gap-0.5 rounded-md bg-muted p-0.5">
                {([false, true] as const).map((value) => (
                  <button
                    key={String(value)}
                    type="button"
                    role="radio"
                    aria-checked={multiCard === value}
                    onClick={() => onMultiCardChange(value)}
                    className={cn(
                      'h-7 rounded-sm px-2.5 text-xs outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      multiCard === value ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {value ? '多卡' : '單卡'}
                  </button>
                ))}
              </div>
              {multiShown && waitingOffScreen.length > 0 && (
                <button
                  type="button"
                  onClick={() => scrollToPane(waitingOffScreen.find((id) => paneOf.get(id)!.group.index === firstWaitingGroup)!)}
                  className="flex h-7 items-center gap-1.5 rounded-sm bg-warning/15 px-2.5 text-xs text-warning outline-none transition-colors motion-reduce:transition-none hover:bg-warning/25 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <AlertTriangle className="size-3.5" />
                  第 {firstWaitingGroup + 1} 組有 {waitingOffScreen.filter((id) => paneOf.get(id)!.group.index === firstWaitingGroup).length} 張卡等你確認
                  {waitingOffScreen.some((id) => paneOf.get(id)!.group.index !== firstWaitingGroup) && '（其他組還有）'}
                </button>
              )}
              <div className="ml-auto">{messageCenter}</div>
              <AppHeaderActions onNewTask={onNewTask} className="ml-0" />
            </div>
            <div className="flex min-h-0 min-w-0 flex-1">
            <WorkspaceTaskRail
              positions={multiShown ? positions : undefined}
              running={board.in_progress}
              backlog={board.backlog}
              done={board.done}
              selectedTaskId={selectedTaskId ?? null}
              progress={progress}
              unreadByTask={messages.unreadByTask}
              onSelect={(taskId) => {
                onSelectTask(taskId)
                if (multiCard) scrollToPane(taskId)
              }}
              onMoveTask={onMoveTask}
              onStartTask={startFromWorkspace}
              collapsed={railCollapsed}
              onCollapsedChange={changeRailCollapsed}
            />
            <main
              ref={workspaceMainRef}
              className={cn('min-h-0 min-w-0 flex-1', multiShown && 'workspace-grid-scroll snap-y snap-proximity overflow-y-auto overscroll-contain')}
              onScroll={multiShown ? measureOnScreen : undefined}
              onDragOver={(event) => {
                if (!paneDrag || !workspaceMainRef.current) return
                const box = workspaceMainRef.current.getBoundingClientRect()
                if (event.clientY < box.top + 64) workspaceMainRef.current.scrollBy({ top: -24 })
                else if (event.clientY > box.bottom - 64) workspaceMainRef.current.scrollBy({ top: 24 })
              }}
            >
              <div
                className={cn(multiShown ? 'grid grid-cols-2 gap-x-2 px-2 pb-2' : multiCard ? 'hidden' : 'contents')}
                style={multiShown
                  ? { height: `calc(${groups.length} * 100%)`, gridTemplateRows: `repeat(${groups.length}, 2.25rem minmax(0, 1fr) minmax(0, 1fr))`, rowGap: '0.5rem' }
                  : undefined}
              >
              {multiShown && groups.map((group) => (
                <div
                  key={`group-${group.index}`}
                  data-workspace-group={group.index}
                  className="flex snap-start items-end gap-2 text-xs text-muted-foreground"
                  style={{ gridColumn: '1 / span 2', gridRow: `${group.index * 3 + 1}` }}
                >
                  <span className="font-medium text-foreground">第 {group.index + 1} 組</span>
                  <span>{group.panes.length} 張</span>
                  <span>{group.auto ? '自動' : GRID_PRESETS[group.preset].name}</span>
                  {group.panes.some((p) => waitingOnPerson.has(p.taskId)) && (
                    <span className="text-warning">
                      {group.panes.filter((p) => waitingOnPerson.has(p.taskId)).length} 張等你確認
                    </span>
                  )}
                </div>
              ))}
              {Array.from(renderIds).map((taskId) => {
                const entry = allTasks.find(({ task }) => task.id === taskId)
                if (!entry) return null
                const isSelected = taskId === selectedTaskId
                const place = multiShown ? paneOf.get(taskId) : undefined
                const placement: CSSProperties | undefined = place && {
                  gridColumn: `${place.area.col} / span ${place.area.cols}`,
                  gridRow: `${place.group.index * 3 + 1 + place.area.row} / span ${place.area.rows}`,
                }
                return (
                  <WorkspaceSurface
                    key={taskId}
                    taskId={taskId}
                    active={place ? true : isSelected && !multiCard}
                    placement={placement}
                    dropTarget={paneDropOn === taskId}
                    waiting={Boolean(place) && waitingOnPerson.has(taskId)}
                    onFocus={place && !isSelected ? () => onSelectTask(taskId) : undefined}
                    onDragOver={place && paneDrag && paneDrag !== taskId ? (event) => {
                      event.preventDefault()
                      event.dataTransfer.dropEffect = 'move'
                      if (paneDropOn !== taskId) setPaneDropOn(taskId)
                    } : undefined}
                    onDrop={place && paneDrag && paneDrag !== taskId ? (event) => {
                      event.preventDefault()
                      onWorkspaceGridChange(swapCards(grid, paneDrag, taskId))
                      setPaneDrag(null)
                      setPaneDropOn(null)
                    } : undefined}
                  >
                    <TaskWorkspacePanel
                      task={entry.task}
                      active={isSelected && onWorkspace}
                      variant={place ? 'pane' : 'single'}
                      dockInspector={place?.group.panes.length === 1 && place.group.preset === 'full'}
                      paneGrip={place && (
                        <DragGrip
                          handle={dragHandleFor(taskId, (key) => {
                            setPaneDrag(key)
                            if (!key) setPaneDropOn(null)
                          })}
                          label={`移動卡片：${entry.task.title}`}
                        />
                      )}
                      paneMenu={place && paneMenu(taskId, place.group)}
                      polling={!place || onScreen.has(taskId)}
                      progress={progress[entry.task.id] ?? null}
                      progressById={progress}
                      slaves={
                        entry.task.role === 'master'
                          ? allTasks.filter(({ task }) => task.masterId === entry.task.id)
                          : undefined
                      }
                      master={
                        entry.task.masterId
                          ? allTasks.find(({ task }) => task.id === entry.task.masterId)?.task ?? null
                          : null
                      }
                      onSelectTask={onSelectTask}
                      launch={terminalLaunch[taskId]}
                      onReturnToBacklog={returnTaskToBacklog}
                      onLaunchAgent={launchAgentOnly}
                      onContinueSession={continueTaskSession}
                      onComplete={completeTask}
                      onDelete={onDeleteTask}
                      pr={taskLinks[entry.task.id]?.pr}
                    />
                  </WorkspaceSurface>
                )
              })}
              </div>

              {selectedBacklog && (
                <BacklogTaskPane
                  key={selectedBacklog.id}
                  task={selectedBacklog}
                  waitsOn={(selectedBacklog.after ?? [])
                    .filter((id) => !board.done.some((t) => t.id === id))
                    .map((id) => allTasks.find(({ task }) => task.id === id)?.task.title ?? id)}
                  onEdit={() => onEditTask(selectedBacklog.id)}
                  onStart={() => startFromWorkspace(selectedBacklog.id)}
                />
              )}

              {!selectedBacklog && (multiCard ? groups.length === 0 : !selected) && (
                <motion.div
                  initial="hidden"
                  animate="visible"
                  variants={surfaceEnterVariants}
                  className="flex h-full items-center justify-center p-8"
                >
                  <div className="flex flex-col items-center gap-3 text-center">
                    <p className="text-base text-muted-foreground">
                      {board.in_progress.length > 0
                        ? '從左側選一張執行中的卡片。'
                        : multiCard
                          ? '目前沒有執行中的卡片。卡片開始後會自動出現在這裡。'
                        : '目前沒有執行中的卡片，到看板開始一個任務，或建立新的任務。'}
                    </p>
                    <Button size="sm" onClick={onNewTask} className="rounded-full px-4">
                      <Plus />
                      新增任務
                    </Button>
                  </div>
                </motion.div>
              )}
            </main>
            </div>
          </div>
        )
      })()}

      <AnimatePresence>
        {confirmDone && (
          <DialogShell
            key="confirm-done-dialog"
            title="完成任務"
            onClose={() => setConfirmDone(null)}
            contentClassName="max-w-md rounded-lg p-5"
          >
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-destructive/15 text-destructive">
                  <AlertTriangle className="size-5" />
                </span>
                <div className="min-w-0 space-y-1">
                  <h2 className="text-lg font-semibold tracking-tight">
                    完成「{confirmDone.title}」？
                  </h2>
                  <p className="text-base leading-6 text-muted-foreground">
                    {confirmDone.inPlace ? (
                      <>這會結束這張卡的工作階段並刪除 artifacts；資料夾本身不會被改動。</>
                    ) : (
                      <>
                        這會刪除這張卡的 worktree（尚未 commit 的變更會一起消失）
                        {confirmDone.noBranch ? '' : '、本地分支'}
                        {confirmDone.branch ? `「${confirmDone.branch}」` : ''}與 artifacts，
                        並把專案切回
                        {confirmDone.baseBranch ? `「${confirmDone.baseBranch}」` : '基準分支'}
                        後更新。此操作無法復原，請先確認要保留的變更都已經 commit 或 push。
                      </>
                    )}
                  </p>
                </div>
              </div>
              {(runningSlaves.length > 0 || backlogSlaves.length > 0) && (
                <div className="space-y-3 rounded-md border border-border bg-muted/40 p-3">
                  <p className="text-sm leading-5 text-muted-foreground">
                    這張 master 還有 {runningSlaves.length + backlogSlaves.length} 張未完成的子卡
                    {backlogSlaves.length > 0 ? `，其中 ${backlogSlaves.length} 張在待辦會保留不動` : ''}。
                  </p>
                  {runningSlaves.length > 0 && (
                    <>
                      <ul className="max-h-32 space-y-1 overflow-y-auto text-sm">
                        {runningSlaves.map((t) => (
                          <li key={t.id} className="truncate">
                            <span className="text-muted-foreground">執行中 · </span>
                            {t.title}
                          </li>
                        ))}
                      </ul>
                      <label className="flex cursor-pointer items-start gap-2 text-sm leading-5">
                        <input
                          type="checkbox"
                          className="mt-0.5 size-4 shrink-0 accent-primary"
                          checked={completeSlaves}
                          onChange={(e) => setCompleteSlaves(e.target.checked)}
                        />
                        <span>
                          一併完成這 {runningSlaves.length} 張執行中的子卡（各自的 worktree、本地分支與未 commit 的變更也會一起刪除）
                        </span>
                      </label>
                    </>
                  )}
                </div>
              )}
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="rounded-full"
                  onClick={() => setConfirmDone(null)}
                >
                  取消
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  className="rounded-full active:scale-95 motion-reduce:transform-none"
                  onClick={() => void confirmTaskDone()}
                >
                  {completeSlaves && runningSlaves.length > 0
                    ? `完成並清理 ${runningSlaves.length + 1} 張`
                    : '完成並清理'}
                </Button>
              </div>
            </div>
          </DialogShell>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {pullBack && pullBackText && (
          <DialogShell
            key="confirm-pull-back-dialog"
            title="移動任務"
            saving={pullingBack}
            onClose={() => setPullBack(null)}
            contentClassName="max-w-md rounded-lg p-5"
          >
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                {pullBackText.destructive && (
                  <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-destructive/15 text-destructive">
                    <AlertTriangle className="size-5" />
                  </span>
                )}
                <div className="min-w-0 space-y-1">
                  <h2 className="text-lg font-semibold tracking-tight">{pullBackText.title}</h2>
                  <p className="text-base leading-6 text-muted-foreground">{pullBackText.body}</p>
                </div>
              </div>
              {pullBackError && (
                <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm">
                  {pullBackError}
                </p>
              )}
              <div className="flex justify-end gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="rounded-full"
                  disabled={pullingBack}
                  onClick={() => setPullBack(null)}
                >
                  取消
                </Button>
                <Button
                  variant={pullBackText.destructive ? 'destructive' : 'default'}
                  size="sm"
                  className="rounded-full active:scale-95 motion-reduce:transform-none"
                  disabled={pullingBack}
                  onClick={() => void confirmPullBack()}
                >
                  {pullingBack && <Loader2 className="animate-spin" />}
                  {pullBackText.confirm}
                </Button>
              </div>
            </div>
          </DialogShell>
        )}
      </AnimatePresence>

      <MessageLayer
        messages={messages}
        onWorkspace={onWorkspace}
        focusTaskId={selectedTaskId ?? null}
        tasks={messageTasks}
        progress={progress}
      />
    </div>
  )
}
