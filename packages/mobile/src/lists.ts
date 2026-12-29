/* Which items each tab shows. The computer sent them; this only picks and orders. */
import type { ItemKey, RemoteItem, RemoteState } from '../../core/src/remote/protocol'

const pick = (state: RemoteState, keys: readonly ItemKey[]): RemoteItem[] =>
  keys.map((key) => state.items[key]).filter((item): item is RemoteItem => Boolean(item))

/** Read on this phone: only an ask that can be marked read ever leaves the list that way. */
export const isSeen = (item: RemoteItem, seen: readonly string[]): boolean =>
  Boolean(item.ask && seen.includes(item.ask.id) && item.ask.actions.some((a) => a.local === 'seen'))

export const waitingItems = (state: RemoteState, seen: readonly string[]): RemoteItem[] =>
  Object.values(state.items)
    .filter((item) => item.ask && !isSeen(item, seen))
    .sort((a, b) => a.ask!.order - b.ask!.order || a.ask!.since - b.ask!.since)

export const workingItems = (state: RemoteState): RemoteItem[] =>
  pick(state, [...state.lists.board.running, ...state.lists.factory.running, ...(state.lists.agents?.goals ?? []), ...(state.lists.agents?.chats ?? [])]).filter((item) => item.state === 'working' && !item.ask)

/** Something is running for it right now. */
export const isRunning = (item: RemoteItem): boolean => item.state === 'working' && !item.canResume

export type BoardColumn = keyof RemoteState['lists']['board']

export const boardItems = (state: RemoteState, column: BoardColumn, project: string): RemoteItem[] =>
  pick(state, state.lists.board[column]).filter((item) => !project || item.project === project)

export const boardProjects = (state: RemoteState): string[] =>
  [...new Set(pick(state, Object.values(state.lists.board).flat()).map((item) => item.project).filter(Boolean))].sort()

/** Null: this computer has no agents. */
export function agentItems(state: RemoteState): { open: RemoteItem[]; over: RemoteItem[]; chats: RemoteItem[] } | null {
  const { agents } = state.lists
  if (!agents) return null
  const goals = pick(state, agents.goals)
  return { open: goals.filter((g) => g.state !== 'done'), over: goals.filter((g) => g.state === 'done'), chats: pick(state, agents.chats) }
}

export const factoryItems = (state: RemoteState, list: keyof RemoteState['lists']['factory']): RemoteItem[] => pick(state, state.lists.factory[list])
