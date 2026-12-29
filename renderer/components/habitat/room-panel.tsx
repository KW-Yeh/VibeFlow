import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { HABITAT_LIMITS, type HabitatRoomEntry, type HabitatSnapshot, type RoomMessage } from '../../../packages/core/src/habitat'
import { AGENT_LABELS } from '@/components/canvas/cloud-select'
import { Avatar, DANGER, Field, FIELD, Problem, TellBox } from '@/components/habitat/parts'
import { MarkdownContent } from '@/components/markdown-content'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/ui/hold-button'
import { Select } from '@/components/ui/select'
import { STATUS_WORD } from '@/lib/habitat-view'
import { habitat, useAction, useRoomMessages } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

type Agent = HabitatSnapshot['agents'][number]

const ROUNDS = [
  { value: '1', label: '各回答一次' },
  { value: '3', label: '最多討論 3 輪' },
  { value: '6', label: '最多討論 6 輪' },
]
/** Near enough to the end to be taken along as messages come. */
const FOLLOW_PX = 60

// The choice outlives the panel, as unsent text does.
let chosenRounds = '3'

const timeOf = (at: number) => new Date(at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

function Message({ message, agent }: { message: RoomMessage; agent?: Agent }) {
  if (message.from === 'note') return <li className="break-words text-xs text-muted-foreground">{message.text}</li>
  const person = message.from === 'person'
  const name = person ? '你' : agent?.name ?? message.name ?? ''
  return (
    <li className={cn('flex gap-2.5', person && 'rounded-md bg-foreground/5 px-3 py-2')}>
      {!person && <Avatar agent={{ name, color: agent?.color ?? '#737373' }} />}
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
          <span className="shrink-0 text-sm font-medium text-foreground">{name}</span>
          {agent && <span className="min-w-0 truncate">{[AGENT_LABELS[agent.agentCli], agent.model].filter(Boolean).join(' · ')}</span>}
          <time dateTime={new Date(message.at).toISOString()} className="ml-auto shrink-0 tabular-nums">{timeOf(message.at)}</time>
        </p>
        {person
          ? <p className="whitespace-pre-wrap break-words text-sm leading-6">{message.text}</p>
          : <MarkdownContent source={message.text} className="rounded-none bg-transparent p-0 text-foreground" />}
      </div>
    </li>
  )
}

const FACES = 5

/** Who is in the room: the way to each of them. */
export function MemberRow({ members, onAgent }: { members: readonly Agent[]; onAgent: (id: string, stuck: boolean) => void }) {
  const more = members.length - FACES
  return (
    <ul aria-label="成員" className="flex shrink-0 items-center gap-1">
      {members.slice(0, FACES).map((a) => (
        <li key={a.id}>
          <button type="button" title={`${a.name}：${STATUS_WORD[a.status]}`} aria-label={`${a.name}，${STATUS_WORD[a.status]}`} onClick={() => onAgent(a.id, a.status === 'waiting')} className="block rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <Avatar agent={a} className={cn('size-6 text-xs', a.status === 'asleep' && 'opacity-60')} />
          </button>
        </li>
      ))}
      {more > 0 && <li title={members.slice(FACES).map((a) => a.name).join('、')} className="text-xs tabular-nums text-muted-foreground">+{more}</li>}
    </ul>
  )
}

/** What was said in one conversation, a room's or an agent's own, and a place to go on with it. */
export function RoomChat({ room, agents, onTerminal }: {
  room: HabitatRoomEntry
  agents: readonly Agent[]
  onTerminal: (agentId: string) => void
}) {
  const { messages, error: readError } = useRoomMessages(room.id, room.revision)
  const { busy, error, run } = useAction()
  const [rounds, setRounds] = useState(chosenRounds)
  const list = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const members = agents.filter((a) => room.members.includes(a.id))
  const talking = members.filter((a) => room.talking.includes(a.id))
  const direct = room.kind === 'direct' ? members[0] : undefined
  // Alone with its person, whatever it waits for is theirs to answer.
  const stuck = (direct ? members : talking).filter((a) => a.status === 'waiting')
  const answering = talking.filter((a) => a.status !== 'waiting')

  useLayoutEffect(() => {
    const box = list.current
    if (!box) return
    const toEnd = () => { if (following.current) box.scrollTop = box.scrollHeight }
    toEnd()
    // Markdown arrives a moment after its message.
    const watcher = new ResizeObserver(toEnd)
    if (box.firstElementChild) watcher.observe(box.firstElementChild)
    return () => watcher.disconnect()
  }, [messages])

  const post = (text: string) => {
    following.current = true
    return run(() => habitat().postRoom(room.id, text, direct ? 1 : Number(rounds)))
  }
  const empty = direct
    ? [direct.personality, direct.strengths.length && `專長：${direct.strengths.join('、')}`].filter(Boolean).join('\n') || `跟${direct.name}說第一句話。`
    : members.length ? '還沒有訊息。說一句話，聊天室裡的 agent 都會醒來回應，再接著討論彼此的意見。'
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
              : <ul className="space-y-4">{messages.map((m) => <Message key={m.seq} message={m} agent={agents.find((a) => a.id === m.agentId)} />)}</ul>}
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        {stuck.map((a) => (
          <div key={a.id} className="flex items-start gap-2 rounded-md border border-warning/50 px-3 py-2 text-sm">
            <p className="min-w-0 flex-1 break-words leading-6"><span className="font-medium text-warning">{a.name}在等你</span>{a.line && `：${a.line}`}</p>
            <Button size="sm" variant="outline" className="shrink-0 text-sm" aria-label={`打開${a.name}的終端機`} onClick={() => onTerminal(a.id)}>終端機</Button>
          </div>
        ))}
        {(room.talk || answering.length > 0) && (
          <div className="flex items-start gap-2 text-xs text-muted-foreground">
            <p role="status" className="min-w-0 flex-1 break-words leading-6">
              {room.talk && room.talk.rounds > 1 && `第 ${room.talk.round} 輪／最多 ${room.talk.rounds} 輪。`}
              {answering.length > 0 && `${answering.map((a) => a.name).join('、')}還沒回應。`}
            </p>
            {room.talk && !direct && <Button size="sm" variant="outline" className="shrink-0 text-sm" title="不再進行下一輪；正在回答的會說完" onClick={() => void run(() => habitat().stopRoom(room.id))}>停止討論</Button>}
          </div>
        )}
        <Problem>{error}</Problem>
        <TellBox key={room.id} of={`room:${room.id}`} label={direct ? `傳訊息給${direct.name}` : `傳訊息到${room.name}`} placeholder={direct ? (direct.status === 'asleep' ? `跟${direct.name}說話，它會先醒來` : `跟${direct.name}說話`) : members.length ? `傳訊息，會喚醒 ${members.length} 個 agent` : '還沒有成員'} busy={busy || !members.length} members={direct ? undefined : members} onSend={post} />
        {direct
          ? (
            <div className="flex items-center gap-2">
              {direct.status === 'asleep'
                ? <Button size="sm" variant="outline" className="text-sm" disabled={busy} onClick={() => void run(() => habitat().startAgent(direct.id))}>喚醒</Button>
                : <Button size="sm" variant="outline" className="text-sm" disabled={busy} onClick={() => void run(() => habitat().stopAgent(direct.id))}>停止</Button>}
              <span className="text-xs text-muted-foreground">{direct.status !== 'asleep' ? '停止後記憶和對話都會留著' : direct.startedAt ? '醒來後會接續上次的對話' : '還沒有對話過'}</span>
            </div>
          )
          : <Select aria-label="討論幾輪" value={rounds} onChange={(next) => { chosenRounds = next; setRounds(next) }} className={cn(FIELD, 'w-auto')} options={ROUNDS} />}
      </div>
    </div>
  )
}

/** A room's name and who is in it; the same form makes a new one. */
export function RoomForm({ room, agents, onDirty, onSaved, onCancel }: {
  /** Absent = a new one. */
  room?: HabitatRoomEntry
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
    if (!(await run(async () => { id = (await habitat().saveRoom({ ...(room ? { id: room.id } : {}), name: name.trim(), members: chosen })).id }))) return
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
          <input value={name} maxLength={HABITAT_LIMITS.name} placeholder="例如：架構討論" onChange={(event) => setName(event.target.value)} className={FIELD} />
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
            <HoldButton disabled={busy} title="按住以刪除" className={cn(DANGER, 'self-start')} onConfirm={() => { onDirty(false); void run(() => habitat().deleteRoom(room.id)) }}>按住刪除 {room.name}</HoldButton>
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
