import type {
  ScrollState,
  AvailableUpdate,
  UpdateCheckResult,
  TmuxSetup,
  AgentCli,
  AgentCliId,
  StatusKey,
  AgentEffort,
  AgentModelList,
  AppSettings,
  ReportEntry,
  ArtifactContent,
  AttachmentInput,
  BoardCliLaunchInfo,
  BoardState,
  TagColor,
  ChatChunk,
  ChatAttachment,
  ChatPhase,
  Conversation,
  DiffEntry,
  DiffFile,
  FinalizeResult,
  GitInfo,
  GitHubCliAuthEvent,
  GitHubCliAuthStatus,
  GithubInbox,
  PrPanelResult,
  GithubRef,
  JiraInbox,
  JiraAuthStatus,
  JiraAuthEvent,
  JiraRef,
  JiraScope,
  JevKeyStatus,
  BranchCommits,
  CommitDiff,
  GithubTaskLinks,
  LibraryEntry,
  LibraryKind,
  PrStatus,
  RecentProjectEntry,
  ProgressNotifyPayload,
  ProgressUpdatePayload,
  Task,
  TaskArtifact,
  TaskProgress,
  VibeFlowState,
  LaunchIntent,
  StartResult,
  LayoutCell,
  WorkspaceGrid,
  ForkResult,
  TerminalForkedPayload,
  SeatInput,
  DispatchInput,
  ImportPick,
  MemberPreview,
  MemberProfile,
  GuardSpec,
  MemberVersion,
  SkinListEntry,
  ActiveSkin,
  SkinSlots,
  SkinEditResult,
  PlanUsageSnapshot,
  CodexUsageSnapshot,
} from '@/lib/types'

/**
 * Returns the bridge to core, or null when it is unavailable (e.g. during the
 * static export, before `installWebBridge` runs).
 */
function bridge() {
  if (typeof window === 'undefined') return null
  return window.vibeflow ?? null
}

export function hasBridge(): boolean {
  return bridge() !== null
}

export async function loadState(): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.getState() : null
}

export async function getAppVersion(): Promise<string | null> {
  const b = bridge()
  return b ? b.getVersion() : null
}

export async function getUpdateStatus(): Promise<AvailableUpdate | null> {
  const b = bridge()
  return b ? b.getUpdateStatus() : null
}

export async function checkForUpdate(): Promise<UpdateCheckResult | null> {
  const b = bridge()
  return b ? b.checkForUpdate() : null
}

export async function openUpdateTerminal(): Promise<void> {
  const b = bridge()
  if (b) await b.openUpdateTerminal()
}

export async function getTmuxSetup(): Promise<TmuxSetup | null> {
  const b = bridge()
  return b ? b.getTmuxSetup() : null
}

export async function openTmuxInstallTerminal(): Promise<void> {
  const b = bridge()
  if (b) await b.openTmuxInstallTerminal()
}

export function onUpdateAvailable(callback: (update: AvailableUpdate | null) => void): () => void {
  const b = bridge()
  return b ? b.onUpdateAvailable(callback) : () => {}
}

export async function persistBoard(board: BoardState): Promise<void> {
  const b = bridge()
  if (b) await b.setBoard(board)
}

/** Reorder a card within its column; `beforeId` null = the column's end. */
export async function moveTask(taskId: string, beforeId: string | null): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.moveTask({ taskId, beforeId }) : null
}

export async function updateTag(tagId: string, patch: { name?: string; color?: TagColor }): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.updateTag({ tagId, ...patch }) : null
}

export async function deleteTag(tagId: string): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.deleteTag(tagId) : null
}

/** `add` takes tag ids or names; an unknown name becomes a new tag. */
/** A card's reserved status; null clears it. */
export async function setTaskStatus(taskId: string, status: StatusKey | null, reason?: string): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.setTaskStatus({ taskId, status, ...(reason ? { reason } : {}) }) : null
}

export async function setTaskTags(taskId: string, change: { add?: string[]; remove?: string[] }): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.setTaskTags({ taskId, ...change }) : null
}

