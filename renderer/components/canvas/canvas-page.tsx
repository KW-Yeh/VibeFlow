import { Search, SlidersHorizontal, X } from 'lucide-react'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type KeyboardEvent, type SetStateAction } from 'react'

import { shiftOpen } from '../../../packages/core/src/canvas-night'
import { AppHeaderActions } from '@/components/app-header-actions'
import { DecisionCard } from '@/components/canvas/decision-card'
import { FactoryGuide } from '@/components/canvas/factory-guide'
import { FlowSettings } from '@/components/canvas/flow-settings'
import { NightReportPanel } from '@/components/canvas/night-report'
import { NightSection } from '@/components/canvas/night-section'
import { COMPOSER_ID, TaskComposer } from '@/components/canvas/task-composer'
import { TaskDrawer } from '@/components/canvas/task-drawer'
import { DoneRow, TaskRow, type DrawerTab, type OpenItem } from '@/components/canvas/task-row'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { IconButton } from '@/components/ui/icon-button'
import { Select } from '@/components/ui/select'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { canvasApi } from '@/lib/api'
import { factoryLists, findItem, itemMatches, taskItem, type CanvasDecisions, type FactoryItem } from '@/lib/canvas-view'
import { useFactoryFocus } from '@/lib/factory-draft'
import type { CanvasState } from '@/lib/types'
import { errorText, useCanvasState, useConnected, useMinuteClock } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

const DONE_SHOWN = 10
const SEARCH_ID = 'factory-search'

function Heading({ children, count, urgent }: { children: string; count: number; urgent?: boolean }) {
  return <h2 className="text-base font-semibold">{children} <span className={cn('tabular-nums', urgent ? 'text-warning' : 'font-normal text-muted-foreground')}>{count}</span></h2>
}

/**
 * 等你決定. Settling one moves the focus to the next, so the list can be worked
 * through from the keyboard. It stays when nothing waits: the place it leaves is
 * where the focus goes after the last one, and where the count is announced.
 */
function WaitingSection({ items, shown, children }: { items: FactoryItem[]; shown: number; children: (item: FactoryItem) => React.ReactNode }) {
  const list = useRef<HTMLUListElement>(null)
  const place = useRef<HTMLDivElement>(null)
  const held = useRef<{ id: string; at: number } | null>(null)
  const ids = items.map((i) => i.id).join(' ')
  useLayoutEffect(() => {
    const was = held.current
    if (!was || items.some((i) => i.id === was.id)) return
    held.current = null
    // Only when the focus went with the card: anywhere else it is the person's.
    if (document.activeElement && document.activeElement !== document.body) return
    const left = [...(list.current?.children ?? [])]
    const next = [...left.slice(was.at), ...left.slice(0, was.at).reverse()].find((li) => (li as HTMLElement).offsetParent !== null)
    const to = next?.querySelector<HTMLElement>('[data-canvas-open]') ?? place.current
    to?.focus({ preventScroll: true })
  }, [ids])
  return (
    <>
    <div ref={place} tabIndex={-1} role="status" className="sr-only">{items.length ? `${items.length} 件事等你決定` : '沒有事等你決定'}</div>
    <section aria-label="等你決定" className={cn('flex flex-col gap-3', shown === 0 && 'hidden')}>
      <Heading count={shown} urgent>等你決定</Heading>
      <ul
        ref={list}
        className={cn('grid items-start gap-3', shown > 1 && '@min-[960px]/list:grid-cols-2')}
        onFocus={(event) => {
          const at = [...event.currentTarget.children].findIndex((li) => li.contains(event.target))
          if (items[at]) held.current = { id: items[at].id, at }
        }}
        onBlur={(event) => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) held.current = null }}
      >
        {items.map(children)}
      </ul>
    </section>
    </>
  )
}

