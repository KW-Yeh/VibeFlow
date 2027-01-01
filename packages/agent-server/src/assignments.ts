/*
 * Work split among agents (docs/features/room-assignments): whether a split can
 * be used, where each part of it is, and which ones may start. Changes nothing.
 */
import path from 'node:path'
import {
  GOAL_OVER, LIMITS, VIBEFLOW,
  type Assignment, type AssignmentView, type Criterion, type Goal, type Part, type PartState, type PartView, type Room, type ServerAgent,
} from './types'
import { numbered, parseCriteria } from './verify'
import { needsPerson } from './words'

type Member = Pick<ServerAgent, 'id' | 'name' | 'projectPath'>
export type NewSplit = Pick<Assignment, 'summary' | 'parts' | 'left'>

/** What the product owner is called when it is made from the suggested roles; those from before the role was kept have only this. */
const PO = '產品負責人'

/** Who splits the work in a room: whoever is set to, else its product owner. Null = VibeFlow. */
export function leadOf(members: readonly Pick<ServerAgent, 'id' | 'name' | 'role'>[], lead: Room['lead']): string | null {
  return (members.find((a) => a.id === lead) ?? members.find((a) => a.role === 'po') ?? members.find((a) => a.name === PO))?.id ?? null
}

/** A part whose conditions are checked through the factory has them in its order; here they are only words. */
function inWords(criteria: { kind: Criterion['kind']; text: string }[]): { kind: Criterion['kind']; text: string }[] {
  return criteria.map((c) => (c.kind === 'command' ? { kind: 'judge', text: `指令「${c.text}」成功` } : c.kind === 'file' ? { kind: 'judge', text: `有 ${c.text} 這個檔案` } : c))
}

/** A part that comes before itself, by way of others. */
function circle(parts: readonly Pick<Part, 'id' | 'after'>[]): string | null {
  const done = new Set<string>()
  const visit = (id: string, above: string[]): string | null => {
    if (above.includes(id)) return id
    if (done.has(id)) return null
    for (const next of parts.find((p) => p.id === id)?.after ?? []) {
      const found = visit(next, [...above, id])
      if (found) return found
    }
    done.add(id)
    return null
  }
  for (const p of parts) {
    const found = visit(p.id, [])
    if (found) return found
  }
  return null
}

const asText = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const named = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v)

/**
 * What an agent, VibeFlow or the person's own edit hands in, as parts numbered
 * anew. Throws with everything that is wrong, so that it is put right at once.
 * `projectOf` answers the project's folder, or throws why it cannot be used.
 */
