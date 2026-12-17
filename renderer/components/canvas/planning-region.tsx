import { useState } from 'react'

import { ResearchCard, TaskCard } from '@/components/canvas/research-card'
import { CANVAS_DRAG_TYPE, type CanvasDrag } from '@/components/canvas/task-token'
import type { CanvasState } from '@/lib/types'
import { cn } from '@/lib/utils'

export function PlanningRegion({
  state,
  selected,
  drag,
  onOpen,
  onDragTask,
  onUnplace,
}: {
  state: CanvasState
  selected: string | null
  drag: CanvasDrag | null
  onOpen: (id: string) => void
  onDragTask: (drag: CanvasDrag | null) => void
  onUnplace: (taskId: string) => void
}) {
  const [over, setOver] = useState(false)
  const researches = state.researches
    .filter((r) => r.status !== 'confirmed')
    .sort((a, b) => b.createdAt - a.createdAt)
  const confirmedResearches = state.researches.filter((r) => r.status === 'confirmed').sort((a, b) => b.createdAt - a.createdAt)
  const tasks = state.tasks.filter((t) => t.status === 'confirmed').sort((a, b) => b.createdAt - a.createdAt)
  const accepting = drag?.from === 'loop'

  return (
    <section
      aria-label="規劃區"
      data-canvas-region="planning"
      onDragOver={(event) => {
        if (!accepting) return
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
          onUnplace(id)
        }
      }}
      className={cn(
        'flex w-80 shrink-0 flex-col gap-2.5 self-start rounded-xl border bg-card/55 p-3.5 transition-colors motion-reduce:transition-none',
        over ? 'border-primary bg-primary/10' : accepting ? 'border-dashed border-primary' : 'border-border'
      )}
    >
      <div className="flex items-center gap-2">
        <span className="text-[15px] font-bold">規劃區</span>
        <span className="text-muted-foreground">{researches.length + tasks.length}</span>
      </div>
      <p className="text-xs leading-relaxed text-muted-foreground">
        {accepting ? '放開以把任務拖回規劃區（只有還沒動過程式碼的任務可以）。' : '點研究打開它；已確認的任務抓住拖到右邊閉環的「起點」。'}
      </p>
      {researches.map((research) => (
        <ResearchCard key={research.id} research={research} selected={selected === research.id} onOpen={() => onOpen(research.id)} />
      ))}
      {tasks.map((task) => (
        <TaskCard
          key={task.id}
          task={task}
          state={state}
          selected={selected === task.id}
          dragging={drag?.taskId === task.id}
          onOpen={() => onOpen(task.id)}
          onDragStart={(event) => {
            event.dataTransfer.setData(CANVAS_DRAG_TYPE, task.id)
            event.dataTransfer.effectAllowed = 'move'
            onDragTask({ taskId: task.id, from: 'planning' })
          }}
          onDragEnd={() => onDragTask(null)}
        />
      ))}
      {researches.length + tasks.length === 0 && (
        <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-xs text-muted-foreground">
          還沒有研究。按右上角「＋ 新增研究」開始。
        </p>
      )}
      {confirmedResearches.length > 0 && (
        <div className="mt-1 flex flex-col gap-1 border-t border-border pt-2">
          <span className="text-xs text-muted-foreground">已確認的研究</span>
          {confirmedResearches.map((r) => (
            <button
              key={r.id}
              type="button"
              data-no-pan
              onClick={() => onOpen(r.id)}
              className={cn(
                'truncate rounded-sm px-1 py-0.5 text-left text-xs outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50',
                selected === r.id ? 'text-foreground' : 'text-muted-foreground'
              )}
            >
              {r.title}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
