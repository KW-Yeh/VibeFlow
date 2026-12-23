import test from 'node:test'
import assert from 'node:assert/strict'
import { builtinNodes, defaultCanvasState } from '../packages/core/src/canvas.ts'
import { canvasAttentionItem, factoryLists, findItem, outcomeLine, statusLine, stepsOf, tasteScoringLabel, typeLabel } from '../renderer/lib/canvas-view.ts'

const { templates } = defaultCanvasState(0)
const task = (id, status, extra = {}) => ({ id, title: id, projectPath: '/p/app', projectName: 'app', after: [], status, createdAt: 0, runs: [], ...extra })
const plan = (id, status, extra = {}) => ({ id, title: id, projectPath: '/p/app', projectName: 'app', background: '', agent: 'claude', sessionId: id, status, createdAt: 0, kind: 'feature', ...extra })
const placed = (index, extra = {}) => ({ templateId: 'builtin:feature', templateName: '新功能', version: 1, nodes: builtinNodes('feature'), index, rounds: {}, ...extra })
const ids = (items) => items.map((i) => i.id)

test('plans and tasks share the lists, and nothing shows twice (factory-autopilot AC-12)', () => {
  const state = {
    researches: [
      plan('asks', 'waiting', { waiting: { reason: 'x', at: 30 } }),
      plan('ready', 'awaiting_confirm', { reportedAt: 10 }),
      plan('passing', 'awaiting_confirm', { reportedAt: 5, autoPass: true }),
      plan('writing', 'researching', { createdAt: 9 }),
      plan('confirmed', 'confirmed', { taskIds: ['run'] }),
      plan('orphan', 'confirmed', { taskIds: ['gone'], confirmedAt: 1 }),
      plan('answer', 'concluded', { reportedAt: 50 }),
    ],
    tasks: [
      task('stuck', 'waiting', { waiting: { kind: 'question', reason: 'x', at: 20 }, placement: placed(0) }),
      task('run', 'running', { createdAt: 4, placement: placed(1) }),
      task('later', 'confirmed', { createdAt: 3 }),
      task('tonight', 'queued', { night: { at: 1 }, placement: placed(0) }),
      task('after-step', 'running', { createdAt: 2, night: { at: 1, afterStep: true }, placement: placed(0) }),
      task('old', 'done', { doneAt: 40 }),
    ],
  }
  const lists = factoryLists(state)
  assert.deepEqual(ids(lists.waiting), ['ready', 'stuck', 'asks'], 'the longest wait first')
  assert.deepEqual(ids(lists.running), ['writing', 'run', 'later', 'after-step', 'passing'])
  assert.deepEqual(ids(lists.done), ['answer', 'old', 'orphan'])
  assert.equal(findItem(state, 'run').kind, 'task')
  assert.equal(findItem(state, 'confirmed').kind, 'plan')
  assert.equal(findItem(state, null), null)
})

test('the steps start at planning, mark where it stands and leave 收工 out', () => {
  const steps = (id, status, extra) => stepsOf({ kind: 'task', id, task: task(id, status, extra) }, templates).map((s) => s.state)
  assert.deepEqual(steps('a', 'waiting', { researchId: 'r', placement: placed(1) }), ['done', 'done', 'wait', 'todo', 'todo', 'todo', 'todo'])
  assert.deepEqual(steps('a', 'queued', { placement: placed(0) }), Array(6).fill('todo'))
  assert.deepEqual(steps('a', 'confirmed', { suggestedLoop: 'builtin:pr' }), ['todo'])
  assert.ok(steps('a', 'done', { placement: placed(6) }).every((s) => s === 'done'))
  const planning = stepsOf({ kind: 'plan', id: 'p', plan: plan('p', 'researching') }, templates)
  assert.deepEqual(planning.slice(0, 2).map((s) => [s.label, s.state]), [['規劃', 'now'], ['實作', 'todo']])
  assert.equal(stepsOf({ kind: 'plan', id: 'p', plan: plan('p', 'concluded', { kind: 'investigation' }) }, templates).length, 1)
})

test('every reason to wait is asked as a question with a way to settle it (factory-autopilot AC-13)', async () => {
  const kinds = ['permission', 'check_failed', 'rounds_exhausted', 'no_report', 'question', 'confirm', 'deps_stopped', 'launch_failed', 'session_lost', 'pr_watch_failed', 'repeated_failure', 'scope_exceeded', 'adjust', 'preflight']
  const removed = []
  const decisions = { decide: async () => {}, remove: async (id) => { removed.push(id) } }
  for (const kind of kinds) {
    const waiting = task('t', 'waiting', { placement: placed(2), waiting: { kind, reason: '原因', at: 1 }, ...(kind === 'adjust' ? { adjustment: { n: 1, status: 'proposed', effect: 'spec' } } : {}) })
    const item = canvasAttentionItem(waiting, decisions)
    assert.ok(item.title && item.title !== 't', `${kind} says what it asks`)
    assert.ok(item.actions.length > 0, `${kind} has a button`)
  }
  const failed = canvasAttentionItem(task('t', 'waiting', { placement: placed(0), waiting: { kind: 'launch_failed', reason: 'x', at: 1 } }), decisions)
  await failed.actions.find((a) => a.id === 'delete').run()
  assert.deepEqual(removed, ['t'])
})

test('a finished row says the PR, the stops and the send-backs; old tasks have no stop count', () => {
  const done = (extra) => ({ kind: 'task', id: 't', task: task('t', 'done', extra) })
  assert.equal(outcomeLine(done({ pr: { number: 7 }, stops: 2, runs: [{ result: 'fail' }, { result: 'pass' }] })), 'PR #7 · 停下 2 次 · 退回 1 次')
  assert.equal(outcomeLine(done({})), '沒有 PR · 退回 0 次')
  assert.equal(typeLabel(done({}), templates), '未選流程')
  assert.equal(statusLine(done({}), [], 0), '完成')
})

test('the taste line says what the scorer did, and old tasks have no record (AC-30)', () => {
  assert.equal(tasteScoringLabel({}), '品味評分沒有紀錄')
  assert.equal(tasteScoringLabel({ tasteScoring: 'queued' }), '品味評分排隊中')
  assert.equal(tasteScoringLabel({ tasteScoring: 'done', tasteCandidates: 3 }), '評出 3 個品味候選')
  assert.equal(tasteScoringLabel({ tasteScoring: 'skipped' }), '沒有可評的材料')
})
