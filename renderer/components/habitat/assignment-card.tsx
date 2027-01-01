import { useEffect, useState } from 'react'

import type { CriterionInput, PartInput } from '../../../packages/agent-server/src/client'
import { LIMITS, VIBEFLOW, type AgentView, type AssignmentView, type OrderView, type PartView, type ThreadView } from '../../../packages/agent-server/src/types'
import { CriteriaField, filled, TONE } from '@/components/habitat/goal-panel'
import { Avatar, Field, FIELD, Problem } from '@/components/habitat/parts'
import { makeAgent } from '@/components/habitat/welcome'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/ui/hold-button'
import { Select } from '@/components/ui/select'
import { ASSIGNMENT_WORD, assignmentTone, CRITERION_WORD, doneText, ordersText, PART_TONE, PART_WORD, type GoalTone } from '@/lib/agent-view'
import { EXAMPLES } from '@/lib/habitat-view'
import { agentServer } from '@/lib/use-agents'
import { useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

const folder = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
const HOLD = 'h-8 shrink-0 rounded-lg px-3 text-sm text-muted-foreground hover:text-destructive disabled:opacity-50'

function Mark({ tone, children }: { tone: GoalTone; children: React.ReactNode }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 text-xs', tone === 'warning' ? 'text-warning' : tone === 'bad' ? 'text-destructive' : 'text-muted-foreground')}>
      <span aria-hidden="true" className={cn('size-2 rounded-full', TONE[tone])} />{children}
    </span>
  )
}

const asInput = ({ id, agentId, title, text, projectPath, after, criteria }: PartView): PartInput => ({
  id, title, text, after, criteria: criteria.map((c) => ({ kind: c.kind, text: c.text })), ...(agentId ? { agentId } : {}), ...(projectPath ? { projectPath } : {}),
})

/** One part, to be changed before it is confirmed. Saving goes to everyone who looks at the card. */
function PartEditor({ assignment, part, members, onDirty, onDone }: { assignment: AssignmentView; part: PartView; members: readonly AgentView[]; onDirty: (dirty: boolean) => void; onDone: () => void }) {
  // Read once: what an agent changes meanwhile must not replace what is being typed, and is refused on saving.
  const [start] = useState(() => ({ revision: assignment.revision, part: asInput(part) }))
  const [next, setNext] = useState(start.part)
  const { busy, error, run } = useAction()
  const changed = JSON.stringify(next) !== JSON.stringify(start.part)
  useEffect(() => onDirty(changed), [changed, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])
  const set = (more: Partial<PartInput>) => setNext((was) => ({ ...was, ...more }))
  const criteria: CriterionInput[] = filled(next.criteria)
  const save = (parts: PartInput[]) => void run(() => agentServer().updateAssignment(assignment.id, start.revision, { summary: assignment.summary, parts })).then((ok) => { if (ok) onDone() })
  const others = assignment.parts.filter((p) => p.id !== part.id)
  const ready = Boolean(next.title.trim() && next.text.trim() && next.agentId && criteria.length)
  return (
    <div role="group" aria-label={`修改「${part.title}」`} className="space-y-4">
      <Field label="標題"><input value={next.title} maxLength={LIMITS.partTitle} onChange={(event) => set({ title: event.target.value })} className={FIELD} /></Field>
      <Field label="誰負責"><Select aria-label="誰負責" value={next.agentId ?? ''} placeholder="選一個成員" onChange={(agentId) => set({ agentId })} className={FIELD} options={members.map((a) => ({ value: a.id, label: a.name }))} /></Field>
      <Field label="要做的事"><textarea rows={4} value={next.text} maxLength={LIMITS.partText} onChange={(event) => set({ text: event.target.value })} className={cn(FIELD, 'resize-y leading-6')} /></Field>
      <div className="space-y-1.5">
        <h4 className="text-sm font-medium">怎樣算完成</h4>
        {next.projectPath && <p className="text-xs text-muted-foreground">會寫進工廠訂單的驗收條件。</p>}
        <CriteriaField value={next.criteria} max={LIMITS.partCriteria} onChange={(list) => set({ criteria: list })} />
      </div>
      <Field label="改哪個專案的程式碼" note="專案的名稱或路徑。不改程式碼就留空"><input value={next.projectPath ?? ''} spellCheck={false} onChange={(event) => set({ projectPath: event.target.value })} className={FIELD} /></Field>
      {others.length > 0 && (
        <fieldset className="space-y-1">
          <legend className="mb-1 text-sm font-medium">先等哪幾項完成</legend>
          {others.map((p) => (
            <label key={p.id} className="flex cursor-pointer items-start gap-2 rounded-md py-1 text-sm">
              <input type="checkbox" checked={next.after.includes(p.id)} onChange={(event) => set({ after: event.target.checked ? [...next.after, p.id] : next.after.filter((id) => id !== p.id) })} className="mt-0.5 size-4 shrink-0 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />
              <span className="min-w-0 break-words">{p.title}</span>
            </label>
          ))}
        </fieldset>
      )}
      <Problem>{error && <span className="whitespace-pre-wrap">{error}</span>}</Problem>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" className="text-sm" disabled={busy || !changed || !ready} onClick={() => save(assignment.parts.map((p) => (p.id === part.id ? { ...next, title: next.title.trim(), text: next.text.trim(), criteria, projectPath: next.projectPath?.trim() || undefined } : asInput(p))))}>儲存</Button>
        <Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={onDone}>取消</Button>
        <span className="flex-1" />
        {others.length > 0 && <HoldButton disabled={busy} title="按住以刪除" className={HOLD} onConfirm={() => save(others.map((p) => ({ ...asInput(p), after: p.after.filter((id) => id !== part.id) })))}>按住刪除這一項</HoldButton>}
      </div>
    </div>
  )
}

