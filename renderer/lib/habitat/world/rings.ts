import type { ThemeLimb, ThemeSkin, Vec3 } from '../../../../packages/core/src/habitat-theme'

/*
 * A body made the way a modeller makes one: rings of points round every limb,
 * joined into squares. A limb grows out of an opening in another one, so rings
 * run round its root too, and the whole is one closed surface. It is rounded off
 * by Catmull-Clark subdivision, which keeps every ring a ring. Pure, so that a
 * body is tested without drawing it.
 */

export interface RingSkin {
  position: Float32Array
  normal: Float32Array
  /** Triangles, finest first; every level uses the same points. Hair grows from the second: a coat is the skin many times over. */
  levels: number[][]
  /** Joints and materials as they are numbered in `weights` and `shares`. */
  joints: string[]
  materials: string[]
  /** For each point: how much each joint moves it, adding up to 1. */
  weights: Float32Array
  /** For each point: how much of each material it is, adding up to 1. */
  shares: Float32Array
  /** For each point: metres across the limb where it is thinnest. */
  thin: Float32Array
  /** For each point: 1 in the open, less in a hollow or a crease. */
  open: Float32Array
  /** Only asked for when the body has a picture of its own (`skin.coat`). */
  chart?: Chart
}

/** Another surface this one is laid onto once it is rounded off, and whose colours it takes. */
export interface Wrap {
  /** Only to see how it will fit: a round less of rounding off. */
  draft?: boolean
  materials: string[]
  settle(at: Vec3[], near: number[][], weights: (i: number) => ArrayLike<number>, joints: string[], rounds: number): void
  shares(at: Vec3, weights: ArrayLike<number>, joints: string[]): number[]
}

type V = readonly [number, number, number]
const sub = (a: V, b: V): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V, b: V): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const apart = (a: V, b: V) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const smooth = (t: number) => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k) }

const right = (name: string) => name.replace(/L$/, 'R')
const flip = (at: Vec3): Vec3 => [-at[0], at[1], at[2]]

/** Every limb as it is built: a mirrored one twice, its right side under its own joints. */
export function wholeLimbs(skin: ThemeSkin): { limb: ThemeLimb; from?: number; to?: number }[] {
  const out: { limb: ThemeLimb; from?: number; to?: number }[] = []
  /** Where a limb of the theme ended up. */
  const place: number[] = []
  for (const limb of skin.limbs) {
    const from = limb.from === undefined ? undefined : place[limb.from], to = limb.to === undefined ? undefined : place[limb.to]
    place.push(out.length)
    out.push({ limb, from, to })
    // What grows from a mirrored limb grows from its right side too.
    const twin = (n?: number, host?: number) => (n !== undefined && skin.limbs[host!].mirror ? n + 1 : n)
    if (limb.mirror) out.push({ limb: { ...limb, joints: limb.joints.map(right), rings: limb.rings.map((r) => ({ ...r, at: flip(r.at) })) }, from: twin(from, limb.from), to: twin(to, limb.to) })
  }
  return out
}

/** How many points each ring of a limb has: as many as the opening it grows from has round it. */
export const pointsRound = (limb: ThemeLimb): number => (limb.open ? 2 * (limb.open[0] + limb.open[1]) : limb.around ?? 16)

/** `uv`: for each square the places of its corners on the picture of the body, eight numbers. */
interface Cage { at: Vec3[]; traits: Float64Array[]; faces: number[][]; uv: number[][] }

/** The body laid out flat. A point where two charts meet is there once for each. */
export interface Chart {
  uv: Float32Array
  /** The point of the body each of these is. */
  of: Int32Array
  /** As in RingSkin, in these points. */
  levels: number[][]
}

