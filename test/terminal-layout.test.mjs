import test from 'node:test'
import assert from 'node:assert/strict'
import {
  layoutProblem,
  moveCell,
  placeInPage,
  placeInWorkspace,
  reconcilePage,
  reconcileWorkspace,
  removeFromPage,
  removeFromWorkspace,
  soloWorkspace,
} from '../packages/core/src/terminal-layout.ts'

const at = (cells, key) => {
  const c = cells.find((x) => x.sessionKey === key)
  return c && { group: c.group, cell: c.cell, span: c.span }
}

test('the first fork splits the workspace into left and right halves', () => {
  const cells = placeInWorkspace(undefined, 'task', 'f1')
  assert.deepEqual(at(cells, 'task'), { group: 0, cell: 0, span: 'col' })
  assert.deepEqual(at(cells, 'f1'), { group: 0, cell: 1, span: 'col' })
  assert.equal(layoutProblem(cells), null)
})

test('later forks shrink the rightmost spanning terminal, and the fifth terminal does not fit', () => {
  let cells = placeInWorkspace(undefined, 'task', 'f1')
  cells = placeInWorkspace(cells, 'task', 'f2')
  assert.deepEqual(at(cells, 'f1'), { group: 0, cell: 1, span: 'one' })
  assert.deepEqual(at(cells, 'f2'), { group: 0, cell: 3, span: 'one' })
  assert.deepEqual(at(cells, 'task'), { group: 0, cell: 0, span: 'col' })
  cells = placeInWorkspace(cells, 'task', 'f3')
  assert.deepEqual(at(cells, 'task'), { group: 0, cell: 0, span: 'one' })
  assert.deepEqual(at(cells, 'f3'), { group: 0, cell: 2, span: 'one' })
  assert.equal(layoutProblem(cells, { maxTerminals: 4, singleGroup: true }), null)
  assert.equal(placeInWorkspace(cells, 'task', 'f4'), null)
})

test('a free cell is used before anything shrinks', () => {
  let cells = placeInWorkspace(undefined, 'task', 'f1')
  cells = placeInWorkspace(cells, 'task', 'f2')
  cells = removeFromWorkspace(cells, 'task', 'f2')
  const next = placeInWorkspace(cells, 'task', 'f3')
  assert.deepEqual(at(next, 'f3'), { group: 0, cell: 3, span: 'one' })
  assert.deepEqual(at(next, 'f1'), { group: 0, cell: 1, span: 'one' })
})

test('closing the last fork gives the card its whole workspace back', () => {
  const cells = placeInWorkspace(undefined, 'task', 'f1')
  assert.deepEqual(removeFromWorkspace(cells, 'task', 'f1'), soloWorkspace('task'))
})

test('dropping on a taken cell swaps place and size', () => {
  let cells = placeInWorkspace(undefined, 'task', 'f1')
  cells = placeInWorkspace(cells, 'task', 'f2')
  const next = moveCell(cells, 'task', { group: 0, cell: 1 })
  assert.deepEqual(at(next, 'task'), { group: 0, cell: 1, span: 'one' })
  assert.deepEqual(at(next, 'f1'), { group: 0, cell: 0, span: 'col' })
  assert.equal(layoutProblem(next), null)
})

test('dropping on an edge spans both cells and makes room for what was there', () => {
  let cells = placeInWorkspace(undefined, 'task', 'f1')
  cells = placeInWorkspace(cells, 'task', 'f2')
  const top = moveCell(cells, 'f1', { group: 0, edge: 'top' })
  assert.deepEqual(at(top, 'f1'), { group: 0, cell: 0, span: 'row' })
  assert.deepEqual(at(top, 'task'), { group: 0, cell: 2, span: 'one' })
  assert.deepEqual(at(top, 'f2'), { group: 0, cell: 3, span: 'one' })
  assert.equal(layoutProblem(top), null)

  const mainTop = moveCell(cells, 'task', { group: 0, edge: 'top' })
  assert.deepEqual(at(mainTop, 'task'), { group: 0, cell: 0, span: 'row' })
  assert.deepEqual(at(mainTop, 'f1'), { group: 0, cell: 2, span: 'one' })
  assert.deepEqual(at(mainTop, 'f2'), { group: 0, cell: 3, span: 'one' })
  assert.equal(layoutProblem(mainTop), null)

  const right = moveCell(cells, 'f2', { group: 0, edge: 'right' })
  assert.deepEqual(at(right, 'f2'), { group: 0, cell: 1, span: 'col' })
  assert.deepEqual(at(right, 'task'), { group: 0, cell: 0, span: 'one' })
  assert.deepEqual(at(right, 'f1'), { group: 0, cell: 2, span: 'one' })
  assert.equal(layoutProblem(right), null)
})

