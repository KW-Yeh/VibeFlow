import { SquareTerminal } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { LIMITS, type AgentView, type ThreadEvent, type ThreadView } from '../../../packages/agent-server/src/types'
import { AGENT_LABELS } from '@/components/canvas/cloud-select'
import { Avatar, DANGER, Field, FIELD, PermissionAsk, Problem, TellBox } from '@/components/habitat/parts'
import { MarkdownContent } from '@/components/markdown-content'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/ui/hold-button'
import { Select } from '@/components/ui/select'
import { AGENT_WORD, stamp } from '@/lib/agent-view'
import { EVERYONE } from '@/lib/habitat-view'
import { agentServer, useThread } from '@/lib/use-agents'
import { useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

type Agent = AgentView
type Said = Extract<ThreadEvent, { type: 'message' }>

const ROUNDS = [
  { value: '1', label: '各回答一次' },
  { value: '3', label: '最多討論 3 輪' },
  { value: '6', label: '最多討論 6 輪' },
]
/** Near enough to the end to be taken along as messages come. */
const FOLLOW_PX = 60

// The choice outlives the panel, as unsent text does.
let chosenRounds = '3'

const SOURCE = { person: '你', schedule: '排程', webhook: 'Webhook', factory: '工廠', server: 'VibeFlow' } as const

function Message({ message, agent }: { message: Said; agent?: Agent }) {
  if (message.from === 'note') return <li className="break-words text-xs text-muted-foreground">{message.text}</li>
  const person = message.from === 'person'
  const name = person ? SOURCE[message.source ?? 'person'] : agent?.name ?? message.name ?? ''
  return (
    <li className={cn('flex gap-2.5', person && 'rounded-md bg-foreground/5 px-3 py-2')}>
      {!person && <Avatar agent={{ name, color: agent?.color ?? '#737373' }} />}
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
          <span className="shrink-0 text-sm font-medium text-foreground">{name}</span>
          {agent && <span className="min-w-0 truncate">{[AGENT_LABELS[agent.agentCli], agent.model].filter(Boolean).join(' · ')}</span>}
          <time dateTime={new Date(message.at).toISOString()} className="ml-auto shrink-0 tabular-nums">{stamp(message.at)}</time>
        </p>
        {person
          ? <p className="whitespace-pre-wrap break-words text-sm leading-6">{message.text}{message.external && <span className="mt-1 block max-h-40 overflow-auto border-l-2 border-border pl-3 text-xs leading-5 text-muted-foreground">{message.external}</span>}</p>
          : <MarkdownContent source={message.text} className="rounded-none bg-transparent p-0 text-foreground" />}
      </div>
    </li>
  )
}

const FACES = 5

/** Who is in the room: the way to each of them. */
export function MemberRow({ members, onAgent }: { members: readonly Agent[]; onAgent: (id: string) => void }) {
  const more = members.length - FACES
  return (
    <ul aria-label="成員" className="flex shrink-0 items-center gap-1">
      {members.slice(0, FACES).map((a) => (
        <li key={a.id}>
          <button type="button" title={`${a.name}：${AGENT_WORD[a.status]}`} aria-label={`${a.name}，${AGENT_WORD[a.status]}`} onClick={() => onAgent(a.id)} className="block rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <Avatar agent={a} className="size-6 text-xs" />
          </button>
        </li>
      ))}
      {more > 0 && <li title={members.slice(FACES).map((a) => a.name).join('、')} className="text-xs tabular-nums text-muted-foreground">+{more}</li>}
    </ul>
  )
}

/** What was said in one conversation, a room's or an agent's own, and a place to go on with it. */
export function RoomChat({ room, agents, onTakeOver, onGoal }: {
  room: ThreadView
  agents: readonly Agent[]
  /** Its conversation goes on in a terminal. */
  onTakeOver: () => void
  /** Makes what was agreed here one agent's goal. */
  onGoal: (agentId: string, text: string) => void
}) {
  const { events, typing, error: readError } = useThread(room.id)
  const messages = useMemo(() => events?.filter((e): e is Said => e.type === 'message') ?? null, [events])
  const { busy, error, run } = useAction()
  const [rounds, setRounds] = useState(chosenRounds)
  const list = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const members = agents.filter((a) => room.members.includes(a.id))
  const talking = members.filter((a) => room.talking.includes(a.id))
  const direct = room.kind === 'direct' ? members[0] : undefined
  const asks = room.waiting ?? []
  const answering = talking.filter((a) => !asks.some((w) => w.agentId === a.id))
  /** Its answer, or that it does something, is on its way. */
  const at = direct && room.talking.length > 0 && direct.threadId === room.id
  const speaking = answering.filter((a) => a.status === 'working' && a.threadId === room.id)
  const next = answering.filter((a) => !speaking.includes(a))
  const names = (list: readonly Agent[]) => list.map((a) => a.name).join('、')
  const writing = members.filter((a) => typing[a.id])

  useLayoutEffect(() => {
    const box = list.current
    if (!box) return
    const toEnd = () => { if (following.current) box.scrollTop = box.scrollHeight }
    toEnd()
    // Markdown arrives a moment after its message.
    const watcher = new ResizeObserver(toEnd)
    if (box.firstElementChild) watcher.observe(box.firstElementChild)
    return () => watcher.disconnect()
  }, [messages, typing])

  const post = (text: string, mode?: 'instead') => {
    following.current = true
    return run(() => agentServer().post(room.id, text, direct ? { ...(mode ? { mode } : {}) } : { rounds: Number(rounds) }))
  }
  const agreed = messages?.findLast((m) => m.from === 'agent')
  const empty = direct
    ? [direct.personality, direct.strengths.length && `專長：${direct.strengths.join('、')}`].filter(Boolean).join('\n') || `跟${direct.name}說第一句話。`
    : members.length ? '還沒有訊息。說一句話，會由最適合的 agent 回答；用 @ 可以指定人，@大家 會請每個人都說。'
      : room.kind === 'lobby' ? '還沒有 agent。先從左邊的「＋」新增，它們會自動加入這裡。' : '這個聊天室裡還沒有 agent，到「設定」加入。'
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={list}
        tabIndex={0}
        role="log"
        aria-label={`${room.name}的訊息`}
        onScroll={(event) => {
          const box = event.currentTarget
          following.current = box.scrollHeight - box.scrollTop - box.clientHeight < FOLLOW_PX
        }}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4 outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
      >
        {readError
          ? <Problem>{readError}</Problem>
          : !messages
            ? <p role="status" className="text-sm text-muted-foreground">讀取中…</p>
            : messages.length === 0
              ? <p className="whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">{empty}</p>
              : <ul className="space-y-4">{messages.map((m) => <Message key={m.seq} message={m} agent={agents.find((a) => a.id === m.agentId)} />)}
                {writing.map((a) => (
                  <li key={a.id} className="flex gap-2.5 text-muted-foreground"><Avatar agent={a} /><p className="min-w-0 flex-1 whitespace-pre-wrap break-words text-sm leading-6">{typing[a.id]}</p></li>
                ))}</ul>}
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        {asks.map(({ agentId, request }) => <PermissionAsk key={request.id} name={agents.find((a) => a.id === agentId)?.name ?? ''} request={request} />)}
        <Problem>{room.broken}</Problem>
        {(room.talk || answering.length > 0) && (
          <div className="flex items-start gap-2 text-xs text-muted-foreground">
            <p role="status" className="min-w-0 flex-1 break-words leading-6">
              {room.talk && room.talk.rounds > 1 && `第 ${room.talk.round} 輪／最多 ${room.talk.rounds} 輪。`}
              {room.talk?.routing && '正在看這句話該由誰回答…'}
              {answering.length > 0 && (at && direct.line ? `${direct.name}：${direct.line}` : `${speaking.length ? `${names(speaking)}回答中` : ''}${speaking.length && next.length ? '，接著是' : ''}${next.length ? `${names(next)}${speaking.length ? '' : '還沒回應'}` : ''}。`)}
            </p>
            {room.talk && !direct && <Button size="sm" variant="outline" className="shrink-0 text-sm" title="不再進行下一輪；正在回答的會說完" onClick={() => void run(() => agentServer().stopTalk(room.id))}>停止討論</Button>}
          </div>
        )}
        <Problem>{error}</Problem>
        <TellBox key={room.id} of={`room:${room.id}`} label={direct ? `傳訊息給${direct.name}` : `傳訊息到${room.name}`} placeholder={direct ? `跟${direct.name}說話` : members.length ? '說一句話，或用 @ 指定誰回答' : '還沒有成員'} busy={busy || !members.length} members={direct ? undefined : members.length > 1 ? [...members, EVERYONE] : members} onSend={post} {...(at ? { instead: (text: string) => post(text, 'instead') } : {})} />
        {direct
          ? (
            <div className="flex items-center gap-2">
              {at && <Button size="sm" variant="outline" className="text-sm" disabled={busy} onClick={() => void run(() => agentServer().stopAgent(direct.id))}>停止</Button>}
              {direct.canTakeOver && !at && <Button size="sm" variant="ghost" className="-ml-2.5 text-sm" disabled={busy || direct.status === 'working'} title={direct.status === 'working' ? '它正在做事，停下後才能接手' : '在終端機打開同一個對話；關掉後再接回來'} onClick={() => void run(() => agentServer().openTerminal(direct.id)).then((ok) => { if (ok) onTakeOver() })}><SquareTerminal className="size-4" />在終端機接手</Button>}
            </div>
          )
          : (
            <div className="flex flex-wrap items-center gap-2">
              <Select aria-label="討論幾輪" value={rounds} onChange={(next) => { chosenRounds = next; setRounds(next) }} className={cn(FIELD, 'w-auto')} options={ROUNDS} />
              {agreed && !room.talk && members.length > 0 && <Button size="sm" variant="ghost" className="text-sm" onClick={() => onGoal(agreed.agentId && room.members.includes(agreed.agentId) ? agreed.agentId : members[0].id, `把「${room.name}」的討論結論做出來：\n\n${agreed.text}`)}>把結論變成目標</Button>}
            </div>
          )}
      </div>
    </div>
  )
}

