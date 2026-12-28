import type { ThemePart } from '../../../../packages/core/src/habitat-theme'
import { clamp } from './noise'
import { partMatrix } from './parts'

/*
 * Parts with a blend, melted into one surface: a signed distance per part, a
 * smooth union, and surface nets over the grid cells the surface passes through.
 */

/** A joint's parts, and those of its parent so that the two meet without a crease. */
export interface MeltGroup {
  own: ThemePart[]
  parent?: { parts: ThemePart[]; pivot: readonly [number, number, number] }
}

export interface Melted {
  position: Float32Array
  normal: Float32Array
  index: Uint32Array
  /** For each vertex: share of each part, own parts first, then the parent's. */
  shares: Float32Array
  parts: number
  /** For each vertex: 1 = moves with the joint, 0 = with its parent. */
  own: Float32Array
}

interface Field {
  part: ThemePart
  /** World to part, row by row. */
  m: Float64Array
  hx: number
  hy: number
  hz: number
  seam: number
  /** Taken away from the others. */
  cut: boolean
  distance(x: number, y: number, z: number): number
}

function compile(part: ThemePart, cell: number): Field {
  const e = partMatrix(part).elements
  const [ax, ay, az] = part.at ?? [0, 0, 0]
  const m = Float64Array.from([
    e[0], e[1], e[2], -(e[0] * ax + e[1] * ay + e[2] * az),
    e[4], e[5], e[6], -(e[4] * ax + e[5] * ay + e[6] * az),
    e[8], e[9], e[10], -(e[8] * ax + e[9] * ay + e[10] * az),
  ])
  // A cell holds one vertex: where both sides of a thin part share it, they collapse.
  const [hx, hy, hz] = part.size.map((v) => Math.max(v / 2, cell * 1.15))
  const narrow = Math.min(hx, hz), flat = Math.min(hx, hy, hz)
  const sx = narrow / hx, sz = narrow / hz
  const top = part.taper ?? 1
  const lo = top > 1 ? 1 / top : 1, hi = top > 1 ? 1 : top
  const narrowing = (y: number) => Math.max(0.05, lo + (hi - lo) * clamp(y / (2 * hy) + 0.5, 0, 1))

  const ellipsoid = (x: number, y: number, z: number) => {
    const a = x / hx, b = y / hy, c = z / hz
    const k0 = Math.sqrt(a * a + b * b + c * c)
    if (k0 < 1e-4) return -flat
    const p = a / hx, q = b / hy, r = c / hz
    return (k0 * (k0 - 1)) / Math.sqrt(p * p + q * q + r * r)
  }
  const roundBox = (x: number, y: number, z: number, wx: number, wy: number, wz: number, r: number) => {
    const qx = Math.abs(x) - wx + r, qy = Math.abs(y) - wy + r, qz = Math.abs(z) - wz + r
    const ox = Math.max(qx, 0), oy = Math.max(qy, 0), oz = Math.max(qz, 0)
    return Math.sqrt(ox * ox + oy * oy + oz * oz) + Math.min(Math.max(qx, qy, qz), 0) - r
  }
  const pillar = (x: number, y: number, z: number, radius: number) => {
    const r = Math.min(cell, narrow * 0.4, hy * 0.4)
    const dr = Math.sqrt(x * x + z * z) - radius + r, dy = Math.abs(y) - hy + r
    const a = Math.max(dr, 0), b = Math.max(dy, 0)
    return Math.sqrt(a * a + b * b) + Math.min(Math.max(dr, dy), 0) - r
  }

  let distance: Field['distance']
  switch (part.shape) {
    case 'box': {
      const r = Math.min(flat, Math.max(cell * 0.6, (part.round ?? 0.2) * flat))
      distance = (x, y, z) => { const k = narrowing(y); return roundBox(x / k, y, z / k, hx, hy, hz, r) * k }
      break
    }
    case 'capsule': {
      const stem = Math.max(0, hy - narrow)
      distance = stem === 0 ? ellipsoid : (x, y, z) => {
        const k = narrowing(y), a = x * sx, c = z * sz, b = y - clamp(y, -stem, stem)
        return (Math.sqrt(a * a + b * b + c * c) - narrow * k) * (part.taper === undefined ? 1 : 0.9)
      }
      break
    }
    case 'cylinder': distance = (x, y, z) => pillar(x * sx, y, z * sz, narrow * narrowing(y)); break
    case 'cone': {
      // A tip finer than the grid would come and go along it.
      const tip = cell * 1.15, r = Math.min(cell, flat * 0.4)
      distance = (x, y, z) => {
        const t = clamp(0.5 - y / (2 * hy), 0, 1), rx = Math.max(hx * t, tip), rz = Math.max(hz * t, tip)
        const a = x / rx, c = z / rz
        const dr = (Math.sqrt(a * a + c * c) - 1) * Math.min(rx, rz) + r, dy = Math.abs(y) - hy + r
        const p = Math.max(dr, 0), q = Math.max(dy, 0)
        return (Math.sqrt(p * p + q * q) + Math.min(Math.max(dr, dy), 0) - r) * 0.85
      }
      break
    }
    case 'torus': {
      const ratio = part.tube ?? 0.3, ring = narrow / (1 + ratio / 2), thin = Math.max(narrow - ring, cell * 1.15), sy = thin / hy
      distance = (x, y, z) => { const r = Math.sqrt(x * sx * x * sx + z * sz * z * sz) - ring; return Math.sqrt(r * r + y * sy * y * sy) - thin }
      break
    }
    case 'lathe': {
      const line = part.profile ?? [[1, 0], [1, 1]]
      distance = (x, y, z) => {
        const a = x * sx, c = z * sz, t = clamp(y / (2 * hy) + 0.5, 0, 1)
        let i = 0
        while (i < line.length - 2 && line[i + 1][1] < t) i++
        const span = line[i + 1][1] - line[i][1]
        const r = line[i][0] + (line[i + 1][0] - line[i][0]) * clamp(span > 1e-6 ? (t - line[i][1]) / span : 1, 0, 1)
        return pillar(a, y, c, Math.max(0.02, r) * narrow) * 0.8
      }
      break
    }
    default: distance = ellipsoid
  }
  return {
    part, m, hx, hy, hz, cut: !!part.cut, seam: Math.max(part.blend ?? 0, 1e-4),
    distance: (x, y, z) => distance(m[0] * x + m[1] * y + m[2] * z + m[3], m[4] * x + m[5] * y + m[6] * z + m[7], m[8] * x + m[9] * y + m[10] * z + m[11]),
  }
}

