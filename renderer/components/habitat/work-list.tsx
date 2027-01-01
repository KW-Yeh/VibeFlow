import { ExternalLink } from 'lucide-react'
import { useState } from 'react'

import type { AgentView, AssignmentView, Goal, OrderItem, OrderView, ThreadView } from '../../../packages/agent-server/src/types'
import { GoalMark, TONE } from '@/components/habitat/goal-panel'
import { Button } from '@/components/ui/button'
import { openExternal } from '@/lib/api'
import { isOver, ORDER_TONE, orderText, ordersOf, stamp, workOf } from '@/lib/agent-view'
import { cn } from '@/lib/utils'

/** How many orders, and how many tasks of one, are shown before the rest is asked for. */
const ORDERS = 5
const TASKS = 3

function PullRequest({ pr }: { pr: NonNullable<OrderItem['pr']> }) {
  return (
    <button type="button" aria-label={`在 GitHub 開啟 PR #${pr.number}`} onClick={() => void openExternal(pr.url)} className="inline-flex shrink-0 items-center gap-1 rounded-sm px-1 text-xs tabular-nums text-muted-foreground hover:text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
      PR #{pr.number}<ExternalLink aria-hidden="true" className="size-3" />
    </button>
  )
}

/** One order and where it is in the factory. Nothing of it can be changed here. */
function Order({ order, onFactory }: { order: OrderView; onFactory: (itemId: string) => void }) {
  const [all, setAll] = useState(false)
  const only = order.items.length === 1 ? order.items[0] : undefined
  const there = order.status !== 'gone' && order.status !== 'sending'
  // What waits is what there is to do.
  const target = (order.items.find((i) => i.waits) ?? order.items[0])?.id
  const tasks = all ? order.items : [...order.items].sort((a, b) => Number(Boolean(b.waits)) - Number(Boolean(a.waits))).slice(0, TASKS)
  const project = order.projectPath.split(/[\\/]/).filter(Boolean).at(-1)
  const name = <span className="min-w-0 flex-1 truncate">{order.title}</span>
  return (
    <li data-factory-order={order.id} className="min-w-0 py-1">
      <div className="flex items-center gap-2 text-sm">
        <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', TONE[ORDER_TONE[order.status]])} />
        {there && target
          ? <button type="button" title="在工廠開啟" onClick={() => onFactory(target)} className="flex min-w-0 flex-1 rounded-sm text-left hover:underline outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">{name}</button>
          : name}
        {only?.pr && <PullRequest pr={only.pr} />}
      </div>
      <p className={cn('break-words pl-4 text-xs leading-5', order.status === 'waiting' ? 'text-warning' : 'text-muted-foreground')}>{project} · {orderText(order)}</p>
      {!only && order.items.length > 0 && (
        <ul className="pl-4">
          {tasks.map((task) => (
            <li key={task.id} className="flex items-center gap-2 text-xs leading-6">
              {there
                ? <button type="button" title="在工廠開啟" onClick={() => onFactory(task.id)} className="min-w-0 truncate rounded-sm text-left hover:underline outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">{task.title}</button>
                : <span className="min-w-0 truncate">{task.title}</span>}
              <span className={cn('shrink-0', task.waits ? 'text-warning' : 'text-muted-foreground')}>{task.stage}</span>
              {task.pr && <PullRequest pr={task.pr} />}
            </li>
          ))}
          {!all && order.items.length > TASKS && <li><Button size="sm" variant="ghost" className="-ml-2.5 text-xs" onClick={() => setAll(true)}>還有 {order.items.length - TASKS} 項</Button></li>}
        </ul>
      )}
    </li>
  )
}

/** Orders, the ones still going first; the rest of a long list on request. */
export function OrderList({ orders, label, onFactory }: { orders: readonly OrderView[]; label: string; onFactory: (itemId: string) => void }) {
  const [all, setAll] = useState(false)
  if (!orders.length) return null
  return (
    <>
      <ul aria-label={label}>{(all ? orders : orders.slice(0, ORDERS)).map((order) => <Order key={order.id} order={order} onFactory={onFactory} />)}</ul>
      {!all && orders.length > ORDERS && <Button size="sm" variant="ghost" className="-ml-2.5 text-xs" onClick={() => setAll(true)}>顯示其他 {orders.length - ORDERS} 張訂單</Button>}
    </>
  )
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return <section aria-label={title} className="space-y-1"><h3 className="px-2 text-xs font-semibold text-muted-foreground">{title}</h3>{children}</section>
}

/** What an agent works on and what it sent to the factory: what waits for its person first, then what goes on, then what ended. */
export function WorkList({ agent, goals, orders, assignments, rooms, onOpen, onAssignment, onFactory }: {
  agent: AgentView
  goals: readonly Goal[]
  orders: readonly OrderView[]
  assignments: readonly AssignmentView[]
  rooms: readonly ThreadView[]
  onOpen: (id: string) => void
  /** Shows the card a piece of work came from. */
  onAssignment: (threadId: string, id: string) => void
  onFactory: (itemId: string) => void
}) {
  const { waiting, going, over, chat } = workOf(goals, orders, agent.id)
  const from = (goal: Goal) => {
    const assignment = assignments.find((a) => a.id === goal.assignment?.id)
    const room = rooms.find((r) => r.id === assignment?.threadId)
    return assignment && room && <button type="button" title="看這份分工" onClick={() => onAssignment(room.id, assignment.id)} className="mx-2 mb-1 block max-w-[calc(100%-1rem)] truncate rounded-sm text-left text-xs leading-5 text-muted-foreground outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">來自「{room.kind === 'direct' ? '單獨聊天' : room.name}」的分工：{assignment.summary}</button>
  }
  const list = (items: readonly Goal[]) => (
    <ul className="space-y-0.5">
      {items.map((goal) => (
        <li key={goal.id}>
          <button type="button" data-agent-goal={goal.id} onClick={() => onOpen(goal.id)} className="flex w-full flex-col gap-0.5 rounded-md px-2 py-2 text-left hover:bg-foreground/5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <span className="flex items-center gap-2">
              <span className={cn('min-w-0 flex-1 truncate text-sm', !isOver(goal) && 'font-medium')}>{goal.title}</span>
              <GoalMark goal={goal} />
            </span>
            <span className="line-clamp-2 text-xs leading-5 text-muted-foreground">{goal.waiting?.reason ?? (isOver(goal) ? `${stamp(goal.endedAt ?? goal.createdAt)} 結束` : goal.note ?? `${goal.used.steps} 步`)}</span>
          </button>
          {from(goal)}
          <div className="ml-2 border-l border-border pl-3 empty:hidden"><OrderList orders={ordersOf(orders, goal.id)} label={`${goal.title}的訂單`} onFactory={onFactory} /></div>
        </li>
      ))}
    </ul>
  )
  const none = !waiting.length && !going.length && !over.length && !chat.length
  return (
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-2 py-3">
      {none && <p className="px-2 text-sm leading-6 text-muted-foreground">在聊天室或「對話」談好後，按「交辦」就會出現在這裡。</p>}
      {waiting.length > 0 && <Group title="等你處理">{list(waiting)}</Group>}
      {going.length > 0 && <Group title="進行中">{list(going)}</Group>}
      {chat.length > 0 && <Group title="聊天中送出的訂單"><div className="px-2"><OrderList orders={chat} label="聊天中送出的訂單" onFactory={onFactory} /></div></Group>}
      {over.length > 0 && <Group title="結束的">{list(over)}</Group>}
    </div>
  )
}
