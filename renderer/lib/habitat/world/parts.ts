import * as THREE from 'three'

import type { ThemePart, Vec2 } from '../../../../packages/core/src/habitat-theme'
import { MESHES } from '../../../../packages/core/src/habitat-meshes'
import type { MeshBuffer, Stuff } from './buffer'
import { LEVELS } from './mesh-format'
import { meshOf } from './meshes'
import { clamp, fbm3, hashText, mix, noise3, seeded, smooth } from './noise'
import { cushion, curtain, drape, petal, tube } from './shapes'
import { LEAF_CELLS, SURFACE_DEFAULTS } from './surfaces'
import type { Writing } from './writing'

/** Plain parts: each shape becomes triangles in the object's own space. */

export interface PartOptions {
  /** 1 for something seen close, less when there are many copies. */
  detail: number
  /** For the plain form of an object: parts smaller than this many metres may lose their roundness, and those twice as wide keep more of it. */
  dots?: number
  /** Metres a point at this height leans in a wind of 1. */
  sway?: (y: number) => number
  /** Called once per vertex added. */
  each?: () => void
}

const matrix = new THREE.Matrix4()
const euler = new THREE.Euler()

export function partMatrix(part: ThemePart): THREE.Matrix4 {
  const [x, y, z] = part.turn ?? [0, 0, 0]
  euler.set((x * Math.PI) / 180, (y * Math.PI) / 180, (z * Math.PI) / 180)
  matrix.makeRotationFromEuler(euler)
  if (part.at) matrix.setPosition(part.at[0], part.at[1], part.at[2])
  return matrix
}

/** Which own axes the pattern's u, v and depth follow: v runs along the longest side of wood and the like. */
function grainAxes(size: ArrayLike<number>, directed: boolean): [number, number, number] {
  if (!directed || (size[1] >= size[0] && size[1] >= size[2])) return [0, 1, 2]
  return size[0] >= size[2] ? [1, 0, 2] : [0, 2, 1]
}

export class Shaper {
  private readonly m: Float64Array
  private readonly axes: [number, number, number]
  private readonly shift: [number, number, number]
  private readonly fit: boolean
  private readonly buffer: MeshBuffer
  private readonly part: ThemePart
  private readonly stuff: Stuff
  private readonly options: PartOptions
  constructor(buffer: MeshBuffer, part: ThemePart, stuff: Stuff, options: PartOptions) {
    this.buffer = buffer
    this.part = part
    this.stuff = stuff
    this.options = options
    this.m = Float64Array.from(partMatrix(part).elements)
    this.axes = grainAxes(part.size, SURFACE_DEFAULTS[stuff.surface].directed)
    this.fit = stuff.surface === 'screen'
    const random = seeded(hashText(JSON.stringify([part.at, part.size])))
    // Built patterns keep their courses level; the rest starts anywhere, so two planks differ.
    const loose = !['brick', 'tile', 'screen'].includes(stuff.surface)
    this.shift = loose ? [random(), random(), random()] : this.fit ? [0.5, 0.5, 0.5] : [0, 0, 0]
  }

  start(): number { return this.buffer.count }

  add(x: number, y: number, z: number, nx: number, ny: number, nz: number, occlusion = 1): void {
    const { m, stuff, part, axes, shift } = this
    const own = [x, y, z], facing = [nx, ny, nz]
    const px = m[0] * x + m[4] * y + m[8] * z + m[12]
    const py = m[1] * x + m[5] * y + m[9] * z + m[13]
    const pz = m[2] * x + m[6] * y + m[10] * z + m[14]
    const t = this.fit
      ? [x / part.size[0] + 0.5, y / part.size[1] + 0.5, z / part.size[2] + 0.5]
      : [own[axes[0]] / stuff.grain + shift[0], own[axes[1]] / stuff.grain + shift[1], own[axes[2]] / stuff.grain + shift[2]]
    this.buffer.vertex(
      [px, py, pz],
      [m[0] * nx + m[4] * ny + m[8] * nz, m[1] * nx + m[5] * ny + m[9] * nz, m[2] * nx + m[6] * ny + m[10] * nz],
      t, [facing[axes[0]], facing[axes[1]], facing[axes[2]]], stuff, occlusion, this.options.sway?.(py) ?? 0
    )
    this.options.each?.()
  }

