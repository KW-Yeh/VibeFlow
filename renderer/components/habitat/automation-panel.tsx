import { Pencil, Plus, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'

import type { CriterionInput } from '../../../packages/agent-server/src/client'
import { DEFAULT_LIMITS, LIMITS, type GoalLimits, type Schedule, type ServerSnapshot, type ThreadView, type TriggerAction } from '../../../packages/agent-server/src/types'
import { CriteriaField, LimitFields } from '@/components/habitat/goal-panel'
import { Field, FIELD, Problem } from '@/components/habitat/parts'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/ui/hold-button'
import { IconButton } from '@/components/ui/icon-button'
import { Select } from '@/components/ui/select'
import { cronOf, repeatOf, stamp, WEEKDAYS, whenText, type Repeat } from '@/lib/agent-view'
import { agentServer } from '@/lib/use-agents'
import { useAction } from '@/lib/use-habitat'
import { getAutostart, setAutostart, type Autostart } from '@/lib/api'
import { cn } from '@/lib/utils'

const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone
type Trigger = 'schedule' | 'hook'

const targetOf = (action: TriggerAction, state: ServerSnapshot) =>
  action.kind === 'goal' ? `給${state.agents.find((a) => a.id === action.agentId)?.name ?? '？'}一個目標`
    : `在「${state.threads.find((t) => t.id === action.threadId)?.name ?? '？'}」說`

function Row({ name, when, note, action, state, enabled, onEnable, onEdit, onDelete }: {
  name: string
  when: string
  note?: string
  action: TriggerAction
  state: ServerSnapshot
  enabled: boolean
  onEnable: (on: boolean) => Promise<void>
  onEdit?: () => void
  onDelete: () => Promise<void>
}) {
  const { busy, error, run } = useAction()
  return (
    <li className="space-y-1 rounded-md border border-border px-3 py-2.5">
      <div className="flex items-center gap-1">
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{name}</span>
        <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input type="checkbox" checked={enabled} disabled={busy} onChange={(event) => { const on = event.target.checked; void run(() => onEnable(on)) }} className="size-4 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />啟用</label>
        {onEdit && <IconButton aria-label={`修改 ${name}`} title="修改" onClick={onEdit}><Pencil className="size-4" /></IconButton>}
        <HoldButton aria-label={`刪除 ${name}`} title="按住以刪除" disabled={busy} className="rounded-full p-1.5 text-muted-foreground hover:text-destructive" onConfirm={() => void run(onDelete)}><Trash2 className="size-4" /></HoldButton>
      </div>
      <p className="text-xs text-muted-foreground">{when}</p>
      <p className="line-clamp-2 text-sm leading-6"><span className="text-muted-foreground">{targetOf(action, state)}：</span>{action.text}</p>
      {note && <p className="break-words text-xs text-muted-foreground">{note}</p>}
      <Problem>{error}</Problem>
    </li>
  )
}

/** What wakes the agents without anyone speaking to them: the clock, and other programs on this computer. */
export function TriggerList({ state, onNew, onEdit }: { state: ServerSnapshot; onNew: (kind: Trigger) => void; onEdit: (id: string) => void }) {
  return (
    <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-4">
      <section aria-label="排程" className="space-y-2">
        <div className="flex items-center gap-2"><h3 className="flex-1 text-sm font-semibold">排程</h3><Button size="sm" variant="outline" className="text-sm" disabled={!state.agents.length} onClick={() => onNew('schedule')}><Plus className="size-4" />新增排程</Button></div>
        {state.schedules.length === 0 && <p className="text-sm leading-6 text-muted-foreground">還沒有排程。時間到時，VibeFlow 要開著、電腦要醒著才會執行；錯過的會在回來後補做一次。</p>}
        <ul className="space-y-2">
          {state.schedules.map((s) => (
            <Row
              key={s.id} name={s.name} action={s.action} state={state} enabled={s.enabled}
              when={[whenText(s.when, HERE), s.enabled && s.nextAt && s.when.kind === 'cron' && `下次 ${stamp(s.nextAt)}`, s.by === 'agent' && 'agent 自己約的'].filter(Boolean).join('・')}
              note={s.lastAt ? `上次 ${stamp(s.lastAt)}${s.lastNote ? `：${s.lastNote}` : ''}` : undefined}
              onEnable={(on) => agentServer().enableSchedule(s.id, on)} onEdit={() => onEdit(s.id)} onDelete={() => agentServer().deleteSchedule(s.id)}
            />
          ))}
        </ul>
      </section>
      <section aria-label="Webhook" className="space-y-2">
        <div className="flex items-center gap-2"><h3 className="flex-1 text-sm font-semibold">Webhook</h3><Button size="sm" variant="outline" className="text-sm" disabled={!state.agents.length} onClick={() => onNew('hook')}><Plus className="size-4" />新增 webhook</Button></div>
        {state.hooks.length === 0 && <p className="text-sm leading-6 text-muted-foreground">讓這台電腦上的其他程式叫醒 agent，例如測試失敗的時候。其他電腦連不進來。</p>}
        <ul className="space-y-2">
          {state.hooks.map((h) => (
            <Row
              key={h.id} name={h.name} action={h.action} state={state} enabled={h.enabled} when={`/hooks/${h.id}`}
              note={h.lastAt ? `上次收到 ${stamp(h.lastAt)}${h.lastNote ? `：${h.lastNote}` : ''}` : '還沒有收到過'}
              onEnable={(on) => agentServer().enableHook(h.id, on)} onDelete={() => agentServer().deleteHook(h.id)}
            />
          ))}
        </ul>
      </section>
    </div>
  )
}

/** `datetime-local`'s text for a time, in this computer's zone. */
const localText = (at: number) => new Date(at - new Date(at).getTimezoneOffset() * 60_000).toISOString().slice(0, 16)

/** A schedule, or a webhook: they do the same things and differ in what sets them off. */
export function TriggerForm({ kind, state, start, onDirty, onDone }: {
  kind: Trigger
  state: ServerSnapshot
  /** The one that is changed. Read once, when the form opens. */
  start?: Schedule
  onDirty: (dirty: boolean) => void
  onDone: () => void
}) {
  const threads = state.threads.filter((t): t is ThreadView => t.kind !== 'goal')
  const [name, setName] = useState(start?.name ?? '')
  const [does, setDoes] = useState<TriggerAction['kind']>(start?.action.kind ?? 'goal')
  const [threadId, setThreadId] = useState(start?.action.kind === 'say' ? start.action.threadId : threads[0]?.id ?? '')
  const [agentId, setAgentId] = useState(start?.action.kind === 'goal' ? start.action.agentId : state.agents[0]?.id ?? '')
  const [text, setText] = useState(start?.action.text ?? '')
  const [criteria, setCriteria] = useState<CriterionInput[]>(start?.action.kind === 'goal' ? start.action.criteria : [{ kind: 'judge', text: '' }])
  const was = start?.when.kind === 'cron' ? repeatOf(start.when.cron) : { repeat: 'daily' as Repeat, time: '09:00', weekday: 1 }
  const [repeat, setRepeat] = useState<Repeat | 'once'>(start?.when.kind === 'once' ? 'once' : was.repeat)
  const [time, setTime] = useState(was.time)
  const [weekday, setWeekday] = useState(was.weekday)
  const [cron, setCron] = useState(start?.when.kind === 'cron' ? start.when.cron : '0 9 * * *')
  const [once, setOnce] = useState(() => localText(start?.when.kind === 'once' ? start.when.at : Date.now() + 3600_000))
  const [skip, setSkip] = useState(start?.missed === 'skip')
  const [made, setMade] = useState<{ secret: string; path: string } | null>(null)
  const { busy, error, run } = useAction()
  const changed = !made && Boolean(name !== (start?.name ?? '') || text !== (start?.action.text ?? ''))
  useEffect(() => onDirty(changed), [changed, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])

  const written = criteria.map((c) => ({ kind: c.kind, text: c.text.trim() })).filter((c) => c.text)
  const action: TriggerAction = does === 'goal' ? { kind: 'goal', agentId, text: text.trim(), criteria: written } : { kind: 'say', threadId, text: text.trim(), ...(start?.action.kind === 'say' && start.action.rounds ? { rounds: start.action.rounds } : {}) }
  const ready = Boolean(name.trim() && text.trim() && (does === 'say' || written.length) && (kind === 'hook' || (repeat === 'once' ? once : repeat === 'custom' ? cron.trim() : time)))
  const save = () => run(async () => {
    if (kind === 'hook') {
      const hook = await agentServer().createHook({ name: name.trim(), action })
      setMade(hook)
      return
    }
    // A repeating one keeps the zone it was made in.
    const timezone = start?.when.kind === 'cron' ? start.when.timezone : HERE
    const when: Schedule['when'] = repeat === 'once' ? { kind: 'once', at: new Date(once).getTime() } : { kind: 'cron', cron: repeat === 'custom' ? cron.trim() : cronOf(repeat, time, weekday), timezone }
    await agentServer().saveSchedule({ ...(start ? { id: start.id } : {}), name: name.trim(), when, action, missed: skip ? 'skip' : 'once', enabled: start?.enabled ?? true })
    onDirty(false)
    onDone()
  })

  if (made) {
    return (
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-4 py-4">
        <p className="text-sm leading-6"><span className="font-medium text-warning">密鑰只顯示這一次。</span>離開後就看不到了，忘記時要刪掉重建。</p>
        <pre tabIndex={0} role="region" aria-label="呼叫方式" className="overflow-x-auto whitespace-pre-wrap break-all rounded-md border border-border px-3 py-2 font-mono text-xs leading-5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">{`curl -X POST ${window.location.origin}${made.path} \\\n  -H 'Authorization: Bearer ${made.secret}' \\\n  -d '發生的事'`}</pre>
        <p className="text-xs leading-5 text-muted-foreground">只收這台電腦送來的內容，最多 64 KB，每分鐘 10 次。內容會標成外部資料，不會當成你的指示。</p>
        <Button size="sm" className="text-sm" onClick={onDone}>我記下來了</Button>
      </div>
    )
  }
  return (
    <form className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => { event.preventDefault(); if (ready && !busy) void save() }}>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <Field label="名稱"><input value={name} maxLength={100} placeholder={kind === 'hook' ? '例如：測試失敗' : '例如：每週整理進度'} onChange={(event) => setName(event.target.value)} className={FIELD} /></Field>
        {kind === 'schedule' && (
          <div className="space-y-3">
            <Field label="什麼時候">
              <Select aria-label="什麼時候" value={repeat} onChange={setRepeat} className={FIELD} options={[{ value: 'once', label: '一次' }, { value: 'daily', label: '每天' }, { value: 'weekdays', label: '平日' }, { value: 'weekly', label: '每週' }, { value: 'custom', label: '自訂（cron）' }]} />
            </Field>
            {repeat === 'once' ? <input type="datetime-local" aria-label="日期與時間" value={once} onChange={(event) => setOnce(event.target.value)} className={FIELD} />
              : repeat === 'custom' ? <Field label="cron" note="分 時 日 月 星期；最短間隔 15 分鐘"><input value={cron} onChange={(event) => setCron(event.target.value)} className={cn(FIELD, 'font-mono')} /></Field>
              : (
                <div className="flex gap-3">
                  {repeat === 'weekly' && <Select aria-label="星期幾" value={String(weekday)} onChange={(day) => setWeekday(Number(day))} className={FIELD} options={WEEKDAYS.map((day, i) => ({ value: String(i), label: `星期${day}` }))} />}
                  <input type="time" aria-label="時間" value={time} onChange={(event) => setTime(event.target.value)} className={FIELD} />
                </div>
              )}
            <label className="flex cursor-pointer items-center gap-2 text-sm"><input type="checkbox" checked={!skip} onChange={(event) => setSkip(!event.target.checked)} className="size-4 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />錯過時，回來後補做一次</label>
          </div>
        )}
        <Field label="要做什麼">
          <Select aria-label="要做什麼" value={does} onChange={setDoes} className={FIELD} options={[{ value: 'goal', label: '開始一個新的目標' }, { value: 'say', label: '在對話裡說一句話' }]} />
        </Field>
        {does === 'goal'
          ? <Field label="交給誰"><Select aria-label="交給誰" value={agentId} onChange={setAgentId} className={FIELD} options={state.agents.map((a) => ({ value: a.id, label: a.name }))} /></Field>
          : <Field label="在哪個對話"><Select aria-label="在哪個對話" value={threadId} onChange={setThreadId} className={FIELD} options={threads.map((t) => ({ value: t.id, label: t.name }))} /></Field>}
        <Field label={does === 'goal' ? '想要的結果' : '要說的話'}><textarea rows={5} value={text} maxLength={LIMITS.text} onChange={(event) => setText(event.target.value)} className={cn(FIELD, 'leading-6')} /></Field>
        {does === 'goal' && (
          <div className="space-y-1.5">
            <h3 className="text-sm font-medium">怎樣算完成</h3>
            <p className="text-xs text-muted-foreground">它會自己開始，所以至少要先寫好一個條件。</p>
            <CriteriaField value={criteria} onChange={setCriteria} />
          </div>
        )}
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        <Problem>{error}</Problem>
        <div className="flex gap-2">
          <Button type="submit" size="sm" className="text-sm" disabled={!ready || busy}>{start ? '儲存' : '建立'}</Button>
          <Button type="button" size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={onDone}>取消</Button>
        </div>
      </div>
    </form>
  )
}