export async function setSettings(
  patch: Partial<AppSettings>
): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.setSettings(patch) : null
}

export async function setBackground(input: { mime: string; dataBase64: string }): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.setBackground(input) : null
}

export async function clearBackground(): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.clearBackground() : null
}

export async function setBackgroundVisibility(visibility: number): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.setBackgroundVisibility(visibility) : null
}

export async function getJevKeyStatus(): Promise<JevKeyStatus | null> {
  const b = bridge()
  return b ? b.getJevKeyStatus() : null
}

export async function saveJevApiKey(apiKey: string): Promise<JevKeyStatus | null> {
  const b = bridge()
  return b ? b.saveJevApiKey(apiKey) : null
}

export async function removeJevApiKey(): Promise<JevKeyStatus | null> {
  const b = bridge()
  return b ? b.removeJevApiKey() : null
}

export async function getGithubAuthStatus(): Promise<GitHubCliAuthStatus | null> {
  const b = bridge()
  return b ? b.getGithubAuthStatus() : null
}

export async function getGithubInbox(opts?: { force?: boolean }): Promise<GithubInbox | null> {
  const b = bridge()
  return b ? b.getGithubInbox(opts) : null
}
export async function getJiraAuthStatus(): Promise<JiraAuthStatus | null> {
  const b = bridge()
  return b ? b.getJiraAuthStatus() : null
}

export async function startJiraAuthLogin(): Promise<void> { const b = bridge(); if (b) await b.startJiraAuthLogin() }
export async function cancelJiraAuthLogin(): Promise<void> { const b = bridge(); if (b) await b.cancelJiraAuthLogin() }
export async function inputJiraAuthLogin(input: string): Promise<void> { const b = bridge(); if (b) await b.inputJiraAuthLogin(input) }
export async function logoutJiraAuth(): Promise<JiraAuthStatus | null> { const b = bridge(); return b ? b.logoutJiraAuth() : null }
export function onJiraAuthEvent(callback: (event: JiraAuthEvent) => void): () => void {
  const b = bridge()
  return b ? b.onJiraAuthEvent(callback) : () => {}
}

export async function getJiraInbox(opts?: { force?: boolean; scope?: JiraScope }): Promise<JiraInbox | null> {
  const b = bridge()
  return b ? b.getJiraInbox(opts) : null
}

export async function getGithubTaskLinks(
  opts?: { force?: boolean }
): Promise<Record<string, GithubTaskLinks>> {
  const b = bridge()
  return b ? b.getGithubTaskLinks(opts) : {}
}

export async function getPrPanel(taskId: string, opts?: { force?: boolean }): Promise<PrPanelResult | null> {
  const b = bridge()
  return b ? b.getPrPanel(taskId, opts) : null
}

export async function markPrReady(taskId: string): Promise<void> {
  const b = bridge()
  if (b) await b.markPrReady(taskId)
}

export async function startGithubAuthLogin(): Promise<void> {
  const b = bridge()
  if (b) await b.startGithubAuthLogin()
}

export async function cancelGithubAuthLogin(): Promise<void> {
  const b = bridge()
  if (b) await b.cancelGithubAuthLogin()
}

export async function logoutGithubAuth(): Promise<GitHubCliAuthStatus | null> {
  const b = bridge()
  return b ? b.logoutGithubAuth() : null
}

export function onGithubAuthEvent(
  callback: (payload: GitHubCliAuthEvent) => void
): () => void {
  const b = bridge()
  return b ? b.onGithubAuthEvent(callback) : () => {}
}

/**
 * Ask for a path by typing it: the browser has no dialog that reveals an
 * absolute path, and core runs on this same machine, so the typed path is the
 * one it opens.
 */
function promptForPath(message: string): string | null {
  if (typeof window === 'undefined') return null
  const typed = window.prompt(message)?.trim()
  return typed ? typed : null
}

/**
 * The OS folder dialog on the machine core runs on. Where it has none, or it
 * fails to open, the path is typed instead. Null = cancelled.
 */
