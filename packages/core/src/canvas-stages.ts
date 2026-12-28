/*
 * A large order is planned by one role after another, each in a session of its
 * own (docs/features/factory-roles/spec.md): who comes next, which files each
 * one owns and what they still lack. Renderer-safe.
 */
import { criteriaIds, criteriaProblems, researchProblems, section, specProblems, type Research, type ResearchFiles, type ResearchKind } from './canvas'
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
  po: ['plan.md', 'tasks.json', 'scope.json'],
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
}

const sections = (name: string, text: string | null, wanted: readonly string[]): string[] =>
  text === null ? [`缺少 ${name}`] : wanted.filter((w) => !section(text, new RegExp(w))).map((w) => `${name} 缺少「${w}」段落，沒有就寫「無」`)

export const BRIEF_SECTIONS = ['建議', '目標', '範圍', '不能改變的事', '什麼會推翻這個建議'] as const
export const UX_SECTIONS = ['畫面與流程', '狀態', '文案'] as const
export const ARCHITECTURE_SECTIONS = ['可以沿用的', '共用決策', '會留存的資料'] as const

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
    case 'po': return researchProblems(kind, files)
    default: return []
  }
}

/** Every planning session there was, the current one's usage last; what is not known yet is left out. */
export const planUsages = (r: Pick<Research, 'stages' | 'usage'>): TokenUsage[] => [...(r.stages ?? []).map((s) => s.usage), r.usage].filter((u) => u !== undefined)