/** The way a limb runs at each of its rings. */
function directions(limb: ThemeLimb): Vec3[] {
  const { rings } = limb
  return rings.map((_, i) => {
    const before = i > 0 ? unit(sub(rings[i].at, rings[i - 1].at)) : null, after = i < rings.length - 1 ? unit(sub(rings[i + 1].at, rings[i].at)) : null
    return unit(before && after ? [before[0] + after[0], before[1] + after[1], before[2] + after[2]] : (before ?? after)!)
  })
}

/** The two ways across a limb that runs `along`: `size[0]` lies along x wherever the limb does not itself run that way. */
export function ringFrame(along: V): [side: Vec3, up: Vec3] {
  const aside: Vec3 = Math.abs(along[0]) > 0.85 ? [0, 0, -Math.sign(along[0])] : [1, 0, 0]
  const k = dot(aside, along), side = unit([aside[0] - along[0] * k, aside[1] - along[1] * k, aside[2] - along[2] * k])
  return [side, cross(along, side)]
}

/** Points of one ring, anticlockwise seen from ahead of it, starting at its top (or front, for a limb that hangs down). */
function ringPoints(at: Vec3, size: readonly [number, number], along: Vec3, count: number): Vec3[] {
  const [side, up] = ringFrame(along)
  // Rounding off pulls a ring in; it starts that much wider.
  const wide = 1 / (2 / 3 + Math.cos((Math.PI * 2) / count) / 3)
  return Array.from({ length: count }, (_, i) => {
    const a = (i / count) * Math.PI * 2, u = (Math.cos(a) * size[1] * wide) / 2, s = (-Math.sin(a) * size[0] * wide) / 2
    return [at[0] + up[0] * u + side[0] * s, at[1] + up[1] * u + side[1] * s, at[2] + up[2] * u + side[2] * s]
  })
}

/** How much each joint of a limb moves each of its rings: one gives way to the next around the point they turn about. */
function ringWeights(limb: ThemeLimb, pivots: Record<string, Vec3>): number[][] {
  const { rings, joints } = limb
  const along = [0]
  for (let i = 1; i < rings.length; i++) along.push(along[i - 1] + apart(rings[i].at, rings[i - 1].at))
  const turns = joints.slice(1).map((name, n) => {
    // Going up to the body, it turns where the joint below it does.
    const pivot = pivots[name] ?? pivots[joints[n]] ?? [0, 0, 0]
    let best = 0, near = Infinity, wide = 0
    for (let i = 1; i < rings.length; i++) {
      const a = rings[i - 1], b = rings[i], ab = sub(b.at, a.at), t = clamp(dot(sub(pivot, a.at), ab) / (dot(ab, ab) || 1), 0, 1)
      const d = apart(pivot, [a.at[0] + ab[0] * t, a.at[1] + ab[1] * t, a.at[2] + ab[2] * t])
      if (d < near) { near = d; best = along[i - 1] + (along[i] - along[i - 1]) * t; wide = (a.size[0] + a.size[1]) / 2 * (1 - t) + (b.size[0] + b.size[1]) / 2 * t }
    }
    return { at: best, reach: wide * 0.45 }
  })
  return along.map((s) => {
    const own = joints.map(() => 0)
    own[0] = 1
    turns.forEach(({ at, reach }, i) => {
      const k = smooth((s - at) / (reach * 2) + 0.5)
      for (let j = 0; j <= i; j++) own[j] *= 1 - k
      own[i + 1] = k
    })
    return own
  })
}

