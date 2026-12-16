import React, { useCallback, useEffect, useRef, useState } from 'react'
import Head from 'next/head'
import { AnimatePresence } from 'motion/react'

import { KanbanBoard } from '@/components/kanban-board'
import { TerminalGrid, type GridTerminal } from '@/components/terminal-grid'
import { TerminalHostProvider, type TerminalSurface } from '@/components/terminal-host'
import type { SlaveEntry } from '@/components/board-columns'
import { DoneTaskSheet } from '@/components/done-task-sheet'
import { EditTaskDialog, type EditTaskPayload } from '@/components/edit-task-dialog'
import { NewTaskDialog, type NewTaskDraft, type NewTaskInitial } from '@/components/new-task-dialog'
import { SettingsDialog } from '@/components/settings-dialog'
import { TmuxNotice } from '@/components/tmux-notice'
import { NightShiftStatus, ReportsDialog, tonightCount } from '@/components/autonomous'
import { AppHeaderContext } from '@/components/app-header-actions'
import { RetroCardDialog } from '@/components/retro-card-dialog'
import { InboxView, type InboxTab } from '@/components/inbox-view'
import { AttentionView } from '@/components/attention-view'
import { MoreMenuContext, type MoreEntry } from '@/components/more-menu'
import type { BoardView } from '@/components/ui/view-tabs'
import { AttentionProvider, type AttentionValue } from '@/lib/attention-context'
import { CardBusyProvider, useCardBusyState } from '@/lib/card-busy'
import { pipelineCards, pipelineWaiting } from '@/lib/pipeline'
import { AgentCrewView } from '@/components/agent-crew/agent-crew-view'
import { agentCrewEnabled } from '@/lib/agent-crew'
import { RemoteShareDialog } from '@/components/remote-share-dialog'
import { NotificationToaster, type Toast } from '@/components/notification-toaster'
import { withNotificationDefaults } from '@/components/notification-settings'
import { DialogShell } from '@/components/ui/dialog-shell'
import { TagsProvider } from '@/components/task-tags'
import { moveTaskInColumn } from '@/lib/board-order'
import { Bot, FileText, Inbox, Loader2, Moon, Terminal, X } from 'lucide-react'
import { useRemoteHost } from '@/hooks/use-remote-host'
import {
  cleanupTask,
  createTask,
  deleteTask,
  detectAgents,
  getGitInfo,
  getUpdateStatus,
  getProgress,
  initRepository,
  listRecentProjects,
  loadState,
  moveTask,
  onProgressNotify,
  onProgressUpdate,
  onUpdateAvailable,
  openUpdateTerminal,
  onStateChanged,
  onTerminalForked,
  persistBoard,
  setTerminalLayout,
  setWorkspaceGrid,
  pickFolder,
  setRelease,
  setSettings,
  standaloneTermRename,
  termKill,
  updateTask,
} from '@/lib/api'
import { boardGithubCards, draftFromItem } from '@/lib/github-display'
import { EMPTY_GITHUB_FILTERS, type GithubFilters } from '@/lib/github-filter'
import { useGithubInbox, useGithubTaskLinks } from '@/lib/use-github'
import { useJiraInbox } from '@/lib/use-jira'
import { boardJiraCards, draftFromTicket } from '@/lib/jira-display'
import { basenameFromPath } from '@/lib/workspace-path'
import { AppBackdrop } from '@/components/glass/app-backdrop'
import { resolveAppearanceSettings } from '@/lib/appearance'
import {
  clearRetiredKeys,
  readGithubFilters,
  readInboxTab,
  readJiraScope,
  readViewUrl,
  writeGithubFilters,
  writeInboxTab,
  writeJiraScope,
  writeViewUrl,
} from '@/lib/view-persistence'
import type {
  AgentSeat,
  AgentCrewSettings,
  AvailableUpdate,
  LayoutCell,
  TerminalLayouts,
  WorkspaceGrid,
  BoardState,
  ColumnId,
  GithubItem,
  JiraTicket,
  JiraScope,
  RecentProjectEntry,
  NotificationSettings,
  ResolvedAppearance,
  ProgressNotification,
  ReleaseState,
  TagDef,
  Task,
  TaskProgress,
  VibeFlowState,
} from '@/lib/types'

// Rendered until the persisted state loads, and as a fallback when core is
// unreachable (static export preview).
const FALLBACK_BOARD: BoardState = {
  backlog: [],
  in_progress: [],
  done: [],
}

/** One notification as the line under the card title. */
function notificationText(n: ProgressNotification): string {
  switch (n.kind) {
    case 'step_completed':
      return `完成 ${n.done}/${n.total} — ${n.item ?? ''}`
    case 'all_completed':
      return '所有步驟已完成'
    case 'waiting_input':
      return n.waitingFor === 'permission' ? '等待你允許權限' : n.waitingFor === 'quota' ? '等待額度重置' : '等待你的輸入'
  }
}

function findTask(board: BoardState, taskId: string): Task | null {
  for (const column of Object.values(board)) {
    const found = column.find((t) => t.id === taskId)
    if (found) return found
  }
  return null
}

function slavesOf(board: BoardState, masterId: string): SlaveEntry[] {
  return (['in_progress', 'backlog', 'done'] as const).flatMap((column) =>
    board[column].filter((t) => t.masterId === masterId).map((task) => ({ task, column }))
  )
}

function columnOf(board: BoardState, taskId: string): ColumnId | null {
  for (const column of Object.keys(board) as ColumnId[]) {
    if (board[column].some((t) => t.id === taskId)) return column
  }
  return null
}

type PaneTerminal = GridTerminal & { pending?: true }

