import { AlertTriangle, Crown, Palette, Plus, RotateCcw, Shrink, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { AppHeaderActions } from '@/components/app-header-actions'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { contextShare as shareOf, crewDashboard, MAX_SEATS, seatStatus, slaveSummary, type CrewDashboard as DashboardData } from '@/lib/agent-crew'
import { agentRunningIds, compactCaptain, onTermExit, restartCaptain } from '@/lib/api'
import type { AgentSeat, BoardState, RecentProjectEntry, SeatStatus, SeatStatusKind, Task, TaskProgress } from '@/lib/types'
import { useAgentSkin } from '@/lib/use-agent-skin'
import { cn } from '@/lib/utils'

import { CardFace } from './card-face'
import { CrewDashboard } from './crew-dashboard'
import { errorMessage, SeatAvatar, StatusPill, statusLabel } from './crew-parts'
import { DispatchDialog } from './dispatch-dialog'
import { RestyleDialog } from './restyle-dialog'
import { SeatDetail } from './seat-detail'
import { SeatDialog } from './seat-dialog'
import { SkinEditor } from './skin-editor'
import { SkinFrame } from './skin-frame'
import { SkinMenu } from './skin-menu'
import { paletteStyle } from './skin-style'

interface Notice {
  tone: 'error' | 'info'
  text: string
  /** Set on the "skin card created" notice: closes it on its own (see the effect). */
  skinCard?: { taskId: string; appliedAt: number | null }
}

const FILTERS: Array<SeatStatusKind | 'all'> = ['all', 'idle', 'working', 'waiting', 'stopped', 'error']

export interface AgentCrewViewProps {
  view: BoardView
  onViewChange: (next: BoardView) => void
  onNewTask: () => void
  board: BoardState
  progress: Record<string, TaskProgress | null | undefined>
  seats: AgentSeat[]
  skinSetting: string | null
  /** `settings.agentCrew.skinAppliedAt`: moves when a skin is applied on purpose. */
  skinAppliedAt: number | null
  recentProjects: RecentProjectEntry[]
  pickFolder: () => Promise<string | null>
  /** A running card's workspace. */
  onOpenWorkspace: (taskId: string) => void
  /** Any card's sheet (a failed dispatch back in Backlog, a done card). */
  onOpenTaskSheet: (taskId: string) => void
}

export function AgentCrewView({
  view,
  onViewChange,
  onNewTask,
  board,
  progress,
  seats,
  skinSetting,
  skinAppliedAt,
  recentProjects,
  pickFolder,
  onOpenWorkspace,
  onOpenTaskSheet,
}: AgentCrewViewProps) {
  const active = view === 'agents'
  const { active: activeSkin } = useAgentSkin(skinSetting)
  const [runningIds, setRunningIds] = useState<Set<string> | null>(null)
  const [filter, setFilter] = useState<SeatStatusKind | 'all'>('all')
  const [seatDialog, setSeatDialog] = useState<AgentSeat | 'new' | null>(null)
  const [dispatchSeat, setDispatchSeat] = useState<AgentSeat | null>(null)
  const [detailSeatId, setDetailSeatId] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [restyleOpen, setRestyleOpen] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  // Read when a skin card is created; a ref so the callback never sees a stale value.
  const appliedAtRef = useRef(skinAppliedAt)
  appliedAtRef.current = skinAppliedAt

  // A skin card's notice goes away once a skin is applied, or once the card leaves
  // In Progress without applying one (Done, deleted, launch failed).
  useEffect(() => {
    const card = notice?.skinCard
    if (!card) return
    if (skinAppliedAt !== card.appliedAt || !board.in_progress.some((t) => t.id === card.taskId)) setNotice(null)
  }, [notice, skinAppliedAt, board])

  // Which sessions are alive: asked again on every board change and session exit.
  useEffect(() => {
    if (!active) return
    let live = true
    const refresh = () => void agentRunningIds().then((ids) => { if (live && ids) setRunningIds(new Set(ids)) }).catch(() => {})
    refresh()
    const off = onTermExit(refresh)
    return () => { live = false; off() }
  }, [active, board])

  const skin = activeSkin?.skin ?? null
  const statuses = useMemo(() => {
    const map = new Map<string, SeatStatus>()
    for (const seat of seats) map.set(seat.id, seatStatus(seat, board, progress, runningIds))
    return map
  }, [seats, board, progress, runningIds])
  const dashboard = useMemo(() => crewDashboard(seats, board, progress, runningIds), [seats, board, progress, runningIds])

  const captains = seats.filter((s) => s.kind === 'captain').length
  const withSlot = seats.filter((s) => statuses.get(s.id)?.hasSlot).length
  const waiting = seats.filter((s) => statuses.get(s.id)?.status === 'waiting').length
  const shown = filter === 'all' ? seats : seats.filter((s) => statuses.get(s.id)?.status === filter)
  const freeWorkers = seats.filter((s) => s.kind !== 'captain' && statuses.get(s.id)?.hasSlot)
  const detailSeat = seats.find((s) => s.id === detailSeatId) ?? null
  const full = seats.length >= MAX_SEATS
  const rowById = new Map(dashboard.rows.map((r) => [r.id, r]))
  // A skin's background template sits behind the page: keep the page's words on a panel.
  const panel = skin?.scene.html ? 'rounded-xl bg-background/85 p-3' : undefined
  const sceneData = useMemo(() => ({ values: { title: skin?.title ?? '', unit: skin?.unit ?? '' } }), [skin?.title, skin?.unit])

  const allCards = useMemo(() => [...board.backlog, ...board.in_progress, ...board.done], [board])
  const cardById = useMemo(() => new Map(allCards.map((t) => [t.id, t])), [allCards])

  const run = (promise: Promise<unknown>, done?: string) => {
    setNotice(null)
    promise.then(() => { if (done) setNotice({ tone: 'info', text: done }) }, (e) => setNotice({ tone: 'error', text: errorMessage(e) }))
  }

  return (
    <div className={cn('agent-crew min-h-0 min-w-0 flex-1 flex-col', active ? 'flex h-full' : 'hidden')} style={paletteStyle(skin)}>
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-5">
        <ViewTabs value={view} onChange={onViewChange} />
        <AppHeaderActions onNewTask={onNewTask} />
      </div>
      {!skin ? (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">載入中…</div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div className="relative flex min-h-0 min-w-0 flex-1">
          {skin.scene.html && <SkinFrame template={skin.scene.html} data={sceneData} className="absolute inset-0 size-full" />}
          <main className="relative min-h-0 min-w-0 flex-1 overflow-y-auto">
            {skin.scene.background && (
              <img src={skin.scene.background} alt="" aria-hidden draggable={false} className="pointer-events-none absolute inset-0 size-full object-cover opacity-20" />
            )}
            <div className="relative space-y-4 p-5">
              <div className={cn('flex flex-wrap items-center gap-3', panel)}>
                <div className="min-w-0 flex-1">
                  <h2 className="truncate text-xl font-semibold">{skin.title}</h2>
                  <p className="text-sm text-muted-foreground">
                    {seats.length} 個 {skin.unit}（含 {captains} 個隊長）· {withSlot} 個還有空位可派工 · {waiting} 個在等你
                  </p>
                </div>
                <SkinMenu active={activeSkin!} onEdit={() => setEditorOpen(true)} onError={(text) => setNotice({ tone: 'error', text })} />
                <Button variant="outline" size="sm" onClick={() => setRestyleOpen(true)}>
                  <Palette />
                  調整風格
                </Button>
                <Button size="sm" onClick={() => setSeatDialog('new')} disabled={full} title={full ? `席位已達上限 ${MAX_SEATS}` : undefined}>
                  <Plus />
                  新增 Agent
                </Button>
              </div>
              {full && <p className="text-xs text-muted-foreground">席位已達上限 {MAX_SEATS} 個；移除一個才能再新增。</p>}
              {activeSkin?.error && (
                <p role="alert" className="flex items-start gap-2 rounded-md bg-warning/15 px-3 py-2 text-sm text-warning">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  造型「{activeSkin.requested}」無法載入，暫時顯示預設造型：{activeSkin.error}
                </p>
              )}
              {notice && (
                <div role={notice.tone === 'error' ? 'alert' : 'status'} className={cn('flex items-start gap-2 rounded-md py-2 pl-3 pr-1.5 text-sm', notice.tone === 'error' ? 'bg-destructive/15 text-destructive' : 'bg-primary/10 text-primary')}>
                  <p className="min-w-0 flex-1 py-0.5">{notice.text}</p>
                  <IconButton aria-label="關閉通知" onClick={() => setNotice(null)} className="size-6 shrink-0 p-1 text-current">
                    <X className="size-3.5" />
                  </IconButton>
                </div>
              )}

              <div role="radiogroup" aria-label="依狀態篩選" className={cn('flex w-fit flex-wrap gap-1.5', panel)}>
                {FILTERS.map((f) => {
                  const count = f === 'all' ? seats.length : dashboard.counts[f]
                  return (
                    <button
                      key={f}
                      type="button"
                      role="radio"
                      aria-checked={filter === f}
                      onClick={() => setFilter(f)}
                      className={cn(
                        'h-7 rounded-full border px-3 text-xs outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                        filter === f ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {f === 'all' ? '全部' : skin.states[f].label} {count}
                    </button>
                  )
                })}
              </div>

              {seats.length === 0 ? (
                <div className={cn('flex flex-col items-center gap-3 rounded-xl border border-dashed border-border px-6 py-12 text-center', panel && 'bg-background/85')}>
                  <SeatAvatar skin={skin} seat={{ name: '', avatar: undefined }} index={0} status="idle" size={72} />
                  <p className="font-medium">還沒有 {skin.unit}</p>
                  <p className="max-w-sm text-sm text-muted-foreground">新增一個工作者直接派任務，或新增一個隊長，讓它替你拆任務、開卡、追進度。</p>
                  <Button size="sm" onClick={() => setSeatDialog('new')}><Plus />新增 Agent</Button>
                </div>
              ) : (
                <div
                  className={cn(
                    skin.card ? 'flex flex-wrap items-start gap-5' : 'grid gap-3',
                    !skin.card && (skin.scene.layout === 'list' ? 'grid-cols-1' : 'grid-cols-[repeat(auto-fill,minmax(260px,1fr))]'),
                    skin.scene.layout === 'scatter' && 'pb-6 [&>*:nth-child(even)]:translate-y-4'
                  )}
                >
                  {shown.map((seat) => {
                    const index = seats.indexOf(seat)
                    const status = statuses.get(seat.id)!
                    return seat.kind === 'captain' ? (
                      <CaptainCard
                        key={seat.id}
                        seat={seat}
                        index={index}
                        status={status}
                        skin={skin}
                        board={board}
                        progress={progress}
                        runningIds={runningIds}
                        row={rowById.get(seat.id)}
                        onSelect={() => setDetailSeatId(seat.id)}
                        onDispatch={() => setDispatchSeat(seat)}
                        onOpenTask={onOpenWorkspace}
                        onCompact={() => run(compactCaptain(seat.id), '已請隊長壓縮上下文。')}
                        onRestart={() => run(restartCaptain(seat.id), '已用新的 session 重開隊長。')}
                      />
                    ) : (
                      <SeatCard
                        key={seat.id}
                        seat={seat}
                        index={index}
                        status={status}
                        skin={skin}
                        task={status.taskId ? cardById.get(status.taskId) : undefined}
                        progress={status.taskId ? progress[status.taskId] : undefined}
                        row={rowById.get(seat.id)}
                        onSelect={() => setDetailSeatId(seat.id)}
                        onDispatch={() => setDispatchSeat(seat)}
                        onOpenWorkspace={onOpenWorkspace}
                        onOpenSheet={onOpenTaskSheet}
                      />
                    )
                  })}
                </div>
              )}
            </div>
          </main>
          </div>
          <aside className="hidden w-80 shrink-0 overflow-y-auto border-l border-border bg-[var(--crew-surface)] p-4 xl:block">
            {active && <CrewDashboard skin={skin} dashboard={dashboard} onOpenTask={onOpenWorkspace} />}
          </aside>
        </div>
      )}

      <AnimatePresence>
        {skin && seatDialog && (
          <SeatDialog
            key="seat-dialog"
            seat={seatDialog === 'new' ? null : seatDialog}
            seats={seats}
            skin={skin}
            recentProjects={recentProjects}
            pickFolder={pickFolder}
            onClose={() => setSeatDialog(null)}
          />
        )}
        {dispatchSeat && (
          <DispatchDialog
            key="dispatch-dialog"
            seat={dispatchSeat}
            recentProjects={recentProjects}
            pickFolder={pickFolder}
            onDispatched={() => setNotice({ tone: 'info', text: dispatchSeat.kind === 'captain' ? `已交給隊長「${dispatchSeat.name}」。` : `已派工給「${dispatchSeat.name}」。` })}
            onClose={() => setDispatchSeat(null)}
          />
        )}
        {skin && detailSeat && (
          <SeatDetail
            key="seat-detail"
            seat={detailSeat}
            index={seats.indexOf(detailSeat)}
            status={statuses.get(detailSeat.id)!}
            skin={skin}
            board={board}
            progress={progress}
            onEdit={() => { setSeatDialog(detailSeat); setDetailSeatId(null) }}
            onOpenWorkspace={(id) => { setDetailSeatId(null); onOpenWorkspace(id) }}
            onOpenSheet={(id) => { setDetailSeatId(null); onOpenTaskSheet(id) }}
            onClose={() => setDetailSeatId(null)}
          />
        )}
        {skin && editorOpen && <SkinEditor key="skin-editor" skin={skin} onClose={() => setEditorOpen(false)} />}
        {restyleOpen && (
          <RestyleDialog
            key="restyle-dialog"
            activeSkin={activeSkin?.requested && !activeSkin.error ? activeSkin.requested : null}
            freeWorkers={freeWorkers}
            onCreated={(taskId) => setNotice({ tone: 'info', text: `已建立造型卡 ${taskId}，Agent 套用後頁面會自動換上。`, skinCard: { taskId, appliedAt: appliedAtRef.current } })}
            onClose={() => setRestyleOpen(false)}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

function todoCount(progress: TaskProgress | null | undefined): { done: number; total: number } | null {
  const todos = progress?.todos
  if (!todos?.length) return null
  return { done: todos.filter((t) => t.status === 'completed').length, total: todos.length }
}

function SeatCard({
  seat,
  index,
  status,
  skin,
  task,
  progress,
  row,
  onSelect,
  onDispatch,
  onOpenWorkspace,
  onOpenSheet,
}: {
  seat: AgentSeat
  index: number
  status: SeatStatus
  skin: NonNullable<ReturnType<typeof useAgentSkin>['active']>['skin']
  task?: Task
  progress?: TaskProgress | null
  row?: DashboardData['rows'][number]
  onSelect: () => void
  onDispatch: () => void
  onOpenWorkspace: (taskId: string) => void
  onOpenSheet: (taskId: string) => void
}) {
  const todos = todoCount(progress)
  const hint = status.status === 'working' && status.tool ? `正在用 ${status.tool}` : skin.states[status.status].hint
  const fullReason = `已達同時任務上限 ${status.running} / ${status.limit}`
  const actions = (
    <>
      {status.status === 'error' && status.taskId && (
        <Button variant="outline" size="sm" onClick={() => onOpenSheet(status.taskId!)}>查看錯誤</Button>
      )}
      {status.status === 'waiting' && status.taskId && (
        <Button size="sm" onClick={() => onOpenWorkspace(status.taskId!)}>前往處理</Button>
      )}
      {status.status === 'stopped' && status.taskId && (
        <Button variant="outline" size="sm" onClick={() => onOpenWorkspace(status.taskId!)}><RotateCcw />重新啟動</Button>
      )}
      {status.hasSlot ? (
        <Button variant={status.status === 'waiting' ? 'outline' : 'default'} size="sm" onClick={onDispatch}>派工</Button>
      ) : (
        <>
          <Button size="sm" disabled title={fullReason}>派工</Button>
          {status.taskId && status.status !== 'waiting' && status.status !== 'stopped' && (
            <Button variant="outline" size="sm" onClick={() => onOpenWorkspace(status.taskId!)}>開啟工作區（已滿額）</Button>
          )}
        </>
      )}
    </>
  )
  const fullNote = !status.hasSlot && <p className="text-xs text-muted-foreground">{fullReason}；到工作區收尾一張卡就能再派工。</p>
  if (skin.card) {
    return (
      <article aria-label={seat.name} className="flex max-w-full flex-col gap-2" style={{ width: skin.card.width }}>
        <CardFace
          skin={skin}
          seat={seat}
          index={index}
          status={status}
          statusText={statusLabel(skin, status)}
          hint={status.status === 'error' ? status.error : hint}
          task={status.status === 'error' ? undefined : task}
          progress={progress}
          todos={todos}
          row={row}
          onSelect={onSelect}
        />
        <div className="flex flex-wrap gap-2">{actions}</div>
        {fullNote}
      </article>
    )
  }
  return (
    <article
      aria-label={seat.name}
      className={cn(
        'flex flex-col gap-3 rounded-xl border bg-[var(--crew-surface)] p-4',
        status.status === 'waiting' ? 'border-[var(--crew-waiting)]' : status.status === 'error' ? 'border-[var(--crew-error)]' : 'border-border'
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        className="flex items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <SeatAvatar skin={skin} seat={seat} index={index} status={status.status} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{seat.name}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {seat.agentCli}{seat.model ? ` · ${seat.model}` : ''}{seat.effort ? ` · ${seat.effort}` : ''}
          </span>
        </span>
      </button>
      <div className="flex items-center gap-2">
        <StatusPill skin={skin} status={status} />
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{status.running} / {status.limit}</span>
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {status.status === 'error' && status.error && <p className="line-clamp-2 text-xs text-[var(--crew-error)]">{status.error}</p>}
      {task && status.status !== 'error' && (
        <div className="space-y-1 rounded-md bg-muted/40 px-2.5 py-2">
          <p className="truncate text-sm">{task.title}</p>
          <p className="truncate text-xs text-muted-foreground">{task.projectName}{task.branch ? ` · ${task.branch}` : ''}</p>
          {todos && (
            <div className="flex items-center gap-2">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
                <div className="h-full bg-[var(--crew-accent)]" style={{ width: `${(todos.done / todos.total) * 100}%` }} />
              </div>
              <span className="text-xs tabular-nums text-muted-foreground">{todos.done}/{todos.total}</span>
            </div>
          )}
        </div>
      )}
      <div className="mt-auto flex flex-wrap gap-2">{actions}</div>
      {fullNote}
    </article>
  )
}

function CaptainCard({
  seat,
  index,
  status,
  skin,
  board,
  progress,
  runningIds,
  row,
  onSelect,
  onDispatch,
  onOpenTask,
  onCompact,
  onRestart,
}: {
  seat: AgentSeat
  index: number
  status: SeatStatus
  skin: NonNullable<ReturnType<typeof useAgentSkin>['active']>['skin']
  board: BoardState
  progress: Record<string, TaskProgress | null | undefined>
  runningIds: Set<string> | null
  row?: DashboardData['rows'][number]
  onSelect: () => void
  onDispatch: () => void
  onOpenTask: (taskId: string) => void
  onCompact: () => void
  onRestart: () => void
}) {
  const summary = slaveSummary(seat, board, progress, runningIds)
  const slaves = board.in_progress.filter((t) => seat.masterTaskId && t.masterId === seat.masterTaskId)
  const master = seat.masterTaskId ? progress[seat.masterTaskId] : undefined
  const contextShare = shareOf(master?.contextTokens)
  const masterAlive = status.status !== 'stopped' && status.status !== 'error'
  const pill = status.status === 'idle'
    ? <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--crew-idle)]/15 px-2 py-0.5 text-xs font-medium text-[var(--crew-idle)]">可接任務</span>
    : status.status === 'working'
      ? <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--crew-working)]/15 px-2 py-0.5 text-xs font-medium text-[var(--crew-working)]">協調中</span>
      : <StatusPill skin={skin} status={status} />
  const warning = summary.permission > 0 && summary.permissionTaskId && (
    <button
      type="button"
      onClick={() => onOpenTask(summary.permissionTaskId!)}
      className="flex items-center gap-1.5 rounded-md bg-warning/15 px-2.5 py-1.5 text-left text-xs text-warning outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <AlertTriangle className="size-3.5" />
      {summary.permission} 張 slave 在等權限，前往處理
    </button>
  )
  const slaveList = (
    <div className="space-y-1.5">
      <p className="flex items-center text-xs text-muted-foreground">
        旗下 slave
        <span className="ml-auto tabular-nums">{summary.total} / {status.limit}</span>
      </p>
      {slaves.length === 0 ? (
        <p className="text-xs text-muted-foreground">目前沒有進行中的 slave。{summary.queued ? `${summary.queued} 張在待辦排隊。` : ''}</p>
      ) : (
        <ul className="space-y-1">
          {slaves.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onOpenTask(t.id)}
                className="flex w-full items-center gap-2 rounded-sm px-1 py-0.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <span className="min-w-0 flex-1 truncate">{t.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {summary.total > 0 && (
        <p className="text-xs text-muted-foreground">工作中 {summary.working} · 等你審 {summary.review}{summary.queued ? ` · 排隊 ${summary.queued}` : ''}</p>
      )}
    </div>
  )
  const contextBar = (
    <div className="space-y-1.5">
      <p className="flex items-center text-xs text-muted-foreground">
        上下文用量（約）
        <span className="ml-auto tabular-nums">{Math.round(contextShare * 100)}%</span>
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className={cn('h-full', contextShare > 0.8 ? 'bg-[var(--crew-waiting)]' : 'bg-[var(--crew-accent)]')} style={{ width: `${contextShare * 100}%` }} />
      </div>
      <div className="flex gap-2">
        <Button variant="ghost" size="sm" disabled={status.status !== 'idle'} onClick={onCompact} title={status.status !== 'idle' ? '隊長回到「可接任務」時才能壓縮' : undefined}>
          <Shrink />壓縮
        </Button>
        <Button variant="ghost" size="sm" onClick={onRestart}><RotateCcw />重開隊長</Button>
      </div>
    </div>
  )
  const buttons = (
    <div className="mt-auto flex flex-wrap gap-2">
      <Button size="sm" onClick={onDispatch} disabled={!status.hasSlot} title={status.hasSlot ? undefined : '隊長正在忙，回到「可接任務」再派工'}>派工給隊長</Button>
      {seat.masterTaskId && masterAlive && (
        <Button variant="outline" size="sm" onClick={() => onOpenTask(seat.masterTaskId!)}>開啟隊長工作區</Button>
      )}
    </div>
  )
  if (skin.card) {
    return (
      <article aria-label={`隊長 ${seat.name}`} className="flex max-w-full flex-col gap-2" style={{ width: skin.card.width }}>
        <CardFace
          skin={skin}
          seat={seat}
          index={index}
          status={status}
          statusText={status.status === 'idle' ? '可接任務' : status.status === 'working' ? '協調中' : statusLabel(skin, status)}
          hint={status.status === 'error' ? status.error : skin.states[status.status].hint}
          progress={master}
          row={row}
          onSelect={onSelect}
        />
        {warning}
        <div className="space-y-3 rounded-xl border border-border bg-[var(--crew-surface)] p-3">
          {slaveList}
          {contextBar}
        </div>
        {buttons}
      </article>
    )
  }
  return (
    <article aria-label={`隊長 ${seat.name}`} className="flex flex-col gap-3 rounded-xl border border-[var(--crew-accent)]/60 bg-[var(--crew-surface)] p-4 sm:col-span-2">
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={onSelect}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <SeatAvatar skin={skin} seat={seat} index={index} status={status.status} size={64} />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate font-medium">{seat.name}</span>
              <span className="inline-flex items-center gap-1 rounded-xs bg-[var(--crew-accent)]/15 px-1.5 py-0.5 text-xs text-[var(--crew-accent)]">
                <Crown className="size-3" />隊長
              </span>
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {seat.agentCli}{seat.model ? ` · ${seat.model}` : ''}{seat.effort ? ` · ${seat.effort}` : ''}
            </span>
          </span>
        </button>
        {pill}
      </div>
      {status.status === 'error' && status.error && <p className="text-xs text-[var(--crew-error)]">{status.error}</p>}
      {warning}
      <div className="grid gap-3 sm:grid-cols-2">
        {slaveList}
        {contextBar}
      </div>
      {buttons}
    </article>
  )
}