/** One round of Catmull-Clark. The points there were come first, then one for each face, then one for each edge. */
function subdivide({ at, traits, faces, uv }: Cage): Cage {
  const points: Vec3[] = at.map(() => [0, 0, 0]), marks: Float64Array[] = traits.map((t) => new Float64Array(t.length))
  const mean = (ids: number[]): [Vec3, Float64Array] => {
    const p: Vec3 = [0, 0, 0], t = new Float64Array(traits[0].length)
    for (const i of ids) { for (let k = 0; k < 3; k++) p[k] += at[i][k] / ids.length; for (let k = 0; k < t.length; k++) t[k] += traits[i][k] / ids.length }
    return [p, t]
  }
  const faceAt = faces.length ? at.length : 0
  for (const face of faces) { const [p, t] = mean(face); points.push(p); marks.push(t) }
  const edges = new Map<number, { a: number; b: number; faces: number[]; id: number }>()
  const keyOf = (a: number, b: number) => Math.min(a, b) * at.length + Math.max(a, b)
  faces.forEach((face, f) => face.forEach((a, i) => {
    const b = face[(i + 1) % face.length], key = keyOf(a, b), edge = edges.get(key)
    if (edge) edge.faces.push(f)
    else edges.set(key, { a, b, faces: [f], id: 0 })
  }))
  const valence = new Int32Array(at.length)
  const sumFace: Vec3[] = at.map(() => [0, 0, 0]), sumEdge: Vec3[] = at.map(() => [0, 0, 0])
  faces.forEach((face, f) => { for (const i of face) for (let k = 0; k < 3; k++) sumFace[i][k] += points[faceAt + f][k] })
  for (const edge of edges.values()) {
    edge.id = points.length
    const [p, t] = mean([edge.a, edge.b])
    for (const i of [edge.a, edge.b]) { valence[i]++; for (let k = 0; k < 3; k++) sumEdge[i][k] += p[k] }
    const [f, g] = edge.faces.map((n) => points[faceAt + n])
    points.push(g ? [(p[0] * 2 + f[0] + g[0]) / 4, (p[1] * 2 + f[1] + g[1]) / 4, (p[2] * 2 + f[2] + g[2]) / 4] : p)
    marks.push(t)
  }
  for (let i = 0; i < at.length; i++) {
    const n = valence[i]
    for (let k = 0; k < 3; k++) points[i][k] = n ? (sumFace[i][k] / n + (2 * sumEdge[i][k]) / n + (n - 3) * at[i][k]) / n : at[i][k]
    marks[i].set(traits[i])
  }
  const squares = faces.flatMap((face, f) => face.map((a, i) => {
    const next = face[(i + 1) % face.length], last = face[(i + face.length - 1) % face.length]
    return [a, edges.get(keyOf(a, next))!.id, faceAt + f, edges.get(keyOf(last, a))!.id]
  }))
  const places = uv.flatMap((c) => {
    const half = (i: number, j: number) => [(c[i * 2] + c[j * 2]) / 2, (c[i * 2 + 1] + c[j * 2 + 1]) / 2]
    const middle = [(c[0] + c[2] + c[4] + c[6]) / 4, (c[1] + c[3] + c[5] + c[7]) / 4]
    return [0, 1, 2, 3].map((i) => [c[i * 2], c[i * 2 + 1], ...half(i, (i + 1) % 4), ...middle, ...half((i + 3) % 4, i)])
  })
  return { at: points, traits: marks, faces: squares, uv: places }
}

/** `named`: what the corners are called, where that is not the points themselves. */
const triangles = (faces: number[][], at: Vec3[], named = faces): number[] => faces.flatMap((f, i) => {
  const g = named[i]
  // The shorter way across a square folds less.
  return apart(at[f[0]], at[f[2]]) <= apart(at[f[1]], at[f[3]]) ? [g[0], g[1], g[2], g[0], g[2], g[3]] : [g[1], g[2], g[3], g[1], g[3], g[0]]
})

/** Lays rectangles side by side in rows in the smallest square that takes them; gives their corners and its side. */
function packed(sizes: [number, number][]): { at: [number, number][]; side: number } {
  const order = sizes.map((_, i) => i).sort((a, b) => sizes[b][1] - sizes[a][1])
  const lay = (side: number) => {
    const at: [number, number][] = [], gap = side * 0.012
    let x = gap, y = gap, tall = 0
    for (const i of order) {
      const [w, h] = sizes[i]
      if (x + w + gap > side) { x = gap; y += tall + gap; tall = 0 }
      at[i] = [x, y]; x += w + gap; tall = Math.max(tall, h)
      if (x > side) return null
    }
    return y + tall + gap <= side ? at : null
  }
  let side = Math.sqrt(sizes.reduce((sum, [w, h]) => sum + w * h, 0))
  for (;;) { const at = lay(side); if (at) return { at, side }; side *= 1.01 }
}

