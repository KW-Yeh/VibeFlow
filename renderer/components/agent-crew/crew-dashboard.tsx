import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { getCodexUsage, getPlanUsage } from '@/lib/api'
import { ago } from '@/lib/card-state'
import type { CodexUsageSnapshot, CrewDashboard as Dashboard, PlanUsageSnapshot, PlanUsageWindow, ResolvedSkin, SeatStatusKind, SkinWidget } from '@/lib/types'
import { cn } from '@/lib/utils'

import { formatTokens, statusLabel, tokensTotal } from './crew-parts'
import { STATUS_DOT } from './skin-style'

const ORDER: SeatStatusKind[] = ['working', 'waiting', 'idle', 'stopped', 'error']

const DEFAULT_TITLES: Record<SkinWidget, string> = {
  'status-counts': '狀態分布',
  'tokens-by-seat': '各 Agent token 累計',
  'waiting-list': '在等你',
  'done-by-seat': '已完成卡片',
  'plan-usage': '方案用量',
}

const PLAN_USAGE_POLL_MS = 60_000

/** The page's aside: the widgets, order and titles a skin picks (spec「儀表板」). */
export function CrewDashboard({
  skin,
  dashboard,
  onOpenTask,
  pipelineWaiting = [],
  onOpenPipeline,
}: {
  skin: ResolvedSkin
  dashboard: Dashboard
  onOpenTask: (taskId: string) => void
  /** Pipeline cards at a gate (agent-pipeline): listed with the members waiting. */
  pipelineWaiting?: { taskId: string; title: string; status: string }[]
  onOpenPipeline?: (taskId: string) => void
}) {
  return (
    <div className="space-y-5">
      {skin.dashboard.map(({ widget, title }) => (
        <section key={widget} className="space-y-2" aria-label={title ?? DEFAULT_TITLES[widget]}>
          <h3 className={SECTION_LABEL}>{title ?? DEFAULT_TITLES[widget]}</h3>
          {widget === 'status-counts' && <StatusCounts skin={skin} counts={dashboard.counts} />}
          {widget === 'tokens-by-seat' && <TokensBySeat dashboard={dashboard} />}
          {widget === 'waiting-list' && <WaitingList skin={skin} dashboard={dashboard} onOpenTask={onOpenTask} pipelineWaiting={pipelineWaiting} onOpenPipeline={onOpenPipeline} />}
          {widget === 'done-by-seat' && <DoneBySeat dashboard={dashboard} />}
          {widget === 'plan-usage' && <PlanUsage />}
        </section>
      ))}
    </div>
  )
}

function StatusCounts({ skin, counts }: { skin: ResolvedSkin; counts: Record<SeatStatusKind, number> }) {
  const total = ORDER.reduce((n, k) => n + counts[k], 0)
  return (
    <div className="space-y-2">
      <div className="flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden>
        {total > 0 && ORDER.map((k) => counts[k] > 0 && (
          <span key={k} className={STATUS_DOT[k]} style={{ width: `${(counts[k] / total) * 100}%` }} />
        ))}
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
        {ORDER.map((k) => (
          <div key={k} className="flex items-center gap-1.5">
            <span aria-hidden className={cn('size-2 rounded-full', STATUS_DOT[k])} />
            <dt className="min-w-0 flex-1 truncate text-muted-foreground">{skin.states[k].label}</dt>
            <dd className="tabular-nums">{counts[k]}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function TokensBySeat({ dashboard }: { dashboard: Dashboard }) {
  const rows = dashboard.rows.map((r) => ({
    ...r,
    exec: tokensTotal(r.tokens),
    retro: tokensTotal(r.retro),
  }))
  const max = Math.max(1, ...rows.map((r) => r.exec + r.retro))
  if (!rows.length) return <p className="text-sm text-muted-foreground">還沒有成員。</p>
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.id} className="space-y-1 text-sm">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{r.name}{r.kind === 'temp' ? '（造型卡）' : ''}</span>
            <span className="tabular-nums text-muted-foreground">{formatTokens(r.exec + r.retro)}</span>
          </div>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            {r.retro > 0 && <span className="bg-[var(--crew-accent)]/50" style={{ width: `${(r.retro / max) * 100}%` }} />}
            <span className="bg-[var(--crew-accent)]" style={{ width: `${(r.exec / max) * 100}%` }} />
          </div>
          {r.retro > 0 && (
            <p className="text-xs text-muted-foreground">覆盤 {formatTokens(r.retro)} · 卡片 {formatTokens(r.exec)}</p>
          )}
        </li>
      ))}
    </ul>
  )
}

