import { ChevronDown, ChevronRight } from 'lucide-react'
import { useMemo, useState } from 'react'

import { finishedAt } from '@/components/canvas/output-drawer'
import { PRODUCTS_SHOWN, groupProducts, readCollapsedProjects, tasteScoringLabel, writeCollapsedProjects } from '@/lib/canvas-products'
import { loopLabel } from '@/lib/canvas-view'
import type { CanvasTask } from '@/lib/types'
import { cn } from '@/lib/utils'

/** 成品區: every finished task, by project folder. */
export function OutputRegion({
  tasks,
  selected,
  onOpen,
}: {
  tasks: readonly CanvasTask[]
  selected: string | null
  onOpen: (taskId: string) => void
}) {
  const groups = useMemo(() => groupProducts(tasks), [tasks])
  const [collapsed, setCollapsed] = useState<Set<string>>(() => readCollapsedProjects())
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const total = groups.reduce((n, g) => n + g.tasks.length, 0)

  const toggle = (set: Set<string>, key: string) => {
    const next = new Set(set)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    return next
  }

  return (
    <section aria-label="成品區" data-canvas-region="outputs" className="flex w-96 shrink-0 flex-col gap-2.5 self-start rounded-xl border border-border bg-card/55 p-3.5">
      <div className="flex items-center gap-2">
        <span className="text-[15px] font-bold">成品區</span>
        <span className="text-muted-foreground">{total}</span>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">收工的任務依專案分組，最新收工的在上面。點開看歷程、產出、git diff 與品味。</p>
      {groups.length === 0 && <p className="rounded-md border border-dashed border-border px-3 py-4 text-center text-sm text-muted-foreground">還沒有收工的任務</p>}
      {groups.map((group) => {
        const isCollapsed = collapsed.has(group.projectPath)
        const showAll = expanded.has(group.projectPath)
        const shown = showAll ? group.tasks : group.tasks.slice(0, PRODUCTS_SHOWN)
        return (
          <div key={group.projectPath} data-canvas-output-group={group.projectPath} className="flex flex-col gap-1.5">
            <button
              type="button"
              data-no-pan
              aria-expanded={!isCollapsed}
              onClick={() => {
                const next = toggle(collapsed, group.projectPath)
                setCollapsed(next)
                writeCollapsedProjects(next)
              }}
              title={group.projectPath}
              className={cn('flex items-center gap-1.5 rounded-md px-1 py-0.5 text-left hover:bg-accent', 'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50')}
            >
              {isCollapsed ? <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />}
              <span className="truncate text-sm font-semibold">{group.projectName}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{group.tasks.length}</span>
              <span className="min-w-0 flex-1 truncate text-right font-mono text-[11px] text-muted-foreground">{group.projectPath}</span>
            </button>
            {!isCollapsed && (
              <ul className="flex flex-col gap-1">
                {shown.map((task) => (
                  <li key={task.id}>
                    <button
                      type="button"
                      data-no-pan
                      data-canvas-output={task.id}
                      aria-current={selected === task.id ? 'true' : undefined}
                      onClick={() => onOpen(task.id)}
                      className={cn(
                        'flex w-full flex-col gap-0.5 rounded-md border px-2.5 py-1.5 text-left transition-colors motion-reduce:transition-none hover:bg-accent',
                        selected === task.id ? 'border-primary bg-primary/10' : 'border-border bg-background/60',
                        'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'
                      )}
                    >
                      <span className="truncate text-sm font-medium">{task.title}</span>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {task.placement ? `${loopLabel(task.placement.templateName)} · ` : ''}
                        {finishedAt(task.doneAt)}
                        {task.pr ? ` · PR #${task.pr.number}` : ''}
                        {` · ${tasteScoringLabel(task)}`}
                      </span>
                    </button>
                  </li>
                ))}
                {group.tasks.length > PRODUCTS_SHOWN && (
                  <li>
                    <button
                      type="button"
                      data-no-pan
                      onClick={() => setExpanded((s) => toggle(s, group.projectPath))}
                      className={cn('rounded-sm px-1 text-xs text-primary hover:underline', 'outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50')}
                    >
                      {showAll ? '只顯示最新 5 個' : `顯示全部 ${group.tasks.length} 個`}
                    </button>
                  </li>
                )}
              </ul>
            )}
          </div>
        )
      })}
    </section>
  )
}
