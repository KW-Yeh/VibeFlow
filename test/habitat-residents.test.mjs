import test from 'node:test'
import assert from 'node:assert/strict'
import { createPacer } from '../renderer/lib/habitat/pacer.ts'
import { measureBody } from '../renderer/lib/habitat/residents/body.ts'
import { createSteps, reachLeg, stepLegs } from '../renderer/lib/habitat/residents/legs.ts'
import { chooseUrge, createFlock, groundOf } from '../renderer/lib/habitat/residents/mind.ts'
import { createNav, findPath, isFree, lineClear, pushOut } from '../renderer/lib/habitat/residents/nav.ts'
import { addPose, CH, jointOffset, POSE_NAMES, POSE_SIZE } from '../renderer/lib/habitat/residents/poses.ts'

const box = (size, at, joint) => ({ shape: 'box', size, at, material: 'm', ...(joint ? { joint } : {}) })
const pivots = (map) => Object.fromEntries(Object.entries(map).map(([k, [pivot, parent]]) => [k, { pivot, ...(parent ? { parent } : {}) }]))
const DOG = {
  label: 'dog', gait: 'quadruped', height: 0.6, parts: [box([0.25, 0.25, 0.6], [0, 0.36, 0]), box([0.2, 0.2, 0.3], [0, 0.5, 0.4], 'head')],
  joints: pivots({ head: [[0, 0.45, 0.25]], legFL: [[0.09, 0.3, 0.2]], legFR: [[-0.09, 0.3, 0.2]], legBL: [[0.09, 0.3, -0.2]], legBR: [[-0.09, 0.3, -0.2]] }),
}
const HUMAN = {
  label: 'human', gait: 'biped', height: 1.7, parts: [box([0.4, 0.6, 0.25], [0, 1.1, 0])],
  joints: pivots({ head: [[0, 1.4, 0]], legL: [[0.1, 0.85, 0]], shinL: [[0.1, 0.45, 0], 'legL'], legR: [[-0.1, 0.85, 0]], shinR: [[-0.1, 0.45, 0], 'legR'] }),
}
const HEN = { label: 'hen', gait: 'bird', height: 0.45, parts: [box([0.2, 0.2, 0.3], [0, 0.27, 0])], joints: pivots({ legL: [[0.05, 0.16, 0]], legR: [[-0.05, 0.16, 0]] }) }
const DRONE = { label: 'drone', gait: 'hover', height: 0.8, parts: [box([0.4, 0.4, 0.4], [0, 0.4, 0])], joints: {} }

const theme = {
  ground: { size: [40, 40] },
  stations: [
    { at: [-4, 0, -4], turn: 90, pose: 'type', seat: 0.45, activity: 'a' },
    { at: [4, 0.2, -4], pose: 'graze' },
  ],
  roam: [[0, 2, 12, 8]],
  rests: [{ at: [6, 0, 5], turn: 45 }],
  mirrors: [{ shape: 'ellipse', at: [0, 0, 0], size: [5, 3], kind: 'water' }, { shape: 'rect', at: [0, 0, 5], size: [6, 6], kind: 'floor' }],
}
// The desk stands on the first station, as a station's props do.
const obstacles = [{ x: -4, z: -4, radius: 0.8 }, { x: 3, z: 2, radius: 1 }]
const who = (id, mood, traits = {}) => ({ id, mood, energy: 0.6, warmth: 0.5, rigor: 0.4, ...traits })
const CAMERA = { x: 0, z: 14 }
const makeFlock = (people, character = DOG) => {
  const ground = groundOf(theme, obstacles)
  const flock = createFlock()
  flock.setGround(ground, false)
  const body = measureBody(character)
  const set = (list) => flock.set(list, () => body)
  set(people)
  const run = (seconds, each) => { for (let i = 0; i < seconds * 30; i++) { flock.step(1 / 30, CAMERA); each?.() } }
  return { flock, ground, set, run, one: (id) => flock.walkers.find((w) => w.id === id) }
}