  quads(start: number, across: number, down: number, flip = false): void {
    for (let j = 0; j < down; j++) for (let i = 0; i < across; i++) {
      const a = start + j * (across + 1) + i, b = a + 1, c = a + across + 1, d = c + 1
      if (flip) this.buffer.index.push(a, c, b, b, c, d)
      else this.buffer.index.push(a, b, c, b, d, c)
    }
  }
}

const segments = (width: number, detail: number, least: number, most: number) => Math.round(clamp((7 + 17 * Math.sqrt(width)) * detail, least, most))

/** Narrowing towards the top, as a scale of x and z and how fast it changes. */
const taperAt = (part: ThemePart, y: number): [scale: number, slope: number] => {
  const top = part.taper ?? 1
  // "Top width over bottom width" with `size` as the wider of the two.
  const lo = top > 1 ? 1 / top : 1, hi = top > 1 ? 1 : top
  return [Math.max(0.001, mix(lo, hi, y / part.size[1] + 0.5)), (hi - lo) / part.size[1]]
}
export { taperAt }

function box(s: Shaper, part: ThemePart, detail: number): void {
  const half = part.size.map((v) => v / 2)
  const least = Math.min(...half)
  // No real edge is perfectly sharp; a hair of rounding is what catches the light.
  const r = part.round !== undefined ? part.round * least : Math.min(least * 0.3, 0.008)
  const steps = r <= 0.0005 || detail < 0.45 ? 0 : part.round && detail > 0.7 ? Math.round(clamp(2 + r * 14, 2, 5)) : 1
  const line = (h: number): number[] => {
    if (!steps) return [-h, h]
    const out: number[] = []
    for (let i = 0; i <= steps; i++) out.push(-h + r - r * Math.tan(((1 - i / steps) * Math.PI) / 4))
    for (let i = 0; i <= steps; i++) out.push(h - r + r * Math.tan((i / steps) * (Math.PI / 4)))
    return out
  }
  for (let axis = 0; axis < 3; axis++) for (const side of [-1, 1]) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3
    const us = line(half[u]), vs = line(half[v])
    const start = s.start()
    for (const b of vs) for (const a of us) {
      const p = [0, 0, 0], n = [0, 0, 0]
      p[axis] = side * half[axis]; p[u] = a; p[v] = b
      if (steps) {
        let len = 0
        const inner = p.map((c, i) => clamp(c, -half[i] + r, half[i] - r))
        for (let i = 0; i < 3; i++) { n[i] = p[i] - inner[i]; len += n[i] * n[i] }
        len = Math.sqrt(len) || 1
        for (let i = 0; i < 3; i++) { n[i] /= len; p[i] = inner[i] + n[i] * r }
      } else n[axis] = side
      const [k, slope] = taperAt(part, p[1])
      const ny = n[1] - ((p[0] * n[0] + p[2] * n[2]) * slope) / k
      const l = Math.hypot(n[0], ny, n[2])
      s.add(p[0] * k, p[1], p[2] * k, n[0] / l, ny / l, n[2] / l)
    }
    s.quads(start, us.length - 1, vs.length - 1, side < 0)
  }
}

