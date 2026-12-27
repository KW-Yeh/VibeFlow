import { JsonStore } from './json-store'
import { getPlatform } from './platform'
import { homedir } from 'os'
import { dirname, join } from 'path'
import { rmSync } from 'fs'
import type { AgentCliId, AgentEffort } from './agents'
import type { TokenUsage } from './progress'
import type { GithubRef } from './github'
import type { JiraRef } from './jira'
import type { JevRoute } from './jev-router'
import { recentProjectsFromBoard, type RecentProject } from './recent-projects'
import type { TagColor } from './tag-colors'
import type { ManualEffort } from './effort'
import type { StatusKey } from './status-keys'
import {
  reconcileWorkspace,
  removeFromWorkspace,
  type LayoutCell,
  type TerminalLayouts,
} from './terminal-layout'
export { moveTaskInColumn } from './board-order'
export type ColumnId = 'backlog' | 'in_progress' | 'done'

/** Every column, in board order. */
export const COLUMN_IDS: readonly ColumnId[] = ['backlog', 'in_progress', 'done']

/**
 * A card stopped by a usage limit, waiting for it to reset. Kept on the card
 * so a restarted host can rebuild the timer.
 */
export interface QuotaWait {
  /** Epoch ms the limit resets; absent = unknown, probe at the heartbeat interval. */
  resetsAt?: number
  /** Epoch ms the limit was seen. */
  since: number
  agent: AgentCliId
  /** What was stopped; only a card's own run waits now. */
  phase: 'run'
  /** Status to restore once the card carries on. */
  statusBefore?: StatusKey
  /** Epoch ms of the next probe the heartbeat will try. */
  nextProbeAt?: number
}

/** The last status written by `task status --set` or a status-tag change. */
export interface TaskStatusNote {
  status: StatusKey
  reason?: string
  at: number
}

export interface Task {
  id: string
  title: string
  /** Optional long-form description / intent for this task. */
  description?: string
  /**
   * Branch the card runs on. Decided at creation, but only created in git when
   * the card first launches — until then it is a name, nothing more.
   */
  branch: string
  /**
   * The user typed `branch` themselves: provisioning must create it verbatim or
   * fail, instead of de-duplicating it like a generated name.
   */
  branchExplicit?: boolean
  /** Absolute path of the project this task belongs to (chosen per task). */
  projectPath?: string
  /** Display name of the project (basename of projectPath). */
  projectName?: string
  /** Absolute path of this task's git worktree. Absent = not provisioned yet (or already completed). */
  worktreePath?: string
  /** Absolute path of the workspace folder housing the worktree (= dirname(worktreePath)). */
  workspacePath?: string
  /** Base branch the worktree is (or will be) created from. */
  baseBranch?: string
  /** Whether the branch is on the remote: adopted from origin, or pushed by approve. */
  pushed?: boolean
  /** Agent CLI used for this task. Absent = 'claude' (pre-field tasks). */
  agentCli?: AgentCliId
  /** Model id. Absent = use the agent CLI's default. */
  model?: string
  /** Jev's effort decision for an auto-effort run. */
  jevRoute?: JevRoute
  /** Reasoning depth. `auto` asks Jev; absent = provider/model default for older cards. */
  effort?: AgentEffort
  /**
   * Whether this card's agent may act without asking for approval. Absent =
   * fall back to `AppSettings.autoMode`, so cards created before the field
   * existed keep the behaviour they were created under.
   */
  autoMode?: boolean
  /** Epoch ms when the card was created. */
  createdAt?: number
  /**
   * Epoch ms when this card's Claude execution was first launched. Used to
   * auto-run at most once when the card enters In Progress; unset = never run.
   */
  launchedAt?: number
  /**
   * Epoch ms when the card's branch and worktree were created — at first start,
   * or at creation for a CLI card written straight into a later column. Unset =
   * the branch is still only a name.
   */
  provisionedAt?: number
  /**
   * Why the last start could not create the card's branch/worktree. The card
   * was sent back to Backlog unstarted; cleared by the next successful start
   * or an edit.
   */
  launchError?: string
  /**
   * Fresh-run discriminator. Set when the user restarts a task so Claude gets
   * a new pinned conversation while app-restart recovery can still find it.
   */
  runId?: string
  /**
   * What the work came to, captured at completion. Absent on cards finished
   * before the field existed and on any card whose branch never diverged from
   * its base — the UI treats both the same way, by showing nothing.
   */
  outcome?: TaskOutcome
  /**
   * Tokens spent by the card's finished runs: folded in when a run is
   * restarted and when the card completes. The live total is this plus the
   * current run (see progress-tracker.ts).
   */
  usage?: TokenUsage
  /** The GitHub Issue or PR this card was converted from. Absent = created by hand. */
  github?: GithubRef
  /** The Jira ticket this card was created from. */
  jira?: JiraRef
  /**
   * `master` = an orchestrator card: no repo, no branch; it runs its agent in a
   * plain folder and puts other cards on the board. Absent = an ordinary card.
   * A master keeps its folder in `worktreePath` so everything that follows a
   * running agent (terminal, transcripts, artifacts) works unchanged, which is
   * why every git operation must ask `isMasterTask` first.
   */
  role?: TaskRole
  /** The master card this card was dispatched by. At most one; never set on a master. */
  masterId?: string
  /** A master that plans every request with the night-prep skill. Absent = off. */
  nightPrep?: boolean
  /** A master's chosen folder. Absent = `<workspacePath>/work`, owned and deleted with the card. */
  workDir?: string
  /**
   * Cards of the same master that must reach Done before this one starts. When
   * the master runs in auto mode the host starts this card once they all have.
   */
  after?: string[]
  /** A master's related projects: folders its agent may read while planning. */
  projects?: string[]
  /**
   * Created with "建立分支" off: `branch` is '' and the card never gets one.
   * A git project still gets an isolated worktree, on a detached HEAD.
   */
  noBranch?: true
  /**
   * A `noBranch` card whose project is not a git repo: it runs in the project
   * folder itself, so `worktreePath === projectPath`. Git must never run there,
   * and nothing VibeFlow tears down may remove or rewrite that folder.
   */
  inPlace?: true
  /** Ids of the board's tags on this card, in the order they were added. Never set on a Done card. */
  tags?: string[]
  /** Set while the card waits for a usage limit to reset. */
  quotaWait?: QuotaWait
  /** The reason that came with the card's current status. */
  statusNote?: TaskStatusNote
  /** Set when a night-shift batch sent the card out; absent = never dispatched. */
  dispatch?: TaskDispatch
  /** The taste verify-and-fix loop on this card (taste-loop); absent = never verified. */
  tasteVerify?: TaskTasteVerify
  /** Progress of the background taste scoring after Done. */
  tasteScoring?: 'queued' | 'running' | 'done' | 'failed'
  /** true = the person turned taste scoring off for this card; absent = on. */
  tasteScoringOff?: boolean
  /** Taste candidates collected from this card. */
  tasteCandidates?: number
}

