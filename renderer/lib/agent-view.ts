/* What the page says about the Agent Server's agents and goals (docs/features/agent-server). No React. */
import type {
  AgentStatus, AgentView, AssignmentView, Goal, GoalLimits, OrderView, PartState, PermissionRequest, Schedule, ServerSnapshot, ThreadEvent,
} from '../../packages/agent-server/src/types'
import { VIBEFLOW } from '../../packages/agent-server/src/types'
import { ASSIGNMENT_WORD, GOAL_WORD, goalWord, isOver, needsPerson } from '../../packages/agent-server/src/words'
import type { HabitatStatus } from '../../packages/core/src/habitat'

export const AGENT_WORD: Record<AgentStatus, string> = { idle: '閒晃', working: '工作中', waiting: '等你', terminal: '終端機中' }
/** How it looks in the scene: whoever talks with its person in a terminal is at work. */
export const moodOf = (status: AgentStatus): HabitatStatus => (status === 'terminal' ? 'working' : status)

export { ASSIGNMENT_WORD, CRITERION_WORD, goalWord, isOver, needsPerson, PART_WORD } from '../../packages/agent-server/src/words'

export type GoalTone = 'warning' | 'work' | 'good' | 'bad' | 'quiet'
export const goalTone = (goal: Pick<Goal, 'status' | 'waiting'>): GoalTone =>
  needsPerson(goal) ? 'warning' : goal.status === 'done' ? 'good' : goal.status === 'incomplete' ? 'bad' : ['running', 'verifying', 'drafting'].includes(goal.status) ? 'work' : 'quiet'

export interface AgentWait {
  key: string
  agentId: string
  name: string
  /** The goal it is about, or the conversation when there is none. */
  goalId?: string
  /** The work to be confirmed, in that conversation. */
  assignmentId?: string
  threadId: string
  title: string
  reason: string
}

/** Everything the agents wait for their person with, the oldest first. */
export function agentWaits(state: Pick<ServerSnapshot, 'agents' | 'goals' | 'threads' | 'assignments'>): AgentWait[] {
  const nameOf = (id: string) => (id === VIBEFLOW ? 'VibeFlow' : state.agents.find((a) => a.id === id)?.name ?? '')
  const goals = state.goals.filter(needsPerson).sort((a, b) => (a.waiting?.at ?? a.createdAt) - (b.waiting?.at ?? b.createdAt)).map((g): AgentWait => ({
    key: `goal:${g.id}`, agentId: g.agentId, name: nameOf(g.agentId), goalId: g.id, threadId: `goal-${g.id}`, title: g.title, reason: `${goalWord(g)}${g.waiting?.reason ? `：${g.waiting.reason}` : ''}`,
  }))
  const asks = state.threads.filter((t) => t.kind !== 'goal').flatMap((t) => (t.waiting ?? []).map(({ agentId, request }): AgentWait => ({
    key: request.id, agentId, name: nameOf(agentId), threadId: t.id, title: t.kind === 'direct' ? '單獨聊天' : t.name, reason: `等你允許：${request.tool}`,
  })))
  const drafts = state.assignments.filter((a) => a.status === 'draft').sort((a, b) => a.createdAt - b.createdAt).map((a): AgentWait => ({
    key: `assignment:${a.id}`, agentId: a.by, name: nameOf(a.by), assignmentId: a.id, threadId: a.threadId, title: a.summary, reason: `等你確認分工：${a.parts.length} 項`,
  }))
  return [...asks, ...drafts, ...goals]
}

/** The goals still going first, then the latest ones that ended. */
export const goalsOf = (goals: readonly Goal[], agentId: string): Goal[] =>
  goals.filter((g) => g.agentId === agentId).sort((a, b) => Number(isOver(a)) - Number(isOver(b)) || Number(needsPerson(b)) - Number(needsPerson(a)) || (b.endedAt ?? b.createdAt) - (a.endedAt ?? a.createdAt))

/** The ones still going first, each group the latest first. */
const openFirst = (orders: readonly OrderView[]): OrderView[] => {
  const rank = (o: OrderView) => (o.status === 'waiting' ? 0 : o.status === 'going' || o.status === 'sending' ? 1 : 2)
  return [...orders].sort((a, b) => rank(a) - rank(b) || b.at - a.at)
}
export const ordersOf = (orders: readonly OrderView[], goalId: string): OrderView[] => openFirst(orders.filter((o) => o.goalId === goalId))

/** One agent's work by what it means to its person. A goal whose order waits for them waits too. */
export function workOf(goals: readonly Goal[], orders: readonly OrderView[], agentId: string): { waiting: Goal[]; going: Goal[]; over: Goal[]; chat: OrderView[] } {
  const mine = goalsOf(goals, agentId)
  const waits = (g: Goal) => needsPerson(g) || orders.some((o) => o.goalId === g.id && o.status === 'waiting')
  const open = mine.filter((g) => !isOver(g))
  return { waiting: open.filter(waits), going: open.filter((g) => !waits(g)), over: mine.filter(isOver), chat: openFirst(orders.filter((o) => o.agentId === agentId && !o.goalId)) }
}

