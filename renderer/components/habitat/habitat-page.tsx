import { Palette, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'

import { directThreadId, LOBBY } from '../../../packages/agent-server/src/types'
import { HABITAT_MAKER_KEY, habitatDesignerKey } from '../../../packages/core/src/habitat'
import { AppHeaderActions } from '@/components/app-header-actions'
import { CanvasTerminals, type PoolEntry } from '@/components/canvas/canvas-terminals'
import { AssetForm, AssetList, AssetView, MakerPanel } from '@/components/habitat/asset-panel'
import { AgentForm } from '@/components/habitat/agent-form'
import { MemoryEditor, Proposals } from '@/components/habitat/agent-panel'
import { ServerSettingsPanel, TriggerForm, TriggerList } from '@/components/habitat/automation-panel'
import { GoalPanel } from '@/components/habitat/goal-panel'
import { HabitatScene, SceneLoading } from '@/components/habitat/habitat-scene'
import { Avatar, Problem, Status, SURFACE, Tabs } from '@/components/habitat/parts'
import { RoomFiles } from '@/components/habitat/room-files'
import { LobbySettings, MemberRow, RoomChat, RoomForm } from '@/components/habitat/room-panel'
import { Sidebar, type Place } from '@/components/habitat/sidebar'
import { ThemeForm, ThemeList } from '@/components/habitat/theme-panel'
import { Welcome } from '@/components/habitat/welcome'
import { OrderList, WorkList } from '@/components/habitat/work-list'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { IconButton } from '@/components/ui/icon-button'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { agentWaits, ordersOf, workOf, type HabitatTarget } from '@/lib/agent-view'
import { blankDraft, draftOf, freeColor, inkOn, readableAccent, residentsOf, type AgentDraft } from '@/lib/habitat-view'
import { useBackgroundBake, useBakedLight } from '@/lib/habitat-bake'
import { lightFor } from '@/lib/habitat/bake/load'
import type { Pace } from '@/lib/habitat/contract'
import { agentServer, useAgentServer, useSpeaker } from '@/lib/use-agents'
import { useConnected } from '@/lib/use-canvas'
import { useDrawnTheme, useHabitat, useUnread } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

const CHAT = { id: 'chat', label: '對話' } as const
const FILES = { id: 'files', label: '資源' } as const
const SETTINGS = { id: 'settings', label: '設定' } as const
const TABS = {
  lobby: [CHAT, FILES, SETTINGS],
  group: [CHAT, FILES, SETTINGS],
  direct: [CHAT, { id: 'goals', label: '工作' }, FILES, { id: 'memory', label: '記憶' }, SETTINGS],
  goal: [],
} as const
type RoomTab = (typeof TABS)['direct'][number]['id']

/** What the column beside the list shows; a conversation unless something else was asked for. */
type Panel =
  /** `at` = the work split there to go to; a new object goes there again. */
  | { kind: 'room'; id: string; tab: RoomTab; at?: { id: string } }
  | { kind: 'newAgent' }
  | { kind: 'newRoom' }
  | { kind: 'themes'; at: 'list' | 'new' }
  | { kind: 'designer'; themeId: string }
  | { kind: 'assets'; at: 'list' | 'add' | 'maker' | 'terminal' }
  | { kind: 'asset'; name: string }
  | { kind: 'goal'; id: string; at?: number }
  | { kind: 'place'; at: Place }
  | { kind: 'trigger'; what: 'schedule' | 'hook'; id?: string }

const PLACE: Record<Place, string> = { waits: '等你處理', proposals: '記憶提案', triggers: '排程與 webhook', user: '關於你', server: '執行設定' }

const chatOf = (id: string): Panel => ({ kind: 'room', id, tab: 'chat' })

export function HabitatPage({ view, onViewChange, onNewTask, onFactory, active, open }: {
  view: BoardView
  onViewChange: (next: BoardView) => void
  onNewTask: () => void
  /** Shows a plan or a task in the factory. */
  onFactory: (itemId: string) => void
  /** The habitat is the page on screen. */
  active: boolean
  /** Asked for from elsewhere: a notification. */
  open: (HabitatTarget & { nonce: number }) | null
}) {
  const { state: habitatState, error: habitatError } = useHabitat()
  const { state: server, error: serverError } = useAgentServer()
  const loadError = habitatError ?? serverError
  const { drawn, error: themeError } = useDrawnTheme(habitatState)
  const connected = useConnected()
  const [panel, setPanel] = useState<Panel>(chatOf(LOBBY))
  const [draft, setDraft] = useState<AgentDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [welcome, setWelcome] = useState<boolean | null>(null)
  /** Why there is no scene; everything beside it goes on working. */
  const [failure, setFailure] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const theme = drawn?.theme
  const agents = server?.agents ?? []
  const rooms = useMemo(() => server?.threads.filter((t) => t.kind !== 'goal') ?? [], [server])
  const goals = server?.goals ?? []
  const waits = useMemo(() => (server ? agentWaits(server) : []), [server])
  const room = panel.kind === 'room' ? rooms.find((r) => r.id === panel.id) ?? null : null
  const agent = room?.kind === 'direct' ? agents.find((a) => a.id === room.members[0]) ?? null : null
  const goal = panel.kind === 'goal' ? goals.find((g) => g.id === panel.id) ?? null : null
  const goalOrders = goal && server ? ordersOf(server.orders, goal.id) : []
  const doer = goal ? agents.find((a) => a.id === goal.agentId) ?? null : null
  const designing = panel.kind === 'designer' ? habitatState?.themes.find((t) => t.id === panel.themeId) ?? null : null
  const unread = useUnread(rooms, active && panel.kind === 'room' && panel.tab === 'chat' ? panel.id : null)

  // ── What is open, and what would be lost by leaving it ──
  const dirty = useRef(false)
  const [leaving, setLeaving] = useState<(() => void) | null>(null)
  const markDirty = useCallback((value: boolean) => { dirty.current = value }, [])
  const onDraft = useCallback((next: AgentDraft | null) => {
    dirty.current = next !== null
    setDraft(next)
  }, [])
  /** The conversation to go back to from anything else. */
  const lastRoom = useRef(chatOf(LOBBY))
  if (room && panel.kind === 'room') lastRoom.current = { ...panel, at: undefined }
  const go = useCallback((next: Panel, focus = true) => {
    const then = () => {
      setError(null)
      setPanel(next)
      if (!focus) return
      const before = document.activeElement
      requestAnimationFrame(() => {
        // A slow frame comes after the person has gone into a field: what they type stays theirs.
        const now = document.activeElement
        if (now === before || now === document.body) heading.current?.focus({ preventScroll: true })
      })
    }
    if (dirty.current) setLeaving(() => then)
    else then()
  }, [])
  const back = useCallback(() => go(lastRoom.current), [go])

  // Not there: deleted, here or in another window, or made a moment ago and not yet pushed.
  const missing = (panel.kind === 'designer' && !designing) || (panel.kind === 'room' && !room) || (panel.kind === 'goal' && !doer)
  const known = useRef(new Set<string>())
  useEffect(() => {
    if (!server || !habitatState) return
    const id = panel.kind === 'room' || panel.kind === 'goal' ? panel.id : panel.kind === 'designer' ? panel.themeId : null
    const deleted = missing && id !== null && known.current.has(id)
    known.current = new Set([...habitatState.themes, ...server.threads, ...server.goals].map((it) => it.id))
    if (!deleted) return
    dirty.current = false
    setLeaving(null)
    setPanel(chatOf(LOBBY))
  }, [server, habitatState, missing, panel])

  const openAgent = useCallback((agentId: string, tab: RoomTab = 'chat', focus = true) => {
    go({ kind: 'room', id: directThreadId(agentId), tab }, focus)
  }, [go])
  const pick = useCallback((id: string | null) => { if (id) openAgent(id, 'chat', false) }, [openAgent])

  const asked = useRef(0)
  useEffect(() => {
    if (!open || !server || asked.current === open.nonce) return
    asked.current = open.nonce
    const { goalId, assignment } = open
    if (goalId && server.goals.some((g) => g.id === goalId)) go({ kind: 'goal', id: goalId })
    else if (assignment && server.threads.some((t) => t.id === assignment.threadId)) go({ kind: 'room', id: assignment.threadId, tab: 'chat', at: { id: assignment.id } })
  }, [open, server, go])

  const away = panel.kind !== 'room'
  useEffect(() => {
    if (!away || !active) return
    // Asked before anything has heard the key: a dialog it has just closed is no longer there to hold this back.
    let theirs = false
    const onKeyFirst = (event: KeyboardEvent) => {
      theirs = Boolean((event.target as Element | null)?.closest('.xterm') || document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]'))
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !theirs && !event.defaultPrevented && !event.isComposing) back()
    }
    window.addEventListener('keydown', onKeyFirst, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKeyFirst, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [away, active, back])

  const libraryTabs = (panel.kind === 'themes' || panel.kind === 'assets') && panel.at === 'list'
  const maker = habitatState?.maker ?? null
  const making = panel.kind === 'assets' && panel.at === 'terminal'

  // ── The scene ──
  const residents = useMemo(() => (drawn ? residentsOf(agents, habitatState?.characters ?? {}, drawn.id, drawn.theme, draft) : []), [server?.agents, habitatState?.characters, drawn, draft])
  useEffect(() => { if (server && welcome === null) setWelcome(server.agents.length === 0) }, [server, welcome])

  // The view goes to whoever is answering. Moving it away holds that off until the next talk or another room.
  const speaker = useSpeaker(room, agents)
  const [follows, setFollows] = useState(true)
  const [paused, setPaused] = useState(false)
  const selected = agent?.id ?? doer?.id ?? null
  const [baked, setBaked] = useBakedLight()
  const shownTheme = habitatState?.themes.find((t) => t.id === drawn?.id) ?? null
  const ownLight = shownTheme?.light ?? null
  // Every push from core brings new objects; only another file is other light.
  const lit = useMemo(() => (drawn ? lightFor(drawn.theme, drawn.models, drawn.id, ownLight) : null), [drawn, ownLight?.version])
  const lightWork = useBackgroundBake({ drawn, light: ownLight, wanted: baked && !failure && shownTheme?.builtin === false, changing: shownTheme?.designer?.status === 'working' })
  const [pace, setPace] = useState<Pace | null>(null)
  const measuring = panel.kind === 'themes' && panel.at === 'list' && (lit !== null || shownTheme?.builtin === false)
  useEffect(() => { setPace(null) }, [measuring, baked])
  const discussing = Boolean(room?.talk)
  useEffect(() => { setPaused(false) }, [room?.id, selected])
  useEffect(() => { if (discussing) setPaused(false) }, [discussing])

  // ── Terminals ──
  // A conversation taken over is a terminal until it is given back.
  const taken = room?.takeover && panel.kind === 'room' && panel.tab === 'chat' ? room.takeover.key : null
  const terminalKey = taken ?? (making && maker && maker.status !== 'asleep' ? HABITAT_MAKER_KEY : null) ?? (designing?.designer && designing.designer.status !== 'asleep' ? habitatDesignerKey(designing.id) : null)
  const ownerId = agent?.id ?? designing?.id ?? (making ? 'maker' : '')
  const terminal = useMemo<PoolEntry | null>(() => (terminalKey ? { key: terminalKey, ownerId } : null), [terminalKey, ownerId])
  const live = useMemo(() => new Set([
    ...rooms.flatMap((r) => (r.takeover ? [r.takeover.key] : [])),
    ...(habitatState?.themes ?? []).filter((t) => t.designer && t.designer.status !== 'asleep').map((t) => habitatDesignerKey(t.id)),
    ...(maker && maker.status !== 'asleep' ? [HABITAT_MAKER_KEY] : []),
  ]), [rooms, habitatState])
  const showsTerminal = !missing && (panel.kind === 'designer' || making || taken !== null)
  const giveBack = () => void agentServer().closeTerminal(agent!.id).catch((err: Error) => setError(err.message))

  const accent = theme ? readableAccent(theme.ui.accent) : null
  const style = {
    '--column': showsTerminal ? 'min(680px, 55%)' : 'min(440px, 45%)',
    ...(accent ? { '--primary': accent, '--primary-foreground': inkOn(accent), '--ring': accent } : {}),
  } as CSSProperties
  // The suggested roles lie over the scene and would let it shine through.
  const loadingName = welcome ? null : habitatState?.themes.find((t) => t.id === habitatState.activeTheme)?.name ?? '棲地'
  const loadingColors = agents.slice(0, 3).map((a) => a.color)
  const designerBusy = habitatState?.themes.find((t) => t.id === habitatState.activeTheme)?.designer?.status
  const problem = error ?? themeError
  const isNew = panel.kind === 'newAgent'
  // Read once per opening: a push from core must not replace what is being typed.
  const startNew = useMemo(() => blankDraft(freeColor(agents)), [isNew])
  const members = room && room.kind !== 'direct' ? agents.filter((a) => room.members.includes(a.id)) : []

  const goalsWaiting = server && agent ? workOf(goals, server.orders, agent.id).waiting.length : 0
  const goalsLabel = goalsWaiting ? `工作（${goalsWaiting} 等你）` : '工作'
  const title = panel.kind === 'room' ? room?.name ?? ''
    : panel.kind === 'newAgent' ? '新增 agent'
    : panel.kind === 'newRoom' ? '新增聊天室'
    : panel.kind === 'goal' ? goal?.title ?? ''
    : panel.kind === 'place' ? PLACE[panel.at]
    : panel.kind === 'trigger' ? (panel.what === 'hook' ? '新增 webhook' : panel.id ? '修改排程' : '新增排程')
    : panel.kind === 'designer' ? `${designing?.name ?? ''}的設計者`
    : panel.kind === 'asset' ? '素材'
    : panel.kind === 'assets' ? { list: '素材庫', add: '匯入素材', maker: '請 Agent 製作素材', terminal: '製作素材的 Agent' }[panel.at]
    : panel.at === 'new' ? '設計新主題' : '主題'

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border px-3 max-md:py-1 sm:px-5">
        <div className="h-10 shrink-0 whitespace-nowrap md:h-12"><ViewTabs value={view} onChange={onViewChange} /></div>
        <AppHeaderActions onNewTask={onNewTask} />
      </div>
      <div data-habitat-page className="@container/page relative min-h-0 flex-1 overflow-hidden bg-background" style={style}>
        {!server || !habitatState ? (
          loadError
            ? <p role="alert" className="p-6 text-sm text-destructive">棲地讀取失敗：{loadError}</p>
            : <p role="status" className="flex h-full items-center justify-center text-sm text-muted-foreground">讀取棲地…</p>
        ) : (
          // Beside each other; where the page is narrow the scene is a strip on top and the conversation gets the rest.
          <div className="flex h-full @max-[760px]/page:flex-col">
            <Sidebar
              rooms={rooms}
              agents={agents}
              residents={theme?.residents ?? 'Agent'}
              current={room?.id ?? null}
              place={panel.kind === 'place' ? panel.at : panel.kind === 'trigger' ? 'triggers' : null}
              waits={waits.length}
              proposals={server.proposals.length}
              onPlace={(at) => go({ kind: 'place', at })}
              unread={unread}
              onRoom={(id) => go(chatOf(id))}
              onNewRoom={() => go({ kind: 'newRoom' })}
              onNewAgent={() => go({ kind: 'newAgent' })}
            />

            <section data-habitat-panel aria-label={title} className="flex min-h-0 min-w-0 flex-col border-border @max-[760px]/page:order-last @max-[760px]/page:flex-1 @min-[760px]/page:w-(--column) @min-[760px]/page:shrink-0 @min-[760px]/page:border-r">
              <div className="flex shrink-0 flex-col gap-2 border-b border-border px-4 pb-2 pt-3">
                <div className="flex min-h-7 items-center gap-2.5">
                  {(agent ?? doer) && <Avatar agent={(agent ?? doer)!} />}
                  <h2 ref={heading} tabIndex={-1} className="min-w-0 truncate text-base font-semibold outline-none">{title}</h2>
                  {agent && <Status status={agent.status} />}
                  {designing?.designer && <Status status={designing.designer.status} />}
                  <span className="flex-1" />
                  {members.length > 0 && <MemberRow members={members} onAgent={openAgent} />}
                  {panel.kind === 'designer' && <Button size="sm" variant="ghost" className="text-sm" onClick={() => go({ kind: 'themes', at: 'list' })}>回主題</Button>}
                  {(panel.kind === 'asset' || (panel.kind === 'assets' && panel.at !== 'list')) && <Button size="sm" variant="ghost" className="text-sm" onClick={() => go({ kind: 'assets', at: making ? 'maker' : 'list' })}>{making ? '回上一頁' : '回素材庫'}</Button>}
                  {doer && <Button size="sm" variant="ghost" className="shrink-0 text-sm" onClick={() => openAgent(doer.id, 'goals')}>所有工作</Button>}
                  {away && <IconButton aria-label="回到對話" title="回到對話" className="-mr-1" onClick={back}><X className="size-4" /></IconButton>}
                </div>
                {libraryTabs && <Tabs label="布置場景" tabs={[{ id: 'themes', label: '主題' }, { id: 'assets', label: '素材庫' }]} value={panel.kind as 'themes' | 'assets'} onChange={(kind) => go({ kind, at: 'list' }, false)} />}
                {room && panel.kind === 'room' && <Tabs label={room.name} tabs={TABS[room.kind].map((tab) => (tab.id === 'goals' ? { ...tab, label: goalsLabel } : tab))} value={panel.tab} onChange={(tab) => go({ kind: 'room', id: room.id, tab }, false)} />}
              </div>
              {!connected && <p role="status" className="shrink-0 border-b border-border px-4 py-2 text-sm text-warning">已斷線，恢復連線前不能操作。</p>}
              {/* It stays mounted while hidden: a terminal opened once is not opened again. */}
              <div className={cn('flex min-h-0 flex-1 flex-col', !showsTerminal && 'hidden')}>
                <CanvasTerminals current={terminal} live={live} visible={active && showsTerminal} readOnly={!connected} empty={making ? '它沒有在執行。跟它說要做什麼，就會繼續。' : '設計者沒有在執行。到「主題」跟它說要改什麼，就會繼續。'} toolbar={taken
                  ? <><span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">在這裡說的話不會出現在「對話」裡。</span><Button size="sm" variant="outline" className="h-7 shrink-0 text-xs" onClick={giveBack}>關閉並交還</Button></>
                  : <span className="min-w-0 flex-1 text-xs text-muted-foreground">可以直接在這裡輸入。</span>} />
              </div>
              {!missing && !showsTerminal && (
                // As a box of its own a fieldset does not pass its height on, and what is in it could not scroll.
                <fieldset disabled={!connected} className="contents">
                  {room && panel.kind === 'room' && panel.tab === 'chat' && <RoomChat key={room.id} room={room} agents={agents} onTakeOver={() => setError(null)} assignments={server.assignments} orders={server.orders} at={panel.at} onGoal={(id) => go({ kind: 'goal', id })} onDirty={markDirty} />}
                  {room?.kind === 'lobby' && panel.kind === 'room' && panel.tab === 'settings' && <LobbySettings room={room} agents={agents} />}
                  {agent && panel.kind === 'room' && panel.tab === 'goals' && <WorkList agent={agent} goals={goals} orders={server.orders} onFactory={onFactory} onOpen={(id) => go({ kind: 'goal', id })} assignments={server.assignments} rooms={rooms} onAssignment={(id, at) => go({ kind: 'room', id, tab: 'chat', at: { id: at } })} />}
                  {room && panel.kind === 'room' && panel.tab === 'files' && <RoomFiles key={room.id} room={room} active={active} />}
                  {agent && panel.kind === 'room' && panel.tab === 'memory' && <MemoryEditor key={agent.id} id={agent.id} name={`${agent.name}的記憶`} note={`${agent.name}自己寫下的事，只有它會讀。你可以修改，它下次讀取時就會照新的內容。`} onDirty={markDirty} />}
                  {agent && drawn && panel.kind === 'room' && panel.tab === 'settings' && (
                    <AgentForm key={agent.id} start={draftOf(agent, habitatState.characters[agent.id])} themeId={drawn.id} theme={drawn.theme} onDraft={onDraft} onSaved={() => undefined} onDeleted={() => { dirty.current = false; setPanel(chatOf(LOBBY)) }} />
                  )}
                  {room?.kind === 'group' && panel.kind === 'room' && panel.tab === 'settings' && <RoomForm key={room.id} room={room} agents={agents} onDirty={markDirty} onSaved={() => undefined} />}
                  {panel.kind === 'newRoom' && <RoomForm agents={agents} onDirty={markDirty} onSaved={(id) => setPanel(chatOf(id))} onCancel={back} />}
                  {panel.kind === 'newAgent' && (
                    <>
                      {!welcome && <Button size="sm" variant="outline" className="mx-4 mt-3 shrink-0 self-start text-sm" onClick={() => { setWelcome(true); back() }}>從建議的角色挑選</Button>}
                      <AgentForm key="new" start={startNew} themeId={drawn?.id ?? habitatState.activeTheme} theme={drawn?.theme ?? null} onDraft={onDraft} onCancel={back} onSaved={(id) => { setWelcome(false); setPanel(chatOf(directThreadId(id))) }} />
                    </>
                  )}
                  {goal && doer && <GoalPanel key={goal.id} goal={goal} agent={doer} orders={goalOrders.length > 0 && <OrderList orders={goalOrders} label="這個工作的訂單" onFactory={onFactory} />} at={panel.kind === 'goal' ? panel.at : undefined} connected={connected} onDirty={markDirty} onDeleted={() => { dirty.current = false; setPanel({ kind: 'room', id: directThreadId(doer.id), tab: 'goals' }) }} />}
                  {panel.kind === 'place' && panel.at === 'waits' && (
                    <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 py-3">
                      {waits.length === 0 && <li className="px-2 text-sm text-muted-foreground">沒有事等你處理。</li>}
                      {waits.map((w) => (
                        <li key={w.key}>
                          <button type="button" onClick={() => go(w.goalId ? { kind: 'goal', id: w.goalId } : { kind: 'room', id: w.threadId, tab: 'chat', ...(w.assignmentId ? { at: { id: w.assignmentId } } : {}) })} className="flex w-full flex-col gap-0.5 rounded-md px-2 py-2 text-left outline-none hover:bg-foreground/5 focus-visible:ring-[3px] focus-visible:ring-ring/50">
                            <span className="text-sm font-medium">{w.name}：{w.title}</span>
                            <span className="line-clamp-2 text-xs leading-5 text-warning">{w.reason}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {panel.kind === 'place' && panel.at === 'proposals' && <Proposals proposals={server.proposals} agents={agents} onSource={(id, at) => go({ kind: 'goal', id, at })} />}
                  {panel.kind === 'place' && panel.at === 'user' && <MemoryEditor key="user" id="user" name="關於你" note="你的偏好和習慣，所有 agent 都會讀到。它們只能提案，由你確認後才會寫進來；你也可以直接寫。" onDirty={markDirty} />}
                  {panel.kind === 'place' && panel.at === 'triggers' && <TriggerList state={server} onNew={(what) => go({ kind: 'trigger', what })} onEdit={(id) => go({ kind: 'trigger', what: 'schedule', id })} />}
                  {panel.kind === 'place' && panel.at === 'server' && <ServerSettingsPanel state={server} />}
                  {panel.kind === 'trigger' && <TriggerForm key={`${panel.what}-${panel.id}`} kind={panel.what} state={server} start={server.schedules.find((s) => s.id === panel.id)} onDirty={markDirty} onDone={() => go({ kind: 'place', at: 'triggers' })} />}
                  {panel.kind === 'themes' && panel.at === 'list' && <ThemeList state={habitatState} light={measuring && !failure ? { baked, onBaked: setBaked, pace, work: lightWork, rough: lit?.rough ?? false } : null} onNew={() => go({ kind: 'themes', at: 'new' })} onTerminal={(themeId) => go({ kind: 'designer', themeId })} />}
                  {panel.kind === 'assets' && panel.at === 'list' && <AssetList state={habitatState} onOpen={(name) => go({ kind: 'asset', name })} onAdd={() => go({ kind: 'assets', at: 'add' })} onMaker={() => go({ kind: 'assets', at: 'maker' })} />}
                  {panel.kind === 'assets' && panel.at === 'add' && <AssetForm state={habitatState} onDirty={markDirty} onAdded={(name) => setPanel({ kind: 'asset', name })} onCancel={() => go({ kind: 'assets', at: 'list' })} />}
                  {panel.kind === 'assets' && panel.at === 'maker' && <MakerPanel state={habitatState} onTerminal={() => go({ kind: 'assets', at: 'terminal' })} />}
                  {panel.kind === 'asset' && <AssetView key={panel.name} name={panel.name} state={habitatState} onNewTheme={() => go({ kind: 'themes', at: 'new' })} onDeleted={() => setPanel({ kind: 'assets', at: 'list' })} />}
                  {panel.kind === 'themes' && panel.at === 'new' && <ThemeForm state={habitatState} onDirty={markDirty} onCreated={() => setPanel({ kind: 'themes', at: 'list' })} onCancel={() => go({ kind: 'themes', at: 'list' })} />}
                </fieldset>
              )}
            </section>

            <div className={cn('@container/habitat relative isolate min-w-0 overflow-hidden @min-[760px]/page:flex-1 @max-[760px]/page:order-first @max-[760px]/page:shrink-0', welcome ? '@max-[760px]/page:h-[46%]' : failure ? '@max-[760px]/page:h-28' : '@max-[760px]/page:h-[30%]')}>
              {!failure && !drawn && !themeError && <SceneLoading name={loadingName} colors={loadingColors} />}
              {!failure && drawn && (
                <HabitatScene
                  themeId={drawn.id}
                  changing={habitatState.activeTheme !== drawn.id && !themeError}
                  loadingName={loadingName}
                  loadingColors={loadingColors}
                  theme={drawn.theme}
                  models={drawn.models}
                  look={drawn.theme.look}
                  residents={residents}
                  selected={selected ?? speaker}
                  active={active}
                  following={follows && !paused}
                  light={baked ? lit : null}
                  measuring={measuring}
                  onPace={setPace}
                  onFollowing={(on) => { setFollows(on); setPaused(false) }}
                  onLetGo={() => setPaused(true)}
                  onPick={pick}
                  onTrouble={setError}
                  onFail={(reason) => { setError(null); setFailure(reason) }}
                />
              )}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-start gap-2 p-3">
                <button type="button" data-habitat-tool="themes" aria-pressed={panel.kind === 'themes' || panel.kind === 'assets' || panel.kind === 'asset'} title="換主題" onClick={() => (panel.kind === 'themes' || panel.kind === 'assets' || panel.kind === 'asset' ? back() : go({ kind: 'themes', at: 'list' }))} className={cn(SURFACE, 'pointer-events-auto flex h-10 min-w-0 max-w-full shrink-0 items-center gap-1.5 px-3.5 text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none')}>
                  <Palette aria-hidden="true" className="size-4 shrink-0" />
                  <span className="sr-only">主題：</span><span className="max-w-32 truncate">{theme?.name ?? '主題'}</span>
                  {designerBusy && designerBusy !== 'asleep' && <Status status={designerBusy} />}
                </button>
                {problem && (
                  <div className={cn(SURFACE, 'pointer-events-auto flex max-w-md items-start gap-2 py-2 pl-3 pr-2')}>
                    <Problem>{problem}</Problem>
                    {error && <IconButton aria-label="關閉錯誤訊息" className="p-1" onClick={() => setError(null)}><X className="size-3.5" /></IconButton>}
                  </div>
                )}
                {failure && (
                  <div role="status" className={cn(SURFACE, 'pointer-events-auto max-w-md space-y-2 px-3 py-2.5 text-sm @max-[760px]/page:flex @max-[760px]/page:items-center @max-[760px]/page:gap-2 @max-[760px]/page:space-y-0 @max-[760px]/page:py-1.5')}>
                    <p>畫不出場景：{failure}。聊天室和 agent 都能照常使用。</p>
                    <Button size="sm" variant="outline" className="shrink-0 text-sm" onClick={() => setFailure(null)}>再試一次</Button>
                  </div>
                )}
              </div>
              {welcome && (
                <div className="pointer-events-none absolute inset-0 flex items-end justify-center p-3">
                  <Welcome agents={agents} onOwn={() => go({ kind: 'newAgent' })} onClose={() => setWelcome(false)} />
                </div>
              )}
            </div>
            <AnimatePresence>
              {leaving && (
                <DialogShell
                  key="leave"
                  title="放棄還沒儲存的變更？"
                  showHeader
                  contentClassName="max-w-sm"
                  onClose={() => setLeaving(null)}
                  footer={
                    <div className="flex w-full justify-end gap-2">
                      <Button size="sm" variant="ghost" className="text-sm" onClick={() => setLeaving(null)}>繼續編輯</Button>
                      <Button size="sm" variant="destructive" className="text-sm" onClick={() => { dirty.current = false; setLeaving(null); leaving() }}>放棄變更</Button>
                    </div>
                  }
                >
                  <p className="text-sm text-muted-foreground">離開後，這次修改的內容不會留下。</p>
                </DialogShell>
              )}
            </AnimatePresence>
          </div>
        )}
      </div>
    </div>
  )
}