export type TasteVerifyStatus = 'checking' | 'reviewing' | 'fixing' | 'passed' | 'needs_you' | 'stalled' | 'failed'

export interface TasteVerifyItem {
  /** The taste it cites; null = a new candidate. */
  entryId: string | null
  file?: string
  problem: string
}

export interface TaskTasteVerify {
  status: TasteVerifyStatus
  round: number
  maxRounds: number
  findings: number
  /** The first findings of the latest round, for the decision bar. */
  items?: TasteVerifyItem[]
  error?: string
  /** Set when the person accepted the card as it is from needs_you / stalled / failed. */
  acceptedAt?: number
  updatedAt: number
}

export interface TaskDispatch {
  batchId: string
  /** Epoch ms the card was sent out. */
  at: number
  /** Epoch ms its night-shift brief went out; absent = the next launch sends it. */
  briefedAt?: number
  /** The correction the person wrote when sending a running card out again. */
  redo?: string
}

/** A status label the user can put on any number of cards. Cards refer to it by `id`, so it can be renamed. */
export interface TagDef {
  id: string
  name: string
  color: TagColor
}

/** `master` = an orchestrator that runs without a repo. */
export type TaskRole = 'master'

export function isMasterTask(task: Pick<Task, 'role'>): boolean {
  return task.role === 'master'
}

/**
 * A card with no repo behind it (a master): it runs in a plain
 * folder kept in `worktreePath`, so no git operation, provisioning step or
 * teardown may treat that folder as a worktree. Master-only meaning (prompt,
 * dispatching, messages) still asks `isMasterTask`.
 */
export function isRepolessTask(task: Pick<Task, 'role'>): boolean {
  return task.role === 'master'
}

/**
 * One commit made on a task's branch.
 */
export interface OutcomeCommit {
  /** Abbreviated sha; the branch is gone by the time this is read, so it is a label, not a ref. */
  sha: string
  subject: string
}

/** One file the task's branch changed, relative to its base. */
export interface OutcomeFile {
  path: string
  /** Single-letter git status, as in DiffEntry. */
  status: string
  additions: number
  deletions: number
}

