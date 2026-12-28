import { CHECK_LABELS, READ_LABELS, SESSIONLESS, WRITE_LABELS } from '../../../packages/core/src/canvas'
import { STAGE_FILES } from '../../../packages/core/src/canvas-stages'
import { STEP_CLASS } from '@/components/canvas/task-row'
import { MarkdownContent } from '@/components/markdown-content'
import { formatTokens, usageTotal } from '@/components/task-progress'
import { STEP_STATE_LABELS, duration, spent, stageCost, workedFor, type StepView } from '@/lib/canvas-view'
import type { CanvasTask, CanvasTaskFiles, LoopNode, NodeRun, Research, RunResult } from '@/lib/types'
import { cn } from '@/lib/utils'

const RESULT_LABELS: Record<RunResult, string> = {
  pass: '通過',
  fail: '沒通過',
  done: '完成',
  sent_back: '退回',
  stopped: '停止',
  skipped: '略過',
}

const time = (at: number) => new Date(at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })

export interface StepDoc {
  title: string
  body: string | null | undefined
}

function NodeFacts({ node, nodes, rounds = 0 }: { node: LoopNode; nodes: readonly LoopNode[]; rounds?: number }) {
  if (node.kind === 'cloud') return <p className="text-xs text-muted-foreground">一個雲端 session 從寫程式做到開好 Draft PR。看到 PR 後，VibeFlow 把分支帶回本機，接著做後面的步驟。</p>
  const rows: [string, string][] = SESSIONLESS.includes(node.kind) ? [] : [
    ['CLI', [node.agent === 'codex' ? 'Codex' : 'Claude', node.model || 'CLI 預設模型', `effort ${node.effort ?? 'auto'}`].join(' · ')],
    ['寫入權限', `${WRITE_LABELS[node.write]}${node.lock ? '，完成後鎖定' : ''}`],
    ['讀取', node.reads.map((r) => READ_LABELS[r]).join('、') || '無'],
    ['完成檢查', node.checks.map((c) => CHECK_LABELS[c]).join('、') || '無'],
    ...(node.skills?.length ? [['Skill', node.skills.join('、')] as [string, string]] : []),
    ...(node.tools?.length ? [['工具', node.tools.join('、')] as [string, string]] : []),
    ...(node.principles?.length ? [['判斷準則', node.principles.join('\n')] as [string, string]] : []),
    ...(node.prompt ? [['要做的事', node.prompt] as [string, string]] : []),
  ]
  if (node.sendBack) rows.push(['沒通過時', `退回「${nodes.find((n) => n.id === node.sendBack!.to)?.name ?? node.sendBack.to}」，最多 ${node.sendBack.max} 次（已用 ${rounds}）`])
  if (!rows.length) return <p className="text-xs text-muted-foreground">這一步由你或 VibeFlow 處理，沒有 session。</p>
  return (
    <details>
      <summary className="cursor-pointer select-none rounded-sm text-xs text-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">這一步的設定</summary>
      <dl className="mt-1.5 grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="whitespace-pre-wrap break-words">{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

/** 步驟與交付物: every step in order; opening one reads what it handed over. */
export function StepList({ steps, planDocs, plan, task, files, now }: { steps: readonly StepView[]; planDocs: StepDoc[] | ((step: StepView) => StepDoc[]); plan?: Research; task?: CanvasTask; files?: CanvasTaskFiles | null; now: number }) {
  /** What a step took so far, all its runs together. */
  const cost = (step: StepView): string => {
    const planned = plan && step.role ? stageCost(plan, step.role, now) : null
    if (planned) return [duration(planned.ms), planned.usage ? `${formatTokens(usageTotal(planned.usage))} tok` : ''].filter(Boolean).join(' · ')
    if (!task?.runs.some((r) => r.nodeId === step.id)) return ''
    const used = spent(task.runs.filter((r) => r.nodeId === step.id).map((r) => r.usage))
    return [step.node?.kind === 'watch_pr' ? '' : duration(workedFor(task, now, step.id)), used ? `${formatTokens(usageTotal(used))} tok` : ''].filter(Boolean).join(' · ')
  }
  const nodes = steps.flatMap((s) => (s.node ? [s.node] : []))
  const reports = (step: StepView): StepDoc[] =>
    (task?.runs ?? [])
      .filter((r) => r.nodeId === step.id)
      .flatMap((r) => {
        const text = files?.reports.find((f) => f.seq === r.seq)?.text
        return text ? [{ title: `第 ${r.seq} 次執行${r.result ? ` · ${RESULT_LABELS[r.result]}` : ''}`, body: text }] : []
      })
      .reverse()
  return (
    <section aria-label="步驟與交付物" className="flex flex-col">
      <h3 className="mb-1.5 text-sm font-semibold">步驟與交付物</h3>
      {steps.map((step) => {
        const docs = step.node ? reports(step) : typeof planDocs === 'function' ? planDocs(step) : planDocs
        const name = step.node ? step.node.deliverable?.name ?? (step.node.checks.includes('report') ? '報告' : '') : step.role && step.role !== 'intake' ? STAGE_FILES[step.role]!.filter((f) => f.endsWith('.md')).join('、') : step.label === '接單判斷' ? '' : '規格與計畫'
        return (
          <details key={step.id} data-canvas-step={step.id} className="border-t border-border">
            <summary className="flex cursor-pointer select-none flex-wrap items-center gap-x-3 gap-y-1 rounded-sm py-2.5 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
              <span className={cn('rounded-full px-2 py-0.5 text-xs', STEP_CLASS[step.state])}>{step.label}</span>
              <span className="min-w-0 flex-1 text-muted-foreground">{name}</span>
              <span className="text-xs tabular-nums text-muted-foreground">{cost(step)}</span>
              <span className={cn('text-xs', docs.some((d) => d.body) ? 'text-primary' : 'text-muted-foreground')}>
                {docs.some((d) => d.body) ? '閱讀' : STEP_STATE_LABELS[step.state] || '還沒開始'}
              </span>
            </summary>
            <div className="flex flex-col gap-2 pb-3">
              {docs.map((d, i) => (
                <details key={d.title} open={i === 0 && Boolean(d.body)} className="rounded-md border border-border px-3 py-2">
                  <summary className="cursor-pointer select-none rounded-sm text-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">{d.title}</summary>
                  {d.body ? <MarkdownContent source={d.body} compact className="mt-2" /> : <p className="mt-2 text-xs text-muted-foreground">還沒有內容。</p>}
                </details>
              ))}
              {step.node && !docs.length && <p className="text-xs text-muted-foreground">還沒有交付物。</p>}
              {step.node && <NodeFacts node={step.node} nodes={nodes} rounds={task?.placement?.rounds[step.id]} />}
            </div>
          </details>
        )
      })}
    </section>
  )
}

export function History({ runs, files, version = 1 }: { runs: NodeRun[]; files: CanvasTaskFiles | null; version?: number }) {
  if (runs.length === 0) return <p className="text-sm text-muted-foreground">還沒有步驟執行過。</p>
  return (
    <ol className="flex flex-col gap-2 text-sm">
      {[...runs].reverse().map((run) => {
        const report = files?.reports.find((r) => r.seq === run.seq)
        const usage = run.usage ? usageTotal(run.usage) : 0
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
              {run.restore && ' · 先還原鎖定的檔案'}
              {run.fixes ? ` · 換手前補做 ${run.fixes} 次` : ''}
              {run.reopened ? ` · 中斷後自動接續 ${run.reopened} 次` : ''}
              {version > 1 && ` · 規格 v${run.specVersion ?? 1}${run.verdict && (run.specVersion ?? 1) < version ? '（舊版，不算數）' : ''}`}
            </div>
            {report && (
              <details className="mt-1">
                <summary className="cursor-pointer select-none rounded-sm text-xs text-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">報告</summary>
                <MarkdownContent source={report.text} compact className="mt-1" />
              </details>
            )}
          </li>
        )
      })}
    </ol>
  )
}
