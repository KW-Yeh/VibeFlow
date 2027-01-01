/*
 * How the factory's plans and tasks read to a person: their status line, their
 * steps, what a waiting one asks and which answers it takes. The Web UI and the
 * phone show the same words, so they are made here. Renderer-safe.
 */
import { batchViews, orderOpen, sizeOf, STAGE_LABELS, stageOf, type BatchState, type StageRole } from './canvas-stages'
import { adjustActions, type AdjustAction } from './canvas-adjust'
import {
  FILES_KEPT, LOOP_FOR_KIND, NO_REMOTE, RESEARCH_KIND_LABELS, ROUTE_LABELS, SCOPE_LABELS, SESSIONLESS, adjustSessionKey, builtinTemplateId, canGoOn, cloudNodes, currentNode, currentRun, inCloud, nodeSessionKey, pendingDeps, researchSessionKey, scopeSize,
} from './canvas'
import type { CanvasState, CanvasTask, CanvasWaiting, LoopNode, LoopTemplate, PlanSchedule, PlanWaitKind, Research, WaitKind } from './canvas'
import type { TaskProgress, TokenUsage } from './progress'

export type DecideAction =
  | 'allow' | 'deny' | 'retry' | 'force' | 'stop' | 'more' | 'back'
  | 'remind' | 'treat_done' | 'pass' | 'upgrade' | 'start' | 'reply' | 'go_on' | 'fix' | 'finish'
  | AdjustAction

/** What the person can answer a plan that stopped. */
export type PlanAction = 'allow' | 'deny' | 'reply' | 'go_on' | 'recheck' | 'plan_it' | 'close' | 'send_back'

export type TokenTone = 'run' | 'wait' | 'idle' | 'retry' | 'fresh' | 'done'

export interface TokenView {
  label: string
  tone: TokenTone
}

const minutes = (since: number, now: number) => Math.max(0, Math.round((now - since) / 60000))

/** 42 分 or 3 小時 5 分. */
export function duration(ms: number): string {
  const m = Math.max(0, Math.round(ms / 60_000))
  return m < 1 ? '不到 1 分' : m < 60 ? `${m} 分` : `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}`
}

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
  pr_blocked: '開不了 PR',
  cloud_quiet: '雲端還沒有 PR',
}

const SILENT_SHORT = '沒有動靜'

export const clock = (at: number) => new Date(at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })

export const quotaLine = (wait: { resetsAt?: number }) => (wait.resetsAt ? `等額度 · ${clock(wait.resetsAt)} 重置` : '等額度恢復')

const WAIT_ASK: Record<WaitKind, string> = {
  permission: 'agent 要執行一個動作，要允許嗎？',
  check_failed: '這一步還沒收尾，要請 agent 補好還是略過？',
  rounds_exhausted: '退回次數用完了，要再給一次還是退回更前面？',
  no_report: 'agent 停下來但沒有回報，要怎麼處理？',
  question: 'agent 在等你回答',
  confirm: '看過結果後，要通過嗎？',
  deps_stopped: '它在等的任務被停止了，這張還要做嗎？',
  launch_failed: '啟動失敗，要重試嗎？',
  session_lost: 'session 中斷了，要接著做嗎？',
  pr_watch_failed: '沒辦法監看 PR，要重試嗎？',
  repeated_failure: '同一條驗收條件連續沒過，建議先確認規格或做法，再退回重做',
  scope_exceeded: '實際改動超出規格預計的範圍，要接受嗎？',
  adjust: '調整後要照這樣做嗎？',
  preflight: '入夜檢查沒過，處理好之前夜班不會執行它',
  pr_blocked: '現在開不了 PR，要處理好再開，還是直接收工？',
  cloud_quiet: '雲端 session 還沒開 PR，要繼續等嗎？',
}

