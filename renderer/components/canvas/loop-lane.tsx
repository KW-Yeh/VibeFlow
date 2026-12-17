import { LoopNode, NODE_GAP, NODE_STRIDE, NODE_WIDTH } from '@/components/canvas/loop-node'
import type { CanvasDrag } from '@/components/canvas/task-token'
import { HoldButton } from '@/components/ui/hold-button'
import { isToday, loopLabel } from '@/lib/canvas-view'
import type { CanvasTask, LoopTemplate } from '@/lib/types'
import { cn } from '@/lib/utils'

const HALF = NODE_WIDTH / 2

/** Which of the lane's current nodes a placed task stands at; an older version's node maps by id. */
function laneIndex(task: CanvasTask, template: LoopTemplate): number {
  const p = task.placement!
  const id = p.nodes[p.index]?.id
  const found = template.nodes.findIndex((n) => n.id === id)
  if (found !== -1) return found
  return p.nodes[p.index]?.kind === 'finish' ? template.nodes.length - 1 : Math.min(p.index, template.nodes.length - 2)
}

function badge(template: LoopTemplate): string {
  if (template.builtin) return template.modified ? `內建 · 已修改 v${template.version}` : `內建 · v${template.version}`
  return `自訂 · v${template.version}`
}

const LINK = 'rounded-sm text-xs text-primary outline-none hover:underline'

export function LoopLane({
  template,
  tasks,
  now,
  selected,
  drag,
  onPick,
  onDragTask,
  onPlace,
  onEdit,
  onRestore,
  onDelete,
}: {
  template: LoopTemplate
  /** Every canvas task; the lane picks its own. */
  tasks: readonly CanvasTask[]
  now: number
  selected: string | null
  drag: CanvasDrag | null
  onPick: (taskId: string) => void
  onDragTask: (drag: CanvasDrag | null) => void
  onPlace: (taskId: string) => void
  onEdit: () => void
  onRestore: () => void
  onDelete: () => void
}) {
  const mine = tasks.filter((t) => t.placement?.templateId === template.id)
  const live = mine.filter((t) => t.status !== 'done' && t.status !== 'confirmed')
  const doneToday = mine
    .filter((t) => t.status === 'done' && isToday(t.doneAt, now))
    .sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0))
  const byNode = template.nodes.map((_, i) => live.filter((t) => laneIndex(t, template) === i))
  const loops = template.nodes
    .map((node, from) => ({ node, from, to: node.sendBack ? template.nodes.findIndex((n) => n.id === node.sendBack!.to) : -1 }))
    .filter((l) => l.to >= 0 && l.to < l.from)
  const padTop = loops.length === 0 ? 8 : 18 + loops.length * 18

  return (
    <section aria-label={loopLabel(template.name)} data-canvas-lane={template.id} className="rounded-xl border border-border bg-background/60 px-3.5 pb-3.5 pt-3">
      <div className="flex items-baseline gap-2.5">
        <span className="font-bold">{loopLabel(template.name)}</span>
        <span className="rounded-full bg-muted px-2 py-px text-[11px] text-muted-foreground">{badge(template)}</span>
        <span className="text-xs text-muted-foreground">{template.nodes.length} 個節點</span>
        <button type="button" data-no-pan onClick={onEdit} className={cn(LINK, 'focus-visible:ring-[3px] focus-visible:ring-ring/50')}>編輯</button>
        {template.builtin && template.modified && (
          <HoldButton data-no-pan onConfirm={onRestore} title="按住以恢復內建" className={cn(LINK, 'relative overflow-hidden focus-visible:ring-[3px] focus-visible:ring-ring/50')}>
            恢復內建
          </HoldButton>
        )}
        {!template.builtin && (
          <HoldButton
            data-no-pan
            disabled={live.length > 0}
            onConfirm={onDelete}
            title={live.length > 0 ? '還有任務在跑或排隊時不能刪' : '按住以刪除這個樣板'}
            className="relative overflow-hidden rounded-sm text-xs text-destructive outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          >
            刪除
          </HoldButton>
        )}
      </div>
      <div className="relative flex items-stretch" style={{ paddingTop: padTop }}>
        {loops.map((l, k) => {
          const top = 6 + (loops.length - 1 - k) * 18
          return (
            <div
              key={l.node.id}
              aria-hidden="true"
              className="absolute rounded-t-lg border-[1.5px] border-b-0 border-dashed border-warning"
              style={{ left: HALF + l.to * NODE_STRIDE, width: (l.from - l.to) * NODE_STRIDE, top, height: padTop - top - 2 }}
            />
          )
        })}
        {loops.map((l, k) => (
          <span
            key={`${l.node.id}-label`}
            className="absolute bg-background px-1 text-[11px] text-warning"
            style={{ left: HALF + l.to * NODE_STRIDE + 12, top: 6 + (loops.length - 1 - k) * 18 - 8 }}
          >
            {l.node.name}沒過 → {template.nodes[l.to].name} · {l.node.sendBack!.max} 次
          </span>
        ))}
        {template.nodes.map((node, i) => (
          <div key={node.id} className="flex items-stretch">
            {i > 0 && (
              <div aria-hidden="true" className="flex shrink-0 items-start justify-center pt-5" style={{ width: NODE_GAP }}>
                <svg width="16" height="10" viewBox="0 0 20 10"><path d="M0 5 H17 M13 1 L18 5 L13 9" fill="none" stroke="currentColor" strokeWidth="1.5" className="text-muted-foreground" /></svg>
              </div>
            )}
            <LoopNode
              node={node}
              index={i}
              entry={i === 0}
              tasks={byNode[i]}
              allTasks={tasks}
              doneToday={node.kind === 'finish' ? doneToday : undefined}
              now={now}
              selected={selected}
              drag={drag}
              onPick={onPick}
              onDragTask={onDragTask}
              onPlace={onPlace}
            />
          </div>
        ))}
      </div>
    </section>
  )
}
