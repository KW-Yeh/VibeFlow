import { useSyncExternalStore } from 'react'

/** Per viewer: for each card, the stop (activity.at) the person has looked at. */
const KEY = 'vibeflow:seen-stops'

type Seen = Record<string, number>

let cache: Seen | null = null
const listeners = new Set<() => void>()

function read(): Seen {
  if (cache) return cache
  cache = {}
  try {
    const raw = typeof window === 'undefined' ? null : window.localStorage.getItem(KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [id, at] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof at === 'number' && Number.isFinite(at)) cache[id] = at
      }
    }
  } catch {
    // Storage blocked: every stop reads as unread until the person opens the card.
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

export function markStopSeen(taskId: string, at: number | undefined): void {
  if (!at) return
  const seen = read()
  if ((seen[taskId] ?? 0) >= at) return
  write({ ...seen, [taskId]: at })
}

/** Forget cards that are no longer on the board. */
export function pruneSeenStops(liveIds: ReadonlySet<string>): void {
  const seen = read()
  const kept = Object.fromEntries(Object.entries(seen).filter(([id]) => liveIds.has(id)))
  if (Object.keys(kept).length !== Object.keys(seen).length) write(kept)
}

export function isStopUnread(seen: Seen, taskId: string, at: number | undefined): boolean {
  return Boolean(at) && (seen[taskId] ?? 0) < (at as number)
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

export function useSeenStops(): Seen {
  return useSyncExternalStore(subscribe, read, () => EMPTY)
}
