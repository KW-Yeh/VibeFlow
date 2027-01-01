import { Check, ExternalLink, FileText, GitPullRequest, SquareTerminal } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RemoteDetail, RemoteItem, RemoteTurn } from '../../core/src/remote/protocol'
import { actions } from './app'
import { AskActions, AskCard, useSettled } from './ask'
import { Composer } from './composer'
import Doc from './markdown'
import { isRunning } from './lists'
import { nav, type Screen } from './nav'
import { canRetry, pending, stageText } from './ops'
import { ago } from './time'
import { cn, ConnectionBar, Notice, HoldButton, Segments, Said, Spinner, TopBar, useNow, useOnline, useShown } from './ui'

function Steps({ steps, line }: { steps: NonNullable<RemoteDetail['steps']>; line: string }) {
  return (
    <ol>
      {steps.map((s, i) => (
        <li key={i} className={cn('relative flex gap-3.5 pb-4 text-[15.5px] not-last:before:absolute not-last:before:top-6 not-last:before:bottom-0 not-last:before:left-2.5 not-last:before:w-0.5 not-last:before:bg-white/12', s.state === 'todo' && 'text-muted-foreground')}>
          <span aria-hidden="true" className={cn('mt-px grid size-[22px] flex-none place-items-center rounded-full bg-accent text-[13px] font-bold', s.state === 'done' && 'bg-success/20 text-success', s.state === 'now' && 'bg-transparent', s.state === 'wait' && 'bg-warning text-[#1c1503]')}>
            {s.state === 'done' ? <Check size={14} strokeWidth={3} /> : s.state === 'now' ? <Spinner /> : s.state === 'wait' ? '!' : ''}
          </span>
          <span>
            <span className="sr-only">{{ done: '完成：', now: '進行中：', wait: '等你：', todo: '還沒開始：' }[s.state]}</span>
            {s.label}
            {(s.state === 'now' || s.state === 'wait') && line && <small className="block text-sm text-muted-foreground">{line}</small>}
          </span>
        </li>
      ))}
    </ol>
  )
}

const same = (a: string, b: string) => a.trim().slice(0, 200) === b.trim().slice(0, 200)

function Conversation({ turns, receipt }: { turns: RemoteTurn[]; receipt?: { text: string; note: string } }) {
  // What was just sent, until the agent's own record has it.
  const recorded = receipt ? turns.map((t) => t.role === 'user' && same(t.text, receipt.text)).lastIndexOf(true) : -1
  const mine = 'said ml-auto w-fit max-w-[88%] rounded-lg rounded-br-xs bg-mine px-3.5 py-2 text-[15.5px]'
  const note = receipt && <p className="mt-1 text-right text-[13px] text-muted-foreground">{receipt.note}</p>
  return (
    <div className="flex flex-col gap-3">
      {turns.map((t, i) => (
        <div key={i}>
          <span className="sr-only">{t.role === 'user' ? '你：' : 'agent：'}</span>
          {t.role === 'user' ? <div className={mine}>{t.text}</div> : <Doc text={t.text} className="text-[15.5px]" />}
          {i === recorded && i >= turns.length - 2 && note}
        </div>
      ))}
      {receipt && recorded < 0 && <div><span className="sr-only">你：</span><div className={mine}>{receipt.text}</div>{note}</div>}
    </div>
  )
}

/** Only a link that is what it says: the address came over the wire. */
const isWeb = (url: string) => /^https:\/\//i.test(url)

function Command({ item, name, label, primary, onRun }: { item: RemoteItem; name: 'start' | 'resume'; label: string; primary?: boolean; onRun: () => void }) {
  const op = useShown().ops[`${name}:${item.key}`]
  const online = useOnline()
  const failed = op?.stage === 'failed'
  return (
    <>
      <div role="status">{failed && <p className="pb-2 text-sm text-danger">{op.message}</p>}</div>
      <button type="button" className={cn('btn w-full', primary && 'btn-primary')} disabled={!online || pending(op)} aria-busy={pending(op)} onClick={onRun}>{stageText(op) ?? (op && canRetry(op) ? '重試' : label)}</button>
    </>
  )
}

/** Held down: it ends a goal, or what an agent is saying. */
function Stop({ item, onRun }: { item: RemoteItem; onRun: () => void }) {
  const op = useShown().ops[`stop:${item.key}`]
  const online = useOnline()
  return (
    <>
      <div role="status">{op?.stage === 'failed' && <p className="pb-2 text-sm text-danger">{op.message}</p>}</div>
      <HoldButton label={item.kind === 'goal' ? '停止這個工作' : '停止回應'} className="w-full" disabled={!online || pending(op)} busy={stageText(op)} onHeld={onRun} />
    </>
  )
}

