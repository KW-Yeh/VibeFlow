import { useEffect, useRef, useState } from 'react'
import type { Screen as TerminalScreen } from '../../core/src/remote/phone'
import type { ScreenKey } from '../../core/src/remote/protocol'
import { actions } from './app'
import type { Screen } from './nav'
import { keyCounts, type Op } from './ops'
import type { TerminalView } from './terminal-view'
import { cn, ConnectionBar, Spinner, TopBar, useOnline, useShown } from './ui'

const KEYS: readonly { key: ScreenKey; text: string; label?: string }[] = [
  { key: '1', text: '1' }, { key: '2', text: '2' }, { key: '3', text: '3' }, { key: 'up', text: '↑', label: '上' },
  { key: 'esc', text: 'Esc' }, { key: 'enter', text: 'Enter' }, { key: 'down', text: '↓', label: '下' },
]

export function TerminalPage({ screen }: { screen: Extract<Screen, { name: 'terminal' }> }) {
  const c = useShown()
  const { room } = c.host
  const online = useOnline()
  const outer = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'loading' | 'live' | 'ended' | 'failed'>('loading')
  /** What is drawn came over this connection: a key must answer what is there now. */
  const [fresh, setFresh] = useState(false)
  /** The screen the person sees, and since when. */
  const drawn = useRef<{ id: string; since: number } | null>(null)
  const aimed = useRef<string | null>(null)
  const [text, setText] = useState('')
  const [sent, setSent] = useState<{ name: string; stage: Op['stage']; message?: string } | null>(null)

  useEffect(() => { if (!online) setFresh(false) }, [online])
  useEffect(() => {
    let view: TerminalView | null = null
    let gone = false
    let first = true
    drawn.current = null
    const early: TerminalScreen[] = []
    const draw = (s: TerminalScreen) => {
      if (!view) return void early.push(s)
      view.show(s, () => {
        if (gone || !view || !outer.current || !inner.current) return
        if (drawn.current?.id !== s.id) drawn.current = { id: s.id, since: Date.now() }
        setState('live')
        setFresh(true)
        setText(view.text())
        if (!first) return
        first = false
        // The last line with text, where the agent is: the rows below it may all be empty.
        const row = inner.current.scrollHeight / s.rows
        outer.current.scrollTop = Math.max(0, view.lastRow() * row + 24 - outer.current.clientHeight)
      })
    }
    const stop = actions.watchScreen(room, screen.item, draw, () => { setState('ended'); setFresh(false) })
    void import('./terminal-view').then(({ openTerminal }) => {
      if (gone || !inner.current) return
      view = openTerminal(inner.current)
      early.splice(0).forEach(draw)
    }).catch(() => { if (!gone) setState('failed') })
    return () => { gone = true; stop(); view?.close() }
  }, [room, screen.item])

  const press = (key: ScreenKey, name: string) => {
    const on = drawn.current
    const aim = aimed.current
    aimed.current = null
    if (!on || !keyCounts(key, on, aim, Date.now())) return
    setSent({ name, stage: 'sent' })
    void actions.key(room, screen.item, key, on.id, (stage) => setSent({ name, stage }))?.then((r) => setSent({ name, stage: r.ok ? 'done' : 'failed', ...(r.ok ? {} : { message: r.code === 'STALE_PROMPT' ? '畫面剛剛變了，請看過再按一次' : `${name} 沒有送出：${r.message}` }) }))
  }
  const said = !sent ? '' : sent.stage === 'failed' ? sent.message : sent.stage === 'done' ? `電腦已收到 ${sent.name}` : sent.stage === 'checking' ? `${sent.name}：確認中…` : `${sent.name}：送出中…`
  return (
    <div className="screen">
      <TopBar title="終端機畫面" note="只能看，可以左右捲動" />
      <ConnectionBar />
      <div className="relative flex min-h-0 flex-1 flex-col bg-[#101010]">
        <div ref={outer} className={cn('flex-1 overflow-auto overscroll-contain p-3', state === 'loading' && 'invisible')}>
          <div ref={inner} inert className="w-max font-mono" />
        </div>
        {/* The drawn cells are not readable text, so this says what is on them. */}
        <pre className="sr-only" tabIndex={0} aria-label="終端機畫面的文字">{text}</pre>
        {state !== 'live' && (
          <p role="status" className={cn('absolute inset-x-0 flex items-center justify-center gap-2.5 bg-[#101010]/90 p-3 text-[15px] text-muted-foreground', state === 'ended' ? 'bottom-0' : 'top-1/3')}>
            {state === 'loading' ? online ? <><Spinner />正在讀取畫面</> : '連上電腦後會顯示畫面。' : state === 'ended' ? '終端機已經結束。' : '終端機畫面沒有載入，請返回後再試一次。'}
          </p>
        )}
      </div>
      <footer className="flex-none border-t px-3 pt-2 pb-(--bottom)">
        <p role="status" className={cn('min-h-6 pb-1 text-center text-[13px] text-muted-foreground', sent?.stage === 'failed' && 'text-danger')}>{said}</p>
        <div className="grid grid-cols-4 gap-2">
          {KEYS.map(({ key, text: face, label }) => (
            <button key={key} type="button" className={cn('btn px-0', key === 'enter' && 'btn-primary col-span-2')} aria-label={label} disabled={!online || !fresh || state !== 'live'} onPointerDown={() => { aimed.current = drawn.current?.id ?? null }} onClick={() => press(key, face)}>{face}</button>
          ))}
        </div>
      </footer>
    </div>
  )
}
