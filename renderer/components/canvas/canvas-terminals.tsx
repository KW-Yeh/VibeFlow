import { useEffect, useState, type ReactNode } from 'react'

import { TaskTerminal } from '@/components/task-terminal'
import { cn } from '@/lib/utils'

export interface PoolEntry {
  /** The canvas session key. */
  key: string
  /** The research or task it belongs to. */
  ownerId: string
}

/**
 * Every canvas terminal opened since the page loaded stays mounted here, hidden
 * when it is not the one shown: closing the drawer, switching its tab or
 * widening it must not remount it (AC-11). Entries go when their session is no longer one
 * the canvas holds (`live`).
 */
export function CanvasTerminals({
  current,
  live,
  visible,
  empty,
  toolbar,
  readOnly = false,
}: {
  current: PoolEntry | null
  /** Keys whose sessions the canvas still holds. */
  live: ReadonlySet<string>
  visible: boolean
  /** Shown when there is no session to attach to. */
  empty: string
  /** What it is and what one can do with it, in the terminal's own toolbar. */
  toolbar?: ReactNode
  /** The one shown can be watched but not typed into. */
  readOnly?: boolean
}) {
  const [pool, setPool] = useState<PoolEntry[]>([])
  useEffect(() => {
    setPool((prev) => {
      const kept = prev.filter((e) => live.has(e.key) || e.key === current?.key)
      if (current && !kept.some((e) => e.key === current.key)) kept.push(current)
      return kept.length === prev.length && kept.every((e, i) => e === prev[i]) ? prev : kept
    })
  }, [current, live])

  return (
    <div className="relative min-h-0 flex-1">
      {pool.map((entry) => {
        const shown = visible && entry.key === current?.key
        return (
          <div key={entry.key} className={cn('absolute inset-0 flex flex-col', !shown && 'hidden')} data-canvas-terminal={entry.key}>
            <TaskTerminal taskId={entry.ownerId} sessionKey={entry.key} cwd={null} attach readOnly={shown && readOnly} active={shown} frameless toolbarStart={entry.key === current?.key ? toolbar ?? null : null} />
          </div>
        )
      })}
      {!current && (
        <p className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
          {empty}
        </p>
      )}
    </div>
  )
}
