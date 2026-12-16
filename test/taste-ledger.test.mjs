import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  addCandidate,
  applyScore,
  approve,
  emptyLedger,
  mergeCandidate,
  needsRepropose,
  projectKey,
  promote,
  readLedger,
  recordCatch,
  recordPendingEnforcement,
  reject,
  reopen,
  repropose,
  retire,
  writeLedger,
  REPROPOSE_WINDOW_MS,
} from '../packages/core/src/taste/ledger.ts'

const DAY = 86_400_000
const evidence = (at = 1) => ({ kind: 'manual', at })
const proposal = (targetLayer = 'static', whyNotHigher = 'gh output shape is not typed') => ({ targetLayer, whyNotHigher, change: 'add a lint rule', badExample: 'JSON.parse(stdout).number' })

function candidate(l = emptyLedger(null), extra = {}) {
  return addCandidate(l, { statement: 'Parse external output once', why: 'formats change', scope: 'project', evidence: evidence(), ...extra }, 1)
}

function promoted(layer = 'doc') {
  let { ledger, entry } = candidate()
  ledger = applyScore(ledger, entry.id, { recurs: 2, notDerivable: 1, costly: 1 }, proposal(layer, layer === 'code' ? '' : 'why'), 2)
  ledger = approve(ledger, entry.id, { upgradeTaskId: 'up1' }, 3)
  ledger = recordPendingEnforcement(ledger, entry.id, { layer, where: 'AGENTS.md' }, 4)
  ledger = promote(ledger, entry.id, 5)
  return { ledger, id: entry.id }
}

function tmpFile(name = 'ledger.json') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-taste-'))
  return { dir, file: path.join(dir, name) }
}

test('projectKey normalizes ssh and https origins to the same key', () => {
  assert.equal(projectKey('git@github.com:a/b.git', '/x'), projectKey('https://github.com/A/b', '/y'))
  assert.equal(projectKey('ssh://git@github.com/a/b.git', '/x'), projectKey('https://github.com/a/b/', '/y'))
  assert.match(projectKey('git@github.com:a/b.git', '/x'), /^[0-9a-f]{16}$/)
})

test('projectKey falls back to the resolved path without an origin', () => {
  assert.equal(projectKey(null, '/tmp/x/../y'), projectKey(null, '/tmp/y'))
  assert.notEqual(projectKey(null, '/tmp/y'), projectKey(null, '/tmp/z'))
})

