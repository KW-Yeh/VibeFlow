import { adjustActions } from '../../packages/core/src/canvas-adjust'
import { LOOP_FOR_KIND, RESEARCH_KIND_LABELS, currentNode, currentRun, pendingDeps } from '../../packages/core/src/canvas'
import type { AttentionAction, AttentionItem } from '@/lib/attention'
import type { CanvasState, CanvasTask, CanvasTasteScoring, DecideAction, LoopNode, LoopTemplate, PlanSchedule, Research, WaitKind } from '@/lib/types'

export type TokenTone = 'run' | 'wait' | 'idle' | 'retry' | 'fresh' | 'done'

export interface TokenView {
  label: string
  tone: TokenTone
}

const minutes = (since: number, now: number) => Math.max(0, Math.round((now - since) / 60000))

const WAIT_SHORT: Record<WaitKind, string> = {
  permission: '等權限確認',
  check_failed: '檢查沒過',
  rounds_exhausted: '退回次數用完',
  no_report: '沒有回報',
  question: '等你回覆',
  confirm: '等你確認',
  deps_stopped: '相依被停止',
  launch_failed: '啟動失敗',
  session_lost: 'session 中斷',
  pr_watch_failed: '監看 PR 失敗',
  repeated_failure: '同一條件重複失敗',
  scope_exceeded: '超出規格範圍',
  adjust: '調整等你決定',
  preflight: '入夜檢查沒過',
}

export const clock = (at: number) => new Date(at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })

export const quotaLine = (wait: { resetsAt?: number }) => (wait.resetsAt ? `等額度 · ${clock(wait.resetsAt)} 重置` : '等額度恢復')

const WAIT_ASK: Record<WaitKind, string> = {
  permission: 'agent 要執行一個動作，要允許嗎？',
  check_failed: '這一步的檢查沒過，要重試還是略過？',
  rounds_exhausted: '退回次數用完了，要再給一次還是退回更前面？',
  no_report: 'agent 停下來但沒有回報，要怎麼處理？',
  question: 'agent 在等你回答',
  confirm: '看過結果後，要通過嗎？',
  deps_stopped: '它在等的任務被停止了，這張還要做嗎？',
  launch_failed: '啟動失敗，要重試嗎？',
  session_lost: 'session 中斷了，要重跑這一步嗎？',
  pr_watch_failed: '沒辦法監看 PR，要重試嗎？',
  repeated_failure: '同一條驗收條件連續沒過，建議先確認規格或做法，再退回重做',
  scope_exceeded: '實際改動超出規格預計的範圍，要接受嗎？',
  adjust: '調整後要照這樣做嗎？',
  preflight: '入夜檢查沒過，處理好之前夜班不會執行它',
}

/** The line under a task's title. */
export function tokenView(task: CanvasTask, tasks: readonly CanvasTask[], now: number): TokenView {
  if (task.status === 'done') return { label: '完成', tone: 'done' }
  if (task.status === 'confirmed') return { label: task.adjustment ? '正在評估調整' : task.suggestedLoop ? '待開始' : '待開始，還沒選流程', tone: 'idle' }
  if (task.status === 'waiting' && task.waiting) return { label: WAIT_SHORT[task.waiting.kind], tone: 'wait' }
  if (task.adjustment) return { label: task.adjustment.quotaWait ? quotaLine(task.adjustment.quotaWait) : '正在評估調整', tone: 'run' }
  if (task.status === 'queued') {
    if (task.night) return { label: '夜班', tone: 'idle' }
    if (task.placement?.queued === 'held') return { label: '待開始', tone: 'idle' }
    if (task.placement?.queued === 'deps') {
      const names = pendingDeps(task, tasks).map((t) => `「${t.title}」`)
      return { label: names.length ? `等${names.join('、')}完成` : '等相依的任務完成', tone: 'idle' }
    }
    return { label: task.placement?.queued === 'quota' ? '等額度恢復' : '等空位', tone: 'idle' }
  }
  if (task.quotaWait) return { label: quotaLine(task.quotaWait), tone: 'idle' }
  const run = currentRun(task)
  if (task.provisionedAt && currentNode(task)?.kind === 'watch_pr' && (!run || run.idleAt)) return { label: '監看中 · 等 PR 的新狀況', tone: 'idle' }
  if (!task.provisionedAt || !run) return { label: '正在建立 worktree', tone: 'fresh' }
  const attempt = task.runs.filter((r) => r.nodeId === run.nodeId).length
  if (run.feedback && attempt > 1) return { label: `第 ${attempt} 次 · ${minutes(run.startedAt, now)} 分`, tone: 'retry' }
  return { label: `執行中 · ${minutes(run.prEventAt ?? run.startedAt, now)} 分`, tone: 'run' }
}