/**
 * What the finished work amounted to, captured from git while the worktree
 * still exists and kept after it is gone.
 *
 * Completing a task deletes its worktree, artifacts and local branch, which
 * until now left a done card with no account of what it changed. Everything
 * here is a by-product of work that had to happen anyway — commits, a diff,
 * a PR — rather than a report the agent has to remember to write, which is
 * why it is present on cards where an agent-written record never was.
 */
export interface TaskOutcome {
  /** Newest first, capped at MAX_OUTCOME_COMMITS. */
  commits: OutcomeCommit[]
  /** Capped at MAX_DIFF_FILES, like the live diff view. */
  files: OutcomeFile[]
  additions: number
  deletions: number
  /** True when `files` was cut at the cap, so the UI can say so. */
  truncated?: boolean
  /** The task's own pull request, when it had one. */
  pr?: OutcomePr
  /** Epoch ms the snapshot was taken. */
  capturedAt: number
}

/**
 * The task's pull request as it stood at completion. Snapshotted rather than
 * fetched on demand: the worktree `gh` needs is deleted with the task, and the
 * card must still read offline. `url` is kept so the UI can point at the live
 * PR, which may have moved on since.
 */
export interface OutcomePr {
  number: number
  /** OPEN | MERGED | CLOSED, verbatim from gh. */
  state: string
  url: string
  title: string
  /** Markdown body; absent when the PR had none. */
  body?: string
}

export type BoardState = Record<ColumnId, Task[]>

import type { AppearanceSettings } from './appearance-settings'
import { reconcileGrid, runningOrder, type WorkspaceGrid } from './workspace-grid'
export {
  BACKGROUND_EXTS,
  DEFAULT_BACKGROUND_VISIBILITY,
  resolveAppearanceSettings,
  type AppearanceSettings,
  type BackgroundExt,
  type ResolvedAppearance,
} from './appearance-settings'

/** Global, board-wide user settings. */
export interface AppSettings {
  /**
   * Default for a new card's `autoMode` — whether its agent may act without
   * asking for approval. Only a card's own value governs a launch; this is
   * what the create dialog starts from.
   */
  autoMode: boolean
  /**
   * Custom system prompt appended when launching Claude for a card. Absent or
   * blank = the agent is launched with no system prompt.
   */
  systemPrompt?: string
  /**
   * Global workstation root: every task's worktree + runtime files live under
   * `<workstationPath>/<projectName>/`. Absent = default to `~/Desktop`.
   */
  workstationPath?: string
  /** Stage notifications. Absent = DEFAULT_NOTIFICATION_SETTINGS. */
  notifications?: NotificationSettings
  jira?: { storyPointsFields?: string[] }
  /** Night shift and report settings. Absent = DEFAULT_AUTONOMOUS_SETTINGS. */
  autonomous?: Partial<AutonomousSettings>
  /** Background image and glass look. Absent = DEFAULT_APPEARANCE. Written only by the appearance:* handlers. */
  appearance?: AppearanceSettings
  /** Launch Claude with its fullscreen renderer. Absent = off. Spec: docs/features/claude-fullscreen/. */
  claudeFullscreen?: boolean
  /** The person chose 「不再提示」 for the tmux suggestion. Absent = not chosen. Spec: docs/features/tmux-prompt-and-update-sudo/. */
  tmuxPromptDismissed?: boolean
  /** Features people opt into before they become the default. Absent = all off. */
  experimental?: ExperimentalSettings
  /** The experimental Agent page. Spec: docs/features/agent-crew/. */
}

export interface ExperimentalSettings {
  /** The workspace shows every running card at once. Spec: docs/features/multi-card-workspace/. */
  multiCardWorkspace?: boolean
  /** Persistent agents in a scene. Spec: docs/features/agent-habitat/. */
  agentHabitat?: boolean
}


export interface AutonomousSettings {
  /** How many non-master In Progress cards may run at once while release is on. */
  concurrency: number
  /** Minutes between usage-limit probes when no reset time is known or a probe failed. */
  heartbeatMinutes: number
  /** Reports kept; older ones are deleted when a new one is written. */
  reportKeep: number
  reportAgent: AgentCliId
  /** Absent = the agent's low-cost default. */
  reportModel?: string
  reportEffort: ManualEffort
}

export const DEFAULT_AUTONOMOUS_SETTINGS: AutonomousSettings = {
  concurrency: 2,
  heartbeatMinutes: 5,
  reportKeep: 10,
  reportAgent: 'claude',
  reportModel: 'haiku',
  reportEffort: 'low',
}

const positiveInt = (v: unknown, fallback: number, max: number): number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= max ? v : fallback

