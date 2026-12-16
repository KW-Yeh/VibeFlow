import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  scoreTotal,
  tasteError,
  type CatchMoment,
  type TasteCatch,
  type TasteEnforcement,
  type TasteEntry,
  type TasteEvidence,
  type TasteLayer,
  type TasteLedger,
  type TasteProjectRef,
  type TasteProposal,
  type TasteScope,
  type TasteScore,
} from './types'

export const PROPOSAL_THRESHOLD = 4
export const REPROPOSE_CATCHES = 3
export const REPROPOSE_WINDOW_MS = 8 * 7 * 86_400_000

export function normalizeOrigin(origin: string): string {
  let s = origin.trim().replace(/\/+$/, '').replace(/\.git$/i, '')
  const scp = /^[^@/\s]+@([^:/\s]+):(.+)$/.exec(s)
  if (scp) s = `${scp[1]}/${scp[2]}`
  else s = s.replace(/^[a-z+]+:\/\//i, '').replace(/^[^@/]+@/, '')
  return s.toLowerCase()
}

export function projectKey(origin: string | null, projectPath: string): string {
  const basis = origin && origin.trim() ? `origin:${normalizeOrigin(origin)}` : `path:${path.resolve(projectPath)}`
  return crypto.createHash('sha256').update(basis).digest('hex').slice(0, 16)
}

export interface TastePaths {
  dir: string
  personal: string
  project(key: string): string
  pending(taskId: string): string
}

export function tastePaths(userDataDir: string): TastePaths {
  const dir = path.join(userDataDir, 'taste')
  return {
    dir,
    personal: path.join(dir, 'personal.json'),
    project: (key) => path.join(dir, 'projects', `${key}.json`),
    pending: (taskId) => path.join(dir, 'pending', `${taskId}.json`),
  }
}

export function emptyLedger(project: TasteProjectRef | null): TasteLedger {
  return { version: 1, project, entries: [] }
}

export function readLedger(file: string, project: TasteProjectRef | null): TasteLedger {
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return emptyLedger(project)
    throw err
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw tasteError('TASTE_LEDGER_CORRUPT', `Taste ledger is not valid JSON: ${file}`)
  }
  const ledger = parsed as Partial<TasteLedger> | null
  if (!ledger || typeof ledger !== 'object' || ledger.version !== 1 || !Array.isArray(ledger.entries)) {
    throw tasteError('TASTE_LEDGER_CORRUPT', `Taste ledger has an unknown shape or version: ${file}`)
  }
  return { version: 1, project: ledger.project ?? project, entries: ledger.entries }
}

