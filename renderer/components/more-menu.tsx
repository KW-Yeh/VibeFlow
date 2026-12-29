import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence } from 'motion/react'
import { ChevronDown, Lightbulb, type LucideIcon } from 'lucide-react'

import { TasteProposalsDialog, cardlessProposals } from '@/components/taste-proposals-dialog'
import type { BoardView } from '@/components/ui/view-tabs'
import { useAttention } from '@/lib/attention-context'
import { cn } from '@/lib/utils'

export interface MoreEntry {
  id: string
  label: string
  icon: LucideIcon
  /** A count or a tag drawn after the label. */
  badge?: string | number
  /** How many things there wait for the person; said on the 更多 tab as well. */
  waiting?: number
  /** A page: choosing it switches there and the 更多 tab names it. */
  page?: BoardView
  /** An action that is not a page (start the night shift, open the reports). */
  onSelect?: () => void
  disabled?: boolean
  title?: string
}

/** The menu's width (`w-48`) and the room it keeps to the edge of the window. */
const MENU_WIDTH = 192
const EDGE = 8

/** What the page puts under 更多; provided once by the home page. */
export const MoreMenuContext = createContext<MoreEntry[]>([])

export function MoreMenu({ value, onChange }: { value: BoardView; onChange: (next: BoardView) => void }) {
  const shared = useContext(MoreMenuContext)
  const proposals = cardlessProposals(useAttention().items).length
  const [proposalsOpen, setProposalsOpen] = useState(false)
  const entries: MoreEntry[] = proposals > 0
    ? [...shared, { id: 'taste-proposals', label: '品味提案', icon: Lightbulb, badge: proposals, onSelect: () => setProposalsOpen(true) }]
    : shared
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  // On a phone's width the tab can stand near the right edge, once the ones before it carry counts.
  const [left, setLeft] = useState(0)
  const toggle = () => {
    const at = rootRef.current?.getBoundingClientRect().left ?? 0
    setLeft(Math.max(EDGE - at, Math.min(0, window.innerWidth - EDGE - MENU_WIDTH - at)))
    setOpen((v) => !v)
  }
  const current = entries.find((entry) => entry.page === value)
  const waiting = entries.reduce((sum, entry) => sum + (entry.waiting ?? 0), 0)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])

  const choose = (entry: MoreEntry) => {
    setOpen(false)
    if (entry.page) onChange(entry.page)
    else entry.onSelect?.()
  }

  return (
    <div
      ref={rootRef}
      className="relative flex items-stretch"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          setOpen(false)
        }
      }}
    >
      <button
        type="button"
        role="tab"
        aria-selected={Boolean(current)}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className={cn(
          'flex items-center gap-1 px-1 text-sm font-medium outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
          current ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
        )}
      >
        {current ? (
          <>
            <current.icon aria-hidden="true" className="size-4 shrink-0" />
            {current.label}
          </>
        ) : (
          '更多'
        )}
        {waiting > 0 && (
          <>
            <span aria-hidden="true" className="rounded-full bg-warning/15 px-1.5 text-xs leading-4 tabular-nums text-warning">{waiting}</span>
            <span className="sr-only">，{waiting} 件等你</span>
          </>
        )}
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0" />
      </button>
      {open && (
        <div role="menu" aria-label="更多" style={{ left }} className="absolute top-full z-50 mt-1 w-48 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl">
          {entries.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="menuitem"
              disabled={entry.disabled}
              title={entry.title}
              onClick={() => choose(entry)}
              className={cn(
                'flex h-8 w-full items-center gap-2 rounded-md px-2 text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none disabled:opacity-50',
                entry.page === value && 'bg-accent text-foreground'
              )}
            >
              <entry.icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-left">{entry.label}</span>
              {Boolean(entry.waiting) && <span className="shrink-0 text-xs tabular-nums text-warning">{entry.waiting} 等你</span>}
              {entry.badge !== undefined && (
                <span className="shrink-0 rounded-xs bg-primary/15 px-1 py-px text-[10px] font-medium leading-none text-primary">{entry.badge}</span>
              )}
            </button>
          ))}
        </div>
      )}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {proposalsOpen && <TasteProposalsDialog onClose={() => setProposalsOpen(false)} />}
        </AnimatePresence>,
        document.body
      )}
    </div>
  )
}
