import { JOINTS } from '../../../../packages/core/src/habitat-theme'

import type { Body } from './body'

/*
 * What a body does, as numbers. Every pose writes turns for all joints a body
 * could have plus a few whole-body channels; the blend of the active poses goes
 * to the joints that exist. Pure, so a pose is tested without drawing it.
 *
 * Turns are radians about x, y, z. For a limb hanging down, -x swings it
 * forward and `side * z` lifts it outwards; for a head, +x looks down.
 */

export const POSE_NAMES = [
  'stand', 'type', 'graze', 'perch', 'sit', 'busy', 'ask', 'sleep', 'slump',
  'look', 'sniff', 'stretch', 'shake', 'chat', 'greet',
] as const
export type PoseName = (typeof POSE_NAMES)[number]

const JOINT_AT = Object.fromEntries(JOINTS.map((name, i) => [name, i * 3])) as Record<(typeof JOINTS)[number], number>
const EXTRA = JOINTS.length * 3

/** Channels after the joints' turns. */
export const CH = {
  /** The body, from where it rests. */
  bodyX: EXTRA, bodyY: EXTRA + 1, bodyZ: EXTRA + 2,
  /** The whole character, off the ground. */
  lift: EXTRA + 3,
  /** The point the body turns about. */
  pivotY: EXTRA + 4, pivotZ: EXTRA + 5,
  /** 1: feet stay on the ground wherever the body goes; 0: legs turn as the pose says. */
  plant: EXTRA + 6, plantFront: EXTRA + 7,
  /** Planted feet, moved from below the hips. */
  footZ: EXTRA + 8, footX: EXTRA + 9,
  /** Extra height of the front feet, left and right: tapping, pawing. */
  tapL: EXTRA + 10, tapR: EXTRA + 11,
  headZ: EXTRA + 12,
  eyes: EXTRA + 13,
  /** How much the head may turn to look at something. */
  look: EXTRA + 14,
  /** Height of the name label over the character's height. */
  top: EXTRA + 15,
  /** Legs with a heel: planted paws moved ahead or outwards, and how far the bone above the paw leans (minus: its paw ahead). */
  frontZ: EXTRA + 16, frontTilt: EXTRA + 17,
  hindZ: EXTRA + 18, hindX: EXTRA + 19, hindTilt: EXTRA + 20,
} as const
export const POSE_SIZE = EXTRA + 21

export type PoseBuffer = Float32Array

export interface PoseInput {
  body: Body
  /** Seconds, offset per resident so no two move together. */
  t: number
  /** Seconds since this pose began. */
  since: number
  energy: number
  warmth: number
  /** 0 with reduced motion: held poses, only breathing left. */
  motion: number
  /** Step cycle, and speed over the usual walk. */
  phase: number
  pace: number
  /** Height of the seat; null = none given. */
  seat: number | null
}

const TAU = Math.PI * 2
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const smooth = (t: number) => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k) }
const hash = (n: number) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s) }
/** Smooth wandering between -1 and 1, about `rate` changes a second. */
const drift = (t: number, rate: number, seed: number) => {
  const x = t * rate, i = Math.floor(x)
  const a = hash(i + seed * 57), b = hash(i + 1 + seed * 57)
  return (a + (b - a) * smooth(x - i)) * 2 - 1
}
/** Holds a value, then moves to the next quickly: how heads and eyes move. */
const glance = (t: number, every: number, seed: number) => {
  const x = t / every, i = Math.floor(x)
  const a = hash(i + seed * 91), b = hash(i + 1 + seed * 91)
  return (a + (b - a) * smooth((x - i - 0.82) / 0.18)) * 2 - 1
}
/** 1 for `on` of each window of `every` seconds, at a random moment; eased. */
const burst = (t: number, every: number, on: number, seed: number) => {
  const i = Math.floor(t / every)
  const at = (t / every - i) * every - hash(i + seed * 31) * (every - on)
  return at < 0 || at > on ? 0 : smooth(Math.min(at, on - at) / Math.min(0.25, on / 2))
}

type Joint = keyof typeof JOINT_AT

class Pen {
  out: PoseBuffer = new Float32Array(POSE_SIZE)
  turn(joint: Joint, x: number, y = 0, z = 0) {
    const at = JOINT_AT[joint]
    this.out[at] += x
    this.out[at + 1] += y
    this.out[at + 2] += z
  }
  /** Both limbs of a pair; z counts outwards on each side. */
  pair(name: 'arm' | 'fore' | 'leg' | 'shin' | 'wing' | 'ear', body: Body, x: number, out = 0, y = 0) {
    for (const s of ['L', 'R'] as const) this.one(`${name}${s}`, body, x, out, y)
  }
  one(joint: Joint, body: Body, x: number, out = 0, y = 0) {
    const side = body.side(joint)
    this.turn(joint, x, side * y, side * out)
  }
  set(channel: number, value: number) { this.out[channel] = value }
  add(channel: number, value: number) { this.out[channel] += value }
}

const pen = new Pen()
type Pose = (p: Pen, c: PoseInput) => void

