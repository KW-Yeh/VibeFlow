import { X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { CHECK_LABELS, READ_LABELS, SCOPE_LABELS, SESSIONLESS, WRITE_LABELS, adjustSessionKey, nodeSessionKey } from '../../../packages/core/src/canvas'
import { currentVersion } from '../../../packages/core/src/canvas-adjust'
import { AdjustBox, SpecVersions } from '@/components/canvas/adjust-panel'
import { CanvasDecisionBar } from '@/components/canvas/canvas-decision-bar'
import { CanvasPrChip, canvasTaskHasPr } from '@/components/canvas/canvas-pr'
import { CanvasTerminals, type PoolEntry } from '@/components/canvas/canvas-terminals'
import { MarkdownContent } from '@/components/markdown-content'
import { formatTokens } from '@/components/task-progress'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { HoldButton } from '@/components/ui/hold-button'
import { IconButton } from '@/components/ui/icon-button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { canvasApi } from '@/lib/api'
import { backTargets, canvasAttentionItem, loopLabel, type CanvasDecisions } from '@/lib/canvas-view'
import type { CanvasState, CanvasTask, CanvasTaskFiles, LoopNode, NodeRun, RunResult } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

type Tab = 'terminal' | 'settings' | 'outputs' | 'spec' | 'history'
const TABS: { id: Tab; label: string }[] = [
  { id: 'terminal', label: 'Terminal' },
  { id: 'settings', label: '節點設定' },
  { id: 'outputs', label: '前面節點的產出' },
  { id: 'spec', label: '規格版本' },
  { id: 'history', label: '歷程' },
]

const RESULT_LABELS: Record<RunResult, string> = {
  pass: '通過',
  fail: '沒通過',
  done: '完成',
  sent_back: '退回',
  stopped: '停止',
  skipped: '略過',
}

const time = (at: number) => new Date(at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

function where(task: CanvasTask): string {
  const p = task.placement
  if (!p) return task.status === 'done' ? '已收工' : '規劃區 · 已確認'
  const node = p.nodes[p.index]
  return `${loopLabel(p.templateName)} v${p.version} · ${node ? `節點 ${p.index + 1}「${node.name}」` : ''}`
}

function NodeSettings({ node, task }: { node: LoopNode | null; task: CanvasTask }) {
  if (!node) return <p className="text-sm text-muted-foreground">任務還沒放進閉環。</p>
  const p = task.placement!
  const rows: [string, string][] = [
    ['CLI · 模型', [node.agent === 'codex' ? 'Codex' : 'Claude', node.model || 'CLI 預設'].join(' · ')],
    ['Effort', node.effort ?? 'auto'],
    ['寫入權限', `${WRITE_LABELS[node.write]}${node.lock ? '，鎖定' : ''}`],
    ['讀取', node.reads.map((r) => READ_LABELS[r]).join('、') || '無'],
    ['Skill', node.skills?.join('、') || '無'],
    ['工具', node.tools?.join('、') || 'CLI 預設'],
    ['完成檢查', node.checks.map((c) => CHECK_LABELS[c]).join('、') || '無'],
  ]
  if (node.sendBack) {
    const target = p.nodes.find((n) => n.id === node.sendBack!.to)
    rows.push(['沒通過時', `退回「${target?.name ?? node.sendBack.to}」，最多 ${node.sendBack.max} 次（已用 ${p.rounds[node.id] ?? 0}）`])
  }
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p className="text-xs text-muted-foreground">這張任務用的是 {loopLabel(p.templateName)} v{p.version}；之後改樣板不影響它。</p>
      <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="break-words">{v}</dd>
          </div>
        ))}
      </dl>
      {node.prompt && (
        <div>
          <div className={SECTION_LABEL}>基本限制</div>
          <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{node.prompt}</p>
        </div>
      )}
    </div>
  )
}

