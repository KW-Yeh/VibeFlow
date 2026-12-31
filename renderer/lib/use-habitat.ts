import { useCallback, useEffect, useRef, useState } from 'react'

import type { ThreadView } from '../../packages/agent-server/src/types'
import type { HabitatSnapshot } from '../../packages/core/src/habitat'
import type { HabitatTheme } from '../../packages/core/src/habitat-theme'
import { habitatApi } from '@/lib/api'
import { errorText } from '@/lib/use-canvas'
import { CONNECTION_EVENT } from '@/lib/web-bridge'

/** The API, or the reason there is none, for calls whose failure is shown. */
export function habitat() {
  const api = habitatApi()
  if (!api) throw new Error('未連線到 VibeFlow core')
  return api
}

interface Pushing<T> {
  state(): Promise<T>
  onChanged(callback: (next: T) => void): () => void
}

/** A state its owner holds and pushes; null until loaded. `find` must be the same function every time. */
export function usePushed<T>(find: () => Pushing<T> | null): { state: T | null; error: string | null } {
  const [state, setState] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const api = find()
    if (!api) {
      setError('未連線到 VibeFlow core')
      return
    }
    let mounted = true
    let pushes = 0
    const show = (next: T) => {
      setState(next)
      setError(null)
    }
    const off = api.onChanged((next) => {
      pushes += 1
      show(next)
    })
    // An answer asked for before a push is older than it.
    const load = () => {
      const before = pushes
      void api.state().then((next) => { if (mounted && before === pushes) show(next) }, (err: unknown) => { if (mounted) setError(errorText(err)) })
    }
    const onConnection = (e: Event) => { if ((e as CustomEvent<{ connected: boolean }>).detail.connected) load() }
    window.addEventListener(CONNECTION_EVENT, onConnection)
    load()
    return () => {
      mounted = false
      off()
      window.removeEventListener(CONNECTION_EVENT, onConnection)
    }
  }, [find])
  return { state, error }
}

/** The habitat's themes and characters as core holds them. */
export const useHabitat = () => usePushed<HabitatSnapshot>(habitatApi)

export interface DrawnTheme {
  id: string
  revision: number
  theme: HabitatTheme
  models: Readonly<Record<string, string>>
}

/** The theme on screen. The one before stays until the next has arrived. */
export function useDrawnTheme(state: HabitatSnapshot | null): { drawn: DrawnTheme | null; error: string | null } {
  const [drawn, setDrawn] = useState<DrawnTheme | null>(null)
  const [error, setError] = useState<string | null>(null)
  const id = state?.activeTheme
  const revision = state?.themes.find((t) => t.id === id)?.revision
  useEffect(() => {
    if (!id) return
    let current = true
    void habitatApi()?.readTheme(id).then(
      (next) => {
        if (!current) return
        setError(next ? null : '找不到這個主題的檔案')
        if (next) setDrawn({ id, ...next })
      },
      (err: unknown) => { if (current) setError(errorText(err)) }
    )
    return () => { current = false }
  }, [id, revision])
  return { drawn, error }
}

const SEEN = 'vibeflow:agents:seen'

/** Rooms with something the person has not looked at, on this browser. `open` is the one on screen now. */
export function useUnread(rooms: readonly ThreadView[], open: string | null): ReadonlySet<string> {
  const [seen, setSeen] = useState<Record<string, number>>({})
  useEffect(() => {
    try {
      setSeen(JSON.parse(localStorage.getItem(SEEN) ?? '{}') as Record<string, number>)
    } catch {
      // Nothing usable was kept: everything is new.
    }
  }, [])
  const revision = rooms.find((r) => r.id === open)?.revision
  useEffect(() => {
    if (!open || revision === undefined) return
    const look = () => {
      if (document.hidden) return
      setSeen((prev) => {
        if (prev[open] === revision) return prev
        const next = { ...prev, [open]: revision }
        try {
          localStorage.setItem(SEEN, JSON.stringify(next))
        } catch {
          // Private browsing: it is only remembered until the page closes.
        }
        return next
      })
    }
    look()
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [open, revision])
  return new Set(rooms.filter((r) => r.id !== open && r.revision > (seen[r.id] ?? 0)).map((r) => r.id))
}

/** One thing at a time that the host is asked to do, and why it failed. */
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  /** Whether it worked. */
  const run = useCallback(async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      await work()
      return true
    } catch (err) {
      if (mounted.current) setError(errorText(err))
      return false
    } finally {
      if (mounted.current) setBusy(false)
    }
  }, [])
  return { busy, error, run }
}
