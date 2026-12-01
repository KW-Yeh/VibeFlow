import type { ReactNode } from 'react'
import { AlertTriangle, Network, Pencil, Play } from 'lucide-react'

import { branchLabel, projectLabel, TaskId } from '@/components/board-columns'
import { MarkdownContent } from '@/components/markdown-content'
import { TagChips } from '@/components/task-tags'
import { Button } from '@/components/ui/button'
import { COLUMN_LABELS } from '@/lib/column-labels'
import { taskStatus } from '@/lib/status'
import type { Task } from '@/lib/types'

const AGENT_NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex' }

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="m-0 min-w-0 break-words">{children}</dd>
    </>
  )
}

/** A Backlog card picked in the workspace: what it will do, with edit and start. */
export function BacklogTaskPane({
  task,
  waitsOn,
  onEdit,
  onStart,
}: {
  task: Task
  /** Titles of the cards in `task.after` that are not Done yet. */
  waitsOn: string[]
  onEdit: () => void
  onStart: () => void
}) {
  const isMaster = task.role === 'master'
  const provisioned = Boolean(task.worktreePath)
  const agent = AGENT_NAMES[task.agentCli ?? 'claude'] ?? task.agentCli
  return (
    <div className="flex h-full min-w-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2.5 border-b border-border pl-4 pr-3">
        <span className="shrink-0 rounded-xs bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">{COLUMN_LABELS.backlog}</span>
        {isMaster && <Network aria-label="Master" className="size-3.5 shrink-0 text-master" />}
        <h1 title={task.title} className="m-0 min-w-0 truncate text-sm font-semibold">
          {task.title}
        </h1>
        <TaskId id={task.id} className="shrink-0" />
        <span className="flex-1" />
        <Button size="sm" variant="outline" className="h-7 shrink-0 px-2.5 text-xs" onClick={onEdit}>
          <Pencil className="size-3.5" />
          編輯
        </Button>
        <Button size="sm" className="h-7 shrink-0 px-2.5 text-xs" onClick={onStart}>
          <Play className="size-3.5" />
          開始
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {task.launchError && (
          <div role="alert" className="mx-6 mt-5 flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 break-words">開始失敗：{task.launchError}</span>
          </div>
        )}
        <div className="flex max-w-5xl flex-wrap gap-8 px-6 py-5">
          <article className="min-w-0 flex-[999_1_420px]">
            <h2 className="mb-2 text-xs font-semibold text-muted-foreground">描述</h2>
            {task.description?.trim() ? (
              <MarkdownContent source={task.description} />
            ) : (
              <p className="text-sm text-muted-foreground">沒有描述</p>
            )}
          </article>
          <dl className="m-0 grid flex-[1_1_220px] grid-cols-[5rem_minmax(0,1fr)] content-start gap-x-3 gap-y-2.5 text-sm">
            <Field label="專案">{isMaster ? 'Master' : projectLabel(task)}</Field>
            {!isMaster && !task.noBranch && (
              <>
                <Field label="基準分支">
                  <span className="font-mono text-xs">{task.baseBranch ?? '—'}</span>
                </Field>
                <Field label="分支">
                  <span className="font-mono text-xs">{branchLabel(task)}</span>
                  {!provisioned && <span className="text-muted-foreground">（開始時建立）</span>}
                </Field>
              </>
            )}
            <Field label="Agent">
              {agent} · {task.model || '自動選 model'} · effort {task.effort ?? 'auto'}
            </Field>
            {taskStatus(task) === 'ready' && <Field label="派工">準備開工</Field>}
            {(task.tags?.length ?? 0) > 0 && (
              <Field label="標籤">
                <TagChips task={task} />
              </Field>
            )}
            {waitsOn.length > 0 && <Field label="等待">{waitsOn.join('、')}</Field>}
          </dl>
        </div>
      </div>
    </div>
  )
}