/** The line under a task's title. */
export function tokenView(task: CanvasTask, tasks: readonly CanvasTask[], now: number): TokenView {
  if (task.status === 'done') return { label: '完成', tone: 'done' }
  if (task.status === 'confirmed') {
    const stood = task.parked?.nodes[task.parked.index]?.name
    return { label: task.adjustment ? '正在評估調整' : stood ? `已停止，停在「${stood}」` : task.suggestedLoop ? '待開始' : '待開始，還沒選流程', tone: 'idle' }
  }
  if (task.status === 'waiting' && task.waiting) return { label: task.waiting.silent ? SILENT_SHORT : WAIT_SHORT[task.waiting.kind], tone: 'wait' }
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
  if (task.provisionedAt && task.dependencies?.status === 'pending' && (!run || run.endedAt)) return { label: '正在安裝依賴', tone: 'fresh' }
  if (!task.provisionedAt || !run) return { label: '正在建立 worktree', tone: 'fresh' }
  if (inCloud(task)) return run.cloud ? { label: `雲端執行中 · ${duration(now - run.startedAt)}`, tone: 'run' } : { label: '正在開雲端 session', tone: 'fresh' }
  const attempt = task.runs.filter((r) => r.nodeId === run.nodeId).length
  if (run.feedback && attempt > 1) return { label: `第 ${attempt} 次 · ${duration(now - run.startedAt)}`, tone: 'retry' }
  return { label: `執行中 · ${duration(now - (run.prEventAt ?? run.startedAt))}`, tone: 'run' }
}

/** Earlier nodes a task can be sent back to from where it stands: one without a session has nothing to do again. */
export function backTargets(task: Pick<CanvasTask, 'placement'>): LoopNode[] {
  const p = task.placement
  return p ? p.nodes.slice(0, p.index).filter((n) => !SESSIONLESS.includes(n.kind)) : []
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
  upgrade: '改成一般流程',
  start: '照樣開始',
  reply: '回覆…',
  go_on: '接著做',
  fix: '請 agent 修正',
  finish: '不開 PR，直接收工',
  adjust_apply: '確認新版',
  adjust_apply_all: '確認，並更新其他任務',
  adjust_separate: '另開一張任務',
  adjust_merge: '併入這張',
  adjust_drop: '放棄調整',
  adjust_retry: '重試',
}

/** What each wait accepts; the engine refuses anything else. */
export const WAIT_ACTIONS: Record<WaitKind, readonly DecideAction[]> = {
  permission: ['allow', 'deny', 'stop'],
  check_failed: ['fix', 'retry', 'finish', 'force', 'back', 'stop'],
  rounds_exhausted: ['more', 'back', 'stop'],
  no_report: ['reply', 'remind', 'treat_done', 'stop'],
  question: ['reply', 'remind', 'treat_done', 'stop'],
  confirm: ['pass', 'back', 'stop'],
  deps_stopped: ['start', 'stop'],
  launch_failed: ['retry', 'stop'],
  session_lost: ['go_on', 'retry', 'stop'],
  pr_watch_failed: ['retry', 'finish', 'stop'],
  repeated_failure: ['more', 'back', 'stop'],
  scope_exceeded: ['pass', 'upgrade', 'back', 'stop'],
  adjust: ['adjust_apply', 'adjust_apply_all', 'adjust_separate', 'adjust_merge', 'adjust_drop', 'adjust_retry'],
  preflight: ['retry', 'start', 'stop'],
  pr_blocked: ['retry', 'finish', 'back', 'stop'],
  cloud_quiet: ['go_on', 'reply', 'retry', 'stop'],
}

const PRIMARY: Partial<Record<WaitKind, DecideAction>> = {
  permission: 'allow',
  check_failed: 'fix',
  rounds_exhausted: 'more',
  no_report: 'remind',
  question: 'reply',
  confirm: 'pass',
  deps_stopped: 'start',
  launch_failed: 'retry',
  session_lost: 'go_on',
  pr_watch_failed: 'retry',
  repeated_failure: 'back',
  scope_exceeded: 'pass',
  preflight: 'retry',
  pr_blocked: 'retry',
  cloud_quiet: 'go_on',
}