/** The squares every limb is made of, before rounding off. Exported for its tests. */
export function ringCage(skin: ThemeSkin, pivots: Record<string, Vec3>): Cage & { joints: string[]; materials: string[] } {
  const limbs = wholeLimbs(skin)
  const joints = [...new Set(limbs.flatMap(({ limb }) => limb.joints))]
  const materials = [...new Set([...limbs.flatMap(({ limb }) => [limb.material, ...limb.rings.flatMap((r) => r.material ?? [])]), ...(skin.paint ?? []).map((p) => p.material)])]
  const at: Vec3[] = [], traits: Float64Array[] = []
  /** For each limb its squares by row and column; null once something grows there. */
  const grids: (number[] | null)[][][] = []
  const caps: number[][] = []
  /** Every limb and every end is a chart; its squares know their corners on it, from 0 to 1. */
  const charts: { size: [number, number]; squares: [face: number[], corners: number[]][] }[] = []

  /** Takes squares out of a limb where `near` is, and gives the points round the hole, in the order of the squares' own sides. */
  const openUp = (host: number, open: readonly [number, number], near: Vec3): number[] => {
    const grid = grids[host], [across, down] = open, round = grid[0].length
    let best: { row: number; col: number; gap: number } | null = null
    for (let row = 0; row + down <= grid.length; row++) for (let col = 0; col < round; col++) {
      const middle: Vec3 = [0, 0, 0]
      let free = true
      for (let r = 0; r < down; r++) for (let c = 0; c < across; c++) {
        const face = grid[row + r][(col + c) % round]
        if (!face) { free = false; continue }
        for (const i of face) for (let k = 0; k < 3; k++) middle[k] += at[i][k] / (4 * across * down)
      }
      const gap = apart(middle, near)
      if (free && (!best || gap < best.gap - 1e-9)) best = { row, col, gap }
    }
    if (!best) throw new Error('no room for a limb')
    const next = new Map<number, number>()
    for (let r = 0; r < down; r++) for (let c = 0; c < across; c++) {
      const face = grid[best.row + r][(best.col + c) % round]!
      face.forEach((a, i) => next.set(a * 1e6 + face[(i + 1) % 4], a))
      grid[best.row + r][(best.col + c) % round] = null
    }
    // Sides two of the squares share cancel out; the rest go round the hole.
    const rim = new Map<number, number>()
    for (const key of next.keys()) { const a = Math.floor(key / 1e6), b = key % 1e6; if (!next.has(b * 1e6 + a)) rim.set(a, b) }
    const loop = [rim.keys().next().value as number]
    while (loop.length < rim.size) loop.push(rim.get(loop[loop.length - 1])!)
    return loop
  }
  /** The loop turned, and run backwards if need be, until it lies best along the ring. */
  const match = (loop: number[], ring: readonly number[], backwards: boolean): number[] => {
    const way = backwards ? [...loop].reverse() : loop, n = ring.length
    const middle = (ids: readonly number[]) => ids.reduce<Vec3>((m, i) => [m[0] + at[i][0] / n, m[1] + at[i][1] / n, m[2] + at[i][2] / n], [0, 0, 0])
    const a = middle(way), b = middle(ring)
    let best = way, least = Infinity
    for (let shift = 0; shift < n; shift++) {
      const turned = way.map((_, i) => way[(i + shift) % n])
      const sum = turned.reduce((s, id, i) => s + apart(sub(at[id], a), sub(at[ring[i]], b)) ** 2, 0)
      if (sum < least) { least = sum; best = turned }
    }
    return best
  }
  /** Closes the end of a limb with squares as well: one many-sided face there would pull its ring into a zigzag. */
  const cap = (loop: readonly number[], out: Vec3, size: readonly [number, number]) => {
    const n = loop.length, across = Math.max(2, 2 * Math.round(n / 8)), down = n / 2 - across, rim = (i: number) => loop[(i - across / 2 + 2 * n) % n]
    const grid = Array.from({ length: down + 1 }, (_, r) => Array.from({ length: across + 1 }, (_, c) => (
      r === 0 ? rim(c) : c === across ? rim(across + r) : r === down ? rim(2 * across + down - c) : c === 0 ? rim(2 * (across + down) - r) : -1)))
    for (let r = 1; r < down; r++) for (let c = 1; c < across; c++) {
      // Spread evenly between the four sides.
      const u = c / across, v = r / down
      const mixed: [number, number][] = [
        [grid[r][0], 1 - u], [grid[r][across], u], [grid[0][c], 1 - v], [grid[down][c], v],
        [grid[0][0], -(1 - u) * (1 - v)], [grid[0][across], -u * (1 - v)], [grid[down][0], -(1 - u) * v], [grid[down][across], -u * v],
      ]
      const p: Vec3 = [0, 0, 0], t = new Float64Array(traits[loop[0]].length)
      for (const [i, w] of mixed) { for (let k = 0; k < 3; k++) p[k] += at[i][k] * w; for (let k = 0; k < t.length; k++) t[k] += traits[i][k] * w }
      // Rounded, not cut off.
      const dome = 2 * (size[0] + size[1]) * u * (1 - u) * v * (1 - v)
      for (let k = 0; k < 3; k++) p[k] += out[k] * dome
      grid[r][c] = at.length
      at.push(p); traits.push(t)
    }
    const squares: [number[], number[]][] = []
    for (let r = 0; r < down; r++) for (let c = 0; c < across; c++) {
      const face = [grid[r][c], grid[r][c + 1], grid[r + 1][c + 1], grid[r + 1][c]], [u, v, s, t] = [c / across, r / down, (c + 1) / across, (r + 1) / down]
      caps.push(face)
      squares.push([face, [u, v, s, v, s, t, u, t]])
    }
    charts.push({ size: [size[0], size[1]], squares })
  }
  /** The other way round, with the same point first. */
  const turnedBack = (loop: readonly number[]) => [loop[0], ...loop.slice(1).reverse()]
  const band = (a: readonly number[], b: readonly number[]) => a.map((_, i) => { const j = (i + 1) % a.length; return [a[i], a[j], b[j], b[i]] })

  limbs.forEach(({ limb, from, to }, n) => {
    const round = pointsRound(limb), ways = directions(limb), weights = ringWeights(limb, pivots)
    const loops = limb.rings.map((ring, r) => ringPoints(ring.at, ring.size, ways[r], round).map((p) => {
      const t = new Float64Array(joints.length + materials.length + 1)
      limb.joints.forEach((name, j) => { t[joints.indexOf(name)] += weights[r][j] })
      t[joints.length + materials.indexOf(ring.material ?? limb.material)] = 1
      t[t.length - 1] = Math.min(...ring.size)
      at.push(p); traits.push(t)
      return at.length - 1
    }))
    const rows: number[][][] = []
    let inwards = false
    if (from === undefined) cap(turnedBack(loops[0]), [-ways[0][0], -ways[0][1], -ways[0][2]], limb.rings[0].size)
    else {
      const loop = openUp(from, limb.open!, limb.rings[0].at)
      // A limb that goes inwards (an eye's socket) has its rings the other way round.
      const [a, b, c] = [at[loop[0]], at[loop[Math.floor(round / 3)]], at[loop[Math.floor((2 * round) / 3)]]]
      inwards = dot(cross(sub(b, a), sub(c, a)), ways[0]) < 0
      if (inwards) for (const l of loops) l.splice(0, round, ...turnedBack(l))
      rows.push(band(match(loop, loops[0], false), loops[0]))
    }
    for (let r = 1; r < loops.length; r++) rows.push(band(loops[r - 1], loops[r]))
    const end = loops[loops.length - 1]
    if (to === undefined) cap(end, ways[ways.length - 1], limb.rings[limb.rings.length - 1].size)
    else rows.push(band(end, match(openUp(to, limb.open!, limb.rings[limb.rings.length - 1].at), end, true)))
    // As wide as its widest ring is round, as tall as the limb is long.
    const middle = (ids: number[]) => ids.reduce<Vec3>((m, i) => [m[0] + at[i][0] / ids.length, m[1] + at[i][1] / ids.length, m[2] + at[i][2] / ids.length], [0, 0, 0])
    const tall = [0]
    for (const row of rows) tall.push(tall[tall.length - 1] + Math.max(0.004, apart(middle(row.map((f) => f[0])), middle(row.map((f) => f[3])))))
    const long = tall[tall.length - 1]
    charts.push({
      size: [Math.max(...limb.rings.map((r) => ((r.size[0] + r.size[1]) * Math.PI) / 2)), long],
      squares: rows.flatMap((row, r) => row.map((face, i): [number[], number[]] => { const [u, s, v, t] = [i / round, (i + 1) / round, tall[r] / long, tall[r + 1] / long]; return [face, [u, v, s, v, s, t, u, t]] })),
    })
    grids[n] = rows
  })
  const faces = [...grids.flatMap((rows) => rows.flatMap((row) => row.filter((f) => f !== null))), ...caps]
  // The points in the middle of an opening belong to nothing any more.
  const kept = [...new Set(faces.flat())].sort((a, b) => a - b), renamed = new Map(kept.map((old, i) => [old, i]))
  const { at: corners, side } = packed(charts.map((c) => c.size)), places = new Map<number[], number[]>()
  charts.forEach(({ size, squares }, i) => { for (const [face, uv] of squares) places.set(face, uv.map((v, k) => (corners[i][k % 2] + v * size[k % 2]) / side)) })
  return { uv: faces.map((f) => places.get(f)!), at: kept.map((i) => at[i]), traits: kept.map((i) => traits[i]), faces: faces.map((f) => f.map((i) => renamed.get(i)!)), joints, materials }
}

