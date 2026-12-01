import { useState, useSyncExternalStore } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'

import { MarkdownContent } from '@/components/markdown-content'
import { ProgressBar, StatusMark } from '@/components/task-progress'
import { ago, cardState, cardStateMark, type CardState } from '@/lib/card-state'
import { openExternal } from '@/lib/api'
import { cn } from '@/lib/utils'
import { readResumeSummaryCollapsed, writeResumeSummaryCollapsed } from '@/lib/view-persistence'
import type { GithubLink, GithubPrState, Task, TaskProgress } from '@/lib/types'

let collapsedCache: boolean | null = null
const listeners = new Set<() => void>()
const readCollapsed = () => (collapsedCache ??= readResumeSummaryCollapsed())
function setCollapsed(next: boolean) {
  collapsedCache = next
  writeResumeSummaryCollapsed(next)
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const PR_STATE: Record<GithubPrState, string> = { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed' }

const PILL_TONE: Record<CardState['kind'], string> = {
  working: 'bg-primary/15 text-primary',
  background: 'bg-primary/15 text-primary',
  stuck: 'bg-warning/15 text-warning',
  quota: 'bg-warning/15 text-warning',
  stopped: 'bg-muted text-foreground/80',
}

function stateDetail(state: CardState, progress: TaskProgress | null): string | null {
  switch (state.kind) {
    case 'working':
      return state.detail ?? null
    case 'background': {
      const when = ago(state.at)
      return `回合已結束${when ? `（${when}）` : ''}，它在背景啟動的工作還沒回報`
    }
    case 'stuck':
      return state.detail ?? null
    case 'quota':
      return `${state.detail ? `${state.detail}，` : ''}恢復後 VibeFlow 會自動接著做`
    case 'stopped': {
      const when = ago(state.at)
      return progress && when ? `${when}結束回合` : null
    }
  }
}

/** Where a running card stands, above its terminal: so the person can pick it up without scrolling back. */
export function ResumeSummary({
  task,
  progress,
  pr,
  slaves,
}: {
  task: Task
  progress: TaskProgress | null
  pr?: GithubLink
  /** A master's cards: done and total. */
  slaves?: { done: number; total: number }
}) {
  const collapsed = useSyncExternalStore(subscribe, readCollapsed, () => false)
  const [replyOpen, setReplyOpen] = useState(false)
  const state = cardState(task, progress)
  const mark = cardStateMark(state)
  const detail = stateDetail(state, progress)
  const note = state.kind !== 'stuck' ? task.statusNote?.reason : undefined
  const todos = progress?.todos ?? []
  const doneTodos = todos.filter((t) => t.status === 'completed').length
  const current = todos.find((t) => t.status === 'in_progress')
  const isMaster = task.role === 'master'
  const reply = progress?.lastReply

  return (
    <section aria-label="接續摘要" className="shrink-0 border-b border-border bg-card/60">
      <div className="flex min-w-0 items-center gap-2.5 px-4 py-2">
        <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full py-0.5 pl-2 pr-2.5 text-xs font-semibold', PILL_TONE[state.kind])}>
          <StatusMark {...mark} />
          {state.label}
        </span>
        {detail && <span className="min-w-0 truncate text-xs text-muted-foreground" title={detail}>{detail}</span>}
        {note && <span className="min-w-0 truncate text-xs text-muted-foreground" title={note}>· {note}</span>}
        <span className="flex-1" />
        <button
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
          className="flex shrink-0 items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs text-muted-foreground outline-none transition-colors motion-reduce:transition-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {collapsed ? '展開摘要' : '收合'}
          {collapsed ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
        </button>
      </div>
      {!collapsed && (
        <dl className="m-0 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 px-4 pb-3 text-[13px] leading-relaxed">
          <dt className="text-muted-foreground">你最後說的</dt>
          <dd className="m-0 min-w-0 truncate" title={progress?.lastPrompt}>
            {progress?.lastPrompt ?? <span className="text-muted-foreground">—</span>}
          </dd>

          <dt className="text-muted-foreground">Agent 最後回覆</dt>
          <dd className="m-0 min-w-0">
            {reply ? (
              <>
                {replyOpen ? (
                  <div className="max-h-80 overflow-y-auto">
                    <MarkdownContent source={reply} compact className="bg-transparent p-0" />
                  </div>
                ) : (
                  <p className="m-0 line-clamp-3 whitespace-pre-line text-foreground/90">{reply}</p>
                )}
                <button
                  type="button"
                  onClick={() => setReplyOpen((open) => !open)}
                  className="mt-0.5 rounded-sm text-xs text-primary outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {replyOpen ? '收起' : '看全文'}
                </button>
              </>
            ) : (
              <span className="text-muted-foreground">還沒有回覆</span>
            )}
          </dd>

          {todos.length > 0 && (
            <>
              <dt className="text-muted-foreground">進度</dt>
              <dd className="m-0 flex min-w-0 items-center gap-2.5">
                <ProgressBar done={doneTodos} total={todos.length} className="w-20 shrink-0" />
                <span className="shrink-0 tabular-nums">{doneTodos}/{todos.length}</span>
                {current && (
                  <span className="min-w-0 truncate text-muted-foreground">目前：{current.activeForm ?? current.content}</span>
                )}
              </dd>
            </>
          )}

          {isMaster ? (
            slaves && slaves.total > 0 && (
              <>
                <dt className="text-muted-foreground">子卡</dt>
                <dd className="m-0">{slaves.done}/{slaves.total} 完成</dd>
              </>
            )
          ) : (
            <>
              <dt className="text-muted-foreground">分支與 PR</dt>
              <dd className="m-0 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="min-w-0 truncate font-mono text-xs">
                  {task.noBranch ? '不建分支' : task.branch}
                  {task.baseBranch ? ` ← ${task.baseBranch}` : ''}
                </span>
                {pr && (
                  <>
                    <a
                      href={pr.url}
                      onClick={(event) => {
                        event.preventDefault()
                        void openExternal(pr.url)
                      }}
                      className="rounded-sm text-xs text-primary outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      PR #{pr.number}
                    </a>
                    <span className="rounded-xs bg-muted px-1.5 py-px text-[11px] text-muted-foreground">{PR_STATE[pr.state]}</span>
                  </>
                )}
              </dd>
            </>
          )}
        </dl>
      )}
    </section>
  )
}