export async function pickFolder(title = '選擇資料夾'): Promise<string | null> {
  const b = bridge()
  if (!b) return null
  try {
    const result = await b.pickFolder({ title })
    if ('path' in result) return result.path
    if ('canceled' in result) return null
  } catch {
    // fall through to typing the path
  }
  return promptForPath('輸入資料夾的絕對路徑')
}

export async function getGitInfo(projectPath: string): Promise<GitInfo | null> {
  const b = bridge()
  return b ? b.getGitInfo(projectPath) : null
}

/** Recently used project folders ([] without the bridge). */
export async function listRecentProjects(): Promise<RecentProjectEntry[]> {
  const b = bridge()
  return b ? b.listRecentProjects() : []
}

export async function initRepository(
  projectPath: string
): Promise<GitInfo | null> {
  const b = bridge()
  return b ? b.initRepository(projectPath) : null
}

/** Agent CLIs installed on PATH ([] without the bridge). */
export async function detectAgents(): Promise<AgentCli[]> {
  const b = bridge()
  return b ? b.detectAgents() : []
}

export async function listAgentModels(
  agentId: AgentCliId,
  refresh = false
): Promise<AgentModelList | null> {
  const b = bridge()
  return b ? b.listAgentModels(agentId, refresh) : null
}

export async function createTask(payload: {
  title: string
  description?: string
  /** Required unless `role` is master. */
  projectPath?: string
  baseBranch?: string | null
  role?: 'master'
  workDir?: string
  nightPrep?: boolean
  /** A master's related projects: folders its agent may read. */
  projects?: string[]
  masterId?: string
  branch?: string
  mode?: 'existing' | 'new'
  createBranch?: boolean
  agentCli?: AgentCliId
  model?: string
  effort?: AgentEffort
  autoMode?: boolean
  tasteScoringOff?: boolean
  attachments?: AttachmentInput[]
  github?: GithubRef
  jira?: JiraRef
}): Promise<{ state: VibeFlowState; task: Task } | null> {
  const b = bridge()
  return b ? b.createTask(payload) : null
}

export async function updateTask(payload: {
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
  masterId?: string | null
  /** A master's related projects; [] clears them. */
  projects?: string[]
  nightPrep?: boolean
}): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.updateTask(payload) : null
}

/** Carry a running card on in a new agent session; null without a bridge. */
export async function setRelease(enabled: boolean): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.setRelease({ enabled }) : null
}

export async function listReports(): Promise<ReportEntry[]> {
  const b = bridge()
  return b ? b.listReports() : []
}

export async function readReport(reportId: string): Promise<{ entry: ReportEntry; markdown: string } | null> {
  const b = bridge()
  return b ? b.readReport(reportId) : null
}

export async function continueTask(payload: {
  taskId: string
  force?: boolean
}): Promise<{ state: VibeFlowState; task: Task } | null> {
  const b = bridge()
  return b ? b.continueTask(payload) : null
}

export async function resetTaskRun(
  taskId: string
): Promise<{ state: VibeFlowState; task: Task } | null> {
  const b = bridge()
  return b ? b.resetTaskRun(taskId) : null
}


export async function removeTask(taskId: string): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.removeTask(taskId) : null
}

export async function getDiff(taskId: string): Promise<DiffFile[]> {
  const b = bridge()
  return b ? b.getDiff(taskId) : []
}

export async function getDiffEntries(
  taskId: string,
  opts?: { fetch?: boolean }
): Promise<DiffEntry[]> {
  const b = bridge()
  return b ? b.getDiffEntries(taskId, opts) : []
}

export async function getDiffFile(
  taskId: string,
  filePath: string
): Promise<DiffFile | null> {
  const b = bridge()
  return b ? b.getDiffFile(taskId, filePath) : null
}

export async function listCommits(taskId: string): Promise<BranchCommits | null> {
  const b = bridge()
  return b ? b.listCommits(taskId) : null
}

export async function getCommitEntries(taskId: string, ref: string): Promise<DiffEntry[] | null> {
  const b = bridge()
  return b ? b.getCommitEntries(taskId, ref) : null
}