/** What the person can decide about a part that has started, while the others go on. */
function PartChoices({ assignment, part, members }: { assignment: AssignmentView; part: PartView; members: readonly AgentView[] }) {
  const { busy, error, run } = useAction()
  const act = (what: Parameters<ReturnType<typeof agentServer>['changePart']>[2]) => void run(() => agentServer().changePart(assignment.id, part.id, what))
  const rest = members.filter((a) => a.id !== part.agentId)
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {(part.state === 'waiting' || part.state === 'blocked') && part.agentId && <Button size="sm" variant="outline" className="text-sm" disabled={busy} title="不等前面的項目" onClick={() => act({ do: 'start' })}>直接開始</Button>}
        {rest.length > 0 && <Select aria-label={`「${part.title}」改由誰做`} value="" placeholder="改由…做" disabled={busy} onChange={(agentId) => act({ do: 'give', agentId })} className={cn(FIELD, 'w-auto')} options={rest.map((a) => ({ value: a.id, label: a.name }))} />}
        <HoldButton disabled={busy} title="按住以取消" className={HOLD} onConfirm={() => act({ do: 'cancel' })}>按住取消這一項</HoldButton>
      </div>
      <Problem>{error && <span className="whitespace-pre-wrap">{error}</span>}</Problem>
    </div>
  )
}

const STUCK: readonly PartView['state'][] = ['blocked', 'incomplete', 'stopped', 'returned']

