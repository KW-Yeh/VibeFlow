import { TASTE_LAYERS, tasteError, type TasteLayer, type TasteProposal, type TasteScope, type TasteScore } from './types'

export interface CheckResult { entryId: string; command: string; ok: boolean; output: string }
export interface VerifyFinding { entryId: string | null; file?: string; problem: string; fix: string; fromCheck: boolean }
export interface ScoredItem {
  id: string | null
  statement: string
  why: string
  scope: TasteScope
  score: TasteScore
  mergeInto?: string
  proposal?: Omit<TasteProposal, 'at'>
  /** A re-proposal answered without a higher layer: why the doc layer is the highest. */
  reason?: string
}

function bad(why: string): Error {
  return tasteError('TASTE_BAD_OUTPUT', `The agent's answer is not usable: ${why}`)
}

export function lastJsonBlock(answer: string): unknown {
  const blocks = Array.from(answer.matchAll(/```json\s*\n([\s\S]*?)```/g), (m) => m[1])
  const text = blocks.at(-1)
  if (text === undefined) throw bad('no ```json block')
  try {
    return JSON.parse(text)
  } catch {
    throw bad('the ```json block is not valid JSON')
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): v is string => typeof v === 'string'
const text = (v: unknown, field: string): string => {
  if (!str(v) || !v.trim()) throw bad(`${field} is missing`)
  return v.trim()
}
const optText = (v: unknown): string | undefined => (str(v) && v.trim() ? v.trim() : undefined)

function list(root: unknown, key: string): unknown[] {
  if (!isObj(root) || !Array.isArray(root[key])) throw bad(`expected {"${key}": [...]}`)
  return root[key] as unknown[]
}

export function parseVerifyFindings(answer: string): VerifyFinding[] {
  return list(lastJsonBlock(answer), 'findings').map((raw, i) => {
    if (!isObj(raw)) throw bad(`finding ${i} is not an object`)
    const entryId = raw.entryId === null || raw.entryId === undefined ? null : text(raw.entryId, `finding ${i} entryId`)
    const file = optText(raw.file)
    return {
      entryId,
      ...(file ? { file } : {}),
      problem: text(raw.problem, `finding ${i} problem`),
      fix: text(raw.fix, `finding ${i} fix`),
      fromCheck: raw.fromCheck === true,
    }
  })
}

function level(v: unknown, field: string): 0 | 1 | 2 {
  if (v === 0 || v === 1 || v === 2) return v
  throw bad(`${field} must be 0, 1 or 2`)
}

function layer(v: unknown, field: string): TasteLayer {
  if (str(v) && (TASTE_LAYERS as readonly string[]).includes(v)) return v as TasteLayer
  throw bad(`${field} must be one of ${TASTE_LAYERS.join(', ')}`)
}

export function parseScoring(answer: string): ScoredItem[] {
  return list(lastJsonBlock(answer), 'items').map((raw, i) => {
    if (!isObj(raw)) throw bad(`item ${i} is not an object`)
    const s = raw.score
    if (!isObj(s)) throw bad(`item ${i} score is missing`)
    const scope = raw.scope === 'personal' ? 'personal' : raw.scope === 'project' || raw.scope === undefined ? 'project' : null
    if (!scope) throw bad(`item ${i} scope must be personal or project`)
    let proposal: ScoredItem['proposal']
    if (isObj(raw.proposal)) {
      const p = raw.proposal
      proposal = {
        targetLayer: layer(p.targetLayer, `item ${i} proposal.targetLayer`),
        whyNotHigher: str(p.whyNotHigher) ? p.whyNotHigher.trim() : '',
        change: text(p.change, `item ${i} proposal.change`),
        badExample: text(p.badExample, `item ${i} proposal.badExample`),
      }
    }
    const mergeInto = optText(raw.mergeInto)
    const reason = optText(raw.reason)
    return {
      id: raw.id === null || raw.id === undefined ? null : text(raw.id, `item ${i} id`),
      statement: text(raw.statement, `item ${i} statement`),
      why: str(raw.why) ? raw.why.trim() : '',
      scope,
      score: {
        recurs: level(s.recurs, `item ${i} score.recurs`),
        notDerivable: level(s.notDerivable, `item ${i} score.notDerivable`),
        costly: level(s.costly, `item ${i} score.costly`),
      },
      ...(mergeInto ? { mergeInto } : {}),
      ...(proposal ? { proposal } : {}),
      ...(reason ? { reason } : {}),
    }
  })
}
