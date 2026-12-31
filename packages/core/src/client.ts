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
  UnsavedWork,
} from './git'
import type { ArtifactContent, TaskArtifact } from './artifacts'
import type { BranchCommits, CommitDiff, RangeDiff } from './commit-diff'
import type { BoardCliLaunchInfo } from './board-cli'
import type { RecentProjectEntry } from './recent-projects'
import type { LayoutCell } from './terminal-layout'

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
import type { RemoteStatus, RemoteAuditEntry, RemoteSettingsPatch } from './remote/status'
import type { SubAgentRun } from './subagents'
import type { HabitatApi } from './habitat'
import type { AdjustEffect } from './canvas-adjust'
import type { AdjustmentRecord, CanvasSettings, CanvasState, CanvasTask, CloudEnvironment, LoopNode, LoopTemplate, NightSettings, PlanGate, PlanningAgent, PlanSchedule, Research, ResearchKind, ResearchRoute, TaskProposal, TemplateProblems } from './canvas'
import type { DecideAction, PlanAction } from './canvas-engine'
import type { RoleId, RolesSettings } from './canvas-roles'
import type { RoleDoc } from './roles'
import type { CloudPickEvent } from './cloud-session'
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
import type { PlanUsageSnapshot } from './plan-usage'
import type { CodexUsageSnapshot } from './codex-usage'
import type { TaskTasteVerify } from './store'
import type { TasteLedgerView } from './taste-service'
import type { TasteMetrics } from './taste/metrics'
import type { CatchMoment, TasteEntry, TasteLayer } from './taste/types'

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