/** What is never still: breath, tail, ears. */
function alive(p: Pen, c: PoseInput, wag: number, breath = 1): void {
  const { body, t, motion } = c
  const breathe = Math.sin((t * TAU) / (3.4 - c.energy * 0.8))
  p.add(CH.bodyY, breathe * body.height * 0.0035 * breath)
  p.pair('arm', body, 0, 0.012 * breathe * breath)
  p.pair('wing', body, 0, 0.03 * breathe * breath)
  if (!motion) return
  const swish = 0.35 + 0.65 * burst(t, 5, 3, 1), beat = t * (3 + 9 * wag), wide = (0.12 + 0.55 * wag) * swish
  p.turn('tail', 0.08 * drift(t, 0.7, 3), Math.sin(beat) * wide)
  if (body.supple) {
    // Each length of the tail follows the one before; the chest fills.
    p.turn('tail2', 0.05 * drift(t, 0.6, 13), Math.sin(beat - 0.7) * wide * 0.55)
    p.turn('tail3', 0.05 * drift(t, 0.8, 14), Math.sin(beat - 1.4) * wide * 0.5)
    p.turn('chest', -0.01 * breathe * breath)
  }
  for (const [ear, seed] of [['earL', 5], ['earR', 6]] as const) {
    const twitch = burst(t, 3.7, 0.35, seed)
    p.one(ear, body, -0.25 * twitch * Math.abs(Math.sin(t * 24)) + 0.06 * drift(t, 0.5, seed), 0.22 * twitch)
  }
}

/** A turn of the head is for the most part one of the neck; poses only speak of the head. */
export function share(out: PoseBuffer, body: Body): void {
  if (!body.supple || !body.joints.has('neck')) return
  const head = JOINT_AT.head, neck = JOINT_AT.neck
  for (let i = 0; i < 3; i++) {
    const part = out[head + i] * (i === 2 ? 0.3 : 0.5)
    out[neck + i] += part
    out[head + i] -= part
  }
}

const upright = (p: Pen, c: PoseInput) => {
  p.set(CH.pivotY, c.body.hip)
  p.set(CH.pivotZ, c.body.hipZ)
  p.set(CH.plant, 1)
  p.set(CH.plantFront, 1)
  p.set(CH.eyes, 1)
  p.set(CH.look, 1)
  p.set(CH.top, 1)
}

const hovers = (p: Pen, c: PoseInput, calm = 1) => {
  const { body, t, motion } = c
  p.add(CH.lift, body.height * (0.08 * calm + 0.05 * calm * motion * Math.sin(t * 1.9)))
  p.turn('body', 0, 0, 0.05 * motion * drift(t, 0.5, 8))
  p.pair('wing', body, 0, 0.35 + 0.5 * motion * Math.sin(t * 17))
}

const stand: Pose = (p, c) => {
  const { body, t, motion } = c
  const pace = clamp(c.pace, 0, 2)
  const step = c.phase * TAU
  const still = 1 - Math.min(1, pace * 2)
  upright(p, c)
  if (body.gait === 'biped') {
    const swing = Math.cos(step) * 0.5 * Math.min(1.3, pace)
    p.turn('armL', swing); p.turn('armR', -swing)
    p.pair('arm', body, 0, 0.07)
    p.turn('foreL', -0.16 - 0.32 * Math.min(1, pace) - 0.25 * Math.max(0, -swing))
    p.turn('foreR', -0.16 - 0.32 * Math.min(1, pace) - 0.25 * Math.max(0, swing))
    p.turn('body', 0.05 * pace, 0.07 * Math.cos(step) * Math.min(1, pace), 0)
    p.turn('head', -0.03 * pace, -0.06 * Math.cos(step) * Math.min(1, pace))
    p.add(CH.bodyY, -body.hip * (0.012 + Math.min(1, pace) * (0.028 + 0.018 * Math.cos(step * 2))))
    p.add(CH.bodyX, -Math.sin(step) * body.hip * 0.018 * Math.min(1, pace))
    // Weight from one leg to the other while waiting.
    const lean = still * motion * smooth(drift(t, 0.16, 4) * 0.5 + 0.5) * 2 - still * motion
    p.add(CH.bodyX, lean * body.hip * 0.03)
    p.turn('body', 0, 0, -lean * 0.025)
  } else if (body.gait === 'quadruped') {
    const walk = Math.min(1, pace)
    p.turn('body', 0.022 * walk * Math.sin(step * 2), 0.03 * walk * Math.sin(step), 0.035 * walk * Math.cos(step))
    p.turn('head', 0.07 * walk * Math.sin(step * 2 + 0.8) + 0.04 * walk, -0.03 * walk * Math.sin(step))
    p.add(CH.bodyY, body.hip * walk * (0.03 * Math.sin(step * 2) - 0.02))
    p.turn('tail', -0.15 * walk, 0.2 * walk * Math.sin(step))
    if (body.supple) {
      // Hips and shoulders swing against each other, and the back gives between them; the faster, the more it also arches.
      const fast = smooth(pace - 0.9)
      p.turn('body', 0, 0.05 * walk * Math.sin(step), 0.03 * walk * Math.cos(step))
      p.turn('spine', 0.05 * fast * Math.sin(step * 2), -0.07 * walk * Math.sin(step), -0.05 * walk * Math.cos(step))
      p.turn('chest', -0.03 * walk * Math.sin(step * 2 + 0.6) - 0.05 * fast * Math.sin(step * 2), -0.08 * walk * Math.sin(step + 0.4), -0.05 * walk * Math.cos(step + 0.4))
      p.turn('head', 0.03 * fast, 0.08 * walk * Math.sin(step + 0.2), 0.03 * walk * Math.cos(step))
      p.turn('tail2', 0, 0.16 * walk * Math.sin(step - 0.8))
      p.turn('tail3', 0, 0.16 * walk * Math.sin(step - 1.5))
      p.add(CH.bodyY, -body.hip * 0.035 * fast)
      // Waiting, the weight goes from one side to the other.
      const lean = still * motion * drift(t, 0.14, 4)
      p.add(CH.bodyX, lean * body.hip * 0.05)
      p.turn('chest', 0, 0.06 * lean, 0.03 * lean)
    }
  } else if (body.gait === 'bird') {
    const walk = Math.min(1, pace)
    // The head stays over the ground and then darts ahead, once a step.
    const half = (c.phase * 2) % 1
    const dart = half < 0.7 ? 0.5 - half / 0.7 : smooth((half - 0.7) / 0.3) - 0.5
    p.add(CH.headZ, dart * walk * body.height * 0.13)
    p.turn('body', 0.05 * walk, 0.05 * walk * Math.cos(step), 0.1 * walk * Math.cos(step))
    p.turn('head', 0, 0.35 * still * motion * glance(t, 1.3, 2), 0.2 * still * motion * glance(t, 1.7, 3))
    p.add(CH.bodyY, -body.hip * 0.05 * walk * (1 + Math.cos(step * 2)))
    p.turn('tail', 0.12 * walk * Math.sin(step * 2))
  } else {
    hovers(p, c)
    p.turn('body', 0.28 * Math.min(1, pace))
    p.pair('arm', body, 0.4 * pace, 0.12)
    p.pair('leg', body, 0.35 * pace)
  }
  alive(p, c, 0.15 + 0.25 * c.energy)
}