/** Turns an outline about y; corners sharper than 40 degrees stay sharp. */
function turned(s: Shaper, part: ThemePart, outline: Vec2[], round: number, rough: number): void {
  const [w, h, d] = part.size
  // A step of no length has no direction to face.
  outline = outline.filter((q, i) => i === 0 || Math.hypot(q[0] - outline[i - 1][0], q[1] - outline[i - 1][1]) > 1e-5)
  const normals = outline.slice(1).map((q, i) => {
    const dr = (q[0] - outline[i][0]) * (w / 2), dy = (q[1] - outline[i][1]) * h
    const l = Math.hypot(dr, dy) || 1
    return [dy / l, -dr / l]
  })
  const offset = rough ? (x: number, y: number, z: number) => fbm3(x * 5 / Math.sqrt(w) + 3, y * 1.6 / Math.sqrt(w), z * 5 / Math.sqrt(w), 3) * rough : null
  const ring = (point: Vec2, n: number[]) => {
    const r = point[0]
    for (let i = 0; i <= round; i++) {
      const a = (i / round) * Math.PI * 2, c = Math.sin(a), e = Math.cos(a)
      let x = c * r * (w / 2), z = e * r * (d / 2)
      const y = (point[1] - 0.5) * h
      let nx = c * n[0], ny = n[1], nz = (e * n[0] * w) / d
      if (offset) {
        const k = offset(x, y, z), step = 0.02
        nx -= (offset(x + step, y, z) - k) / step * 0.6; ny -= (offset(x, y + step, z) - k) / step * 0.6; nz -= (offset(x, y, z + step) - k) / step * 0.6
        x += c * k * Math.min(1, r * 3); z += e * k * Math.min(1, r * 3)
      }
      const l = Math.hypot(nx, ny, nz) || 1
      s.add(x, y, z, nx / l, ny / l, nz / l)
    }
  }
  for (let i = 0; i < normals.length; i++) {
    const smoothWith = (j: number) => (j < 0 || j >= normals.length || normals[i][0] * normals[j][0] + normals[i][1] * normals[j][1] < 0.76 ? normals[i] : [normals[i][0] + normals[j][0], normals[i][1] + normals[j][1]])
    const start = s.start()
    for (const [point, n] of [[outline[i], smoothWith(i - 1)], [outline[i + 1], smoothWith(i + 1)]] as [Vec2, number[]][]) {
      const l = Math.hypot(n[0], n[1]) || 1
      ring(point, [n[0] / l, n[1] / l])
    }
    s.quads(start, round, 1)
  }
}

function sphere(s: Shaper, part: ThemePart, detail: number, stretch: number, dot: boolean): void {
  const [w, h, d] = part.size
  const round = segments(Math.max(w, d), detail, dot ? 4 : 7, 36), down = Math.max(dot ? 3 : 5, Math.round(round * 0.6))
  const start = s.start()
  for (let j = 0; j <= down; j++) for (let i = 0; i <= round; i++) {
    const a = (i / round) * Math.PI * 2, b = (j / down) * Math.PI
    const nx = Math.sin(a) * Math.sin(b), ny = -Math.cos(b), nz = Math.cos(a) * Math.sin(b)
    const cap = (h - stretch) / 2
    const y = ny * cap + (j * 2 < down ? -stretch / 2 : j * 2 > down ? stretch / 2 : 0)
    const l = Math.hypot(nx / w, ny / (cap * 2), nz / d)
    s.add((nx * w) / 2, y, (nz * d) / 2, nx / w / l, ny / (cap * 2) / l, nz / d / l)
  }
  s.quads(start, round, down)
}

