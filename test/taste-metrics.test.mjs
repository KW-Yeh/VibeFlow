import test from 'node:test'
import assert from 'node:assert/strict'
import { metricsLine, tasteMetrics, WEEK_MS } from '../packages/core/src/taste/metrics.ts'

const NOW = 100 * WEEK_MS
const entry = (id, extra = {}) => ({
  id,
  statement: id,
  why: '',
  scope: 'project',
  layer: null,
  status: 'candidate',
  evidence: [],
  catches: [],
  decisions: [],
  layerHistory: [],
  createdAt: 1,
  updatedAt: 1,
  ...extra,
})
const ledger = (entries) => ({ version: 1, project: null, entries })

test('agreement counts an approval at the proposed layer as agreed', () => {
  const m = tasteMetrics([ledger([
    entry('a', { decisions: [{ verdict: 'approved', proposedLayer: 'static', layer: 'static', at: 1 }] }),
    entry('b', { decisions: [{ verdict: 'approved', proposedLayer: 'static', layer: 'verify', at: 1 }] }),
    entry('c', { decisions: [{ verdict: 'rejected', reason: 'no', proposedLayer: 'doc', at: 1 }] }),
    entry('d', { decisions: [{ verdict: 'retired', reason: 'wrong', at: 1 }] }),
  ])], NOW)
  assert.deepEqual(m.agreement, { decided: 3, agreed: 1, rate: 1 / 3 })
  assert.equal(tasteMetrics([ledger([entry('x')])], NOW).agreement.rate, null)
})

test('docTrend counts doc-layer entries per week from layerHistory', () => {
  const m = tasteMetrics([ledger([
    entry('old-doc', { status: 'promoted', layer: 'static', layerHistory: [{ layer: 'doc', at: NOW - 10 * WEEK_MS }, { layer: 'static', at: NOW - 3.5 * WEEK_MS }] }),
    entry('new-doc', { status: 'promoted', layer: 'doc', layerHistory: [{ layer: 'doc', at: NOW - 1.5 * WEEK_MS }] }),
  ])], NOW)
  assert.equal(m.docTrend.length, 8)
  assert.deepEqual(m.docTrend.map((w) => w.count), [1, 1, 1, 1, 0, 0, 1, 1])
  assert.equal(m.docTrend[0].weekStart, NOW - 8 * WEEK_MS)
})

test('structure is reported as inferred, never measured', () => {
  const m = tasteMetrics([], NOW)
  assert.ok(m.inferred.includes('structure'))
  assert.ok(!m.measured.includes('structure'))
})

test('retired, rejected and merged entries are excluded from layerCounts', () => {
  const m = tasteMetrics([ledger([
    entry('a', { status: 'promoted', layer: 'code' }),
    entry('b', { status: 'retired', layer: 'doc' }),
    entry('c', { status: 'promoted', layer: 'doc', mergedInto: 'a' }),
    entry('d', { status: 'proposed', layer: 'doc', enforcement: { layer: 'doc', where: 'AGENTS.md' } }),
  ])], NOW)
  assert.deepEqual(m.layerCounts, { code: 1, static: 0, verify: 0, doc: 1 })
})

test('recentCatches keeps the last five moments, oldest first', () => {
  const catches = ['production', 'review', 'diff', 'verify', 'static', 'verify'].map((moment, i) => ({ at: 10 - i, moment }))
  const m = tasteMetrics([ledger([entry('a', { catches })])], NOW)
  assert.deepEqual(m.recentCatches, [{ entryId: 'a', moments: ['static', 'verify', 'diff', 'review', 'production'] }])
})

test('metricsLine is null for an empty ledger and keeps three parts otherwise', () => {
  assert.equal(metricsLine(tasteMetrics([ledger([])], NOW)), null)
  const line = metricsLine(tasteMetrics([ledger([
    entry('a', { status: 'promoted', layer: 'doc', layerHistory: [{ layer: 'doc', at: 1 }], decisions: [{ verdict: 'approved', proposedLayer: 'doc', layer: 'doc', at: 1 }] }),
  ])], NOW))
  assert.equal(line, '品味：程式碼 0 · 靜態 0 · 驗證 0 · 文件 1｜文件層近 8 週 1 → 1｜AI 與你一致 1/1')
})

test('metricsLine omits the agreement part while nothing has been decided', () => {
  const line = metricsLine(tasteMetrics([ledger([entry('a')])], NOW))
  assert.equal(line, '品味：程式碼 0 · 靜態 0 · 驗證 0 · 文件 0｜文件層近 8 週 0 → 0')
})
