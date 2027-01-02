import test from 'node:test'
import assert from 'node:assert/strict'
import { FARM_THEME } from '../packages/core/src/habitat-farm.ts'
import { OFFICE_THEME } from '../packages/core/src/habitat-office.ts'
import { checkTheme } from '../packages/core/src/habitat-theme.ts'
import { WASHITSU_THEME } from '../packages/core/src/habitat-washitsu.ts'
import { measureBody } from '../renderer/lib/habitat/residents/body.ts'
import { cutter } from '../renderer/lib/habitat/world/cut.ts'
import { refine, refined } from '../renderer/lib/habitat/world/refine.ts'
import { wholeLimbs } from '../renderer/lib/habitat/world/rings.ts'
import { STRANGERS } from './support/habitat-strangers.mjs'

const make = (theme, character) => refine(character, (name) => theme.materials[name]?.surface ?? 'plain')

/** One closed skin that faces out, with hardly a fold, whose points are all moved in full by joints the character has. */
function sound({ character, skin }, name) {
  const index = skin.levels[0], p = (i, k) => skin.position[i * 3 + k], sides = new Map()
  let volume = 0, folded = 0
  for (let i = 0; i < index.length; i += 3) {
    const t = [index[i], index[i + 1], index[i + 2]], [a, b, c] = t, u = [0, 1, 2].map((k) => p(b, k) - p(a, k)), w = [0, 1, 2].map((k) => p(c, k) - p(a, k))
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    volume += n.reduce((sum, v, k) => sum + v * p(a, k), 0) / 6
    if (n.reduce((sum, v, k) => sum + v * skin.normal[a * 3 + k], 0) < 0) folded++
    t.forEach((v, k) => { const key = `${Math.min(v, t[(k + 1) % 3])},${Math.max(v, t[(k + 1) % 3])}`; sides.set(key, (sides.get(key) ?? 0) + 1) })
  }
  assert.ok(volume > 0, `${name} faces out`)
  assert.ok(folded * 3 < index.length * 0.006, `${name}: ${folded} folded`)
  assert.ok([...sides.values()].every((n) => n === 2), `${name} is closed`)
  const n = skin.joints.length
  assert.ok(skin.joints.every((joint) => joint === 'body' || character.joints[joint]), name)
  for (let i = 0; i < skin.weights.length; i += n) assert.ok(Math.abs(skin.weights.subarray(i, i + n).reduce((a, b) => a + b, 0) - 1) < 1e-3)
  assert.ok(skin.position.every(Number.isFinite) && skin.shares.every(Number.isFinite), name)
}

// One of each build: the others are the same body in other colours.
for (const [theme, names] of [[FARM_THEME, ['shiba', 'cat', 'cow', 'sheep', 'hen', 'duck']], [WASHITSU_THEME, ['tanuki', 'rabbit']], [OFFICE_THEME, ['engineer', 'support']]]) {
  test(`built-in characters keep their look in rings: ${names.join(', ')}`, () => {
    for (const name of names) {
      const was = theme.characters[name], is = make(theme, was)
      assert.ok(is, name)
      assert.ok(is.off < 0.006, `${name} is off by ${is.off}`)
      sound(is, name)
      // Poses made for the old body have to fit the new one.
      const a = measureBody(was), b = measureBody(is.character)
      assert.equal(b.supple, was.gait === 'quadruped')
      assert.ok(Math.abs(a.hip - b.hip) < 0.09 && Math.abs(a.radius - b.radius) < 0.08 && Math.abs(a.length - b.length) < 0.06, name)
      assert.ok(is.character.eyes.every((eye) => eye.lid), `${name} has lids`)
      assert.deepEqual(was, theme.characters[name])
    }
  })
}

test('characters nobody prepared for come out as well, and what cannot is left as it was', () => {
  const theme = { ...FARM_THEME, characters: STRANGERS }
  assert.deepEqual(checkTheme(theme).problems, [])
  for (const name of ['panda', 'giraffe', 'penguin', 'bear']) {
    const is = make(theme, STRANGERS[name])
    assert.ok(is && is.off < 0.006, name)
    sound(is, name)
  }
  for (const name of ['snake', 'headless', 'scattered']) assert.equal(refined(theme, STRANGERS[name]), null, name)
})

