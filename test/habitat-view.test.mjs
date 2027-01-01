import test from 'node:test'
import assert from 'node:assert/strict'

import { LIMITS } from '../packages/agent-server/src/types.ts'
import { FLAT_LOOK, LOOK_KEYS, resolveLook } from '../packages/core/src/habitat-theme.ts'
import {
  AGENT_COLORS, answers, EXAMPLES, EXAMPLES_SHOWN, addStrengths, contrast, freeColor, inkOn, insertMention, insetOf, labelReach, lookAtRealism, membersMatching, mentionAt, ownLook, placeLabels, readableAccent, realismOf, residentsOf, speakerOf, turnPage,
} from '../renderer/lib/habitat-view.ts'

const look = Object.fromEntries(LOOK_KEYS.map((key, i) => [key, i / 20 + 0.2]))
const near = (a, b, by = 0.01) => assert.ok(Math.abs(a - b) <= by, `${a} is not near ${b}`)

test('realism runs from flat to full, lands on what was asked and keeps the order of the aspects', () => {
  assert.equal(realismOf(FLAT_LOOK), 0)
  assert.deepEqual(lookAtRealism(look, 0), FLAT_LOOK)
  assert.ok(LOOK_KEYS.every((key) => lookAtRealism(look, 1)[key] === 1))
  for (const target of [0.1, 0.3, 0.6, 0.9]) {
    const next = lookAtRealism(look, target)
    near(realismOf(next), target)
    assert.ok(LOOK_KEYS.every((key, i) => i === 0 || next[key] >= next[LOOK_KEYS[i - 1]]))
  }
  // Both ends can be left again.
  near(realismOf(lookAtRealism(FLAT_LOOK, 0.5)), 0.5)
  near(realismOf(lookAtRealism(lookAtRealism(look, 1), 0.5)), 0.5)
})

test('only what differs from the theme is kept, and it draws the same look', () => {
  assert.equal(ownLook(look, { ...look }), null)
  const changed = { ...look, ao: 0, sky: 1 }
  assert.deepEqual(ownLook(look, changed), { ao: 0, sky: 1 })
  assert.deepEqual(resolveLook({ look }, ownLook(look, changed)), changed)
})

const spot = (id, x, y, distance = 10, hidden = false) => ({ id, x, y, distance, hidden })
const boxes = (entries) => new Map(Object.entries(entries).map(([id, rank]) => [id, { width: 80, height: 20, rank }]))
const view = { width: 800, far: 30, full: new Set() }
const byId = (places) => Object.fromEntries(places.map((p) => [p.id, p]))

test('names that would overlap move up, and are dots once there is no room', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  const places = placeLabels(ids.map((id) => spot(id, 400, 300)), boxes(Object.fromEntries(ids.map((id) => [id, 0]))), view)
  const full = places.filter((p) => p.mode === 'full')
  assert.equal(full.length, 4)
  assert.deepEqual(full.map((p) => p.y), [300, 276, 252, 228])
  assert.ok(places.filter((p) => p.mode === 'dot').every((p) => p.y === 300))
})

test('far names are dots, but not the chosen one, and one at the limit does not blink', () => {
  const at = byId(placeLabels([spot('a', 100, 100, 32), spot('b', 400, 100, 90), spot('c', 600, 100, 5, true)], boxes({ a: 0, b: 1, c: 0 }), view))
  assert.equal(at.a.mode, 'dot')
  assert.equal(at.b.mode, 'full')
  assert.equal(at.c.mode, 'hidden')
  assert.equal(placeLabels([spot('a', 100, 100, 32)], boxes({ a: 0 }), { ...view, full: new Set(['a']) })[0].mode, 'full')
})

test('a name stays inside the scene, and the order ignores distance', () => {
  assert.equal(placeLabels([spot('a', 2, 100)], boxes({ a: 0 }), view)[0].x, 44)
  const y = (d) => byId(placeLabels([spot('a', 400, 300, d), spot('b', 400, 300, 10)], boxes({ a: 0, b: 0 }), view)).a.y
  assert.equal(y(9), y(11))
  assert.equal(labelReach({ camera: { orbit: { from: [0, 0, 20], to: [0, 0, 0] } } }), 30)
})

test('a column covers its side of the scene, a drawer or a low strip its bottom, and what stands beside it nothing', () => {
  const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height })
  const canvas = box(0, 50, 1000, 800)
  assert.deepEqual(insetOf(canvas, []), { left: 0, right: 0, bottom: 0 })
  assert.deepEqual(insetOf(canvas, [box(12, 110, 192, 90), box(628, 62, 360, 776)]), { left: 204, right: 372, bottom: 0 })
  assert.deepEqual(insetOf(canvas, [box(400, 50, 600, 800), box(250, 780, 140, 58)]), { left: 0, right: 600, bottom: 70 })
  assert.deepEqual(insetOf(canvas, [box(0, 338, 1000, 512)]), { left: 0, right: 0, bottom: 512 })
  // The canvas ends where the drawer begins; a hidden panel has no size.
  assert.deepEqual(insetOf(canvas, [box(0, 850, 1000, 500), box(0, 0, 0, 0)]), { left: 0, right: 0, bottom: 0 })
})

test('any accent can be read as text, and text on it too', () => {
  for (const accent of ['#000000', '#123456', '#7a9b3f', '#ffffff', ...AGENT_COLORS]) {
    assert.ok(contrast(readableAccent(accent), '#262626') >= 4.5, accent)
    assert.ok(contrast(accent, inkOn(accent)) >= 4.5, accent)
  }
  assert.equal(readableAccent('#ffffff'), '#ffffff')
})

