import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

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

interface Reading {
  fiveHour: number | null
  sevenDay: number | null
  text: string
}

function remainingOf(w: PlanUsageWindow | null): number | null {
  return w ? 100 - Math.round(w.usedPercent) : null
}

function readingOf(name: string, snapshot: Usage | null): Reading {
  if (!snapshot) return { fiveHour: null, sevenDay: null, text: `${name} 讀取中` }
  if (snapshot.status !== 'ok') return { fiveHour: null, sevenDay: null, text: `${name} 無法取得用量` }
  const fiveHour = remainingOf(snapshot.fiveHour)
  const sevenDay = remainingOf(snapshot.sevenDay)
  const parts = [
    fiveHour === null ? '沒有進行中的 5 小時區間' : `5 小時剩 ${fiveHour}%`,
    ...(sevenDay === null ? [] : [`每週剩 ${sevenDay}%`]),
  ]
  return { fiveHour, sevenDay, text: `${name} ${parts.join(' · ')}` }
}

function untilReset(resetsAt: number, now = Date.now()): string {
  const m = Math.max(1, Math.ceil((resetsAt - now) / 60_000))
  if (m < 60) return `${m} 分鐘後重置`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小時 ${m % 60} 分後重置`
  return `${Math.floor(h / 24)} 天 ${h % 24} 小時後重置`
}

// Each CLI keeps one color in the header and the panel so its numbers are never read as the other's.
const AGENTS = [
  {
    key: 'claude',
    name: 'Claude Code',
    short: 'Claude',
    tone: { stroke: 'stroke-tag-orange', fill: 'bg-tag-orange', box: 'border-l-tag-orange bg-tag-orange/5' },
  },
  {
    key: 'codex',
    name: 'Codex',
    short: 'Codex',
    tone: { stroke: 'stroke-tag-teal', fill: 'bg-tag-teal', box: 'border-l-tag-teal bg-tag-teal/5' },
  },
] as const

type Tone = (typeof AGENTS)[number]['tone']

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

  const readings = AGENTS.map((agent) => ({ ...agent, reading: readingOf(agent.name, usage[agent.key]) }))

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
        aria-label={`方案額度：${readings.map((r) => r.reading.text).join('；')}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'inline-flex h-8 items-center rounded-full text-xs text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none',
          open && 'bg-accent text-foreground'
        )}
      >
        {readings.map((r, i) => (
          <span
            key={r.key}
            data-agent={r.key}
            className={cn('group/agent relative flex h-5 items-center gap-1.5 px-2.5', i > 0 && 'border-l border-border')}
          >
            {r.short}
            <FiveHourPie reading={r.reading} tone={r.tone} />
            {!open && (
              <span
                aria-hidden
                className="pointer-events-none absolute right-0 top-full z-50 mt-2 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-xs text-popover-foreground opacity-0 shadow-xl transition-opacity group-hover/agent:opacity-100 motion-reduce:transition-none"
              >
                {r.reading.text}
              </span>
            )}
          </span>
        ))}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="方案額度"
          className="absolute right-0 top-full z-50 mt-1 w-72 max-w-[calc(100vw-1rem)] space-y-2 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-xl"
        >
          {AGENTS.map((agent) => (
            <UsageGroup key={agent.key} name={agent.name} tone={agent.tone} snapshot={usage[agent.key]} />
          ))}
        </div>
      )}
    </div>
  )
}

function FiveHourPie({ reading, tone }: { reading: Reading; tone: Tone }) {
  const low = [reading.fiveHour, reading.sevenDay].some((v) => v !== null && v < LOW_REMAINING)
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0 -rotate-90">
      <circle cx="8" cy="8" r="5.5" fill="none" strokeWidth="3" className="stroke-muted-foreground/30" />
      {reading.fiveHour !== null && reading.fiveHour > 0 && (
        <circle
          cx="8"
          cy="8"
          r="5.5"
          fill="none"
          strokeWidth="3"
          pathLength={100}
          strokeDasharray={`${reading.fiveHour} 100`}
          className={low ? 'stroke-destructive' : tone.stroke}
        />
      )}
    </svg>
  )
}

function UsageGroup({ name, tone, snapshot }: { name: string; tone: Tone; snapshot: Usage | null }) {
  const updated = snapshot?.status === 'ok' && ago(snapshot.capturedAt ?? undefined)
  return (
    <section aria-label={name} className={cn('space-y-2 rounded-md border border-l-4 border-border p-3', tone.box)}>
      <div className="flex items-center justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-semibold">
          <span aria-hidden className={cn('size-2 rounded-full', tone.fill)} />
          {name}
        </h4>
        {updated && <span className="text-xs text-muted-foreground">{updated}更新</span>}
      </div>
      <UsageDetails name={name} tone={tone} snapshot={snapshot} />
    </section>
  )
}

function UsageDetails({ name, tone, snapshot }: { name: string; tone: Tone; snapshot: Usage | null }) {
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
      <UsageBar label="5 小時" tone={tone} window={snapshot.fiveHour} />
      <UsageBar label="每週" tone={tone} window={snapshot.sevenDay} />
    </div>
  )
}

function UsageBar({ label, tone, window: w }: { label: string; tone: Tone; window: PlanUsageWindow | null }) {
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
        <span className={used >= 90 ? 'bg-destructive' : tone.fill} style={{ width: `${used}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">
        {!w ? '目前沒有進行中的區間' : `已用 ${used}%${w.reset ? ' · 已重置' : w.resetsAt ? ` · ${untilReset(w.resetsAt)}` : ''}`}
      </p>
    </div>
  )
}