/** Stored autonomous settings over the defaults; junk values fall back. */
export function resolveAutonomousSettings(settings?: Pick<AppSettings, 'autonomous'>): AutonomousSettings {
  const s = (settings?.autonomous ?? {}) as Record<string, unknown>
  const d = DEFAULT_AUTONOMOUS_SETTINGS
  const efforts: ManualEffort[] = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']
  return {
    concurrency: positiveInt(s.concurrency, d.concurrency, 20),
    heartbeatMinutes: positiveInt(s.heartbeatMinutes, d.heartbeatMinutes, 24 * 60),
    reportKeep: positiveInt(s.reportKeep, d.reportKeep, 1000),
    reportAgent: s.reportAgent === 'codex' ? 'codex' : 'claude',
    reportModel: typeof s.reportModel === 'string' && s.reportModel.trim()
      ? s.reportModel.trim()
      : s.reportAgent === 'codex' ? undefined : d.reportModel,
    reportEffort: efforts.includes(s.reportEffort as ManualEffort) ? (s.reportEffort as ManualEffort) : d.reportEffort,
  }
}

/** Which progress milestones are announced, and how (task-progress spec). */
export interface NotificationSettings {
  /** Master switch: off = nothing is announced, progress still updates. */
  enabled: boolean
  /** One todo item finished. Off by default — it gets noisy. */
  stepCompleted: boolean
  /** Every todo item finished. */
  allCompleted: boolean
  /** The agent stopped: end of its turn, or asking for a permission. */
  waitingInput: boolean
  /** Also raise a system notification from the browser (Web UI only). */
  desktop: boolean
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: true,
  stepCompleted: false,
  allCompleted: true,
  waitingInput: true,
  desktop: false,
}

/** The effective notification settings: stored booleans over the defaults. */
export function resolveNotificationSettings(settings?: Pick<AppSettings, 'notifications'>): NotificationSettings {
  const stored = (settings?.notifications ?? {}) as Partial<Record<keyof NotificationSettings, unknown>>
  const out = { ...DEFAULT_NOTIFICATION_SETTINGS }
  for (const key of Object.keys(out) as (keyof NotificationSettings)[]) {
    if (typeof stored[key] === 'boolean') out[key] = stored[key] as boolean
  }
  return out
}

/**
 * Resolve the effective workstation root: the user's configured path, else the
 * default `~/Desktop`. Every task's per-project workspace folder is built from
 * this (see workspace.ts projectWorkstationPath).
 */
export function resolveWorkstationPath(settings?: AppSettings): string {
  const p = settings?.workstationPath?.trim()
  return p && p.length > 0 ? p : join(homedir(), 'Desktop')
}

export interface VibeFlowState {
  /** Schema version, bumped on breaking persisted-shape changes for migrations. */
  version: number
  /** Absolute path of the local project the board operates on. */
  projectPath: string | null
  /** Kanban columns and their tasks. */
  board: BoardState
  /** Global user settings. */
  settings: AppSettings
  /** Project folders offered by the new-task picker, most recent first. */
  recentProjects?: RecentProject[]
  /** The 終端機 page's shells, in grid order. They outlive a page reload and are shared by every frontend. */
  terminals?: StandaloneTerminalEntry[]
  /** Where each terminal sits on the 終端機 page and in each card's workspace. */
  terminalLayouts?: TerminalLayouts
  /** The multi-card workspace's card order and group presets. Kept apart from terminalLayouts. */
  workspaceGrid?: WorkspaceGrid
  /** Every tag the user has made, offered to every card. */
  tags?: TagDef[]
  /** The release switch. */
  release?: ReleaseState
  /** Release batches, oldest first. */
  batches?: ReleaseBatch[]
  /** Batch reports, newest first. The report text lives in `<storeDir>/reports/<id>.md`. */
  reports?: ReportEntry[]
}

export interface ReleaseState {
  enabled: boolean
  /** The open batch while the switch is on. */
  batchId?: string
}

/** One status change of a card in a batch. */
export interface StatusEvent {
  at: number
  taskId: string
  /** null = the status tag was removed. */
  status: StatusKey | null
  reason?: string
  /** Who wrote it: the CLI/agent, the user's tag edit, or VibeFlow itself. */
  source: 'cli' | 'user' | 'host'
}

/** The cards one switch-on released, and what happened to them. */
export interface ReleaseBatch {
  id: string
  startedAt: number
  endedAt?: number
  /** Released cards in release order. */
  taskIds: string[]
  /** Title of each released card when it was released, so the report outlives the card. */
  titles?: Record<string, string>
  events: StatusEvent[]
  /** 準備開工 cards still waiting when the batch closed (e.g. on an unfinished dependency). */
  skipped?: string[]
}

