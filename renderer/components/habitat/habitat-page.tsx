import { Palette, X } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'

import { directRoomId, habitatAgentKey, habitatDesignerKey, LOBBY, type HabitatAgentDraft } from '../../../packages/core/src/habitat'
import { AppHeaderActions } from '@/components/app-header-actions'
import { CanvasTerminals, type PoolEntry } from '@/components/canvas/canvas-terminals'
import { AgentForm } from '@/components/habitat/agent-form'
import { AgentMemory } from '@/components/habitat/agent-panel'
import { HabitatScene } from '@/components/habitat/habitat-scene'
import { Avatar, Problem, Status, SURFACE, Tabs } from '@/components/habitat/parts'
import { RoomFiles } from '@/components/habitat/room-files'
import { MemberRow, RoomChat, RoomForm } from '@/components/habitat/room-panel'
import { Sidebar } from '@/components/habitat/sidebar'
import { ThemeForm, ThemeList } from '@/components/habitat/theme-panel'
import { Welcome } from '@/components/habitat/welcome'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { IconButton } from '@/components/ui/icon-button'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { blankDraft, draftOf, freeColor, inkOn, readableAccent, residentsOf } from '@/lib/habitat-view'
import { useConnected } from '@/lib/use-canvas'
import { useDrawnTheme, useHabitat, useUnread } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

const CHAT = { id: 'chat', label: '對話' } as const
const FILES = { id: 'files', label: '資源' } as const
const SETTINGS = { id: 'settings', label: '設定' } as const
const TABS = {
  lobby: [CHAT, FILES],
  group: [CHAT, FILES, SETTINGS],
  direct: [CHAT, FILES, { id: 'terminal', label: '終端機' }, { id: 'memory', label: '記憶' }, SETTINGS],
} as const
type RoomTab = (typeof TABS)['direct'][number]['id']

/** What the column beside the list shows; a conversation unless something else was asked for. */
type Panel =
  | { kind: 'room'; id: string; tab: RoomTab }
  | { kind: 'newAgent' }
  | { kind: 'newRoom' }
  | { kind: 'themes'; at: 'list' | 'new' }
  | { kind: 'designer'; themeId: string }

const chatOf = (id: string): Panel => ({ kind: 'room', id, tab: 'chat' })

