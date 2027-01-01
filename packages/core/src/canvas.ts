/*
 * The canvas (docs/features/agent-canvas/spec.md): researches that turn into
 * tasks, and loop templates the tasks run through node by node. Types, the
 * built-in loops and node templates, and the pure rules of moving a task
 * along. No fs, no sessions: canvas-engine.ts does the work.
 */
import type { AgentCliId } from './agents'
import type { AgentEffort as EffortLevel } from './effort'
import type { TokenUsage } from './progress'
import type { PermissionRequest } from './permission-request'
import type { QuotaWait } from './store'
import type { AdjustEffect, AdjustPlan } from './canvas-adjust'
import type { PrWatchEvent } from './pr-watcher'
import type { WorktreeDependencies } from './worktree-deps'
import type { PlanBatch, PlanStage, StageRole } from './canvas-stages'
import { ROLE_FOR_KIND, ROLE_IDS, type RoleId, type RolesSettings } from './canvas-roles'

export const CANVAS_STATE_VERSION = 3

export type ResearchKind = 'feature' | 'bug' | 'refactor' | 'investigation'
export const RESEARCH_KINDS: readonly ResearchKind[] = ['feature', 'bug', 'refactor', 'investigation']
export const RESEARCH_KIND_LABELS: Record<ResearchKind, string> = {
  feature: '新功能',
  bug: 'Bug 修正',
  refactor: '重構',
  investigation: '調查',
}

/** researching → awaiting_confirm → confirmed; waiting = stopped for the person. */
export type ResearchStatus = 'researching' | 'awaiting_confirm' | 'waiting' | 'confirmed' | 'concluded'

/** A cloud environment the person added: the CLI gives VibeFlow no list to read. */
export interface CloudEnvironment {
  agent: AgentCliId
  id: string
  name: string
}

/** One task the research suggests splitting off, as the person may still edit it. */
export interface TaskProposal {
  key: string
  title: string
  baseBranch?: string
  /** Keys of proposals this one waits on. */
  after: string[]
  /** Template id the research suggests (`builtin:feature`, …). */
  loop?: string
  /** Which part of the research this task does; its nodes are told. */
  note?: string
  /** Ids of the acceptance criteria this task answers for (`AC-1`); absent = every one in the spec. */
  criteria?: string[]
  /** Where it runs; absent = on this computer. Only the person says so, never the planning agent. */
  cloud?: CloudEnvironment
}

export interface KindChoice {
  kind: ResearchKind
  reason?: string
  by: 'agent' | 'user'
  at: number
}

/** What a planned change touches, as the agent answered; an unanswered one is absent, never guessed. */
export interface PlanScope {
  files?: string[]
  /** Changes something other code or people depend on. */
  contract?: boolean
  /** Changes the shape of data that outlives a restart. */
  data?: boolean
  deps?: boolean
  /** One commit reverts it. */
  reversible?: boolean
  /** Commands that must already pass on the base before a night shift takes the task. */
  checks?: string[]
  questions: ScopeQuestion[]
}

export interface ScopeQuestion {
  question: string
  suggestion: string
}

/** How much planning an order gets; its kind is a separate question. */
export type ResearchRoute = 'quick' | 'standard' | 'large' | 'clarify'
export const RESEARCH_ROUTES: readonly ResearchRoute[] = ['quick', 'standard', 'large', 'clarify']
export const ROUTE_LABELS: Record<ResearchRoute, string> = { quick: '小改動', standard: '一般', large: '大型', clarify: '先釐清' }

export interface RouteChoice {
  route: ResearchRoute
  by: 'agent' | 'user'
  reason?: string
  at: number
}

export type ScopeSize = 'small' | 'medium' | 'large'
export const SCOPE_LABELS: Record<ScopeSize, string> = { small: '小', medium: '中', large: '大' }

/** Whether a finished plan waits for the person. */
export type PlanGate = 'always' | 'small' | 'auto'
export const PLAN_GATES: readonly PlanGate[] = ['always', 'small', 'auto']
export const GATE_LABELS: Record<PlanGate, string> = { always: '每次確認', small: '小任務自動通過', auto: '全自動' }

export interface PlanApproval {
  by: 'user' | 'auto'
  /** Why nobody was asked (`auto`). */
  reason?: string
  size?: ScopeSize
  at: number
}

/** Why a plan stopped for the person; absent on one stopped before the reason was kept. */
export type PlanWaitKind = 'question' | 'no_report' | 'permission' | 'session_lost' | 'launch_failed' | 'files_changed' | 'brief' | 'sent_back'

export interface PlanWaiting {
  kind?: PlanWaitKind
  reason: string
  /** sent_back: who would have to redo their part. */
  role?: RoleId
  files?: string[]
  /** What the agent said when it stopped. */
  message?: string
  /** permission: as CanvasWaiting.request and silent. */
  request?: PermissionRequest
  silent?: boolean
  at: number
}

export interface Research {
  id: string
  title: string
  background: string
  projectPath: string
  projectName: string
  agent: AgentCliId
  model?: string
  effort?: EffortLevel
  kind?: ResearchKind
  /** The person chose the kind; the agent's own guess no longer replaces it. */
  kindByUser?: boolean
  /** Every kind it was given, latest last. */
  kindHistory?: KindChoice[]
  /** Absent = not sized yet, or from before there were sizes: planned as `standard`. */
  route?: ResearchRoute
  /** The person chose the size; the agent cannot change it. */
  routeByUser?: boolean
  routeHistory?: RouteChoice[]
  /** A large order: who plans it, in order (canvas-stages.ts), and why one was left out. */
  roles?: RoleId[]
  rolesReason?: string
  /** Every planning session so far, the current one last; absent = only the first. */
  stages?: PlanStage[]
  /** Who takes over once the current turn ends. */
  handoff?: { role: StageRole; note?: string }
  sendBacks?: number
  /** A large order's parts, in order; the first is what its own tasks do. */
  batches?: PlanBatch[]
  /** This plans one batch of that order. */
  parentId?: string
  batchKey?: string
  /** What it was started with; `agent`, `model` and `effort` are the current role's. */
  planner?: PlanningAgent
  /** Its instructions asked for scope.json; researches from before that are not held to it. */
  asksScope?: boolean
  scope?: PlanScope
  /** The gate let the plan through: confirmed once the reporting turn ends. */
  autoPass?: { reason: string }
  quotaWait?: QuotaWait
  /** Where its tasks go once the plan is through; absent = now. */
  schedule?: PlanSchedule
  /** Where its tasks run; the planning itself is always on this computer. */
  cloud?: CloudEnvironment
  /** The number an Agent Server order came with (factory-orders.ts). */
  origin?: string
  /** The project's HEAD the plan was written against. */
  planSha?: string
  status: ResearchStatus
  createdAt: number
  /** Claude's pinned conversation, which a follow-up resumes after `sessionClosed`. */
  sessionId: string
  /** Project files already dirty when the research began: not the agent's doing. */
  baseline: string[]
  /** What the last report was missing. */
  problems?: string[]
  waiting?: PlanWaiting
  /** When it was last given something to do: a turn that ended earlier is not the answer to it. */
  askedAt?: number
  /** What it is being told, until that has gone out: a host that ends in between tells it again. */
  telling?: string
  /** It stopped without reporting and was told so once; `firstReply` is what it had said. */
  reminded?: boolean
  firstReply?: string
  /** Times its session was brought back since the person last acted. */
  reopened?: number
  /** What planning cost, kept once its session is closed. */
  usage?: TokenUsage
  /** Files the person attached, by name in its `attachments/`. */
  attachments?: string[]
  reportedAt?: number
  /** The first turn end after the report: talking to it after that reopens the research. */
  settledAt?: number
  /** Reported before, then reopened by talking to it: checked again when a turn ends after this. */
  reopenedAt?: number
  proposals?: TaskProposal[]
  taskIds?: string[]
  confirmedAt?: number
  /** Confirmed, and its session ended to free it; 追問 starts it again. */
  sessionClosed?: boolean
}

export type PlanSchedule = 'now' | 'night'

export type WriteAccess = 'code' | 'tests' | 'none'
export const WRITE_LABELS: Record<WriteAccess, string> = { code: '可改程式碼', tests: '只改測試', none: '唯讀' }

/** What a node's first message may carry from earlier work. */
export type NodeRead = 'spec' | 'plan' | 'criteria' | 'reports' | 'diff'
export const NODE_READS: readonly NodeRead[] = ['spec', 'plan', 'criteria', 'reports', 'diff']
export const READ_LABELS: Record<NodeRead, string> = {
  spec: 'spec.md',
  plan: 'plan.md',
  criteria: '驗收條件',
  reports: '前面步驟的報告',
  diff: '這個任務的 diff',
}

/** Checked before the hand-off, on top of the write access and locks every node gets. */
export type NodeCheck = 'commit' | 'clean' | 'report' | 'pushed' | 'pr_open'
export const NODE_CHECKS: readonly NodeCheck[] = ['commit', 'clean', 'report', 'pushed', 'pr_open']
export const CHECK_LABELS: Record<NodeCheck, string> = {
  commit: '這個步驟至少有一個 commit',
  clean: 'worktree 沒有沒 commit 的變更',
  report: '交了報告',
  pushed: 'commit 都已 push',
  pr_open: 'branch 有開著的 PR',
}