test('a path goes round circles and water and ends at the goal', () => {
  const nav = createNav({
    minX: -10, minZ: -10, maxX: 10, maxZ: 10,
    circles: [{ x: 0, z: 0, radius: 2 }, { x: 0, z: 3.5, radius: 1.8 }],
    waters: [{ shape: 'rect', x: 0, z: -5, hx: 2, hz: 3 }, { shape: 'ellipse', x: 6, z: 0, hx: 1, hz: 2 }],
  })
  const from = { x: -5, z: 0 }, goal = { x: 9, z: 0 }
  const path = findPath(nav, from, goal, 0.3)
  assert.ok(path.length > 1)
  assert.deepEqual(path.at(-1), goal)
  let at = from
  for (const p of path) { assert.ok(lineClear(nav, at, p, 0.29), JSON.stringify(path)); at = p }
  assert.deepEqual(findPath(nav, from, { x: -5, z: 4 }, 0.3), [{ x: -5, z: 4 }])
})

test('no way in gives null; a point inside something comes out at its edge', () => {
  const ring = Array.from({ length: 24 }, (_, i) => ({ x: 4 * Math.cos((i * Math.PI) / 12), z: 4 * Math.sin((i * Math.PI) / 12), radius: 0.7 }))
  const nav = createNav({ minX: -9, minZ: -9, maxX: 9, maxZ: 9, circles: ring, waters: [{ shape: 'rect', x: 7, z: 7, hx: 1, hz: 1 }] })
  assert.equal(findPath(nav, { x: 0, z: 0 }, { x: 8, z: 0 }, 0.2), null)
  const p = { x: 6.5, z: 7 }
  pushOut(nav, p, 0.3)
  assert.ok(isFree(nav, p.x, p.z, 0.29))
  const far = { x: 50, z: 0 }
  pushOut(nav, far, 0.3)
  assert.ok(far.x <= 9)
})

test('a foot on the ground never slides, whatever the speed and the turn', () => {
  for (const character of [DOG, HUMAN, HEN]) {
    const body = measureBody(character)
    const steps = createSteps(body)
    let x = 0, z = 0, heading = 0, landings = 0
    const world = (i) => {
      const lx = body.legs[i].x + steps.feet[i].x, lz = body.legs[i].z + steps.feet[i].z
      return [x + lx * Math.cos(heading) + lz * Math.sin(heading), z - lx * Math.sin(heading) + lz * Math.cos(heading)]
    }
    const held = body.legs.map(() => null)
    for (let f = 0; f < 600; f++) {
      const t = f / 30
      const speed = f < 450 ? body.speed * (0.6 + 0.5 * Math.sin(t)) : 0
      const turn = f < 450 ? 0.03 * Math.sin(t * 0.7) : 0
      // The body moves in the axes of its new heading, as the engine measures it.
      heading += turn
      const dz = speed / 30
      x += Math.sin(heading) * dz
      z += Math.cos(heading) * dz
          stepLegs(steps, body, 0, dz, turn, 1 / 30)
      steps.feet.forEach((foot, i) => {
        const now = world(i)
        if (foot.down && held[i]) assert.ok(Math.hypot(now[0] - held[i][0], now[1] - held[i][1]) < 0.0015, `${character.label} slid at ${f}`)
        if (foot.down && !held[i]) landings++
        held[i] = foot.down ? now : null
        assert.ok(foot.lift >= 0 && Math.hypot(foot.x, foot.z) < body.hip * 1.3)
      })
      assert.ok(steps.feet.some((foot) => foot.down) || steps.trot > 0.5)
    }
    assert.ok(landings > 12, `${character.label} takes steps`)
    // Stopped: every foot has stepped back under its hip.
    for (const foot of steps.feet) assert.ok(foot.down && Math.hypot(foot.x, foot.z) < body.hip * 0.05)
  }
})