/** The same action, named for what it does to this wait. */
const LABELS_FOR: Partial<Record<WaitKind, Partial<Record<DecideAction, string>>>> = {
  check_failed: { retry: '重新檢查' },
  session_lost: { retry: '重跑這一步' },
  scope_exceeded: { pass: '接受這些改動' },
  pr_watch_failed: { finish: '不再監看，直接收工' },
  preflight: { retry: '重新檢查', start: '現在開始', stop: '移出夜班' },
  pr_blocked: { retry: '重新檢查' },
  cloud_quiet: { go_on: '繼續等', reply: '傳訊息…', retry: '重開雲端 session' },
}

/** One way to settle a wait, as every screen offers it. */
export interface Offer<Id extends string> {
  id: Id
  label: string
  primary: boolean
  /** Asks for a sentence, or for one of a few steps, before it runs. */
  input?:
    | { kind: 'text'; placeholder: string; submitLabel: string; optional?: boolean }
    | { kind: 'choice'; options: { value: string; label: string }[] }
}

export type DecideOffer = Offer<DecideAction>

/** What something that waits asks the person, and what they can answer. */
export interface Ask<Id extends string> {
  title: string
  evidence: string[]
  offers: Offer<Id>[]
}

export type TaskAsk = Ask<DecideAction>

const TEXT_INPUTS = {
  deny: { kind: 'text' as const, placeholder: '告訴 agent 為什麼不行、要改成怎麼做（可以不寫）', submitLabel: '拒絕', optional: true },
  reply: { kind: 'text' as const, placeholder: '回答 agent', submitLabel: '送出' },
}

const CLOUD_INPUT = { kind: 'text' as const, placeholder: '要雲端 session 做什麼', submitLabel: '送出' }

/** 允許 answers the dialog with Enter, so it needs the whole request on screen. */
const canAllow = (w: Pick<CanvasWaiting, 'request'>) => Boolean(w.request && !w.request.truncated)

const requestLine = ({ request }: Pick<CanvasWaiting, 'request'>) => (request ? [`工具：${request.tool}${request.note ? `（${request.note}）` : ''}`] : [])

const FILES_SHOWN = 12

function filesLine(files: readonly string[] = []): string[] {
  if (!files.length) return []
  const more = files.length > FILES_SHOWN ? `…等 ${files.length} 個${files.length >= FILES_KEPT ? '以上' : ''}` : ''
  return [`檔案：${files.slice(0, FILES_SHOWN).join('、')}${more}`]
}

/** The question of a dialog that cannot be read; none may be up when the agent only went silent. */
const inTerminal = (w: { silent?: boolean }) => (w.silent ? 'agent 沒有動靜，請到終端機看一下' : 'agent 跳出對話框，請在終端機裡回答')

/** What a waiting task asks the person, and what they can answer. */
export function taskAsk(task: CanvasTask): TaskAsk | null {
  const w = task.waiting
  if (task.status !== 'waiting' || !w) return null
  const evidence = w.kind === 'adjust' ? w.reason.split('。').filter(Boolean) : [w.reason]
  if (w.request) evidence.push(...requestLine(w))
  else if (w.command) evidence.push(`指令：${w.command}`)
  evidence.push(...filesLine(w.files))
  const targets = backTargets(task)
  const offered: readonly DecideAction[] = w.kind === 'adjust' ? (task.adjustment ? adjustActions(task.adjustment) : []) : WAIT_ACTIONS[w.kind]
  const fits = (id: DecideAction): boolean => {
    switch (id) {
      case 'back': return targets.length > 0
      case 'allow': return canAllow(w)
      // Esc on a trust or login screen quits the agent.
      case 'deny': return !w.silent
      case 'upgrade': return Boolean(task.quick)
      case 'go_on': return w.kind === 'cloud_quiet' || canGoOn(task)
      case 'finish': return w.kind !== 'check_failed' || currentNode(task)?.kind === 'open_pr'
      default: return true
    }
  }
  const shown = offered.filter(fits)
  // Codex has no conversation to go on with, so running the step again is what is left.
  const main = w.kind === 'adjust' ? shown[0]
    : w.kind === 'session_lost' && !shown.includes('go_on') ? 'retry'
    // Looking again changes nothing in a project that has nowhere to push.
    : w.reason.endsWith(NO_REMOTE) && w.kind === 'pr_blocked' ? 'finish'
    : w.reason.endsWith(NO_REMOTE) && w.kind === 'preflight' ? 'start'
    : PRIMARY[w.kind]
  const offers = shown.map((id): DecideOffer => ({
    id,
    label: LABELS_FOR[w.kind]?.[id] ?? ACTION_LABELS[id],
    primary: id === main,
    ...(id === 'deny' || id === 'reply' ? { input: id === 'reply' && w.kind === 'cloud_quiet' ? CLOUD_INPUT : TEXT_INPUTS[id] } : {}),
    ...(id === 'back' ? { input: { kind: 'choice' as const, options: targets.map((n) => ({ value: n.id, label: n.name })) } } : {}),
  }))
  return { title: w.kind === 'permission' && !canAllow(w) ? inTerminal(w) : WAIT_ASK[w.kind], evidence, offers }
}