/** Hips at the seat, feet on the floor in front. */
const seated = (p: Pen, c: PoseInput, otherwise: number) => {
  const { body } = c
  upright(p, c)
  if (body.gait === 'quadruped') return haunches(p, c)
  if (body.gait === 'bird' || body.gait === 'hover') {
    p.set(CH.lift, c.seat ?? 0)
    if (body.gait === 'hover') { hovers(p, c, 0.5); return }
    nested(p, c, 0.55)
    return
  }
  const seat = Math.min(c.seat ?? otherwise, body.hip)
  p.add(CH.bodyY, seat - body.hip)
  p.set(CH.top, 1 - (body.hip - seat) / body.height)
  const leg = body.legs[0]
  if (leg?.knee && seat > leg.lower * 0.35) {
    // Knees over the edge of the seat; a seat higher than the shins leaves the feet hanging.
    const hang = Math.max(0, seat - leg.lower * 1.04)
    p.set(CH.footZ, leg.upper * 0.97)
    p.add(CH.tapL, hang)
    p.add(CH.tapR, hang)
    p.set(CH.footX, body.hip * 0.05)
  } else {
    p.set(CH.plant, 0)
    p.pair('leg', body, -1.5, 0.16)
    if (seat > body.hip * 0.35) p.pair('shin', body, 1.4)
  }
}

/** Hind legs under the body, heels on the ground. */
const folded = (p: Pen, hip: number) => {
  p.set(CH.hindZ, hip * 0.42)
  p.set(CH.hindX, hip * 0.1)
  p.set(CH.hindTilt, -1.15)
}

/** A sitting dog: rear down, front legs straight. */
const haunches = (p: Pen, c: PoseInput) => {
  const { body } = c
  if (body.supple) {
    const { hip } = body
    p.set(CH.lift, c.seat ?? 0)
    p.add(CH.bodyY, -hip * 0.56)
    // The rump tucked under, the back rounding up to an upright chest.
    p.turn('body', -0.8)
    p.turn('spine', 0.14)
    p.turn('chest', 0.16)
    p.turn('head', 0.5)
    folded(p, hip)
    p.set(CH.frontZ, -hip * 0.3)
    p.turn('tail', 0.75)
    p.set(CH.top, 1.02)
    return
  }
  const drop = body.hip * 0.62
  const pitch = body.length > 0 ? Math.min(0.72, Math.asin(Math.min(0.95, drop / body.length))) : 0.5
  p.set(CH.lift, c.seat ?? 0)
  p.add(CH.bodyY, -drop)
  p.turn('body', -pitch)
  p.turn('head', pitch * 0.92)
  p.set(CH.plant, 0)
  // Folded forward along the ground: the angle that leaves the paw on it.
  for (const leg of ['legBL', 'legBR'] as const) p.one(leg, body, pitch - Math.acos(clamp((body.hip - drop) / body.hip - 0.12, -1, 1)), 0.22)
  p.turn('tail', pitch * 0.9)
  p.set(CH.top, 1.02)
}