/** How the agents run, for all of them. */
export function ServerSettingsPanel({ state }: { state: ServerSnapshot }) {
  const { settings, firstPass } = state
  const [limits, setLimits] = useState<Partial<GoalLimits> | null>({})
  const [auto, setAuto] = useState<Autostart | null>(null)
  const { busy, error, run } = useAction()
  useEffect(() => { void getAutostart().then(setAuto, () => undefined) }, [])
  return (
    <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-4 py-4">
      <Problem>{error}</Problem>
      <Field label="同時執行幾個" note="另外保留一個給你的訊息，忙的時候也會先回你">
        <Select aria-label="同時執行幾個" value={String(settings.maxRunning)} disabled={busy} onChange={(n) => void run(() => agentServer().saveSettings({ maxRunning: Number(n) }))} className={FIELD} options={[1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({ value: String(n), label: String(n) }))} />
      </Field>
      <div className="space-y-1">
        <label className="flex cursor-pointer items-center gap-2 text-sm font-medium"><input type="checkbox" checked={settings.review} disabled={busy} onChange={(event) => { const review = event.target.checked; void run(() => agentServer().saveSettings({ review })) }} className="size-4 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />目標結束後回顧</label>
        <p className="text-xs leading-5 text-muted-foreground">找出值得記住的事向你提案，會多用一些額度。{firstPass.judged > 0 && `目前第一次驗證就通過的目標：${firstPass.passed}／${firstPass.judged}。`}</p>
      </div>
      {auto?.supported && (
        <div className="space-y-1">
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium"><input type="checkbox" checked={auto.enabled} disabled={busy} onChange={(event) => { const on = event.target.checked; void run(async () => setAuto(await setAutostart(on))) }} className="size-4 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />登入電腦時啟動 VibeFlow</label>
          <p className="text-xs leading-5 text-muted-foreground">在背景執行，不開瀏覽器。排程和沒做完的目標才會在重開機後繼續。</p>
        </div>
      )}
      <section aria-label="新目標的上限" className="space-y-3">
        <h3 className="text-sm font-medium">新目標的上限</h3>
        <LimitFields key={JSON.stringify(settings.limits)} value={{ ...DEFAULT_LIMITS, ...settings.limits }} onChange={setLimits} />
        <Button size="sm" variant="outline" className="text-sm" disabled={busy || !limits || !Object.keys(limits).length} onClick={() => void run(() => agentServer().saveSettings({ limits: limits! }))}>儲存</Button>
      </section>
      <section aria-label="執行的限制" className="space-y-1.5 border-t border-border pt-4 text-xs leading-5 text-muted-foreground">
        <h3 className="text-sm font-medium text-foreground">Agent 能碰到什麼</h3>
        <p>它們用你的帳號在這台電腦執行，不在容器裡。Codex 由作業系統的沙盒限制，Claude 由它自己的權限規則限制，不是完全隔離。</p>
        <p>可以寫的只有目標的工作資料夾、自己的記憶和聊天室的共用檔案；設定的專案只能讀。改程式碼會交給工廠。</p>
        <p>電腦關機或睡眠時不會執行，回來後接著做。</p>
      </section>
    </div>
  )
}
