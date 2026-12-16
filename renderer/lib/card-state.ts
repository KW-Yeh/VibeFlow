import { HANDOFF_STEP_LABELS, pipelineHandoff } from '@/lib/pipeline'
import { taskStatus } from '@/lib/status'
import { verifyDisplay } from '@/lib/taste'
import type { Task, TaskProgress } from '@/lib/types'

/**
 * Where a running card stands. VibeFlow does not guess whether an agent that
 * ended its turn asked something or reported back: it is only `stopped`.
 */
export type CardStateKind = 'working' | 'background' | 'handoff' | 'stuck' | 'quota' | 'stopped' | 'verifying' | 'verify_needs_you'

export interface CardState {
  kind: CardStateKind
  /** Short label: 執行中 / 背景執行中（2）/ 交接中 / 卡住 / 等額度 / 已停下. */
  label: string
  /** Why or what: the tool, the stuck reason, the reset time. */
  detail?: string
  /** Epoch ms the agent last did something — when a stop happened. */
  at?: number
}

function clock(ms: number): string {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

export function cardState(
  task: Pick<Task, 'launchError' | 'tags' | 'statusNote' | 'pipeline' | 'tasteVerify'>,
  progress: Pick<TaskProgress, 'activity'> | null | undefined
): CardState {
  const activity = progress?.activity
  const at = activity?.at
  if (task.launchError) return { kind: 'stuck', label: '卡住', detail: `開始失敗：${task.launchError}`, at }
  if (activity?.state === 'waiting' && activity.waitingFor === 'permission') {
    return { kind: 'stuck', label: '卡住', detail: '等你允許權限', at }
  }
  if (taskStatus(task) === 'stuck') return { kind: 'stuck', label: '卡住', detail: task.statusNote?.reason || undefined, at }
  const handoff = pipelineHandoff(task, activity)
  if (handoff) {
    const route = handoff.from && handoff.to ? `${handoff.from} → ${handoff.to}` : handoff.from
    return { kind: 'handoff', label: '交接中', detail: `${route}・${HANDOFF_STEP_LABELS[handoff.step]}`, at: handoff.since }
  }
  if (activity?.state === 'waiting' && activity.waitingFor === 'quota') {
    return { kind: 'quota', label: '等額度', detail: activity.resetsAt ? `${clock(activity.resetsAt)} 恢復` : undefined, at }
  }
  // A verify that needs the person outranks a plain stop: the agent is idle because of it.
  const verify = verifyDisplay(task.tasteVerify)
  if (verify?.tone === 'needs_you') return { kind: 'verify_needs_you', label: verify.label, detail: verify.detail, at: task.tasteVerify?.updatedAt }
  if (verify?.tone === 'active') return { kind: 'verifying', label: verify.label, at: task.tasteVerify?.updatedAt }
  if (activity?.state === 'waiting') {
    if (activity.background) return { kind: 'background', label: `背景執行中（${activity.background}）`, at }
    return { kind: 'stopped', label: '已停下', at }
  }
  if (!activity || activity.state === 'unknown') return { kind: 'stopped', label: '已停下' }
  return { kind: 'working', label: '執行中', detail: activity.tool, at }
}

/** The props StatusMark draws a state with. */
export function cardStateMark(state: CardState): { dot: string; spinning: boolean; label: string; pulse?: boolean } {
  const label = state.detail ? `${state.label}：${state.detail}` : state.label
  switch (state.kind) {
    case 'working':
    case 'background':
    case 'handoff':
    case 'verifying':
      return { dot: 'bg-primary', spinning: true, label }
    case 'verify_needs_you':
    case 'stuck':
      return { dot: 'bg-warning', spinning: false, label, pulse: true }
    case 'quota':
      return { dot: 'bg-transparent ring-[1.5px] ring-warning', spinning: false, label }
    case 'stopped':
      return { dot: 'bg-muted-foreground/70', spinning: false, label }
  }
}

/** 剛剛 · 5 分鐘前 · 2 小時前 · 3 天前 */
export function ago(at: number | undefined, now = Date.now()): string | null {
  if (!at) return null
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 60) return '剛剛'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} 分鐘前`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} 小時前`
  return `${Math.round(h / 24)} 天前`
}

/** One line for a list row: 「已停下 · 5 分鐘前」「卡住 · 等你允許權限」「執行中：Edit」. */
export function cardStateLine(state: CardState, now = Date.now()): string {
  if (state.kind === 'working') return state.detail ? `執行中：${state.detail}` : '執行中'
  if (state.kind === 'stuck' || state.kind === 'quota' || state.kind === 'handoff' || state.kind === 'verify_needs_you') return state.detail ? `${state.label} · ${state.detail}` : state.label
  const when = ago(state.at, now)
  return when ? `${state.label} · ${when}` : state.label
}

export function needsAttention(state: CardState): boolean {
  return state.kind === 'stuck' || state.kind === 'verify_needs_you'
}
