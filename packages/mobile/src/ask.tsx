/*
 * What waits for the person. Texts and buttons are the computer's own; this
 * draws them, and keeps a button from running before its request was read.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { RemoteAction, RemoteAsk, RemoteItem } from '../../core/src/remote/protocol'
import { actions } from './app'
import { Composer, useGrow } from './composer'
import Doc from './markdown'
import { nav } from './nav'
import { answers, canRetry, needsWholeText, pending, stageText, wideAction } from './ops'
import { revealed } from './reveal'
import { ago } from './time'
import { cn, HoldButton, Said, Spinner, useNow, useShown } from './ui'

/** Asks whose whole text was on screen, so going back and forth does not hide it again. */
const read = new Set<string>()

const SETTLE_MS = 700

/** False for a moment after `what` changes: a finger already on its way must not press what just moved under it. */
export function useSettled(what: string) {
  const last = useRef({ what, at: 0 })
  if (last.current.what !== what) last.current = { what, at: Date.now() }
  return () => Date.now() - last.current.at > SETTLE_MS
}

function Clamped({ text, code, onEnd }: { text: string; code: boolean; onEnd?: () => void }) {
  const [open, setOpen] = useState(false)
  const [over, setOver] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const end = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const el = box.current!
    const measure = () => setOver(el.scrollHeight > el.clientHeight + 4)
    if (open) return
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [open, text])
  useEffect(() => {
    if (!onEnd) return
    const watch = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) onEnd() })
    watch.observe(end.current!)
    return () => watch.disconnect()
  }, [onEnd])
  return (
    <div>
      <div
        ref={box} className={cn('relative', code ? 'code' : 'rounded-md bg-[#1a1a1a] px-3.5 py-2.5 text-[15px]', !open && 'max-h-60 overflow-hidden')}
        {...(code ? { tabIndex: 0, role: 'group', 'aria-label': '完整內容' } : {})}
      >
        {code ? <Said text={text} /> : <Doc text={text} />}
        <span ref={end} aria-hidden="true" className={cn('inline-block h-px w-px', !code && 'absolute right-0 bottom-0')} />
        {over && !open && <div aria-hidden="true" className={cn('absolute inset-x-0 bottom-0 h-14 bg-linear-to-t to-transparent', code ? 'from-code' : 'from-[#1a1a1a]')} />}
      </div>
      {(over || open) && (
        <button type="button" className="min-h-11 w-full text-sm font-semibold text-primary" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? '收合' : code ? `展開全部（共 ${text.split('\n').length} 行）` : '展開全部'}
        </button>
      )}
    </div>
  )
}

export interface AskProps {
  item: RemoteItem
  ask: RemoteAsk
  /** In its own screen: no title above, and 回覆 goes to the text box below. */
  onReply?: () => void
  settled: () => boolean
}

interface ActionsProps extends AskProps {
  /** The end of its text was on screen. */
  whole: boolean
  /** Only the buttons that decide something, under the spec. */
  only?: 'decisions'
}

