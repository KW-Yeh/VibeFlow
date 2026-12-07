import test from 'node:test'
import assert from 'node:assert/strict'
import { cellAtPoint, droppedText, selectionContains } from '../renderer/lib/terminal-text-drag.ts'

const geometry = { left: 100, top: 50, width: 800, height: 480, cols: 80, rows: 24, viewportY: 10 }

test('a point maps to the 0-based buffer cell under it, offset by the scrolled viewport', () => {
  assert.deepEqual(cellAtPoint(geometry, 100, 50), { x: 0, y: 10 })
  assert.deepEqual(cellAtPoint(geometry, 125, 80), { x: 2, y: 11 })
  assert.deepEqual(cellAtPoint(geometry, 899, 529), { x: 79, y: 33 })
})

test('a point outside the screen maps to no cell', () => {
  assert.equal(cellAtPoint(geometry, 99, 60), null)
  assert.equal(cellAtPoint(geometry, 900, 60), null)
  assert.equal(cellAtPoint(geometry, 120, 530), null)
})

test('selectionContains follows reading order across lines, the end exclusive, in either drag direction', () => {
  const range = { start: { x: 4, y: 2 }, end: { x: 10, y: 4 } }
  assert.ok(selectionContains(range, { x: 4, y: 2 }))
  assert.ok(selectionContains(range, { x: 79, y: 2 }))
  assert.ok(selectionContains(range, { x: 0, y: 3 }))
  assert.ok(selectionContains(range, { x: 9, y: 4 }))
  assert.ok(!selectionContains(range, { x: 10, y: 4 }))
  assert.ok(!selectionContains(range, { x: 3, y: 2 }))
  assert.ok(!selectionContains(range, { x: 0, y: 1 }))
  const backwards = { start: range.end, end: range.start }
  assert.ok(selectionContains(backwards, { x: 0, y: 3 }))
  assert.ok(!selectionContains(backwards, { x: 10, y: 4 }))
})

test('a whole-line selection (end at the column count) contains every cell of the line', () => {
  const line = { start: { x: 0, y: 7 }, end: { x: 80, y: 7 } }
  assert.ok(selectionContains(line, { x: 0, y: 7 }))
  assert.ok(selectionContains(line, { x: 79, y: 7 }))
  assert.ok(!selectionContains(line, { x: 0, y: 8 }))
})

test('dropped text keeps its lines, drops blank text and is capped', () => {
  assert.equal(droppedText('a\r\nb\rc'), 'a\nb\nc')
  assert.equal(droppedText('  \n '), null)
  assert.equal(droppedText('x'.repeat(100_001))?.length, 100_000)
})