test('an edge drop is refused when the displaced terminals cannot fit', () => {
  let page = []
  for (const key of ['a', 'b', 'c', 'd']) page = placeInPage(page, key)
  assert.equal(moveCell(page, 'd', { group: 0, edge: 'top' }), null)
})

test('the page fills groups of four and opens a new group when all are full', () => {
  let page = []
  for (const key of ['a', 'b', 'c', 'd', 'e']) page = placeInPage(page, key)
  assert.deepEqual(at(page, 'd'), { group: 0, cell: 3, span: 'one' })
  assert.deepEqual(at(page, 'e'), { group: 1, cell: 0, span: 'one' })
  page = removeFromPage(page, 'c')
  assert.deepEqual(at(placeInPage(page, 'f'), 'f'), { group: 0, cell: 2, span: 'one' })
})

test('a group left empty disappears and the groups below move up', () => {
  let page = []
  for (const key of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']) page = placeInPage(page, key)
  for (const key of ['e', 'f', 'g', 'h']) page = removeFromPage(page, key)
  assert.deepEqual(at(page, 'i'), { group: 1, cell: 0, span: 'one' })
})

test('moving across groups follows the same rules and drops the emptied group', () => {
  let page = []
  for (const key of ['a', 'b', 'c', 'd', 'e']) page = placeInPage(page, key)
  const next = moveCell(removeFromPage(page, 'b'), 'e', { group: 0, cell: 1 })
  assert.deepEqual(at(next, 'e'), { group: 0, cell: 1, span: 'one' })
  assert.equal(new Set(next.map((c) => c.group)).size, 1)
})

test('layoutProblem rejects overlaps, bad anchors and duplicates', () => {
  assert.match(layoutProblem([
    { sessionKey: 'a', group: 0, cell: 0, span: 'row' },
    { sessionKey: 'b', group: 0, cell: 1, span: 'one' },
  ]), /taken twice/)
  assert.match(layoutProblem([{ sessionKey: 'a', group: 0, cell: 1, span: 'row' }]), /invalid cell/)
  assert.match(layoutProblem([
    { sessionKey: 'a', group: 0, cell: 0, span: 'one' },
    { sessionKey: 'a', group: 0, cell: 1, span: 'one' },
  ]), /duplicate/)
  assert.match(layoutProblem([{ sessionKey: 'a', group: 1, cell: 0, span: 'one' }], { singleGroup: true }), /one group/)
  assert.match(layoutProblem('x'), /array/)
})

test('an older store without a layout gets one cell per terminal in saved order', () => {
  const page = reconcilePage(undefined, ['a', 'b', 'c', 'd', 'e'])
  assert.deepEqual(page.map((c) => [c.sessionKey, c.group, c.cell]), [
    ['a', 0, 0], ['b', 0, 1], ['c', 0, 2], ['d', 0, 3], ['e', 1, 0],
  ])
})

test('reconcile drops terminals that are gone and keeps the card in its workspace', () => {
  assert.deepEqual(reconcilePage([{ sessionKey: 'gone', group: 0, cell: 0, span: 'one' }], ['a']).map((c) => c.sessionKey), ['a'])
  const cells = placeInWorkspace(undefined, 'task', 'f1')
  assert.deepEqual(reconcileWorkspace(cells, 'task', []), soloWorkspace('task'))
  assert.deepEqual(reconcileWorkspace(cells, 'task', ['f1']), cells)
})