export function HabitatPage({ view, onViewChange, onNewTask, active }: {
  view: BoardView
  onViewChange: (next: BoardView) => void
  onNewTask: () => void
  /** The habitat is the page on screen. */
  active: boolean
}) {
  const { state, error: loadError } = useHabitat()
  const { drawn, error: themeError } = useDrawnTheme(state)
  const connected = useConnected()
  const [panel, setPanel] = useState<Panel>(chatOf(LOBBY))
  const [draft, setDraft] = useState<HabitatAgentDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [welcome, setWelcome] = useState<boolean | null>(null)
  /** Why there is no scene; everything beside it goes on working. */
  const [failure, setFailure] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const theme = drawn?.theme
  const agents = state?.agents ?? []
  const rooms = state?.rooms ?? []
  const room = panel.kind === 'room' ? rooms.find((r) => r.id === panel.id) ?? null : null
  const agent = room?.kind === 'direct' ? agents.find((a) => a.id === room.members[0]) ?? null : null
  const designing = panel.kind === 'designer' ? state?.themes.find((t) => t.id === panel.themeId) ?? null : null
  const unread = useUnread(rooms, active && panel.kind === 'room' && panel.tab === 'chat' ? panel.id : null)

  // ── What is open, and what would be lost by leaving it ──
  const dirty = useRef(false)
  const [leaving, setLeaving] = useState<(() => void) | null>(null)
  const markDirty = useCallback((value: boolean) => { dirty.current = value }, [])
  const onDraft = useCallback((next: HabitatAgentDraft | null) => {
    dirty.current = next !== null
    setDraft(next)
  }, [])
  /** The conversation to go back to from anything else. */
  const lastRoom = useRef(LOBBY)
  if (room) lastRoom.current = room.id
  const go = useCallback((next: Panel, focus = true) => {
    const then = () => {
      setError(null)
      setPanel(next)
      if (focus) requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
    }
    if (dirty.current) setLeaving(() => then)
    else then()
  }, [])
  const back = useCallback(() => go(chatOf(lastRoom.current)), [go])

  // Not there: deleted, here or in another window, or made a moment ago and not yet pushed.
  const missing = (panel.kind === 'designer' && !designing) || (panel.kind === 'room' && !room)
  const known = useRef(new Set<string>())
  useEffect(() => {
    if (!state) return
    const id = panel.kind === 'room' ? panel.id : panel.kind === 'designer' ? panel.themeId : null
    const deleted = missing && id !== null && known.current.has(id)
    known.current = new Set([...state.themes, ...state.rooms].map((it) => it.id))
    if (!deleted) return
    dirty.current = false
    setLeaving(null)
    setPanel(chatOf(LOBBY))
  }, [state, missing, panel])

  const openAgent = useCallback((agentId: string, tab: RoomTab = 'chat', focus = true) => {
    go({ kind: 'room', id: directRoomId(agentId), tab }, focus)
  }, [go])
  const pick = useCallback((id: string | null) => { if (id) openAgent(id, 'chat', false) }, [openAgent])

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

  // ── The scene ──
  const residents = useMemo(() => (drawn ? residentsOf(agents, drawn.id, drawn.theme, draft) : []), [state?.agents, drawn, draft])
  useEffect(() => { if (state && welcome === null) setWelcome(state.agents.length === 0) }, [state, welcome])

  // ── Terminals ──
  const terminalKey = panel.kind === 'room' && panel.tab === 'terminal' && agent && agent.status !== 'asleep' ? habitatAgentKey(agent.id)
    : designing?.designer && designing.designer.status !== 'asleep' ? habitatDesignerKey(designing.id) : null
  const ownerId = agent?.id ?? designing?.id ?? ''
  const terminal = useMemo<PoolEntry | null>(() => (terminalKey ? { key: terminalKey, ownerId } : null), [terminalKey, ownerId])
  const live = useMemo(() => new Set([
    ...(state?.agents ?? []).filter((a) => a.status !== 'asleep').map((a) => habitatAgentKey(a.id)),
    ...(state?.themes ?? []).filter((t) => t.designer && t.designer.status !== 'asleep').map((t) => habitatDesignerKey(t.id)),
  ]), [state])
  const showsTerminal = !missing && (panel.kind === 'designer' || (panel.kind === 'room' && panel.tab === 'terminal'))

  const accent = theme ? readableAccent(theme.ui.accent) : null
  const style = {
    '--column': showsTerminal ? 'min(680px, 55%)' : 'min(440px, 45%)',
    ...(accent ? { '--primary': accent, '--primary-foreground': inkOn(accent), '--ring': accent } : {}),
  } as CSSProperties
  const designerBusy = state?.themes.find((t) => t.id === state.activeTheme)?.designer?.status
  const problem = error ?? themeError
  const isNew = panel.kind === 'newAgent'
  // Read once per opening: a push from core must not replace what is being typed.
  const startNew = useMemo(() => blankDraft(freeColor(agents)), [isNew])
  const members = room && room.kind !== 'direct' ? agents.filter((a) => room.members.includes(a.id)) : []

  const title = panel.kind === 'room' ? room?.name ?? ''
    : panel.kind === 'newAgent' ? '新增 agent'
    : panel.kind === 'newRoom' ? '新增聊天室'
    : panel.kind === 'designer' ? `${designing?.name ?? ''}的設計者`
    : panel.at === 'new' ? '設計新主題' : '主題'

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border px-3 max-md:py-1 sm:px-5">
        <div className="h-10 shrink-0 whitespace-nowrap md:h-12"><ViewTabs value={view} onChange={onViewChange} /></div>
        <AppHeaderActions onNewTask={onNewTask} />
      </div>
      <div data-habitat-page className="@container/page relative min-h-0 flex-1 overflow-hidden bg-background" style={style}>
        {!state ? (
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
              unread={unread}
              onRoom={(id) => go(chatOf(id))}
              onNewRoom={() => go({ kind: 'newRoom' })}
              onNewAgent={() => go({ kind: 'newAgent' })}
            />

            <section data-habitat-panel aria-label={title} className="flex min-h-0 min-w-0 flex-col border-border @max-[760px]/page:order-last @max-[760px]/page:flex-1 @min-[760px]/page:w-(--column) @min-[760px]/page:shrink-0 @min-[760px]/page:border-r">
              <div className="flex shrink-0 flex-col gap-2 border-b border-border px-4 pb-2 pt-3">
                <div className="flex min-h-7 items-center gap-2.5">
                  {agent && <Avatar agent={agent} />}
                  <h2 ref={heading} tabIndex={-1} className="min-w-0 truncate text-base font-semibold outline-none">{title}</h2>
                  {agent && <Status status={agent.status} />}
                  {designing?.designer && <Status status={designing.designer.status} />}
                  <span className="flex-1" />
                  {members.length > 0 && <MemberRow members={members} onAgent={(id, stuck) => openAgent(id, stuck ? 'terminal' : 'chat')} />}
                  {panel.kind === 'designer' && <Button size="sm" variant="ghost" className="text-sm" onClick={() => go({ kind: 'themes', at: 'list' })}>回主題</Button>}
                  {away && <IconButton aria-label="回到聊天室" title="回到聊天室" className="-mr-1" onClick={back}><X className="size-4" /></IconButton>}
                </div>
                {room && panel.kind === 'room' && <Tabs label={room.name} tabs={TABS[room.kind]} value={panel.tab} onChange={(tab) => go({ ...panel, tab }, false)} />}
              </div>
              {!connected && <p role="status" className="shrink-0 border-b border-border px-4 py-2 text-sm text-warning">已斷線，恢復連線前不能操作。</p>}
              {/* It stays mounted while hidden: a terminal opened once is not opened again. */}
              <div className={cn('flex min-h-0 flex-1 flex-col', !showsTerminal && 'hidden')}>
                <CanvasTerminals current={terminal} live={live} visible={active && showsTerminal} readOnly={!connected} empty={agent ? `${agent.name}睡著了，沒有終端機。到「對話」喚醒它。` : '設計者沒有在執行。到「主題」跟它說要改什麼，就會繼續。'} toolbar={<span className="min-w-0 flex-1 text-xs text-muted-foreground">可以直接在這裡輸入，但不會出現在「對話」裡。</span>} />
              </div>
              {!missing && !showsTerminal && (
                // As a box of its own a fieldset does not pass its height on, and what is in it could not scroll.
                <fieldset disabled={!connected} className="contents">
                  {room && panel.kind === 'room' && panel.tab === 'chat' && <RoomChat key={room.id} room={room} agents={agents} onTerminal={(id) => openAgent(id, 'terminal')} />}
                  {room && panel.kind === 'room' && panel.tab === 'files' && <RoomFiles key={room.id} room={room} active={active} />}
                  {agent && panel.kind === 'room' && panel.tab === 'memory' && <AgentMemory key={agent.id} agent={agent} onDirty={markDirty} />}
                  {agent && drawn && panel.kind === 'room' && panel.tab === 'settings' && (
                    <AgentForm key={agent.id} start={draftOf(agent)} themeId={drawn.id} theme={drawn.theme} onDraft={onDraft} onSaved={() => undefined} onDeleted={() => { dirty.current = false; setPanel(chatOf(LOBBY)) }} />
                  )}
                  {room?.kind === 'group' && panel.kind === 'room' && panel.tab === 'settings' && <RoomForm key={room.id} room={room} agents={agents} onDirty={markDirty} onSaved={() => undefined} />}
                  {panel.kind === 'newRoom' && <RoomForm agents={agents} onDirty={markDirty} onSaved={(id) => setPanel(chatOf(id))} onCancel={back} />}
                  {panel.kind === 'newAgent' && (
                    <>
                      {!welcome && <Button size="sm" variant="outline" className="mx-4 mt-3 shrink-0 self-start text-sm" onClick={() => { setWelcome(true); back() }}>從建議的角色挑選</Button>}
                      <AgentForm key="new" start={startNew} themeId={drawn?.id ?? state.activeTheme} theme={drawn?.theme ?? null} onDraft={onDraft} onCancel={back} onSaved={(id) => { setWelcome(false); setPanel(chatOf(directRoomId(id))) }} />
                    </>
                  )}
                  {panel.kind === 'themes' && panel.at === 'list' && <ThemeList state={state} onNew={() => go({ kind: 'themes', at: 'new' })} onTerminal={(themeId) => go({ kind: 'designer', themeId })} />}
                  {panel.kind === 'themes' && panel.at === 'new' && <ThemeForm state={state} onDirty={markDirty} onCreated={() => setPanel({ kind: 'themes', at: 'list' })} onCancel={() => go({ kind: 'themes', at: 'list' })} />}
                </fieldset>
              )}
            </section>

            <div className={cn('@container/habitat relative isolate min-w-0 overflow-hidden @min-[760px]/page:flex-1 @max-[760px]/page:order-first @max-[760px]/page:shrink-0', welcome ? '@max-[760px]/page:h-[46%]' : failure ? '@max-[760px]/page:h-28' : '@max-[760px]/page:h-[30%]')}>
              {!failure && drawn && (
                <HabitatScene
                  theme={drawn.theme}
                  look={drawn.theme.look}
                  residents={residents}
                  selected={agent?.id ?? null}
                  active={active}
                  onPick={pick}
                  onTrouble={setError}
                  onFail={(reason) => { setError(null); setFailure(reason) }}
                />
              )}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-start gap-2 p-3">
                <button type="button" data-habitat-tool="themes" aria-pressed={panel.kind === 'themes'} title="換主題" onClick={() => (panel.kind === 'themes' ? back() : go({ kind: 'themes', at: 'list' }))} className={cn(SURFACE, 'pointer-events-auto flex h-10 min-w-0 max-w-full shrink-0 items-center gap-1.5 px-3.5 text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none')}>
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
