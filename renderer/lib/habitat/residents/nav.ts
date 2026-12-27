/*
 * Where feet may go. Pure: the ground as circles and water to walk around, a
 * grid search when the straight line is blocked.
 */

export interface Point { x: number; z: number }
export interface Circle extends Point { radius: number }
export interface Water extends Point { shape: 'rect' | 'ellipse'; hx: number; hz: number }

export interface NavInput {
  minX: number
  minZ: number
  maxX: number
  maxZ: number
  circles: readonly Circle[]
  waters: readonly Water[]
}

export interface Nav extends NavInput {
  cell: number
  cols: number
  rows: number
  /** One grid per body radius: 1 where a body of that size does not fit. */
  grids: Map<number, Uint8Array>
}

const MAX_CELLS = 150

export function createNav(input: NavInput): Nav {
  const cell = Math.max(0.25, (input.maxX - input.minX) / MAX_CELLS, (input.maxZ - input.minZ) / MAX_CELLS)
  return {
    ...input,
    cell,
    cols: Math.max(1, Math.ceil((input.maxX - input.minX) / cell)),
    rows: Math.max(1, Math.ceil((input.maxZ - input.minZ) / cell)),
    grids: new Map(),
  }
}

export function isFree(nav: Nav, x: number, z: number, body: number): boolean {
  if (x < nav.minX || x > nav.maxX || z < nav.minZ || z > nav.maxZ) return false
  for (const c of nav.circles) {
    const r = c.radius + body
    if ((x - c.x) ** 2 + (z - c.z) ** 2 < r * r) return false
  }
  for (const w of nav.waters) {
    const dx = Math.abs(x - w.x), dz = Math.abs(z - w.z)
    const hx = w.hx + body, hz = w.hz + body
    if (w.shape === 'rect' ? dx < hx && dz < hz : (dx / hx) ** 2 + (dz / hz) ** 2 < 1) return false
  }
  return true
}

/** Moves a point that ended up inside something to its edge, so a walk slides along it. */
export function pushOut(nav: Nav, p: Point, body: number): void {
  for (let round = 0; round < 4; round++) {
    let moved = false
    for (const c of nav.circles) {
      const dx = p.x - c.x, dz = p.z - c.z
      const d = Math.hypot(dx, dz), r = c.radius + body
      if (d >= r) continue
      p.x = c.x + (d > 1e-6 ? dx / d : 1) * (r + 1e-4)
      p.z = c.z + (d > 1e-6 ? dz / d : 0) * (r + 1e-4)
      moved = true
    }
    for (const w of nav.waters) {
      const dx = p.x - w.x, dz = p.z - w.z
      const hx = w.hx + body, hz = w.hz + body
      if (w.shape === 'rect') {
        const inX = hx - Math.abs(dx), inZ = hz - Math.abs(dz)
        if (inX <= 0 || inZ <= 0) continue
        if (inX < inZ) p.x = w.x + Math.sign(dx || 1) * (hx + 1e-4)
        else p.z = w.z + Math.sign(dz || 1) * (hz + 1e-4)
      } else {
        const k = Math.hypot(dx / hx, dz / hz)
        if (k >= 1) continue
        p.x = w.x + (k > 1e-6 ? dx / k : hx) * 1.0001
        p.z = w.z + (k > 1e-6 ? dz / k : 0) * 1.0001
      }
      moved = true
    }
    p.x = Math.min(nav.maxX, Math.max(nav.minX, p.x))
    p.z = Math.min(nav.maxZ, Math.max(nav.minZ, p.z))
    if (!moved) return
  }
}

/** Squared distance from (px, pz) to a segment. */
function segmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az
  const len = dx * dx + dz * dz
  const t = len > 0 ? Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / len)) : 0
  return (px - ax - dx * t) ** 2 + (pz - az - dz * t) ** 2
}

export function lineClear(nav: Nav, a: Point, b: Point, body: number): boolean {
  for (const c of nav.circles) {
    if (segmentDistance(c.x, c.z, a.x, a.z, b.x, b.z) < (c.radius + body) ** 2) return false
  }
  for (const w of nav.waters) {
    const hx = w.hx + body, hz = w.hz + body
    const ax = (a.x - w.x) / hx, az = (a.z - w.z) / hz, bx = (b.x - w.x) / hx, bz = (b.z - w.z) / hz
    if (w.shape === 'ellipse') {
      if (segmentDistance(0, 0, ax, az, bx, bz) < 1) return false
      continue
    }
    let from = 0, to = 1
    for (const [s, e] of [[ax, bx], [az, bz]]) {
      const d = e - s
      if (Math.abs(d) < 1e-9) { if (Math.abs(s) >= 1) to = -1; continue }
      const t1 = (-1 - s) / d, t2 = (1 - s) / d
      from = Math.max(from, Math.min(t1, t2))
      to = Math.min(to, Math.max(t1, t2))
    }
    if (from < to) return false
  }
  return true
}

