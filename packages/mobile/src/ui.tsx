import { clsx, type ClassValue } from 'clsx'
import { ChevronLeft } from 'lucide-react'
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { twMerge } from 'tailwind-merge'
import { app, type AppState, type Computer } from './app'
import { nav } from './nav'
import { reveal, revealed } from './reveal'
import { moment } from './time'

export const cn = (...classes: ClassValue[]) => twMerge(clsx(classes))

export const useApp = (): AppState => useSyncExternalStore(app.subscribe, app.get)
export const useNav = () => useSyncExternalStore(nav.subscribe, nav.get)

/** The computer on screen. */
export const Shown = createContext<Computer | null>(null)
export const useShown = (): Computer => useContext(Shown)!
export const useOnline = (): boolean => useShown().view.phase === 'online'

/** Now, for texts like 3 分鐘前. */
export function useNow(every = 20_000): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    const timer = setInterval(tick, every)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
  }, [every])
  return now
}

export const phaseText = (c: Computer): string => ({
  connecting: c.view.state ? '重新連線中' : '連線中',
  online: '已連線',
  'host-offline': '離線',
  outdated: '需要更新',
  revoked: '已移除',
  replaced: '在別處開啟',
})[c.view.phase]

export function Dot({ on }: { on: boolean }) {
  return <span aria-hidden="true" className={cn('size-2 flex-none rounded-full', on ? 'bg-success' : 'shadow-[inset_0_0_0_1.5px_var(--color-muted-foreground)]')} />
}

export const Spinner = () => <span className="spin" aria-hidden="true" />

/** Why nothing can be pressed, above what was last seen. */
export function ConnectionBar() {
  const c = useShown()
  const now = useNow()
  const { phase, updatedAt } = c.view
  const [late, setLate] = useState(false)
  useEffect(() => {
    setLate(false)
    if (phase !== 'connecting') return
    // Coming back usually takes less: a bar that flashes says nothing.
    const timer = setTimeout(() => setLate(true), 1200)
    return () => clearTimeout(timer)
  }, [phase])
  if (phase !== 'host-offline' && !(phase === 'connecting' && late)) return <div role="status" className="sr-only" />
  const asking = Object.values(c.ops).some((op) => op.stage === 'checking')
  return (
    <div role="status" className="mx-4 mb-2 flex flex-none items-center gap-2.5 rounded-md bg-popover px-3.5 py-2.5 text-sm">
      {phase === 'connecting' ? <Spinner /> : <Dot on={false} />}
      <p>
        <b className="font-semibold">{phase === 'connecting' ? '重新連線中' : '電腦離線'}</b>
        <span className="text-muted-foreground">
          {asking ? ' · 連上後會確認剛才的操作有沒有執行' : updatedAt ? ` · 最後更新 ${moment(updatedAt, now)}` : ''}
        </span>
      </p>
    </div>
  )
}

/** The bar on top of everything that opens over a tab. Its title gets the focus. */
/** Text from the computer, with what would hide or reorder it made visible. */
export function Said({ text, prose }: { text: string; prose?: boolean }) {
  const pieces = useMemo(() => reveal(text, prose), [text, prose])
  return <>{pieces.map((p, i) => (p.mark ? <mark key={i}>{p.text}</mark> : p.text))}</>
}

