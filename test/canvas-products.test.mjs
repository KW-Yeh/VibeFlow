import test from 'node:test'
import assert from 'node:assert/strict'
import { groupProducts, tasteScoringLabel } from '../renderer/lib/canvas-products.ts'

const task = (id, projectPath, doneAt, extra = {}) => ({ id, title: id, projectPath, projectName: projectPath.split('/').pop(), after: [], status: 'done', createdAt: 0, runs: [], doneAt, ...extra })

test('成品區 groups finished tasks by project, the latest finish first, newest first inside (AC-27)', () => {
  const groups = groupProducts([
    task('a1', '/p/app', 10),
    task('b1', '/p/api', 30),
    task('a2', '/p/app', 20),
    task('live', '/p/app', undefined, { status: 'running' }),
    task('b2', '/p/api', 5),
  ])
  assert.deepEqual(groups.map((g) => [g.projectName, g.tasks.map((t) => t.id)]), [['api', ['b1', 'b2']], ['app', ['a2', 'a1']]])
  assert.deepEqual(groupProducts([]), [])
})

test('the taste line says what the scorer did, and old tasks have no record (AC-30)', () => {
  assert.equal(tasteScoringLabel({}), '品味評分沒有紀錄')
  assert.equal(tasteScoringLabel({ tasteScoring: 'queued' }), '品味評分排隊中')
  assert.equal(tasteScoringLabel({ tasteScoring: 'done', tasteCandidates: 3 }), '評出 3 個品味候選')
  assert.equal(tasteScoringLabel({ tasteScoring: 'skipped' }), '沒有可評的材料')
})