const storedTerminal = ({ pending: _pending, ...entry }: PaneTerminal): GridTerminal => entry

/** Core's list, plus this page's panes whose start has not returned yet. */
function withStoredTerminals(current: PaneTerminal[], stored: GridTerminal[]): PaneTerminal[] {
  const keys = new Set(stored.map((t) => t.sessionKey))
  return [...stored, ...current.filter((t) => t.pending && !keys.has(t.sessionKey))]
}

export default function HomePage() {
  const [board, setBoard] = useState<BoardState>(FALLBACK_BOARD)
  const [release, setReleaseState] = useState<ReleaseState | undefined>(undefined)
  const [concurrency, setConcurrency] = useState(2)
  const [reportsOpen, setReportsOpen] = useState(false)
  const [tags, setTags] = useState<TagDef[]>([])
  // Live progress of running cards, read by core from each agent's transcript.
  // Session-only; a done card shows its stored Task.usage.
  const [progress, setProgress] = useState<Record<string, TaskProgress>>({})
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(
    withNotificationDefaults()
  )
  const [toasts, setToasts] = useState<Toast[]>([])
  const [cardBusy, setCardBusy] = useCardBusyState()
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdate | null>(null)
  const [dismissedUpdate, setDismissedUpdate] = useState<string | null>(null)
  const [updateLaunchError, setUpdateLaunchError] = useState<string | null>(null)
  const [openingUpdateTerminal, setOpeningUpdateTerminal] = useState(false)
  const [autoMode, setAutoMode] = useState(true)
  const [claudeFullscreen, setClaudeFullscreen] = useState(false)
  const [tmuxPromptDismissed, setTmuxPromptDismissed] = useState(false)
  // Custom system prompt ('' = no additional system prompt).
  const [systemPrompt, setSystemPrompt] = useState('')
  // Global workstation path ('' = the ~/Desktop default is in effect).
  const [workstationPath, setWorkstationPath] = useState('')
  const [jiraStoryPointsFields, setJiraStoryPointsFields] = useState<string[]>([])
  const [appearance, setAppearance] = useState<ResolvedAppearance>(() => resolveAppearanceSettings())
  const [loaded, setLoaded] = useState(false)

  // Settings dialog state
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [settingsError, setSettingsError] = useState<string | null>(null)


  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // Edit dialog state
  const [editTask, setEditTask] = useState<Task | null>(null)
  const [doneTaskId, setDoneTaskId] = useState<string | null>(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  // A card to start once the board that holds its latest state has rendered.
  const [startRequest, setStartRequest] = useState<string | null>(null)

  // Remote share state
  const [remoteShareOpen, setRemoteShareOpen] = useState(false)

  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null)
  /** The pipeline card open in the Agent page's panel; the address's `task` while on that page. */
  const [pipelineTaskId, setPipelineTaskId] = useState<string | null>(null)
  // The 終端機 page's shells live in core's store. A pane opened here shows at
  // once as pending; core has saved it once its start returns, and only then
  // can a rename reach core.
  const [gridTerminals, setGridTerminals] = useState<PaneTerminal[]>([])
  const gridTerminalsRef = useRef(gridTerminals)
  gridTerminalsRef.current = gridTerminals
  const [focusedGridTerminal, setFocusedGridTerminal] = useState<string | null>(null)
  const [terminalLayouts, setTerminalLayouts] = useState<TerminalLayouts>({ workspace: {} })
  const [multiCard, setMultiCard] = useState(false)
  const [seats, setSeats] = useState<AgentSeat[]>([])
  const [agentCrewNotice, setAgentCrewNotice] = useState<VibeFlowState['agentCrewNotice']>(undefined)
  const [agentCrew, setAgentCrew] = useState<AgentCrewSettings>({})
  const [workspaceGrid, setWorkspaceGridState] = useState<WorkspaceGrid>({ order: [], groups: [] })
  const [terminalFocus, setTerminalFocus] = useState<{ sessionKey: string; nonce: number } | null>(null)
  const [newTaskOpen, setNewTaskOpen] = useState(false)
  /** Set when the sheet was opened from an inbox item. */
  const [newTaskInitial, setNewTaskInitial] = useState<NewTaskInitial | null>(null)

  // Which page is shown, and what the Issues & PRs view is narrowed to.
  const [view, setView] = useState<BoardView>('board')
  const [githubFilters, setGithubFilters] = useState<Record<'issues' | 'prs', GithubFilters>>({
    issues: EMPTY_GITHUB_FILTERS, prs: EMPTY_GITHUB_FILTERS,
  })
  const [inboxTab, setInboxTab] = useState<InboxTab | null>(null)
  const [jiraScope, setJiraScope] = useState<JiraScope>('sprint')
  const [recentProjects, setRecentProjects] = useState<RecentProjectEntry[]>([])
  const [retroOpen, setRetroOpen] = useState(false)
  const [queueItemKey, setQueueItemKey] = useState<string | null>(null)
  const [releaseError, setReleaseError] = useState<string | null>(null)
  const attentionRef = useRef<AttentionValue | null>(null)

  useEffect(() => {
    let active = true
    loadState().then((state) => {
      if (!active) return
      if (state) {
        setBoard(state.board)
        setTags(state.tags ?? [])
        setReleaseState(state.release)
        setConcurrency(state.settings.autonomous?.concurrency ?? 2)
        setAutoMode(state.settings.autoMode)
        setClaudeFullscreen(state.settings.claudeFullscreen === true)
        setTmuxPromptDismissed(state.settings.tmuxPromptDismissed === true)
        setSystemPrompt(state.settings.systemPrompt ?? '')
        setWorkstationPath(state.settings.workstationPath ?? '')
        setJiraStoryPointsFields(state.settings.jira?.storyPointsFields ?? [])
        setNotificationSettings(withNotificationDefaults(state.settings.notifications))
        setAppearance(resolveAppearanceSettings(state.settings))
        setGridTerminals((prev) => withStoredTerminals(prev, state.terminals ?? []))
        if (state.terminalLayouts) setTerminalLayouts(state.terminalLayouts)
        setMultiCard(state.settings.experimental?.multiCardWorkspace === true)
        if (state.workspaceGrid) setWorkspaceGridState(state.workspaceGrid)
        setSeats(state.agents ?? [])
        setAgentCrewNotice(state.agentCrewNotice)
        setAgentCrew(state.settings.agentCrew ?? {})
      }
      const where = readViewUrl()
      // The Agent page is experimental: an address naming it while it is off opens the board.
      setView(where.view === 'agents' && !(state && agentCrewEnabled(state)) ? 'board' : where.view)
      if (where.view === 'agents') setPipelineTaskId(where.taskId)
      else setSelectedTaskId(where.taskId)
      setQueueItemKey(where.item)
      clearRetiredKeys()
      setInboxTab(readInboxTab())
      setJiraScope(readJiraScope())
      setGithubFilters(readGithubFilters())
      setLoaded(true)
    })
    return () => {
      active = false
    }
  }, [])

  // Refresh board when the CLI (or any external writer) changes the store file.
  useEffect(() => {
    return onStateChanged((state) => {
      setBoard(state.board)
      setTags(state.tags ?? [])
      setReleaseState(state.release)
      setConcurrency(state.settings.autonomous?.concurrency ?? 2)
      setAutoMode(state.settings.autoMode)
      setClaudeFullscreen(state.settings.claudeFullscreen === true)
      setTmuxPromptDismissed(state.settings.tmuxPromptDismissed === true)
      setSystemPrompt(state.settings.systemPrompt ?? '')
      setWorkstationPath(state.settings.workstationPath ?? '')
      setJiraStoryPointsFields(state.settings.jira?.storyPointsFields ?? [])
      setNotificationSettings(withNotificationDefaults(state.settings.notifications))
      setAppearance(resolveAppearanceSettings(state.settings))
      setGridTerminals((prev) => withStoredTerminals(prev, state.terminals ?? []))
      if (state.terminalLayouts) setTerminalLayouts(state.terminalLayouts)
      setMultiCard(state.settings.experimental?.multiCardWorkspace === true)
      if (state.workspaceGrid) setWorkspaceGridState(state.workspaceGrid)
      setSeats(state.agents ?? [])
        setAgentCrewNotice(state.agentCrewNotice)
      setAgentCrew(state.settings.agentCrew ?? {})
    })
  }, [])

  const agentPage = agentCrewEnabled({ settings: { agentCrew } })
  const agentWaiting = React.useMemo(() => pipelineCards(board).filter(pipelineWaiting).length, [board])
  useEffect(() => { if (!agentPage && view === 'agents') setView('board') }, [agentPage, view])
  const changeAgentPage = useCallback((next: boolean) => {
    setAgentCrew((current) => ({ ...current, enabled: next }))
    setSettingsError(null)
    void setSettings({ agentCrew: { enabled: next } }).catch((err) => {
      setAgentCrew((current) => ({ ...current, enabled: !next }))
      setSettingsError(err instanceof Error ? err.message : String(err))
    })
  }, [])

  useEffect(() => onTerminalForked(({ taskId, sessionKey, inWorkspace }) => {
    if (inWorkspace && viewRef.current === 'workspace' && selectedRef.current === taskId) {
      setTerminalFocus({ sessionKey, nonce: Date.now() })
    }
  }), [])

  const saveTerminalLayout = useCallback((scope: string, cells: LayoutCell[]) => {
    setTerminalLayouts((current) => scope === 'page'
      ? { ...current, page: cells }
      : { ...current, workspace: { ...current.workspace, [scope]: cells } })
    void setTerminalLayout(scope, cells).catch(() => loadState().then((state) => {
      if (state?.terminalLayouts) setTerminalLayouts(state.terminalLayouts)
    }))
  }, [])

  const changeMultiCard = useCallback((next: boolean) => {
    setMultiCard(next)
    void setSettings({ experimental: { multiCardWorkspace: next } }).catch(() => setMultiCard(!next))
  }, [])

  const saveWorkspaceGrid = useCallback((grid: WorkspaceGrid) => {
    setWorkspaceGridState(grid)
    void setWorkspaceGrid(grid).then((state) => {
      if (state?.workspaceGrid) setWorkspaceGridState(state.workspaceGrid)
    }, () => loadState().then((state) => {
      if (state?.workspaceGrid) setWorkspaceGridState(state.workspaceGrid)
    }))
  }, [])

  // Written only once restored, so the first render cannot overwrite what a reload should bring back.
  useEffect(() => { if (loaded) writeViewUrl(view, view === 'agents' ? pipelineTaskId : selectedTaskId, queueItemKey) }, [loaded, view, selectedTaskId, pipelineTaskId, queueItemKey])
  useEffect(() => { if (loaded) writeInboxTab(inboxTab) }, [loaded, inboxTab])
  useEffect(() => { if (loaded) writeJiraScope(jiraScope) }, [loaded, jiraScope])
  useEffect(() => { if (loaded) writeGithubFilters(githubFilters) }, [loaded, githubFilters])

  useEffect(() => {
    return onProgressUpdate(({ taskId, progress: value }) => {
      setProgress((prev) => ({ ...prev, [taskId]: value }))
    })
  }, [])

  useEffect(() => {
    let active = true
    const unsubscribe = onUpdateAvailable(setAvailableUpdate)
    void getUpdateStatus().then((update) => { if (active) setAvailableUpdate(update) }).catch(() => {})
    return () => { active = false; unsubscribe() }
  }, [])

  // A frontend that connects mid-run asks once per running card; updates follow on the bus.
  const runningIds = board.in_progress.map((t) => t.id).join(',')
  useEffect(() => {
    let active = true
    for (const id of runningIds ? runningIds.split(',') : []) {
      void getProgress(id).then((value) => {
        if (active && value) setProgress((prev) => (prev[id] ? prev : { ...prev, [id]: value }))
      })
    }
    return () => {
      active = false
    }
  }, [runningIds])

  // The workspace shows running and Backlog cards: one that is done or deleted,
  // or a stale one restored from the URL, leaves nothing selected.
  useEffect(() => {
    const ids = new Set([...board.in_progress, ...board.backlog].map((t) => t.id))
    setSelectedTaskId((current) => (current && !ids.has(current) ? null : current))
  }, [board])

  const pickProjectFolder = () => pickFolder('選擇專案資料夾')

  const openGridTerminal = (projectPath?: string, taskId?: string) => {
    const sessionKey = `terminal_${window.crypto.randomUUID()}`
    setFocusedGridTerminal(sessionKey)
    setGridTerminals((current) => [...current, {
      pending: true,
      sessionKey,
      title: projectPath ? basenameFromPath(projectPath) : '~',
      ...(projectPath ? { projectPath } : {}),
      ...(taskId ? { taskId } : {}),
    }])
    setView('terminals')
  }

  const renameGridTerminal = (sessionKey: string, title: string) => {
    const entry = gridTerminalsRef.current.find((t) => t.sessionKey === sessionKey)
    setGridTerminals((current) => current.map((t) => (t.sessionKey === sessionKey ? { ...t, title } : t)))
    if (entry && !entry.pending) void standaloneTermRename(sessionKey, title).catch(() => {})
  }

  // A title changed while the start was in flight is sent now; core ignores an unchanged one.
  const gridTerminalStarted = (sessionKey: string) => {
    const entry = gridTerminalsRef.current.find((t) => t.sessionKey === sessionKey)
    if (!entry?.pending) return
    setGridTerminals((current) => current.map((t) => (t.sessionKey === sessionKey ? storedTerminal(t) : t)))
    void standaloneTermRename(sessionKey, entry.title).catch(() => {})
  }

  const closeGridTerminal = (sessionKey: string) => {
    termKill(sessionKey)
    setGridTerminals((current) => current.filter((t) => t.sessionKey !== sessionKey))
    setFocusedGridTerminal((current) => (current === sessionKey ? null : current))
  }

  const openTaskGridTerminal = (taskId: string) => {
    const task = findTask(board, taskId)
    if (task?.projectPath) openGridTerminal(task.projectPath, taskId)
  }

  const showGridTerminal = (sessionKey: string) => {
    setFocusedGridTerminal(sessionKey)
    setView('terminals')
  }

  const runningKey = board.in_progress.map((task) => task.id).join('\n')
  const activeTerminalSurfaces = React.useMemo<ReadonlySet<TerminalSurface>>(() => {
    if (view === 'terminals') return new Set(['terminals'])
    if (view !== 'workspace') return new Set()
    if (multiCard) return new Set(runningKey ? runningKey.split('\n').map((id) => `workspace:${id}` as const) : [])
    return new Set(selectedTaskId ? [`workspace:${selectedTaskId}` as const] : [])
  }, [view, multiCard, runningKey, selectedTaskId])
  const worktreeKey = [...board.in_progress, ...board.done].map((task) => `${task.id}=${task.worktreePath ?? ''}`).join('\n')
  const taskWorktreePaths = React.useMemo(() => Object.fromEntries([...board.in_progress, ...board.done]
    .filter((task) => task.worktreePath)
    .map((task) => [task.id, task.worktreePath!])),
  [worktreeKey])

  const handleBoardChange = (next: BoardState) => {
    setBoard(next)
    void persistBoard(next)
  }

  const applyState = useCallback((state: VibeFlowState | null) => {
    if (!state) return
    setBoard(state.board)
    setTags(state.tags ?? [])
  }, [])
  const tagsValue = React.useMemo(() => ({ tags, applyState }), [tags, applyState])

  // Shown at once; the host's answer then settles it, or puts it back if refused.
  const handleMoveTask = (taskId: string, beforeId: string | null) => {
    const next = moveTaskInColumn(board, taskId, beforeId)
    if (!next) return
    setBoard(next)
    moveTask(taskId, beforeId).then(applyState, () => {
      void loadState().then(applyState)
    })
  }

  // Only a running card opens in the workspace; any other card opens its sheet.
  const openTask = (taskId: string) => {
    if (!board.in_progress.some((t) => t.id === taskId)) {
      handleOpenEditTask(taskId)
      return
    }
    setDoneTaskId(null)
    setSelectedTaskId(taskId)
    setView('workspace')
  }

  // Picked from the workspace's own list: a Backlog card shows there too.
  const selectInWorkspace = (taskId: string) => {
    if (columnOf(board, taskId) === 'backlog') {
      setDoneTaskId(null)
      setSelectedTaskId(taskId)
      setView('workspace')
      return
    }
    openTask(taskId)
  }

  // The workspace with nothing picked yet opens on the first running card.
  const selectView = (next: BoardView) => {
    if (next === 'workspace' && !selectedTaskId && board.in_progress[0]) {
      setSelectedTaskId(board.in_progress[0].id)
    }
    setView(next)
  }

  // Stage notifications. Core already applied the per-kind switches; whether
  // the user is looking at the card is a UI fact, so that check lives here.
  // A pipeline card waiting on the person opens in the Agent page's panel, where its gate is decided.
  const openFromNotice = (taskId: string) => {
    const waiting = attentionRef.current?.items.find((item) => item.taskId === taskId)
    if (waiting) {
      setQueueItemKey(waiting.key)
      setView('queue')
      return
    }
    const task = findTask(board, taskId)
    if (agentPage && task && pipelineWaiting(task)) {
      setPipelineTaskId(taskId)
      setView('agents')
      return
    }
    openTask(taskId)
  }
  const openQueueItem = useCallback((key: string) => {
    setQueueItemKey(key)
    setView('queue')
  }, [])
  const openCardRef = useRef(openTask)
  openCardRef.current = openTask
  const openFromQueue = useCallback((taskId: string) => openCardRef.current(taskId), [])
  const openTaskRef = useRef(openFromNotice)
  openTaskRef.current = openFromNotice
  const selectedRef = useRef(selectedTaskId)
  selectedRef.current = selectedTaskId
  const viewRef = useRef(view)
  viewRef.current = view
  const notificationsRef = useRef(notificationSettings)
  notificationsRef.current = notificationSettings
  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])
  useEffect(() => {
    let seq = 0
    return onProgressNotify(({ taskId, title, notifications }) => {
      const prefs = notificationsRef.current
      if (!prefs.enabled) return
      const watching = document.visibilityState === 'visible' && document.hasFocus() &&
        viewRef.current === 'workspace' && selectedRef.current === taskId
      if (watching) return
      const fresh: Toast[] = notifications.map((n) => ({
        id: `${Date.now()}-${seq++}`,
        taskId,
        title,
        body: notificationText(n),
      }))
      setToasts((prev) => [...prev, ...fresh].slice(-5))
      const canDesktop = prefs.desktop && typeof Notification !== 'undefined' && Notification.permission === 'granted'
      if (canDesktop && !document.hasFocus()) {
        for (const toast of fresh) {
          const n = new Notification(toast.title, { body: toast.body, tag: `${taskId}:${toast.body}` })
          n.onclick = () => {
            window.focus()
            openTaskRef.current(taskId)
            n.close()
          }
        }
      }
    })
  }, [])

  const openNewTaskSheet = (initial: NewTaskInitial | null) => {
    setCreateError(null)
    setNewTaskInitial(initial)
    setNewTaskOpen(true)
  }
  const handleOpenNewTask = () => openNewTaskSheet(null)

  const handleConvertGithubItem = (item: GithubItem, projectPath?: string) => {
    openNewTaskSheet({ ...draftFromItem(item), ...(projectPath ? { projectPath } : {}) })
  }

  const handleSaveSettings = async (
    nextPrompt: string,
    nextWorkstation: string,
    nextAutoMode: boolean,
    nextNotifications: NotificationSettings,
    nextJiraStoryPointsFields: string[],
    nextClaudeFullscreen: boolean
  ) => {
    setSavingSettings(true)
    setSettingsError(null)
    try {
      await setSettings({
        systemPrompt: nextPrompt,
        workstationPath: nextWorkstation || undefined,
        autoMode: nextAutoMode,
        notifications: nextNotifications,
        jira: { storyPointsFields: nextJiraStoryPointsFields },
        claudeFullscreen: nextClaudeFullscreen,
      })
      setSystemPrompt(nextPrompt)
      setWorkstationPath(nextWorkstation)
      setAutoMode(nextAutoMode)
      setClaudeFullscreen(nextClaudeFullscreen)
      setNotificationSettings(nextNotifications)
      setJiraStoryPointsFields(nextJiraStoryPointsFields)
      setSettingsOpen(false)
    } catch (err) {
      setSettingsError(err instanceof Error ? err.message : String(err))
    } finally {
      setSavingSettings(false)
    }
  }

  const handleCreateTask = async (draft: NewTaskDraft) => {
    setCreating(true)
    setCreateError(null)
    try {
      const result = await createTask({
        ...draft,
        branch: draft.branch || undefined,
        model: draft.model || undefined,
      })
      if (result) {
        setBoard(result.state.board)
        setNewTaskOpen(false)
      }
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : String(err))
    } finally {
      setCreating(false)
    }
  }

  // A done card opens its read-only account; the others open the edit sheet.
  const handleOpenEditTask = (taskId: string) => {
    if (columnOf(board, taskId) === 'done') {
      setEditTask(null)
      setDoneTaskId(taskId)
      return
    }
    setDoneTaskId(null)
    setEditError(null)
    setEditTask(findTask(board, taskId))
  }
  const doneTask = doneTaskId ? board.done.find((t) => t.id === doneTaskId) ?? null : null

  // The sheet keeps the snapshot it opened with so a board push does not wipe
  // unsaved edits; its column follows the board, so a card started meanwhile
  // turns read-only, and a deleted one closes it.
  const editColumn = editTask ? columnOf(board, editTask.id) : null
  useEffect(() => {
    if (editTask && !editColumn) setEditTask(null)
  }, [editTask, editColumn])

  const saveEdit = async (payload: EditTaskPayload): Promise<boolean> => {
    if (!editTask) return false
    setSavingEdit(true)
    setEditError(null)
    try {
      const state = await updateTask({
        taskId: editTask.id,
        title: payload.title,
        description: payload.description,
        agentCli: payload.agentCli,
        model: payload.model || undefined,
        effort: payload.effort,
        autoMode: payload.autoMode,
        projectPath: payload.projectPath,
        baseBranch: payload.baseBranch,
        branch: payload.branch,
        masterId: payload.masterId,
        nightPrep: payload.nightPrep,
      })
      if (state) setBoard(state.board)
      return true
    } catch (err) {
      setEditError(err instanceof Error ? err.message : String(err))
      return false
    } finally {
      setSavingEdit(false)
    }
  }

  const handleSaveEdit = async (payload: EditTaskPayload) => {
    if (await saveEdit(payload)) setEditTask(null)
  }

  const handleStartFromSheet = async (edits: EditTaskPayload | null) => {
    if (!editTask) return
    if (edits && !(await saveEdit(edits))) return
    setEditTask(null)
    setStartRequest(editTask.id)
  }

  const toastFailure = (taskId: string, what: string, err: unknown) => {
    const title = findTask(board, taskId)?.title ?? taskId
    const reason = err instanceof Error ? err.message : String(err)
    setToasts((prev) => [...prev, { id: `${what}-${taskId}-${Date.now()}`, taskId, title, body: `${what}：${reason}` }].slice(-5))
  }

  const handleTaskDone = async (taskId: string) => {
    setCardBusy([taskId], 'finishing')
    try {
      const state = await cleanupTask(taskId)
      if (state) setBoard(state.board)
    } catch (err) {
      toastFailure(taskId, '收尾失敗', err)
    } finally {
      setCardBusy([taskId], null)
    }
  }

  const handleDeleteTask = async (taskId: string) => {
    setCardBusy([taskId], 'deleting')
    try {
      const state = await deleteTask(taskId)
      if (state) {
        setBoard(state.board)
        setSelectedTaskId((current) => (current === taskId ? null : current))
      }
    } catch (err) {
      toastFailure(taskId, '刪除失敗', err)
    } finally {
      setCardBusy([taskId], null)
    }
  }

  // Remote control has no entry point for now: nothing calls startSharing, so
  // the host never registers with the public PeerJS broker. The dialog and the
  // host stay wired up so the feature can be handed back with one prop.
  const github = useGithubInbox(board, loaded)
  const jira = useJiraInbox(loaded, jiraScope)
  const taskLinks = useGithubTaskLinks(board, loaded)
  const allTasks = [...board.in_progress, ...board.backlog, ...board.done]
  const githubCards = boardGithubCards(allTasks)
  const jiraCards = boardJiraCards(allTasks)
  const currentInboxTab = inboxTab ?? (jira.inbox?.status === 'ok' ? 'jira' : 'issues')
  useEffect(() => {
    if (loaded) void listRecentProjects().then(setRecentProjects)
  }, [loaded, board.backlog.length])
  const createJiraTask = (ticket: JiraTicket) => openNewTaskSheet(draftFromTicket(ticket))


  const tonight = tonightCount(board)
  const moreEntries = React.useMemo<MoreEntry[]>(
    () => [
      { id: 'inbox', label: '收件匣', icon: Inbox, page: 'github' },
      { id: 'terminals', label: '終端機', icon: Terminal, page: 'terminals' },
      ...(agentPage ? [{ id: 'agents', label: 'Agent', icon: Bot, page: 'agents' as const, badge: agentWaiting > 0 ? `${agentWaiting} 在等你` : '實驗' }] : []),
      {
        id: 'release',
        label: `下班派工（${tonight}）`,
        icon: Moon,
        disabled: release?.enabled === true || tonight === 0,
        title: release?.enabled === true
          ? '夜班進行中，停止鍵在頁首右側'
          : tonight === 0
            ? '還沒有排進今晚的卡片：在卡片選單按「排進今晚」，或把卡片標成「準備開工」'
            : `依序派出 ${tonight} 張準備開工的卡片，同時最多 ${concurrency} 張；早上按「停止派工」產生晨報`,
        onSelect: () => {
          setReleaseError(null)
          void setRelease(true).catch((err) => setReleaseError(err instanceof Error ? err.message : String(err)))
        },
      },
      { id: 'reports', label: '晨報', icon: FileText, onSelect: () => setReportsOpen(true) },
    ],
    [agentPage, agentWaiting, tonight, release?.enabled, concurrency]
  )

  const headerActions = React.useMemo(
    () => ({
      nightShift: (
        <>
          <NightShiftStatus board={board} release={release} concurrency={concurrency} />
          {releaseError && <span role="alert" className="text-xs text-destructive">{releaseError}</span>}
        </>
      ),
      onOpenSettings: () => {
        setSettingsError(null)
        setSettingsOpen(true)
      },
      onOpenRetro: () => {
        void listRecentProjects().then(setRecentProjects)
        setRetroOpen(true)
      },
    }),
    [board, release, concurrency, releaseError]
  )
  const remoteHost = useRemoteHost({
    board,
    autoMode,
    onStateChange: (next) => {
      setBoard(next)
      void persistBoard(next)
    },
  })

  return (
    <TagsProvider value={tagsValue}>
      <Head>
        <title>VibeFlow</title>
      </Head>
      <div className="text-foreground">
        <AppBackdrop appearance={appearance} />
        {loaded ? (
          <MoreMenuContext.Provider value={moreEntries}>
          <AttentionProvider board={board} progress={progress} view={view} selectedTaskId={selectedTaskId} openTerminal={openFromQueue} onOpenQueue={openQueueItem} valueRef={attentionRef}>
          <CardBusyProvider busy={cardBusy} setBusy={setCardBusy}>
          <AppHeaderContext.Provider value={headerActions}>
            <div className="flex h-screen overflow-hidden">
              <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                {availableUpdate && dismissedUpdate !== availableUpdate.latestVersion && (
                  <div role="status" className="flex items-center gap-3 border-b border-border bg-primary/10 px-4 py-2 text-sm">
                    <span className="min-w-0 flex-1">
                      {availableUpdate.installedVersion ? (
                        <>
                          VibeFlow v{availableUpdate.installedVersion} 已安裝，但 host 沒有自動重新啟動：{availableUpdate.restartBlocked}。
                          要立即使用新版，請執行 <code>vibeflow shutdown</code> 後再執行 <code>vibeflow</code>。
                        </>
                      ) : (
                        <>
                          VibeFlow v{availableUpdate.latestVersion} 已發布（目前 v{availableUpdate.currentVersion}）。
                          按下更新會開啟系統終端機執行 <code>vibeflow update</code>；需要管理員權限時，終端機會要求輸入密碼。安裝完成後 host 會自動重新啟動。
                        </>
                      )}
                      {updateLaunchError && <span role="alert" className="block text-destructive">{updateLaunchError}</span>}
                    </span>
                    {!availableUpdate.installedVersion && <button type="button" disabled={openingUpdateTerminal} onClick={() => {
                      setOpeningUpdateTerminal(true)
                      setUpdateLaunchError(null)
                      void openUpdateTerminal().catch((error) => {
                        setUpdateLaunchError(error instanceof Error ? error.message : '無法開啟更新終端機')
                      }).finally(() => setOpeningUpdateTerminal(false))
                    }} className="shrink-0 rounded-sm border border-border bg-background px-3 py-1 hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50">
                      {openingUpdateTerminal ? '開啟中…' : '更新 VibeFlow'}
                    </button>}
                    <button type="button" aria-label="關閉更新提示" onClick={() => setDismissedUpdate(availableUpdate.latestVersion)}
                      className="rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                      <X className="size-4" />
                    </button>
                  </div>
                )}
                <TmuxNotice dismissed={tmuxPromptDismissed} onDismissed={() => setTmuxPromptDismissed(true)} />
                <div className="min-h-0 flex-1">
                <TerminalHostProvider
                  terminals={gridTerminals}
                  layouts={terminalLayouts}
                  activeSurfaces={activeTerminalSurfaces}
                  taskWorktreePaths={taskWorktreePaths}
                  focusRequest={terminalFocus}
                  onStarted={gridTerminalStarted}
                  onSaveLayout={saveTerminalLayout}
                  onClose={closeGridTerminal}
                >
                <div className={view === 'terminals' || view === 'agents' || view === 'queue' ? 'hidden' : 'h-full'}>
                <KanbanBoard
                  onSelectTask={selectInWorkspace}
                  onOpenTaskSheet={handleOpenEditTask}
                  startRequest={startRequest}
                  onStartRequest={setStartRequest}
                  onNewTask={handleOpenNewTask}
                  board={board}
                  onBoardChange={handleBoardChange}
                  onMoveTask={handleMoveTask}
                  onEditTask={handleOpenEditTask}
                  onTaskDone={handleTaskDone}
                  onDeleteTask={handleDeleteTask}
                  onOpenTaskTerminal={openTaskGridTerminal}
                  taskTerminals={gridTerminals}
                  onShowTaskTerminal={showGridTerminal}
                  progress={progress}
                  selectedTaskId={selectedTaskId}
                  multiCard={multiCard}
                  workspaceGrid={workspaceGrid}
                  onWorkspaceGridChange={saveWorkspaceGrid}
                  view={view}
                  onViewChange={selectView}
                  taskLinks={taskLinks.links}
                  githubView={
                    <InboxView
                      view={view}
                      onViewChange={selectView}
                      tab={currentInboxTab}
                      onTabChange={setInboxTab}
                      jira={{ ...jira, scope: jiraScope, onScopeChange: setJiraScope }}
                      github={{ ...github, refresh: () => { void github.refresh(); void taskLinks.refresh() } }}
                      githubFilters={githubFilters}
                      onGithubFiltersChange={(kind, filters) => setGithubFilters((previous) => ({ ...previous, [kind]: filters }))}
                      jiraCards={jiraCards}
                      githubCards={githubCards}
                      onCreateJira={createJiraTask}
                      onConvertGithub={handleConvertGithubItem}
                      onOpenTask={openTask}
                      onOpenSettings={() => {
                        setSettingsError(null)
                        setSettingsOpen(true)
                      }}
                      onNewTask={handleOpenNewTask}
                    />
                  }
                />
                </div>
                <div className={view === 'queue' ? 'h-full' : 'hidden'}>
                  <AttentionView
                    view={view}
                    onViewChange={selectView}
                    onNewTask={handleOpenNewTask}
                    itemKey={queueItemKey}
                    onItemKeyChange={setQueueItemKey}
                  />
                </div>
                <div className={view === 'terminals' ? 'h-full' : 'hidden'}>
                  <TerminalGrid
                    view={view}
                    onViewChange={selectView}
                    terminals={gridTerminals}
                    focusedSessionKey={focusedGridTerminal}
                    recentProjects={recentProjects}
                    onCreate={(projectPath) => openGridTerminal(projectPath)}
                    onRename={renameGridTerminal}
                    onClose={closeGridTerminal}
                    onBrowse={pickProjectFolder}
                    onNewTask={handleOpenNewTask}
                  />
                </div>
                {loaded && agentPage && (
                  <div className={view === 'agents' ? 'h-full' : 'hidden'}>
                    <AgentCrewView
                      view={view}
                      onViewChange={selectView}
                      onNewTask={handleOpenNewTask}
                      board={board}
                      progress={progress}
                      seats={seats}
                      skinSetting={agentCrew.skin ?? null}
                      skinAppliedAt={agentCrew.skinAppliedAt ?? null}
                      notice={agentCrewNotice}
                      onOpenWorkspace={openTask}
                      onOpenTaskSheet={handleOpenEditTask}
                      terminals={gridTerminals}
                      recentProjects={recentProjects}
                      onShowTerminal={showGridTerminal}
                      pipelineSettings={agentCrew.pipeline}
                      openPipelineId={pipelineTaskId}
                      onOpenPipeline={setPipelineTaskId}
                    />
                  </div>
                )}
                </TerminalHostProvider>
                </div>
              </div>
            </div>
            <AnimatePresence>
              {newTaskOpen && (
                <NewTaskDialog
                  key="new-task-dialog"
                  initial={newTaskInitial ?? undefined}
                  creating={creating}
                  error={createError}
                  pickFolder={pickProjectFolder}
                  loadRecentProjects={listRecentProjects}
                  loadGitInfo={getGitInfo}
                  initRepository={initRepository}
                  detectAgents={detectAgents}
                  defaultAutoMode={autoMode}
                  workstationPath={workstationPath}
                  masters={[...board.in_progress, ...board.backlog]
                    .filter((t) => t.role === 'master')
                    .map((t) => ({ id: t.id, title: t.title }))}
                  onSubmit={handleCreateTask}
                  onClose={() => setNewTaskOpen(false)}
                />
              )}
            </AnimatePresence>
            <AnimatePresence>
              {retroOpen && (
                <RetroCardDialog
                  key="retro-card-dialog"
                  recentProjects={recentProjects}
                  onCreated={(state) => setBoard(state.board)}
                  onClose={() => setRetroOpen(false)}
                />
              )}
            </AnimatePresence>
            <EditTaskDialog
              task={editTask}
              column={editColumn ?? 'backlog'}
              onDelete={() => {
                if (!editTask) return
                setEditTask(null)
                void handleDeleteTask(editTask.id)
              }}
              onOpenWorkspace={() => {
                if (!editTask) return
                setEditTask(null)
                openTask(editTask.id)
              }}
              defaultAutoMode={autoMode}
              detectAgents={detectAgents}
              pickFolder={pickProjectFolder}
              loadRecentProjects={listRecentProjects}
              loadGitInfo={getGitInfo}
              saving={savingEdit}
              error={editError}
              masters={[...board.in_progress, ...board.backlog]
                .filter((t) => t.role === 'master')
                .map((t) => ({ id: t.id, title: t.title }))}
              onSubmit={handleSaveEdit}
              onStart={(edits) => void handleStartFromSheet(edits)}
              onClose={() => setEditTask(null)}
            />
            <DoneTaskSheet
              task={doneTask}
              slaves={doneTask?.role === 'master' ? slavesOf(board, doneTask.id) : []}
              master={doneTask?.masterId ? findTask(board, doneTask.masterId) : null}
              onSelectTask={openTask}
              onDelete={() => {
                if (!doneTask) return
                setDoneTaskId(null)
                void handleDeleteTask(doneTask.id)
              }}
              onClose={() => setDoneTaskId(null)}
            />
            <ReportsDialog open={reportsOpen} onClose={() => setReportsOpen(false)} />
            <SettingsDialog
              open={settingsOpen}
              systemPrompt={systemPrompt}
              workstationPath={workstationPath}
              autoMode={autoMode}
              claudeFullscreen={claudeFullscreen}
              notifications={notificationSettings}
              jiraStoryPointsFields={jiraStoryPointsFields}
              appearance={appearance}
              multiCardWorkspace={multiCard}
              onMultiCardWorkspaceChange={changeMultiCard}
              agentPage={agentPage}
              onAgentPageChange={changeAgentPage}
              saving={savingSettings}
              error={settingsError}
              onSave={handleSaveSettings}
              onPickFolder={() => pickFolder('選擇工作區資料夾')}
              onClose={() => setSettingsOpen(false)}
            />
            <AnimatePresence>
              {creating && (
                <DialogShell
                  key="creating-task-dialog"
                title="建立任務中"
                saving
                onClose={() => {}}
                contentClassName="max-w-sm rounded-lg p-5"
              >
                <div className="space-y-4">
                  <div className="flex items-start gap-3">
                    <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                      <Loader2 className="size-5 animate-spin" />
                    </span>
                    <div className="min-w-0 space-y-1">
                      <h2 className="text-lg font-semibold tracking-tight">
                        正在建立 workspace
                      </h2>
                      <p className="text-base leading-6 text-muted-foreground">
                        正在建立 git worktree、分支與任務資料。完成前請先不要切換或操作其他任務。
                      </p>
                    </div>
                  </div>
                </div>
                </DialogShell>
              )}
            </AnimatePresence>
            <AnimatePresence>
              {remoteShareOpen && remoteHost.roomCode && (
                <RemoteShareDialog
                  key="remote-share-dialog"
                  roomCode={remoteHost.roomCode}
                  peerCount={remoteHost.peerCount}
                  onClose={() => setRemoteShareOpen(false)}
                  onStop={() => {
                    remoteHost.stopSharing()
                    setRemoteShareOpen(false)
                  }}
                />
              )}
            </AnimatePresence>
            <NotificationToaster
              toasts={toasts}
              onOpen={(taskId) => openTaskRef.current(taskId)}
              onDismiss={dismissToast}
            />
          </AppHeaderContext.Provider>
          </CardBusyProvider>
          </AttentionProvider>
          </MoreMenuContext.Provider>
        ) : (
          <div className="flex min-h-screen items-center justify-center bg-background text-base text-muted-foreground">
            載入中…
          </div>
        )}
      </div>
    </TagsProvider>
  )
}