export function Detail({ screen }: { screen: Extract<Screen, { name: 'detail' }> }) {
  const c = useShown()
  const { room } = c.host
  const now = useNow()
  const item = c.view.state?.items[screen.item]
  const detail = c.details[screen.item]
  const online = c.view.phase === 'online'
  const [focus, setFocus] = useState(0)
  const settled = useSettled(item?.ask?.id ?? '')
  const box = useRef<HTMLDivElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const atEnd = useRef(true)

  useEffect(() => actions.watchDetail(room, screen.item), [room, screen.item])

  // A conversation opens at its end and stays there; a task opens at its steps, unless it asks something.
  const follow = Boolean(item && item.kind === 'chat') || Boolean(item && (item.kind === 'card' || item.ask) && item.state !== 'done' && item.state !== 'idle')
  useLayoutEffect(() => {
    const el = box.current
    if (!el || !follow) return
    const toEnd = () => { if (atEnd.current) el.scrollTop = el.scrollHeight }
    toEnd()
    const watch = new ResizeObserver(toEnd)
    watch.observe(el)
    watch.observe(content.current!)
    return () => watch.disconnect()
  }, [follow])

  if (!item) {
    return (
      <div className="screen">
        <TopBar title="項目" />
        <ConnectionBar />
        <Missing online={online} />
      </div>
    )
  }
  const chat = item.kind === 'chat'
  const factory = item.kind !== 'card' && !chat
  const { ask, composer } = item
  const turns = detail?.turns ?? []
  const description = detail?.description ?? (item.state === 'idle' && item.kind === 'card' ? item.line : '')
  const receipt = c.receipts[item.key]
  // What it said last is in the conversation above, so the card does not repeat it.
  const said = ask?.body?.kind === 'text' && turns.some((t) => t.role === 'agent' && same(t.text, ask.body!.text))
  return (
    <div className="screen">
      <TopBar title={item.title} note={[item.project, item.type].filter(Boolean).join(' · ')} />
      <ConnectionBar />
      <div className="flex flex-none gap-2 overflow-x-auto px-4 pb-2.5 [scrollbar-width:none] empty:hidden">
        {item.hasSpec && <button type="button" className="chip active:bg-accent" onClick={() => nav.push({ name: 'read', item: item.key, what: 'spec' })}><FileText size={18} aria-hidden="true" />規格</button>}
        {item.pr && (isWeb(item.pr.url)
          ? <a className="chip active:bg-accent" href={item.pr.url} target="_blank" rel="noopener noreferrer"><GitPullRequest size={18} aria-hidden="true" />PR #{item.pr.number}<ExternalLink size={14} aria-label="在瀏覽器打開" className="text-muted-foreground" /></a>
          : <span className="chip"><GitPullRequest size={18} aria-hidden="true" />PR #{item.pr.number}</span>)}
        {item.todos && <span className="chip">{item.todos.done}/{item.todos.total} 完成</span>}
        {item.hasScreen && <button type="button" className="chip active:bg-accent" onClick={() => nav.push({ name: 'terminal', item: item.key })}><SquareTerminal size={18} aria-hidden="true" />終端機</button>}
      </div>
      <main
        ref={box} className="flex-1 overflow-y-auto overscroll-contain px-4 pt-1 pb-3"
        // Opening a long text must not jump to its end.
        onPointerDown={() => { atEnd.current = false }}
        onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60 }}
      >
        <div ref={content} className="flex flex-col gap-3">
          {detail?.steps && detail.steps.length > 0 && <Steps steps={detail.steps} line={item.line} />}
          {detail?.reports && detail.reports.length > 0 && (
            <section>
              <h2 className="section pt-0">報告</h2>
              <div className="rows">
                {detail.reports.map((r) => <button key={r.seq} type="button" className="row min-h-12" onClick={() => nav.push({ name: 'read', item: item.key, what: 'report', seq: r.seq, label: r.label })}><FileText size={18} aria-hidden="true" className="flex-none text-muted-foreground" /><span>{r.label}</span></button>)}
              </div>
            </section>
          )}
          {description && <p className="said text-[#d4d4d4]"><Said prose text={description} /></p>}
          {factory && turns.length > 0 && <h2 className="section pt-1 pb-0">對話</h2>}
          {(turns.length > 0 || receipt) && <Conversation turns={turns} receipt={receipt} />}
          {!detail && online && (chat || item.state !== 'idle') && <p role="status" className="flex items-center gap-2.5 py-1 text-sm text-muted-foreground"><Spinner />正在讀取對話</p>}
          {!detail && !online && <p className="py-1 text-sm text-muted-foreground">對話要連上電腦才能讀取。</p>}
          {!ask && item.line && (!chat || isRunning(item)) && item.line !== description && !detail?.steps?.some((s) => s.state === 'now') && (
            <p className="flex items-center gap-2.5 py-1 text-sm text-muted-foreground">{isRunning(item) && <Spinner />}<span>{[item.line, item.at ? ago(item.at, now) : ''].filter(Boolean).join(' · ')}</span></p>
          )}
          {ask && <AskCard item={item} ask={said ? { ...ask, body: undefined } : ask} settled={settled} onReply={() => setFocus(focus + 1)} />}
        </div>
      </main>
      {(item.canStart || item.canResume || item.canStop || composer) && (
        <footer className="flex-none border-t px-3 pt-2.5 pb-(--bottom)">
          {item.canStart && <Command item={item} name="start" label="開始執行" primary onRun={() => actions.start(room, item.key)} />}
          {item.canResume && <div className="pb-2"><Command item={item} name="resume" label="恢復 session" primary onRun={() => actions.resume(room, item.key)} /></div>}
          {item.canStop && <div className="pb-2"><Stop item={item} onRun={() => actions.stop(room, item.key)} /></div>}
          {composer && <div className={cn(item.canStart && 'pt-2.5')}><Composer item={item} focus={screen.reply ? focus + 1 : focus} /></div>}
        </footer>
      )}
    </div>
  )
}