/** Lets what a point belongs to run over into its neighbours, so that a shoulder moves a little of the chest. */
function blendJoints({ at, traits, faces }: Cage, joints: number, rounds: number): void {
  const near: Set<number>[] = at.map(() => new Set())
  for (const face of faces) face.forEach((a, i) => { const b = face[(i + 1) % face.length]; near[a].add(b); near[b].add(a) })
  for (let n = 0; n < rounds; n++) {
    const before = traits.map((t) => t.slice(0, joints))
    traits.forEach((t, i) => {
      for (let j = 0; j < joints; j++) {
        let sum = 0
        for (const other of near[i]) sum += before[other][j]
        t[j] = before[i][j] * 0.6 + (sum / near[i].size) * 0.4
      }
    })
  }
}

/** Which way each point faces, longer where its squares are larger. */
function facing({ at, faces }: Cage): Vec3[] {
  const out: Vec3[] = at.map(() => [0, 0, 0])
  for (const [a, b, c, d] of faces) {
    const n = cross(sub(at[c], at[a]), sub(at[d], at[b]))
    for (const i of [a, b, c, d]) for (let k = 0; k < 3; k++) out[i][k] += n[k]
  }
  return out.map(unit)
}

const mirrored = <T extends { at: Vec3; to?: Vec3; mirror?: boolean }>(list: T[] | undefined): T[] =>
  (list ?? []).flatMap((one) => (one.mirror ? [one, { ...one, at: flip(one.at), ...(one.to ? { to: flip(one.to) } : {}) }] : [one]))