interface PlanWait {
  short: string
  ask: string
  /** The first one is the way on. */
  actions: readonly PlanAction[]
}

const PLAN_WAITS: Record<PlanWaitKind, PlanWait> = {
  question: { short: '等你回覆', ask: 'agent 在等你回答', actions: ['reply', 'recheck'] },
  no_report: { short: '規劃停下', ask: '規劃停下來了，還沒寫完，要怎麼處理？', actions: ['go_on', 'reply', 'recheck'] },
  permission: { short: '等權限確認', ask: 'agent 要執行一個動作，要允許嗎？', actions: ['allow', 'deny'] },
  session_lost: { short: 'session 中斷', ask: '規劃的 session 中斷了，要接著做嗎？', actions: ['go_on'] },
  launch_failed: { short: '啟動失敗', ask: '規劃沒能啟動，要重試嗎？', actions: ['go_on'] },
  files_changed: { short: '專案有變動', ask: '規劃期間專案資料夾有變動，要以現在的內容繼續嗎？', actions: ['go_on'] },
  brief: { short: '釐清好了，等你決定', ask: '釐清好了，要照這個方向規劃嗎？', actions: ['plan_it', 'reply', 'close'] },
  sent_back: { short: '退回太多次', ask: '前面的規劃又被退回，要怎麼處理？', actions: ['send_back', 'reply'] },
}

/** One stopped before the reason was kept. */
const PLAN_STOPPED: PlanWait = { short: '停下等你', ask: '規劃停下來了，要繼續嗎？', actions: ['go_on'] }

const planWaitOf = (plan: Research): PlanWait => (plan.waiting?.kind ? PLAN_WAITS[plan.waiting.kind] : PLAN_STOPPED)

/** The actions a stopped plan takes; the engine refuses anything else. */
export const planActions = (plan: Research): readonly PlanAction[] => (plan.status === 'waiting' ? planWaitOf(plan).actions : [])

const PLAN_LABELS: Record<PlanAction, string> = { allow: '允許一次', deny: '拒絕並說明…', reply: '回覆…', go_on: '繼續規劃', recheck: '重新檢查', plan_it: '照這個方向規劃', close: '不做，結案', send_back: '再退回一次' }

/** What a plan that stopped asks the person, in the same shape as a task's. */
export function planStop(plan: Research): Ask<PlanAction> | null {
  const w = plan.waiting
  if (plan.status !== 'waiting' || !w) return null
  const { ask, actions } = planWaitOf(plan)
  const shown = actions.filter((id) => (id !== 'allow' || canAllow(w)) && (id !== 'deny' || !w.silent))
  return {
    title: w.kind === 'permission' && !canAllow(w) ? inTerminal(w) : ask,
    // Its question says more than 「停下來等你回覆」 would.
    evidence: [...(stageOf(plan) === 'intake' || w.kind === 'brief' || w.kind === 'sent_back' ? [] : [`目前是${STAGE_LABELS[stageOf(plan)]}`]), ...(w.kind === 'question' && w.message ? [] : [w.reason]), ...requestLine(w), ...filesLine(w.files)],
    offers: shown.map((id) => ({
      id,
      label: w.kind === 'launch_failed' && id === 'go_on' ? '重試' : PLAN_LABELS[id],
      primary: id === actions[0],
      ...(id === 'deny' || id === 'reply' ? { input: TEXT_INPUTS[id] } : {}),
    })),
  }
}

