import { planStop, taskAsk, typeLabel, type FactoryItem, type Offer, type TokenTone } from '../../packages/core/src/factory-view'
import type { AttentionAction, AttentionItem } from '@/lib/attention'
import type { CanvasTask, CanvasTasteScoring, CloudEnvironment, DecideAction, LoopTemplate, PlanAction, PlanSchedule, Research } from '@/lib/types'

export * from '../../packages/core/src/factory-view'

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
  decide(taskId: string, action: DecideAction, extra?: { note?: string; nodeId?: string; requestId?: string }): Promise<void>
  decidePlan(planId: string, action: PlanAction, extra?: { note?: string; requestId?: string }): Promise<void>
  /** Take it out of its flow and delete it. */
  remove(taskId: string): Promise<void>
}

/** The way on first and what gives the task up last, on every card alike. */
const rank = (a: AttentionAction) => (a.primary ? 0 : a.id === 'delete' ? 3 : a.id === 'stop' ? 2 : 1)

/** The offers of a wait as buttons. Answering is the field itself, not a button that opens one. */
function toActions<Id extends string>(offers: readonly Offer<Id>[], run: (id: Id, value: string | undefined) => Promise<void>): AttentionAction[] {
  return offers.map((offer): AttentionAction => ({
    ...offer,
    settles: true,
    quiet: offer.id === 'stop',
    ...(offer.input?.kind === 'text' ? { input: { ...offer.input, multiline: true, open: offer.id === 'reply' && offer.primary } } : {}),
    run: (_actions, value) => run(offer.id, value),
  }))
}

const inTerminal = (primary: boolean): AttentionAction => ({ id: 'open-terminal', label: '在終端機裡處理', primary, run: () => undefined })

/**
 * A waiting task as the decision bar's item, so the canvas draws the same bar
 * as a card. It never joins the board's attention list (D4).
 */
export function canvasAttentionItem(task: CanvasTask, decisions: CanvasDecisions): AttentionItem | null {
  const w = task.waiting
  const asked = taskAsk(task)
  if (!w || !asked) return null
  const actions = toActions(asked.offers, (id, value) => decisions.decide(task.id, id, {
    ...(id === 'back' ? { nodeId: value } : value ? { note: value } : {}),
    ...(id === 'allow' && w.request ? { requestId: w.request.id } : {}),
  }))
  if (w.kind === 'permission' || w.kind === 'question') actions.push(inTerminal(w.kind === 'permission' && !actions.some((a) => a.id === 'allow')))
  if (w.kind === 'launch_failed') {
    actions.push({
      id: 'delete',
      label: '刪除…',
      settles: true,
      quiet: true,
      input: { kind: 'choice', options: [{ value: 'yes', label: '確定刪除這張任務' }] },
      run: () => decisions.remove(task.id),
    })
  }
  return {
    key: `canvas_${w.kind}:${task.id}`,
    kind: w.silent ? 'canvas_silent' : `canvas_${w.kind}`,
    taskId: task.id,
    title: asked.title,
    evidence: asked.evidence,
    details: w.report ? w.report.split('\n').filter(Boolean).slice(0, 20) : undefined,
    since: w.at,
    actions: actions.sort((a, b) => rank(a) - rank(b)),
  }
}

/** A plan that stopped, drawn like a waiting task; null while it is at work or waits to be confirmed. */
export function planAttentionItem(plan: Research, decisions: CanvasDecisions): AttentionItem | null {
  const w = plan.waiting
  const asked = planStop(plan)
  if (!w || !asked) return null
  const actions = toActions(asked.offers, (id, value) => decisions.decidePlan(plan.id, id, {
    ...(value ? { note: value } : {}),
    ...(id === 'allow' && w.request ? { requestId: w.request.id } : {}),
  }))
  if (w.kind === 'permission' || w.kind === 'question') actions.push(inTerminal(w.kind === 'permission' && !actions.some((a) => a.id === 'allow')))
  const kind = w.silent ? 'canvas_silent' : `plan_${w.kind ?? 'stopped'}`
  return { key: `${kind}:${plan.id}`, kind, taskId: plan.id, title: asked.title, evidence: asked.evidence, since: w.at, actions: actions.sort((a, b) => rank(a) - rank(b)) }
}

/** What an item waiting for the person asks; null for a finished plan, which has its own card. */
export const attentionOf = (item: FactoryItem, decisions: CanvasDecisions): AttentionItem | null =>
  item.kind === 'task' ? canvasAttentionItem(item.task, decisions) : planAttentionItem(item.plan, decisions)

/** Whether every word of the search is somewhere a person would look for it. */
export function itemMatches(item: FactoryItem, query: string, templates: readonly LoopTemplate[]): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const task = item.kind === 'task' ? item.task : null
  const text = [item.title, item.projectName, item.id, typeLabel(item, templates), task?.branch, task?.pr && `PR #${task.pr.number}`].filter(Boolean).join('\n').toLowerCase()
  return words.every((word) => text.includes(word))
}

/** The cloud session that has the task, or had it last; null when it never went to the cloud. */
export function cloudSessionOf(task: CanvasTask): { url: string; ended: boolean } | null {
  const run = task.runs.findLast((r) => r.cloud)
  return run ? { url: run.cloud!.url ?? 'https://chatgpt.com/codex', ended: Boolean(run.endedAt) } : null
}

const CLOUD_KEY = 'vibeflow:canvas-cloud'

/** Where the last task was sent, if that environment is still on the list. */
export function readCloud(environments: readonly CloudEnvironment[] | undefined): CloudEnvironment | null {
  try {
    const kept = window.localStorage.getItem(CLOUD_KEY)
    return environments?.find((e) => `${e.agent}:${e.id}` === kept) ?? null
  } catch {
    return null
  }
}

export function writeCloud(cloud: CloudEnvironment | null): void {
  try {
    if (cloud) window.localStorage.setItem(CLOUD_KEY, `${cloud.agent}:${cloud.id}`)
    else window.localStorage.removeItem(CLOUD_KEY)
  } catch {
    // Blocked storage: the next task just starts from this computer.
  }
}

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
