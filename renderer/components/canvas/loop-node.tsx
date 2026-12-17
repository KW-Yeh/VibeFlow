import { useState } from 'react'

import { SESSIONLESS, WRITE_LABELS } from '../../../packages/core/src/canvas'
import { CANVAS_DRAG_TYPE, TaskToken, type CanvasDrag } from '@/components/canvas/task-token'
import { tokenView } from '@/lib/canvas-view'
import type { CanvasTask, LoopNode as LoopNodeData } from '@/lib/types'
import { cn } from '@/lib/utils'

export const NODE_WIDTH = 160
export const NODE_GAP = 20
export const NODE_STRIDE = NODE_WIDTH + NODE_GAP

function nodeMeta(node: LoopNodeData): { model: string; perm: string; locked: boolean } {
  if (node.kind === 'finish') return { model: '系統', perm: '系統', locked: false }
  if (node.kind === 'confirm') return { model: '等你', perm: '唯讀', locked: false }
  const agent = node.agent === 'codex' ? 'Codex' : 'Claude'
  const model = [node.model || agent, node.effort && node.effort !== 'auto' ? node.effort : null].filter(Boolean).join(' · ')
  const perm = node.lock ? `${node.write === 'tests' ? '測試' : '改碼'}·鎖定` : WRITE_LABELS[node.write]
  return { model, perm, locked: Boolean(node.lock) }
}

export function LoopNode({
  node,
  index,
  entry,
  tasks,
  allTasks,
  doneToday,
  now,
  selected,
  drag,
  onPick,
  onDragTask,
  onPlace,
}: {
  node: LoopNodeData
  index: number
  entry: boolean
  tasks: CanvasTask[]
  allTasks: readonly CanvasTask[]
  /** Only for 收工: tasks that finished today, newest first. */
  doneToday?: CanvasTask[]
  now: number
  selected: string | null
  drag: CanvasDrag | null
  onPick: (taskId: string) => void
  onDragTask: (drag: CanvasDrag | null) => void
  onPlace: (taskId: string) => void
}) {
  const [over, setOver] = useState(false)
  const [doneOpen, setDoneOpen] = useState(false)
  const meta = nodeMeta(node)
  const accepting = entry && drag?.from === 'planning'
  const waiting = tasks.some((t) => t.status === 'waiting')
  const isFinish = node.kind === 'finish'
  const count = isFinish ? (doneToday?.length ? `今天 ${doneToday.length}` : '') : tasks.length ? String(tasks.length) : ''

  return (
    <div
      data-canvas-node={node.id}
      data-entry={entry || undefined}
      onDragOver={(event) => {
        if (!accepting || !event.dataTransfer.types.includes(CANVAS_DRAG_TYPE)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        setOver(false)
        const id = event.dataTransfer.getData(CANVAS_DRAG_TYPE)
        if (accepting && id) {
          event.preventDefault()
          onPlace(id)
        }
      }}
      style={{ width: NODE_WIDTH }}
      className={cn(
        'relative flex shrink-0 flex-col gap-2 self-stretch rounded-lg p-2.5 transition-colors motion-reduce:transition-none',
        over
          ? 'border-2 border-primary bg-primary/10'
          : accepting
            ? 'border border-dashed border-primary bg-card'
            : waiting
              ? 'border border-warning/60 bg-card'
              : 'border border-border bg-card'
      )}
    >
      {entry && (
        <span
          aria-hidden="true"
          title="起點"
          className={cn('absolute -left-1.5 top-4 size-3 rounded-full border-2 border-background', accepting ? 'bg-primary' : 'bg-muted-foreground')}
        />
      )}
      <div className="flex flex-col gap-0.5">
        <div className="flex items-center gap-1.5 text-sm">
          <span className="text-xs text-muted-foreground">{index + 1}</span>
          <span className="truncate font-semibold">{node.name}</span>
          <span className="flex-1" />
          {isFinish && doneToday?.length ? (
            <button
              type="button"
              data-no-pan
              aria-expanded={doneOpen}
              onClick={() => setDoneOpen((v) => !v)}
              className="rounded-sm text-xs text-success outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {count}
            </button>
          ) : (
            count && <span className="text-xs text-muted-foreground">{count}</span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <span className="truncate">{meta.model}</span>
          <span className={cn('shrink-0 rounded-xs px-1', meta.locked ? 'bg-tag-purple/20 text-tag-purple' : 'bg-muted')}>{meta.perm}</span>
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        {tasks.map((task) => (
          <TaskToken
            key={task.id}
            task={task}
            view={tokenView(task, allTasks, now)}
            selected={selected === task.id}
            draggable={task.status !== 'done'}
            onPick={() => onPick(task.id)}
            onDragTask={onDragTask}
          />
        ))}
        {isFinish && doneOpen && doneToday?.map((task) => (
          <TaskToken
            key={task.id}
            task={task}
            view={tokenView(task, allTasks, now)}
            selected={selected === task.id}
            draggable={false}
            onPick={() => onPick(task.id)}
            onDragTask={onDragTask}
          />
        ))}
        {accepting ? (
          <span className="text-center text-[11px] text-primary">放開以開始這個閉環</span>
        ) : (
          tasks.length === 0 && !isFinish && !SESSIONLESS.includes(node.kind) && entry && (
            <span className="text-center text-[11px] text-muted-foreground">把已確認的任務拖到這裡</span>
          )
        )}
      </div>
    </div>
  )
}
