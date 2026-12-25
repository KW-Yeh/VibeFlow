/*
 * The rules of the factory's night shift (docs/features/factory-autopilot/spec.md:
 * 夜班). Pure and renderer-safe; the time always comes in. The engine's side is
 * canvas-shift.ts.
 */
import { currentVersion } from './canvas-adjust'
import {
  holdsSlot,
  limitedAgents,
  pendingDeps,
  type CanvasShift,
  type CanvasState,
  type CanvasTask,
  type NightSettings,
} from './canvas'
import type { AgentCliId } from './agents'

export const DEFAULT_NIGHT: NightSettings = { auto: false, start: '22:00', end: '07:00', concurrency: 2, keepAwake: true }
/** The same trouble starting this many tasks ends the starting. */
export const ENV_FAILURE_LIMIT = 3

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/

export function resolveNightSettings(settings: { night?: Partial<NightSettings> } | undefined): NightSettings {
  const n = settings?.night ?? {}
  const start = typeof n.start === 'string' && CLOCK.test(n.start) ? n.start : DEFAULT_NIGHT.start
  const end = typeof n.end === 'string' && CLOCK.test(n.end) ? n.end : DEFAULT_NIGHT.end
  return {
    auto: n.auto === true,
    ...(typeof n.autoSince === 'number' ? { autoSince: n.autoSince } : {}),
    ...(start === end ? { start: DEFAULT_NIGHT.start, end: DEFAULT_NIGHT.end } : { start, end }),
    concurrency: Number.isInteger(n.concurrency) && n.concurrency! >= 1 && n.concurrency! <= 20 ? n.concurrency! : DEFAULT_NIGHT.concurrency,
    keepAwake: n.keepAwake !== false,
  }
}

export function nightSettingsProblem(n: Partial<NightSettings>): string | null {
  if (n.start !== undefined && !CLOCK.test(n.start)) return '開始時間要是 HH:MM'
  if (n.end !== undefined && !CLOCK.test(n.end)) return '結束時間要是 HH:MM'
  if (n.concurrency !== undefined && (!Number.isInteger(n.concurrency) || n.concurrency < 1 || n.concurrency > 20)) return '夜班同時張數要是 1 到 20'
  return null
}

/** The clock time on the day `days` after `day`; the calendar keeps it right across a clock change. */
function at(day: number, clock: string, days = 0): number {
  const [h, m] = clock.split(':').map(Number)
  const d = new Date(day)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days, h, m).getTime()
}

/** The latest night that has begun by `now`; it may be over already. */
export function lastWindow(n: Pick<NightSettings, 'start' | 'end'>, now: number): { start: number; end: number } {
  const today = at(now, n.start)
  const offset = today <= now ? 0 : -1
  return { start: at(now, n.start, offset), end: at(now, n.end, offset + (n.end <= n.start ? 1 : 0)) }
}

/** When a shift started now ends: the next end time. */
export function nextEnd(n: Pick<NightSettings, 'end'>, now: number): number {
  const today = at(now, n.end)
  return today > now ? today : at(now, n.end, 1)
}

export function shiftOpen(state: Pick<CanvasState, 'shift'>): boolean {
  return Boolean(state.shift && !state.shift.endedAt)
}

/** Tonight's list in the person's order; a task finishing its step first is not in it yet. */
export function nightTasks(state: Pick<CanvasState, 'tasks' | 'nightOrder'>): CanvasTask[] {
  const order = state.nightOrder ?? []
  const place = (t: CanvasTask) => {
    const i = order.indexOf(t.id)
    return i === -1 ? order.length : i
  }
  return state.tasks
    .filter((t) => t.night && !t.night.afterStep && t.status !== 'done')
    .sort((a, b) => place(a) - place(b) || a.night!.at - b.night!.at)
}

/** Whether a task's check before the night still speaks for it. */
export function checked(task: Pick<CanvasTask, 'night' | 'adjustments'>): boolean {
  const p = task.night?.preflight
  return p?.ok === true && p.version === currentVersion(task)
}

export type NightDue = { kind: 'start'; endsAt: number } | { kind: 'missed'; start: number } | { kind: 'end' } | null

/** What the clock asks for now. */
export function nightDue(state: Pick<CanvasState, 'tasks' | 'nightOrder' | 'shift' | 'settings' | 'nightMissed'>, now: number): NightDue {
  const { shift } = state
  if (shift && !shift.endedAt) return now >= shift.endsAt ? { kind: 'end' } : null
  const n = resolveNightSettings(state.settings)
  if (!n.auto) return null
  const list = nightTasks(state)
  if (!list.length) return null
  const w = lastWindow(n, now)
  if (shift && shift.startedAt >= w.start) return null
  if (now < w.end) return { kind: 'start', endsAt: w.end }
  const waited = (n.autoSince ?? 0) <= w.start && list.some((t) => t.night!.at < w.end)
  return waited && (state.nightMissed?.start ?? 0) < w.start ? { kind: 'missed', start: w.start } : null
}

