import test from 'node:test'
import assert from 'node:assert/strict'
import { FARM_THEME } from '../packages/core/src/habitat-farm.ts'
import { characterFor } from '../packages/core/src/habitat.ts'
import { checkTheme } from '../packages/core/src/habitat-theme.ts'
import { measureBody } from '../renderer/lib/habitat/residents/body.ts'
import { reachPaw } from '../renderer/lib/habitat/residents/legs.ts'
import { addPose, CH, jointOffset, POSE_NAMES, POSE_SIZE, share } from '../renderer/lib/habitat/residents/poses.ts'
import { OFFICE_THEME } from '../packages/core/src/habitat-office.ts'
import { WASHITSU_THEME } from '../packages/core/src/habitat-washitsu.ts'
import { combed } from '../renderer/lib/habitat/world/coat.ts'
import { ringCage, ringSkin } from '../renderer/lib/habitat/world/rings.ts'

const DOG = FARM_THEME.characters.shibaRings
const pivots = Object.fromEntries(Object.entries(DOG.joints).map(([name, joint]) => [name, joint.pivot]))
const skin = ringSkin(DOG.skin, pivots)

test('a body of rings is one closed surface, facing out, the same on both sides', () => {
  const cage = ringCage(DOG.skin, pivots)
  const sides = new Set()
  for (const face of cage.faces) face.forEach((a, i) => {
    const key = `${a}>${face[(i + 1) % face.length]}`
    assert.ok(!sides.has(key), `side ${key} is used twice the same way`)
    sides.add(key)
  })
  for (const key of sides) assert.ok(sides.has(key.split('>').reverse().join('>')), `side ${key} has nothing beside it`)
  // Squares only, which is what lets the rings run through; and no ring pulled into a zigzag by what closes it.
  assert.ok(cage.faces.every((f) => f.length === 4))
  assert.equal(new Set(cage.faces.flat()).size, cage.at.length, 'every point is part of it')

  const at = (i) => [...skin.position.slice(i * 3, i * 3 + 3)]
  for (const index of skin.levels) {
    let volume = 0
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [at(index[i]), at(index[i + 1]), at(index[i + 2])]
      volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
    }
    assert.ok(volume > 0.07 && volume < 0.14, `${volume} m3`)
  }
  const points = Array.from({ length: skin.thin.length }, (_, i) => at(i))
  for (const [x, y, z] of points) assert.ok(points.some((q) => Math.abs(q[0] + x) < 1e-4 && Math.abs(q[1] - y) < 1e-4 && Math.abs(q[2] - z) < 1e-4), `${[x, y, z]} has no mirror image`)
  assert.ok(Math.min(...skin.position.filter((_, i) => i % 3 === 1)) > -0.005, 'it does not stand in the ground')
})

test('the surface hardly folds over itself, limbs and creases included', () => {
  const at = (i) => [0, 1, 2].map((k) => skin.position[i * 3 + k]), index = skin.levels[0]
  let folded = 0
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [at(index[i]), at(index[i + 1]), at(index[i + 2])], u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k])
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    if (n.reduce((s, v, k) => s + v * skin.normal[index[i] * 3 + k], 0) < 0) folded++
  }
  // A few tiny ones stay out of sight: in the armpits, inside the thighs and where the jaw leaves the head.
  assert.ok(folded * 3 < index.length / 2000, `${folded} folded triangles`)
})

