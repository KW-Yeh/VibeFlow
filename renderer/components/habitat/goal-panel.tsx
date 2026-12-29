import { FileText, Plus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import type { CriterionInput } from '../../../packages/agent-server/src/client'
import { DEFAULT_LIMITS, LIMITS, type AgentView, type CriterionKind, type Goal, type GoalLimits, type ThreadEvent } from '../../../packages/agent-server/src/types'
import { DANGER, Field, FIELD, PermissionAsk, Problem, TellBox } from '@/components/habitat/parts'
import { FileView, opened, type Opened } from '@/components/habitat/room-files'
import { MarkdownContent } from '@/components/markdown-content'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/ui/hold-button'
import { IconButton } from '@/components/ui/icon-button'
import { Select } from '@/components/ui/select'
import { CRITERION_WORD, goalsOf, goalTone, goalWord, isOver, limitReached, needsPerson, stamp, timeline, usedText, type GoalTone, type TimelineEntry } from '@/lib/agent-view'
import { agentServer, useThread } from '@/lib/use-agents'
import { useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

const TONE: Record<GoalTone, string> = { warning: 'bg-warning', work: 'bg-tag-blue', good: 'bg-success', bad: 'bg-destructive', quiet: 'bg-muted-foreground' }

export function GoalMark({ goal }: { goal: Goal }) {
  const tone = goalTone(goal)
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 text-xs', tone === 'warning' ? 'text-warning' : tone === 'bad' ? 'text-destructive' : 'text-muted-foreground')}>
      <span aria-hidden="true" className={cn('size-2 rounded-full', TONE[tone])} />{goalWord(goal)}
    </span>
  )
}

/** An agent's goals: what goes on first, then what ended. */
export function GoalList({ agent, goals, onOpen, onNew }: { agent: AgentView; goals: readonly Goal[]; onOpen: (id: string) => void; onNew: () => void }) {
  const mine = goalsOf(goals, agent.id)
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-3">
        {mine.length === 0 && <p className="px-2 text-sm leading-6 text-muted-foreground">給{agent.name}一個目標，它會自己執行、驗證、修正，做完後交出報告。中途關掉 VibeFlow，下次開啟會接著做。</p>}
        <ul className="space-y-0.5">
          {mine.map((goal) => (
            <li key={goal.id}>
              <button type="button" data-agent-goal={goal.id} onClick={() => onOpen(goal.id)} className="flex w-full flex-col gap-0.5 rounded-md px-2 py-2 text-left outline-none hover:bg-foreground/5 focus-visible:ring-[3px] focus-visible:ring-ring/50">
                <span className="flex items-center gap-2">
                  <span className={cn('min-w-0 flex-1 truncate text-sm', !isOver(goal) && 'font-medium')}>{goal.title}</span>
                  <GoalMark goal={goal} />
                </span>
                <span className="line-clamp-2 text-xs leading-5 text-muted-foreground">{goal.waiting?.reason ?? (isOver(goal) ? `${stamp(goal.endedAt ?? goal.createdAt)} 結束` : goal.note ?? `${goal.used.steps} 步`)}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="shrink-0 border-t border-border px-4 py-3">
        <Button size="sm" className="text-sm" onClick={onNew}><Plus className="size-4" />新增目標</Button>
      </div>
    </div>
  )
}

const KINDS = (Object.keys(CRITERION_WORD) as CriterionKind[]).map((value) => ({ value, label: CRITERION_WORD[value] }))
const HINT: Record<CriterionKind, string> = { file: '工作資料夾裡的檔案，例如：報告.md', command: '結束碼為 0 就算通過，例如：node check.js', judge: '例如：列出三個以上的方案並比較優缺點' }

/** What counts as done, one line each. */
export function CriteriaField({ value, onChange }: { value: CriterionInput[]; onChange: (next: CriterionInput[]) => void }) {
  const patch = (at: number, next: Partial<CriterionInput>) => onChange(value.map((c, i) => (i === at ? { ...c, ...next } : c)))
  return (
    <div className="space-y-2">
      {value.map((criterion, i) => (
        <div key={i} className="space-y-1.5 rounded-md border border-border p-2">
          <div className="flex items-center gap-2">
            <Select aria-label={`條件 ${i + 1} 怎麼判定`} value={criterion.kind} onChange={(kind) => patch(i, { kind })} className={cn(FIELD, 'w-auto min-w-36')} options={KINDS} />
            <span className="flex-1" />
            <IconButton type="button" aria-label={`移除條件 ${i + 1}`} title="移除" onClick={() => onChange(value.filter((_, at) => at !== i))}><X className="size-4" /></IconButton>
          </div>
          <textarea aria-label={`條件 ${i + 1}`} rows={criterion.kind === 'judge' ? 2 : 1} value={criterion.text} maxLength={LIMITS.criterion} placeholder={HINT[criterion.kind]} onChange={(event) => patch(i, { text: event.target.value })} className={cn(FIELD, 'block resize-y', criterion.kind !== 'judge' && 'font-mono')} />
        </div>
      ))}
      <Button type="button" size="sm" variant="outline" className="text-sm" disabled={value.length >= LIMITS.criteria} onClick={() => onChange([...value, { kind: 'judge', text: '' }])}><Plus className="size-4" />加一個條件</Button>
    </div>
  )
}

const filled = (list: CriterionInput[]) => list.map((c) => ({ kind: c.kind, text: c.text.trim() })).filter((c) => c.text)

/** The limits as a person writes them: hours, and nothing for no limit on tokens. */
interface LimitText { steps: string; verifies: string; hours: string; outputTokens: string }
const limitText = (l: GoalLimits): LimitText => ({ steps: String(l.steps), verifies: String(l.verifies), hours: String(Math.round((l.activeMs / 3600_000) * 100) / 100), outputTokens: l.outputTokens ? String(l.outputTokens) : '' })
/** Null when something in it is not a number above zero; 0 tokens is no limit. */
function limitsOf(t: LimitText): Partial<GoalLimits> | null {
  const [steps, verifies, hours] = [t.steps, t.verifies, t.hours].map(Number)
  const outputTokens = Number(t.outputTokens || 0)
  if (![steps, verifies].every((n) => Number.isInteger(n) && n > 0) || !(hours > 0) || !Number.isInteger(outputTokens) || outputTokens < 0) return null
  return { steps, verifies, activeMs: Math.round(hours * 3600_000), outputTokens }
}

export function LimitFields({ value, onChange }: { value: GoalLimits; onChange: (next: Partial<GoalLimits> | null) => void }) {
  const [text, setText] = useState(() => limitText(value))
  const field = (key: keyof LimitText, label: string, more: { step?: string; placeholder?: string } = {}) => (
    <Field label={label}>
      <input type="number" min={key === 'hours' ? 0.1 : 1} step={more.step ?? '1'} value={text[key]} placeholder={more.placeholder} onChange={(event) => { const next = { ...text, [key]: event.target.value }; setText(next); onChange(limitsOf(next)) }} className={FIELD} />
    </Field>
  )
  return (
    <div className="grid grid-cols-2 gap-3">
      {field('steps', '最多幾步')}
      {field('verifies', '最多驗證幾次')}
      {field('hours', '最多執行幾小時', { step: '0.1' })}
      {field('outputTokens', '輸出 token 上限', { placeholder: '不限' })}
    </div>
  )
}

/** A new goal: what is wanted, and what counts as done if the person already knows. */
export function GoalForm({ agents, start, limits = DEFAULT_LIMITS, onDirty, onSaved, onCancel }: {
  agents: readonly AgentView[]
  /** Read once, when the form opens. */
  start: { agentId: string; text?: string }
  limits?: GoalLimits
  onDirty: (dirty: boolean) => void
  onSaved: (id: string) => void
  onCancel: () => void
}) {
  const [agentId, setAgentId] = useState(start.agentId)
  const [text, setText] = useState(start.text ?? '')
  const [criteria, setCriteria] = useState<CriterionInput[]>([])
  const [own, setOwn] = useState<Partial<GoalLimits> | null>({})
  const [priority, setPriority] = useState(false)
  const { busy, error, run } = useAction()
  const changed = text !== (start.text ?? '') || criteria.length > 0
  useEffect(() => onDirty(changed), [changed, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])
  const agent = agents.find((a) => a.id === agentId)
  const written = filled(criteria)
  const ready = Boolean(agent && text.trim() && own)
  const create = async () => {
    let id = ''
    if (!(await run(async () => { id = (await agentServer().createGoal({ agentId, text: text.trim(), ...(written.length ? { criteria: written } : {}), limits: own!, ...(priority ? { priority } : {}) })).id }))) return
    onDirty(false)
    onSaved(id)
  }
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); if (ready && !busy) void create() }}>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <Field label="交給誰">
          <Select aria-label="交給誰" value={agentId} onChange={setAgentId} className={FIELD} options={agents.map((a) => ({ value: a.id, label: a.name }))} />
        </Field>
        <Field label="想要的結果" note="寫出要得到什麼。改程式碼的部分，它會送工作單交給工廠">
          <textarea rows={6} value={text} maxLength={LIMITS.text} placeholder="例如：比較三個離線同步的做法，寫成一頁建議，說明選哪一個和為什麼" onChange={(event) => setText(event.target.value)} className={cn(FIELD, 'leading-6')} />
        </Field>
        <div className="space-y-1.5">
          <h3 className="text-sm font-medium">怎樣算完成</h3>
          <p className="text-xs text-muted-foreground">可以不寫，{agent?.name ?? '它'}會先草擬，等你確認後才開始。</p>
          <CriteriaField value={criteria} onChange={setCriteria} />
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-sm">
          <input type="checkbox" checked={priority} onChange={(event) => setPriority(event.target.checked)} className="size-4 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />優先，排在其他目標前面
        </label>
        <details>
          <summary className="cursor-pointer rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">上限</summary>
          <div className="mt-3"><LimitFields value={limits} onChange={setOwn} /></div>
        </details>
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        <Problem>{error}</Problem>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" className="text-sm" disabled={!ready || busy}>{written.length ? '開始' : '草擬完成條件'}</Button>
          <Button type="button" size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={onCancel}>取消</Button>
        </div>
      </div>
    </form>
  )
}