function Missing({ online }: { online: boolean }) {
  const [late, setLate] = useState(false)
  useEffect(() => {
    if (!online) return
    // Something just made may be told of a moment before it is in the list.
    const timer = setTimeout(() => setLate(true), 3000)
    return () => clearTimeout(timer)
  }, [online])
  return !online ? <Notice title="還沒有這一項的資料">連上電腦後會顯示。</Notice>
    : late ? <Notice title="這一項已經不在了">可能已經在電腦上處理或刪除。</Notice>
    : <div role="status" className="flex items-center justify-center gap-2.5 py-16 text-[15px] text-muted-foreground"><Spinner />正在讀取</div>
}

const DOCUMENTS = [['spec', '規格'], ['plan', '實作計畫']] as const

/** What was read, for as long as the app is open. Never stored: a spec can be long and old. */
const kept = new Map<string, string>()

export function Reader({ screen }: { screen: Extract<Screen, { name: 'read' }> }) {
  const c = useShown()
  const { room } = c.host
  const item = c.view.state?.items[screen.item]
  const online = c.view.phase === 'online'
  const [what, setWhat] = useState<'spec' | 'plan' | 'report'>(screen.what)
  const key = [room, screen.item, what, screen.seq ?? '', item?.ask?.id ?? '', item?.kind === 'goal' ? item.at ?? '' : ''].join(' ')
  const [result, setResult] = useState<{ key: string; error?: string }>({ key: '' })
  const [again, setAgain] = useState(0)
  const settled = useSettled(item?.ask?.id ?? '')
  const text = kept.get(key)
  useEffect(() => {
    if (!online || kept.has(key)) return
    let gone = false
    void actions.read(room, screen.item, what, screen.seq)?.then((r) => {
      if (r.ok) kept.set(key, r.text ?? '')
      if (!gone) setResult({ key, ...(r.ok ? {} : { error: r.message }) })
    })
    return () => { gone = true }
  }, [online, key, room, screen.item, what, screen.seq, again])
  const error = result.key === key ? result.error : undefined
  const ask = item?.ask
  const deciding = what === 'spec' && ask?.actions.some((a) => a.local === 'spec') ? ask : null
  const title = useMemo(() => (screen.what === 'report' ? screen.label ?? '報告' : '規格'), [screen])
  return (
    <div className="screen">
      <TopBar title={title} note={item?.title} />
      <ConnectionBar />
      {screen.what === 'spec' && <div className="flex-none px-4 pb-2.5"><Segments label="文件" value={what === 'plan' ? 'plan' : 'spec'} options={DOCUMENTS} onChange={setWhat} /></div>}
      <main key={what} className="flex-1 overflow-y-auto overscroll-contain px-4.5 pt-1 pb-6" tabIndex={-1}>
        {text ? <Doc text={text} className="leading-relaxed text-[#d4d4d4] [&_:is(h1,h2,h3,h4)]:text-foreground" />
          : text === '' ? <Notice title={what === 'plan' ? '還沒有實作計畫' : what === 'spec' ? '還沒有規格' : '沒有內容'} />
          : error ? <div className="flex flex-col items-center gap-3 py-12 text-center"><p role="alert" className="text-danger">{error}</p><button type="button" className="btn px-8" disabled={!online} onClick={() => { setResult({ key: '' }); setAgain(again + 1) }}>重試</button></div>
          : online ? <div role="status" className="flex items-center justify-center gap-2.5 py-16 text-[15px] text-muted-foreground"><Spinner />正在讀取</div>
          : <Notice title="連上電腦才能讀取" />}
      </main>
      {deciding && item && (
        <footer className="flex-none border-t px-4 pt-3 pb-(--bottom)">
          <AskActions key={deciding.id} item={item} ask={deciding} settled={settled} whole only="decisions" />
          {item.composer && <button type="button" className="btn mt-2 w-full" onClick={() => nav.replace({ name: 'detail', item: item.key, reply: true })}>補充意見</button>}
          <p className="pt-2.5 text-center text-[13px] text-muted-foreground">要改流程、拆分任務或相依關係，請在電腦上處理。</p>
        </footer>
      )}
    </div>
  )
}
