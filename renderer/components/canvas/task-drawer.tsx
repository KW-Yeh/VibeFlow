import { ExternalLink, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'

import { orderOf, planUsages, STAGE_LABELS, stageOf } from '../../../packages/core/src/canvas-stages'
import { SCOPE_LABELS, SESSIONLESS, adjustSessionKey, currentNode, currentRun, inCloud, nodeSessionKey, researchSessionKey } from '../../../packages/core/src/canvas'
import { currentVersion } from '../../../packages/core/src/canvas-adjust'
import { AttentionFailureLine } from '@/components/attention-failure-line'
import { AttentionItemView } from '@/components/attention-item-view'
import { ArtifactsContent, type ArtifactSource } from '@/components/artifacts-view'
import { ADJUST_FIELD_ID, AdjustBox, FlowPicker, SpecVersions, useSpecVersions } from '@/components/canvas/adjust-panel'
import { CanvasDecisionBar } from '@/components/canvas/canvas-decision-bar'
import { CanvasPrChip, canvasTaskHasPr } from '@/components/canvas/canvas-pr'
import { CanvasTerminals, type PoolEntry } from '@/components/canvas/canvas-terminals'
import { AGENT_LABELS, CloudSelect } from '@/components/canvas/cloud-select'
import { PlanPane } from '@/components/canvas/plan-pane'
import type { DrawerTab, OpenItem } from '@/components/canvas/task-row'
import { History, StepList } from '@/components/canvas/task-steps'
import { RangeDiffContent } from '@/components/commit-diff'
import { TaskProgressDetail, formatTokens, usageTotal } from '@/components/task-progress'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { HoldButton } from '@/components/ui/hold-button'
import { IconButton } from '@/components/ui/icon-button'
import { Select } from '@/components/ui/select'
import { canvasApi, openExternal } from '@/lib/api'
import { useAttention } from '@/lib/attention-context'
import {
  LEFT_WORK, attentionOf, backTargets, cloudSessionOf, duration, findItem, leftWork, sessionOf, spent, statusLine, stepsOf, tasteScoringLabel, typeLabel, workedFor, type CanvasDecisions, type FactoryItem,
} from '@/lib/canvas-view'
import { TASTE_KINDS, useTasteEntries } from '@/lib/taste-attention'
import type { CanvasState, CanvasTask, CanvasTaskFiles, TaskArtifact, TaskProgress } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { useSessionProgress } from '@/lib/use-session-progress'
import { cn } from '@/lib/utils'

const TAB_LABELS: Record<DrawerTab, string> = { info: '概覽', terminal: 'Terminal', diff: 'Git diff', files: '產出', history: '歷程', taste: '品味' }

function tabsOf(item: FactoryItem): DrawerTab[] {
  if (item.kind === 'plan') return ['info', 'terminal']
  return ['info', 'terminal', 'diff', 'files', 'history', ...(item.task.status === 'done' ? ['taste' as const] : [])]
}

const FILES_EVERY_MS = 5000

interface Artifacts {
  id: string
  dir: string | null
  files: TaskArtifact[]
  error?: string
}

/** What the task's steps left to look at, read again while it runs; null until it was read once. */
function useArtifacts(taskId: string | undefined, active: boolean, live: boolean) {
  const [found, setFound] = useState<Artifacts | null>(null)
  useEffect(() => {
    if (!taskId || !active) return
    let current = true
    const adopt = (next: Artifacts) => { if (current) setFound((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next)) }
    const read = () => void canvasApi()?.artifacts(taskId).then(
      (next) => adopt({ id: taskId, ...next }),
      (err: unknown) => adopt({ id: taskId, dir: null, files: [], error: errorText(err) })
    )
    const load = () => { if (!document.hidden) read() }
    read()
    const timer = live ? setInterval(load, FILES_EVERY_MS) : undefined
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [taskId, active, live])
  return found?.id === taskId ? found : null
}

function FilesPane({ taskId, found }: { taskId: string; found: Artifacts | null }) {
  const source = useMemo<ArtifactSource>(() => ({
    id: taskId,
    read: async (name) => (await canvasApi()?.artifact(taskId, name)) ?? null,
    openDir: async () => (await canvasApi()?.openArtifacts(taskId)) ?? '沒有連上 VibeFlow',
  }), [taskId])
  if (!found) return <p role="status" className="text-sm text-muted-foreground">讀取中…</p>
  if (found.error) return <p role="alert" className="text-sm text-destructive">讀不到產出：{found.error}</p>
  return (
    <ArtifactsContent
      source={source}
      artifacts={found.files}
      artifactsDir={found.dir}
      empty={<p className="text-sm text-muted-foreground">還沒有產出。驗收有畫面的條件時，agent 會把截圖放在這裡。</p>}
    />
  )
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

function canJoinNight(task: CanvasTask, state: CanvasState): boolean {
  if (task.adjustment) return false
  if (task.status === 'confirmed') return state.templates.some((t) => t.id === task.suggestedLoop)
  const node = currentNode(task)
  if (task.status === 'running') return Boolean(node && node.kind !== 'cloud' && node.kind !== 'watch_pr' && node.kind !== 'finish')
  return task.status === 'queued'
}

const DANGER = 'relative h-8 overflow-hidden rounded-lg border border-destructive/50 px-3 text-sm text-destructive outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50'

/** A finished task's record; its branch and PR are not touched. */
function DeleteRecord({ taskId, onClose }: { taskId: string; onClose: () => void }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <section aria-label="任務操作" className="flex flex-wrap items-center justify-end gap-3 border-t border-border pt-4">
      {error && <p role="alert" className="min-w-0 flex-1 text-sm text-destructive">{error}</p>}
      <HoldButton
        onConfirm={() => {
          setError(null)
          Promise.resolve(canvasApi()?.deleteTask(taskId)).then(onClose, (err: unknown) => setError(errorText(err)))
        }}
        title="按住以刪除這張任務的規格、報告與產出；分支與 PR 不動"
        className={DANGER}
      >
        刪除紀錄
      </HoldButton>
    </section>
  )
}

function TaskActions({ task, state, onOpen, onOpenShell, onClose }: { task: CanvasTask; state: CanvasState; onOpen: OpenItem; onOpenShell: (folder: string) => void; onClose: () => void }) {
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
    // Always in reach: the steps above can be a long list. On a phone's width it would take too much of the screen.
    <section aria-label="任務操作" className="-mx-4 -mb-4 flex flex-col gap-2 border-t border-border bg-background px-4 py-3 sm:sticky sm:bottom-[-1rem] sm:z-10 [&_button]:text-sm">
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
        {task.parked && !task.adjustment && (
          <Button size="sm" className="text-sm" disabled={busy} onClick={() => act(() => canvasApi()?.continueTask(task.id))}>從「{task.parked.nodes[task.parked.index]?.name}」接著做</Button>
        )}
        {task.status === 'confirmed' && !task.adjustment && (
          <>
            {!task.pr && (task.cloud || state.settings.cloudEnvironments?.length) && (
              <CloudSelect value={task.cloud} environments={state.settings.cloudEnvironments} disabled={busy} className={cn(fieldClass, 'h-8 w-40 px-2 py-1 text-sm')} onChange={(cloud) => act(() => canvasApi()?.editTask({ taskId: task.id, cloud: cloud && { agent: cloud.agent, id: cloud.id } }))} />
            )}
            <Select
              aria-label="用哪個流程開始"
              value={chosen}
              disabled={busy}
              onChange={setLoop}
              className={cn(fieldClass, 'h-8 w-40 px-2 py-1 text-sm')}
              options={[...(chosen ? [] : [{ value: '', label: '選流程' }]), ...state.templates.map((t) => ({ value: t.id, label: t.name }))]}
            />
            <Button size="sm" variant={task.parked ? 'outline' : 'default'} disabled={busy || !chosen} onClick={() => act(() => canvasApi()?.place({ taskId: task.id, templateId: chosen }))}>{task.parked ? '從頭開始' : '開始'}</Button>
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
        {(task.status === 'running' || task.status === 'waiting') && !task.night && !task.placement?.queued && (
          <>
            <Button size="sm" variant="outline" disabled={busy || Boolean(task.adjustment)} onClick={() => act(() => canvasApi()?.rerun(task.id))}>{inCloud(task) ? '重開雲端 session' : '重跑這一步'}</Button>
            <Button size="sm" variant="outline" disabled={busy || targets.length === 0 || Boolean(task.adjustment)} onClick={() => setBackOpen((v) => !v)}>退回到…</Button>
          </>
        )}
        {task.worktreePath && (
          <Button size="sm" variant="ghost" title="在終端機頁開一個自己用的 shell，位置是這張任務的 worktree" onClick={() => onOpenShell(task.worktreePath!)}>開 shell</Button>
        )}
        {state.researches.some((r) => r.id === task.researchId) && (
          <Button size="sm" variant="ghost" onClick={() => onOpen(task.researchId!)}>看原本的規劃</Button>
        )}
        <span className="flex-1" />
        {moving && (
          <HoldButton
            onConfirm={() => act(() => canvasApi()?.stop(task.id))}
            disabled={busy}
            title={inCloud(task) ? '按住以停止：VibeFlow 不再等它的 PR。雲端 session 會繼續，要到雲端的網頁停止；之後可以從這裡接著等' : '按住以停止：結束 session，記住目前的步驟，branch 與 worktree 保留；之後可以從這裡接著做'}
            className={DANGER}
          >
            停止
          </HoldButton>
        )}
        {task.status === 'confirmed' && (
          <HoldButton
            onConfirm={() => act(async () => {
              await canvasApi()?.deleteTask(task.id)
              onClose()
            })}
            disabled={busy}
            title="按住以刪除這張任務與它的 worktree。已經 commit 的內容留在分支上；有還沒 commit 的變動時不會刪除"
            className={DANGER}
          >
            刪除任務
          </HoldButton>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  )
}

function TaskPane({ item, task, state, files, now, progress, open, onOpen, onOpenShell, onClose }: {
  item: FactoryItem
  task: CanvasTask
  state: CanvasState
  files: CanvasTaskFiles | null
  now: number
  progress: TaskProgress | null
  open: boolean
  onOpen: OpenItem
  onOpenShell: (folder: string) => void
  onClose: () => void
}) {
  const versions = useSpecVersions(task, open)
  const size = task.approval?.size
  const cloud = cloudSessionOf(task)
  return (
    <div className="flex flex-col gap-6">
      {leftWork(item) && (
        <section aria-label={LEFT_WORK} className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/40 px-4 py-3 text-sm">
          <p className="min-w-0 flex-[1_1_260px] break-words">
            收工時{LEFT_WORK}，所以保留 worktree。看 Git diff 決定要不要留；處理好之後，刪除紀錄會一併移除它。
            <code className="mt-1 block text-xs text-muted-foreground">{task.worktreePath}</code>
          </p>
          <Button size="sm" variant="outline" className="text-sm" onClick={() => onOpenShell(task.worktreePath!)}>開 shell</Button>
        </section>
      )}
      {task.status === 'running' && progress && <TaskProgressDetail progress={progress} hideUsage />}
      <section aria-label="流程" className="flex flex-col gap-2 rounded-lg bg-card px-4 py-3 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <strong className="text-base">{typeLabel(item, state.templates)}</strong>
          {size && <span className="text-muted-foreground">範圍{SCOPE_LABELS[size]}</span>}
          {task.placement && <span className="text-xs text-muted-foreground">流程 v{task.placement.version}</span>}
        </div>
        {task.kindReason && <p><span className="text-muted-foreground">為什麼選這個：</span>{task.kindReason}</p>}
        {task.approval?.by === 'auto' && <p><span className="text-muted-foreground">規格自動通過：</span>{task.approval.reason}</p>}
        {task.launchError && task.status !== 'waiting' && <p className="text-destructive">{task.launchError}</p>}
        {task.dependencies?.status === 'failed' && <p role="alert" className="break-words text-warning">依賴安裝失敗，流程照常進行：{task.dependencies.reason}</p>}
        {(task.cloud || cloud) && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 break-words"><span className="text-muted-foreground">執行位置：</span>{task.cloud ? `${AGENT_LABELS[task.cloud.agent]} 雲端「${task.cloud.name}」` : '本機'}</span>
            {cloud && <Button size="sm" variant="outline" className="text-sm" onClick={() => void openExternal(cloud.url)}><ExternalLink className="size-4" />打開雲端 session</Button>}
          </p>
        )}
        {cloud && task.parked && inCloud({ placement: task.parked }) && <p className="text-warning">VibeFlow 不再等它的 PR，但雲端 session 還會繼續。要停掉它，到雲端 session 的網頁停止。</p>}
        {!(inCloud(task) && currentRun(task)) && <FlowPicker task={task} blocker={versions?.flowBlocker} />}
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
        now={now}
      />
      {task.status === 'done' ? <DeleteRecord taskId={task.id} onClose={onClose} /> : <TaskActions task={task} state={state} onOpen={onOpen} onOpenShell={onOpenShell} onClose={onClose} />}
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
      entry: plan.sessionClosed ? null : { key: researchSessionKey(plan), ownerId: plan.id },
      note: `目前步驟：${stageOf(plan) !== 'intake' ? STAGE_LABELS[stageOf(plan)] : plan.kind === 'investigation' ? '調查' : '規劃'}。只能讀專案，不會改程式碼。`,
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
        : node?.kind === 'cloud' && run ? '這一步在雲端執行，本機沒有 session。在「概覽」打開雲端 session 看進度，或傳訊息給它。'
        : task.status === 'waiting' ? '目前沒有執行中的 session。處理上方的事項後會繼續。' : '正在準備 session…'
  return { entry: null, note: '', empty, readOnly: false }
}

/** When it began, how long its steps worked and what everything cost, planning included. */
function Facts({ item, state, progress, now }: { item: FactoryItem; state: CanvasState; progress: TaskProgress | null; now: number }) {
  const plan = item.kind === 'plan' ? item.plan : state.researches.find((r) => r.id === item.task.researchId)
  const task = item.kind === 'task' ? item.task : null
  // A session's usage joins its step or plan once that is over.
  const live = progress && (task ? currentRun(task) : !plan?.usage) ? progress.runUsage : null
  const cost = spent([...(plan ? planUsages(plan) : []), ...(task?.runs.map((r) => r.usage) ?? []), live])
  const tokens = cost ? usageTotal(cost) : 0
  const facts = [
    `${new Date(task?.createdAt ?? plan!.createdAt).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })} 交辦`,
    task?.runs.length ? `執行 ${duration(workedFor(task, now))}` : null,
    tokens ? `用量 ${formatTokens(tokens)} tok` : null,
  ]
  return <div data-canvas-facts className="text-xs tabular-nums text-muted-foreground">{facts.filter(Boolean).join(' · ')}</div>
}

/** Left and right go through the tabs, as in any tab list. */
function stepTabs(event: ReactKeyboardEvent<HTMLElement>): void {
  const tabs = [...event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')]
  const at = tabs.indexOf(event.target as HTMLElement)
  const to = event.key === 'ArrowRight' ? (at + 1) % tabs.length : event.key === 'ArrowLeft' ? (at - 1 + tabs.length) % tabs.length : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1
  if (at === -1 || to === -1) return
  event.preventDefault()
  tabs[to].focus()
  tabs[to].click()
}

/**
 * One drawer for every item. It stays mounted while closed, so terminals and
 * unsent text survive closing it, switching tabs and widening it.
 */
export function TaskDrawer({ state, now, selected, tab: asked, visible, decisions, onOpen, onOpenShell, onClose, connected }: {
  state: CanvasState
  now: number
  selected: string | null
  tab: DrawerTab
  visible: boolean
  decisions: CanvasDecisions
  onOpen: OpenItem
  onOpenShell: (folder: string) => void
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
  const order = orderOf(task ? task.researchId : item?.id, state.researches)
  const taskId = task?.id
  const id = item?.id
  const progress = useSessionProgress(open && item && !(task?.status === 'done') ? sessionOf(item) : null)
  const artifacts = useArtifacts(taskId, open, task?.status !== 'done')

  useEffect(() => {
    setAssessor(false)
    setFull(false)
    setFiles(null)
  }, [id])
  useEffect(() => { if (tab !== 'terminal') setFull(false) }, [tab])
  useEffect(() => { if (open && tab === 'info') heading.current?.focus({ preventScroll: true }) }, [open, id])

  const stamp = task ? `${task.runs.length}:${task.runs.at(-1)?.endedAt ?? 0}:${task.runs.at(-1)?.reportedAt ?? 0}:${currentVersion(task)}` : ''
  useEffect(() => {
    const api = canvasApi()
    if (!api || !taskId || !open) return
    let active = true
    void api.taskFiles(taskId).then((f) => { if (active) setFiles(f) }, () => { if (active) setFiles(null) })
    return () => {
      active = false
    }
  }, [taskId, open, stamp])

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
    for (const r of state.researches) if (!r.sessionClosed) keys.add(researchSessionKey(r))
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

  const waiting = item ? attentionOf(item, decisions) : null
  const wait = item?.kind === 'plan' ? item.plan.waiting : task?.waiting
  const toAdjust = () => {
    if (!item) return
    onOpen(item.id, 'info')
    requestAnimationFrame(() => document.getElementById(ADJUST_FIELD_ID)?.focus())
  }

  return (
    <aside
      aria-label={item ? `任務：${item.title}` : '任務'}
      data-canvas-drawer={item?.kind ?? 'none'}
      data-canvas-full={(open && full && tab === 'terminal') || undefined}
      className={cn(
        'inset-y-0 right-0 flex w-full flex-col border-l border-border bg-background shadow-2xl',
        full && tab === 'terminal' ? 'fixed z-40' : cn('absolute z-20 @min-[1180px]/page:shadow-none', tab === 'terminal' ? 'max-w-[960px] @min-[1180px]/page:max-w-[min(960px,60%)]' : 'max-w-[600px]'),
        !open && 'hidden'
      )}
    >
      {item && (
        <div className="flex shrink-0 flex-col gap-2 border-b border-border px-4 pb-2 pt-3">
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <h2 ref={heading} tabIndex={-1} className="break-words text-lg font-semibold outline-none">{item.title}</h2>
              <div className="break-words text-xs text-muted-foreground">
                {typeLabel(item, state.templates)} · {item.projectName}{order && order.id !== item.id ? ` · 屬於「${order.title}」` : ''} · {statusLine(item, state.tasks, now, state.researches)}{task?.branch ? ` · ${task.branch}` : ''}
              </div>
              <Facts item={item} state={state} progress={progress} now={now} />
            </div>
            <IconButton aria-label="關閉側邊欄" onClick={onClose}><X className="size-4" /></IconButton>
          </div>
          {open && task && canvasTaskHasPr(task) && <CanvasPrChip key={task.id} task={task} />}
          <div className="flex flex-wrap items-center gap-1">
            <div role="tablist" aria-label="任務內容" onKeyDown={stepTabs} className="flex flex-wrap gap-1">
              {tabs.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  tabIndex={tab === t ? 0 : -1}
                  onClick={() => onOpen(item.id, t)}
                  className={cn('rounded-sm px-2 py-1 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', tab === t ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
                >
                  {TAB_LABELS[t]}
                  {t === 'files' && Boolean(artifacts?.files.length) && <span className="ml-1 text-xs tabular-nums text-muted-foreground">{artifacts!.files.filter((f) => !f.scratch).length}</span>}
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
          {/* One bar per wait: what was typed for one must never be sent to another. */}
          <CanvasDecisionBar key={`${waiting.key}:${waiting.since}`} item={waiting} message={wait?.message} request={wait?.request?.text} onOpenTerminal={() => onOpen(item.id, 'terminal')} />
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
              ? <PlanPane key={item.id} plan={item.plan} state={state} now={now} open={open} onOpen={onOpen} onClose={onClose} />
              : <TaskPane key={item.id} item={item} task={item.task} state={state} files={files} now={now} progress={progress} open={open} onOpen={onOpen} onOpenShell={onOpenShell} onClose={onClose} />}
          </fieldset>
          {open && task && tab === 'diff' && (
            task.branch || task.pr
              ? <RangeDiffContent key={task.id} taskId={task.id} prNumber={task.pr?.number} live={task.status !== 'done'} />
              : <p className="text-sm text-muted-foreground">還沒開始，沒有變動。</p>
          )}
          {open && task && tab === 'files' && <FilesPane key={task.id} taskId={task.id} found={artifacts} />}
          {task && tab === 'history' && <History runs={task.runs} files={files} version={currentVersion(task)} />}
          {task && tab === 'taste' && <TastePane task={task} />}
        </div>
      )}
    </aside>
  )
}