export const TONE_DOT: Record<TokenTone, string> = {
  run: 'bg-primary',
  wait: 'bg-warning',
  idle: 'bg-muted-foreground',
  retry: 'bg-tag-purple',
  fresh: 'bg-success',
  done: 'bg-success',
}

export const TONE_TEXT: Record<TokenTone, string> = {
  run: 'text-primary',
  wait: 'text-warning',
  idle: 'text-muted-foreground',
  retry: 'text-tag-purple',
  fresh: 'text-success',
  done: 'text-success',
}

export interface CanvasDecisions {
  decide(taskId: string, action: DecideAction, extra?: { note?: string; nodeId?: string }): Promise<void>
  /** Take it out of its flow and delete it. */
  remove(taskId: string): Promise<void>
}

/** Earlier nodes a task can be sent back to from where it stands. */
export function backTargets(task: CanvasTask): LoopNode[] {
  const p = task.placement
  return p ? p.nodes.slice(0, p.index).filter((n) => n.kind !== 'finish') : []
}

const ACTION_LABELS: Record<DecideAction, string> = {
  allow: '允許一次',
  deny: '拒絕並說明…',
  retry: '重試',
  force: '略過檢查，繼續',
  stop: '停止',
  more: '再給一次',
  back: '退回到…',
  remind: '提醒它回報',
  treat_done: '視為完成',
  pass: '通過',
  start: '照樣開始',
  reply: '回覆…',
  adjust_apply: '確認新版',
  adjust_apply_all: '確認，並更新其他任務',
  adjust_separate: '另開一張任務',
  adjust_merge: '併入這張',
  adjust_drop: '放棄調整',
  adjust_retry: '重試',
}

const ACTIONS: Record<WaitKind, DecideAction[]> = {
  permission: ['allow', 'deny', 'stop'],
  check_failed: ['retry', 'force', 'back', 'stop'],
  rounds_exhausted: ['more', 'back', 'stop'],
  no_report: ['reply', 'remind', 'treat_done', 'stop'],
  question: ['reply', 'remind', 'treat_done', 'stop'],
  confirm: ['pass', 'back', 'stop'],
  deps_stopped: ['start', 'stop'],
  launch_failed: ['retry', 'stop'],
  session_lost: ['retry', 'stop'],
  pr_watch_failed: ['retry', 'stop'],
  repeated_failure: ['more', 'back', 'stop'],
  scope_exceeded: ['pass', 'back', 'stop'],
  adjust: [],
  preflight: ['retry', 'start', 'stop'],
}

const PRIMARY: Partial<Record<WaitKind, DecideAction>> = {
  permission: 'allow',
  check_failed: 'retry',
  rounds_exhausted: 'more',
  no_report: 'remind',
  question: 'reply',
  confirm: 'pass',
  deps_stopped: 'start',
  launch_failed: 'retry',
  session_lost: 'retry',
  pr_watch_failed: 'retry',
  repeated_failure: 'back',
  scope_exceeded: 'pass',
  preflight: 'retry',
}

const PREFLIGHT_LABELS: Partial<Record<DecideAction, string>> = { retry: '重新檢查', start: '現在開始', stop: '移出夜班' }

/**
 * A waiting task as the decision bar's item, so the canvas draws the same bar
 * as a card. It is built here and never joins the board's attention list (D4).
 */
