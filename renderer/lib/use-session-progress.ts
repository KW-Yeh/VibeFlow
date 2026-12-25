import { useCallback, useSyncExternalStore } from 'react'

import { canvasApi, onProgressUpdate } from '@/lib/api'
import type { TaskProgress } from '@/lib/types'
import { CONNECTION_EVENT } from '@/lib/web-bridge'

// What each factory session is doing, by session key. Kept here rather than in
// the page's state, so an update renders the one row that shows it.
const known = new Map<string, TaskProgress>()
const listeners = new Map<string, Set<() => void>>()
let following = false

function put(key: string, value: TaskProgress): void {
  known.set(key, value)
  for (const listener of listeners.get(key) ?? []) listener()
}

/** Ask once; a push that arrives meanwhile is newer than the answer. */
function ask(key: string): void {
  void canvasApi()?.progress(key).then((value) => { if (value && !known.has(key)) put(key, value) }, () => undefined)
}

function follow(): void {
  if (following) return
  following = true
  onProgressUpdate(({ taskId, progress }) => { if (taskId.startsWith('canvas_')) put(taskId, progress) })
  // What happened while disconnected was pushed to nobody.
  window.addEventListener(CONNECTION_EVENT, (e) => {
    if (!(e as CustomEvent<{ connected: boolean }>).detail.connected) return
    known.clear()
    for (const key of listeners.keys()) ask(key)
  })
}

/** What the session is doing now, read by core from its transcript; null while nothing is known. */
export function useSessionProgress(key: string | null): TaskProgress | null {
  const subscribe = useCallback((listener: () => void) => {
    if (!key) return () => undefined
    follow()
    const mine = listeners.get(key) ?? new Set()
    listeners.set(key, mine.add(listener))
    // Opened in the middle of its work: ask once, the updates follow.
    if (!known.has(key)) ask(key)
    return () => {
      mine.delete(listener)
      if (!mine.size) listeners.delete(key)
    }
  }, [key])
  return useSyncExternalStore(subscribe, () => (key ? known.get(key) ?? null : null), () => null)
}
