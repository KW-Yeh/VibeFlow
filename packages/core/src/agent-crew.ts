/*
 * The Agent page's rules (docs/features/agent-crew/spec.md): seat validation,
 * how many cards a seat may run, and every seat state derived from the board
 * and the agents' progress. The renderer bundles this module, so it imports
 * types only; core and the renderer call the same functions.
 */
import type { AgentSeat, BoardState, Task } from './store'
import type { Activity, TaskProgress, TokenUsage } from './progress'

export const MAX_SEATS = 12
export const SEAT_NAME_MAX = 24
export const SEAT_LIMIT_MIN = 1
export const SEAT_LIMIT_MAX = 4

export type SeatKind = 'worker' | 'captain'
export type SeatStatusKind = 'idle' | 'working' | 'waiting' | 'stopped' | 'error'
export type SeatWaitingFor = 'input' | 'permission' | 'quota'

export function seatKind(seat: Pick<AgentSeat, 'kind'>): SeatKind {
  return seat.kind === 'captain' ? 'captain' : 'worker'
}

/** Concurrent cards (worker) or slaves (captain); junk falls back to the kind's default. */
export function seatLimit(seat: Pick<AgentSeat, 'kind' | 'maxConcurrent'>): number {
  const v = seat.maxConcurrent
  if (typeof v === 'number' && Number.isInteger(v) && v >= SEAT_LIMIT_MIN && v <= SEAT_LIMIT_MAX) return v
  return seatKind(seat) === 'captain' ? 3 : 1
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

/** The seat that owns a captain's master card, if any. */
export function captainOfMaster(seats: readonly AgentSeat[], masterId: string | undefined): AgentSeat | undefined {
  if (!masterId) return undefined
  return seats.find((s) => seatKind(s) === 'captain' && s.masterTaskId === masterId)
}

/** A worker's running cards: In Progress cards it dispatched. A captain's are its slaves. */
export function assignedCards(seat: AgentSeat, board: BoardState): Task[] {
  if (seatKind(seat) === 'captain') {
    return seat.masterTaskId ? board.in_progress.filter((t) => t.masterId === seat.masterTaskId) : []
  }
  return board.in_progress.filter((t) => t.agentId === seat.id)
}

/**
 * Why a captain cannot start one more slave, or null. Every In Progress slave
 * counts, one that ended its turn and waits for review included (D13).
 */
export function slaveLimitProblem(seats: readonly AgentSeat[], board: BoardState, task: Pick<Task, 'id' | 'masterId'>): string | null {
  const seat = captainOfMaster(seats, task.masterId)
  if (!seat) return null
  const running = board.in_progress.filter((t) => t.masterId === seat.masterTaskId && t.id !== task.id).length
  const limit = seatLimit(seat)
  if (running < limit) return null
  return `隊長「${seat.name}」旗下已有 ${running} / ${limit} 張卡在進行中：卡片留在待辦排隊，名額空出時 VibeFlow 會通知隊長`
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
  /** Running cards (worker) or In Progress slaves (captain). */
  running: number
  limit: number
  /** Whether a dispatch is accepted now. */
  hasSlot: boolean
  /** Launch error of the latest failed dispatch (status `error`). */
  error?: string
}

export interface SlaveSummary {
  /** In Progress slaves. */
  total: number
  working: number
  /** Ended a turn (or stopped): waiting for the person's review. */
  review: number
  permission: number
  /** First slave waiting on a permission: the captain card's warning links to it. */
  permissionTaskId?: string
  /** Backlog slaves queued behind the limit. */
  queued: number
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

export function slaveSummary(seat: AgentSeat, board: BoardState, progress: ProgressById, running: RunningIds): SlaveSummary {
  const out: SlaveSummary = { total: 0, working: 0, review: 0, permission: 0, queued: 0 }
  if (!seat.masterTaskId) return out
  for (const t of board.in_progress) {
    if (t.masterId !== seat.masterTaskId) continue
    out.total++
    const r = cardRuntime(progress[t.id], isRunning(running, t.id))
    if (r.status === 'waiting' && r.waitingFor === 'permission') {
      out.permission++
      out.permissionTaskId ??= t.id
    } else if (r.status === 'working') out.working++
    else out.review++
  }
  out.queued = board.backlog.filter((t) => t.masterId === seat.masterTaskId).length
  return out
}

/**
 * A captain's state is its master card's: 可接任務 (idle) when the master ended
 * its turn, 協調中 (working), waiting on a permission, stopped, or failed.
 */
export function captainStatus(seat: AgentSeat, board: BoardState, progress: ProgressById, running: RunningIds): SeatStatus {
  const limit = seatLimit(seat)
  const slaves = seat.masterTaskId ? board.in_progress.filter((t) => t.masterId === seat.masterTaskId).length : 0
  const base = { running: slaves, limit, taskId: seat.masterTaskId }
  const masterId = seat.masterTaskId
  const master = masterId ? allCards(board).find((t) => t.id === masterId) : undefined
  if (!master) return { ...base, status: 'error', hasSlot: false, error: '找不到隊長的 master 卡片' }
  if (!board.in_progress.some((t) => t.id === master.id)) {
    if (master.launchError) return { ...base, status: 'error', hasSlot: false, error: master.launchError }
    return { ...base, status: 'stopped', hasSlot: false }
  }
  const r = cardRuntime(progress[master.id], isRunning(running, master.id))
  if (r.status === 'waiting' && r.waitingFor === 'input') return { ...base, status: 'idle', hasSlot: true }
  return { ...base, ...r, hasSlot: false }
}

export function seatStatus(seat: AgentSeat, board: BoardState, progress: ProgressById, running: RunningIds): SeatStatus {
  if (seatKind(seat) === 'captain') return captainStatus(seat, board, progress, running)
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
  /** Seat id, or `temp` for skin cards no seat ran (D11). */
  id: string
  name: string
  kind: SeatKind | 'temp'
  tokens: UsageTotals
  /** Captain only: the master's own share (協調). `tokens` is then 執行 (its slaves). */
  coordination?: UsageTotals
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
    if (seatKind(seat) === 'captain') {
      const master = cards.find((t) => t.id === seat.masterTaskId)
      const slaves = seat.masterTaskId ? cards.filter((t) => t.masterId === seat.masterTaskId) : []
      rows.push({
        id: seat.id,
        name: seat.name,
        kind: 'captain',
        coordination: master ? add(zero(), cardUsage(master, inProgress.has(master.id), progress)) : zero(),
        tokens: slaves.reduce((acc, t) => add(acc, cardUsage(t, inProgress.has(t.id), progress)), zero()),
        done: slaves.filter((t) => done.has(t.id)).length,
      })
    } else {
      const own = cards.filter((t) => t.agentId === seat.id)
      rows.push({
        id: seat.id,
        name: seat.name,
        kind: 'worker',
        tokens: own.reduce((acc, t) => add(acc, cardUsage(t, inProgress.has(t.id), progress)), zero()),
        done: own.filter((t) => done.has(t.id)).length,
      })
    }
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
