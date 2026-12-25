import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Settings } from 'lucide-react'

import { NewTaskButton } from '@/components/new-task-button'
import { RemoteIndicator } from '@/components/remote-indicator'
import { UsageGlance } from '@/components/usage-glance'
import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'

interface MenuEntry {
  label: string
  onSelect: () => void
}

/** What the page header's app-wide buttons do; provided once by the home page. */
export const AppHeaderContext = createContext<{
  onOpenSettings?: () => void
  onOpenRemoteSettings?: () => void
  onOpenRetro?: () => void
  /** The other kind of new work: a board card from the factory's pages, a factory task from the board's. */
  otherNew?: MenuEntry
  nightShift?: ReactNode
}>({})

/** The new-task button's menu: the other kinds of card it can open. */
function NewTaskMenu({ entries }: { entries: MenuEntry[] }) {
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
        aria-label="更多新增方式"
        aria-haspopup="menu"
        aria-expanded={open}
        title="更多新增方式"
        className={cn('size-8', open && 'bg-accent text-foreground')}
        onClick={() => setOpen((v) => !v)}
      >
        <ChevronDown className="size-4" />
      </IconButton>
      {open && (
        <div role="menu" aria-label="更多新增方式" className="absolute right-0 top-full z-50 mt-1 w-44 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-xl">
          {entries.map((entry) => (
            <button
              key={entry.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false)
                entry.onSelect()
              }}
              className="flex h-8 w-full items-center rounded-md px-2 text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none"
            >
              {entry.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** The right end of every view's tab row: connected phones, plan usage, settings, then the new-task button and its menu. */
export function AppHeaderActions({ onNewTask, className }: { onNewTask: () => void; className?: string }) {
  const { onOpenSettings, onOpenRemoteSettings, onOpenRetro, otherNew, nightShift } = useContext(AppHeaderContext)
  const entries = [...(otherNew ? [otherNew] : []), ...(onOpenRetro ? [{ label: '開回溯卡…', onSelect: onOpenRetro }] : [])]
  return (
    <div className={cn('ml-auto flex shrink-0 items-center gap-1.5', className)}>
      {nightShift}
      <RemoteIndicator onOpenSettings={onOpenRemoteSettings} />
      <UsageGlance />
      {onOpenSettings && (
        <IconButton aria-label="設定" title="設定（System Prompt）" className="size-8" onClick={onOpenSettings}>
          <Settings className="size-4" />
        </IconButton>
      )}
      <div className="flex items-center gap-0.5">
        <NewTaskButton onClick={onNewTask} className="ml-0" />
        {entries.length > 0 && <NewTaskMenu entries={entries} />}
      </div>
    </div>
  )
}