/** A boulder: a lump cut by a few planes, then weathered. Clipped hedges use the soft half of it. */
function lump(s: Shaper, part: ThemePart, detail: number, cuts: number): void {
  const [w, h, d] = part.size
  const random = seeded(hashText(JSON.stringify([part.at, part.size, part.turn])))
  const planes = Array.from({ length: cuts }, () => {
    const y = random() * 1.7 - 0.7, a = random() * Math.PI * 2, r = Math.sqrt(Math.max(0, 1 - y * y))
    return [Math.cos(a) * r, y, Math.sin(a) * r, 0.62 + random() * 0.3]
  })
  const seed = random() * 90
  const reach = (x: number, y: number, z: number): number => {
    let r = 1
    for (const p of planes) {
      const c = x * p[0] + y * p[1] + z * p[2]
      if (c > 0.05) { const cut = p[3] / c; const k = Math.max(0.09 - Math.abs(r - cut), 0) / 0.09; r = Math.min(r, cut) - k * k * 0.0225 }
    }
    return r * (1 + fbm3(x * 2.3 + seed, y * 2.3, z * 2.3, 3) * (cuts ? 0.16 : 0.22))
  }
  const at = (a: number, b: number): [number, number, number] => {
    const x = Math.sin(a) * Math.sin(b), y = -Math.cos(b), z = Math.cos(a) * Math.sin(b), r = reach(x, y, z)
    return [(x * r * w) / 2, (y * r * h) / 2, (z * r * d) / 2]
  }
  const round = segments(Math.max(w, d) * 1.6, detail, 8, 40), down = Math.max(6, Math.round(round * 0.62))
  const start = s.start()
  for (let j = 0; j <= down; j++) for (let i = 0; i <= round; i++) {
    const a = (i / round) * Math.PI * 2, b = (j / down) * Math.PI, e = 0.02
    const p = at(a, b)
    // Next to the poles the ring collapses; take the slope a little way off.
    const c = clamp(b, 0.12, Math.PI - 0.12)
    const u0 = at(a - e, c), u1 = at(a + e, c), v0 = at(a, c - e), v1 = at(a, c + e)
    const ux = u1[0] - u0[0], uy = u1[1] - u0[1], uz = u1[2] - u0[2], vx = v1[0] - v0[0], vy = v1[1] - v0[1], vz = v1[2] - v0[2]
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    const l = Math.hypot(nx, ny, nz) || 1
    nx /= l; ny /= l; nz /= l
    s.add(p[0], p[1], p[2], nx, ny, nz)
  }
  s.quads(start, round, down)
}

function torus(s: Shaper, part: ThemePart, detail: number): void {
  const [w, h, d] = part.size
  const tube = part.tube ?? 0.3
  const ring = 1 / (1 + tube / 2), thin = 1 - ring
  const round = segments(Math.max(w, d) * 1.4, detail, 10, 44), sides = Math.round(clamp(12 * detail, 5, 14))
  const start = s.start()
  for (let j = 0; j <= sides; j++) for (let i = 0; i <= round; i++) {
    const a = (i / round) * Math.PI * 2, b = (j / sides) * Math.PI * 2
    const r = ring + Math.cos(b) * thin
    const nx = (Math.sin(a) * Math.cos(b)) / w, ny = Math.sin(b) / h, nz = (Math.cos(a) * Math.cos(b)) / d
    const l = Math.hypot(nx, ny, nz)
    s.add((Math.sin(a) * r * w) / 2, (Math.sin(b) * h) / 2, (Math.cos(a) * r * d) / 2, nx / l, ny / l, nz / l)
  }
  s.quads(start, round, sides)
}

