/*
 * The Agent page's rules (docs/features/agent-crew/spec.md, reshaped by
 * docs/features/agent-team/spec.md): member validation, how many cards a member
 * may run, which cards it may take, and every member state derived from the
 * board and the agents' progress. The renderer bundles this module, so it imports
 * types only; core and the renderer call the same functions.
 */
import type { AgentSeat, BoardState, Task } from './store'
import type { Activity, TaskProgress, TokenUsage } from './progress'

export const MAX_SEATS = 12
export const SEAT_NAME_MAX = 24
export const SEAT_LIMIT_MIN = 1
export const SEAT_LIMIT_MAX = 8

export const AGENT_CREW_OFF = 'AGENT_CREW_OFF'
export const AGENT_CREW_BUSY = 'AGENT_CREW_BUSY'
export const AGENT_CREW_OFF_MESSAGE = 'Agent 頁已關閉，請先到設定 › 實驗功能開啟'

/** The one place that reads `settings.agentCrew.enabled`: absent means off (agent-crew-off D1). */
export function agentCrewEnabled(state: { settings?: { agentCrew?: { enabled?: boolean } } }): boolean {
  return state.settings?.agentCrew?.enabled === true
}

/** Cards that would be stranded by switching the Agent page off: pipeline cards still handing over (not Done, not ended), and members' running cards. */
export function agentCrewBusyCards(board: BoardState): Task[] {
  const busy = new Map<string, Task>()
  for (const t of [...board.backlog, ...board.in_progress]) if (t.pipeline && t.pipeline.phase !== 'ended') busy.set(t.id, t)
  for (const t of board.in_progress) if (t.agentId && t.role !== 'skin') busy.set(t.id, t)
  return [...busy.values()]
}

const BUSY_TITLES_SHOWN = 5

export function agentCrewBusyMessage(cards: readonly Pick<Task, 'title'>[]): string {
  const shown = cards.slice(0, BUSY_TITLES_SHOWN).map((t) => t.title).join('、')
  const rest = cards.length > BUSY_TITLES_SHOWN ? `，等 ${cards.length - BUSY_TITLES_SHOWN} 張` : ''
  return `還有 ${cards.length} 張卡在進行：${shown}${rest}。先完成或停止流程再關閉`
}

export type SeatStatusKind = 'idle' | 'working' | 'waiting' | 'stopped' | 'error'
export type SeatWaitingFor = 'input' | 'permission' | 'quota'

/** Concurrent cards; junk falls back to 1. */
export function seatLimit(seat: Pick<AgentSeat, 'maxConcurrent'>): number {
  const v = seat.maxConcurrent
  if (typeof v === 'number' && Number.isInteger(v) && v >= SEAT_LIMIT_MIN && v <= SEAT_LIMIT_MAX) return v
  return 1
}

/** Why a name cannot be used, or null. Names are unique ignoring case. */
export function seatNameProblem(name: string, seats: readonly Pick<AgentSeat, 'id' | 'name'>[], exceptId?: string): string | null {
  const n = name.trim()
  if (!n) return '名稱不能空白'
  if (n.length > SEAT_NAME_MAX) return `名稱最多 ${SEAT_NAME_MAX} 個字`
  const lower = n.toLowerCase()
  if (seats.some((s) => s.id !== exceptId && s.name.trim().toLowerCase() === lower)) return `已經有叫「${n}」的 Agent`
  return null
}

export function seatLimitProblem(value: unknown): string | null {
  if (value === undefined) return null
  if (typeof value !== 'number' || !Number.isInteger(value) || value < SEAT_LIMIT_MIN || value > SEAT_LIMIT_MAX) {
    return `同時任務上限要是 ${SEAT_LIMIT_MIN}–${SEAT_LIMIT_MAX} 的整數`
  }
  return null
}

/** Every card on the board, in column order. */
function allCards(board: BoardState): Task[] {
  return [...board.backlog, ...board.in_progress, ...board.done]
}

/** A member's running cards: In Progress cards assigned to it. */
export function assignedCards(seat: Pick<AgentSeat, 'id'>, board: BoardState): Task[] {
  return board.in_progress.filter((t) => t.agentId === seat.id)
}