test('strengths split on commas, drop repeats and stop at the limits', () => {
  const limits = { strengths: 3, strength: 4 }
  assert.deepEqual(addStrengths(['除錯'], '除錯、寫文件，設計,測試', limits), ['除錯', '寫文件', '設計'])
  assert.deepEqual(addStrengths([], '  ', limits), [])
  assert.deepEqual(addStrengths([], '一二三四五六', limits), ['一二三四'])
})

test('a draft changes only its own resident, and the examples do not look alike', () => {
  const theme = { characters: { cow: {}, hen: {} } }
  const agent = (id) => ({ id, name: id, color: '#111111', temperament: { energy: 50, warmth: 20, rigor: 100 }, status: id === 'b' ? 'terminal' : 'idle' })
  const [a, b] = residentsOf([agent('a'), agent('b')], { a: { farm: 'hen' }, b: { farm: 'hen' } }, 'farm', theme, { ...agent('a'), name: ' ', color: '#222222', characters: { farm: 'cow' } })
  assert.deepEqual([a.name, a.color, a.character, a.mood, a.energy], ['a', '#222222', 'cow', 'idle', 0.5])
  assert.deepEqual([b.color, b.character, b.rigor, b.mood], ['#111111', 'hen', 1, 'working'])
  assert.equal(new Set(EXAMPLES.map((e) => e.color)).size, EXAMPLES.length)
  assert.equal(freeColor(EXAMPLES.slice(1)), EXAMPLES[0].color)
})

test('the suggested roles fill whole pages, go round at both ends and are within what the server accepts', () => {
  assert.equal(EXAMPLES.length % EXAMPLES_SHOWN, 0)
  const pages = EXAMPLES.length / EXAMPLES_SHOWN
  assert.equal(turnPage(pages - 1, 1, EXAMPLES.length), 0)
  assert.equal(turnPage(0, -1, EXAMPLES.length), pages - 1)
  assert.equal(new Set(EXAMPLES.map((e) => e.name)).size, EXAMPLES.length)
  assert.deepEqual(EXAMPLES.filter((e) => e.role).map((e) => e.name), ['產品負責人'])
  for (const e of EXAMPLES) {
    assert.ok(e.name.length <= LIMITS.name && e.instructions.length <= LIMITS.instructions && e.strengths.length <= LIMITS.strengths, e.name)
    assert.ok(e.strengths.every((word) => word.length <= LIMITS.strength), e.name)
  }
})

test('an @ before the caret asks for a name, unless it is an email\'s', () => {
  const at = (text, caret = text.length) => mentionAt(text, caret)
  assert.deepEqual(at('@'), { start: 0, query: '' })
  assert.deepEqual(at('hi @al'), { start: 3, query: 'al' })
  assert.deepEqual(at('請問@小'), { start: 2, query: '小' })
  assert.deepEqual(at('好，＠小'), { start: 2, query: '小' })
  assert.deepEqual(at('@Alex Wa'), { start: 0, query: 'Alex Wa' })
  assert.deepEqual(at('@al 之後', 2), { start: 0, query: 'a' })
  assert.equal(at('me@example'), null)
  assert.equal(at('@ '), null)
  assert.equal(at('@al\n'), null)
  assert.equal(at('沒有'), null)
  assert.equal(at('@al', 0), null)
})

test('the list keeps the names holding what was typed, and picking writes the whole one', () => {
  const members = [{ name: 'Alex' }, { name: 'Alex Wang' }, { name: '小明' }]
  assert.deepEqual(membersMatching(members, ''), members)
  assert.deepEqual(membersMatching(members, 'WANG'), [members[1]])
  assert.deepEqual(membersMatching(members, 'zz'), [])
  const longerFirst = [{ name: 'Alex Wang' }, { name: 'Alex' }]
  assert.deepEqual(membersMatching(longerFirst, 'al'), longerFirst)
  assert.deepEqual(membersMatching(longerFirst, 'ALEX'), [longerFirst[1], longerFirst[0]])
  assert.deepEqual(membersMatching(longerFirst, 'alex '), [longerFirst[1], longerFirst[0]])
  assert.deepEqual(membersMatching(members, 'Alex Wang '), [])
  assert.deepEqual(insertMention('請＠al幫忙', { start: 1, query: 'al' }, 'Alex'), { text: '請@Alex 幫忙', caret: 7 })
})

test('the scene follows who answers, and moves only when someone else does', () => {
  const agent = (id, status = 'working', threadId = 'r') => ({ id, status, threadId })
  const who = (agents, last = null, round = 1, speaking = []) => speakerOf({ id: 'r', talk: { round, rounds: 3 } }, agents, new Set(speaking), last)
  assert.equal(who([agent('a', 'idle'), agent('b')]), 'b')
  assert.equal(who([agent('a'), agent('b')], 'b'), 'b', 'two at once: it stays')
  assert.equal(who([agent('a', 'idle'), agent('b', 'idle')], 'b'), 'b', 'the last one stays in view')
  assert.equal(who([agent('a', 'working', 'other'), agent('b', 'waiting')]), null)
  assert.equal(who([agent('a'), agent('b', 'idle')], 'b', 2), 'b', 'it may only be about to pass')
  assert.equal(who([agent('a'), agent('b', 'idle')], 'b', 2, ['a']), 'a')
  assert.equal(who([agent('a', 'idle')], 'gone'), null)
  assert.deepEqual(['', '（', '略', '略過', '「略過」', '可以', '略為調整就好'].map(answers), [false, false, false, false, false, true, true])
})