/** The two ways to say yes to a plan, the one asked for at the start last and primary. */
export function confirmChoices(plan: Research, startable: number): PlanSchedule[] {
  if (!startable) return ['now']
  return plan.schedule === 'night' ? ['now', 'night'] : ['night', 'now']
}

export const confirmLabel = (schedule: PlanSchedule, startable: number, total: number) =>
  startable === 0 ? `確認，產出 ${total} 張任務` : schedule === 'night' ? `確認並排進夜班 ${startable} 張` : `確認並開始 ${startable} 張任務`

export interface PlanAsk {
  title: string
  questions: { question: string; suggestion: string }[]
  summary: string
}

/** What a finished plan asks the person. */
export function planAsk(plan: Research): PlanAsk {
  const questions = plan.scope?.questions ?? []
  const reason = plan.kindHistory?.at(-1)?.reason
  const size = plan.route && plan.kind !== 'investigation' ? `規模：${ROUTE_LABELS[plan.route]}${plan.routeByUser ? '（你指定的）' : ''}` : null
  return {
    title: plan.roles ? `大型規劃好了，請你確認方向${questions.length ? `，有 ${questions.length} 個假設` : ''}` : questions.length ? `規格好了，有 ${questions.length} 個假設要你確認` : '規格好了，請你確認',
    questions,
    summary: [size, plan.scope ? `${plan.batches ? '第一批' : ''}範圍${SCOPE_LABELS[scopeSize(plan.scope, plan.proposals?.length ?? 0)]}，預計改 ${plan.scope.files?.length ?? '？'} 個檔案` : null, reason ? `選這個流程的理由：${reason}` : null, plan.roles && plan.roles.length < 4 ? `略過${(['ux', 'architect'] as const).filter((id) => !plan.roles!.includes(id)).map((id) => STAGE_LABELS[id]).join('、')}${plan.rolesReason ? `：${plan.rolesReason}` : ''}` : null].filter(Boolean).join(' · '),
  }
}

/** The person's own answers, sent back so that the spec says the same. */
export function answersText(questions: readonly { question: string; suggestion: string }[], answers: readonly string[]): string {
  return [
    '我對待確認事項的回答：',
    ...questions.map((q, i) => {
      const answer = answers[i]?.trim() || q.suggestion
      return `${i + 1}. ${q.question} → ${answer}${answer === q.suggestion ? '（照你的建議）' : ''}`
    }),
    '',
    '請照這些回答更新已經寫好的規格檔案，並把 scope.json 裡這幾題的 suggestion 改成我的回答，再回報一次。',
  ].join('\n')
}

export const CANVAS_KIND_LABELS: Record<string, string> = Object.fromEntries([
  ...(Object.keys(WAIT_SHORT) as WaitKind[]).map((kind) => [`canvas_${kind}`, WAIT_SHORT[kind]]),
  ...(Object.keys(PLAN_WAITS) as PlanWaitKind[]).map((kind) => [`plan_${kind}`, PLAN_WAITS[kind].short]),
  ['plan_stopped', PLAN_STOPPED.short],
  ['canvas_silent', SILENT_SHORT],
])

/** A plan being written, or a task: what the page lists. */
export type FactoryItem =
  | { kind: 'plan'; id: string; title: string; projectName: string; projectPath: string; plan: Research }
  | { kind: 'task'; id: string; title: string; projectName: string; projectPath: string; task: CanvasTask }

export const planItem = (plan: Research): FactoryItem => ({ kind: 'plan', id: plan.id, title: plan.title, projectName: plan.projectName, projectPath: plan.projectPath, plan })
export const taskItem = (task: CanvasTask): FactoryItem => ({ kind: 'task', id: task.id, title: task.title, projectName: task.projectName, projectPath: task.projectPath, task })