export function TopBar({ title, note, children }: { title: string; note?: string; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useLayoutEffect(() => {
    if (!document.activeElement || document.activeElement === document.body) heading.current?.focus({ preventScroll: true })
  }, [])
  return (
    <header className="flex min-h-15 flex-none items-center gap-1 px-2 pt-2 pb-1">
      <button type="button" className="icon-btn active:bg-card" aria-label="返回" onClick={nav.back}><ChevronLeft size={26} /></button>
      <div className="flex-1 px-1">
        <h1 ref={heading} tabIndex={-1} className="line-clamp-1 leading-tight font-semibold [unicode-bidi:isolate]">{revealed(title)}</h1>
        {note && <p className="line-clamp-1 text-[13px] leading-snug text-muted-foreground">{revealed(note)}</p>}
      </div>
      {children}
    </header>
  )
}

/** Slides over a tab. Everything behind it is inert, and the focus goes back where it was. */
export function Sheet({ title, children }: { title: string; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const before = document.activeElement as HTMLElement | null
    if (!box.current?.contains(before)) box.current?.focus({ preventScroll: true })
    return () => { setTimeout(() => { if (before?.isConnected) before.focus({ preventScroll: true }) }) }
  }, [])
  return (
    <div className="screen z-10 justify-end bg-black/60" onClick={(e) => { if (e.target === e.currentTarget) nav.back() }}>
      <div
        ref={box} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
        className="flex max-h-[96%] flex-col gap-3.5 overflow-y-auto overscroll-contain rounded-t-xl bg-popover px-4 pt-2.5 pb-[calc(var(--bottom)+0.5rem)] outline-none"
        onKeyDown={(e) => { if (e.key === 'Escape') nav.back() }}
      >
        <header className="flex items-center justify-between pl-1">
          <h1 className="text-lg font-semibold">{title}</h1>
          <button type="button" className="icon-btn active:bg-accent" aria-label="關閉" onClick={nav.back}><CloseIcon /></button>
        </header>
        {children}
      </div>
    </div>
  )
}

const CloseIcon = () => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
)

const HOLD_MS = 800

/** Runs after being held down. A tap only says so; a keyboard or a screen reader presses twice. */
export function HoldButton({ label, disabled, busy, className, onHeld }: { label: string; disabled?: boolean; busy?: string | null; className?: string; onHeld: () => void }) {
  const [held, setHeld] = useState(false)
  const [hint, setHint] = useState(false)
  const [armed, setArmed] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const pressed = useRef(false)
  const release = () => {
    if (held) setHint(true)
    clearTimeout(timer.current)
    setHeld(false)
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    if (!hint && !armed) return
    const t = setTimeout(() => { setHint(false); setArmed(false) }, 4000)
    return () => clearTimeout(t)
  }, [hint, armed])
  return (
    <button
      type="button" className={cn('btn hold', className)} disabled={disabled} aria-busy={Boolean(busy)} data-held={held || undefined}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        pressed.current = true
        setHint(false)
        setHeld(true)
        clearTimeout(timer.current)
        timer.current = setTimeout(() => { setHeld(false); onHeld() }, HOLD_MS)
      }}
      onPointerUp={release} onPointerCancel={release} onPointerLeave={release}
      onContextMenu={(e) => e.preventDefault()}
      onClick={() => {
        if (pressed.current) { pressed.current = false; return }
        if (armed) { setArmed(false); onHeld() } else setArmed(true)
      }}
    >
      <span aria-live="polite">{busy ?? (armed ? `再按一次：${label}` : hint ? '要按住才會執行' : `按住${label}`)}</span>
    </button>
  )
}

export function Segments<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (value: T) => void }) {
  return (
    <div className="seg" role="group" aria-label={label}>
      {options.map(([id, text]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}>{text}</button>)}
    </div>
  )
}

export function Switch({ on, label, note, disabled, onChange, className }: { on: boolean; label: string; note?: string; disabled?: boolean; onChange: (on: boolean) => void; className?: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} className={cn('switch disabled:opacity-45', className)} onClick={() => onChange(!on)}>
      <span>{label}{note && <small className="block text-sm text-muted-foreground">{note}</small>}</span>
    </button>
  )
}

export function Notice({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="px-5 pt-6 pb-3.5 text-center text-[15px] text-muted-foreground">
      <p className="mb-0.5 text-lg font-semibold text-foreground">{title}</p>
      {children}
    </div>
  )
}

/** A whole screen that says one thing. */
export function Hero({ title, children }: { title: string; children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus({ preventScroll: true }), [title])
  return (
    <main className="screen overflow-y-auto">
      <div className="my-auto flex flex-col gap-4.5 px-6.5 pt-8 pb-[calc(var(--bottom)+1.25rem)]">
        <h1 ref={heading} tabIndex={-1} className="text-[28px] leading-tight font-bold tracking-tight">{title}</h1>
        {children}
      </div>
    </main>
  )
}
