import { BellRing, CalendarClock, Hash, Lightbulb, Plus, SlidersHorizontal, UserRound, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

import { LIMITS, type AgentView, type ThreadView } from '../../../packages/agent-server/src/types'
import { Avatar, Status } from '@/components/habitat/parts'
import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'

const ITEM = 'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-foreground/5 motion-reduce:transition-none'

function Section({ label, title, add, children }: { label: string; title: ReactNode; add?: ReactNode; children: ReactNode }) {
  return (
    <nav aria-label={label} className="flex shrink-0 items-center gap-1 @min-[760px]/page:flex-col @min-[760px]/page:items-stretch @min-[760px]/page:gap-0.5">
      <div className="flex items-center gap-1 @max-[760px]/page:order-last @min-[760px]/page:pl-2">
        <h2 className="min-w-0 flex-1 truncate text-xs font-semibold text-muted-foreground @max-[760px]/page:sr-only">{title}</h2>
        {add}
      </div>
      <ul className="flex gap-0.5 @min-[760px]/page:flex-col">{children}</ul>
    </nav>
  )
}

function Unread() {
  return <span className="size-2 shrink-0 rounded-full bg-primary"><span className="sr-only">有新訊息</span></span>
}

/** What is not one conversation. */
export type Place = 'waits' | 'proposals' | 'triggers' | 'user' | 'server'

function PlaceItem({ icon: Icon, label, count, urgent, current, onClick }: { icon: LucideIcon; label: string; count?: number; urgent?: boolean; current: boolean; onClick: () => void }) {
  return (
    <li className="shrink-0">
      <button type="button" aria-current={current ? 'page' : undefined} onClick={onClick} className={cn(ITEM, 'focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50', current && 'bg-foreground/10 hover:bg-foreground/10', urgent && 'font-semibold text-warning')}>
        <Icon aria-hidden="true" className={cn('size-4 shrink-0', !urgent && 'text-muted-foreground')} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count ? <span className="shrink-0 text-xs tabular-nums">{count}</span> : null}
      </button>
    </li>
  )
}

/** Every room and every agent, always there: one click from what was said in each. A strip across the top where the page is narrow. */
export function Sidebar({ rooms, agents, residents, current, place, waits, proposals, unread, onRoom, onPlace, onNewRoom, onNewAgent }: {
  rooms: readonly ThreadView[]
  agents: readonly AgentView[]
  /** What the theme calls its agents. */
  residents: string
  /** The conversation that is open. */
  current: string | null
  place: Place | null
  /** How much waits for the person, and how much is proposed. */
  waits: number
  proposals: number
  unread: ReadonlySet<string>
  onPlace: (place: Place) => void
  onRoom: (id: string) => void
  onNewRoom: () => void
  onNewAgent: () => void
}) {
  const groups = rooms.filter((r) => r.kind !== 'direct')
  const manyRooms = groups.length > LIMITS.rooms
  const manyAgents = agents.length >= LIMITS.agents
  return (
    <div className="flex shrink-0 gap-4 overflow-auto border-border px-2 py-2 @max-[760px]/page:border-b @min-[760px]/page:w-52 @min-[760px]/page:flex-col @min-[760px]/page:border-r">
      {waits > 0 && <Section label="等你處理" title="等你處理"><PlaceItem icon={BellRing} label="等你" count={waits} urgent current={place === 'waits'} onClick={() => onPlace('waits')} /></Section>}
      <Section label="聊天室" title="聊天室" add={<IconButton aria-label="新增聊天室" title={manyRooms ? '已達數量上限' : '新增聊天室'} disabled={manyRooms} className="p-1" onClick={onNewRoom}><Plus className="size-4" /></IconButton>}>
        {groups.map((room) => (
          <li key={room.id} className="shrink-0">
            <button type="button" data-habitat-room={room.id} aria-current={room.id === current ? 'page' : undefined} onClick={() => onRoom(room.id)} className={cn(ITEM, 'focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50', room.id === current && 'bg-foreground/10 hover:bg-foreground/10', unread.has(room.id) && 'font-semibold')}>
              <Hash aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{room.name}</span>
              {room.talk && <span className="shrink-0 text-xs font-normal text-muted-foreground">討論中</span>}
              {unread.has(room.id) && <Unread />}
            </button>
          </li>
        ))}
      </Section>
      <Section label="名冊" title={<>{residents} <span className="font-normal tabular-nums">{agents.length}</span></>} add={<IconButton aria-label="新增 agent" title={manyAgents ? '已達數量上限' : '新增 agent'} disabled={manyAgents} className="p-1" onClick={onNewAgent}><Plus className="size-4" /></IconButton>}>
        {agents.map((agent) => {
          const id = rooms.find((r) => r.kind === 'direct' && r.members[0] === agent.id)?.id
          return id && (
            <li key={agent.id} className="shrink-0">
              <button type="button" data-habitat-agent={agent.id} aria-current={id === current ? 'page' : undefined} title={agent.line} onClick={() => onRoom(id)} className={cn(ITEM, 'focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50', id === current && 'bg-foreground/10 hover:bg-foreground/10', unread.has(id) && 'font-semibold')}>
                <Avatar agent={agent} className="size-6 text-xs" />
                <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                <Status status={agent.status} className="font-normal" />
                {unread.has(id) && <Unread />}
              </button>
            </li>
          )
        })}
      </Section>
      <Section label="其他" title="其他">
        {proposals > 0 && <PlaceItem icon={Lightbulb} label="記憶提案" count={proposals} current={place === 'proposals'} onClick={() => onPlace('proposals')} />}
        <PlaceItem icon={CalendarClock} label="排程與 webhook" current={place === 'triggers'} onClick={() => onPlace('triggers')} />
        <PlaceItem icon={UserRound} label="關於你" current={place === 'user'} onClick={() => onPlace('user')} />
        <PlaceItem icon={SlidersHorizontal} label="執行設定" current={place === 'server'} onClick={() => onPlace('server')} />
      </Section>
    </div>
  )
}