export function findItem(state: Pick<CanvasState, 'tasks' | 'researches'>, id: string | null): FactoryItem | null {
  const task = state.tasks.find((t) => t.id === id)
  if (task) return taskItem(task)
  const plan = state.researches.find((r) => r.id === id)
  return plan ? planItem(plan) : null
}

export const planWaits = (r: Research) => r.status === 'waiting' || (r.status === 'awaiting_confirm' && !r.autoPass)

const waitingSince = (item: FactoryItem): number =>
  item.kind === 'task' ? item.task.waiting?.at ?? 0 : item.plan.waiting?.at ?? item.plan.reportedAt ?? 0

/** How long it has waited for the person, the way one would say it; '' when that is not known. */
export function waitedFor(item: FactoryItem, now: number): string {
  const since = waitingSince(item)
  if (!since) return ''
  const m = minutes(since, now)
  return m < 1 ? '剛剛' : m < 60 ? `等了 ${m} 分` : m < 1440 ? `等了 ${Math.floor(m / 60)} 小時` : `等了 ${Math.floor(m / 1440)} 天`
}

/** The session that is at work on an item, or was last; null when it has none. */
export function sessionOf(item: FactoryItem): string | null {
  if (item.kind === 'plan') return researchSessionKey(item.plan)
  if (item.task.adjustment) return adjustSessionKey(item.id, item.task.adjustment.n)
  const run = currentRun(item.task)
  return run ? nodeSessionKey(item.id, run.seq) : null
}

const TOOL_DOING: Record<string, string> = {
  Read: '讀檔案', NotebookRead: '讀檔案', Edit: '改檔案', MultiEdit: '改檔案', NotebookEdit: '改檔案', apply_patch: '改檔案', Write: '寫檔案',
  Bash: '執行指令', PowerShell: '執行指令', BashOutput: '看指令的結果', shell: '執行指令', exec_command: '執行指令',
  Grep: '搜尋程式碼', Glob: '找檔案', LS: '找檔案', Task: '派 sub-agent', Agent: '派 sub-agent',
  WebFetch: '看網頁', WebSearch: '搜尋網頁', Skill: '載入 skill', TodoWrite: '整理待辦', TaskCreate: '整理待辦', TaskUpdate: '整理待辦', update_plan: '整理待辦',
}

/** What the agent is doing now and how many of its own to-dos are done, from its transcript; null when it says nothing. */
export function doingNow(progress: Pick<TaskProgress, 'todos' | 'activity'> | null | undefined): { text: string; done: number; total: number } | null {
  if (!progress) return null
  const todos = progress.todos ?? []
  const done = todos.filter((t) => t.status === 'completed').length
  const now = todos.find((t) => t.status === 'in_progress')
  const { state, tool } = progress.activity
  const text = now ? now.activeForm || now.content : state === 'working' ? (tool ? TOOL_DOING[tool] ?? `使用 ${tool.replace(/^mcp__/, '')}` : '思考中') : ''
  return text || todos.length ? { text, done, total: todos.length } : null
}

/** Everything an item cost: planning, its finished steps and the session at work now; null when nothing is known. */
export function spent(parts: readonly (TokenUsage | null | undefined)[]): TokenUsage | null {
  const known = parts.filter((u): u is TokenUsage => Boolean(u))
  if (!known.length) return null
  return known.reduce((a, b) => ({
    input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite,
    reasoning: a.reasoning + b.reasoning, turns: (a.turns ?? 0) + (b.turns ?? 0),
  }))
}