/** Presses the surface in and out where the theme says so. Every stroke is measured on the surface before all of them. */
function carve(body: Cage, skin: ThemeSkin): void {
  const strokes = mirrored(skin.sculpt).map((stroke) => ({ ...stroke, run: sub(stroke.to ?? stroke.at, stroke.at) }))
  if (!strokes.length) return
  const normals = facing(body)
  body.at = body.at.map((p, i) => {
    let push = 0
    for (const { at, run, reach, push: most } of strokes) {
      const off = sub(p, at)
      if (Math.abs(off[0] - run[0] / 2) > reach + Math.abs(run[0] / 2)) continue
      const t = clamp(dot(off, run) / (dot(run, run) || 1), 0, 1)
      const d = (apart(off, [run[0] * t, run[1] * t, run[2] * t]) / reach) ** 2
      if (d < 1) push += most * (1 - d) ** 2
    }
    return push ? [p[0] + normals[i][0] * push, p[1] + normals[i][1] * push, p[2] + normals[i][2] * push] : p
  })
}

function neighbours({ at, faces }: Cage): number[][] {
  const near: number[][] = at.map(() => [])
  // Every side belongs to two squares, one going each way.
  for (const face of faces) face.forEach((a, i) => near[a].push(face[(i + 1) % face.length]))
  return near
}

