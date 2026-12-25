import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { AnimatePresence, LayoutGroup } from 'motion/react'
import { TabIndicator } from '@/components/ui/tab-indicator'
import { TasteScoringToggle } from '@/components/taste-scoring-toggle'

import {
  Bot,
  Check,
  ChevronRight,
  FileDiff,
  FileText,
  FolderOpen,
  ExternalLink,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  GitPullRequest,
  Image as ImageIcon,
  Info,
  Layers,
  Loader2,
  Maximize2,
  Network,
  RefreshCw,
  PanelRightClose,
  Pin,
  ShieldCheck,
  Tag,
  Split,
  Trash2,
  X,
} from 'lucide-react'

import { MarkdownContent } from '@/components/markdown-content'
import { ArtifactsContent, isVerificationShot, type ArtifactSource } from '@/components/artifacts-view'
import { DiffEntryRow, DiffFileModal, DiffFileViewer, DiffViewToggles, MAX_DIFF_FILES, useDiffView } from '@/components/diff-file'
import { CommitDiffContent, DiffGroupToggle } from '@/components/commit-diff'
import { COLUMN_LABELS } from '@/lib/column-labels'
import { branchLabel, projectLabel, slaveState, TaskId, todoCount, type SlaveEntry } from '@/components/board-columns'
import { TaskTerminal } from '@/components/task-terminal'
import { StatusMark, TaskProgressDetail } from '@/components/task-progress'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { TagChips, TagPicker } from '@/components/task-tags'
import { DecisionBar } from '@/components/decision-bar'
import { useAttention } from '@/lib/attention-context'
import { TasteVerifyLog } from '@/components/taste-verify-log'
import { ResumeSummary } from '@/components/resume-summary'
import { MENU_ITEM } from '@/components/board-columns'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { taskAgent, taskArtifactsDir } from '@/lib/claude'
import { PaneTerminals, WorkspaceTerminals } from '@/components/workspace-terminals'
import { DragGrip, dragHandleFor } from '@/components/quadrant-grid'
import { PortalSlot, useDetachedContainer } from '@/components/portal-slot'
import { useTerminalHost } from '@/components/terminal-host'
import { createPortal } from 'react-dom'
import { jevResultLabel, jevRoutingLabel } from '@/lib/jev'
import {
  retainExistingDiffContents,
  sameDiffEntry,
  sameDiffFile,
  stabilizeDiffEntries,
} from '@/lib/diff-state'
import {
  forkTask,
  getDiff,
  getDiffEntries,
  getDiffFile,
  listArtifacts,
  openArtifactsDir,
  openExternal,
  readArtifact,
} from '@/lib/api'
import { isModalOpen } from '@/lib/modal-presence'
import { cn } from '@/lib/utils'
import { CopyFeedbackIcon } from '@/components/ui/copy-feedback-icon'
import { HoldButton } from '@/components/ui/hold-button'
import type {
  GithubLink,
  DiffEntry,
  DiffFile,
  Task,
  TaskArtifact,
  TaskOutcome,
  LaunchIntent,
  TaskProgress,
} from '@/lib/types'

/** The aside's views of a running card. */
type TaskTab = 'slaves' | 'task' | 'artifacts' | 'diff' | 'verify'

const TAB_LABEL: Record<TaskTab, string> = {
  slaves: 'Slaves',
  task: '任務',
  artifacts: 'Artifacts',
  diff: 'Git diff',
  verify: '驗收紀錄',
}

const TASK_TABS: readonly TaskTab[] = ['task', 'artifacts', 'diff', 'verify']
/** A master has no branch, so no diff; what it has is its slaves. */
const MASTER_TABS: readonly TaskTab[] = ['slaves', 'task', 'artifacts']

/**
 * Poll interval for the artifact list and the diff file list. Both reads are
 * local (the diff poll passes `fetch: false`), so this costs a readdir and a few
 * local git calls per tick.
 */
const POLL_INTERVAL_MS = 3000

/**
 * Width of the workspace's right column, in px. Renderer-local UI state (same
 * rationale as the board splitter: no store schema to migrate), held
 * as a CSS variable on <html> rather than React state so a drag repaints
 * without re-rendering every mounted task panel — and so all of them stay in
 * sync, since they read the same variable.
 *
 * The layout clamps it against the window in CSS (`max-w-[calc(100% - …)]`)
 * rather than in JS, so a window too narrow for the chosen width only borrows
 * it back — widening the window restores what the user picked.
 */
const ASIDE_STORAGE_KEY = 'vibeflow:workspace-aside-px'
const ASIDE_WIDTH_VAR = '--vf-workspace-aside'
/** Below these the terminal is too narrow to read and the aside's tabs wrap. */
const MIN_TERMINAL_WIDTH = 320
const MIN_ASIDE_WIDTH = 336
/** Must match the splitter's `w-2.5`. */
const SPLITTER_WIDTH = 10
/** Must match the inspector rail's `w-11`. */
const RAIL_WIDTH = 44

const TAB_ICON: Record<TaskTab, typeof Info> = {
  slaves: Network,
  task: Info,
  artifacts: ImageIcon,
  diff: FileDiff,
  verify: ShieldCheck,
}

/**
 * Whether a running task's side views sit docked beside the terminal or fold
 * into the icon rail, opening as a drawer on demand. Shared by every mounted
 * panel and kept across reloads; docked is the default so the layout people
 * had before the rail existed is what they keep until they fold it.
 */
type InspectorMode = 'docked' | 'rail'

const INSPECTOR_STORAGE_KEY = 'vibeflow:workspace-inspector'
const inspectorListeners = new Set<() => void>()
let inspectorMode: InspectorMode | null = null

function getInspectorMode(): InspectorMode {
  if (inspectorMode === null) {
    inspectorMode =
      window.localStorage.getItem(INSPECTOR_STORAGE_KEY) === 'rail' ? 'rail' : 'docked'
  }
  return inspectorMode
}

function setInspectorMode(next: InspectorMode) {
  inspectorMode = next
  window.localStorage.setItem(INSPECTOR_STORAGE_KEY, next)
  for (const listener of inspectorListeners) listener()
}