export const ORDER_TONE: Record<OrderView['status'], GoalTone> = { sending: 'quiet', going: 'work', waiting: 'warning', done: 'good', stopped: 'bad', gone: 'quiet' }

/** Where an order is, in one line: its only task's own words, or how many of several are done. */
export function orderText({ status, items }: Pick<OrderView, 'status' | 'items'>): string {
  if (status === 'sending') return '正在送到工廠'
  if (status === 'gone') return '已從工廠刪除'
  if (items.length === 1) return `${items[0].waits ? '等你：' : ''}${items[0].stage}`
  const count = (test: (i: OrderView['items'][number]) => boolean) => items.filter(test).length
  const [waiting, ended] = [count((i) => Boolean(i.waits)), count((i) => Boolean(i.over))]
  return [`${items.length} 項`, ended && `${ended} 項結束`, waiting && `${waiting} 項等你`].filter(Boolean).join('，')
}

export const PART_TONE: Record<PartState, GoalTone> = {
  draft: 'quiet', waiting: 'quiet', blocked: 'warning', going: 'work', needs: 'warning', done: 'good', incomplete: 'bad', stopped: 'bad', returned: 'warning', cancelled: 'quiet',
}
/** Work split among agents waits as soon as one part of it does. */
export const assignmentTone = ({ status, parts }: Pick<AssignmentView, 'status' | 'parts'>): GoalTone =>
  status === 'draft' || (status === 'running' && parts.some((p) => ['warning', 'bad'].includes(PART_TONE[p.state]))) ? 'warning' : status === 'running' || status === 'closing' ? 'work' : 'quiet'
/** One that was cancelled is not counted. */
export function doneText({ parts }: Pick<AssignmentView, 'parts'>): string {
  const wanted = parts.filter((p) => p.state !== 'cancelled')
  return `${wanted.filter((p) => p.state === 'done').length}／${wanted.length} 項完成`
}
/** A part's orders in few words: how many, and the pull requests it waits for. */
export function ordersText(orders: readonly Pick<OrderView, 'status' | 'items'>[]): string {
  const over = orders.filter((o) => ['done', 'stopped', 'gone'].includes(o.status)).length
  const open = orders.flatMap((o) => o.items).filter((i) => i.pr && !i.over).map((i) => `#${i.pr!.number}`)
  const waits = orders.some((o) => o.status === 'waiting')
  return [`${orders.length} 張訂單${over ? `（${over} 張結束）` : ''}`, waits && '工廠等你處理', open.length && `PR ${open.join('、')} 還沒合併`].filter(Boolean).join('・')
}

export function duration(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  return minutes < 1 ? '不到 1 分鐘' : minutes < 60 ? `${minutes} 分鐘` : `${Math.floor(minutes / 60)} 小時${minutes % 60 ? ` ${minutes % 60} 分` : ''}`
}
export const tokens = (n: number): string => (n < 1000 ? String(n) : n < 1_000_000 ? `${Math.round(n / 1000)}k` : `${(n / 1_000_000).toFixed(1)}M`)

export const usedText = ({ used, limits }: Pick<Goal, 'used' | 'limits'>): string[] => [
  `${used.steps}／${limits.steps} 步`,
  `驗證 ${used.verifies}／${limits.verifies} 次`,
  `執行 ${duration(used.activeMs)}（上限 ${duration(limits.activeMs)}）`,
  `輸出 ${tokens(used.outputTokens)}${limits.outputTokens ? `／${tokens(limits.outputTokens)}` : ''} token`,
]

/** Which limit it is at, so that going on can offer more of that one. */
export function limitReached({ used, limits }: Pick<Goal, 'used' | 'limits'>): Partial<GoalLimits> | null {
  const more: Partial<GoalLimits> = {}
  if (used.steps >= limits.steps) more.steps = used.steps + 10
  if (used.verifies >= limits.verifies) more.verifies = used.verifies + 2
  if (used.activeMs >= limits.activeMs) more.activeMs = used.activeMs + 3600_000
  if (limits.outputTokens && used.outputTokens >= limits.outputTokens) more.outputTokens = used.outputTokens * 2
  return Object.keys(more).length ? more : null
}

export interface TimelineEntry {
  seq: number
  at: number
  kind: 'person' | 'agent' | 'note' | 'work' | 'mark' | 'plan' | 'verdict'
  label: string
  text?: string
  failed?: boolean
  /** The whole output is kept apart under this name. */
  full?: string
}