/** Sprigs of leaves standing out of an ellipsoid, denser towards its surface. */
function foliage(buffer: MeshBuffer, part: ThemePart, stuff: Stuff, options: PartOptions): void {
  const [w, h, d] = part.size
  const random = seeded(hashText(JSON.stringify([part.at, part.size])))
  const m = partMatrix(part).elements
  const mean = Math.cbrt(w * h * d)
  const blade = stuff.surface === 'grass', petal = !blade && stuff.surface !== 'leaf'
  const share = clamp(options.detail, 0.3, 1)
  const side = clamp(mean * (blade ? 0.75 : petal ? 0.3 : 0.36), 0.035, 0.95) / share ** 0.8
  const area = Math.PI * Math.pow((Math.pow(w * h, 1.6) + Math.pow(w * d, 1.6) + Math.pow(h * d, 1.6)) / 3, 1 / 1.6)
  const count = Math.round(clamp((area / (side * side)) * (blade ? 2.4 : 3.6), 6, 950 * share ** 1.6))
  const cell = blade ? LEAF_CELLS.blade : petal ? LEAF_CELLS.petal : side > 0.5 ? LEAF_CELLS.spray : LEAF_CELLS.broad
  const x = new THREE.Vector3(), y = new THREE.Vector3(), z = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    const v = 1 - (2 * (i + 0.5)) / count, a = i * 2.39996 + random() * 0.6, q = Math.sqrt(1 - v * v)
    const nx = Math.cos(a) * q, nz = Math.sin(a) * q
    // Ragged outline: whole boughs reach further than others.
    const bough = 1 + noise3(nx * 2.1 + w, v * 2.1, nz * 2.1) * 0.16
    const r = (0.5 + 0.5 * Math.pow(random(), 0.42)) * bough
    const cx = (nx * r * w) / 2, cy = (v * r * h) / 2, cz = (nz * r * d) / 2
    if (blade) { y.set(nx * 0.5, 1, nz * 0.5).normalize() } else y.set(nx + (random() - 0.5) * 1.1, v * 0.8 + 0.25 + (random() - 0.5) * 0.9, nz + (random() - 0.5) * 1.1).normalize()
    z.set(nx + (random() - 0.5) * 2.6, v + (random() - 0.5) * 2.2 + 0.2, nz + (random() - 0.5) * 2.6)
    x.crossVectors(y, z).normalize()
    z.crossVectors(x, y)
    const size = side * (0.75 + random() * 0.5)
    const cu = (cell & 1) * 0.5, cv = (cell >> 1) * 0.5
    const tone = random()
    const start = buffer.count
    for (let k = 0; k < 4; k++) {
      const s = (k & 1) - 0.5, t = (k >> 1) - (blade ? 0.5 : 0.35)
      const lx = cx + x.x * s * size + y.x * t * size, ly = cy + x.y * s * size + y.y * t * size, lz = cz + x.z * s * size + y.z * t * size
      // Lit as the round crown it belongs to, bent a little towards the card.
      let ox = lx / (w * w) * mean + z.x * 0.22, oy = ly / (h * h) * mean + z.y * 0.22 + 0.12, oz = lz / (d * d) * mean + z.z * 0.22
      const l = Math.hypot(ox, oy, oz) || 1
      ox /= l; oy /= l; oz /= l
      const depth = Math.hypot(lx / w, ly / h, lz / d) * 2
      const open = smooth(0.2, 1, depth) * mix(0.74, 1, clamp(ly / h + 0.5, 0, 1))
      const py = m[1] * lx + m[5] * ly + m[9] * lz + m[13]
      buffer.vertex(
        [m[0] * lx + m[4] * ly + m[8] * lz + m[12], py, m[2] * lx + m[6] * ly + m[10] * lz + m[14]],
        [m[0] * ox + m[4] * oy + m[8] * oz, m[1] * ox + m[5] * oy + m[9] * oz, m[2] * ox + m[6] * oy + m[10] * oz],
        [cu + (0.01 + (k & 1) * 0.98) * 0.5, cv + (0.01 + (k >> 1) * 0.98) * 0.5, tone], [ox, oy, oz], stuff, open, options.sway?.(py) ?? 0
      )
      options.each?.()
    }
    buffer.index.push(start, start + 1, start + 2, start + 1, start + 3, start + 2)
  }
}

/** `size` is the width before narrowing, so these outlines are given at full width and scaled here. */
function tapered(part: ThemePart, outline: Vec2[]): Vec2[] {
  return outline.map(([r, y]) => [r * taperAt(part, (y - 0.5) * part.size[1])[0], y])
}