/** Which of tonight's tasks may go now, before slots, limits and dependencies are asked. */
export function nightOpenings(state: Pick<CanvasState, 'tasks' | 'nightOrder' | 'shift' | 'settings'>): { ids: string[]; free: number } {
  const { shift } = state
  if (!shift || shift.endedAt || shift.stopped) return { ids: [], free: 0 }
  const running = state.tasks.filter((t) => shift.started.includes(t.id) && holdsSlot(t)).length
  return {
    ids: nightTasks(state).filter((t) => t.status === 'queued' && !t.adjustment && checked(t)).map((t) => t.id),
    free: Math.max(0, resolveNightSettings(state.settings).concurrency - running),
  }
}

/** In the reason of a session that ended before its agent showed any sign of life. */
export const QUIT_AT_ONCE = '一啟動就結束'

/** Trouble with the machine or an account rather than the task; null = the task's own. */
export function environmentCause(text: string): string | null {
  if (/ENOSPC|no space left on device|disk quota exceeded/i.test(text)) return '磁碟空間不足'
  if (/please run \/login|not logged in|not logged into|gh auth login|invalid api key|authentication[_ ]error|authentication failed|could not read username|oauth token has expired/i.test(text)) return '沒有登入或登入已過期'
  if (/could not resolve host|ENOTFOUND|network is unreachable/i.test(text)) return '沒有網路連線'
  if (text.includes(QUIT_AT_ONCE)) return `agent ${QUIT_AT_ONCE}`
  return null
}

/** A start failure as a cause to count: a known one, or its text without what differs between tasks. */
export function failureCause(reason: string): string {
  return environmentCause(reason) ?? reason.replace(/(?:[A-Za-z]:)?[\\/][^\s'"：:]+/g, '…').replace(/\bvf-[a-z0-9-]+|\b[0-9a-f]{7,40}\b/g, '…').slice(0, 200)
}

export function repeatedCause(failures: readonly string[]): string | null {
  return failures.find((f) => failures.filter((x) => x === f).length >= ENV_FAILURE_LIMIT) ?? null
}

/** Why a task on the list did not begin. */
export function notStartedReason(task: CanvasTask, state: Pick<CanvasState, 'tasks' | 'researches'>, shift: Pick<CanvasShift, 'stopped'>, by: 'time' | 'user'): string {
  if (task.waiting) return task.waiting.kind === 'preflight' ? '入夜檢查沒過' : task.waiting.reason
  const deps = pendingDeps(task, state.tasks)
  if (deps.length) return `等${deps.map((d) => `「${d.title}」`).join('、')}收工`
  if (shift.stopped) return `夜班停止啟動：${shift.stopped}`
  if (!checked(task)) return '入夜檢查還沒完成'
  const node = task.placement?.nodes[task.placement.index]
  if (node && limitedAgents(state).has(node.agent)) return `等 ${node.agent === 'codex' ? 'Codex' : 'Claude'} 額度恢復`
  return by === 'user' ? '你結束夜班時還沒輪到' : '到結束時間還沒輪到'
}

/** Other tasks on the list that plan to change the same files. */
export function overlaps(task: CanvasTask, list: readonly CanvasTask[]): { title: string; files: string[] }[] {
  const mine = new Set(task.scope?.files ?? [])
  return list
    .filter((t) => t.id !== task.id && t.projectPath === task.projectPath && (!task.researchId || t.researchId !== task.researchId || !linked(task, t)))
    .map((t) => ({ title: t.title, files: (t.scope?.files ?? []).filter((f) => mine.has(f)) }))
    .filter((o) => o.files.length > 0)
}

/** Tasks where one waits for the other never run side by side. */
const linked = (a: CanvasTask, b: CanvasTask) => a.after.includes(b.id) || b.after.includes(a.id)

export interface NightReport {
  prs: { id: string; title: string; pr: { number: number; url: string } }[]
  aside: { id: string; title: string; reason: string }[]
  others: { id: string; title: string; state: string }[]
  notStarted: { id: string; title: string; reason: string }[]
  quota: { agent: AgentCliId; ms: number }[]
}

/** 昨晚的結果, from what was recorded and where the tasks are now. */
export function nightReport(shift: CanvasShift, tasks: readonly CanvasTask[]): NightReport {
  const out: NightReport = { prs: [], aside: [], others: [], notStarted: [], quota: [] }
  for (const id of shift.started) {
    const t = tasks.find((x) => x.id === id)
    const title = t?.title ?? shift.titles[id] ?? id
    if (!t) out.others.push({ id, title, state: '已刪除' })
    else {
      if (t.waiting) out.aside.push({ id, title, reason: t.waiting.reason })
      if (t.pr) out.prs.push({ id, title, pr: t.pr })
      if (!t.waiting && !t.pr) {
        out.others.push({ id, title, state: t.status === 'done' ? '已收工' : t.status === 'running' ? (t.quotaWait ? '等額度恢復' : '還在執行') : '待開始' })
      }
    }
  }
  for (const [id, reason] of Object.entries(shift.notStarted ?? {})) {
    if (!shift.started.includes(id)) out.notStarted.push({ id, title: tasks.find((x) => x.id === id)?.title ?? shift.titles[id] ?? id, reason })
  }
  const end = shift.endedAt ?? shift.startedAt
  for (const q of shift.quota) {
    const ms = Math.max(0, (q.until ?? end) - q.since)
    const same = out.quota.find((x) => x.agent === q.agent)
    if (same) same.ms += ms
    else out.quota.push({ agent: q.agent, ms })
  }
  return out
}
