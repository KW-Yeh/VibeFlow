import * as THREE from 'three'

import type { ThemePart } from '../../../../packages/core/src/habitat-theme'
import { clamp, mix, noise3, smooth } from './noise'
import type { Shaper } from './parts'

/* Shapes that bend: wires, petals and cloth. Each fills its part's `size`, like the plain ones. */

type Point = [number, number, number]

/** A sheet over u and v from 0 to 1, facing du x dv; `thick` gives it a back that far behind its front. */
function sheet(s: Shaper, across: number, down: number, at: (u: number, v: number) => Point, open: (u: number, v: number) => number = () => 1, thick = 0): void {
  const e = 0.004
  for (const back of thick > 0 ? [false, true] : [false]) {
    const start = s.start()
    for (let j = 0; j <= down; j++) for (let i = 0; i <= across; i++) {
      const u = i / across, v = j / down, p = at(u, v)
      const a = at(Math.max(0, u - e), v), b = at(Math.min(1, u + e), v), c = at(u, Math.max(0, v - e)), d = at(u, Math.min(1, v + e))
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - c[0], vy = d[1] - c[1], vz = d[2] - c[2]
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
      const l = Math.hypot(nx, ny, nz)
      if (l < 1e-12) { nx = 0; ny = 0; nz = 1 } else { nx /= l; ny /= l; nz /= l }
      if (back) s.add(p[0] - nx * thick, p[1] - ny * thick, p[2] - nz * thick, -nx, -ny, -nz, open(u, v) * 0.85)
      else s.add(p[0], p[1], p[2], nx, ny, nz, open(u, v))
    }
    s.quads(start, across, down, back)
  }
}

export function tube(s: Shaper, part: ThemePart, detail: number): void {
  const [w, h, d] = part.size
  const points = (part.path ?? [[0, -0.5, 0], [0, 0.5, 0]]).map(([x, y, z]) => new THREE.Vector3(x * w, y * h, z * d))
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal')
  const radius = (part.thick ?? Math.min(w, h, d)) / 2
  const long = curve.getLength()
  const steps = points.length === 2 ? 1 : Math.round(clamp((points.length - 1) * 6 * detail, points.length, 48))
  const sides = Math.round(clamp((5 + Math.sqrt(radius) * 22) * detail, 4, 14))
  const { normals, binormals } = curve.computeFrenetFrames(steps, false)
  const along = Array.from({ length: steps + 1 }, (_, i) => curve.getPointAt(i / steps))
  const start = s.start()
  const cap = Math.min(0.5, radius / Math.max(long, 1e-4))
  const n = new THREE.Vector3(), t = new THREE.Vector3()
  // Rounded ends: one more ring closed to a point on either side.
  for (let j = -1; j <= steps + 1; j++) {
    const i = clamp(j, 0, steps), end = j < 0 || j > steps
    const r = end ? 0.0001 : radius * mix(1, Math.min(part.taper ?? 1, 1), i / steps)
    curve.getTangentAt(i / steps, t)
    const p = along[i]
    const push = j < 0 ? -radius * 0.5 * Math.min(1, cap * 8) : j > steps ? radius * 0.5 * Math.min(1, part.taper ?? 1) : 0
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2
      n.copy(normals[i]).multiplyScalar(Math.cos(a)).addScaledVector(binormals[i], Math.sin(a))
      const x = p.x + n.x * r + t.x * push, y = p.y + n.y * r + t.y * push, z = p.z + n.z * r + t.z * push
      if (end) n.multiplyScalar(0.3).addScaledVector(t, j < 0 ? -1 : 1).normalize()
      s.add(x, y, z, n.x, n.y, n.z)
    }
  }
  s.quads(start, sides, steps + 2)
}

/** Foot at the bottom, tip at the top, leaning over towards +z; its cupped side looks up. */
export function petal(s: Shaper, part: ThemePart, detail: number): void {
  const [w, h, d] = part.size
  const round = part.round ?? 0.5
  const half = (v: number) => (w / 2) * Math.max(0.03, Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(clamp(v, 0.0001, 0.9999), mix(0.75, 1.5, round)))), mix(1.1, 0.6, round)))
  const at = (u: number, v: number): Point => {
    const x = (u - 0.5) * 2, k = half(v), len = Math.hypot(h, 2 * d * v), cup = k * 0.42 * x * x
    return [-x * k, (v - 0.5) * h + (cup * 2 * d * v) / len, (v * v - 0.5) * d - (cup * h) / len]
  }
  const big = Math.max(w, h)
  sheet(s, detail < 0.5 ? 2 : big > 0.2 ? 6 : 4, Math.round(clamp((big > 0.2 ? 9 : 6) * detail, 2, 9)), at, (_u, v) => mix(0.62, 1, smooth(0, 0.45, v)), Math.min(0.002, w * 0.02))
}

