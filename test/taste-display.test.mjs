import test from 'node:test'
import assert from 'node:assert/strict'

import { isReproposal, proposalQueueItem, verifyDisplay, verifyQueueItem } from '../packages/core/src/taste-display.ts'

const v = (status, extra = {}) => ({ status, round: 1, maxRounds: 2, findings: 0, updatedAt: 1, ...extra })

test('verifyDisplay maps the seven statuses onto three tones', () => {
  const tones = Object.fromEntries(
    ['checking', 'reviewing', 'fixing', 'passed', 'needs_you', 'stalled', 'failed'].map((s) => [s, verifyDisplay(v(s, { error: 'x' }))?.tone])
  )
  assert.deepEqual(tones, { checking: 'active', reviewing: 'active', fixing: 'active', passed: 'passed', needs_you: 'needs_you', stalled: 'needs_you', failed: 'needs_you' })
  assert.equal(verifyDisplay(v('checking'))?.label, '驗收中 1/2')
  assert.equal(verifyDisplay(v('fixing'))?.label, '修正中 1/2')
  assert.equal(verifyDisplay(v('passed'))?.label, '驗收通過')
})

test('needs_you, stalled and failed all read 需要你 with their reason in detail', () => {
  assert.deepEqual(verifyDisplay(v('needs_you', { round: 2, findings: 3 })), { tone: 'needs_you', label: '需要你', detail: '驗收 2/2：3 項待你決定' })
  assert.equal(verifyDisplay(v('stalled'))?.detail, '驗收停住：agent 沒有結束回合')
  assert.equal(verifyDisplay(v('failed', { error: 'gh missing' }))?.detail, '驗收失敗：gh missing')
})

test('no verify state shows nothing', () => {
  assert.equal(verifyDisplay(undefined), null)
  assert.equal(verifyQueueItem({ id: 'a', title: 'A' }), null)
  assert.equal(verifyQueueItem({ id: 'a', title: 'A', tasteVerify: v('passed') }), null)
  assert.equal(verifyQueueItem({ id: 'a', title: 'A', tasteVerify: v('fixing') }), null)
})

test('a verify that needs you lists the first finding, its file and the taste it cites, and folds the rest', () => {
  const task = {
    id: 'a',
    title: 'Card A',
    tasteVerify: v('needs_you', {
      round: 2,
      findings: 3,
      items: [
        { entryId: 'e1', file: 'src/a.ts', problem: 'swallows errors' },
        { entryId: null, problem: 'unused import' },
        { entryId: null, file: 'src/b.ts', problem: 'magic number' },
      ],
    }),
  }
  const item = verifyQueueItem(task, (id) => (id === 'e1' ? 'never swallow errors' : null))
  assert.deepEqual(item.facts, ['swallows errors', 'src/a.ts', '品味：never swallow errors'])
  assert.equal(item.more, '還有 2 項')
  assert.deepEqual(item.details, ['unused import', 'src/b.ts：magic number'])
  assert.deepEqual(verifyQueueItem({ ...task, tasteVerify: { ...task.tasteVerify, items: [{ entryId: null, problem: 'p' }], findings: 1 } }).facts, ['p', '新候選'])
})

test('stalled and failed list only their reason and offer no more', () => {
  const item = verifyQueueItem({ id: 'a', title: 'A', tasteVerify: v('failed', { error: 'boom', findings: 4 }) })
  assert.deepEqual(item.facts, ['驗收失敗：boom'])
  assert.equal(item.more, undefined)
})

const entry = (extra = {}) => ({
  id: 'e1',
  statement: 'Never swallow errors',
  why: 'Hidden failures cost a night',
  scope: 'project',
  layer: null,
  status: 'proposed',
  score: { recurs: 2, notDerivable: 1, costly: 2 },
  proposal: { targetLayer: 'static', whyNotHigher: 'no lint rule can see intent', change: 'add a lint rule', badExample: 'catch {}', at: 1 },
  evidence: [{ kind: 'pr_comment', excerpt: 'please do not swallow', at: 1 }],
  catches: [],
  decisions: [],
  layerHistory: [],
  createdAt: 1,
  updatedAt: 1,
  ...extra,
})

test('queue items carry at most three facts and keep scores and evidence under details', () => {
  const item = proposalQueueItem(entry(), 'Card A')
  assert.equal(item.facts.length, 3)
  assert.match(item.facts[1], /靜態檢查層.*no lint rule can see intent/)
  assert.match(item.facts[2], /catch \{\}/)
  assert.ok(item.details.some((d) => d.startsWith('分數：')))
  assert.ok(item.details.some((d) => d.includes('please do not swallow')))
  assert.ok(item.details.includes('來源卡片：Card A'))
})

test('a re-proposal says how often the doc layer was caught in the last eight weeks', () => {
  const now = 100 * 24 * 60 * 60 * 1000
  const day = 24 * 60 * 60 * 1000
  const re = entry({
    layer: 'doc',
    repropose: { at: now, outcome: 'proposed' },
    catches: [{ at: now - 10 * day, moment: 'review' }, { at: now - 20 * day, moment: 'review' }, { at: now - 90 * day, moment: 'review' }],
  })
  assert.equal(isReproposal(re), true)
  assert.equal(isReproposal(entry()), false)
  const item = proposalQueueItem(re, undefined, now)
  assert.equal(item.facts.length, 3)
  assert.equal(item.facts[1], '文件層近 8 週被抓到 2 次')
})
