import { ChevronLeft, ChevronRight, ExternalLink, Loader2, SquareTerminal } from 'lucide-react'
import { useIsPresent } from 'motion/react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { MarkdownContent } from '@/components/markdown-content'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { Select } from '@/components/ui/select'
import { decidePipeline, listArtifacts, readArtifact, retroMember } from '@/lib/api'
import {
  CHILD_TEMPLATES,
  GATE_COPY,
  pipelineRow,
  STAGE_LABELS,
  STEP_LABELS,
  type ChildTemplate,
  type PipelineGateKind,
  type PipelineRun,
  type TaskPipeline,
} from '@/lib/pipeline'
import type { AgentSeat, BoardState, Task } from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage } from '../crew-parts'
import { memberName, StageCells } from './pipeline-parts'
import { RepliesReview } from './pipeline-replies'

type Action = Parameters<typeof decidePipeline>[0]['action']

/** Notes written at a gate survive closing the panel until the gate is decided or the page reloads (spec 等你處理). */
const drafts = new Map<string, string>()
/** Cards whose decision is still on its way to the host; outlives the panel so a reopened card stays locked. */
const deciding = new Set<string>()

const HISTORY_TAB = '__history'

const GATE_ACTIONS: Record<Exclude<PipelineGateKind, 'confirm_replies'>, { action: Action; label: string; primary?: boolean; needsNote?: boolean }[]> = {
  confirm_plan: [{ action: 'approve', label: '確認並繼續', primary: true }, { action: 'revise', label: '退回修改', needsNote: true }],
  rounds_exhausted: [{ action: 'more_round', label: '再給一輪', primary: true }, { action: 'replan', label: '回到規劃' }],
  check_failed: [{ action: 'retry_stage', label: '退回本階段', primary: true }, { action: 'force', label: '仍然繼續' }],
  no_report: [{ action: 'remind', label: '提醒它回報', primary: true }, { action: 'treat_done', label: '視為完成' }],
  member_missing: [{ action: 'assign', label: '指定並開始', primary: true }],
  launch_failed: [{ action: 'retry', label: '重試', primary: true }],
  watch_failed: [{ action: 'retry', label: '重試', primary: true }],
  flow_updated: [{ action: 'continue', label: '繼續到實作', primary: true }],
  confirm_split: [{ action: 'approve', label: '確認並建立子卡', primary: true }, { action: 'revise', label: '退回修改', needsNote: true }],
  child_dropped: [{ action: 'redispatch', label: '重新派這張', primary: true }, { action: 'skip', label: '不等它' }],
  integration_failed: [{ action: 'fix_cards', label: '開修正卡', primary: true }, { action: 'finish', label: '仍然結束' }],
  night_pr: [{ action: 'start_watch', label: '開始監聽 PR', primary: true }],
}

const NOTE_HINT: Partial<Record<PipelineGateKind, string>> = {
  confirm_plan: '有寫意見時，「確認並繼續」會把意見附給下一個階段；「退回修改」會送進規劃成員原本的 session，它改完再回到這裡。',
  rounds_exhausted: '意見會附給下一個 session。',
  check_failed: '「退回本階段」會把沒通過的原因與你的意見送進同一個 session。',
  no_report: '「提醒它回報」會把意見一起送進同一個 session。',
  confirm_split: '「退回修改」會送進拆分成員原本的 session，它改完再回到這裡。',
  integration_failed: '「開修正卡」會把意見交給拆分成員，它在 split.json 加上修正卡。',
}

/** Which artifacts a gate wants read first. */
function preferredDoc(p: TaskPipeline, names: string[]): string {
  const kind = p.gate?.kind
  if ((kind === 'confirm_plan' || kind === 'confirm_split') && names.includes('spec.md')) return 'spec.md'
  if (kind === 'integration_failed' && names.includes('integration.md')) return 'integration.md'
  const verify = names.filter((n) => /^(pr-)?verify-/.test(n)).sort()
  if ((kind === 'rounds_exhausted' || p.stage === 'verify') && verify.length) return verify[verify.length - 1]
  return HISTORY_TAB
}

