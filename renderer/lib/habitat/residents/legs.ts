import type { Body, LegChain, LegShape } from './body'

/*
 * Steps. A foot on the ground is held where it landed while the body moves over
 * it, so it cannot slide whatever the speed does; the other feet swing to where
 * the body will need them.
 */

export interface Foot {
  /** From where the foot rests under a standing body, in the character's own axes. */
  x: number
  z: number
  lift: number
  down: boolean
  fromX: number
  fromZ: number
}

export interface Steps {
  phase: number
  /** 0 walking to 1 trotting. */
  trot: number
  feet: Foot[]
}

export function createSteps(body: Body): Steps {
  return { phase: 0, trot: 0, feet: body.legs.map(() => ({ x: 0, z: 0, lift: 0, down: true, fromX: 0, fromZ: 0 })) }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const smooth = (t: number) => t * t * (3 - 2 * t)

/** Metres one full cycle covers at a speed. */
export function strideLength(leg: number, speed: number): number {
  return leg * clamp(0.75 + 0.85 * Math.sqrt(speed / leg), 0.75, 2.6)
}

/** Advances the cycle by what the body really moved: dx to its left, dz ahead, turned by `turn` radians. */
export function stepLegs(steps: Steps, body: Body, dx: number, dz: number, turn: number, dt: number): void {
  const { legs } = body
  if (!legs.length || dt <= 0) return
  const long = body.hip
  const spread = Math.max(...legs.map((l) => Math.hypot(l.x, l.z)))
  const pace = Math.max(Math.hypot(dx, dz), Math.abs(turn) * spread) / dt
  const moving = pace > 0.03
  const fast = body.gait === 'quadruped' ? smooth(clamp((pace * pace) / (9.8 * long) / 0.25 - 0.8, 0, 1)) : 0
  steps.trot += (fast - steps.trot) * Math.min(1, dt * 3)
  const duty = body.gait === 'quadruped' ? 0.66 - 0.14 * steps.trot : 0.6

  // Standing still, feet left out of place each take one step home.
  const home = steps.feet.every((f) => f.down && Math.hypot(f.x, f.z) < long * 0.03)
  if (!moving && home) return
  const rate = Math.max(pace / strideLength(long, pace), Math.min(2.2, 0.75 / Math.sqrt(long)))
  steps.phase = (steps.phase + rate * dt) % 1
  const stand = duty / rate

  const cos = Math.cos(turn), sin = Math.sin(turn)
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i], foot = steps.feet[i]
    const at = (steps.phase + leg.walk + (leg.trot - leg.walk) * steps.trot) % 1
    if (at < duty) {
      if (!foot.down) { foot.down = true; foot.lift = 0; land(foot, leg, dx, dz, turn, dt, stand, long) }
      else hold(foot, leg, dx, dz, cos, sin)
      continue
    }
    if (foot.down) {
      if (!moving && Math.hypot(foot.x, foot.z) < long * 0.03) continue
      foot.down = false
      hold(foot, leg, dx, dz, cos, sin)
      foot.fromX = foot.x
      foot.fromZ = foot.z
    }
    const s = (at - duty) / (1 - duty)
    const { fromX, fromZ } = foot
    land(foot, leg, dx, dz, turn, dt, stand, long)
    const far = Math.hypot(foot.x - fromX, foot.z - fromZ)
    const t = smooth(s)
    foot.x = fromX + (foot.x - fromX) * t
    foot.z = fromZ + (foot.z - fromZ) * t
    foot.lift = Math.sin(Math.PI * s) * long * (body.gait === 'biped' ? 0.13 : 0.24) * clamp(far / (long * 0.35), 0, 1)
  }
}

/** Keeps the foot still in the world while the body moves by (dx, dz) and turns. */
function hold(foot: Foot, leg: LegShape, dx: number, dz: number, cos: number, sin: number): void {
  const x = leg.x + foot.x - dx, z = leg.z + foot.z - dz
  foot.x = x * cos - z * sin - leg.x
  foot.z = x * sin + z * cos - leg.z
}

