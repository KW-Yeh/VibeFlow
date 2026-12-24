import { X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { SCOPE_LABELS, SESSIONLESS, adjustSessionKey, currentNode, currentRun, nodeSessionKey, researchSessionKey } from '../../../packages/core/src/canvas'
import { currentVersion } from '../../../packages/core/src/canvas-adjust'
import { AttentionFailureLine } from '@/components/attention-failure-line'
import { AttentionItemView } from '@/components/attention-item-view'
import { ADJUST_FIELD_ID, AdjustBox, FlowPicker, SpecVersions, useSpecVersions } from '@/components/canvas/adjust-panel'
import { CanvasDecisionBar } from '@/components/canvas/canvas-decision-bar'
import { CanvasPrChip, canvasTaskHasPr } from '@/components/canvas/canvas-pr'
import { CanvasTerminals, type PoolEntry } from '@/components/canvas/canvas-terminals'
import { PlanPane } from '@/components/canvas/plan-pane'
import type { DrawerTab, OpenItem } from '@/components/canvas/task-row'
import { History, StepList } from '@/components/canvas/task-steps'
import { RangeDiffContent } from '@/components/commit-diff'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { HoldButton } from '@/components/ui/hold-button'
import { IconButton } from '@/components/ui/icon-button'
import { Select } from '@/components/ui/select'
import { canvasApi } from '@/lib/api'
import { useAttention } from '@/lib/attention-context'
import { backTargets, canvasAttentionItem, findItem, statusLine, stepsOf, tasteScoringLabel, typeLabel, type CanvasDecisions, type FactoryItem } from '@/lib/canvas-view'
import { TASTE_KINDS, useTasteEntries } from '@/lib/taste-attention'
import type { CanvasState, CanvasTask, CanvasTaskFiles } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

const TAB_LABELS: Record<DrawerTab, string> = { info: '概覽', terminal: 'Terminal', diff: 'Git diff', history: '歷程', taste: '品味' }

function tabsOf(item: FactoryItem): DrawerTab[] {
  if (item.kind === 'plan') return ['info', 'terminal']
  return ['info', 'terminal', 'diff', 'history', ...(item.task.status === 'done' ? ['taste' as const] : [])]
}

const ENTRY_STATUS: Record<string, string> = {
  candidate: '候選',
  proposed: '提案中',
  approved: '已採用',
  promoted: '已升級',
  rejected: '已拒絕',
  retired: '已退役',
}

function TastePane({ task }: { task: CanvasTask }) {
  const taste = useTasteEntries()
  const { items, perform, settledKeys, failure } = useAttention()
  const mine = taste.filter(({ entry }) => !entry.mergedInto && entry.evidence.some((e) => e.taskId === task.id))
  const proposals = items.filter((i) => i.kind === TASTE_KINDS.proposal && i.taskId === task.id)
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p data-canvas-output-scoring={task.tasteScoring ?? 'none'} className="text-muted-foreground">{tasteScoringLabel(task)}</p>
      {proposals.map((item) => (
        <div key={item.key} className="space-y-1 rounded-md border border-warning/40 bg-warning/10 p-2">
          <AttentionItemView
            item={item}
            compact
            showDetails
            locked={settledKeys.has(item.key) && failure?.itemKey !== item.key}
            onPerform={(action, value) => perform(item, action, value)}
          />
          <AttentionFailureLine itemKey={item.key} />
        </div>
      ))}
      {mine.length === 0 ? (
        <p className="text-xs text-muted-foreground">沒有出處是這個任務的品味候選。</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {mine.map(({ entry }) => (
            <li key={entry.id} className="rounded-md border border-border px-3 py-2">
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 font-medium">{entry.statement}</span>
                <span className="shrink-0 rounded-full bg-muted px-2 py-px text-[11px] text-muted-foreground">{ENTRY_STATUS[entry.status] ?? entry.status}</span>
              </div>
              {entry.why && <p className="mt-1 text-xs text-muted-foreground">{entry.why}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A running task's change so far; a finished one's comes from its branch or PR. */
function LiveDiff({ task }: { task: CanvasTask }) {
  const [diff, setDiff] = useState<string | null | undefined>(undefined)
  const { id } = task
  const progress = task.runs.length + (task.runs.at(-1)?.endedAt ?? 0)
  useEffect(() => {
    let active = true
    void canvasApi()?.taskDiff(id).then((d) => { if (active) setDiff(d) }, () => { if (active) setDiff(null) })
    return () => {
      active = false
    }
  }, [id, progress])
  if (!task.provisionedAt) return <p className="text-sm text-muted-foreground">還沒開始，沒有變動。</p>
  if (diff === undefined) return <p className="text-sm text-muted-foreground">讀取中…</p>
  return diff ? <pre className="overflow-x-auto whitespace-pre text-xs">{diff}</pre> : <p className="text-sm text-muted-foreground">分支上還沒有變動。</p>
}

function canJoinNight(task: CanvasTask, state: CanvasState): boolean {
  if (task.adjustment) return false
  if (task.status === 'confirmed') return state.templates.some((t) => t.id === task.suggestedLoop)
  const node = currentNode(task)
  if (task.status === 'running') return Boolean(node && node.kind !== 'watch_pr' && node.kind !== 'finish')
  return task.status === 'queued'
}

function TaskActions({ task, state, onOpen, onClose }: { task: CanvasTask; state: CanvasState; onOpen: OpenItem; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [loop, setLoop] = useState('')
  const [backOpen, setBackOpen] = useState(false)
  const [backTo, setBackTo] = useState('')
  const [backNote, setBackNote] = useState('')
  const act = (run: () => Promise<unknown> | undefined) => {
    setBusy(true)
    setError(null)
    Promise.resolve(run())
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false))
  }
  const targets = backTargets(task)
  const moving = task.status === 'running' || task.status === 'waiting' || task.status === 'queued'
  const suggested = state.templates.some((t) => t.id === task.suggestedLoop) ? task.suggestedLoop! : ''
  const chosen = loop || suggested

  return (
    <section aria-label="任務操作" className="flex flex-col gap-2 border-t border-border pt-4">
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
            <select aria-label="退回到哪個步驟" value={backTo} onChange={(e) => setBackTo(e.target.value)} className={cn(fieldClass, 'h-8 px-2 py-1 text-sm')}>
              <option value="">選一個步驟</option>
              {targets.map((n) => <option key={n.id} value={n.id}>{n.name}</option>)}
            </select>
          </label>
          <textarea aria-label="退回的意見" rows={2} value={backNote} onChange={(e) => setBackNote(e.target.value)} placeholder="附上意見（會放進那個步驟的第一則訊息）" className={cn(fieldClass, 'text-sm')} />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setBackOpen(false)}>取消</Button>
            <Button type="submit" size="sm" disabled={!backTo || busy}>退回</Button>
          </div>
        </form>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {task.status === 'confirmed' && !task.adjustment && (
          <>
            <Select
              aria-label="用哪個流程開始"
              value={chosen}
              disabled={busy}
              onChange={setLoop}
              className={cn(fieldClass, 'h-8 w-40 px-2 py-1 text-sm')}
              options={[...(chosen ? [] : [{ value: '', label: '選流程' }]), ...state.templates.map((t) => ({ value: t.id, label: t.name }))]}
            />
            <Button size="sm" disabled={busy || !chosen} onClick={() => act(() => canvasApi()?.place({ taskId: task.id, templateId: chosen }))}>開始</Button>
          </>
        )}
        {(task.night && !task.night.afterStep || task.placement?.queued === 'held') && !task.adjustment && (
          <Button size="sm" disabled={busy} onClick={() => act(() => canvasApi()?.nightStartNow(task.id))}>{task.night ? '現在開始' : '開始'}</Button>
        )}
        {task.night ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => canvasApi()?.nightRemove(task.id))}>{task.night.afterStep ? '取消排進夜班' : '移出夜班'}</Button>
        ) : canJoinNight(task, state) && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => canvasApi()?.nightAdd({ taskId: task.id, ...(task.status === 'confirmed' ? { templateId: chosen } : {}) }))}>{task.status === 'running' ? '做完這一步後排進夜班' : '排進夜班'}</Button>
        )}
        {(task.status === 'running' || task.status === 'waiting') && !task.night && (
          <>
            <Button size="sm" variant="outline" disabled={busy || Boolean(task.adjustment)} onClick={() => act(() => canvasApi()?.rerun(task.id))}>重跑這一步</Button>
            <Button size="sm" variant="outline" disabled={busy || targets.length === 0 || Boolean(task.adjustment)} onClick={() => setBackOpen((v) => !v)}>退回到…</Button>
          </>
        )}
        {state.researches.some((r) => r.id === task.researchId) && (
          <Button size="sm" variant="ghost" onClick={() => onOpen(task.researchId!)}>看原本的規劃</Button>
        )}
        <span className="flex-1" />
        {moving && (
          <HoldButton
            onConfirm={() => act(() => canvasApi()?.stop(task.id))}
            disabled={busy}
            title="按住以停止：結束 session，任務回到「待開始」，branch 與 worktree 保留"
            className="relative h-8 overflow-hidden rounded-lg border border-destructive/50 px-3 text-sm text-destructive outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          >
            停止
          </HoldButton>
        )}
        {task.status === 'confirmed' && (
          <HoldButton
            onConfirm={() => act(async () => {
              if (task.worktreePath) await canvasApi()?.unplace(task.id)
              await canvasApi()?.deleteTask(task.id)
              onClose()
            })}
            disabled={busy}
            title="按住以刪除這張任務與它的 worktree；分支上已經有變動時不會刪除"
            className="relative h-8 overflow-hidden rounded-lg border border-destructive/50 px-3 text-sm text-destructive outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          >
            刪除任務
          </HoldButton>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  )
}

function TaskPane({ item, task, state, files, open, onOpen, onClose }: { item: FactoryItem; task: CanvasTask; state: CanvasState; files: CanvasTaskFiles | null; open: boolean; onOpen: OpenItem; onClose: () => void }) {
  const versions = useSpecVersions(task, open)
  const size = task.approval?.size
  return (
    <div className="flex flex-col gap-6">
      <section aria-label="流程" className="flex flex-col gap-2 rounded-lg bg-card px-4 py-3 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <strong className="text-base">{typeLabel(item, state.templates)}</strong>
          {size && <span className="text-muted-foreground">範圍{SCOPE_LABELS[size]}</span>}
          {task.placement && <span className="text-xs text-muted-foreground">流程 v{task.placement.version}</span>}
        </div>
        {task.kindReason && <p><span className="text-muted-foreground">為什麼選這個：</span>{task.kindReason}</p>}
        {task.approval?.by === 'auto' && <p><span className="text-muted-foreground">規格自動通過：</span>{task.approval.reason}</p>}
        {task.launchError && task.status !== 'waiting' && <p className="text-destructive">{task.launchError}</p>}
        <FlowPicker task={task} blocker={versions?.flowBlocker} />
      </section>
      <div className="flex flex-col gap-3">
        <AdjustBox key={task.status === 'done' ? 'done' : 'live'} task={task} onOpenResearch={onOpen} />
        <SpecVersions task={task} data={versions} />
      </div>
      <StepList
        steps={task.researchId ? stepsOf(item, state.templates) : [{ id: 'plan', label: '規格', state: 'done' }, ...stepsOf(item, state.templates)]}
        planDocs={[
          ...(task.note ? [{ title: '這張任務的範圍', body: task.note }] : []),
          ...(task.criteria?.length ? [{ title: '這張負責的驗收條件', body: task.criteria.join('、') }] : []),
          { title: 'spec.md', body: files?.spec },
          { title: 'plan.md', body: files?.plan },
          { title: '驗收條件', body: files?.criteria },
        ]}
        task={task}
        files={files}
      />
      {task.status !== 'done' && <TaskActions task={task} state={state} onOpen={onOpen} onClose={onClose} />}
    </div>
  )
}

interface TerminalView {
  entry: PoolEntry | null
  note: string
  /** Why there is nothing to show. */
  empty: string
  readOnly: boolean
  /** While a change is assessed: the other session one can look at. */
  other?: string
}

function terminalOf(item: FactoryItem, tasks: readonly CanvasTask[], assessor: boolean): TerminalView {
  if (item.kind === 'plan') {
    const { plan } = item
    return {
      entry: plan.sessionClosed ? null : { key: researchSessionKey(plan.id), ownerId: plan.id },
      note: `目前步驟：${plan.kind === 'investigation' ? '調查' : '規劃'}。只能讀專案，不會改程式碼。`,
      empty: '規格確認後，對話已關閉。在「概覽」按「追問」，可以接回原本的對話。',
      readOnly: false,
    }
  }
  const { task } = item
  const run = currentRun(task)
  const step = run && !run.endedAt ? { key: nodeSessionKey(task.id, run.seq), ownerId: task.id } : null
  if (task.adjustment) {
    const assessing = { key: adjustSessionKey(task.id, task.adjustment.n), ownerId: task.id }
    if (!step || assessor) return { entry: assessing, note: '正在評估調整。這是評估用的 session。', empty: '', readOnly: false, ...(step ? { other: '看暫停的步驟' } : {}) }
    return { entry: step, note: `正在評估調整，「${run!.nodeName}」已暫停，只能看，不接受輸入。`, empty: '', readOnly: true, other: '看評估的 session' }
  }
  const node = currentNode(task)
  if (step && node && !SESSIONLESS.includes(node.kind)) return { entry: step, note: `目前步驟：${run!.nodeName}。換到下一步時，會自動切到新的 session。`, empty: '', readOnly: false }
  const empty = task.status === 'done'
    ? '任務已完成，session 都已結束。每一步的報告在「概覽」與「歷程」。'
    : task.status === 'queued' || task.status === 'confirmed'
      ? `還沒開始：${statusLine(item, tasks, Date.now())}。開始後這裡會顯示目前步驟的 session。`
      : node?.kind === 'confirm'
        ? `「${node.name}」等你決定，沒有 session。`
        : task.status === 'waiting' ? '目前沒有執行中的 session。處理上方的事項後會繼續。' : '正在準備 session…'
  return { entry: null, note: '', empty, readOnly: false }
}

/**
 * One drawer for every item. It stays mounted while closed, so terminals and
 * unsent text survive closing it, switching tabs and widening it.
 */
export function TaskDrawer({ state, selected, tab: asked, visible, decisions, onOpen, onClose, connected }: {
  state: CanvasState
  selected: string | null
  tab: DrawerTab
  visible: boolean
  decisions: CanvasDecisions
  onOpen: OpenItem
  onClose: () => void
  connected: boolean
}) {
  const [kept, setKept] = useState<string | null>(null)
  useEffect(() => { if (selected) setKept(selected) }, [selected])
  const item = findItem(state, selected ?? kept)
  const open = visible && Boolean(selected) && Boolean(item) && item?.id === selected
  const tabs = item ? tabsOf(item) : []
  const tab = tabs.includes(asked) ? asked : 'info'
  const [full, setFull] = useState(false)
  const [assessor, setAssessor] = useState(false)
  const [files, setFiles] = useState<CanvasTaskFiles | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const task = item?.kind === 'task' ? item.task : null
  const taskId = task?.id
  const id = item?.id

  useEffect(() => {
    setAssessor(false)
    setFull(false)
    setFiles(null)
  }, [id])
  useEffect(() => { if (tab !== 'terminal') setFull(false) }, [tab])
  useEffect(() => { if (open && tab === 'info') heading.current?.focus({ preventScroll: true }) }, [open, id])

  const progress = task ? `${task.runs.length}:${task.runs.at(-1)?.endedAt ?? 0}:${task.runs.at(-1)?.reportedAt ?? 0}:${currentVersion(task)}` : ''
  useEffect(() => {
    const api = canvasApi()
    if (!api || !taskId || !open) return
    let active = true
    void api.taskFiles(taskId).then((f) => { if (active) setFiles(f) }, () => { if (active) setFiles(null) })
    return () => {
      active = false
    }
  }, [taskId, open, progress])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return
      const target = event.target as Element | null
      if (target?.closest('.xterm') || document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  const live = useMemo(() => {
    const keys = new Set<string>()
    for (const r of state.researches) if (!r.sessionClosed) keys.add(researchSessionKey(r.id))
    for (const t of state.tasks) {
      const run = t.runs[t.runs.length - 1]
      if (run && !run.endedAt) keys.add(nodeSessionKey(t.id, run.seq))
      if (t.adjustment) keys.add(adjustSessionKey(t.id, t.adjustment.n))
    }
    return keys
  }, [state.researches, state.tasks])
  const terminal = item ? terminalOf(item, state.tasks, assessor) : null
  const key = terminal?.entry?.key ?? null
  const current = useMemo<PoolEntry | null>(() => (key && id ? { key, ownerId: id } : null), [key, id])

  const waiting = task ? canvasAttentionItem(task, decisions) : null
  const toAdjust = () => {
    if (!item) return
    onOpen(item.id, 'info')
    requestAnimationFrame(() => document.getElementById(ADJUST_FIELD_ID)?.focus())
  }

  return (
    <aside
      aria-label={item ? `任務：${item.title}` : '任務'}
      data-canvas-drawer={item?.kind ?? 'none'}
      className={cn(
        'inset-y-0 right-0 flex w-full flex-col border-l border-border bg-background shadow-2xl',
        full && tab === 'terminal' ? 'fixed z-40' : cn('absolute z-20', tab === 'terminal' ? 'max-w-[960px]' : 'max-w-[600px]'),
        !open && 'hidden'
      )}
    >
      {item && (
        <div className="flex shrink-0 flex-col gap-2 border-b border-border px-4 pb-2 pt-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <h2 ref={heading} tabIndex={-1} className="break-words text-lg font-semibold outline-none">{item.title}</h2>
              <div className="break-words text-xs text-muted-foreground">
                {typeLabel(item, state.templates)} · {item.projectName} · {statusLine(item, state.tasks, Date.now())}{task?.branch ? ` · ${task.branch}` : ''}
              </div>
            </div>
            <IconButton aria-label="關閉側邊欄" onClick={onClose}><X className="size-4" /></IconButton>
          </div>
          {open && task && canvasTaskHasPr(task) && <CanvasPrChip key={task.id} task={task} />}
          <div className="flex flex-wrap items-center gap-1">
            <div role="tablist" aria-label="任務內容" className="flex flex-wrap gap-1">
              {tabs.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => onOpen(item.id, t)}
                  className={cn('rounded-sm px-2 py-1 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', tab === t ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
                >
                  {TAB_LABELS[t]}
                </button>
              ))}
            </div>
            <span className="flex-1" />
            {tab === 'terminal' && <Button size="sm" variant="ghost" onClick={() => setFull((v) => !v)}>{full ? '縮回側邊欄' : '展開全螢幕'}</Button>}
          </div>
        </div>
      )}
      {item && waiting && (
        <fieldset disabled={!connected} className="contents">
          <CanvasDecisionBar item={waiting} message={task?.waiting?.message} request={task?.waiting?.request?.text} onOpenTerminal={() => onOpen(item.id, 'terminal')} />
        </fieldset>
      )}
      <div className={cn('flex min-h-0 flex-1 flex-col', tab !== 'terminal' && 'hidden')}>
        <CanvasTerminals
          current={current}
          live={live}
          visible={open && tab === 'terminal'}
          empty={terminal?.empty ?? ''}
          readOnly={terminal?.readOnly || !connected}
          toolbar={
            <>
              <span data-canvas-terminal-note className="min-w-0 flex-1 text-xs text-muted-foreground">{terminal?.note}</span>
              {terminal?.other && <Button size="sm" variant="ghost" className="shrink-0" onClick={() => setAssessor((v) => !v)}>{terminal.other}</Button>}
            </>
          }
        />
        {current && (
          <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-t border-border px-4 py-2">
            <span className="min-w-0 flex-[1_1_240px] text-xs text-muted-foreground">這裡適合回答問題或提示做法。在這裡輸入不會更新規格，要改需求請用「追加或調整」。</span>
            <Button size="sm" variant="outline" onClick={toAdjust}>追加或調整</Button>
          </div>
        )}
      </div>
      {item && (
        <div className={cn('min-h-0 flex-1 overflow-y-auto px-4 py-4', tab === 'terminal' && 'hidden')}>
          <fieldset disabled={!connected} className={cn('min-w-0', tab !== 'info' && 'hidden')}>
            {item.kind === 'plan'
              ? <PlanPane key={item.id} plan={item.plan} state={state} open={open} onOpen={onOpen} onClose={onClose} />
              : <TaskPane key={item.id} item={item} task={item.task} state={state} files={files} open={open} onOpen={onOpen} onClose={onClose} />}
          </fieldset>
          {open && task && tab === 'diff' && (task.status === 'done' ? <RangeDiffContent key={task.id} taskId={task.id} prNumber={task.pr?.number} /> : <LiveDiff key={task.id} task={task} />)}
          {task && tab === 'history' && <History runs={task.runs} files={files} version={currentVersion(task)} />}
          {task && tab === 'taste' && <TastePane task={task} />}
        </div>
      )}
    </aside>
  )
}