function isPipelineDoc(name: string): boolean {
  return name === 'spec.md' || name === 'plan.md' || name === 'tests.md' || name === 'split.json' || name === 'integration.md' || /^verify-r\d+\.md$/.test(name) || /^pr-verify-\d+-r\d+\.md$/.test(name)
}

function docOrder(name: string): number {
  return ['spec.md', 'plan.md', 'tests.md', 'split.json', 'integration.md'].indexOf(name) + 1 || 10
}

function minutes(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60000))
  return m < 60 ? `${m} 分` : `${Math.floor(m / 60)} 小時 ${m % 60} 分`
}

/**
 * A pipeline card's side panel (spec 等你處理): what to read on the left, the decision on
 * the right. Without a gate it shows the stage history and where the card stands.
 */
export function PipelinePanel({
  task,
  board,
  seats,
  waitingIds,
  onNavigate,
  onOpenWorkspace,
  onClose,
  onLateError,
}: {
  task: Task
  board: BoardState
  seats: AgentSeat[]
  /** Pipeline cards waiting on the person, in list order: 等你 i / n. */
  waitingIds: string[]
  onNavigate: (taskId: string) => void
  onOpenWorkspace: (taskId: string) => void
  onClose: () => void
  /** A decision failed after the person moved to another card or closed the panel. */
  onLateError: (text: string) => void
}) {
  const p = task.pipeline
  const [openedGateAt, setOpenedGateAt] = useState<number | null>(p?.gate?.at ?? null)
  const [docs, setDocs] = useState<string[]>([])
  const [tab, setTab] = useState<string | null>(null)
  const [pending, setPending] = useState(() => new Set(deciding))
  const [error, setError] = useState<string | null>(null)
  const isPresent = useIsPresent()
  const shownId = useRef<string | null>(null)
  useEffect(() => { shownId.current = isPresent ? task.id : null }, [task.id, isPresent])
  useEffect(() => () => { shownId.current = null }, [])
  const busy = pending.has(task.id)

  useEffect(() => {
    setOpenedGateAt(task.pipeline?.gate?.at ?? null)
    setTab(null)
    setError(null)
  }, [task.id])

  const artifactKey = `${task.id}:${p?.history.length ?? 0}:${p?.gate?.at ?? 0}`
  useEffect(() => {
    let live = true
    void listArtifacts(task.id).then((list) => {
      if (!live) return
      setDocs(list.map((a) => a.name).filter(isPipelineDoc).sort((a, b) => docOrder(a) - docOrder(b) || a.localeCompare(b)))
    }).catch(() => { if (live) setDocs([]) })
    return () => { live = false }
  }, [artifactKey])

  if (!p) {
    return (
      <DialogShell title={task.title} description="這張卡已不在階段流程裡。" showHeader onClose={onClose} contentClassName="max-w-md" bodyClassName="space-y-3">
        <p className="text-sm text-muted-foreground">流程已停止或卡片被拖回待辦，它現在是一張一般卡片。</p>
      </DialogShell>
    )
  }

  const gate = p.phase === 'gate' ? p.gate : undefined
  const stale = openedGateAt !== null && gate?.at !== openedGateAt
  const activeTab = tab ?? preferredDoc(p, docs)
  const waitIndex = waitingIds.indexOf(task.id)
  const row = pipelineRow(task, board)!
  const stageName = STAGE_LABELS[p.stage] + (p.step ? `・${STEP_LABELS[p.step]}` : '')
  const draftKey = gate ? `${task.id}:${gate.at}` : ''

  const nextWaiting = (from: string) => {
    const at = waitingIds.indexOf(from)
    const rest = waitingIds.filter((id) => id !== from && !deciding.has(id))
    return rest.find((id) => waitingIds.indexOf(id) > at) ?? rest[0]
  }

  // A decision is sent and the panel moves on to the next waiting card at once, so several
  // cards can be decided in a row; the card it left stays locked until the host answers.
  const track = async (work: () => Promise<void>, moveOn: boolean) => {
    const id = task.id
    const title = task.title
    deciding.add(id)
    setPending(new Set(deciding))
    setError(null)
    const next = moveOn ? nextWaiting(id) : undefined
    if (next) onNavigate(next)
    try {
      await work()
      if (shownId.current !== id) return
      const after = moveOn ? nextWaiting(id) : undefined
      if (after) onNavigate(after)
      else onClose()
    } catch (e) {
      const text = errorMessage(e)
      if (shownId.current === id) setError(text)
      else if (shownId.current !== null) setError(`「${title}」沒有送出：${text}`)
      else onLateError(`「${title}」：${text}`)
    } finally {
      deciding.delete(id)
      if (shownId.current !== null) setPending(new Set(deciding))
    }
  }

  const decide = (action: Action, extra: { note?: string; memberId?: string; templates?: Record<string, ChildTemplate> } = {}) => track(
    async () => {
      await decidePipeline({ taskId: task.id, gateAt: gate?.at ?? 0, action, ...extra })
      if (draftKey) drafts.delete(draftKey)
    },
    action !== 'stop',
  )

  const nav = waitingIds.length > 0 && (
    <span className="flex items-center gap-1 text-xs text-muted-foreground">
      {waitIndex >= 0 ? `等你 ${waitIndex + 1} / ${waitingIds.length}` : `${waitingIds.length} 張等你`}
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        aria-label="上一張等你的流程卡"
        disabled={waitingIds.length < 2 && waitIndex >= 0}
        onClick={() => onNavigate(waitingIds[(Math.max(waitIndex, 0) - 1 + waitingIds.length) % waitingIds.length])}
      >
        <ChevronLeft />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className="size-6"
        aria-label="下一張等你的流程卡"
        disabled={waitingIds.length < 2 && waitIndex >= 0}
        onClick={() => onNavigate(waitingIds[(waitIndex + 1) % waitingIds.length])}
      >
        <ChevronRight />
      </Button>
    </span>
  )

  return (
    <DialogShell
      title={task.title}
      description={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>流程卡 · {stageName} · {memberName(seats, row.memberId)}{p.pr ? ` · PR #${p.pr.number}` : ''}</span>
          {nav}
          {task.worktreePath && (
            <Button variant="outline" size="sm" className="h-7" onClick={() => onOpenWorkspace(task.id)}>
              <SquareTerminal />前往工作區
            </Button>
          )}
        </span>
      }
      showHeader
      motionVariant="drawer"
      onClose={onClose}
      className="items-stretch justify-end p-0"
      contentClassName="h-full max-h-none w-[75vw] min-w-[min(100vw,640px)] max-w-[1040px] rounded-none border-y-0 border-r-0"
      bodyClassName="flex min-h-0 gap-0 p-0"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col border-r border-border/70">
        {stale && (
          <div role="status" className="flex items-center gap-2 border-b border-border/70 bg-primary/10 px-5 py-2 text-sm text-primary">
            <span className="flex-1">這個關卡已經處理，內容已換成最新狀態。</span>
            <Button variant="outline" size="sm" className="h-7" onClick={() => setOpenedGateAt(gate?.at ?? null)}>知道了</Button>
          </div>
        )}
        {gate?.kind === 'confirm_replies' && !stale ? (
          <RepliesReview task={task} gateAt={gate.at} busy={busy} onSend={(send) => track(send, true)} />
        ) : (
          <>
            <div role="tablist" aria-label="內容" className="flex shrink-0 gap-1 overflow-x-auto border-b border-border/70 px-4 py-2">
              {[...docs, HISTORY_TAB].map((name) => (
                <button
                  key={name}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === name}
                  onClick={() => setTab(name)}
                  className={cn(
                    'h-7 shrink-0 rounded-md px-2.5 text-xs outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                    activeTab === name ? 'bg-accent text-foreground' : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {name === HISTORY_TAB ? '階段紀錄' : name}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              {activeTab === HISTORY_TAB ? <History task={task} seats={seats} /> : <DocView taskId={task.id} name={activeTab} version={artifactKey} />}
            </div>
          </>
        )}
      </div>
      <aside className="flex w-80 shrink-0 flex-col gap-4 overflow-y-auto px-5 py-4">
        <StageCells row={row} />
        {gate && !stale ? (
          gate.kind === 'confirm_replies' ? (
            <p className="text-sm text-muted-foreground">{GATE_COPY.confirm_replies.next}</p>
          ) : (
            <GateDecision
              key={draftKey}
              task={task}
              kind={gate.kind}
              reason={gate.reason}
              files={gate.files}
              board={board}
              seats={seats}
              draftKey={draftKey}
              busy={busy}
              onDecide={decide}
            />
          )
        ) : (
          <Standing task={task} board={board} seats={seats} />
        )}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <div className="mt-auto border-t border-border/70 pt-3">
          <Button variant="ghost" size="sm" className="text-destructive" disabled={busy || p.phase === 'ended'} onClick={() => void decide('stop')}>
            停止流程
          </Button>
          <p className="mt-1 text-xs text-muted-foreground">停止後卡片留在原欄位，變回一般卡片；session 與 worktree 不動。</p>
        </div>
      </aside>
    </DialogShell>
  )
}

function GateDecision({
  task,
  kind,
  reason,
  files,
  board,
  seats,
  draftKey,
  busy,
  onDecide,
}: {
  task: Task
  kind: Exclude<PipelineGateKind, 'confirm_replies'>
  reason?: string
  files?: string[]
  board: BoardState
  seats: AgentSeat[]
  draftKey: string
  busy: boolean
  onDecide: (action: Action, extra?: { note?: string; memberId?: string; templates?: Record<string, ChildTemplate> }) => Promise<void>
}) {
  const [note, setNote] = useState(drafts.get(draftKey) ?? '')
  const [memberId, setMemberId] = useState(seats[0]?.id ?? '')
  const items = task.pipeline?.master?.items ?? []
  const [templates, setTemplates] = useState<Record<string, ChildTemplate>>(() => Object.fromEntries(items.map((i) => [i.key, i.template])))
  const copy = GATE_COPY[kind]
  const p = task.pipeline!
  const actions = GATE_ACTIONS[kind].filter((a) => (a.action !== 'replan' || p.stages.includes('plan')) && (a.action !== 'force' || p.stage !== 'split'))
  const withNote = kind in NOTE_HINT

  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <p className="font-semibold text-warning">等你：{copy.title}</p>
        {reason && <p className="text-sm text-foreground">{reason}</p>}
        {files && files.length > 0 && (
          <ul className="space-y-0.5 text-xs text-muted-foreground">
            {kind !== 'child_dropped' && files.map((f) => <li key={f} className="truncate font-mono">{f}</li>)}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">{copy.next}</p>
      </div>
      {kind === 'confirm_split' && (
        <div className="space-y-1.5">
          <span className="block text-sm font-medium">子卡（{items.length} 張）</span>
          <ul className="space-y-1.5">
            {items.map((item) => (
              <li key={item.key} className="space-y-1 rounded-md border border-border/70 px-2.5 py-2">
                <p className="truncate text-sm">{item.title}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {item.projectPath.split(/[\\/]/).pop()}{item.after.length ? ` · 等 ${item.after.join('、')}` : ''}
                </p>
                <Select
                  aria-label={`${item.title}的流程範本`}
                  value={templates[item.key] ?? item.template}
                  disabled={busy}
                  onChange={(v) => setTemplates((prev) => ({ ...prev, [item.key]: v as ChildTemplate }))}
                  options={(Object.keys(CHILD_TEMPLATES) as ChildTemplate[]).map((t) => ({ value: t, label: CHILD_TEMPLATES[t].label }))}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      {kind === 'child_dropped' && files && (
        <p className="text-xs text-muted-foreground">{files.length} 張子卡離開了流程（被停止或拖回待辦）。</p>
      )}
      {kind === 'member_missing' && (
        <label className="block space-y-1.5">
          <span className="block text-sm font-medium">接手的成員</span>
          <Select aria-label="接手的成員" value={memberId} onChange={setMemberId} options={seats.map((s) => ({ value: s.id, label: s.name }))} />
        </label>
      )}
      {withNote && (
        <label className="block space-y-1.5">
          <span className="block text-sm font-medium">意見（選填）</span>
          <textarea
            className={cn(fieldClass, 'min-h-28 resize-y')}
            value={note}
            disabled={busy}
            onChange={(e) => { setNote(e.target.value); drafts.set(draftKey, e.target.value) }}
            placeholder="會送給接手的成員"
          />
          <span className="block text-xs text-muted-foreground">{NOTE_HINT[kind]}</span>
        </label>
      )}
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <Button
            key={a.action}
            variant={a.primary ? 'default' : 'outline'}
            size="sm"
            disabled={busy || (a.needsNote && !note.trim()) || (a.action === 'assign' && !memberId)}
            title={a.needsNote && !note.trim() ? '寫下要它改什麼' : undefined}
            onClick={() => void onDecide(a.action, {
              ...(note.trim() ? { note: note.trim() } : {}),
              ...(a.action === 'assign' ? { memberId } : {}),
              ...(kind === 'confirm_split' && a.action === 'approve' ? { templates } : {}),
            })}
          >
            {busy && a.primary && <Loader2 className="animate-spin" />}
            {a.label}
          </Button>
        ))}
      </div>
    </div>
  )
}

/** Where a card without a gate stands. */
function Standing({ task, board, seats }: { task: Task; board: BoardState; seats: AgentSeat[] }) {
  const p = task.pipeline!
  const row = pipelineRow(task, board)!
  return (
    <div className="space-y-2 text-sm">
      <p className="font-semibold">{row.status}</p>
      <p className="text-muted-foreground">
        {p.phase === 'running' && `${memberName(seats, row.memberId)} 正在處理。它回報後結束回合，系統檢查完成條件再交給下一個成員。`}
        {p.phase === 'waiting_slot' && `${memberName(seats, row.memberId)} 目前滿額，空出名額就會自動接手。`}
        {p.phase === 'watching' && '系統在背景監聽 PR，有新的 review comment、base 變動、合併或關閉時接手處理。'}
        {p.phase === 'ended' && '流程已結束，卡片的 CLI、模型與成員已還原。'}
        {p.phase === 'scheduled' && '排進今晚：按下班派工才開始。'}
        {p.phase === 'waiting_deps' && '前置子卡還沒完成：另一個專案的前置開出 PR、同一個專案的前置流程結束，這張就開始。'}
        {p.phase === 'waiting_children' && '子卡正在各自走流程。每張都開了 PR，系統就開始整合驗收。'}
      </p>
      {p.kind === 'master' && <ChildList task={task} board={board} />}
      {p.autoApproved?.length ? <p className="text-xs text-muted-foreground">夜班已放行：{p.autoApproved.join('、')}</p> : null}
      {p.pr?.url && (
        <a href={p.pr.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
          PR #{p.pr.number}<ExternalLink className="size-3.5" />
        </a>
      )}
      <p className="text-xs text-muted-foreground">
        {p.kind === 'master' ? (p.confirmPlan ? '拆分後等你確認' : '拆分後直接建卡') : <>輪數 {p.round} / {p.maxRounds}</>}{p.kind === 'master' ? '' : p.stages.includes('plan') ? (p.confirmPlan ? ' · 規劃後等你確認' : ' · 規劃後直接繼續') : ' · 沒有規劃階段'}
      </p>
    </div>
  )
}

function ChildList({ task, board }: { task: Task; board: BoardState }) {
  const p = task.pipeline!
  const ids = p.master?.childIds ?? {}
  const all = [...board.backlog, ...board.in_progress, ...board.done]
  const items = (p.master?.items ?? []).filter((i) => ids[i.key])
  if (!items.length) return null
  return (
    <div className="space-y-1.5">
      <p className={SECTION_LABEL}>子卡</p>
      <ul className="space-y-1">
        {items.map((item) => {
          const child = all.find((t) => t.id === ids[item.key])
          const status = child ? pipelineRow(child, board)?.status ?? '不在流程' : '已刪除'
          return (
            <li key={item.key} className="flex min-w-0 items-center gap-2 text-xs">
              <span className="min-w-0 flex-1 truncate">{child?.title ?? item.title}</span>
              <span className="shrink-0 text-muted-foreground">{p.master?.skipped?.includes(ids[item.key]) ? '不等它' : status}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function runTitle(run: PipelineRun): string {
  return STAGE_LABELS[run.stage] + (run.step ? `・${STEP_LABELS[run.step]}` : '')
}

const RESULT: Record<NonNullable<PipelineRun['result']>, string> = {
  passed: '完成',
  failed: '未通過',
  returned: '退回',
  stopped: '停止',
}

function History({ task, seats }: { task: Task; seats: AgentSeat[] }) {
  const p = task.pipeline!
  const [retrying, setRetrying] = useState<string | null>(null)
  if (!p.history.length) return <p className="text-sm text-muted-foreground">還沒有階段開始。</p>
  return (
    <div className="space-y-4">
      <p className={SECTION_LABEL}>階段</p>
      <ol className="space-y-2">
        {p.history.map((run) => {
          const name = memberName(seats, run.memberId)
          const took = (run.endedAt ?? Date.now()) - run.startedAt
          return (
            <li key={run.id} className="flex items-start gap-3 rounded-md border border-border/70 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate">
                  {runTitle(run)}
                  {run.round > 1 && (run.stage === 'implement' || run.stage === 'verify') ? ` · 第 ${run.round} 輪` : ''}
                  <span className="text-muted-foreground"> · {name}</span>
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {[
                    run.endedAt ? (run.result ? RESULT[run.result] : '結束') : '進行中',
                    run.verdict ? (run.verdict === 'pass' ? '驗收通過' : '驗收未通過') : null,
                    run.commits ? `${run.commits} 個 commit` : null,
                    run.reports?.length ? run.reports.join('、') : null,
                    minutes(took),
                  ].filter(Boolean).join(' · ')}
                </p>
              </div>
              <RetroMark
                run={run}
                retrying={retrying === run.id}
                onRetry={() => {
                  if (!run.memberId) return
                  setRetrying(run.id)
                  void retroMember({ agentId: run.memberId, taskId: task.id, runId: run.id }).finally(() => setRetrying(null))
                }}
              />
            </li>
          )
        })}
      </ol>
    </div>
  )
}

function RetroMark({ run, retrying, onRetry }: { run: PipelineRun; retrying: boolean; onRetry: () => void }) {
  if (run.retroDeferred) return <span className="shrink-0 text-xs text-muted-foreground">覆盤待下一段</span>
  if (!run.retro) return null
  if (run.retro.state === 'running' || retrying) return <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground"><Loader2 className="size-3 animate-spin" />覆盤中</span>
  if (run.retro.state === 'done') return <span className="shrink-0 text-xs text-muted-foreground">已覆盤{run.retro.version ? ` · v${run.retro.version}` : ''}</span>
  return (
    <Button variant="outline" size="sm" className="h-7 shrink-0 text-destructive" title={run.retro.error} onClick={onRetry}>
      覆盤失敗，重試
    </Button>
  )
}

function DocView({ taskId, name, version }: { taskId: string; name: string; version: string }) {
  const [state, setState] = useState<{ text: string; truncated?: boolean } | 'loading' | 'missing'>('loading')
  const key = useMemo(() => `${taskId}:${name}:${version}`, [taskId, name, version])
  useEffect(() => {
    let live = true
    setState('loading')
    void readArtifact(taskId, name).then((doc) => {
      if (!live) return
      setState(doc?.text !== undefined ? { text: doc.text, truncated: doc.truncated } : 'missing')
    }).catch(() => { if (live) setState('missing') })
    return () => { live = false }
  }, [key])
  if (state === 'loading') return <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />讀取中…</p>
  if (state === 'missing') return <p className="text-sm text-muted-foreground">讀不到 {name}。</p>
  return (
    <div className="space-y-2">
      <MarkdownContent source={name.endsWith('.json') ? `\`\`\`json\n${state.text}\n\`\`\`` : state.text} className="bg-transparent p-0 text-foreground" />
      {state.truncated && <p className="text-xs text-muted-foreground">內容太長，只顯示前面一部分。</p>}
    </div>
  )
}
