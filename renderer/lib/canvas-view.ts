import { taskAsk, type TokenTone } from '../../packages/core/src/factory-view'
import type { AttentionAction, AttentionItem } from '@/lib/attention'
import type { CanvasTask, CanvasTasteScoring, DecideAction, PlanSchedule } from '@/lib/types'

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
  /** Take it out of its flow and delete it. */
  remove(taskId: string): Promise<void>
}

/**
 * A waiting task as the decision bar's item, so the canvas draws the same bar
 * as a card. It never joins the board's attention list (D4).
 */
export function canvasAttentionItem(task: CanvasTask, decisions: CanvasDecisions): AttentionItem | null {
  const w = task.waiting
  const asked = taskAsk(task)
  if (!w || !asked) return null
  const actions: AttentionAction[] = asked.offers.map((offer): AttentionAction => ({
    ...offer,
    settles: true,
    run: (_actions, value) => decisions.decide(task.id, offer.id, {
      ...(offer.input ? (offer.input.kind === 'choice' ? { nodeId: value } : { note: value }) : {}),
      ...(offer.id === 'allow' && w.request ? { requestId: w.request.id } : {}),
    }),
  }))
  if (w.kind === 'permission') {
    actions.splice(actions.length - 1, 0, { id: 'open-terminal', label: '在終端機裡處理', primary: !actions.some((a) => a.id === 'allow'), run: () => undefined })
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
    title: asked.title,
    evidence: asked.evidence,
    details: w.report ? w.report.split('\n').filter(Boolean).slice(0, 20) : undefined,
    since: w.at,
    actions,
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