export function writeLedger(file: string, ledger: TasteLedger): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${crypto.randomUUID().slice(0, 8)}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(ledger, null, 2)}\n`)
  fs.renameSync(tmp, file)
}

export function findEntry(l: TasteLedger, id: string): TasteEntry | undefined {
  return l.entries.find((e) => e.id === id)
}

function requireEntry(l: TasteLedger, id: string): TasteEntry {
  const entry = findEntry(l, id)
  if (!entry) throw tasteError('TASTE_NOT_FOUND', `No taste entry ${id}`)
  return entry
}

function badTransition(entry: TasteEntry, action: string): Error {
  return tasteError('TASTE_BAD_TRANSITION', `Cannot ${action} a taste entry that is ${entry.status}${entry.mergedInto ? ' (merged)' : ''}`)
}

function replace(l: TasteLedger, next: TasteEntry): TasteLedger {
  return { ...l, entries: l.entries.map((e) => (e.id === next.id ? next : e)) }
}

function requireReason(reason: string): string {
  const trimmed = reason.trim()
  if (!trimmed) throw tasteError('TASTE_REASON_REQUIRED', 'A reason is required')
  return trimmed
}

export function checkProposal(p: Omit<TasteProposal, 'at'>): void {
  if (!p.change.trim()) throw tasteError('TASTE_PROPOSAL_INCOMPLETE', 'A proposal needs the change to make')
  if (!p.badExample.trim()) throw tasteError('TASTE_PROPOSAL_INCOMPLETE', 'A proposal needs a known bad example')
  if (p.targetLayer !== 'code' && !p.whyNotHigher.trim()) {
    throw tasteError('TASTE_PROPOSAL_INCOMPLETE', `A proposal at the ${p.targetLayer} layer must say why it cannot go higher`)
  }
}

export interface NewCandidate {
  statement: string
  why: string
  scope: TasteScope
  evidence: TasteEvidence
  moment?: CatchMoment
  personalId?: string
}

export function addCandidate(l: TasteLedger, c: NewCandidate, now: number): { ledger: TasteLedger; entry: TasteEntry } {
  const statement = c.statement.trim()
  if (!statement) throw tasteError('TASTE_BAD_INPUT', 'A taste needs a statement')
  const entry: TasteEntry = {
    id: crypto.randomUUID().slice(0, 8),
    statement,
    why: c.why.trim(),
    scope: c.scope,
    layer: null,
    status: 'candidate',
    evidence: [c.evidence],
    catches: c.moment ? [{ at: c.evidence.at, moment: c.moment, taskId: c.evidence.taskId }] : [],
    decisions: [],
    layerHistory: [],
    createdAt: now,
    updatedAt: now,
    ...(c.personalId ? { personalId: c.personalId } : {}),
  }
  return { ledger: { ...l, entries: [...l.entries, entry] }, entry }
}

export function applyScore(l: TasteLedger, id: string, score: TasteScore, proposal: Omit<TasteProposal, 'at'> | null, now: number): TasteLedger {
  const entry = requireEntry(l, id)
  if (entry.status !== 'candidate' || entry.mergedInto) throw badTransition(entry, 'score')
  if (proposal && scoreTotal(score) >= PROPOSAL_THRESHOLD) {
    checkProposal(proposal)
    return replace(l, { ...entry, score, proposal: { ...proposal, at: now }, status: 'proposed', updatedAt: now })
  }
  return replace(l, { ...entry, score, updatedAt: now })
}

export function mergeCandidate(l: TasteLedger, fromId: string, intoId: string, now: number): TasteLedger {
  const from = requireEntry(l, fromId)
  const into = requireEntry(l, intoId)
  if (from.status !== 'candidate' || from.mergedInto || fromId === intoId) throw badTransition(from, 'merge')
  if (into.mergedInto || into.status === 'retired') throw badTransition(into, 'merge into')
  const merged = replace(l, { ...into, evidence: [...into.evidence, ...from.evidence], catches: [...into.catches, ...from.catches].sort((a, b) => a.at - b.at), updatedAt: now })
  return replace(merged, { ...from, mergedInto: intoId, updatedAt: now })
}

export function approve(l: TasteLedger, id: string, i: { layer?: TasteLayer; upgradeTaskId: string }, now: number): TasteLedger {
  const entry = requireEntry(l, id)
  if (entry.status !== 'proposed' || !entry.proposal) throw badTransition(entry, 'approve')
  const layer = i.layer ?? entry.proposal.targetLayer
  return replace(l, {
    ...entry,
    status: 'approved',
    upgradeTaskId: i.upgradeTaskId,
    proposal: { ...entry.proposal, targetLayer: layer },
    decisions: [...entry.decisions, { verdict: 'approved', proposedLayer: entry.proposal.targetLayer, layer, at: now }],
    updatedAt: now,
  })
}

export function reject(l: TasteLedger, id: string, reason: string, now: number): TasteLedger {
  const entry = requireEntry(l, id)
  if (entry.status !== 'proposed') throw badTransition(entry, 'reject')
  const decision = { verdict: 'rejected' as const, reason: requireReason(reason), proposedLayer: entry.proposal?.targetLayer, at: now }
  const { proposal: _dropped, ...rest } = entry
  return replace(l, {
    ...rest,
    status: entry.enforcement ? 'promoted' : 'rejected',
    decisions: [...entry.decisions, decision],
    updatedAt: now,
  })
}

export function recordPendingEnforcement(l: TasteLedger, id: string, e: TasteEnforcement, now: number): TasteLedger {
  const entry = requireEntry(l, id)
  if (entry.status !== 'approved') throw badTransition(entry, 'record enforcement for')
  return replace(l, { ...entry, pendingEnforcement: e, updatedAt: now })
}

export function promote(l: TasteLedger, id: string, now: number): TasteLedger {
  const entry = requireEntry(l, id)
  if (entry.status !== 'approved') throw badTransition(entry, 'promote')
  const enforcement: TasteEnforcement = entry.pendingEnforcement ?? { layer: entry.proposal?.targetLayer ?? 'doc', where: '' }
  const { pendingEnforcement: _p, proposal: _q, ...rest } = entry
  return replace(l, {
    ...rest,
    status: 'promoted',
    layer: enforcement.layer,
    enforcement,
    layerHistory: [...entry.layerHistory, { layer: enforcement.layer, at: now }],
    updatedAt: now,
  })
}

export function reopen(l: TasteLedger, id: string, now: number): TasteLedger {
  const entry = requireEntry(l, id)
  if (entry.status !== 'approved') throw badTransition(entry, 'reopen')
  const { pendingEnforcement: _p, upgradeTaskId: _u, ...rest } = entry
  return replace(l, { ...rest, status: 'proposed', updatedAt: now })
}

export function recordCatch(l: TasteLedger, id: string, c: TasteCatch): TasteLedger {
  const entry = requireEntry(l, id)
  return replace(l, { ...entry, catches: [...entry.catches, c], updatedAt: Math.max(entry.updatedAt, c.at) })
}

export function needsRepropose(entry: TasteEntry, now: number): boolean {
  if (entry.status !== 'promoted' || entry.layer !== 'doc') return false
  if (entry.repropose && now - entry.repropose.at < REPROPOSE_WINDOW_MS) return false
  return entry.catches.filter((c) => now - c.at < REPROPOSE_WINDOW_MS).length >= REPROPOSE_CATCHES
}

export function repropose(l: TasteLedger, id: string, proposal: Omit<TasteProposal, 'at'> | null, reason: string, now: number): TasteLedger {
  const entry = requireEntry(l, id)
  if (entry.status !== 'promoted' || entry.layer !== 'doc') throw badTransition(entry, 're-propose')
  if (!proposal) {
    return replace(l, { ...entry, repropose: { at: now, outcome: 'doc_is_max', reason: reason.trim() || undefined }, updatedAt: now })
  }
  checkProposal(proposal)
  return replace(l, {
    ...entry,
    status: 'proposed',
    proposal: { ...proposal, at: now },
    repropose: { at: now, outcome: 'proposed' },
    updatedAt: now,
  })
}

export function retire(l: TasteLedger, id: string, reason: string, now: number): TasteLedger {
  const entry = requireEntry(l, id)
  if (entry.status === 'retired' || entry.mergedInto) throw badTransition(entry, 'retire')
  return replace(l, {
    ...entry,
    status: 'retired',
    decisions: [...entry.decisions, { verdict: 'retired', reason: requireReason(reason), at: now }],
    updatedAt: now,
  })
}

export function linkWithdrawTask(l: TasteLedger, id: string, taskId: string, now: number): TasteLedger {
  const entry = requireEntry(l, id)
  return replace(l, { ...entry, withdrawTaskId: taskId, updatedAt: now })
}

/** Entries that verification checks a card against. */
export function activeTastes(l: TasteLedger): TasteEntry[] {
  return l.entries.filter((e) => e.status === 'promoted' && !e.mergedInto)
}