export interface ReportEntry {
  id: string
  batchId: string
  createdAt: number
  /** complete = has the agent's narrative; pending = table only, narrative still to be written. */
  status: 'complete' | 'pending'
  title: string
  /** Epoch ms after which a pending report's narrative may be tried again. */
  retryAt?: number
}

/** One shell on the 終端機 page. Its cwd is resolved again from `taskId` or `projectPath` at every start. */
export interface StandaloneTerminalEntry {
  /** `terminal_<uuid>`, also its session key. */
  sessionKey: string
  title: string
  /** Absent = no project: the shell opens in the home directory, like a default terminal. */
  projectPath?: string
  taskId?: string
  /** Set on a fork of the card's conversation: the Claude session id the fork was started with. */
  forkSessionId?: string
}

const DEFAULT_BOARD: BoardState = {
  backlog: [],
  in_progress: [],
  done: [],
}

/**
 * A board read from disk with exactly the current columns. A v5 binary still
 * writes an `inventory` column; it is dropped here, and `migrateStore` moves
 * any cards in it back to 待辦 first.
 */
export function normalizeBoard(board: Partial<BoardState> | undefined): BoardState {
  const b = board ?? {}
  return {
    backlog: b.backlog ?? [],
    in_progress: b.in_progress ?? [],
    done: b.done ?? [],
  }
}

/** Status tags of the removed 盤點 column. Literal ids: status-tags.ts imports this module. */
const RETIRED_STATUS_TAGS = ['status:inventorying', 'status:needs_answer']

/** What a v5 card kept about its inventory; only the person's own words are carried over. */
interface LegacyInventory {
  context?: string
}

function withoutRetiredStatus(task: Task): Task {
  const tags = task.tags?.filter((id) => !RETIRED_STATUS_TAGS.includes(id))
  const next: Task = { ...task, ...(tags ? { tags } : {}) }
  if (next.statusNote && RETIRED_STATUS_TAGS.includes(`status:${next.statusNote.status}`)) delete next.statusNote
  return next
}

/**
 * A card of the old 盤點 column, as a 待辦 card. Its worktree and branch stay;
 * 準備開工 stays so it can go out tonight; a wait on the inventory pass's
 * limit goes with the pass; context the person added joins the description.
 */
function fromInventoryColumn(task: Task & { inventory?: LegacyInventory }): Task {
  const next = withoutRetiredStatus(task)
  if (next.quotaWait) {
    delete next.quotaWait
    next.tags = next.tags?.filter((id) => id !== 'status:quota_wait')
    if (next.statusNote?.status === 'quota_wait') delete next.statusNote
  }
  const context = task.inventory?.context?.trim()
  if (context) next.description = [next.description?.trim(), `## 盤點時的補充\n\n${context}`].filter(Boolean).join('\n\n')
  return next
}

/** What the Agent page, its stage pipeline and its skins left in a store (agent-canvas D16). */
const RETIRED_TASK_FIELDS = ['agentId', 'pipeline', 'retro', 'skinName'] as const
export const RETIRED_AGENT_FLOW_NOTE = '原本的 Agent 流程已移除。'
const RETIRED_STORE_DIRS = ['agents', 'skins', 'skin-cards', 'pipeline']

interface StateWithAgentCrew extends VibeFlowState {
  agents?: unknown
  agentCrewNotice?: unknown
}
type TaskWithAgentCrew = Omit<Task, 'role'> & { role?: string } & Partial<Record<(typeof RETIRED_TASK_FIELDS)[number], unknown>>

/**
 * v7: the Agent page is gone (agent-canvas D16). Members, pipelines, retros and
 * skins are dropped; a card a member or a pipeline was running stays as an
 * ordinary card with a line saying so, and skin cards leave the board. Keyed on
 * the fields, so a store an older binary rewrote is cleaned again; the folders
 * those features kept beside the store go with them.
 */