/** Down on folded legs, `deep` of the way to the ground. */
const nested = (p: Pen, c: PoseInput, deep: number) => {
  const { body } = c
  const drop = body.belly * deep
  p.add(CH.bodyY, -drop)
  p.set(CH.top, 1 - (drop / body.height))
}

const type: Pose = (p, c) => {
  const { body, t, motion } = c
  seated(p, c, 0.45)
  const on = motion * (0.25 + 0.75 * (1 - burst(t, 9 - 3 * c.energy, 2.2, 2)))
  const speed = 9 + 5 * c.energy
  if (body.gait === 'biped') {
    const back = motion * burst(t, 23, 3.5, 9)
    const elbows = body.joints.has('foreL') || body.joints.has('foreR')
    p.turn('body', 0.1 - 0.24 * back, 0, 0.02 * motion * drift(t, 0.3, 1))
    p.turn('head', 0.1 + 0.12 * motion * burst(t, 6, 1.6, 3) - 0.1 * back, 0.16 * motion * glance(t, 2.4, 4))
    for (const [arm, fore, seed] of [['armL', 'foreL', 1], ['armR', 'foreR', 2]] as const) {
      const tap = on * (1 - back) * Math.max(0, Math.sin(t * speed + seed * 2.1 + drift(t, 3, seed) * 2)) * 0.11
      const reach = motion * drift(t, 1.1, seed + 10) * 0.06
      if (elbows) {
        p.one(arm, body, -0.5 - 2.2 * back + reach, 0.1 + 0.25 * back, 0)
        p.one(fore, body, -1.12 - 0.9 * back - tap, 0, -0.16 + reach)
      } else p.one(arm, body, -1.15 - 1.4 * back - tap, -0.06 + 0.3 * back)
    }
    p.set(CH.look, 0.25)
    alive(p, c, 0.2)
    return
  }
  p.turn('head', 0.18, 0.2 * motion * glance(t, 2.2, 4))
  if (body.gait === 'quadruped') {
    p.add(CH.tapL, on * body.hip * 0.3 * Math.max(0, Math.sin(t * speed * 0.7)))
    p.add(CH.tapR, on * body.hip * 0.3 * Math.max(0, -Math.sin(t * speed * 0.7)))
  } else {
    p.turn('head', 0.3 * on * Math.max(0, Math.sin(t * speed)))
    p.pair('wing', body, 0, 0.2 * on * Math.abs(Math.sin(t * speed * 0.8)))
    p.pair('arm', body, -0.9 - 0.15 * on * Math.sin(t * speed))
  }
  p.set(CH.look, 0.25)
  alive(p, c, 0.35)
}

/** Head at the ground: grazing, pecking, weeding. */
const graze: Pose = (p, c) => {
  const { body, t, motion } = c
  upright(p, c)
  p.set(CH.look, 0.1)
  // Now and then it looks up, still chewing.
  const up = motion * burst(t, 11, 2.6, 7)
  const down = 1 - up
  if (body.gait === 'quadruped') {
    const pitch = body.length > 0 ? Math.min(0.3, (body.hip * 0.32) / body.length) : 0.12
    p.turn('body', pitch * down)
    const need = Math.asin(clamp((body.headY * 0.86 - pitch * body.length) / Math.max(body.reach * 1.35, 0.01), 0.45, 0.93))
    p.turn('head', need * down + 0.05 * motion * Math.sin(t * 5) * down, 0.22 * motion * drift(t, 0.5, 1) * down + 0.3 * up * glance(t, 1.2, 3))
    p.turn('jaw', 0.14 * motion * Math.max(0, Math.sin(t * 6.5)), 0.08 * motion * Math.sin(t * 3.2))
    p.set(CH.top, 1 - 0.12 * down)
    alive(p, c, 0.3)
    return
  }
  if (body.gait === 'bird') {
    const peck = motion * down * Math.max(0, Math.sin(t * 9)) ** 3 * (0.3 + 0.7 * burst(t, 2.4, 1.5, 4))
    p.turn('body', (0.55 + 0.25 * peck) * down)
    p.turn('head', (0.55 + 0.5 * peck) * down, 0.15 * motion * drift(t, 0.8, 2))
    p.turn('jaw', 0.2 * peck)
    p.turn('tail', -0.2 * down)
    p.set(CH.top, 1 - 0.2 * down)
    alive(p, c, 0.3)
    return
  }
  if (body.gait === 'hover') {
    hovers(p, c, 0.4)
    p.turn('body', 0.5 * down + 0.08 * motion * Math.sin(t * 4))
    alive(p, c, 0.3)
    return
  }
  const pull = motion * Math.max(0, Math.sin(t * 2.3)) * down
  p.add(CH.bodyY, -body.hip * (0.2 * down + 0.05 * pull))
  p.add(CH.bodyZ, -body.hip * 0.12 * down)
  p.set(CH.footX, body.hip * 0.08)
  p.turn('body', 0.95 * down - 0.14 * pull, 0.12 * motion * drift(t, 0.4, 2))
  p.turn('head', -0.35 * down)
  p.turn('armL', -0.95 * down + 0.35 * pull); p.turn('armR', -0.95 * down - 0.2 * pull + 0.25 * motion * Math.sin(t * 2.3 + 1) * down)
  p.pair('fore', body, -0.3 - 0.3 * pull)
  p.set(CH.top, 1 - 0.28 * down)
  alive(p, c, 0.2)
}