/** The criteria, to confirm or to change; changing them once it has started has everything checked again. */
function EditCriteria({ goal, onDirty, onDone }: { goal: Goal; onDirty: (dirty: boolean) => void; onDone?: () => void }) {
  const [list, setList] = useState<CriterionInput[]>(() => goal.criteria.map(({ kind, text }) => ({ kind, text })))
  const [touched, setTouched] = useState(false)
  const { busy, error, run } = useAction()
  const confirm = goal.status === 'draft'
  useEffect(() => onDirty(touched), [touched, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])
  return (
    <div className="space-y-3">
      <CriteriaField value={list} onChange={(next) => { setTouched(true); setList(next) }} />
      {confirm && list.some((c) => c.kind === 'command') && <p className="text-xs leading-5 text-warning">指令會在這台電腦執行，請逐條看過再確認。</p>}
      <Problem>{error}</Problem>
      <div className="flex gap-2">
        <Button size="sm" className="text-sm" disabled={busy || !filled(list).length} onClick={() => void run(async () => { await agentServer().setCriteria(goal.id, filled(list)); setTouched(false); onDone?.() })}>{confirm ? '確認並開始' : '儲存並重新驗證'}</Button>
        {onDone && <Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={onDone}>取消</Button>}
      </div>
    </div>
  )
}

