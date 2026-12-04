import { createContext, useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { StandaloneTerminal } from '@/components/standalone-terminal'
import type { LayoutCell, StandaloneTerminalEntry, TerminalLayouts } from '@/lib/types'
import { reconcilePage, reconcileWorkspace } from '@/lib/terminal-layout'

/** 'terminals' for the 終端機 page, `workspace:<taskId>` for a card's workspace. */
export type TerminalSurface = 'terminals' | `workspace:${string}`

interface TerminalHostValue {
  terminals: StandaloneTerminalEntry[]
  activeSurfaces: ReadonlySet<TerminalSurface>
  containerFor: (sessionKey: string) => HTMLDivElement
  pageCells: LayoutCell[]
  workspaceCells: (taskId: string) => LayoutCell[]
  saveLayout: (scope: string, cells: LayoutCell[]) => void
  closeTerminal: (sessionKey: string) => void
  directoryOf: (terminal: StandaloneTerminalEntry) => string
  focusRequest: { sessionKey: string; nonce: number } | null
}

const TerminalHostContext = createContext<TerminalHostValue | null>(null)

export function useTerminalHost(): TerminalHostValue {
  const value = useContext(TerminalHostContext)
  if (!value) throw new Error('useTerminalHost outside TerminalHostProvider')
  return value
}

/**
 * Every standalone terminal is rendered once, into a container of its own that
 * the visible slot adopts. A fork shown both in its card's workspace and on the
 * 終端機 page therefore attaches to its session once and keeps its screen and
 * unsent input when the person switches pages.
 */
export function TerminalHostProvider({
  terminals,
  layouts,
  activeSurfaces,
  taskWorktreePaths,
  focusRequest,
  onStarted,
  onSaveLayout,
  onClose,
  children,
}: {
  terminals: (StandaloneTerminalEntry & { pending?: true })[]
  layouts: TerminalLayouts
  /** Surfaces on screen: one, or every running card's in the multi-card workspace. */
  activeSurfaces: ReadonlySet<TerminalSurface>
  taskWorktreePaths: Record<string, string>
  focusRequest: { sessionKey: string; nonce: number } | null
  onStarted: (sessionKey: string) => void
  onSaveLayout: (scope: string, cells: LayoutCell[]) => void
  onClose: (sessionKey: string) => void
  children: ReactNode
}) {
  const containers = useRef(new Map<string, HTMLDivElement>())

  const containerFor = (sessionKey: string): HTMLDivElement => {
    let container = containers.current.get(sessionKey)
    if (!container) {
      container = document.createElement('div')
      container.dataset.terminalContainer = sessionKey
      container.className = 'flex min-h-0 min-w-0 flex-1 flex-col bg-card'
      containers.current.set(sessionKey, container)
    }
    return container
  }

  const keys = terminals.map((t) => t.sessionKey).join('\n')
  useLayoutEffect(() => {
    const live = new Set(keys.split('\n'))
    for (const [key, container] of containers.current) {
      if (live.has(key)) continue
      container.remove()
      containers.current.delete(key)
    }
  }, [keys])

  const directoryOf = (terminal: StandaloneTerminalEntry) => terminal.taskId
    ? taskWorktreePaths[terminal.taskId] ?? terminal.projectPath ?? '~'
    : terminal.projectPath ?? '~'

  const value = useMemo<TerminalHostValue>(() => ({
    terminals,
    activeSurfaces,
    containerFor,
    pageCells: reconcilePage(layouts.page, terminals.map((t) => t.sessionKey)),
    workspaceCells: (taskId) => reconcileWorkspace(
      layouts.workspace[taskId],
      taskId,
      terminals.filter((t) => t.taskId === taskId && t.forkSessionId).map((t) => t.sessionKey)
    ),
    saveLayout: onSaveLayout,
    closeTerminal: onClose,
    directoryOf,
    focusRequest,
  }), [terminals, activeSurfaces, layouts, onSaveLayout, onClose, taskWorktreePaths, focusRequest])

  return (
    <TerminalHostContext.Provider value={value}>
      {children}
      {terminals.map((terminal) => createPortal(
        <StandaloneTerminal
          sessionKey={terminal.sessionKey}
          title={terminal.title}
          onStarted={() => onStarted(terminal.sessionKey)}
          projectPath={terminal.projectPath}
          displayPath={directoryOf(terminal)}
          taskId={terminal.taskId}
        />,
        containerFor(terminal.sessionKey),
        terminal.sessionKey
      ))}
    </TerminalHostContext.Provider>
  )
}

/** Where a terminal shows on one surface. Only the slot on the visible surface holds it. */
export function TerminalSlot({ sessionKey, surface }: { sessionKey: string; surface: TerminalSurface }) {
  const host = useTerminalHost()
  const ref = useRef<HTMLDivElement>(null)
  const active = host.activeSurfaces.has(surface)

  useLayoutEffect(() => {
    const slot = ref.current
    if (!active || !slot) return
    const container = host.containerFor(sessionKey)
    if (container.parentElement !== slot) slot.appendChild(container)
  })

  useLayoutEffect(() => {
    const request = host.focusRequest
    if (!active || !request || request.sessionKey !== sessionKey) return
    host.containerFor(sessionKey).querySelector<HTMLTextAreaElement>('textarea')?.focus()
  }, [active, host, sessionKey])

  return (
    <div
      ref={ref}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col [&:has(>[data-terminal-container])>[data-terminal-placeholder]]:hidden"
    >
      <div data-terminal-placeholder="" className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        在另一頁顯示中
      </div>
    </div>
  )
}