const sit: Pose = (p, c) => {
  const { body, t, motion } = c
  seated(p, c, body.hip * 0.16)
  if (body.gait === 'biped') {
    const nod = motion * burst(t, 7, 2, 5)
    p.turn('body', -0.03, 0, 0.03 * motion * drift(t, 0.25, 6))
    // Hands in the lap, as if holding something to read.
    p.pair('arm', body, -0.62, 0.05)
    p.pair('fore', body, -0.95, 0, -0.35)
    p.turn('head', 0.24 - 0.2 * nod, 0.2 * motion * glance(t, 3.1, 7))
  } else p.turn('head', 0, 0.3 * motion * glance(t, 2.4, 7))
  p.set(CH.look, 0.6)
  alive(p, c, 0.35)
}

const perch: Pose = (p, c) => {
  const { body, t, motion } = c
  if (body.gait !== 'bird' && body.gait !== 'hover') return sit(p, c)
  upright(p, c)
  p.set(CH.lift, c.seat ?? 0)
  if (body.gait === 'hover') hovers(p, c, 0.3)
  else nested(p, c, 0.4)
  const ruffle = motion * burst(t, 8, 1.2, 6)
  p.pair('wing', body, 0, ruffle * (0.5 + 0.35 * Math.sin(t * 22)))
  p.turn('body', -0.08 * ruffle)
  p.turn('head', 0.05, 0.6 * motion * glance(t, 1.4, 1), 0.25 * motion * glance(t, 1.9, 2))
  p.turn('tail', 0.15 * motion * burst(t, 4, 0.6, 3))
  p.set(CH.look, 0.5)
  alive(p, c, 0.2)
}

/** On its feet and occupied with something in front of it. */
const busy: Pose = (p, c) => {
  const { body, t, motion } = c
  upright(p, c)
  p.set(CH.look, 0.15)
  if (body.gait === 'biped') {
    const work = motion * (1 - burst(t, 8, 1.8, 2))
    const beat = t * (2.6 + 1.6 * c.energy)
    p.add(CH.bodyY, -body.hip * 0.02)
    p.turn('body', 0.14, 0.16 * motion * drift(t, 0.45, 3))
    p.turn('head', 0.28 - 0.25 * motion * burst(t, 8, 1.8, 2), 0.2 * motion * glance(t, 2, 5))
    p.turn('armL', -0.72 - 0.22 * work * Math.sin(beat)); p.turn('armR', -0.8 + 0.28 * work * Math.sin(beat + 0.9))
    p.pair('arm', body, 0, 0.06)
    p.one('foreL', body, -0.85 - 0.2 * work * Math.cos(beat), 0, -0.25)
    p.one('foreR', body, -0.75 + 0.3 * work * Math.cos(beat + 0.7), 0, -0.25)
    if (!body.joints.has('foreL')) p.pair('arm', body, -0.35)
    p.add(CH.bodyX, 0.04 * body.hip * motion * drift(t, 0.3, 8))
  } else if (body.gait === 'quadruped') {
    // Nose along the ground, one paw at it.
    const dig = motion * burst(t, 4.5, 1.8, 3)
    const pitch = body.length > 0 ? Math.min(0.2, (body.hip * 0.2) / body.length) : 0.1
    p.turn('body', pitch, 0.1 * motion * drift(t, 0.6, 2))
    p.turn('head', 0.5 + 0.08 * motion * Math.sin(t * 7), 0.45 * motion * drift(t, 0.7, 4))
    p.add(CH.tapL, dig * body.hip * 0.4 * Math.max(0, Math.sin(t * 13)))
    p.add(CH.tapR, dig * body.hip * 0.4 * Math.max(0, -Math.sin(t * 13)))
    p.set(CH.top, 0.95)
  } else if (body.gait === 'bird') {
    const preen = motion * burst(t, 5, 2.6, 4)
    p.turn('body', 0.18 + 0.12 * motion * Math.sin(t * 3))
    p.turn('head', 0.35 + 0.3 * preen * Math.sin(t * 11), 0.9 * preen + 0.3 * motion * glance(t, 1.1, 5) * (1 - preen))
    p.one('wingL', body, 0, 0.5 * preen)
  } else {
    hovers(p, c, 0.7)
    p.turn('body', 0.22 + 0.12 * motion * Math.sin(t * 3.4), 0.3 * motion * drift(t, 0.8, 2))
    p.pair('arm', body, -0.9 + 0.3 * motion * Math.sin(t * 5), 0.1)
  }
  alive(p, c, 0.45)
}