/** Each point halfway to the middle of those next to it. */
function eased(at: Vec3[], near: number[][], i: number): Vec3 {
  const p = at[i], round = near[i], m: Vec3 = [0, 0, 0]
  for (const j of round) { const q = at[j]; m[0] += q[0]; m[1] += q[1]; m[2] += q[2] }
  return [(p[0] + m[0] / round.length) / 2, (p[1] + m[1] / round.length) / 2, (p[2] + m[2] / round.length) / 2]
}

/** Where a limb leaves its host the surface can fold over itself; those spots, and a little round them, are eased until they lie flat. */
function unfold(body: Cage, rounds = 80): void {
  const { faces } = body, near = neighbours(body), normals = facing(body), own: number[][] = body.at.map(() => [])
  faces.forEach((face, f) => { for (const v of face) own[v].push(f) })
  const lean = ([a, b, c, d]: number[]) => cross(sub(body.at[c], body.at[a]), sub(body.at[d], body.at[b]))
  const flat = (face: number[]) => face.every((v, i) => {
    const p = body.at[v]
    return dot(unit(cross(sub(body.at[face[(i + 1) % 4]], p), sub(body.at[face[(i + 3) % 4]], p))), normals[v]) > 0.35
  })
  const loose = new Set<number>()
  // Only what was moved can have changed, so after the first look only that is looked at.
  let look: Iterable<number> = faces.keys()
  for (let round = 0; round < rounds; round++) {
    let any = false
    for (const f of look) {
      if (flat(faces[f])) continue
      any = true
      for (const v of faces[f]) for (const j of near[v]) for (const k of near[j]) loose.add(k)
    }
    if (!any) return
    const moved = [...loose].map((i) => [i, eased(body.at, near, i)] as const)
    for (const [i, p] of moved) body.at[i] = p
    const touched = new Set<number>()
    for (const i of loose) for (const f of own[i]) touched.add(f)
    const turned = new Set<number>()
    for (const f of touched) for (const v of faces[f]) turned.add(v)
    for (const v of turned) {
      const n: Vec3 = [0, 0, 0]
      for (const f of own[v]) { const l = lean(faces[f]); for (let k = 0; k < 3; k++) n[k] += l[k] }
      normals[v] = unit(n)
    }
    look = touched
  }
}