const join = (a: number, b: number, k: number) => {
  const h = k - Math.abs(a - b)
  return h <= 0 ? Math.min(a, b) : Math.min(a, b) - (h * h) / (4 * k)
}

/** Smooth union of the listed fields, less those that cut, which come last. */
function union(fields: Field[], list: ArrayLike<number>, n: number, x: number, y: number, z: number): number {
  let d = 1e9, k = 0
  for (let i = 0; i < n; i++) {
    const f = fields[list[i]], own = f.distance(x, y, z)
    if (f.cut) { d = -join(-d, own, f.seam); continue }
    if (d > 1e8) { d = own; k = f.seam; continue }
    const seam = (k + f.seam) / 2
    if (own < d) k = f.seam
    d = join(d, own, seam)
  }
  return d
}

/** Rough surface of a set of parts in square metres, to spread a triangle budget. */
export function meltArea(parts: ThemePart[]): number {
  let sum = 0
  for (const { size: [w, h, d], cut } of parts) if (!cut) sum += Math.PI * Math.cbrt(((w * h) ** 1.6 + (w * d) ** 1.6 + (h * d) ** 1.6) / 3) ** (3 / 1.6)
  return sum * 0.7
}

const cache = new Map<string, Melted>()

export function melt(group: MeltGroup, cell: number): Melted {
  const key = JSON.stringify([cell, group.own.map(shapeOnly), group.parent && [group.parent.pivot, group.parent.parts.map(shapeOnly)]])
  const known = cache.get(key)
  if (known) { cache.delete(key); cache.set(key, known); return known }
  const made = compute(group, cell)
  cache.set(key, made)
  if (cache.size > 240) cache.delete(cache.keys().next().value as string)
  return made
}

