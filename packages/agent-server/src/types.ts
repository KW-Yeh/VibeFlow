/*
 * What the Agent Server keeps and what its frontends see (docs/features/agent-server).
 * Renderer-safe: types and constants only.
 */
import type { AgentCliId } from '../../core/src/agents'
import type { AgentEffort } from '../../core/src/effort'

/** Tendencies, 0 to 100. */
export interface Temperament {
  energy: number
  warmth: number
  rigor: number
}

export interface AgentProfile {
  name: string
  /** `#rrggbb` */
  color: string
  personality: string
  temperament: Temperament
  strengths: string[]
  instructions: string
  agentCli: AgentCliId
  model?: string
  effort?: AgentEffort
  /** The folder it may read, and send work orders for: a project, or a folder with several in it. */
  projectPath?: string
}

export interface ServerAgent extends AgentProfile {
  id: string
  createdAt: number
  updatedAt: number
  /** Its folder when not the default: agents that came from the habitat keep theirs, so their conversations are found. */
  dir?: string
}

export type ThreadKind = 'direct' | 'lobby' | 'group' | 'goal'

export const LOBBY = 'all'
export const directThreadId = (agentId: string): string => `dm-${agentId}`
export const goalThreadId = (goalId: string): string => `goal-${goalId}`

/** The terminal session an agent's own conversation is taken over in. */
export const takeoverKey = (agentId: string): string => `agent_t_${agentId}`
export const isAgentTerminalKey = (key: string): boolean => /^agent_t_[A-Za-z0-9-]+$/.test(key)

/** The record of a room that VibeFlow writes into its shared folder. */
export const ROOM_LOG = 'LOG.md'

export interface Room {
  id: string
  name: string
  members: string[]
  createdAt: number
}

/** Where something came from; `external` text is data, never an instruction. */
export type Source = 'person' | 'schedule' | 'webhook' | 'factory' | 'server'

export type EventBody =
  | { type: 'message'; from: 'person' | 'agent' | 'note'; agentId?: string; name?: string; text: string; source?: Source; external?: string }
  | { type: 'run-started'; runId: string; agentId: string; what: 'reply' | 'step' | 'draft' | 'verify' | 'review' | 'route' }
  | { type: 'run-ended'; runId: string; outcome: 'done' | 'interrupted' | 'quota' | 'error'; detail?: string }
  | { type: 'said'; runId: string; text: string }
  | { type: 'tool'; runId: string; name: string; text: string }
  | { type: 'tool-result'; runId: string; text: string; failed?: boolean; full?: string }
  | { type: 'permission'; runId: string; request: PermissionRequest }
  | { type: 'permission-answered'; runId: string; requestId: string; decision: Decision }
  | { type: 'plan'; text: string }
  | { type: 'checkpoint'; steps: number; note?: string }
  | { type: 'verdict'; round: number; results: CriterionResult[] }
  | { type: 'goal'; status: GoalStatus; reason?: string }
  | { type: 'effect'; effectId: string; what: string; status: 'started' | 'done' | 'failed'; detail?: string; link?: { kind: 'factory'; id: string } }

export type ThreadEvent = EventBody & { seq: number; at: number }

export interface PermissionRequest {
  id: string
  tool: string
  /** All of what it wants to do, never shortened: the person decides on it. */
  text: string
  /** What 允許這個目標之後的同類動作 would let through, in words. */
  scope: string
}
export type Decision = 'once' | 'goal' | 'deny'

export type CriterionKind = 'file' | 'command' | 'judge'
export interface Criterion {
  id: string
  kind: CriterionKind
  /** file: a path in the work folder. command: what to run. judge: what must be true. */
  text: string
}
export interface CriterionResult {
  id: string
  pass: boolean
  evidence: string
  /** Failed the last time too, for the same reason. */
  again?: boolean
}

export type GoalStatus = 'drafting' | 'draft' | 'queued' | 'running' | 'verifying' | 'waiting' | 'done' | 'incomplete' | 'stopped'
export const GOAL_OVER: readonly GoalStatus[] = ['done', 'incomplete', 'stopped']

export type WaitKind = 'question' | 'permission' | 'quota' | 'time' | 'factory' | 'error'
export interface GoalWait {
  kind: WaitKind
  reason: string
  at: number
  until?: number
  request?: PermissionRequest
  /** What is done again when it carries on; absent = the next step. */
  redo?: 'step' | 'verify' | 'draft'
}

