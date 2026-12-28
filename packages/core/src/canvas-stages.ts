/*
 * A large order is planned by one role after another, each in a session of its
 * own (docs/features/factory-roles/spec.md): who comes next, which files each
 * one owns and what they still lack. Renderer-safe.
 */
import { parseProposals, waitingRing, criteriaIds, criteriaProblems, researchProblems, section, specProblems, type CanvasState, type CanvasTask, type Research, type ResearchFiles, type ResearchKind } from './canvas'
import type { TokenUsage } from './progress'
import { ROLE_LABELS, type RoleId, type RolesSettings } from './canvas-roles'

/** `intake` judges the order; the rest write. */
export type StageRole = 'intake' | RoleId

export const STAGE_LABELS: Record<StageRole, string> = { ...ROLE_LABELS, intake: '接單判斷' }

export interface PlanStage {
  n: number
  role: StageRole
  agent: Research['agent']
  model?: Research['model']
  effort?: Research['effort']
  startedAt: number
  endedAt?: number
  sessionId: string
  /** Known once its session is over. */
  usage?: TokenUsage
  /** Why it was started, when that is not simply its turn. */
  note?: string
}

/** Times a later role may send the plan back before the person decides. */
export const MAX_SEND_BACKS = 2

/** The files each role owns; those of an earlier role are not its to change. */
export const STAGE_FILES: Partial<Record<StageRole, readonly string[]>> = {
  analyst: ['brief.md'],
  pm: ['spec.md'],
  ux: ['ux.md'],
  architect: ['architecture.md'],
  po: ['plan.md', 'tasks.json', 'scope.json', 'batches.json'],
}

export const stageOf = (r: Pick<Research, 'stages'>): StageRole => r.stages?.at(-1)?.role ?? 'intake'

/** An investigation has no size, and one from before there were sizes is an ordinary one. */
export const sizeOf = (r: Pick<Research, 'route' | 'kind'>) => (r.kind === 'investigation' ? undefined : r.route ?? 'standard')

/** Who plans a large order, in order. */
export function planOrder(asked: readonly RoleId[], roles: RolesSettings | undefined): RoleId[] {
  const optional = (['ux', 'architect'] as const).filter((id) => asked.includes(id) && !roles?.[id]?.off)
  return ['pm', ...optional, 'po']
}

export function nextRole(r: Pick<Research, 'roles' | 'stages'>): RoleId | null {
  const at = r.roles?.indexOf(stageOf(r) as RoleId) ?? -1
  return at === -1 ? null : r.roles![at + 1] ?? null
}

/** Who may be asked to redo their part: the roles before the current one. */
export function rolesBefore(r: Pick<Research, 'roles'>, role: StageRole): RoleId[] {
  const at = r.roles?.indexOf(role as RoleId) ?? -1
  return at > 0 ? r.roles!.slice(0, at) : []
}

/** Every file somebody before this role answers for, with whom. */
export function givenFiles(r: Pick<Research, 'roles' | 'stages'>, role: StageRole): { file: string; owner: StageRole }[] {
  const owners: StageRole[] = [...(role !== 'analyst' && r.stages?.some((s) => s.role === 'analyst') ? ['analyst' as const] : []), ...rolesBefore(r, role)]
  return owners.flatMap((owner) => (STAGE_FILES[owner] ?? []).map((file) => ({ file, owner })))
}

export interface StageFiles extends ResearchFiles {
  brief: string | null
  ux: string | null
  architecture: string | null
  batches: string | null
}

const sections = (name: string, text: string | null, wanted: readonly string[]): string[] =>
  text === null ? [`缺少 ${name}`] : wanted.filter((w) => !section(text, new RegExp(w))).map((w) => `${name} 缺少「${w}」段落，沒有就寫「無」`)

export const BRIEF_SECTIONS = ['建議', '目標', '範圍', '不能改變的事', '什麼會推翻這個建議'] as const
export const UX_SECTIONS = ['畫面與流程', '狀態', '文案'] as const
export const ARCHITECTURE_SECTIONS = ['可以沿用的', '共用決策', '會留存的資料'] as const

// ---------------------------------------------------------------- batches

/** One part of a large order that can ship by itself. */
export interface PlanBatch {
  key: string
  title: string
  goal?: string
  /** Batches whose work has to be merged first. */
  after: string[]
  criteria: string[]
  /** The plan that splits it into tasks; the first batch is split by the order itself. */
  researchId?: string
  cancelled?: boolean
}

export const MAX_STORIES = 6
const MAX_BATCHES = 20

export function parseBatches(text: string): { batches: PlanBatch[] } | { error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { error: `batches.json 不是有效的 JSON：${(err as Error).message}` }
  }
  const list = (raw as { batches?: unknown } | null)?.batches
  if (!Array.isArray(list) || !list.length || list.length > MAX_BATCHES) return { error: `batches.json 要有 1 到 ${MAX_BATCHES} 個 batches` }
  const words = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((x) => x.trim()).filter(Boolean) : [])
  const batches: PlanBatch[] = []
  for (const [i, item] of list.entries()) {
    const o = (item ?? {}) as Record<string, unknown>
    if (typeof o.key !== 'string' || !/^[\w-]{1,40}$/.test(o.key) || typeof o.title !== 'string' || !o.title.trim()) return { error: `batches.json 的第 ${i + 1} 批缺少 key（英數字）或 title` }
    batches.push({
      key: o.key,
      title: o.title.trim().slice(0, 80),
      ...(typeof o.goal === 'string' && o.goal.trim() ? { goal: o.goal.trim().slice(0, 1000) } : {}),
      after: words(o.after),
      criteria: words(o.criteria),
    })
  }
  return { batches }
}

