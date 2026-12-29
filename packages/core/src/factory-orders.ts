/*
 * What became of an order another part of VibeFlow gave the factory, found by
 * the number it came with. Read-only: only the person moves a plan or a task on.
 */
import type { CanvasState, CanvasTask } from './canvas'

export interface FactoryOrder {
  /** The plan, or the task of an order that was a pull request. */
  id: string
  /** All of it is over, in words; absent = something still goes on or waits for the person. */
  settled?: string
}

const REPORT_MAX = 4_000
const stopped = (t: CanvasTask) => t.status === 'confirmed' && Boolean(t.parked)

export function factoryOrder(state: Pick<CanvasState, 'researches' | 'tasks'>, origin: string, read: { conclusion(researchId: string): string | null; report(task: CanvasTask): string | null }): FactoryOrder | null {
  const describe = (tasks: readonly CanvasTask[]) => tasks.map((t) => {
    const report = read.report(t)?.trim()
    return [`## ${t.title}`, t.status === 'done' ? '完成' : '使用者停止了它', ...(t.pr ? [`PR：${t.pr.url}`] : []), ...(report ? ['', report.slice(0, REPORT_MAX)] : [])].join('\n')
  }).join('\n\n')
  const over = (tasks: readonly CanvasTask[]) => tasks.every((t) => t.status === 'done' || stopped(t))

  const task = state.tasks.find((t) => t.origin === origin)
  if (task) return { id: task.id, ...(over([task]) ? { settled: describe([task]) } : {}) }
  const plan = state.researches.find((r) => r.origin === origin)
  if (!plan) return null
  if (plan.status === 'concluded') return { id: plan.id, settled: `調查結束：\n\n${(read.conclusion(plan.id) ?? '（沒有結論檔）').slice(0, REPORT_MAX * 3)}` }
  const plans = [plan, ...state.researches.filter((r) => r.parentId === plan.id)]
  // The first batch is the order's own tasks; the others each have a plan of their own.
  const planned = plans.every((r) => r.status === 'confirmed' || r.status === 'concluded') && (plan.batches ?? []).slice(1).every((b) => b.cancelled || state.researches.some((r) => r.id === b.researchId))
  const ids = new Set(plans.map((r) => r.id))
  const tasks = state.tasks.filter((t) => t.researchId && ids.has(t.researchId))
  if (!planned || !over(tasks)) return { id: plan.id }
  return { id: plan.id, settled: tasks.length ? describe(tasks) : '規劃完成了，但沒有留下任何任務。' }
}