/** Puffed up, pinched at the corners, dented in the middle; `folds` quilts it in that many squares a side. */
export function cushion(s: Shaper, part: ThemePart, detail: number): void {
  const [w, h, d] = part.size
  const quilt = part.folds ?? 0
  const seed = (part.at?.[0] ?? 0) * 3.1 + (part.at?.[2] ?? 0) * 1.7
  const across = Math.round(clamp(Math.max(18, quilt * 7) * detail, 6, 72)), down = across
  const corner = 1 - 0.55 * (part.round ?? 0.5)
  for (const side of [1, -1]) {
    const at = (u: number, v: number): Point => {
      // More points near the rim, where it turns.
      const ease = (t: number) => { const c = t * 2 - 1; return Math.sign(c) * (1 - Math.pow(1 - Math.abs(c), 1.7)) }
      const x = ease(u), z = ease(v)
      const rim = Math.max(Math.abs(x), Math.abs(z)), both = x * x * z * z
      let y = Math.pow(Math.max(0, 1 - Math.pow(rim, 5)), 0.5) * (1 - 0.45 * both)
      if (side > 0) {
        if (quilt) {
          const cell = (t: number) => Math.abs(Math.sin((t * 0.5 + 0.5) * quilt * Math.PI))
          y *= 0.72 + 0.28 * Math.pow(cell(x) * cell(z), 0.35)
        } else y *= 1 - 0.18 * Math.exp(-(x * x + z * z) * 7)
        y *= 1 + 0.12 * noise3(x * 2.4 + seed, z * 2.4, 1.3)
      }
      const inward = 1 - (1 - corner) * 0.2 * both - 0.03 * (1 - rim)
      return [x * inward * (w / 2), side * y * (h / 2), z * inward * (d / 2) * side]
    }
    sheet(s, across, down, (u, v) => at(v, u), undefined)
  }
}

/** A cloth lying on its own flat top and falling in folds to its full width. */
export function drape(s: Shaper, part: ThemePart, detail: number): void {
  const [w, h, d] = part.size
  const top = Math.min(part.taper ?? 0.8, 1), folds = part.folds ?? 16
  const tw = w * top, td = d - (w - tw > d * 0.9 ? d * (1 - top) : w - tw)
  const r = Math.min(tw, td) * 0.5 * clamp(part.round ?? 0.2, 0.04, 1)
  const sideX = tw - 2 * r, sideZ = td - 2 * r, bend = (Math.PI / 2) * r, round = 2 * (sideX + sideZ) + 4 * bend
  /** The rim of the top: a point and the way out from it. */
  const rim = (u: number): [number, number, number, number] => {
    let k = u * round
    const legs: [number, number, number, number][] = [[sideZ, tw / 2, -1, 0], [sideX, td / 2, -1, 1], [sideZ, tw / 2, -1, 2], [sideX, td / 2, -1, 3]]
    for (const [side, out, , quarter] of legs) {
      const a = (quarter * Math.PI) / 2, c = Math.cos(a), q = Math.sin(a)
      const spin = (x: number, z: number, nx: number, nz: number): [number, number, number, number] => [x * c - z * q, x * q + z * c, nx * c - nz * q, nx * q + nz * c]
      if (k <= side) return spin(out, k - side / 2, 1, 0)
      k -= side
      if (k <= bend || quarter === 3) { const b = Math.min(k, bend) / r; return spin(out - r + Math.cos(b) * r, side / 2 + Math.sin(b) * r, Math.cos(b), Math.sin(b)) }
      k -= bend
    }
    return [tw / 2, 0, 1, 0]
  }
  const flare = (w - tw) / 2
  const at = (u: number, v: number): Point => {
    const [x, z, nx, nz] = rim(u)
    const lie = 0.25
    if (v < lie) { const k = v / lie; return [x * k, h / 2 + noise3(x * k * 3, 1.7, z * k * 3) * Math.min(0.012, h * 0.04), z * k] }
    const t = (v - lie) / (1 - lie)
    // Over the edge first, then down; the hem swings out in folds of unequal width.
    const wave = Math.sin(u * folds * Math.PI * 2 + 1.3 * Math.sin(u * Math.PI * 4 + 1)) * 0.5 + 0.5
    const out = flare * (1 - Math.pow(1 - t, 2.2)) * mix(0.55, 1, mix(1, wave, smooth(0.05, 0.6, t)))
    const drop = Math.pow(t, 1.15)
    return [x + nx * out, h / 2 - h * drop, z + nz * out]
  }
  const rounds = Math.round(clamp(Math.max(24, folds * 7) * detail, 12, 220))
  sheet(s, rounds, Math.round(clamp(15 * detail, 6, 16)), at, (u, v) => (v < 0.3 ? 1 : mix(1, 0.62 + 0.38 * (Math.sin(u * folds * Math.PI * 2 + 1.3 * Math.sin(u * Math.PI * 4 + 1)) * 0.5 + 0.5), smooth(0.3, 0.7, v))))
}

/** Hung from its top edge, in folds that open towards the hem. */
export function curtain(s: Shaper, part: ThemePart, detail: number): void {
  const [w, h, d] = part.size
  const folds = part.folds ?? Math.max(3, Math.round(w / 0.14)), wide = part.taper ?? 1
  const at = (u: number, v: number): Point => {
    const lean = Math.sin(v * 3 + u * 5) * 0.5
    const a = u * folds * Math.PI * 2 + lean * 0.5 + 0.8 * Math.sin(u * 7.3)
    const scale = mix(1, wide, v)
    return [(u - 0.5) * w * scale + Math.sin(a * 2) * (d * 0.12), h / 2 - v * h, Math.sin(a) * (d / 2) * (0.55 + 0.45 * v)]
  }
  sheet(s, Math.round(clamp(folds * 8 * detail, 8, 180)), Math.round(clamp(8 * detail, 2, 10)), (u, v) => at(1 - u, v), (u) => 0.72 + 0.28 * (Math.sin((1 - u) * folds * Math.PI * 2 + 0.8 * Math.sin((1 - u) * 7.3)) * 0.5 + 0.5), 0.003)
}