function DoneSection({ items, state, selected, onOpen }: { items: FactoryItem[]; state: CanvasState; selected: string | null; onOpen: OpenItem }) {
  const [all, setAll] = useState(false)
  const shown = all ? items : items.slice(0, DONE_SHOWN)
  return (
    <section aria-label="已完成" className="flex flex-col gap-2">
      <Heading count={items.length}>已完成</Heading>
      <ul>{shown.map((item) => <DoneRow key={item.id} item={item} state={state} selected={selected === item.id} onOpen={onOpen} />)}</ul>
      {items.length > DONE_SHOWN && (
        <Button size="sm" variant="ghost" className="self-start text-sm" onClick={() => setAll((v) => !v)}>{all ? `只看最近 ${DONE_SHOWN} 張` : `顯示全部 ${items.length} 張`}</Button>
      )}
    </section>
  )
}

function Skeleton() {
  return (
    <div role="status" aria-label="讀取工廠" className="mx-auto flex max-w-[1160px] flex-col gap-8 px-4 py-6 sm:px-6">
      <div className="h-36 animate-pulse rounded-xl bg-card motion-reduce:animate-none" />
      {[0, 1, 2].map((i) => <div key={i} className="h-14 animate-pulse rounded-md bg-card/70 motion-reduce:animate-none" />)}
    </div>
  )
}

/** Up and down go from one item to the next, whichever list it is in. */
function stepThrough(event: KeyboardEvent<HTMLElement>): void {
  const by = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  const here = (event.target as HTMLElement).closest<HTMLElement>('[data-canvas-open]')
  if (!by || !here || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-canvas-open]')]
  const next = all[all.indexOf(here) + by]
  if (!next) return
  event.preventDefault()
  next.focus()
}

