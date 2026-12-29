/*
 * Where the person is, kept in the browser's history so that the back button
 * and swiping back close what is open. A screen belongs to one computer: an
 * entry left over from another one reads as that tab's start.
 */
import type { ItemKey } from '../../core/src/remote/protocol'

export type Tab = 'now' | 'board' | 'factory' | 'agents'
export type Screen =
  | { name: 'detail'; item: ItemKey; reply?: boolean }
  | { name: 'read'; item: ItemKey; what: 'spec' | 'report'; seq?: number; label?: string }
  | { name: 'terminal'; item: ItemKey }
  | { name: 'settings' }
  | { name: 'pair' }
  | { name: 'hosts' }
  | { name: 'create' }

export interface Place {
  tab: Tab
  room: string | null
  stack: Screen[]
}

const listeners = new Set<() => void>()
let place: Place = { tab: 'now', room: null, stack: [] }

const read = (): Place | null => (history.state as { vibeflow?: Place } | null)?.vibeflow ?? null

function show(next: Place, how: 'push' | 'replace' | 'none'): void {
  place = next
  if (how !== 'none') history[how === 'push' ? 'pushState' : 'replaceState']({ vibeflow: next }, '', '/')
  for (const listener of listeners) listener()
}

export const nav = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  get: (): Place => place,
  /** Once the computers are known. A reload keeps its place. */
  start(room: string | null): void {
    const saved = read()
    show(saved && saved.room === room ? saved : { tab: 'now', room, stack: [] }, 'replace')
    addEventListener('popstate', () => {
      const back = read()
      show(back && back.room === place.room ? back : { tab: back?.tab ?? place.tab, room: place.room, stack: [] }, 'none')
    })
  },
  tab: (tab: Tab): void => show({ ...place, tab, stack: [] }, 'replace'),
  push: (screen: Screen): void => show({ ...place, stack: [...place.stack, screen] }, 'push'),
  replace: (screen: Screen): void => show({ ...place, stack: [...place.stack.slice(0, -1), screen] }, 'replace'),
  back(): void {
    if (place.stack.length) history.back()
  },
  /** To the start of the tab, then on to `room`. Resolves once the history is there. */
  async home(room: string | null = place.room): Promise<void> {
    const depth = place.stack.length
    if (depth) {
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); removeEventListener('popstate', done); resolve() }
        const timer = setTimeout(done, 500)
        addEventListener('popstate', done)
        history.go(-depth)
      })
    }
    show({ tab: place.tab, room, stack: [] }, 'replace')
  },
}
