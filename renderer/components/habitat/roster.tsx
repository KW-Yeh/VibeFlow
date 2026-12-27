import { Plus } from 'lucide-react'

import type { HabitatSnapshot } from '../../../packages/core/src/habitat'
import { Avatar, Status, SURFACE } from '@/components/habitat/parts'
import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'

/** Everyone who lives here: the way to each agent without the scene. `side` stands in a column where there is room; `list` is all there is when nothing can be drawn. */
export function Roster({ agents, residents, layout, selected, full, onSelect, onAdd }: {
  agents: HabitatSnapshot['agents']
  /** What the theme calls them. */
  residents: string
  layout: 'side' | 'bottom' | 'list'
  selected: string | null
  /** No more can be added. */
  full: boolean
  onSelect: (id: string) => void
  onAdd: () => void
}) {
  const list = layout === 'list'
  const side = layout === 'side'
  return (
    <nav aria-label="名冊" className={cn(SURFACE, 'pointer-events-auto flex min-h-0 max-w-full items-center gap-1 p-1.5', side && '@min-[760px]/habitat:w-48 @min-[760px]/habitat:flex-col @min-[760px]/habitat:items-stretch', list && 'w-md flex-col items-stretch')}>
      <div className={cn('flex shrink-0 items-center gap-2 pl-1.5', side ? '@max-[760px]/habitat:order-last @max-[760px]/habitat:pl-0' : !list && 'order-last pl-0')}>
        <h2 className={cn('min-w-0 flex-1 truncate text-sm font-semibold', side ? '@max-[760px]/habitat:sr-only' : !list && 'sr-only')}>
          {residents} <span className="font-normal tabular-nums text-muted-foreground">{agents.length}</span>
        </h2>
        <IconButton aria-label="新增 agent" title={full ? '已達數量上限' : '新增 agent'} disabled={full} onClick={onAdd}><Plus className="size-4" /></IconButton>
      </div>
      {agents.length > 0 && (
        <ul className={cn('flex min-h-0 min-w-0 gap-1 overflow-auto', side && '@min-[760px]/habitat:flex-col @min-[760px]/habitat:gap-0.5', list && 'flex-col gap-0.5')}>
          {agents.map((agent) => (
            <li key={agent.id} className="shrink-0">
              <button
                type="button"
                data-habitat-agent={agent.id}
                aria-pressed={agent.id === selected}
                title={agent.line}
                onClick={() => onSelect(agent.id)}
                className={cn(
                  'flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left outline-none transition-colors hover:bg-foreground/5 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 motion-reduce:transition-none',
                  agent.id === selected && 'bg-foreground/10 hover:bg-foreground/10'
                )}
              >
                <Avatar agent={agent} className={cn(agent.status === 'asleep' && 'opacity-60')} />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className={cn('truncate text-sm font-medium leading-5', !list && 'max-w-28')}>{agent.name}</span>
                  <span className="flex min-w-0 items-center gap-2">
                    <Status status={agent.status} />
                    {list && agent.line && <span className="min-w-0 truncate text-xs text-muted-foreground">{agent.line}</span>}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </nav>
  )
}
