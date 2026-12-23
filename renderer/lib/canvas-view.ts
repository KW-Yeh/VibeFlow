import { adjustActions } from '../../packages/core/src/canvas-adjust'
import { currentNode, currentRun, nodeSessionKey, pendingDeps, researchSessionKey } from '../../packages/core/src/canvas'
import type { AttentionAction, AttentionItem } from '@/lib/attention'
import type { CanvasState, CanvasTask, DecideAction, LoopNode, PlanSchedule, Research, WaitKind } from '@/lib/types'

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

/** The line under a task's title on its token. */
export function tokenView(task: CanvasTask, tasks: readonly CanvasTask[], now: number): TokenView {
  if (task.status === 'done') return { label: '收工', tone: 'done' }
  if (task.status === 'waiting' && task.waiting) return { label: `卡住 · ${WAIT_SHORT[task.waiting.kind]}`, tone: 'wait' }
  if (task.adjustment) return { label: task.adjustment.quotaWait ? quotaLine(task.adjustment.quotaWait) : '正在評估調整', tone: 'run' }
  if (task.status === 'queued') {
    if (task.night) return { label: '夜班', tone: 'idle' }
    if (task.placement?.queued === 'held') return { label: '待開始', tone: 'idle' }
    if (task.placement?.queued === 'deps') {
      const names = pendingDeps(task, tasks).map((t) => `「${t.title}」`)
      return { label: names.length ? `等${names.join('、')}收工` : '等相依收工', tone: 'idle' }
    }
    return { label: task.placement?.queued === 'quota' ? '等額度恢復' : '等空位', tone: 'idle' }
  }
  if (task.quotaWait) return { label: quotaLine(task.quotaWait), tone: 'idle' }
  const run = currentRun(task)
  if (task.provisionedAt && currentNode(task)?.kind === 'watch_pr' && (!run || run.idleAt)) return { label: '監看中 · 等 PR 的新狀況', tone: 'idle' }
  if (!task.provisionedAt || !run) return { label: '剛送進 · 建立 worktree', tone: 'fresh' }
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

/** The session the task's terminal joins: its current run, or the last one it had. */
export function taskSessionKey(task: CanvasTask): string | null {
  const run = currentRun(task) ?? task.runs[task.runs.length - 1]
  return run ? nodeSessionKey(task.id, run.seq) : null
}

export const researchKey = (research: Research) => researchSessionKey(research.id)

/** Tasks waiting for the person, the longest-waiting first. */
export function waitingTasks(state: CanvasState): CanvasTask[] {
  return state.tasks
    .filter((t) => t.status === 'waiting' && t.waiting)
    .sort((a, b) => a.waiting!.at - b.waiting!.at)
}

export interface CanvasDecisions {
  decide(taskId: string, action: DecideAction, extra?: { note?: string; nodeId?: string }): Promise<void>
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
  stop: '停止閉環',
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
  const evidence = [w.reason]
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
          input: { kind: 'text', placeholder: '回答 agent，文字會送進這個節點的 session', submitLabel: '送出' },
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
  return {
    key: `canvas_${w.kind}:${task.id}`,
    kind: `canvas_${w.kind}`,
    taskId: task.id,
    title: task.title,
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

export interface Viewport {
  x: number
  y: number
  z: number
}

export const MIN_ZOOM = 0.4
export const MAX_ZOOM = 1.6
/** The first open stays readable instead of showing everything. */
export const FIRST_OPEN_MIN_ZOOM = 0.85
const VIEWPORT_KEY = 'vibeflow:canvas-viewport'

export const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(z * 100) / 100))

export function readViewport(): Viewport | null {
  try {
    const raw = JSON.parse(window.localStorage.getItem(VIEWPORT_KEY) ?? 'null') as Partial<Viewport> | null
    if (!raw || typeof raw.x !== 'number' || typeof raw.y !== 'number' || typeof raw.z !== 'number') return null
    if (![raw.x, raw.y, raw.z].every(Number.isFinite)) return null
    return { x: raw.x, y: raw.y, z: clampZoom(raw.z) }
  } catch {
    return null
  }
}

export function writeViewport(viewport: Viewport): void {
  try {
    window.localStorage.setItem(VIEWPORT_KEY, JSON.stringify(viewport))
  } catch {
    // Blocked storage: the canvas just opens at the default view next time.
  }
}

/** Fit a `w`×`h` world into a `vw`×`vh` window with a margin; below `minZoom` it overflows right and down instead. */
export function fitViewport(w: number, h: number, vw: number, vh: number, minZoom = MIN_ZOOM): Viewport {
  const margin = 24
  const z = Math.max(minZoom, clampZoom(Math.min((vw - margin * 2) / w, (vh - margin * 2) / h)))
  return { z, x: Math.max(margin, (vw - w * z) / 2), y: margin }
}

const EDGE = 28
const EDGE_STEP = 18

/** How far one drag-over moves the view when a carried task is held at the window's edge. */
export function edgePan(x: number, y: number, vw: number, vh: number): { dx: number; dy: number } {
  const along = (at: number, size: number) => (at < EDGE ? EDGE_STEP : at > size - EDGE ? -EDGE_STEP : 0)
  return { dx: along(x, vw), dy: along(y, vh) }
}

export function isToday(at: number | undefined, now: number): boolean {
  if (!at) return false
  const a = new Date(at)
  const b = new Date(now)
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

/** A loop's name as shown: built-ins are named for what they handle (新功能), others may already say 閉環. */
export const loopLabel = (name: string) => (name.endsWith('閉環') ? name : `${name}閉環`)
