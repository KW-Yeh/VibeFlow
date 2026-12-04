import { useState, type ReactNode } from 'react'
import { Split, X } from 'lucide-react'
import { DragGrip, QuadrantGrid } from '@/components/quadrant-grid'
import { TerminalSlot, useTerminalHost } from '@/components/terminal-host'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { IconButton } from '@/components/ui/icon-button'
import type { Task } from '@/lib/types'
import { WORKSPACE_LIMIT } from '@/lib/terminal-layout'
import { cn } from '@/lib/utils'

/** A card's terminal and its forks, in the card's quadrant layout. */
export function WorkspaceTerminals({
  task,
  notice,
  main,
  dragKey,
  onDragKeyChange,
}: {
  task: Task
  notice: string | null
  /** Where the card's own terminal shows; the panel renders the terminal itself. */
  main: ReactNode
  dragKey: string | null
  onDragKeyChange: (key: string | null) => void
}) {
  const host = useTerminalHost()
  const [closingKey, setClosingKey] = useState<string | null>(null)
  const cells = host.workspaceCells(task.id)
  const forks = host.terminals.filter((t) => t.taskId === task.id && t.forkSessionId)
  const shown = new Set(cells.map((c) => c.sessionKey))
  const offWorkspace = forks.filter((t) => !shown.has(t.sessionKey)).length
  const split = cells.length > 1
  const closing = forks.find((t) => t.sessionKey === closingKey)
  const offLabel = offWorkspace === 1 ? '1 個分岔' : `${offWorkspace} 個分岔`
  const message = notice ?? (!offWorkspace ? null : cells.length >= WORKSPACE_LIMIT
    ? `已達 ${WORKSPACE_LIMIT} 個，${offLabel}只在終端機頁`
    : `${offLabel}只在終端機頁`)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {message && (
        <div role="status" className="shrink-0 border-b border-border px-3 py-1 text-xs text-muted-foreground">
          {message}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <QuadrantGrid
          cells={cells}
          order={[task.id, ...forks.map((t) => t.sessionKey)]}
          className={cn('p-3', split ? 'gap-3' : 'gap-0')}
          onChange={(next) => host.saveLayout(task.id, next)}
          dragKey={dragKey}
          onDragKeyChange={onDragKeyChange}
          renderPane={(sessionKey, handle) => {
            if (sessionKey === task.id) {
              return main
            }
            const fork = forks.find((t) => t.sessionKey === sessionKey)!
            return (
              <section
                aria-label={`分岔對話：${fork.title}`}
                className="flex h-full min-w-0 flex-col overflow-hidden rounded-md border border-border bg-card"
              >
                <div className="flex shrink-0 items-center gap-2 h-10 border-b border-border px-3">
                  <DragGrip handle={handle} label={`移動分岔對話：${fork.title}`} />
                  <Split className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium" title={fork.title}>{fork.title}</span>
                  <IconButton
                    aria-label={`關閉分岔對話：${fork.title}`}
                    title="關閉並結束這個分岔"
                    onClick={() => setClosingKey(fork.sessionKey)}
                    className="size-7 shrink-0"
                  >
                    <X className="size-4" />
                  </IconButton>
                </div>
                <TerminalSlot sessionKey={fork.sessionKey} surface={`workspace:${task.id}`} />
              </section>
            )
          }}
        />
      </div>
      {closing && <CloseForkDialog title={closing.title} onCancel={() => setClosingKey(null)} onConfirm={() => {
        host.closeTerminal(closing.sessionKey)
        setClosingKey(null)
      }} />}
    </div>
  )
}

function CloseForkDialog({ title, onCancel, onConfirm }: { title: string; onCancel: () => void; onConfirm: () => void }) {
  return (
    <DialogShell title="關閉分岔對話" onClose={onCancel} contentClassName="max-w-md rounded-lg p-5">
      <div className="space-y-4">
        <h2 className="text-lg font-semibold">關閉「{title}」？</h2>
        <p className="text-sm text-muted-foreground">
          關閉會結束這個分岔的 session，主線對話不受影響。
        </p>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>取消</Button>
          <Button variant="destructive" size="sm" onClick={onConfirm}>確認關閉</Button>
        </div>
      </div>
    </DialogShell>
  )
}

/** A card's terminals in one pane of the multi-card workspace: its own terminal, and its forks as tabs. */
export function PaneTerminals({ task, notice, main }: { task: Task; notice: string | null; main: ReactNode }) {
  const host = useTerminalHost()
  const forks = host.terminals.filter((t) => t.taskId === task.id && t.forkSessionId)
  const [shownKey, setShownKey] = useState<string>(task.id)
  const [closingKey, setClosingKey] = useState<string | null>(null)
  const fork = forks.find((t) => t.sessionKey === shownKey)
  const shown = fork ? fork.sessionKey : task.id
  const closing = forks.find((t) => t.sessionKey === closingKey)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {notice && (
        <div role="status" className="shrink-0 border-b border-border px-3 py-1 text-xs text-muted-foreground">
          {notice}
        </div>
      )}
      {forks.length > 0 && (
        <div role="tablist" aria-label="終端機" className="flex h-8 shrink-0 items-center gap-1 overflow-x-auto border-b border-border px-2">
          {[{ key: task.id, label: '主線' }, ...forks.map((t, i) => ({ key: t.sessionKey, label: `分岔 ${i + 1}`, title: t.title }))].map((tab) => (
            <div
              key={tab.key}
              className={cn(
                'flex h-6 shrink-0 items-center rounded-sm transition-colors motion-reduce:transition-none',
                shown === tab.key ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <button
                type="button"
                role="tab"
                aria-selected={shown === tab.key}
                title={'title' in tab ? tab.title : undefined}
                onClick={() => setShownKey(tab.key)}
                className="flex h-full items-center gap-1 rounded-sm px-2 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                {tab.key !== task.id && <Split className="size-3" />}
                {tab.label}
              </button>
              {'title' in tab && (
                <IconButton
                  aria-label={`關閉分岔對話：${tab.title}`}
                  title="關閉並結束這個分岔"
                  onClick={() => setClosingKey(tab.key)}
                  className="-ml-1 mr-0.5 size-5 shrink-0 p-0"
                >
                  <X className="size-3" />
                </IconButton>
              )}
            </div>
          ))}
        </div>
      )}
      {fork ? <TerminalSlot key={fork.sessionKey} sessionKey={fork.sessionKey} surface={`workspace:${task.id}`} /> : main}
      {closing && <CloseForkDialog title={closing.title} onCancel={() => setClosingKey(null)} onConfirm={() => {
        host.closeTerminal(closing.sessionKey)
        setClosingKey(null)
      }} />}
    </div>
  )
}
