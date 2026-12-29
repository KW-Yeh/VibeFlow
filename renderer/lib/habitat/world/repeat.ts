import * as THREE from 'three'

import type { ThemePart, Vec3 } from '../../../../packages/core/src/habitat-theme'
import { hashText, seeded } from './noise'

/* Rows, rounds and stacks: one part of a theme written once and drawn many times. */

const euler = new THREE.Euler(), turn = new THREE.Quaternion(), whirl = new THREE.Quaternion(), at = new THREE.Vector3(), move = new THREE.Vector3()
const UP = new THREE.Vector3(0, 1, 0)
const RAD = Math.PI / 180

/** Every copy as a part of its own, without `repeat`. */
export function expandParts(parts: readonly ThemePart[]): ThemePart[] {
  return parts.flatMap((part) => (part.repeat?.length ? copies(part) : [part]))
}

function copies(part: ThemePart): ThemePart[] {
  const { repeat = [], vary = 0, ...plain } = part
  const random = seeded(hashText(JSON.stringify([part.at, part.size, part.material])))
  const out: ThemePart[] = []
  const place = (index: number[]) => {
    const [x, y, z] = part.turn ?? [0, 0, 0]
    turn.setFromEuler(euler.set(x * RAD, y * RAD, z * RAD))
    move.set(0, 0, 0)
    let spin = 0
    repeat.forEach((r, i) => {
      // An odd row starts a little further along the first repeat.
      const shift = i === 0 ? repeat.reduce((sum, other, k) => sum + (k > 0 && other.stagger && index[k] % 2 ? other.stagger : 0), 0) : 0
      if (r.step) move.addScaledVector(at.set(...r.step), index[i] + shift)
      spin += (r.spin ?? 0) * index[i]
    })
    const loose = () => (random() - 0.5) * 2 * vary
    const slack = (v: number) => loose() * Math.min(v, 0.4) * 0.05
    const size = part.size.map((v) => v + slack(v)) as Vec3
    if (vary) {
      // A long board neither slides nor swings as far as a tile.
      const swing = Math.min(1, 0.35 / Math.max(...part.size)) ** 1.5
      move.add(at.set(slack(part.size[0]), slack(part.size[1]), slack(part.size[2])))
      turn.multiply(whirl.setFromEuler(euler.set(loose() * 0.05 * swing, loose() * 0.07 * swing, loose() * 0.05 * swing)))
      turn.normalize()
    }
    const [ox, oy, oz] = part.at ?? [0, 0, 0]
    whirl.setFromEuler(euler.set(x * RAD, y * RAD, z * RAD))
    at.set(ox, oy, oz).add(move.applyQuaternion(whirl))
    whirl.setFromAxisAngle(UP, spin * RAD)
    at.applyQuaternion(whirl)
    euler.setFromQuaternion(whirl.multiply(turn))
    out.push({
      ...plain, size, at: [at.x, at.y, at.z], turn: [euler.x / RAD, euler.y / RAD, euler.z / RAD],
      ...(vary || part.tone ? { tone: Math.max(-1, Math.min(1, (part.tone ?? 0) + loose() * 0.45)) } : {}),
    })
  }
  const walk = (level: number, index: number[]) => {
    if (level < 0) return place(index)
    for (let i = 0; i < repeat[level].count; i++) { index[level] = i; walk(level - 1, index) }
  }
  walk(repeat.length - 1, repeat.map(() => 0))
  return out
}
