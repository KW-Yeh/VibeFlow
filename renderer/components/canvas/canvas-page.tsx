import { Plus } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'

import { BUILTIN_LOOP_IDS } from '../../../packages/core/src/canvas'
import { AppHeaderActions } from '@/components/app-header-actions'
import { LoopEditor } from '@/components/canvas/loop-editor'
import { LoopLane } from '@/components/canvas/loop-lane'
import { NewResearchDialog } from '@/components/canvas/new-research-dialog'
import { NightReportPanel } from '@/components/canvas/night-report'
import { NightSection } from '@/components/canvas/night-section'
import { NodeDrawer } from '@/components/canvas/node-drawer'
import { OutputDrawer } from '@/components/canvas/output-drawer'
import { OutputRegion } from '@/components/canvas/output-region'
import { PlanningRegion } from '@/components/canvas/planning-region'
import { ResearchDrawer } from '@/components/canvas/research-drawer'
import type { CanvasDrag } from '@/components/canvas/task-token'
import { Button } from '@/components/ui/button'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { canvasApi } from '@/lib/api'
import { clampZoom, edgePan, FIRST_OPEN_MIN_ZOOM, fitViewport, readViewport, waitingTasks, writeViewport, type CanvasDecisions, type Viewport } from '@/lib/canvas-view'
import { errorText, useCanvasState, useMinuteClock } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