export function Outputs({ task, files, diff, runs }: { task: CanvasTask; files: CanvasTaskFiles | null; diff?: string | null; runs: NodeRun[] }) {
  if (!files) return <p className="text-sm text-muted-foreground">讀取中…</p>
  const sections: { title: string; body: string | null; mono?: boolean }[] = [
    ...(task.note ? [{ title: '這張任務的範圍', body: task.note }] : []),
    ...(task.criteria?.length ? [{ title: '這張負責的驗收條件', body: task.criteria.join('、') }] : []),
    { title: 'spec.md', body: files.spec },
    { title: 'plan.md', body: files.plan },
    { title: '驗收條件', body: files.criteria || null },
    ...files.reports.map((r) => ({ title: `報告 · ${runs.find((x) => x.seq === r.seq)?.nodeName ?? `#${r.seq}`}（第 ${r.seq} 次）`, body: r.text })),
    ...(diff === undefined ? [] : [{ title: task.provisionedAt ? '這個任務的 diff' : 'diff（還沒建立 worktree）', body: diff, mono: true }]),
  ]
  return (
    <div className="flex flex-col gap-2">
      {sections.map((s) => (
        <details key={s.title} className="rounded-md border border-border px-3 py-2" open={s.title === 'spec.md' || s.title === '這張任務的範圍'}>
          <summary className="cursor-pointer select-none text-sm font-medium">{s.title}</summary>
          <div className="mt-2">
            {!s.body ? (
              <p className="text-xs text-muted-foreground">沒有內容。</p>
            ) : s.mono ? (
              <pre className="max-h-96 overflow-auto whitespace-pre text-xs">{s.body}</pre>
            ) : (
              <MarkdownContent source={s.body} compact />
            )}
          </div>
        </details>
      ))}
    </div>
  )
}

export function History({ runs, files, version = 1 }: { runs: NodeRun[]; files: CanvasTaskFiles | null; version?: number }) {
  if (runs.length === 0) return <p className="text-sm text-muted-foreground">還沒有節點跑過。</p>
  return (
    <ol className="flex flex-col gap-2 text-sm">
      {[...runs].reverse().map((run) => {
        const report = files?.reports.find((r) => r.seq === run.seq)
        const usage = run.usage ? run.usage.input + run.usage.output + run.usage.cacheRead + run.usage.cacheWrite : 0
        return (
          <li key={run.seq} className="rounded-md border border-border px-3 py-2">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-medium">{run.nodeName}</span>
              <span className="text-xs text-muted-foreground">#{run.seq}</span>
              <span className="flex-1" />
              <span className={cn('text-xs', run.result === 'fail' || run.result === 'sent_back' ? 'text-warning' : run.result ? 'text-success' : 'text-primary')}>
                {run.result ? RESULT_LABELS[run.result] : run.idleAt ? '等 PR 的新狀況' : '進行中'}
              </span>
            </div>
            <div className="text-xs text-muted-foreground">
              {time(run.startedAt)}{run.endedAt ? ` – ${time(run.endedAt)}（${Math.max(1, Math.round((run.endedAt - run.startedAt) / 60000))} 分）` : ''}
              {usage > 0 && ` · ${formatTokens(usage)} tok`}
              {run.prEvents ? ` · 處理 ${run.prEvents} 次 PR 狀況` : ''}
              {run.feedback && ' · 帶著退回的報告'}
              {version > 1 && ` · 規格 v${run.specVersion ?? 1}${run.verdict && (run.specVersion ?? 1) < version ? '（舊版，不算數）' : ''}`}
            </div>
            {report && (
              <details className="mt-1">
                <summary className="cursor-pointer select-none text-xs text-primary">報告</summary>
                <MarkdownContent source={report.text} compact className="mt-1" />
              </details>
            )}
          </li>
        )
      })}
    </ol>
  )
}

function canJoinNight(task: CanvasTask, node: LoopNode | null, state: CanvasState): boolean {
  if (task.adjustment) return false
  if (task.status === 'confirmed') return state.templates.some((t) => t.id === task.suggestedLoop)
  if (task.status === 'running') return Boolean(node && node.kind !== 'watch_pr' && node.kind !== 'finish')
  return task.status === 'queued'
}

export const TAB_BUTTON = 'rounded-sm px-2 py-1 text-sm outline-none'

export function NodeDrawer({
  task,
  state,
  open,
  decisions,
  onClose,
  onOpenResearch,
}: {
  task: CanvasTask | null
  state: CanvasState
  open: boolean
  decisions: CanvasDecisions
  onClose: () => void
  onOpenResearch: (researchId: string) => void
}) {
  const [tab, setTab] = useState<Tab>('terminal')
  const [files, setFiles] = useState<CanvasTaskFiles | null>(null)
  const [diff, setDiff] = useState<string | null>(null)
  const [backTo, setBackTo] = useState('')
  const [backNote, setBackNote] = useState('')
  const [backOpen, setBackOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const runCount = task?.runs.length ?? 0
  const lastEnd = task?.runs[runCount - 1]?.endedAt ?? 0
  useEffect(() => {
    setError(null)
    setBackOpen(false)
  }, [task?.id])
  useEffect(() => {
    const api = canvasApi()
    if (!api || !task || !open) return
    let active = true
    void api.taskFiles(task.id).then((f) => { if (active) setFiles(f) }, () => { if (active) setFiles(null) })
    if (tab === 'outputs') void api.taskDiff(task.id).then((d) => { if (active) setDiff(d) }, () => undefined)
    return () => {
      active = false
    }
  }, [task?.id, open, tab, runCount, lastEnd, task])

  const live = useMemo(() => {
    const keys = new Set<string>()
    for (const t of state.tasks) {
      const run = t.runs[t.runs.length - 1]
      if (run && !run.endedAt) keys.add(nodeSessionKey(t.id, run.seq))
      if (t.adjustment) keys.add(adjustSessionKey(t.id, t.adjustment.n))
    }
    return keys
  }, [state.tasks])
  const currentRun = task?.runs[task.runs.length - 1]
  const currentKey = task?.adjustment ? adjustSessionKey(task.id, task.adjustment.n) : task && currentRun && !currentRun.endedAt ? nodeSessionKey(task.id, currentRun.seq) : null
  const taskId = task?.id ?? ''
  const current = useMemo<PoolEntry | null>(() => (currentKey ? { key: currentKey, ownerId: taskId } : null), [currentKey, taskId])

  const act = (run: () => Promise<unknown> | undefined) => {
    setBusy(true)
    setError(null)
    Promise.resolve(run())
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false))
  }

  const p = task?.placement
  const node = p ? p.nodes[p.index] ?? null : null
  const item = task ? canvasAttentionItem(task, decisions) : null
  const targets = task ? backTargets(task) : []
  const inLoop = Boolean(p) && (task?.status === 'running' || task?.status === 'waiting' || task?.status === 'queued')

  return (
    <aside
      aria-label={task ? `任務：${task.title}` : '任務'}
      data-no-pan
      data-canvas-drawer="node"
      className={cn(
        'absolute inset-y-0 right-0 z-20 flex w-[min(560px,92%)] flex-col border-l border-border bg-background shadow-2xl',
        !(open && task) && 'hidden'
      )}
    >
      {task && (
        <div className="flex shrink-0 flex-col gap-2.5 border-b border-border px-4 pb-2 pt-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <div className="truncate text-base font-bold">{task.title}</div>
              <div className="truncate text-xs text-muted-foreground">{where(task)} · {task.projectName}{task.branch ? ` · ${task.branch}` : ''}</div>
            </div>
            <IconButton aria-label="關閉側邊欄" onClick={onClose}><X className="size-4" /></IconButton>
          </div>
          {(task.kindReason || task.approval) && (
            <p className="text-xs text-muted-foreground">
              {[
                task.approval?.size ? `範圍：${SCOPE_LABELS[task.approval.size]}` : null,
                task.approval?.by === 'auto' ? `規格自動通過（${task.approval.reason}）` : null,
                task.kindReason ? `選這個流程的理由：${task.kindReason}` : null,
              ].filter(Boolean).join(' · ')}
            </p>
          )}
          {open && canvasTaskHasPr(task) && <CanvasPrChip key={task.id} task={task} />}
          {p && (
            <ol aria-label="節點進度" className="flex flex-wrap gap-1">
              {p.nodes.map((n, i) => (
                <li
                  key={n.id}
                  aria-current={i === p.index ? 'step' : undefined}
                  className={cn(
                    'rounded-full px-2 py-0.5 text-[11px]',
                    task.status === 'done' || i < p.index
                      ? 'bg-success/15 text-success'
                      : i === p.index
                        ? task.status === 'waiting' ? 'bg-warning/20 font-semibold text-warning' : 'bg-primary/20 font-semibold text-primary'
                        : 'bg-muted text-muted-foreground'
                  )}
                >
                  {n.name}
                </li>
              ))}
            </ol>
          )}
          <div role="tablist" aria-label="側邊欄分頁" className="flex gap-1">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={cn(TAB_BUTTON, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', tab === t.id ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {item && <CanvasDecisionBar item={item} message={task?.waiting?.message} onOpenTerminal={() => setTab('terminal')} />}
      <div className={cn('flex min-h-0 flex-1 flex-col', tab !== 'terminal' && 'hidden')}>
        <CanvasTerminals current={current} live={live} visible={open && tab === 'terminal'} />
      </div>
      {task && tab !== 'terminal' && (
        <div className="min-h-0 flex-1 overflow-auto px-4 py-3">
          {tab === 'settings' && <NodeSettings node={node} task={task} />}
          {tab === 'outputs' && <Outputs task={task} files={files} diff={diff} runs={task.runs} />}
          {tab === 'history' && <History runs={task.runs} files={files} version={currentVersion(task)} />}
          {tab === 'spec' && <SpecVersions task={task} />}
        </div>
      )}
      {task && (
        <div className="flex shrink-0 flex-col gap-2 border-t border-border px-4 py-2.5">
          <AdjustBox task={task} onOpenResearch={onOpenResearch} />
          {backOpen && (
            <form
              className="flex flex-col gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                if (!backTo) return
                act(async () => {
                  await canvasApi()?.goBack({ taskId: task.id, nodeId: backTo, note: backNote.trim() || undefined })
                  setBackOpen(false)
                  setBackNote('')
                })
              }}
            >
              <label className="flex items-center gap-2 text-sm">
                <span className="shrink-0 text-muted-foreground">退回到</span>
                <select aria-label="退回到哪個節點" value={backTo} onChange={(e) => setBackTo(e.target.value)} className={cn(fieldClass, 'h-8 px-2 py-1 text-sm')}>
                  <option value="">選一個節點</option>
                  {targets.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
                </select>
              </label>
              <textarea aria-label="退回的意見" rows={2} value={backNote} onChange={(e) => setBackNote(e.target.value)} placeholder="附上意見（會放進那個節點的第一則訊息）" className={cn(fieldClass, 'text-sm')} />
              <div className="flex justify-end gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setBackOpen(false)}>取消</Button>
                <Button type="submit" size="sm" disabled={!backTo || busy}>退回</Button>
              </div>
            </form>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {inLoop && (
              <>
                <Button size="sm" variant="outline" disabled={busy || task.status === 'queued' || Boolean(task.adjustment)} onClick={() => act(() => canvasApi()?.rerun(task.id))}>重跑這個節點</Button>
                <Button size="sm" variant="outline" disabled={busy || targets.length === 0 || Boolean(task.adjustment)} onClick={() => setBackOpen((v) => !v)}>退回到…</Button>
              </>
            )}
            {task.status === 'confirmed' && !task.adjustment && state.templates.some((t) => t.id === task.suggestedLoop) && (
              <Button size="sm" disabled={busy} onClick={() => act(() => canvasApi()?.place({ taskId: task.id, templateId: task.suggestedLoop! }))}>開始</Button>
            )}
            {(task.night && !task.night.afterStep || task.placement?.queued === 'held') && !task.adjustment && (
              <Button size="sm" disabled={busy} onClick={() => act(() => canvasApi()?.nightStartNow(task.id))}>{task.night ? '現在開始' : '開始'}</Button>
            )}
            {task.night ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => canvasApi()?.nightRemove(task.id))}>{task.night.afterStep ? '取消排進夜班' : '移出夜班'}</Button>
            ) : canJoinNight(task, node, state) && (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => canvasApi()?.nightAdd({ taskId: task.id }))}>{task.status === 'running' ? '做完這一步後排進夜班' : '排進夜班'}</Button>
            )}
            {state.researches.some((r) => r.id === task.researchId) && (
              <Button size="sm" variant="ghost" onClick={() => onOpenResearch(task.researchId!)}>回到研究追問</Button>
            )}
            <span className="flex-1" />
            {inLoop && (
              <HoldButton
                onConfirm={() => act(() => canvasApi()?.stop(task.id))}
                disabled={busy}
                title="按住以停止：結束 session，任務回到規劃區，branch 與 worktree 保留"
                className="relative h-8 overflow-hidden rounded-lg border border-destructive/50 px-3 text-sm text-destructive outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
              >
                停止閉環
              </HoldButton>
            )}
            {task.status === 'confirmed' && (
              <HoldButton
                onConfirm={() => act(async () => { await canvasApi()?.deleteTask(task.id); onClose() })}
                disabled={busy}
                title="按住以刪除這張任務"
                className="relative h-8 overflow-hidden rounded-lg border border-destructive/50 px-3 text-sm text-destructive outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
              >
                刪除任務
              </HoldButton>
            )}
          </div>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
          {node && !SESSIONLESS.includes(node.kind) && task.status !== 'done' && (
            <p className="text-[11px] text-muted-foreground">
              這個節點載入：{node.reads.map((r) => READ_LABELS[r]).join('、') || '無'} · {WRITE_LABELS[node.write]}
            </p>
          )}
        </div>
      )}
    </aside>
  )
}
