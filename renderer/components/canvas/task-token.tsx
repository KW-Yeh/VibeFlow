import { TONE_DOT, TONE_TEXT, type TokenView } from '@/lib/canvas-view'
import type { CanvasTask } from '@/lib/types'
import { cn } from '@/lib/utils'

/** dataTransfer type a canvas task travels under, so nothing else dropped on a node is taken for one. */
export const CANVAS_DRAG_TYPE = 'application/x-vibeflow-canvas-task'

export interface CanvasDrag {
  taskId: string
  /** Where it was picked up: the planning region (to a start node) or a loop (back to planning). */
  from: 'planning' | 'loop'
}

export function TaskToken({
  task,
  view,
  selected,
  draggable,
  onPick,
  onDragTask,
}: {
  task: CanvasTask
  view: TokenView
  selected: boolean
  draggable: boolean
  onPick: () => void
  onDragTask: (drag: CanvasDrag | null) => void
}) {
  return (
    <button
      type="button"
      data-no-pan
      data-canvas-token={task.id}
      draggable={draggable}
      onDragStart={(event) => {
        event.dataTransfer.setData(CANVAS_DRAG_TYPE, task.id)
        event.dataTransfer.effectAllowed = 'move'
        onDragTask({ taskId: task.id, from: 'loop' })
      }}
      onDragEnd={() => onDragTask(null)}
      onClick={onPick}
      className={cn(
        'flex w-full flex-col gap-0.5 rounded-md border px-2 py-1.5 text-left outline-none transition-colors hover:bg-accent motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
        selected ? 'border-primary bg-accent' : view.tone === 'wait' ? 'border-warning/60 bg-muted' : 'border-border bg-muted'
      )}
    >
      <span className="truncate text-xs font-semibold">{task.title}</span>
      <span className={cn('flex items-center gap-1.5 truncate text-[11px]', TONE_TEXT[view.tone])}>
        <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-full', TONE_DOT[view.tone], view.tone === 'run' && 'motion-safe:animate-pulse')} />
        <span className="truncate">{view.label}</span>
      </span>
    </button>
  )
}