test('a stroke of the theme presses the surface where it is, and a crease lies less open', () => {
  const plain = ringSkin({ ...DOG.skin, sculpt: undefined }, pivots)
  const pressed = ringSkin({ ...DOG.skin, sculpt: [{ at: [0.16, 0.44, 0.1], to: [0.16, 0.44, 0], reach: 0.05, push: -0.02, mirror: true }] }, pivots)
  let inside = 0, darker = 0
  for (let i = 0; i < plain.thin.length; i++) {
    const p = [0, 1, 2].map((k) => plain.position[i * 3 + k]), q = [0, 1, 2].map((k) => pressed.position[i * 3 + k])
    const moved = Math.hypot(...p.map((v, k) => v - q[k])), far = Math.hypot(Math.abs(p[0]) - 0.16, p[1] - 0.44, p[2] - Math.min(0.1, Math.max(0, p[2])))
    if (far > 0.0501) assert.ok(moved < 1e-6, 'nothing moves beyond its reach')
    else { inside++; assert.ok(moved <= 0.0201); if (moved > 0.015 && pressed.open[i] < plain.open[i] - 0.1) darker++ }
  }
  assert.ok(inside > 50 && darker > 10, `${inside} points, ${darker} darker`)
  for (const index of skin.levels) for (const i of index) assert.ok(i < skin.thin.length)
  assert.ok(skin.levels[0].length === 4 * skin.levels[1].length)
})

test('every point is moved by joints near it, in full', () => {
  const n = skin.joints.length
  for (let i = 0; i < skin.thin.length; i++) {
    const own = [...skin.weights.slice(i * n, i * n + n)]
    assert.ok(Math.abs(own.reduce((a, b) => a + b, 0) - 1) < 1e-5)
    assert.ok([...own].sort((a, b) => b - a).slice(0, 4).reduce((a, b) => a + b, 0) > 0.95, 'four joints are enough')
    const x = skin.position[i * 3]
    own.forEach((w, j) => { if (w > 0.5 && /^(leg|shin|foot|paw).*[LR]$/.test(skin.joints[j])) assert.equal(x > 0, skin.joints[j].endsWith('L')) })
  }
})

test('a leg with a heel puts its paw where it is told, whatever the lean', () => {
  const body = measureBody(DOG)
  assert.ok(body.supple)
  const turn = ([y, z], a) => [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)]
  for (const { chain, x } of body.legs) {
    const rest = [chain.sole - chain.hip[1], chain.thigh[1] + chain.shin[1] + chain.foot[1]]
    const still = reachPaw(chain, 0, rest[0], rest[1], 0, 0, {})
    for (const k of ['hip', 'knee', 'heel', 'paw', 'stretch']) assert.ok(Math.abs(still[k]) < 0.03, `${chain.joints[0]} rests as it was made: ${k} ${still[k]}`)
    for (const [dy, dz, tilt] of [[0.06, 0.05, 0.3], [0.1, -0.08, 0.5], [0.12, 0.1, -0.4]]) {
      const p = reachPaw(chain, 0, rest[0] + dy, rest[1] + dz, tilt, 0, {})
      const thigh = turn(chain.thigh, p.hip), shin = turn(chain.shin, p.hip + p.knee), foot = turn(chain.foot, p.hip + p.knee + p.heel)
      if (Math.abs(p.stretch) > 1e-6) continue
      assert.ok(Math.hypot(thigh[0] + shin[0] + foot[0] - rest[0] - dy, thigh[1] + shin[1] + foot[1] - rest[1] - dz) < 1e-6)
      const flat = p.hip + p.knee + p.heel + p.paw
      assert.ok(Math.abs(Math.sin(flat / 2)) < 1e-6, 'the paw lies flat')
    }
    assert.ok(Math.abs(x) > 0.05)
  }
})

test('the bending dog keeps every pose within bounds, and its neck takes part of each turn of the head', () => {
  const body = measureBody(DOG)
  for (const name of POSE_NAMES) for (const pace of [0, 1, 2]) for (let t = 0; t < 12; t += 0.37) {
    const out = new Float32Array(POSE_SIZE)
    addPose(out, name, 1, { body, t, since: t, energy: 0.7, warmth: 0.5, motion: 1, phase: (t * 0.7) % 1, pace, seat: null })
    const head = out[jointOffset('head')]
    share(out, body)
    assert.ok(Math.abs(out[jointOffset('head')] + out[jointOffset('neck')] - head) < 1e-5)
    for (const v of out) assert.ok(Number.isFinite(v) && Math.abs(v) < 2, `${name}: ${v}`)
  }
  const sleeping = new Float32Array(POSE_SIZE)
  addPose(sleeping, 'sleep', 1, { body, t: 1, since: 1, energy: 0.5, warmth: 0.5, motion: 1, phase: 0, pace: 0, seat: null })
  assert.equal(sleeping[CH.plant], 1)
})