export type NodeKind =
  | 'blank' | 'implement' | 'reproduce' | 'characterize' | 'verify'
  | 'review' | 'open_pr' | 'watch_pr' | 'retro' | 'confirm' | 'cloud' | 'finish'

/** Nodes VibeFlow runs itself or that wait for the person or the cloud: no agent session on this computer. */
export const SESSIONLESS: readonly NodeKind[] = ['confirm', 'cloud', 'finish']

export interface SendBack {
  /** Id of an earlier node. */
  to: string
  /** 1 to 5 rounds before the task stops for the person. */
  max: number
}

export interface LoopNode {
  id: string
  kind: NodeKind
  name: string
  /** Whose duty and method the step's session is given; absent = none, as in a flow someone changed before there were roles. */
  role?: RoleId
  agent: AgentCliId
  model?: string
  effort?: EffortLevel
  /** The node's basic limits, in a few lines. */
  prompt: string
  write: WriteAccess
  /** Files this node commits may not change in later nodes. */
  lock?: boolean
  reads: NodeRead[]
  /** Skills the node should use, by name. */
  skills?: string[]
  /** Claude `--allowedTools`; empty = the CLI's own default. */
  tools?: string[]
  /** What counts as a test for `write: 'tests'`. */
  testPatterns?: string[]
  checks: NodeCheck[]
  /** What the step holds to when its instructions leave room; at most MAX_PRINCIPLES. */
  principles?: string[]
  /** What the step hands over; a report without one of its sections is refused. */
  deliverable?: Deliverable
  /** Reports pass or fail. */
  judge?: boolean
  sendBack?: SendBack
}

export interface Deliverable {
  name: string
  /** Headings the report must have; one with nothing to say says 無. */
  sections: string[]
}

export const MAX_PRINCIPLES = 3

export interface LoopTemplate {
  id: string
  name: string
  /** Set on a built-in loop: which one, so it can be restored. */
  builtin?: BuiltinLoopId
  version: number
  /** A built-in loop someone changed. */
  modified?: boolean
  /** The shipped content it was made from (`BUILTIN_REVISION`); absent = 1. */
  builtinRevision?: number
  nodes: LoopNode[]
  /** Absent = always. */
  gate?: PlanGate
  /** When the planning agent should pick it; a loop of one's own without any is only picked by hand. */
  signals?: string
  updatedAt: number
}

export type CanvasTaskStatus = 'confirmed' | 'queued' | 'running' | 'waiting' | 'done'

export type WaitKind =
  | 'permission' | 'check_failed' | 'rounds_exhausted' | 'no_report' | 'question' | 'confirm'
  | 'deps_stopped' | 'launch_failed' | 'session_lost' | 'pr_watch_failed'
  | 'repeated_failure' | 'scope_exceeded' | 'adjust' | 'preflight' | 'pr_blocked' | 'cloud_quiet'

export interface CanvasWaiting {
  kind: WaitKind
  reason: string
  files?: string[]
  /** What the agent asks to run (permission), cut for a glance. */
  command?: string
  /** The open dialog's whole request; absent = a question or an unknown dialog, answered in the terminal only. */
  request?: PermissionRequest
  /** permission: the agent shows no sign of life, so there may be no dialog at all. */
  silent?: boolean
  /** The report that led here (rounds_exhausted, confirm). */
  report?: string
  /** The agent's last reply when its turn ended (question). */
  message?: string
  at: number
}

export type RunResult = 'pass' | 'fail' | 'done' | 'sent_back' | 'stopped' | 'skipped'

/** The session a task was handed to, as far as VibeFlow can know it. */
export interface CloudSession {
  agent: AgentCliId
  id: string
  url?: string
  /** In the description of its PR: how the PR is told from any other. */
  mark: string
  at: number
  /** When it was last told something, or the person chose to wait on. */
  toldAt?: number
  /** The spec version and the number of hints it was given: with others it is no longer the same work. */
  version: number
  hints: number
  /** Codex said its turn was over. */
  endedAt?: number
}

export interface NodeRun {
  seq: number
  nodeId: string
  nodeName: string
  startedAt: number
  endedAt?: number
  result?: RunResult
  verdict?: 'pass' | 'fail'
  /** Report the agent handed in, kept in the task's folder (runs/<seq>.md). */
  hasReport?: boolean
  /** The report an earlier node sent back with, given to this run's first message. */
  feedback?: string
  sessionId?: string
  startSha?: string
  reportedAt?: number
  usage?: TokenUsage
  transcripts?: string[]
  /** watch_pr: the PR event in hand, kept until it is handled so a retry can hand it over again. */
  prEvent?: string
  /** watch_pr: when that event was handed to the session. */
  prEventAt?: number
  /** watch_pr: how many PR events this session has been given. */
  prEvents?: number
  /** When it went on after a pause: a turn that ended earlier is not its answer. */
  resumedAt?: number
  /** Times it was sent back to finish what the hand-off check missed. */
  fixes?: number
  /** It stopped without reporting and was told so once; `firstReply` is what it had said. */
  reminded?: boolean
  firstReply?: string
  /** Times its session was brought back since the person last acted. */
  reopened?: number
  /** What it is being told, until that has gone out: a host that ends in between tells it again. */
  telling?: string
  /** Locked files an earlier session had changed, which this one was told to put back first. */
  restore?: string[]
  /** The spec it worked from; absent = 1. */
  specVersion?: number
  /** watch_pr: set while the session waits for the next PR event; it stays open and nothing is asked of it. */
  idleAt?: number
  /** cloud: absent while the session is being opened. */
  cloud?: CloudSession
}

export interface CanvasLock {
  nodeId: string
  sha: string
  files: string[]
}

/** How many files a list in the state names. Every page is sent the state, and a forgotten node_modules holds tens of thousands. */
export const FILES_KEPT = 500

/** A worktree at one moment: HEAD, and what each uncommitted file held (`contentIds`). */
export interface WorktreeMark {
  /** Absent = git could not say. */
  sha?: string
  files: Record<string, string>
}

export interface CanvasPlacement {
  templateId: string
  templateName: string
  version: number
  /** The template as it was when the task went in: later edits do not reach it. */
  nodes: LoopNode[]
  index: number
  placedAt: number
  /** Why it waits at the start node. */
  /** `night`: on the night list; `held`: 待開始, taken off it with work already on the branch. */
  queued?: 'deps' | 'slot' | 'quota' | 'night' | 'held'
  /** What the step was sent back with, until its session has it. */
  feedback?: string
  /** watch_pr: the PR event, or what the person wrote with the link, until its session has it. */
  prEvent?: string
  /** Rounds used per judging node. */
  rounds: Record<string, number>
  locks: CanvasLock[]
  /** HEAD at the last hand-off: locked files are judged on what changed since. */
  handoffSha?: string
  /**
   * Files that are not the step's doing for as long as they hold this: the person
   * changed them, or let them pass uncommitted at the last hand-off. An agent
   * that changes one after that makes it its own.
   */
  theirs?: Record<string, string>
  /** The worktree as the last agent left it, while none has the step in hand: what changes from here on is the person's. */
  left?: WorktreeMark
  /** Stopped at the cloud step: the session goes on over there, and 接著做 follows it again. */
  cloud?: CloudSession
}

export interface CanvasTask {
  id: string
  title: string
  researchId?: string
  /** Its share of the research's spec and plan, from the confirmed split. */
  note?: string
  /** Ids of the acceptance criteria it answers for; absent = every one in its spec. */
  criteria?: string[]
  projectPath: string
  projectName: string
  baseBranch?: string
  /** Ids of tasks that must finish first. */
  after: string[]
  suggestedLoop?: string
  /** The cloud environment that does the work up to the PR; absent = this computer. */
  cloud?: CloudEnvironment
  origin?: string
  /** Why this kind of work, in the planning agent's words. */
  kindReason?: string
  scope?: PlanScope
  approval?: PlanApproval
  kind?: ResearchKind
  /** Planned as a small change: a short spec and no plan, held to one file. */
  quick?: boolean
  adjustment?: CanvasAdjustment
  /** How many adjustments were started: names the next one's folder and session. */
  adjusted?: number
  adjustments?: AdjustmentRecord[]
  /** What the person added without changing the spec, when no session could take it. */
  hints?: string[]
  /** On the night list. */
  night?: TaskNight
  /** Review comments that came during a night shift, for when it is over. */
  heldPrEvents?: PrWatchEvent[]
  planSha?: string
  /** Planned files the base changed since the plan was written. */
  baseMoved?: string[]
  /** Files outside the scope the person accepted. */
  scopeAccepted?: string[]
  /** The current run stopped on a usage limit; it holds no slot and carries on by itself. */
  quotaWait?: QuotaWait
  /** How many times it stopped for the person. */
  stops?: number
  status: CanvasTaskStatus
  createdAt: number
  placement?: CanvasPlacement
  /** Where it stood when the person stopped it. */
  parked?: CanvasPlacement
  /** Files the person attached, by name in its `attachments/`. */
  attachments?: string[]
  branch?: string
  worktreePath?: string
  workspacePath?: string
  provisionedAt?: number
  dependencies?: WorktreeDependencies
  /** HEAD when the worktree was made: what the task's diff is taken against. */
  baseSha?: string
  /** A task that took over an existing PR keeps its branch. */
  adoptedBranch?: string
  /** `over`: what became of it. `left` = the task finished with it still open. Absent = open, or finished before this was kept. */
  pr?: { number: number; url: string; over?: 'merged' | 'closed' | 'left' }
  runs: NodeRun[]
  waiting?: CanvasWaiting
  launchError?: string
  doneAt?: number
  /** The taste scorer's progress on this task once it finished; `skipped` = nothing to score. Absent on tasks that finished before it was kept. */
  tasteScoring?: CanvasTasteScoring
  tasteCandidates?: number
}

