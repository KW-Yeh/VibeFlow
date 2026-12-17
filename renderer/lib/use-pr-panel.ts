import { useCallback, useEffect, useRef, useState } from 'react'
import { getPrPanel } from '@/lib/api'
import type { PrPanel, PrPanelResult } from '@/lib/types'

/** Same pace as the pr-watch mod. */
export const PR_POLL_MS = 60_000

export interface PrPanelState {
  /** Null until the first answer. */
  status: PrPanelResult['status'] | null
  /** The last PR that loaded; kept through a failed refresh. */
  pr: PrPanel | null
  /** When `pr` was fetched. */
  fetchedAt: number | null
  error: { message: string; at: number } | null
  loading: boolean
}

export type PrPanelHandle = PrPanelState & { refresh: () => void }

const INITIAL: PrPanelState = { status: null, pr: null, fetchedAt: null, error: null, loading: false }

// Without a PR the summary waits for the person to ask again, so idle cards send no requests.
function polls(state: PrPanelState): boolean {
  if (state.pr) return state.pr.state === 'open' || state.pr.state === 'draft'
  return state.status === 'error'
}

export type PrPanelLoader = (force: boolean) => Promise<PrPanelResult | null>

/** `key` names whose PR this is; `loader` fetches it (default: the board card `key`). */
export function usePrPanel(key: string, loader?: PrPanelLoader): PrPanelHandle {
  const taskId = key
  const loaderRef = useRef(loader)
  loaderRef.current = loader
  const [state, setState] = useState<PrPanelState>(INITIAL)
  const stateRef = useRef(state)
  stateRef.current = state
  const lastAttempt = useRef(0)
  const inFlight = useRef(false)

  const load = useCallback(
    async (force: boolean) => {
      if (inFlight.current) return
      inFlight.current = true
      lastAttempt.current = Date.now()
      setState((s) => ({ ...s, loading: true }))
      try {
        const result = loaderRef.current ? await loaderRef.current(force) : await getPrPanel(taskId, { force })
        setState((s): PrPanelState => {
          if (!result) return { ...s, loading: false }
          switch (result.status) {
            case 'ok':
              return { status: 'ok', pr: result.pr, fetchedAt: result.fetchedAt, error: null, loading: false }
            case 'no-pr':
              return { status: 'no-pr', pr: null, fetchedAt: result.fetchedAt, error: null, loading: false }
            case 'error':
              return { ...s, status: s.pr ? s.status : 'error', error: { message: result.error, at: result.fetchedAt }, loading: false }
            default:
              return { ...INITIAL, status: result.status }
          }
        })
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        setState((s) => ({ ...s, error: { message, at: Date.now() }, loading: false }))
      } finally {
        inFlight.current = false
      }
    },
    [taskId]
  )

  useEffect(() => {
    setState(INITIAL)
    void load(false)
    const tick = () => {
      if (document.hidden || !polls(stateRef.current)) return
      if (Date.now() - lastAttempt.current >= PR_POLL_MS) void load(false)
    }
    const timer = window.setInterval(tick, PR_POLL_MS / 4)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [load])

  const refresh = useCallback(() => void load(true), [load])
  return { ...state, refresh }
}
