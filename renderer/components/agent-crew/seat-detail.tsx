import { Loader2, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'

import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { assignedCards, cardUsage } from '@/lib/agent-crew'
import { removeAgent } from '@/lib/api'
import type { AgentSeat, BoardState, ResolvedSkin, SeatStatus, Task, TaskProgress } from '@/lib/types'

import { errorMessage, formatTokens, SeatAvatar, StatusPill, tokensTotal } from './crew-parts'

/** A seat's side panel: its running cards, its last five finished ones, edit and remove. */
export function SeatDetail({
  seat,
  index,
  status,
  skin,
  board,
  progress,
  onEdit,
  onOpenWorkspace,
  onOpenSheet,
  onClose,
}: {
  seat: AgentSeat
  index: number
  status: SeatStatus
  skin: ResolvedSkin
  board: BoardState
  progress: Record<string, TaskProgress | null | undefined>
  onEdit: () => void
  onOpenWorkspace: (taskId: string) => void
  onOpenSheet: (taskId: string) => void
  onClose: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const captain = seat.kind === 'captain'
  const running = assignedCards(seat, board)
  const mine = (t: Task) => (captain ? t.masterId === seat.masterTaskId && !!seat.masterTaskId : t.agentId === seat.id)
  // Done keeps its own order, newest at the top.
  const history = board.done.filter(mine).slice(0, 5)
  const busy = running.length > 0 || (captain && !!seat.masterTaskId)

  async function remove() {
    setRemoving(true)
    setError(null)
    try {
      await removeAgent(seat.id)
      onClose()
    } catch (e) {
      setError(errorMessage(e))
      setRemoving(false)
    }
  }

  return (
    <DialogShell
      title={seat.name}
      description={captain ? '隊長' : '工作者'}
      showHeader
      motionVariant="drawer"
      saving={removing}
      onClose={onClose}
      contentClassName="max-w-md"
      bodyClassName="space-y-5"
      footer={
        confirming ? (
          <div className="space-y-2">
            <p className="text-sm">
              {captain
                ? `移除隊長「${seat.name}」會刪除它的 master 卡片；旗下 slave 卡片留在看板上繼續執行。`
                : busy
                  ? `「${seat.name}」的 ${running.length} 張卡片會留在看板上繼續執行，只是不再屬於任何 Agent；不會停止 session、不刪 worktree。`
                  : `移除「${seat.name}」？歷史卡片會保留。`}
            </p>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => setConfirming(false)} disabled={removing}>取消</Button>
              <Button variant="destructive" onClick={() => void remove()} disabled={removing}>
                {removing && <Loader2 className="animate-spin" />}
                確認移除
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex justify-between gap-2">
            <Button variant="ghost" onClick={() => setConfirming(true)}><Trash2 />移除</Button>
            <Button variant="outline" onClick={onEdit}><Pencil />編輯</Button>
          </div>
        )
      }
    >
      <div className="flex items-center gap-3">
        <SeatAvatar skin={skin} seat={seat} index={index} status={status.status} size={72} />
        <div className="min-w-0 flex-1 space-y-1">
          <StatusPill skin={skin} status={status} />
          <p className="text-xs text-muted-foreground">
            {seat.agentCli}{seat.model ? ` · ${seat.model}` : ''}{seat.effort ? ` · ${seat.effort}` : ''} · 上限 {status.limit}
          </p>
          {seat.projectPath && <p className="truncate text-xs text-muted-foreground" title={seat.projectPath}>預設專案：{seat.projectPath}</p>}
        </div>
      </div>

      <section className="space-y-2">
        <h3 className={SECTION_LABEL}>{captain ? '進行中的 slave' : '進行中的卡片'}（{running.length}）</h3>
        {running.length === 0 ? (
          <p className="text-sm text-muted-foreground">沒有進行中的卡片。</p>
        ) : (
          <ul className="space-y-2">
            {running.map((t) => <CardRow key={t.id} task={t} progress={progress[t.id]} live onOpen={() => onOpenWorkspace(t.id)} />)}
          </ul>
        )}
        {captain && seat.masterTaskId && (
          <Button variant="outline" size="sm" onClick={() => onOpenWorkspace(seat.masterTaskId!)}>開啟隊長工作區</Button>
        )}
      </section>

      <section className="space-y-2">
        <h3 className={SECTION_LABEL}>最近完成</h3>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">還沒有完成的卡片。</p>
        ) : (
          <ul className="space-y-2">
            {history.map((t) => <CardRow key={t.id} task={t} progress={undefined} onOpen={() => onOpenSheet(t.id)} />)}
          </ul>
        )}
      </section>
    </DialogShell>
  )
}

function CardRow({ task, progress, live, onOpen }: { task: Task; progress?: TaskProgress | null; live?: boolean; onOpen: () => void }) {
  const todos = progress?.todos
  const done = todos?.filter((t) => t.status === 'completed').length ?? 0
  const tokens = tokensTotal(cardUsage(task, Boolean(live), { [task.id]: progress }))
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="w-full space-y-0.5 rounded-md bg-muted/40 px-2.5 py-2 text-left outline-none transition-colors motion-reduce:transition-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="block truncate text-sm">{task.title}</span>
        <span className="block truncate text-xs text-muted-foreground">
          {task.projectName}{task.branch ? ` · ${task.branch}` : ''}
          {todos?.length ? ` · todo ${done}/${todos.length}` : ''}
          {tokens ? ` · ${formatTokens(tokens)} tokens` : ''}
        </span>
      </button>
    </li>
  )
}
