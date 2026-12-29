/* What a finished goal is looked back on for, and what of it may be proposed. */
import { randomUUID } from 'node:crypto'
import { holdsSecret } from './memory'
import { LIMITS, type Goal, type Proposal, type ProposalLayer, type ThreadEvent } from './types'

const LAYERS: readonly ProposalLayer[] = ['agent', 'user', 'skill']
/** Alike enough to be the same proposal again. */
export const gist = (text: string): string => text.toLowerCase().replace(/[\s\p{P}]+/gu, '')

/** A person's own words in VibeFlow: the only thing a preference of theirs may rest on. */
const isPersonal = (e: ThreadEvent): boolean => e.type === 'message' && e.from === 'person' && (e.source ?? 'person') === 'person' && !e.external

export function proposalsFrom(o: { structured: unknown; goal: Goal; events: readonly ThreadEvent[]; rejected: readonly string[]; open: readonly Proposal[]; now: number }): Proposal[] {
  const list = (o.structured as { proposals?: unknown } | undefined)?.proposals
  if (!Array.isArray(list)) return []
  const bySeq = new Map(o.events.map((e) => [e.seq, e]))
  const known = new Set([...o.rejected, ...o.open.map((p) => p.text)].map(gist))
  return list.flatMap((value): Proposal[] => {
    const p = (value ?? {}) as Record<string, unknown>
    const [title, text, why] = [p.title, p.text, p.why].map((v) => (typeof v === 'string' ? v.trim() : ''))
    const sources = Array.isArray(p.sources) ? [...new Set(p.sources.filter((s): s is number => bySeq.has(s as number)))] : []
    if (!LAYERS.includes(p.layer as ProposalLayer) || !title || !text || !sources.length) return []
    if (text.length > (p.layer === 'skill' ? 20_000 : 1_000) || holdsSecret(text) || known.has(gist(text))) return []
    if (p.layer === 'user' && !sources.some((s) => isPersonal(bySeq.get(s)!))) return []
    known.add(gist(text))
    return [{ id: randomUUID().slice(0, 8), agentId: o.goal.agentId, goalId: o.goal.id, layer: p.layer as ProposalLayer, title: title.slice(0, 100), text, why: why.slice(0, 500), sources, at: o.now }]
  }).slice(0, LIMITS.proposals)
}