function subscribeInspectorMode(listener: () => void) {
  inspectorListeners.add(listener)
  return () => {
    inspectorListeners.delete(listener)
  }
}

function useInspectorMode(): InspectorMode {
  return useSyncExternalStore(subscribeInspectorMode, getInspectorMode, () => 'docked')
}

/** Below Tailwind's `lg` a docked inspector leaves the terminal too narrow to read. */
const DOCKABLE_QUERY = '(min-width: 1024px)'

function subscribeDockable(listener: () => void) {
  const query = window.matchMedia(DOCKABLE_QUERY)
  query.addEventListener('change', listener)
  return () => query.removeEventListener('change', listener)
}

function useDockable(): boolean {
  return useSyncExternalStore(
    subscribeDockable,
    () => window.matchMedia(DOCKABLE_QUERY).matches,
    () => true
  )
}

let asideWidthRestored = false

/** Applies the stored width once per renderer load; unset = CSS fallback. */
function restoreAsideWidth() {
  if (asideWidthRestored || typeof window === 'undefined') return
  asideWidthRestored = true
  const raw = Number(window.localStorage.getItem(ASIDE_STORAGE_KEY))
  if (Number.isFinite(raw) && raw >= MIN_ASIDE_WIDTH) {
    document.documentElement.style.setProperty(ASIDE_WIDTH_VAR, `${raw}px`)
  }
}

interface LaunchEntry {
  launch: LaunchIntent
  nonce: number
}

/** The workspace of a running card; other columns open as a sheet from the board. */
interface TaskWorkspacePanelProps {
  task: Task
  progress?: TaskProgress | null
  launch?: LaunchEntry
  onReturnToBacklog: (task: Task) => Promise<boolean>
  onLaunchAgent: (task: Task) => Promise<void>
  onContinueSession: (task: Task) => Promise<void>
  onComplete: (task: Task) => void
  onDelete: (taskId: string) => void
  /** This workspace is the one on screen (selected, on the workspace page). */
  active?: boolean
  /** A master's dispatched cards. */
  slaves?: SlaveEntry[]
  /** Live progress of every running card, for the slaves list. */
  progressById?: Record<string, TaskProgress>
  /** The master this card was dispatched by, if it still exists. */
  master?: Task | null
  onSelectTask?: (taskId: string) => void
  /** The card's pull request, when GitHub knows one. */
  pr?: GithubLink
  /** 'pane' = one cell of the multi-card workspace: forks as tabs, the inspector inside the pane. */
  variant?: 'single' | 'pane'
  /** A pane that fills its group may dock its inspector beside the terminal. */
  dockInspector?: boolean
  /** A pane's drag handle and layout menu, shown in its toolbar. */
  paneGrip?: React.ReactNode
  paneMenu?: React.ReactNode
  /** Off = stop polling artifacts and the diff, for a pane scrolled out of view. */
  polling?: boolean
}

function InfoSection({
  title,
  icon,
  children,
  actions,
  count,
  heading,
}: {
  title?: string
  icon?: React.ReactNode
  children: React.ReactNode
  actions?: React.ReactNode
  /** Optional item count shown beside the title (discoverability, PLAN E1). */
  count?: number
  /**
   * Takes over the title slot entirely. A section whose content is already
   * named by its own switcher has nothing left for a title to say.
   */
  heading?: React.ReactNode
}) {
  return (
    <section className="flex min-h-0 flex-1 flex-col border-b border-border last:border-b-0">
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 px-4">
        {heading ?? (
          <h2 className={cn(SECTION_LABEL, 'flex min-w-0 items-center gap-2')}>
            {icon}
            <span className="truncate">{title}</span>
            {count !== undefined && count > 0 && (
              <span className="shrink-0 tabular-nums text-muted-foreground/80">{count}</span>
            )}
          </h2>
        )}
        {actions}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
    </section>
  )
}

/** OPEN / MERGED / CLOSED, tinted so the card's fate reads at a glance. */
const PR_STATE_CLASS: Record<string, string> = {
  MERGED: 'bg-primary/15 text-primary',
  OPEN: 'bg-success/15 text-success',
  CLOSED: 'bg-destructive/15 text-destructive',
}

/**
 * What a finished task came to: its pull request, its commits, and the files it
 * touched, all captured at completion (see captureTaskOutcome). This is the
 * card's account of the work once the worktree, artifacts and branch are gone,
 * so it renders from the stored snapshot alone and never reaches for git.
 */
