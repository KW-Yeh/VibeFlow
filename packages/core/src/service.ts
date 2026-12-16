import fs from 'fs'
import { existingTerminalFiles, readTerminalFile } from './terminal-files'
import os from 'os'
import path from 'path'
import { randomUUID } from 'crypto'
import {
  findTask,
  getSettings,
  getState,
  getStore,
  getStorePath,
  isMasterTask,
  isRepolessTask,
  listAgents,
  setAgents,
  COLUMN_IDS,
  listTerminals,
  forkTerminals,
  getTerminalLayouts,
  setWorkspaceLayout,
  setWorkspaceGrid,
  removeTask,
  removeTerminals,
  resolveNotificationSettings,
  resolveWorkstationPath,
  setBoard,
  saveTerminal,
  setSettings,
  updateTask,
  type AgentSeat,
  type MemberRetroState,
  type AppSettings,
  type BoardState,
  type ColumnId,
  type Task,
  type TaskOutcome,
  type VibeFlowState,
} from './store'
import { WORKSPACE_LIMIT, layoutProblem, placeInWorkspace, type LayoutCell } from './terminal-layout'
import { gridProblem, type WorkspaceGrid } from './workspace-grid'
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
import { createGithubService, defaultGhRunner, isGithubRef, parseGithubRepo, type GhRunner, type GithubRef } from './github'
import { createJiraService, DEFAULT_POINT_FIELDS, isJiraRef, type JiraRef } from './jira'
import { cancelJiraLogin, getJiraAuthStatus, inputJiraLogin, logoutJira, startJiraLogin, type AcliRunner, type JiraAuthStatus } from './jira-auth'
import {
  captureTaskOutcome,
  checkedOutBranch,
  collectWorkingEntries,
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
  branchExists,
  initRepository,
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
  isCommitSha,
} from './commit-diff'
import { assertMasterRef, createTaskFromInput, moveTaskFromInput, provisionTaskWorktree, resolveProjects } from './tasks'
import { createTag, deleteTag, updateTag } from './tags'
import { ensureStatusTags, setTaskStatus, setTaskTagsWithStatus } from './status-tags'
import type { TitleTranslator } from './branch-name'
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
  buildCodexHome,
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
import { createPipelineEngine, pipelineDir, PipelineError, type GateAction } from './pipeline-engine'
import { builtinPrScripts, createPrWatcher, fetchPendingReviews, postReviewReplies, type PrWatcher, type ReviewReply } from './pr-watcher'
import {
  MASTER_STAGES,
  PIPELINE_FILES,
  PIPELINE_STAGES,
  STAGE_LABELS,
  clampRounds,
  isChildTemplate,
  isPipelineStage,
  normalizeStages,
  pipelineConfigProblem,
  pipelineStartProblem,
  type ChildTemplate,
  type SplitItem,
  type PersonChoice,
  type PipelineRun,
  type PipelineSettings,
  type PipelineStageConfig,
  type PipelineStagesConfig,
} from './pipeline'
import { buildAgentCommand, executorSessionId, nightShiftBrief, taskAgent, taskModel, type MasterContext, type MemberLaunch } from './launch'
import { dispatchable, releaseCandidates, waitingOnDependencies } from './release'
import { columnLabel } from './column-labels'
import { createReporter, isReportId, readReport } from './report'
import { claudeProjectDir, createProgressTracker, type ProgressTarget } from './progress-tracker'
import { MAX_REPLY_CHARS, buildContinuationPrompt, readLastClaudeReply, type ContinuationFacts } from './continuation'
import { createMailbox, frameMessage, isBlocked } from './mailbox'
import { createTasteService } from './taste-service'
import type { CatchMoment, TasteLayer } from './taste/types'
import { inboxDir, inboxReady, pendingMessages, prepareInbox } from './inbox'
import { createNotifier } from './notifier'
import { readyDependents } from './dependencies'
import type { Activity, ProgressNotification, TaskProgress, TokenUsage } from './progress'
import { addUsage, emptyUsage } from './progress'
import { EventBus } from './events'
import type { SessionBackend } from './session-backend'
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
import {
  AGENT_CREW_BUSY,
  AGENT_CREW_OFF,
  AGENT_CREW_OFF_MESSAGE,
  MAX_SEATS,
  agentCrewBusyCards,
  agentCrewBusyMessage,
  agentCrewEnabled,
  assignedCards,
  dispatchProblem,
  seatLimit,
  seatLimitProblem,
  seatNameProblem,
} from './agent-crew'
import {
  buildMemberPlugin,
  commitVersion,
  currentVersion,
  memberDir,
  memberSkillDirs,
  memberSkillNameProblem,
  pruneVersions,
  readExperience,
  readInstructions,
  readProfile,
  readSkills,
  readVersion,
  removeMemberFiles,
  RETRO_EXPERIENCE_MAX,
  entryKey,
  textLength,
  writeInstructions,
  type SkillFiles,
} from './agent-members'
import { exportMembers, importMembers, parseBundle, previewBundle, type ImportPick } from './agent-bundle'
import { applyRetro, condenseTurns, readRetroOutput, readTurns, retroArgs, retroPrompt, tidyPrompt } from './agent-retro'
import {
  guardPluginFiles,
  guardSpecProblem,
  normalizeGuardSpec,
  proposalKey,
  readGuards,
  readProposals,
  writeGuards,
  writeProposals,
  type Guard,
  type GuardSpec,
  type ProposalBody,
} from './agent-guards'
import {
  clearSkinSlot,
  forkSkin,
  freeSkinName,
  initSkin,
  isSkinName,
  listSkins,
  loadActiveSkin,
  removeSkinAvatar,
  renameSkin,
  skinDir,
  skinSlots,
  skinsRoot,
  uploadSkinAsset,
  validateSkinDir,
} from './skins'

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
  /** Only `master` from a client; skin cards come from `agents:restyle`. */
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
// Model ids go into the launch command unquoted.
const SESSION_MODEL = /^[A-Za-z0-9._:-]+$/

const MAX_MESSAGE_LENGTH = 20_000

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

function stageConfigValue(value: unknown, name: string): PipelineStageConfig {
  const v = obj<Record<string, unknown>>(value, name)
  const out: PipelineStageConfig = {}
  if (v.memberId !== undefined && v.memberId !== null && v.memberId !== '') out.memberId = str(v.memberId, `${name}.memberId`)
  if (v.agentCli !== undefined && v.agentCli !== null && v.agentCli !== '') {
    if (v.agentCli !== 'claude' && v.agentCli !== 'codex') invalid(`${name}.agentCli must be claude or codex`)
    out.agentCli = v.agentCli
  }
  if (v.model !== undefined && v.model !== null && v.model !== '') out.model = str(v.model, `${name}.model`).trim().slice(0, 200)
  if (v.effort !== undefined && v.effort !== null && v.effort !== '') {
    if (!AGENT_EFFORTS.includes(v.effort as AgentEffort)) invalid(`${name}.effort is unknown`)
    out.effort = v.effort as AgentEffort
  }
  return out
}

function stagesConfigValue(value: unknown, name = 'config', allowMaster = false): PipelineStagesConfig {
  const v = obj<Record<string, unknown>>(value, name)
  const out: PipelineStagesConfig = {}
  for (const [key, entry] of Object.entries(v)) {
    if (!isPipelineStage(key) && !(allowMaster && (key === 'split' || key === 'integrate'))) invalid(`unknown stage ${key}`)
    if (entry !== undefined && entry !== null) out[key as keyof PipelineStagesConfig] = stageConfigValue(entry, `${name}.${key}`)
  }
  return out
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
  /** Watches pipeline PRs in the background; tests pass a fake one. */
  prWatcher?: PrWatcher
  /** Reads and answers a PR's review items for the pipeline; tests pass a fake one. */
  prReview?: {
    fetch(cwd: string, pr: number): Promise<string>
    reply(cwd: string, pr: number, rows: ReviewReply[]): Promise<void>
  }
}

const LIMIT_TEXT = /hit your [\w -]*limit|usage limit reached/i

/** What a card stopped by a usage limit is told once the limit has reset. */
export const QUOTA_CONTINUE_MESSAGE = '用量額度已經重置。請從中斷的地方繼續剛才的工作。'

export type CoreHandler = (...args: unknown[]) => unknown
/** Channel → handler. Every transport exposes exactly this table. */
export type CoreHandlers = Record<string, CoreHandler>