/** How long its steps have been at work, a step still running up to `now`; waiting for a PR's news is not work. */
export function workedFor(task: Pick<CanvasTask, 'runs' | 'placement' | 'parked'>, now: number, nodeId?: string): number {
  const nodes = task.placement?.nodes ?? task.parked?.nodes ?? []
  const works = (id: string) => !['watch_pr', 'confirm', 'finish'].includes(nodes.find((n) => n.id === id)?.kind ?? '')
  return task.runs
    .filter((r) => (nodeId ? r.nodeId === nodeId : works(r.nodeId)))
    .reduce((ms, r) => ms + Math.max(0, (r.endedAt ?? now) - r.startedAt), 0)
}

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
    else if (orderOpen(plan, state)) lists.running.push(planItem(plan))
    else if (!plan.taskIds?.some((id) => state.tasks.some((t) => t.id === id))) lists.done.push(planItem(plan))
  }
  lists.waiting.sort((a, b) => waitingSince(a) - waitingSince(b))
  lists.running.sort((a, b) => createdAt(b) - createdAt(a))
  lists.done.sort((a, b) => finishedAt(b) - finishedAt(a))
  return lists
}

export function typeLabel(item: FactoryItem, templates: readonly LoopTemplate[]): string {
  if (item.kind === 'plan') {
    const { kind, route } = item.plan
    return [route && kind !== 'investigation' && ROUTE_LABELS[route], kind ? RESEARCH_KIND_LABELS[kind] : '判斷類型中'].filter(Boolean).join(' · ')
  }
  return item.task.placement?.templateName ?? templates.find((t) => t.id === item.task.suggestedLoop)?.name ?? '未選流程'
}

/** 「第 1／3 批進行中」 of an order whose batches are not all done. */
function orderLine(order: Research, state: Pick<CanvasState, 'tasks' | 'researches'>): string {
  const views = batchViews(order, state)
  const at = (want: string) => views.flatMap((v, i) => (v.state === want ? [i + 1] : []))
  const say = (list: number[], what: string) => (list.length ? `第 ${list.join('、')}／${views.length} 批${what}` : null)
  const busy = [say(at('running'), '進行中'), say(at('planning'), '細拆中')].filter(Boolean)
  const held = views.find((v) => v.state === 'waiting')
  return busy.length ? busy.join(' · ') : held ? `第 ${views.indexOf(held) + 1}／${views.length} 批在等「${held.waitsFor.map((b) => b.title).join('」、「')}」` : `${views.length} 批都結束了`
}

export function statusLine(item: FactoryItem, tasks: readonly CanvasTask[], now: number, researches: readonly Research[] = []): string {
  if (item.kind === 'task') return tokenView(item.task, tasks, now).label
  const { plan } = item
  if (plan.quotaWait) return quotaLine(plan.quotaWait)
  if (plan.autoPass) return '規格自動通過，準備開始'
  if (plan.status === 'waiting') return plan.waiting?.silent ? SILENT_SHORT : planWaitOf(plan).short
  if (plan.status === 'awaiting_confirm') return '規格等你確認'
  if (plan.status === 'concluded') return '有結論，沒有轉成任務'
  if (plan.status === 'confirmed' && plan.batches && researches.length) return orderLine(plan, { tasks: [...tasks], researches: [...researches] })
  if (plan.status === 'confirmed') return '規格已確認，產出的任務已刪除'
  const role = stageOf(plan)
  if (role !== 'intake') return `${STAGE_LABELS[role]}${role === 'analyst' ? '釐清' : '規劃'}中 · ${duration(now - (plan.stages!.at(-1)!.startedAt))}`
  return `${plan.reopenedAt ? '正在更新規格' : plan.kind === 'investigation' ? '調查中' : '規劃中'} · ${duration(now - (plan.reopenedAt ?? plan.createdAt))}`
}

export type StepState = 'done' | 'now' | 'wait' | 'todo' | 'skipped'
export interface StepView {
  id: string
  label: string
  state: StepState
  /** Absent on a planning step. */
  node?: LoopNode
  /** Who does a planning step. */
  role?: StageRole
}

export const STEP_STATE_LABELS: Record<StepState, string> = { done: '完成', now: '進行中', wait: '等你', todo: '', skipped: '略過' }

const BATCH_STEP: Record<BatchState, StepState> = { waiting: 'todo', planning: 'now', running: 'now', done: 'done', cancelled: 'skipped', lost: 'skipped' }

