import test from 'node:test'
import assert from 'node:assert/strict'
import { FARM_THEME } from '../packages/core/src/habitat-farm.ts'
import { OFFICE_THEME } from '../packages/core/src/habitat-office.ts'
import { checkTheme } from '../packages/core/src/habitat-theme.ts'
import { WASHITSU_THEME } from '../packages/core/src/habitat-washitsu.ts'
import { measureBody } from '../renderer/lib/habitat/residents/body.ts'
import { refine, refined } from '../renderer/lib/habitat/world/refine.ts'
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
  const plain = FARM_THEME.characters.duck, asks = { ...plain, rings: true }
  assert.equal(refined(FARM_THEME, plain), null)
  const first = refined(FARM_THEME, asks)
  assert.ok(first)
  assert.equal(refined(FARM_THEME, structuredClone(asks)), first)
})