/** Where to come down: half a stance ahead, so the body passes over the foot midway. */
function land(foot: Foot, leg: LegShape, dx: number, dz: number, turn: number, dt: number, stand: number, long: number): void {
  const half = stand / 2 / dt
  const x = (dx + turn * leg.z) * half, z = (dz - turn * leg.x) * half
  const k = Math.min(1, (long * 0.75) / (Math.hypot(x, z) || 1))
  foot.x = x * k
  foot.z = z * k
}

export interface LegPose {
  /** Turns of the hip joint about x and z, and of the knee about x. */
  hipX: number
  hipZ: number
  knee: number
  /** Metres the leg must slide along itself to reach. */
  stretch: number
}

/** Reaches for a point given from the hip. `back` bends the knee backwards, as birds do. */
export function reachLeg(leg: LegShape, x: number, y: number, z: number, back: boolean, out: LegPose): LegPose {
  const far = Math.max(1e-4, Math.hypot(x, y, z))
  out.hipZ = Math.asin(clamp(x / far, -1, 1))
  out.hipX = Math.atan2(-z, -y)
  out.knee = 0
  if (!leg.knee) {
    out.stretch = far - leg.upper
    return out
  }
  const { upper: u, lower: l } = leg
  const d = clamp(far, Math.abs(u - l) + 0.02 * (u + l), (u + l) * 0.9995)
  const bend = Math.PI - Math.acos(clamp((u * u + l * l - d * d) / (2 * u * l), -1, 1))
  const lead = Math.acos(clamp((u * u + d * d - l * l) / (2 * u * d), -1, 1))
  out.hipX += back ? lead : -lead
  out.knee = back ? -bend : bend
  out.stretch = far - d
  return out
}

export interface ChainPose {
  /** Sideways turn of the hip about z, taken after its turn about x. */
  out: number
  /** Turns about x of hip, knee, heel and paw. */
  hip: number
  knee: number
  heel: number
  paw: number
  stretch: number
}

/**
 * The same for a leg with a heel and a paw. The point is the paw's joint, from the hip, and `tilt` how far the bone
 * above the paw leans from how it rests (plus: its lower end goes back). `level` is the turn that keeps the paw flat.
 * Knee and heel bend the way they do at rest.
 */
export function reachPaw(chain: LegChain, x: number, y: number, z: number, tilt: number, level: number, out: ChainPose): ChainPose {
  const { thigh, shin, foot, joints } = chain
  const angle = (up: number, ahead: number) => Math.atan2(-ahead, -up)
  const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2))
  out.out = Math.atan2(x, Math.max(1e-3, -y))
  const u = Math.hypot(...thigh), l = Math.hypot(...shin), cos = Math.cos(tilt), sin = Math.sin(tilt)
  // From the paw back up to the heel, then knee and hip as in any leg.
  const hy = -Math.hypot(x, y) - (foot[0] * cos - foot[1] * sin), hz = z - (foot[0] * sin + foot[1] * cos)
  const far = Math.max(1e-4, Math.hypot(hy, hz)), d = clamp(far, Math.abs(u - l) + 0.05 * (u + l), (u + l) * 0.998)
  const lead = Math.acos(clamp((u * u + d * d - l * l) / (2 * u * d), -1, 1))
  const bend = Math.PI - Math.acos(clamp((u * u + l * l - d * d) / (2 * u * l), -1, 1))
  const way = Math.sign(wrap(angle(...shin) - angle(...thigh))) || (joints[0].includes('B') ? 1 : -1)
  const upper = angle(hy, hz) - way * lead
  out.hip = wrap(upper - angle(...thigh))
  out.knee = wrap(upper + way * bend - angle(...shin) - out.hip)
  out.heel = wrap(tilt - out.hip - out.knee)
  out.paw = wrap(level - tilt)
  out.stretch = far - d
  return out
}