export async function getCommitFile(
  taskId: string,
  ref: string,
  filePath: string
): Promise<DiffFile | null> {
  const b = bridge()
  return b ? b.getCommitFile(taskId, ref, filePath) : null
}

export async function getDoneCommitDiff(taskId: string, sha: string): Promise<CommitDiff> {
  const b = bridge()
  return b ? b.getDoneCommitDiff(taskId, sha) : { source: 'none', reason: 'bridge unavailable' }
}

export async function getDoneCommitFile(
  taskId: string,
  sha: string,
  filePath: string
): Promise<DiffFile | null> {
  const b = bridge()
  return b ? b.getDoneCommitFile(taskId, sha, filePath) : null
}

export async function listArtifacts(taskId: string): Promise<TaskArtifact[]> {
  const b = bridge()
  return b ? b.listArtifacts(taskId) : []
}

export async function readArtifact(
  taskId: string,
  name: string
): Promise<ArtifactContent | null> {
  const b = bridge()
  return b ? b.readArtifact(taskId, name) : null
}

/** Reveal the task's artifact directory. Resolves to '' on success, else why not. */
export async function openArtifactsDir(taskId: string): Promise<string> {
  const b = bridge()
  return b ? b.openArtifactsDir(taskId) : 'bridge unavailable'
}

export async function pickLibrarySource(kind: LibraryKind): Promise<string | null> {
  if (!bridge()) return null
  return promptForPath(kind === 'skill' ? '輸入 skill 目錄的絕對路徑（需含 SKILL.md）' : `輸入 ${kind} 檔案的絕對路徑`)
}

export async function listLibrary(): Promise<LibraryEntry[]> {
  const b = bridge()
  return b ? b.listLibrary() : []
}

export async function importLibraryEntry(
  kind: LibraryKind,
  sourcePath: string
): Promise<LibraryEntry | null> {
  const b = bridge()
  return b ? b.importLibraryEntry({ kind, sourcePath }) : null
}

export async function createLibraryEntry(
  kind: LibraryKind,
  name: string,
  content: string,
  description?: string
): Promise<LibraryEntry | null> {
  const b = bridge()
  return b ? b.createLibraryEntry({ kind, name, content, description }) : null
}

export async function readLibraryEntry(
  kind: LibraryKind,
  name: string
): Promise<string | null> {
  const b = bridge()
  return b ? b.readLibraryEntry({ kind, name }) : null
}

export async function updateLibraryEntry(
  kind: LibraryKind,
  name: string,
  content: string
): Promise<LibraryEntry | null> {
  const b = bridge()
  return b ? b.updateLibraryEntry({ kind, name, content }) : null
}

export async function setLibraryEntryDescription(
  kind: LibraryKind,
  name: string,
  description: string
): Promise<boolean> {
  const b = bridge()
  return b ? b.setLibraryEntryDescription({ kind, name, description }) : false
}

export async function setLibraryEntryEnabled(
  kind: LibraryKind,
  name: string,
  enabled: boolean
): Promise<boolean> {
  const b = bridge()
  return b ? b.setLibraryEntryEnabled({ kind, name, enabled }) : false
}

export async function deleteLibraryEntry(
  kind: LibraryKind,
  name: string
): Promise<boolean> {
  const b = bridge()
  return b ? b.deleteLibraryEntry({ kind, name }) : false
}

export async function restoreBuiltinSkill(name: string): Promise<LibraryEntry | null> {
  const b = bridge()
  return b ? b.restoreBuiltinSkill({ name }) : null
}

export async function listRemovedBuiltinSkills(): Promise<string[]> {
  const b = bridge()
  return b ? b.listRemovedBuiltinSkills() : []
}

export async function getBoardCliLaunchInfo(): Promise<BoardCliLaunchInfo | null> {
  const b = bridge()
  return b ? b.getBoardCliLaunchInfo() : null
}

export async function approve(
  taskId: string,
  message: string
): Promise<{ result: FinalizeResult; state: VibeFlowState } | null> {
  const b = bridge()
  return b ? b.approve(taskId, message) : null
}