const centre = (nav: Nav, i: number): Point => ({
  x: nav.minX + ((i % nav.cols) + 0.5) * nav.cell,
  z: nav.minZ + (Math.floor(i / nav.cols) + 0.5) * nav.cell,
})
const cellAt = (nav: Nav, p: Point): number => {
  const col = Math.min(nav.cols - 1, Math.max(0, Math.floor((p.x - nav.minX) / nav.cell)))
  const row = Math.min(nav.rows - 1, Math.max(0, Math.floor((p.z - nav.minZ) / nav.cell)))
  return row * nav.cols + col
}

function gridFor(nav: Nav, body: number): Uint8Array {
  const known = nav.grids.get(body)
  if (known) return known
  const grid = new Uint8Array(nav.cols * nav.rows)
  for (let i = 0; i < grid.length; i++) {
    const c = centre(nav, i)
    if (!isFree(nav, c.x, c.z, body)) grid[i] = 1
  }
  nav.grids.set(body, grid)
  return grid
}

/** The free spot closest to a point: the point itself when it is free. */
export function nearestFree(nav: Nav, x: number, z: number, body: number): Point {
  if (isFree(nav, x, z, body)) return { x, z }
  const grid = gridFor(nav, body)
  let best = -1, bestD = Infinity
  for (let i = 0; i < grid.length; i++) {
    if (grid[i]) continue
    const c = centre(nav, i)
    const d = (c.x - x) ** 2 + (c.z - z) ** 2
    if (d < bestD) { bestD = d; best = i }
  }
  return best < 0 ? { x, z } : centre(nav, best)
}

/**
 * Corners to walk through, ending at the goal; null when no way leads there.
 * Both ends are moved to free ground first.
 */
export function findPath(nav: Nav, from: Point, goal: Point, body: number): Point[] | null {
  const start = nearestFree(nav, from.x, from.z, body)
  const end = nearestFree(nav, goal.x, goal.z, body)
  const lead = start.x === from.x && start.z === from.z ? [] : [start]
  if (lineClear(nav, start, end, body)) return [...lead, end]

  const grid = gridFor(nav, body)
  const cells = grid.length
  const open = (p: Point) => {
    const i = cellAt(nav, p)
    return grid[i] ? cellAt(nav, nearestCell(nav, grid, p)) : i
  }
  const s = open(start), e = open(end)
  const cost = new Float32Array(cells).fill(Infinity)
  const came = new Int32Array(cells).fill(-1)
  const done = new Uint8Array(cells)
  const ec = e % nav.cols, er = Math.floor(e / nav.cols)
  const guess = (i: number) => Math.hypot((i % nav.cols) - ec, Math.floor(i / nav.cols) - er)

  const heap: { i: number; f: number }[] = []
  const push = (i: number, f: number) => {
    let at = heap.push({ i, f }) - 1
    while (at > 0) {
      const up = (at - 1) >> 1
      if (heap[up].f <= heap[at].f) break
      ;[heap[up], heap[at]] = [heap[at], heap[up]]
      at = up
    }
  }
  const pop = () => {
    const top = heap[0], tail = heap.pop()!
    if (heap.length) {
      heap[0] = tail
      for (let at = 0; ;) {
        let low = at
        for (const child of [2 * at + 1, 2 * at + 2]) if (child < heap.length && heap[child].f < heap[low].f) low = child
        if (low === at) break
        ;[heap[low], heap[at]] = [heap[at], heap[low]]
        at = low
      }
    }
    return top.i
  }

  cost[s] = 0
  push(s, guess(s))
  while (heap.length) {
    const i = pop()
    if (done[i]) continue
    if (i === e) break
    done[i] = 1
    const col = i % nav.cols, row = Math.floor(i / nav.cols)
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const c = col + dc, r = row + dr
      if ((!dc && !dr) || c < 0 || r < 0 || c >= nav.cols || r >= nav.rows) continue
      const n = r * nav.cols + c
      if (grid[n] || done[n]) continue
      // A diagonal between two blocked cells would cut through the corner.
      if (dc && dr && (grid[row * nav.cols + c] || grid[r * nav.cols + col])) continue
      const next = cost[i] + (dc && dr ? Math.SQRT2 : 1)
      if (next < cost[n]) { cost[n] = next; came[n] = i; push(n, next + guess(n)) }
    }
  }
  if (s !== e && came[e] < 0) return null

  const raw: Point[] = [end]
  for (let i = e; i !== s && i >= 0; i = came[i]) raw.push(centre(nav, i))
  raw.push(centre(nav, s), start)
  raw.reverse()
  // Pull the string tight.
  const out = lead
  let at = 0
  while (at < raw.length - 1) {
    let next = raw.length - 1
    while (next > at + 1 && !lineClear(nav, raw[at], raw[next], body)) next--
    out.push(raw[next])
    at = next
  }
  return out
}

function nearestCell(nav: Nav, grid: Uint8Array, p: Point): Point {
  let best = 0, bestD = Infinity
  for (let i = 0; i < grid.length; i++) {
    if (grid[i]) continue
    const c = centre(nav, i)
    const d = (c.x - p.x) ** 2 + (c.z - p.z) ** 2
    if (d < bestD) { bestD = d; best = i }
  }
  return centre(nav, best)
}