export function AskActions({ item, ask, onReply, settled, whole, only }: ActionsProps) {
  const { host, ops, drafts, view } = useShown()
  const [open, setOpen] = useState<string | null>(null)
  const op = ops[`act:${item.key}`]
  const mine = answers(op, ask) ? op! : null
  const online = view.phase === 'online'
  const busy = pending(op)
  const offered = only ? ask.actions.filter((a) => !a.local) : ask.actions
  const opened = offered.find((a) => a.id === open)
  const draft = opened ? `act:${item.key}:${opened.id}` : ''
  const text = drafts[draft] ?? ''
  const box = useGrow(text, 180)
  useLayoutEffect(() => { if (open) box.current?.focus() }, [open, box])

  const run = (action: RemoteAction, value?: string) => {
    if (!settled()) return
    if (needsWholeText(ask, action) && !whole) return
    actions.act(host.room, item, ask, action, value)
  }
  const press = (action: RemoteAction) => {
    if (action.local === 'terminal') return nav.push({ name: 'terminal', item: item.key })
    if (action.local === 'spec') return nav.push({ name: 'read', item: item.key, what: 'spec' })
    if (action.local === 'seen') return actions.seen(host.room, ask)
    if (action.local === 'reply') return onReply ? onReply() : setOpen(action.id)
    if (action.input) return setOpen(action.id)
    run(action)
  }
  // Answered, and not gone from the screen yet: a second press could land on whatever comes next.
  const waiting = busy || mine?.stage === 'done'
  const label = (action: RemoteAction) => {
    if (!mine || mine.command.name !== 'act' || mine.command.action !== action.id) return null
    return stageText(mine) ?? (mine.stage === 'done' ? '電腦已執行' : null)
  }
  const button = (action: RemoteAction, wide: boolean) => {
    const shown = label(action)
    const locked = needsWholeText(ask, action) && !whole
    const local = action.local === 'spec' || action.local === 'terminal' || action.local === 'seen' || action.local === 'reply'
    const props = { className: cn(action.primary && 'btn-primary', wide && 'col-span-2'), disabled: !local && (!online || waiting || locked) }
    if (action.hold && !action.input) return <HoldButton key={action.id} label={revealed(action.label)} busy={shown} {...props} onHeld={() => run(action)} />
    return (
      <button key={action.id} type="button" {...props} className={cn('btn', props.className)} aria-busy={Boolean(shown)} aria-expanded={action.input ? open === action.id : undefined} onClick={() => press(action)}>
        {shown ?? revealed(action.label)}
      </button>
    )
  }

  const wide = wideAction(offered)
  const gated = offered.some((a) => needsWholeText(ask, a)) && !whole
  return (
    <div className="flex flex-col gap-2.5">
      <div role="status" className="empty:hidden">
        {op && !mine && op.stage === 'failed' && op.code === 'STALE_PROMPT' && <p className="text-sm text-danger">剛才的「{op.label}」沒有執行：{op.message}</p>}
        {mine?.stage === 'failed' && (
          <p className="flex items-center justify-between gap-3 text-sm text-danger">
            <span>「{mine.label}」失敗：{mine.message}</span>
            {canRetry(mine) && (
              <button type="button" className="-my-2 min-h-11 flex-none px-3 font-semibold text-primary disabled:opacity-40" disabled={!online} onClick={() => { if (settled() && mine.command.name === 'act') { const { action, value } = mine.command; const again = offered.find((a) => a.id === action); if (again) actions.act(host.room, item, ask, again, value) } }}>重試</button>
            )}
          </p>
        )}
        {mine?.stage === 'unchanged' && <p className="text-sm text-warning">電腦執行了，但這個請求還在。請打開終端機畫面確認。</p>}
        {gated && online && <p className="text-sm text-muted-foreground">看到結尾後才能按「{offered.find((a) => needsWholeText(ask, a))!.label}」。</p>}
      </div>
      {mine?.stage === 'unchanged' && item.hasScreen && !ask.actions.some((a) => a.local === 'terminal') && (
        <button type="button" className="btn" onClick={() => nav.push({ name: 'terminal', item: item.key })}>打開終端機畫面</button>
      )}
      {opened?.local === 'reply' ? <Composer item={item} focus={1} onClose={() => setOpen(null)} />
        : opened?.input?.kind === 'text' ? (
          <div className="flex flex-col gap-2">
            <textarea ref={box} rows={3} className="field" maxLength={20_000} aria-label={opened.input.placeholder} placeholder={opened.input.placeholder} value={text} readOnly={busy} onChange={(e) => actions.draft(host.room, draft, e.target.value)} />
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="btn" onClick={() => setOpen(null)}>取消</button>
              {opened.hold
                ? <HoldButton label={opened.input.submitLabel} className="btn-primary" busy={label(opened)} disabled={!online || waiting || (!opened.input.optional && !text.trim())} onHeld={() => run(opened, text.trim())} />
                : <button type="button" className="btn btn-primary" aria-busy={Boolean(label(opened))} disabled={!online || waiting || (!opened.input.optional && !text.trim())} onClick={() => run(opened, text.trim())}>{label(opened) ?? opened.input.submitLabel}</button>}
            </div>
          </div>
        ) : opened?.input?.kind === 'choice' ? (
          <div role="group" aria-label={opened.label} className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">{opened.label}哪一個？</p>
            {opened.input.options.map((o) => opened.hold
              ? <HoldButton key={o.value} label={revealed(o.label)} disabled={!online || waiting} onHeld={() => run(opened, o.value)} />
              : <button key={o.value} type="button" className="btn" disabled={!online || waiting} onClick={() => run(opened, o.value)}>{revealed(o.label)}</button>)}
            {label(opened) && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner />{label(opened)}</p>}
            <button type="button" className="btn btn-quiet" onClick={() => setOpen(null)}>取消</button>
          </div>
        ) : offered.length > 0 && <div className="grid grid-flow-dense grid-cols-2 gap-2">{offered.map((a) => button(a, a.id === wide))}</div>}
    </div>
  )
}

export function AskCard(props: AskProps) {
  const { item, ask, onReply } = props
  const now = useNow()
  const [, setEnded] = useState('')
  const seenEnd = useCallback(() => {
    read.add(ask.id)
    setEnded(ask.id)
  }, [ask.id])
  return (
    <section aria-label={`等你決定：${item.title}`} className="mb-3 flex flex-col gap-2.5 rounded-lg border border-warning/50 bg-card px-4 pt-3.5 pb-4">
      {!onReply && (
        <button type="button" className="-mt-2 -mb-1.5 flex min-h-11 w-full flex-col justify-center text-left text-sm" onClick={() => nav.push({ name: 'detail', item: item.key })}>
          <span className="block w-full truncate font-medium [unicode-bidi:isolate]">{revealed(item.title)}</span>
          <span className="block w-full truncate text-[13px] text-muted-foreground">{[revealed(item.project), { card: '看板', plan: '工廠', task: '工廠', goal: '工作', chat: '對話' }[item.kind], ask.since ? ago(ask.since, now) : ''].filter(Boolean).join(' · ')}</span>
        </button>
      )}
      <h2 className="text-lg leading-snug font-semibold"><Said text={ask.question} /></h2>
      {ask.evidence.map((line, i) => <p key={i} className="said text-[15px] text-[#cfcfcf]"><Said text={line} /></p>)}
      {ask.questions?.map((q, i) => <p key={i} className="said text-[15px]"><Said prose text={q.question} /><span className="block text-muted-foreground">建議：<Said prose text={q.suggestion} /></span></p>)}
      {ask.body && <Clamped key={ask.id} text={ask.body.text} code={ask.body.kind === 'code'} onEnd={ask.body.kind === 'code' ? seenEnd : undefined} />}
      <AskActions key={`${ask.id} actions`} {...props} whole={read.has(ask.id)} />
    </section>
  )
}