function retireAgentCrew(store: JsonStore<VibeFlowState>): void {
  const raw = store as JsonStore<StateWithAgentCrew>
  const settings = store.get('settings') as (AppSettings & { agentCrew?: unknown }) | undefined
  const board = normalizeBoard(store.get('board'))
  const terminals: Array<StandaloneTerminalEntry & { memberId?: unknown }> = store.get('terminals') ?? []
  const leftover = terminals.some((t) => 'memberId' in t) || raw.has('agents') || raw.has('agentCrewNotice') || Boolean(settings && 'agentCrew' in settings)
    || COLUMN_IDS.some((col) => board[col].some((t: TaskWithAgentCrew) => t.role === 'skin' || RETIRED_TASK_FIELDS.some((f) => f in t)))
  if (!leftover) return
  for (const col of COLUMN_IDS) {
    const cards: TaskWithAgentCrew[] = board[col]
    board[col] = cards.filter((t) => t.role !== 'skin').map((t) => {
      if (!RETIRED_TASK_FIELDS.some((f) => f in t)) return t as Task
      const ran = col === 'in_progress' && Boolean(t.agentId || t.pipeline)
      const { agentId: _a, pipeline: _p, retro: _r, skinName: _s, role, ...rest } = t
      return {
        ...rest,
        ...(role === 'master' ? { role } : {}),
        ...(ran ? { description: [t.description?.trim(), RETIRED_AGENT_FLOW_NOTE].filter(Boolean).join('\n\n') } : {}),
      } as Task
    })
  }
  writeBoard(store, board)
  store.set('terminals', terminals.filter((t) => !('memberId' in t)))
  raw.delete('agents')
  raw.delete('agentCrewNotice')
  if (settings && 'agentCrew' in settings) {
    const { agentCrew: _gone, ...rest } = settings
    store.set('settings', rest)
  }
  for (const dir of RETIRED_STORE_DIRS) {
    try {
      rmSync(join(dirname(store.path), dir), { recursive: true, force: true })
    } catch (error) {
      console.warn(`[vibeflow] could not remove ${dir}: ${(error as Error).message}`)
    }
  }
}

function retireInventory(store: JsonStore<VibeFlowState>): void {
  const raw = store.get('board') as (Partial<BoardState> & { inventory?: unknown }) | undefined
  if (raw && 'inventory' in raw) {
    const moved = Array.isArray(raw.inventory) ? (raw.inventory as Task[]).map(fromInventoryColumn) : []
    const board = normalizeBoard(raw)
    for (const col of COLUMN_IDS) board[col] = board[col].map(withoutRetiredStatus)
    board.backlog = [...moved, ...board.backlog]
    store.set('board', board)
  }
  const tags = store.get('tags') ?? []
  if (tags.some((t) => RETIRED_STATUS_TAGS.includes(t.id))) store.set('tags', tags.filter((t) => !RETIRED_STATUS_TAGS.includes(t.id)))
}

const DEFAULT_SETTINGS: AppSettings = {
  autoMode: true,
}

/**
 * Current persisted-state schema version. Bumped when a migration must run on
 * existing stores (see `migrateStore`). v3 introduced workspaces; v4 the
 * recent-projects list; v5 the inventory column, release batches and reports;
 * v6 removed the inventory column again (night shift); v7 removed the Agent page.
 */
export const STATE_VERSION = 7

const defaults: VibeFlowState = {
  version: STATE_VERSION,
  projectPath: null,
  board: DEFAULT_BOARD,
  settings: DEFAULT_SETTINGS,
}

let _store: JsonStore<VibeFlowState> | null = null
let _storeDir: string | null = null

/**
 * Lazily construct the store on first use. This must happen AFTER the host has
 * registered its PlatformServices and finalized `userData` (main.ts redirects
 * it in dev) — constructing at import time would bind the wrong directory.
 * A host never changes its data directory; a test that calls `setPlatform`
 * again gets a store for the new directory instead of the old one.
 */
export function getStore(): JsonStore<VibeFlowState> {
  const dir = getPlatform().userDataDir()
  if (!_store || _storeDir !== dir) {
    _store = new JsonStore<VibeFlowState>({ name: 'vibeflow-state', defaults })
    _storeDir = dir
    migrateStore(_store)
  }
  return _store
}

/**
 * Run one-off, version-gated migrations against an already-constructed store.
 * Stores written before the roles feature was removed keep their `roles` key
 * and per-task `roleId`; both are simply no longer read, so the user's own
 * data is never destroyed by an upgrade.
 */
function migrateStore(store: JsonStore<VibeFlowState>): void {
  const persistedVersion = store.get('version') ?? 1
  // Keyed on the field, not the version: a binary without the field can
  // rewrite a v4 store and drop it.
  if (!store.has('recentProjects')) {
    store.set('recentProjects', recentProjectsFromBoard(store.get('board')))
  }
  if (!store.has('terminals')) store.set('terminals', [])
  const layouts = store.get('terminalLayouts') as (TerminalLayouts & { page?: unknown }) | undefined
  if (!layouts) store.set('terminalLayouts', { workspace: {} })
  else if ('page' in layouts) store.set('terminalLayouts', { workspace: layouts.workspace ?? {} })
  if (!store.has('tags')) store.set('tags', [])
  retireInventory(store)
  retireAgentCrew(store)
  syncWorkspaceGrid(store)
  if (!store.has('release')) store.set('release', { enabled: false })
  if (!store.has('batches')) store.set('batches', [])
  if (!store.has('reports')) store.set('reports', [])
  // Earlier builds kept provider API keys here in plaintext. Model lists now
  // come from the agent CLIs, so nothing reads them and they must not linger.
  const settings = store.get('settings') as (AppSettings & { agentConnections?: unknown }) | undefined
  if (settings && 'agentConnections' in settings) {
    const { agentConnections: _dropped, ...rest } = settings
    store.set('settings', rest)
  }
  if (persistedVersion < STATE_VERSION) {
    store.set('version', STATE_VERSION)
  }
}