export async function generateCommitMessage(taskId: string): Promise<string | null> {
  const b = bridge()
  return b ? b.generateCommitMessage(taskId) : null
}

export async function getPrStatus(taskId: string): Promise<PrStatus | null> {
  const b = bridge()
  return b ? b.getPrStatus(taskId) : null
}

export async function getGithubCompareUrl(taskId: string): Promise<string | null> {
  const b = bridge()
  return b ? b.getGithubCompareUrl(taskId) : null
}

export async function openExternal(url: string): Promise<void> {
  const b = bridge()
  if (b) await b.openExternal(url)
}

/**
 * Subscribe to store changes triggered by external writes (e.g. CLI).
 * Returns an unsubscribe function (no-op when the bridge is absent).
 */
export function onStateChanged(
  callback: (state: VibeFlowState) => void
): () => void {
  const b = bridge()
  return b ? b.onStateChanged(callback) : () => {}
}

/** A running card's progress now; null when there is nothing to show or no bridge. */
export async function getProgress(taskId: string): Promise<TaskProgress | null> {
  const b = bridge()
  if (!b) return null
  try {
    return await b.getProgress(taskId)
  } catch {
    return null
  }
}

/** Every change to a card's progress (todos, usage, activity). */
export function onProgressUpdate(callback: (payload: ProgressUpdatePayload) => void): () => void {
  const b = bridge()
  return b ? b.onProgressUpdate(callback) : () => {}
}

/** Stage notifications, already filtered by the notification settings. */
export function onProgressNotify(callback: (payload: ProgressNotifyPayload) => void): () => void {
  const b = bridge()
  return b ? b.onProgressNotify(callback) : () => {}
}

export async function cleanupTask(
  taskId: string
): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.cleanupTask(taskId) : null
}

export async function deleteTask(
  taskId: string
): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.deleteTask(taskId) : null
}

export async function writeAttachments(payload: {
  taskId: string
  attachments: AttachmentInput[]
}): Promise<ChatAttachment[]> {
  const b = bridge()
  return b ? b.attachments.write(payload) : []
}

// --- Chat API wrappers ---

export async function chatLoad(taskId: string): Promise<Conversation | null> {
  const b = bridge()
  return b ? b.chat.load(taskId) : null
}

export async function chatSend(payload: {
  taskId: string
  text: string
  attachments?: AttachmentInput[]
  sessionId: string
  resume: boolean
  systemPrompt: string
  agentCli?: AgentCliId
  model: string
}): Promise<void> {
  bridge()?.chat.send(payload)
}

export function chatCancel(taskId: string): void {
  bridge()?.chat.cancel(taskId)
}

export async function chatCompact(taskId: string): Promise<{ newSessionId: string } | null> {
  return (await bridge()?.chat.compact(taskId)) ?? null
}

export function onChatChunk(callback: (chunk: ChatChunk) => void): () => void {
  const b = bridge()
  return b ? b.chat.onChunk(callback) : () => {}
}

export function onChatPhase(callback: (phase: ChatPhase) => void): () => void {
  const b = bridge()
  return b ? b.chat.onPhase(callback) : () => {}
}

// --- Terminal API wrappers (sessionKey-aware) ---

/**
 * Start a task's terminal: its agent when `launch` is given, else a shell.
 * Core resolves the cwd and builds the command.
 */
export async function termStart(payload: {
  taskId: string
  sessionKey?: string
  launch?: LaunchIntent
  fresh?: boolean
  cols?: number
  rows?: number
}): Promise<StartResult | null> {
  const b = bridge()
  return b ? b.term.start(payload) : null
}

/** Start a shell in a selected folder or a card's current working directory. */
export async function standaloneTermStart(payload: {
  sessionKey: string
  taskId?: string
  projectPath?: string
  title?: string
  cols?: number
  rows?: number
}): Promise<StartResult | null> {
  const b = bridge()
  return b ? b.term.startStandalone(payload) : null
}

export async function standaloneTermRename(sessionKey: string, title: string): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.term.renameStandalone(sessionKey, title) : null
}

