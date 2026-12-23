import test from 'node:test'
import assert from 'node:assert/strict'
import { adjustActions, adjustProblems, currentVersion, mergeTexts, nextCriteria, parseAdjustPlan, restartAt } from '../packages/core/src/canvas-adjust.ts'
import { adjustSessionKey, isCanvasKey, makeNode, parseCanvasKey } from '../packages/core/src/canvas.ts'

const SPEC = '# x\n| 情境 | 預期 |\n|---|---|\n| a | b |\n包含：a\n不包含：b\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1 one\n- AC-3 three\n'
const SCOPE = '{"files":["a.ts"],"contract":false,"data":false,"deps":false,"reversible":true,"checks":[],"questions":[]}'
const files = (spec, plan = 'plan') => ({ spec, plan, tasks: null, conclusion: null, scope: SCOPE })
const plan = (over = {}) => ({ plan: { changes: ['x'], keeps: [], tests: false, affects: [], ...over } })

test('an assessment has its own session key', () => {
  const key = adjustSessionKey('ab-1', 2)
  assert.equal(key, 'canvas_a_ab-1_2')
  assert.ok(isCanvasKey(key))
  assert.deepEqual(parseCanvasKey(key), { kind: 'adjust', taskId: 'ab-1', n: 2 })
  assert.deepEqual(parseCanvasKey('canvas_n_ab-1_2'), { kind: 'node', taskId: 'ab-1', seq: 2 })
})

test('a new version starts over at the first coding step, or at the locked tests when they change', () => {
  const nodes = [makeNode('reproduce', 'r', 'claude', { lock: true }), makeNode('implement', 'i'), makeNode('verify', 'v'), makeNode('open_pr', 'p')]
  const locks = [{ nodeId: 'r', sha: 's', files: ['a.test.ts'] }]
  assert.deepEqual(restartAt({ nodes, index: 3, locks }, false), { index: 1, locks })
  assert.deepEqual(restartAt({ nodes, index: 3, locks }, true), { index: 0, locks: [] })
  assert.deepEqual(restartAt({ nodes, index: 0, locks: [] }, false), { index: 0, locks: [] }, 'never skips ahead')
})

test('a split task keeps its own criteria and takes the new ones', () => {
  assert.equal(nextCriteria(undefined, SPEC, SPEC), undefined)
  assert.deepEqual(nextCriteria(['AC-1'], '## 驗收條件\n- AC-1 a\n- AC-2 b\n', '## 驗收條件\n- AC-1 a\n- AC-2 b\n- AC-3 c\n'), ['AC-1', 'AC-3'])
  assert.deepEqual(nextCriteria(['AC-1'], SPEC, SPEC, ['AC-3', 'AC-9']), ['AC-3'])
})

test('several texts are one change, in order', () => {
  assert.equal(mergeTexts([{ text: 'a' }]), 'a')
  assert.match(mergeTexts([{ text: 'a' }, { text: 'b' }]), /第 1 段）\na[\s\S]*第 2 段）\nb/)
})

test('what an assessment owes depends on its effect', () => {
  assert.deepEqual(adjustProblems('none', 'feature', files(SPEC), files(SPEC), { error: 'x' }), [])
  assert.deepEqual(adjustProblems('spec', 'feature', files(SPEC), files(SPEC), plan()), ['spec.md 和 plan.md 都沒有改；沒有改到規格時用 --effect none'])
  assert.deepEqual(adjustProblems('spec', 'feature', files(SPEC), files(`${SPEC}- AC-4 four\n`), plan()), [])
  assert.match(adjustProblems('flow', 'bug', files(SPEC), files(`${SPEC}- AC-4 four\n`), plan()).join(), /重現步驟/)
  assert.match(adjustProblems('separate', 'feature', files(SPEC), files(SPEC), plan()).join(), /separate/)
  assert.match(parseAdjustPlan(null).error, /adjust\.json/)
  assert.match(parseAdjustPlan('[]').error, /物件/)
})

test('the answers offered match the assessment', () => {
  assert.deepEqual(adjustActions({ status: 'failed' }), ['adjust_retry', 'adjust_drop'])
  assert.deepEqual(adjustActions({ status: 'proposed', effect: 'flow', hasWork: true, ...plan() }), ['adjust_apply', 'adjust_separate', 'adjust_drop'])
  assert.ok(adjustActions({ status: 'proposed', effect: 'spec', ...plan({ affects: ['other'] }) }).includes('adjust_apply_all'))
  assert.equal(currentVersion({}), 1)
  assert.equal(currentVersion({ adjustments: [{ version: 2 }, { effect: 'none' }] }), 2)
})