const stateRevisions = new WeakMap<object, string>()

/** The store revision a `getState()` result was read from; undefined for any other object. */
export function stateRevision(state: unknown): string | undefined {
  return state && typeof state === 'object' ? stateRevisions.get(state) : undefined
}

export function getState(): VibeFlowState {
  const store = getStore()
  const revision = store.revision
  const state: VibeFlowState = {
    version: store.get('version'),
    projectPath: store.get('projectPath'),
    board: normalizeBoard(store.get('board')),
    // `settings` may be absent in state persisted before this field existed;
    // fall back to defaults so the renderer always receives a value.
    settings: store.get('settings') ?? DEFAULT_SETTINGS,
    terminals: store.get('terminals') ?? [],
    terminalLayouts: getTerminalLayouts(),
    workspaceGrid: getWorkspaceGrid(),
    tags: store.get('tags') ?? [],
    release: store.get('release') ?? { enabled: false },
    batches: store.get('batches') ?? [],
    reports: store.get('reports') ?? [],
  }
  stateRevisions.set(state, revision)
  return state
}

export function listTerminals(): StandaloneTerminalEntry[] {
  return getStore().get('terminals') ?? []
}

/** Replace the entry with the same key in place, or append a new one. */
export function saveTerminal(entry: StandaloneTerminalEntry): void {
  const current = listTerminals()
  const index = current.findIndex((t) => t.sessionKey === entry.sessionKey)
  getStore().set('terminals', index === -1
    ? [...current, entry]
    : current.map((t, i) => (i === index ? entry : t)))
}

export function removeTerminals(sessionKeys: Iterable<string>): void {
  const removing = new Set(sessionKeys)
  const current = listTerminals()
  if (current.some((t) => removing.has(t.sessionKey))) {
    getStore().set('terminals', current.filter((t) => !removing.has(t.sessionKey)))
  }
  const layouts = storedLayouts()
  const workspace: Record<string, LayoutCell[]> = {}
  for (const [taskId, cells] of Object.entries(layouts.workspace)) {
    let next = cells
    for (const key of removing) next = removeFromWorkspace(next, taskId, key)
    workspace[taskId] = next
  }
  writeLayouts({ workspace })
}

export function forkTerminals(taskId: string): StandaloneTerminalEntry[] {
  return listTerminals().filter((t) => t.taskId === taskId && t.forkSessionId)
}

function storedLayouts(): TerminalLayouts {
  const stored = getStore().get('terminalLayouts')
  return { workspace: stored?.workspace ?? {} }
}

function writeLayouts(next: TerminalLayouts): void {
  const current = getStore().get('terminalLayouts')
  if (JSON.stringify(current) !== JSON.stringify(next)) getStore().set('terminalLayouts', next)
}

/** Layouts matched to the terminals that exist, whatever an older binary left behind. */
export function getTerminalLayouts(): TerminalLayouts {
  const stored = storedLayouts()
  const workspace: Record<string, LayoutCell[]> = {}
  for (const [taskId, cells] of Object.entries(stored.workspace)) {
    workspace[taskId] = reconcileWorkspace(cells, taskId, forkTerminals(taskId).map((t) => t.sessionKey))
  }
  return { workspace }
}

/** Null forgets the card's workspace layout (the card is gone). */
export function setWorkspaceLayout(taskId: string, cells: LayoutCell[] | null): void {
  const layouts = storedLayouts()
  const workspace = { ...layouts.workspace }
  if (cells) workspace[taskId] = cells
  else delete workspace[taskId]
  writeLayouts({ ...layouts, workspace })
}

export function getSettings(): AppSettings {
  return getStore().get('settings') ?? DEFAULT_SETTINGS
}