test('a leg with a knee reaches the point it is given', () => {
  const leg = measureBody(HUMAN).legs[0]
  for (const [y, z, back] of [[-0.8, 0.1, false], [-0.6, -0.3, false], [-0.45, 0.4, true]]) {
    const { hipX, knee, stretch } = reachLeg(leg, 0, y, z, back, {})
    const kneeAt = [-Math.cos(hipX) * leg.upper, -Math.sin(hipX) * leg.upper]
    const foot = [kneeAt[0] - Math.cos(hipX + knee) * leg.lower, kneeAt[1] - Math.sin(hipX + knee) * leg.lower]
    assert.ok(Math.abs(stretch) < 1e-6)
    assert.ok(Math.hypot(foot[0] - y, foot[1] - z) < 1e-6)
    assert.equal(knee > 0, !back)
  }
})

test('each mood ends where and how it should', () => {
  const set = (moods) => ['a', 'b', 'c'].map((id, i) => who(id, moods[i]))
  const f = makeFlock(set(['idle', 'idle', 'idle']))
  f.run(3)
  f.set(set(['working', 'asleep', 'waiting']))
  const before = { x: f.one('a').x, z: f.one('a').z }
  f.run(1 / 30)
  assert.ok(Math.hypot(f.one('a').x - before.x, f.one('a').z - before.z) < 0.1, 'a new mood does not move it at once')
  f.run(40)
  const [a, b, c] = ['a', 'b', 'c'].map(f.one)
  assert.equal(a.act, 'type')
  assert.equal(a.seat, 0.45)
  assert.ok(Math.hypot(a.x + 4, a.z + 4) < 0.15)
  assert.ok(Math.abs(a.heading - Math.PI / 2) < 0.1)
  assert.equal(b.act, 'sleep')
  assert.ok(Math.hypot(b.x - 6, b.z - 5) < 0.15)
  assert.equal(c.act, 'ask')
  assert.equal(c.lookAt, 'camera')
  assert.ok(Math.abs(Math.atan2(CAMERA.x - c.x, CAMERA.z - c.z) - c.heading) < 0.5)
  // The one asleep in the only rest leaves the next to sleep at its station.
  f.set(set(['asleep', 'asleep', 'waiting']))
  f.run(20)
  assert.equal(f.one('a').act, 'slump')
})

test('idle ones wander in their own ground, clear of obstacles, water and each other', () => {
  const people = Array.from({ length: 7 }, (_, i) => who(`r${i}`, 'idle', { energy: i / 6, warmth: 1 - i / 6 }))
  const { flock, ground, run } = makeFlock(people)
  const acts = new Set()
  let overlap = 0, frames = 0
  const start = flock.walkers.map((w) => [w.x, w.z])
  const seen = new Set()
  run(150, () => {
    frames++
    for (const w of flock.walkers) {
      acts.add(w.act)
      if (Math.hypot(w.x - start[0][0], w.z - start[0][1]) > 2) seen.add(w.id)
      assert.ok(w.ghost > 0 || isFree(ground.nav, w.x, w.z, 0.1), `${w.id} at ${w.x}, ${w.z}`)
    }
    for (let i = 0; i < 7; i++) for (let j = i + 1; j < 7; j++) {
      const a = flock.walkers[i], b = flock.walkers[j]
      if (Math.hypot(a.x - b.x, a.z - b.z) < (a.body.radius + b.body.radius) * 0.7) overlap++
    }
  })
  assert.ok(overlap / frames < 0.02, `overlapping ${overlap} of ${frames}`)
  assert.ok(seen.size >= 5)
  for (const act of ['stand', 'look', 'chat']) assert.ok(acts.has(act), act)
})