const MELTING = new Set(['box', 'sphere', 'capsule', 'cylinder', 'cone', 'torus', 'lathe'])
/** Whether a part can be one body with its neighbours: cloth, leaves and wires cannot. */
export const melts = (part: ThemePart): boolean => part.blend !== undefined && part.blend > 0 && MELTING.has(part.shape)

/** A material a little darker (-1) or lighter (1). */
export function toned(stuff: Stuff, tone = 0): Stuff {
  if (!tone) return stuff
  const shift = (c: number, i: number) => (i === 3 ? c : tone > 0 ? c + (255 - c) * tone * 0.45 : c * (1 + tone * 0.6))
  return { ...stuff, a: stuff.a.map(shift) as Stuff['a'], b: stuff.b.map(shift) as Stuff['b'] }
}

/** Words as large as fit their part, facing +z; the letters are cut out when drawn. */
export function addText(buffer: MeshBuffer, part: ThemePart, stuff: Stuff, writing: Writing, options: PartOptions): void {
  const spot = writing.find(part)
  if (!spot) return
  const [w, h] = part.size, tall = Math.min(h, w / spot.shape), wide = tall * spot.shape
  const m = partMatrix(part).elements, start = buffer.count, own = toned(stuff, part.tone)
  for (let k = 0; k < 4; k++) {
    const u = k & 1, v = k >> 1, x = (u - 0.5) * wide, y = (v - 0.5) * tall
    const py = m[1] * x + m[5] * y + m[13]
    buffer.vertex([m[0] * x + m[4] * y + m[12], py, m[2] * x + m[6] * y + m[14]], [m[8], m[9], m[10]], [spot.x + u * spot.w, spot.y + v * spot.h, 0], [0, 0, 1], own, 1, options.sway?.(py) ?? 0)
  }
  buffer.index.push(start, start + 1, start + 2, start + 1, start + 3, start + 2)
}

/** A shape worked out beforehand: only put in place. */
function ready(buffer: MeshBuffer, part: ThemePart, stuff: Stuff, options: PartOptions): boolean {
  const mesh = meshOf(part.mesh ?? '')
  if (!mesh) return false
  const { position, normal, open, pieces } = mesh, m = partMatrix(part).elements, [w, h, d] = part.size
  const level = mesh.levels[Math.max(0, LEVELS.findIndex((l) => options.detail >= l.from))]
  const directed = SURFACE_DEFAULTS[stuff.surface].directed, random = seeded(hashText(JSON.stringify([part.at, part.size])))
  // Only the vertices this level draws, in the order it draws them.
  const at = new Int32Array(open.length).fill(-1), used: number[] = []
  const start = buffer.count
  for (const v of level) { if (at[v] < 0) { at[v] = start + used.length; used.push(v) } buffer.index.push(at[v]) }
  const own = pieces.map((p) => ({ stuff: toned(stuff, p.tone), axes: directed ? ([[1, 0, 2], [0, 1, 2], [0, 2, 1]] as const)[p.along] : ([0, 1, 2] as const), shift: [random(), random(), random()] }))
  const pieceOf = (v: number) => { let lo = 0, hi = pieces.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (v < pieces[mid].end) hi = mid; else lo = mid + 1 } return own[lo] }
  const spot = [0, 0, 0], facing = [0, 0, 0]
  // Stretched one way, a slope faces less that way.
  const [kx, ky, kz] = MESHES[part.mesh!].size.map((v, i) => v / part.size[i])
  for (const v of used) {
    const x = spot[0] = (position[v * 3] / 65532) * w, y = spot[1] = (position[v * 3 + 1] / 65532) * h, z = spot[2] = (position[v * 3 + 2] / 65532) * d
    let nx = normal[v * 3] * kx, ny = normal[v * 3 + 1] * ky, nz = normal[v * 3 + 2] * kz
    const l = Math.hypot(nx, ny, nz) || 1
    nx = facing[0] = nx / l; ny = facing[1] = ny / l; nz = facing[2] = nz / l
    const { stuff: made, axes, shift } = pieceOf(v), py = m[1] * x + m[5] * y + m[9] * z + m[13]
    buffer.vertex(
      [m[0] * x + m[4] * y + m[8] * z + m[12], py, m[2] * x + m[6] * y + m[10] * z + m[14]],
      [m[0] * nx + m[4] * ny + m[8] * nz, m[1] * nx + m[5] * ny + m[9] * nz, m[2] * nx + m[6] * ny + m[10] * nz],
      [spot[axes[0]] / made.grain + shift[0], spot[axes[1]] / made.grain + shift[1], spot[axes[2]] / made.grain + shift[2]],
      [facing[axes[0]], facing[axes[1]], facing[axes[2]]], made, open[v] / 255, options.sway?.(py) ?? 0
    )
    options.each?.()
  }
  return true
}