export function readSplit(value: unknown, members: readonly Member[], projectOf: (folder: string, given: string) => string): NewSplit {
  if (!named(value)) throw new Error('內容要是一個 JSON 物件，有 summary 與 parts')
  const problems: string[] = []
  const member = (given: unknown) => members.find((m) => m.id === given) ?? members.find((m) => m.name.toLowerCase() === asText(given).replace(/^[@＠]/, '').toLowerCase())
  const summary = asText(value.summary)
  if (!summary || summary.length > 500) problems.push('summary 要有 1 到 500 字')
  const given: unknown[] = Array.isArray(value.parts) ? value.parts : []
  if (!given.length || given.length > LIMITS.parts) problems.push(`parts 要有 1 到 ${LIMITS.parts} 項${given.length > LIMITS.parts ? '，更多時先做第一批' : ''}`)
  const ids = given.map((p, i) => (named(p) && asText(p.id)) || String(i + 1))
  if (new Set(ids).size < ids.length) problems.push('每一項的 id 不能重複')
  const numberOf = (id: unknown) => { const i = ids.indexOf(asText(id)); return i < 0 ? null : `P${i + 1}` }

  const parts = given.slice(0, LIMITS.parts).map((raw, i): Part => {
    const p = named(raw) ? raw : {}
    const title = asText(p.title).replace(/\s+/g, ' ')
    const wrong = (why: string) => problems.push(`第 ${i + 1} 項${title ? `「${title.slice(0, 40)}」` : ''}：${why}`)
    if (!title || title.length > LIMITS.partTitle) wrong(`title 要有 1 到 ${LIMITS.partTitle} 字`)
    const text = asText(p.text)
    if (!text || text.length > LIMITS.partText) wrong(`text 要有 1 到 ${LIMITS.partText} 字，寫明做完之後什麼會成立`)
    const who = p.agentId ?? p.agent
    const owner = member(who)
    if (!owner) wrong(`${asText(who) ? `「${asText(who)}」不是這裡的成員` : '沒有負責人'}。可以選：${members.map((m) => m.name).join('、')}`)
    let criteria: ReturnType<typeof parseCriteria> = []
    try {
      criteria = parseCriteria(p.criteria ?? [])
      if (!criteria.length || criteria.length > LIMITS.partCriteria) wrong(`要有 1 到 ${LIMITS.partCriteria} 個完成條件`)
    } catch (err) {
      wrong((err as Error).message)
    }
    const project = asText(p.projectPath ?? p.project)
    let projectPath: string | undefined
    if (project && owner) {
      try {
        if (!owner.projectPath) throw new Error(`${owner.name}沒有可以使用的資料夾，不能改程式碼`)
        projectPath = projectOf(owner.projectPath, project)
      } catch (err) {
        wrong((err as Error).message)
      }
    }
    const after = (Array.isArray(p.after) ? p.after : []).map((id) => numberOf(id) ?? (wrong(`after 裡的「${asText(id)}」不是這次的項目`), ''))
    if (after.includes(`P${i + 1}`)) wrong('不能等它自己')
    return {
      id: `P${i + 1}`, ...(owner ? { agentId: owner.id } : {}), title, text, criteria: numbered(projectPath ? inWords(criteria) : criteria),
      ...(projectPath ? { projectPath } : {}), after: [...new Set(after.filter(Boolean))],
    }
  })
  const round = problems.length ? null : circle(parts)
  if (round) problems.push(`先後關係繞成一圈了，從「${parts.find((p) => p.id === round)!.title}」開始檢查 after`)
  if (problems.length) throw new Error(problems.map((p) => `- ${p}`).join('\n'))
  const left = (Array.isArray(value.left) ? value.left : []).flatMap((l: unknown) => {
    const who = named(l) ? member(l.agentId ?? l.agent) : undefined
    return who && !parts.some((p) => p.agentId === who.id) ? [{ agentId: who.id, why: asText((l as Record<string, unknown>).why).slice(0, 200) }] : []
  })
  return { summary, parts, left }
}

/** Its goal while there is one; what that ended as is kept for when it is deleted. */
function endOf(p: Part, goal: Goal | undefined): Part['over'] | null {
  if (goal) return GOAL_OVER.includes(goal.status) ? (goal.status as Part['over']) : null
  return p.over ?? (p.goalId ? 'stopped' : null)
}

export function partState(a: Pick<Assignment, 'status' | 'parts'>, p: Part, goalOf: (id: string) => Goal | undefined): { state: PartState; why?: string } {
  if (p.cancelled) return { state: 'cancelled', ...(p.returned ? { why: p.returned } : {}) }
  if (p.returned) return { state: 'returned', why: p.returned }
  const goal = p.goalId ? goalOf(p.goalId) : undefined
  const over = endOf(p, goal)
  if (over) return { state: over }
  if (goal) return needsPerson(goal) ? { state: 'needs', ...(goal.waiting ? { why: goal.waiting.reason } : {}) } : { state: 'going', ...(goal.status === 'waiting' && goal.waiting ? { why: goal.waiting.reason } : {}) }
  if (a.status === 'draft' || a.status === 'replaced') return { state: 'draft' }
  if (a.status !== 'running') return { state: 'stopped' }
  if (!p.agentId) return { state: 'blocked', why: '沒有負責人' }
  const before = open(a, p, goalOf)
  if (!before.length) return { state: 'going' }
  const stuck = before.filter((q) => ['incomplete', 'stopped', 'returned', 'blocked'].includes(partState(a, q, goalOf).state))
  const names = (list: readonly Part[]) => list.map((q) => `「${q.title}」`).join('、')
  return stuck.length ? { state: 'blocked', why: `要等${names(stuck)}，但它還沒做完就停下了` } : { state: 'waiting', why: `等${names(before)}完成` }
}

/** The ones before it that are not done yet. One that was cancelled is not waited for. */
function open(a: Pick<Assignment, 'status' | 'parts'>, p: Part, goalOf: (id: string) => Goal | undefined): Part[] {
  if (p.early) return []
  return a.parts.filter((q) => p.after.includes(q.id) && !q.cancelled && (q.returned || endOf(q, q.goalId ? goalOf(q.goalId) : undefined) !== 'done'))
}