function Row({ assignment, part, agents, members, orders, onGoal, onEdit }: {
  assignment: AssignmentView
  part: PartView
  agents: readonly AgentView[]
  members: readonly AgentView[]
  orders: readonly OrderView[]
  onGoal: (id: string) => void
  onEdit?: () => void
}) {
  const [open, setOpen] = useState(false)
  const draft = assignment.status === 'draft'
  const owner = agents.find((a) => a.id === part.agentId)
  const first = assignment.parts.filter((p) => part.after.includes(p.id))
  const choices = assignment.status === 'running' && part.state !== 'done' && part.state !== 'cancelled'
  const stuck = choices && STUCK.includes(part.state)
  const about = [
    owner?.name ?? '沒有負責人',
    part.projectPath && `改 ${folder(part.projectPath)} 的程式碼`,
    draft && first.length > 0 && `等${first.map((p) => `「${p.title}」`).join('、')}完成`,
    orders.length > 0 && ordersText(orders),
  ].filter(Boolean).join('・')
  const details = (
    <div className="space-y-2">
      <p className="whitespace-pre-wrap break-words text-sm leading-6">{part.text}</p>
      <ul aria-label="怎樣算完成" className="space-y-1 text-sm leading-6">
        {part.criteria.map((c) => (
          <li key={c.id} className="flex gap-2">
            <span aria-hidden="true" className="w-4 shrink-0 text-center text-muted-foreground">○</span>
            <span className="min-w-0 flex-1 break-words">{c.kind !== 'judge' && <span className="text-xs text-muted-foreground">{CRITERION_WORD[c.kind]}　</span>}<span className={cn(c.kind !== 'judge' && 'whitespace-pre-wrap font-mono text-xs')}>{c.text}</span></span>
          </li>
        ))}
      </ul>
    </div>
  )
  return (
    <div className="flex gap-2.5">
      {owner ? <Avatar agent={owner} className="mt-0.5 size-6 text-xs" /> : <span aria-hidden="true" className="mt-0.5 size-6 shrink-0 rounded-full ring-[1.5px] ring-inset ring-muted-foreground" />}
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex items-start gap-2">
          {part.goalId
            ? <button type="button" title="看這個工作" onClick={() => onGoal(part.goalId!)} className="min-w-0 flex-1 break-words rounded-sm text-left text-sm font-medium outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">{part.title}</button>
            : <h4 className="min-w-0 flex-1 break-words text-sm font-medium">{part.title}</h4>}
          {draft ? onEdit && <Button size="sm" variant="ghost" className="-my-1 h-7 shrink-0 text-xs" aria-label={`修改「${part.title}」`} onClick={onEdit}>修改</Button> : <span className="leading-5"><Mark tone={PART_TONE[part.state]}>{PART_WORD[part.state]}</Mark></span>}
        </div>
        <p className={cn('break-words text-xs leading-5', owner ? 'text-muted-foreground' : 'text-warning')}>{about}</p>
        {part.why && <p className={cn('whitespace-pre-wrap break-words text-xs leading-5', ['needs', ...STUCK].includes(part.state) ? 'text-warning' : 'text-muted-foreground')}>{part.why}</p>}
        {draft ? details : (
          <>
            {stuck && <PartChoices assignment={assignment} part={part} members={members} />}
            <Button size="sm" variant="ghost" aria-expanded={open} className="-ml-2.5 h-7 text-xs" onClick={() => setOpen(!open)}>{open ? '收起' : choices && !stuck ? '內容與調整' : '內容'}</Button>
            {open && <div className="space-y-3">{details}{choices && !stuck && <PartChoices assignment={assignment} part={part} members={members} />}</div>}
          </>
        )}
      </div>
    </div>
  )
}

/** Gets the room someone whose work is to split; the one there is already, when only the room lacks it. */
function GetLead({ room, agents }: { room: ThreadView; agents: readonly AgentView[] }) {
  const { busy, error, run } = useAction()
  const example = EXAMPLES.find((e) => e.role === 'po')!
  const there = agents.find((a) => a.role === 'po') ?? agents.find((a) => a.name === example.name)
  const get = () => run(async () => {
    const id = there?.id ?? await makeAgent(example)
    // Everyone is in the lobby anyway.
    if (room.kind === 'group') await agentServer().saveRoom({ id: room.id, name: room.name, members: [...room.members, id] })
  })
  return (
    <div className="space-y-1.5">
      <p className="text-xs leading-5 text-muted-foreground">這裡沒有產品負責人，這次由 VibeFlow 拆。</p>
      <Button size="sm" variant="outline" className="text-sm" disabled={busy || (!there && agents.length >= LIMITS.agents)} onClick={() => void get()}>{there ? `請${there.name}加入` : '建立產品負責人'}</Button>
      <Problem>{error}</Problem>
    </div>
  )
}