/** One finished adjustment, kept as the task's history. */
export interface AdjustmentRecord {
  at: number
  texts: string[]
  effect: AdjustEffect
  /** The spec version it made. */
  version?: number
  changes?: string[]
  /** Who let it through. */
  by: 'user' | 'auto'
  reason?: string
  /** The task it opened instead. */
  madeId?: string
}

/** A change to the task being assessed; its step is paused meanwhile. */
export interface CanvasAdjustment {
  n: number
  texts: { text: string; at: number }[]
  status: 'assessing' | 'proposed' | 'failed'
  agent: AgentCliId
  model?: string
  effort?: EffortLevel
  sessionId: string
  startedAt: number
  askedAt?: number
  reportedAt?: number
  settledAt?: number
  effect?: AdjustEffect
  kind?: ResearchKind
  reason?: string
  plan?: AdjustPlan
  /** effect flow: the branch already holds work, so the flow cannot simply change. */
  hasWork?: boolean
  quotaWait?: QuotaWait
  /** Times its session was brought back since the person last acted. */
  reopened?: number
  paused: { status: CanvasTaskStatus; waiting?: CanvasWaiting }
}

export type CanvasTasteScoring = 'queued' | 'running' | 'done' | 'failed' | 'skipped'

export interface PlanningAgent {
  agent: AgentCliId
  model?: string
  effort?: EffortLevel
}

export interface CanvasSettings {
  /** How many tasks run at once; null = no limit. */
  maxRunning: number | null
  /** Who writes the plans; absent = Claude with its own defaults. */
  planning?: PlanningAgent
  /** Read through resolveNightSettings. */
  night?: NightSettings
  cloudEnvironments?: CloudEnvironment[]
  roles?: RolesSettings
}

export interface NightSettings {
  /** Start by itself every day. */
  auto: boolean
  autoSince?: number
  /** HH:MM, local time. */
  start: string
  end: string
  concurrency: number
  keepAwake: boolean
}

export interface TaskNight {
  at: number
  /** It joins the list once the step it is on hands off. */
  afterStep?: boolean
  preflight?: { ok: boolean; at: number; /** The spec version it was run for. */ version: number }
}

/** One night shift, the open one or the last. */
export interface CanvasShift {
  id: string
  by: 'auto' | 'user'
  startedAt: number
  endsAt: number
  endedAt?: number
  /** Tasks it started, in order. */
  started: string[]
  /** Tasks run again once after a restart ended their session. */
  reran: string[]
  titles: Record<string, string>
  /** Why each task left on the list did not begin. */
  notStarted?: Record<string, string>
  quota: { agent: AgentCliId; since: number; until?: number }[]
  /** Causes that may be the machine's rather than the task's. */
  failures: string[]
  /** Why it stopped starting tasks. */
  stopped?: string
  seen?: boolean
}

export interface CanvasState {
  version: number
  researches: Research[]
  tasks: CanvasTask[]
  templates: LoopTemplate[]
  settings: CanvasSettings
  shift?: CanvasShift
  nightOrder?: string[]
  /** The last night that passed without VibeFlow running. */
  nightMissed?: { start: number; seen?: boolean } | null
}

export const DEFAULT_MAX_RUNNING = 5

export const DEFAULT_TEST_PATTERNS = ['**/*.test.*', '**/*.spec.*', 'test/**', 'tests/**', '__tests__/**', 'e2e/**']

export const NODE_KIND_LABELS: Record<NodeKind, string> = {
  blank: '空白步驟',
  implement: '實作',
  reproduce: '重現',
  characterize: '補特徵測試',
  verify: '驗收',
  review: '審查',
  open_pr: '開 PR',
  watch_pr: '監看 PR review',
  retro: '復盤',
  confirm: '等我確認',
  cloud: '雲端執行',
  finish: '收工',
}

/** Node kinds offered in the editor's template row (收工 is always last and never added). */
export const NODE_TEMPLATE_KINDS: readonly Exclude<NodeKind, 'finish' | 'cloud'>[] = [
  'blank', 'implement', 'reproduce', 'characterize', 'verify', 'review', 'open_pr', 'watch_pr', 'retro', 'confirm',
]

type NodeDefaults = Omit<LoopNode, 'id' | 'agent' | 'name' | 'kind'>

const TEST_STEP: Pick<LoopNode, 'principles' | 'deliverable'> = {
  principles: ['測試對應規格描述的行為，不綁實作細節。', '遇到衝突就停下。'],
  deliverable: { name: '測試說明', sections: ['測了哪些行為', '執行指令與結果', '沒辦法測的部分'] },
}

const NODE_DEFAULTS: Record<NodeKind, NodeDefaults> = {
  blank: { prompt: '', write: 'code', reads: ['spec', 'plan'], checks: [] },
  implement: {
    prompt: '照 spec 與 plan 實作，跑專案的檢查，commit 你的改動。',
    write: 'code',
    reads: ['spec', 'plan', 'criteria', 'reports'],
    checks: ['commit', 'clean'],
    principles: ['規格是約束，計畫是建議。', '範圍外的發現只記錄。', '遇到衝突就停下，不繞過也不重試。'],
    deliverable: { name: '實作報告', sections: ['完成對照', '偏離計畫的地方', '沒做或沒驗證', '範圍外的發現'] },
  },
  reproduce: {
    prompt: '寫一個因為這個 bug 而失敗的測試，先跑一次確認它失敗，然後 commit。不要修 bug。',
    write: 'tests',
    lock: true,
    reads: ['spec', 'criteria'],
    testPatterns: DEFAULT_TEST_PATTERNS,
    checks: ['commit', 'clean', 'report'],
    ...TEST_STEP,
  },
  characterize: {
    prompt: '為要重構的範圍補特徵測試，記錄目前的輸出，先跑過再 commit。不要改產品程式碼。',
    write: 'tests',
    lock: true,
    reads: ['spec', 'plan'],
    testPatterns: DEFAULT_TEST_PATTERNS,
    checks: ['commit', 'clean'],
    ...TEST_STEP,
  },
  verify: {
    prompt: '跑專案的檢查，逐條對照驗收條件；有 UI 時在實際頁面驗收。不改程式碼，只寫報告。',
    write: 'none',
    reads: ['spec', 'criteria', 'diff'],
    checks: ['report'],
    principles: ['試著推翻，不只是確認；行為表也要逐列檢查。', '沒辦法驗證的不算通過。'],
    deliverable: { name: '驗收報告', sections: [] },
    judge: true,
  },
  review: {
    prompt: '以沒看過這段 code 的人審查這個任務的 diff：正確性、遺漏、副作用。不改程式碼，只寫報告。',
    write: 'none',
    reads: ['spec', 'diff'],
    checks: ['report'],
    principles: ['寫得出具體失敗情境才算不通過，偏好只列建議。'],
    deliverable: { name: '審查報告', sections: ['判定', '失敗情境與位置', '建議'] },
    judge: true,
  },
  open_pr: {
    prompt: 'push 這個 branch 並開 Draft PR，內文對應 spec 與驗收結果。不改程式碼。',
    write: 'none',
    reads: ['spec', 'reports'],
    checks: ['pushed', 'pr_open'],
    principles: ['沒驗證的部分要寫進 PR。'],
    deliverable: { name: 'Draft PR', sections: ['變更與原因', '驗證結果', '沒驗證與風險'] },
  },
  watch_pr: {
    prompt: '處理這個 PR 新的 review comment、CI 失敗或 base 衝突，commit 並 push 後回報。需要使用者確認的事（例如要發到 PR 上的回覆草稿），把問題和草稿完整寫在最後的回覆裡停下，不要先回報；使用者回答後照答覆處理完再回報。',
    write: 'code',
    reads: ['spec'],
    checks: ['clean', 'pushed'],
    principles: ['先查證留言再改。', '每則都要擬回覆。'],
    deliverable: { name: '處理紀錄', sections: ['每則狀況的處置與理由', '對應的 commit'] },
  },
  retro: {
    prompt: '讀這次各節點的歷程與報告，把值得以後照做的做法寫成品味候選（vibeflow taste add）。不改程式碼。',
    write: 'none',
    reads: ['reports'],
    checks: [],
    principles: ['沒有值得記的就不記。'],
    deliverable: { name: '品味候選', sections: [] },
  },
  confirm: { prompt: '', write: 'none', reads: ['reports'], checks: [] },
  cloud: { prompt: '', write: 'none', reads: [], checks: [] },
  finish: { prompt: '', write: 'none', reads: [], checks: [] },
}