export async function forkTask(taskId: string): Promise<ForkResult | null> {
  const b = bridge()
  return b ? b.forkTask(taskId) : null
}

export function onTerminalForked(callback: (payload: TerminalForkedPayload) => void): () => void {
  const b = bridge()
  return b ? b.onTerminalForked(callback) : () => {}
}

export async function setTerminalLayout(scope: string, cells: LayoutCell[]): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.term.setLayout(scope, cells) : null
}

export async function setWorkspaceGrid(grid: WorkspaceGrid): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.term.setGrid(grid) : null
}

/** Send keystrokes to the session identified by `sessionKey`. */
export function termInput(sessionKey: string, data: string): void {
  bridge()?.term.input(sessionKey, data)
}

/** Resize the session identified by `sessionKey`. */
export function termResize(sessionKey: string, cols: number, rows: number): void {
  bridge()?.term.resize(sessionKey, cols, rows)
}

/** Kill a task's PTY session (tears down the session and its watchers). */
export function termKill(sessionKey: string): void {
  bridge()?.term.kill(sessionKey)
}

/** Whether the session's own history view (tmux copy-mode) is off the live output. */
export async function termIsScrolledBack(sessionKey: string): Promise<boolean> {
  const b = bridge()
  return b ? b.term.isScrolledBack(sessionKey) : false
}

/** Return the session's own history view to the live output. */
export async function termScrollToBottom(sessionKey: string): Promise<void> {
  await bridge()?.term.scrollToBottom(sessionKey)
}

/** The session's own history view for a scrollbar; null where the terminal holds the history itself. */
export async function termScrollState(sessionKey: string): Promise<ScrollState | null> {
  const b = bridge()
  return b ? b.term.scrollState(sessionKey) : null
}

/** Put the session's own history view `position` lines above the live output; 0 returns to it. */
export async function termScrollTo(sessionKey: string, position: number): Promise<void> {
  await bridge()?.term.scrollTo(sessionKey, position)
}

/** Whether the task's pinned Claude conversation already exists on disk. */
export async function termSessionExists(taskId: string): Promise<boolean> {
  const b = bridge()
  return b ? b.term.sessionExists(taskId) : false
}

/** Which session backend runs terminals, and the sessions it has running. */
export async function listSessions(): Promise<{ backend: 'pty' | 'tmux'; sessions: string[] } | null> {
  const b = bridge()
  return b ? b.term.list() : null
}

/**
 * Subscribe to PTY data. The payload carries `sessionKey` to identify which
 * terminal pane the data belongs to.
 */
export function onTermData(
  callback: (payload: { sessionKey: string; data: string }) => void
): () => void {
  const b = bridge()
  return b ? b.term.onData(callback) : () => {}
}

/**
 * Subscribe to PTY exit events. Carries `sessionKey`.
 */
export function onTermExit(
  callback: (payload: {
    sessionKey: string
    exitCode: number
    intentional: boolean
  }) => void
): () => void {
  const b = bridge()
  return b ? b.term.onExit(callback) : () => {}
}

export async function readTerminalFile(sessionKey: string, path: string) {
  const b = bridge()
  return b ? b.term.readFile(sessionKey, path) : null
}

export async function existingTerminalFiles(sessionKey: string, paths: string[]) {
  const b = bridge()
  return b ? b.term.existingFiles(sessionKey, paths) : null
}

export async function openTerminalFile(sessionKey: string, path: string) {
  const b = bridge()
  return b ? b.term.openFile(sessionKey, path) : null
}

// --- Agent page (agent-crew) ---