/** Work split among agents: a card to confirm, then how far each part is. There is one in the conversation, where it was first offered. */
export function AssignmentCard({ assignment: a, all, room, agents, orders, onGoal, onDirty, onOpened }: {
  assignment: AssignmentView
  all: readonly AssignmentView[]
  room: ThreadView
  agents: readonly AgentView[]
  orders: readonly OrderView[]
  onGoal: (id: string) => void
  onDirty: (dirty: boolean) => void
  /** Something in it was opened: the conversation must not move on its own now. */
  onOpened: () => void
}) {
  const [editing, setEditing] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  const draft = a.status === 'draft'
  const members = agents.filter((m) => room.members.includes(m.id))
  const nameOf = (id: string) => (id === VIBEFLOW ? 'VibeFlow' : agents.find((m) => m.id === id)?.name ?? '')
  const titleOf = (id: string) => a.parts.find((p) => p.id === id)?.title ?? ''
  const whole = a.instead && all.find((x) => x.id === a.instead!.id)
  const replaces = whole?.parts.find((p) => p.id === a.instead!.part)
  const live = draft || a.status === 'running' || a.status === 'closing'
  const at = a.parts.filter((p) => !p.after.length).length
  const label = a.instead && a.status === 'over' ? '已併入原本的分工' : ASSIGNMENT_WORD[a.status]
  const rows = (
    <ul className="divide-y divide-border">
      {a.parts.map((p) => (
        <li key={p.id} data-part={p.id} className="py-3">
          {draft && editing === p.id
            ? <PartEditor assignment={a} part={p} members={members} onDirty={onDirty} onDone={() => setEditing(null)} />
            : <Row assignment={a} part={p} agents={agents} members={members} orders={orders.filter((o) => p.goalId && o.goalId === p.goalId)} onGoal={onGoal} onEdit={editing === null ? () => { onOpened(); setEditing(p.id) } : undefined} />}
        </li>
      ))}
    </ul>
  )
  if (!live) {
    return (
      <details className="rounded-md border border-border px-3 py-2">
        <summary onClick={onOpened} className="cursor-pointer break-words rounded-sm text-sm leading-6 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">分工：{a.summary}（{label}{a.status === 'over' && !a.instead && `，${doneText(a)}`}）</summary>
        {rows}
      </details>
    )
  }
  return (
    <section aria-label={`分工：${a.summary}`} className={cn('rounded-md border px-3 pb-3 pt-2.5', draft ? 'border-warning/50' : 'border-border')}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <h3 className="font-medium text-foreground">{a.instead ? '修改分工' : '分工'}</h3>
        <Mark tone={assignmentTone(a)}>{label}</Mark>
        {!draft && <span className="tabular-nums">{doneText(a)}</span>}
        <span className="flex-1" />
        <span>由 {nameOf(a.by)} 拆</span>
      </div>
      <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-6">{a.summary}</p>
      {replaces && <p className="break-words text-xs leading-5 text-muted-foreground">取代被退回的「{replaces.title}」{replaces.returned && `：${replaces.returned}`}</p>}
      {rows}
      <div className="space-y-2.5 border-t border-border pt-3">
        {a.clashes.map((c) => <p key={c.projectPath} className="break-words text-xs leading-5 text-warning">會同時改 {folder(c.projectPath)}：{c.parts.map((id) => `「${titleOf(id)}」`).join('、')}。PR 可能互相衝突，{draft ? '可以排成先後。' : '合併時請留意。'}</p>)}
        {a.left.length > 0 && <p className="break-words text-xs leading-5 text-muted-foreground">這次沒有分到：{a.left.map((l) => `${nameOf(l.agentId)}${l.why && `（${l.why}）`}`).join('、')}</p>}
        {draft && a.by === VIBEFLOW && room.kind !== 'direct' && !room.lead && <GetLead room={room} agents={agents} />}
        {draft && a.parts.some((p) => p.criteria.some((c) => c.kind === 'command')) && <p className="text-xs leading-5 text-warning">指令會在這台電腦執行，請逐條看過再確認。</p>}
        <Problem>{error && <span className="whitespace-pre-wrap">{error}</span>}</Problem>
        {draft ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" className="text-sm" disabled={busy || editing !== null} title={editing === null ? undefined : '先儲存或取消正在修改的項目'} onClick={() => void run(() => agentServer().confirmAssignment(a.id, a.revision))}>確認並開始</Button>
            <Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => void run(() => agentServer().stopAssignment(a.id))}>不做了</Button>
            {a.parts.length > 1 && <span className="text-xs text-muted-foreground">{at === a.parts.length ? `${at} 項同時開始` : `先開始 ${at} 項，其他的等前面完成`}</span>}
          </div>
        ) : a.status === 'closing'
          ? <p role="status" className="text-xs text-muted-foreground">每一項都結束了，正在寫總結…</p>
          : <HoldButton disabled={busy} title="按住以停止" className={cn(HOLD, '-ml-3')} onConfirm={() => void run(() => agentServer().stopAssignment(a.id))}>按住停止整份分工</HoldButton>}
      </div>
    </section>
  )
}