/** Hops in pairs with a rest between; 0 on the ground. */
const hops = (c: PoseInput) => {
  const every = 1.9 - 0.6 * c.energy
  const at = (c.since % every) / 0.34
  return at < 2 ? Math.max(0, 1 - ((at % 1) * 2 - 1) ** 2) * (at < 1 ? 1 : 0.6) : 0
}

/** Cannot go on without the person: big, repeated, facing the camera. */
const ask: Pose = (p, c) => {
  const { body, t, motion } = c
  upright(p, c)
  const hop = motion * hops(c)
  p.set(CH.eyes, 1.18)
  // A cow does not jump as high for its size as a cat.
  p.add(CH.lift, hop * (body.gait === 'biped' ? body.hip * 0.1 : Math.min(0.22, body.hip * 0.55)))
  if (body.gait === 'biped') {
    const wave = motion * Math.sin(t * (7 + 2 * c.energy))
    // The arm straight up and a little out, the forearm waving across.
    p.one('armR', body, -0.12, 2.72 + (body.joints.has('foreR') ? 0.06 : 0.28) * wave)
    p.one('foreR', body, 0, 0.12 + 0.55 * wave)
    p.one('armL', body, -0.25 - 0.4 * hop, 0.32 + 0.35 * hop)
    p.one('foreL', body, -1.1, 0, -0.5)
    p.turn('body', -0.04, 0, 0.05 * wave + 0.05)
    p.turn('head', -0.1, 0, 0.1 * motion * Math.sin(t * 2.4))
    p.set(CH.top, 1.12)
  } else if (body.gait === 'quadruped') {
    // Up on its hind legs at the top of each hop.
    const rear = 0.1 + 0.34 * hop
    p.turn('body', -rear)
    p.turn('head', rear * 0.4 - 0.12, 0, 0.24 * motion * glance(t, 1.5, 1))
    p.set(CH.plantFront, 1 - 0.95 * hop)
    p.one('legFL', body, -0.9 * hop); p.one('legFR', body, -0.55 * hop)
    if (body.supple) {
      for (const [side, k] of [['L', 1], ['R', 0.7]] as const) { p.turn(`shinF${side}`, -0.6 * k * hop); p.turn(`footF${side}`, 1.3 * k * hop) }
      p.turn('chest', -0.1 * hop)
      p.turn('spine', -0.08 * hop)
    }
    p.pair('ear', body, -0.12)
    p.turn('jaw', 0.28 * motion * Math.max(0, Math.sin(t * 6)) * burst(t, 1.8, 0.9, 2) + 0.06)
    p.set(CH.top, 1.05)
  } else if (body.gait === 'bird') {
    const flap = motion * (0.55 + 0.45 * hop)
    p.pair('wing', body, 0, 0.9 + 0.85 * flap * Math.sin(t * 19))
    p.turn('body', -0.3 - 0.12 * hop)
    p.turn('head', 0.1, 0, 0.2 * motion * glance(t, 0.9, 1))
    p.turn('jaw', 0.35 * motion * Math.max(0, Math.sin(t * 8)))
    p.set(CH.top, 1.08)
  } else {
    p.add(CH.lift, body.height * (0.25 + 0.16 * motion * Math.sin(t * 7)))
    p.turn('body', -0.1, 0, 0.28 * motion * Math.sin(t * 6))
    p.pair('arm', body, 0, 2.3 + 0.4 * motion * Math.sin(t * 9))
    p.pair('wing', body, 0, 0.5 + 0.7 * motion * Math.sin(t * 24))
  }
  alive(p, c, 1)
}