export function CanvasPage({
  view,
  onViewChange,
  onNewTask,
  onOpenShell,
  active,
  selected,
  onSelect,
}: {
  view: BoardView
  onViewChange: (next: BoardView) => void
  onNewTask: () => void
  /** A shell of the person's own in this folder, on the 終端機 page. */
  onOpenShell: (folder: string) => void
  /** The factory is the page on screen. */
  active: boolean
  /** The plan or task whose drawer is open (`task=` in the address). */
  selected: string | null
  onSelect: Dispatch<SetStateAction<string | null>>
}) {
  const { state, error: loadError } = useCanvasState()
  const connected = useConnected()
  const now = useMinuteClock()
  const [asked, setAsked] = useState<{ id: string; tab: DrawerTab } | null>(null)
  const [settings, setSettings] = useState<'never' | 'open' | 'closed'>('never')
  /** Counts the times the list of cloud environments was asked for. */
  const [toCloud, setToCloud] = useState(0)
  const [query, setQuery] = useState('')
  const [project, setProject] = useState('')
  const [error, setError] = useState<string | null>(null)

  const run = useCallback(async (work: () => Promise<unknown> | undefined) => {
    setError(null)
    try {
      await work()
    } catch (err) {
      setError(errorText(err))
    }
  }, [])

  const decisions = useMemo<CanvasDecisions>(() => {
    const api = () => {
      const bridge = canvasApi()
      if (!bridge) throw new Error('未連線到 VibeFlow core')
      return bridge
    }
    return {
      decide: async (taskId, action, extra) => { await api().decide({ taskId, action, ...extra }) },
      decidePlan: async (researchId, action, extra) => { await api().decideResearch({ researchId, action, ...extra }) },
      remove: async (taskId) => {
        await api().stop(taskId)
        await api().deleteTask(taskId)
      },
    }
  }, [])

  const open = useCallback<OpenItem>((id, tab = 'info') => {
    setAsked({ id, tab })
    onSelect(id)
  }, [onSelect])
  // Deleting can finish after the person opened something else, which must stay open.
  const close = useCallback(() => {
    if (!selected) return
    onSelect((current) => (current === selected ? null : current))
    requestAnimationFrame(() => {
      if (document.activeElement && document.activeElement !== document.body && !document.activeElement.closest('[data-canvas-drawer]')) return
      document.querySelector<HTMLElement>(`[data-canvas-open="${CSS.escape(selected)}"]`)?.focus()
    })
  }, [onSelect, selected])

  const inSettings = settings === 'open'
  const manageCloud = () => {
    setSettings('open')
    setToCloud((n) => n + 1)
  }
  const lists = useMemo(() => (state ? factoryLists(state) : null), [state])
  // Tonight's list is a section of its own, partly made of tasks the others show too.
  const everything = useMemo(() => (lists && state
    ? [...new Map([...lists.waiting, ...lists.running, ...lists.done, ...state.tasks.filter((t) => t.night).map(taskItem)].map((i) => [i.id, i])).values()]
    : []), [lists, state])
  const projects = useMemo(() => [...new Map(everything.map((i) => [i.projectPath, i.projectName]))].sort((a, b) => a[1].localeCompare(b[1])), [everything])
  // One that was filtered by can leave with its last task.
  const chosen = projects.some(([path]) => path === project) ? project : ''
  const shows = useCallback((item: FactoryItem) => Boolean(state) && (!chosen || item.projectPath === chosen) && itemMatches(item, query, state!.templates), [state, chosen, query])
  const filtering = Boolean(query.trim() || chosen)
  const found = filtering ? everything.filter(shows).length : everything.length
  const tab = asked && asked.id === selected ? asked.tab : 'info'
  const drawerOpen = active && !inSettings && Boolean(state && selected && findItem(state, selected))

  // 新增任務, `n`, `/` and what is handed over from another page end here.
  const focus = useFactoryFocus()
  const answered = useRef(0)
  const ready = Boolean(state)
  useLayoutEffect(() => {
    if (!focus || !ready || !active || answered.current === focus.nonce) return
    if (inSettings) return setSettings('closed')
    answered.current = focus.nonce
    const field = (focus.target === 'search' ? document.getElementById(SEARCH_ID) : null) ?? document.getElementById(COMPOSER_ID)
    if (!field) return
    const { left, right } = field.getBoundingClientRect()
    const drawer = document.querySelector('[data-canvas-drawer]')?.getBoundingClientRect()
    if (drawer?.width && drawer.left < right && drawer.right > left) onSelect(null)
    field.scrollIntoView({ block: 'nearest' })
    field.focus()
    if (field instanceof HTMLTextAreaElement) field.setSelectionRange(field.value.length, field.value.length)
    else if (field instanceof HTMLInputElement) field.select()
  }, [focus, ready, active, inSettings, onSelect])

  return (
    <div className="@container/page relative flex h-full min-h-0 flex-col">
      <div data-canvas-header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border px-3 max-md:py-1 sm:px-5">
        <div className="h-10 shrink-0 whitespace-nowrap md:h-12"><ViewTabs value={view} onChange={onViewChange} /></div>
        <div className="flex min-w-0 items-center gap-2">
          <Button size="sm" variant="outline" className="text-sm" aria-expanded={inSettings} aria-label="流程設定" title="流程設定" disabled={!state} onClick={() => setSettings(inSettings ? 'closed' : 'open')}>
            <SlidersHorizontal className="size-4" /><span className="hidden md:inline">流程設定</span>
          </Button>
          <AppHeaderActions onNewTask={onNewTask} />
        </div>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {!state || !lists ? (
          loadError ? <p role="alert" className="p-6 text-sm text-destructive">工廠讀取失敗：{loadError}</p> : <Skeleton />
        ) : (
          <>
            <main
              data-canvas-page
              onKeyDown={stepThrough}
              className={cn(
                'h-full overflow-y-auto',
                inSettings && 'hidden',
                // Wide enough, the drawer stands beside the list instead of over it.
                drawerOpen && (tab === 'terminal' ? '@min-[1180px]/page:mr-[min(960px,60%)]' : '@min-[1180px]/page:mr-[600px]')
              )}
            >
              <div className="@container/list mx-auto max-w-[1160px]">
                <div className="flex flex-col gap-8 px-4 py-6 sm:px-6">
                  {!connected && <p role="status" className="rounded-md border border-warning/50 px-3 py-2 text-sm text-warning">已和 VibeFlow 斷線。畫面停在最後收到的狀態，恢復連線前不能操作。</p>}
                  <fieldset disabled={!connected} className="min-w-0">
                    <TaskComposer state={state} onOpen={open} onManageCloud={manageCloud} />
                  </fieldset>
                  {error && (
                    <div role="alert" className="flex items-center gap-3 rounded-md border border-destructive/50 px-3 py-2 text-sm text-destructive">
                      <span className="min-w-0 flex-1 break-words">{error}</span>
                      <Button size="sm" variant="ghost" className="text-sm" onClick={() => setError(null)}>關閉</Button>
                    </div>
                  )}
                  {everything.length === 0 ? <FactoryGuide /> : (
                    <div role="search" className="-mb-2 flex flex-wrap items-center gap-2">
                      <span className="relative min-w-0 flex-[0_1_300px]">
                        <Search aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                        <input
                          id={SEARCH_ID}
                          type="text"
                          aria-label="搜尋工廠"
                          aria-keyshortcuts="/"
                          placeholder="搜尋標題、分支、PR"
                          value={query}
                          onChange={(event) => setQuery(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
                            event.preventDefault()
                            if (query) setQuery('')
                            else event.currentTarget.blur()
                          }}
                          className={cn(fieldClass, 'h-8 pl-8 pr-8 text-sm')}
                        />
                        {query && <IconButton aria-label="清除搜尋" className="absolute right-1 top-1/2 -translate-y-1/2 p-1" onClick={() => setQuery('')}><X className="size-3.5" /></IconButton>}
                      </span>
                      {projects.length > 1 && (
                        <Select
                          aria-label="專案篩選"
                          value={chosen}
                          onChange={setProject}
                          className="h-8 w-40 px-2 py-1 text-sm"
                          options={[{ value: '', label: '全部專案' }, ...projects.map(([value, label]) => ({ value, label }))]}
                        />
                      )}
                      {filtering && <span role="status" className="text-xs text-muted-foreground">找到 {found} 張</span>}
                    </div>
                  )}
                  {filtering && found === 0 && (
                    <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
                      <span>沒有符合條件的任務。</span>
                      <Button size="sm" variant="outline" className="text-sm" onClick={() => { setQuery(''); setProject('') }}>清除條件</Button>
                    </div>
                  )}
                  <NightReportPanel state={state} onOpen={open} run={run} connected={connected} />
                  <WaitingSection items={lists.waiting} shown={lists.waiting.filter(shows).length}>
                    {(item) => <DecisionCard key={item.id} item={item} state={state} now={now} hidden={!shows(item)} decisions={decisions} onOpen={open} connected={connected} />}
                  </WaitingSection>
                  {(!filtering || shiftOpen(state) || state.tasks.some((t) => t.night && shows(taskItem(t)))) && <NightSection
                    state={state}
                    selected={selected}
                    shows={(task) => shows(taskItem(task))}
                    onOpen={open}
                    run={run}
                    connected={connected}
                  />}
                  {lists.running.some(shows) && (
                    <section aria-label="進行中" className="flex flex-col gap-2">
                      <Heading count={lists.running.filter(shows).length}>進行中</Heading>
                      <ul>
                        {lists.running.filter(shows).map((item) => <TaskRow key={item.id} item={item} state={state} now={now} selected={selected === item.id} onOpen={open} run={run} connected={connected} />)}
                      </ul>
                    </section>
                  )}
                  {lists.done.some(shows) && <DoneSection items={lists.done.filter(shows)} state={state} selected={selected} onOpen={open} />}
                </div>
              </div>
            </main>
            {settings !== 'never' && (
              <div className={cn('h-full', !inSettings && 'hidden')}>
                <FlowSettings state={state} connected={connected} toCloud={toCloud} onBack={() => setSettings('closed')} />
              </div>
            )}
            <TaskDrawer
              state={state}
              now={now}
              selected={selected}
              tab={tab}
              visible={active && !inSettings}
              decisions={decisions}
              onOpen={open}
              onOpenShell={onOpenShell}
              onClose={close}
              connected={connected}
            />
          </>
        )}
      </div>
    </div>
  )
}
