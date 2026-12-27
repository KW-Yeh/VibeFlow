import { Palette, SlidersHorizontal, X } from 'lucide-react'
import { AnimatePresence, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'

import { HABITAT_LIMITS, habitatAgentKey, habitatDesignerKey, type HabitatAgentDraft, type HabitatSnapshot } from '../../../packages/core/src/habitat'
import { FLAT_LOOK, resolveLook, type CameraMode, type Look } from '../../../packages/core/src/habitat-theme'
import { AppHeaderActions } from '@/components/app-header-actions'
import { CanvasTerminals, type PoolEntry } from '@/components/canvas/canvas-terminals'
import { AgentForm } from '@/components/habitat/agent-form'
import { AgentAbout, AgentMemory } from '@/components/habitat/agent-panel'
import { HabitatScene } from '@/components/habitat/habitat-scene'
import { LookPanel } from '@/components/habitat/look-panel'
import { Avatar, Problem, Status, SURFACE, Tabs } from '@/components/habitat/parts'
import { Roster } from '@/components/habitat/roster'
import { ThemeForm, ThemeList } from '@/components/habitat/theme-panel'
import { Welcome } from '@/components/habitat/welcome'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { IconButton } from '@/components/ui/icon-button'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { blankDraft, draftOf, freeColor, inkOn, ownLook, readableAccent, residentsOf } from '@/lib/habitat-view'
import { errorText, useConnected } from '@/lib/use-canvas'
import { habitat, useDrawnTheme, useHabitat } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

const AGENT_TABS = [
  { id: 'about', label: '對話' },
  { id: 'terminal', label: '終端機' },
  { id: 'memory', label: '記憶' },
  { id: 'settings', label: '設定' },
] as const
type AgentTab = (typeof AGENT_TABS)[number]['id']

type Panel =
  | { kind: 'agent'; id: string; tab: AgentTab }
  | { kind: 'new' }
  | { kind: 'look' }
  | { kind: 'themes'; at: 'list' | 'new' }
  | { kind: 'designer'; themeId: string }

const TOOL = 'flex h-8 items-center gap-1.5 rounded-md px-2.5 text-sm outline-none transition-colors hover:bg-foreground/5 motion-reduce:transition-none'

/** The person's own look over the theme's: what they set here counts until core has it. */
function useLook(state: HabitatSnapshot | null, themeId: string | undefined, themeLook: Look | undefined, onError: (message: string) => void) {
  const [draft, setDraft] = useState<{ themeId: string; look: Look } | null>(null)
  const dragging = useRef(false)
  const stored = themeId ? state?.looks[themeId] : undefined
  const storedKey = JSON.stringify(stored ?? null)
  useEffect(() => { if (!dragging.current) setDraft(null) }, [storedKey, themeId])
  const look = useMemo(
    () => (!themeLook ? FLAT_LOOK : draft && draft.themeId === themeId ? draft.look : resolveLook({ look: themeLook }, stored)),
    [themeLook, draft, themeId, storedKey]
  )
  const latest = useRef(look)
  latest.current = look
  const change = (next: Look) => {
    if (!themeId) return
    dragging.current = true
    latest.current = next
    setDraft({ themeId, look: next })
  }
  const keep = () => {
    dragging.current = false
    if (!themeId || !themeLook) return
    const own = ownLook(themeLook, latest.current)
    if (JSON.stringify(own) === storedKey) return
    void (async () => habitat().setLook(themeId, own))().catch((err: unknown) => {
      setDraft(null)
      onError(errorText(err))
    })
  }
  return { look, change, keep }
}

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
  const stillness = useReducedMotion() ?? false
  const [panel, setPanel] = useState<Panel | null>(null)
  const [camera, setCamera] = useState<CameraMode>('orbit')
  const [draft, setDraft] = useState<HabitatAgentDraft | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [welcome, setWelcome] = useState<boolean | null>(null)
  /** Why there is no scene; the page then works as a list. */
  const [failure, setFailure] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const theme = drawn?.theme
  const { look, change: changeLook, keep: keepLook } = useLook(state, drawn?.id, theme?.look, setError)

  // ── What is open, and what would be lost by leaving it ──
  const dirty = useRef(false)
  const [leaving, setLeaving] = useState<(() => void) | null>(null)
  const markDirty = useCallback((value: boolean) => { dirty.current = value }, [])
  const onDraft = useCallback((next: HabitatAgentDraft | null) => {
    dirty.current = next !== null
    setDraft(next)
  }, [])
  const leave = useCallback((then: () => void) => {
    if (dirty.current) setLeaving(() => then)
    else then()
  }, [])
  const go = useCallback((next: Panel | null, focus = true) => leave(() => {
    setError(null)
    setPanel(next)
    if (focus && next) requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }))
  }), [leave])
  const close = useCallback(() => leave(() => {
    const back = panel?.kind === 'agent' ? document.querySelector<HTMLElement>(`[data-habitat-agent="${CSS.escape(panel.id)}"]`) : document.querySelector<HTMLElement>(`[data-habitat-tool="${panel?.kind === 'look' ? 'look' : 'themes'}"]`)
    setPanel(null)
    requestAnimationFrame(() => back?.focus({ preventScroll: true }))
  }), [leave, panel])

  const agents = state?.agents ?? []
  const agent = panel?.kind === 'agent' ? agents.find((a) => a.id === panel.id) ?? null : null
  const designing = panel?.kind === 'designer' ? state?.themes.find((t) => t.id === panel.themeId) ?? null : null
  // Not there: deleted, here or in another window, or made a moment ago and not yet pushed.
  const missing = (panel?.kind === 'agent' && !agent) || (panel?.kind === 'designer' && !designing)
  const known = useRef(new Set<string>())
  useEffect(() => {
    if (!state) return
    const id = panel?.kind === 'agent' ? panel.id : panel?.kind === 'designer' ? panel.themeId : null
    const deleted = missing && id !== null && known.current.has(id)
    known.current = new Set([...state.agents, ...state.themes].map((it) => it.id))
    if (!deleted) return
    dirty.current = false
    setLeaving(null)
    setPanel(null)
  }, [state, missing, panel])
  const open = panel !== null && !missing
  const selected = agent?.id ?? null

  const pick = useCallback((id: string | null) => {
    if (id) go({ kind: 'agent', id, tab: 'about' }, false)
    // Clicking the ground lets go of an agent, but never at the cost of asking about unsaved work.
    else if (!dirty.current) setPanel((now) => (now?.kind === 'agent' ? null : now))
  }, [go])

  useEffect(() => {
    if (!open || !active) return
    // Asked before anything has heard the key: a dialog it has just closed is no longer there to hold this back.
    let theirs = false
    const onKeyFirst = (event: KeyboardEvent) => {
      theirs = Boolean((event.target as Element | null)?.closest('.xterm') || document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]'))
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !theirs && !event.defaultPrevented && !event.isComposing) close()
    }
    window.addEventListener('keydown', onKeyFirst, true)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKeyFirst, true)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, active, close])

  // ── The scene ──
  const start = theme?.camera.start
  useEffect(() => { if (start) setCamera(start) }, [drawn?.id])
  const chooseCamera = (mode: CameraMode) => {
    setCamera(mode)
    // The walking keys go to the scene.
    if (mode === 'first') document.querySelector<HTMLElement>('[data-habitat-page] canvas')?.focus({ preventScroll: true })
  }
  const residents = useMemo(() => (drawn ? residentsOf(agents, drawn.id, drawn.theme, draft) : []), [state?.agents, drawn, draft])
  useEffect(() => { if (state && welcome === null) setWelcome(state.agents.length === 0) }, [state, welcome])

  // ── Terminals ──
  const terminalKey = panel?.kind === 'agent' && panel.tab === 'terminal' && agent && agent.status !== 'asleep' ? habitatAgentKey(agent.id)
    : designing?.designer && designing.designer.status !== 'asleep' ? habitatDesignerKey(designing.id) : null
  const ownerId = agent?.id ?? designing?.id ?? ''
  const terminal = useMemo<PoolEntry | null>(() => (terminalKey ? { key: terminalKey, ownerId } : null), [terminalKey, ownerId])
  const live = useMemo(() => new Set([
    ...(state?.agents ?? []).filter((a) => a.status !== 'asleep').map((a) => habitatAgentKey(a.id)),
    ...(state?.themes ?? []).filter((t) => t.designer && t.designer.status !== 'asleep').map((t) => habitatDesignerKey(t.id)),
  ]), [state])
  const showsTerminal = open && (panel.kind === 'designer' || (panel.kind === 'agent' && panel.tab === 'terminal'))

  const right = theme?.ui.panel !== 'left'
  const side = theme?.ui.roster !== 'bottom'
  const accent = theme ? readableAccent(theme.ui.accent) : null
  const style = {
    '--panel': showsTerminal ? 'min(680px, 60%)' : '360px',
    '--drawer': panel?.kind === 'look' ? '52%' : '64%',
    ...(accent ? { '--primary': accent, '--primary-foreground': inkOn(accent), '--ring': accent } : {}),
  } as CSSProperties
  const designerBusy = state?.themes.find((t) => t.id === state.activeTheme)?.designer?.status
  const problem = error ?? themeError
  const isNew = panel?.kind === 'new'
  // Read once per opening: a push from core must not replace what is being typed.
  const startNew = useMemo(() => blankDraft(freeColor(agents)), [isNew])

  const title = agent ? agent.name
    : panel?.kind === 'new' ? '新增 agent'
    : panel?.kind === 'look' ? '畫面質感'
    : panel?.kind === 'designer' ? `${designing?.name ?? ''}的設計者`
    : panel?.kind === 'themes' && panel.at === 'new' ? '設計新主題' : '主題'

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border px-3 max-md:py-1 sm:px-5">
        <div className="h-10 shrink-0 whitespace-nowrap md:h-12"><ViewTabs value={view} onChange={onViewChange} /></div>
        <AppHeaderActions onNewTask={onNewTask} />
      </div>
      <div data-habitat-page className="@container/habitat relative isolate min-h-0 flex-1 overflow-hidden bg-background" style={style}>
        {!state ? (
          loadError
            ? <p role="alert" className="p-6 text-sm text-destructive">棲地讀取失敗：{loadError}</p>
            : <p role="status" className="flex h-full items-center justify-center text-sm text-muted-foreground">讀取棲地…</p>
        ) : (
          <>
            {!failure && drawn && (
              // A narrow window's drawer leaves so little that the scene is drawn in what is left; anything else stands over it (setInset).
              <div className={cn('absolute inset-0', open && '@max-[760px]/habitat:bottom-(--drawer)')}>
                <HabitatScene
                  theme={drawn.theme}
                  look={look}
                  residents={residents}
                  camera={camera}
                  selected={selected}
                  active={active}
                  onPick={pick}
                  onCamera={setCamera}
                  onTrouble={setError}
                  onFail={(reason) => { setError(null); setFailure(reason) }}
                />
              </div>
            )}

            <div className={cn(
              'pointer-events-none absolute inset-0 flex flex-col gap-2 p-3',
              right ? 'items-start' : '@min-[760px]/habitat:items-end',
              open && (right ? '@min-[760px]/habitat:pr-[calc(var(--panel)+24px)]' : '@min-[760px]/habitat:pl-[calc(var(--panel)+24px)]')
            )}>
              <div role="toolbar" aria-label="場景" className={cn(SURFACE, 'pointer-events-auto flex shrink-0 items-center gap-0.5 p-1')}>
                <button type="button" data-habitat-tool="themes" aria-pressed={panel?.kind === 'themes'} title="換主題" onClick={() => (panel?.kind === 'themes' ? close() : go({ kind: 'themes', at: 'list' }))} className={cn(TOOL, 'min-w-0 focus-visible:ring-[3px] focus-visible:ring-ring/50', panel?.kind === 'themes' && 'bg-foreground/10')}>
                  <Palette aria-hidden="true" className="size-4 shrink-0" />
                  <span className="sr-only">主題：</span><span className="max-w-32 truncate">{theme?.name ?? '主題'}</span>
                  {designerBusy && designerBusy !== 'asleep' && <Status status={designerBusy} />}
                </button>
                <button type="button" data-habitat-tool="look" aria-pressed={panel?.kind === 'look'} disabled={!theme} title="調整畫面質感" onClick={() => (panel?.kind === 'look' ? close() : go({ kind: 'look' }))} className={cn(TOOL, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', panel?.kind === 'look' && 'bg-foreground/10')}>
                  <SlidersHorizontal aria-hidden="true" className="size-4 shrink-0" />質感
                </button>
                {!failure && (
                  <div role="group" aria-label="視角" className="ml-0.5 flex border-l border-border pl-1">
                    {([['orbit', '俯瞰'], ['first', '第一人稱']] as const).map(([mode, label]) => (
                      <button key={mode} type="button" aria-pressed={camera === mode} onClick={() => chooseCamera(mode)} className={cn(TOOL, 'px-2 focus-visible:ring-[3px] focus-visible:ring-ring/50', camera === mode ? 'text-primary' : 'text-muted-foreground')}>{label}</button>
                    ))}
                  </div>
                )}
              </div>
              {!connected && <p role="status" className={cn(SURFACE, 'px-3 py-2 text-sm text-warning')}>已斷線，恢復連線前不能操作。</p>}
              {problem && (
                <div className={cn(SURFACE, 'pointer-events-auto flex max-w-md items-start gap-2 py-2 pl-3 pr-2')}>
                  <Problem>{problem}</Problem>
                  {error && <IconButton aria-label="關閉錯誤訊息" className="p-1" onClick={() => setError(null)}><X className="size-3.5" /></IconButton>}
                </div>
              )}
              {failure && (
                <div role="status" className={cn(SURFACE, 'pointer-events-auto max-w-md space-y-2 px-3 py-2.5 text-sm')}>
                  <p>畫不出場景：{failure}。agent、主題和質感仍然可以設定。</p>
                  <Button size="sm" variant="outline" className="text-sm" onClick={() => setFailure(null)}>再試一次</Button>
                </div>
              )}
              {side && !failure && <div aria-hidden="true" className="flex-1 @min-[760px]/habitat:hidden" />}
              {!side && !failure && <div aria-hidden="true" className="flex-1" />}
              {(agents.length > 0 || !welcome) && (
                <div data-habitat-cover className={cn('flex min-h-0 max-w-full', open && '@max-[760px]/habitat:hidden', !side && 'self-center')}>
                  <Roster
                    agents={agents}
                    residents={theme?.residents ?? 'Agent'}
                    layout={failure ? 'list' : side ? 'side' : 'bottom'}
                    selected={selected}
                    full={agents.length >= HABITAT_LIMITS.agents}
                    onSelect={(id) => (id === selected ? close() : go({ kind: 'agent', id, tab: 'about' }))}
                    onAdd={() => go({ kind: 'new' })}
                  />
                </div>
              )}
              {camera === 'first' && !failure && !open && !welcome && (
                <p className={cn(SURFACE, 'absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1.5 text-xs text-muted-foreground @max-[760px]/habitat:bottom-20', !side && 'bottom-20')}>W A S D 走動，拖曳看四周</p>
              )}
            </div>
            {welcome && (
              <div className={cn('pointer-events-none absolute inset-0 flex items-end justify-center p-3', open && (right ? '@min-[760px]/habitat:pr-[calc(var(--panel)+24px)]' : '@min-[760px]/habitat:pl-[calc(var(--panel)+24px)]'), agents.length > 0 && cn('@max-[760px]/habitat:pb-20', !side ? 'pb-20' : right ? '@min-[760px]/habitat:pl-[calc(12rem+24px)]' : '@min-[760px]/habitat:pr-[calc(12rem+24px)]'))}>
                <Welcome className={cn(open && '@max-[760px]/habitat:hidden')} onOwn={() => go({ kind: 'new' })} onClose={() => setWelcome(false)} />
              </div>
            )}

            {/* It stays mounted while closed: a terminal opened once is not opened again. */}
            <aside
              data-habitat-cover
              aria-label={title}
              className={cn(
                SURFACE,
                'absolute z-20 flex flex-col overflow-hidden',
                '@max-[760px]/habitat:inset-x-0 @max-[760px]/habitat:bottom-0 @max-[760px]/habitat:h-(--drawer) @max-[760px]/habitat:rounded-b-none @max-[760px]/habitat:border-x-0 @max-[760px]/habitat:border-b-0',
                '@min-[760px]/habitat:w-(--panel)',
                showsTerminal
                  ? cn('@min-[760px]/habitat:inset-y-0 @min-[760px]/habitat:rounded-none @min-[760px]/habitat:border-y-0', right ? '@min-[760px]/habitat:right-0' : '@min-[760px]/habitat:left-0')
                  : cn('@min-[760px]/habitat:top-3 @min-[760px]/habitat:max-h-[calc(100%-24px)]', right ? '@min-[760px]/habitat:right-3' : '@min-[760px]/habitat:left-3'),
                !open && 'hidden'
              )}
            >
              {open && (
                <div className={cn('flex shrink-0 flex-col gap-2 px-4 pb-2 pt-3', panel.kind !== 'look' && 'border-b border-border')}>
                  <div className="flex items-center gap-2.5">
                    {agent && <Avatar agent={agent} />}
                    <h2 ref={heading} tabIndex={-1} className="min-w-0 truncate text-base font-semibold outline-none">{title}</h2>
                    {agent && <Status status={agent.status} />}
                    {designing?.designer && <Status status={designing.designer.status} />}
                    <span className="flex-1" />
                    {panel.kind === 'designer' && <Button size="sm" variant="ghost" className="text-sm" onClick={() => go({ kind: 'themes', at: 'list' })}>回主題</Button>}
                    <IconButton aria-label="關閉面板" className="-mr-1" onClick={close}><X className="size-4" /></IconButton>
                  </div>
                  {agent && panel.kind === 'agent' && <Tabs label="Agent" tabs={AGENT_TABS} value={panel.tab} onChange={(tab) => go({ ...panel, tab }, false)} />}
                </div>
              )}
              <div className={cn('flex min-h-0 flex-1 flex-col', !showsTerminal && 'hidden')}>
                <CanvasTerminals current={terminal} live={live} visible={active && showsTerminal} readOnly={!connected} empty={agent ? `${agent.name}睡著了，沒有終端機。到「對話」喚醒它。` : '設計者沒有在執行。到「主題」跟它說要改什麼，就會繼續。'} toolbar={<span className="min-w-0 flex-1 text-xs text-muted-foreground">可以直接在這裡輸入。離開頁面不會中斷。</span>} />
              </div>
              {open && !showsTerminal && (
                // As a box of its own a fieldset does not pass the panel's max-height on, and the panel could not scroll.
                <fieldset disabled={!connected} className="contents">
                  {agent && panel.kind === 'agent' && panel.tab === 'about' && <AgentAbout key={agent.id} agent={agent} onTerminal={() => go({ ...panel, tab: 'terminal' }, false)} />}
                  {agent && panel.kind === 'agent' && panel.tab === 'memory' && <AgentMemory key={agent.id} agent={agent} onDirty={markDirty} />}
                  {agent && drawn && panel.kind === 'agent' && panel.tab === 'settings' && (
                    <AgentForm key={agent.id} start={draftOf(agent)} themeId={drawn.id} theme={drawn.theme} onDraft={onDraft} onSaved={() => undefined} onDeleted={() => { dirty.current = false; setPanel(null) }} />
                  )}
                  {panel.kind === 'new' && (
                    <AgentForm key="new" start={startNew} themeId={drawn?.id ?? state.activeTheme} theme={drawn?.theme ?? null} onDraft={onDraft} onCancel={close} onSaved={(id) => { setWelcome(false); setPanel({ kind: 'agent', id, tab: 'about' }) }} />
                  )}
                  {panel.kind === 'look' && theme && <LookPanel look={look} themeLook={theme.look} stillness={stillness} onChange={changeLook} onDone={keepLook} />}
                  {panel.kind === 'themes' && panel.at === 'list' && <ThemeList state={state} onNew={() => go({ kind: 'themes', at: 'new' })} onTerminal={(themeId) => go({ kind: 'designer', themeId })} />}
                  {panel.kind === 'themes' && panel.at === 'new' && <ThemeForm state={state} onDirty={markDirty} onCreated={() => setPanel({ kind: 'themes', at: 'list' })} onCancel={() => go({ kind: 'themes', at: 'list' })} />}
                </fieldset>
              )}
            </aside>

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
          </>
        )}
      </div>
    </div>
  )
}