/** Only a global npm install on macOS or Windows can start at login. */
export interface Autostart {
  supported: boolean
  enabled: boolean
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

/** `attach` joins a designer's session for its terminal; null when it is not running. */
export type HabitatClient = HabitatApi & {
  attach(input: { sessionKey: string; cols?: number; rows?: number }): Promise<{ pid: number; scrollback: string | null; attached?: boolean } | null>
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
  /** Whether the host starts at login. */
  getAutostart: (): Promise<Autostart> => t.invoke('host:autostart'),
  setAutostart: (on: boolean): Promise<Autostart> => t.invoke('host:setAutostart', on),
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
  /** The person's answer to a card whose agent stopped, typed for them; refused (`NOT_READY`) rather than queued. */
  replyToTask: (payload: { taskId: string; text: string }): Promise<{ via: DeliveryVia }> =>
    t.invoke('vibeflow:replyToTask', payload),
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
  /** Uncommitted files and unpushed commits; null when git does not apply to the card. */
  getUnsavedWork: (taskId: string): Promise<UnsavedWork | null> =>
    t.invoke('git:getUnsavedWork', taskId),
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
  /** 手機遠端 (docs/features/mobile-remote): this computer's side of it. */
  remote: {
    status: (): Promise<RemoteStatus> => t.invoke('remote:status'),
    /** Refused with a reason to show; `enabled: true` needs a url and a code. */
    configure: (patch: RemoteSettingsPatch): Promise<RemoteStatus> => t.invoke('remote:configure', patch),
    pairStart: (): Promise<RemoteStatus> => t.invoke('remote:pair:start'),
    /** `number` = the one on screen when the button was pressed. */
    pairAnswer: (input: { allow: boolean; number: string }): Promise<RemoteStatus> => t.invoke('remote:pair:answer', input),
    /** Also closes a finished or failed one. */
    pairCancel: (): Promise<RemoteStatus> => t.invoke('remote:pair:cancel'),
    revoke: (deviceId: string): Promise<RemoteStatus> => t.invoke('remote:revoke', deviceId),
    /** Newest first. */
    audit: (): Promise<RemoteAuditEntry[]> => t.invoke('remote:audit'),
    onChanged: (callback: (status: RemoteStatus) => void): (() => void) => t.on('remote:changed', (s) => callback(s as RemoteStatus)),
  },
  /** The canvas (docs/features/agent-canvas): researches, tasks and loop templates. */
  canvas: {
    state: (): Promise<CanvasState> => t.invoke('canvas:state'),
    onChanged: (callback: (state: CanvasState) => void): (() => void) => t.on('canvas:changed', (s) => callback(s as CanvasState)),
    onNotify: (callback: (payload: CanvasNotifyPayload) => void): (() => void) => t.on('canvas:notify', (p) => callback(p as CanvasNotifyPayload)),
    createResearch: (input: { title: string; background?: string; projectPath: string; agent?: AgentCliId; model?: string; effort?: AgentEffort }): Promise<Research> => t.invoke('canvas:research:create', input),
    /** One text: a link to the person's own PR goes to PR 照護, anything else is planned first. Answers the id of what it made. */
    submit: (input: { text: string; projectPath: string; agent?: AgentCliId; model?: string; effort?: AgentEffort; schedule?: PlanSchedule; kind?: ResearchKind; route?: ResearchRoute; attachments?: AttachmentInput[]; cloud?: CloudChoice | null }): Promise<{ id: string }> => t.invoke('canvas:submit', input),
    setResearchKind: (input: { researchId: string; kind: ResearchKind }): Promise<Research> => t.invoke('canvas:research:kind', input),
    setResearchRoute: (input: { researchId: string; route: ResearchRoute }): Promise<Research> => t.invoke('canvas:research:route', input),
    /** One batch of a large order: leave it out, or split it now instead of waiting. */
    setBatch: (input: { researchId: string; key: string; action: 'cancel' | 'start' }): Promise<void> => t.invoke('canvas:research:batch', input),
    /** `role`: who of a large plan that waits for its confirmation is to redo their part. */
    continueResearch: (input: { researchId: string; text?: string; role?: RoleId }): Promise<Research> => t.invoke('canvas:research:continue', input),
    /** The person's answer to a plan that stopped. */
    decideResearch: (input: { researchId: string; action: PlanAction; note?: string; requestId?: string }): Promise<void> => t.invoke('canvas:research:decide', input),
    recheckResearch: (researchId: string): Promise<{ ok: boolean; problems: string[]; files?: string[] }> => t.invoke('canvas:research:recheck', researchId),
    saveProposals: (input: { researchId: string; proposals: TaskProposal[] }): Promise<Research> => t.invoke('canvas:research:proposals', input),
    confirmResearch: (input: { researchId: string; proposals: TaskProposal[]; start?: boolean; schedule?: PlanSchedule }): Promise<CanvasTask[]> => t.invoke('canvas:research:confirm', input),
    deleteResearch: (researchId: string): Promise<void> => t.invoke('canvas:research:delete', researchId),
    researchFiles: (researchId: string): Promise<CanvasResearchFiles> => t.invoke('canvas:research:files', researchId),
    place: (input: { taskId: string; templateId: string }): Promise<CanvasTask> => t.invoke('canvas:task:place', input),
    stop: (taskId: string): Promise<void> => t.invoke('canvas:task:stop', taskId),
    /** A stopped task goes on from the step it was stopped at. */
    continueTask: (taskId: string): Promise<void> => t.invoke('canvas:task:continue', taskId),
    rerun: (taskId: string): Promise<void> => t.invoke('canvas:task:rerun', taskId),
    goBack: (input: { taskId: string; nodeId: string; note?: string }): Promise<void> => t.invoke('canvas:task:goBack', input),
    decide: (input: { taskId: string; action: DecideAction; note?: string; nodeId?: string; requestId?: string }): Promise<void> => t.invoke('canvas:task:decide', input),
    editTask: (input: { taskId: string; title?: string; baseBranch?: string; after?: string[]; cloud?: CloudChoice | null }): Promise<CanvasTask> => t.invoke('canvas:task:edit', input),
    deleteTask: (taskId: string): Promise<void> => t.invoke('canvas:task:delete', taskId),
    nightAdd: (input: { taskId: string; templateId?: string }): Promise<void> => t.invoke('canvas:night:add', input),
    nightRemove: (taskId: string): Promise<void> => t.invoke('canvas:night:remove', taskId),
    nightStartNow: (taskId: string): Promise<void> => t.invoke('canvas:night:startNow', taskId),
    nightOrder: (taskIds: string[]): Promise<void> => t.invoke('canvas:night:order', taskIds),
    nightStart: (): Promise<void> => t.invoke('canvas:night:start'),
    nightEnd: (): Promise<void> => t.invoke('canvas:night:end'),
    nightSeen: (): Promise<void> => t.invoke('canvas:night:seen'),
    nightSettings: (input: Partial<Omit<NightSettings, 'autoSince'>>): Promise<void> => t.invoke('canvas:night:settings', input),
    adjust: (input: { taskId: string; text: string }): Promise<CanvasTask> => t.invoke('canvas:task:adjust', input),
    changeFlow: (input: { taskId: string; kind: ResearchKind }): Promise<CanvasTask> => t.invoke('canvas:task:flow', input),
    versions: (taskId: string): Promise<CanvasSpecVersions> => t.invoke('canvas:task:versions', taskId),
    basedOn: (input: { taskId: string; text: string }): Promise<Research> => t.invoke('canvas:task:basedOn', input),
    adjustReport: (input: { sessionKey: string; effect: AdjustEffect; kind?: ResearchKind; reason?: string }): Promise<{ ok: boolean; problems: string[] }> =>
      t.invoke('canvas:adjust:report', input),
    taskFiles: (taskId: string): Promise<CanvasTaskFiles> => t.invoke('canvas:task:files', taskId),
    /** What the task's steps left for the person: screenshots, recordings, files. */
    artifacts: (taskId: string): Promise<{ dir: string; files: TaskArtifact[] }> => t.invoke('canvas:task:artifacts', taskId),
    artifact: (taskId: string, name: string): Promise<ArtifactContent | null> => t.invoke('canvas:task:artifact', taskId, name),
    /** Answers why the folder did not open, or ''. */
    openArtifacts: (taskId: string): Promise<string> => t.invoke('canvas:task:openArtifacts', taskId),
    /** The task's whole change: its worktree while it has one, its local branch, else its PR's files. */
    rangeDiff: (taskId: string): Promise<RangeDiff> => t.invoke('canvas:task:rangeDiff', taskId),
    rangeFile: (taskId: string, filePath: string): Promise<DiffFile | null> => t.invoke('canvas:task:rangeFile', taskId, filePath),
    /** The task's PR, as the card's PR chip shows it; `force` skips the 30-second cache. */
    prPanel: (input: { taskId: string; force?: boolean }): Promise<PrPanelResult> => t.invoke('canvas:task:prPanel', input),
    markPrReady: (taskId: string): Promise<void> => t.invoke('canvas:task:markPrReady', taskId),
    /** A task watching its PR checks it now; false when it is not between watch rounds. */
    checkPr: (taskId: string): Promise<boolean> => t.invoke('canvas:task:checkPr', taskId),
    saveTemplate: (input: { templateId: string; name?: string; nodes: LoopNode[]; signals?: string }): Promise<LoopTemplate> => t.invoke('canvas:template:save', input),
    setGate: (input: { templateId: string; gate: PlanGate }): Promise<LoopTemplate> => t.invoke('canvas:template:gate', input),
    validateTemplate: (nodes: LoopNode[]): Promise<TemplateProblems> => t.invoke('canvas:template:validate', nodes),
    restoreTemplate: (templateId: string): Promise<LoopTemplate> => t.invoke('canvas:template:restore', templateId),
    createTemplate: (input: { name?: string }): Promise<LoopTemplate> => t.invoke('canvas:template:create', input),
    deleteTemplate: (templateId: string): Promise<void> => t.invoke('canvas:template:delete', templateId),
    saveSettings: (input: { maxRunning?: number | null; planning?: PlanningAgent; cloudEnvironments?: CloudEnvironment[]; roles?: RolesSettings }): Promise<CanvasSettings> => t.invoke('canvas:settings:save', input),
    /** What VibeFlow ships for each role, and where it comes from. */
    roles: (): Promise<{ roles: RoleDoc[]; sources: string }> => t.invoke('canvas:roles'),
    /** The environment `claude --cloud` uses by default; null = none is set. */
    cloudDefault: (): Promise<string | null> => t.invoke('canvas:cloud:default'),
    /** Open Claude Code's own environment picker; what comes of it is told by `onCloudPick`. */
    startCloudPick: (): Promise<void> => t.invoke('canvas:cloud:pick'),
    inputCloudPick: (data: string): Promise<void> => t.invoke('canvas:cloud:pickInput', data),
    cancelCloudPick: (): Promise<void> => t.invoke('canvas:cloud:pickCancel'),
    onCloudPick: (callback: (event: CloudPickEvent) => void): (() => void) => t.on('canvas:cloud:event', (e) => callback(e as CloudPickEvent)),
    /** Join a session core started; null when it is not running. */
    attach: (input: { sessionKey: string; cols?: number; rows?: number }): Promise<{ pid: number; scrollback: string | null; attached?: boolean } | null> => t.invoke('canvas:attach', input),
    progress: (sessionKey: string): Promise<TaskProgress | null> => t.invoke('canvas:progress', sessionKey),
    /** The CLI inside a node session. */
    report: (input: { sessionKey: string; verdict?: 'pass' | 'fail'; report?: string }): Promise<{ taskId: string; node: string }> => t.invoke('canvas:report', input),
    /** The CLI inside a research session: its size, its kind, or that it is done. */
    researchReport: (input: { sessionKey: string; route?: ResearchRoute; kind?: ResearchKind; with?: RoleId[]; back?: RoleId; reason?: string }): Promise<Research | { ok: boolean; problems: string[]; files?: string[]; next?: string }> => t.invoke('canvas:research:report', input),
  },
  /** A session the host opened, such as an agent's conversation in a terminal; null when it is not running. */
  attachHostTerminal: (input: { sessionKey: string; cols?: number; rows?: number }): Promise<{ pid: number; scrollback: string | null; attached?: boolean } | null> => t.invoke('terminal:attach', input),
  /** The habitat (docs/features/agent-habitat): the scene the Agent Server's agents are shown in. */
  habitat: {
    state: () => t.invoke('habitat:state'),
    onChanged: (callback) => t.on('habitat:changed', (snapshot) => callback(snapshot as never)),
    readTheme: (id) => t.invoke('habitat:theme:read', id),
    selectTheme: (id) => t.invoke('habitat:theme:select', id),
    createTheme: (input) => t.invoke('habitat:theme:create', input),
    tellDesigner: (id, text) => t.invoke('habitat:theme:tell', { id, text }),
    stopDesigner: (id) => t.invoke('habitat:theme:stop', id),
    deleteTheme: (id) => t.invoke('habitat:theme:delete', id),
    setCharacters: (agentId, characters) => t.invoke('habitat:characters:set', { agentId, characters }),
    setLook: (themeId, look) => t.invoke('habitat:look:set', { themeId, look }),
    saveLight: (themeId, dataBase64) => t.invoke('habitat:light:save', { themeId, dataBase64 }),
    builtinAssets: () => t.invoke('habitat:asset:builtins'),
    addAsset: (input) => t.invoke('habitat:asset:add', input),
    setAssetPicture: (name, version, dataBase64) => t.invoke('habitat:asset:picture', { name, version, dataBase64 }),
    deleteAsset: (name) => t.invoke('habitat:asset:delete', name),
    tellMaker: (input) => t.invoke('habitat:maker:tell', input),
    stopMaker: () => t.invoke('habitat:maker:stop'),
    attach: (input) => t.invoke('habitat:attach', input),
  } satisfies HabitatClient as HabitatClient,
  usage: {
    /** The Claude plan limits the user's status line last wrote (docs/features/plan-usage). */
    planSnapshot: (): Promise<PlanUsageSnapshot> => t.invoke('usage:planSnapshot'),
    codexSnapshot: (): Promise<CodexUsageSnapshot> => t.invoke('usage:codexSnapshot'),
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

export interface CanvasNotifyPayload {
  taskId: string
  kind: 'waiting' | 'done' | 'ready'
  title: string
  reason: string | null
}

export interface CanvasResearchFiles {
  spec: string | null
  plan: string | null
  tasks: string | null
  conclusion: string | null
  /** What the roles of a large order wrote, and the analyst's. */
  brief: string | null
  ux: string | null
  architecture: string | null
  criteria: string
}

/** An environment on the person's list, as a frontend names it. */
export type CloudChoice = Pick<CloudEnvironment, 'agent' | 'id'>

export interface CanvasSpecVersions {
  versions: { version: number; spec: string | null; plan: string | null; record?: AdjustmentRecord }[]
  /** The version an assessment proposes, not in force yet. */
  draft: { spec: string | null; plan: string | null } | null
  /** Why it cannot take another flow; null = it can. */
  flowBlocker: string | null
}

export interface CanvasTaskFiles {
  spec: string | null
  plan: string | null
  criteria: string
  reports: { seq: number; text: string }[]
}