/** A room's name and who is in it; the same form makes a new one. */
export function RoomForm({ room, agents, onDirty, onSaved, onCancel }: {
  /** Absent = a new one. */
  room?: ThreadView
  agents: readonly Agent[]
  onDirty: (dirty: boolean) => void
  onSaved: (id: string) => void
  onCancel?: () => void
}) {
  // Read once, when the form opens.
  const [start, setStart] = useState(() => ({ name: room?.name ?? '', members: room?.members ?? [] }))
  const [name, setName] = useState(start.name)
  const [members, setMembers] = useState(start.members)
  const { busy, error, run } = useAction()
  const changed = name !== start.name || members.length !== start.members.length || members.some((id) => !start.members.includes(id))
  // One deleted meanwhile is not saved.
  const chosen = members.filter((id) => agents.some((a) => a.id === id))
  const ready = Boolean(name.trim() && chosen.length)
  useEffect(() => onDirty(changed), [changed, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])
  const save = async () => {
    let id = ''
    if (!(await run(async () => { id = (await agentServer().saveRoom({ ...(room ? { id: room.id } : {}), name: name.trim(), members: chosen })).id }))) return
    setStart({ name: name.trim(), members: chosen })
    setName(name.trim())
    setMembers(chosen)
    onDirty(false)
    onSaved(id)
  }
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        if (ready && !busy) void save()
      }}
    >
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <Field label="名稱">
          <input value={name} maxLength={LIMITS.name} placeholder="例如：架構討論" onChange={(event) => setName(event.target.value)} className={FIELD} />
        </Field>
        <fieldset className="space-y-1">
          <legend className="mb-1.5 text-sm font-medium">成員</legend>
          {agents.length === 0 && <p className="text-sm text-muted-foreground">還沒有 agent，先從左邊的「＋」新增。</p>}
          {agents.map((a) => (
            <label key={a.id} className="flex cursor-pointer items-center gap-2.5 rounded-md px-1.5 py-1.5 hover:bg-foreground/5">
              <input type="checkbox" checked={members.includes(a.id)} onChange={(event) => setMembers((prev) => (event.target.checked ? [...prev, a.id] : prev.filter((id) => id !== a.id)))} className="size-4 shrink-0 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />
              <Avatar agent={a} className="size-6 text-xs" />
              <span className="shrink-0 text-sm">{a.name}</span>
              <span className="min-w-0 truncate text-xs text-muted-foreground">{[AGENT_LABELS[a.agentCli], a.model].filter(Boolean).join(' · ')}</span>
            </label>
          ))}
        </fieldset>
        {room && (
          <div className="flex flex-col gap-2 border-t border-border pt-4">
            <p className="text-sm text-muted-foreground">刪除會清掉這個聊天室的訊息和共用檔案，無法復原。成員不會被刪除。</p>
            <HoldButton disabled={busy} title="按住以刪除" className={cn(DANGER, 'self-start')} onConfirm={() => { onDirty(false); void run(() => agentServer().deleteRoom(room.id)) }}>按住刪除 {room.name}</HoldButton>
          </div>
        )}
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        <Problem>{error}</Problem>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" className="text-sm" disabled={busy || !ready || (Boolean(room) && !changed)}>{room ? '儲存' : '建立'}</Button>
          {onCancel && <Button type="button" size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={onCancel}>取消</Button>}
        </div>
      </div>
    </form>
  )
}
