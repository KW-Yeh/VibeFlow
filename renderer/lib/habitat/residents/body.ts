import type { Gait, ThemeCharacter } from '../../../../packages/core/src/habitat-theme'

/* What the animation needs to know of a character's build, read off its theme entry. */

export interface LegShape {
  joint: string
  knee: string | null
  /** Hip, from the character's origin. */
  x: number
  y: number
  z: number
  /** Hip to knee, and knee to ground; without a knee `upper` is the whole leg. */
  upper: number
  lower: number
  front: boolean
  /** Where in the step cycle this leg is, walking and trotting (0 to 1). */
  walk: number
  trot: number
  /** A leg that bends down to the paw; `x` and `z` above are then where the paw rests. */
  chain?: LegChain
}

/** Joints from hip to paw, and how each bone lies at rest, seen from the side: [up, ahead]. */
export interface LegChain {
  joints: [hip: string, knee: string, heel: string, paw: string]
  hip: readonly [number, number, number]
  /** Height of the paw's joint over the ground. */
  sole: number
  thigh: Side
  shin: Side
  foot: Side
}
export type Side = readonly [up: number, ahead: number]

export interface Body {
  gait: Gait
  height: number
  /** Room it needs on the ground. */
  radius: number
  speed: number
  legs: LegShape[]
  /** Hip height: hind legs, or all of them on two legs. */
  hip: number
  hipZ: number
  /** Front to back between the hips; 0 on two legs. */
  length: number
  /** Lowest point of the trunk. */
  belly: number
  headY: number
  headZ: number
  /** How far the face sticks out from the neck. */
  reach: number
  /** Half the trunk's thickness front to back, for lying on it. */
  thick: number
  joints: ReadonlySet<string>
  /** Its back, neck and legs bend: four legs with all their joints, and a chest. */
  supple: boolean
  /** Which side a joint is on: 1 at +x, the character's own left. */
  side(joint: string): number
}

const SPEED: Record<Gait, number> = { biped: 1.05, quadruped: 0.85, bird: 0.5, hover: 0.8 }
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function measureBody(character: ThemeCharacter): Body {
  const { joints, gait, height } = character
  const names = new Set(Object.keys(joints))
  const pivot = (name: string) => joints[name]?.pivot ?? null
  /** Which measure a ring counts for: the trunk as a whole, or the joint nearest to it. */
  const ownerOf = (chain: string[], at: readonly number[]) => {
    if (chain[0] === 'body') return 'body'
    let best = chain[0], near = Infinity
    for (const [i, name] of chain.entries()) {
      // The trunk of a column lies between the joints below and above it.
      const low = pivot(chain[i - 1]), high = pivot(chain[i + 1])
      const p = name === 'body' && low && high ? low.map((v, k) => (v + high[k]) / 2) : pivot(name)
      const d = p ? Math.hypot(at[0] - p[0], at[1] - p[1], at[2] - p[2]) : Infinity
      if (d < near) { near = d; best = name }
    }
    return best
  }
  const reachOf = (joint: string, axis: 0 | 1 | 2, sign: 1 | -1) => {
    let best: number | null = null
    for (const part of character.parts) {
      if ((part.joint ?? 'body') !== joint) continue
      const edge = sign * (part.at?.[axis] ?? 0) + part.size[axis] / 2
      if (best === null || edge > best) best = edge
    }
    for (const limb of character.skin?.limbs ?? []) { const along = limb.joints.indexOf('body') > 0 ? 1 : 2; for (const ring of limb.rings) for (const s of limb.mirror ? [1, -1] : [1]) {
      if (ownerOf(limb.joints, ring.at) !== joint) continue
      // Along the limb a ring has no thickness; the trunk of a column runs up, every other limb counts as running ahead.
      const edge = sign * ring.at[axis] * (axis === 0 ? s : 1) + (axis === along ? 0 : ring.size[axis === 0 ? 0 : 1] / 2)
      if (best === null || edge > best) best = edge
    } }
    return best
  }

  const legs: LegShape[] = []
  const leg = (joint: string, kneeName: string | null, front: boolean, walk: number, trot: number) => {
    const at = pivot(joint)
    if (!at || at[1] <= 0.005) return
    const kneeAt = kneeName ? pivot(kneeName) : null
    const end = joint.slice(3), chain = [joint, `shin${end}`, `foot${end}`, `paw${end}`] as LegChain['joints'], at4 = chain.map(pivot)
    if (gait === 'quadruped' && at4.every((p) => p !== null)) {
      const [hip, knee, heel, paw] = at4 as [number, number, number][]
      const side = (a: number[], b: number[]): Side => [b[1] - a[1], b[2] - a[2]]
      const thigh = side(hip, knee), shin = side(knee, heel), foot = side(heel, paw)
      legs.push({
        joint, knee: null, x: paw[0], y: at[1], z: paw[2], upper: Math.hypot(...thigh), lower: Math.hypot(...shin), front, walk, trot,
        chain: { joints: chain, hip, sole: paw[1], thigh, shin, foot },
      })
      return
    }
    const bends = !!kneeAt && kneeAt[1] < at[1] - 0.005 && kneeAt[1] > 0.005
    legs.push({
      joint, knee: bends ? kneeName : null, x: at[0], y: at[1], z: at[2],
      upper: bends ? at[1] - kneeAt[1] : at[1], lower: bends ? kneeAt[1] : 0, front, walk, trot,
    })
  }
  if (gait === 'quadruped') {
    leg('legBL', null, false, 0, 0)
    leg('legFL', null, true, 0.25, 0.5)
    leg('legBR', null, false, 0.5, 0.5)
    leg('legFR', null, true, 0.75, 1)
  }
  if (!legs.length && gait !== 'hover') {
    leg('legL', 'shinL', false, 0, 0)
    leg('legR', 'shinR', false, 0.5, 0.5)
  }

  const mean = (of: LegShape[], key: 'y' | 'z', otherwise: number) => (of.length ? of.reduce((n, l) => n + (key === 'z' && l.chain ? l.chain.hip[2] : l[key]), 0) / of.length : otherwise)
  const hind = legs.filter((l) => !l.front)
  const front = legs.filter((l) => l.front)
  const hip = mean(hind.length ? hind : front, 'y', height * (gait === 'hover' ? 0.3 : 0.45))
  const hipZ = mean(hind, 'z', 0)
  const head = pivot('head') ?? [0, height * 0.75, 0]
  const halfWide = Math.max(reachOf('body', 0, 1) ?? 0, reachOf('body', 0, -1) ?? 0)
  const forward = Math.max(reachOf('body', 2, 1) ?? 0, reachOf('head', 2, 1) ?? 0)
  const back = reachOf('body', 2, -1) ?? 0
  const belly = -(reachOf('body', 1, -1) ?? 0)
  return {
    gait, height, legs, hip, hipZ,
    radius: clamp(Math.max(halfWide, 0.75 * Math.max(forward, back)), 0.14, 1.1),
    speed: character.speed ?? SPEED[gait],
    length: front.length && hind.length ? Math.max(0, mean(front, 'z', 0) - hipZ) : 0,
    belly: clamp(belly, 0, hip),
    headY: head[1],
    headZ: head[2],
    reach: Math.max(0.05, (reachOf('head', 2, 1) ?? height * 0.15) - head[2]),
    thick: clamp(back, 0.05, height * 0.4),
    joints: names,
    supple: legs.length === 4 && legs.every((l) => l.chain) && names.has('chest'),
    side: (joint) => Math.sign(pivot(joint)?.[0] || (joint.endsWith('R') ? -1 : 1)),
  }
}