function batchProblems(ids: readonly string[], batches: readonly PlanBatch[]): string[] {
  const keys = batches.map((b) => b.key)
  const twice = keys.filter((k, i) => keys.indexOf(k) !== i)
  if (twice.length) return [`batches.json 的 key 重複：${[...new Set(twice)].join('、')}`]
  const out: string[] = []
  for (const b of batches) {
    const lost = b.after.filter((k) => !keys.includes(k) || k === b.key)
    if (lost.length) out.push(`batches.json 的「${b.title}」等的批次不存在：${lost.join('、')}`)
    const unknown = b.criteria.filter((c) => !ids.includes(c))
    if (unknown.length) out.push(`batches.json 的「${b.title}」列了 spec.md 沒有的驗收條件：${unknown.join('、')}`)
    if (!b.criteria.length) out.push(`batches.json 的「${b.title}」缺少 criteria`)
  }
  if (batches[0].after.length) out.push('batches.json 的第一批不能等別批')
  if (waitingRing(batches).length) out.push('batches.json 的 after 讓批次互相等待')
  const count = (id: string) => batches.filter((b) => b.criteria.includes(id)).length
  const missing = ids.filter((id) => !count(id))
  if (missing.length) out.push(`batches.json 沒有批次負責：${missing.join('、')}`)
  const shared = ids.filter((id) => count(id) > 1)
  if (shared.length) out.push(`${shared.join('、')} 屬於不只一批，每一條只能由一批負責`)
  return out
}

/** Too many tasks for one go. */
export function storyProblems(tasks: string | null): string[] {
  const parsed = tasks ? parseProposals(tasks) : null
  const count = parsed && 'proposals' in parsed ? parsed.proposals.length : 0
  return count > MAX_STORIES ? [`一批最多 ${MAX_STORIES} 個 story，現在有 ${count} 個；把後面的分到另一批`] : []
}

/** The product owner's part: the batches, and tasks for the first of them. */
function orderProblems(kind: ResearchKind | undefined, files: StageFiles): string[] {
  const parsed = files.batches === null ? null : parseBatches(files.batches)
  if (parsed && 'error' in parsed) return [parsed.error]
  const wrong = parsed ? batchProblems(criteriaIds(files.spec), parsed.batches) : []
  return [...wrong, ...researchProblems(kind, files, wrong.length ? undefined : parsed?.batches[0].criteria), ...storyProblems(files.tasks)]
}

/** waiting: not split yet; lost: its plan or its tasks were deleted before anything was done. */
export type BatchState = 'waiting' | 'planning' | 'running' | 'done' | 'cancelled' | 'lost'

export interface BatchView {
  batch: PlanBatch
  state: BatchState
  /** waiting: the batches it still waits for. */
  waitsFor: PlanBatch[]
  tasks: CanvasTask[]
  plan?: Research
}

type Known = Pick<CanvasState, 'tasks' | 'researches'>

/** Where every batch of an order stands. */
export function batchViews(order: Research, { tasks, researches }: Known): BatchView[] {
  const views = (order.batches ?? []).map((batch, i): Omit<BatchView, 'waitsFor'> => {
    const plan = i ? researches.find((r) => r.id === batch.researchId) : order
    const mine = plan?.taskIds?.flatMap((id) => tasks.find((t) => t.id === id) ?? []) ?? []
    const state = batch.cancelled ? 'cancelled'
      : i && !batch.researchId ? 'waiting'
      : !plan || plan.status === 'concluded' ? 'lost'
      : plan.status !== 'confirmed' ? 'planning'
      : !mine.length ? 'lost'
      : mine.every((t) => t.status === 'done') ? 'done' : 'running'
    return { batch, state, tasks: mine, ...(i && plan ? { plan } : {}) }
  })
  return views.map((v) => ({
    ...v,
    waitsFor: v.state !== 'waiting' ? [] : views.filter((o) => v.batch.after.includes(o.batch.key) && o.state !== 'done').map((o) => o.batch),
  }))
}

/** A confirmed order that still has batches to do. */
export const orderOpen = (r: Research, known: Known): boolean =>
  r.status === 'confirmed' && Boolean(r.batches) && batchViews(r, known).some((v) => ['waiting', 'planning', 'running'].includes(v.state))

/** The order a task or a batch's plan belongs to. */
export function orderOf(researchId: string | undefined, researches: readonly Research[]): Research | undefined {
  const plan = researches.find((r) => r.id === researchId)
  const top = plan?.parentId ? researches.find((r) => r.id === plan.parentId) : plan
  return top?.batches ? top : undefined
}

/** What one role's own part still lacks; empty = the next one can start. */
export function stageProblems(role: StageRole, kind: ResearchKind | undefined, files: StageFiles): string[] {
  switch (role) {
    case 'analyst': return sections('brief.md', files.brief, BRIEF_SECTIONS)
    case 'pm': return files.spec === null ? ['缺少 spec.md'] : [...criteriaProblems(files.spec), ...specProblems(kind, files.spec)]
    case 'ux': {
      const out = sections('ux.md', files.ux, UX_SECTIONS)
      return files.ux !== null && !criteriaIds(files.spec).some((id) => new RegExp(`${id}(?!\\d)`).test(files.ux!)) ? [...out, 'ux.md 沒有標出畫面對應哪幾條驗收條件'] : out
    }
    case 'architect': return sections('architecture.md', files.architecture, ARCHITECTURE_SECTIONS)
    case 'po': return orderProblems(kind, files)
    default: return []
  }
}

/** Every planning session there was, the current one's usage last; what is not known yet is left out. */
export const planUsages = (r: Pick<Research, 'stages' | 'usage'>): TokenUsage[] => [...(r.stages ?? []).map((s) => s.usage), r.usage].filter((u) => u !== undefined)