export function canvasAttentionItem(task: CanvasTask, decisions: CanvasDecisions): AttentionItem | null {
  const w = task.waiting
  if (task.status !== 'waiting' || !w) return null
  const evidence = w.kind === 'adjust' ? w.reason.split('。').filter(Boolean) : [w.reason]
  if (w.command) evidence.push(`指令：${w.command}`)
  if (w.files?.length) evidence.push(`檔案：${w.files.join('、')}`)
  const targets = backTargets(task)
  const offered = w.kind === 'adjust' ? (task.adjustment ? adjustActions(task.adjustment) : []) : ACTIONS[w.kind]
  const actions: AttentionAction[] = offered
    .filter((id) => id !== 'back' || targets.length > 0)
    .map((id): AttentionAction => {
      const base = { id, label: w.kind === 'scope_exceeded' && id === 'pass' ? '接受這些改動' : (w.kind === 'preflight' && PREFLIGHT_LABELS[id]) || ACTION_LABELS[id], primary: w.kind === 'adjust' ? offered[0] === id : PRIMARY[w.kind] === id, settles: true }
      if (id === 'deny') {
        return {
          ...base,
          input: { kind: 'text', placeholder: '告訴 agent 為什麼不行、要改成怎麼做', submitLabel: '送出' },
          run: (_actions, value) => decisions.decide(task.id, 'deny', { note: value }),
        }
      }
      if (id === 'reply') {
        return {
          ...base,
          input: { kind: 'text', placeholder: '回答 agent，文字會送進這一步的 session', submitLabel: '送出' },
          run: (_actions, value) => decisions.decide(task.id, 'reply', { note: value }),
        }
      }
      if (id === 'back') {
        return {
          ...base,
          input: { kind: 'choice', options: targets.map((n) => ({ value: n.id, label: n.name })) },
          run: (_actions, value) => decisions.decide(task.id, 'back', { nodeId: value }),
        }
      }
      return { ...base, run: () => decisions.decide(task.id, id) }
    })
  if (w.kind === 'permission') {
    actions.splice(2, 0, { id: 'open-terminal', label: '在終端機裡處理', run: () => undefined })
  }
  if (w.kind === 'question') {
    actions.splice(actions.length - 1, 0, { id: 'open-terminal', label: '在終端機裡處理', run: () => undefined })
  }
  if (w.kind === 'launch_failed') {
    actions.push({
      id: 'delete',
      label: '刪除…',
      settles: true,
      input: { kind: 'choice', options: [{ value: 'yes', label: '確定刪除這張任務' }] },
      run: () => decisions.remove(task.id),
    })
  }
  return {
    key: `canvas_${w.kind}:${task.id}`,
    kind: `canvas_${w.kind}`,
    taskId: task.id,
    title: WAIT_ASK[w.kind],
    evidence,
    details: w.report ? w.report.split('\n').filter(Boolean).slice(0, 20) : undefined,
    since: w.at,
    actions,
  }
}

export const CANVAS_KIND_LABELS: Record<string, string> = Object.fromEntries(
  (Object.keys(WAIT_SHORT) as WaitKind[]).map((kind) => [`canvas_${kind}`, WAIT_SHORT[kind]])
)

const SCHEDULE_KEY = 'vibeflow:canvas-schedule'

export function readSchedule(): PlanSchedule {
  try {
    return window.localStorage.getItem(SCHEDULE_KEY) === 'night' ? 'night' : 'now'
  } catch {
    return 'now'
  }
}

export function writeSchedule(schedule: PlanSchedule): void {
  try {
    window.localStorage.setItem(SCHEDULE_KEY, schedule)
  } catch {
    // Blocked storage: the next dialog just starts from 現在開始.
  }
}

/** A plan being written, or a task: what the page lists. */
export type FactoryItem =
  | { kind: 'plan'; id: string; title: string; projectName: string; projectPath: string; plan: Research }
  | { kind: 'task'; id: string; title: string; projectName: string; projectPath: string; task: CanvasTask }

const planItem = (plan: Research): FactoryItem => ({ kind: 'plan', id: plan.id, title: plan.title, projectName: plan.projectName, projectPath: plan.projectPath, plan })
const taskItem = (task: CanvasTask): FactoryItem => ({ kind: 'task', id: task.id, title: task.title, projectName: task.projectName, projectPath: task.projectPath, task })

export function findItem(state: Pick<CanvasState, 'tasks' | 'researches'>, id: string | null): FactoryItem | null {
  const task = state.tasks.find((t) => t.id === id)
  if (task) return taskItem(task)
  const plan = state.researches.find((r) => r.id === id)
  return plan ? planItem(plan) : null
}

const planWaits = (r: Research) => r.status === 'waiting' || (r.status === 'awaiting_confirm' && !r.autoPass)

const waitingSince = (item: FactoryItem): number =>
  item.kind === 'task' ? item.task.waiting?.at ?? 0 : item.plan.waiting?.at ?? item.plan.reportedAt ?? 0

export const finishedAt = (item: FactoryItem): number =>
  item.kind === 'task' ? item.task.doneAt ?? 0 : item.plan.confirmedAt ?? item.plan.reportedAt ?? 0

const createdAt = (item: FactoryItem): number => (item.kind === 'task' ? item.task.createdAt : item.plan.createdAt)

export interface FactoryLists {
  /** The longest-waiting first. */
  waiting: FactoryItem[]
  /** Everything on its way, queued included, the newest first; the night list is its own section. */
  running: FactoryItem[]
  /** The latest first: finished tasks, investigations with a conclusion, plans whose tasks are all deleted. */
  done: FactoryItem[]
}

export function factoryLists(state: Pick<CanvasState, 'tasks' | 'researches'>): FactoryLists {
  const lists: FactoryLists = { waiting: [], running: [], done: [] }
  for (const task of state.tasks) {
    if (task.status === 'done') lists.done.push(taskItem(task))
    else if (task.status === 'waiting') lists.waiting.push(taskItem(task))
    else if (!task.night || task.night.afterStep) lists.running.push(taskItem(task))
  }
  for (const plan of state.researches) {
    if (planWaits(plan)) lists.waiting.push(planItem(plan))
    else if (plan.status === 'concluded') lists.done.push(planItem(plan))
    else if (plan.status !== 'confirmed') lists.running.push(planItem(plan))
    else if (!plan.taskIds?.some((id) => state.tasks.some((t) => t.id === id))) lists.done.push(planItem(plan))
  }
  lists.waiting.sort((a, b) => waitingSince(a) - waitingSince(b))
  lists.running.sort((a, b) => createdAt(b) - createdAt(a))
  lists.done.sort((a, b) => finishedAt(b) - finishedAt(a))
  return lists
}