/** What the surface depends on; a new colour needs no new surface. */
const shapeOnly = ({ shape, size, at, turn, round, taper, tube, profile, blend, cut }: ThemePart) => [shape, size, at, turn, round, taper, tube, profile, blend, cut]

function compute(group: MeltGroup, cell: number): Melted {
  const own = group.own.map((part) => compile(part, cell))
  const parent = group.parent?.parts.map((part) => compile(part, cell)) ?? []
  const fields = [...own, ...parent]
  const pivot = group.parent?.pivot ?? [0, 0, 0]
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]
  let seam = 0
  for (const f of own) {
    if (f.cut) continue
    const at = f.part.at ?? [0, 0, 0]
    seam = Math.max(seam, f.seam)
    for (let i = 0; i < 3; i++) {
      const r = Math.abs(f.m[i]) * f.hx + Math.abs(f.m[4 + i]) * f.hy + Math.abs(f.m[8 + i]) * f.hz
      lo[i] = Math.min(lo[i], at[i] - r); hi[i] = Math.max(hi[i], at[i] + r)
    }
  }
  const extent = Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2])
  // The two joints melt only round the pivot: further out an arm may rest on a hip without growing into it.
  const crease = parent.length ? Math.max(seam, 0.02 * extent) : 0
  const near = Math.max(crease * 2, extent * 0.22), far = near * 1.9
  // Every further part that overlaps lifts the surface again; together they stay below one seam.
  const pad = seam + crease * 0.25 + cell * 2.5
  const nx = Math.ceil((hi[0] - lo[0] + pad * 2) / cell) + 1
  const ny = Math.ceil((hi[1] - lo[1] + pad * 2) / cell) + 1
  const nz = Math.ceil((hi[2] - lo[2] + pad * 2) / cell) + 1
  const ox = lo[0] - pad, oy = lo[1] - pad, oz = lo[2] - pad

  const creaseAt = (x: number, y: number, z: number) => {
    const r = Math.sqrt((x - pivot[0]) ** 2 + (y - pivot[1]) ** 2 + (z - pivot[2]) ** 2)
    return r <= near ? crease : r >= far ? 0 : (crease * (far - r)) / (far - near)
  }
  const cutsLast = (list: Int16Array) => list.sort((a, b) => Number(fields[a].cut) - Number(fields[b].cut) || a - b)
  const ownList = cutsLast(Int16Array.from(own, (_, i) => i)), parentList = cutsLast(Int16Array.from(parent, (_, i) => own.length + i))
  const cuts = fields.flatMap((f, i) => (f.cut ? [i] : []))
  const someOwn = new Int16Array(own.length), someParent = new Int16Array(parent.length)
  let nOwn = 0, nParent = 0
  const sample = (x: number, y: number, z: number): number => {
    const a = union(fields, someOwn, nOwn, x, y, z)
    if (!nParent) return a
    const b = union(fields, someParent, nParent, x, y, z)
    const k = creaseAt(x, y, z)
    return k > 1e-5 ? join(a, b, k) : Math.min(a, b)
  }

  // Blocks of the grid the surface cannot reach are only given their sign.
  const B = 6
  const grid = new Float32Array(nx * ny * nz)
  const blockLists = new Map<number, [Int16Array, Int16Array]>()
  const bx = Math.ceil(nx / B), by = Math.ceil(ny / B), bz = Math.ceil(nz / B)
  const radius = (B * cell * Math.sqrt(3)) / 2
  const pick = (from: Int16Array, into: Int16Array, x: number, y: number, z: number): number => {
    let least = 1e9
    const d = distances
    for (let i = 0; i < from.length; i++) { d[i] = fields[from[i]].distance(x, y, z); if (!fields[from[i]].cut) least = Math.min(least, d[i]) }
    let n = 0
    // A cut counts where it reaches as near to the surface as the parts do.
    for (let i = 0; i < from.length; i++) if (d[i] < (fields[from[i]].cut ? -least : least) + radius * 2.6 + fields[from[i]].seam) into[n++] = from[i]
    return n
  }
  const distances = new Float64Array(fields.length)
  for (let k = 0; k < bz; k++) for (let j = 0; j < by; j++) for (let i = 0; i < bx; i++) {
    const cx = ox + (i + 0.5) * B * cell, cy = oy + (j + 0.5) * B * cell, cz = oz + (k + 0.5) * B * cell
    nOwn = pick(ownList, someOwn, cx, cy, cz)
    nParent = parent.length ? pick(parentList, someParent, cx, cy, cz) : 0
    const middle = sample(cx, cy, cz)
    const skip = Math.abs(middle) > radius * 1.7
    if (!skip) blockLists.set(i + bx * (j + by * k), [someOwn.slice(0, nOwn), someParent.slice(0, nParent)])
    for (let z = k * B; z < Math.min(nz, k * B + B); z++) for (let y = j * B; y < Math.min(ny, j * B + B); y++) for (let x = i * B; x < Math.min(nx, i * B + B); x++) {
      grid[x + nx * (y + ny * z)] = skip ? middle : sample(ox + x * cell, oy + y * cell, oz + z * cell)
    }
  }

  const useLists = (x: number, y: number, z: number) => {
    const key = clamp(Math.floor((x - ox) / cell / B), 0, bx - 1) + bx * (clamp(Math.floor((y - oy) / cell / B), 0, by - 1) + by * clamp(Math.floor((z - oz) / cell / B), 0, bz - 1))
    const lists = blockLists.get(key)
    if (lists) {
      someOwn.set(lists[0]); nOwn = lists[0].length
      someParent.set(lists[1]); nParent = lists[1].length
    } else { someOwn.set(ownList); nOwn = own.length; someParent.set(parentList); nParent = parent.length }
  }

  const ids = new Int32Array(grid.length).fill(-1)
  const position: number[] = [], normal: number[] = [], shares: number[] = [], mine: number[] = [], index: number[] = []
  const stride = [1, nx, nx * ny]
  const e = cell * 0.35
  const g = [0, 0, 0]
  let middle = 0
  const slope = (x: number, y: number, z: number) => {
    // Four corners of a tetrahedron give the slope and, averaged, the distance itself.
    const a = sample(x + e, y - e, z - e), b = sample(x - e, y - e, z + e), c = sample(x - e, y + e, z - e), d = sample(x + e, y + e, z + e)
    g[0] = a - b - c + d; g[1] = c + d - a - b; g[2] = b + d - a - c
    middle = (a + b + c + d) / 4
    return Math.sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]) || 1
  }
  for (let z = 0; z < nz - 1; z++) for (let y = 0; y < ny - 1; y++) for (let x = 0; x < nx - 1; x++) {
    const c = x + nx * (y + ny * z)
    let inside = 0
    for (let i = 0; i < 8; i++) if (grid[c + (i & 1) + ((i >> 1) & 1) * nx + (i >> 2) * nx * ny] < 0) inside |= 1 << i
    if (inside === 0 || inside === 255) continue
    let px = 0, py = 0, pz = 0, n = 0
    for (let axis = 0; axis < 3; axis++) for (let i = 0; i < 4; i++) {
      const u = (axis + 1) % 3, v = (axis + 2) % 3
      const corner = [0, 0, 0]
      corner[u] = i & 1; corner[v] = i >> 1
      const p = c + corner[0] + corner[1] * nx + corner[2] * nx * ny
      const a = grid[p], b = grid[p + stride[axis]]
      if (a < 0 === b < 0) continue
      corner[axis] = a / (a - b)
      px += corner[0]; py += corner[1]; pz += corner[2]; n++
    }
    let wx = ox + (x + px / n) * cell, wy = oy + (y + py / n) * cell, wz = oz + (z + pz / n) * cell
    useLists(wx, wy, wz)
    // One step onto the true surface smooths out the grid.
    const len = slope(wx, wy, wz), d = clamp((middle * 4 * e) / len, -cell * 0.6, cell * 0.6)
    wx -= (g[0] / len) * d; wy -= (g[1] / len) * d; wz -= (g[2] / len) * d
    ids[c] = position.length / 3
    position.push(wx, wy, wz)
    normal.push(g[0] / len, g[1] / len, g[2] / len)

    let least = 1e9
    for (let i = 0; i < fields.length; i++) { distances[i] = fields[i].distance(wx, wy, wz); if (!fields[i].cut) least = Math.min(least, distances[i]) }
    let total = 0
    let left = 1
    for (const i of cuts) {
      // How much of the surface here is the wall of the hollow.
      const t = clamp(0.5 + (0.5 * (-distances[i] - least)) / Math.max(fields[i].seam, cell * 0.5), 0, 1)
      distances[i] = left * t; left -= distances[i]
    }
    for (let i = 0; i < fields.length; i++) if (!fields[i].cut) total += distances[i] = Math.exp((-9 * (distances[i] - least)) / Math.max(fields[i].seam, cell * 0.5))
    for (let i = 0; i < fields.length; i++) shares.push(fields[i].cut ? distances[i] : (distances[i] / total) * left)
    if (parent.length) {
      const a = union(fields, ownList, own.length, wx, wy, wz), b = union(fields, parentList, parent.length, wx, wy, wz)
      const k = Math.max(creaseAt(wx, wy, wz), cell * 0.25)
      const t = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1)
      mine.push(t * t * (3 - 2 * t))
    } else mine.push(1)
  }
  for (let z = 1; z < nz - 1; z++) for (let y = 1; y < ny - 1; y++) for (let x = 1; x < nx - 1; x++) {
    const c = x + nx * (y + ny * z)
    for (let axis = 0; axis < 3; axis++) {
      const a = grid[c] < 0, b = grid[c + stride[axis]] < 0
      if (a === b) continue
      const u = stride[(axis + 1) % 3], v = stride[(axis + 2) % 3]
      const q = [ids[c - u - v], ids[c - v], ids[c], ids[c - u]]
      // The parent draws its own skin; keep only what the joint takes part in.
      if (parent.length && Math.max(mine[q[0]], mine[q[1]], mine[q[2]], mine[q[3]]) < 0.01) continue
      if (a) index.push(q[0], q[1], q[2], q[0], q[2], q[3])
      else index.push(q[0], q[2], q[1], q[0], q[3], q[2])
    }
  }

  // Close up the vertices the parent's skin left behind.
  const renamed = new Int32Array(position.length / 3).fill(-1)
  const kept: number[] = []
  for (const i of index) if (renamed[i] < 0) { renamed[i] = kept.length; kept.push(i) }
  const n = fields.length
  const out: Melted = {
    position: new Float32Array(kept.length * 3), normal: new Float32Array(kept.length * 3), shares: new Float32Array(kept.length * n),
    own: Float32Array.from(kept, (i) => mine[i]), index: Uint32Array.from(index, (i) => renamed[i]), parts: n,
  }
  kept.forEach((i, to) => {
    for (let k = 0; k < 3; k++) { out.position[to * 3 + k] = position[i * 3 + k]; out.normal[to * 3 + k] = normal[i * 3 + k] }
    for (let k = 0; k < n; k++) out.shares[to * n + k] = shares[i * n + k]
  })
  return out
}