export function addPart(buffer: MeshBuffer, part: ThemePart, material: Stuff, options: PartOptions): void {
  const stuff = toned(material, part.tone)
  const [w, h, d] = part.size
  if (part.shape === 'foliage') return foliage(buffer, part, stuff, options)
  if (part.shape === 'mesh') {
    // The file could not be had: something of its size, for as long as that lasts.
    if (!ready(buffer, part, stuff, options)) addPart(buffer, { ...part, shape: 'box', round: 0.5 }, material, options)
    return
  }
  const s = new Shaper(buffer, part, stuff, options)
  const wide = Math.max(w, d)
  const detail = options.dots && wide > options.dots * 2 ? Math.min(1, options.detail * 1.9) : options.detail
  const dot = Math.max(w, h, d) < (options.dots ?? 0)
  switch (part.shape) {
    case 'box': return box(s, part, detail)
    case 'sphere':
      if (stuff.surface === 'stone') return lump(s, part, detail, 11)
      if (stuff.surface === 'leaf' && wide > 0.25) return lump(s, part, detail, 0)
      return sphere(s, part, detail, 0, dot)
    case 'capsule': return sphere(s, part, detail, Math.max(0, h - Math.min(w, d)), dot)
    case 'torus': return torus(s, part, detail)
    case 'tube': return tube(s, part, detail)
    case 'petal': return petal(s, part, detail)
    case 'cushion': return cushion(s, part, detail)
    case 'drape': return drape(s, part, detail)
    case 'curtain': return curtain(s, part, detail)
    case 'lathe': return turned(s, part, part.profile ?? [[1, 0], [1, 1]], segments(wide, detail, 8, 40), 0)
    case 'cylinder': {
      const bark = stuff.surface === 'bark'
      const br = Math.min(0.12, 0.006 / wide), by = Math.min(0.2, 0.006 / h)
      const steps = bark ? Math.round(clamp((h / wide) * 1.5 * detail, 2, 12)) : 0
      const wall: Vec2[] = Array.from({ length: Math.max(0, steps - 1) }, (_, i) => [1, (i + 1) / steps])
      const outline: Vec2[] = detail < 0.45 ? [[0, 0], [1, 0], ...wall, [1, 1], [0, 1]] : [[0, 0], [1 - br * 2, 0], [1, by], ...wall, [1, 1 - by], [1 - br * 2, 1], [0, 1]]
      return turned(s, part, tapered(part, outline), segments(wide * (bark ? 1.6 : 1), detail, wide < (options.dots ?? 0) * 0.3 ? 3 : 6, 40), bark ? wide * 0.2 : 0)
    }
    case 'cone': {
      const steps = stuff.surface === 'leaf' ? 6 : 1
      const wall: Vec2[] = Array.from({ length: steps }, (_, i) => [1 - (i + 1) / steps, (i + 1) / steps])
      return turned(s, part, [[0, 0], [1, 0], ...wall], segments(wide, detail, 7, 36), stuff.surface === 'leaf' || stuff.surface === 'bark' ? wide * 0.12 : 0)
    }
  }
}
