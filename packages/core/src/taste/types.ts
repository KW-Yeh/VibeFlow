export type TasteLayer = 'code' | 'static' | 'verify' | 'doc'
export type TasteScope = 'personal' | 'project'
export type TasteStatus = 'candidate' | 'proposed' | 'approved' | 'promoted' | 'rejected' | 'retired'
export type CatchMoment = 'production' | 'review' | 'diff' | 'verify' | 'static' | 'structure'
export type EvidenceKind = 'diff_mark' | 'pr_comment' | 'user_message' | 'verify_finding' | 'retro' | 'manual'

export const TASTE_LAYERS: readonly TasteLayer[] = ['code', 'static', 'verify', 'doc']
export const CATCH_MOMENTS: readonly CatchMoment[] = ['production', 'review', 'diff', 'verify', 'static', 'structure']

export interface TasteScore { recurs: 0 | 1 | 2; notDerivable: 0 | 1 | 2; costly: 0 | 1 | 2 }
export interface TasteEvidence { kind: EvidenceKind; taskId?: string; ref?: string; excerpt?: string; polarity?: 'good' | 'bad'; at: number }
export interface TasteCatch { at: number; moment: CatchMoment; taskId?: string }
export interface TasteProposal { targetLayer: TasteLayer; whyNotHigher: string; change: string; badExample: string; at: number }
export interface TasteDecision { verdict: 'approved' | 'rejected' | 'retired'; reason?: string; proposedLayer?: TasteLayer; layer?: TasteLayer; at: number }
export interface TasteEnforcement { layer: TasteLayer; where: string; command?: string }
export interface TasteRepropose { at: number; outcome: 'proposed' | 'doc_is_max'; reason?: string }

export interface TasteEntry {
  id: string
  statement: string
  why: string
  scope: TasteScope
  layer: TasteLayer | null
  status: TasteStatus
  score?: TasteScore
  proposal?: TasteProposal
  evidence: TasteEvidence[]
  catches: TasteCatch[]
  decisions: TasteDecision[]
  enforcement?: TasteEnforcement
  pendingEnforcement?: TasteEnforcement
  upgradeTaskId?: string
  personalId?: string
  mergedInto?: string
  repropose?: TasteRepropose
  withdrawTaskId?: string
  layerHistory: { layer: TasteLayer; at: number }[]
  createdAt: number
  updatedAt: number
}

export interface TasteProjectRef { key: string; path: string; origin: string | null }
export interface TasteLedger { version: 1; project: TasteProjectRef | null; entries: TasteEntry[] }

export function tasteError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

export function scoreTotal(s: TasteScore): number {
  return s.recurs + s.notDerivable + s.costly
}