export interface Core {
  handlers: CoreHandlers
  bus: EventBus
  sessions: SessionBackend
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
export function createCore({ sessions, bus, version, homeDir, ghRunner, githubAuthStatus, acliRunner, jiraAuthStatus, modelCatalog, jevRouter, titleTranslator, prStatus = lookUpPr, quotaProbe = probeAgent, heartbeatClock, resumeSettleMs = 5000, agentRunner = runAgentPrint, prWatcher, prReview }: CoreOptions): Core {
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
  /** Codex cards of members with skills write their rollouts under the member's own CODEX_HOME. */
  function memberCodexHomes(): string[] {
    try {
      const storeDir = path.dirname(getStorePath())
      return listAgents().map((s) => path.join(memberDir(storeDir, s.id), 'codex-home')).filter((dir) => fs.existsSync(dir))
    } catch {
      return []
    }
  }
  const progress = createProgressTracker({
    homeDir: home,
    ignoredSessions: (taskId) => forkTerminals(taskId).map((t) => t.forkSessionId!),
    codexHomes: () => [
      path.join(home, '.codex'),
      ...(libraryCodexHome ? [libraryCodexHome] : []),
      ...memberCodexHomes(),
    ],
    onUpdate: (taskId, value) => {
      bus.emit('progress:update', { taskId, progress: value })
      notifier.retry(taskId)
      mailbox.poke(taskId)
      quotaFromActivity(taskId, value.activity)
      settleIdleDispatched(taskId, value.activity)
      if (agentCrewOn()) pipelines.onActivity(taskId, value.activity)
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
    activity: agentActivity,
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
  /** `brief` replaces the card text as the first message (a pipeline stage). */
  async function startTask(taskId: string, brief?: string): Promise<{ state: VibeFlowState; task: Task }> {
    const task = requireTask(taskId)
    const column = columnOf(task.id)
    if (column !== 'backlog') throw new Error(`只有待辦的卡片可以啟動（目前在${columnLabel(column)}）`)
    const started = moveToColumn(task.id, 'in_progress', {
      launchedAt: Date.now(),
      launchError: undefined,
    })
    bus.emit('state:changed', getState())
    await startTaskSession(started, task.id, { taskId: task.id, launch: {} }, brief)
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
    if (card.pipeline || card.agentId) requireAgentCrewOn()
    const redo = columnOf(card.id) === 'in_progress' ? card.statusNote?.reason : undefined
    updateTask(card.id, { dispatch: { batchId, at: Date.now(), ...(redo ? { redo } : {}) } })
    if (card.pipeline?.phase === 'scheduled') {
      await pipelineCall(() => pipelines.launchScheduled(card.id))
      const current = findTask(card.id)
      if (current?.dispatch) updateTask(card.id, { dispatch: { ...current.dispatch, briefedAt: Date.now() } })
      bus.emit('state:changed', getState())
      return
    }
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
    // A pipeline ends a turn at every hand-off; its gates set the status themselves.
    if (task.pipeline) return
    if (getStore().get('release')?.batchId !== task.dispatch?.batchId) return
    if ((activity.at ?? 0) <= briefedAt) return
    const status = taskStatus(task)
    if (status && status !== 'running') return
    setTaskStatus(getStore(), {
      taskId,
      status: 'needs_review',
      reason: activity.waitingFor === 'permission' ? '卡在權限確認' : 'agent 結束回合但沒有回報狀態',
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

  /** Dispatches between their slot check and their card reaching In Progress. */
  const dispatching = new Map<string, number>()

  function reserveSlot(seatId: string): () => void {
    dispatching.set(seatId, (dispatching.get(seatId) ?? 0) + 1)
    let released = false
    return () => {
      if (released) return
      released = true
      const left = (dispatching.get(seatId) ?? 1) - 1
      if (left > 0) dispatching.set(seatId, left)
      else dispatching.delete(seatId)
    }
  }

  const prScripts = builtinPrScripts(builtinSkillsDir)
  const review = prReview ?? {
    fetch: (cwd: string, pr: number) => fetchPendingReviews(prScripts, cwd, pr),
    reply: (cwd: string, pr: number, rows: ReviewReply[]) => postReviewReplies(prScripts, cwd, pr, rows),
  }
  const pipelines = createPipelineEngine({
    now: () => Date.now(),
    findTask: (taskId) => findTask(taskId) ?? undefined,
    columnOf,
    board: () => getState().board,
    seats: () => listAgents(),
    updateTask,
    changed: () => bus.emit('state:changed', getState()),
    slotFree: (seat, taskId) => {
      const others = assignedCards(seat, getState().board).filter((t) => t.id !== taskId).length
      return others + (dispatching.get(seat.id) ?? 0) < seatLimit(seat)
    },
    reserve: reserveSlot,
    startFromBacklog: async (taskId, brief) => {
      await startTask(taskId, brief)
    },
    continueWith: async (taskId, brief) => {
      await continueTask(taskId, true, () => brief)
    },
    stopSession: (taskId) => teardownTask(taskId),
    sessionAlive: (taskId) => sessions.isAlive(taskId),
    activity: (taskId) => agentActivity(taskId),
    deliver: async (taskId, text) => {
      await attachAgent(taskId)
      await mailbox.deliver(taskId, frameMessage(null, text))
    },
    runTranscripts,
    artifactsDir: (task) => (task.worktreePath && task.workspacePath ? agentArtifactsPath(task.workspacePath, task.worktreePath) : undefined),
    prStatus: (worktree) => prStatus(worktree),
    watcher: prWatcher ?? createPrWatcher(prScripts),
    watchStateFile: (taskId) => {
      const dir = pipelineDir(path.dirname(getStorePath()), taskId)
      fs.mkdirSync(dir, { recursive: true })
      return path.join(dir, 'pr-watch.json')
    },
    fetchPending: (worktree, pr) => review.fetch(worktree, pr),
    postReplies: (worktree, pr, rows) => review.reply(worktree, pr, rows),
    createCard: async (from, title, description) => {
      await createTaskFromInput({ projectPath: from.projectPath, title, description, ...(from.baseBranch ? { baseBranch: from.baseBranch } : {}) })
    },
    retro: (memberId, taskId, runEntryId) => {
      void queueRetro(memberId, taskId, runEntryId)
    },
    isNight: (taskId) => {
      const release = getStore().get('release')
      const batchId = findTask(taskId)?.dispatch?.batchId
      return Boolean(release?.enabled && batchId && release.batchId === batchId)
    },
    nightRunning: () => Boolean(getStore().get('release')?.enabled),
    markStatus: (taskId, status, reason) => {
      setTaskStatus(getStore(), { taskId, status, reason, source: 'host' })
    },
    checkSplit: (master, items) => checkSplit(master, items),
    createChild: (master, item, after) => createChild(master, item, after),
  })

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
    createTask: async (input) => {
      const { task } = await createTaskFromInput(input)
      bus.emit('state:changed', getState())
      return task.id
    },
    runAgent: async (task, prompt, timeoutMs) => {
      const agent: AgentCliId = task ? taskAgent(task) : 'claude'
      const model = task ? launchModel(task, settledRoute(task)) : undefined
      const stdout = await agentRunner(agent, retroArgs(agent, model), prompt, { cwd: os.tmpdir(), timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 })
      return readRetroOutput(agent, stdout).answer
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

  /** What a split must hold before the host creates its cards: real repos, and branches no one else uses (D14). */
  async function checkSplit(master: Task, items: SplitItem[]): Promise<string | null> {
    const problems: string[] = []
    const cards = [...getState().board.backlog, ...getState().board.in_progress, ...getState().board.done]
    for (const item of items) {
      const isDir = await fs.promises.stat(item.projectPath).then((st) => st.isDirectory(), () => false)
      if (!isDir) {
        problems.push(`「${item.key}」的專案不存在：${item.projectPath}`)
        continue
      }
      const repo = await runGit(item.projectPath, ['rev-parse', '--is-inside-work-tree']).then((o) => o.trim() === 'true', () => false)
      if (!repo) {
        problems.push(`「${item.key}」的專案不是 git repo：${item.projectPath}`)
        continue
      }
      if (!item.branch) continue
      const valid = await runGit(item.projectPath, ['check-ref-format', '--branch', item.branch]).then(() => true, () => false)
      if (!valid) problems.push(`「${item.key}」的 branch 名稱不合法：${item.branch}`)
      else if (await branchExists(item.projectPath, item.branch)) problems.push(`「${item.key}」的 branch ${item.branch} 已經存在`)
      else {
        const other = cards.find((t) => t.id !== master.id && t.projectPath === item.projectPath && t.branch === item.branch)
        if (other) problems.push(`「${item.key}」的 branch ${item.branch} 已被卡片「${other.title}」使用`)
      }
    }
    return problems.length ? problems.join('\n') : null
  }

  const MASTER_SPEC_LIMIT = 30_000

  /** One card of a master's split, with the master's spec in its description and a branch no other card of the repo has. */
  async function createChild(master: Task, item: SplitItem, after: string[]): Promise<string> {
    const dir = master.worktreePath && master.workspacePath ? agentArtifactsPath(master.workspacePath, master.worktreePath) : undefined
    const spec = dir ? await fs.promises.readFile(path.join(dir, PIPELINE_FILES.spec), 'utf8').catch(() => '') : ''
    const description = [
      item.description.trim(),
      spec ? `## master 的整體需求（${master.title}）\n\n${spec.length > MASTER_SPEC_LIMIT ? `${spec.slice(0, MASTER_SPEC_LIMIT)}\n\n…（完整內容：${path.join(dir ?? '', PIPELINE_FILES.spec)}）` : spec}` : '',
    ].filter(Boolean).join('\n\n')
    const { task } = await createTaskFromInput({
      projectPath: item.projectPath,
      title: item.title,
      description,
      masterId: master.id,
      ...(after.length ? { after } : {}),
      ...(item.baseBranch ? { baseBranch: item.baseBranch } : {}),
      ...(item.branch ? { branch: item.branch } : {}),
      ...(master.agentCli ? { agentCli: master.agentCli } : {}),
    })
    if (!item.branch && task.branch) {
      const cards = [...getState().board.backlog, ...getState().board.in_progress, ...getState().board.done]
      const taken = cards.some((t) => t.id !== task.id && t.projectPath === task.projectPath && t.branch === task.branch)
      if (taken) updateTask(task.id, { branch: `${task.branch}-${task.id}` })
    }
    bus.emit('state:changed', getState())
    return task.id
  }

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
  function agentCrewOn(): boolean {
    try {
      return agentCrewEnabled(getState())
    } catch {
      return false
    }
  }
  const schedulePipelines = () => queueMicrotask(() => {
    if (agentCrewOn()) void pipelines.tick().catch(() => {})
  })
  const stopReleaseWatch = bus.on((channel) => {
    if (channel !== 'state:changed') return
    scheduleRelease()
    schedulePipelines()
  })
  scheduleRelease()
  try {
    if (agentCrewOn()) pipelines.resume()
  } catch {
    // No store yet: no pipeline is running.
  }
  schedulePipelines()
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

  /** Session keys belong to known tasks or a standalone terminal opened here. */
  function requireSessionKey(sessionKey: unknown): string {
    const key = str(sessionKey, 'sessionKey')
    if (isStandaloneKey(key)) return key
    requireTask(key.split(':')[0])
    return key
  }

  function terminalDirectory(sessionKey: unknown): string {
    const key = requireSessionKey(sessionKey)
    const known = standaloneTerminals.get(key) ?? terminalDirectories.get(key)
    if (known) return known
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

  /**
   * The member a card belongs to, as its launch needs it (agent-team): its
   * instruction and experience, and its skills plus the Library skills it
   * picked that are not on for every card.
   */
  async function memberLaunchInfo(task: Task): Promise<MemberLaunch | undefined> {
    const seat = task.agentId ? listAgents().find((s) => s.id === task.agentId) : undefined
    return seat ? memberLaunchFor(seat, taskAgent(task), task.worktreePath) : undefined
  }

  async function memberLaunchFor(seat: AgentSeat, agent: AgentCliId, cwd: string | undefined): Promise<MemberLaunch> {
    const storeDir = crewStoreDir()
    const root = await libraryRoot()
    const picked = new Set(seat.librarySkills ?? [])
    const fromLibrary = picked.size
      ? listLibrary(root).filter((e) => e.kind === 'skill' && !e.enabled && picked.has(e.name)).map((e) => ({ name: e.name, dir: e.path }))
      : []
    const own = memberSkillDirs(storeDir, seat.id)
    const ownNames = new Set(own.map((s) => s.name))
    const skills = [...own, ...fromLibrary.filter((s) => !ownNames.has(s.name))]
    const guards = readGuards(memberDir(storeDir, seat.id))
    const member: MemberLaunch = {
      name: seat.name,
      instructions: readInstructions(storeDir, seat.id),
      experience: readExperience(storeDir, seat.id),
      ...(guards.length ? { guards } : {}),
    }
    if (agent === 'claude') {
      if (!skills.length && !guards.length) return member
      return { ...member, pluginDir: buildMemberPlugin(storeDir, seat.id, skills, guardPluginFiles(guards)) }
    }
    if (!skills.length) return member
    const codexHome = path.join(memberDir(storeDir, seat.id), 'codex-home')
    buildCodexHome(root, cwd, undefined, undefined, { codexHome, skills })
    return { ...member, codexHome }
  }

  async function launchCommand(task: Task, intent: LaunchIntent, continuation?: string): Promise<string> {
    const settings = getSettings()
    const library = await libraryLaunchInfo(task.worktreePath)
    const boardCli = await boardCliLaunchInfo()
    if (task.role === 'skin' && !boardCli?.cliPath) {
      throw coded('NO_BOARD_CLI', '造型卡需要 board CLI（VIBEFLOW_CLI）才能套用造型，這個環境沒有，無法啟動')
    }
    const isContinuation = Boolean(continuation)
    const firstLaunch = !continuation && !intent.resume && intent.includeTaskPrompt !== false
    if (firstLaunch && task.dispatch && !task.dispatch.briefedAt && !task.pipeline) {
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
        preface,
        continuation,
        masterContext: masterContextOf(task),
        member: await memberLaunchInfo(task),
        readDirs: integrationReadDirs(task),
      },
      task.workspacePath
    )
  }

  /** A master's integration check reads each of its cards' worktrees. */
  function integrationReadDirs(task: Task): string[] | undefined {
    const p = task.pipeline
    if (p?.kind !== 'master' || p.stage !== 'integrate') return undefined
    return Object.values(p.master?.childIds ?? {}).map((id) => findTask(id)?.worktreePath).filter((d): d is string => Boolean(d))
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
        member: await memberLaunchInfo(task),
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

  function claudeSessionFile(cwd: string, sessionId: string): string {
    // Claude stores each session at ~/.claude/projects/<cwd-with-non-alphanumerics-as-dashes>/<id>.jsonl.
    const munged = cwd.replace(/[^a-zA-Z0-9]/g, '-')
    return path.join(os.homedir(), '.claude', 'projects', munged, `${sessionId}.jsonl`)
  }

  async function removeTaskWorktree(task: Task): Promise<void> {
    if (!task.projectPath || !task.worktreePath || task.inPlace) return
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
  // both ask while `fetch` is still running.
  const provisioning = new Map<string, Promise<Task>>()
  // One provisioning per project at a time (agent-pipeline D14): two cards of
  // a repo starting together would both see a branch name as free.
  const projectQueue = new Map<string, Promise<unknown>>()

  function provisionInTurn(task: Task): ReturnType<typeof provisionTaskWorktree> {
    const key = task.projectPath || task.id
    const mine = (projectQueue.get(key) ?? Promise.resolve()).catch(() => {}).then(() => provisionTaskWorktree(task))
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
    if (task.worktreePath) return Promise.resolve(task)
    const pending = provisioning.get(task.id)
    if (pending) return pending
    const run = (async () => {
      try {
        updateTask(task.id, { ...(await provisionInTurn(task)), launchError: undefined })
        bus.emit('state:changed', getState())
      } catch (err) {
        returnUnstarted(task.id, (err as Error).message)
        throw err
      }
      const provisioned = findTask(task.id)
      if (!provisioned) throw new Error('找不到要執行的任務')
      return provisioned
    })().finally(() => provisioning.delete(task.id))
    provisioning.set(task.id, run)
    return run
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
    const task = p.launch ? await ensureProvisioned(requested) : pending ? await pending : requested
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

  // --- Agent page (agent-crew) ---

  const crewStoreDir = () => path.dirname(getStorePath())

  async function pipelineCall<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn()
    } catch (err) {
      if (err instanceof PipelineError) throw coded(err.code, err.message)
      throw err
    }
  }
  const openingSessions = new Set<string>()

  function requireSeat(seatId: unknown): AgentSeat {
    const seat = listAgents().find((s) => s.id === str(seatId, 'agentId'))
    if (!seat) throw coded('UNKNOWN_AGENT', `找不到 Agent：${String(seatId)}`)
    return seat
  }

  function saveSeat(seat: AgentSeat): void {
    const seats = listAgents()
    setAgents(seats.some((s) => s.id === seat.id) ? seats.map((s) => (s.id === seat.id ? seat : s)) : [...seats, seat])
  }

  interface SeatPayload {
    name?: unknown
    avatar?: unknown
    maxConcurrent?: unknown
    librarySkills?: unknown
    instructions?: unknown
  }

  /** The seat fields a payload sets; absent keeps, '' / null clears an optional one. */
  function seatPatch(p: SeatPayload, exceptId?: string): Partial<AgentSeat> {
    const patch: Partial<AgentSeat> = {}
    if (p.name !== undefined) {
      const problem = seatNameProblem(str(p.name, 'name'), listAgents(), exceptId)
      if (problem) throw coded('INVALID_NAME', problem)
      patch.name = (p.name as string).trim()
    }
    if (p.librarySkills !== undefined) {
      if (!Array.isArray(p.librarySkills) || p.librarySkills.some((n) => typeof n !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(n))) {
        invalid('librarySkills must be Library skill names')
      }
      const names = [...new Set(p.librarySkills as string[])]
      patch.librarySkills = names.length ? names : undefined
    }
    if (p.avatar !== undefined) {
      if (p.avatar !== null && !/^[a-z0-9-]{1,32}$/.test(str(p.avatar, 'avatar'))) invalid('avatar must be an avatar id')
      patch.avatar = (p.avatar as string | null) ?? undefined
    }
    if (p.maxConcurrent !== undefined) {
      const problem = seatLimitProblem(p.maxConcurrent)
      if (problem) invalid(problem)
      patch.maxConcurrent = p.maxConcurrent as number
    }
    return patch
  }

  /** Drop a seat and every card's link to it; the cards stay and keep running (D1). */
  function forgetSeat(seatId: string): void {
    setAgents(listAgents().filter((s) => s.id !== seatId))
    const board = getState().board
    if (COLUMNS.some((col) => board[col].some((t) => t.agentId === seatId))) {
      const next = { ...board }
      for (const col of COLUMNS) {
        next[col] = board[col].map((t) => {
          if (t.agentId !== seatId) return t
          const { agentId: _gone, ...rest } = t
          return rest
        })
      }
      setBoard(next)
    }
  }

  // On Windows the agent a session just ran keeps its folder open for a few
  // seconds after the kill; the card goes now and the folder as soon as it is free.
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

  /** A person's change to a member's experience or skills: a new version, refused while a retro runs. */
  function commitMemberEdit(seat: AgentSeat, edit: { experience: string; skills: Record<string, SkillFiles>; summary: string; from?: number }) {
    if (seat.retro?.state === 'running') throw coded('RETRO_RUNNING', '這個成員正在覆盤，等它結束再改')
    let n: number
    try {
      n = commitVersion(crewStoreDir(), seat.id, {
        experience: edit.experience,
        skills: edit.skills,
        source: edit.from ? { kind: 'rollback', from: edit.from } : { kind: 'user' },
        summary: edit.summary,
      }).n
    } catch (err) {
      throw coded('INVALID_REQUEST', (err as Error).message)
    }
    const latest = listAgents().find((s) => s.id === seat.id)
    if (latest) saveSeat({ ...latest, version: n, seenVersion: n })
    syncSeatFiles(seat.id)
    bus.emit('state:changed', getState())
    return readProfile(crewStoreDir(), seat.id)
  }

  function setSeatRetro(memberId: string, retro: AgentSeat['retro'], usage?: TokenUsage): void {
    const seat = listAgents().find((s) => s.id === memberId)
    if (!seat) return
    const next: AgentSeat = { ...seat }
    if (retro) next.retro = retro
    else delete next.retro
    if (usage) next.retroUsage = addUsage(seat.retroUsage ?? emptyUsage(), usage)
    saveSeat(next)
  }

  function outcomeLine(outcome: TaskOutcome | undefined): string | undefined {
    if (!outcome) return undefined
    const commits = outcome.commits.slice(0, 10).map((c) => c.subject).filter(Boolean)
    return `${outcome.commits.length} 個 commit，${outcome.files.length} 個檔案，+${outcome.additions} −${outcome.deletions}${commits.length ? `：${commits.join('；')}` : ''}`
  }

  type RetroTarget = { kind: 'card'; taskId: string; runEntryId?: string } | { kind: 'tidy' }

  function requireAgentCrewOn(): void {
    if (!agentCrewEnabled(getState())) throw coded(AGENT_CREW_OFF, AGENT_CREW_OFF_MESSAGE)
  }

  /** One retro at a time per member, so two never write over each other's experience. */
  const retroQueues = new Map<string, Promise<void>>()
  function queueRetro(memberId: string, taskId: string, runEntryId?: string): Promise<void> {
    if (!agentCrewEnabled(getState())) return Promise.resolve()
    if (runEntryId) setRunRetro(taskId, runEntryId, { state: 'running' })
    return enqueueRetro(memberId, { kind: 'card', taskId, runEntryId })
  }

  function enqueueRetro(memberId: string, target: RetroTarget): Promise<void> {
    const run = (retroQueues.get(memberId) ?? Promise.resolve()).then(() => runRetro(memberId, target))
    retroQueues.set(memberId, run)
    void run.finally(() => {
      if (retroQueues.get(memberId) === run) retroQueues.delete(memberId)
    })
    return run
  }

  /** One pipeline run's retro state, kept on the run itself. */
  function setRunRetro(taskId: string, runEntryId: string, retro: NonNullable<PipelineRun['retro']>): void {
    const task = findTask(taskId)
    if (!task?.pipeline) return
    updateTask(taskId, { pipeline: { ...task.pipeline, history: task.pipeline.history.map((r) => (r.id === runEntryId ? { ...r, retro } : r)) } })
  }

  /** A tidy has no card of its own: it runs on the CLI and model of the member's newest card (D11). */
  function latestMemberCard(memberId: string): Task | undefined {
    const board = getState().board
    return COLUMNS.flatMap((col) => board[col])
      .filter((t) => t.agentId === memberId && t.role !== 'skin')
      .sort((x, y) => (y.launchedAt ?? y.createdAt ?? 0) - (x.launchedAt ?? x.createdAt ?? 0))[0]
  }

  /** The seat fields read off a member's files, so the page needs no profile to show them. */
  function syncSeatFiles(memberId: string): void {
    const seat = listAgents().find((s) => s.id === memberId)
    if (!seat) return
    const storeDir = crewStoreDir()
    const pending = readProposals(memberDir(storeDir, memberId)).pending.length
    const tidyDue = textLength(readExperience(storeDir, memberId).trim()) > RETRO_EXPERIENCE_MAX
    const next: AgentSeat = { ...seat }
    if (pending) next.pendingProposals = pending
    else delete next.pendingProposals
    if (tidyDue) next.tidyDue = true
    else delete next.tidyDue
    if (next.pendingProposals !== seat.pendingProposals || next.tidyDue !== seat.tidyDue) saveSeat(next)
  }

  try {
    // Experience written under the old 4,000-character limit waits for a tidy (agent-team D24).
    for (const seat of listAgents()) {
      syncSeatFiles(seat.id)
      pruneVersions(crewStoreDir(), seat.id)
    }
  } catch {
    // No store yet: no member.
  }

  /**
   * A card's retro, a pipeline stage's (only that session's transcripts, plus
   * what later stages said about it), or a tidy of the member's own content.
   */
  async function runRetro(memberId: string, target: RetroTarget): Promise<void> {
    const seat = listAgents().find((s) => s.id === memberId)
    if (!seat) return
    const task = target.kind === 'card' ? findTask(target.taskId) : undefined
    if (target.kind === 'card' && !task) return
    const stageRun = target.kind === 'card' && target.runEntryId ? task?.pipeline?.history.find((r) => r.id === target.runEntryId) : undefined
    if (target.kind === 'card' && target.runEntryId && !stageRun) return
    const running: MemberRetroState = task ? { state: 'running', taskId: task.id } : { state: 'running', tidy: true }
    setSeatRetro(memberId, running)
    bus.emit('state:changed', getState())
    try {
      const storeDir = crewStoreDir()
      const folder = memberDir(storeDir, memberId)
      fs.mkdirSync(folder, { recursive: true })
      const proposalFile = readProposals(folder)
      const pending = proposalFile.pending.map(({ id: _i, at: _a, from: _f, ...body }) => body as ProposalBody)
      const rejected = proposalFile.rejected.map((r) => r.key)
      const current = { experience: readExperience(storeDir, memberId), skills: readSkills(storeDir, memberId) }
      const baseVersion = currentVersion(storeDir, memberId)
      const member = {
        memberName: seat.name,
        instructions: readInstructions(storeDir, memberId),
        ...current,
        guards: readGuards(folder),
        pending,
        rejected,
      }
      const prompt = task
        ? retroPrompt({
          ...member,
          card: { title: task.title, description: task.description, outcome: outcomeLine(task.outcome) },
          transcript: condenseTurns(readTurns((stageRun ? stageRun.transcripts : task.retro?.transcripts) ?? [])),
          ...(stageRun ? { stage: STAGE_LABELS[stageRun.stage], signals: stageRun.signals } : {}),
        })
        : tidyPrompt(member)
      const runAs = task ?? latestMemberCard(memberId)
      const agent: AgentCliId = runAs ? taskAgent(runAs) : 'claude'
      const model = runAs ? launchModel(runAs, settledRoute(runAs)) : undefined
      const stdout = await agentRunner(agent, retroArgs(agent, model), prompt, {
        cwd: folder,
        timeout: 5 * 60_000,
        maxBuffer: 2 * 1024 * 1024,
      })
      const { answer, usage } = readRetroOutput(agent, stdout)
      if (usage) setSeatRetro(memberId, running, usage)
      const result = applyRetro(answer, { ...current, pending, rejected })
      if (currentVersion(storeDir, memberId) !== baseVersion) throw new Error('覆盤期間經驗被改過，這次結果沒有寫入：請重新覆盤')
      const version = result.changed
        ? commitVersion(storeDir, memberId, {
          experience: result.experience,
          skills: result.skills,
          source: task ? { kind: 'retro', taskId: task.id, title: task.title } : { kind: 'tidy' },
          summary: result.summary,
          changes: result.changes,
          droppedProposals: result.droppedProposals,
        }).n
        : undefined
      if (result.proposals.length) {
        const at = Date.now()
        const from = task ? { taskId: task.id, title: task.title } : { tidy: true as const }
        writeProposals(folder, {
          ...proposalFile,
          pending: [...proposalFile.pending, ...result.proposals.map((p) => ({ ...p, id: randomUUID().slice(0, 8), at, from }))],
        })
      }
      if (task) {
        const latest = findTask(task.id)
        if (stageRun) setRunRetro(task.id, stageRun.id, { state: 'done', ...(version ? { version } : {}) })
        else if (latest) updateTask(task.id, { retro: { ...latest.retro, at: Date.now(), ...(version ? { version } : {}) } })
      }
      const latestSeat = version ? listAgents().find((s) => s.id === memberId) : undefined
      if (latestSeat) saveSeat({ ...latestSeat, version })
      setSeatRetro(memberId, undefined)
      syncSeatFiles(memberId)
    } catch (err) {
      const error = (err as Error).message.slice(0, 300)
      setSeatRetro(memberId, { ...running, state: 'failed', error })
      if (stageRun && task) setRunRetro(task.id, stageRun.id, { state: 'failed', error })
    }
    bus.emit('state:changed', getState())
  }

  /** Which skin a skin card or the page means: `{ new: name }` makes one first. */
  function skinTarget(value: unknown): { name: string; created: boolean } {
    if (typeof value === 'string') {
      if (!isSkinName(value)) invalid('skin must be a skin name')
      if (!fs.existsSync(skinDir(crewStoreDir(), value))) throw coded('SKIN_NOT_FOUND', `找不到造型「${value}」`)
      return { name: value, created: false }
    }
    const p = obj<{ new?: unknown }>(value, 'skin')
    const name = str(p.new, 'skin.new').trim()
    if (!isSkinName(name)) throw coded('INVALID_SKIN_NAME', '造型名稱只能用 a-z、0-9、-（1–32 字）')
    initSkin(crewStoreDir(), name)
    return { name, created: true }
  }

  /** A skin card still running in this skin's folder: it must not be renamed under it. */
  function skinInUse(name: string): Task | undefined {
    return getState().board.in_progress.find((t) => t.role === 'skin' && t.skinName === name)
  }

  function activeSkinName(): string | undefined {
    return getSettings().agentCrew?.skin
  }

  function setActiveSkin(name: string | undefined, applied = false): void {
    setSettings({ agentCrew: { ...getSettings().agentCrew, skin: name, ...(applied ? { skinAppliedAt: Date.now() } : {}) } })
    bus.emit('state:changed', getState())
  }

  /** The built-in default cannot be edited: the first edit copies it into 「我的造型」 (D10). */
  function editableSkin(name: unknown): { name: string; forked: boolean } {
    if (name !== undefined && name !== null) {
      if (!isSkinName(name)) invalid('skin must be a skin name')
      return { name, forked: false }
    }
    const current = activeSkinName()
    if (current && fs.existsSync(skinDir(crewStoreDir(), current))) return { name: current, forked: false }
    const forked = freeSkinName(crewStoreDir(), 'my-skin')
    forkSkin(crewStoreDir(), null, forked)
    setActiveSkin(forked)
    return { name: forked, forked: true }
  }

  function skinsChanged(): void {
    bus.emit('skins:changed', { at: Date.now() })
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
        const flag = obj<{ multiCardWorkspace?: unknown }>(value.experimental, 'experimental').multiCardWorkspace
        if (flag !== undefined && typeof flag !== 'boolean') invalid('experimental.multiCardWorkspace must be a boolean')
      }
      if (value.agentCrew !== undefined) {
        // Only the page switch is set here; the skin goes through skins:apply, which validates it.
        const enabled = obj<{ enabled?: unknown }>(value.agentCrew, 'agentCrew').enabled
        if (enabled !== undefined && typeof enabled !== 'boolean') invalid('agentCrew.enabled must be a boolean')
        value.agentCrew = enabled === undefined ? undefined : { enabled }
        if (enabled === false && agentCrewEnabled(getState())) {
          const busy = agentCrewBusyCards(getState().board)
          if (busy.length) throw coded(AGENT_CREW_BUSY, agentCrewBusyMessage(busy))
        }
      }
      if (value.jira !== undefined) {
        const fields = obj<{ storyPointsFields?: unknown }>(value.jira, 'jira')?.storyPointsFields
        if (fields !== undefined && (!Array.isArray(fields) || !fields.every((field) => typeof field === 'string' && /^customfield_\d+$/.test(field)))) invalid('jira.storyPointsFields must contain customfield IDs')
        jira.clear()
      }
      const crewWasOn = agentCrewEnabled(getState())
      setSettings(value)
      if (!crewWasOn && agentCrewEnabled(getState())) {
        pipelines.resume()
        bus.emit('state:changed', getState())
      }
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
        const task = !requested.worktreePath && (column === 'in_progress' || isRepolessTask(requested))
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
        ...(saved?.memberId ? { memberId: saved.memberId } : {}),
      })
      standaloneTerminals.set(key, cwd)
      if (!p.taskId && projectPath) recordRecentProject(getStore(), cwd)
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

    'workspaceGrid:set': (payload) => {
      const problem = gridProblem(payload)
      if (problem) invalid(problem)
      const grid = payload as WorkspaceGrid
      const running = new Set(getState().board.in_progress.map((t) => t.id))
      if (grid.order.some((id) => !running.has(id))) invalid('order lists a card that is not running')
      setWorkspaceGrid({ order: [...grid.order], groups: [...grid.groups] })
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
      mailbox.userInput(requireSessionKey(p.sessionKey), str(p.data, 'data'))
    },

    'pty:resize': (payload) => {
      const p = obj<{ sessionKey: unknown; cols: unknown; rows: unknown }>(payload, 'payload')
      if (typeof p.cols !== 'number' || typeof p.rows !== 'number') invalid('cols/rows must be numbers')
      sessions.resize(requireSessionKey(p.sessionKey), p.cols, p.rows)
    },

    // A pane closed before its listing reached the frontend still names a shell to end.
    'pty:kill': (sessionKey) => {
      const key = str(sessionKey, 'sessionKey')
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
      // A pipeline card learns per stage: its open session gets its retro here.
      if (task.pipeline) await pipelines.closeOnDone(task.id)
      // Last read of the run's transcripts while the worktree they are keyed by still exists.
      const learns = Boolean(task.agentId && task.launchedAt && !task.retro?.at && !task.pipeline && agentCrewEnabled(getState()))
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
        ...(outcome ? { outcome } : {}),
        ...(usage ? { usage } : {}),
        ...(learns ? { retro: { transcripts } } : {}),
      })
      if (scores) void taste.queueScoring(task.id)
      void taste.refresh().catch(() => undefined)
      if (learns && columnOf(task.id) === 'done' && listAgents().some((s) => s.id === task.agentId)) {
        queueRetro(task.agentId!, task.id)
      }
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
      // The folder VibeFlow made for a master (or a skin card) goes with it; one
      // the user chose stays, and a skin card's skin is its workDir, never removed.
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

    // --- Agent page (agent-crew spec) ---

    // Task ids whose session is alive: the page tells working from stopped with it.
    'agents:runningIds': async () => (await sessions.list()).filter((key) => !key.includes(':')),

    'agents:create': async (payload) => {
      const p = obj<SeatPayload>(payload, 'payload')
      if (listAgents().length >= MAX_SEATS) throw coded('SEATS_FULL', `最多 ${MAX_SEATS} 個成員`)
      if (p.name === undefined) invalid('name is required')
      const instructions = p.instructions === undefined ? '' : str(p.instructions, 'instructions')
      const patch = seatPatch(p)
      const seat: AgentSeat = {
        id: `agent_${randomUUID().slice(0, 8)}`,
        name: patch.name!,
        ...(patch.avatar ? { avatar: patch.avatar } : {}),
        ...(patch.maxConcurrent ? { maxConcurrent: patch.maxConcurrent } : {}),
        ...(patch.librarySkills ? { librarySkills: patch.librarySkills } : {}),
        createdAt: Date.now(),
      }
      if (instructions.trim()) writeInstructions(crewStoreDir(), seat.id, instructions)
      saveSeat(seat)
      bus.emit('state:changed', getState())
      return { state: getState(), agent: seat }
    },

    'agents:update': (payload) => {
      const p = obj<SeatPayload & { agentId: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      const next = { ...seat, ...seatPatch(p, seat.id) }
      if (!next.librarySkills) delete next.librarySkills
      if (p.instructions !== undefined) writeInstructions(crewStoreDir(), seat.id, str(p.instructions, 'instructions'))
      saveSeat(next)
      bus.emit('state:changed', getState())
      return getState()
    },

    // Removing a member never stops its cards: they stay on the board, running,
    // just no longer anyone's. Its instruction, experience and skills go.
    'agents:remove': async (agentIdValue) => {
      const seat = requireSeat(agentIdValue)
      for (const terminal of listTerminals()) {
        if (terminal.memberId !== seat.id) continue
        const { memberId: _gone, ...rest } = terminal
        saveTerminal(rest)
      }
      forgetSeat(seat.id)
      removeMemberFiles(crewStoreDir(), seat.id)
      bus.emit('state:changed', getState())
      return getState()
    },

    // Run a member's retro on one of its Done cards by hand: a retry after a
    // failure, or a card that was never looked back on.
    'agents:retro': (payload) => {
      requireAgentCrewOn()
      const p = obj<{ agentId: unknown; taskId: unknown; runId?: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      const task = requireTask(p.taskId)
      if (p.runId !== undefined) {
        const run = task.pipeline?.history.find((r) => r.id === str(p.runId, 'runId'))
        if (!run || run.memberId !== seat.id) throw coded('NOT_MEMBER_CARD', '這一段不屬於這個成員')
        if (run.retro?.state !== 'failed') throw coded('ALREADY_REVIEWED', '這一段沒有失敗的覆盤')
        void queueRetro(seat.id, task.id, run.id)
        return getState()
      }
      if (task.agentId !== seat.id) throw coded('NOT_MEMBER_CARD', '這張卡片不屬於這個成員')
      if (columnOf(task.id) !== 'done') throw coded('NOT_DONE', '只有已完成的卡片可以覆盤')
      if (task.retro?.at) throw coded('ALREADY_REVIEWED', '這張卡片已經覆盤過')
      if (seat.retro?.state === 'running' && seat.retro.taskId === task.id) throw coded('RETRO_RUNNING', '這張卡片正在覆盤')
      void queueRetro(seat.id, task.id)
      return getState()
    },

    'agents:tidy': (agentIdValue) => {
      requireAgentCrewOn()
      const seat = requireSeat(agentIdValue)
      if (seat.retro?.state === 'running') throw coded('RETRO_RUNNING', '這個成員正在覆盤，等它結束再整理')
      void enqueueRetro(seat.id, { kind: 'tidy' })
      return getState()
    },

    'agents:saveGuard': (payload) => {
      const p = obj<{ agentId: unknown; guard: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      const g = obj<{ id?: unknown }>(p.guard, 'guard')
      const problem = guardSpecProblem(g)
      if (problem) invalid(problem)
      const folder = memberDir(crewStoreDir(), seat.id)
      const guards = readGuards(folder)
      const spec = normalizeGuardSpec(g as unknown as GuardSpec)
      if (g.id !== undefined) {
        const id = str(g.id, 'guard.id')
        if (!guards.some((x) => x.id === id)) throw coded('NOT_FOUND', '找不到這條守則')
        writeGuards(folder, guards.map((x) => (x.id === id ? { ...x, ...spec } : x)))
      } else {
        writeGuards(folder, [...guards, { ...spec, id: randomUUID().slice(0, 8), source: { kind: 'user' }, at: Date.now() }])
      }
      bus.emit('state:changed', getState())
      return readProfile(crewStoreDir(), seat.id)
    },

    'agents:deleteGuard': (payload) => {
      const p = obj<{ agentId: unknown; id: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      const id = str(p.id, 'id')
      const folder = memberDir(crewStoreDir(), seat.id)
      const guards = readGuards(folder)
      if (!guards.some((x) => x.id === id)) throw coded('NOT_FOUND', '找不到這條守則')
      writeGuards(folder, guards.filter((x) => x.id !== id))
      bus.emit('state:changed', getState())
      return readProfile(crewStoreDir(), seat.id)
    },

    // A retro only proposes guards and instruction lines; the person decides (agent-team D22).
    'agents:resolveProposal': (payload) => {
      const p = obj<{ agentId: unknown; id: unknown; accept: unknown; guard?: unknown; text?: unknown; dropInstructionLine?: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      if (seat.retro?.state === 'running') throw coded('RETRO_RUNNING', '這個成員正在覆盤，等它結束再處理提議')
      if (typeof p.accept !== 'boolean') invalid('accept must be a boolean')
      const storeDir = crewStoreDir()
      const folder = memberDir(storeDir, seat.id)
      const file = readProposals(folder)
      const proposal = file.pending.find((x) => x.id === str(p.id, 'id'))
      if (!proposal) throw coded('NOT_FOUND', '找不到這個提議')
      const rest = file.pending.filter((x) => x.id !== proposal.id)
      if (!p.accept) {
        writeProposals(folder, { pending: rest, rejected: [...file.rejected, { key: proposalKey(proposal), at: Date.now() }] })
      } else if (proposal.kind === 'guard') {
        const spec = p.guard === undefined ? proposal.guard : (p.guard as GuardSpec)
        const problem = guardSpecProblem(spec)
        if (problem) invalid(problem)
        if (p.dropInstructionLine === true) {
          if (!proposal.instructionLine) invalid('這個提議沒有指出指示裡的哪一句')
          const lines = readInstructions(storeDir, seat.id).split('\n')
          const at = lines.findIndex((line) => line.trim() === proposal.instructionLine)
          if (at < 0) throw coded('NOT_FOUND', '指示裡找不到那一句，可能已經改過')
          writeInstructions(storeDir, seat.id, [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n'))
        }
        const guard: Guard = {
          ...normalizeGuardSpec(spec),
          id: randomUUID().slice(0, 8),
          source: { kind: 'proposal', ...(proposal.from.taskId ? { taskId: proposal.from.taskId } : {}), ...(proposal.from.title ? { title: proposal.from.title } : {}) },
          at: Date.now(),
        }
        writeGuards(folder, [...readGuards(folder), guard])
        writeProposals(folder, { ...file, pending: rest })
      } else {
        const text = p.text === undefined ? proposal.text : str(p.text, 'text').trim()
        if (!text) invalid('text must not be empty')
        const experience = readExperience(storeDir, seat.id)
        const lines = experience.split('\n')
        const at = lines.findIndex((line) => entryKey(line) === entryKey(proposal.entry))
        const instructions = readInstructions(storeDir, seat.id).replace(/\s+$/, '')
        writeInstructions(storeDir, seat.id, instructions ? `${instructions}\n${text}` : text)
        writeProposals(folder, { ...file, pending: rest })
        if (at >= 0) {
          commitMemberEdit(seat, {
            experience: [...lines.slice(0, at), ...lines.slice(at + 1)].join('\n'),
            skills: readSkills(storeDir, seat.id),
            summary: '經驗升格成指示',
          })
        }
      }
      syncSeatFiles(seat.id)
      bus.emit('state:changed', getState())
      return readProfile(storeDir, seat.id)
    },

    'agents:profile': (agentIdValue) => {
      const seat = requireSeat(agentIdValue)
      return readProfile(crewStoreDir(), seat.id)
    },

    'agents:version': (payload) => {
      const p = obj<{ agentId: unknown; n: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      const version = readVersion(crewStoreDir(), seat.id, typeof p.n === 'number' ? p.n : NaN)
      if (!version) throw coded('NOT_FOUND', `找不到版本 ${String(p.n)}`)
      return version
    },

    'agents:setExperience': (payload) => {
      const p = obj<{ agentId: unknown; experience: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      const storeDir = crewStoreDir()
      return commitMemberEdit(seat, {
        experience: str(p.experience, 'experience').trim(),
        skills: readSkills(storeDir, seat.id),
        summary: '編輯經驗',
      })
    },

    'agents:rollback': (payload) => {
      const p = obj<{ agentId: unknown; n: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      const version = readVersion(crewStoreDir(), seat.id, typeof p.n === 'number' ? p.n : NaN)
      if (!version) throw coded('NOT_FOUND', `找不到版本 ${String(p.n)}`)
      return commitMemberEdit(seat, { experience: version.experience, skills: version.skills, summary: `回到 v${version.n}`, from: version.n })
    },

    'agents:saveSkill': (payload) => {
      const p = obj<{ agentId: unknown; name: unknown; content: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      const problem = memberSkillNameProblem(p.name)
      if (problem) invalid(problem)
      const name = p.name as string
      const skills = readSkills(crewStoreDir(), seat.id)
      skills[name] = { ...(skills[name] ?? {}), 'SKILL.md': str(p.content, 'content') }
      return commitMemberEdit(seat, { experience: readExperience(crewStoreDir(), seat.id), skills, summary: `編輯 skill ${name}` })
    },

    'agents:deleteSkill': (payload) => {
      const p = obj<{ agentId: unknown; name: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      const name = str(p.name, 'name')
      const skills = readSkills(crewStoreDir(), seat.id)
      if (!skills[name]) throw coded('NOT_FOUND', `找不到 skill：${name}`)
      delete skills[name]
      return commitMemberEdit(seat, { experience: readExperience(crewStoreDir(), seat.id), skills, summary: `刪除 skill ${name}` })
    },

    'agents:markSeen': (agentIdValue) => {
      const seat = requireSeat(agentIdValue)
      const version = currentVersion(crewStoreDir(), seat.id)
      if ((seat.seenVersion ?? 0) !== version) {
        saveSeat({ ...seat, seenVersion: version })
        bus.emit('state:changed', getState())
      }
      return getState()
    },

    'agents:export': (payload) => {
      const p = obj<{ agentIds?: unknown; all?: unknown }>(payload, 'payload')
      const seats = p.all === true
        ? listAgents()
        : (Array.isArray(p.agentIds) ? p.agentIds : invalid('agentIds must be an array')).map((id) => requireSeat(id))
      if (!seats.length) invalid('nothing to export')
      return { text: exportMembers(crewStoreDir(), seats), names: seats.map((s) => s.name) }
    },

    'agents:importPreview': async (text) => {
      const bundle = parseBundle(str(text, 'text'))
      const library = listLibrary(await libraryRoot()).filter((e) => e.kind === 'skill').map((e) => e.name)
      return previewBundle(bundle, listAgents(), library)
    },

    'agents:import': (payload) => {
      const p = obj<{ text: unknown; picks: unknown }>(payload, 'payload')
      const bundle = parseBundle(str(p.text, 'text'))
      if (!Array.isArray(p.picks) || !p.picks.length) invalid('picks must be a non-empty array')
      const picks: ImportPick[] = (p.picks as unknown[]).map((raw) => {
        const pick = obj<{ index: unknown; name: unknown; replaceId?: unknown }>(raw, 'pick')
        if (typeof pick.index !== 'number' || !Number.isInteger(pick.index)) invalid('pick.index must be an integer')
        return {
          index: pick.index,
          name: str(pick.name, 'pick.name').trim(),
          ...(pick.replaceId !== undefined && pick.replaceId !== null ? { replaceId: str(pick.replaceId, 'pick.replaceId') } : {}),
        }
      })
      const { seats, imported } = importMembers(crewStoreDir(), listAgents(), bundle, picks, seatNameProblem)
      setAgents(seats)
      for (const seat of imported) syncSeatFiles(seat.id)
      bus.emit('state:changed', getState())
      return { state: getState(), imported: imported.map((s) => s.id) }
    },

    'agents:dismissNotice': () => {
      getStore().delete('agentCrewNotice')
      bus.emit('state:changed', getState())
      return getState()
    },

    // Hand a Backlog card to a member and start it (agent-team D1). The slot
    // check and the reservation happen in one synchronous stretch, so two quick
    // dispatches can never both take the last slot.
    'agents:dispatch': async (payload) => {
      requireAgentCrewOn()
      const p = obj<{ agentId: unknown; taskId: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      const task = requireTask(p.taskId)
      const limit = seatLimit(seat)
      const pending = dispatching.get(seat.id) ?? 0
      const running = assignedCards(seat, getState().board).length
      if (running + pending >= limit) throw coded('SEAT_FULL', `已達同時任務上限 ${running} / ${limit}`)
      const problem = dispatchProblem(getState().board, task.id)
      if (problem) throw coded('NOT_DISPATCHABLE', problem)
      updateTask(task.id, { agentId: seat.id })
      // Answers once the card is In Progress: the launch (worktree, Jev routing, agent) can take minutes
      // and must not hold the page that asked.
      void startTask(task.id).catch((err) => {
        if (columnOf(task.id) === 'in_progress') returnUnstarted(task.id, `啟動失敗：${(err as Error).message}`)
      })
      return { state: getState(), task: findTask(task.id) ?? task }
    },

    // --- stage pipeline (agent-pipeline) ---

    // The defaults 流程派工 starts from: a member, CLI, model and effort per stage, and the round limit.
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

    'pipeline:saveSettings': (payload) => {
      const p = obj<{ stages?: unknown; maxRounds?: unknown }>(payload, 'payload')
      if (p.maxRounds !== undefined && clampRounds(p.maxRounds) !== p.maxRounds) invalid('maxRounds must be an integer from 1 to 5')
      const pipeline: PipelineSettings = {
        stages: p.stages === undefined ? getSettings().agentCrew?.pipeline?.stages ?? {} : stagesConfigValue(p.stages),
        maxRounds: p.maxRounds === undefined ? clampRounds(getSettings().agentCrew?.pipeline?.maxRounds) : (p.maxRounds as number),
      }
      setSettings({ agentCrew: { ...getSettings().agentCrew, pipeline } })
      bus.emit('state:changed', getState())
      return getState()
    },

    // 流程派工: a Backlog card goes through the stages, starting now or once the first member has a slot.
    'pipeline:start': async (payload) => {
      requireAgentCrewOn()
      const p = obj<{ taskId: unknown; stages?: unknown; config: unknown; confirmPlan?: unknown; maxRounds?: unknown; child?: unknown; tonight?: unknown }>(payload, 'payload')
      const task = requireTask(p.taskId)
      if (p.confirmPlan !== undefined && typeof p.confirmPlan !== 'boolean') invalid('confirmPlan must be a boolean')
      if (p.tonight !== undefined && typeof p.tonight !== 'boolean') invalid('tonight must be a boolean')
      if (p.maxRounds !== undefined && clampRounds(p.maxRounds) !== p.maxRounds) invalid('maxRounds must be an integer from 1 to 5')
      const maxRounds = p.maxRounds === undefined ? clampRounds(getSettings().agentCrew?.pipeline?.maxRounds) : (p.maxRounds as number)
      const problem = pipelineStartProblem(getState().board, task.id)
      if (problem) throw coded('NOT_DISPATCHABLE', problem)
      const isMaster = task.role === 'master'
      const config = stagesConfigValue(p.config, 'config', isMaster)
      let stages: string[]
      let child: { config: PipelineStagesConfig; confirmPlan: boolean; maxRounds: number } | undefined
      if (isMaster) {
        const c = obj<{ config: unknown; confirmPlan?: unknown }>(p.child, 'child')
        if (c.confirmPlan !== undefined && typeof c.confirmPlan !== 'boolean') invalid('child.confirmPlan must be a boolean')
        child = { config: stagesConfigValue(c.config, 'child.config'), confirmPlan: c.confirmPlan !== false, maxRounds }
        stages = [...MASTER_STAGES]
        const own = pipelineConfigProblem(stages as typeof MASTER_STAGES[number][], config, listAgents())
        if (own) throw coded('INVALID_PIPELINE', own)
        const kids = pipelineConfigProblem([...PIPELINE_STAGES], child.config, listAgents())
        if (kids) throw coded('INVALID_PIPELINE', `子卡：${kids}`)
      } else {
        stages = strList(p.stages, 'stages')
        if (!stages.every(isPipelineStage)) invalid('stages must be stage ids')
        const configProblem = pipelineConfigProblem(stages as typeof PIPELINE_STAGES[number][], config, listAgents())
        if (configProblem) throw coded('INVALID_PIPELINE', configProblem)
      }
      if (!(await boardCliLaunchInfo())?.cliPath) throw coded('NO_BOARD_CLI', '這個環境沒有 board CLI（VIBEFLOW_CLI），agent 無法回報階段結果')
      await pipelineCall(() => pipelines.start({
        taskId: task.id,
        stages: isMaster ? [...MASTER_STAGES] : normalizeStages(stages as typeof PIPELINE_STAGES[number][]),
        config,
        confirmPlan: p.confirmPlan !== false,
        maxRounds,
        ...(child ? { child } : {}),
        ...(p.tonight === true ? { tonight: true } : {}),
      }))
      return { state: getState(), task: findTask(task.id) ?? task }
    },

    // `vibeflow task stage done`: the stage says it is finished; the host acts when its turn ends.
    'pipeline:report': async (payload) => {
      const p = obj<{ taskId: unknown; verdict?: unknown }>(payload, 'payload')
      const task = requireTask(p.taskId)
      if (p.verdict !== undefined && p.verdict !== 'pass' && p.verdict !== 'fail') invalid('verdict must be pass or fail')
      const pipeline = await pipelineCall(async () => pipelines.report(task.id, p.verdict as 'pass' | 'fail' | undefined))
      bus.emit('state:changed', getState())
      return { taskId: task.id, stage: pipeline.stage, ...(pipeline.step ? { step: pipeline.step } : {}), ...(pipeline.reported?.verdict ? { verdict: pipeline.reported.verdict } : {}) }
    },

    // A person's decision at an open gate; `gateAt` names the gate so a stale page cannot decide a newer one.
    'pipeline:decide': async (payload) => {
      const p = obj<{ taskId: unknown; gateAt: unknown; action: unknown; note?: unknown; memberId?: unknown; templates?: unknown }>(payload, 'payload')
      const task = requireTask(p.taskId)
      const action = str(p.action, 'action') as GateAction
      if (typeof p.gateAt !== 'number' && action !== 'stop') invalid('gateAt must be a number')
      const templates: Record<string, ChildTemplate> = {}
      for (const [key, value] of Object.entries(p.templates === undefined ? {} : obj<Record<string, unknown>>(p.templates, 'templates'))) {
        if (!isChildTemplate(value)) invalid('templates must be full or implement')
        templates[key] = value
      }
      await pipelineCall(() => pipelines.decide({
        taskId: task.id,
        gateAt: typeof p.gateAt === 'number' ? p.gateAt : 0,
        action,
        note: p.note === undefined ? undefined : str(p.note, 'note').slice(0, 8000),
        memberId: p.memberId === undefined ? undefined : str(p.memberId, 'memberId'),
        templates,
      }))
      return getState()
    },

    // 確認 PR 回覆: the replies as the person edited and ticked them, and their choices on 需要你決定.
    'pipeline:replies': async (payload) => {
      const p = obj<{ taskId: unknown; gateAt: unknown; replies: unknown; decisions?: unknown }>(payload, 'payload')
      const task = requireTask(p.taskId)
      if (typeof p.gateAt !== 'number') invalid('gateAt must be a number')
      if (!Array.isArray(p.replies)) invalid('replies must be an array')
      const replies = (p.replies as unknown[]).map((r, i) => {
        const row = obj<{ id: unknown; body: unknown; send: unknown }>(r, `replies[${i}]`)
        if (typeof row.id !== 'number' || !Number.isInteger(row.id)) invalid(`replies[${i}].id must be an integer`)
        if (typeof row.send !== 'boolean') invalid(`replies[${i}].send must be a boolean`)
        return { id: row.id as number, body: str(row.body, `replies[${i}].body`).slice(0, 20000), send: row.send as boolean }
      })
      const decisions: Record<number, PersonChoice> = {}
      for (const [id, choice] of Object.entries(p.decisions === undefined ? {} : obj<Record<string, unknown>>(p.decisions, 'decisions'))) {
        if (choice !== 'fix' && choice !== 'reply' && choice !== 'card') invalid('decisions must be fix, reply or card')
        decisions[Number(id)] = choice
      }
      await pipelineCall(() => pipelines.confirmReplies({ taskId: task.id, gateAt: p.gateAt as number, replies, decisions }))
      return getState()
    },

    // A member's own session on the 終端機 page (agent-team D13–D16): no card,
    // no worktree, no retro. One per member; asking again returns the open one.
    'agents:openSession': async (payload) => {
      const p = obj<{ agentId: unknown; projectPath: unknown; agentCli: unknown; model?: unknown }>(payload, 'payload')
      const seat = requireSeat(p.agentId)
      const cwd = str(p.projectPath, 'projectPath')
      if (!path.isAbsolute(cwd) || !fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) {
        invalid('projectPath must be an existing absolute directory')
      }
      const agent = str(p.agentCli, 'agentCli')
      if (agent !== 'claude' && agent !== 'codex') invalid('agentCli must be claude or codex')
      const model = p.model === undefined || p.model === '' ? undefined : str(p.model, 'model')
      if (model !== undefined && !SESSION_MODEL.test(model)) invalid('invalid model')
      const open = listTerminals().find((t) => t.memberId === seat.id)
      if (open || openingSessions.has(seat.id)) throw coded('SESSION_OPEN', `${seat.name} 已經有一個 session`)
      openingSessions.add(seat.id)
      try {
        const settings = getSettings()
        const sessionKey = `terminal_${randomUUID()}`
        const command = buildAgentCommand(
          {
            id: seat.id, title: seat.name, description: '', agentCli: agent, model, effort: undefined,
            worktreePath: undefined, runId: undefined, projectPath: cwd, branch: '', baseBranch: undefined,
            role: undefined, masterId: undefined, projects: undefined, nightPrep: undefined,
          },
          settings.systemPrompt ?? '',
          {
            includeTaskPrompt: false,
            library: (await libraryLaunchInfo(cwd)) ?? undefined,
            autoMode: false,
            claudeFullscreen: settings.claudeFullscreen === true,
            member: await memberLaunchFor(seat, agent, cwd),
          }
        ).replace(/\r$/, '') + '; exec "$SHELL" -l'
        saveTerminal({ sessionKey, title: `${seat.name} · ${path.basename(cwd)}`, projectPath: cwd, memberId: seat.id })
        standaloneTerminals.set(sessionKey, cwd)
        recordRecentProject(getStore(), cwd)
        saveSeat({ ...seat, sessionDefaults: { projectPath: cwd, agentCli: agent, ...(model ? { model } : {}) } })
        await sessions.start(sessionKey, { cwd, command })
        bus.emit('state:changed', getState())
        return { sessionKey }
      } finally {
        openingSessions.delete(seat.id)
      }
    },

    // 調整風格: a skin card in the skin's folder, started at once (D8, D9).
    'agents:restyle': async (payload) => {
      const p = obj<{ description: unknown; skin: unknown; attachments?: unknown }>(payload, 'payload')
      const description = str(p.description, 'description').trim()
      if (!description) invalid('description must not be empty')
      if (p.attachments !== undefined && !Array.isArray(p.attachments)) invalid('attachments must be an array')
      const target = skinTarget(p.skin)
      const { task } = await createTaskFromInput({
        role: 'skin',
        skinName: target.name,
        workDir: skinDir(crewStoreDir(), target.name),
        title: `造型：${target.name}`,
        description,
        attachments: (p.attachments ?? []) as AttachmentInput[],
      })
      if (target.created) skinsChanged()
      bus.emit('state:changed', getState())
      try {
        await startTask(task.id)
      } catch (err) {
        throw coded('LAUNCH_FAILED', `已建立造型卡 ${task.id}，但啟動失敗：${(err as Error).message}`)
      }
      return { state: getState(), task: findTask(task.id) ?? task }
    },

    // --- plan usage ---

    'usage:planSnapshot': () => readPlanUsage(),
    'usage:codexSnapshot': () => readCodexUsage(),

    // --- skins ---

    'skins:list': () => listSkins(crewStoreDir()),
    // The skin the page draws; a broken one comes back as the default plus why.
    'skins:getActive': () => loadActiveSkin(crewStoreDir(), activeSkinName()),
    'skins:validate': (name) => {
      if (!isSkinName(name)) invalid('name must be a skin name')
      return validateSkinDir(skinDir(crewStoreDir(), name))
    },
    // null = back to the built-in default.
    'skins:apply': (name) => {
      if (name === null || name === undefined) {
        setActiveSkin(undefined, true)
        skinsChanged()
        return getState()
      }
      if (!isSkinName(name)) invalid('name must be a skin name')
      const v = validateSkinDir(skinDir(crewStoreDir(), name))
      if (!v.ok) throw Object.assign(coded('INVALID_SKIN', `造型「${name}」無效：${v.errors.map((e) => `${e.path} ${e.message}`).join('；')}`), { problems: v.errors })
      setActiveSkin(name, true)
      skinsChanged()
      return getState()
    },
    'skins:fork': (payload) => {
      const p = obj<{ from?: unknown; name?: unknown }>(payload, 'payload')
      const from = p.from === undefined || p.from === null ? null : str(p.from, 'from')
      if (from !== null && !isSkinName(from)) invalid('from must be a skin name')
      const name = p.name === undefined ? freeSkinName(crewStoreDir(), 'my-skin') : str(p.name, 'name')
      forkSkin(crewStoreDir(), from, name)
      skinsChanged()
      return { name }
    },
    'skins:rename': (payload) => {
      const p = obj<{ from: unknown; to: unknown }>(payload, 'payload')
      const from = str(p.from, 'from')
      const to = str(p.to, 'to').trim()
      if (!isSkinName(from) || !isSkinName(to)) throw coded('INVALID_SKIN_NAME', '造型名稱只能用 a-z、0-9、-（1–32 字）')
      const busy = skinInUse(from)
      if (busy) throw coded('SKIN_IN_USE', `造型卡 ${busy.id} 正在修改這份造型，完成後再改名`)
      const dir = renameSkin(crewStoreDir(), from, to)
      const board = getState().board
      if (COLUMNS.some((col) => board[col].some((t) => t.role === 'skin' && t.skinName === from))) {
        const next = { ...board }
        for (const col of COLUMNS) {
          next[col] = board[col].map((t) => (t.role === 'skin' && t.skinName === from ? { ...t, skinName: to, workDir: dir, ...(t.worktreePath ? { worktreePath: dir } : {}) } : t))
        }
        setBoard(next)
      }
      if (activeSkinName() === from) setActiveSkin(to)
      skinsChanged()
      return { name: to }
    },
    // The image editor's view: which file each slot holds.
    'skins:slots': (name) => {
      if (name === null || name === undefined) return null
      if (!isSkinName(name)) invalid('name must be a skin name')
      return skinSlots(crewStoreDir(), name)
    },
    // Upload into a slot; on the built-in default this first makes 「我的造型」 (D10).
    'skins:uploadAsset': (payload) => {
      const p = obj<{ skin?: unknown; slot: unknown; fileName: unknown; dataBase64: unknown; label?: unknown }>(payload, 'payload')
      const target = editableSkin(p.skin)
      const result = uploadSkinAsset(crewStoreDir(), target.name, {
        slot: str(p.slot, 'slot'),
        fileName: str(p.fileName, 'fileName'),
        dataBase64: str(p.dataBase64, 'dataBase64'),
        label: p.label === undefined ? undefined : str(p.label, 'label'),
      })
      skinsChanged()
      return { skin: target.name, forked: target.forked, ...result }
    },
    'skins:clearSlot': (payload) => {
      const p = obj<{ skin?: unknown; slot: unknown }>(payload, 'payload')
      const target = editableSkin(p.skin)
      clearSkinSlot(crewStoreDir(), target.name, str(p.slot, 'slot'))
      skinsChanged()
      return { skin: target.name, forked: target.forked }
    },
    'skins:removeAvatar': (payload) => {
      const p = obj<{ skin?: unknown; avatarId: unknown }>(payload, 'payload')
      const target = editableSkin(p.skin)
      removeSkinAvatar(crewStoreDir(), target.name, str(p.avatarId, 'avatarId'))
      skinsChanged()
      return { skin: target.name, forked: target.forked }
    },
  }

  let storeWatcher: fs.FSWatcher | null = null
  let skinsWatcher: fs.FSWatcher | null = null

  return {
    handlers,
    bus,
    sessions,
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
            bus.emit('state:changed', getState() satisfies VibeFlowState)
          } catch {
            // A half-visible rename on some filesystems; the next event retries.
          }
        }, 200)
      })
      // Skins are edited by hand, by the CLI and by skin cards: any change in
      // the folder tells the page to fetch the active skin again (AC-8).
      let skinDebounce: ReturnType<typeof setTimeout> | null = null
      try {
        const root = skinsRoot(path.dirname(getStorePath()))
        fs.mkdirSync(root, { recursive: true })
        skinsWatcher = fs.watch(root, { recursive: true }, () => {
          if (skinDebounce) clearTimeout(skinDebounce)
          skinDebounce = setTimeout(skinsChanged, 300)
        })
      } catch {
        // No recursive watch on this platform: the page's refresh button still works.
      }
      return () => {
        storeWatcher?.close()
        skinsWatcher?.close()
      }
    },
    warmModelCatalog() {
      models.warm()
    },
    shutdown() {
      stopReleaseWatch()
      pipelines.stopAll()
      reporter.stop()
      heartbeat.stop()
      taste.stop()
      cancelJiraLogin()
      sessions.shutdown()
      cancelAllChatSends()
      unwatchAllSubAgents()
      progress.untrackAll()
      storeWatcher?.close()
      skinsWatcher?.close()
    },
  }
}