/** The parts to start now. */
export const ready = (a: Assignment, goalOf: (id: string) => Goal | undefined): Part[] =>
  a.status !== 'running' ? [] : a.parts.filter((p) => !p.goalId && !p.over && !p.cancelled && !p.returned && p.agentId && !open(a, p, goalOf).length)

/** One that did not come through is the person's to decide on, so until then it is not over. */
export const allOver = (a: Assignment, goalOf: (id: string) => Goal | undefined): boolean => a.parts.every((p) => ['done', 'cancelled'].includes(partState(a, p, goalOf).state))

/** Every part that must be over before this one. */
function before(parts: readonly Part[], p: Part): Set<string> {
  const all = new Set<string>()
  const take = (q: Part | undefined) => { for (const id of q?.after ?? []) if (!all.has(id)) { all.add(id); take(parts.find((x) => x.id === id)) } }
  take(p)
  return all
}

/** Parts of one project that nothing keeps apart: their pull requests may be in each other's way. */
export function clashes(parts: readonly Part[]): AssignmentView['clashes'] {
  const live = parts.filter((p) => p.projectPath && !p.cancelled)
  return [...new Set(live.map((p) => p.projectPath!))].flatMap((projectPath) => {
    const same = live.filter((p) => p.projectPath === projectPath)
    const ids = same.filter((p) => same.some((q) => q !== p && !before(parts, p).has(q.id) && !before(parts, q).has(p.id))).map((p) => p.id)
    return ids.length ? [{ projectPath, parts: ids }] : []
  })
}

/** Other parts take the place of one that was given back: whoever waited for it waits for them. */
export function inPlaceOf(parts: readonly Part[], partId: string, given: readonly Part[]): Part[] {
  const last = Math.max(0, ...parts.map((p) => Number(p.id.slice(1)) || 0))
  const idOf = new Map(given.map((p, i) => [p.id, `P${last + i + 1}`]))
  const old = parts.find((p) => p.id === partId)
  const swap = (after: string[]) => after.flatMap((id) => (id === partId ? [...idOf.values()] : [id]))
  return [
    ...parts.map((p): Part => (p.id === partId ? { ...p, cancelled: true } : { ...p, after: swap(p.after) })),
    ...given.map((p): Part => ({ ...p, id: idOf.get(p.id)!, after: [...new Set([...(old?.after ?? []), ...p.after.map((id) => idOf.get(id)!)])] })),
  ]
}

export function assignmentView(a: Assignment, goalOf: (id: string) => Goal | undefined): AssignmentView {
  return { ...a, parts: a.parts.map((p): PartView => ({ ...p, ...partState(a, p, goalOf) })), clashes: a.status === 'draft' || a.status === 'running' ? clashes(a.parts.filter((p) => !endOf(p, p.goalId ? goalOf(p.goalId) : undefined))) : [] }
}

/** What the goal of a part is told: its own work, and enough of the rest to stay out of it. */
export function partText(a: Assignment, p: Part, o: { nameOf(id: string): string; came(q: Part): string }): string {
  const others = a.parts.filter((q) => q.id !== p.id && !q.cancelled)
  const first = a.parts.filter((q) => p.after.includes(q.id) && !q.cancelled)
  return [
    `這是分工「${a.summary}」裡由你負責的一項：${p.title}`, '', p.text,
    ...(p.projectPath ? [
      '', `要改的專案是 ${path.basename(p.projectPath)}（${p.projectPath}）。你自己寫工作單交給工廠，可以分成好幾張；所有訂單都做完、PR 都合併後，這一項才算完成。`,
      '', '工作單要包含這些驗收條件：', ...p.criteria.map((c) => `- ${c.text}`),
    ] : []),
    ...(first.length ? ['', '在它之前的項目：', ...first.map((q) => `- ${q.title}：${o.came(q)}`)] : []),
    ...(others.length ? ['', '同一份分工的其他項目由別人負責，不要代做：', ...others.map((q) => `- ${q.agentId ? o.nameOf(q.agentId) : '還沒有負責人'}：${q.title}`)] : []),
  ].join('\n')
}

export const isVibeFlow = (agentId: string): boolean => agentId === VIBEFLOW
