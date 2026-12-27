import { Fragment, useLayoutEffect, useRef } from 'react'
import { animate, motion, useMotionValue, useReducedMotion, type AnimationPlaybackControls } from 'motion/react'
import { LayoutPanelLeft, SquareKanban, Workflow, type LucideIcon } from 'lucide-react'

import { MoreMenu } from '@/components/more-menu'
import { useAttention } from '@/lib/attention-context'
import { MOTION_SPRING } from '@/lib/motion'
import { useFactoryWaiting } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

export type BoardView = 'board' | 'workspace' | 'canvas' | 'github' | 'terminals' | 'habitat'

const TABS: { id: BoardView; label: string; icon: LucideIcon }[] = [
  { id: 'canvas', label: '工廠', icon: Workflow },
  { id: 'board', label: '看板', icon: SquareKanban },
  { id: 'workspace', label: '任務詳情', icon: LayoutPanelLeft },
]

/**
 * Where the underline last stood. Every page draws its own copy of these tabs
 * and a switch shows a different copy, so the copy coming into view starts its
 * underline from here — that is what makes it glide instead of jump.
 */
let lastIndicator: { left: number; width: number } | null = null

/** How many things wait for the person behind a tab; nothing at zero. */
function WaitingBadge({ count, said }: { count: number; said: string }) {
  if (count === 0) return null
  return (
    <>
      <span aria-hidden="true" className="rounded-full bg-warning/15 px-1.5 text-xs leading-4 tabular-nums text-warning">{count}</span>
      <span className="sr-only">，{said}</span>
    </>
  )
}

/** The「工廠 ｜ 看板 ｜ 任務詳情 ｜ 更多」switch heading every page; the factory stands apart from the fallbacks. */
export function ViewTabs({
  value,
  onChange,
}: {
  value: BoardView
  onChange: (next: BoardView) => void
}) {
  const reducedMotion = useReducedMotion() ?? false
  const listRef = useRef<HTMLDivElement>(null)
  const x = useMotionValue(0)
  const width = useMotionValue(0)
  const factoryWaiting = useFactoryWaiting()
  const { items } = useAttention()
  // Said on the tab because the board is no longer the page that opens.
  const boardWaiting = new Set(items.flatMap((item) => (item.taskId ? [item.taskId] : []))).size

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => {
      const tab = list.querySelector<HTMLElement>('[aria-selected="true"]')
      if (!tab) return null
      let left = 0
      for (let el: HTMLElement | null = tab; el && el !== list; el = el.offsetParent as HTMLElement | null) left += el.offsetLeft
      return { left, width: tab.offsetWidth }
    }
    // A hidden page's copy has no layout; it is placed when its page shows.
    if (list.offsetParent === null) return
    const target = measure()
    if (!target) return
    const from = lastIndicator
    lastIndicator = target
    const moves: AnimationPlaybackControls[] = []
    if (!reducedMotion && from && (from.left !== target.left || from.width !== target.width)) {
      x.jump(from.left)
      width.jump(from.width)
      moves.push(animate(x, target.left, MOTION_SPRING.indicator), animate(width, target.width, MOTION_SPRING.indicator))
    } else {
      x.jump(target.left)
      width.jump(target.width)
    }

    // Tab widths can still change (late web font); keep the line under the tab.
    let listWidth = list.offsetWidth
    const observer = new ResizeObserver(() => {
      if (list.offsetParent === null || list.offsetWidth === listWidth) return
      listWidth = list.offsetWidth
      const next = measure()
      if (!next) return
      lastIndicator = next
      x.jump(next.left)
      width.jump(next.width)
    })
    observer.observe(list)
    return () => {
      moves.forEach((move) => move.stop())
      observer.disconnect()
    }
    // A badge coming or going moves the tabs without always resizing the list.
  }, [value, reducedMotion, x, width, factoryWaiting, boardWaiting])

  return (
    <div ref={listRef} role="tablist" aria-label="檢視" className="relative flex h-full items-stretch gap-2 sm:gap-4">
      {TABS.map((view) => {
        const active = view.id === value
        const tab = (
          <button
            key={view.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(view.id)}
            className={cn(
              'flex items-center gap-1.5 px-1 text-sm font-medium outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
              active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
            )}
          >
            {/* Narrow screens keep the words and the counts; the icons would push 更多 off. */}
            <view.icon aria-hidden="true" className="size-4 shrink-0 max-sm:hidden" />
            {view.label}
            {view.id === 'canvas' && <WaitingBadge count={factoryWaiting} said={`${factoryWaiting} 件等你決定`} />}
            {view.id === 'board' && <WaitingBadge count={boardWaiting} said={`${boardWaiting} 張卡片等你`} />}
          </button>
        )
        if (view.id !== 'canvas') return tab
        return (
          <Fragment key={view.id}>
            {tab}
            <div aria-hidden="true" className="h-4 w-px shrink-0 self-center bg-border" />
          </Fragment>
        )
      })}
      <MoreMenu value={value} onChange={onChange} />
      <motion.span
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-px left-0 h-0.5 rounded-full bg-primary"
        style={{ x, width }}
      />
    </div>
  )
}
