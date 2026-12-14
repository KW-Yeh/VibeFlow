import { createContext, useContext, useLayoutEffect, useRef } from 'react'
import { animate, motion, useMotionValue, useReducedMotion, type AnimationPlaybackControls } from 'motion/react'
import { Bot, Inbox, LayoutPanelLeft, SquareKanban, Terminal, type LucideIcon } from 'lucide-react'

import { MOTION_SPRING } from '@/lib/motion'
import { cn } from '@/lib/utils'

export type BoardView = 'board' | 'workspace' | 'github' | 'terminals' | 'agents'

// Same icons as the side menu, so a page reads the same in both places.
const VIEWS: { id: BoardView; label: string; icon: LucideIcon; badge?: string }[] = [
  { id: 'board', label: '看板', icon: SquareKanban },
  { id: 'workspace', label: '任務詳情', icon: LayoutPanelLeft },
  { id: 'github', label: '收件匣', icon: Inbox },
  { id: 'terminals', label: '終端機', icon: Terminal },
  { id: 'agents', label: 'Agent', icon: Bot, badge: '實驗' },
]

/** Whether the experimental Agent page is on (`settings.agentCrew.enabled !== false`). */
export const AgentPageEnabledContext = createContext(true)

/** How many pipeline cards wait on the person: shown on the Agent tab (agent-pipeline). */
export const AgentWaitingContext = createContext(0)

/**
 * Where the underline last stood. Every page draws its own copy of these tabs
 * and a switch shows a different copy, so the copy coming into view starts its
 * underline from here — that is what makes it glide instead of jump.
 */
let lastIndicator: { left: number; width: number } | null = null

/** The「看板 ｜ 任務詳情 ｜ 收件匣 ｜ 終端機」switch heading every page. */
export function ViewTabs({
  value,
  onChange,
}: {
  value: BoardView
  onChange: (next: BoardView) => void
}) {
  const reducedMotion = useReducedMotion() ?? false
  const agentPage = useContext(AgentPageEnabledContext)
  const agentWaiting = useContext(AgentWaitingContext)
  const views = agentPage ? VIEWS : VIEWS.filter((v) => v.id !== 'agents')
  const listRef = useRef<HTMLDivElement>(null)
  const x = useMotionValue(0)
  const width = useMotionValue(0)

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => {
      const tab = list.querySelector<HTMLElement>('[aria-selected="true"]')
      return tab ? { left: tab.offsetLeft, width: tab.offsetWidth } : null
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
  }, [value, reducedMotion, x, width, agentPage])

  return (
    <div ref={listRef} role="tablist" aria-label="檢視" className="relative flex h-full items-stretch gap-4">
      {views.map((view) => {
        const active = view.id === value
        return (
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
            <view.icon aria-hidden="true" className="size-4 shrink-0" />
            {view.label}
            {view.id === 'agents' && agentWaiting > 0 && (
              <span aria-label={`${agentWaiting} 張流程卡等你`} className="min-w-4 rounded-full bg-warning px-1 py-px text-center text-[10px] font-semibold leading-none text-background">{agentWaiting}</span>
            )}
            {view.badge && (
              <span className="rounded-xs bg-primary/15 px-1 py-px text-[10px] font-medium leading-none text-primary">{view.badge}</span>
            )}
          </button>
        )
      })}
      <motion.span
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-px left-0 h-0.5 rounded-full bg-primary"
        style={{ x, width }}
      />
    </div>
  )
}