export function TaskOutcomeSection({ outcome }: { outcome: TaskOutcome }) {
  const [showBody, setShowBody] = useState(false)
  const { pr, commits, files } = outcome

  return (
    <div className="space-y-4">
      {pr && (
        <div className="space-y-2">
          <h3 className={cn(SECTION_LABEL, 'flex items-center gap-1.5')}>
            <GitPullRequest className="size-3.5" />
            Pull Request
          </h3>
          <div className="space-y-2 rounded-md border border-border/70 bg-muted/20 p-2.5 text-sm">
            <div className="flex items-start gap-2">
              <span
                className={cn(
                  'shrink-0 rounded-xs px-1.5 py-0.5 text-xs font-medium',
                  PR_STATE_CLASS[pr.state] ?? 'bg-secondary text-secondary-foreground'
                )}
              >
                {pr.state}
              </span>
              <span className="min-w-0 flex-1 break-words text-foreground">
                {pr.title}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void openExternal(pr.url)}
                className="flex items-center gap-1.5 rounded-sm text-xs text-muted-foreground outline-none transition-colors motion-reduce:transition-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <ExternalLink className="size-3" />#{pr.number}
              </button>
              {pr.body && (
                <button
                  type="button"
                  onClick={() => setShowBody((v) => !v)}
                  className="rounded-sm text-xs text-muted-foreground outline-none transition-colors motion-reduce:transition-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {showBody ? '收合說明' : '展開說明'}
                </button>
              )}
            </div>
            {pr.body && showBody && (
              <MarkdownContent
                source={pr.body}
                compact
                className="bg-transparent p-0"
              />
            )}
          </div>
        </div>
      )}

      {commits.length > 0 && (
        <div className="space-y-2">
          <h3 className={cn(SECTION_LABEL, 'flex items-center gap-1.5')}>
            <GitCommitHorizontal className="size-3.5" />
            Commits
            <span className="tabular-nums font-normal">{commits.length}</span>
          </h3>
          <ul className="space-y-1 rounded-md bg-muted/30 p-2.5 text-sm">
            {commits.map((c) => (
              <li key={c.sha} className="flex items-start gap-2">
                <code className="shrink-0 font-mono text-xs text-muted-foreground">
                  {c.sha}
                </code>
                <span className="min-w-0 break-words">{c.subject}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {files.length > 0 && (
        <div className="space-y-2">
          <h3 className={cn(SECTION_LABEL, 'flex items-center gap-1.5')}>
            <FileDiff className="size-3.5" />
            變更檔案
            <span className="tabular-nums font-normal">{files.length}</span>
            <span className="ml-auto font-normal tabular-nums">
              <span className="text-success">+{outcome.additions}</span>
              <span className="ml-1 text-destructive">−{outcome.deletions}</span>
            </span>
          </h3>
          <ul className="space-y-1 rounded-md bg-muted/30 p-2.5 text-sm">
            {files.map((f) => (
              <li key={f.path} className="flex items-start gap-2">
                <span className="min-w-0 flex-1 break-all font-mono text-xs">
                  {f.path}
                </span>
                {(f.additions > 0 || f.deletions > 0) && (
                  <span className="shrink-0 text-xs tabular-nums">
                    <span className="text-success">+{f.additions}</span>
                    <span className="ml-1 text-destructive">−{f.deletions}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {outcome.truncated && (
            <p className="text-xs text-muted-foreground">
              只列出前 {files.length} 個檔案。
            </p>
          )}
        </div>
      )}
    </div>
  )
}

function runSettingsLabel(task: Task): string {
  return [
    task.agentCli === 'codex' ? 'Codex' : 'Claude Code',
    task.model || '未指定 model',
    `effort ${task.effort ?? 'auto'}`,
    task.autoMode === undefined ? 'Auto Mode 依設定' : `Auto Mode ${task.autoMode ? '開' : '關'}`,
    ...(task.role === 'master' && task.nightPrep ? ['今晚派工'] : []),
  ].join(' · ')
}

function TaskInfo({
  task,
  progress,
  master,
  onSelectTask,
}: Pick<TaskWorkspacePanelProps, 'task' | 'progress' | 'master' | 'onSelectTask'>) {
  const isMaster = task.role === 'master'
  return (
    <div className="space-y-4 text-base">
      <div>
        <div className="mb-2 flex flex-wrap items-center gap-1.5">
          <span className="rounded-xs bg-secondary px-1.5 py-0.5 text-xs font-medium text-secondary-foreground">
            {COLUMN_LABELS.in_progress}
          </span>
          {isMaster && (
            <span className="flex items-center gap-1 rounded-xs bg-master/15 px-1.5 py-0.5 text-xs font-medium text-master">
              <Network className="size-3" />
              Master
            </span>
          )}
        </div>
        <h3 className="break-words text-lg font-semibold tracking-tight text-foreground">
          {task.title}
        </h3>
        <TagChips task={task} max={8} className="mt-2" />
      </div>

      {task.jevRoute?.status === 'routing' && (
        <div className="flex items-center gap-2 rounded-md bg-muted/30 p-2.5 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-3.5 shrink-0 animate-spin" />
          Jev：{jevRoutingLabel(task.jevRoute)}（完成後才會啟動 agent）
        </div>
      )}

      {task.jevRoute && task.jevRoute.status !== 'routing' && (
        <div className="space-y-1 rounded-md bg-muted/30 p-2.5 text-sm text-muted-foreground">
          <p>{jevResultLabel(task.jevRoute, task.model)}</p>
          {task.jevRoute.reason && <p>自動選擇未完成：{task.jevRoute.reason}</p>}
          {task.jevRoute.context && (
            <details>
              <summary className="cursor-pointer select-none">
                前置分析（{task.jevRoute.scoutModel ?? '高思考模型'}）
              </summary>
              <div className="mt-2 text-foreground">
                <MarkdownContent source={task.jevRoute.context} compact />
              </div>
            </details>
          )}
        </div>
      )}

      {master && (
        <button
          type="button"
          onClick={() => onSelectTask?.(master.id)}
          title="開啟 master 卡片"
          className="flex w-full items-center gap-2 rounded-md border border-master/30 bg-master/5 p-2.5 text-left text-sm outline-none transition-colors motion-reduce:transition-none hover:bg-master/10 focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Network className="size-3.5 shrink-0 text-master" />
          <span className="shrink-0 text-muted-foreground">屬於</span>
          <span className="min-w-0 flex-1 truncate font-medium">{master.title}</span>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      )}

      {isMaster ? (
        <div className="space-y-1.5 rounded-md bg-muted/30 p-2.5 text-sm text-muted-foreground">
          <div className="flex items-start gap-2">
            <FolderOpen className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 break-all font-mono text-xs">
              {task.worktreePath ?? task.workDir ?? '開始執行時建立專屬資料夾'}
            </span>
          </div>
        </div>
      ) : (
      <div className="space-y-1.5 rounded-md bg-muted/30 p-2.5 text-sm text-muted-foreground">
        {task.projectName && (
          <div className="flex items-center gap-2">
            <Layers className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">{task.projectName}</span>
          </div>
        )}
        <div className="flex items-start gap-2">
          <GitBranch className="mt-0.5 size-3.5 shrink-0" />
          <span className="min-w-0 break-all">
            {branchLabel(task)}
            {!task.worktreePath && <span className="text-muted-foreground/70">（建立中…）</span>}
          </span>
        </div>
        {task.baseBranch && (
          <div className="flex items-start gap-2">
            <GitCompare className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0 break-all">base: {task.baseBranch}</span>
          </div>
        )}
      </div>
      )}

      <div className="flex items-start gap-2 rounded-md bg-muted/30 p-2.5 text-sm text-muted-foreground">
        <Bot className="mt-0.5 size-3.5 shrink-0" />
        <span className="min-w-0 break-words">{runSettingsLabel(task)}</span>
      </div>

      {task.description && <MarkdownContent source={task.description} />}

      <TasteScoringToggle task={task} />

      <TaskProgressDetail progress={progress} usage={task.usage} />

      {task.outcome && <TaskOutcomeSection outcome={task.outcome} />}
    </div>
  )
}

/** A master's cards: where each stands, what it is doing now, and a way into it. */
export function SlavesContent({
  slaves,
  progressById,
  onSelectTask,
  hasPlan = false,
  onOpenPlan,
}: {
  slaves: SlaveEntry[]
  progressById: Record<string, TaskProgress>
  onSelectTask?: (taskId: string) => void
  /** The master wrote its plan (plan.md) into its artifacts. */
  hasPlan?: boolean
  onOpenPlan?: () => void
}) {
  const planLink = hasPlan && onOpenPlan ? (
    <button
      type="button"
      onClick={onOpenPlan}
      className="inline-flex items-center gap-1.5 rounded-sm text-sm text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <FileText className="size-3.5" />
      查看拆卡計畫 plan.md
    </button>
  ) : null
  if (slaves.length === 0) {
    return (
      <div className="space-y-3 py-10 text-center">
        <p className="text-sm text-muted-foreground">Master 還沒有建立任何 slave 卡片。</p>
        {planLink}
      </div>
    )
  }
  const done = slaves.filter((s) => s.column === 'done').length
  const doneIds = new Set(slaves.filter((s) => s.column === 'done').map((s) => s.task.id))
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        {slaves.length} 張卡片 · {done} 完成
      </p>
      {planLink}
      <ul className="space-y-1.5">
        {slaves.map(({ task, column }) => {
          const progress = progressById[task.id]
          const state = slaveState(column, task, progress, doneIds)
          const todos = column === 'in_progress' ? todoCount(progress) : null
          const current = column === 'in_progress'
            ? progress?.todos?.find((t) => t.status === 'in_progress')
            : undefined
          const pr = task.outcome?.pr
          return (
            <li key={task.id}>
              <button
                type="button"
                onClick={() => onSelectTask?.(task.id)}
                title={`開啟：${task.title}`}
                className="w-full rounded-md border border-border/70 bg-muted/20 px-2.5 py-2 text-left outline-none transition-colors motion-reduce:transition-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <div className="flex items-center gap-2">
                  <StatusMark {...state} />
                  <TaskId id={task.id} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">{task.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{state.label}</span>
                  {todos && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{todos}</span>}
                </div>
                <div className="mt-1 flex items-center gap-2 pl-3.5 text-xs text-muted-foreground">
                  <Layers className="size-3 shrink-0" />
                  <span className="max-w-[45%] shrink-0 truncate">{projectLabel(task)}</span>
                  <span className="min-w-0 flex-1 truncate">
                    {column === 'backlog' && task.launchError
                      ? task.launchError
                      : current
                        ? current.activeForm ?? current.content
                        : branchLabel(task)}
                  </span>
                  {pr && <span className="shrink-0">PR #{pr.number}</span>}
                </div>
              </button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/**
 * Git-diff state for one task: the changed-file list is polled cheaply
 * (`fetch: false`, metadata only), a file's body is loaded when its row opens
 * the single-file modal, and the full-screen view still loads everything at
 * once. Owned by the panel rather than the view so the tab's changed-file count
 * stays live while another tab is on screen.
 */
function useTaskDiff(taskId: string, enabled: boolean) {
  const [entries, setEntries] = useState<DiffEntry[]>([])
  /** path → body; a `null` value records "asked, not available" so it is not refetched. */
  const [contents, setContents] = useState<Record<string, DiffFile | null>>({})
  const [selectedPath, setSelectedPath] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [refreshNonce, setRefreshNonce] = useState(0)

  const [expanded, setExpanded] = useState(false)
  const [fullFiles, setFullFiles] = useState<DiffFile[] | null>(null)

  const loadedEntriesRef = useRef<Map<string, DiffEntry>>(new Map())

  /** Adopt a fresh list without repainting when a poll reports no changes. */
  const applyEntries = useCallback((next: DiffEntry[]) => {
    const paths = new Set(next.map((entry) => entry.path))
    for (const filePath of loadedEntriesRef.current.keys()) {
      if (!paths.has(filePath)) loadedEntriesRef.current.delete(filePath)
    }
    setEntries((current) => stabilizeDiffEntries(current, next))
    setContents((current) => retainExistingDiffContents(current, next))
  }, [])

  const selectedEntry = entries.find((entry) => entry.path === selectedPath) ?? null

  /**
   * Load a selected body in the background. If its revision changes, keep the
   * previous body visible until the replacement is ready instead of flashing a
   * loading state between polling snapshots.
   */
  useEffect(() => {
    const entry = selectedEntry
    if (!entry) return
    const filePath = entry.path
    const loadedEntry = loadedEntriesRef.current.get(filePath)
    if (
      filePath in contents &&
      loadedEntry &&
      sameDiffEntry(loadedEntry, entry)
    ) {
      return
    }

    let active = true
    getDiffFile(taskId, filePath)
      .then((file) => {
        if (!active) return
        loadedEntriesRef.current.set(filePath, entry)
        setContents((current) =>
          sameDiffFile(current[filePath], file)
            ? current
            : { ...current, [filePath]: file }
        )
      })
      .catch(() => {
        if (!active) return
        loadedEntriesRef.current.set(filePath, entry)
        setContents((current) =>
          current[filePath] === null ? current : { ...current, [filePath]: null }
        )
      })
    return () => {
      active = false
    }
  }, [taskId, selectedEntry, contents])

  // First load does a full remote refresh (matching the old behaviour); the
  // self-rescheduling poll that follows stays local, so it never hits the
  // network and cannot overlap with itself.
  useEffect(() => {
    if (!enabled) return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined

    let loaded = false
    const tick = async (withFetch: boolean) => {
      // Idle while a dialog covers the panel: fresh data behind one only resizes
      // a scroll container nobody can see. The first load is exempt so a view
      // opened under a dialog still fills in.
      if (loaded && isModalOpen()) {
        if (active) timer = setTimeout(() => void tick(false), POLL_INTERVAL_MS)
        return
      }
      loaded = true
      try {
        const next = await getDiffEntries(taskId, { fetch: withFetch })
        if (!active) return
        applyEntries(next)
        setError(null)
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (active) {
          setLoading(false)
          timer = setTimeout(() => void tick(false), POLL_INTERVAL_MS)
        }
      }
    }

    setLoading(true)
    void tick(true)
    return () => {
      active = false
      if (timer) clearTimeout(timer)
    }
  }, [taskId, enabled, refreshNonce, applyEntries])

  // A poll can retire the open file (committed, reverted, or deleted); there is
  // nothing left to show for it, so close instead of stranding a stale diff.
  useEffect(() => {
    if (selectedPath && !entries.some((entry) => entry.path === selectedPath)) {
      setSelectedPath(null)
    }
  }, [entries, selectedPath])

  // The full-screen view keeps the original single-shot path: every file with
  // its content, fetched fresh each time it opens.
  useEffect(() => {
    if (!expanded) return
    let active = true
    getDiff(taskId)
      .then((next) => {
        if (active) setFullFiles(next)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      active = false
    }
  }, [expanded, taskId])

  const closeExpanded = useCallback(() => {
    setExpanded(false)
    setFullFiles(null)
  }, [])

  const expand = useCallback(() => setExpanded(true), [])

  const manualRefresh = useCallback(() => {
    setContents({})
    loadedEntriesRef.current.clear()
    setRefreshNonce((n) => n + 1)
  }, [])

  return {
    entries,
    contents,
    selectedEntry,
    setSelectedPath,
    loading,
    error,
    expanded,
    fullFiles,
    expand,
    closeExpanded,
    manualRefresh,
  }
}

type TaskDiff = ReturnType<typeof useTaskDiff>

/** Header controls for the Git diff tab. */
function DiffActions({ diff }: { diff: TaskDiff }) {
  return (
    <div className="flex items-center gap-1">
      <IconButton
        aria-label="重新整理 Git diff"
        title="重新整理（含 fetch origin）"
        className="p-1"
        disabled={diff.loading}
        onClick={diff.manualRefresh}
      >
        <RefreshCw className={cn('size-3.5', diff.loading && 'animate-spin')} />
      </IconButton>
      {diff.entries.length > 0 && (
        <IconButton
          aria-label="放大檢視 Git diff"
          title="放大檢視（全部展開）"
          className="p-1"
          onClick={diff.expand}
        >
          <Maximize2 className="size-3.5" />
        </IconButton>
      )}
    </div>
  )
}

/** The Git diff tab: changed-file list, plus the single-file and full-screen views. */
function DiffContent({ taskId, diff }: { taskId: string; diff: TaskDiff }) {
  const {
    entries,
    contents,
    selectedEntry,
    setSelectedPath,
    loading,
    error,
    expanded,
    fullFiles,
    closeExpanded,
  } = diff
  const { groupBy } = useDiffView()

  return (
    <>
      <div className="mb-2">
        <DiffGroupToggle />
      </div>
      {groupBy === 'commit' ? (
        <CommitDiffContent taskId={taskId} />
      ) : loading && entries.length === 0 ? (
        <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" />
          讀取 diff 中…
        </div>
      ) : error ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm">
          {error}
        </div>
      ) : entries.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">
          與基準分支相比沒有變更。
        </p>
      ) : (
        <>
          <ul className="space-y-1">
            {entries.map((entry) => (
              <li key={entry.path}>
                <DiffEntryRow entry={entry} onOpen={() => setSelectedPath(entry.path)} />
              </li>
            ))}
          </ul>
          {entries.length >= MAX_DIFF_FILES && (
            <p className="mt-2 text-xs text-muted-foreground">
              變更檔案超過 {MAX_DIFF_FILES} 個，僅顯示前 {MAX_DIFF_FILES} 個。
            </p>
          )}
        </>
      )}
      <AnimatePresence>
        {selectedEntry && (
          <DiffFileModal
            key={`diff-${taskId}-${selectedEntry.path}`}
            entry={selectedEntry}
            file={
              selectedEntry.path in contents ? contents[selectedEntry.path] : undefined
            }
            onClose={() => setSelectedPath(null)}
            markTaskId={taskId}
          />
        )}
      </AnimatePresence>
      {expanded && (
        <div className="fixed inset-0 z-50 flex bg-background/95 text-foreground">
          <div className="flex min-h-0 w-full flex-col">
            <div className="flex h-12 shrink-0 items-center justify-between border-b border-border px-5">
              <div className="min-w-0">
                <h2 className="text-base font-semibold">Git diff</h2>
                <p className="text-sm text-muted-foreground">
                  {entries.length} changed {entries.length === 1 ? 'file' : 'files'}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <DiffViewToggles />
                <IconButton
                  aria-label="關閉 diff 放大檢視"
                  title="關閉"
                  onClick={closeExpanded}
                >
                  <X className="size-4" />
                </IconButton>
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              <div className="mx-auto w-full max-w-6xl space-y-4">
                {fullFiles === null ? (
                  <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                    <Loader2 className="size-3.5 animate-spin" />
                    讀取全部 diff 內容中…
                  </div>
                ) : (
                  fullFiles.map((file) => <DiffFileViewer key={file.path} file={file} />)
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

export function TaskWorkspacePanel({
  task,
  progress,
  launch,
  onReturnToBacklog,
  onLaunchAgent,
  onContinueSession,
  onComplete,
  onDelete,
  active = true,
  slaves = [],
  progressById = {},
  master = null,
  onSelectTask,
  pr,
  variant = 'single',
  dockInspector = false,
  paneGrip,
  paneMenu,
  polling = true,
}: TaskWorkspacePanelProps) {
  const pane = variant === 'pane'
  const isMaster = task.role === 'master'
  const repoless = isMaster
  const [activeTaskTab, setActiveTaskTab] = useState<TaskTab | null>(null)
  const [artifacts, setArtifacts] = useState<TaskArtifact[]>([])
  const tabBaseId = useId()
  const tabGroup = useId()
  const tabPanelId = `${tabBaseId}-panel`
  const tabId = (tab: TaskTab) => `${tabBaseId}-tab-${tab}`
  // A master has no project; before its first run, the folder it will get stands in.
  const cwd = task.worktreePath ?? task.projectPath ?? (repoless ? task.workDir ?? task.workspacePath : undefined) ?? null
  const provisionNotice =
    task.worktreePath
      ? null
      : repoless
        ? '正在準備工作資料夾，完成後 agent 會自動啟動…'
        : task.noBranch
          ? `正在準備工作環境：從最新的 ${task.baseBranch ?? '基準分支'} 建立 detached worktree（不建分支）。完成後 agent 會自動啟動…`
          : `正在準備工作環境：從最新的 ${task.baseBranch ?? '基準分支'} 建立分支 ${task.branch} 與 worktree（只建在本地，不推送）。第一次開始執行需要幾秒鐘，完成後 agent 會自動啟動…`
  const artifactsDir = taskArtifactsDir(task.worktreePath, task.workspacePath)
  // Polled at the panel so the tab's changed-file count stays live while
  // another tab is showing — same reason the artifact list is polled here.
  const diff = useTaskDiff(task.id, !repoless && polling)
  // Badge counts verification screenshots only — a count that included the
  // agent's scripts and logs said nothing about whether there was anything to see.
  const shotCount = artifacts.filter(isVerificationShot).length
  // Stable per card, so the viewer does not see a new source on every poll.
  const artifactSource = useMemo<ArtifactSource>(
    () => ({
      id: task.id,
      read: (name) => readArtifact(task.id, name),
      openDir: () => openArtifactsDir(task.id),
    }),
    [task.id]
  )

  // Polled here rather than inside ArtifactsContent so the tab's count stays
  // live while the tab is closed.
  const [artifactsTaskId, setArtifactsTaskId] = useState(task.id)
  if (artifactsTaskId !== task.id) {
    setArtifactsTaskId(task.id)
    setArtifacts([])
  }
  useEffect(() => {
    if (!polling) return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined

    let loaded = false
    const tick = async () => {
      // See useTaskDiff: a poll behind a dialog only churns the layout.
      if (loaded && isModalOpen()) {
        if (active) timer = setTimeout(() => void tick(), POLL_INTERVAL_MS)
        return
      }
      loaded = true
      try {
        const next = await listArtifacts(task.id)
        if (active) setArtifacts(next)
      } catch {
        // a failed listing just leaves the previous snapshot in place
      } finally {
        if (active) timer = setTimeout(() => void tick(), POLL_INTERVAL_MS)
      }
    }

    void tick()
    return () => {
      active = false
      if (timer) clearTimeout(timer)
    }
  }, [task.id, polling])

  const launchCommand = launch?.launch
  const launchNonce = launch?.nonce ?? 0

  // A tab outside this card's set (a master's tab on a plain card) falls back to the first one.
  const tabs = isMaster ? MASTER_TABS : TASK_TABS
  const activeTab = activeTaskTab && tabs.includes(activeTaskTab) ? activeTaskTab : tabs[0]

  const tabBadge = (tab: TaskTab) =>
    tab === 'artifacts'
      ? shotCount
      : tab === 'diff'
        ? diff.entries.length
        : tab === 'slaves'
          ? slaves.length
          : 0

  const activeContent =
    activeTab === 'slaves' ? (
      <SlavesContent
        slaves={slaves}
        progressById={progressById}
        onSelectTask={onSelectTask}
        hasPlan={artifacts.some((a) => !a.scratch && a.name === 'plan.md')}
        onOpenPlan={() => setActiveTaskTab('artifacts')}
      />
    ) : activeTab === 'task' ? (
      <TaskInfo task={task} progress={progress} master={master} onSelectTask={onSelectTask} />
    ) : activeTab === 'artifacts' ? (
      <ArtifactsContent source={artifactSource} artifacts={artifacts} artifactsDir={artifactsDir} />
    ) : activeTab === 'verify' ? (
      <TasteVerifyLog task={task} artifacts={artifacts} />
    ) : (
      <DiffContent taskId={task.id} diff={diff} />
    )

  const activePanel = (
    <div role="tabpanel" id={tabPanelId} aria-labelledby={tabId(activeTab)} className="h-full">
      {activeContent}
    </div>
  )

  // ── Inspector: docked beside the terminal, or a rail that opens a drawer ──
  const inspectorMode = useInspectorMode()
  const dockable = useDockable()
  const docked = dockable && inspectorMode === 'docked' && (!pane || dockInspector)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const inspectorShown = docked || drawerOpen

  // In the rail, the shown tab's icon closes what it opened, so one control
  // both reveals and dismisses a view.
  const selectRailTab = (tab: TaskTab) => {
    if (inspectorShown && tab === activeTab) {
      if (docked) setInspectorMode('rail')
      else setDrawerOpen(false)
      return
    }
    setActiveTaskTab(tab)
    if (!docked) setDrawerOpen(true)
  }

  const { diffRequest } = useAttention()
  const handledDiffRequest = useRef(0)
  const wantedDiffFile = useRef<string | null>(null)
  useEffect(() => {
    if (!diffRequest || diffRequest.taskId !== task.id || diffRequest.nonce === handledDiffRequest.current) return
    handledDiffRequest.current = diffRequest.nonce
    wantedDiffFile.current = diffRequest.file ?? null
    setActiveTaskTab('diff')
    if (!docked) setDrawerOpen(true)
  }, [diffRequest, task.id, docked])
  const { entries: diffEntries, setSelectedPath: openDiffFile } = diff
  useEffect(() => {
    const wanted = wantedDiffFile.current
    if (!wanted || activeTab !== 'diff') return
    const match = diffEntries.find((e) => e.path === wanted || wanted.endsWith(`/${e.path}`) || e.path.endsWith(`/${wanted}`))
    if (match) {
      wantedDiffFile.current = null
      openDiffFile(match.path)
    } else if (diffEntries.length > 0) {
      wantedDiffFile.current = null
    }
  }, [diffEntries, activeTab, openDiffFile])

  const pinInspector = () => {
    setDrawerOpen(false)
    setInspectorMode('docked')
  }

  const inspector = (
    <InfoSection
      title={TAB_LABEL[activeTab]}
      count={tabBadge(activeTab)}
      actions={
        <div className="flex shrink-0 items-center gap-1">
          {activeTab === 'diff' && <DiffActions diff={diff} />}
          {docked ? (
            <IconButton
              aria-label="收合側欄"
              title="收合成圖示列，讓終端機佔滿寬度"
              className="p-1"
              onClick={() => setInspectorMode('rail')}
            >
              <PanelRightClose className="size-3.5" />
            </IconButton>
          ) : (
            <>
              {dockable && (!pane || dockInspector) && (
                <IconButton
                  aria-label="固定側欄"
                  title="固定在終端機旁"
                  className="p-1"
                  onClick={pinInspector}
                >
                  <Pin className="size-3.5" />
                </IconButton>
              )}
              <IconButton
                aria-label="關閉側欄"
                className="p-1"
                onClick={() => setDrawerOpen(false)}
              >
                <X className="size-3.5" />
              </IconButton>
            </>
          )}
        </div>
      }
    >
      {activePanel}
    </InfoSection>
  )

  const rail = (
    <LayoutGroup id={`${tabGroup}-rail`}>
    <div
      role="tablist"
      aria-label="任務檢視"
      aria-orientation="vertical"
      className="flex w-11 shrink-0 flex-col items-center gap-1 border-l border-border bg-card/40 py-1.5"
    >
      {tabs.map((tab) => {
        const Icon = TAB_ICON[tab]
        const badge = tabBadge(tab)
        const shown = inspectorShown && activeTab === tab
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            id={tabId(tab)}
            aria-selected={shown}
            aria-controls={tabPanelId}
            aria-label={badge > 0 ? `${TAB_LABEL[tab]}（${badge}）` : TAB_LABEL[tab]}
            title={TAB_LABEL[tab]}
            onClick={() => selectRailTab(tab)}
            className={cn(
              'relative isolate flex size-8 items-center justify-center rounded-md outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
              shown
                ? 'text-primary'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground'
            )}
          >
            {shown && (
              <TabIndicator layoutId="task-rail-tab" className="inset-0 -z-10 rounded-md bg-primary/15" />
            )}
            <Icon className="size-4" />
            {badge > 0 && (
              <span
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-primary px-1 text-[9px] font-semibold tabular-nums text-primary-foreground"
              >
                {badge}
              </span>
            )}
          </button>
        )
      })}
    </div>
    </LayoutGroup>
  )

  const [pathCopy, setPathCopy] = useState<'idle' | 'copied' | 'error'>('idle')
  const copyPath = () => {
    if (!cwd) return
    navigator.clipboard
      .writeText(cwd)
      .then(() => setPathCopy('copied'))
      .catch(() => setPathCopy('error'))
      .finally(() => window.setTimeout(() => setPathCopy('idle'), 1600))
  }

  // ── Terminal / aside splitter ─────────────────────────────────────────────
  // Only rendered while the inspector is docked.
  const splitAreaRef = useRef<HTMLElement>(null)
  const asideRef = useRef<HTMLElement>(null)
  const dragOriginRef = useRef<{ x: number; width: number } | null>(null)

  useLayoutEffect(restoreAsideWidth, [])

  const clampAsideWidth = (next: number) => {
    const available = splitAreaRef.current?.clientWidth ?? 0
    const max =
      available > 0
        ? available - MIN_TERMINAL_WIDTH - SPLITTER_WIDTH - RAIL_WIDTH
        : next
    return Math.max(
      MIN_ASIDE_WIDTH,
      Math.min(next, Math.max(MIN_ASIDE_WIDTH, max))
    )
  }

  const applyAsideWidth = (next: number, persist: boolean) => {
    const width = Math.round(clampAsideWidth(next))
    document.documentElement.style.setProperty(ASIDE_WIDTH_VAR, `${width}px`)
    if (persist) window.localStorage.setItem(ASIDE_STORAGE_KEY, String(width))
  }

  const onSplitterDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const width = asideRef.current?.getBoundingClientRect().width ?? 0
    if (width <= 0) return
    dragOriginRef.current = { x: event.clientX, width }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  // Dragging left widens the aside, so the delta is subtracted.
  const onSplitterMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const origin = dragOriginRef.current
    if (!origin) return
    applyAsideWidth(origin.width - (event.clientX - origin.x), false)
  }

  const onSplitterUp = () => {
    if (!dragOriginRef.current) return
    dragOriginRef.current = null
    const width = asideRef.current?.getBoundingClientRect().width ?? 0
    if (width > 0) applyAsideWidth(width, true)
  }

  const nudgeSplitter = (delta: number) => {
    const width = asideRef.current?.getBoundingClientRect().width ?? 0
    if (width <= 0) return
    applyAsideWidth(width + delta, true)
  }

  const [tagAnchor, setTagAnchor] = useState<{ top: number; right: number } | null>(null)
  const [forkError, setForkError] = useState<string | null>(null)
  const canFork = taskAgent(task) === 'claude' && task.launchedAt != null
  const forkUnavailableReason = taskAgent(task) !== 'claude' ? '只有 Claude 卡片可以分岔對話' : 'agent 還沒跑過，沒有對話可以分岔'

  const host = useTerminalHost()
  const split = host.workspaceCells(task.id).length > 1
  const [dragKey, setDragKey] = useState<string | null>(null)
  const mainContainer = useDetachedContainer('flex min-h-0 min-w-0 flex-1 flex-col')
  const grip = pane
    ? paneGrip
    : split ? <DragGrip handle={dragHandleFor(task.id, setDragKey)} label="移動主線終端機" /> : null
  const mainTerminal = (
    <TaskTerminal
      taskId={task.id}
      belowToolbar={
        <>
          {pane && master && (
            <button
              type="button"
              onClick={() => onSelectTask?.(master.id)}
              title="切到 master 卡片"
              className="flex w-full shrink-0 items-center gap-1.5 border-b border-border bg-master/5 px-3 py-1 text-left text-xs text-master outline-none transition-colors motion-reduce:transition-none hover:bg-master/10 focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <Network aria-hidden className="size-3 shrink-0" />
              <span className="shrink-0">Master</span>
              <span className="min-w-0 truncate font-medium">{master.title}</span>
            </button>
          )}
          <DecisionBar taskId={task.id} />
          <ResumeSummary task={task} progress={progress ?? null} />
        </>
      }
      cwd={cwd}
      launchCommand={launchCommand}
      launchNonce={launchNonce}
      provisionNotice={provisionNotice}
      readOnly={false}
      onReturnToBacklog={() => onReturnToBacklog(task)}
      onLaunchAgent={() => onLaunchAgent(task)}
      onContinueSession={task.launchedAt != null ? () => onContinueSession(task) : undefined}
      active={active}
      frameless={pane}
      toolbarStart={
        <>
          {grip}
          {isMaster && (
            <span title="Master" className="flex shrink-0 items-center rounded-xs bg-master/15 p-1 text-master">
              <Network aria-label="Master" className="size-3.5" />
            </span>
          )}
          <h1 title={task.title} className="m-0 min-w-0 truncate text-sm font-semibold text-foreground">
            {task.title}
          </h1>
          <TaskId id={task.id} className="shrink-0" />
          <IconButton
            aria-label={
              pathCopy === 'copied'
                ? '已複製 worktree 路徑'
                : pathCopy === 'error'
                  ? '複製 worktree 路徑失敗'
                  : '複製 worktree 路徑'
            }
            title={cwd ?? undefined}
            className="p-1"
            disabled={!cwd}
            onClick={copyPath}
          >
            <CopyFeedbackIcon copied={pathCopy === 'copied'} />
          </IconButton>
        </>
      }
      toolbarEnd={
        <>
        {pane && paneMenu}
        <Button
          size="sm"
          className="h-7 shrink-0 px-2.5 text-xs"
          onClick={() => {
            onComplete(task)
          }}
          title="標記完成後會清理 PTY 與 worktree"
        >
          <Check className="size-3.5" />
          完成
        </Button>
        </>
      }
      actionsMenu={{
        menuItems: (close) => (
          <>
            <button
              type="button"
              role="menuitem"
              disabled={!canFork}
              title={canFork ? '在旁邊開一個從目前對話分岔出來的 Claude session' : forkUnavailableReason}
              onClick={() => {
                close()
                setForkError(null)
                void forkTask(task.id).catch((error) => setForkError(error instanceof Error ? error.message : String(error)))
              }}
              className={cn(MENU_ITEM, 'hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50')}
            >
              <Split className="size-3.5 shrink-0" />
              分岔對話
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect()
                close()
                setTagAnchor({ top: rect.top, right: rect.right })
              }}
              className={cn(MENU_ITEM, 'hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50')}
            >
              <Tag className="size-3.5 shrink-0" />
              標籤…
            </button>
            <HoldButton
              role="menuitem"
              title="按住以刪除任務（清理 worktree）"
              onConfirm={() => {
                close()
                onDelete(task.id)
              }}
              className={cn(MENU_ITEM, 'relative overflow-hidden text-destructive hover:bg-destructive/10 focus-visible:ring-[3px] focus-visible:ring-ring/50')}
            >
              <Trash2 className="size-3.5 shrink-0" />
              按住刪除任務
            </HoldButton>
          </>
        ),
      }}
/>
  )

  // No header: the title is the rail entry, and the actions share one
  // toolbar with the terminal they act on.
  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden text-foreground">
      <main ref={splitAreaRef} className="flex min-h-0 flex-1 overflow-hidden">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          <div
            className="flex min-h-0 flex-1 flex-col"
            onPointerDown={() => setDrawerOpen(false)}
          >
            {tagAnchor && <TagPicker task={task} anchor={tagAnchor} onClose={() => setTagAnchor(null)} />}
            {pane ? (
              <PaneTerminals
                task={task}
                notice={forkError ? `無法分岔：${forkError}` : null}
                main={<PortalSlot container={mainContainer} />}
              />
            ) : (
              <WorkspaceTerminals
                task={task}
                notice={forkError ? `無法分岔：${forkError}` : null}
                main={<PortalSlot container={mainContainer} />}
                dragKey={dragKey}
                onDragKeyChange={setDragKey}
              />
            )}
            {mainContainer && createPortal(mainTerminal, mainContainer)}
          </div>
          {!docked && drawerOpen && (
            <aside
              aria-label={TAB_LABEL[activeTab]}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && !isModalOpen()) setDrawerOpen(false)
              }}
              data-glass=""
              className="absolute bottom-0 right-0 top-10 z-20 flex w-[min(var(--vf-workspace-aside,24rem),calc(100%-2rem))] flex-col border-l border-border bg-glass-strong shadow-xl xl:w-[min(var(--vf-workspace-aside,27rem),calc(100%-2rem))]"
            >
              {inspector}
            </aside>
          )}
        </div>

        {docked && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="調整終端機與側邊面板的寬度"
              tabIndex={0}
              onPointerDown={onSplitterDown}
              onPointerMove={onSplitterMove}
              onPointerUp={onSplitterUp}
              onPointerCancel={onSplitterUp}
              onKeyDown={(event) => {
                if (event.key === 'ArrowLeft') {
                  event.preventDefault()
                  nudgeSplitter(24)
                } else if (event.key === 'ArrowRight') {
                  event.preventDefault()
                  nudgeSplitter(-24)
                }
              }}
              className="flex w-2.5 shrink-0 cursor-col-resize items-center justify-center border-x border-border bg-card outline-none transition-colors motion-reduce:transition-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <span className="h-12 w-0.5 rounded-full bg-input" />
            </div>
            <aside
              ref={asideRef}
              data-workspace-aside=""
              data-glass=""
              className="flex min-h-0 w-[var(--vf-workspace-aside,24rem)] min-w-0 max-w-[calc(100%-23.375rem)] shrink-0 flex-col bg-glass xl:w-[var(--vf-workspace-aside,27rem)]"
            >
              {inspector}
            </aside>
          </>
        )}

        {rail}
      </main>
    </div>
  )
}