export type BuiltinLoopId = 'feature' | 'bug' | 'refactor' | 'quick' | 'pr'
export const BUILTIN_LOOP_IDS: readonly BuiltinLoopId[] = ['feature', 'bug', 'refactor', 'quick', 'pr']
export const BUILTIN_LOOP_NAMES: Record<BuiltinLoopId, string> = {
  feature: '新功能',
  bug: 'Bug 修正',
  refactor: '重構',
  quick: '小改動',
  pr: 'PR 照護',
}

export function builtinTemplateId(id: BuiltinLoopId): string {
  return `builtin:${id}`
}

/** Which loop a research kind suggests; an investigation enters none. */
export const LOOP_FOR_KIND: Record<ResearchKind, string | null> = {
  feature: builtinTemplateId('feature'),
  bug: builtinTemplateId('bug'),
  refactor: builtinTemplateId('refactor'),
  investigation: null,
}

export function makeNode(kind: NodeKind, id: string, agent: AgentCliId = 'claude', overrides: Partial<LoopNode> = {}): LoopNode {
  const d = NODE_DEFAULTS[kind]
  return {
    id,
    kind,
    name: NODE_KIND_LABELS[kind],
    ...(ROLE_FOR_KIND[kind] ? { role: ROLE_FOR_KIND[kind] } : {}),
    agent,
    ...structuredClone(d),
    ...overrides,
  }
}

function chain(prefix: string, specs: Array<[NodeKind, Partial<LoopNode>?]>): LoopNode[] {
  return specs.map(([kind, o], i) => makeNode(kind, `${prefix}-${i + 1}`, 'claude', o ?? {}))
}

/** The nodes VibeFlow ships for a built-in loop. */
export function builtinNodes(id: BuiltinLoopId): LoopNode[] {
  switch (id) {
    case 'feature':
      return chain('f', [
        ['implement'],
        ['verify', { sendBack: { to: 'f-1', max: 3 } }],
        ['review', { sendBack: { to: 'f-1', max: 2 } }],
        ['open_pr'],
        ['watch_pr'],
        ['retro'],
        ['finish'],
      ])
    case 'bug':
      return chain('b', [
        ['reproduce'],
        ['implement', { name: '修正', prompt: '修正 bug，讓重現的測試通過。不能改重現節點留下的測試。commit 你的改動。' }],
        ['verify', {
          sendBack: { to: 'b-2', max: 3 },
          prompt: '確認重現的測試通過、專案的檢查通過，並搜尋同一個根因的其他觸發點。不改程式碼，只寫報告。',
        }],
        ['review', { sendBack: { to: 'b-2', max: 2 } }],
        ['open_pr'],
        ['watch_pr'],
        ['retro'],
        ['finish'],
      ])
    case 'refactor':
      return chain('r', [
        ['characterize'],
        ['implement', { name: '重構', prompt: '照 plan 重構，所有既有行為不變。途中發現的 bug 記進報告，不在這裡修。commit 你的改動。', checks: ['commit', 'clean'] }],
        ['verify', {
          sendBack: { to: 'r-2', max: 3 },
          prompt: '確認所有測試通過；有 UI 時比對改動前後的畫面。不改程式碼，只寫報告。',
        }],
        ['review', { sendBack: { to: 'r-2', max: 2 } }],
        ['open_pr'],
        ['watch_pr'],
        ['finish'],
      ])
    case 'quick':
      return chain('q', [
        ['implement', { prompt: '照規格做這個小改動，並補上或更新對應的測試。需要改到規格以外的行為，或不只一個非測試檔案時，停下來說明，不要自己擴大範圍。commit 你的改動。' }],
        ['verify', { sendBack: { to: 'q-1', max: 2 } }],
        ['open_pr'],
        ['watch_pr'],
        ['finish'],
      ])
    case 'pr':
      return chain('p', [['watch_pr'], ['finish']])
  }
}

export const MAX_SIGNALS = 500

export const BUILTIN_SIGNALS: Record<BuiltinLoopId, string> = {
  feature: '要新增或改變使用者看得到的行為。',
  bug: '現在的行為和應有的行為有落差。',
  refactor: '要改結構，外部行為不變。',
  quick: '一處行為、照專案現有做法就能完成，不動對外介面、留存資料與相依套件。',
  pr: '貼上的是自己開的 PR 連結。',
}

export const signalsOf = (t: Pick<LoopTemplate, 'builtin' | 'signals'>): string => t.signals ?? (t.builtin ? BUILTIN_SIGNALS[t.builtin] : '')

/** Raise it whenever `builtinNodes` changes: loops nobody edited then take the new content. */
export const BUILTIN_REVISION = 3

/** Built-in loops missing from a file come back, and unedited ones follow what this version ships; null = nothing to do. */
export function refreshBuiltins(templates: readonly LoopTemplate[], now: number, revision = BUILTIN_REVISION): LoopTemplate[] | null {
  const missing = BUILTIN_LOOP_IDS.filter((id) => !templates.some((t) => t.id === builtinTemplateId(id)))
  const old = (t: LoopTemplate) => Boolean(t.builtin) && !t.modified && (t.builtinRevision ?? 1) < revision
  if (!missing.length && !templates.some(old)) return null
  return [
    ...missing.map((id) => builtinTemplate(id, now)),
    ...templates.map((t) => (old(t) ? { ...t, nodes: builtinNodes(t.builtin as BuiltinLoopId), version: t.version + 1, builtinRevision: revision, updatedAt: now } : t)),
  ]
}

export function builtinTemplate(id: BuiltinLoopId, now: number): LoopTemplate {
  return { id: builtinTemplateId(id), name: BUILTIN_LOOP_NAMES[id], builtin: id, version: 1, builtinRevision: BUILTIN_REVISION, nodes: builtinNodes(id), updatedAt: now }
}

export function defaultCanvasState(now: number): CanvasState {
  return {
    version: CANVAS_STATE_VERSION,
    researches: [],
    tasks: [],
    templates: BUILTIN_LOOP_IDS.map((id) => builtinTemplate(id, now)),
    settings: { maxRunning: DEFAULT_MAX_RUNNING },
  }
}

/** A fresh template: just 執行 and 收工. */
export function newTemplateNodes(prefix: string): LoopNode[] {
  return [
    makeNode('implement', `${prefix}-1`, 'claude', { name: '執行' }),
    makeNode('finish', `${prefix}-2`),
  ]
}

export interface TemplateProblems {
  /** Saving is refused. */
  errors: string[]
  /** Shown, but the template still saves. */
  warnings: string[]
}

/** The checks run before a template is saved (spec: 樣板設定不合理). */
export function validateTemplate(nodes: readonly LoopNode[]): TemplateProblems {
  const errors: string[] = []
  const warnings: string[] = []
  if (!nodes.length || nodes[nodes.length - 1].kind !== 'finish') errors.push('最後一個步驟必須是「收工」')
  if (nodes.filter((n) => n.kind === 'finish').length > 1) errors.push('只能有一個「收工」步驟')
  const ids = new Set<string>()
  nodes.forEach((node, i) => {
    if (ids.has(node.id)) errors.push(`步驟 id 重複：${node.id}`)
    ids.add(node.id)
    if (!node.name.trim()) errors.push(`第 ${i + 1} 個步驟沒有名稱`)
    if (!SESSIONLESS.includes(node.kind) && !node.agent) errors.push(`「${node.name}」沒有設定 CLI`)
    if (node.sendBack) {
      const target = nodes.findIndex((n) => n.id === node.sendBack!.to)
      if (!node.judge) errors.push(`「${node.name}」不會下判定，不能設退回規則`)
      else if (target === -1 || target >= i) errors.push(`「${node.name}」的退回目標必須在它前面`)
      if (!Number.isInteger(node.sendBack.max) || node.sendBack.max < 1 || node.sendBack.max > 5) {
        errors.push(`「${node.name}」的退回次數要在 1 到 5 之間`)
      }
    }
  })
  const writers = nodes.filter((n) => n.write === 'code' && !SESSIONLESS.includes(n.kind))
  for (const node of nodes.filter((n) => n.judge && n.write === 'code')) {
    if (writers.some((w) => w !== node)) warnings.push(`「${node.name}」會下判定又能改程式碼，就失去獨立檢查`)
  }
  return { errors, warnings }
}

/** The node the task stands at, or null when it is not in a loop. */
export function currentNode(task: Pick<CanvasTask, 'placement'>): LoopNode | null {
  const p = task.placement
  return p ? p.nodes[p.index] ?? null : null
}

/** The steps of a task that runs in the cloud: one session does everything up to the PR, and what the flow has after that stays here. */
export function cloudNodes(nodes: readonly LoopNode[], cloud: CloudEnvironment): LoopNode[] {
  const opens = nodes.map((n) => n.kind).lastIndexOf('open_pr')
  const rest = opens === -1 ? nodes.findIndex((n) => n.kind === 'watch_pr' || n.kind === 'finish') : opens + 1
  const kept = structuredClone(rest === -1 ? [] : nodes.slice(rest))
  return [
    makeNode('cloud', 'cloud', cloud.agent),
    // Nothing before the PR is left to go back to.
    ...kept.map((n) => (n.sendBack && !kept.some((k) => k.id === n.sendBack!.to) ? { ...n, sendBack: undefined } : n)),
  ]
}

