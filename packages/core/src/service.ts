import fs from 'fs'
import { existingTerminalFiles, readTerminalFile } from './terminal-files'
import os from 'os'
import path from 'path'
import { randomUUID } from 'crypto'
import {
  findTask,
  getSettings,
  getState,
  stateRevision,
  getStore,
  getStorePath,
  isMasterTask,
  isRepolessTask,
  COLUMN_IDS,
  listTerminals,
  forkTerminals,
  getTerminalLayouts,
  setWorkspaceLayout,
  removeTask,
  removeTerminals,
  resolveNotificationSettings,
  resolveWorkstationPath,
  setBoard,
  saveTerminal,
  setSettings,
  updateTask,
  type AppSettings,
  type BoardState,
  type ColumnId,
  type Task,
  type TaskOutcome,
  type VibeFlowState,
} from './store'
import { WORKSPACE_LIMIT, layoutProblem, placeInWorkspace, type LayoutCell } from './terminal-layout'
import { projectWorkstationPath, taskAttachmentStagingPath } from './workspace'
import { AGENT_EFFORTS, detectAgents, type AgentCliId, type AgentEffort } from './agents'
import { createModelCatalog, type ModelCatalog } from './agent-models'
import { createJevRouter, type JevRouter } from './jev-router'
import { jevKeyStatus, readJevApiKey, removeJevApiKey, saveJevApiKey } from './jev-credentials'
import { clampEffort, type ManualEffort } from './effort'
import {
  cancelGitHubCliLogin,
  getGitHubCliAuthStatus,
  logoutGitHubCli,
  startGitHubCliLogin,
  type GitHubCliAuthStatus,
} from './github-auth'
import { createGithubService, defaultGhRunner, isGithubRef, parseGithubRepo, type GhRunner, type GithubRef, type PrSource } from './github'
import { createJiraService, DEFAULT_POINT_FIELDS, isJiraRef, type JiraRef } from './jira'
import { cancelJiraLogin, getJiraAuthStatus, inputJiraLogin, logoutJira, startJiraLogin, type AcliRunner, type JiraAuthStatus } from './jira-auth'
import {
  captureTaskOutcome,
  checkedOutBranch,
  collectWorkingEntries,
  readUnsavedWork,
  commitAndPush,
  deleteBranch,
  deleteBranchCreatedSince,
  fallbackBranchName,
  generateCommitMessage,
  getGitInfo,
  getGithubCompareUrl,
  getPrStatus,
  getWorktreeDiff,
  getWorktreeDiffEntries,
  getWorktreeDiffFile,
  assertBranchAvailable,
  initRepository,
  npmInstallsFor,
  provisionExistingBranch,
  provisionWorktree,
  taskStartPoint,
  removeWorktree,
  resetWorktreeToBase,
  runGit,
  syncBaseBranch,
  type PrStatus,
} from './git'
import {
  WORKING_CHANGES,
  getBranchCommits,
  getCommitEntries,
  getCommitFile,
  getDoneCommitDiff,
  getDoneCommitFile,
  getRangeDiff,
  getRangeFile,
  isCommitSha,
  type RangeInput,
} from './commit-diff'
import { assertMasterRef, createTaskFromInput, moveTaskFromInput, provisionTaskWorktree, resolveProjects } from './tasks'
import { createTag, deleteTag, updateTag } from './tags'
import { ensureStatusTags, setTaskStatus, setTaskTagsWithStatus } from './status-tags'
import { generateBranchName, type TitleTranslator } from './branch-name'
import { listRecentProjects, recordRecentProject } from './recent-projects'
import { boardCliLaunchInfo } from './board-cli'
import { decisionsKey, deleteDecisions } from './decisions'
import { agentArtifactsPath, deleteArtifacts, ensureTaskArtifactDirs, listArtifacts, readArtifact } from './artifacts'
import { resetSubAgents, unwatchAllSubAgents, unwatchSubAgents, watchSubAgents } from './subagents'
import { cancelAllChatSends, cancelChatSend, startChatSend } from './chat-session'
import { clearConversation, clearMessages, loadConversation } from './chat-store'
import { writeAttachments, writeAttachmentsTo, type AttachmentInput } from './attachments'
import {
  createEntry as createLibraryEntry,
  deleteEntry as deleteLibraryEntry,
  importEntry as importLibraryEntry,
  libraryLaunchInfo,
  libraryPaths,
  libraryRoot,
  listLibrary,
  withUserShadows,
  readEntryContent as readLibraryEntry,
  setEntryDescription as setLibraryEntryDescription,
  setEntryEnabled as setLibraryEntryEnabled,
  updateEntry as updateLibraryEntry,
  type LibraryKind,
} from './library'
import { builtinSkillsDir, removedBuiltinSkills, restoreBuiltinSkill } from './library-builtins'
import { buildAgentCommand, executorSessionId, nightShiftBrief, taskAgent, taskModel, type MasterContext } from './launch'
import { dispatchable, releaseCandidates, waitingOnDependencies } from './release'
import { columnLabel } from './column-labels'
import { createReporter, isReportId, readReport } from './report'
import { claudeProjectDir, createProgressTracker, hookEventsDir, type ProgressTarget } from './progress-tracker'
import { MAX_REPLY_CHARS, buildContinuationPrompt, readLastClaudeReply, type ContinuationFacts } from './continuation'
import { createMailbox, frameMessage, isBlocked, type Unready } from './mailbox'
import { createConversationReader } from './remote/conversation'
import type { GatewayPort } from './remote/gateway'
import type { RemoteTurn } from './remote/protocol'
import type { SessionScreen } from './session-backend'
import { createTasteService } from './taste-service'
import { claudeSettingsFile, createCloudPicker, findCloudPr, openCloudSession, readClaudeDefault, tellCloudSession } from './cloud-session'
import { createCanvasEngine, CanvasError, type DecideAction, type PlanAction } from './canvas-engine'
import { mutateCanvas, readCanvas, readText, researchDir, taskDir } from './canvas-store'
import { ADJUST_EFFECTS, type AdjustEffect } from './canvas-adjust'
import { extractCriteria, isCanvasKey, MAX_SIGNALS, NO_REMOTE, parseCanvasKey, parseCloudChoice, parseCloudEnvironment, parseNodes, parseProposalInput, sameCloud, PLAN_GATES, RESEARCH_KINDS, RESEARCH_ROUTES, validateTemplate, type CanvasTask, type CloudEnvironment, type TaskProposal, type PlanGate, type PlanSchedule, type ResearchKind, type ResearchRoute } from './canvas'
import { buildLaunchCommand, type LaunchSpec } from './launch'
import { factoryOrder, factoryResult, type FactoryOrder } from './factory-orders'
import { isHabitatKey } from './habitat'
import { createHabitat } from './habitat-service'
import { OPTIONAL_ROLES, parseRoles, ROLE_IDS, type RoleId } from './canvas-roles'
import { roleDocs, roleText } from './roles'
import { BUILTIN } from './habitat-builtin-assets'
import { runPreflight } from './canvas-preflight'
import { cancelAllInstalls, cancelInstall, installDependencies, type InstallResult } from './worktree-deps'
import { shiftOpen } from './canvas-night'
import { createKeepAwake } from './keep-awake'
import { builtinPrScripts, createPrWatcher } from './pr-watcher'
import { headlessArgs, readHeadlessOutput, readTurns } from './headless-answer'
import type { CatchMoment, TasteLayer } from './taste/types'
import { inboxDir, inboxReady, pendingMessages, prepareInbox } from './inbox'
import { createNotifier } from './notifier'
import { readyDependents } from './dependencies'
import type { Activity, ProgressNotification, TaskProgress, TokenUsage } from './progress'
import { EventBus } from './events'
import type { SessionBackend, StartResult } from './session-backend'
import { getPlatform } from './platform'
import type { PickFolderResult } from './folder-dialog'
import { createHeartbeat, type HeartbeatClock, type ResumeResult } from './heartbeat'
import { runAgentPrint } from './agent-print'
import { probeAgent } from './quota-probe'
import { readPlanUsage } from './plan-usage'
import { createCodexUsageReader } from './codex-usage'
import { taskStatus, type StatusKey } from './status-keys'
import { resolveAppearanceSettings, resolveAutonomousSettings, type QuotaWait } from './store'
import { removeBackground, writeBackground } from './appearance'

/** What a terminal start asks for. Core turns it into a command. */
export interface LaunchIntent {
  /** Resume the task's pinned conversation instead of starting it over. */
  resume?: boolean
  /** False starts the agent with settings only, without the card text. */
  includeTaskPrompt?: boolean
}

export interface PtyStartPayload {
  taskId: string
  /** `<taskId>` or `<taskId>:<tab>`. Absent = the task id. */
  sessionKey?: string
  /** Absent = an interactive shell. */
  launch?: LaunchIntent
  /** Clear buffered output when replacing the current interactive shell. */
  fresh?: boolean
  cols?: number
  rows?: number
}

export interface StandaloneTerminalPayload {
  sessionKey: string
  /** A card resolves its own project root; otherwise the user selected a folder, or neither for the home directory. */
  taskId?: string
  projectPath?: string
  /** Pane title; absent keeps the saved one, or names it after the folder. */
  title?: string
  cols?: number
  rows?: number
}

export interface CreateTaskPayload {
  title: string
  description?: string
  /** Required unless `role` is master. */
  projectPath?: string
  baseBranch?: string | null
  role?: 'master'
  /** A master's own folder; absent = one VibeFlow owns. */
  workDir?: string
  /** Master only: plan every request with night-prep. */
  nightPrep?: boolean
  /** Dispatch the new card under this master. */
  masterId?: string
  /** Cards of the same master this one waits on. */
  after?: string[]
  /** A master's related projects. */
  projects?: string[]
  /** User-chosen branch name; blank/absent = derive one from the card. */
  branch?: string
  mode?: 'existing' | 'new'
  /** false = no branch (see CreateTaskInput.createBranch). Absent = true. */
  createBranch?: boolean
  agentCli?: AgentCliId
  model?: string
  effort?: AgentEffort
  autoMode?: boolean
  tasteScoringOff?: boolean
  attachments?: AttachmentInput[]
  github?: GithubRef
  jira?: JiraRef
}

export interface UpdateTaskPayload {
  taskId: string
  title: string
  description?: string
  agentCli?: AgentCliId
  model?: string
  effort?: AgentEffort
  autoMode?: boolean
  projectPath?: string
  baseBranch?: string | null
  /** New branch name; blank/absent keeps the current one. */
  branch?: string
  /** Master to belong to; null leaves its master; absent keeps it. */
  masterId?: string | null
  /** A master's related projects; absent keeps them, [] clears them. */
  projects?: string[]
  /** Master only; absent keeps it. */
  nightPrep?: boolean
}

/** One card as a master (or the CLI) sees it: where it is and how it is doing. */
export interface TaskSummary {
  id: string
  title: string
  column: ColumnId
  role?: Task['role']
  masterId?: string
  /** Cards of the same master it waits on. */
  after?: string[]
  /** A master's related projects. */
  projects?: string[]
  projectName?: string
  branch?: string
  /** Model and effort the card runs on: its own, or Jev's choice for the current run. Absent = CLI default. */
  model?: string
  effort?: ManualEffort
  /** Its agent session is alive right now. */
  running: boolean
  launchedAt?: number
  launchError?: string
  todos?: { done: number; total: number; current?: string }
  activity?: Activity
  /** Messages still waiting in its inbox for the agent to read. Absent = none. */
  inbox?: number
  pr?: { number: number; url: string; state: string }
  /** Names of the card's tags. Absent = none. */
  tags?: string[]
  /** The card's reserved status and the reason that came with it. */
  status?: StatusKey
  statusReason?: string
  /** Epoch ms a usage limit resets, while the card waits on one. */
  quotaResetsAt?: number
  outcome?: { commits: number; files: number; additions: number; deletions: number }
}

export interface ChatSendPayload {
  taskId: string
  text: string
  attachments?: AttachmentInput[]
  sessionId: string
  resume: boolean
  systemPrompt: string
  agentCli?: AgentCliId
  model: string
}

/** Refused before a handler runs: the frontend sent something core will not act on. */
export class InvalidRequestError extends Error {
  readonly code = 'INVALID_REQUEST'
}

const STANDALONE_KEY = /^terminal_[0-9a-f-]{36}$/

const MAX_MESSAGE_LENGTH = 20_000

/** Why a person's reply is refused rather than left waiting: they would take it as sent. */
const REPLY_REFUSED: Record<Unready, string> = {
  dialog: 'agent 正在等你選擇或允許，請到終端機處理',
  working: 'agent 已經繼續執行，這則回覆沒有送出',
  draft: '終端機的輸入框還有沒送出的文字，先送出或清掉再回覆',
  elsewhere: '這個 session 正在別的終端機打開，請在那裡回覆',
}
const NIGHT_CLOCK_MS = 15_000
const MAX_CANVAS_ATTACHMENTS = 10
const MAX_CANVAS_ATTACHMENT_BYTES = 10 * 1024 * 1024

function coded(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

function invalid(message: string): never {
  throw new InvalidRequestError(message)
}

/** A commit of the card's branch, or the uncommitted changes — never a ref name or range. */
function commitRef(value: unknown): string {
  if (value === WORKING_CHANGES || isCommitSha(value)) return value
  invalid('ref must be a commit sha or "working"')
}

/** A sha the done card recorded in its outcome; nothing else of the project is readable this way. */
function outcomeCommit(task: Task, value: unknown): string {
  if (isRepolessTask(task)) invalid('a card without a repo has no commits')
  if (!isCommitSha(value) || !task.outcome?.commits.some((c) => c.sha === value)) {
    invalid('sha is not one of this card\'s commits')
  }
  return value
}

function str(value: unknown, name: string): string {
  if (typeof value !== 'string') invalid(`${name} must be a string`)
  return value
}

function strList(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) invalid(`${name} must be a list of strings`)
  return value
}

function obj<T>(value: unknown, name: string): T {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(`${name} must be an object`)
  return value as T
}

/** A PR lookup that takes longer than this is stopped and reported as unknown instead of holding the new session back. */
const PR_LOOKUP_MS = 5_000
const lookUpPr = (worktreePath: string): Promise<PrStatus | null> => getPrStatus(worktreePath, PR_LOOKUP_MS)

const LIBRARY_KINDS = ['skill', 'prompt', 'script']
const AGENT_IDS = ['claude', 'codex']
const COLUMNS = COLUMN_IDS

function libraryKind(value: unknown): LibraryKind {
  if (!LIBRARY_KINDS.includes(value as string)) invalid('kind must be skill | prompt | script')
  return value as LibraryKind
}

function agentId(value: unknown): AgentCliId {
  if (!AGENT_IDS.includes(value as string)) invalid('agentId must be claude | codex')
  return value as AgentCliId
}

/** Only ids core already knows are accepted; nothing addresses a task by path. */
function requireTask(taskId: unknown): Task {
  const task = findTask(str(taskId, 'taskId'))
  if (!task) invalid(`unknown task ${String(taskId)}`)
  return task
}

function validBoard(value: unknown): BoardState {
  const board = { ...obj<BoardState>(value, 'board') }
  for (const col of COLUMNS) {
    if (!Array.isArray(board[col])) invalid(`board.${col} must be an array`)
  }
  // A board write reorders and moves cards; it must not invent new ones or
  // rewrite their provisioned fields (worktree, project) from the outside.
  const known = new Map<string, Task>()
  for (const col of COLUMNS) for (const t of getState().board[col]) known.set(t.id, t)
  const next: BoardState = { backlog: [], in_progress: [], done: [] }
  for (const col of COLUMNS) {
    for (const t of board[col]) {
      const current = known.get(obj<Task>(t, 'task').id)
      if (!current) continue
      next[col].push({
        ...current,
        // The renderer stamps these when it starts a card.
        launchedAt: typeof t.launchedAt === 'number' ? t.launchedAt : current.launchedAt,
      })
    }
  }
  return next
}

export interface CoreOptions {
  sessions: SessionBackend
  bus: EventBus
  /** The running version, for `app:getVersion`. */
  version: string
  /** Where agent transcripts live (`~/.claude`, `~/.codex`). Defaults to os.homedir(); tests override it. */
  homeDir?: string
  /** Stand-in for the `gh` CLI; tests override it. */
  ghRunner?: GhRunner
  githubAuthStatus?: () => Promise<GitHubCliAuthStatus>
  acliRunner?: AcliRunner
  jiraAuthStatus?: () => Promise<JiraAuthStatus>
  /** Where the agent model lists come from; tests pass one that never starts a CLI. */
  modelCatalog?: ModelCatalog
  /** Injectable Jev routing for tests. */
  jevRouter?: JevRouter
  /** Translates a non-English card title into a branch slug. The host passes the real one; without it no card title is ever translated. */
  titleTranslator?: TitleTranslator
  /** Stand-in for the PR lookup behind a continuation brief; tests override it. */
  prStatus?: (worktreePath: string) => Promise<PrStatus | null>
  /** Whether a provider accepts work again after a usage limit; tests override it. */
  quotaProbe?: (agent: AgentCliId) => Promise<boolean>
  /** The heartbeat's clock; tests pass a fake one. */
  heartbeatClock?: HeartbeatClock
  /** How long a resumed session gets to start before "continue" is sent to it. */
  resumeSettleMs?: number
  /** Runs a headless agent (report narratives); tests pass a fake one. */
  agentRunner?: typeof runAgentPrint
  /** Opens cloud sessions and talks to them; tests pass one that never starts a CLI. */
  cloudSessions?: { open: typeof openCloudSession; tell: typeof tellCloudSession }
}

const LIMIT_TEXT = /hit your [\w -]*limit|usage limit reached/i

/** What a card stopped by a usage limit is told once the limit has reset. */
export const QUOTA_CONTINUE_MESSAGE = '用量額度已經重置。請從中斷的地方繼續剛才的工作。'

export type CoreHandler = (...args: unknown[]) => unknown
/** Channel → handler. Every transport exposes exactly this table. */
export type CoreHandlers = Record<string, CoreHandler>

/** Core's side of the phone (docs/features/mobile-remote): the gateway's port, and what an open item shows. */
export interface RemotePort extends GatewayPort {
  conversation(sessionKey: string): RemoteTurn[]
  screen(sessionKey: string): Promise<SessionScreen | null>
}

export interface FactoryOrders {
  submit(order: { origin: string; text: string; projectPath: string }): Promise<{ id: string }>
  find(origin: string): FactoryOrder | null
  /** What came of an order that is over. */
  result(origin: string): string
}

export interface HostTerminals {
  open(key: string, spec: LaunchSpec, ended: () => void): Promise<void>
  /** One a host before this one opened: false when it is gone. */
  resume(key: string, cwd: string, ended: () => void): Promise<boolean>
  alive(key: string): Promise<boolean>
  close(key: string): Promise<void>
}

export interface Core {
  handlers: CoreHandlers
  bus: EventBus
  sessions: SessionBackend
  /** What a paired phone's gateway may use; never a handler. */
  remote: RemotePort
  /** Orders from the Agent Server, each found again by its own number. */
  factory: FactoryOrders
  /** Terminal sessions the host opens for something outside core. */
  terminals: HostTerminals
  /** Push fresh state whenever the store file changes on disk (this core's writes, the CLI's). */
  watchStore(): () => void
  /** Ask the agent CLIs for their model lists in the background. */
  warmModelCatalog(): void
  /** Stop every watcher and child this core started. Sessions follow the backend's shutdown rule. */
  shutdown(): void
}

/**
 * Build the core: one handler per channel in IPC_API_MAP.md. Task operations
 * take ids; a standalone shell may take a selected folder when no task exists.
 * No channel accepts a client-supplied shell command. Events use one bus.
 */