export async function agentRunningIds(): Promise<string[] | null> {
  const b = bridge()
  return b ? b.agents.runningIds() : null
}
export async function createAgent(input: SeatInput & { name: string }) {
  const b = bridge()
  return b ? b.agents.create(input) : null
}
export async function updateAgent(input: SeatInput & { agentId: string }): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.agents.update(input) : null
}
export async function removeAgent(agentId: string): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.agents.remove(agentId) : null
}
export async function dispatchToAgent(input: DispatchInput) {
  const b = bridge()
  return b ? b.agents.dispatch(input) : null
}
export async function openMemberSession(input: { agentId: string; projectPath: string; agentCli: AgentCliId; model?: string }): Promise<{ sessionKey: string } | null> {
  const b = bridge()
  return b ? b.agents.openSession(input) : null
}
export async function dismissAgentNotice(): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.agents.dismissNotice() : null
}
export async function retroMember(input: { agentId: string; taskId: string; runId?: string }): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.agents.retro(input) : null
}
export async function getMemberProfile(agentId: string): Promise<MemberProfile | null> {
  const b = bridge()
  return b ? b.agents.profile(agentId) : null
}
export async function getMemberVersion(input: { agentId: string; n: number }): Promise<MemberVersion | null> {
  const b = bridge()
  return b ? b.agents.version(input) : null
}
export async function setMemberExperience(input: { agentId: string; experience: string }): Promise<MemberProfile | null> {
  const b = bridge()
  return b ? b.agents.setExperience(input) : null
}
export async function rollbackMember(input: { agentId: string; n: number }): Promise<MemberProfile | null> {
  const b = bridge()
  return b ? b.agents.rollback(input) : null
}
export async function saveMemberSkill(input: { agentId: string; name: string; content: string }): Promise<MemberProfile | null> {
  const b = bridge()
  return b ? b.agents.saveSkill(input) : null
}
export async function deleteMemberSkill(input: { agentId: string; name: string }): Promise<MemberProfile | null> {
  const b = bridge()
  return b ? b.agents.deleteSkill(input) : null
}
export async function markMemberSeen(agentId: string): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.agents.markSeen(agentId) : null
}
export async function tidyMember(agentId: string): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.agents.tidy(agentId) : null
}
export async function saveMemberGuard(input: { agentId: string; guard: GuardSpec & { id?: string } }): Promise<MemberProfile | null> {
  const b = bridge()
  return b ? b.agents.saveGuard(input) : null
}
export async function deleteMemberGuard(input: { agentId: string; id: string }): Promise<MemberProfile | null> {
  const b = bridge()
  return b ? b.agents.deleteGuard(input) : null
}
export async function resolveMemberProposal(input: { agentId: string; id: string; accept: boolean; guard?: GuardSpec; text?: string; dropInstructionLine?: boolean }): Promise<MemberProfile | null> {
  const b = bridge()
  return b ? b.agents.resolveProposal(input) : null
}
export async function exportMembers(input: { agentIds: string[] } | { all: true }): Promise<{ text: string; names: string[] } | null> {
  const b = bridge()
  return b ? b.agents.exportMembers(input) : null
}
export async function previewMemberImport(text: string): Promise<MemberPreview[] | null> {
  const b = bridge()
  return b ? b.agents.importPreview(text) : null
}
export async function importMembers(input: { text: string; picks: ImportPick[] }): Promise<{ state: VibeFlowState; imported: string[] } | null> {
  const b = bridge()
  return b ? b.agents.importMembers(input) : null
}
export async function restyleAgents(input: {
  description: string
  skin: string | { new: string }
  attachments?: AttachmentInput[]
}) {
  const b = bridge()
  return b ? b.agents.restyle(input) : null
}
export async function getPlanUsage(): Promise<PlanUsageSnapshot | null> {
  const b = bridge()
  return b ? b.usage.planSnapshot() : null
}
export async function getCodexUsage(): Promise<CodexUsageSnapshot | null> {
  const b = bridge()
  return b ? b.usage.codexSnapshot() : null
}
export async function listSkins(): Promise<SkinListEntry[]> {
  const b = bridge()
  return b ? b.skins.list() : []
}
export async function getActiveSkin(): Promise<ActiveSkin | null> {
  const b = bridge()
  return b ? b.skins.getActive() : null
}
export async function applySkin(name: string | null): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.skins.apply(name) : null
}
export async function getSkinSlots(name: string | null): Promise<SkinSlots | null> {
  const b = bridge()
  return b ? b.skins.slots(name) : null
}
export async function uploadSkinAsset(input: { skin?: string; slot: string; fileName: string; dataBase64: string; label?: string }): Promise<SkinEditResult | null> {
  const b = bridge()
  return b ? b.skins.uploadAsset(input) : null
}
export async function clearSkinSlot(input: { skin?: string; slot: string }): Promise<SkinEditResult | null> {
  const b = bridge()
  return b ? b.skins.clearSlot(input) : null
}
export async function removeSkinAvatar(input: { skin?: string; avatarId: string }): Promise<SkinEditResult | null> {
  const b = bridge()
  return b ? b.skins.removeAvatar(input) : null
}
export function onSkinsChanged(callback: () => void): () => void {
  const b = bridge()
  return b ? b.skins.onChanged(callback) : () => {}
}