/** The task's work is done elsewhere: it takes none of this computer's places. */
export const inCloud = (task: Pick<CanvasTask, 'placement'>): boolean => currentNode(task)?.kind === 'cloud'

export function currentRun(task: Pick<CanvasTask, 'runs'>): NodeRun | undefined {
  const last = task.runs[task.runs.length - 1]
  return last && !last.endedAt ? last : undefined
}

/** Why no PR can come of a project; the way on is then to finish without one. */
export const NO_REMOTE = '這個專案沒有 GitHub remote，開不了 PR'

/** Its session can come back as the same conversation: Codex has none to return to. */
export function canGoOn(task: Pick<CanvasTask, 'placement' | 'runs'>): boolean {
  return currentNode(task)?.agent === 'claude' && Boolean(currentRun(task)?.sessionId)
}

/** Longest tail of a reply that is read for a question: agents put it last. */
const QUESTION_TAIL = 600
const ASKS = /[?？]|請(你|您|先)?(確認|選|決定|回覆|回答|告訴|提供|說明)|等(你|您|使用者)|需要(你|您|使用者)|要不要|是否要|\b(let me know|please (confirm|choose|advise|provide)|should i|do you want|would you like|waiting for (you|your))\b/i

/** Whether a reply ends by asking the person something, rather than saying the work is over. */
export function asksPerson(reply: string): boolean {
  return ASKS.test(reply.trim().slice(-QUESTION_TAIL))
}

/** A question in so many words: 「請確認」 under finished work only says that it is finished. */
export function endsOnQuestion(reply: string): boolean {
  return /[?？]/.test(reply.trim().slice(-200))
}

/** At watch_pr with nothing to handle. */
export function idleWatch(task: Pick<CanvasTask, 'placement' | 'provisionedAt' | 'runs'>): boolean {
  if (!task.provisionedAt || currentNode(task)?.kind !== 'watch_pr') return false
  const run = currentRun(task)
  return !run || Boolean(run.idleAt)
}

/** A task counts against the running limit only while it can make progress: not while it waits for the person, a usage limit or the PR. */
export function holdsSlot(task: Pick<CanvasTask, 'status' | 'placement' | 'provisionedAt' | 'runs' | 'quotaWait' | 'adjustment'>): boolean {
  if (task.adjustment) return task.adjustment.status === 'assessing' && !task.adjustment.quotaWait && Boolean(task.placement) && !task.placement!.queued
  return Boolean(task.placement) && !task.placement!.queued && task.status === 'running' && !task.quotaWait && !idleWatch(task) && !inCloud(task)
}

export type JudgeOutcome =
  | { kind: 'next'; index: number }
  | { kind: 'send_back'; index: number; round: number }
  | { kind: 'exhausted'; to: number }

/** Where a node's verdict sends the task: the next node, back to an earlier one, or to the person. */
export function judgeOutcome(placement: Pick<CanvasPlacement, 'nodes' | 'index' | 'rounds'>, verdict: 'pass' | 'fail' | undefined): JudgeOutcome {
  const node = placement.nodes[placement.index]
  if (verdict !== 'fail' || !node?.sendBack) return { kind: 'next', index: placement.index + 1 }
  const to = placement.nodes.findIndex((n) => n.id === node.sendBack!.to)
  const used = placement.rounds[node.id] ?? 0
  if (to === -1 || to >= placement.index) return { kind: 'exhausted', to: Math.max(0, to) }
  if (used >= node.sendBack.max) return { kind: 'exhausted', to }
  return { kind: 'send_back', index: to, round: used + 1 }
}

/** Criteria that failed in both of a node's last two reports: another round would only repeat them. */
export function repeatedFailure(previous: readonly string[], now: readonly string[]): string[] {
  return now.filter((id) => id !== OTHER_RESULT && previous.includes(id))
}

/**
 * A later node changed a locked file: the judging node whose send-back rule
 * points at this node takes one round, and the node runs again; without such
 * a rule (or rounds) the task stops for the person.
 */
export function lockOutcome(placement: Pick<CanvasPlacement, 'nodes' | 'index' | 'rounds'>): { kind: 'retry'; ruleNode: string; round: number } | { kind: 'stop' } {
  const here = placement.nodes[placement.index]
  const rule = placement.nodes.find((n, i) => i > placement.index && n.sendBack?.to === here?.id)
  if (!here || !rule?.sendBack) return { kind: 'stop' }
  const used = placement.rounds[rule.id] ?? 0
  return used < rule.sendBack.max ? { kind: 'retry', ruleNode: rule.id, round: used + 1 } : { kind: 'stop' }
}

/** Glob match for the `tests` write access: `**` spans folders, `*` stays inside one. */
export function matchesPattern(file: string, pattern: string): boolean {
  const norm = file.replace(/\\/g, '/')
  let re = ''
  for (let i = 0; i < pattern.length; i += 1) {
    const c = pattern[i]
    if (c === '*' && pattern[i + 1] === '*') {
      re += pattern[i + 2] === '/' ? '(?:.*/)?' : '.*'
      i += pattern[i + 2] === '/' ? 2 : 1
    } else if (c === '*') re += '[^/]*'
    else if (c === '?') re += '[^/]'
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  if (new RegExp(`^${re}$`).test(norm)) return true
  // A pattern without a folder (`*.test.*`) matches at any depth, like .gitignore.
  return !pattern.includes('/') && new RegExp(`^${re}$`).test(norm.split('/').pop() ?? norm)
}

/** Files a node changed that its write access does not allow. */
export function writeViolations(node: Pick<LoopNode, 'write' | 'testPatterns'>, changed: readonly string[]): string[] {
  if (node.write === 'code') return []
  if (node.write === 'none') return [...changed]
  const patterns = node.testPatterns?.length ? node.testPatterns : DEFAULT_TEST_PATTERNS
  return changed.filter((f) => !patterns.some((p) => matchesPattern(f, p)))
}

/** Keys more than one task has: what waits on such a key could mean either. */
export function repeatedKeys(items: readonly { key: string }[]): string[] {
  const keys = items.map((i) => i.key)
  return [...new Set(keys.filter((key, i) => keys.indexOf(key) !== i))]
}

/** Tasks that wait on each other in a ring, with whatever waits on those: none of them could ever start. */
export function waitingRing(items: readonly { key: string; after: readonly string[] }[]): string[] {
  const left = new Map(items.map((i) => [i.key, i.after]))
  for (;;) {
    const free = [...left].filter(([, after]) => !after.some((key) => left.has(key))).map(([key]) => key)
    if (!free.length) return [...left.keys()]
    for (const key of free) left.delete(key)
  }
}

/** Unfinished tasks a task still waits on; a task that is gone does not hold it. */
export function pendingDeps(task: Pick<CanvasTask, 'after'>, tasks: readonly CanvasTask[]): CanvasTask[] {
  return task.after.flatMap((id) => tasks.find((t) => t.id === id) ?? []).filter((t) => t.status !== 'done')
}

/** A dependency that was stopped (back to planning) or deleted while this task waited on it. */
export function stoppedDeps(task: Pick<CanvasTask, 'after'>, tasks: readonly CanvasTask[]): string[] {
  return task.after.filter((id) => {
    const dep = tasks.find((t) => t.id === id)
    return !dep || (dep.status === 'confirmed' && !dep.placement)
  })
}

/** CLIs a usage limit has stopped. */
export function limitedAgents(state: Pick<CanvasState, 'tasks' | 'researches'>): Set<AgentCliId> {
  return new Set([...state.tasks, ...state.researches, ...state.tasks.flatMap((t) => t.adjustment ?? [])].flatMap((x) => (x.quotaWait ? [x.quotaWait.agent] : [])))
}

/** Tasks to start now, in the order they were placed, within the running limit. */
export function startable(state: Pick<CanvasState, 'tasks' | 'settings' | 'researches'>, night: { ids: string[]; free: number } = { ids: [], free: 0 }): { start: string[]; slot: string[]; deps: string[]; quota: string[] } {
  const queued = state.tasks
    .filter((t) => t.status === 'queued' && t.placement && !t.adjustment && !t.night && t.placement.queued !== 'held')
    .sort((a, b) => a.placement!.placedAt - b.placement!.placedAt)
    .concat(night.ids.flatMap((id) => state.tasks.find((t) => t.id === id) ?? []))
  let nightFree = night.free
  let running = state.tasks.filter(holdsSlot).length
  const limit = state.settings.maxRunning
  const limited = limitedAgents(state)
  const out = { start: [] as string[], slot: [] as string[], deps: [] as string[], quota: [] as string[] }
  for (const task of queued) {
    if (pendingDeps(task, state.tasks).length) {
      out.deps.push(task.id)
      continue
    }
    const node = currentNode(task)
    if (node && !SESSIONLESS.includes(node.kind) && limited.has(node.agent)) {
      out.quota.push(task.id)
      continue
    }
    if (node?.kind === 'cloud') {
      out.start.push(task.id)
      continue
    }
    if ((limit !== null && running >= limit) || (task.night && nightFree <= 0)) {
      out.slot.push(task.id)
      continue
    }
    if (task.night) nightFree -= 1
    running += 1
    out.start.push(task.id)
  }
  return out
}

const KEY_PREFIX = 'canvas_'

/** The first planning session has the plan's own key, each later role's one of its own. */
export function researchSessionKey({ id, stages }: Pick<Research, 'id' | 'stages'>): string {
  const n = stages?.at(-1)?.n ?? 1
  return `${KEY_PREFIX}r_${id}${n > 1 ? `_${n}` : ''}`
}

export function nodeSessionKey(taskId: string, seq: number): string {
  return `${KEY_PREFIX}n_${taskId}_${seq}`
}

export function adjustSessionKey(taskId: string, n: number): string {
  return `${KEY_PREFIX}a_${taskId}_${n}`
}

export function isCanvasKey(key: string): boolean {
  return /^canvas_(r_[A-Za-z0-9-]+(_\d+)?|[na]_[A-Za-z0-9-]+_\d+)$/.test(key)
}

export function parseCanvasKey(key: string): { kind: 'research'; id: string; n: number } | { kind: 'node'; taskId: string; seq: number } | { kind: 'adjust'; taskId: string; n: number } | null {
  if (!isCanvasKey(key)) return null
  const research = /^canvas_r_([^_]+)(?:_(\d+))?$/.exec(key)
  if (research) return { kind: 'research', id: research[1], n: Number(research[2] ?? 1) }
  const adjust = /^canvas_a_(.+)_(\d+)$/.exec(key)
  if (adjust) return { kind: 'adjust', taskId: adjust[1], n: Number(adjust[2]) }
  const node = /^canvas_n_(.+)_(\d+)$/.exec(key)!
  return { kind: 'node', taskId: node[1], seq: Number(node[2]) }
}

/** The task as a template id: `builtin:<id>` for the built-ins. */
export function templateById(state: Pick<CanvasState, 'templates'>, id: string): LoopTemplate | undefined {
  return state.templates.find((t) => t.id === id)
}

/** Pull a task list out of the research's tasks.json; null with the reason when it does not parse. */
export function parseProposals(text: string): { proposals: TaskProposal[] } | { error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { error: `tasks.json 不是合法的 JSON：${(err as Error).message}` }
  }
  const list = Array.isArray(raw) ? raw : (raw as { tasks?: unknown })?.tasks
  if (!Array.isArray(list)) return { error: 'tasks.json 要是 { "tasks": [...] }' }
  const proposals: TaskProposal[] = []
  list.forEach((item, i) => {
    if (!item || typeof item !== 'object') return
    const o = item as Record<string, unknown>
    const title = typeof o.title === 'string' ? o.title.trim() : ''
    if (!title) return
    const key = typeof o.key === 'string' && o.key.trim() ? o.key.trim() : `t${i + 1}`
    const after = Array.isArray(o.after) ? o.after.filter((a): a is string => typeof a === 'string') : []
    const loopRaw = typeof o.loop === 'string' ? o.loop.trim() : ''
    const criteria = Array.isArray(o.criteria) ? criterionIds(o.criteria.filter((c): c is string => typeof c === 'string')) : []
    const loop = (BUILTIN_LOOP_IDS as readonly string[]).includes(loopRaw) ? builtinTemplateId(loopRaw as BuiltinLoopId) : loopRaw || undefined
    proposals.push({
      key,
      title,
      after,
      ...(typeof o.base === 'string' && o.base.trim() ? { baseBranch: o.base.trim() } : {}),
      ...(loop ? { loop } : {}),
      ...(typeof o.note === 'string' && o.note.trim() ? { note: o.note.trim() } : {}),
      ...(criteria.length ? { criteria } : {}),
    })
  })
  const keys = new Set(proposals.map((p) => p.key))
  for (const p of proposals) p.after = p.after.filter((a) => keys.has(a) && a !== p.key)
  if (!proposals.length) return { error: 'tasks.json 沒有任何任務（每個任務至少要有 title）' }
  return { proposals }
}