/** How open each point lies: it is in a hollow where the surface round it stands higher. */
function openness(body: Cage, normals: Vec3[]): Float32Array {
  const { at } = body, near = neighbours(body), open = new Float32Array(at.length).fill(1)
  const heights = at.map((p) => p[1]), tall = heights.reduce((a, b) => Math.max(a, b)) - heights.reduce((a, b) => Math.min(a, b))
  let wide = at
  // Creases first, then the hollows between whole forms: as deep for its size on a cow as on a dog, which is a metre tall.
  for (const [rounds, depth] of [[6, 0.006], [26, 0.022]]) {
    for (let n = 0; n < rounds; n++) { const from = wide; wide = from.map((_, i) => eased(from, near, i)) }
    for (let i = 0; i < at.length; i++) open[i] *= 1 - 0.55 * smooth(dot(sub(wide[i], at[i]), normals[i]) / (depth * tall))
  }
  return open
}

/** Gives every corner of every square a point that has its place on the picture. */
function laidOut(levels: Cage[], at: Vec3[]): Chart {
  const ids = new Map<string, number>(), of: number[] = [], uv: number[] = []
  const named = levels.map(({ faces, uv: places }) => faces.map((face, f) => face.map((v, i) => {
    const u = places[f][i * 2], w = places[f][i * 2 + 1], key = `${v},${Math.round(u * 1e5)},${Math.round(w * 1e5)}`
    let id = ids.get(key)
    if (id === undefined) { id = of.length; ids.set(key, id); of.push(v); uv.push(u, w) }
    return id
  })))
  return { uv: Float32Array.from(uv), of: Int32Array.from(of), levels: levels.map(({ faces }, i) => triangles(faces, at, named[i])) }
}

export function ringSkin(skin: ThemeSkin, pivots: Record<string, Vec3>, wrap?: Wrap): RingSkin {
  const cage = ringCage(skin, pivots), { joints } = cage, materials = wrap?.materials ?? cage.materials
  blendJoints(cage, joints.length, 3)
  // The points of each round come first in the next, so the coarser levels lie on the finest one.
  const once = subdivide(cage)
  const laid = (body: Cage, rounds: number) => { wrap!.settle(body.at, neighbours(body), (i) => body.traits[i].subarray(0, joints.length), joints, rounds); unfold(body, 10) }
  // Most of the way with few points; the many only finish it.
  if (wrap) laid(once, 6)
  const twice = wrap?.draft ? once : subdivide(once)
  if (wrap) { if (!wrap.draft) laid(twice, 2) }
  else { unfold(twice); carve(twice, skin); unfold(twice) }
  const moves = (i: number) => twice.traits[i].subarray(0, joints.length)
  const { at, traits } = twice, count = at.length, normals = facing(twice)
  const shares = new Float32Array(count * materials.length), weights = new Float32Array(count * joints.length)
  // With a picture of its own the spots are painted there, finer than the points lie.
  const paint = skin.coat ? [] : mirrored(skin.paint)
  for (let i = 0; i < count; i++) {
    const own = wrap ? wrap.shares(at[i], moves(i), joints) : Array.from(traits[i].subarray(joints.length, joints.length + materials.length))
    for (const spot of paint) {
      const d = Math.hypot(...at[i].map((v, k) => (v - spot.at[k]) / (spot.size[k] / 2)))
      const k = 1 - smooth((d - 0.75) / 0.4)
      if (k > 0) own.forEach((v, m) => { own[m] = v * (1 - k) + (materials[m] === spot.material ? k : 0) })
    }
    shares.set(own, i * materials.length)
    weights.set(traits[i].subarray(0, joints.length), i * joints.length)
  }
  return {
    position: Float32Array.from(at.flat()), normal: Float32Array.from(normals.flat()),
    levels: [twice, once, cage].map(({ faces }) => triangles(faces, at)), joints, materials, weights, shares,
    thin: Float32Array.from(traits, (t) => t[t.length - 1]), open: wrap?.draft ? new Float32Array(count).fill(1) : openness(twice, normals),
    ...(skin.coat ? { chart: laidOut([twice, once, cage], at) } : {}),
  }
}