/**
 * Why a Backlog card cannot be handed to a member, or null (agent-team D2): a
 * master or skin card has no repo work for it, a master's card is the master's
 * to start, and one whose prerequisites are not Done must wait for them.
 */
export function dispatchProblem(board: BoardState, taskId: string): string | null {
  const task = board.backlog.find((t) => t.id === taskId)
  if (!task) return '這張卡片已經不在待辦'
  if (task.role === 'master') return 'master 卡片不能派給成員'
  if (task.role === 'skin') return '造型卡不能派給成員'
  if (task.masterId) return '這張卡片由它的 master 啟動'
  if (task.pipeline) return '這張卡片正在等階段流程的成員空位'
  const done = new Set(board.done.map((t) => t.id))
  if ((task.after ?? []).some((id) => !done.has(id))) return '這張卡片的前置卡片還沒完成'
  return null
}

/** Backlog cards a member may take, in board order. */
export function dispatchableCards(board: BoardState): Task[] {
  return board.backlog.filter((t) => dispatchProblem(board, t.id) === null)
}

export interface CardRuntime {
  status: SeatStatusKind
  waitingFor?: SeatWaitingFor
  tool?: string
}

/**
 * One running card as the Agent page sees it. `running` = its session is
 * alive; null = unknown, in which case a card with progress counts as alive.
 */
export function cardRuntime(progress: Pick<TaskProgress, 'activity'> | null | undefined, running: boolean | null): CardRuntime {
  const activity: Activity | undefined = progress?.activity
  const alive = running ?? Boolean(activity && activity.state !== 'unknown')
  if (!alive) return { status: 'stopped' }
  if (!activity || activity.state === 'unknown') return { status: 'working' }
  if (activity.state === 'working') return { status: 'working', ...(activity.tool ? { tool: activity.tool } : {}) }
  if (activity.waitingFor === 'permission') return { status: 'waiting', waitingFor: 'permission' }
  if (activity.waitingFor === 'quota') return { status: 'waiting', waitingFor: 'quota' }
  if (activity.background) return { status: 'working' }
  return { status: 'waiting', waitingFor: 'input' }
}

/** Most urgent first (spec「狀態」). */
function rank(r: CardRuntime): number {
  if (r.status === 'error') return 0
  if (r.status === 'waiting' && r.waitingFor === 'permission') return 1
  if (r.status === 'working') return 2
  if (r.status === 'waiting') return 3
  return 4
}

export interface SeatStatus {
  status: SeatStatusKind
  waitingFor?: SeatWaitingFor
  /** Tool of the card shown, while working. */
  tool?: string
  /** The card the shown state belongs to (click target). */
  taskId?: string
  /** Running cards. */
  running: number
  limit: number
  /** Whether a dispatch is accepted now. */
  hasSlot: boolean
  /** Launch error of the latest failed dispatch (status `error`). */
  error?: string
}

export type ProgressById = Readonly<Record<string, TaskProgress | null | undefined>>
/** Task ids whose session is alive; null = not known. */
export type RunningIds = ReadonlySet<string> | null

function isRunning(running: RunningIds, id: string): boolean | null {
  return running ? running.has(id) : null
}

/**
 * The seat's newest card failed to start and went back to Backlog with its
 * reason, and nothing it dispatched since has started: that card, else null.
 */
function failedDispatch(seat: AgentSeat, board: BoardState): Task | null {
  const own = allCards(board).filter((t) => t.agentId === seat.id && t.role !== 'master')
  if (!own.length) return null
  const newest = own.reduce((a, b) => ((b.createdAt ?? 0) > (a.createdAt ?? 0) ? b : a))
  return newest.launchError && board.backlog.some((t) => t.id === newest.id) ? newest : null
}