/** The research's scope.json. Unanswered fields stay absent: `scopeSize` treats them as unknown. */
export function parseScope(text: string): { scope: PlanScope } | { error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { error: `scope.json 不是合法的 JSON：${(err as Error).message}` }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'scope.json 要是一個物件' }
  const o = raw as Record<string, unknown>
  const answer = (key: 'contract' | 'data' | 'deps' | 'reversible') => (typeof o[key] === 'boolean' ? { [key]: o[key] } : {})
  const files = Array.isArray(o.files) && o.files.every((f) => typeof f === 'string')
    ? [...new Set((o.files as string[]).map((f) => f.trim().replace(/^\.\//, '')).filter(Boolean))].slice(0, 200)
    : undefined
  const questions: ScopeQuestion[] = []
  if (o.questions !== undefined && !Array.isArray(o.questions)) return { error: 'scope.json 的 questions 要是陣列' }
  for (const item of (o.questions as unknown[] | undefined) ?? []) {
    const q = (item ?? {}) as Record<string, unknown>
    const question = typeof q.question === 'string' ? q.question.trim() : ''
    const suggestion = typeof q.suggestion === 'string' ? q.suggestion.trim() : ''
    if (!question || !suggestion) return { error: 'scope.json 的每個 questions 都要有 question 和 suggestion' }
    questions.push({ question: question.slice(0, 1000), suggestion: suggestion.slice(0, 1000) })
  }
  if (!Array.isArray(o.checks)) return { error: 'scope.json 要有 checks（執行前檢查的指令），沒有就寫 []' }
  const checks = o.checks.filter((c): c is string => typeof c === 'string' && Boolean(c.trim())).map((c) => c.trim().slice(0, 500)).slice(0, 10)
  return { scope: { ...(checks.length ? { checks } : {}), ...(files ? { files } : {}), ...answer('contract'), ...answer('data'), ...answer('deps'), ...answer('reversible'), questions } }
}

export function isTestFile(file: string): boolean {
  return DEFAULT_TEST_PATTERNS.some((p) => matchesPattern(file, p))
}

export function scopeSize(scope: PlanScope | undefined, taskCount: number): ScopeSize {
  if (taskCount >= 3 || scope?.data === true || scope?.reversible === false) return 'large'
  const oneFile = Boolean(scope?.files?.length) && scope!.files!.filter((f) => !isTestFile(f)).length <= 1
  const small = taskCount === 1 && oneFile && scope?.contract === false && scope.data === false && scope.deps === false && scope.reversible === true
  return small ? 'small' : 'medium'
}

/** Why a plan may go on without the person; null = ask. One plan can feed several loops, so every gate has to agree. */
export function gatePass(gates: readonly (PlanGate | undefined)[], size: ScopeSize, scope: PlanScope | undefined): { reason: string } | null {
  if (!gates.length || !scope) return null
  if (gates.every((g) => g === 'auto')) return { reason: '關卡設定為「全自動」' }
  if (gates.every((g) => g === 'auto' || g === 'small') && size === 'small' && !scope.questions.length) {
    return { reason: '範圍是「小」，而且沒有待確認事項' }
  }
  return null
}

// Only from where a path begins: tried from every letter, one long unbroken word takes minutes.
const FILE_LINE = /(?<![\w./-])[\w./-]+\.[A-Za-z0-9]+:\d+/

export function section(text: string, heading: RegExp): string | null {
  const lines = text.split('\n')
  const start = lines.findIndex((l) => /^#{1,6}\s/.test(l) && heading.test(l))
  if (start === -1) return null
  const level = /^(#+)/.exec(lines[start])![1].length
  const body: string[] = []
  for (const line of lines.slice(start + 1)) {
    const m = /^(#+)\s/.exec(line)
    if (m && m[1].length <= level) break
    body.push(line)
  }
  return body.join('\n').trim()
}

/** `ac-01` and `AC-1` are the same criterion; anything else is kept as written, so it can be reported as unknown. */
function criterionIds(raw: readonly string[]): string[] {
  const ids = raw.map((c) => c.trim()).filter(Boolean).map((c) => {
    const m = /^AC-(\d+)$/i.exec(c)
    return m ? `AC-${Number(m[1])}` : c
  })
  return [...new Set(ids)]
}

/** A line that defines a criterion: it starts with the id, after a list, checkbox, heading or table mark. */
const CRITERION_LINE = /^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|\|\s*)?(?:\[[ xX]\]\s+)?[*_`]*AC-(\d+)(?!\w)/i

/** Every criterion id the spec defines, in order and with repeats: the 驗收條件 section, or the whole spec without one. */
function definedCriteria(spec: string): string[] {
  const body = section(spec, /驗收條件/) ?? spec
  return body.split('\n').flatMap((line) => {
    const m = CRITERION_LINE.exec(line)
    return m ? [`AC-${Number(m[1])}`] : []
  })
}

/** The ids of a spec's acceptance criteria; empty for a spec written before ids were required. */
export function criteriaIds(spec: string | null): string[] {
  return spec ? [...new Set(definedCriteria(spec))] : []
}

/** Criteria no task answers for; a task without its own list answers for all of them. */
export function unassignedCriteria(ids: readonly string[], tasks: readonly Pick<TaskProposal, 'criteria'>[]): string[] {
  if (tasks.some((t) => !t.criteria?.length)) return []
  return ids.filter((id) => !tasks.some((t) => t.criteria!.includes(id)))
}

export function criteriaProblems(spec: string): string[] {
  const defined = definedCriteria(spec)
  if (!defined.length) return ['spec.md 的驗收條件沒有編號（每條一行，寫成「- AC-1：…」）']
  const repeated = [...new Set(defined.filter((id, i) => defined.indexOf(id) !== i))]
  return section(spec, /驗收條件/) && repeated.length ? [`spec.md 的驗收條件編號重複：${repeated.join('、')}`] : []
}

function assignmentProblems(ids: readonly string[], tasks: readonly TaskProposal[]): string[] {
  if (!ids.length) return []
  const out: string[] = []
  for (const t of tasks) {
    const unknown = (t.criteria ?? []).filter((c) => !ids.includes(c))
    if (unknown.length) out.push(`tasks.json 的「${t.title}」列了 spec.md 沒有的驗收條件：${unknown.join('、')}`)
    if (tasks.length > 1 && !t.criteria?.length) out.push(`tasks.json 的「${t.title}」缺少 criteria（這張負責的驗收條件編號，例如 ["AC-1"]）`)
  }
  const missing = unassignedCriteria(ids, tasks)
  if (missing.length) out.push(`tasks.json 沒有任務負責：${missing.join('、')}`)
  return out
}

/** What a 驗收 node has to answer one by one. */
export interface CriteriaContract {
  ids: string[]
  /** The task was split without saying which criteria are its own: the node may answer n/a. */
  allowNa: boolean
}

/** The criteria a node must report on; undefined when it is not a judging 驗收 node that reads them, or the spec has no ids. */
export function criteriaContract(node: LoopNode, spec: string | null, own: readonly string[] | undefined, split: boolean): CriteriaContract | undefined {
  if (node.kind !== 'verify' || !node.judge || !node.reads.includes('criteria')) return undefined
  const all = criteriaIds(spec)
  const mine = all.filter((id) => own?.includes(id))
  const ids = mine.length ? mine : all
  return ids.length ? { ids, allowNa: split && !mine.length } : undefined
}

/** The report line for anything that fails outside the criteria. */
export const OTHER_RESULT = '其他'

export interface CriterionResult {
  id: string
  result: 'pass' | 'fail' | 'n/a'
  evidence: string
}

const RESULT_LINE = /^\s*(?:[-*+]\s+)?[*_`]*(?:AC-(\d+)|其他)[*_`]*\s*[:：]\s*[*_`]*(pass|fail|n\/a)(?![\w/])[*_`]*\s*(?:[｜|—–-]+\s*)?(.*)$/i

/** The `AC-1: pass｜<evidence>` lines of a report. */
export function parseCriteriaReport(text: string): CriterionResult[] {
  return text.split(/\r?\n/).flatMap((line) => {
    const m = RESULT_LINE.exec(line)
    if (!m) return []
    return [{ id: m[1] ? `AC-${Number(m[1])}` : OTHER_RESULT, result: m[2].toLowerCase() as CriterionResult['result'], evidence: m[3].trim() }]
  })
}

/** What a 驗收 report lacks against its contract; empty = every criterion is answered and the verdict agrees. */
export function criteriaReportProblems(contract: CriteriaContract, verdict: 'pass' | 'fail', text: string): string[] {
  const results = parseCriteriaReport(text).filter((r) => r.id === OTHER_RESULT || contract.ids.includes(r.id))
  const out: string[] = []
  const missing = contract.ids.filter((id) => !results.some((r) => r.id === id))
  if (missing.length) out.push(`沒有回報 ${missing.join('、')}`)
  const repeated = contract.ids.filter((id) => results.filter((r) => r.id === id).length > 1)
  if (repeated.length) out.push(`${repeated.join('、')} 回報了不只一次`)
  const bare = results.filter((r) => !r.evidence).map((r) => r.id)
  if (bare.length) out.push(`${[...new Set(bare)].join('、')} 沒有附證據`)
  const na = results.filter((r) => r.result === 'n/a')
  if (na.length && !contract.allowNa) out.push(`${na.map((r) => r.id).join('、')} 不能回報 n/a，這張任務要負責`)
  else if (na.length && !missing.length && contract.ids.every((id) => na.some((r) => r.id === id))) out.push('不能每一條都回報 n/a')
  const failed = results.filter((r) => r.result === 'fail').map((r) => r.id)
  if (verdict === 'pass' && failed.length) out.push(`${failed.join('、')} 是 fail，不能判定 pass`)
  if (verdict === 'fail' && !failed.length) out.push(`判定 fail，但沒有任何一條是 fail；驗收條件以外的問題寫成「${OTHER_RESULT}: fail｜<原因>」`)
  return out
}

/** Which of its required sections a report lacks, or left empty. */
export function deliverableProblems(deliverable: Deliverable | undefined, text: string): string[] {
  return (deliverable?.sections ?? []).flatMap((name) => {
    const body = section(text, new RegExp(`^#+\\s+${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*[：:]?\\s*$`))
    return body === null ? [`缺少「${name}」`] : body ? [] : [`「${name}」沒有內容，沒有就寫「無」`]
  })
}

export interface ResearchFiles {
  spec: string | null
  plan: string | null
  tasks: string | null
  conclusion: string | null
  /** Absent = its instructions never asked for one. */
  scope?: string | null
}

export const QUICK_SECTIONS = ['要改什麼', '不能改變的行為', '怎麼驗證'] as const
export const QUICK_CRITERIA_MAX = 5

function scopeProblem(scope: string | null): string | null {
  if (scope === null) return '缺少 scope.json（這次改動的範圍）'
  const parsed = parseScope(scope)
  return 'error' in parsed ? parsed.error : null
}

/** What a small change still lacks; `too_big` = its scope says it is none. */
export function quickProblems(files: Pick<ResearchFiles, 'spec' | 'scope'>): { problems: string[]; tooBig: boolean } {
  const { spec, scope = null } = files
  const problems: string[] = []
  if (spec === null) problems.push('缺少 spec.md')
  else {
    problems.push(...criteriaProblems(spec))
    const count = criteriaIds(spec).length
    if (count > QUICK_CRITERIA_MAX) problems.push(`小改動的驗收條件最多 ${QUICK_CRITERIA_MAX} 條，現在有 ${count} 條`)
    for (const name of QUICK_SECTIONS) if (!section(spec, new RegExp(name))) problems.push(`spec.md 缺少「${name}」段落${name === '不能改變的行為' ? '，沒有就寫「無」' : ''}`)
  }
  const wrong = scopeProblem(scope)
  if (wrong) return { problems: [...problems, wrong], tooBig: false }
  const parsed = parseScope(scope!) as { scope: PlanScope }
  return { problems, tooBig: scopeSize(parsed.scope, 1) !== 'small' }
}

/** What a spec of this kind has to say, besides its acceptance criteria. */
export function specProblems(kind: ResearchKind | undefined, spec: string, plan: string | null = null, asksKeeps = true): string[] {
  const out: string[] = []
  if (kind === 'feature') {
    if (!/\|.*\|/.test(spec)) out.push('spec.md 缺少行為表')
    if (!/不包含/.test(spec) || !/包含/.test(spec.replace(/不包含/g, ''))) out.push('spec.md 缺少「包含／不包含」範圍')
  }
  if (kind === 'bug') {
    if (!section(spec, /重現/)) out.push('spec.md 缺少重現步驟')
    if (!/實際/.test(spec) || !/預期/.test(spec)) out.push('spec.md 缺少實際行為與預期行為')
    const cause = section(spec, /根因/)
    if (!cause) out.push('spec.md 缺少根因')
    else if (!FILE_LINE.test(cause)) out.push('根因要附上 `檔案:行號` 與觸發條件')
  }
  if (kind === 'refactor') {
    if (!/既有行為不變/.test(spec)) out.push('spec.md 要寫明「所有既有行為不變」')
    if (!/覆蓋/.test(spec + (plan ?? ''))) out.push('缺少受影響範圍的測試覆蓋盤點')
  } else if (asksKeeps && !section(spec, /不能改變的行為/)) out.push('spec.md 缺少「不能改變的行為」段落，沒有就寫「無」')
  return out
}

/** What the research's outputs still lack for its kind; empty = ready to confirm. `own`: the criteria its tasks have to cover, when that is not all of them. */
export function researchProblems(kind: ResearchKind | undefined, files: ResearchFiles, own?: readonly string[]): string[] {
  if (!kind) return ['還沒有判斷研究類型（vibeflow canvas research kind <類型>）']
  const out: string[] = []
  if (kind === 'investigation') {
    const c = files.conclusion
    if (c === null) return ['缺少 conclusion.md']
    if (!section(c, /結論/)) out.push('conclusion.md 缺少「結論」段落')
    const evidence = section(c, /證據/)
    if (!evidence) out.push('conclusion.md 缺少「證據」段落')
    else if (!FILE_LINE.test(evidence)) out.push('「證據」要附上 `檔案:行號`')
    if (!section(c, /排除/)) out.push('conclusion.md 缺少「排除了哪些可能」段落')
    if (!section(c, /不確定/)) out.push('conclusion.md 缺少「還不確定的部分」段落')
    return out
  }
  const spec = files.spec
  if (spec === null) out.push('缺少 spec.md')
  if (files.plan === null) out.push('缺少 plan.md')
  if (spec !== null) out.push(...criteriaProblems(spec), ...specProblems(kind, spec, files.plan, files.scope !== undefined))
  if (files.plan !== null && kind === 'refactor' && !/呼叫端/.test(files.plan)) out.push('plan.md 要列出所有呼叫端')
  if (files.tasks === null) out.push('缺少 tasks.json（建議拆分的任務）')
  else {
    const parsed = parseProposals(files.tasks)
    if ('error' in parsed) out.push(parsed.error)
    else {
      const twice = repeatedKeys(parsed.proposals)
      if (twice.length) out.push(`tasks.json 的 key 重複：${twice.join('、')}`)
      const ring = waitingRing(parsed.proposals)
      if (ring.length) out.push(`tasks.json 的 after 讓這些任務互相等待，沒有一張能開始：${ring.map((key) => `「${parsed.proposals.find((p) => p.key === key)!.title}」`).join('、')}`)
      out.push(...assignmentProblems(own ?? criteriaIds(spec), parsed.proposals))
    }
  }
  if (files.scope !== undefined) {
    const wrong = scopeProblem(files.scope)
    if (wrong) out.push(wrong)
  }
  return out
}

/** Acceptance criteria lines out of a spec, for the 驗收條件 tab and node briefs. */
export function extractCriteria(spec: string | null): string {
  if (!spec) return ''
  const body = section(spec, /驗收條件/)
  if (body) return body
  return spec.split('\n').filter((l) => /\bAC-\d+/.test(l)).join('\n')
}

const NODE_KINDS: readonly NodeKind[] = [...NODE_TEMPLATE_KINDS, 'finish']
const EFFORTS: readonly string[] = ['auto', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

function asStringList(value: unknown, name: string, max = 50): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > max || value.some((v) => typeof v !== 'string' || v.length > 200)) {
    throw new Error(`${name} must be a list of strings`)
  }
  return (value as string[]).map((v) => v.trim()).filter(Boolean)
}

/** A template's nodes as a client sent them: every field checked, unknown ones dropped. */
export function parseNodes(value: unknown): LoopNode[] {
  if (!Array.isArray(value) || !value.length || value.length > 30) throw new Error('nodes must be a list of 1 to 30 nodes')
  return value.map((raw, i) => {
    if (!raw || typeof raw !== 'object') throw new Error(`node ${i + 1} must be an object`)
    const o = raw as Record<string, unknown>
    const kind = o.kind as NodeKind
    if (!NODE_KINDS.includes(kind)) throw new Error(`node ${i + 1}: unknown kind`)
    const str = (v: unknown, name: string, max: number) => {
      if (typeof v !== 'string' || v.length > max) throw new Error(`node ${i + 1}: ${name} must be a string of at most ${max} characters`)
      return v
    }
    const id = str(o.id, 'id', 60)
    if (!/^[A-Za-z0-9_-]+$/.test(id)) throw new Error(`node ${i + 1}: invalid id`)
    const agent = o.agent === 'codex' ? 'codex' : o.agent === 'claude' ? 'claude' : null
    if (!agent) throw new Error(`node ${i + 1}: agent must be claude or codex`)
    if (o.role !== undefined && !ROLE_IDS.includes(o.role as RoleId)) throw new Error(`node ${i + 1}: unknown role`)
    const write = o.write as WriteAccess
    if (!['code', 'tests', 'none'].includes(write)) throw new Error(`node ${i + 1}: invalid write access`)
    const reads = asStringList(o.reads, 'reads').filter((r): r is NodeRead => (NODE_READS as readonly string[]).includes(r))
    const checks = asStringList(o.checks, 'checks').filter((c): c is NodeCheck => (NODE_CHECKS as readonly string[]).includes(c))
    let sendBack: SendBack | undefined
    if (o.sendBack !== undefined && o.sendBack !== null) {
      const sb = o.sendBack as Record<string, unknown>
      if (typeof sb.to !== 'string' || typeof sb.max !== 'number') throw new Error(`node ${i + 1}: invalid sendBack`)
      sendBack = { to: sb.to, max: sb.max }
    }
    const model = typeof o.model === 'string' && o.model.trim() ? str(o.model, 'model', 100).trim() : undefined
    const effort = typeof o.effort === 'string' && EFFORTS.includes(o.effort) ? (o.effort as EffortLevel) : undefined
    const tools = asStringList(o.tools, 'tools')
    const skills = asStringList(o.skills, 'skills')
    const testPatterns = asStringList(o.testPatterns, 'testPatterns')
    const principles = asStringList(o.principles, 'principles').map((p) => str(p, 'principle', 300).trim()).filter(Boolean)
    if (principles.length > MAX_PRINCIPLES) throw new Error(`node ${i + 1}: at most ${MAX_PRINCIPLES} principles`)
    let deliverable: Deliverable | undefined
    if (o.deliverable !== undefined && o.deliverable !== null) {
      const d = o.deliverable as Record<string, unknown>
      const sections = asStringList(d.sections, 'sections').map((s) => str(s, 'section', 60).trim()).filter(Boolean)
      if (sections.length > 10) throw new Error(`node ${i + 1}: at most 10 sections`)
      if (sections.some((s) => /[\n#]/.test(s))) throw new Error(`node ${i + 1}: a section is one line without #`)
      deliverable = { name: str(d.name, 'deliverable name', 60).trim(), sections }
    }
    return {
      id,
      kind,
      name: str(o.name, 'name', 60).trim(),
      ...(o.role ? { role: o.role as RoleId } : {}),
      agent,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
      prompt: o.prompt === undefined ? '' : str(o.prompt, 'prompt', 4000),
      write,
      ...(o.lock === true ? { lock: true } : {}),
      reads,
      ...(skills.length ? { skills } : {}),
      ...(tools.length ? { tools } : {}),
      ...(testPatterns.length ? { testPatterns } : {}),
      checks,
      ...(principles.length ? { principles } : {}),
      ...(deliverable ? { deliverable } : {}),
      ...(o.judge === true ? { judge: true } : {}),
      ...(sendBack ? { sendBack } : {}),
    }
  })
}

/** Which CLI and environment a client means; the name comes from the list. */
export function parseCloudChoice(value: unknown): Pick<CloudEnvironment, 'agent' | 'id'> | null {
  if (value === undefined || value === null) return null
  const o = (typeof value === 'object' ? value : {}) as Record<string, unknown>
  if ((o.agent !== 'claude' && o.agent !== 'codex') || typeof o.id !== 'string') throw new Error('cloud must name an agent and an environment id')
  return { agent: o.agent, id: o.id }
}

/**
 * An environment as the person added it. The id goes on a command line, so it
 * is one plain word; Claude's own ids tell its two kinds apart.
 */
export function parseCloudEnvironment(value: unknown): CloudEnvironment {
  const o = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const choice = parseCloudChoice(value === undefined || value === null ? null : o)
  if (!choice) throw new Error('an environment needs an agent and an id')
  const id = choice.id.trim()
  if (choice.agent === 'claude' ? !/^(env|ccpool)_[A-Za-z0-9_-]{4,100}$/.test(id) : !/^[A-Za-z0-9][A-Za-z0-9_-]{3,100}$/.test(id)) {
    throw new Error(choice.agent === 'claude' ? 'Claude 的環境 ID 是 env_ 或 ccpool_ 開頭' : 'Codex 的環境 ID 只有英文、數字、- 和 _')
  }
  const name = typeof o.name === 'string' ? o.name.trim().slice(0, 60) : ''
  return { agent: choice.agent, id, name: name || id }
}

export const sameCloud = (a: Pick<CloudEnvironment, 'agent' | 'id'> | null | undefined, b: Pick<CloudEnvironment, 'agent' | 'id'> | null | undefined): boolean =>
  a?.agent === b?.agent && a?.id === b?.id

/** The split as the person edited it. */
export function parseProposalInput(value: unknown): TaskProposal[] {
  if (!Array.isArray(value) || value.length > 30) throw new Error('proposals must be a list of at most 30 tasks')
  return value.map((raw, i) => {
    const o = (raw ?? {}) as Record<string, unknown>
    if (typeof o.key !== 'string' || !o.key.trim() || typeof o.title !== 'string' || !o.title.trim() || o.title.length > 200) {
      throw new Error(`proposal ${i + 1} needs a key and a title`)
    }
    const base = typeof o.baseBranch === 'string' && o.baseBranch.trim() ? o.baseBranch.trim().slice(0, 200) : undefined
    const loop = typeof o.loop === 'string' && o.loop.trim() ? o.loop.trim().slice(0, 100) : undefined
    const note = typeof o.note === 'string' && o.note.trim() ? o.note.trim().slice(0, 2000) : undefined
    const criteria = criterionIds(asStringList(o.criteria, 'criteria', 200))
    const cloud = parseCloudChoice(o.cloud)
    return {
      key: o.key.trim(),
      title: o.title.trim(),
      after: asStringList(o.after, 'after'),
      ...(base ? { baseBranch: base } : {}),
      ...(loop ? { loop } : {}),
      ...(note ? { note } : {}),
      ...(criteria.length ? { criteria } : {}),
      ...(cloud ? { cloud: { ...cloud, name: cloud.id } } : {}),
    }
  })
}
