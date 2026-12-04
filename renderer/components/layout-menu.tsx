import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { PanelsTopLeft } from 'lucide-react'
import { IconButton } from '@/components/ui/icon-button'
import { GRID_PRESETS, type GridArea, type GridPreset, type HalfSide } from '@/lib/workspace-grid'
import { cn } from '@/lib/utils'

const MOVES: { side: HalfSide; label: string; area: Pick<GridArea, 'col' | 'row' | 'cols' | 'rows'> }[] = [
  { side: 'left', label: '靠左', area: { col: 1, row: 1, cols: 1, rows: 2 } },
  { side: 'right', label: '靠右', area: { col: 2, row: 1, cols: 1, rows: 2 } },
  { side: 'top', label: '靠上', area: { col: 1, row: 1, cols: 2, rows: 1 } },
  { side: 'bottom', label: '靠下', area: { col: 1, row: 2, cols: 2, rows: 1 } },
]

const FILLS: GridPreset[] = ['full', 'lr', 'l1r2', 'quad']

const areaStyle = (a: Pick<GridArea, 'col' | 'row' | 'cols' | 'rows'>): CSSProperties => ({
  gridColumn: `${a.col} / span ${a.cols}`,
  gridRow: `${a.row} / span ${a.rows}`,
})

const ITEM = 'flex h-11 items-center justify-center rounded-md outline-none transition-colors motion-reduce:transition-none hover:bg-accent'

/** A pane's layout menu: move this card to a half of its group, or arrange the whole group. */
export function LayoutMenu({
  groupNumber,
  preset,
  auto,
  onMove,
  onPreset,
  onApplyAll,
  onResetAuto,
}: {
  groupNumber: number
  preset: GridPreset
  auto: boolean
  onMove: (side: HalfSide) => void
  onPreset: (preset: GridPreset) => void
  onApplyAll: () => void
  onResetAuto: () => void
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])

  const pick = (action: () => void) => () => {
    setOpen(false)
    action()
  }

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          setOpen(false)
        }
      }}
    >
      <IconButton
        aria-label="版面"
        aria-haspopup="menu"
        aria-expanded={open}
        title="版面"
        className={cn('p-1', open && 'bg-accent text-foreground')}
        onClick={() => setOpen((v) => !v)}
      >
        <PanelsTopLeft className="size-4" />
      </IconButton>
      {open && (
        <div
          role="menu"
          aria-label="版面"
          className="absolute right-0 top-full z-50 mt-1 w-64 space-y-1.5 rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-xl"
        >
          <div className="px-1 text-xs text-muted-foreground">移動與調整大小</div>
          <div className="grid grid-cols-4 gap-1">
            {MOVES.map((move) => (
              <button key={move.side} type="button" role="menuitem" aria-label={move.label} title={move.label} onClick={pick(() => onMove(move.side))} className={cn(ITEM, 'focus-visible:ring-[3px] focus-visible:ring-ring/50')}>
                <span className="grid h-5 w-7 grid-cols-2 grid-rows-2 rounded-xs border-[1.5px] border-foreground p-0.5">
                  <span className="rounded-[1px] bg-foreground" style={areaStyle(move.area)} />
                </span>
              </button>
            ))}
          </div>
          <div className="my-1 h-px bg-border" />
          <div className="px-1 text-xs text-muted-foreground">填充與排列（第 {groupNumber} 組）</div>
          <div className="grid grid-cols-4 gap-1">
            {FILLS.map((id) => {
              const current = !auto && preset === id
              return (
                <button
                  key={id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={current}
                  aria-label={GRID_PRESETS[id].name}
                  title={GRID_PRESETS[id].name}
                  onClick={pick(() => onPreset(id))}
                  className={cn(ITEM, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', current && 'bg-primary/15')}
                >
                  <span className="grid h-5 w-7 grid-cols-2 grid-rows-2 gap-0.5">
                    {GRID_PRESETS[id].areas.map((a) => (
                      <span key={a.label} className={cn('rounded-[1px]', current ? 'bg-primary' : 'bg-foreground')} style={areaStyle(a)} />
                    ))}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="my-1 h-px bg-border" />
          <button type="button" role="menuitem" onClick={pick(onApplyAll)} className={cn(ITEM, 'h-8 w-full justify-start px-2 text-sm focus-visible:ring-[3px] focus-visible:ring-ring/50')}>
            把這組的版面套用到所有組
          </button>
          <button type="button" role="menuitem" onClick={pick(onResetAuto)} className={cn(ITEM, 'h-8 w-full justify-start px-2 text-sm focus-visible:ring-[3px] focus-visible:ring-ring/50')}>
            恢復自動版面
          </button>
        </div>
      )}
    </div>
  )
}