type PipelineApi = NonNullable<ReturnType<typeof bridge>>['pipeline']

export async function savePipelineSettings(input: Parameters<PipelineApi['saveSettings']>[0]): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.pipeline.saveSettings(input) : null
}
export async function startPipeline(input: Parameters<PipelineApi['start']>[0]): Promise<{ state: VibeFlowState; task: Task } | null> {
  const b = bridge()
  return b ? b.pipeline.start(input) : null
}
export async function decidePipeline(input: Parameters<PipelineApi['decide']>[0]): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.pipeline.decide(input) : null
}
export async function sendPipelineReplies(input: Parameters<PipelineApi['replies']>[0]): Promise<VibeFlowState | null> {
  const b = bridge()
  return b ? b.pipeline.replies(input) : null
}

type TasteApi = NonNullable<ReturnType<typeof bridge>>['taste']

export async function verifyTaste(taskId: string): Promise<Awaited<ReturnType<TasteApi['verify']>>> {
  const b = bridge()
  return b ? b.taste.verify(taskId) : null
}
export async function dismissTasteVerify(taskId: string): Promise<Awaited<ReturnType<TasteApi['dismissVerify']>>> {
  const b = bridge()
  return b ? b.taste.dismissVerify(taskId) : null
}
export async function markTaste(input: Parameters<TasteApi['mark']>[0]): Promise<Awaited<ReturnType<TasteApi['mark']>> | null> {
  const b = bridge()
  return b ? b.taste.mark(input) : null
}
export async function listTaste(): Promise<Awaited<ReturnType<TasteApi['list']>>> {
  const b = bridge()
  return b ? b.taste.list() : []
}
export async function tastePendingCount(): Promise<number> {
  const b = bridge()
  return b ? b.taste.pendingCount() : 0
}
export async function approveTaste(input: Parameters<TasteApi['approve']>[0]): Promise<Awaited<ReturnType<TasteApi['approve']>> | null> {
  const b = bridge()
  return b ? b.taste.approve(input) : null
}
export async function rejectTaste(input: Parameters<TasteApi['reject']>[0]): Promise<Awaited<ReturnType<TasteApi['reject']>> | null> {
  const b = bridge()
  return b ? b.taste.reject(input) : null
}
export async function retireTaste(input: Parameters<TasteApi['retire']>[0]): Promise<Awaited<ReturnType<TasteApi['retire']>> | null> {
  const b = bridge()
  return b ? b.taste.retire(input) : null
}
export async function setTasteScoring(input: Parameters<TasteApi['setScoring']>[0]): Promise<Awaited<ReturnType<TasteApi['setScoring']>> | null> {
  const b = bridge()
  return b ? b.taste.setScoring(input) : null
}
export async function createTasteRetro(input: Parameters<TasteApi['createRetro']>[0]): Promise<Awaited<ReturnType<TasteApi['createRetro']>> | null> {
  const b = bridge()
  return b ? b.taste.createRetro(input) : null
}
export async function tasteMetrics(): Promise<Awaited<ReturnType<TasteApi['metrics']>> | null> {
  const b = bridge()
  return b ? b.taste.metrics() : null
}
export function onTasteChanged(callback: () => void): () => void {
  const b = bridge()
  return b ? b.taste.onChanged(callback) : () => {}
}