test('what stays a part goes with the joint that carries it now', () => {
  const panda = make(FARM_THEME, STRANGERS.panda).character, cow = make(FARM_THEME, FARM_THEME.characters.cow).character
  // Written without a parent: torn off when the head moves.
  assert.equal(panda.joints.earL.parent, 'head')
  assert.equal(panda.parts.find((p) => p.shape === 'torus').joint, 'neck')
  assert.deepEqual(cow.parts.filter((p) => p.material === 'hoof').map((p) => p.joint).sort(), ['pawBL', 'pawBR', 'pawFL', 'pawFR'])
})

test('only a character that asks for rings gets them, and one body is made once', () => {
  const asks = FARM_THEME.characters.duck, plain = { ...asks, rings: undefined }
  assert.equal(refined(FARM_THEME, plain), null)
  const first = refined(FARM_THEME, asks)
  assert.ok(first)
  assert.equal(refined(FARM_THEME, structuredClone(asks)), first)
})

test('a hand keeps its thumb, which grows from the hand on its own side', () => {
  const { skin } = make(OFFICE_THEME, OFFICE_THEME.characters.support).character, arm = skin.limbs.findIndex((l) => l.joints[0] === 'armL'), thumb = skin.limbs.findIndex((l) => l.from === arm)
  assert.ok(thumb > arm && skin.limbs[thumb].joints[0] === 'foreL')
  const all = wholeLimbs(skin), [left, right] = all.filter(({ limb }) => limb.joints.length === 1 && limb.joints[0].startsWith('fore'))
  assert.equal(all[left.from].limb.joints[0], 'armL')
  assert.equal(all[right.from].limb.joints[0], 'armR')
})

test('cloth ends in a clean line: triangles are cut where one stuff meets another', () => {
  // A square of four points; the first two are mostly of one stuff, the last two mostly of the other.
  const at = [[0, 0], [1, 0], [1, 1], [0, 1]], of = [[0.9, 0.1], [0.9, 0.1], [0.1, 0.9], [0.1, 0.9]], side = [0, 0, 1, 1], made = []
  const cut = cutter((v) => of[v], 2, (a, b, t, from) => { made.push([a, b]); side.push(side[from]); return at.push([0, 1].map((k) => at[a][k] * (1 - t) + at[b][k] * t)) - 1 })
  const index = cut([0, 1, 2, 0, 2, 3])
  let area = 0
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = index.slice(i, i + 3)
    assert.ok(side[a] === side[b] && side[b] === side[c], 'no triangle is of two stuffs')
    const two = (at[b][0] - at[a][0]) * (at[c][1] - at[a][1]) - (at[b][1] - at[a][1]) * (at[c][0] - at[a][0])
    assert.ok(two > 0, 'none is turned over')
    area += two / 2
  }
  assert.ok(Math.abs(area - 1) < 1e-9, 'nothing is lost')
  assert.ok(at.slice(4).every((p) => Math.abs(p[1] - 0.5) < 1e-9), 'along the middle')
  assert.equal(made.length, 6, 'one point for each side of the line on each of three edges')
  assert.deepEqual(cut([0, 1, 1]), [0, 1, 1])
  // Where three stuffs meet.
  const three = cutter((v) => [0, 1, 2].map((g) => (g === v ? 0.8 : 0.1)), 3, (a, b, t, from) => 10 + from)([0, 1, 2])
  for (let i = 0; i < three.length; i += 3) assert.equal(new Set(three.slice(i, i + 3).map((v) => v % 10)).size, 1)
})

test('pointed ears stay as high as they were', () => {
  for (const [theme, name] of [[FARM_THEME, 'pig'], [WASHITSU_THEME, 'calico'], [WASHITSU_THEME, 'mameshiba']]) {
    const was = theme.characters[name], { skin } = make(theme, was), cone = was.parts.find((p) => p.joint === 'earL')
    const ear = skin.joints.indexOf('earL'), wide = skin.joints.length
    let top = 0
    for (let i = 0; i < skin.position.length / 3; i++) if (skin.weights[i * wide + ear] > 0.3) top = Math.max(top, skin.position[i * 3 + 1])
    const tip = cone.at[1] + (cone.size[1] / 2) * Math.cos(Math.hypot(...(cone.turn ?? [0, 0, 0])) * Math.PI / 180)
    assert.ok(top > tip - 0.02, `${name}: ${top} of ${tip}`)
  }
})
