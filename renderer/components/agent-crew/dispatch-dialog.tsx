import { Loader2, Search } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { dispatchProblem } from '@/lib/agent-crew'
import { dispatchToAgent } from '@/lib/api'
import type { AgentSeat, BoardState, SeatStatus, Task } from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage } from './crew-parts'

function cardMeta(task: Task): string {
  const cli = task.agentCli === 'codex' ? 'Codex' : 'Claude'
  return [task.projectName, cli, task.model, task.effort].filter(Boolean).join(' · ')
}

/** 派工 (agent-team D1): pick a Backlog card; it moves to In Progress and starts with its own settings. */
export function DispatchDialog({
  seat,
  status,
  seats,
  board,
  onDispatched,
  onClose,
}: {
  seat: AgentSeat
  status: SeatStatus
  seats: AgentSeat[]
  board: BoardState
  onDispatched: (task: Task) => void
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const left = status.limit - status.running

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return board.backlog
      .filter((t) => !q || t.title.toLowerCase().includes(q) || (t.projectName ?? '').toLowerCase().includes(q))
      .map((task) => ({ task, problem: dispatchProblem(board, task.id) }))
      .sort((a, b) => Number(a.problem !== null) - Number(b.problem !== null))
  }, [board, query])
  const pickedRow = rows.find((r) => r.task.id === picked && r.problem === null)

  async function submit() {
    if (!pickedRow) return
    setError(null)
    setSaving(true)
    try {
      const result = await dispatchToAgent({ agentId: seat.id, taskId: pickedRow.task.id })
      if (result?.task) onDispatched(result.task)
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const ownerOf = (task: Task) => (task.agentId && task.agentId !== seat.id ? seats.find((s) => s.id === task.agentId)?.name : undefined)

  return (
    <DialogShell
      title={`派工給「${seat.name}」`}
      description="從待辦挑一張卡片。送出後卡片移到進行中並啟動，沿用卡片自己的 CLI、模型與 effort。"
      showHeader
      saving={saving}
      onClose={onClose}
      contentClassName="max-w-lg"
      bodyClassName="space-y-3"
      footer={
        <div className="flex items-center justify-end gap-2">
          {error && <p role="alert" className="mr-auto text-sm text-destructive">{error}</p>}
          <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void submit()} disabled={saving || !pickedRow || left <= 0}>
            {saving && <Loader2 className="animate-spin" />}
            派工並開始
          </Button>
        </div>
      }
    >
      <label className="relative block">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <input className={cn(fieldClass, 'pl-8')} placeholder="搜尋待辦卡片" aria-label="搜尋待辦卡片" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
      </label>
      {board.backlog.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">待辦沒有卡片。先在看板新增一張，再回來派工。</p>
      ) : rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">沒有符合的卡片。</p>
      ) : (
        <ul role="radiogroup" aria-label="待辦卡片" className="max-h-80 space-y-1.5 overflow-y-auto">
          {rows.map(({ task, problem }) => {
            const owner = ownerOf(task)
            return (
              <li key={task.id}>
                <button
                  type="button"
                  role="radio"
                  aria-checked={picked === task.id}
                  disabled={problem !== null}
                  onClick={() => setPicked(task.id)}
                  className={cn(
                    'w-full rounded-md border px-3 py-2 text-left outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-55',
                    picked === task.id ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent'
                  )}
                >
                  <span className="block truncate text-sm">{task.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {problem ?? cardMeta(task)}
                    {!problem && owner ? ` · 上次派給「${owner}」` : ''}
                  </span>
                  {!problem && task.launchError && <span className="block truncate text-xs text-destructive">上次啟動失敗：{task.launchError}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {left > 0 ? `「${seat.name}」目前 ${status.running} / ${status.limit}，還能接 ${left} 張。` : `「${seat.name}」已達同時任務上限 ${status.running} / ${status.limit}。`}
      </p>
    </DialogShell>
  )
}