function Section({ title, extra, children }: { title: string; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2">
      <div className="flex min-h-6 items-center gap-2"><h3 className="flex-1 text-sm font-semibold">{title}</h3>{extra}</div>
      {children}
    </section>
  )
}

function Entry({ entry, threadId }: { entry: TimelineEntry; threadId: string }) {
  const [full, setFull] = useState<string | null>(null)
  const { busy, error, run } = useAction()
  if (entry.kind === 'mark') return <p className={cn('break-words text-xs leading-5', entry.failed ? 'text-destructive' : 'text-muted-foreground')}>{entry.label}{entry.text && `：${entry.text}`}</p>
  if (entry.kind === 'work') {
    return (
      <div className="min-w-0 text-xs leading-5">
        <span className={cn('font-medium', entry.failed ? 'text-destructive' : 'text-muted-foreground')}>{entry.label}</span>
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-muted-foreground">{full ?? entry.text}</pre>
        {entry.full && full === null && <Button size="sm" variant="ghost" className="-ml-2.5 text-xs" disabled={busy} onClick={() => void run(async () => setFull(await agentServer().output(threadId, entry.full!)))}>顯示完整輸出</Button>}
        <Problem>{error}</Problem>
      </div>
    )
  }
  const speech = entry.kind === 'agent' || entry.kind === 'plan'
  return (
    <div className={cn('min-w-0 text-sm leading-6', entry.kind === 'person' && 'rounded-md bg-foreground/5 px-3 py-2')}>
      <p className={cn('text-xs', entry.failed ? 'text-destructive' : 'text-muted-foreground')}>{entry.label}・<time dateTime={new Date(entry.at).toISOString()}>{stamp(entry.at)}</time></p>
      {speech ? <MarkdownContent source={entry.text ?? ''} className="rounded-none bg-transparent p-0 text-foreground" /> : <p className="whitespace-pre-wrap break-words">{entry.text}</p>}
    </div>
  )
}

