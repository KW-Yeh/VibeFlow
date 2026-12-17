import { useEffect, useState } from 'react'

import { canvasApi } from '@/lib/api'
import type { CanvasState } from '@/lib/types'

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
    api.state().then(
      (next) => { if (active) setState(next) },
      (err: unknown) => { if (active) setError(err instanceof Error ? err.message : String(err)) }
    )
    return () => {
      active = false
      off()
    }
  }, [enabled])
  return { state, error }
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
