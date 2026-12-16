import type { TerminalFileResult, TerminalFileOpenResult } from './terminal-files'
/*
 * The frontend API, the same for every transport. The browser builds it on a
 * WebSocket, and the TUI on an in-process call or a WebSocket. Frontends import this module at runtime, so it imports types only.
 */
import type {
  AppSettings,
  BoardState,
  ReportEntry,
  Task,
  VibeFlowState,
} from './store'
import type { AgentCli, AgentCliId, AgentEffort } from './agents'
import type { TagColor } from './tag-colors'
import type { AgentModelList } from './agent-models'
import type {
  DiffEntry,
  DiffFile,
  FinalizeResult,
  GitInfo,
  PrStatus,
} from './git'
import type { ArtifactContent, TaskArtifact } from './artifacts'
import type { BranchCommits, CommitDiff } from './commit-diff'
import type { BoardCliLaunchInfo } from './board-cli'
import type { RecentProjectEntry } from './recent-projects'
import type { LayoutCell } from './terminal-layout'
import type { WorkspaceGrid } from './workspace-grid'

export interface ForkResult {
  sessionKey: string
  forkSessionId: string
  /** False when the card's workspace already holds four terminals: the fork is on the 終端機 page only. */
  inWorkspace: boolean
}

export interface TerminalForkedPayload {
  taskId: string
  sessionKey: string
  inWorkspace: boolean
}
import type { SubAgentRun } from './subagents'
import type { ChildTemplate, PersonChoice, PipelineSettings, PipelineStageId, PipelineStagesConfig, PipelineVerdict, PipelineStep } from './pipeline'
import type { GateAction } from './pipeline-engine'
import type { DeliveryVia } from './mailbox'
import type { ProgressNotification, TaskProgress } from './progress'
import type { ChatAttachment, Conversation } from './chat-store'
import type { AttachmentInput } from './attachments'
import type { PickFolderOptions, PickFolderResult } from './folder-dialog'
import type {
  LibraryEntry,
  LibraryKind,
} from './library'
import type { ChatChunk, ChatPhase } from './chat-session'
import type {
  GitHubCliAuthEvent,
  GitHubCliAuthStatus,
} from './github-auth'
import type { GithubInbox, GithubRef, GithubTaskLinks } from './github'
import type { PrPanelResult } from './pr-panel'
import type { JiraInbox, JiraRef, JiraScope } from './jira'
import type { JiraAuthEvent, JiraAuthStatus } from './jira-auth'
import type { LaunchIntent, TaskSummary } from './service'
import type { JevKeyStatus } from './jev-credentials'
import type { ScrollState, StartResult } from './session-backend'
import type { AgentSeat } from './store'
import type { MemberProfile, MemberVersion } from './agent-members'
import type { GuardSpec } from './agent-guards'
import type { ImportPick, MemberPreview } from './agent-bundle'
import type { ActiveSkin, SkinListEntry, SkinState, SkinValidation } from './skins'
import type { PlanUsageSnapshot } from './plan-usage'
import type { CodexUsageSnapshot } from './codex-usage'
import type { TaskTasteVerify } from './store'
import type { TasteLedgerView } from './taste-service'
import type { TasteMetrics } from './taste/metrics'
import type { CatchMoment, TasteEntry, TasteLayer } from './taste/types'

/** What a member is created or edited with; null clears an optional field. */
export interface SeatInput {
  name?: string
  avatar?: string | null
  maxConcurrent?: number
  /** Library skills the member carries; [] clears. */
  librarySkills?: string[]
  instructions?: string
}

export interface DispatchInput {
  agentId: string
  taskId: string
}

export interface SkinEditResult {
  /** The skin that was edited: 「我的造型」 when the default had to be copied first. */
  skin: string
  /** True when this edit copied the built-in default (D10). */
  forked: boolean
  avatarId?: string
}

export interface SkinSlots {
  avatars: Array<{ id: string; label: string; sprites: Partial<Record<SkinState, string>> }>
  background?: string
}

export interface ProgressUpdatePayload {
  taskId: string
  progress: TaskProgress
}

export interface ProgressNotifyPayload {
  taskId: string
  /** The card's title when it was announced. */
  title: string
  notifications: ProgressNotification[]
}

export interface AvailableUpdate {
  currentVersion: string
  latestVersion: string
  /** Installed on disk, but the host could not restart into it by itself. */
  installedVersion?: string
  /** Why the host did not restart, for the manual-restart notice. */
  restartBlocked?: string
}

/** Whether the Web UI should suggest tmux. Spec: docs/features/tmux-prompt-and-update-sudo/. */
export interface TmuxSetup {
  /** The host runs on node-pty because tmux is missing (never on Windows). */
  needed: boolean
  /** tmux is installed now, but this host started without it: a restart switches to it. */
  restartToUse: boolean
  /** macOS with Homebrew: the host can open a terminal running `brew install tmux`. */
  canInstall: boolean
  /** The command to show; empty on Windows. */
  installHint: string
}