const WHAT = { reply: '回覆', step: '執行一步', draft: '草擬完成條件', verify: '驗證', review: '回顧', route: '決定由誰回答', split: '分工' } as const
const FROM: Partial<Record<NonNullable<Extract<ThreadEvent, { type: 'message' }>['source']>, string>> = { schedule: '排程', webhook: 'Webhook', factory: '工廠', server: 'VibeFlow' }

/** A goal's record as lines, oldest first; what only repeats another is left out. */
export function timeline(events: readonly ThreadEvent[]): TimelineEntry[] {
  let said = ''
  return events.flatMap((e): TimelineEntry[] => {
    const line = (kind: TimelineEntry['kind'], label: string, text?: string, more: Partial<TimelineEntry> = {}) => [{ seq: e.seq, at: e.at, kind, label, ...(text ? { text } : {}), ...more }]
    switch (e.type) {
      case 'message': {
        // Its reply is the last thing it said.
        if (e.from === 'agent' && e.text.trim() === said) return []
        const whole = e.external ? `${e.text}\n\n${e.external}` : e.text
        return line(e.from, e.from === 'note' ? 'VibeFlow' : e.from === 'agent' ? e.name ?? '' : FROM[e.source ?? 'person'] ?? '你', whole)
      }
      case 'said':
        said = e.text.trim()
        return line('agent', '說', e.text)
      case 'run-started': return line('mark', `${WHAT[e.what]}開始`)
      case 'run-ended': return e.outcome === 'done' ? [] : line('mark', e.outcome === 'interrupted' ? '這一步中斷了' : e.outcome === 'quota' ? '用量額度已滿' : '這一步失敗', e.detail, { failed: e.outcome === 'error' })
      case 'tool': return line('work', e.name, e.text)
      case 'tool-result': return line('work', e.failed ? '失敗' : '結果', e.text, { ...(e.failed ? { failed: true } : {}), ...(e.full ? { full: e.full } : {}) })
      case 'permission': return line('mark', `要求允許 ${e.request.tool}`, e.request.text)
      case 'permission-answered': return line('mark', { once: '允許了一次', goal: '允許了同類動作', deny: '拒絕了' }[e.decision])
      case 'plan': return line('plan', '計畫', e.text)
      case 'checkpoint': return line('mark', `第 ${e.steps} 步完成`, e.note)
      case 'verdict': return line('verdict', `第 ${e.round} 次驗證：${e.results.filter((r) => r.pass).length}／${e.results.length} 通過`, e.results.map((r) => `${r.pass ? '✓' : '✗'} ${r.id} ${r.evidence}`).join('\n'), { failed: e.results.some((r) => !r.pass) })
      case 'goal': return line('mark', `工作：${e.status === 'waiting' ? '等待' : GOAL_WORD[e.status]}`, e.reason)
      case 'assignment': return line('mark', `分工：${ASSIGNMENT_WORD[e.status]}`)
      case 'effect': return line('mark', `交給工廠：${{ started: '已送出', done: '結束', failed: '失敗' }[e.status]}`, e.detail)
    }
  })
}

// ── Schedules ───────────────────────────────────────────────────────────────

export type Repeat = 'daily' | 'weekdays' | 'weekly' | 'custom'
export const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'] as const

export function cronOf(repeat: Exclude<Repeat, 'custom'>, time: string, weekday: number): string {
  const [hour, minute] = time.split(':').map(Number)
  return `${minute} ${hour} * * ${repeat === 'daily' ? '*' : repeat === 'weekdays' ? '1-5' : weekday}`
}

/** The form's fields back from a cron they could have made; anything else is shown as it is. */
export function repeatOf(cron: string): { repeat: Repeat; time: string; weekday: number } {
  const m = /^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-6])$/.exec(cron)
  if (!m) return { repeat: 'custom', time: '09:00', weekday: 1 }
  const time = `${m[2].padStart(2, '0')}:${m[1].padStart(2, '0')}`
  return m[3] === '*' ? { repeat: 'daily', time, weekday: 1 } : m[3] === '1-5' ? { repeat: 'weekdays', time, weekday: 1 } : { repeat: 'weekly', time, weekday: Number(m[3]) }
}

export const stamp = (at: number): string => new Date(at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

export function whenText(when: Schedule['when'], here: string): string {
  if (when.kind === 'once') return `${stamp(when.at)}，一次`
  const { repeat, time, weekday } = repeatOf(when.cron)
  const zone = when.timezone === here ? '' : `（${when.timezone}）`
  return `${repeat === 'daily' ? `每天 ${time}` : repeat === 'weekdays' ? `平日 ${time}` : repeat === 'weekly' ? `每週${WEEKDAYS[weekday]} ${time}` : `cron ${when.cron}`}${zone}`
}

export type { AgentView, PermissionRequest }