test('a character on trial is only given to who picks it', () => {
  const ids = Array.from({ length: 200 }, (_, i) => `agent${i}`)
  assert.ok(ids.every((id) => characterFor(id, undefined, FARM_THEME) !== 'shibaRings'))
  assert.equal(characterFor('agent1', 'shibaRings', FARM_THEME), 'shibaRings')
})

test('a body of rings that cannot be built is refused with the place', () => {
  const refused = (change) => { const theme = JSON.parse(JSON.stringify(FARM_THEME)); change(theme.characters.shibaRings.skin.limbs); return checkTheme(theme).problems.map((p) => p.path.replace('characters.shibaRings.skin.limbs', '')) }
  assert.deepEqual(refused(() => {}), [])
  assert.deepEqual(refused((l) => { l[2].from = 5 }), ['[2].from'])
  assert.deepEqual(refused((l) => { l[5].from = 3 }), ['[5].from'])
  assert.deepEqual(refused((l) => { delete l[3].open }), ['[3].open'])
  assert.deepEqual(refused((l) => { l[0].joints[1] = 'nowhere' }), ['[0].joints[1]'])
  assert.deepEqual(refused((l) => { l[0].rings[2].at = l[0].rings[1].at }), ['[0].rings[2].at'])
})

test('a coat and eyes are refused for what they name or say wrongly', () => {
  const refused = (change) => { const theme = JSON.parse(JSON.stringify(FARM_THEME)); change(theme.characters.shibaRings); return checkTheme(theme).problems.map((p) => p.path.replace('characters.shibaRings.', '')) }
  assert.deepEqual(refused((c) => { c.skin.coat.marks[1].material = 'nothing' }), ['skin.coat.marks[1].material'])
  assert.deepEqual(refused((c) => { c.skin.coat.comb[0].reach = 'far' }), ['skin.coat.comb[0].reach'])
  assert.deepEqual(refused((c) => { c.eyes[0].iris = 'nothing' }), ['eyes[0].iris'])
  assert.deepEqual(refused((c) => { c.eyes[0].lid = 'nothing' }), ['eyes[0].lid'])
})

test('every built-in character has a body of rings beside it, built alike', () => {
  for (const theme of [FARM_THEME, WASHITSU_THEME, OFFICE_THEME]) {
    assert.deepEqual(checkTheme(theme).problems, [])
    const names = Object.keys(theme.characters), old = names.filter((name) => !theme.characters[name].trial)
    assert.deepEqual(names.filter((name) => theme.characters[name].trial).sort(), old.map((name) => `${name}Rings`).sort())
    for (const name of old) {
      const was = theme.characters[name], is = theme.characters[`${name}Rings`]
      assert.ok(is.label.startsWith(was.label) && is.height === was.height && is.speed === was.speed && is.gait === was.gait, name)
      // The animals of one generator are the same body in other colours; one of each build is enough.
      if (['mameshiba', 'greyCat', 'blackCat', 'designer', 'analyst', 'support', 'manager'].includes(name)) continue
      const at = Object.fromEntries(Object.entries(is.joints).map(([joint, { pivot }]) => [joint, pivot]))
      const cage = ringCage(is.skin, at)
      assert.ok(cage.faces.every((f) => f.length === 4), `${name} is squares only`)
      const body = ringSkin(is.skin, at), index = body.levels[0], p = (i, k) => body.position[i * 3 + k]
      let volume = 0, folded = 0, low = Infinity
      for (let i = 0; i < index.length; i += 3) {
        const [a, b, c] = [index[i], index[i + 1], index[i + 2]], u = [0, 1, 2].map((k) => p(b, k) - p(a, k)), w = [0, 1, 2].map((k) => p(c, k) - p(a, k))
        const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
        volume += n.reduce((sum, v, k) => sum + v * p(a, k), 0) / 6
        if (n.reduce((sum, v, k) => sum + v * body.normal[a * 3 + k], 0) < 0) folded++
      }
      for (let i = 1; i < body.position.length; i += 3) low = Math.min(low, body.position[i])
      assert.ok(volume > 0.01, `${name} faces out`)
      assert.ok(folded * 3 < index.length / 600, `${name}: ${folded} folded triangles`)
      assert.ok(low > -0.005 && low < 0.03, `${name} stands on the ground: ${low}`)
      // Poses made for the old body have to fit the new one.
      const a = measureBody(was), b = measureBody(is)
      assert.equal(b.supple, was.gait === 'quadruped')
      assert.ok(Math.abs(a.hip - b.hip) < 0.09 && Math.abs(a.radius - b.radius) < 0.06 && Math.abs(a.length - b.length) < 0.06, name)
    }
  }
})

