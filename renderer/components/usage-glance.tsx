import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Gauge } from 'lucide-react'

import { getCodexUsage, getPlanUsage } from '@/lib/api'
import { ago } from '@/lib/card-state'
import type { CodexUsageSnapshot, PlanUsageSnapshot, PlanUsageWindow } from '@/lib/types'
import { cn } from '@/lib/utils'

const POLL_MS = 60_000
const LOW_REMAINING = 10

type Usage = PlanUsageSnapshot | CodexUsageSnapshot
interface UsageState {
  claude: Usage | null
  codex: Usage | null
}

let state: UsageState = { claude: null, codex: null }
const listeners = new Set<() => void>()
let timer: number | undefined
let pending = false

function set(next: Partial<UsageState>) {
  state = { ...state, ...next }
  listeners.forEach((l) => l())
}

async function readOne(read: () => Promise<Usage | null>): Promise<Usage> {
  try {
    return (await read()) ?? { status: 'unavailable' }
  } catch {
    return { status: 'unavailable' }
  }
}

async function refresh() {
  if (pending || document.visibilityState === 'hidden') return
  pending = true
  try {
    await Promise.all([
      readOne(getPlanUsage).then((claude) => set({ claude })),
      readOne(getCodexUsage).then((codex) => set({ codex })),
    ])
  } finally {
    pending = false
  }
}

// Every view's header mounts this button at once, so they share one poller.
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    void refresh()
    timer = window.setInterval(refresh, POLL_MS)
    document.addEventListener('visibilitychange', refresh)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }
}

function useUsage(): UsageState {
  return useSyncExternalStore(subscribe, () => state, () => state)
}

const WINDOW_LABELS = { fiveHour: '5 小時', sevenDay: '每週' } as const

/** The window with the least left, or null when the snapshot holds none. */
function tightest(snapshot: Usage | null): { label: string; remaining: number } | null {
  if (snapshot?.status !== 'ok') return null
  let best: { label: string; remaining: number } | null = null
  for (const key of ['fiveHour', 'sevenDay'] as const) {
    const w = snapshot[key]
    if (!w) continue
    const remaining = 100 - Math.round(w.usedPercent)
    if (!best || remaining < best.remaining) best = { label: WINDOW_LABELS[key], remaining }
  }
  return best
}

function untilReset(resetsAt: number, now = Date.now()): string {
  const m = Math.max(1, Math.ceil((resetsAt - now) / 60_000))
  if (m < 60) return `${m} 分鐘後重置`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小時 ${m % 60} 分後重置`
  return `${Math.floor(h / 24)} 天 ${h % 24} 小時後重置`
}

const AGENTS = [
  { key: 'claude', name: 'Claude Code', short: 'Claude' },
  { key: 'codex', name: 'Codex', short: 'Codex' },
] as const

export function UsageGlance() {
  const usage = useUsage()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    void refresh()
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])

  const readings = AGENTS.map((agent) => ({ ...agent, tight: tightest(usage[agent.key]) }))
  const title = readings
    .map((r) => (r.tight ? `${r.name} ${r.tight.label}剩 ${r.tight.remaining}%` : `${r.name} 無資料`))
    .join('・')

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          setOpen(false)
          buttonRef.current?.focus()
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={`方案額度：${title}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={title}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'inline-flex h-8 items-center gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none',
          open && 'bg-accent text-foreground'
        )}
      >
        <Gauge className="size-4 shrink-0" />
        {readings.map((r) => (
          <span key={r.key} className="whitespace-nowrap">
            {r.short}{' '}
            <span className={cn('tabular-nums', r.tight && r.tight.remaining < LOW_REMAINING ? 'text-destructive' : 'text-foreground')}>
              {r.tight ? `${r.tight.remaining}%` : '—'}
            </span>
          </span>
        ))}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="方案額度"
          className="absolute right-0 top-full z-50 mt-1 w-72 max-w-[calc(100vw-1rem)] space-y-4 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-xl"
        >
          {AGENTS.map((agent) => (
            <UsageGroup key={agent.key} name={agent.name} snapshot={usage[agent.key]} />
          ))}
        </div>
      )}
    </div>
  )
}

function UsageGroup({ name, snapshot }: { name: string; snapshot: Usage | null }) {
  const updated = snapshot?.status === 'ok' && ago(snapshot.capturedAt ?? undefined)
  return (
    <section aria-label={name} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h4 className="text-sm font-medium">{name}</h4>
        {updated && <span className="text-xs text-muted-foreground">{updated}更新</span>}
      </div>
      <UsageDetails name={name} snapshot={snapshot} />
    </section>
  )
}

function UsageDetails({ name, snapshot }: { name: string; snapshot: Usage | null }) {
  if (snapshot?.status === 'unavailable') {
    return (
      <p className="text-sm text-muted-foreground">
        暫時無法取得用量。{name === 'Codex' ? '請確認已安裝 Codex CLI 並以 ChatGPT 帳號登入。' : '請稍後再試。'}
      </p>
    )
  }
  if (!snapshot) return <p className="text-sm text-muted-foreground">讀取中…</p>
  if (snapshot.status !== 'ok') {
    return (
      <p className="text-sm text-muted-foreground">
        {snapshot.status === 'missing' ? '還沒有用量快照。在 Claude Code 的 status line 腳本把 rate_limits 寫到 ' : '用量快照的格式不正確：'}
        <code className="break-all text-xs">{snapshot.path}</code>
      </p>
    )
  }
  return (
    <div className="space-y-3">
      <UsageBar label="5 小時" window={snapshot.fiveHour} />
      <UsageBar label="每週" window={snapshot.sevenDay} />
    </div>
  )
}

function UsageBar({ label, window: w }: { label: string; window: PlanUsageWindow | null }) {
  const used = w ? Math.round(w.usedPercent) : 0
  return (
    <div className="space-y-1 text-sm">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="tabular-nums text-muted-foreground">{w ? `剩 ${100 - used}%` : '—'}</span>
      </div>
      <div
        className="flex h-1.5 overflow-hidden rounded-full bg-muted"
        role={w ? 'meter' : undefined}
        aria-hidden={!w}
        aria-label={`${label}已用`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={used}
      >
        <span className={used >= 90 ? 'bg-destructive' : 'bg-primary'} style={{ width: `${used}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">
        {!w ? '目前沒有進行中的區間' : `已用 ${used}%${w.reset ? ' · 已重置' : w.resetsAt ? ` · ${untilReset(w.resetsAt)}` : ''}`}
      </p>
    </div>
  )
}
