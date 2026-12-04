import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EMPTY_GRID,
  applyPreset,
  applyToAll,
  gridProblem,
  groupCards,
  moveToHalf,
  reconcileGrid,
  runningOrder,
  swapCards,
} from '../packages/core/src/workspace-grid.ts'

const ids = (n) => Array.from({ length: n }, (_, i) => `c${i + 1}`)
const shape = (grid) => groupCards(grid).map((g) => `${g.preset}:${g.panes.map((p) => p.taskId).join(',')}`)

test('automatic groups hold four cards and pick their preset by count', () => {
  assert.deepEqual(shape({ order: ids(6), groups: [] }), ['quad:c1,c2,c3,c4', 'lr:c5,c6'])
  assert.deepEqual(shape({ order: ids(3), groups: [] }), ['l1r2:c1,c2,c3'])
  assert.deepEqual(shape({ order: ids(1), groups: [] }), ['full:c1'])
  assert.deepEqual(shape(EMPTY_GRID), [])
})

test('a group with a preset holds only that many cards and pushes the rest on', () => {
  assert.deepEqual(shape({ order: ids(5), groups: ['lr'] }), ['lr:c1,c2', 'l1r2:c3,c4,c5'])
  assert.deepEqual(shape({ order: ids(5), groups: [null, 'full'] }), ['quad:c1,c2,c3,c4', 'full:c5'])
})

test('reconcile drops cards that left, appends new ones in running order and trims group settings', () => {
  const grid = reconcileGrid({ order: ['c1', 'c2', 'gone', 'c3', 'c1'], groups: ['quad', 'lr', 'bogus'] }, ['c4', 'c3', 'c2', 'c1'])
  assert.deepEqual(grid.order, ['c1', 'c2', 'c3', 'c4'])
  assert.deepEqual(grid.groups, ['quad'])
  assert.deepEqual(reconcileGrid(undefined, ['a', 'b']), { order: ['a', 'b'], groups: [] })
})

test('a card leaving lets the cards after it move up', () => {
  const before = { order: ids(6), groups: [] }
  const after = reconcileGrid(before, ids(6).filter((id) => id !== 'c2'))
  assert.deepEqual(shape(after), ['quad:c1,c3,c4,c5', 'full:c6'])
})

test('moving a card to a half makes its group one large pane and two small ones', () => {
  const grid = moveToHalf({ order: ids(6), groups: [] }, 'c3', 'left')
  assert.deepEqual(shape(grid), ['l1r2:c3,c1,c2', 'l1r2:c4,c5,c6'])
  assert.deepEqual(groupCards(grid)[0].panes[0].area, { col: 1, row: 1, cols: 1, rows: 2, label: '左' })
  assert.deepEqual(shape(moveToHalf({ order: ids(6), groups: [] }, 'c6', 'bottom')), ['quad:c1,c2,c3,c4', 'b1t2:c6,c5'])
  assert.equal(groupCards(moveToHalf({ order: ids(2), groups: [] }, 'c2', 'right'))[0].panes[0].area.label, '右')
})

test('applying one preset to every group regroups all cards', () => {
  assert.deepEqual(shape(applyToAll({ order: ids(5), groups: [] }, 'lr')), ['lr:c1,c2', 'lr:c3,c4', 'lr:c5'])
  assert.deepEqual(applyToAll({ order: ids(5), groups: ['lr', 'tb'] }, null).groups, [])
})

test('a preset on one group and back to automatic', () => {
  const grid = applyPreset({ order: ids(4), groups: [] }, 0, 'tb')
  assert.deepEqual(shape(grid), ['tb:c1,c2', 'lr:c3,c4'])
  assert.deepEqual(applyPreset(grid, 0, null).groups, [])
})

test('swapping two cards trades their places across groups', () => {
  assert.deepEqual(swapCards({ order: ids(5), groups: [] }, 'c1', 'c5').order, ['c5', 'c2', 'c3', 'c4', 'c1'])
  const same = { order: ids(2), groups: [] }
  assert.equal(swapCards(same, 'c1', 'x'), same)
})

test('gridProblem rejects malformed grids', () => {
  assert.equal(gridProblem({ order: ['a'], groups: ['lr'] }), null)
  assert.ok(gridProblem(null))
  assert.ok(gridProblem({ order: ['a', 'a'], groups: [] }))
  assert.ok(gridProblem({ order: [1], groups: [] }))
  assert.ok(gridProblem({ order: ['a'], groups: ['bogus'] }))
  assert.ok(gridProblem({ order: ['a'], groups: ['lr', 'lr'] }))
})

test('runningOrder puts each master before its own running cards', () => {
  const order = runningOrder([{ id: 's1', masterId: 'm' }, { id: 'x' }, { id: 'm' }, { id: 's2', masterId: 'm' }, { id: 'o', masterId: 'gone' }])
  assert.deepEqual(order, ['x', 'm', 's1', 's2', 'o'])
})