export interface GoalLimits {
  steps: number
  verifies: number
  activeMs: number
  /** Absent = no limit. */
  outputTokens?: number
}
export interface GoalUsed {
  steps: number
  verifies: number
  activeMs: number
  inputTokens: number
  outputTokens: number
}

export interface Goal {
  id: string
  agentId: string
  title: string
  text: string
  criteria: Criterion[]
  status: GoalStatus
  waiting?: GoalWait
  limits: GoalLimits
  used: GoalUsed
  priority?: boolean
  plan?: string
  /** What the last step said about where it is. */
  note?: string
  results?: CriterionResult[]
  /** What the next step is told first. */
  next?: string
  grants: string[]
  /** Times in a row it asked to be woken without a person taking part. */
  wakes: number
  /** Its last step ended without a report and it was told so. */
  nudged?: true
  /** Its last run ended in an error. */
  failed?: true
  createdAt: number
  startedAt?: number
  endedAt?: number
  /** The first verification passed; what the memory is judged by. */
  firstPass?: boolean
  /** Versions of the memories it started with. */
  memory?: { agent: number; user: number }
  trigger?: string
}

/** 1 person, 2 carrying on, 3 a person's goal, 4 triggers, 5 reviews. */
export type Level = 1 | 2 | 3 | 4 | 5

export interface Job {
  id: string
  /** route = decides who answers in a room; its agentId is no agent's (routing.ts). */
  kind: 'reply' | 'step' | 'draft' | 'verify' | 'review' | 'route'
  agentId: string
  threadId: string
  goalId?: string
  level: Level
  priority?: boolean
  at: number
  trigger?: string
}

export interface RunRecord {
  id: string
  job: Job
  /** In the environment of everything the run starts, so it is found again after a crash. */
  mark: string
  pid?: number
  /** When that process started, as the system tells it: a pid alone may be someone else's by now. */
  pidStarted?: string
  startedAt: number
  waiting?: PermissionRequest
}

export interface Talk {
  round: number
  rounds: number
  since: number
  answered: boolean
  due: string[]
  /** Stopped or failed: left alone until a person speaks again. */
  out: string[]
  /** Who takes part: only they hear the others and may answer again. Absent (an older version's) = everyone. */
  picked?: string[]
  /** What of the message is each one's to answer. */
  parts?: Record<string, string>
  /** Still being decided who answers, from this message on. */
  routing?: number
}

export interface ThreadState {
  sessions: Record<string, { cli: AgentCliId; id: string }>
  /** Up to which message each agent was told. */
  heard: Record<string, number>
  talk?: Talk
  /** In a room: named with @ by the person and not answered yet, and the message that last named it. */
  named?: Record<string, number>
  /** The conversation is open in a terminal: nothing runs in it. */
  takeover?: { agentId: string; key: string }
  /** Times in a row an agent planned something here without a person taking part. */
  wakes?: number
}

/** One task of an order, or one of its plans while it is planned; worded by the factory. */
export interface OrderItem {
  id: string
  title: string
  stage: string
  waits?: true
  over?: true
  pr?: { number: number; url: string }
}

/** An order as the factory has it. */
export interface FactoryOrder {
  id: string
  title: string
  /** All of it is over. done = nothing was stopped or deleted, and no pull request ended without being merged. */
  outcome?: 'done' | 'stopped'
  items: OrderItem[]
}

export interface Effect {
  id: string
  runId: string
  /** Who sent it; absent on those from before it was kept. */
  agentId?: string
  threadId: string
  goalId?: string
  kind: 'factory'
  status: 'started' | 'submitted' | 'settled'
  text: string
  projectPath: string
  factoryId?: string
  /** As the factory had it when it was last different: shown once it is deleted there. */
  last?: FactoryOrder
  at: number
}

export type TriggerAction =
  | { kind: 'say'; threadId: string; text: string; rounds?: number }
  | { kind: 'goal'; agentId: string; text: string; criteria: { kind: CriterionKind; text: string }[] }

export interface Schedule {
  id: string
  name: string
  when: { kind: 'cron'; cron: string; timezone: string } | { kind: 'once'; at: number }
  action: TriggerAction
  missed: 'once' | 'skip'
  enabled: boolean
  by: 'person' | 'agent'
  nextAt?: number
  lastAt?: number
  lastNote?: string
  /** The message it said last: not said again before that was answered. */
  lastSeq?: number
  createdAt: number
}

