import { AlertTriangle, Download, Loader2, Palette, Plus, RotateCcw, Upload, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { AppHeaderActions } from '@/components/app-header-actions'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { crewDashboard, MAX_SEATS, seatStatus, type CrewDashboard as DashboardData } from '@/lib/agent-crew'
import { agentRunningIds, dismissAgentNotice, onTermExit } from '@/lib/api'
import type { AgentSeat, BoardState, RecentProjectEntry, SeatStatus, SeatStatusKind, StandaloneTerminalEntry, Task, TaskProgress, VibeFlowState } from '@/lib/types'
import { useAgentSkin } from '@/lib/use-agent-skin'
import { cn } from '@/lib/utils'

import { CardFace } from './card-face'
import { CrewDashboard } from './crew-dashboard'
import { errorMessage, SeatAvatar, StatusPill, statusLabel } from './crew-parts'
import { DispatchDialog } from './dispatch-dialog'
import { MemberSessionButton, MemberSessionDialog } from './member-session-dialog'
import { downloadMembers, MemberImportDialog } from './member-transfer'
import { RestyleDialog } from './restyle-dialog'
import { SeatDetail } from './seat-detail'
import { SeatDialog } from './seat-dialog'
import { SkinEditor } from './skin-editor'
import { SkinFrame } from './skin-frame'
import { SkinMenu } from './skin-menu'
import { paletteStyle } from './skin-style'
import { PipelineDispatchDialog, PipelineSettingsDialog } from './pipeline/pipeline-dialogs'
import { PipelinePanel } from './pipeline/pipeline-panel'
import { PipelineSection } from './pipeline/pipeline-section'
import { GATE_COPY, pipelineCards, pipelineWaiting, sortPipelineCards, STAGE_LABELS, type PipelineSettings } from '@/lib/pipeline'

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
  /** One-time notice after the store moved captains and workers to members. */
  notice: VibeFlowState['agentCrewNotice']
  /** A running card's workspace. */
  onOpenWorkspace: (taskId: string) => void
  /** Any card's sheet (a failed dispatch back in Backlog, a done card). */
  onOpenTaskSheet: (taskId: string) => void
  /** Standalone terminals: a member's session is the one with its `memberId`. */
  terminals: StandaloneTerminalEntry[]
  recentProjects: RecentProjectEntry[]
  /** The 終端機 page, scrolled to this terminal. */
  onShowTerminal: (sessionKey: string) => void
  /** `settings.agentCrew.pipeline`: what a pipeline dispatch starts from. */
  pipelineSettings: PipelineSettings | undefined
  /** The pipeline card open in the side panel (the address's `task` on this page). */
  openPipelineId: string | null
  onOpenPipeline: (taskId: string | null) => void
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
  notice: storeNotice,
  onOpenWorkspace,
  onOpenTaskSheet,
  terminals,
  recentProjects,
  onShowTerminal,
  pipelineSettings,
  openPipelineId,
  onOpenPipeline,
}: AgentCrewViewProps) {
  const active = view === 'agents'
  const { active: activeSkin } = useAgentSkin(skinSetting)
  const [runningIds, setRunningIds] = useState<Set<string> | null>(null)
  const [filter, setFilter] = useState<SeatStatusKind | 'all'>('all')
  const [seatDialog, setSeatDialog] = useState<AgentSeat | 'new' | null>(null)
  const [dispatchSeat, setDispatchSeat] = useState<AgentSeat | null>(null)
  const [sessionSeat, setSessionSeat] = useState<AgentSeat | null>(null)
  const [detailSeatId, setDetailSeatId] = useState<string | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [restyleOpen, setRestyleOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [pipelineDispatchOpen, setPipelineDispatchOpen] = useState(false)
  const [pipelineSettingsOpen, setPipelineSettingsOpen] = useState(false)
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

  const pipelineWaitingCards = useMemo(() => sortPipelineCards(pipelineCards(board)).filter(pipelineWaiting), [board])
  const pipelineWaitingIds = pipelineWaitingCards.map((t) => t.id)
  const withSlot = seats.filter((s) => statuses.get(s.id)?.hasSlot).length
  const waiting = seats.filter((s) => {
    const st = statuses.get(s.id)
    return st?.status === 'waiting' && !(st.taskId && pipelineWaitingIds.includes(st.taskId))
  }).length + pipelineWaitingCards.length
  const shown = filter === 'all' ? seats : seats.filter((s) => statuses.get(s.id)?.status === filter)
  const detailSeat = seats.find((s) => s.id === detailSeatId) ?? null
  const full = seats.length >= MAX_SEATS
  const rowById = new Map(dashboard.rows.map((r) => [r.id, r]))
  // A skin's background template sits behind the page: keep the page's words on a panel.
  const panel = skin?.scene.html ? 'rounded-xl bg-background/85 p-3' : undefined
  const sceneData = useMemo(() => ({ values: { title: skin?.title ?? '', unit: skin?.unit ?? '' } }), [skin?.title, skin?.unit])

  const sessionOf = (seatId: string) => terminals.find((t) => t.memberId === seatId)

  const allCards = useMemo(() => [...board.backlog, ...board.in_progress, ...board.done], [board])
  const cardById = useMemo(() => new Map(allCards.map((t) => [t.id, t])), [allCards])
  const openPipelineTask = openPipelineId ? cardById.get(openPipelineId) : undefined
  // A waiting pipeline card is decided in the panel, not in its workspace.
  const openWaiting = (taskId: string) => {
    const task = cardById.get(taskId)
    if (task && pipelineWaiting(task)) onOpenPipeline(taskId)
    else onOpenWorkspace(taskId)
  }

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
                    {seats.length} 個 {skin.unit} · {withSlot} 個還有空位可派工 · {waiting} 個在等你
                  </p>
                </div>
                <SkinMenu active={activeSkin!} onEdit={() => setEditorOpen(true)} onError={(text) => setNotice({ tone: 'error', text })} />
                <Button variant="outline" size="sm" onClick={() => setRestyleOpen(true)}>
                  <Palette />
                  調整風格
                </Button>
                {seats.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={exporting}
                    onClick={() => {
                      setExporting(true)
                      run(downloadMembers({ all: true }, 'vibeflow-members').finally(() => setExporting(false)))
                    }}
                  >
                    {exporting ? <Loader2 className="animate-spin" /> : <Download />}
                    匯出全部
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setImportOpen(true)} disabled={full} title={full ? `成員已達上限 ${MAX_SEATS}` : undefined}>
                  <Upload />
                  匯入成員
                </Button>
                <Button size="sm" onClick={() => setSeatDialog('new')} disabled={full} title={full ? `成員已達上限 ${MAX_SEATS}` : undefined}>
                  <Plus />
                  新增成員
                </Button>
              </div>
              {full && <p className="text-xs text-muted-foreground">成員已達上限 {MAX_SEATS} 個；移除一個才能再新增或匯入。</p>}
              {storeNotice === 'captains_removed' && (
                <div role="status" className="flex items-start gap-2 rounded-md bg-primary/10 py-2 pl-3 pr-1.5 text-sm text-primary">
                  <p className="min-w-0 flex-1 py-0.5">
                    Agent 頁改成團隊成員：原本的工作者都成了成員（CLI、模型與預設專案改由卡片決定），隊長已移除，它的 master 卡片留在看板上當一般 master。
                  </p>
                  <IconButton aria-label="關閉通知" onClick={() => run(dismissAgentNotice())} className="size-6 shrink-0 p-1 text-current">
                    <X className="size-3.5" />
                  </IconButton>
                </div>
              )}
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

              <PipelineSection
                board={board}
                seats={seats}
                statuses={statuses}
                progress={progress}
                settings={pipelineSettings}
                openId={openPipelineId}
                onOpen={onOpenPipeline}
                onDispatch={() => setPipelineDispatchOpen(true)}
                onSettings={() => setPipelineSettingsOpen(true)}
              />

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
                  <p className="max-w-sm text-sm text-muted-foreground">新增一個成員，寫下它負責什麼，再把待辦卡片派給它。每張卡片完成後它會覆盤，把學到的帶到下一張。</p>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => setSeatDialog('new')}><Plus />新增成員</Button>
                    <Button variant="outline" size="sm" onClick={() => setImportOpen(true)}><Upload />匯入成員</Button>
                  </div>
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
                    return (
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
                        session={<MemberSessionButton seat={seat} session={sessionOf(seat.id)} onOpen={() => setSessionSeat(seat)} onShow={onShowTerminal} />}
                        onOpenWorkspace={openWaiting}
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
            {active && (
              <CrewDashboard
                skin={skin}
                dashboard={dashboard}
                onOpenTask={openWaiting}
                pipelineWaiting={pipelineWaitingCards.map((t) => ({ taskId: t.id, title: t.title, status: t.pipeline?.gate ? GATE_COPY[t.pipeline.gate.kind].title : '' }))}
                onOpenPipeline={onOpenPipeline}
              />
            )}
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
            onClose={() => setSeatDialog(null)}
          />
        )}
        {dispatchSeat && (
          <DispatchDialog
            key="dispatch-dialog"
            seat={dispatchSeat}
            status={statuses.get(dispatchSeat.id) ?? seatStatus(dispatchSeat, board, progress, runningIds)}
            seats={seats}
            board={board}
            onDispatched={(task) => setNotice({ tone: 'info', text: `已把「${task.title}」派給「${dispatchSeat.name}」，卡片啟動中；啟動失敗會退回待辦並附上原因。` })}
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
            session={(
              <MemberSessionButton
                seat={detailSeat}
                session={sessionOf(detailSeat.id)}
                size="default"
                onOpen={() => { setSessionSeat(detailSeat); setDetailSeatId(null) }}
                onShow={(key) => { setDetailSeatId(null); onShowTerminal(key) }}
              />
            )}
            onOpenWorkspace={(id) => { setDetailSeatId(null); onOpenWorkspace(id) }}
            onOpenSheet={(id) => { setDetailSeatId(null); onOpenTaskSheet(id) }}
            onClose={() => setDetailSeatId(null)}
          />
        )}
        {sessionSeat && (
          <MemberSessionDialog
            key="member-session"
            seat={sessionSeat}
            recentProjects={recentProjects}
            onOpened={onShowTerminal}
            onClose={() => setSessionSeat(null)}
          />
        )}
        {importOpen && (
          <MemberImportDialog
            key="member-import"
            seats={seats}
            maxSeats={MAX_SEATS}
            onImported={(names) => setNotice({ tone: 'info', text: `已匯入 ${names.length} 個成員：${names.join('、')}。` })}
            onClose={() => setImportOpen(false)}
          />
        )}
        {active && openPipelineTask && (
          <PipelinePanel
            key="pipeline-panel"
            task={openPipelineTask}
            board={board}
            seats={seats}
            waitingIds={pipelineWaitingIds}
            onNavigate={onOpenPipeline}
            onOpenWorkspace={(id) => { onOpenPipeline(null); onOpenWorkspace(id) }}
            onClose={() => onOpenPipeline(null)}
            onLateError={(text) => setNotice({ tone: 'error', text })}
          />
        )}
        {pipelineDispatchOpen && (
          <PipelineDispatchDialog
            key="pipeline-dispatch"
            board={board}
            seats={seats}
            statuses={statuses}
            settings={pipelineSettings}
            onStarted={(task) => setNotice({ tone: 'info', text: `「${task.title}」開始走流程。` })}
            onClose={() => setPipelineDispatchOpen(false)}
          />
        )}
        {pipelineSettingsOpen && (
          <PipelineSettingsDialog key="pipeline-settings" seats={seats} settings={pipelineSettings} onClose={() => setPipelineSettingsOpen(false)} />
        )}
        {skin && editorOpen && <SkinEditor key="skin-editor" skin={skin} onClose={() => setEditorOpen(false)} />}
        {restyleOpen && (
          <RestyleDialog
            key="restyle-dialog"
            activeSkin={activeSkin?.requested && !activeSkin.error ? activeSkin.requested : null}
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
  session,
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
  session: ReactNode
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
      {(status.status === 'waiting' || (task && pipelineWaiting(task))) && status.taskId && (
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
      {session}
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
        <MemberAttention seat={seat} onSelect={onSelect} />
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
          <MemberLine seat={seat} />
        </span>
      </button>
      <MemberAttention seat={seat} onSelect={onSelect} />
      <div className="flex items-center gap-2">
        <StatusPill skin={skin} status={status} />
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">{status.running} / {status.limit}</span>
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {status.status === 'error' && status.error && <p className="line-clamp-2 text-xs text-[var(--crew-error)]">{status.error}</p>}
      {task && status.status !== 'error' && (
        <div className="space-y-1 rounded-md bg-muted/40 px-2.5 py-2">
          <p className="truncate text-sm">{task.title}</p>
          <p className="truncate text-xs text-muted-foreground">
            {task.pipeline ? `流程 · ${STAGE_LABELS[task.pipeline.stage]}${task.pipeline.gate ? ` · 等你${GATE_COPY[task.pipeline.gate.kind].title}` : ''} · ` : ''}
            {task.projectName}{task.branch ? ` · ${task.branch}` : ''}
          </p>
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


/** Under a member's name: its experience version, and whether a retro runs or failed. */
function MemberLine({ seat }: { seat: AgentSeat }) {
  const unseen = (seat.version ?? 0) > (seat.seenVersion ?? 0)
  return (
    <span className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
      <span>經驗 v{seat.version ?? 0}</span>
      {unseen && <span className="rounded-xs bg-primary/15 px-1 text-primary">新</span>}
      {seat.retro?.state === 'running' && <span className="flex items-center gap-1"><Loader2 className="size-3 animate-spin" />覆盤中</span>}
      {seat.retro?.state === 'failed' && <span className="text-[var(--crew-error)]">覆盤失敗</span>}
    </span>
  )
}

/** What waits on the person in a member's files: proposals to answer, experience to tidy (agent-team D22, D24). */
function MemberAttention({ seat, onSelect }: { seat: AgentSeat; onSelect: () => void }) {
  if (!seat.pendingProposals && !seat.tidyDue) return null
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-label={`${seat.name}：${[seat.pendingProposals ? `${seat.pendingProposals} 個提議待確認` : '', seat.tidyDue ? '經驗待整理' : ''].filter(Boolean).join('，')}`}
      className="flex flex-wrap gap-1.5 self-start rounded-md text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      {seat.pendingProposals ? <span className="rounded-full bg-warning px-2 text-xs font-medium leading-5 text-background">{seat.pendingProposals} 個提議待確認</span> : null}
      {seat.tidyDue && <span className="rounded-full border border-warning/50 px-2 text-xs leading-5 text-warning">經驗待整理</span>}
    </button>
  )
}
