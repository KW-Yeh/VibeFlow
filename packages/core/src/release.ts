import { isRepolessTask, type BoardState, type Task } from './store'
import { taskStatus, type StatusKey } from './status-keys'

/**
 * Statuses that give a slot back: the card is no longer running on its own.
 * `ready` on an In Progress card means it waits to be sent out again.
 */
const SLOT_FREEING: readonly StatusKey[] = ['needs_review', 'stuck', 'pr_opened', 'ready']

function holdsSlot(task: Task): boolean {
  if (isRepolessTask(task)) return false
  // A pipeline card counts only when 下班派工 sent it (agent-pipeline D13, AC-25).
  if (task.pipeline && !task.dispatch) return false
  const status = taskStatus(task)
  return !status || !SLOT_FREEING.includes(status)
}

/**
 * How many In Progress cards hold a slot. Every non-master card counts,
 * dragged in by hand or dispatched, waiting on a limit included, unless its
 * status says it stopped for a person, is done with its PR or waits to go again.
 */
export function occupiedSlots(board: BoardState): number {
  return board.in_progress.filter(holdsSlot).length
}

function dependenciesDone(board: BoardState, task: Task): boolean {
  // A pipeline card is scheduled only once its pipeline's own rule lets it go (childDepsDone).
  if (task.pipeline) return true
  const done = new Set(board.done.map((t) => t.id))
  return (task.after ?? []).every((id) => done.has(id))
}

function isReady(task: Task): boolean {
  const scheduled = task.pipeline?.phase === 'scheduled'
  if (task.pipeline && !scheduled) return false
  if (isRepolessTask(task) && !scheduled) return false
  return taskStatus(task) === 'ready' && !task.quotaWait
}

/**
 * Tonight's list in dispatch order: 待辦, then In Progress cards marked to go
 * again, each in column order. Cards still waiting on another card are left out.
 */
export function dispatchable(board: BoardState): Task[] {
  const redo = board.in_progress.filter((t) => isReady(t) && t.launchedAt && t.worktreePath)
  return [...board.backlog.filter(isReady), ...redo].filter((t) => dependenciesDone(board, t))
}

/** 準備開工 cards that cannot go out yet because a card they wait on is not Done. */
export function waitingOnDependencies(board: BoardState): Task[] {
  return [...board.backlog, ...board.in_progress]
    .filter((t) => isReady(t) && !dependenciesDone(board, t))
}

/** The cards to send out now: as many dispatchable cards, in order, as there are free slots. */
export function releaseCandidates(board: BoardState, concurrency: number): Task[] {
  const free = Math.max(0, concurrency - occupiedSlots(board))
  return dispatchable(board).slice(0, free)
}
