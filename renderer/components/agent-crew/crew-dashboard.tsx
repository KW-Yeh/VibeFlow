import { Button } from '@/components/ui/button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import type { CrewDashboard as Dashboard, ResolvedSkin, SeatStatusKind, SkinWidget } from '@/lib/types'
import { cn } from '@/lib/utils'

import { formatTokens, statusLabel, tokensTotal } from './crew-parts'
import { STATUS_DOT } from './skin-style'

const ORDER: SeatStatusKind[] = ['working', 'waiting', 'idle', 'stopped', 'error']

const DEFAULT_TITLES: Record<SkinWidget, string> = {
  'status-counts': '狀態分布',
  'tokens-by-seat': '各 Agent token 累計',
  'waiting-list': '在等你',
  'done-by-seat': '已完成卡片',
}

/** The page's aside: the widgets, order and titles a skin picks (spec「儀表板」). */
export function CrewDashboard({
  skin,
  dashboard,
  onOpenTask,
}: {
  skin: ResolvedSkin
  dashboard: Dashboard
  onOpenTask: (taskId: string) => void
}) {
  return (
    <div className="space-y-5">
      {skin.dashboard.map(({ widget, title }) => (
        <section key={widget} className="space-y-2" aria-label={title ?? DEFAULT_TITLES[widget]}>
          <h3 className={SECTION_LABEL}>{title ?? DEFAULT_TITLES[widget]}</h3>
          {widget === 'status-counts' && <StatusCounts skin={skin} counts={dashboard.counts} />}
          {widget === 'tokens-by-seat' && <TokensBySeat dashboard={dashboard} />}
          {widget === 'waiting-list' && <WaitingList skin={skin} dashboard={dashboard} onOpenTask={onOpenTask} />}
          {widget === 'done-by-seat' && <DoneBySeat dashboard={dashboard} />}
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
    coord: tokensTotal(r.coordination),
  }))
  const max = Math.max(1, ...rows.map((r) => r.exec + r.coord))
  if (!rows.length) return <p className="text-sm text-muted-foreground">還沒有 Agent。</p>
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.id} className="space-y-1 text-sm">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{r.name}{r.kind === 'captain' ? '（隊長）' : ''}</span>
            <span className="tabular-nums text-muted-foreground">{formatTokens(r.exec + r.coord)}</span>
          </div>
          <div className="flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
            {r.coord > 0 && <span className="bg-[var(--crew-accent)]/50" style={{ width: `${(r.coord / max) * 100}%` }} />}
            <span className="bg-[var(--crew-accent)]" style={{ width: `${(r.exec / max) * 100}%` }} />
          </div>
          {r.kind === 'captain' && (
            <p className="text-xs text-muted-foreground">協調 {formatTokens(r.coord)} · 執行 {formatTokens(r.exec)}</p>
          )}
        </li>
      ))}
    </ul>
  )
}

function WaitingList({ skin, dashboard, onOpenTask }: { skin: ResolvedSkin; dashboard: Dashboard; onOpenTask: (taskId: string) => void }) {
  if (!dashboard.waiting.length) return <p className="text-sm text-muted-foreground">沒有 Agent 在等你。</p>
  return (
    <ul className="space-y-1.5">
      {dashboard.waiting.map((w) => (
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
