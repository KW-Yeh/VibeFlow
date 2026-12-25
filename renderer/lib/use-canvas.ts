import { useEffect, useState, useSyncExternalStore } from 'react'

import { factoryLists } from '../../packages/core/src/factory-view'
import { canvasApi } from '@/lib/api'
import type { CanvasState } from '@/lib/types'
import { CONNECTION_EVENT } from '@/lib/web-bridge'

interface Feed {
  state: CanvasState | null
  error: string | null
  /** How many plans and tasks wait for the person. */
  waiting: number
}

const EMPTY: Feed = { state: null, error: null, waiting: 0 }

// One subscription for the whole page: the factory, its tab and the page title read the same copy,
// and only what reads it renders again.
let feed = EMPTY
let connected = false
/** Pushes so far: an answer asked for before one of them is older than it. */
let pushes = 0
const listeners = new Set<() => void>()

function publish(next: Partial<Feed>): void {
  feed = { ...feed, ...next }
  for (const listener of listeners) listener()
}

const show = (state: CanvasState) => publish({ state, error: null, waiting: factoryLists(state).waiting.length })

function connect(): void {
  const api = canvasApi()
  if (!api) return
  connected = true
  api.onChanged((state) => {
    pushes += 1
    show(state)
  })
  const load = () => {
    const before = pushes
    void api.state().then((state) => { if (before === pushes) show(state) }, (err: unknown) => publish({ error: errorText(err) }))
  }
  // Changes made while disconnected were pushed to nobody.
  window.addEventListener(CONNECTION_EVENT, (e) => { if ((e as CustomEvent<{ connected: boolean }>).detail.connected) load() })
  load()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!connected) connect()
  return () => { listeners.delete(listener) }
}

/** The factory as core holds it, kept current from `canvas:changed`; null until loaded or without a bridge. */
export const useCanvasState = (): Feed => useSyncExternalStore(subscribe, () => feed, () => EMPTY)

/** How many things in the factory wait for the person. */
export const useFactoryWaiting = (): number => useSyncExternalStore(subscribe, () => feed.waiting, () => 0)

/** Whether the page still has its socket to core; the banner that says so is the app's. */
export function useConnected(): boolean {
  const [online, setOnline] = useState(true)
  useEffect(() => {
    const onChange = (e: Event) => setOnline((e as CustomEvent<{ connected: boolean }>).detail.connected)
    window.addEventListener(CONNECTION_EVENT, onChange)
    return () => window.removeEventListener(CONNECTION_EVENT, onChange)
  }, [])
  return online
}

/** A clock for「N 分」labels: once a minute is enough. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))