function WaitingList({
  skin,
  dashboard,
  onOpenTask,
  pipelineWaiting,
  onOpenPipeline,
}: {
  skin: ResolvedSkin
  dashboard: Dashboard
  onOpenTask: (taskId: string) => void
  pipelineWaiting: { taskId: string; title: string; status: string }[]
  onOpenPipeline?: (taskId: string) => void
}) {
  const pipelineIds = new Set(pipelineWaiting.map((w) => w.taskId))
  const seatsWaiting = dashboard.waiting.filter((w) => !w.taskId || !pipelineIds.has(w.taskId))
  if (!seatsWaiting.length && !pipelineWaiting.length) return <p className="text-sm text-muted-foreground">沒有 Agent 在等你。</p>
  return (
    <ul className="space-y-1.5">
      {pipelineWaiting.map((w) => (
        <li key={w.taskId} className="flex items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 truncate">
            {w.title}
            <span className="ml-1.5 text-xs text-warning">流程 · {w.status}</span>
          </span>
          {onOpenPipeline && <Button variant="outline" size="sm" className="h-7" onClick={() => onOpenPipeline(w.taskId)}>前往處理</Button>}
        </li>
      ))}
      {seatsWaiting.map((w) => (
        <li key={w.id} className="flex items-center gap-2 text-sm">
          <span className="min-w-0 flex-1 truncate">
            {w.name}
            <span className="ml-1.5 text-xs text-muted-foreground">{statusLabel(skin, { status: 'waiting', waitingFor: w.waitingFor })}</span>
          </span>
          {w.taskId && (
            <Button variant="outline" size="sm" className="h-7" onClick={() => onOpenTask(w.taskId!)}>前往處理</Button>
          )}
        </li>
      ))}
    </ul>
  )
}

function DoneBySeat({ dashboard }: { dashboard: Dashboard }) {
  if (!dashboard.rows.length) return <p className="text-sm text-muted-foreground">還沒有完成的卡片。</p>
  return (
    <dl className="grid grid-cols-2 gap-2">
      {dashboard.rows.map((r) => (
        <div key={r.id} className="rounded-md bg-muted/40 px-2.5 py-1.5">
          <dt className="truncate text-xs text-muted-foreground">{r.name}</dt>
          <dd className="text-lg font-semibold tabular-nums">{r.done}</dd>
        </div>
      ))}
    </dl>
  )
}

type Usage = PlanUsageSnapshot | CodexUsageSnapshot

function usePlanUsage(read: () => Promise<Usage | null>) {
  const [snapshot, setSnapshot] = useState<Usage | null>(null)
  useEffect(() => {
    let live = true
    const dashboard = window.matchMedia('(min-width: 80rem)')
    let pending = false
    const load = async () => {
      if (!dashboard.matches || pending || document.visibilityState === 'hidden') return
      pending = true
      try {
        const result = await read()
        if (live) setSnapshot(result ?? { status: 'unavailable' })
      } catch {
        if (live) setSnapshot({ status: 'unavailable' })
      } finally {
        pending = false
      }
    }
    void load()
    const timer = window.setInterval(load, PLAN_USAGE_POLL_MS)
    dashboard.addEventListener('change', load)
    document.addEventListener('visibilitychange', load)
    return () => {
      live = false
      window.clearInterval(timer)
      dashboard.removeEventListener('change', load)
      document.removeEventListener('visibilitychange', load)
    }
  }, [read])
  return snapshot
}

function untilReset(resetsAt: number, now = Date.now()): string {
  const m = Math.max(1, Math.ceil((resetsAt - now) / 60_000))
  if (m < 60) return `${m} 分鐘後重置`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} 小時 ${m % 60} 分後重置`
  return `${Math.floor(h / 24)} 天 ${h % 24} 小時後重置`
}

function PlanUsage() {
  const claude = usePlanUsage(getPlanUsage)
  const codex = usePlanUsage(getCodexUsage)
  return (
    <div className="space-y-4">
      <UsageGroup name="Claude Code" snapshot={claude} />
      <UsageGroup name="Codex" snapshot={codex} />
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
      <PlanUsageBar label="5 小時" window={snapshot.fiveHour} />
      <PlanUsageBar label="每週" window={snapshot.sevenDay} />
    </div>
  )
}

function PlanUsageBar({ label, window: w }: { label: string; window: PlanUsageWindow | null }) {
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
        <span className={used >= 90 ? 'bg-destructive' : 'bg-[var(--crew-accent)]'} style={{ width: `${used}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">
        {!w ? '目前沒有進行中的區間' : `已用 ${used}%${w.reset ? ' · 已重置' : w.resetsAt ? ` · ${untilReset(w.resetsAt)}` : ''}`}
      </p>
    </div>
  )
}