/** The record in order; a run of tool uses is one line until it is opened. */
function Record({ events, typing, threadId, at }: { events: readonly ThreadEvent[]; typing?: string; threadId: string; at?: number }) {
  const box = useRef<HTMLOListElement>(null)
  const groups: (TimelineEntry | TimelineEntry[])[] = []
  for (const entry of timeline(events)) {
    const last = groups.at(-1)
    if (entry.kind !== 'work') groups.push(entry)
    else if (Array.isArray(last)) last.push(entry)
    else groups.push([entry])
  }
  // A proposal's source: shown, wherever it is in the list.
  useEffect(() => {
    if (!at) return
    const found = [...(box.current?.querySelectorAll<HTMLElement>('[data-seq]') ?? [])].findLast((el) => Number(el.dataset.seq) <= at)
    found?.closest('details')?.setAttribute('open', '')
    found?.scrollIntoView({ block: 'center' })
  }, [at])
  return (
    <ol ref={box} className="space-y-3">
      {groups.map((group) => {
        if (!Array.isArray(group)) return <li key={group.seq} data-seq={group.seq} className={cn(at === group.seq && 'rounded-md outline outline-2 outline-offset-4 outline-primary')}><Entry entry={group} threadId={threadId} /></li>
        const failed = group.some((e) => e.failed)
        const last = group.findLast((e) => e.text)
        return (
          <li key={group[0].seq}>
            <details>
              <summary className="cursor-pointer truncate rounded-sm text-xs leading-5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">用了工具{failed && <span className="text-destructive">（有失敗）</span>}：{group.filter((e) => e.label !== '結果' && e.label !== '失敗').map((e) => e.text || e.label).at(-1) ?? last?.text}</summary>
              <div className="mt-2 space-y-2 border-l border-border pl-3">{group.map((e) => <div key={e.seq} data-seq={e.seq}><Entry entry={e} threadId={threadId} /></div>)}</div>
            </details>
          </li>
        )
      })}
      {typing && <li aria-live="off" className="whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">{typing}</li>}
    </ol>
  )
}

