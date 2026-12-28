/*
 * The rules of changing a task on the way (docs/features/factory-autopilot/spec.md:
 * 中途追加或調整). Pure and renderer-safe: the engine's side is canvas-adjusting.ts.
 */
import {
  RESEARCH_KIND_LABELS,
  criteriaIds,
  quickProblems,
  researchProblems,
  type CanvasPlacement,
  type CanvasTask,
  type ResearchFiles,
  type ResearchKind,
} from './canvas'

export type AdjustEffect = 'none' | 'spec' | 'separate' | 'flow'
export const ADJUST_EFFECTS: readonly AdjustEffect[] = ['none', 'spec', 'separate', 'flow']

/** What the assessing agent worked out (adjust.json). */
export interface AdjustPlan {
  /** The difference between the two versions, one line each. */
  changes: string[]
  /** Finished work the new version keeps. */
  keeps: string[]
  /** Locked tests have to change too. */
  tests: boolean
  /** Titles of the same plan's other tasks the change reaches. */
  affects: string[]
  /** Criteria this task answers for after a split; absent = worked out. */
  criteria?: string[]
  /** effect separate: the new task. */
  separate?: string
}

export type AdjustAction = 'adjust_apply' | 'adjust_apply_all' | 'adjust_separate' | 'adjust_merge' | 'adjust_drop' | 'adjust_retry'

export function currentVersion(task: Pick<CanvasTask, 'adjustments'>): number {
  return task.adjustments?.reduce((v, a) => a.version ?? v, 1) ?? 1
}

/** Every text of one adjustment, in the order it was sent. */
export function mergeTexts(texts: readonly { text: string }[]): string {
  return texts.length === 1 ? texts[0].text : texts.map((t, i) => `（第 ${i + 1} 段）\n${t.text}`).join('\n\n')
}

/** Where a new version starts over, and the locks it opens. Work before the first coding step is not repeated. */
export function restartAt(p: Pick<CanvasPlacement, 'nodes' | 'index' | 'locks'>, tests: boolean): { index: number; locks: CanvasPlacement['locks'] } {
  if (tests) {
    const locker = p.nodes.findIndex((n) => n.lock)
    if (locker !== -1 && locker <= p.index) return { index: locker, locks: p.locks.filter((l) => l.nodeId !== p.nodes[locker].id) }
  }
  // Done in the cloud and back here with its PR: what is new is worked on from there, on the PR itself.
  if (p.nodes[0]?.kind === 'cloud' && p.index > 0) return { index: Math.min(1, p.index), locks: p.locks }
  const coding = p.nodes.findIndex((n) => n.kind === 'implement')
  return { index: coding === -1 ? 0 : Math.min(coding, p.index), locks: p.locks }
}

/** The task's own criteria under the new spec: the ones still there, plus the new ones. */
export function nextCriteria(own: readonly string[] | undefined, before: string | null, after: string, chosen?: readonly string[]): string[] | undefined {
  if (!own) return undefined
  const now = criteriaIds(after)
  if (chosen?.length) return now.filter((id) => chosen.includes(id))
  const known = criteriaIds(before)
  return now.filter((id) => own.includes(id) || !known.includes(id))
}

export function parseAdjustPlan(text: string | null): { plan: AdjustPlan } | { error: string } {
  if (text === null) return { error: '缺少 adjust.json' }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { error: `adjust.json 不是合法的 JSON：${(err as Error).message}` }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'adjust.json 要是一個物件' }
  const o = raw as Record<string, unknown>
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && Boolean(x.trim())).map((x) => x.trim().slice(0, 500)).slice(0, 50) : [])
  const criteria = list(o.criteria)
  return {
    plan: {
      changes: list(o.changes),
      keeps: list(o.keeps),
      tests: o.tests === true,
      affects: list(o.affects),
      ...(criteria.length ? { criteria } : {}),
      ...(typeof o.separate === 'string' && o.separate.trim() ? { separate: o.separate.trim().slice(0, 10_000) } : {}),
    },
  }
}

/** What an assessment still owes, in its agent's words; empty = it can be acted on. */
export function adjustProblems(effect: AdjustEffect, kind: ResearchKind | undefined, before: Pick<ResearchFiles, 'spec' | 'plan'>, after: ResearchFiles, plan: { plan: AdjustPlan } | { error: string }, quick = false): string[] {
  if (effect === 'none') return []
  if ('error' in plan) return [plan.error]
  if (effect === 'separate') return plan.plan.separate ? [] : ['adjust.json 的 separate 要寫出另開任務要做什麼']
  const out: string[] = []
  if (!plan.plan.changes.length) out.push('adjust.json 的 changes 要列出規格差異')
  if (after.spec === before.spec && after.plan === before.plan) out.push('spec.md 和 plan.md 都沒有改；沒有改到規格時用 --effect none')
  if (quick && effect === 'spec') {
    const { problems, tooBig } = quickProblems(after)
    return [...out, ...problems, ...(tooBig ? [`調整後已經不是小改動；補齊規格與 plan.md，改用 --effect flow --kind ${kind && kind !== 'investigation' ? kind : 'feature'} 回報`] : [])]
  }
  if (!kind || kind === 'investigation') return out
  const ids = criteriaIds(after.spec)
  const tasks = JSON.stringify({ tasks: [{ title: 'x', ...(ids.length ? { criteria: ids } : {}) }] })
  return [...out, ...researchProblems(kind, { ...after, tasks })]
}

/** What the person can answer once an assessment is in. */
export function adjustActions(adjustment: NonNullable<CanvasTask['adjustment']>): AdjustAction[] {
  if (adjustment.status === 'failed') return ['adjust_retry', 'adjust_drop']
  if (adjustment.effect === 'separate') return ['adjust_separate', 'adjust_merge', 'adjust_drop']
  if (adjustment.effect === 'flow' && adjustment.hasWork) return ['adjust_apply', 'adjust_separate', 'adjust_drop']
  return adjustment.plan?.affects.length ? ['adjust_apply', 'adjust_apply_all', 'adjust_drop'] : ['adjust_apply', 'adjust_drop']
}

export function adjustReason(adjustment: NonNullable<CanvasTask['adjustment']>, restart: string | null): string {
  const { plan, effect, kind, hasWork } = adjustment
  if (effect === 'separate') return '這段內容可以獨立完成，建議另開一張任務'
  const flow = effect === 'flow' && kind
    ? hasWork
      ? `調整後比較適合「${RESEARCH_KIND_LABELS[kind]}」，但已經有程式碼變動，不能直接換流程`
      : `調整後改用「${RESEARCH_KIND_LABELS[kind]}」流程，從頭開始`
    : null
  return [
    flow ?? '新版規格等你確認',
    restart && (effect !== 'flow' || hasWork) ? `確認後從「${restart}」重做` : null,
    plan?.changes.length ? `規格差異：${plan.changes.join('；')}` : null,
    plan?.keeps.length ? `保留：${plan.keeps.join('；')}` : null,
    plan?.affects.length ? `也影響其他任務：${plan.affects.join('、')}` : null,
  ].filter(Boolean).join('。')
}