export function typeLabel(item: FactoryItem, templates: readonly LoopTemplate[]): string {
  if (item.kind === 'plan') return item.plan.kind ? RESEARCH_KIND_LABELS[item.plan.kind] : '判斷類型中'
  return item.task.placement?.templateName ?? templates.find((t) => t.id === item.task.suggestedLoop)?.name ?? '未選流程'
}

export function statusLine(item: FactoryItem, tasks: readonly CanvasTask[], now: number): string {
  if (item.kind === 'task') return tokenView(item.task, tasks, now).label
  const { plan } = item
  if (plan.quotaWait) return quotaLine(plan.quotaWait)
  if (plan.autoPass) return '規格自動通過，準備開始'
  if (plan.status === 'waiting') return '停下等你'
  if (plan.status === 'awaiting_confirm') return '規格等你確認'
  if (plan.status === 'concluded') return '有結論，沒有轉成任務'
  if (plan.status === 'confirmed') return '規格已確認，產出的任務已刪除'
  return plan.reopenedAt ? '正在更新規格' : plan.kind === 'investigation' ? '調查中' : plan.kind ? '規劃中' : '剛開始'
}

export type StepState = 'done' | 'now' | 'wait' | 'todo'
export interface StepView {
  id: string
  label: string
  state: StepState
  /** Absent on the planning step. */
  node?: LoopNode
}

export const STEP_STATE_LABELS: Record<StepState, string> = { done: '完成', now: '進行中', wait: '等你', todo: '' }

/** Every step of a flow with where the item stands; 收工 is VibeFlow's own and not shown. */
export function stepsOf(item: FactoryItem, templates: readonly LoopTemplate[]): StepView[] {
  const shown = (nodes: readonly LoopNode[]) => nodes.filter((n) => n.kind !== 'finish')
  if (item.kind === 'plan') {
    const { plan } = item
    const state: StepState = plan.status === 'concluded' || plan.status === 'confirmed' ? 'done' : planWaits(plan) ? 'wait' : 'now'
    const loop = plan.kind ? LOOP_FOR_KIND[plan.kind] : null
    return [
      { id: 'plan', label: plan.kind === 'investigation' ? '調查' : '規劃', state },
      ...shown(templates.find((t) => t.id === loop)?.nodes ?? []).map((node): StepView => ({ id: node.id, label: node.name, state: 'todo', node })),
    ]
  }
  const { task } = item
  const p = task.placement
  const at = p?.index ?? 0
  return [
    ...(task.researchId ? [{ id: 'plan', label: '規劃', state: 'done' as const }] : []),
    ...shown(p?.nodes ?? templates.find((t) => t.id === task.suggestedLoop)?.nodes ?? []).map((node, i): StepView => ({
      id: node.id,
      label: node.name,
      node,
      state: task.status === 'done' || i < at ? 'done' : i > at || !p || task.status === 'queued' ? 'todo' : task.status === 'waiting' ? 'wait' : 'now',
    })),
  ]
}

/** How it went, for a finished item's row. */
export function outcomeLine(item: FactoryItem): string {
  if (item.kind === 'plan') return item.plan.status === 'concluded' ? '有結論 · 沒有轉成任務' : '規格已確認 · 產出的任務已刪除'
  const { task } = item
  const back = task.runs.filter((r) => r.result === 'fail' || r.result === 'sent_back').length
  return [
    task.pr ? `PR #${task.pr.number}` : '沒有 PR',
    task.stops === undefined ? null : `停下 ${task.stops} 次`,
    `退回 ${back} 次`,
  ].filter(Boolean).join(' · ')
}

const SCORING_LABELS: Record<CanvasTasteScoring, string> = {
  queued: '品味評分排隊中',
  running: '品味評分中',
  done: '品味評分完成',
  failed: '品味評分失敗',
  skipped: '沒有可評的材料',
}

export function tasteScoringLabel(task: Pick<CanvasTask, 'tasteScoring' | 'tasteCandidates'>): string {
  if (!task.tasteScoring) return '品味評分沒有紀錄'
  if (task.tasteScoring === 'done') return `評出 ${task.tasteCandidates ?? 0} 個品味候選`
  return SCORING_LABELS[task.tasteScoring]
}
