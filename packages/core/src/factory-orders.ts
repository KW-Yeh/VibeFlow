/*
 * What became of an order another part of VibeFlow gave the factory, found by
 * the number it came with. Read-only: only the person moves a plan or a task on.
 */
import { currentNode, type CanvasState, type CanvasTask, type Research } from './canvas'
import { planItem, planWaits, statusLine, taskItem, type FactoryItem } from './factory-view'

/** One thing of an order as its sender shows it. */
export interface FactoryOrderItem {
  id: string
  title: string
  /** Where it stands, in the factory's own words. */
  stage: string
  waits?: true
  /** Nothing more happens to it. */
  over?: true
  pr?: { number: number; url: string }
}

export interface FactoryOrder {
  /** The plan, or the task of an order that was a pull request. */
  id: string
  title: string
  /** All of it is over. done = nothing was stopped or deleted, and no pull request ended without being merged. Absent = something still goes on or waits for the person. */
  outcome?: 'done' | 'stopped'
  /** Its tasks; while it is planned, the plans. */
  items: FactoryOrderItem[]
}

type Kept = Pick<CanvasState, 'researches' | 'tasks'>

const REPORT_MAX = 4_000
const stopped = (t: CanvasTask) => t.status === 'confirmed' && Boolean(t.parked)
const isOver = (t: CanvasTask) => t.status === 'done' || stopped(t)
const isDone = (t: CanvasTask) => t.status === 'done' && t.pr?.over !== 'closed' && t.pr?.over !== 'left'
/** Written once and shown until the next change, so a running clock would only be wrong. */
const CLOCK = / · (不到 1 分|\d+ 分|\d+ 小時( \d+ 分)?)$/

const ended = (t: CanvasTask): string => (stopped(t) ? '已停止' : t.pr?.over === 'closed' ? 'PR 沒有合併就關閉' : t.pr?.over === 'left' ? '收工，PR 還沒合併' : t.pr?.over === 'merged' ? '完成，PR 已合併' : '完成')

function partsOf(state: Kept, origin: string): { task: CanvasTask } | { plan: Research; plans: Research[]; tasks: CanvasTask[] } | null {
  const task = state.tasks.find((t) => t.origin === origin)
  if (task) return { task }
  const plan = state.researches.find((r) => r.origin === origin)
  if (!plan) return null
  const plans = [plan, ...state.researches.filter((r) => r.parentId === plan.id)]
  const ids = new Set(plans.map((r) => r.id))
  return { plan, plans, tasks: state.tasks.filter((t) => t.researchId && ids.has(t.researchId)) }
}

export function factoryOrder(state: Kept, origin: string, now: number): FactoryOrder | null {
  const found = partsOf(state, origin)
  if (!found) return null
  const show = (item: FactoryItem, waits: boolean): FactoryOrderItem => {
    const line = statusLine(item, state.tasks, now, state.researches).replace(CLOCK, '')
    const task = item.kind === 'task' ? item.task : null
    const over = task ? isOver(task) : item.kind === 'plan' && item.plan.status === 'concluded'
    const step = task && !over ? currentNode(task)?.name : undefined
    return { id: item.id, title: item.title, stage: task && over ? ended(task) : step ? `${step} · ${line}` : line, ...(waits ? { waits } : {}), ...(over ? { over } : {}), ...(task?.pr ? { pr: { number: task.pr.number, url: task.pr.url } } : {}) }
  }
  const ofTask = (t: CanvasTask) => show(taskItem(t), t.status === 'waiting')
  if ('task' in found) {
    const { task } = found
    return { id: task.id, title: task.title, ...(isOver(task) ? { outcome: isDone(task) ? 'done' : 'stopped' } : {}), items: [ofTask(task)] }
  }
  const { plan, plans, tasks } = found
  const head = { id: plan.id, title: plan.title }
  if (plan.status === 'concluded') return { ...head, outcome: 'done', items: [show(planItem(plan), false)] }
  const settled = (r: Research) => r.status === 'confirmed' || r.status === 'concluded'
  const items = [...plans.filter((r) => !settled(r)).map((r) => show(planItem(r), planWaits(r))), ...tasks.map(ofTask)]
  // The first batch is the order's own tasks; the others each have a plan of their own.
  const later = (plan.batches ?? []).slice(1)
  const planned = plans.every(settled) && later.every((b) => b.cancelled || state.researches.some((r) => r.id === b.researchId))
  if (!planned || !tasks.every(isOver)) return { ...head, items: items.length ? items : [show(planItem(plan), false)] }
  const whole = tasks.length > 0 && tasks.every(isDone) && !later.some((b) => b.cancelled)
    && plans.every((r) => (r.taskIds ?? []).every((id) => tasks.some((t) => t.id === id)))
  return { ...head, outcome: whole ? 'done' : 'stopped', items }
}

/** What came of an order that is over, for the agent that sent it. */
export function factoryResult(state: Kept, origin: string, read: { conclusion(researchId: string): string | null; report(task: CanvasTask): string | null }): string {
  const found = partsOf(state, origin)
  if (!found) return ''
  const tasks = 'task' in found ? [found.task] : found.tasks
  if ('plan' in found && found.plan.status === 'concluded') return `調查結束：\n\n${(read.conclusion(found.plan.id) ?? '（沒有結論檔）').slice(0, REPORT_MAX * 3)}`
  if (!tasks.length) return '規劃完成了，但沒有留下任何任務。'
  return tasks.map((t) => {
    const report = read.report(t)?.trim()
    return [`## ${t.title}`, stopped(t) ? '使用者停止了它' : ended(t), ...(t.pr ? [`PR：${t.pr.url}`] : []), ...(report ? ['', report.slice(0, REPORT_MAX)] : [])].join('\n')
  }).join('\n\n')
}
