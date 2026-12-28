// Re-export the persisted domain types from the main process so the renderer
// and main share a single source of truth (type-only, erased at build time).
export type {
  ColumnId,
  OutcomeCommit,
  OutcomeFile,
  OutcomePr,
  Task,
  TaskOutcome,
  BoardState,
  AppSettings,
  NotificationSettings,
  StandaloneTerminalEntry,
  TagDef,
  VibeFlowState,
  ReportEntry,
  ReleaseState,
  ReleaseBatch,
  StatusEvent,
  AutonomousSettings,
  QuotaWait,
  AppearanceSettings,
  ResolvedAppearance,
} from '../../packages/core/src/store'
export type { StatusKey } from '../../packages/core/src/status-keys'
export type { TagColor } from '../../packages/core/src/tag-colors'
export type { JevRoute } from '../../packages/core/src/jev-router'
export type {
  GitInfo,
  DiffEntry,
  DiffFile,
  FinalizeResult,
  PrStatus,
  UnsavedWork,
} from '../../packages/core/src/git'
export type {
  BranchCommits,
  CommitDiff,
  CommitSummary,
  PatchFile,
  RangeDiff,
  WorkingSummary,
} from '../../packages/core/src/commit-diff'
export type {
  ArtifactContent,
  ArtifactKind,
  TaskArtifact,
} from '../../packages/core/src/artifacts'
export type { BoardCliLaunchInfo } from '../../packages/core/src/board-cli'
export type { ForkResult, TerminalForkedPayload } from '../../packages/core/src/client'
export type { CellIndex, CellSpan, DropTarget, LayoutCell, TerminalLayouts } from '../../packages/core/src/terminal-layout'
export type {
  RecentProject,
  RecentProjectEntry,
} from '../../packages/core/src/recent-projects'
export type {
  LibraryEntry,
  LibraryKind,
} from '../../packages/core/src/library'
export type { AgentCli, AgentCliId, AgentEffort, AgentModel } from '../../packages/core/src/agents'
export type { ManualEffort } from '../../packages/core/src/effort'
export type {
  GitHubCliAuthEvent,
  GitHubCliAuthStatus,
} from '../../packages/core/src/github-auth'
export type {
  GithubInbox,
  GithubInboxStatus,
  GithubIssue,
  GithubItem,
  GithubLabel,
  GithubLink,
  GithubPr,
  GithubPrState,
  GithubRef,
  GithubRepoInbox,
  GithubTaskLinks,
  GithubUser,
} from '../../packages/core/src/github'
export type {
  PrCheck,
  PrCheckBucket,
  PrComment,
  PrCommentKind,
  PrMergeState,
  PrPanel,
  PrPanelResult,
} from '../../packages/core/src/pr-panel'
export type { JiraAttachment, JiraInbox, JiraRef, JiraTicket, JiraStatusCategory, JiraScope } from '../../packages/core/src/jira'
export type { JiraAuthEvent, JiraAuthStatus } from '../../packages/core/src/jira-auth'
export type {
  Activity,
  ProgressNotification,
  ProgressNotificationKind,
  TaskProgress,
  TodoItem,
  TodoStatus,
  TokenUsage,
} from '../../packages/core/src/progress'
export type { AvailableUpdate, UpdateCheckResult, TmuxSetup, ProgressNotifyPayload, ProgressUpdatePayload } from '../../packages/core/src/client'
export type {
  ChatMessage,
  ChatAttachment,
  Conversation,
} from '../../packages/core/src/chat-store'
export type { AttachmentInput } from '../../packages/core/src/attachments'
export type { ChatChunk, ChatPhase, PhaseType } from '../../packages/core/src/chat-session'
export type { LaunchIntent } from '../../packages/core/src/service'
export type { JevKeyStatus } from '../../packages/core/src/jev-credentials'
export type { ScrollState, StartResult } from '../../packages/core/src/session-backend'
export type {
  AgentModelList,
  AgentModelSource,
} from '../../packages/core/src/agent-models'
export type { TerminalFileResult, TerminalFileOpenResult } from '../../packages/core/src/terminal-files'
export type { TaskRole } from '../../packages/core/src/store'
export type { PlanUsageSnapshot, PlanUsageWindow } from '../../packages/core/src/plan-usage'
export type { CodexUsageSnapshot } from '../../packages/core/src/codex-usage'
export type {
  CanvasLock,
  CanvasPlacement,
  CanvasSettings,
  CanvasState,
  CanvasTask,
  CanvasTasteScoring,
  CanvasTaskStatus,
  CanvasWaiting,
  CloudEnvironment,
  LoopNode,
  LoopTemplate,
  NodeCheck,
  NodeKind,
  NodeRead,
  NodeRun,
  AdjustmentRecord,
  NightSettings,
  PlanGate,
  PlanningAgent,
  PlanSchedule,
  PlanScope,
  ScopeQuestion,
  Research,
  ResearchKind,
  ResearchRoute,
  ResearchStatus,
  RunResult,
  TaskProposal,
  TemplateProblems,
  WaitKind,
  WriteAccess,
} from '../../packages/core/src/canvas'
export type { RoleId, RoleSettings, RolesSettings } from '../../packages/core/src/canvas-roles'
export type { RoleDoc } from '../../packages/core/src/roles'
export type {
  RemoteAuditEntry,
  RemoteDeviceInfo,
  RemotePairing,
  RemoteSettingsPatch,
  RemoteStatus,
} from '../../packages/core/src/remote/status'
export type { DecideAction, PlanAction } from '../../packages/core/src/canvas-engine'
export type { CanvasNotifyPayload, CanvasResearchFiles, CanvasSpecVersions, CanvasTaskFiles } from '../../packages/core/src/client'
