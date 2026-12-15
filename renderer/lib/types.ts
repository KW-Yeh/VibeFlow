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
} from '../../packages/core/src/git'
export type {
  BranchCommits,
  CommitDiff,
  CommitSummary,
  PatchFile,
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
export type { GridArea, GridGroup, GridPreset, HalfSide, WorkspaceGrid } from '../../packages/core/src/workspace-grid'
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
export type { AgentSeat, AgentCrewSettings, MemberRetroState, TaskRetro, TaskRole } from '../../packages/core/src/store'
export type { MemberProfile, MemberSkill, MemberVersion, MemberVersionMeta, MemberVersionSource, RetroChangeRecord, SkillFiles } from '../../packages/core/src/agent-members'
export type { Guard, GuardSpec, GuardType, Proposal } from '../../packages/core/src/agent-guards'
export type { ImportPick, MemberPreview } from '../../packages/core/src/agent-bundle'
export type {
  SeatStatus,
  SeatStatusKind,
  SeatWaitingFor,
  CrewDashboard,
  SeatUsageRow,
  UsageTotals,
} from '../../packages/core/src/agent-crew'
export type {
  ActiveSkin,
  ResolvedSkin,
  SkinListEntry,
  SkinProblem,
  SkinState,
  SkinAnimation,
  SkinWidget,
  PaletteKey,
} from '../../packages/core/src/skins'
export type { SeatInput, DispatchInput, SkinEditResult, SkinSlots } from '../../packages/core/src/client'
export type { PlanUsageSnapshot, PlanUsageWindow } from '../../packages/core/src/plan-usage'
export type { CodexUsageSnapshot } from '../../packages/core/src/codex-usage'
