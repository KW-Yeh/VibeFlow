import { SlidersHorizontal } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'

import { AppHeaderActions } from '@/components/app-header-actions'
import { DecisionCard } from '@/components/canvas/decision-card'
import { FlowSettings } from '@/components/canvas/flow-settings'
import { NightReportPanel } from '@/components/canvas/night-report'
import { NightSection } from '@/components/canvas/night-section'
import { TaskComposer } from '@/components/canvas/task-composer'
import { TaskDrawer } from '@/components/canvas/task-drawer'
import { DoneRow, TaskRow, type DrawerTab, type OpenItem } from '@/components/canvas/task-row'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { canvasApi } from '@/lib/api'
import { factoryLists, type CanvasDecisions, type FactoryItem } from '@/lib/canvas-view'
import type { CanvasState } from '@/lib/types'
import { errorText, useCanvasState, useConnected, useMinuteClock } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

const DONE_SHOWN = 10

function DoneSection({ items, state, selected, onOpen }: { items: FactoryItem[]; state: CanvasState; selected: string | null; onOpen: OpenItem }) {
  const [all, setAll] = useState(false)
  const [project, setProject] = useState('')
  const projects = useMemo(() => [...new Map(items.map((i) => [i.projectPath, i.projectName]))], [items])
  const matching = items.filter((i) => !project || i.projectPath === project)
  const shown = all ? matching : matching.slice(0, DONE_SHOWN)
  if (!items.length) return null
  return (
    <section aria-label="已完成" className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="flex-1 text-base font-semibold">已完成 <span className="font-normal text-muted-foreground">{matching.length}</span></h2>
        {projects.length > 1 && (
          <Select
            aria-label="已完成的專案篩選"
            value={project}
            onChange={setProject}
            className="h-8 w-44 px-2 py-1 text-sm"
            options={[{ value: '', label: '全部專案' }, ...projects.map(([value, label]) => ({ value, label }))]}
          />
        )}
      </div>
      <ul>{shown.map((item) => <DoneRow key={item.id} item={item} state={state} selected={selected === item.id} onOpen={onOpen} />)}</ul>
      {matching.length > DONE_SHOWN && (
        <Button size="sm" variant="ghost" className="self-start" onClick={() => setAll((v) => !v)}>{all ? `只看最近 ${DONE_SHOWN} 張` : `顯示全部 ${matching.length} 張`}</Button>
      )}
    </section>
  )
}

export function CanvasPage({
  view,
  onViewChange,
  onNewTask,
  active,
  selected,
  onSelect,
}: {
  view: BoardView
  onViewChange: (next: BoardView) => void
  onNewTask: () => void
  /** The factory is the page on screen. */
  active: boolean
  /** The plan or task whose drawer is open (`task=` in the address). */
  selected: string | null
  onSelect: Dispatch<SetStateAction<string | null>>
}) {
  const [mounted, setMounted] = useState(active)
  useEffect(() => { if (active) setMounted(true) }, [active])
  const { state, error: loadError } = useCanvasState(mounted)
  const connected = useConnected()
  const now = useMinuteClock()
  const [asked, setAsked] = useState<{ id: string; tab: DrawerTab } | null>(null)
  const [settings, setSettings] = useState<'never' | 'open' | 'closed'>('never')
  const [error, setError] = useState<string | null>(null)

  const run = useCallback((work: () => Promise<unknown> | undefined) => {
    setError(null)
    Promise.resolve(work()).catch((err: unknown) => setError(errorText(err)))
  }, [])

  const decisions = useMemo<CanvasDecisions>(() => {
    const api = () => {
      const bridge = canvasApi()
      if (!bridge) throw new Error('未連線到 VibeFlow core')
      return bridge
    }
    return {
      decide: async (taskId, action, extra) => { await api().decide({ taskId, action, ...extra }) },
      remove: async (taskId) => {
        await api().unplace(taskId)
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

  const lists = useMemo(() => (state ? factoryLists(state) : null), [state])
  const inSettings = settings === 'open'

  return (
    <div className="@container relative flex h-full min-h-0 flex-col">
      <div data-canvas-header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border px-3 max-md:py-1 sm:px-5">
        <div className="h-10 shrink-0 whitespace-nowrap md:h-12"><ViewTabs value={view} onChange={onViewChange} /></div>
        <div className="flex min-w-0 items-center gap-2">
          <Button size="sm" variant="outline" aria-expanded={inSettings} aria-label="流程設定" title="流程設定" disabled={!state} onClick={() => setSettings(inSettings ? 'closed' : 'open')}>
            <SlidersHorizontal className="size-4" /><span className="hidden md:inline">流程設定</span>
          </Button>
          <AppHeaderActions onNewTask={onNewTask} />
        </div>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {!state || !lists ? (
          <p className="p-6 text-sm text-muted-foreground">{loadError ? `工廠讀取失敗：${loadError}` : '讀取工廠…'}</p>
        ) : (
          <>
            <main data-canvas-page className={cn('h-full overflow-y-auto', inSettings && 'hidden')}>
              <div className="mx-auto flex max-w-[1160px] flex-col gap-8 px-4 py-6 sm:px-6">
                {!connected && <p role="status" className="rounded-md border border-warning/50 px-3 py-2 text-sm text-warning">已和 VibeFlow 斷線。畫面停在最後收到的狀態，恢復連線前不能操作。</p>}
                <fieldset disabled={!connected} className="min-w-0">
                  <TaskComposer state={state} examples={!state.tasks.length && !state.researches.length} />
                </fieldset>
                {error && (
                  <div role="alert" className="flex items-center gap-3 rounded-md border border-destructive/50 px-3 py-2 text-sm text-destructive">
                    <span className="min-w-0 flex-1 break-words">{error}</span>
                    <Button size="sm" variant="ghost" onClick={() => setError(null)}>關閉</Button>
                  </div>
                )}
                <NightReportPanel state={state} onOpen={open} run={run} connected={connected} />
                {lists.waiting.length > 0 && (
                  <section aria-label="等你決定" className="flex flex-col gap-3">
                    <h2 className="text-base font-semibold">等你決定 <span className="text-warning">{lists.waiting.length}</span></h2>
                    <ul className="flex flex-col gap-3">
                      {lists.waiting.map((item) => <DecisionCard key={item.id} item={item} state={state} decisions={decisions} onOpen={open} connected={connected} />)}
                    </ul>
                  </section>
                )}
                <NightSection state={state} selected={selected} onOpen={open} run={run} connected={connected} />
                {lists.running.length > 0 && (
                  <section aria-label="進行中" className="flex flex-col gap-2">
                    <h2 className="text-base font-semibold">進行中 <span className="font-normal text-muted-foreground">{lists.running.length}</span></h2>
                    <ul>
                      {lists.running.map((item) => <TaskRow key={item.id} item={item} state={state} now={now} selected={selected === item.id} onOpen={open} run={run} connected={connected} />)}
                    </ul>
                  </section>
                )}
                <DoneSection items={lists.done} state={state} selected={selected} onOpen={open} />
              </div>
            </main>
            {settings !== 'never' && (
              <div className={cn('h-full', !inSettings && 'hidden')}>
                <FlowSettings state={state} connected={connected} onBack={() => setSettings('closed')} />
              </div>
            )}
            <TaskDrawer
              state={state}
              selected={selected}
              tab={asked && asked.id === selected ? asked.tab : 'info'}
              visible={active && !inSettings}
              decisions={decisions}
              onOpen={open}
              onClose={close}
              connected={connected}
            />
          </>
        )}
      </div>
    </div>
  )
}
