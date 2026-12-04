import { useEffect, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react'
import { GripVertical } from 'lucide-react'
import type { CellIndex, DropTarget, LayoutCell } from '@/lib/types'
import { moveCell } from '@/lib/terminal-layout'
import { cn } from '@/lib/utils'

const DRAG_TYPE = 'application/x-vibeflow-terminal'

export interface DragHandleProps {
  draggable: true
  onDragStart: (event: DragEvent) => void
  onDragEnd: () => void
}

function placement(cell: LayoutCell): CSSProperties {
  const col = (cell.cell % 2) + 1
  const row = cell.group * 2 + Math.floor(cell.cell / 2) + 1
  const colSpan = cell.span === 'row' || cell.span === 'all' ? 2 : 1
  const rowSpan = cell.span === 'col' || cell.span === 'all' ? 2 : 1
  return { gridColumn: `${col} / span ${colSpan}`, gridRow: `${row} / span ${rowSpan}` }
}

const CELL_ZONES: Array<{ cell: CellIndex; style: CSSProperties }> = [
  { cell: 0, style: { left: 0, top: 0, width: '50%', height: '50%' } },
  { cell: 1, style: { left: '50%', top: 0, width: '50%', height: '50%' } },
  { cell: 2, style: { left: 0, top: '50%', width: '50%', height: '50%' } },
  { cell: 3, style: { left: '50%', top: '50%', width: '50%', height: '50%' } },
]

const EDGE_ZONES: Array<{ edge: 'top' | 'bottom' | 'left' | 'right'; label: string; style: CSSProperties }> = [
  { edge: 'top', label: '佔滿上方兩格', style: { left: 'calc(50% - 20px)', top: 0, width: 40, height: '50%' } },
  { edge: 'bottom', label: '佔滿下方兩格', style: { left: 'calc(50% - 20px)', top: '50%', width: 40, height: '50%' } },
  { edge: 'left', label: '佔滿左側兩格', style: { left: 0, top: 'calc(50% - 20px)', width: '50%', height: 40 } },
  { edge: 'right', label: '佔滿右側兩格', style: { left: '50%', top: 'calc(50% - 20px)', width: '50%', height: 40 } },
]

/** A drag handle for one pane; `onDragKey` hears which pane is being dragged. */
export function dragHandleFor(sessionKey: string, onDragKey: (key: string | null) => void): DragHandleProps {
  return {
    draggable: true,
    onDragStart: (event) => {
      event.dataTransfer.setData(DRAG_TYPE, sessionKey)
      event.dataTransfer.effectAllowed = 'move'
      onDragKey(sessionKey)
    },
    onDragEnd: () => onDragKey(null),
  }
}

const sameTarget = (a: DropTarget | null, b: DropTarget) =>
  !!a && a.group === b.group && ('cell' in a ? 'cell' in b && a.cell === b.cell : 'edge' in b && a.edge === b.edge)

/**
 * Terminals laid out in groups of four cells. Children keep their place in the
 * DOM order while their cell changes, so a move never remounts a terminal.
 */
export function QuadrantGrid({
  cells,
  order,
  rowHeight,
  renderPane,
  onChange,
  className,
  dragKey: controlledDragKey,
  onDragKeyChange,
}: {
  cells: LayoutCell[]
  /** Session keys in a stable order: the order children are rendered in. */
  order: string[]
  /** Fixed row height in px (the 終端機 page); absent = the rows share the height. */
  rowHeight?: number
  renderPane: (sessionKey: string, handle: DragHandleProps) => ReactNode
  onChange: (cells: LayoutCell[]) => void
  className?: string
  /** The pane being dragged, when its handle lives outside `renderPane`. */
  dragKey?: string | null
  onDragKeyChange?: (key: string | null) => void
}) {
  const [ownDragKey, setOwnDragKey] = useState<string | null>(null)
  const dragKey = controlledDragKey !== undefined ? controlledDragKey : ownDragKey
  const setDragKey = onDragKeyChange ?? setOwnDragKey
  const [hover, setHover] = useState<DropTarget | null>(null)
  useEffect(() => {
    if (!dragKey) setHover(null)
  }, [dragKey])
  const groups = Math.max(1, ...cells.map((c) => c.group + 1))
  const byKey = new Map(cells.map((c) => [c.sessionKey, c]))

  const handle = (sessionKey: string): DragHandleProps => dragHandleFor(sessionKey, setDragKey)

  const zoneEvents = (target: DropTarget) => {
    const next = dragKey ? moveCell(cells, dragKey, target) : null
    return {
      onDragOver: (event: DragEvent) => {
        if (!next) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        if (!sameTarget(hover, target)) setHover(target)
      },
      onDragLeave: () => { if (sameTarget(hover, target)) setHover(null) },
      onDrop: (event: DragEvent) => {
        event.preventDefault()
        setDragKey(null)
        setHover(null)
        if (next) onChange(next)
      },
      valid: Boolean(next),
    }
  }

  return (
    <div
      className={cn('grid min-h-0 w-full grid-cols-2 gap-2', rowHeight === undefined && 'h-full', className)}
      style={rowHeight === undefined
        ? { gridTemplateRows: `repeat(${groups * 2}, minmax(0, 1fr))` }
        : { gridAutoRows: `${rowHeight}px` }}
    >
      {order.filter((key) => byKey.has(key)).map((key) => (
        <div key={key} data-quadrant-pane={key} className="flex min-h-0 min-w-0 flex-col" style={placement(byKey.get(key)!)}>
          {renderPane(key, handle(key))}
        </div>
      ))}
      {dragKey && Array.from({ length: groups }, (_, group) => (
        <div
          key={`zones-${group}`}
          className="relative z-20"
          style={{ gridColumn: '1 / span 2', gridRow: `${group * 2 + 1} / span 2` }}
        >
          {CELL_ZONES.map(({ cell, style }) => {
            const target = { group, cell }
            const { valid, ...events } = zoneEvents(target)
            return (
              <div
                key={`cell-${cell}`}
                aria-label={`放到第 ${cell + 1} 格`}
                className={cn('absolute rounded-md p-1', !valid && 'cursor-not-allowed')}
                style={style}
                {...events}
              >
                <div className={cn('size-full rounded-md border-2 border-dashed border-transparent', sameTarget(hover, target) && 'border-primary bg-primary/15')} />
              </div>
            )
          })}
          {EDGE_ZONES.map(({ edge, label, style }) => {
            const target = { group, edge }
            const { valid, ...events } = zoneEvents(target)
            return (
              <div
                key={`edge-${edge}`}
                aria-label={label}
                className={cn('absolute z-10 flex items-center justify-center', !valid && 'pointer-events-none opacity-0')}
                style={style}
                {...events}
              >
                <div className={cn('rounded-md bg-primary/40', edge === 'top' || edge === 'bottom' ? 'h-3/4 w-1.5' : 'h-1.5 w-3/4', sameTarget(hover, target) && 'bg-primary')} />
              </div>
            )
          })}
        </div>
      ))}
    </div>
  )
}

export function DragGrip({ handle, label }: { handle: DragHandleProps; label: string }) {
  return (
    <span
      {...handle}
      role="button"
      tabIndex={-1}
      aria-label={label}
      title="拖拉以移動位置"
      className="flex shrink-0 cursor-grab items-center rounded-sm p-0.5 text-muted-foreground hover:text-foreground active:cursor-grabbing"
    >
      <GripVertical className="size-4" />
    </span>
  )
}
