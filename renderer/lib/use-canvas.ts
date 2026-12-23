import { useEffect, useState } from 'react'

import { canvasApi } from '@/lib/api'
import type { CanvasState } from '@/lib/types'
import { CONNECTION_EVENT } from '@/lib/web-bridge'

/** The canvas as core holds it, kept current from `canvas:changed`; null until loaded or without a bridge. */
export function useCanvasState(enabled: boolean): { state: CanvasState | null; error: string | null } {
  const [state, setState] = useState<CanvasState | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!enabled) return
    const api = canvasApi()
    if (!api) return
    let active = true
    const off = api.onChanged((next) => {
      if (active) setState(next)
    })
    const load = () => api.state().then(
      (next) => { if (active) setState(next) },
      (err: unknown) => { if (active) setError(err instanceof Error ? err.message : String(err)) }
    )
    // Changes made while disconnected were pushed to nobody.
    const onConnection = (e: Event) => { if ((e as CustomEvent<{ connected: boolean }>).detail.connected) void load() }
    window.addEventListener(CONNECTION_EVENT, onConnection)
    void load()
    return () => {
      active = false
      window.removeEventListener(CONNECTION_EVENT, onConnection)
      off()
    }
  }, [enabled])
  return { state, error }
}

/** Whether the page still has its socket to core; the banner that says so is the app's. */
export function useConnected(): boolean {
  const [connected, setConnected] = useState(true)
  useEffect(() => {
    const onChange = (e: Event) => setConnected((e as CustomEvent<{ connected: boolean }>).detail.connected)
    window.addEventListener(CONNECTION_EVENT, onChange)
    return () => window.removeEventListener(CONNECTION_EVENT, onChange)
  }, [])
  return connected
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