test('traits decide what an idle one feels like', () => {
  const count = (traits, urge) => {
    let n = 0
    for (let i = 0; i < 1000; i++) if (chooseUrge({ energy: 0.5, warmth: 0.5, rigor: 0.5, ...traits }, true, () => (i + 0.5) / 1000) === urge) n++
    return n
  }
  assert.ok(count({ rigor: 1 }, 'station') > 2 * count({ rigor: 0.3 }, 'station'))
  assert.ok(count({ warmth: 1 }, 'visit') > 2 * count({ warmth: 0.3 }, 'visit'))
  assert.ok(count({ energy: 1 }, 'stroll') > count({ energy: 0 }, 'stroll'))
  assert.equal(chooseUrge({ energy: 0, warmth: 1, rigor: 0 }, false, () => 0.999), 'stroll')
})

test('more than there are stations share them, side by side; the first keep theirs', () => {
  const people = Array.from({ length: 5 }, (_, i) => who(`r${i}`, 'working'))
  const { flock, set } = makeFlock(people)
  const at = flock.walkers.map((w) => [w.x, w.z])
  for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) assert.ok(Math.hypot(at[i][0] - at[j][0], at[i][1] - at[j][1]) > 0.3, `${i} and ${j}`)
  assert.equal(flock.walkers.filter((w) => w.act === 'busy').length, 3)
  set(people.slice(1))
  assert.deepEqual(flock.walkers.map((w) => [w.x, w.z]), at.slice(1))
})

test('reduced motion: nobody walks, moods show at once', () => {
  const { flock, set, run, one } = makeFlock([who('a', 'idle'), who('b', 'idle')])
  flock.setReducedMotion(true)
  run(1)
  const before = [one('b').x, one('b').z]
  set([who('a', 'working'), who('b', 'idle')])
  run(1 / 30)
  assert.equal(one('a').act, 'type')
  run(60)
  assert.deepEqual([one('b').x, one('b').z], before)
  assert.equal(one('b').act, 'stand')
})

test('every pose is finite and bounded for every build, and held still without motion', () => {
  const at = (body, name, t, motion) => {
    const out = new Float32Array(POSE_SIZE)
    addPose(out, name, 1, { body, t, since: t, energy: 0.7, warmth: 0.5, motion, phase: 0.3, pace: 0, seat: 0.45 })
    return out
  }
  for (const character of [DOG, HUMAN, HEN, DRONE]) for (const name of POSE_NAMES) {
    const body = measureBody(character)
    for (let t = 0; t < 12; t += 0.37) for (const v of at(body, name, t, 1)) assert.ok(Number.isFinite(v) && Math.abs(v) < 3.6, `${character.label} ${name}`)
    const a = at(body, name, 20, 0), b = at(body, name, 21, 0)
    a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.12, `${character.label} ${name} moves channel ${i}`))
  }
  const human = measureBody(HUMAN)
  assert.ok(Math.abs(at(human, 'type', 2, 0)[CH.bodyY] + human.hip - 0.45) < 0.02, 'hips at the seat')
  assert.ok(at(human, 'sleep', 2, 1)[CH.eyes] < 0.1)
  assert.ok(at(human, 'ask', 2, 1)[jointOffset('armR') + 2] < -2, 'the right arm is up, outwards')
})

test('the pixel ratio follows the load without swinging', () => {
  const pacer = createPacer(2)
  const cost = (ratio) => Math.max(16.7, 14 * ratio * ratio)
  let changes = 0
  const settled = []
  for (let i = 0; i < 20000; i++) {
    if (pacer.sample(cost(pacer.ratio))) { changes++; if (i > 10000) settled.push(pacer.ratio) }
  }
  assert.ok(pacer.ratio < 1.5 && pacer.ratio > 0.9, String(pacer.ratio))
  assert.ok(changes < 16, `${changes} changes`)
  assert.ok(settled.length <= 6)
  const slow = createPacer(1)
  for (let i = 0; i < 5000; i++) slow.sample(90)
  assert.equal(slow.ratio, 0.6)
  for (let i = 0; i < 20000; i++) slow.sample(10)
  assert.equal(slow.ratio, 1)
  const paused = createPacer(1)
  for (let i = 0; i < 100; i++) paused.sample(5000)
  assert.equal(paused.ratio, 1)
})
