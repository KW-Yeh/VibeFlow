/*
 * The factory's roles (docs/features/factory-roles/spec.md): a duty, a method
 * and which CLI does it. They keep no state. Their texts are files read by
 * roles.ts; this side is renderer-safe.
 */
import type { AgentCliId } from './agents'
import type { AgentEffort } from './effort'
import type { LoopNode, NodeKind, PlanningAgent, ResearchKind, ResearchRoute } from './canvas'

export type RoleId = 'analyst' | 'pm' | 'ux' | 'architect' | 'po' | 'dev' | 'reviewer'
export const ROLE_IDS: readonly RoleId[] = ['analyst', 'pm', 'ux', 'architect', 'po', 'dev', 'reviewer']

export const ROLE_LABELS: Record<RoleId, string> = {
  analyst: '分析師',
  pm: '產品經理',
  ux: 'UX 設計師',
  architect: '架構師',
  po: '產品負責人',
  dev: '開發者',
  reviewer: '審查者',
}

export const ROLE_DUTIES: Record<RoleId, string> = {
  analyst: '需求還不清楚時，判斷值不值得做，收斂目標與範圍',
  pm: '寫規格：行為、失敗情境與驗收條件',
  ux: '決定畫面、流程、狀態與文案',
  architect: '決定分開做會不相容的事：介面、資料與 migration',
  po: '切 story，並檢查前面的文件能不能開工',
  dev: '找根因、實作、重構與復盤',
  reviewer: '驗收與審查，不改程式碼',
}

/** Roles a large order can do without. */
export const OPTIONAL_ROLES: readonly RoleId[] = ['ux', 'architect']

export type MethodId = 'quick-spec' | 'slicing' | 'readiness' | 'debug' | 'refactor' | 'implement' | 'verify' | 'review' | 'retro'

/** The methods a role's text can come with. */
export const ROLE_METHODS: Record<RoleId, readonly MethodId[]> = {
  analyst: [],
  pm: [],
  ux: [],
  architect: [],
  po: ['slicing', 'readiness'],
  dev: ['quick-spec', 'debug', 'refactor', 'implement', 'retro'],
  reviewer: ['verify', 'review'],
}

export const METHOD_LABELS: Record<MethodId, string> = {
  'quick-spec': '短規格',
  slicing: '切 story',
  readiness: '開工前的檢查',
  debug: '找根因',
  refactor: '重構',
  implement: '實作完成前',
  verify: '驗收',
  review: '兩段式審查',
  retro: '復盤',
}

export interface RoleSettings {
  /** Absent = the planning agent for a planner, the step's own for a step. */
  agent?: AgentCliId
  model?: string
  effort?: AgentEffort
  /** The person's own words, after the shipped text. */
  extra?: string
  off?: boolean
}
export type RolesSettings = Partial<Record<RoleId, RoleSettings>>

export const MAX_ROLE_EXTRA = 2000

/** The role a new step of this kind gets. */
export const ROLE_FOR_KIND: Partial<Record<NodeKind, RoleId>> = {
  implement: 'dev',
  reproduce: 'dev',
  characterize: 'dev',
  watch_pr: 'dev',
  retro: 'dev',
  verify: 'reviewer',
  review: 'reviewer',
}

/** How the step's kind of work is done; the task's kind tells a fix from a refactoring. */
export function stepMethods(node: Pick<LoopNode, 'kind' | 'role'>, kind: ResearchKind | undefined): MethodId[] {
  if (!node.role) return []
  switch (node.kind) {
    case 'reproduce': return ['debug']
    case 'characterize': return ['refactor']
    case 'implement': return [...(kind === 'bug' ? ['debug' as const] : kind === 'refactor' ? ['refactor' as const] : []), 'implement']
    case 'verify': return ['verify']
    case 'review': return ['review']
    case 'retro': return ['retro']
    default: return []
  }
}

/** Whose method one planning session follows when it writes the whole plan by itself. */
export function plannerOf(route: ResearchRoute, kind: ResearchKind): { role: RoleId; methods: MethodId[] } | null {
  if (kind === 'investigation' || route === 'large' || route === 'clarify') return null
  const own: MethodId[] = kind === 'bug' ? ['debug'] : kind === 'refactor' ? ['refactor'] : []
  if (route === 'quick') return { role: 'dev', methods: ['quick-spec', ...own] }
  return { role: kind === 'feature' ? 'pm' : 'dev', methods: [...own, 'slicing'] }
}

/** A reviewing step reads the code before the spec: its first message only says where the spec is. */
export const readsCold = (node: Pick<LoopNode, 'kind' | 'role'>): boolean => node.kind === 'review' && node.role === 'reviewer'

/** The CLI set for the role; a step that names its own model, effort or Codex keeps it. */
export function withRoleAgents(nodes: LoopNode[], roles: RolesSettings | undefined): LoopNode[] {
  return nodes.map((n) => {
    const set = n.role && roles?.[n.role]
    if (!set || !set.agent || n.agent !== 'claude' || n.model || n.effort) return n
    return { ...n, agent: set.agent, ...(set.model ? { model: set.model } : {}), ...(set.effort ? { effort: set.effort } : {}) }
  })
}

export function roleAgent(roles: RolesSettings | undefined, role: RoleId, planner: PlanningAgent): PlanningAgent {
  const set = roles?.[role]
  return set?.agent ? { agent: set.agent, ...(set.model ? { model: set.model } : {}), ...(set.effort ? { effort: set.effort } : {}) } : planner
}

const EFFORTS: readonly string[] = ['auto', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra']

/** The roles as a client sent them; one with nothing set is left out. */
export function parseRoles(value: unknown): RolesSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('roles must be an object')
  const out: RolesSettings = {}
  for (const [id, raw] of Object.entries(value)) {
    if (!ROLE_IDS.includes(id as RoleId)) throw new Error(`unknown role ${id}`)
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    if (o.agent !== undefined && o.agent !== 'claude' && o.agent !== 'codex') throw new Error(`${id}: agent must be claude or codex`)
    if (o.model !== undefined && (typeof o.model !== 'string' || o.model.length > 100)) throw new Error(`${id}: invalid model`)
    if (o.effort !== undefined && !EFFORTS.includes(o.effort as string)) throw new Error(`${id}: invalid effort`)
    if (o.extra !== undefined && (typeof o.extra !== 'string' || o.extra.length > MAX_ROLE_EXTRA)) throw new Error(`${id}: extra must be at most ${MAX_ROLE_EXTRA} characters`)
    if (o.off === true && !OPTIONAL_ROLES.includes(id as RoleId)) throw new Error(`${id} cannot be turned off`)
    const model = (o.model as string | undefined)?.trim()
    const extra = (o.extra as string | undefined)?.trim()
    const set: RoleSettings = {
      ...(o.agent ? { agent: o.agent as AgentCliId, ...(model ? { model } : {}), ...(o.effort ? { effort: o.effort as AgentEffort } : {}) } : {}),
      ...(extra ? { extra } : {}),
      ...(o.off === true ? { off: true } : {}),
    }
    if (Object.keys(set).length) out[id as RoleId] = set
  }
  return out
}