export interface Hook {
  id: string
  name: string
  secretHash: string
  action: TriggerAction
  enabled: boolean
  createdAt: number
  lastAt?: number
  lastNote?: string
}

export type ProposalLayer = 'agent' | 'user' | 'skill'
export interface Proposal {
  id: string
  agentId: string
  goalId: string
  layer: ProposalLayer
  title: string
  text: string
  why: string
  /** Events it rests on, in the goal's thread. */
  sources: number[]
  at: number
}

export interface QuotaBlock {
  since: number
  resetsAt?: number
  nextProbeAt?: number
}

export interface ServerSettings {
  maxRunning: number
  review: boolean
  limits: GoalLimits
}

export interface ServerState {
  version: 1
  agents: ServerAgent[]
  rooms: Room[]
  threads: Record<string, ThreadState>
  goals: Goal[]
  jobs: Job[]
  runs: RunRecord[]
  effects: Effect[]
  schedules: Schedule[]
  hooks: Hook[]
  proposals: Proposal[]
  /** What the person turned down, so it is not proposed again. */
  rejected: string[]
  quota: Partial<Record<AgentCliId, QuotaBlock>>
  settings: ServerSettings
  /** Committed with the state and not yet known to be in their thread's file. */
  outbox: { threadId: string; event: ThreadEvent }[]
  habitatMoved?: number
}

export const LIMITS = {
  agents: 24, rooms: 24, rounds: 6, goals: 200, schedules: 50, hooks: 20,
  name: 40, personality: 2_000, strengths: 8, strength: 40, instructions: 8_000,
  text: 20_000, criteria: 20, criterion: 1_000, memory: 64_000, roomFile: 10 * 1024 * 1024, roomFiles: 200, ordersShown: 200,
  hookBytes: 64 * 1024, hookPerMinute: 10, minIntervalMs: 15 * 60_000, wakes: 10, proposals: 3, versions: 50,
} as const

export const DEFAULT_LIMITS: GoalLimits = { steps: 30, verifies: 3, activeMs: 2 * 3600_000 }
export const DEFAULT_SETTINGS: ServerSettings = { maxRunning: 2, review: true, limits: DEFAULT_LIMITS }

// ------------------------------------------------------------------ what a frontend sees

/** idle = nothing to do; resting = its session is open in a terminal. */
export type AgentStatus = 'idle' | 'working' | 'waiting' | 'terminal'

export interface AgentView extends ServerAgent {
  status: AgentStatus
  /** One line on what it does or waits for. */
  line?: string
  /** The thread that line is about. */
  threadId?: string
  /** It has talked before: a conversation can be taken over in a terminal. */
  canTakeOver: boolean
}

export interface ThreadView {
  id: string
  name: string
  kind: ThreadKind
  members: string[]
  /** The last message's seq; higher than the last one seen = new. */
  revision: number
  /** Members still to answer. */
  talking: string[]
  talk?: { round: number; rounds: number; /** Who answers is still being decided. */ routing?: true }
  takeover?: { agentId: string; key: string }
  /** Its record could not be read; nothing is added to it. */
  broken?: string
  waiting?: { agentId: string; request: PermissionRequest }[]
}

export interface ServerSnapshot {
  agents: AgentView[]
  threads: ThreadView[]
  goals: Goal[]
  /** The latest first. */
  orders: OrderView[]
  schedules: Schedule[]
  hooks: Omit<Hook, 'secretHash'>[]
  proposals: Proposal[]
  settings: ServerSettings
  quota: ServerState['quota']
  running: number
  queued: number
  firstPass: { passed: number; judged: number }
}

/** An order to the factory, for its person to follow. */
export interface OrderView {
  id: string
  agentId: string
  threadId: string
  goalId?: string
  title: string
  projectPath: string
  at: number
  /** sending = not there yet. gone = deleted from the factory. */
  status: 'sending' | 'going' | 'waiting' | 'done' | 'stopped' | 'gone'
  items: OrderItem[]
}

export interface RoomFile {
  name: string
  size: number
  modifiedAt: number
}

export interface MemoryVersion {
  version: number
  at: number
  by: 'person' | 'agent' | 'proposal' | 'start'
}

/** How often a goal passed its first check, by the memory it started with. */
export interface MemoryStat {
  version: number
  judged: number
  passed: number
}

export interface NoticePayload {
  goalId: string
  title: string
  kind: 'waiting' | 'done' | 'incomplete'
  reason: string | null
}
