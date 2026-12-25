import { useCallback, useMemo, useState } from 'react'

import { useDismissible } from '@/components/board-columns'
import { PrChip, PrDetails } from '@/components/pr-status-panel'
import { canvasApi } from '@/lib/api'
import { CANVAS_SEEN_PREFIX, useSeenPrComments } from '@/lib/seen-pr-comments'
import type { CanvasTask } from '@/lib/types'
import { usePrPanel, type PrPanelHandle } from '@/lib/use-pr-panel'

/** Whether a canvas task has, or can still get, a PR to show. */
export const canvasTaskHasPr = (task: CanvasTask) => Boolean(task.pr || (task.status !== 'done' && task.branch && task.provisionedAt))

/**
 * The card's PR chip for a canvas task (D23). Refreshing also makes a task
 * watching its PR check now instead of at the watcher's next poll.
 */
export function CanvasPrChip({ task }: { task: CanvasTask }) {
  const taskId = task.id
  const key = `${CANVAS_SEEN_PREFIX}${taskId}`
  const loader = useCallback(
    (force: boolean) => canvasApi()?.prPanel({ taskId, force }) ?? Promise.resolve(null),
    [taskId]
  )
  const pr = usePrPanel(key, loader)
  const refresh = pr.refresh
  const panel = useMemo<PrPanelHandle>(() => ({
    ...pr,
    refresh: () => {
      refresh()
      void canvasApi()?.checkPr(taskId).catch(() => undefined)
    },
  }), [pr, refresh, taskId])
  const seen = useSeenPrComments()[key]
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const ref = useDismissible(open, close)

  return (
    <div ref={ref} className="relative flex min-w-0 justify-end">
      <PrChip panel={panel} seen={seen} expanded={open} onToggle={() => setOpen((v) => !v)} canHavePr />
      {open && (
        <PrDetails
          taskId={key}
          panel={panel}
          seen={seen}
          onMarkReady={async () => {
            await canvasApi()?.markPrReady(taskId)
          }}
        />
      )}
    </div>
  )
}
