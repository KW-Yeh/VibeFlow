import { useEffect, useRef, useState } from 'react'

import { prPollTargets, type PrPollEntry } from '@/lib/attention'
import { getPrPanel } from '@/lib/api'
import type { BoardState, PrPanel } from '@/lib/types'

const TICK_MS = 15_000
const MAX_IN_FLIGHT = 2

/** The PR of every card the queue watches, so a comment on a card nobody has selected still reaches 等你. */
export function usePrComments(board: Pick<BoardState, 'in_progress' | 'done'>): Record<string, PrPanel | null> {
  const [prs, setPrs] = useState<Record<string, PrPanel | null>>({})
  const boardRef = useRef(board)
  boardRef.current = board
  const entries = useRef<Record<string, PrPollEntry | undefined>>({})
  const inFlight = useRef(new Set<string>())

  useEffect(() => {
    let active = true
    const ask = async (id: string) => {
      inFlight.current.add(id)
      entries.current[id] = { ...entries.current[id], at: Date.now() }
      try {
        const result = await getPrPanel(id)
        if (!active || !result) return
        if (result.status === 'ok') {
          const open = result.pr.state === 'open' || result.pr.state === 'draft'
          entries.current[id] = { at: Date.now(), result: open ? 'pr' : 'closed' }
          setPrs((current) => ({ ...current, [id]: result.pr }))
        } else if (result.status === 'error') {
          entries.current[id] = { at: Date.now(), result: 'error' }
        } else {
          entries.current[id] = { at: Date.now(), result: 'no-pr' }
          setPrs((current) => (current[id] === null || !(id in current) ? current : { ...current, [id]: null }))
        }
      } catch {
        entries.current[id] = { at: Date.now(), result: 'error' }
      } finally {
        inFlight.current.delete(id)
      }
    }
    const tick = () => {
      if (document.hidden) return
      const live = new Set([...boardRef.current.in_progress, ...boardRef.current.done].map((t) => t.id))
      for (const id of Object.keys(entries.current)) if (!live.has(id)) delete entries.current[id]
      const due = prPollTargets(boardRef.current, entries.current, Date.now()).filter((id) => !inFlight.current.has(id))
      for (const id of due.slice(0, MAX_IN_FLIGHT - inFlight.current.size)) void ask(id)
    }
    tick()
    const timer = window.setInterval(tick, TICK_MS)
    document.addEventListener('visibilitychange', tick)
    return () => {
      active = false
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])

  return prs
}