test('a body with a coat is laid out flat without two places sharing a spot', () => {
  const { skin, joints } = FARM_THEME.characters.shibaRings, at = Object.fromEntries(Object.entries(joints).map(([joint, { pivot }]) => [joint, pivot]))
  const body = ringSkin(skin, at), { uv, of, levels } = body.chart
  assert.equal(uv.length, of.length * 2)
  assert.ok(uv.every((v) => v > 0 && v < 1))
  levels.forEach((index, l) => assert.deepEqual(index.map((i) => of[i]), body.levels[l], 'the same triangles, by other names'))
  // Cells whose middle a triangle covers, counted twice, would be painted over by another part of the dog.
  const N = 512, taken = new Uint8Array(N * N), index = levels[0]
  let twice = 0, used = 0
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [uv[index[i + k] * 2] * N, uv[index[i + k] * 2 + 1] * N])
    const side = (p, q, x, y) => (q[0] - p[0]) * (y - p[1]) - (q[1] - p[1]) * (x - p[0])
    const [x0, x1, y0, y1] = [Math.min(a[0], b[0], c[0]), Math.max(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.max(a[1], b[1], c[1])].map(Math.floor)
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const s = [side(a, b, x + 0.5, y + 0.5), side(b, c, x + 0.5, y + 0.5), side(c, a, x + 0.5, y + 0.5)]
      if (!(s.every((v) => v > 1e-6) || s.every((v) => v < -1e-6))) continue
      used++
      if (taken[y * N + x]++) twice++
    }
  }
  assert.ok(twice === 0, `${twice} spots belong to two places`)
  assert.ok(used / (N * N) > 0.5, `only ${Math.round(used / N / N * 100)}% of the picture is used`)
  // Others keep their colours on their points.
  const cat = FARM_THEME.characters.catRings
  assert.equal(ringSkin(cat.skin, Object.fromEntries(Object.entries(cat.joints).map(([joint, { pivot }]) => [joint, pivot]))).chart, undefined)
})

test('hair lies along the skin the way it is combed', () => {
  const coat = { comb: [{ at: [0, 0, 0], to: [0, 0, 1], reach: 0.2, length: 2, lay: 1 }, { at: [3, 0, 0], to: [3, 1, 0], reach: 0.2, mirror: true }] }
  const { lie, length } = combed(coat, [0, 0, 0.5, 3, 0.5, 0, -3, 0.5, 0, 0, 0, 0.5], [0, 1, 0, 1, 0, 0, -1, 0, 0, 0, 0, 1])
  assert.ok(lie[2] > 0.95 && Math.abs(lie[1]) < 1e-6, 'along the stroke, flat')
  assert.ok(Math.abs(length[0] - 2) < 0.05)
  assert.ok(lie[4] > 0.4 && lie[7] > 0.4, 'on both sides')
  assert.ok(Math.hypot(lie[9], lie[10], lie[11]) < 0.1, 'combed straight out it stands up')
})