/** `unsupported`: source, npx or local installs, which `vibeflow update` refuses. */
export type UpdateCheckResult =
  | { status: 'unsupported'; currentVersion: string }
  | { status: 'current'; currentVersion: string }
  | ({ status: 'available' } & AvailableUpdate)

/** How a frontend reaches core. `invoke` answers; `send` is fire-and-forget. */
export interface BridgeTransport {
  /** `ws` = browser or a remote TUI, `local` = same process. */
  readonly kind: 'ws' | 'local'
  invoke<T>(channel: string, ...args: unknown[]): Promise<T>
  send(channel: string, ...args: unknown[]): void
  /** Subscribe to an event channel; returns the unsubscribe. */
  on(channel: string, callback: (payload: unknown) => void): () => void
}

export function createBridge(t: BridgeTransport) {
  return {
    transport: t.kind,
  getState: (): Promise<VibeFlowState> =>
    t.invoke('vibeflow:getState'),
  /** Running app version (package.json version baked into the build). */
  getVersion: (): Promise<string> => t.invoke('app:getVersion'),
  getUpdateStatus: (): Promise<AvailableUpdate | null> => t.invoke('host:updateStatus'),
  checkForUpdate: (): Promise<UpdateCheckResult> => t.invoke('host:checkUpdate'),
  openUpdateTerminal: (): Promise<void> => t.invoke('host:openUpdateTerminal'),
  getTmuxSetup: (): Promise<TmuxSetup> => t.invoke('host:tmuxSetup'),
  openTmuxInstallTerminal: (): Promise<void> => t.invoke('host:openTmuxInstallTerminal'),
  onUpdateAvailable: (callback: (update: AvailableUpdate | null) => void): (() => void) =>
    t.on('update:available', (payload) => callback(payload as AvailableUpdate | null)),
  /**
   * Fired when an external write (e.g. CLI) changes the store backing file.
   * The main process debounces and emits the fresh state so the board can
   * refresh without restarting the app.
   */
  onStateChanged: (callback: (state: VibeFlowState) => void): (() => void) => {
    return t.on('state:changed', (payload) => callback(payload as never))
  },
  setBoard: (board: BoardState): Promise<VibeFlowState> =>
    t.invoke('vibeflow:setBoard', board),
  /** Reorder a card within its column; `beforeId` null = the column's end. */
  moveTask: (payload: { taskId: string; beforeId: string | null }): Promise<VibeFlowState> =>
    t.invoke('vibeflow:moveTask', payload),
  createTag: (payload: { name: string; color?: TagColor }): Promise<VibeFlowState> =>
    t.invoke('tags:create', payload),
  updateTag: (payload: { tagId: string; name?: string; color?: TagColor }): Promise<VibeFlowState> =>
    t.invoke('tags:update', payload),
  deleteTag: (tagId: string): Promise<VibeFlowState> =>
    t.invoke('tags:delete', tagId),
  /** `add` takes tag ids or names; an unknown name becomes a new tag. */
  setTaskTags: (payload: { taskId: string; add?: string[]; remove?: string[] }): Promise<VibeFlowState> =>
    t.invoke('vibeflow:setTaskTags', payload),
    setSettings: (patch: Partial<AppSettings>): Promise<VibeFlowState> =>
      t.invoke('vibeflow:setSettings', patch),
    setBackground: (input: { mime: string; dataBase64: string }): Promise<VibeFlowState> =>
      t.invoke('appearance:setBackground', input),
    clearBackground: (): Promise<VibeFlowState> => t.invoke('appearance:clearBackground'),
    setBackgroundVisibility: (visibility: number): Promise<VibeFlowState> =>
      t.invoke('appearance:setVisibility', visibility),
    getJevKeyStatus: (): Promise<JevKeyStatus> => t.invoke('settings:jevKeyStatus'),
    saveJevApiKey: (apiKey: string): Promise<JevKeyStatus> =>
      t.invoke('settings:saveJevApiKey', { apiKey }),
    removeJevApiKey: (): Promise<JevKeyStatus> => t.invoke('settings:removeJevApiKey'),
    getGithubAuthStatus: (): Promise<GitHubCliAuthStatus> =>
      t.invoke('settings:githubAuthStatus'),
    startGithubAuthLogin: (): Promise<void> =>
      t.invoke('settings:startGithubAuthLogin'),
    cancelGithubAuthLogin: (): Promise<void> =>
      t.invoke('settings:cancelGithubAuthLogin'),
    logoutGithubAuth: (): Promise<GitHubCliAuthStatus> =>
      t.invoke('settings:logoutGithubAuth'),
    /** Open Issues/PRs of the board's GitHub repos that involve me; cached unless `force`. */
    getGithubInbox: (opts?: { force?: boolean }): Promise<GithubInbox> =>
      t.invoke('github:inbox', opts ?? {}),
    getJiraAuthStatus: (): Promise<JiraAuthStatus> => t.invoke('jira:authStatus'),
    startJiraAuthLogin: (): Promise<void> => t.invoke('settings:startJiraAuthLogin'),
    cancelJiraAuthLogin: (): Promise<void> => t.invoke('settings:cancelJiraAuthLogin'),
    inputJiraAuthLogin: (input: string): Promise<void> => t.invoke('settings:inputJiraAuthLogin', input),
    logoutJiraAuth: (): Promise<JiraAuthStatus> => t.invoke('settings:logoutJiraAuth'),
    onJiraAuthEvent: (callback: (event: JiraAuthEvent) => void): (() => void) =>
      t.on('jira-auth:event', (event) => callback(event as JiraAuthEvent)),
    getJiraInbox: (opts?: { force?: boolean; scope?: JiraScope }): Promise<JiraInbox> => t.invoke('jira:inbox', opts ?? {}),
    /** The Issue/PR each card belongs to, keyed by task id. */
    getGithubTaskLinks: (opts?: { force?: boolean }): Promise<Record<string, GithubTaskLinks>> =>
      t.invoke('github:taskLinks', opts ?? {}),
    /** The card's PR with its checks and comments; shared for 30 s across tabs unless `force`. */
    getPrPanel: (taskId: string, opts?: { force?: boolean }): Promise<PrPanelResult> =>
      t.invoke('github:prPanel', { taskId, force: opts?.force === true }),
    markPrReady: (taskId: string): Promise<void> => t.invoke('github:markPrReady', taskId),
    onGithubAuthEvent: (
      callback: (payload: GitHubCliAuthEvent) => void
    ): (() => void) => {
      return t.on('github-auth:event', (payload) => callback(payload as never))
    },
  getGitInfo: (projectPath: string): Promise<GitInfo> =>
    t.invoke('git:getInfo', projectPath),
  /** Recently used project folders, each flagged when it no longer exists. */
  listRecentProjects: (): Promise<RecentProjectEntry[]> =>
    t.invoke('projects:listRecent'),
  /** Initialise a new git repository and return its GitInfo. */
  initRepository: (projectPath: string): Promise<GitInfo> =>
    t.invoke('git:initRepository', projectPath),
  /** Agent CLIs (claude / codex) actually installed on PATH. */
  detectAgents: (): Promise<AgentCli[]> =>
    t.invoke('env:detectAgents'),
  /** Models the agent's own CLI offers; `refresh` asks the CLI instead of its cache. */
  listAgentModels: (agentId: AgentCliId, refresh = false): Promise<AgentModelList> =>
    t.invoke('agents:listModels', { agentId, refresh }),
  createTask: (payload: {
    title: string
    description?: string
    /** Required unless `role` is master. */
    projectPath?: string
    baseBranch?: string | null
    role?: 'master'
    workDir?: string
    /** Master only: plan every request with night-prep. */
    nightPrep?: boolean
    /** A master's related projects: folders its agent may read. */
    projects?: string[]
    masterId?: string
    branch?: string
    mode?: 'existing' | 'new'
    /** false = no branch: a detached worktree, or the folder itself when it is not a repo. */
    createBranch?: boolean
    agentCli?: AgentCliId
    model?: string
    effort?: AgentEffort
    autoMode?: boolean
    tasteScoringOff?: boolean
    attachments?: AttachmentInput[]
    github?: GithubRef
    jira?: JiraRef
  }): Promise<{ state: VibeFlowState; task: Task }> =>
    t.invoke('vibeflow:createTask', payload),
  updateTask: (payload: {
    taskId: string
    title: string
    description?: string
    agentCli?: AgentCliId
    model?: string
    effort?: AgentEffort
    autoMode?: boolean
    projectPath?: string
    baseBranch?: string | null
    branch?: string
    /** null leaves its master; absent keeps it. */
    masterId?: string | null
    /** A master's related projects; [] clears them. */
    projects?: string[]
    /** Master only; absent keeps it. */
    nightPrep?: boolean
  }): Promise<VibeFlowState> =>
    t.invoke('vibeflow:updateTask', payload),
  /** Move a Backlog card to In Progress and start its agent on the host. */
  startTask: (taskId: string): Promise<{ state: VibeFlowState; task: Task }> =>
    t.invoke('vibeflow:startTask', taskId),
  /**
   * Carry a running card on in a new agent session. It starts from a brief core
   * builds from the card's own facts, not from the old conversation; `force`
   * interrupts an agent that is still working. Refusals carry a code
   * (`NOT_IN_PROGRESS`, `NOT_LAUNCHED`, `NO_WORKTREE`, `AGENT_BUSY`, `ALREADY_CONTINUING`).
   */
  continueTask: (payload: { taskId: string; force?: boolean }): Promise<{ state: VibeFlowState; task: Task }> =>
    t.invoke('vibeflow:continueTask', payload),
  /**
   * 下班派工: on opens a night-shift batch and sends 準備開工 cards out up to the
   * concurrency limit (`NOTHING_READY` when there are none) and keeps filling
   * free slots while on. Off stops sending, closes the batch and writes its report.
   */
  setRelease: (payload: { enabled: boolean }): Promise<VibeFlowState> =>
    t.invoke('vibeflow:setRelease', payload),
  /** Batch reports, newest first. */
  listReports: (): Promise<ReportEntry[]> => t.invoke('reports:list'),
  /** One report's index entry and markdown; null when it is gone. */
  readReport: (reportId: string): Promise<{ entry: ReportEntry; markdown: string } | null> =>
    t.invoke('reports:read', reportId),
  /** A card's reserved status by key or tag name; null clears it. */
  setTaskStatus: (payload: { taskId: string; status: string | null; reason?: string }): Promise<VibeFlowState> =>
    t.invoke('vibeflow:setTaskStatus', payload),
  /** Cards as a master sees them; filter by master or a single card. */
  taskSummaries: (filter?: { masterId?: string; taskId?: string }): Promise<TaskSummary[]> =>
    t.invoke('task:summaries', filter),
  /** Type a message into another card's agent: a master to its cards, a card to its master. */
  sendMessage: (payload: { from: string; to: string; text: string; force?: boolean }): Promise<{ delivered: true; queuedMs: number; via: DeliveryVia }> =>
    t.invoke('vibeflow:sendMessage', payload),
  /** Clear prior execution state and prepare a fresh run of this task. */
  resetTaskRun: (
    taskId: string
  ): Promise<{ state: VibeFlowState; task: Task }> =>
    t.invoke('vibeflow:resetTaskRun', taskId),

  removeTask: (taskId: string): Promise<VibeFlowState> =>
    t.invoke('vibeflow:removeTask', taskId),

  // Review & finalize (Phase 4).
  /** Full diff with content for every changed file — backs the full-screen view. */
  getDiff: (taskId: string): Promise<DiffFile[]> =>
    t.invoke('git:getDiff', taskId),
  /** Changed-file list without content. Pass `{ fetch: false }` when polling. */
  getDiffEntries: (taskId: string, opts?: { fetch?: boolean }): Promise<DiffEntry[]> =>
    t.invoke('git:getDiffEntries', taskId, opts),
  /** Content for one changed file, loaded when its row is expanded. */
  getDiffFile: (taskId: string, filePath: string): Promise<DiffFile | null> =>
    t.invoke('git:getDiffFile', taskId, filePath),
  /** A running card's commits and its uncommitted summary; null without a worktree. */
  listCommits: (taskId: string): Promise<BranchCommits | null> =>
    t.invoke('git:listCommits', taskId),
  /** Files of one branch commit, or of `'working'` (the uncommitted changes). */
  getCommitEntries: (taskId: string, ref: string): Promise<DiffEntry[] | null> =>
    t.invoke('git:getCommitEntries', taskId, ref),
  getCommitFile: (taskId: string, ref: string, filePath: string): Promise<DiffFile | null> =>
    t.invoke('git:getCommitFile', taskId, ref, filePath),
  /** One commit a done card recorded: from the base, else from its PR via gh. */
  getDoneCommitDiff: (taskId: string, sha: string): Promise<CommitDiff> =>
    t.invoke('git:getDoneCommitDiff', taskId, sha),
  getDoneCommitFile: (taskId: string, sha: string, filePath: string): Promise<DiffFile | null> =>
    t.invoke('git:getDoneCommitFile', taskId, sha, filePath),
  /** Temporary artifacts the agent wrote for this task (metadata only). */
  listArtifacts: (taskId: string): Promise<TaskArtifact[]> =>
    t.invoke('task:listArtifacts', taskId),
  /** Content of one artifact, by its name relative to the artifacts dir. */
  readArtifact: (taskId: string, name: string): Promise<ArtifactContent | null> =>
    t.invoke('task:readArtifact', taskId, name),
  /**
   * Reveal the task's artifact directory in the OS file manager, for files the
   * in-app preview will not inline. Resolves to '' on success, else a reason.
   */
  openArtifactsDir: (taskId: string): Promise<string> =>
    t.invoke('task:openArtifactsDir', taskId),
  /** Store dir + CLI paths for launch injection, so an agent can write cards. */
  getBoardCliLaunchInfo: (): Promise<BoardCliLaunchInfo> =>
    t.invoke('board:getCliLaunchInfo'),
  /** VibeFlow's own skill / prompt / script store. */
  listLibrary: (): Promise<LibraryEntry[]> => t.invoke('library:list'),
  importLibraryEntry: (payload: {
    kind: LibraryKind
    sourcePath: string
  }): Promise<LibraryEntry> => t.invoke('library:import', payload),
  createLibraryEntry: (payload: {
    kind: LibraryKind
    name: string
    content: string
    description?: string
  }): Promise<LibraryEntry> => t.invoke('library:create', payload),
  readLibraryEntry: (payload: { kind: LibraryKind; name: string }): Promise<string> =>
    t.invoke('library:read', payload),
  updateLibraryEntry: (payload: {
    kind: LibraryKind
    name: string
    content: string
  }): Promise<LibraryEntry> => t.invoke('library:update', payload),
  setLibraryEntryDescription: (payload: {
    kind: LibraryKind
    name: string
    description: string
  }): Promise<boolean> => t.invoke('library:setDescription', payload),
  setLibraryEntryEnabled: (payload: {
    kind: LibraryKind
    name: string
    enabled: boolean
  }): Promise<boolean> => t.invoke('library:setEnabled', payload),
  deleteLibraryEntry: (payload: { kind: LibraryKind; name: string }): Promise<boolean> =>
    t.invoke('library:delete', payload),
  /** Overwrite or bring back a shipped skill with the version this install carries. */
  restoreBuiltinSkill: (payload: { name: string }): Promise<LibraryEntry> =>
    t.invoke('library:restoreBuiltin', payload),
  /** Shipped skills the user deleted, offered for restore. */
  listRemovedBuiltinSkills: (): Promise<string[]> => t.invoke('library:removedBuiltins'),
  approve: (
    taskId: string,
    message: string
  ): Promise<{ result: FinalizeResult; state: VibeFlowState }> =>
    t.invoke('git:approve', { taskId, message }),
  /** Use the task's agent CLI to generate a commit message for branch changes. */
  generateCommitMessage: (taskId: string): Promise<string> =>
    t.invoke('git:generateCommitMessage', taskId),
  /** Check whether a PR exists for the task's branch. */
  getPrStatus: (taskId: string): Promise<PrStatus | null> =>
    t.invoke('git:getPrStatus', taskId),
  /** Get the GitHub compare URL for creating a new PR. */
  getGithubCompareUrl: (taskId: string): Promise<string | null> =>
    t.invoke('git:getGithubCompareUrl', taskId),
  /** Open a URL in the system default browser. */
  openExternal: (url: string): Promise<void> =>
    t.invoke('shell:openExternal', url),
  /** The OS folder dialog, shown on the machine core runs on. */
  pickFolder: (options?: PickFolderOptions): Promise<PickFolderResult> =>
    t.invoke('dialog:pickFolder', options),
  cleanupTask: (taskId: string): Promise<VibeFlowState> =>
    t.invoke('vibeflow:cleanupTask', taskId),
  /** Live sub-agent updates pushed from main while a session runs. */
  onSubAgentsUpdate: (
    callback: (payload: { taskId: string; subAgents: SubAgentRun[] }) => void
  ): (() => void) => {
    return t.on('subagents:update', (payload) => callback(payload as never))
  },
  deleteTask: (taskId: string): Promise<VibeFlowState> =>
    t.invoke('vibeflow:deleteTask', taskId),
  /** Fork a running Claude card's conversation into a new terminal. */
  forkTask: (taskId: string): Promise<ForkResult> =>
    t.invoke('terminal:fork', taskId),
  // --- Agent page (agent-crew) ---
  agents: {
    runningIds: (): Promise<string[]> => t.invoke('agents:runningIds'),
    create: (input: SeatInput & { name: string }): Promise<{ state: VibeFlowState; agent: AgentSeat }> =>
      t.invoke('agents:create', input),
    update: (input: SeatInput & { agentId: string }): Promise<VibeFlowState> => t.invoke('agents:update', input),
    remove: (agentId: string): Promise<VibeFlowState> => t.invoke('agents:remove', agentId),
    dispatch: (input: DispatchInput): Promise<{ state: VibeFlowState; task: Task }> =>
      t.invoke('agents:dispatch', input),
    dismissNotice: (): Promise<VibeFlowState> => t.invoke('agents:dismissNotice'),
    /** A member's own session on the 終端機 page; `SESSION_OPEN` when it already has one. */
    openSession: (input: { agentId: string; projectPath: string; agentCli: AgentCliId; model?: string }): Promise<{ sessionKey: string }> =>
      t.invoke('agents:openSession', input),
    /** `runId` = one stage of a pipeline card whose retro failed. */
    retro: (input: { agentId: string; taskId: string; runId?: string }): Promise<VibeFlowState> => t.invoke('agents:retro', input),
    profile: (agentId: string): Promise<MemberProfile> => t.invoke('agents:profile', agentId),
    version: (input: { agentId: string; n: number }): Promise<MemberVersion> => t.invoke('agents:version', input),
    setExperience: (input: { agentId: string; experience: string }): Promise<MemberProfile> => t.invoke('agents:setExperience', input),
    rollback: (input: { agentId: string; n: number }): Promise<MemberProfile> => t.invoke('agents:rollback', input),
    saveSkill: (input: { agentId: string; name: string; content: string }): Promise<MemberProfile> => t.invoke('agents:saveSkill', input),
    deleteSkill: (input: { agentId: string; name: string }): Promise<MemberProfile> => t.invoke('agents:deleteSkill', input),
    markSeen: (agentId: string): Promise<VibeFlowState> => t.invoke('agents:markSeen', agentId),
    /** Run a retro on the member's own content, without a card (agent-team D19). */
    tidy: (agentId: string): Promise<VibeFlowState> => t.invoke('agents:tidy', agentId),
    /** No `guard.id` = a new guard. */
    saveGuard: (input: { agentId: string; guard: GuardSpec & { id?: string } }): Promise<MemberProfile> => t.invoke('agents:saveGuard', input),
    deleteGuard: (input: { agentId: string; id: string }): Promise<MemberProfile> => t.invoke('agents:deleteGuard', input),
    /** `guard` / `text` = what the person changed before accepting; `dropInstructionLine` removes the line the guard replaces. */
    resolveProposal: (input: { agentId: string; id: string; accept: boolean; guard?: GuardSpec; text?: string; dropInstructionLine?: boolean }): Promise<MemberProfile> =>
      t.invoke('agents:resolveProposal', input),
    exportMembers: (input: { agentIds: string[] } | { all: true }): Promise<{ text: string; names: string[] }> => t.invoke('agents:export', input),
    importPreview: (text: string): Promise<MemberPreview[]> => t.invoke('agents:importPreview', text),
    importMembers: (input: { text: string; picks: ImportPick[] }): Promise<{ state: VibeFlowState; imported: string[] }> => t.invoke('agents:import', input),
    restyle: (input: { description: string; skin: string | { new: string }; attachments?: AttachmentInput[] }): Promise<{ state: VibeFlowState; task: Task }> =>
      t.invoke('agents:restyle', input),
  },
  // --- stage pipeline (agent-pipeline) ---
  pipeline: {
    saveSettings: (input: PipelineSettings): Promise<VibeFlowState> => t.invoke('pipeline:saveSettings', input),
    /** A master card sends `child` (what its cards run with) and no stages; `tonight` waits for 下班派工. */
    start: (input: { taskId: string; stages?: PipelineStageId[]; config: PipelineStagesConfig; confirmPlan: boolean; maxRounds?: number; child?: { config: PipelineStagesConfig; confirmPlan: boolean }; tonight?: boolean }): Promise<{ state: VibeFlowState; task: Task }> =>
      t.invoke('pipeline:start', input),
    /** `vibeflow task stage done`. */
    report: (input: { taskId: string; verdict?: PipelineVerdict }): Promise<{ taskId: string; stage: PipelineStageId; step?: PipelineStep; verdict?: PipelineVerdict }> =>
      t.invoke('pipeline:report', input),
    decide: (input: { taskId: string; gateAt: number; action: GateAction; note?: string; memberId?: string; templates?: Record<string, ChildTemplate> }): Promise<VibeFlowState> =>
      t.invoke('pipeline:decide', input),
    replies: (input: { taskId: string; gateAt: number; replies: { id: number; body: string; send: boolean }[]; decisions: Record<number, PersonChoice> }): Promise<VibeFlowState> =>
      t.invoke('pipeline:replies', input),
  },
  taste: {
    verify: (taskId: string): Promise<TaskTasteVerify | null> => t.invoke('taste:verify', taskId),
    /** 接受現況: only while the verify waits for the person (needs_you / stalled / failed). */
    dismissVerify: (taskId: string): Promise<TaskTasteVerify | null> => t.invoke('taste:dismissVerify', taskId),
    mark: (input: { taskId: string; file: string; excerpt: string; note: string; polarity: 'good' | 'bad' }): Promise<TasteEntry> => t.invoke('taste:mark', input),
    add: (input: { statement: string; why?: string; moment: CatchMoment; taskId?: string; projectPath?: string }): Promise<TasteEntry> => t.invoke('taste:add', input),
    list: (): Promise<TasteLedgerView[]> => t.invoke('taste:list'),
    pendingCount: (): Promise<number> => t.invoke('taste:pendingCount'),
    approve: (input: { entryId: string; layer?: TasteLayer; projectPath?: string }): Promise<{ entry: TasteEntry; upgradeTaskId: string }> => t.invoke('taste:approve', input),
    reject: (input: { entryId: string; reason: string }): Promise<TasteEntry> => t.invoke('taste:reject', input),
    enforce: (input: { taskId: string; layer: TasteLayer; where: string; command?: string }): Promise<TasteEntry> => t.invoke('taste:enforce', input),
    refresh: (): Promise<TasteLedgerView[]> => t.invoke('taste:refresh'),
    createRetro: (input: { projectPath: string; errorText: string }): Promise<{ taskId: string; state: VibeFlowState }> => t.invoke('taste:createRetro', input),
    retire: (input: { entryId: string; reason: string }): Promise<{ entry: TasteEntry; withdrawTaskId?: string }> => t.invoke('taste:retire', input),
    metrics: (): Promise<{ metrics: TasteMetrics; line: string | null }> => t.invoke('taste:metrics'),
    setScoring: (input: { taskId: string; enabled: boolean }): Promise<{ tasteScoringOff: boolean }> => t.invoke('taste:setScoring', input),
    onChanged: (callback: () => void): (() => void) => t.on('taste:changed', () => callback()),
  },
  usage: {
    /** The Claude plan limits the user's status line last wrote (docs/features/plan-usage). */
    planSnapshot: (): Promise<PlanUsageSnapshot> => t.invoke('usage:planSnapshot'),
    codexSnapshot: (): Promise<CodexUsageSnapshot> => t.invoke('usage:codexSnapshot'),
  },
  skins: {
    list: (): Promise<SkinListEntry[]> => t.invoke('skins:list'),
    getActive: (): Promise<ActiveSkin> => t.invoke('skins:getActive'),
    validate: (name: string): Promise<SkinValidation> => t.invoke('skins:validate', name),
    /** null = back to the built-in default. */
    apply: (name: string | null): Promise<VibeFlowState> => t.invoke('skins:apply', name),
    fork: (input: { from?: string | null; name?: string }): Promise<{ name: string }> => t.invoke('skins:fork', input),
    rename: (input: { from: string; to: string }): Promise<{ name: string }> => t.invoke('skins:rename', input),
    slots: (name: string | null): Promise<SkinSlots | null> => t.invoke('skins:slots', name),
    /** `skin` absent = the active one (the default is copied into 「我的造型」 first). */
    uploadAsset: (input: { skin?: string; slot: string; fileName: string; dataBase64: string; label?: string }): Promise<SkinEditResult> =>
      t.invoke('skins:uploadAsset', input),
    clearSlot: (input: { skin?: string; slot: string }): Promise<SkinEditResult> => t.invoke('skins:clearSlot', input),
    removeAvatar: (input: { skin?: string; avatarId: string }): Promise<SkinEditResult> => t.invoke('skins:removeAvatar', input),
    /** A skin file changed on disk (CLI, a skin card, an upload): fetch the active skin again. */
    onChanged: (callback: () => void): (() => void) => t.on('skins:changed', () => callback()),
  },

  onTerminalForked: (callback: (payload: TerminalForkedPayload) => void): (() => void) => {
    return t.on('terminal:forked', (payload) => callback(payload as never))
  },

  /** A running card's progress now (todos, usage, activity); null = nothing to show yet. */
  getProgress: (taskId: string): Promise<TaskProgress | null> =>
    t.invoke('progress:get', taskId),
  /** Every change to a card's progress, read from its agent's transcript. */
  onProgressUpdate: (
    callback: (payload: ProgressUpdatePayload) => void
  ): (() => void) => {
    return t.on('progress:update', (payload) => callback(payload as never))
  },
  /** Stage notifications, already filtered by the user's notification settings. */
  onProgressNotify: (
    callback: (payload: ProgressNotifyPayload) => void
  ): (() => void) => {
    return t.on('progress:notify', (payload) => callback(payload as never))
  },

  attachments: {
    write: (payload: {
      taskId: string
      attachments: AttachmentInput[]
    }): Promise<ChatAttachment[]> =>
      t.invoke('attachments:write', payload),
  },

  // Chat (structured output) bridge.
  chat: {
    load: (taskId: string): Promise<Conversation | null> =>
      t.invoke('chat:load', taskId),
    send: (payload: {
      taskId: string
      text: string
      attachments?: AttachmentInput[]
      sessionId: string
      resume: boolean
      systemPrompt: string
      agentCli?: AgentCliId
      model: string
    }): Promise<void> => t.invoke('chat:send', payload),
    cancel: (taskId: string): Promise<void> =>
      t.invoke('chat:cancel', taskId),
    compact: (taskId: string): Promise<{ newSessionId: string }> =>
      t.invoke('chat:compact', taskId),
    onChunk: (callback: (chunk: ChatChunk) => void): (() => void) => {
      return t.on('chat:chunk', (payload) => callback(payload as never))
    },
    onPhase: (callback: (phase: ChatPhase) => void): (() => void) => {
      return t.on('chat:phase', (payload) => callback(payload as never))
    },
  },

  // Interactive terminal bridge (Phase 3).
  term: {
    readFile: (sessionKey: string, path: string): Promise<TerminalFileResult> =>
      t.invoke('terminal:readFile', { sessionKey, path }),
    existingFiles: (sessionKey: string, paths: string[]): Promise<string[]> =>
      t.invoke('terminal:existingFiles', { sessionKey, paths }),
    openFile: (sessionKey: string, path: string): Promise<TerminalFileOpenResult> =>
      t.invoke('terminal:openFile', { sessionKey, path }),
    /**
     * Start a terminal for a task: its agent when `launch` is given, else an
     * interactive shell. Core resolves the cwd and builds the command.
     * `sessionKey` defaults to `taskId`.
     */
    start: (payload: {
      taskId: string
      sessionKey?: string
      launch?: LaunchIntent
      fresh?: boolean
      cols?: number
      rows?: number
    }): Promise<StartResult> => t.invoke('pty:start', payload),
    startStandalone: (payload: {
      sessionKey: string
      taskId?: string
      projectPath?: string
      title?: string
      cols?: number
      rows?: number
    }): Promise<StartResult> => t.invoke('terminal:start', payload),
    /** Rename a 終端機-page shell; a blank title is ignored. */
    renameStandalone: (sessionKey: string, title: string): Promise<VibeFlowState> =>
      t.invoke('terminal:rename', { sessionKey, title }),
    /** `scope` is 'page' for the 終端機 page or a task id for that card's workspace. */
    setLayout: (scope: string, cells: LayoutCell[]): Promise<VibeFlowState> =>
      t.invoke('layout:set', { scope, cells }),
    /** The multi-card workspace's card order and group presets. */
    setGrid: (grid: WorkspaceGrid): Promise<VibeFlowState> => t.invoke('workspaceGrid:set', grid),
    /** Join a running session without restarting it. */
    peek: (sessionKey: string): Promise<{ alive: boolean; scrollback: string | null }> =>
      t.invoke('pty:peek', sessionKey),
    /** Which session backend runs terminals, and the sessions it has running. */
    list: (): Promise<{ backend: 'pty' | 'tmux'; sessions: string[] }> =>
      t.invoke('sessions:list'),
    /** Send keystrokes to the session identified by `sessionKey`. */
    input: (sessionKey: string, data: string): void =>
      t.send('pty:input', { sessionKey, data }),
    /** Resize the session identified by `sessionKey`. */
    resize: (sessionKey: string, cols: number, rows: number): void =>
      t.send('pty:resize', { sessionKey, cols, rows }),
    /** Kill a task's PTY session (tears down the session and its watchers). */
    kill: (sessionKey: string): void => t.send('pty:kill', sessionKey),
    /** Whether the session's own history view (tmux copy-mode) is off the live output. */
    isScrolledBack: (sessionKey: string): Promise<boolean> =>
      t.invoke('pty:scrolled', sessionKey),
    /** Return the session's own history view to the live output. */
    scrollToBottom: (sessionKey: string): Promise<void> =>
      t.invoke('pty:scroll-bottom', sessionKey),
    /** The session's own history view for a scrollbar; null where the frontend's terminal holds the history. */
    scrollState: (sessionKey: string): Promise<ScrollState | null> =>
      t.invoke('pty:scroll-state', sessionKey),
    /** Put the session's own history view `position` lines above the live output; 0 returns to it. */
    scrollTo: (sessionKey: string, position: number): Promise<void> =>
      t.invoke('pty:scroll-to', { sessionKey, position }),
    /** Whether the task's pinned Claude conversation already exists on disk. */
    sessionExists: (taskId: string): Promise<boolean> =>
      t.invoke('claude:sessionExists', taskId),
    /**
     * Data pushed from the PTY. The payload carries `sessionKey` to let the
     * renderer route output to the correct terminal pane.
     */
    onData: (
      callback: (payload: { sessionKey: string; data: string }) => void
    ): (() => void) => {
      return t.on('pty:data', (payload) => callback(payload as never))
    },
    /** A new program is starting in this session (a launch, a pipeline hand-off): what was on screen is over. */
    onReset: (callback: (payload: { sessionKey: string }) => void): (() => void) => {
      return t.on('pty:reset', (payload) => callback(payload as never))
    },
    /** Exit event pushed when a PTY session ends. Carries `sessionKey`. */
    onExit: (
      callback: (payload: {
        sessionKey: string
        exitCode: number
        intentional: boolean
      }) => void
    ): (() => void) => {
      return t.on('pty:exit', (payload) => callback(payload as never))
    },
  },
}
}

export type VibeFlowApi = ReturnType<typeof createBridge>