export function seatStatus(seat: AgentSeat, board: BoardState, progress: ProgressById, running: RunningIds): SeatStatus {
  const limit = seatLimit(seat)
  const cards = assignedCards(seat, board)
  const hasSlot = cards.length < limit
  const failed = failedDispatch(seat, board)
  if (failed) return { status: 'error', taskId: failed.id, error: failed.launchError, running: cards.length, limit, hasSlot }
  if (!cards.length) return { status: 'idle', running: 0, limit, hasSlot }
  let best: { r: CardRuntime; id: string } | null = null
  for (const t of cards) {
    const r = cardRuntime(progress[t.id], isRunning(running, t.id))
    if (!best || rank(r) < rank(best.r)) best = { r, id: t.id }
  }
  return { ...best!.r, taskId: best!.id, running: cards.length, limit, hasSlot }
}

// --- context ---

const CONTEXT_WINDOW = 200_000
const LARGE_CONTEXT_WINDOW = 1_000_000

/**
 * How full a session's context window is, 0–1. The window depends on the model
 * and is not reported, so it is nominal: a request past 200k proves a 1M one.
 */
export function contextShare(tokens: number | undefined): number {
  if (!tokens || tokens <= 0) return 0
  return Math.min(1, tokens / (tokens > CONTEXT_WINDOW ? LARGE_CONTEXT_WINDOW : CONTEXT_WINDOW))
}

// --- dashboard ---

export interface UsageTotals {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

function zero(): UsageTotals {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
}

function add(a: UsageTotals, u: TokenUsage | undefined): UsageTotals {
  if (!u) return a
  return {
    input: a.input + (u.input || 0),
    output: a.output + (u.output || 0),
    cacheRead: a.cacheRead + (u.cacheRead || 0),
    cacheWrite: a.cacheWrite + (u.cacheWrite || 0),
  }
}

export function usageSum(u: UsageTotals): number {
  return u.input + u.output + u.cacheRead + u.cacheWrite
}

/** What a card has cost: the live total while it runs, else what it stored. */
export function cardUsage(task: Task, inProgress: boolean, progress: ProgressById): TokenUsage | undefined {
  return (inProgress ? progress[task.id]?.totalUsage : undefined) ?? task.usage
}

export interface SeatUsageRow {
  /** Member id, or `temp` for skin cards no member ran. */
  id: string
  name: string
  kind: 'member' | 'temp'
  tokens: UsageTotals
  /** What the member's retros spent, apart from its cards. */
  retro?: UsageTotals
  done: number
}

export interface CrewDashboard {
  counts: Record<SeatStatusKind, number>
  rows: SeatUsageRow[]
  /** Seats waiting on the person. */
  waiting: Array<{ id: string; name: string; waitingFor?: SeatWaitingFor; taskId?: string }>
}

export function crewDashboard(seats: readonly AgentSeat[], board: BoardState, progress: ProgressById, running: RunningIds): CrewDashboard {
  const counts: Record<SeatStatusKind, number> = { idle: 0, working: 0, waiting: 0, stopped: 0, error: 0 }
  const rows: SeatUsageRow[] = []
  const waiting: CrewDashboard['waiting'] = []
  const inProgress = new Set(board.in_progress.map((t) => t.id))
  const done = new Set(board.done.map((t) => t.id))
  const cards = allCards(board)
  for (const seat of seats) {
    const s = seatStatus(seat, board, progress, running)
    counts[s.status]++
    if (s.status === 'waiting') waiting.push({ id: seat.id, name: seat.name, waitingFor: s.waitingFor, taskId: s.taskId })
    const own = cards.filter((t) => t.agentId === seat.id)
    rows.push({
      id: seat.id,
      name: seat.name,
      kind: 'member',
      tokens: own.reduce((acc, t) => add(acc, cardUsage(t, inProgress.has(t.id), progress)), zero()),
      ...(seat.retroUsage ? { retro: add(zero(), seat.retroUsage) } : {}),
      done: own.filter((t) => done.has(t.id)).length,
    })
  }
  const temp = cards.filter((t) => t.role === 'skin' && !t.agentId)
  if (temp.length) {
    rows.push({
      id: 'temp',
      name: '臨時',
      kind: 'temp',
      tokens: temp.reduce((acc, t) => add(acc, cardUsage(t, inProgress.has(t.id), progress)), zero()),
      done: temp.filter((t) => done.has(t.id)).length,
    })
  }
  return { counts, rows, waiting }
}
