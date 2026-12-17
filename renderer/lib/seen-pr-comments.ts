import { useSyncExternalStore } from 'react'
import type { PrComment } from '@/lib/types'

/** Per viewer: for each card, the PR and the newest comment time the person marked read. */
const KEY = 'vibeflow:seen-pr-comments'

export interface SeenPr {
  pr: number
  at: string
}

type Seen = Record<string, SeenPr>

let cache: Seen | null = null
const listeners = new Set<() => void>()

function read(): Seen {
  if (cache) return cache
  cache = {}
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [id, value] of Object.entries(parsed as Record<string, unknown>)) {
        const v = value as Partial<SeenPr> | null
        if (v && typeof v.pr === 'number' && typeof v.at === 'string') cache[id] = { pr: v.pr, at: v.at }
      }
    }
  } catch {
    // Storage blocked: every comment reads as unread.
  }
  return cache
}

function write(next: Seen): void {
  cache = next
  try {
    window.localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    // Kept in memory for this tab.
  }
  for (const listener of listeners) listener()
}

export function isCommentUnread(seen: SeenPr | undefined, pr: number, comment: PrComment): boolean {
  return !seen || seen.pr !== pr || comment.createdAt > seen.at
}

export function unreadCount(seen: SeenPr | undefined, pr: number, comments: PrComment[]): number {
  return comments.filter((c) => isCommentUnread(seen, pr, c)).length
}

export function markPrCommentsSeen(taskId: string, pr: number, comments: PrComment[]): void {
  const newest = comments.reduce((max, c) => (c.createdAt > max ? c.createdAt : max), '')
  if (!newest) return
  const current = read()[taskId]
  if (current && current.pr === pr && current.at >= newest) return
  write({ ...read(), [taskId]: { pr, at: newest } })
}

/** Marks of canvas tasks are kept under this prefix; the board does not know them, so it never prunes them. */
export const CANVAS_SEEN_PREFIX = 'canvas:'

/** Forget cards that are no longer on the board. */
export function pruneSeenPrComments(liveIds: ReadonlySet<string>): void {
  const seen = read()
  const kept = Object.fromEntries(Object.entries(seen).filter(([id]) => liveIds.has(id) || id.startsWith(CANVAS_SEEN_PREFIX)))
  if (Object.keys(kept).length !== Object.keys(seen).length) write(kept)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return
    cache = null
    listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

const EMPTY: Seen = {}

export function useSeenPrComments(): Seen {
  return useSyncExternalStore(subscribe, read, () => EMPTY)
}
