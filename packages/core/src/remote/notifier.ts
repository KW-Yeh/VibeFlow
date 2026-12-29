/*
 * When a phone is told something with a push (spec.md, 通知). It compares one
 * view with the next, so whatever settles an ask, anywhere, also cancels it.
 */
import type { ItemKey, RemoteState } from './protocol'

export type NoticeKind = 'waiting' | 'done' | 'night'
export interface Notice {
  kind: NoticeKind
  item: ItemKey | null
  title: string
  body: string
  /** Same tag = the same thing: a later one replaces it on the phone. */
  tag: string
}

export const WAIT_MS = 30_000

export function createNotifier(startedAt: number) {
  let before: RemoteState | null = null
  /** Asks seen open, and since when they count. */
  const open = new Map<string, { due: number; told: boolean }>()

  return {
    /** What to say now, and when to look again if nothing changes. */
    look(state: RemoteState, now: number): { notices: Notice[]; next: number | null } {
      const notices: Notice[] = []
      const asks = new Set<string>()
      let next: number | null = null
      for (const item of Object.values(state.items)) {
        const { ask } = item
        if (ask) {
          asks.add(ask.id)
          // One from before this started was told already, or is old news.
          const entry = open.get(ask.id) ?? { due: ask.since + WAIT_MS, told: ask.since < startedAt }
          open.set(ask.id, entry)
          if (!entry.told && entry.due <= now) {
            entry.told = true
            notices.push({ kind: 'waiting', item: item.key, title: item.title, body: ask.question, tag: item.key })
          } else if (!entry.told) next = Math.min(next ?? Infinity, entry.due)
        }
        const was = before?.items[item.key]
        if ((item.kind === 'task' || item.kind === 'goal') && item.state === 'done' && was && was.state !== 'done') {
          notices.push({ kind: 'done', item: item.key, title: item.title, body: item.line || '完成了', tag: item.key })
        }
      }
      for (const id of open.keys()) if (!asks.has(id)) open.delete(id)
      if (before?.night.active && !state.night.active) {
        const waiting = state.lists.factory.waiting.length
        notices.push({ kind: 'night', item: null, title: '夜班結束了', body: waiting ? `有 ${waiting} 件事等你決定` : '沒有事要你處理', tag: 'night' })
      }
      before = state
      return { notices, next }
    },
  }
}