const sleep: Pose = (p, c) => {
  const { body, t } = c
  const breathe = Math.sin(t * 1.35)
  upright(p, c)
  p.set(CH.eyes, 0.06)
  p.set(CH.look, 0)
  p.set(CH.plant, 0)
  p.set(CH.plantFront, 0)
  if (body.gait === 'biped') {
    // On its back, feet towards +z, middle at the origin.
    p.set(CH.pivotY, 0)
    p.set(CH.pivotZ, 0)
    p.turn('body', -Math.PI / 2)
    p.set(CH.bodyZ, body.height / 2)
    p.set(CH.bodyY, (c.seat ?? 0) + body.thick)
    p.turn('head', 0.22, 0.35)
    p.one('armL', body, -0.3 - 0.03 * breathe, 0.3); p.one('foreL', body, -0.5, -1.15)
    p.one('armR', body, 0.02, 0.2)
    p.one('legL', body, -0.32, 0.05); p.one('shinL', body, 0.62)
    p.one('legR', body, -0.03, 0.08); p.one('shinR', body, 0.06)
    p.set(CH.top, clamp((body.thick * 2.4) / body.height, 0.2, 0.5))
  } else if (body.supple) {
    // Lying on folded legs, curled a little to one side, chin on the forelegs.
    const { hip } = body, drop = body.belly * 0.94
    p.set(CH.plant, 1)
    p.set(CH.plantFront, 1)
    p.add(CH.lift, c.seat ?? 0)
    p.set(CH.bodyY, -drop + breathe * body.height * 0.005)
    p.turn('spine', 0.02, 0.14)
    p.turn('chest', 0.1 - 0.015 * breathe, 0.16)
    p.turn('head', 0.5, 0.3, 0.1)
    folded(p, hip)
    p.set(CH.frontZ, hip * 0.62)
    p.set(CH.frontTilt, -1.25)
    p.turn('tail', -0.3, 0, -0.7)
    p.turn('tail2', 0.2, 0, -0.2)
    p.turn('tail3', 0.25)
    p.pair('ear', body, 0.12, 0.2)
    p.set(CH.top, clamp((body.height - drop) / body.height, 0.3, 1))
  } else if (body.gait === 'quadruped') {
    const drop = body.belly * 0.97
    const left = (body.hip - drop) / body.hip
    p.add(CH.lift, c.seat ?? 0)
    p.set(CH.bodyY, -drop + breathe * body.height * 0.006)
    p.turn('body', 0, 0, 0.07)
    const flat = Math.acos(clamp(left * 0.55, -1, 1))
    p.one('legFL', body, -flat, 0.05); p.one('legFR', body, -flat, 0.12)
    p.one('legBL', body, -flat, 0.2); p.one('legBR', body, -flat, 0.2)
    // Chin down on the paws.
    const need = Math.asin(clamp((body.headY - drop) * 0.55 / body.reach, 0.1, 0.62))
    p.turn('head', need, 0.38)
    p.turn('tail', 0.55, 0.75)
    p.pair('ear', body, 0.12, 0.2)
    p.set(CH.top, clamp((body.height - drop) / body.height, 0.3, 1))
  } else if (body.gait === 'bird') {
    nested(p, c, 0.95)
    p.add(CH.lift, c.seat ?? 0)
    p.add(CH.bodyY, breathe * body.height * 0.012)
    // Beak under the wing.
    p.turn('head', 0.45, 2.3)
    p.pair('wing', body, 0, 0.08 + 0.03 * breathe)
    p.pair('leg', body, -1.2)
  } else {
    p.set(CH.lift, (c.seat ?? 0) + body.height * 0.02 * (1 + breathe))
    p.set(CH.bodyY, -body.belly * 0.85)
    p.turn('body', 0.12, 0, 0.12)
    p.turn('head', 0.3)
    p.pair('wing', body, 0, 0.05)
    p.pair('arm', body, 0.1, 0.05)
  }
}

/** Asleep where it works: over the desk, or sitting on the ground. */
const slump: Pose = (p, c) => {
  const { body, t } = c
  if (body.gait !== 'biped') return sleep(p, c)
  const breathe = Math.sin(t * 1.35)
  seated(p, c, body.hip * 0.16)
  p.set(CH.eyes, 0.06)
  p.set(CH.look, 0)
  const desk = c.seat !== null && c.seat > body.hip * 0.35
  p.turn('body', (desk ? 0.62 : 0.4) + 0.015 * breathe, 0, 0.04)
  p.turn('head', desk ? 0.3 : 0.55, desk ? 0.5 : 0.1, 0.1)
  p.pair('arm', body, desk ? -1.15 : -0.95, 0.12)
  p.pair('fore', body, desk ? -0.95 : -0.75, 0, -0.75)
  p.set(CH.top, desk ? 0.72 : 0.6)
}

const look: Pose = (p, c) => {
  stand(p, c)
  const { motion, t } = c
  p.turn('head', -0.08 * motion, 0.75 * motion * glance(t, 1.8 - 0.7 * c.energy, 11), 0.12 * motion * glance(t, 2.6, 12))
  p.set(CH.look, 0.3)
}

const sniff: Pose = (p, c) => {
  const { body } = c
  if (body.gait === 'quadruped') return busy(p, { ...c, motion: c.motion * 0.8 })
  if (body.gait === 'bird') return graze(p, c)
  look(p, c)
}

/** In over half a second, held, out again before the pose's four seconds are up. */
const held = (since: number, long: number) => smooth(since / 0.7) * smooth((long - since) / 0.6)
export const GESTURE_SECONDS = { stretch: 3.4, shake: 1.3 } as const

const stretch: Pose = (p, c) => {
  stand(p, c)
  const { body } = c
  const k = held(c.since, GESTURE_SECONDS.stretch) * c.motion
  if (body.gait === 'biped') {
    for (const arm of ['armL', 'armR'] as const) p.one(arm, body, -0.15 * k, 2.75 * k)
    p.pair('fore', body, 0, 0, 0)
    p.one('foreL', body, 0, 0.5 * k); p.one('foreR', body, 0, 0.35 * k)
    p.turn('body', -0.12 * k, 0, 0.1 * k * Math.sin(c.since * 1.6))
    p.turn('head', -0.28 * k)
    p.set(CH.eyes, 1 - 0.85 * k)
    p.add(CH.top, 0.15 * k)
  } else if (body.gait === 'quadruped') {
    // The bow: chest down, rear up.
    const pitch = body.length > 0 ? Math.min(0.55, (body.hip * 0.6) / body.length) : 0.3
    p.turn('body', pitch * k)
    p.turn('head', -pitch * 0.9 * k)
    p.turn('tail', -0.5 * k)
    p.turn('jaw', 0.4 * k * smooth((c.since - 1) / 0.5))
    if (body.supple) {
      p.turn('spine', -0.12 * k)
      p.turn('chest', -0.1 * k)
      p.add(CH.frontZ, body.hip * 0.5 * k)
      p.add(CH.frontTilt, -1.1 * k)
      p.turn('tail2', -0.25 * k)
    }
    p.set(CH.eyes, 1 - 0.8 * k)
  } else {
    p.one('wingL', body, 0.2 * k, 1.5 * k)
    p.one('wingR', body, 0.2 * k, (body.gait === 'hover' ? 1.5 : 0.5) * k)
    p.turn('body', 0.16 * k)
  }
}