/** One step while one session plans it all, one for each role otherwise. */
function planSteps(plan: Research, state: StepState): StepView[] {
  const current = stageOf(plan)
  const order: StageRole[] = [
    ...(plan.stages?.some((s) => s.role === 'analyst') || plan.route === 'clarify' ? ['analyst' as const] : []),
    'intake',
    ...(plan.roles ?? []),
  ]
  const at = order.indexOf(current)
  return order.map((role, i) => ({
    id: role === 'intake' ? 'plan' : `role:${role}`,
    label: role !== 'intake' ? STAGE_LABELS[role] : plan.roles || sizeOf(plan) === 'large' ? STAGE_LABELS.intake : plan.kind === 'investigation' ? '調查' : plan.parentId ? STAGE_LABELS.po : '規劃',
    state: plan.status === 'concluded' && i > at ? 'skipped' : i < at ? 'done' : i === at ? state : 'todo',
    role,
  }))
}

/** What the roles of a plan took: each step's sessions together. */
export function stageCost(plan: Research, role: StageRole, now: number): { ms: number; usage: TokenUsage | null } | null {
  const stages = plan.stages?.filter((s) => s.role === role) ?? []
  if (!stages.length) return null
  const current = plan.stages!.at(-1)!
  const over = plan.reportedAt ?? plan.waiting?.at ?? now
  return {
    ms: stages.reduce((sum, s) => sum + (s.endedAt ?? over) - s.startedAt, 0),
    usage: spent([...stages.map((s) => s.usage), current.role === role ? plan.usage : undefined]),
  }
}

/** Every step of a flow with where the item stands; 收工 is VibeFlow's own and not shown. */
export function stepsOf(item: FactoryItem, templates: readonly LoopTemplate[], known?: Pick<CanvasState, 'tasks' | 'researches'>): StepView[] {
  const shown = (nodes: readonly LoopNode[]) => nodes.filter((n) => n.kind !== 'finish')
  if (item.kind === 'plan') {
    const { plan } = item
    const state: StepState = plan.status === 'concluded' || plan.status === 'confirmed' ? 'done' : planWaits(plan) ? 'wait' : 'now'
    if (plan.status === 'confirmed' && plan.batches && known) {
      return [
        ...planSteps(plan, state),
        ...batchViews(plan, known).map((v, i): StepView => ({ id: `batch:${v.batch.key}`, label: `第 ${i + 1} 批：${v.batch.title}`, state: BATCH_STEP[v.state] })),
      ]
    }
    const loop = !plan.kind ? null : plan.route === 'quick' && plan.kind !== 'investigation' ? builtinTemplateId('quick') : LOOP_FOR_KIND[plan.kind]
    return [
      ...planSteps(plan, state),
      ...shown(templates.find((t) => t.id === loop)?.nodes ?? []).map((node): StepView => ({ id: node.id, label: node.name, state: 'todo', node })),
    ]
  }
  const { task } = item
  // One the person stopped keeps its place, so what it finished still shows.
  const p = task.placement ?? task.parked
  const at = p?.index ?? 0
  const planned = templates.find((t) => t.id === task.suggestedLoop)?.nodes ?? []
  const skipped = (id: string) => task.runs.filter((r) => r.nodeId === id).at(-1)?.result === 'skipped'
  return [
    ...(task.researchId ? [{ id: 'plan', label: '規劃', state: 'done' as const }] : []),
    ...shown(p?.nodes ?? (task.cloud && !task.pr ? cloudNodes(planned, task.cloud) : planned)).map((node, i): StepView => ({
      id: node.id,
      label: node.name,
      node,
      state: task.status === 'done' || i < at ? (skipped(node.id) ? 'skipped' : 'done') : i > at || !task.placement || task.status === 'queued' ? 'todo' : task.status === 'waiting' ? 'wait' : 'now',
    })),
  ]
}

/** Said of a finished task whose worktree was kept, since it held work no branch has. */
export const LEFT_WORK = '有內容沒進分支'

export const leftWork = (item: FactoryItem): boolean => item.kind === 'task' && item.task.status === 'done' && Boolean(item.task.worktreePath)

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