export function createCore({ sessions, bus, version, homeDir, ghRunner, githubAuthStatus, acliRunner, jiraAuthStatus, modelCatalog, jevRouter, titleTranslator, prStatus = lookUpPr, quotaProbe = probeAgent, heartbeatClock, resumeSettleMs = 5000, agentRunner = runAgentPrint, cloudSessions = { open: openCloudSession, tell: tellCloudSession } }: CoreOptions): Core {
  const sink = bus.sink()
  const models = modelCatalog ?? createModelCatalog({ version })
  const readCodexUsage = createCodexUsageReader(version)
  const router = jevRouter ?? createJevRouter({ getApiKey: readJevApiKey })
  const routing = new Map<string, Promise<Task['jevRoute']>>()
  const standaloneTerminals = new Map<string, string>()
  const terminalDirectories = new Map<string, string>()

  // Codex writes rollouts under whichever CODEX_HOME the launch used: the
  // user's, or the one the library assembles. Resolved once, in the background.
  let libraryCodexHome: string | null = null
  void libraryRoot()
    .then((root) => { libraryCodexHome = libraryPaths(root).codexHome })
    .catch(() => {})

  const home = homeDir ?? os.homedir()
  const eventsDirOf = (key: string) => hookEventsDir(getPlatform().userDataDir(), key)
  const progress = createProgressTracker({
    homeDir: home,
    eventsDir: eventsDirOf,
    ignoredSessions: (taskId) => forkTerminals(taskId).map((t) => t.forkSessionId!),
    codexHomes: () => [
      path.join(home, '.codex'),
      ...(libraryCodexHome ? [libraryCodexHome] : []),
    ],
    onUpdate: (taskId, value) => {
      bus.emit('progress:update', { taskId, progress: value })
      if (isHabitatKey(taskId)) return habitat.onProgress(taskId, value)
      if (isCanvasKey(taskId)) {
        mailbox.poke(taskId)
        // Not from inside the reading that found it: the engine may be the one asking, halfway through a change.
        queueMicrotask(() => {
          try {
            canvas.onActivity(taskId, value.activity)
          } catch (err) {
            console.error('[canvas]', err)
          }
        })
        return
      }
      notifier.retry(taskId)
      mailbox.poke(taskId)
      quotaFromActivity(taskId, value.activity)
      settleIdleDispatched(taskId, value.activity)
      taste.onActivity(taskId, value.activity)
    },
    onNotify: (taskId, list) => {
      const prefs = resolveNotificationSettings(getSettings())
      if (!prefs.enabled) return
      const wanted: Record<ProgressNotification['kind'], boolean> = {
        step_completed: prefs.stepCompleted,
        all_completed: prefs.allCompleted,
        waiting_input: prefs.waitingInput,
      }
      const notifications = list.filter((n) => wanted[n.kind])
      const task = findTask(taskId)
      if (!task || !notifications.length) return
      bus.emit('progress:notify', { taskId, title: task.title, notifications })
    },
  })

  // Everything typed into a card's agent goes through here, a person's keys too,
  // so a message never lands inside a dialog or in the middle of someone's typing.
  const agentActivity = (key: string) => (progress.isTracking(key) ? progress.snapshot(key)?.activity ?? null : null)
  const mailbox = createMailbox({
    write: (key, data) => sessions.write(key, data),
    activity: (key) => (isHabitatKey(key) ? habitat.activity(key) : agentActivity(key)),
    inbox: (key) => {
      const worktree = findTask(key)?.worktreePath
      if (!worktree) return null
      const dir = inboxDir(worktree)
      return inboxReady(dir) ? dir : null
    },
    typedElsewhere: async (key) => (await sessions.hasForeignClients?.(key)) ?? false,
  })

  const notifier = createNotifier({
    cardOf: (taskId) => {
      const task = findTask(taskId)
      return task?.masterId ? { title: task.title, masterId: task.masterId } : null
    },
    canReceive: async (masterId) => {
      const master = findTask(masterId)
      if (!master || !isMasterTask(master) || columnOf(master.id) !== 'in_progress') return 'never'
      if (!(await sessions.isAlive(master.id))) return 'later'
      return isBlocked(agentActivity(master.id)) ? 'later' : 'yes'
    },
    deliver: async (masterId, text) => {
      await attachAgent(masterId)
      await mailbox.deliver(masterId, frameMessage(null, text))
    },
  })

  /** The card's git worktree; a master's folder or an in-place card's folder is not one, so git must never run there. */
  function gitWorktree(task: Task): string | undefined {
    return isRepolessTask(task) || task.inPlace ? undefined : task.worktreePath
  }

  /** What the tracker follows for a card; null when it has no worktree to run in. */
  function progressTarget(task: Task): ProgressTarget | null {
    if (!task.worktreePath) return null
    const agent = taskAgent(task)
    return {
      taskId: task.id,
      agent,
      worktreePath: task.worktreePath,
      sessionId: agent === 'claude' ? executorSessionId(task.id, task.runId) : undefined,
      since: task.launchedAt,
      priorUsage: task.usage,
    }
  }

  function trackProgress(task: Task): void {
    const target = progressTarget(task)
    if (target) progress.track(target)
  }

  /**
   * The card's usage including the run that is ending, for folding into
   * Task.usage before the run's transcripts stop counting (restart, completion).
   */
  function usageThroughCurrentRun(task: Task): TokenUsage | undefined {
    const target = progressTarget(task)
    if (!target) return task.usage
    const wasTracking = progress.isTracking(task.id)
    progress.track(target)
    const snapshot = progress.snapshot(task.id)
    if (!wasTracking) progress.untrack(task.id)
    return snapshot?.totalUsage ?? task.usage
  }

  /** The current run's main transcript files, found while its worktree still exists. */
  function runTranscripts(task: Task): string[] {
    const target = progressTarget(task)
    if (!target) return []
    const wasTracking = progress.isTracking(task.id)
    progress.track(target)
    progress.snapshot(task.id)
    const files = progress.transcripts(task.id)
    if (!wasTracking) progress.untrack(task.id)
    return files
  }

  /** Cards whose new session is starting: a second request would start a second one. */
  const continuing = new Set<string>()

  /** The card's executor transcript, under the worktree path as stored or with symlinks resolved. */
  function executorTranscript(task: Task): string | undefined {
    if (!task.worktreePath) return undefined
    const file = `${executorSessionId(task.id, task.runId)}.jsonl`
    let resolved = task.worktreePath
    try {
      resolved = fs.realpathSync(task.worktreePath)
    } catch {
      // The worktree is gone; the stored spelling is all there is.
    }
    for (const cwd of new Set([task.worktreePath, resolved])) {
      const candidate = path.join(claudeProjectDir(home, cwd), file)
      if (fs.existsSync(candidate)) return candidate
    }
    return undefined
  }

  /** What the next session needs to know about the card; a fact that cannot be read is left out. */
  async function continuationFacts(task: Task): Promise<ContinuationFacts> {
    trackProgress(task)
    const todos = progress.snapshot(task.id)?.todos
    const transcript = taskAgent(task) === 'claude' ? executorTranscript(task) : undefined
    const lastReply = transcript ? readLastClaudeReply(transcript, MAX_REPLY_CHARS) : undefined
    const facts: ContinuationFacts = {
      title: task.title,
      description: task.description,
      ...(todos?.length ? { todos } : {}),
      ...(lastReply ? { lastReply } : {}),
    }
    if (isMasterTask(task)) {
      facts.cards = (await summarizeTasks({ masterId: task.id })).map((c) => ({
        id: c.id,
        title: c.title,
        column: c.column,
        running: c.running,
        ...(c.todos ? { todos: { done: c.todos.done, total: c.todos.total } } : {}),
        ...(c.pr ? { pr: { number: c.pr.number, state: c.pr.state } } : {}),
      }))
      return facts
    }
    const worktree = gitWorktree(task)
    if (!worktree) return facts
    const [commits, uncommitted, unpushed, pr] = await Promise.all([
      getBranchCommits(worktree, task.baseBranch ?? 'main').catch(() => null),
      collectWorkingEntries(worktree).catch(() => null),
      runGit(worktree, ['rev-list', '--count', '@{u}..HEAD']).then((n) => Number.parseInt(n, 10) || 0, () => null),
      prStatus(worktree).catch(() => null),
    ])
    if (commits || uncommitted) {
      facts.git = {
        branch: task.branch,
        ...(task.baseBranch ? { baseBranch: task.baseBranch } : {}),
        commits: (commits?.commits ?? []).map((c) => ({ shortSha: c.shortSha, subject: c.subject })),
        uncommitted: (uncommitted ?? []).map((e) => ({ path: e.path, status: e.status })),
        unpushed,
      }
    }
    facts.pr = pr
    return facts
  }

  /**
   * Replace a running card's agent session with a new one that starts from a
   * brief instead of the old conversation. Nothing the card produced is
   * touched; its usage so far moves into Task.usage.
   */
  async function continueTask(
    taskId: string,
    force: boolean,
    wrapBrief?: (brief: string) => string
  ): Promise<{ state: VibeFlowState; task: Task }> {
    const task = requireTask(taskId)
    if (continuing.has(task.id)) throw coded('ALREADY_CONTINUING', '這張卡正在換新 session')
    const column = columnOf(task.id)
    if (column !== 'in_progress') throw coded('NOT_IN_PROGRESS', `只有進行中的卡片可以換新 session（目前在${columnLabel(column)}）`)
    if (!task.launchedAt) throw coded('NOT_LAUNCHED', '這張卡還沒有執行過，請直接啟動')
    if (!task.worktreePath) throw coded('NO_WORKTREE', '這張卡沒有 worktree')
    continuing.add(task.id)
    try {
      if (!force && (await sessions.isAlive(task.id))) {
        trackProgress(task)
        const activity = agentActivity(task.id)
        if (activity?.state === 'working' || isBlocked(activity)) {
          throw coded('AGENT_BUSY', 'agent 正在執行或等待權限確認；加上 force 才會中斷它並換新 session')
        }
      }
      const facts = buildContinuationPrompt(await continuationFacts(task))
      const brief = wrapBrief ? wrapBrief(facts) : facts
      const usage = usageThroughCurrentRun(task)
      updateTask(task.id, { runId: randomUUID(), launchedAt: Date.now(), ...(usage ? { usage } : {}) })
      resetSubAgents(task.worktreePath)
      bus.emit('subagents:update', { taskId: task.id, subAgents: [] })
      const next = requireTask(task.id)
      try {
        await startTaskSession(next, next.id, { taskId: next.id, launch: {} }, brief)
      } catch (err) {
        updateTask(task.id, { runId: task.runId, launchedAt: task.launchedAt, usage: task.usage })
        trackProgress(findTask(task.id) ?? task)
        bus.emit('state:changed', getState())
        throw err
      }
      bus.emit('state:changed', getState())
      return { state: getState(), task: findTask(task.id) ?? next }
    } finally {
      continuing.delete(task.id)
    }
  }

  /**
   * A card stopped by a usage limit keeps the reset time on itself and wears
   * 等待額度 until it carries on; its status from before comes back then.
   */
  function startQuotaWait(task: Task, phase: QuotaWait['phase'], resetsAt: number | undefined): void {
    const before = taskStatus(task)
    updateTask(task.id, {
      quotaWait: {
        since: Date.now(),
        agent: taskAgent(task),
        phase,
        ...(resetsAt ? { resetsAt } : {}),
        ...(before && before !== 'quota_wait' ? { statusBefore: before } : {}),
      },
    })
    if (columnOf(task.id) !== 'done') {
      setTaskStatus(getStore(), {
        taskId: task.id,
        status: 'quota_wait',
        reason: resetsAt ? `額度重置時間 ${new Date(resetsAt).toISOString()}` : '碰到額度上限，重置時間未知',
        source: 'host',
      })
    }
    bus.emit('state:changed', getState())
    heartbeat.sync()
  }

  function endQuotaWait(taskId: string): void {
    const task = findTask(taskId)
    if (!task?.quotaWait) return
    const before = task.quotaWait.statusBefore
    updateTask(task.id, { quotaWait: undefined })
    const current = findTask(task.id)
    if (current && taskStatus(current) === 'quota_wait' && columnOf(task.id) !== 'done') {
      setTaskStatus(getStore(), { taskId: task.id, status: before ?? null, source: 'host' })
    }
    bus.emit('state:changed', getState())
    heartbeat.sync()
  }

  function quotaFromActivity(taskId: string, activity: Activity): void {
    const task = findTask(taskId)
    if (!task || columnOf(taskId) !== 'in_progress') return
    if (activity.waitingFor === 'quota') {
      if (!task.quotaWait) startQuotaWait(task, 'run', activity.resetsAt)
      return
    }
    const wait = task.quotaWait
    if (wait?.phase === 'run' && activity.state !== 'unknown' && (activity.at ?? 0) > wait.since) endQuotaWait(taskId)
  }

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  /** Move a card to the head of a column, patched. */
  function moveToColumn(taskId: string, to: ColumnId, patch: Partial<Task> = {}): Task {
    const board = getState().board
    const current = findTask(taskId)
    if (!current) throw new Error(`找不到卡片：${taskId}`)
    const moved = { ...current, ...patch }
    const next = { ...board }
    for (const col of COLUMNS) next[col] = board[col].filter((t) => t.id !== taskId)
    next[to] = [moved, ...next[to]]
    setBoard(next)
    return moved
  }

  /** Backlog → In Progress, agent started. */
  async function startTask(taskId: string): Promise<{ state: VibeFlowState; task: Task }> {
    const task = requireTask(taskId)
    const column = columnOf(task.id)
    if (column !== 'backlog') throw new Error(`只有待辦的卡片可以啟動（目前在${columnLabel(column)}）`)
    const started = moveToColumn(task.id, 'in_progress', {
      launchedAt: Date.now(),
      launchError: undefined,
    })
    bus.emit('state:changed', getState())
    await startTaskSession(started, task.id, { taskId: task.id, launch: {} })
    return { state: getState(), task: findTask(task.id) ?? started }
  }

  // --- release ---

  let releasing = false
  let releaseAgain = false

  /**
   * While the switch is on, fill the free slots with tonight's 準備開工 cards
   * in order. Re-entrant calls (a release changes the state it
   * reacts to) only ask for one more round.
   */
  async function releaseTick(): Promise<void> {
    if (releasing) {
      releaseAgain = true
      return
    }
    releasing = true
    try {
      do {
        releaseAgain = false
        let state: VibeFlowState
        try {
          state = getState()
        } catch {
          return
        }
        const batchId = state.release?.enabled ? state.release.batchId : undefined
        if (!batchId) return
        const concurrency = resolveAutonomousSettings(state.settings).concurrency
        for (const card of releaseCandidates(state.board, concurrency)) {
          const batches = getStore().get('batches') ?? []
          getStore().set('batches', batches.map((b) => (b.id === batchId && !b.taskIds.includes(card.id)
            ? { ...b, taskIds: [...b.taskIds, card.id], titles: { ...b.titles, [card.id]: card.title } }
            : b)))
          try {
            await dispatchCard(card, batchId)
          } catch (err) {
            // The start put it back with its reason; the batch keeps the attempt.
            const stillThere = findTask(card.id)
            if (stillThere && columnOf(card.id) !== 'done') {
              setTaskStatus(getStore(), { taskId: card.id, status: 'stuck', reason: `派工失敗：${(err as Error).message.slice(0, 300)}`, source: 'host' })
            }
          }
        }
      } while (releaseAgain)
    } finally {
      releasing = false
    }
  }

  /**
   * Send one card of tonight's list out. A card from 待辦 starts; an
   * In Progress card marked to go again gets a new session on the same branch,
   * with the correction the person wrote on its status first.
   */
  async function dispatchCard(card: Task, batchId: string): Promise<void> {
    const redo = columnOf(card.id) === 'in_progress' ? card.statusNote?.reason : undefined
    updateTask(card.id, { dispatch: { batchId, at: Date.now(), ...(redo ? { redo } : {}) } })
    if (columnOf(card.id) !== 'in_progress') {
      await startTask(card.id)
      return
    }
    const canWrite = Boolean((await boardCliLaunchInfo())?.cliPath)
    await continueTask(card.id, false, (progress) => nightShiftBrief(card, { canWrite, redo, progress }))
    const current = findTask(card.id)
    if (current?.dispatch) updateTask(card.id, { dispatch: { ...current.dispatch, briefedAt: Date.now() } })
    setTaskStatus(getStore(), { taskId: card.id, status: 'running', source: 'host' })
    bus.emit('state:changed', getState())
  }

  /** End the open batch: nothing more goes out, running cards carry on, the morning report is written. */
  function closeBatch(): void {
    const store = getStore()
    const batchId = store.get('release')?.batchId
    store.set('release', { enabled: false })
    if (batchId) {
      const board = getState().board
      const skipped = [...dispatchable(board), ...waitingOnDependencies(board)].map((t) => t.id)
      store.set('batches', (store.get('batches') ?? []).map((b) => (b.id === batchId
        ? { ...b, endedAt: Date.now(), ...(skipped.length ? { skipped } : {}), titles: { ...b.titles, ...Object.fromEntries(skipped.map((id) => [id, findTask(id)?.title ?? id])) } }
        : b)))
      onBatchClosed(batchId)
    }
    bus.emit('state:changed', getState())
  }

  /**
   * On = 下班派工: open a night-shift batch and send tonight's cards out, and
   * keep filling free slots until the person turns it off in the morning.
   * Off = stop sending, close the batch and write its report.
   */
  function setRelease(enabled: boolean): VibeFlowState {
    const store = getStore()
    const release = store.get('release') ?? { enabled: false }
    if (enabled === release.enabled) {
      if (enabled) void releaseTick()
      return getState()
    }
    if (enabled) {
      if (shiftOpen(readCanvas())) throw coded('CANVAS_SHIFT', '工廠的夜班正在進行，先結束夜班再開始下班派工')
      if (dispatchable(getState().board).length === 0) throw coded('NOTHING_READY', '沒有可以派出的卡片：先把卡片標成「準備開工」（排進今晚）')
      const batchId = randomUUID().slice(0, 8)
      store.set('batches', [...(store.get('batches') ?? []), { id: batchId, startedAt: Date.now(), taskIds: [], titles: {}, events: [] }])
      store.set('release', { enabled: true, batchId })
      bus.emit('state:changed', getState())
      void releaseTick()
    } else {
      closeBatch()
    }
    return getState()
  }

  /**
   * A card the night shift sent out that ended its turn without a status, or
   * sits on a permission prompt, waits for a person: say so and free its slot,
   * or the batch never ends and the morning has no report.
   */
  function settleIdleDispatched(taskId: string, activity: Activity): void {
    if (activity.state !== 'waiting' || (activity.waitingFor !== 'input' && activity.waitingFor !== 'permission')) return
    if (activity.waitingFor === 'input' && activity.background) return
    const task = findTask(taskId)
    const briefedAt = task?.dispatch?.briefedAt
    if (!task || !briefedAt || columnOf(taskId) !== 'in_progress') return
    if (getStore().get('release')?.batchId !== task.dispatch?.batchId) return
    if ((activity.at ?? 0) <= briefedAt) return
    const status = taskStatus(task)
    if (status && status !== 'running') return
    setTaskStatus(getStore(), {
      taskId,
      status: 'needs_review',
      reason: activity.question ? `等你回答：${activity.question.split('\n')[0]}` : activity.waitingFor === 'permission' ? '卡在權限確認' : 'agent 結束回合但沒有回報狀態',
      source: 'host',
    })
    bus.emit('state:changed', getState())
  }

  const reporter = createReporter({
    store: getStore,
    storeDir: () => path.dirname(getStorePath()),
    narrate: async (prompt) => {
      const settings = resolveAutonomousSettings(getSettings())
      const agent = settings.reportAgent
      const args = agent === 'claude'
        ? ['-p', '--permission-mode', 'dontAsk', '--no-session-persistence',
            ...(settings.reportModel ? ['--model', settings.reportModel] : []), '--effort', settings.reportEffort]
        : ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only',
            ...(settings.reportModel ? ['--model', settings.reportModel] : []), '-c', `model_reasoning_effort=${settings.reportEffort}`, '-']
      const out = await agentRunner(agent, args, prompt, { cwd: os.tmpdir(), timeout: 5 * 60_000, maxBuffer: 256 * 1024 })
      if (LIMIT_TEXT.test(out)) throw new Error('usage limit')
      return out
    },
    usageOf: (task) => (columnOf(task.id) === 'in_progress' ? usageThroughCurrentRun(task) : task.usage),
    tasteLine: () => taste.metrics().line,
    keep: () => resolveAutonomousSettings(getSettings()).reportKeep,
    retryMs: () => resolveAutonomousSettings(getSettings()).heartbeatMinutes * 60_000,
    clock: heartbeatClock,
    onChange: () => bus.emit('state:changed', getState()),
  })

  /** A closed batch gets its report: the table at once, the narrative when the agent manages. */
  const onBatchClosed = (batchId: string): void => {
    void reporter.create(batchId).catch(() => {})
  }

  async function resumeAfterQuota(taskId: string, wait: QuotaWait): Promise<ResumeResult> {
    const task = findTask(taskId)
    if (!task) return 'done'
    if (columnOf(taskId) !== 'in_progress') {
      endQuotaWait(taskId)
      return 'done'
    }
    if (await sessions.isAlive(taskId)) {
      trackProgress(task)
      // Waiting on a person (an answer, a permission) or already going again:
      // nothing is sent.
      if (agentActivity(taskId)?.waitingFor !== 'quota') {
        endQuotaWait(taskId)
        return 'done'
      }
      await attachAgent(taskId)
    } else {
      await startTaskSession(task, task.id, { taskId: task.id, launch: { resume: true } })
      await sleep(resumeSettleMs)
    }
    const inbox = task.worktreePath ? inboxDir(task.worktreePath) : null
    if (inbox && inboxReady(inbox) && pendingMessages(inbox) > 0) {
      mailbox.poke(taskId)
      return 'retry'
    }
    let via
    try {
      ({ via } = await mailbox.deliver(taskId, frameMessage(null, QUOTA_CONTINUE_MESSAGE)))
    } catch {
      return 'retry'
    }
    // Still in the inbox means the agent has not seen it: the card keeps 等待額度
    // until it works again (quotaFromActivity), or the next attempt wakes it.
    if (via === 'queued') return 'retry'
    endQuotaWait(taskId)
    return 'done'
  }

  const heartbeat = createHeartbeat({
    clock: heartbeatClock,
    waiting: () => {
      try {
        const board = getState().board
        return COLUMNS.flatMap((col) => board[col])
          .filter((t): t is Task & { quotaWait: QuotaWait } => Boolean(t.quotaWait))
          .map((t) => ({ taskId: t.id, wait: t.quotaWait }))
      } catch {
        return []
      }
    },
    probe: quotaProbe,
    resume: resumeAfterQuota,
    reschedule: (taskId, nextProbeAt) => {
      const task = findTask(taskId)
      if (task?.quotaWait) updateTask(taskId, { quotaWait: { ...task.quotaWait, nextProbeAt } })
    },
    intervalMs: () => resolveAutonomousSettings(getSettings()).heartbeatMinutes * 60_000,
  })

  try {
    ensureStatusTags(getStore())
  } catch {
    // No store yet: the tags are added with the first write that needs them.
  }

  async function diffText(task: Task): Promise<string> {
    const worktree = gitWorktree(task)
    if (!worktree) return ''
    const base = task.baseBranch ?? 'main'
    const ref = await runGit(worktree, ['rev-parse', '--verify', `origin/${base}`]).then(() => `origin/${base}`, () => base)
    const mergeBase = (await runGit(worktree, ['merge-base', ref, 'HEAD'])).trim()
    return runGit(worktree, ['diff', mergeBase])
  }

  const taste = createTasteService({
    userDataDir: () => path.dirname(getStorePath()),
    findTask: (id) => findTask(id) ?? null,
    isRunning: (id) => columnOf(id) === 'in_progress',
    updateTask: (id, patch) => {
      updateTask(id, patch)
      bus.emit('state:changed', getState())
    },
    updateOtherTask: (id, patch) => {
      canvas.setTasteScoring(id, patch)
    },
    createTask: async (input) => {
      const { task } = await createTaskFromInput(input)
      bus.emit('state:changed', getState())
      return task.id
    },
    runAgent: async (task, prompt, timeoutMs) => {
      const agent: AgentCliId = task ? taskAgent(task) : 'claude'
      const model = task ? launchModel(task, settledRoute(task)) : undefined
      const stdout = await agentRunner(agent, headlessArgs(agent, model), prompt, { cwd: os.tmpdir(), timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 })
      return readHeadlessOutput(agent, stdout).answer
    },
    gh: (args) => (ghRunner ?? defaultGhRunner)(args),
    origin: async (projectPath) => (await getGitInfo(projectPath)).remoteUrl,
    diff: diffText,
    cwd: (task) => gitWorktree(task) ?? null,
    readUserTurns: (files) => readTurns(files).filter((t) => t.role === 'user').map((t) => t.text),
    deliver: async (taskId, text) => {
      await attachAgent(taskId)
      await mailbox.deliver(taskId, frameMessage(null, text))
    },
    saveArtifact: (task, name, content) => {
      if (!task.worktreePath || !task.workspacePath) return
      const dir = agentArtifactsPath(task.workspacePath, task.worktreePath)
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(path.join(dir, name), content)
    },
    prState: async (task) => {
      if (task.outcome?.pr?.state) return task.outcome.pr.state
      const worktree = gitWorktree(task)
      return worktree ? ((await prStatus(worktree))?.state ?? null) : null
    },
    emit: (channel, payload) => bus.emit(channel, payload),
    now: () => Date.now(),
  })

  /** Who has a branch out in a worktree of VibeFlow's own, as a person knows it: Git only names the folder. */
  function branchHolder(projectPath: string, branch: string, except: string): string | null {
    const has = (t: { projectPath?: string; branch?: string; worktreePath?: string }) =>
      t.branch === branch && Boolean(t.projectPath && t.worktreePath) && path.resolve(t.projectPath!) === path.resolve(projectPath) && fs.existsSync(t.worktreePath!)
    const task = readCanvas().tasks.find((t) => t.id !== except && has(t))
    if (task) return `工廠任務「${task.title}」`
    const { board } = getState()
    const card = COLUMNS.flatMap((col) => board[col]).find((t) => !t.inPlace && has(t))
    return card ? `看板卡片「${card.title}」` : null
  }

  /** Every client of a factory session carries this: the last one started is the one that hears it end. */
  const canvasExit = (key: string) => () => void canvas.sessionEnded(key).catch(() => {})
  /** The command of a session no card owns (the factory's, the habitat's). */
  async function sessionCommand(key: string, spec: LaunchSpec): Promise<string> {
    const settings = getSettings()
    const library = await libraryLaunchInfo(spec.cwd)
    return buildLaunchCommand({
      ...spec,
      // `--resume` is only tried where the conversation is: under the folder the links lead to.
      cwd: physicalPath(spec.cwd),
      library: library ?? undefined,
      autoMode: settings.autoMode,
      claudeFullscreen: settings.claudeFullscreen === true,
      eventsDir: eventsDirOf(key),
    }).replace(/\r$/, '')
  }
  // Claude files a conversation under the folder its links lead to.
  const conversationExists = (cwd: string, sessionId: string) => fs.existsSync(path.join(claudeProjectDir(home, physicalPath(cwd)), `${sessionId}.jsonl`))
  async function startOwnSession(key: string, cwd: string, command: string, onExit: () => void): Promise<void> {
    bus.emit('pty:reset', { sessionKey: key })
    await sessions.start(key, { cwd, command, fresh: true, onExit })
    terminalDirectories.set(key, cwd)
  }
  async function killOwnSession(key: string): Promise<void> {
    await sessions.kill(key)
    terminalDirectories.delete(key)
    mailbox.forget(key)
  }
  const unreadyReason = async (key: string) => {
    const why = await mailbox.unready(key)
    // An agent at work reads what is typed when it gets to it.
    return why && why !== 'working' ? REPLY_REFUSED[why] : null
  }
  const keepAwake = createKeepAwake()
  const canvasWatcher = createPrWatcher(builtinPrScripts(builtinSkillsDir))
  const canvas = createCanvasEngine({
    now: () => Date.now(),
    read: readCanvas,
    mutate: mutateCanvas,
    changed: () => bus.emit('canvas:changed', readCanvas()),
    notify: (kind, item) => {
      const prefs = resolveNotificationSettings(getSettings())
      if (!prefs.enabled) return
      const reason = kind === 'ready' ? (item.kind === 'investigation' ? '調查有結論了' : '規格寫好了，等你確認') : item.waiting?.reason ?? null
      bus.emit('canvas:notify', { taskId: item.id, kind, title: item.title, reason })
    },
    researchDir,
    taskDir,
    readText,
    roleText,
    command: async ({ key, projectPath, ...spec }) => {
      const board = await boardCliLaunchInfo()
      return sessionCommand(key, {
        ...spec,
        env: {
          ...spec.env,
          VIBEFLOW_CANVAS_KEY: key,
          VIBEFLOW_PROJECT_PATH: projectPath,
          VIBEFLOW_STORE_DIR: board.storeDir,
          VIBEFLOW_CLI: board.cliPath,
          VIBEFLOW_CLI_LOADER: board.loaderPath,
        },
      })
    },
    canWrite: async () => Boolean((await boardCliLaunchInfo()).cliPath),
    startSession: (key, cwd, command) => startOwnSession(key, cwd, command, canvasExit(key)),
    killSession: killOwnSession,
    sessionAlive: (key) => sessions.isAlive(key),
    deliver: async (key, text, still) => {
      if (sessions.isAttached?.(key) === false) await sessions.start(key, { cwd: canvas.sessionCwd(key) ?? os.homedir(), onExit: canvasExit(key) })
      await mailbox.deliver(key, text, { still })
    },
    unready: unreadyReason,
    keys: (key, data) => {
      sessions.write(key, data)
      progress.input(key, data)
    },
    track: (target) => progress.track(target),
    untrack: (key) => progress.untrack(key),
    activity: (key) => agentActivity(key),
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    conversationExists,
    transcripts: (key) => {
      if (!progress.isTracking(key)) return []
      progress.snapshot(key)
      return progress.transcripts(key)
    },
    usage: (key) => (progress.isTracking(key) ? progress.snapshot(key)?.runUsage : undefined),
    lastReply: (key) => (progress.isTracking(key) ? progress.snapshot(key)?.lastReply : undefined),
    provision: async (task) => {
      const workspacePath = projectWorkstationPath(resolveWorkstationPath(getSettings()), task.projectName)
      fs.mkdirSync(workspacePath, { recursive: true })
      const branch = task.adoptedBranch ?? task.branch
      const holder = branch && branchHolder(task.projectPath, branch, task.id)
      if (holder) throw new CanvasError('BRANCH_IN_USE', `分支「${branch}」還在${holder}的 worktree 裡。先處理好那邊的內容，再重試`)
      const preferred = branch ? null : await generateBranchName(task.title, task.kind === 'bug' ? 'bug' : undefined, titleTranslator)
      const made = await inProjectTurn(task.projectPath, () => branch
        ? provisionExistingBranch(task.projectPath, workspacePath, branch, task.baseBranch ?? 'main')
        : provisionWorktree(task.projectPath, workspacePath, task.id, task.baseBranch ?? null, preferred)).catch((err: unknown) => {
        const at = /already (?:used by worktree|checked out) at '([^']+)'/.exec((err as Error).message)?.[1]
        throw at ? new CanvasError('BRANCH_IN_USE', `分支「${branch}」正在 ${at} 使用。先在那裡切到別的分支，再重試`) : err
      })
      return { branch: made.branch, worktreePath: made.worktreePath, workspacePath, baseBranch: made.baseBranch, dependencies: made.dependencies }
    },
    installDependencies: (task) => installFor(task.projectPath, task.worktreePath!),
    cancelInstall,
    removeWorktree: removeSettledWorktree,
    deleteBranch,
    git: runGit,
    prStatus: (worktree) => prStatus(worktree),
    lookUpPr: async (projectPath, number) => {
      const repo = parseGithubRepo((await getGitInfo(projectPath)).remoteUrl)
      if (!repo) throw new CanvasError('NOT_GITHUB', '這個專案沒有 GitHub remote')
      const gh = ghRunner ?? defaultGhRunner
      const [raw, me] = await Promise.all([
        gh(['pr', 'view', String(number), '--repo', repo, '--json', 'number,url,title,headRefName,baseRefName,state,author']),
        gh(['api', 'user']),
      ])
      const pr = JSON.parse(raw) as { number: number; url: string; title: string; headRefName: string; baseRefName: string; state: string; author?: { login?: string } }
      const login = (JSON.parse(me) as { login?: string }).login
      if (pr.state !== 'OPEN') throw new CanvasError('PR_NOT_OPEN', `PR #${number} 不是開著的`)
      return { number: pr.number, url: pr.url, title: pr.title, branch: pr.headRefName, base: pr.baseRefName, repo, mine: Boolean(login) && pr.author?.login === login }
    },
    pushProblem: async (projectPath) => {
      const repo = parseGithubRepo((await getGitInfo(projectPath)).remoteUrl)
      if (!repo) return NO_REMOTE
      try {
        const raw = await (ghRunner ?? defaultGhRunner)(['repo', 'view', repo, '--json', 'viewerPermission'])
        const permission = (JSON.parse(raw) as { viewerPermission?: string }).viewerPermission ?? ''
        return ['WRITE', 'MAINTAIN', 'ADMIN'].includes(permission) ? null : `gh 登入的帳號不能推送到 ${repo}`
      } catch (err) {
        return `gh 沒有登入，或讀不到 ${repo}：${(err as Error).message.slice(0, 300)}`
      }
    },
    preflight: async (task, commands, signal) => {
      const base = await inProjectTurn(task.projectPath, () => taskStartPoint(task.projectPath, task.baseBranch))
      return runPreflight({ projectPath: task.projectPath, base, commands, signal })
    },
    boardShift: () => getState().release?.enabled === true,
    keepAwake: (on) => keepAwake.set(on),
    openCloud: (target, cwd, prompt, ended) => cloudSessions.open(target, cwd, prompt, ended),
    tellCloud: (session, cwd, text, ended) => cloudSessions.tell(session, cwd, text, ended),
    cloudPr: async (task, find) => {
      const repo = parseGithubRepo((await getGitInfo(task.projectPath)).remoteUrl)
      if (!repo) throw new CanvasError('NOT_GITHUB', '這個專案沒有 GitHub remote')
      const fields = 'number,url,state,headRefName,baseRefName,body,isCrossRepository,createdAt'
      const gh = ghRunner ?? defaultGhRunner
      const list = 'number' in find
        ? [JSON.parse(await gh(['pr', 'view', String(find.number), '--repo', repo, '--json', fields]))]
        : JSON.parse(await gh(['pr', 'list', '--repo', repo, '--state', 'all', '--limit', '50', '--json', fields]))
      const pr = 'number' in find ? list[0] : findCloudPr(list, find, task.branch)
      if (!pr) return null
      // Its branch has to be checked out from this project's own remote.
      if (pr.isCrossRepository) throw new CanvasError('FORK_PR', `PR #${pr.number} 來自 fork，工廠接不了`)
      return { number: pr.number, url: pr.url, state: pr.state, branch: pr.headRefName, base: pr.baseRefName }
    },
    quotaChanged: () => canvasHeartbeat.sync(),
    watcher: canvasWatcher,
    watchStateFile: (taskId) => path.join(taskDir(taskId), 'pr-watch.json'),
    scoreTaste: async ({ diff, ...input }, transcripts) => {
      if (!(await taste.captureMaterial({ ...input, diff: async () => diff }, transcripts))) return false
      void taste.queueScoring(input.id)
      return true
    },
  })
  const canvasHeartbeat = createHeartbeat({
    clock: heartbeatClock,
    waiting: () => canvas.quotaWaits(),
    probe: quotaProbe,
    resume: (key) => canvas.resumeQuota(key),
    reschedule: (key, nextProbeAt) => canvas.deferQuota(key, nextProbeAt),
    intervalMs: () => resolveAutonomousSettings(getSettings()).heartbeatMinutes * 60_000,
  })
  const habitat = createHabitat({
    now: () => Date.now(),
    enabled: () => getSettings().experimental?.agentHabitat !== false,
    builtins: BUILTIN,
    changed: (snapshot) => bus.emit('habitat:changed', snapshot),
    command: sessionCommand,
    startSession: (key, cwd, command) => startOwnSession(key, cwd, command, () => habitat.clientGone(key)),
    killSession: killOwnSession,
    runningKeys: () => sessions.list(),
    isAlive: (key) => sessions.isAlive(key),
    deliver: async (key, text, still) => {
      if (sessions.isAttached?.(key) === false) await sessions.start(key, { cwd: habitat.sessionCwd(key) ?? os.homedir(), onExit: () => habitat.clientGone(key) })
      await mailbox.deliver(key, text, { still })
    },
    unready: unreadyReason,
    conversationExists,
    track: (target) => progress.track(target),
    untrack: (key) => progress.untrack(key),
    progress: (key) => (progress.isTracking(key) ? progress.snapshot(key) : null),
    settleMs: resumeSettleMs,
  })
  /** Sessions of the host's own, by key: attached to like any other, never started by a frontend. */
  const hostSessions = new Map<string, { cwd: string; ended: () => void }>()
  const hostExit = (key: string) => () => hostSessions.get(key)?.ended()
  const terminals: HostTerminals = {
    async open(key, spec, ended) {
      hostSessions.set(key, { cwd: spec.cwd, ended })
      try {
        await startOwnSession(key, spec.cwd, await sessionCommand(key, spec), hostExit(key))
      } catch (err) {
        hostSessions.delete(key)
        throw err
      }
    },
    async resume(key, cwd, ended) {
      if (!(await sessions.isAlive(key))) return false
      hostSessions.set(key, { cwd, ended })
      return true
    },
    alive: (key) => sessions.isAlive(key),
    async close(key) {
      hostSessions.delete(key)
      await killOwnSession(key)
    },
  }
  queueMicrotask(() => {
    void canvas.resume().catch(() => {})
  })
  const nightClock = setInterval(() => {
    canvas.night.tick()
    void canvas.checkSessions().catch(() => {})
    void habitat.check().catch(() => {})
  }, NIGHT_CLOCK_MS)
  nightClock.unref()

  // Cards already running when the host starts (tmux kept them alive, or an
  // agent finished while nothing watched) are followed without a frontend.
  try {
    for (const task of getState().board.in_progress) trackProgress(task)
  } catch {
    // No store yet (first run): nothing is running.
  }
  // Waits a previous host left on the cards get their timers back.
  heartbeat.sync()
  // A switch left on keeps releasing; every board change may free a slot or ready a card.
  // Deferred: a tick may start a card, which needs the whole core built first.
  const scheduleRelease = () => queueMicrotask(() => void releaseTick())
  const stopReleaseWatch = bus.on((channel) => {
    if (channel !== 'state:changed') return
    scheduleRelease()
  })
  scheduleRelease()
  try {
    reporter.resumePending()
  } catch {
    // No store yet: nothing is pending.
  }

  async function teardownSession(key: string): Promise<void> {
    const standalone = isStandaloneKey(key)
    await sessions.kill(key)
    if (standalone) {
      sessions.discardScrollback?.(key)
      removeTerminals([key])
    }
    standaloneTerminals.delete(key)
    terminalDirectories.delete(key)
    unwatchSubAgents(key)
    mailbox.forget(key)
  }

  function isStandaloneKey(key: string): boolean {
    return standaloneTerminals.has(key) || listTerminals().some((t) => t.sessionKey === key)
  }

  /** Tear down every terminal a task has (its own key and any `<id>:<tab>`). */
  async function teardownTask(taskId: string): Promise<void> {
    const keys = new Set([taskId, ...(await sessions.list()).filter((k) => k.startsWith(`${taskId}:`))])
    await Promise.all(Array.from(keys, (k) => teardownSession(k)))
  }

  function sessionKeyFor(taskId: string, sessionKey: unknown): string {
    if (sessionKey === undefined || sessionKey === null || sessionKey === taskId) return taskId
    const key = str(sessionKey, 'sessionKey')
    if (!key.startsWith(`${taskId}:`)) invalid('sessionKey must be <taskId> or <taskId>:<tab>')
    return key
  }

  /** A canvas research's project: an existing git checkout. */
  function canvasProject(value: unknown): string {
    const dir = str(value, 'projectPath')
    if (!path.isAbsolute(dir) || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) invalid('projectPath must be an existing absolute directory')
    return dir
  }

  /** Only an environment on the person's list; undefined = nothing said, null = this computer. */
  function cloudTarget(value: unknown): CloudEnvironment | null | undefined {
    if (value === undefined) return undefined
    const choice = checked(() => parseCloudChoice(value))
    if (!choice) return null
    return readCanvas().settings.cloudEnvironments?.find((e) => sameCloud(e, choice)) ?? invalid('這個雲端環境不在清單裡，到流程設定的「共用設定」加入')
  }

  function proposalInput(value: unknown): TaskProposal[] {
    return checked(() => parseProposalInput(value)).map((p) => (p.cloud ? { ...p, cloud: cloudTarget(p.cloud)! } : p))
  }

  const cloudPicker = createCloudPicker((event) => bus.emit('canvas:cloud:event', event), { file: claudeSettingsFile(home) })

  function planSchedule(value: unknown): PlanSchedule {
    if (value !== undefined && value !== 'now' && value !== 'night') invalid('schedule must be now or night')
    return value === 'night' ? 'night' : 'now'
  }

  function planningAgent(p: { agent?: unknown; model?: unknown; effort?: unknown }): { agent: 'claude' | 'codex'; model?: string; effort?: Task['effort'] } {
    const saved = readCanvas().settings.planning
    if (p.agent === undefined && saved) return { ...saved }
    const agent = p.agent === undefined ? 'claude' : str(p.agent, 'agent')
    if (agent !== 'claude' && agent !== 'codex') invalid('agent must be claude or codex')
    const model = p.model === undefined || p.model === null || p.model === '' ? undefined : str(p.model, 'model').slice(0, 100)
    const effort = p.effort === undefined || p.effort === null || p.effort === '' ? undefined : str(p.effort, 'effort')
    if (effort && !['auto', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(effort)) invalid('invalid effort')
    return { agent, model, effort: effort as Task['effort'] }
  }

  function planRole(value: unknown): RoleId {
    if (!ROLE_IDS.includes(value as RoleId)) invalid(`role must be one of ${ROLE_IDS.join(', ')}`)
    return value as RoleId
  }

  function roleList(value: unknown): RoleId[] {
    if (!Array.isArray(value) || value.length > ROLE_IDS.length) return invalid('with must be a list of roles')
    return value.map((v) => (OPTIONAL_ROLES.includes(v as RoleId) ? (v as RoleId) : invalid(`with takes ${OPTIONAL_ROLES.join(', ')}`)))
  }

  function researchRoute(value: unknown): ResearchRoute {
    const route = str(value, 'route') as ResearchRoute
    if (!RESEARCH_ROUTES.includes(route)) invalid(`route must be one of ${RESEARCH_ROUTES.join(', ')}`)
    return route
  }

  function researchKind(value: unknown): ResearchKind {
    const kind = str(value, 'kind') as ResearchKind
    if (!RESEARCH_KINDS.includes(kind)) invalid('kind must be feature, bug, refactor or investigation')
    return kind
  }

  function checked<T>(fn: () => T): T {
    try {
      return fn()
    } catch (err) {
      invalid((err as Error).message)
    }
  }

  function parseIdList(value: unknown): string[] {
    if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) throw new Error('after must be a list of ids')
    return value as string[]
  }

  /** Session keys belong to known tasks or a standalone terminal opened here. */
  function requireSessionKey(sessionKey: unknown): string {
    const key = str(sessionKey, 'sessionKey')
    if (isStandaloneKey(key)) return key
    if (isCanvasKey(key)) {
      if (!canvas.knowsKey(key)) invalid(`unknown canvas session ${key}`)
      return key
    }
    if (isHabitatKey(key)) {
      if (!habitat.knowsKey(key)) invalid(`unknown habitat session ${key}`)
      return key
    }
    if (hostSessions.has(key)) return key
    requireTask(key.split(':')[0])
    return key
  }

  /** Join a session core started; never starts an agent itself. */
  async function attachOwnSession(payload: unknown, owns: (key: string) => boolean, cwdOf: (key: string) => string | null, exit: (key: string) => () => void): Promise<StartResult | null> {
    const p = obj<{ sessionKey: unknown; cols?: unknown; rows?: unknown }>(payload, 'payload')
    const key = requireSessionKey(p.sessionKey)
    if (!owns(key)) invalid('not a session of this page')
    const cwd = cwdOf(key)
    if (!cwd || !(await sessions.isAlive(key))) return null
    const cols = typeof p.cols === 'number' ? p.cols : undefined
    const rows = typeof p.rows === 'number' ? p.rows : undefined
    if (sessions.kind === 'pty') {
      if (cols && rows) sessions.resize(key, cols, rows)
      return { pid: 0, scrollback: sessions.scrollback(key), attached: true }
    }
    return sessions.start(key, { cwd, cols, rows, onExit: exit(key) })
  }

  function terminalDirectory(sessionKey: unknown): string {
    const key = requireSessionKey(sessionKey)
    const known = standaloneTerminals.get(key) ?? terminalDirectories.get(key)
    if (known) return known
    if (isCanvasKey(key)) return str(canvas.sessionCwd(key), 'directory')
    if (isHabitatKey(key)) return str(habitat.sessionCwd(key), 'directory')
    const own = hostSessions.get(key)
    if (own) return own.cwd
    if (isStandaloneKey(key)) {
      const saved = listTerminals().find((item) => item.sessionKey === key)
      if (saved?.taskId) {
        const task = requireTask(saved.taskId)
        return str(task.worktreePath ?? task.projectPath, 'directory')
      }
      return saved?.projectPath ?? os.homedir()
    }
    const task = requireTask(key.split(':')[0])
    return str(task.worktreePath ?? task.projectPath, 'directory')
  }

  /** The model a run uses: the card's own, else the one Jev picked for this run. */
  function launchModel(task: Task, route?: Task['jevRoute']): string | undefined {
    return taskModel(task) ?? route?.model
  }

  /** Resolve auto before launching; never pass the sentinel to an agent CLI. */
  function launchEffort(task: Task, route?: Task['jevRoute']): Task['effort'] {
    const effort = task.effort === 'auto' ? route?.effort : task.effort
    const model = models.findModel(taskAgent(task), launchModel(task, route))
    return model?.efforts ? clampEffort(effort, model.efforts) : effort
  }

  /** A route left `routing` by a crashed host decided nothing. */
  function settledRoute(task: Task): Task['jevRoute'] {
    return task.jevRoute?.status === 'routing' ? undefined : task.jevRoute
  }

  async function launchCommand(task: Task, intent: LaunchIntent, continuation?: string): Promise<string> {
    const settings = getSettings()
    const library = await libraryLaunchInfo(task.worktreePath)
    const boardCli = await boardCliLaunchInfo()
    const isContinuation = Boolean(continuation)
    const firstLaunch = !continuation && !intent.resume && intent.includeTaskPrompt !== false
    if (firstLaunch && task.dispatch && !task.dispatch.briefedAt) {
      continuation = nightShiftBrief(task, { canWrite: Boolean(boardCli?.cliPath) })
      updateTask(task.id, { dispatch: { ...task.dispatch, briefedAt: Date.now() } })
      if (columnOf(task.id) === 'in_progress') setTaskStatus(getStore(), { taskId: task.id, status: 'running', source: 'host' })
    } else if (firstLaunch && taskStatus(task) === 'ready' && columnOf(task.id) === 'in_progress') {
      // Started by hand instead of by the night shift: it is no longer waiting to go out.
      setTaskStatus(getStore(), { taskId: task.id, status: null, source: 'host' })
    }
    let route = settledRoute(task)
    // A continuation keeps the model and effort the card's run already settled on.
    const needsRoute = !isContinuation && (!taskModel(task) || task.effort === 'auto')
    if (needsRoute && !intent.resume && intent.includeTaskPrompt !== false) {
      let pending = routing.get(task.id)
      if (!pending) {
        const setRoute = (jevRoute: Task['jevRoute']): void => {
          updateTask(task.id, { jevRoute })
          bus.emit('state:changed', getState())
        }
        pending = (async () => {
          setRoute({ status: 'routing' })
          const candidateModels = (await (router.enabled === false
            ? models.get(taskAgent(task))
            : models.refresh(taskAgent(task)))).models
          const selected = await router.route(task, candidateModels, {
            // A master has no repo to read, only its notes folder.
            scout: !isRepolessTask(task),
            cwd: task.worktreePath,
            onPhase: (phase) => setRoute({ status: 'routing', phase }),
          })
          setRoute(selected)
          return selected
        })().catch((err) => {
          setRoute(undefined)
          throw err
        }).finally(() => routing.delete(task.id))
        routing.set(task.id, pending)
      }
      route = await pending
    }
    const preface = route?.context && route.scoutModel
      ? { model: route.scoutModel, context: route.context }
      : undefined
    return buildAgentCommand(
      { ...task, model: launchModel(task, route), effort: launchEffort(task, route) },
      settings.systemPrompt ?? '',
      {
        resume: intent.resume === true,
        includeTaskPrompt: intent.includeTaskPrompt !== false,
        library: library ?? undefined,
        boardCli,
        autoMode: task.autoMode ?? settings.autoMode,
        claudeFullscreen: settings.claudeFullscreen === true,
        eventsDir: eventsDirOf(task.id),
        preface,
        continuation,
        masterContext: masterContextOf(task),
      },
      task.workspacePath
    )
  }

  async function forkCommand(task: Task, forkSessionId: string): Promise<string> {
    const settings = getSettings()
    const route = settledRoute(task)
    return buildAgentCommand(
      { ...task, model: launchModel(task, route), effort: launchEffort(task, route) },
      settings.systemPrompt ?? '',
      {
        resume: true,
        forkSessionId,
        library: (await libraryLaunchInfo(task.worktreePath)) ?? undefined,
        boardCli: await boardCliLaunchInfo(),
        autoMode: task.autoMode ?? settings.autoMode,
        claudeFullscreen: settings.claudeFullscreen === true,
        masterContext: masterContextOf(task),
      },
      task.workspacePath
    ).replace(/\r$/, '')
  }

  async function forkConversation(taskId: string): Promise<{ sessionKey: string; forkSessionId: string; inWorkspace: boolean }> {
    const task = requireTask(taskId)
    if (taskAgent(task) !== 'claude') throw coded('NOT_SUPPORTED', '只有 Claude 卡片可以分岔對話')
    const cwd = task.worktreePath
    const mainSession = executorSessionId(task.id, task.runId)
    const ran = columnOf(task.id) === 'in_progress' && task.launchedAt != null && cwd
      && fs.existsSync(path.join(claudeProjectDir(home, cwd), `${mainSession}.jsonl`))
    if (!ran || !cwd) throw coded('NOT_RUNNING', '只有已經跑過的對話才能分岔：這張卡的 agent 還沒在進行中跑過')
    const forkSessionId = randomUUID()
    const sessionKey = `terminal_${randomUUID()}`
    const command = await forkCommand(task, forkSessionId)
    saveTerminal({
      sessionKey,
      title: `分岔：${task.title} #${forkTerminals(task.id).length + 1}`,
      ...(task.projectPath ? { projectPath: task.projectPath } : {}),
      taskId: task.id,
      forkSessionId,
    })
    const placed = placeInWorkspace(getTerminalLayouts().workspace[task.id], task.id, sessionKey)
    if (placed) setWorkspaceLayout(task.id, placed)
    standaloneTerminals.set(sessionKey, cwd)
    await sessions.start(sessionKey, { cwd, command })
    bus.emit('terminal:forked', { taskId: task.id, sessionKey, inWorkspace: Boolean(placed) })
    bus.emit('state:changed', getState())
    return { sessionKey, forkSessionId, inWorkspace: Boolean(placed) }
  }

  /**
   * A master's card reached Done and its base was synced: cards that waited on
   * it may start now (only for a master in auto mode, the one that may start
   * cards without the person), and a master whose cards are all Done is told.
   */
  async function carryOnAfterDone(taskId: string): Promise<void> {
    const task = findTask(taskId)
    if (!task?.masterId || columnOf(task.id) !== 'done') return
    const master = findTask(task.masterId)
    if (!master) return
    const board = getState().board
    const cards = (Object.values(board) as Task[][]).flat().filter((t) => t.masterId === master.id)
    if (cards.every((t) => columnOf(t.id) === 'done')) {
      notifier.allDone(master.id, cards.map((t) => t.id))
      return
    }
    if (columnOf(master.id) !== 'in_progress' || !(master.autoMode ?? getSettings().autoMode)) return
    // A night-prep master's cards go out with 下班派工, never one by one.
    if (master.nightPrep) return
    for (const next of readyDependents(board, master.id)) {
      try {
        await handlers['vibeflow:startTask'](next.id)
      } catch (err) {
        // Nobody is waiting on this call: the card goes back to Backlog with
        // the reason, and its master hears of it, unless provisioning did so.
        if (!findTask(next.id)?.launchError) returnUnstarted(next.id, (err as Error).message)
      }
    }
  }

  function masterContextOf(task: Task): MasterContext | undefined {
    const master = task.masterId ? findTask(task.masterId) : undefined
    if (!master) return undefined
    const siblings = (Object.values(getState().board) as Task[][]).flat()
      .filter((t) => t.masterId === master.id && t.id !== task.id)
      .map((t) => {
        const line = t.description?.split('\n').map((l) => l.trim()).find(Boolean)
        const summary = line && line.length > 80 ? `${line.slice(0, 80)}…` : line
        return { id: t.id, title: t.title, ...(summary ? { summary } : {}) }
      })
    return { master: { id: master.id, title: master.title }, siblings, ...(task.after?.length ? { after: task.after } : {}) }
  }

  /** With its links resolved, which is how an agent knows its own folder. */
  function physicalPath(dir: string): string {
    try {
      return fs.realpathSync(dir)
    } catch {
      return dir
    }
  }

  function claudeSessionFile(cwd: string, sessionId: string): string {
    // Claude stores each session at ~/.claude/projects/<cwd-with-non-alphanumerics-as-dashes>/<id>.jsonl.
    const munged = cwd.replace(/[^a-zA-Z0-9]/g, '-')
    return path.join(os.homedir(), '.claude', 'projects', munged, `${sessionId}.jsonl`)
  }

  function installFor(projectPath: string, worktreePath: string): Promise<InstallResult> {
    return installDependencies(worktreePath, () => npmInstallsFor(projectPath, worktreePath))
  }

  async function removeSettledWorktree(projectPath: string, worktreePath: string): Promise<void> {
    await cancelInstall(worktreePath)
    await removeWorktree(projectPath, worktreePath)
  }

  async function removeTaskWorktree(task: Task): Promise<void> {
    if (!task.projectPath || !task.worktreePath || task.inPlace) return
    await cancelInstall(task.worktreePath)
    const live = !task.noBranch && fs.existsSync(task.worktreePath) ? await checkedOutBranch(task.worktreePath) : null
    await removeWorktree(task.projectPath, task.worktreePath)
    deleteArtifacts(task.workspacePath ?? path.dirname(task.worktreePath), task.worktreePath)
    if (task.noBranch) return
    const own = task.branch || fallbackBranchName(task.id)
    await deleteBranch(task.projectPath, own)
    if (live && live !== own && live !== task.baseBranch && task.provisionedAt) {
      await deleteBranchCreatedSince(task.projectPath, live, task.provisionedAt)
    }
  }

  function columnOf(taskId: string): ColumnId | null {
    const board = getState().board
    return COLUMNS.find((col) => board[col].some((t) => t.id === taskId)) ?? null
  }

  // One provisioning per card at a time: the agent launch and a shell tab can
  // both ask while `fetch` or an install is still running.
  const provisioning = new Map<string, Promise<Task>>()
  // One provisioning per project at a time (agent-pipeline D14): two cards of
  // a repo starting together would both see a branch name as free.
  const projectQueue = new Map<string, Promise<unknown>>()

  function provisionInTurn(task: Task): ReturnType<typeof provisionTaskWorktree> {
    return inProjectTurn(task.projectPath || task.id, () => provisionTaskWorktree(task))
  }

  function inProjectTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const mine = (projectQueue.get(key) ?? Promise.resolve()).catch(() => {}).then(fn)
    const tail = mine.catch(() => {})
    projectQueue.set(key, tail)
    void tail.then(() => { if (projectQueue.get(key) === tail) projectQueue.delete(key) })
    return mine
  }

  /**
   * A card's branch is cut from its base when it first runs, so the start point
   * is the base as it is then, not when the card was written. A failed attempt
   * sends the card back to Backlog unstarted, where it can be edited and retried.
   */
  function ensureProvisioned(task: Task): Promise<Task> {
    const pending = provisioning.get(task.id)
    if (pending) return pending
    if (!unprepared(task)) return Promise.resolve(task)
    const run = (async () => {
      if (!task.worktreePath) {
        try {
          updateTask(task.id, { ...(await provisionInTurn(task)), launchError: undefined })
          bus.emit('state:changed', getState())
        } catch (err) {
          returnUnstarted(task.id, (err as Error).message)
          throw err
        }
      }
      await installPending(task.id)
      const provisioned = findTask(task.id)
      if (!provisioned) throw new Error('找不到要執行的任務')
      return provisioned
    })().finally(() => provisioning.delete(task.id))
    provisioning.set(task.id, run)
    return run
  }

  function unprepared(task: Task): boolean {
    return !task.worktreePath || task.dependencies?.status === 'pending'
  }

  /** Outside the project's turn, so cards of one project install side by side. */
  async function installPending(taskId: string): Promise<void> {
    const task = findTask(taskId)
    if (task?.dependencies?.status !== 'pending' || !task.projectPath || !task.worktreePath) return
    const result = await installFor(task.projectPath, task.worktreePath)
    // Left pending: whoever starts the card next installs again.
    if (result.status === 'cancelled') throw new Error('依賴安裝已取消')
    updateTask(taskId, { dependencies: result.status === 'failed' ? result : undefined })
    bus.emit('state:changed', getState())
  }

  function returnUnstarted(taskId: string, launchError: string): void {
    const current = findTask(taskId)
    if (!current) return
    const board = getState().board
    const next: BoardState = {
      backlog: [
        { ...current, launchedAt: undefined, launchError },
        ...board.backlog.filter((t) => t.id !== taskId),
      ],
      in_progress: board.in_progress.filter((t) => t.id !== taskId),
      done: board.done.filter((t) => t.id !== taskId),
    }
    setBoard(next)
    bus.emit('state:changed', getState())
    notifier.launchFailed(taskId, launchError)
  }

  let folderDialog: Promise<PickFolderResult> | null = null

  const github = createGithubService({
    run: ghRunner,
    authStatus: githubAuthStatus ?? getGitHubCliAuthStatus,
    repoOf: async (projectPath) => parseGithubRepo((await getGitInfo(projectPath)).remoteUrl),
    branchOf: async (task) => {
      const worktree = gitWorktree(task)
      return worktree && fs.existsSync(worktree) ? checkedOutBranch(worktree) : null
    },
  })
  /** A canvas task's PR: by number once it has one, else by the branch its worktree has checked out. */
  /** A finished 工廠 task's range, resolved from the task alone: the frontend names the task, never a path or ref. */
  function canvasTask(taskId: unknown): CanvasTask {
    const task = readCanvas().tasks.find((t) => t.id === str(taskId, 'taskId'))
    if (!task) invalid(`unknown canvas task ${String(taskId)}`)
    return task
  }

  /** A task's whole change: its worktree while it has one, else its branch or its PR. */
  function canvasRange(taskId: unknown): RangeInput {
    const task = canvasTask(taskId)
    const worktree = task.worktreePath && fs.existsSync(task.worktreePath) ? task.worktreePath : undefined
    return { projectPath: task.projectPath, worktree, baseSha: task.baseSha, branch: task.branch, prUrl: task.pr?.url, runGh: (args) => (ghRunner ?? defaultGhRunner)(args) }
  }

  const canvasArtifactsDir = (taskId: unknown) => path.join(taskDir(canvasTask(taskId).id), 'artifacts')

  /** Files attached to new work: sizes are checked before anything is written. */
  function canvasAttachments(value: unknown): AttachmentInput[] {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.length > MAX_CANVAS_ATTACHMENTS) invalid(`attachments must be a list of at most ${MAX_CANVAS_ATTACHMENTS} files`)
    return value.map((raw) => {
      const f = obj<{ name: unknown; mime?: unknown; dataBase64: unknown }>(raw, 'attachment')
      const dataBase64 = str(f.dataBase64, 'dataBase64')
      const name = str(f.name, 'name')
      if (dataBase64.length > (MAX_CANVAS_ATTACHMENT_BYTES * 4) / 3 + 4) invalid(`附件「${name}」超過 10 MB`)
      return { name, mime: typeof f.mime === 'string' ? f.mime : '', dataBase64 }
    })
  }

  function canvasPrSource(taskId: string): PrSource | null {
    const task = readCanvas().tasks.find((t) => t.id === taskId)
    if (!task) invalid(`unknown canvas task ${taskId}`)
    if (!task.pr && !(task.branch && task.provisionedAt)) return null
    const worktree = task.worktreePath
    return {
      key: `canvas:${task.id}`,
      projectPath: task.projectPath,
      ...(task.pr ? { number: task.pr.number } : {}),
      branch: async () => (worktree && fs.existsSync(worktree) ? await checkedOutBranch(worktree).catch(() => null) : null) || task.branch,
    }
  }
  const jira = createJiraService({
    run: acliRunner,
    authStatus: jiraAuthStatus ?? (() => getJiraAuthStatus(acliRunner)),
    pointFields: () => getSettings().jira?.storyPointsFields?.length ? getSettings().jira!.storyPointsFields! : DEFAULT_POINT_FIELDS,
  })

  async function startTaskSession(requested: Task, key: string, p: PtyStartPayload, continuation?: string) {
    // Only a launch provisions; a shell asked for meanwhile waits for it. A
    // shell must never fall back to the project checkout — work done there
    // would land on whatever branch the project has out.
    const pending = provisioning.get(requested.id)
    const task = p.launch || (requested.worktreePath && unprepared(requested)) ? await ensureProvisioned(requested) : pending ? await pending : requested
    const cwd = task.worktreePath
    if (!cwd) throw new Error('任務尚未開始執行，還沒有 worktree')
    let command: string | undefined
    let fresh = p.fresh === true
    if (p.launch) {
      const intent = obj<LaunchIntent>(p.launch, 'launch')
      // An agent that is still running is re-attached, not restarted with
      // --resume on top of itself.
      if (intent.resume && (await sessions.isAlive(key))) {
        fresh = false
      } else {
        command = (await launchCommand(task, intent, continuation)).replace(/\r$/, '')
        // Told during the run before this one; its agent has had time to install by itself.
        if (requested.dependencies?.status === 'failed') updateTask(task.id, { dependencies: undefined })
        // Until this launch's hooks say they read the inbox, messages are typed.
        if (key === task.id) prepareInbox(inboxDir(cwd))
      }
    }
    if (p.launch) ensureTaskArtifactDirs(task)
    if (command) bus.emit('pty:reset', { sessionKey: key })
    const result = await sessions.start(key, {
      cwd,
      command,
      fresh,
      cols: typeof p.cols === 'number' ? p.cols : undefined,
      rows: typeof p.rows === 'number' ? p.rows : undefined,
      // Session ended (natural exit included), so stop its watcher.
      onExit: () => {
        unwatchSubAgents(key)
      },
    })
    terminalDirectories.set(key, cwd)
    watchSubAgents(key, cwd, (subAgents) => {
      bus.emit('subagents:update', { taskId: task.id, subAgents })
    })
    // Only the card's own launch decides what run is being followed; a
    // shell tab must not retarget it.
    if (p.launch) {
      const current = findTask(task.id)
      if (current) trackProgress(current)
    }
    return result
  }

  /** A running agent nobody has re-attached since the host started cannot be typed into yet. */
  async function attachAgent(taskId: string): Promise<void> {
    const task = findTask(taskId)
    if (task && sessions.isAttached?.(taskId) === false) await startTaskSession(task, taskId, { taskId })
  }

  /** What a card runs (or will run) on, so a master sees what Jev chose for its cards. */
  function launchChoice(task: Task): Pick<TaskSummary, 'model' | 'effort'> {
    const route = settledRoute(task)
    const model = launchModel(task, route)
    const effort = launchEffort(task, route)
    return {
      ...(model ? { model } : {}),
      ...(effort && effort !== 'auto' ? { effort } : {}),
    }
  }

  function tagNames(task: Task): string[] {
    const defs = getState().tags ?? []
    return (task.tags ?? []).flatMap((id) => defs.find((t) => t.id === id)?.name ?? [])
  }

  async function summarizeTasks(filter: { masterId?: string; taskId?: string }): Promise<TaskSummary[]> {
    const board = getState().board
    const alive = new Set(await sessions.list())
    const summaries: TaskSummary[] = []
    for (const column of COLUMNS) {
      for (const task of board[column]) {
        if (filter.taskId && task.id !== filter.taskId) continue
        if (filter.masterId && task.masterId !== filter.masterId) continue
        if (column === 'in_progress' && !progress.isTracking(task.id)) trackProgress(task)
        const snapshot = progress.isTracking(task.id) ? progress.snapshot(task.id) : null
        const todos = snapshot?.todos
        const current = todos?.find((t) => t.status === 'in_progress')
        const pr = task.outcome?.pr
        const waiting = task.worktreePath ? pendingMessages(inboxDir(task.worktreePath)) : 0
        summaries.push({
          id: task.id,
          title: task.title,
          column,
          ...(task.role ? { role: task.role } : {}),
          ...(task.masterId ? { masterId: task.masterId } : {}),
          ...(task.after?.length ? { after: task.after } : {}),
          ...(task.projects?.length ? { projects: task.projects } : {}),
          ...(task.projectName ? { projectName: task.projectName } : {}),
          ...(task.branch ? { branch: task.branch } : {}),
          ...launchChoice(task),
          running: alive.has(task.id),
          ...(task.launchedAt ? { launchedAt: task.launchedAt } : {}),
          ...(task.launchError ? { launchError: task.launchError } : {}),
          ...(todos ? {
            todos: {
              done: todos.filter((t) => t.status === 'completed').length,
              total: todos.length,
              ...(current ? { current: current.activeForm ?? current.content } : {}),
            },
          } : {}),
          ...(snapshot ? { activity: snapshot.activity } : {}),
          ...(waiting ? { inbox: waiting } : {}),
          ...(pr ? { pr: { number: pr.number, url: pr.url, state: pr.state } } : {}),
          ...(tagNames(task).length ? { tags: tagNames(task) } : {}),
          ...(taskStatus(task) ? { status: taskStatus(task)! } : {}),
          ...(task.statusNote?.reason && task.statusNote.status === taskStatus(task) ? { statusReason: task.statusNote.reason } : {}),
          ...(task.quotaWait?.resetsAt ? { quotaResetsAt: task.quotaWait.resetsAt } : {}),
          ...(task.outcome ? {
            outcome: {
              commits: task.outcome.commits.length,
              files: task.outcome.files.length,
              additions: task.outcome.additions,
              deletions: task.outcome.deletions,
            },
          } : {}),
        })
      }
    }
    return summaries
  }

  function removeFolderWhenFree(folder: string, attempt = 0): void {
    try {
      fs.rmSync(folder, { recursive: true, force: true })
    } catch (error) {
      if (attempt >= 30) {
        console.warn(`[vibeflow] could not remove ${folder}: ${(error as Error).message}`)
        return
      }
      setTimeout(() => removeFolderWhenFree(folder, attempt + 1), 1000).unref()
    }
  }

  const handlers: CoreHandlers = {
    'vibeflow:getState': () => getState(),

    // A card's progress right now (todo list, usage, activity), for a frontend
    // that just connected; 'progress:update' carries every later change. Null
    // when the card has no transcript yet or is not running.
    'progress:get': (taskId): TaskProgress | null => {
      const task = requireTask(taskId)
      if (!progress.isTracking(task.id)) {
        if (columnOf(task.id) !== 'in_progress') return null
        trackProgress(task)
      }
      return progress.snapshot(task.id)
    },
    'app:getVersion': () => version,

    'vibeflow:setBoard': (board) => {
      setBoard(validBoard(board))
      scheduleRelease()
      return getState()
    },

    'vibeflow:setRelease': (payload) => {
      const p = obj<{ enabled: unknown }>(payload, 'payload')
      if (typeof p.enabled !== 'boolean') invalid('enabled must be a boolean')
      return setRelease(p.enabled)
    },

    // Batch reports, newest first; the text of one.
    'reports:list': () => getStore().get('reports') ?? [],
    'reports:read': (reportId) => {
      if (!isReportId(reportId)) invalid('reportId must be a report id')
      return readReport(path.dirname(getStorePath()), getStore().get('reports') ?? [], reportId)
    },

    'vibeflow:setSettings': (patch) => {
      const { appearance: _appearance, ...value } = obj<Partial<AppSettings>>(patch, 'patch')
      if (value.claudeFullscreen !== undefined && typeof value.claudeFullscreen !== 'boolean') invalid('claudeFullscreen must be a boolean')
      if (value.tmuxPromptDismissed !== undefined && typeof value.tmuxPromptDismissed !== 'boolean') invalid('tmuxPromptDismissed must be a boolean')
      if (value.experimental !== undefined) {
        const { agentHabitat } = obj<{ agentHabitat?: unknown }>(value.experimental, 'experimental')
        if (agentHabitat !== undefined && typeof agentHabitat !== 'boolean') invalid('experimental.agentHabitat must be a boolean')
      }
      if (value.jira !== undefined) {
        const fields = obj<{ storyPointsFields?: unknown }>(value.jira, 'jira')?.storyPointsFields
        if (fields !== undefined && (!Array.isArray(fields) || !fields.every((field) => typeof field === 'string' && /^customfield_\d+$/.test(field)))) invalid('jira.storyPointsFields must contain customfield IDs')
        jira.clear()
      }
      setSettings(value)
      return getState()
    },

    'appearance:setBackground': (payload) => {
      const p = obj<{ mime: unknown; dataBase64: unknown }>(payload, 'payload')
      const ext = writeBackground(path.dirname(getStorePath()), { mime: str(p.mime, 'mime'), dataBase64: str(p.dataBase64, 'dataBase64') })
      const current = resolveAppearanceSettings(getSettings())
      setSettings({ appearance: { visibility: current.visibility, background: { ext, version: Date.now() } } })
      bus.emit('state:changed', getState())
      return getState()
    },
    'appearance:clearBackground': () => {
      removeBackground(path.dirname(getStorePath()))
      setSettings({ appearance: { visibility: resolveAppearanceSettings(getSettings()).visibility } })
      bus.emit('state:changed', getState())
      return getState()
    },
    'appearance:setVisibility': (value) => {
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) invalid('visibility must be a number from 0 to 100')
      const current = resolveAppearanceSettings(getSettings())
      setSettings({ appearance: { ...(current.background ? { background: current.background } : {}), visibility: Math.round(value) } })
      bus.emit('state:changed', getState())
      return getState()
    },

    'settings:jevKeyStatus': () => jevKeyStatus(),
    'settings:saveJevApiKey': (payload) => {
      const p = obj<{ apiKey: unknown }>(payload, 'payload')
      return saveJevApiKey(str(p.apiKey, 'apiKey'))
    },
    'settings:removeJevApiKey': () => removeJevApiKey(),

    'settings:githubAuthStatus': () => getGitHubCliAuthStatus(),
    'settings:startGithubAuthLogin': () => {
      startGitHubCliLogin((payload) => bus.emit('github-auth:event', payload))
    },
    'settings:cancelGithubAuthLogin': () => {
      cancelGitHubCliLogin()
    },
    'settings:logoutGithubAuth': () => logoutGitHubCli(),

    // Open Issues/PRs of the board's GitHub repos that involve the signed-in
    // `gh` user; cached per repo, `force` refetches.
    'github:inbox': async (payload) => {
      const p = payload === undefined ? {} : obj<{ force?: unknown }>(payload, 'payload')
      return github.inbox(getState().board, { force: p.force === true })
    },
    'github:taskLinks': async (payload) => {
      const p = payload === undefined ? {} : obj<{ force?: unknown }>(payload, 'payload')
      return github.taskLinks(getState().board, { force: p.force === true })
    },
    // A running card's PR for its workspace panel; the frontend decides when to ask.
    'github:prPanel': async (payload) => {
      const p = obj<{ taskId?: unknown; force?: unknown }>(payload, 'payload')
      return github.prPanel(requireTask(p.taskId), { force: p.force === true })
    },
    'github:markPrReady': async (taskId) => github.markPrReady(requireTask(taskId)),
    'jira:authStatus': () => (jiraAuthStatus ?? (() => getJiraAuthStatus(acliRunner)))(),
    'settings:startJiraAuthLogin': () => {
      startJiraLogin((event) => {
        if (event.type === 'success') jira.clear()
        bus.emit('jira-auth:event', event)
      }, acliRunner)
    },
    'settings:cancelJiraAuthLogin': () => cancelJiraLogin(),
    'settings:inputJiraAuthLogin': (payload) => inputJiraLogin(str(payload, 'input').slice(0, 1000)),
    'settings:logoutJiraAuth': async () => {
      const status = await logoutJira(acliRunner)
      jira.clear()
      bus.emit('jira-auth:event', { type: 'signed-out', status })
      return status
    },
    'jira:inbox': (payload) => {
      const p = payload === undefined ? {} : obj<{ force?: unknown; scope?: unknown }>(payload, 'payload')
      if (p.scope !== undefined && p.scope !== 'sprint' && p.scope !== 'all') {
        throw Object.assign(new Error('Invalid Jira scope'), { code: 'INVALID_REQUEST' })
      }
      return jira.inbox({ force: p.force === true, scope: p.scope })
    },

    'env:detectAgents': () => detectAgents(),

    'agents:listModels': (payload) => {
      const { agentId: rawId, refresh } = obj<{ agentId: unknown; refresh?: unknown }>(payload, 'payload')
      const id = agentId(rawId)
      return refresh === true ? models.refresh(id) : models.get(id)
    },

    // A task does not exist yet when a project is picked, so these two are the
    // ones that must take a path. They only inspect or `git init` it.
    'git:getInfo': (projectPath) => getGitInfo(str(projectPath ?? '', 'projectPath')),
    'git:initRepository': async (projectPath) => {
      const p = str(projectPath, 'projectPath')
      if (!p) throw new Error('尚未選擇專案資料夾')
      await initRepository(p)
      return getGitInfo(p)
    },

    'projects:listRecent': () => listRecentProjects(getStore()),
    // `vibeflow open <path>` while a host runs: only the host writes the store.
    'projects:record': (projectPath) => {
      const p = path.resolve(str(projectPath, 'projectPath'))
      if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) invalid(`not a directory: ${p}`)
      recordRecentProject(getStore(), p)
      return listRecentProjects(getStore())
    },

    'vibeflow:createTask': async (payload) => {
      const p = obj<CreateTaskPayload>(payload, 'payload')
      if (p.role !== undefined && p.role !== 'master') invalid('unknown role')
      if (p.role !== 'master') {
        if (!p.projectPath) throw new Error('尚未選擇專案資料夾')
        str(p.projectPath, 'projectPath')
      }
      if (p.workDir !== undefined) str(p.workDir, 'workDir')
      if (p.nightPrep !== undefined && typeof p.nightPrep !== 'boolean') invalid('nightPrep must be a boolean')
      if (p.masterId !== undefined) str(p.masterId, 'masterId')
      if (p.after !== undefined) strList(p.after, 'after')
      if (p.projects !== undefined) strList(p.projects, 'projects')
      str(p.title ?? '', 'title')
      if (p.effort !== undefined && !AGENT_EFFORTS.includes(p.effort)) invalid('unknown effort')
      if (p.agentCli !== undefined && !AGENT_IDS.includes(p.agentCli)) invalid('unknown agent')
      if (p.github !== undefined && !isGithubRef(p.github)) invalid('github must be an issue or pr ref on github.com')
      if (p.jira !== undefined && !isJiraRef(p.jira)) invalid('jira must be a Jira ticket ref')
      if (p.createBranch !== undefined && typeof p.createBranch !== 'boolean') invalid('createBranch must be a boolean')
      if (p.tasteScoringOff !== undefined && typeof p.tasteScoringOff !== 'boolean') invalid('tasteScoringOff must be a boolean')
      const { task } = await createTaskFromInput({
        projectPath: p.projectPath,
        role: p.role,
        workDir: p.workDir,
        nightPrep: p.nightPrep,
        masterId: p.masterId,
        after: p.after,
        projects: p.projects,
        title: p.title,
        description: p.description,
        baseBranch: p.baseBranch,
        branch: p.branch,
        mode: p.mode,
        createBranch: p.createBranch,
        agentCli: p.agentCli,
        model: p.model,
        effort: p.effort,
        autoMode: p.autoMode,
        tasteScoringOff: p.tasteScoringOff,
        attachments: p.attachments,
        github: p.github,
        jira: p.jira,
      }, { translateTitle: titleTranslator })
      return { state: getState(), task }
    },

    'vibeflow:removeTask': (taskId) => {
      const id = requireTask(taskId).id
      progress.untrack(id)
      removeTask(id)
      return getState()
    },

    // Discard everything the last run left behind — the PTY session, the
    // sub-agent timeline, the conversation id, the code it changed, its artifacts
    // and its legacy decision record — so the next launch starts over as if the card
    // were new. Launching again is the caller's decision.
    'vibeflow:resetTaskRun': async (taskId) => {
      const task = requireTask(taskId)
      if ((isRepolessTask(task) || task.inPlace) && task.worktreePath) {
        // A master's or in-place card's folder is not under version control: only the run's
        // by-products are discarded, never files the user keeps there.
        await teardownTask(task.id)
        if (task.workspacePath) deleteArtifacts(task.workspacePath, task.worktreePath)
        resetSubAgents(task.worktreePath)
        const usage = usageThroughCurrentRun(task)
        progress.untrack(task.id)
        updateTask(task.id, { launchedAt: Date.now(), runId: randomUUID(), jevRoute: undefined, ...(usage ? { usage } : {}) })
        const reset = findTask(task.id)
        if (!reset) throw new Error('找不到要重置的任務')
        bus.emit('subagents:update', { taskId: task.id, subAgents: [] })
        return { state: getState(), task: reset }
      }
      if (!task.worktreePath) {
        // Never provisioned: no code, artifacts or sub-agents to discard.
        await teardownTask(task.id)
        progress.untrack(task.id)
        updateTask(task.id, { launchedAt: Date.now(), runId: randomUUID(), jevRoute: undefined })
        const reset = findTask(task.id)
        if (!reset) throw new Error('找不到要重置的任務')
        return { state: getState(), task: reset }
      }
      if (!task.baseBranch) throw new Error('任務沒有記錄 base branch，無法還原 worktree')
      await teardownTask(task.id)
      await resetWorktreeToBase(task.worktreePath, task.baseBranch)
      const workspacePath = task.workspacePath ?? path.dirname(task.worktreePath)
      deleteArtifacts(workspacePath, task.worktreePath)
      deleteDecisions(workspacePath, decisionsKey(task.worktreePath, task.branch))
      resetSubAgents(task.worktreePath)
      // The tokens are spent even though the work is thrown away.
      const usage = usageThroughCurrentRun(task)
      progress.untrack(task.id)
      updateTask(task.id, { launchedAt: Date.now(), runId: randomUUID(), jevRoute: undefined, ...(usage ? { usage } : {}) })
      const reset = findTask(task.id)
      if (!reset) throw new Error('找不到要重置的任務')
      bus.emit('subagents:update', { taskId: task.id, subAgents: [] })
      return { state: getState(), task: reset }
    },

    // Edit an existing card's fields. Only a Backlog card is editable: once it
    // runs, what it was asked to do and where it does it are history. The
    // git-bound fields (project, base, branch) are just stored — the worktree is
    // built when the card starts. A Backlog card that already has one (made
    // before provisioning moved to launch, or returned from a run) gives it up,
    // but only while it holds no changes.
    'vibeflow:updateTask': async (payload) => {
      const p = obj<UpdateTaskPayload>(payload, 'payload')
      const existing = requireTask(p.taskId)
      if (columnOf(existing.id) !== 'backlog') {
        throw new Error('只有待辦的任務可以編輯')
      }
      if (p.effort !== undefined && !AGENT_EFFORTS.includes(p.effort)) invalid('unknown effort')
      let masterPatch: Partial<Task> = {}
      if (p.masterId !== undefined) {
        if (p.masterId !== null) {
          if (isMasterTask(existing)) invalid('a master cannot belong to another master')
          assertMasterRef(getState().board, str(p.masterId, 'masterId'), existing.id)
        }
        const masterId = p.masterId || undefined
        // Waits only hold among one master's cards.
        masterPatch = masterId === existing.masterId ? {} : { masterId, after: undefined }
      }
      if (p.projects !== undefined) {
        if (!isMasterTask(existing)) invalid('only a master has related projects')
        const projects = await resolveProjects(strList(p.projects, 'projects'))
        masterPatch = { ...masterPatch, projects: projects.length ? projects : undefined }
      }
      if (p.nightPrep !== undefined) {
        if (!isMasterTask(existing)) invalid('only a master has night prep')
        if (typeof p.nightPrep !== 'boolean') invalid('nightPrep must be a boolean')
        masterPatch = { ...masterPatch, nightPrep: p.nightPrep || undefined }
      }
      let gitPatch: Partial<Task> = {}
      const nextProject = isRepolessTask(existing) ? undefined : p.projectPath || existing.projectPath
      const nextBranch = p.branch === undefined || existing.noBranch ? '' : str(p.branch, 'branch').trim()
      const projectChanged = Boolean(p.projectPath && p.projectPath !== existing.projectPath)
      const baseChanged = p.baseBranch != null && p.baseBranch !== (existing.baseBranch ?? null)
      const branchChanged = Boolean(nextBranch && nextBranch !== existing.branch)
      if (nextProject && (projectChanged || baseChanged || branchChanged)) {
        if (existing.worktreePath && !existing.inPlace) {
          // Only the count matters here, so use the entry list — it reads no
          // blob content and skips the network fetch.
          const diff = await getWorktreeDiffEntries(
            existing.worktreePath,
            existing.baseBranch ?? 'HEAD',
            { fetch: false }
          )
          if (diff.length > 0) {
            throw new Error('目前 worktree 已有變更，無法更換專案資料夾、基準分支或分支名稱')
          }
        }
        const info = await getGitInfo(nextProject)
        if (!info.isRepo && !existing.noBranch) throw new Error('目標資料夾不是 git repository')
        const projectName = path.basename(nextProject)
        const workspacePath = projectWorkstationPath(resolveWorkstationPath(getSettings()), projectName)
        // Free the old branch first, so renaming back to it is not reported as taken.
        await teardownTask(existing.id)
        await removeTaskWorktree(existing)
        if (branchChanged) await assertBranchAvailable(nextProject, workspacePath, nextBranch)
        recordRecentProject(getStore(), nextProject)
        gitPatch = {
          projectPath: nextProject,
          projectName,
          workspacePath,
          baseBranch: info.isRepo
            ? (p.baseBranch ?? (projectChanged ? null : existing.baseBranch)) ||
              info.defaultBase ||
              info.currentBranch ||
              undefined
            : undefined,
          inPlace: existing.noBranch && !info.isRepo ? true : undefined,
          ...(branchChanged ? { branch: nextBranch, branchExplicit: true } : {}),
          worktreePath: undefined,
          pushed: undefined,
          provisionedAt: undefined,
          dependencies: undefined,
          launchedAt: undefined,
        }
      }
      updateTask(existing.id, {
        launchError: undefined,
        title: (p.title ?? '').trim() || `Task ${existing.id}`,
        description: p.description?.trim() || undefined,
        agentCli: p.agentCli,
        model: p.model || undefined,
        jevRoute: undefined,
        effort: p.effort,
        autoMode: p.autoMode,
        ...masterPatch,
        ...gitPatch,
      })
      return getState()
    },

    'vibeflow:moveTask': (payload) => {
      const p = obj<{ taskId: unknown; beforeId: unknown }>(payload, 'payload')
      const task = requireTask(p.taskId)
      const beforeId = p.beforeId === null ? null : requireTask(p.beforeId).id
      moveTaskFromInput({ taskId: task.id, beforeId })
      return getState()
    },

    'tags:create': (payload) => {
      const p = obj<{ name: unknown; color?: unknown }>(payload, 'payload')
      createTag(getStore(), { name: str(p.name, 'name'), color: p.color })
      return getState()
    },

    'tags:update': (payload) => {
      const p = obj<{ tagId: unknown; name?: unknown; color?: unknown }>(payload, 'payload')
      updateTag(getStore(), str(p.tagId, 'tagId'), {
        name: p.name === undefined ? undefined : str(p.name, 'name'),
        color: p.color,
      })
      return getState()
    },

    'tags:delete': (tagId) => {
      deleteTag(getStore(), str(tagId, 'tagId'))
      return getState()
    },

    // Unlike the rest of a card, its tags stay editable while it runs: they
    // record what the work is waiting on, which changes as it goes.
    'vibeflow:setTaskTags': (payload) => {
      const p = obj<{ taskId: unknown; add?: unknown; remove?: unknown }>(payload, 'payload')
      const task = requireTask(p.taskId)
      setTaskTagsWithStatus(getStore(), {
        taskId: task.id,
        add: p.add === undefined ? undefined : strList(p.add, 'add'),
        remove: p.remove === undefined ? undefined : strList(p.remove, 'remove'),
      })
      bus.emit('state:changed', getState())
      return getState()
    },

    // A card's reserved status (null clears it), as `task status --set` writes it.
    'vibeflow:setTaskStatus': (payload) => {
      const p = obj<{ taskId: unknown; status: unknown; reason?: unknown }>(payload, 'payload')
      const task = requireTask(p.taskId)
      setTaskStatus(getStore(), {
        taskId: task.id,
        status: p.status === null ? null : str(p.status, 'status'),
        reason: p.reason === undefined ? undefined : str(p.reason, 'reason').slice(0, 2000),
        source: 'user',
      })
      bus.emit('state:changed', getState())
      return getState()
    },

    // The frontend says what to run (the task's agent, resumed or not, or a
    // plain shell); core builds the command. No channel accepts a command
    // string or a cwd, so a connected client cannot run anything else.
    'pty:start': async (payload) => {
      const p = obj<PtyStartPayload>(payload, 'payload')
      const requested = requireTask(p.taskId)
      return startTaskSession(requested, sessionKeyFor(requested.id, p.sessionKey), p)
    },

    // What dragging a card into In Progress does, without a frontend: the card
    // moves, provisions and starts its agent here, so whoever opens it later
    // attaches to a run that is already going. This is how a master starts the
    // cards it dispatched.
    'vibeflow:startTask': (taskId) => startTask(str(taskId, 'taskId')),

    // A running card carries on in a new agent session: same worktree and branch,
    // nothing discarded, first message built by core from the card's own facts.
    // Only an id and `force` come from the client — never the brief's text.
    'vibeflow:continueTask': async (payload) => {
      const p = obj<{ taskId: unknown; force?: unknown }>(payload, 'payload')
      if (p.force !== undefined && typeof p.force !== 'boolean') invalid('force must be a boolean')
      return continueTask(str(p.taskId, 'taskId'), p.force === true)
    },

    // Every card on the board, or one master's cards, as the CLI and a master's
    // agent read them.
    'task:summaries': (payload) => {
      const p = payload === undefined || payload === null ? {} : obj<{ masterId?: unknown; taskId?: unknown }>(payload, 'payload')
      return summarizeTasks({
        masterId: p.masterId === undefined ? undefined : requireTask(p.masterId).id,
        taskId: p.taskId === undefined ? undefined : requireTask(p.taskId).id,
      })
    },

    // One card's agent talks to another's: a master to its own cards, a card to
    // its master, nothing else — cards coordinate through their master.
    'vibeflow:replyToTask': async (payload) => {
      const p = obj<{ taskId: unknown; text: unknown }>(payload, 'payload')
      const { id } = requireTask(p.taskId)
      const text = str(p.text, 'text').trim()
      if (!text) invalid('text must not be empty')
      if (text.length > MAX_MESSAGE_LENGTH) invalid(`text must be at most ${MAX_MESSAGE_LENGTH} characters`)
      if (!(await sessions.isAlive(id))) throw coded('NOT_RUNNING', 'agent 沒有在執行，請打開終端機接續')
      await attachAgent(id)
      const unready = await mailbox.unready(id)
      if (unready) throw coded('NOT_READY', REPLY_REFUSED[unready])
      // Framed: text that starts with ! or / would be run by Claude Code itself.
      const { via } = await mailbox.deliver(id, frameMessage('person', text))
      return { via }
    },
    'vibeflow:sendMessage': async (payload) => {
      const p = obj<{ from: unknown; to: unknown; text: unknown; force?: unknown }>(payload, 'payload')
      const from = findTask(str(p.from, 'from'))
      const to = findTask(str(p.to, 'to'))
      if (!from || !to) throw coded('UNKNOWN_TASK', `unknown task ${!from ? String(p.from) : String(p.to)}`)
      const related = (isMasterTask(from) && to.masterId === from.id) || (isMasterTask(to) && from.masterId === to.id)
      if (!related) throw coded('NOT_RELATED', '只有 master 與它自己的卡片之間可以互傳訊息')
      const text = str(p.text, 'text').trim()
      if (!text) invalid('text must not be empty')
      if (text.length > MAX_MESSAGE_LENGTH) invalid(`text must be at most ${MAX_MESSAGE_LENGTH} characters`)
      if (!(await sessions.isAlive(to.id))) throw coded('NOT_RUNNING', `卡片 ${to.id} 的 agent 沒有在執行`)
      await attachAgent(to.id)
      const { queuedMs, via } = await mailbox.deliver(to.id, frameMessage({ id: from.id, title: from.title }, text), { force: p.force === true })
      return { delivered: true, queuedMs, via }
    },

    'terminal:start': async (payload) => {
      const p = obj<StandaloneTerminalPayload>(payload, 'payload')
      const key = str(p.sessionKey, 'sessionKey')
      if (!STANDALONE_KEY.test(key)) invalid('invalid standalone terminal key')
      if (p.taskId && p.projectPath) invalid('provide taskId or projectPath, not both')
      const saved = listTerminals().find((t) => t.sessionKey === key)
      if (saved && (saved.taskId ? saved.taskId !== p.taskId : saved.projectPath !== p.projectPath)) {
        invalid('terminal key already belongs to another directory')
      }
      let cwd: string
      let projectPath: string | undefined
      if (p.taskId) {
        const requested = requireTask(p.taskId)
        const column = columnOf(requested.id)
        // A master has no project to fall back to: its folder is the only place it works.
        const task = unprepared(requested) && (column === 'in_progress' || isRepolessTask(requested))
          ? await ensureProvisioned(requested)
          : requested
        cwd = str(
          isRepolessTask(task) ? task.worktreePath : column === 'backlog' ? task.projectPath : task.worktreePath ?? task.projectPath,
          'directory'
        )
        projectPath = task.projectPath ?? cwd
      } else if (p.projectPath) {
        cwd = str(p.projectPath, 'projectPath')
        projectPath = cwd
      } else {
        cwd = os.homedir()
      }
      if (!path.isAbsolute(cwd) || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
        invalid('terminal directory must be an existing absolute directory')
      }
      const title = (typeof p.title === 'string' ? p.title.trim() : '') || saved?.title || (projectPath ? path.basename(projectPath) : '~')
      saveTerminal({
        sessionKey: key,
        title,
        ...(projectPath ? { projectPath } : {}),
        ...(p.taskId ? { taskId: p.taskId } : {}),
        ...(saved?.forkSessionId ? { forkSessionId: saved.forkSessionId } : {}),
      })
      standaloneTerminals.set(key, cwd)
      // A shell in a factory task's worktree is not a project to come back to.
      if (!p.taskId && projectPath && !readCanvas().tasks.some((t) => t.worktreePath === projectPath)) recordRecentProject(getStore(), cwd)
      const cols = typeof p.cols === 'number' ? p.cols : undefined
      const rows = typeof p.rows === 'number' ? p.rows : undefined
      // Starting a pty again would end the shell a reloaded page wants back.
      if (sessions.kind === 'pty' && (await sessions.isAlive(key))) {
        if (cols && rows) sessions.resize(key, cols, rows)
        return { pid: 0, scrollback: sessions.scrollback(key), attached: true }
      }
      return sessions.start(key, { cwd, cols, rows })
    },

    'terminal:readFile': async (payload) => {
      const p = obj<{ sessionKey: unknown; path: unknown }>(payload, 'payload')
      return readTerminalFile(terminalDirectory(p.sessionKey), str(p.path, 'path'))
    },

    'terminal:existingFiles': async (payload) => {
      const p = obj<{ sessionKey: unknown; paths: unknown }>(payload, 'payload')
      if (!Array.isArray(p.paths)) invalid('paths must be an array')
      return existingTerminalFiles(terminalDirectory(p.sessionKey), p.paths.map((value) => str(value, 'path')))
    },

    'terminal:openFile': async (payload) => {
      const p = obj<{ sessionKey: unknown; path: unknown }>(payload, 'payload')
      const file = await readTerminalFile(terminalDirectory(p.sessionKey), str(p.path, 'path'), true)
      if (!file.ok) return { ok: false, message: file.message }
      try {
        const message = await getPlatform().openPath(file.path)
        return message ? { ok: false, message } : { ok: true }
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : '無法開啟檔案。' }
      }
    },

    'terminal:fork': (taskId) => forkConversation(str(taskId, 'taskId')),

    'layout:set': (payload) => {
      const p = obj<{ scope: unknown; cells: unknown }>(payload, 'payload')
      const scope = str(p.scope, 'scope')
      const task = requireTask(scope)
      const problem = layoutProblem(p.cells, { maxTerminals: WORKSPACE_LIMIT, singleGroup: true })
      if (problem) invalid(problem)
      const cells = p.cells as LayoutCell[]
      const known = new Set([task.id, ...forkTerminals(task.id).map((t) => t.sessionKey)])
      if (cells.some((c) => !known.has(c.sessionKey))) invalid('unknown terminal in layout')
      if (!cells.some((c) => c.sessionKey === task.id)) invalid('the card\'s own terminal must stay in its layout')
      setWorkspaceLayout(task.id, cells)
      const state = getState()
      bus.emit('state:changed', state)
      return state
    },

    'terminal:rename': (payload) => {
      const p = obj<{ sessionKey: unknown; title: unknown }>(payload, 'payload')
      const key = str(p.sessionKey, 'sessionKey')
      const saved = listTerminals().find((t) => t.sessionKey === key)
      if (!saved) invalid('unknown standalone terminal')
      const title = str(p.title, 'title').trim()
      if (title && title !== saved.title) saveTerminal({ ...saved, title })
      return getState()
    },

    // Join a session as it is: no restart, for a frontend that attaches
    // after it started (the TUI's terminal view).
    'pty:peek': async (sessionKey) => {
      const key = requireSessionKey(sessionKey)
      return { alive: await sessions.isAlive(key), scrollback: sessions.scrollback(key) }
    },

    'pty:input': (payload) => {
      const p = obj<{ sessionKey: unknown; data: unknown }>(payload, 'payload')
      const key = requireSessionKey(p.sessionKey)
      const data = str(p.data, 'data')
      mailbox.userInput(key, data)
      progress.input(key, data)
    },

    'pty:resize': (payload) => {
      const p = obj<{ sessionKey: unknown; cols: unknown; rows: unknown }>(payload, 'payload')
      if (typeof p.cols !== 'number' || typeof p.rows !== 'number') invalid('cols/rows must be numbers')
      sessions.resize(requireSessionKey(p.sessionKey), p.cols, p.rows)
    },

    // A pane closed before its listing reached the frontend still names a shell to end.
    'pty:kill': (sessionKey) => {
      const key = str(sessionKey, 'sessionKey')
      if (isHabitatKey(key)) return habitat.stop(requireSessionKey(key))
      return teardownSession(STANDALONE_KEY.test(key) ? key : requireSessionKey(key))
    },

    // History a frontend cannot scroll itself (tmux copy-mode).
    'pty:scrolled': (sessionKey) => sessions.isScrolledBack(requireSessionKey(sessionKey)),
    'pty:scroll-bottom': (sessionKey) => sessions.scrollToBottom(requireSessionKey(sessionKey)),
    'pty:scroll-state': (sessionKey) => sessions.scrollState(requireSessionKey(sessionKey)),
    'pty:scroll-to': (payload) => {
      const p = obj<{ sessionKey: unknown; position: unknown }>(payload, 'payload')
      if (typeof p.position !== 'number' || !Number.isFinite(p.position)) invalid('position must be a number')
      return sessions.scrollTo(requireSessionKey(p.sessionKey), p.position)
    },

    // Does the task's pinned Claude conversation exist on disk? Used to decide
    // whether selecting a task may auto-resume (session present) or should
    // leave the interactive terminal for manual commands.
    'claude:sessionExists': (taskId) => {
      const task = requireTask(taskId)
      if (!task.worktreePath) return false
      return fs.existsSync(claudeSessionFile(task.worktreePath, executorSessionId(task.id, task.runId)))
    },

    'sessions:list': async () => {
      const keys = await sessions.list()
      return { backend: sessions.kind, sessions: keys }
    },

    'git:getDiff': (taskId) => {
      const task = requireTask(taskId)
      const worktree = gitWorktree(task)
      if (!worktree) return []
      return getWorktreeDiff(worktree, task.baseBranch ?? 'HEAD')
    },

    /**
     * Changed-file list without content — cheap enough for the sidebar to poll.
     * The renderer passes `fetch: false` when polling so a 3s tick never hits the
     * network; the manual refresh button omits it to get a full remote refresh.
     */
    'git:getDiffEntries': (taskId, opts) => {
      const task = requireTask(taskId)
      const worktree = gitWorktree(task)
      if (!worktree) return []
      const fetch = opts && typeof opts === 'object' ? (opts as { fetch?: unknown }).fetch : undefined
      return getWorktreeDiffEntries(worktree, task.baseBranch ?? 'HEAD', {
        fetch: typeof fetch === 'boolean' ? fetch : undefined,
      })
    },

    'git:getDiffFile': (taskId, filePath) => {
      const task = requireTask(taskId)
      const worktree = gitWorktree(task)
      if (!worktree) return null
      return getWorktreeDiffFile(worktree, task.baseBranch ?? 'HEAD', str(filePath, 'filePath'))
    },

    /** A running card's commits (`base..HEAD`) plus a summary of what is uncommitted. Local only. */
    'git:listCommits': (taskId) => {
      const task = requireTask(taskId)
      const worktree = gitWorktree(task)
      if (!worktree) return null
      return getBranchCommits(worktree, task.baseBranch ?? 'HEAD')
    },

    /** What completing the card would lose; null when it has no git worktree of its own. Local only. */
    'git:getUnsavedWork': (taskId) => {
      const task = requireTask(taskId)
      const worktree = gitWorktree(task)
      if (!worktree) return null
      return readUnsavedWork(worktree, task.baseBranch)
    },

    'git:getCommitEntries': (taskId, ref) => {
      const task = requireTask(taskId)
      const worktree = gitWorktree(task)
      if (!worktree) return null
      return getCommitEntries(worktree, task.baseBranch ?? 'HEAD', commitRef(ref))
    },

    'git:getCommitFile': (taskId, ref, filePath) => {
      const task = requireTask(taskId)
      const worktree = gitWorktree(task)
      if (!worktree) return null
      return getCommitFile(worktree, task.baseBranch ?? 'HEAD', commitRef(ref), str(filePath, 'filePath'))
    },

    /**
     * One commit of a finished card: from the project's base, else from its PR
     * through `gh`. Only commits the card recorded in its outcome are read.
     */
    'git:getDoneCommitDiff': (taskId, sha) => {
      const task = requireTask(taskId)
      const commit = outcomeCommit(task, sha)
      return getDoneCommitDiff({
        projectPath: task.projectPath || undefined,
        baseBranch: task.baseBranch ?? 'main',
        sha: commit,
        prUrl: task.outcome?.pr?.url,
      })
    },

    'git:getDoneCommitFile': (taskId, sha, filePath) => {
      const task = requireTask(taskId)
      const commit = outcomeCommit(task, sha)
      if (!task.projectPath) return null
      return getDoneCommitFile(task.projectPath, task.baseBranch ?? 'main', commit, str(filePath, 'filePath'))
    },

    'task:listArtifacts': (taskId) => {
      const task = requireTask(taskId)
      if (!task.worktreePath || !task.workspacePath) return []
      return listArtifacts(agentArtifactsPath(task.workspacePath, task.worktreePath))
    },

    'task:readArtifact': (taskId, name) => {
      const task = requireTask(taskId)
      if (!task.worktreePath || !task.workspacePath) return null
      return readArtifact(agentArtifactsPath(task.workspacePath, task.worktreePath), str(name, 'name'))
    },

    /**
     * Reveal the task's artifact directory in the OS file manager. Returns an
     * error string (empty when it opened) so the UI can say why nothing happened.
     */
    'task:openArtifactsDir': async (taskId) => {
      const task = requireTask(taskId)
      if (!task.worktreePath || !task.workspacePath) return 'task has no worktree'
      const dir = agentArtifactsPath(task.workspacePath, task.worktreePath)
      if (!fs.existsSync(dir)) return 'artifacts directory does not exist yet'
      return getPlatform().openPath(dir)
    },

    'board:getCliLaunchInfo': () => boardCliLaunchInfo(),

    'library:list': async () =>
      withUserShadows(listLibrary(await libraryRoot(), builtinSkillsDir())),
    // The source path was picked by the user (native picker or typed path).
    'library:import': async (payload) => {
      const p = obj<{ kind: unknown; sourcePath: unknown }>(payload, 'payload')
      return importLibraryEntry(await libraryRoot(), libraryKind(p.kind), str(p.sourcePath, 'sourcePath'))
    },
    'library:create': async (payload) => {
      const p = obj<{ kind: unknown; name: unknown; content: unknown; description?: unknown }>(payload, 'payload')
      return createLibraryEntry(
        await libraryRoot(),
        libraryKind(p.kind),
        str(p.name, 'name'),
        str(p.content, 'content'),
        p.description === undefined ? undefined : str(p.description, 'description')
      )
    },
    'library:read': async (payload) => {
      const p = obj<{ kind: unknown; name: unknown }>(payload, 'payload')
      return readLibraryEntry(await libraryRoot(), libraryKind(p.kind), str(p.name, 'name'))
    },
    'library:update': async (payload) => {
      const p = obj<{ kind: unknown; name: unknown; content: unknown }>(payload, 'payload')
      return updateLibraryEntry(await libraryRoot(), libraryKind(p.kind), str(p.name, 'name'), str(p.content, 'content'))
    },
    'library:setDescription': async (payload) => {
      const p = obj<{ kind: unknown; name: unknown; description: unknown }>(payload, 'payload')
      setLibraryEntryDescription(await libraryRoot(), libraryKind(p.kind), str(p.name, 'name'), str(p.description, 'description'))
      return true
    },
    'library:setEnabled': async (payload) => {
      const p = obj<{ kind: unknown; name: unknown; enabled: unknown }>(payload, 'payload')
      setLibraryEntryEnabled(await libraryRoot(), libraryKind(p.kind), str(p.name, 'name'), p.enabled === true)
      return true
    },
    'library:delete': async (payload) => {
      const p = obj<{ kind: unknown; name: unknown }>(payload, 'payload')
      deleteLibraryEntry(await libraryRoot(), libraryKind(p.kind), str(p.name, 'name'))
      return true
    },
    'library:restoreBuiltin': async (payload) => {
      const p = obj<{ name: unknown }>(payload, 'payload')
      return restoreBuiltinSkill(await libraryRoot(), builtinSkillsDir(), str(p.name, 'name'))
    },
    'library:removedBuiltins': async () =>
      removedBuiltinSkills(await libraryRoot(), builtinSkillsDir()),

    // Approve: commit everything in the worktree and push the branch upstream.
    'git:approve': async (payload) => {
      const p = obj<{ taskId: unknown; message: unknown }>(payload, 'payload')
      const task = requireTask(p.taskId)
      const worktree = gitWorktree(task)
      if (!worktree) throw new Error('找不到此任務的 worktree')
      const result = await commitAndPush(worktree, str(p.message, 'message'))
      if (result.pushed) updateTask(task.id, { pushed: true })
      return { result, state: getState() }
    },

    'git:generateCommitMessage': (taskId) => {
      const task = requireTask(taskId)
      const worktree = gitWorktree(task)
      if (!worktree) throw new Error('找不到此任務的 worktree')
      return generateCommitMessage(worktree, task.baseBranch ?? 'main', task.agentCli ?? 'claude')
    },

    'git:getPrStatus': (taskId) => {
      const task = requireTask(taskId)
      const worktree = gitWorktree(task)
      if (!worktree) return null
      return getPrStatus(worktree)
    },

    'git:getGithubCompareUrl': (taskId) => {
      const task = requireTask(taskId)
      const worktree = gitWorktree(task)
      if (!worktree) return null
      return getGithubCompareUrl(worktree, task.baseBranch ?? 'main')
    },

    // One dialog at a time: a second click while it is open joins it instead
    // of stacking another window on the host.
    'dialog:pickFolder': (options) => {
      const o = options === undefined || options === null ? {} : obj<{ title?: unknown; defaultPath?: unknown }>(options, 'options')
      const title = o.title === undefined ? undefined : str(o.title, 'title')
      const defaultPath = o.defaultPath === undefined ? undefined : str(o.defaultPath, 'defaultPath')
      const pick = getPlatform().pickFolder
      if (!pick) return { unsupported: true } satisfies PickFolderResult
      folderDialog ??= pick({ title, defaultPath: defaultPath || undefined }).finally(() => {
        folderDialog = null
      })
      return folderDialog
    },

    'shell:openExternal': (url) => {
      const u = str(url, 'url')
      // Only web links: this opens whatever handler the OS has for the scheme.
      if (!/^https?:\/\//i.test(u)) invalid('only http(s) URLs can be opened')
      return getPlatform().openExternal(u)
    },

    // Cleanup: finalize a card moved to Done. Tear down the PTY, remove the
    // worktree, delete the local branch, then bring the main working tree back to
    // the task's base branch and fast-forward it. Git sync steps are best-effort.
    'vibeflow:cleanupTask': async (taskId) => {
      const task = requireTask(taskId)
      await teardownTask(task.id)
      cancelChatSend(task.id)
      // Snapshot what the branch changed before the worktree that holds it is
      // removed, so a done card can still account for the work.
      let outcome: TaskOutcome | undefined
      const worktree = gitWorktree(task)
      if (worktree) {
        outcome = (await captureTaskOutcome(worktree, task.baseBranch ?? 'main')) ?? undefined
      }
      // Last read of the run's transcripts while the worktree they are keyed by still exists.
      const transcripts = runTranscripts(task)
      const usage = usageThroughCurrentRun(task)
      taste.verify.stop(task.id)
      const scores = await taste.captureForScoring({ ...task, ...(outcome ? { outcome } : {}) }, transcripts).catch(() => false)
      progress.untrack(task.id)
      if (task.projectPath && task.worktreePath) {
        await removeTaskWorktree(task)
        if (!task.inPlace) await syncBaseBranch(task.projectPath, task.baseBranch ?? 'main')
      }
      // Only write the outcome when this call actually captured one. Completing
      // an already-completed card (done -> in_progress -> done) has no worktree
      // left to read, and must not blank the snapshot taken the first time.
      updateTask(task.id, {
        worktreePath: undefined,
        dependencies: undefined,
        ...(outcome ? { outcome } : {}),
        ...(usage ? { usage } : {}),
      })
      if (scores) void taste.queueScoring(task.id)
      void taste.refresh().catch(() => undefined)
      await carryOnAfterDone(task.id)
      scheduleRelease()
      return getState()
    },

    // Delete: cleanup (PTY + worktree) AND drop the card from the board.
    'vibeflow:deleteTask': async (taskId) => {
      const task = requireTask(taskId)
      taste.verify.stop(task.id)
      await teardownTask(task.id)
      await Promise.all(listTerminals()
        .filter((t) => t.taskId === task.id)
        .map((t) => teardownSession(t.sessionKey)))
      setWorkspaceLayout(task.id, null)
      progress.untrack(task.id)
      cancelChatSend(task.id)
      if (task.workspacePath) {
        deleteDecisions(task.workspacePath, decisionsKey(task.worktreePath, task.branch))
      }
      await removeTaskWorktree(task)
      if (task.workspacePath) {
        fs.rmSync(taskAttachmentStagingPath(task.workspacePath, task.id), { recursive: true, force: true })
      }
      // The folder VibeFlow made for a master goes with it; one the user chose stays.
      if (isRepolessTask(task) && task.workspacePath) removeFolderWhenFree(task.workspacePath)
      clearConversation(task.id)
      removeTask(task.id)
      return getState()
    },

    'attachments:write': (payload) => {
      const p = obj<{ taskId: unknown; attachments: unknown }>(payload, 'payload')
      const task = requireTask(p.taskId)
      if (!Array.isArray(p.attachments)) invalid('attachments must be an array')
      const inputs = p.attachments as AttachmentInput[]
      if (task.worktreePath) return writeAttachments(task.worktreePath, inputs)
      if (!task.workspacePath) throw new Error('找不到任務 worktree')
      return writeAttachmentsTo(taskAttachmentStagingPath(task.workspacePath, task.id), inputs)
    },

    'chat:load': (taskId) => loadConversation(requireTask(taskId).id),
    'chat:cancel': (taskId) => {
      cancelChatSend(requireTask(taskId).id)
    },
    'chat:send': (payload) => {
      const p = obj<ChatSendPayload>(payload, 'payload')
      const task = requireTask(p.taskId)
      if (!task.worktreePath) throw new Error('找不到任務 worktree')
      startChatSend(
        {
          taskId: task.id,
          worktreePath: task.worktreePath,
          workspacePath: task.workspacePath,
          text: str(p.text, 'text'),
          attachments: p.attachments,
          sessionId: str(p.sessionId, 'sessionId'),
          resume: p.resume === true,
          systemPrompt: str(p.systemPrompt ?? '', 'systemPrompt'),
          agentCli: task.agentCli,
          model: str(p.model ?? '', 'model'),
        },
        sink
      )
    },
    'chat:compact': (taskId) => {
      const newSessionId = randomUUID()
      clearMessages(requireTask(taskId).id, newSessionId)
      return { newSessionId }
    },

    'taste:verify': async (taskId) => {
      await taste.verify.start(requireTask(taskId).id)
      return requireTask(taskId).tasteVerify ?? null
    },

    'taste:dismissVerify': (taskId) => {
      taste.verify.accept(requireTask(taskId).id)
      return requireTask(taskId).tasteVerify ?? null
    },

    'taste:mark': async (payload) => {
      const p = obj<{ taskId: unknown; file: unknown; excerpt: unknown; note: unknown; polarity: unknown }>(payload, 'payload')
      if (p.polarity !== 'good' && p.polarity !== 'bad') invalid('polarity must be good or bad')
      return taste.mark(requireTask(p.taskId).id, {
        file: str(p.file, 'file'),
        excerpt: typeof p.excerpt === 'string' ? p.excerpt : '',
        note: str(p.note, 'note'),
        polarity: p.polarity as 'good' | 'bad',
      })
    },

    'taste:add': async (payload) => {
      const p = obj<{ statement: unknown; why: unknown; moment: unknown; taskId: unknown; projectPath: unknown }>(payload, 'payload')
      if (p.taskId !== undefined && p.projectPath !== undefined) invalid('give taskId or projectPath, not both')
      return taste.add({
        statement: str(p.statement, 'statement'),
        why: p.why === undefined ? '' : str(p.why, 'why'),
        moment: str(p.moment, 'moment') as CatchMoment,
        ...(p.taskId !== undefined ? { taskId: requireTask(p.taskId).id } : {}),
        ...(p.projectPath !== undefined ? { projectPath: str(p.projectPath, 'projectPath') } : {}),
      })
    },

    'taste:list': () => taste.list(),

    'taste:pendingCount': () => taste.pendingCount(),

    'taste:approve': async (payload) => {
      const p = obj<{ entryId: unknown; layer: unknown; projectPath: unknown }>(payload, 'payload')
      return taste.approve(str(p.entryId, 'entryId'), {
        ...(p.layer !== undefined ? { layer: str(p.layer, 'layer') as TasteLayer } : {}),
        ...(p.projectPath !== undefined ? { projectPath: str(p.projectPath, 'projectPath') } : {}),
      })
    },

    'taste:reject': (payload) => {
      const p = obj<{ entryId: unknown; reason: unknown }>(payload, 'payload')
      return taste.reject(str(p.entryId, 'entryId'), str(p.reason, 'reason'))
    },

    'taste:enforce': (payload) => {
      const p = obj<{ taskId: unknown; layer: unknown; where: unknown; command: unknown }>(payload, 'payload')
      const command = p.command === undefined ? undefined : str(p.command, 'command')
      return taste.enforce(requireTask(p.taskId).id, { layer: str(p.layer, 'layer') as TasteLayer, where: str(p.where, 'where'), ...(command ? { command } : {}) })
    },

    'taste:refresh': async () => {
      await taste.refresh()
      return taste.list()
    },

    'taste:createRetro': async (payload) => {
      const p = obj<{ projectPath: unknown; errorText: unknown }>(payload, 'payload')
      const taskId = await taste.createRetro(str(p.projectPath, 'projectPath'), str(p.errorText, 'errorText'))
      return { taskId, state: getState() }
    },

    'taste:metrics': () => taste.metrics(),

    'taste:setScoring': (payload) => {
      const p = obj<{ taskId: unknown; enabled: unknown }>(payload, 'payload')
      if (typeof p.enabled !== 'boolean') throw new Error('enabled must be a boolean')
      const task = taste.setScoring(requireTask(p.taskId).id, p.enabled)
      bus.emit('state:changed', getState())
      return { tasteScoringOff: task.tasteScoringOff === true }
    },

    'taste:retire': async (payload) => {
      const p = obj<{ entryId: unknown; reason: unknown }>(payload, 'payload')
      return taste.retire(str(p.entryId, 'entryId'), str(p.reason, 'reason'))
    },

    // The canvas (docs/features/agent-canvas): its own state file, its own
    // sessions. Ids and checked fields only; a path only where no research or
    // task exists yet (the project of a new research or a PR to take over).
    'canvas:state': () => readCanvas(),
    'canvas:progress': (sessionKey) => {
      const key = requireSessionKey(sessionKey)
      return progress.isTracking(key) ? progress.snapshot(key) : null
    },
    'canvas:research:create': async (payload) => {
      const p = obj<{ title: unknown; background?: unknown; projectPath: unknown; agent?: unknown; model?: unknown; effort?: unknown }>(payload, 'payload')
      const title = str(p.title, 'title').trim()
      if (!title || title.length > 200) invalid('title must be 1 to 200 characters')
      const background = p.background === undefined ? '' : str(p.background, 'background')
      if (background.length > 20000) invalid('background must be at most 20000 characters')
      const projectPath = canvasProject(p.projectPath)
      const chosen = planningAgent(p)
      recordRecentProject(getStore(), projectPath)
      return canvas.createResearch({ title, background, projectPath, ...chosen })
    },
    'canvas:submit': (payload) => {
      const p = obj<{ text: unknown; projectPath: unknown; agent?: unknown; model?: unknown; effort?: unknown; schedule?: unknown; kind?: unknown; route?: unknown; attachments?: unknown; cloud?: unknown }>(payload, 'payload')
      const cloud = cloudTarget(p.cloud)
      const text = str(p.text, 'text').trim()
      if (!text || text.length > 20000) invalid('text must be 1 to 20000 characters')
      const projectPath = canvasProject(p.projectPath)
      const attachments = canvasAttachments(p.attachments)
      recordRecentProject(getStore(), projectPath)
      return canvas.submit({ text, projectPath, ...planningAgent(p), schedule: planSchedule(p.schedule), ...(p.kind === undefined ? {} : { kind: researchKind(p.kind) }), ...(p.route === undefined ? {} : { route: researchRoute(p.route) }), attachments, ...(cloud ? { cloud } : {}) })
    },
    'canvas:research:kind': (payload) => {
      const p = obj<{ researchId: unknown; kind: unknown }>(payload, 'payload')
      return canvas.setResearchKind(str(p.researchId, 'researchId'), researchKind(p.kind))
    },
    'canvas:research:route': (payload) => {
      const p = obj<{ researchId: unknown; route: unknown }>(payload, 'payload')
      return canvas.setResearchRoute(str(p.researchId, 'researchId'), researchRoute(p.route))
    },
    'canvas:research:batch': (payload) => {
      const p = obj<{ researchId: unknown; key: unknown; action: unknown }>(payload, 'payload')
      const action = str(p.action, 'action')
      if (action !== 'cancel' && action !== 'start') invalid('action must be cancel or start')
      return canvas.setBatch(str(p.researchId, 'researchId'), str(p.key, 'key'), action as 'cancel' | 'start')
    },
    'canvas:research:continue': (payload) => {
      const p = obj<{ researchId: unknown; text?: unknown; role?: unknown }>(payload, 'payload')
      const text = p.text === undefined ? undefined : str(p.text, 'text')
      if (text && text.length > MAX_MESSAGE_LENGTH) invalid(`text must be at most ${MAX_MESSAGE_LENGTH} characters`)
      return canvas.continueResearch(str(p.researchId, 'researchId'), text, p.role === undefined ? undefined : planRole(p.role))
    },
    'canvas:research:recheck': (researchId) => canvas.recheckResearch(str(researchId, 'researchId')),
    'canvas:research:decide': (payload) => {
      const p = obj<{ researchId: unknown; action: unknown; note?: unknown; requestId?: unknown }>(payload, 'payload')
      return canvas.decideResearch(str(p.researchId, 'researchId'), str(p.action, 'action') as PlanAction, {
        ...(p.note === undefined ? {} : { note: str(p.note, 'note').slice(0, MAX_MESSAGE_LENGTH) }),
        ...(p.requestId === undefined ? {} : { requestId: str(p.requestId, 'requestId') }),
      })
    },
    'canvas:research:proposals': (payload) => {
      const p = obj<{ researchId: unknown; proposals: unknown }>(payload, 'payload')
      return canvas.saveProposals(str(p.researchId, 'researchId'), proposalInput(p.proposals))
    },
    'canvas:research:confirm': (payload) => {
      const p = obj<{ researchId: unknown; proposals: unknown; start?: unknown; schedule?: unknown }>(payload, 'payload')
      return canvas.confirmResearch(str(p.researchId, 'researchId'), proposalInput(p.proposals), { start: p.start === true, schedule: planSchedule(p.schedule) })
    },
    'canvas:research:delete': (researchId) => canvas.deleteResearch(str(researchId, 'researchId')),
    'canvas:research:files': (researchId) => {
      const id = str(researchId, 'researchId')
      if (!readCanvas().researches.some((r) => r.id === id)) invalid(`unknown research ${id}`)
      const dir = researchDir(id)
      const spec = readText(path.join(dir, 'spec.md'))
      return {
        spec,
        plan: readText(path.join(dir, 'plan.md')),
        tasks: readText(path.join(dir, 'tasks.json')),
        conclusion: readText(path.join(dir, 'conclusion.md')),
        brief: readText(path.join(dir, 'brief.md')),
        ux: readText(path.join(dir, 'ux.md')),
        architecture: readText(path.join(dir, 'architecture.md')),
        criteria: extractCriteria(spec),
      }
    },
    'canvas:task:place': (payload) => {
      const p = obj<{ taskId: unknown; templateId: unknown }>(payload, 'payload')
      return canvas.place(str(p.taskId, 'taskId'), str(p.templateId, 'templateId'))
    },
    'canvas:task:stop': (taskId) => canvas.stopLoop(str(taskId, 'taskId')),
    'canvas:task:continue': (taskId) => canvas.continueTask(str(taskId, 'taskId')),
    'canvas:task:rerun': (taskId) => canvas.rerun(str(taskId, 'taskId')),
    'canvas:task:goBack': (payload) => {
      const p = obj<{ taskId: unknown; nodeId: unknown; note?: unknown }>(payload, 'payload')
      const note = p.note === undefined ? undefined : str(p.note, 'note').slice(0, MAX_MESSAGE_LENGTH)
      return canvas.goBack(str(p.taskId, 'taskId'), str(p.nodeId, 'nodeId'), note)
    },
    'canvas:task:decide': (payload) => {
      const p = obj<{ taskId: unknown; action: unknown; note?: unknown; nodeId?: unknown; requestId?: unknown }>(payload, 'payload')
      const note = p.note === undefined ? undefined : str(p.note, 'note').slice(0, MAX_MESSAGE_LENGTH)
      const nodeId = p.nodeId === undefined ? undefined : str(p.nodeId, 'nodeId')
      return canvas.decide(str(p.taskId, 'taskId'), str(p.action, 'action') as DecideAction, { note, nodeId, ...(p.requestId === undefined ? {} : { requestId: str(p.requestId, 'requestId') }) })
    },
    'canvas:task:adjust': (payload) => {
      const p = obj<{ taskId: unknown; text: unknown }>(payload, 'payload')
      return canvas.adjust(str(p.taskId, 'taskId'), str(p.text, 'text'))
    },
    'canvas:task:flow': (payload) => {
      const p = obj<{ taskId: unknown; kind: unknown }>(payload, 'payload')
      return canvas.changeFlow(str(p.taskId, 'taskId'), researchKind(p.kind))
    },
    'canvas:task:versions': (taskId) => canvas.versions(str(taskId, 'taskId')),
    'canvas:task:basedOn': (payload) => {
      const p = obj<{ taskId: unknown; text: unknown }>(payload, 'payload')
      return canvas.basedOn(str(p.taskId, 'taskId'), str(p.text, 'text').slice(0, MAX_MESSAGE_LENGTH))
    },
    'canvas:task:edit': (payload) => {
      const p = obj<{ taskId: unknown; title?: unknown; baseBranch?: unknown; after?: unknown; cloud?: unknown }>(payload, 'payload')
      const cloud = cloudTarget(p.cloud)
      return canvas.editTask(str(p.taskId, 'taskId'), {
        ...(p.title === undefined ? {} : { title: str(p.title, 'title').slice(0, 200) }),
        ...(p.baseBranch === undefined ? {} : { baseBranch: str(p.baseBranch, 'baseBranch').slice(0, 200) }),
        ...(p.after === undefined ? {} : { after: checked(() => parseIdList(p.after)) }),
        ...(cloud === undefined ? {} : { cloud }),
      })
    },
    'canvas:task:delete': (taskId) => canvas.deleteTask(str(taskId, 'taskId')),
    'canvas:task:files': (taskId) => {
      const task = readCanvas().tasks.find((t) => t.id === str(taskId, 'taskId'))
      if (!task) invalid(`unknown canvas task ${String(taskId)}`)
      const dir = taskDir(task.id)
      const spec = readText(path.join(dir, 'spec.md'))
      return {
        spec,
        plan: readText(path.join(dir, 'plan.md')),
        criteria: extractCriteria(spec),
        reports: task.runs.filter((r) => r.hasReport).map((r) => ({ seq: r.seq, text: readText(path.join(dir, 'runs', `${r.seq}.md`)) ?? '' })),
      }
    },
    'canvas:task:prPanel': (payload) => {
      const p = obj<{ taskId: unknown; force?: unknown }>(payload, 'payload')
      const source = canvasPrSource(str(p.taskId, 'taskId'))
      return source ? github.prPanelFor(source, { force: p.force === true }) : { status: 'not-applicable' as const }
    },
    'canvas:task:markPrReady': async (taskId) => {
      const source = canvasPrSource(str(taskId, 'taskId'))
      if (!source) invalid('這張工廠任務沒有 PR')
      await github.markPrReadyFor(source)
    },
    'canvas:task:checkPr': (taskId) => canvas.checkPrNow(str(taskId, 'taskId')),
    'canvas:task:rangeDiff': (taskId) => getRangeDiff(canvasRange(taskId)),
    'canvas:task:rangeFile': (taskId, filePath) => getRangeFile(canvasRange(taskId), str(filePath, 'filePath')),
    'canvas:task:artifacts': (taskId) => {
      const dir = canvasArtifactsDir(taskId)
      return { dir, files: listArtifacts(dir) }
    },
    'canvas:task:artifact': (taskId, name) => readArtifact(canvasArtifactsDir(taskId), str(name, 'name')),
    'canvas:task:openArtifacts': (taskId) => {
      const dir = canvasArtifactsDir(taskId)
      return fs.existsSync(dir) ? getPlatform().openPath(dir) : '還沒有產出'
    },
    'canvas:template:save': (payload) => {
      const p = obj<{ templateId: unknown; name?: unknown; nodes: unknown; signals?: unknown }>(payload, 'payload')
      const name = p.name === undefined ? undefined : str(p.name, 'name').slice(0, 60)
      const signals = p.signals === undefined ? undefined : str(p.signals, 'signals')
      if (signals && signals.length > MAX_SIGNALS) invalid(`signals must be at most ${MAX_SIGNALS} characters`)
      return canvas.saveTemplate(str(p.templateId, 'templateId'), { name, signals, nodes: checked(() => parseNodes(p.nodes)) })
    },
    'canvas:template:gate': (payload) => {
      const p = obj<{ templateId: unknown; gate: unknown }>(payload, 'payload')
      if (!PLAN_GATES.includes(p.gate as PlanGate)) invalid(`gate must be one of ${PLAN_GATES.join(', ')}`)
      return canvas.setGate(str(p.templateId, 'templateId'), p.gate as PlanGate)
    },
    'canvas:template:validate': (nodes) => validateTemplate(checked(() => parseNodes(nodes))),
    'canvas:template:restore': (templateId) => canvas.restoreTemplate(str(templateId, 'templateId')),
    'canvas:template:create': (payload) => {
      const p = obj<{ name?: unknown }>(payload ?? {}, 'payload')
      return canvas.createTemplate(p.name === undefined ? '' : str(p.name, 'name').slice(0, 60))
    },
    'canvas:template:delete': (templateId) => canvas.deleteTemplate(str(templateId, 'templateId')),
    'canvas:night:add': (payload) => {
      const p = obj<{ taskId: unknown; templateId?: unknown }>(payload, 'payload')
      return canvas.night.add(str(p.taskId, 'taskId'), p.templateId === undefined ? undefined : str(p.templateId, 'templateId'))
    },
    'canvas:night:remove': (taskId) => canvas.night.remove(str(taskId, 'taskId')),
    'canvas:night:startNow': (taskId) => canvas.night.startNow(str(taskId, 'taskId')),
    'canvas:night:order': (taskIds) => canvas.night.order(checked(() => parseIdList(taskIds))),
    'canvas:night:start': () => canvas.night.start(),
    'canvas:night:end': () => canvas.night.end(),
    'canvas:night:seen': () => canvas.night.seen(),
    'canvas:night:settings': (payload) => {
      const p = obj<{ auto?: unknown; start?: unknown; end?: unknown; concurrency?: unknown; keepAwake?: unknown }>(payload, 'payload')
      if (p.auto !== undefined && typeof p.auto !== 'boolean') invalid('auto must be a boolean')
      if (p.keepAwake !== undefined && typeof p.keepAwake !== 'boolean') invalid('keepAwake must be a boolean')
      if (p.concurrency !== undefined && typeof p.concurrency !== 'number') invalid('concurrency must be a number')
      canvas.night.settings({
        ...(p.auto === undefined ? {} : { auto: p.auto as boolean }),
        ...(p.start === undefined ? {} : { start: str(p.start, 'start') }),
        ...(p.end === undefined ? {} : { end: str(p.end, 'end') }),
        ...(p.concurrency === undefined ? {} : { concurrency: p.concurrency as number }),
        ...(p.keepAwake === undefined ? {} : { keepAwake: p.keepAwake as boolean }),
      })
    },
    'canvas:settings:save': (payload) => {
      const p = obj<{ maxRunning?: unknown; planning?: unknown; cloudEnvironments?: unknown; roles?: unknown }>(payload, 'payload')
      if (p.maxRunning !== undefined && p.maxRunning !== null && typeof p.maxRunning !== 'number') invalid('maxRunning must be a number or null')
      const planning = p.planning === undefined ? null : obj<{ agent: unknown; model?: unknown; effort?: unknown }>(p.planning, 'planning')
      if (planning) canvas.setPlanning(planningAgent({ ...planning, agent: str(planning.agent, 'planning.agent') }))
      if (p.cloudEnvironments !== undefined) {
        const given = p.cloudEnvironments
        if (!Array.isArray(given) || given.length > 50) invalid('cloudEnvironments must be a list of at most 50 environments')
        const list = checked(() => given.map(parseCloudEnvironment))
        if (list.some((e, i) => list.findIndex((x) => sameCloud(x, e)) !== i)) invalid('同一個環境已經在清單裡')
        canvas.setCloudEnvironments(list)
      }
      if (p.roles !== undefined) canvas.setRoles(checked(() => parseRoles(p.roles)))
      if (p.maxRunning !== undefined) canvas.setMaxRunning(p.maxRunning as number | null)
      return readCanvas().settings
    },
    'canvas:roles': () => roleDocs(),
    // Claude's own `/remote-env`, for reading which environment the person picks in it.
    'canvas:cloud:default': () => readClaudeDefault(claudeSettingsFile(home)),
    'canvas:cloud:pick': () => cloudPicker.start(),
    'canvas:cloud:pickInput': (data) => cloudPicker.input(str(data, 'input').slice(0, 1000)),
    'canvas:cloud:pickCancel': () => cloudPicker.cancel(),
    'canvas:attach': (payload) => attachOwnSession(payload, isCanvasKey, canvas.sessionCwd, canvasExit),
    // From the CLI inside a canvas session: VIBEFLOW_CANVAS_KEY says which one.
    'canvas:report': (payload) => {
      const p = obj<{ sessionKey: unknown; verdict?: unknown; report?: unknown }>(payload, 'payload')
      const key = str(p.sessionKey, 'sessionKey')
      if (p.verdict !== undefined && p.verdict !== 'pass' && p.verdict !== 'fail') invalid('verdict must be pass or fail')
      const report = p.report === undefined ? undefined : str(p.report, 'report')
      return canvas.report(key, { verdict: p.verdict as 'pass' | 'fail' | undefined, report })
    },
    'canvas:adjust:report': (payload) => {
      const p = obj<{ sessionKey: unknown; effect: unknown; kind?: unknown; reason?: unknown }>(payload, 'payload')
      if (!ADJUST_EFFECTS.includes(p.effect as AdjustEffect)) invalid(`effect must be one of ${ADJUST_EFFECTS.join(', ')}`)
      return canvas.adjustDone(str(p.sessionKey, 'sessionKey'), {
        effect: p.effect as AdjustEffect,
        ...(p.kind === undefined ? {} : { kind: researchKind(p.kind) }),
        ...(p.reason === undefined ? {} : { reason: str(p.reason, 'reason') }),
      })
    },
    'canvas:research:report': (payload) => {
      const p = obj<{ sessionKey: unknown; route?: unknown; kind?: unknown; with?: unknown; back?: unknown; reason?: unknown; done?: unknown }>(payload, 'payload')
      const parsed = parseCanvasKey(str(p.sessionKey, 'sessionKey'))
      if (!parsed || parsed.kind !== 'research') throw new CanvasError('NOT_A_RESEARCH', '這不是工廠研究的 session')
      if (!canvas.knowsKey(p.sessionKey as string)) throw new CanvasError('STAGE_OVER', '這一段規劃已經交給下一個角色了，不用再回報')
      const reason = p.reason === undefined ? undefined : str(p.reason, 'reason')
      if (p.route !== undefined) return canvas.reportRoute(parsed.id, researchRoute(p.route), { ...(p.kind === undefined ? {} : { kind: researchKind(p.kind) }), ...(p.with === undefined ? {} : { with: roleList(p.with) }), reason })
      if (p.back !== undefined) return canvas.reportBack(parsed.id, planRole(p.back), reason ?? '')
      if (p.kind !== undefined) return canvas.reportKind(parsed.id, researchKind(p.kind), reason)
      return canvas.researchDone(parsed.id)
    },

    'terminal:attach': (payload) => attachOwnSession(payload, (key) => hostSessions.has(key), (key) => hostSessions.get(key)?.cwd ?? null, hostExit),

    // The habitat (docs/features/agent-habitat): its own state file, its own sessions.
    ...habitat.handlers,
    'habitat:attach': (payload) => attachOwnSession(payload, isHabitatKey, habitat.sessionCwd, (key) => () => habitat.clientGone(key)),

    // --- plan usage ---

    'usage:planSnapshot': () => readPlanUsage(),
    'usage:codexSnapshot': () => readCodexUsage(),
  }

  const conversation = createConversationReader()
  const remote: RemotePort = {
    async source() {
      const alive = new Set(await sessions.list())
      const state = getState()
      for (const task of state.board.in_progress) if (!progress.isTracking(task.id)) trackProgress(task)
      const statements = new Map(taste.list().flatMap((l) => l.entries.filter((e) => e.status !== 'retired').map((e) => [e.id, e.statement] as const)))
      return {
        board: state.board,
        canvas: readCanvas(),
        progress: (key) => (progress.isTracking(key) ? progress.snapshot(key) : null),
        alive,
        projects: listRecentProjects(getStore()).filter((p) => !p.missing),
        home,
        tasteOf: (id) => statements.get(id) ?? null,
        now: Date.now(),
      }
    },
    isAlive: (key) => sessions.isAlive(key),
    keys(key, data) {
      mailbox.userInput(key, data)
      progress.input(key, data)
    },
    async message(cardId, text, still) {
      if (!(await sessions.isAlive(cardId))) throw coded('NOT_RUNNING', 'agent 沒有在執行')
      await attachAgent(cardId)
      return mailbox.deliver(cardId, frameMessage('person', text), { still })
    },
    async startCard(cardId) {
      await startTask(cardId)
    },
    async resumeCard(cardId) {
      const task = requireTask(cardId)
      if (columnOf(task.id) !== 'in_progress') throw new Error('只有進行中的卡片可以恢復')
      if (!(await handlers['claude:sessionExists'](task.id))) throw new Error('找不到之前的對話，請在電腦上處理')
      await startTaskSession(task, task.id, { taskId: task.id, launch: { resume: true } })
    },
    async verifyAgain(cardId) {
      await taste.verify.start(requireTask(cardId).id)
    },
    async acceptVerify(cardId) {
      taste.verify.accept(requireTask(cardId).id)
    },
    async createCard({ projectPath, title, description }) {
      const agents = await detectAgents()
      const agentCli = agents.some((a) => a.id === 'claude') ? 'claude' as const : agents[0]?.id
      const { task } = await createTaskFromInput({ projectPath, title, description, ...(agentCli ? { agentCli } : {}) }, { translateTitle: titleTranslator })
      bus.emit('state:changed', getState())
      return { id: task.id }
    },
    async submitFactory(input) {
      const { id } = await handlers['canvas:submit'](input) as { id: string }
      return { id, kind: readCanvas().tasks.some((t) => t.id === id) ? 'task' : 'plan' }
    },
    decide: (taskId, action, opts) => canvas.decide(taskId, action, opts),
    async adjust(taskId, text) {
      await canvas.adjust(taskId, text)
    },
    async place(taskId, templateId) {
      await canvas.place(taskId, templateId)
    },
    continueTask: (taskId) => canvas.continueTask(taskId),
    decidePlan: (researchId, action, opts) => canvas.decideResearch(researchId, action, opts),
    async continuePlan(researchId, text) {
      await canvas.continueResearch(researchId, text)
    },
    async confirmPlan(researchId, schedule) {
      // The split as it stands on this computer, never one a phone sent.
      const proposals = readCanvas().researches.find((r) => r.id === researchId)?.proposals ?? []
      await canvas.confirmResearch(researchId, proposals, { start: true, schedule })
    },
    async night(on) {
      await (on ? canvas.night.start() : canvas.night.end())
    },
    async readItem(item, what, seq) {
      const dir = item.kind === 'plan' ? researchDir(item.id) : taskDir(item.id)
      if (what === 'report') return item.kind === 'task' && Number.isInteger(seq) ? readText(path.join(dir, 'runs', `${seq}.md`)) : null
      const found = readText(path.join(dir, `${what}.md`))
      return found === null && item.kind === 'plan' && what === 'spec' ? readText(path.join(dir, 'conclusion.md')) ?? readText(path.join(dir, 'brief.md')) : found
    },
    conversation(key) {
      if (!progress.isTracking(key)) return []
      progress.snapshot(key)
      return conversation(key, progress.transcripts(key), isCanvasKey(key))
    },
    screen: (key) => sessions.screen(key),
  }

  let storeWatcher: fs.FSWatcher | null = null
  let broadcastRevision: string | undefined
  const stopRevisionWatch = bus.on((channel, payload) => {
    if (channel === 'state:changed') broadcastRevision = stateRevision(payload)
  })

  return {
    handlers,
    bus,
    sessions,
    remote,
    factory: {
      async submit({ origin, text, projectPath }) {
        const project = canvasProject(projectPath)
        return canvas.submit({ text, projectPath: project, ...planningAgent({}), origin })
      },
      find: (origin) => factoryOrder(readCanvas(), origin, Date.now()),
      result: (origin) => factoryResult(readCanvas(), origin, {
        conclusion: (id) => readText(path.join(researchDir(id), 'conclusion.md')),
        report: (task) => {
          const last = task.runs.at(-1)
          return last ? readText(path.join(taskDir(task.id), 'runs', `${last.seq}.md`)) : null
        },
      }),
    },
    terminals,
    // Watch the containing directory, not the file: JsonStore renames a temp
    // file over the target and so replaces the inode on every save.
    watchStore() {
      const file = path.basename(getStorePath())
      let debounce: ReturnType<typeof setTimeout> | null = null
      storeWatcher = fs.watch(path.dirname(getStorePath()), (_event, filename) => {
        if (filename !== file) return
        if (debounce) clearTimeout(debounce)
        debounce = setTimeout(() => {
          try {
            // Not every write is broadcast by its handler, so skip by revision, not by writer.
            const state: VibeFlowState = getState()
            if (stateRevision(state) !== broadcastRevision) bus.emit('state:changed', state)
          } catch {
            // A half-visible rename on some filesystems; the next event retries.
          }
        }, 200)
      })
      return () => {
        storeWatcher?.close()
      }
    },
    warmModelCatalog() {
      models.warm()
    },
    shutdown() {
      stopReleaseWatch()
      stopRevisionWatch()
      reporter.stop()
      heartbeat.stop()
      clearInterval(nightClock)
      keepAwake.set(false)
      canvasHeartbeat.stop()
      cloudPicker.cancel()
      taste.stop()
      canvas.stopAll()
      cancelAllInstalls()
      habitat.stopAll()
      cancelJiraLogin()
      sessions.shutdown()
      cancelAllChatSends()
      unwatchAllSubAgents()
      progress.untrackAll()
      storeWatcher?.close()
    },
  }
}