const ZOOM_STEP = 0.1
const NO_PAN = 'button, a, input, textarea, select, label, [draggable="true"], [data-no-pan]'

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
  /** The canvas is the page on screen. */
  active: boolean
  /** The research or task whose drawer is open (`task=` in the address). */
  selected: string | null
  onSelect: Dispatch<SetStateAction<string | null>>
}) {
  const [mounted, setMounted] = useState(active)
  useEffect(() => { if (active) setMounted(true) }, [active])
  const { state, error: loadError } = useCanvasState(mounted)
  const now = useMinuteClock()
  const viewportRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const [viewport, setViewport] = useState<Viewport | null>(null)
  const [drag, setDrag] = useState<CanvasDrag | null>(null)
  const [newOpen, setNewOpen] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const panRef = useRef<{ id: number; x: number; y: number; vx: number; vy: number } | null>(null)
  const [panning, setPanning] = useState(false)
  const jumpRef = useRef(0)

  const fit = useCallback((minZoom?: number) => {
    const world = worldRef.current
    const box = viewportRef.current
    if (!world || !box || !box.clientWidth) return
    setViewport(fitViewport(world.offsetWidth, world.offsetHeight, box.clientWidth, box.clientHeight, minZoom))
  }, [])

  // The saved view comes back on reload (AC-12); the first visit starts at the planning area, large enough to read.
  useLayoutEffect(() => {
    if (!state || viewport || !active) return
    const saved = readViewport()
    if (saved) setViewport(saved)
    else fit(FIRST_OPEN_MIN_ZOOM)
  }, [state, viewport, active, fit])

  useEffect(() => {
    if (!viewport) return
    const flush = () => writeViewport(viewport)
    const timer = setTimeout(flush, 200)
    window.addEventListener('pagehide', flush)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pagehide', flush)
    }
  }, [viewport])

  /** Zoom keeping the point under (px, py) in place; the middle of the window when none is given. */
  const zoomBy = useCallback((factor: (z: number) => number, px?: number, py?: number) => {
    setViewport((v) => {
      const box = viewportRef.current
      if (!v || !box) return v
      const z = clampZoom(factor(v.z))
      const cx = px ?? box.clientWidth / 2
      const cy = py ?? box.clientHeight / 2
      return { z, x: cx - ((cx - v.x) / v.z) * z, y: cy - ((cy - v.y) / v.z) * z }
    })
  }, [])

  useEffect(() => {
    const box = viewportRef.current
    if (!box) return
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element | null)?.closest('[data-canvas-drawer], [data-canvas-editor]')) return
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) {
        const rect = box.getBoundingClientRect()
        zoomBy((z) => z * Math.exp(-event.deltaY * 0.01), event.clientX - rect.left, event.clientY - rect.top)
        return
      }
      setViewport((v) => (v ? { ...v, x: v.x - event.deltaX, y: v.y - event.deltaY } : v))
    }
    box.addEventListener('wheel', onWheel, { passive: false })
    return () => box.removeEventListener('wheel', onWheel)
  }, [zoomBy, mounted])

  const decisions = useMemo<CanvasDecisions>(() => ({
    decide: async (taskId, action, extra) => {
      const api = canvasApi()
      if (!api) throw new Error('未連線到 VibeFlow core')
      await api.decide({ taskId, action, ...extra })
    },
  }), [])

  const run = (work: () => Promise<unknown> | undefined) => {
    setError(null)
    Promise.resolve(work()).catch((err: unknown) => setError(errorText(err)))
  }

  const waiting = state ? waitingTasks(state) : []

  const jumpTo = (taskId: string) => {
    const box = viewportRef.current
    const world = worldRef.current
    const token = world?.querySelector<HTMLElement>(`[data-canvas-token="${taskId}"]`)
    if (box && world && token && viewport) {
      const t = token.getBoundingClientRect()
      const w = world.getBoundingClientRect()
      const wx = (t.left + t.width / 2 - w.left) / viewport.z
      const wy = (t.top + t.height / 2 - w.top) / viewport.z
      // The drawer covers the right side; land the task in the part still visible.
      setViewport({ ...viewport, x: box.clientWidth * 0.28 - wx * viewport.z, y: box.clientHeight / 2 - wy * viewport.z })
    }
    onSelect(taskId)
  }

  // Deleting can finish after the person opened something else, which must stay open.
  const closeDrawer = () => onSelect((now) => (now === selected ? null : now))
  const research = state?.researches.find((r) => r.id === selected) ?? null
  const task = state?.tasks.find((t) => t.id === selected) ?? null
  const template = editing ? state?.templates.find((t) => t.id === editing) ?? null : null
  const templates = state
    ? [...state.templates].sort((a, b) => {
        const ai = a.builtin ? BUILTIN_LOOP_IDS.indexOf(a.builtin) : 99
        const bi = b.builtin ? BUILTIN_LOOP_IDS.indexOf(b.builtin) : 99
        return ai - bi || a.updatedAt - b.updatedAt
      })
    : []

  return (
    <div className="@container flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border px-5">
        <ViewTabs value={view} onChange={onViewChange} />
        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-muted-foreground xl:inline">拖曳空白處平移 · Ctrl／⌘＋滾輪縮放</span>
          <Button size="sm" onClick={() => setNewOpen(true)} disabled={!state}>
            <Plus className="size-4" />交給工廠
          </Button>
          <AppHeaderActions onNewTask={onNewTask} />
        </div>
      </div>
      {state && <NightReportPanel state={state} onOpen={onSelect} run={run} />}
      {state && <NightSection state={state} selected={selected} onOpen={onSelect} run={run} />}
      <div
        ref={viewportRef}
        data-canvas-viewport
        onPointerDown={(event) => {
          const target = event.target as Element
          // React bubbles events from portals (select menus, dialogs) through here although they sit outside this box in the DOM.
          if (event.button !== 0 || !viewport || !event.currentTarget.contains(target) || target.closest(NO_PAN)) return
          panRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, vx: viewport.x, vy: viewport.y }
          event.currentTarget.setPointerCapture(event.pointerId)
          setPanning(true)
        }}
        onPointerMove={(event) => {
          const pan = panRef.current
          if (!pan || pan.id !== event.pointerId) return
          setViewport((v) => (v ? { ...v, x: pan.vx + event.clientX - pan.x, y: pan.vy + event.clientY - pan.y } : v))
        }}
        onPointerUp={() => { panRef.current = null; setPanning(false) }}
        onPointerCancel={() => { panRef.current = null; setPanning(false) }}
        onDragOver={(event) => {
          if (!drag) return
          const box = event.currentTarget.getBoundingClientRect()
          const { dx, dy } = edgePan(event.clientX - box.left, event.clientY - box.top, box.width, box.height)
          if (dx || dy) setViewport((v) => (v ? { ...v, x: v.x + dx, y: v.y + dy } : v))
        }}
        className={cn(
          'relative min-h-0 flex-1 overflow-hidden bg-[radial-gradient(color-mix(in_oklab,var(--foreground)_8%,transparent)_1px,transparent_1px)] [background-size:22px_22px]',
          panning ? 'cursor-grabbing' : 'cursor-grab'
        )}
        style={viewport ? { backgroundPosition: `${viewport.x}px ${viewport.y}px` } : undefined}
      >
        {!state ? (
          <p className="p-6 text-sm text-muted-foreground">{loadError ? `工廠讀取失敗：${loadError}` : '讀取工廠…'}</p>
        ) : (
          <div
            ref={worldRef}
            data-canvas-world
            className="absolute left-0 top-0 flex origin-top-left items-start gap-15 p-1"
            style={{ transform: viewport ? `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.z})` : undefined, visibility: viewport ? undefined : 'hidden' }}
          >
            <PlanningRegion
              state={state}
              selected={selected}
              drag={drag}
              onOpen={onSelect}
              onDragTask={setDrag}
              onUnplace={(id) => run(() => canvasApi()?.unplace(id))}
            />
            <section aria-label="執行區" data-canvas-region="loops" className="flex flex-col gap-4 rounded-xl border border-border bg-card/35 px-4.5 pb-4.5 pt-3.5">
              <div className="flex items-center gap-2">
                <span className="text-[15px] font-bold">執行區</span>
                <span className="text-xs text-muted-foreground">節點一對一依序執行；虛線是沒通過時的退回</span>
                <span className="flex-1" />
                <Button
                  size="sm"
                  variant="outline"
                  data-no-pan
                  onClick={() => run(async () => {
                    const made = await canvasApi()?.createTemplate({})
                    if (made) setEditing(made.id)
                  })}
                >
                  ＋ 新增閉環樣板
                </Button>
              </div>
              {templates.map((t) => (
                <LoopLane
                  key={t.id}
                  template={t}
                  tasks={state.tasks}
                  now={now}
                  selected={selected}
                  drag={drag}
                  onPick={onSelect}
                  onDragTask={setDrag}
                  onPlace={(taskId) => run(() => canvasApi()?.place({ taskId, templateId: t.id }))}
                  onEdit={() => setEditing(t.id)}
                  onRestore={() => run(() => canvasApi()?.restoreTemplate(t.id))}
                  onDelete={() => run(() => canvasApi()?.deleteTemplate(t.id))}
                />
              ))}
            </section>
            <OutputRegion tasks={state.tasks} selected={selected} onOpen={onSelect} />
          </div>
        )}

        {waiting.length > 0 && (
          <button
            type="button"
            data-no-pan
            data-canvas-jump
            onClick={() => {
              const next = waiting[jumpRef.current % waiting.length]
              jumpRef.current += 1
              jumpTo(next.id)
            }}
            className="absolute bottom-4 left-4 z-10 flex items-center gap-2 rounded-full border border-warning/50 bg-background/95 px-3.5 py-2 text-sm font-medium text-warning shadow-lg outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <span aria-hidden="true" className="size-2 rounded-full bg-warning motion-safe:animate-pulse" />
            {waiting.length} 張在等你 · 跳過去
          </button>
        )}

        {error && (
          <div role="alert" data-no-pan className="absolute left-1/2 top-3 z-30 flex max-w-xl -translate-x-1/2 items-center gap-3 rounded-lg border border-destructive/50 bg-background px-3 py-2 text-sm text-destructive shadow-lg">
            <span className="min-w-0 flex-1">{error}</span>
            <button type="button" onClick={() => setError(null)} className="shrink-0 rounded-sm px-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">關閉</button>
          </div>
        )}

        <div data-no-pan className={cn('absolute bottom-4 z-10 flex items-center gap-1 rounded-full border border-border bg-background/95 p-1 shadow-lg', selected && (research || task) ? 'right-[calc(min(560px,92%)+16px)]' : 'right-4')}>
          <button type="button" aria-label="縮小" onClick={() => zoomBy((z) => z - ZOOM_STEP)} className="size-7 rounded-full text-base outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">−</button>
          <span aria-live="polite" className="w-11 text-center text-xs tabular-nums">{viewport ? Math.round(viewport.z * 100) : 100}%</span>
          <button type="button" aria-label="放大" onClick={() => zoomBy((z) => z + ZOOM_STEP)} className="size-7 rounded-full text-base outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">＋</button>
          <button type="button" title="縮小到看得見全部" onClick={() => fit()} className="rounded-full px-2.5 py-1 text-xs outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">符合畫面</button>
        </div>

        {state && (
          <>
            <NodeDrawer
              task={task?.status === 'done' ? null : task}
              state={state}
              open={Boolean(task) && task?.status !== 'done' && !editing}
              decisions={decisions}
              onClose={closeDrawer}
              onOpenResearch={onSelect}
            />
            <OutputDrawer
              task={task?.status === 'done' ? task : null}
              open={task?.status === 'done' && !editing}
              onClose={closeDrawer}
              onOpenResearch={onSelect}
            />
            <ResearchDrawer
              research={research}
              state={state}
              open={Boolean(research) && !editing}
              onClose={closeDrawer}
              onOpenTask={onSelect}
            />
          </>
        )}
        {state && template && <LoopEditor template={template} state={state} onBack={() => setEditing(null)} />}
      </div>
      <AnimatePresence>
        {newOpen && <NewResearchDialog key="new-research" onClose={() => setNewOpen(false)} onCreated={onSelect} />}
      </AnimatePresence>
    </div>
  )
}