/** Head to tail, like a wet dog; a person rolls the shoulders. */
const shake: Pose = (p, c) => {
  stand(p, c)
  const { body } = c
  const k = held(c.since * 2, GESTURE_SECONDS.shake * 2) * c.motion
  const roll = Math.sin(c.since * (body.gait === 'biped' ? 9 : 34)) * k
  const big = body.gait === 'biped' ? 0.06 : 0.16
  p.turn('body', 0, 0, roll * big)
  p.turn('head', 0, 0, -roll * big * 2.4)
  p.turn('tail', 0, roll * 0.6)
  if (body.supple) {
    // It runs along the body, from the nose back.
    const at = (late: number) => Math.sin(c.since * 34 - late) * k
    p.turn('chest', 0, 0, at(0.7) * 0.2)
    p.turn('spine', 0, 0, at(1.4) * -0.16)
    p.turn('tail2', 0, at(2.4) * 0.4)
  }
  p.pair('ear', body, 0, 0.5 * Math.abs(roll))
  p.pair('arm', body, 0.12 * roll, 0.08 * k)
  p.pair('wing', body, 0, 0.6 * k + 0.3 * roll)
}

const chat: Pose = (p, c) => {
  stand(p, c)
  const { body, t, motion } = c
  const say = motion * burst(t, 3.6, 2, 1)
  p.turn('head', 0.1 * say * Math.sin(t * 6), 0, 0.14 * motion * glance(t, 1.9, 8))
  p.turn('jaw', 0.22 * say * Math.max(0, Math.sin(t * 9)))
  if (body.gait === 'biped') {
    const g = say * (0.6 + 0.4 * Math.sin(t * 3.1))
    p.one('armR', body, -0.55 * g, 0.12 * g); p.one('foreR', body, -0.9 * g, 0.2 * g * Math.sin(t * 5))
    p.one('armL', body, -0.25 * g); p.one('foreL', body, -0.7 * g, 0, -0.2)
  } else {
    p.turn('tail', 0, 0.35 * motion * Math.sin(t * 9) * (0.4 + 0.6 * c.warmth))
    p.pair('wing', body, 0, 0.3 * say * Math.abs(Math.sin(t * 8)))
    p.turn('body', 0.04 * say * Math.sin(t * 6))
  }
}

/** Notices the person coming up to it. */
const greet: Pose = (p, c) => {
  stand(p, c)
  const { body, t, motion } = c
  const k = held(c.since, 2.6)
  if (body.gait === 'biped') {
    p.one('armR', body, -0.35 * k, 1.5 * k)
    p.one('foreR', body, -0.5 * k, (1.0 + 0.4 * motion * Math.sin(t * 10)) * k)
    p.turn('head', 0, 0, 0.1 * k)
  } else {
    p.add(CH.lift, motion * k * hops(c) * body.hip * 0.25)
    p.turn('tail', -0.3 * k, 0.6 * motion * k * Math.sin(t * 13))
    p.turn('head', -0.1 * k, 0, 0.25 * k * motion * Math.sin(t * 2.5))
    p.pair('wing', body, 0, 0.5 * k * (1 + motion * Math.sin(t * 16)))
  }
}

const POSES: Record<PoseName, Pose> = {
  stand, type, graze, perch, sit, busy, ask, sleep, slump, look, sniff, stretch, shake, chat, greet,
}

/** Adds `weight` of a pose to `out`. */
export function addPose(out: PoseBuffer, name: PoseName, weight: number, input: PoseInput): void {
  pen.out.fill(0)
  POSES[name](pen, input)
  for (let i = 0; i < POSE_SIZE; i++) out[i] += pen.out[i] * weight
}

export const jointOffset = (name: string): number | undefined => (Object.hasOwn(JOINT_AT, name) ? JOINT_AT[name as Joint] : undefined)

/** Eyes shut for a moment every few seconds, sometimes twice. 1 open, 0 shut. */
export function blink(t: number): number {
  const every = 4.1
  const i = Math.floor(t / every)
  const at = (t / every - i) * every - hash(i) * (every - 0.6)
  const twice = hash(i + 0.5) > 0.7 ? 0.26 : 99
  const shut = (from: number) => { const k = (at - from) / 0.15; return k > 0 && k < 1 ? Math.sin(Math.PI * k) : 0 }
  return 1 - Math.max(shut(0), shut(twice))
}