test('readLedger returns an empty ledger for a missing file', () => {
  const { dir, file } = tmpFile()
  try {
    assert.deepEqual(readLedger(file, null), { version: 1, project: null, entries: [] })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('readLedger refuses a corrupt file and leaves it untouched', () => {
  const { dir, file } = tmpFile()
  try {
    for (const content of ['{oops', JSON.stringify({ version: 2, entries: [] })]) {
      fs.writeFileSync(file, content)
      assert.throws(() => readLedger(file, null), { code: 'TASTE_LEDGER_CORRUPT' })
      assert.equal(fs.readFileSync(file, 'utf8'), content)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('writeLedger round-trips through readLedger', () => {
  const { dir, file } = tmpFile('nested/ledger.json')
  try {
    const { ledger } = candidate()
    writeLedger(file, ledger)
    assert.deepEqual(readLedger(file, null), ledger)
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['ledger.json'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
  }
})

test('applyScore below threshold keeps a candidate', () => {
  const { ledger, entry } = candidate()
  const next = applyScore(ledger, entry.id, { recurs: 1, notDerivable: 1, costly: 1 }, proposal(), 2)
  assert.equal(next.entries[0].status, 'candidate')
  assert.equal(next.entries[0].proposal, undefined)
})

test('applyScore at threshold with a proposal makes it proposed', () => {
  const { ledger, entry } = candidate()
  const next = applyScore(ledger, entry.id, { recurs: 2, notDerivable: 1, costly: 1 }, proposal(), 2)
  assert.equal(next.entries[0].status, 'proposed')
  assert.equal(next.entries[0].proposal.targetLayer, 'static')
  assert.equal(next.entries[0].proposal.at, 2)
})

test('a proposal below code layer needs whyNotHigher', () => {
  const { ledger, entry } = candidate()
  assert.throws(() => applyScore(ledger, entry.id, { recurs: 2, notDerivable: 1, costly: 1 }, proposal('static', ' '), 2), { code: 'TASTE_PROPOSAL_INCOMPLETE' })
  const next = applyScore(ledger, entry.id, { recurs: 2, notDerivable: 1, costly: 1 }, proposal('code', ''), 2)
  assert.equal(next.entries[0].status, 'proposed')
})

test('approve then promote moves pendingEnforcement into enforcement and appends layerHistory', () => {
  const { ledger, id } = promoted('static')
  const entry = ledger.entries.find((e) => e.id === id)
  assert.equal(entry.status, 'promoted')
  assert.equal(entry.layer, 'static')
  assert.deepEqual(entry.enforcement, { layer: 'static', where: 'AGENTS.md' })
  assert.equal(entry.pendingEnforcement, undefined)
  assert.deepEqual(entry.layerHistory, [{ layer: 'static', at: 5 }])
  assert.deepEqual(entry.decisions[0], { verdict: 'approved', proposedLayer: 'static', layer: 'static', at: 3 })
})

test('reject records the reason and the proposed layer', () => {
  let { ledger, entry } = candidate()
  ledger = applyScore(ledger, entry.id, { recurs: 2, notDerivable: 2, costly: 0 }, proposal(), 2)
  assert.throws(() => reject(ledger, entry.id, '  ', 3), { code: 'TASTE_REASON_REQUIRED' })
  ledger = reject(ledger, entry.id, 'too narrow', 3)
  assert.equal(ledger.entries[0].status, 'rejected')
  assert.deepEqual(ledger.entries[0].decisions, [{ verdict: 'rejected', reason: 'too narrow', proposedLayer: 'static', at: 3 }])
})

test('reopen puts an approved entry back to proposed', () => {
  let { ledger, entry } = candidate()
  ledger = applyScore(ledger, entry.id, { recurs: 2, notDerivable: 2, costly: 0 }, proposal(), 2)
  ledger = approve(ledger, entry.id, { layer: 'verify', upgradeTaskId: 'up1' }, 3)
  assert.equal(ledger.entries[0].proposal.targetLayer, 'verify')
  ledger = reopen(ledger, entry.id, 4)
  assert.equal(ledger.entries[0].status, 'proposed')
  assert.equal(ledger.entries[0].upgradeTaskId, undefined)
})

test('invalid transitions throw TASTE_BAD_TRANSITION', () => {
  const { ledger, entry } = candidate()
  assert.throws(() => approve(ledger, entry.id, { upgradeTaskId: 'x' }, 2), { code: 'TASTE_BAD_TRANSITION' })
  assert.throws(() => promote(ledger, entry.id, 2), { code: 'TASTE_BAD_TRANSITION' })
  assert.throws(() => reject(ledger, entry.id, 'no', 2), { code: 'TASTE_BAD_TRANSITION' })
  assert.throws(() => approve(ledger, 'missing', { upgradeTaskId: 'x' }, 2), { code: 'TASTE_NOT_FOUND' })
})

test('mergeCandidate moves evidence and catches and marks mergedInto', () => {
  let { ledger, entry: a } = candidate(undefined, { moment: 'diff' })
  const second = candidate(ledger, { moment: 'review' })
  ledger = second.ledger
  ledger = mergeCandidate(ledger, second.entry.id, a.id, 3)
  const into = ledger.entries.find((e) => e.id === a.id)
  const from = ledger.entries.find((e) => e.id === second.entry.id)
  assert.equal(into.evidence.length, 2)
  assert.deepEqual(into.catches.map((c) => c.moment).sort(), ['diff', 'review'])
  assert.equal(from.mergedInto, a.id)
  assert.throws(() => mergeCandidate(ledger, second.entry.id, a.id, 4), { code: 'TASTE_BAD_TRANSITION' })
})

test('needsRepropose fires on the third doc-layer catch within 8 weeks and not again for 8 weeks', () => {
  let { ledger, id } = promoted('doc')
  const now = 100 * DAY
  ledger = recordCatch(ledger, id, { at: now - 60 * DAY, moment: 'verify' })
  ledger = recordCatch(ledger, id, { at: now - 2 * DAY, moment: 'verify' })
  ledger = recordCatch(ledger, id, { at: now - DAY, moment: 'review' })
  assert.equal(needsRepropose(ledger.entries[0], now), false)
  ledger = recordCatch(ledger, id, { at: now, moment: 'diff' })
  assert.equal(needsRepropose(ledger.entries[0], now), true)
  ledger = repropose(ledger, id, null, 'the rule is about tone', now)
  assert.equal(ledger.entries[0].repropose.outcome, 'doc_is_max')
  assert.equal(needsRepropose(ledger.entries[0], now + DAY), false)
  assert.equal(needsRepropose(ledger.entries[0], now + REPROPOSE_WINDOW_MS - 1), false)
  const static_ = promoted('static')
  assert.equal(needsRepropose(static_.ledger.entries[0], now), false)
})

test('rejecting a re-proposal returns the entry to promoted at the doc layer', () => {
  let { ledger, id } = promoted('doc')
  ledger = repropose(ledger, id, proposal('static'), '', 10)
  assert.equal(ledger.entries[0].status, 'proposed')
  assert.equal(ledger.entries[0].repropose.outcome, 'proposed')
  ledger = reject(ledger, id, 'not worth a rule', 11)
  const entry = ledger.entries[0]
  assert.equal(entry.status, 'promoted')
  assert.equal(entry.layer, 'doc')
  assert.equal(entry.proposal, undefined)
  assert.equal(entry.enforcement.where, 'AGENTS.md')
})

test('retire needs a reason and records it as a decision', () => {
  let { ledger, id } = promoted('doc')
  assert.throws(() => retire(ledger, id, '', 6), { code: 'TASTE_REASON_REQUIRED' })
  ledger = retire(ledger, id, 'wrong call', 6)
  assert.equal(ledger.entries[0].status, 'retired')
  assert.deepEqual(ledger.entries[0].decisions.at(-1), { verdict: 'retired', reason: 'wrong call', at: 6 })
  assert.throws(() => retire(ledger, id, 'again', 7), { code: 'TASTE_BAD_TRANSITION' })
})