/** Everything about one goal: what it waits for, how far it is, what came of it, and its record. */
export function GoalPanel({ goal, agent, at, connected, onDirty, onDeleted }: {
  goal: Goal
  agent: AgentView
  /** An event to go to, in its record. */
  at?: number
  connected: boolean
  onDirty: (dirty: boolean) => void
  onDeleted: () => void
}) {
  const threadId = `goal-${goal.id}`
  const { events, typing, error: readError } = useThread(threadId)
  const { busy, error, run } = useAction()
  const [editing, setEditing] = useState(false)
  const [limits, setLimits] = useState<Partial<GoalLimits> | null>({})
  const [report, setReport] = useState<string | null>(null)
  const [files, setFiles] = useState<string[]>([])
  const [file, setFile] = useState<Opened | null>(null)
  const over = isOver(goal)
  const going = ['running', 'verifying', 'drafting', 'queued'].includes(goal.status)
  const steps = goal.used.steps
  useEffect(() => {
    let live = true
    if (over) void agentServer().goalReport(goal.id).then((text) => { if (live) setReport(text) }, () => undefined)
    else setReport(null)
    void agentServer().goalFiles(goal.id).then((r) => { if (live) setFiles(r.files) }, () => undefined)
    return () => { live = false }
  }, [goal.id, over, steps, goal.endedAt])

  const more = goal.status === 'incomplete' ? limitReached(goal) : null
  const act = (work: () => Promise<unknown>) => void run(work)
  const say = (mode: 'steer' | 'instead') => (text: string) => run(() => agentServer().post(threadId, text, { mode }))
  if (file) return <FileView file={file} back="回目標" onBack={() => setFile(null)} />
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div tabIndex={0} role="region" aria-label={`目標：${goal.title}`} className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-4 outline-none focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1"><GoalMark goal={goal} />{goal.priority && <span className="text-xs text-muted-foreground">優先</span>}<span className="text-xs text-muted-foreground">{usedText(goal).join('・')}</span></div>
          <p className="whitespace-pre-wrap break-words text-sm leading-6">{goal.text}</p>
          {goal.note && !over && <p className="break-words text-sm leading-6 text-muted-foreground">目前：{goal.note}</p>}
        </div>

        {goal.waiting?.kind === 'permission' && goal.waiting.request && <PermissionAsk key={goal.waiting.request.id} name={agent.name} request={goal.waiting.request} goal />}
        {goal.waiting && goal.waiting.kind !== 'permission' && (
          <div className={cn('space-y-2 rounded-md border px-3 py-2.5 text-sm', needsPerson(goal) ? 'border-warning/50' : 'border-border')}>
            <p className="whitespace-pre-wrap break-words leading-6"><span className={cn('font-medium', needsPerson(goal) && 'text-warning')}>{goalWord(goal)}</span>：{goal.waiting.reason}{goal.waiting.until && `（${stamp(goal.waiting.until)}）`}</p>
            {goal.waiting.kind === 'question' && <p className="text-xs text-muted-foreground">在下面回答，它就會繼續。</p>}
            {goal.waiting.kind !== 'question' && <Button size="sm" variant="outline" className="text-sm" disabled={busy} onClick={() => act(() => agentServer().resumeGoal(goal.id))}>{goal.waiting.kind === 'error' ? '再試一次' : '現在就繼續'}</Button>}
          </div>
        )}

        {over && report !== null && (
          // Its first line is the title, which is already at the top.
          <Section title="報告"><MarkdownContent source={report.replace(/^# .*\n+/, '')} className="rounded-none bg-transparent p-0 text-foreground [&_h2]:text-sm" /></Section>
        )}

        {(!over || !report) && (
          <Section
            title={goal.status === 'draft' ? '確認完成條件' : '完成條件'}
            extra={!editing && goal.status !== 'draft' && goal.status !== 'drafting' && goal.criteria.length > 0 && <Button size="sm" variant="ghost" className="text-sm" onClick={() => setEditing(true)}>修改</Button>}
          >
            {goal.status === 'drafting' && <p className="text-sm text-muted-foreground">{agent.name}正在草擬，寫好後會請你確認。</p>}
            {goal.status === 'draft' ? <EditCriteria key={JSON.stringify(goal.criteria)} goal={goal} onDirty={onDirty} />
              : editing ? <EditCriteria goal={goal} onDirty={onDirty} onDone={() => setEditing(false)} />
              : (
                <ul className="space-y-2">
                  {goal.criteria.map((c) => {
                    const result = goal.results?.find((r) => r.id === c.id)
                    return (
                      <li key={c.id} className="flex gap-2 text-sm leading-6">
                        <span className={cn('w-4 shrink-0 text-center', result ? (result.pass ? 'text-success' : 'text-destructive') : 'text-muted-foreground')}><span aria-hidden="true">{result ? (result.pass ? '✓' : '✗') : '○'}</span><span className="sr-only">{result ? (result.pass ? '通過' : '沒通過') : '還沒驗證'}</span></span>
                        <span className="min-w-0 flex-1 break-words"><span className="text-xs text-muted-foreground">{CRITERION_WORD[c.kind]}　</span><span className={cn(c.kind !== 'judge' && 'font-mono text-xs')}>{c.text}</span>{result && <span className="block text-xs leading-5 text-muted-foreground">{result.evidence}</span>}</span>
                      </li>
                    )
                  })}
                </ul>
              )}
          </Section>
        )}

        {goal.plan && !over && <Section title="計畫"><MarkdownContent source={goal.plan} className="rounded-none bg-transparent p-0 text-foreground" /></Section>}

        {files.length > 0 && (
          <Section title="產出的檔案">
            <ul className="space-y-0.5">
              {files.map((name) => (
                <li key={name}>
                  <button type="button" disabled={busy} onClick={() => act(async () => setFile(opened(name, await agentServer().goalFile(goal.id, name))))} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-foreground/5 focus-visible:ring-[3px] focus-visible:ring-ring/50">
                    <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /><span className="min-w-0 flex-1 truncate">{name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section title="記錄">
          <Problem>{readError}</Problem>
          {!events && !readError && <p role="status" className="text-sm text-muted-foreground">讀取中…</p>}
          {events && <Record events={events} typing={typing[agent.id]} threadId={threadId} at={at} />}
        </Section>

        <fieldset disabled={!connected} className="space-y-3 border-t border-border pt-4">
          {(going || goal.status === 'incomplete' || goal.status === 'stopped') && (
            <details>
              <summary className="cursor-pointer rounded-sm text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">調整上限</summary>
              <div className="mt-3 space-y-3">
                <LimitFields key={JSON.stringify(goal.limits)} value={goal.limits} onChange={setLimits} />
                <Button size="sm" variant="outline" className="text-sm" disabled={busy || !limits || !Object.keys(limits).length} onClick={() => act(() => agentServer().resumeGoal(goal.id, limits!))}>{over ? '儲存並繼續' : '儲存'}</Button>
              </div>
            </details>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {goal.status === 'queued' && <Button size="sm" variant="ghost" className="-ml-2.5 text-sm" disabled={busy} onClick={() => act(() => agentServer().setPriority(goal.id, !goal.priority))}>{goal.priority ? '取消優先' : '優先處理'}</Button>}
            <HoldButton disabled={busy} title="按住以刪除" className={DANGER} onConfirm={() => void run(() => agentServer().deleteGoal(goal.id)).then((ok) => { if (ok) onDeleted() })}>按住刪除目標與檔案</HoldButton>
          </div>
        </fieldset>
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        <Problem>{error}</Problem>
        {goal.status !== 'draft' && <TellBox key={goal.id} of={threadId} label={goal.waiting?.kind === 'question' ? `回答${agent.name}` : `告訴${agent.name}`} placeholder={goal.waiting?.kind === 'question' ? '你的回答' : over ? '問它關於這個目標的事' : '補充或改方向，它在下一個動作前就會讀到'} busy={busy} onSend={say('steer')} {...(goal.status === 'running' ? { instead: say('instead') } : {})} />}
        {goal.status === 'draft' && <TellBox key={`${goal.id}-draft`} of={`${threadId}-draft`} label="告訴它條件要怎麼改" placeholder="條件不對？說要怎麼改，它會重新草擬" busy={busy} onSend={say('steer')} />}
        <div className="flex flex-wrap items-center gap-2">
          {!over && <Button size="sm" variant="outline" className="text-sm" disabled={busy} onClick={() => act(() => agentServer().stopGoal(goal.id))}>停止</Button>}
          {over && goal.status !== 'done' && <Button size="sm" className="text-sm" disabled={busy} onClick={() => act(() => agentServer().resumeGoal(goal.id, more ?? undefined))}>{more ? '提高上限並繼續' : '接著做'}</Button>}
          {more && <span className="text-xs text-muted-foreground">{[more.steps && `最多 ${more.steps} 步`, more.verifies && `驗證 ${more.verifies} 次`, more.activeMs && `執行 ${Math.round(more.activeMs / 360_000) / 10} 小時`, more.outputTokens && `輸出 ${more.outputTokens} token`].filter(Boolean).join('、')}</span>}
        </div>
      </div>
    </div>
  )
}