/** Shallow-merge a patch into settings and persist; returns the merged value. */
export function setSettings(patch: Partial<AppSettings>): AppSettings {
  const next = { ...getSettings(), ...patch }
  // Partial notification patches merge into what is stored; junk is dropped.
  if (patch.notifications !== undefined) {
    next.notifications = resolveNotificationSettings({
      notifications: { ...resolveNotificationSettings(getSettings()), ...(patch.notifications ?? {}) },
    })
  }
  if (patch.experimental !== undefined) {
    next.experimental = { ...getSettings().experimental, ...(patch.experimental ?? {}) }
  }
  if (patch.autonomous !== undefined) {
    next.autonomous = resolveAutonomousSettings({
      autonomous: { ...resolveAutonomousSettings(getSettings()), ...(patch.autonomous ?? {}) },
    })
  }
  // A blank custom system prompt means "no custom prompt" — drop the key
  // instead of persisting an empty string.
  if (typeof next.systemPrompt === 'string' && next.systemPrompt.trim() === '') {
    delete next.systemPrompt
  }
  getStore().set('settings', next)
  return next
}

/**
 * Tags say what a card is waiting on, which a finished card no longer is: a
 * card loses its tags on reaching Done, whichever path took it there. Every
 * board write goes through here so no path can skip that.
 */
export function writeBoard(store: JsonStore<VibeFlowState>, board: BoardState): void {
  store.set('board', {
    ...normalizeBoard(board),
    done: board.done.map((t) => {
      if (!t.tags) return t
      const { tags: _cleared, ...rest } = t
      return rest
    }),
  })
  syncWorkspaceGrid(store)
}

export function setBoard(board: BoardState): void {
  writeBoard(getStore(), board)
}

function reconciledGrid(store: JsonStore<VibeFlowState>): WorkspaceGrid {
  const running = normalizeBoard(store.get('board')).in_progress
  return reconcileGrid(store.get('workspaceGrid'), runningOrder(running))
}

/** Matched to the running cards; written back so a card that joins keeps its place at the end. */
function syncWorkspaceGrid(store: JsonStore<VibeFlowState>): void {
  const next = reconciledGrid(store)
  if (JSON.stringify(store.get('workspaceGrid')) !== JSON.stringify(next)) store.set('workspaceGrid', next)
}

export function getWorkspaceGrid(): WorkspaceGrid {
  return reconciledGrid(getStore())
}

export function setWorkspaceGrid(grid: WorkspaceGrid): void {
  const store = getStore()
  store.set('workspaceGrid', grid)
  syncWorkspaceGrid(store)
}


export function setProjectPath(projectPath: string | null): void {
  getStore().set('projectPath', projectPath)
}

export function getProjectPath(): string | null {
  return getStore().get('projectPath')
}

/** Add a task to the backlog column and persist. */
export function addTask(task: Task): void {
  const board = normalizeBoard(getStore().get('board'))
  board.backlog = [task, ...board.backlog]
  writeBoard(getStore(), board)
}

/** Find a task by id across all columns. */
export function findTask(taskId: string): Task | null {
  const board = normalizeBoard(getStore().get('board'))
  for (const column of Object.values(board)) {
    const found = column.find((t) => t.id === taskId)
    if (found) return found
  }
  return null
}

/** Shallow-merge a patch into a task (by id) across all columns, and persist. */
export function updateTask(taskId: string, patch: Partial<Task>): void {
  const board = normalizeBoard(getStore().get('board'))
  ;(Object.keys(board) as ColumnId[]).forEach((col) => {
    board[col] = board[col].map((t) =>
      t.id === taskId ? { ...t, ...patch } : t
    )
  })
  writeBoard(getStore(), board)
}

function withoutRef(task: Task, removedId: string): Task {
  let next = task
  if (next.masterId === removedId) next = { ...next, masterId: undefined, after: undefined }
  if (next.after?.includes(removedId)) {
    const after = next.after.filter((id) => id !== removedId)
    next = { ...next, after: after.length ? after : undefined }
  }
  return next
}

/** Remove a task by id from whichever column holds it, and persist. */
export function removeTask(taskId: string): void {
  const board = normalizeBoard(getStore().get('board'))
  ;(Object.keys(board) as ColumnId[]).forEach((col) => {
    board[col] = board[col]
      .filter((t) => t.id !== taskId)
      // A dispatched card outlives its master; it just stops belonging to one,
      // and a card that waited on the removed one no longer does.
      .map((t) => withoutRef(t, taskId))
  })
  writeBoard(getStore(), board)
}

/**
 * Create a store instance pointing at an explicit directory. Used by the CLI
 * to target a profile's store directory without a registered platform.
 */
export function getStoreAtPath(cwd: string): JsonStore<VibeFlowState> {
  const store = new JsonStore<VibeFlowState>({ name: 'vibeflow-state', defaults, cwd })
  migrateStore(store)
  return store
}

/** Absolute path of the backing JSON file for the app's store. */
export function getStorePath(): string {
  return getStore().path
}
