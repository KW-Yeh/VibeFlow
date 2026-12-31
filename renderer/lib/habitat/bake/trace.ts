import type { BakeGrid } from './format'

/*
 * Follows light through a theme's triangles, on the processor. Imports nothing
 * that draws, so it runs in a worker of Node (scripts/bake-habitat.mjs) and can
 * run in one of the browser.
 */

export interface Triangles {
  count: number
  /** Nine numbers a triangle, in the world. */
  corners: Float32Array
  /** Colour, light given off (as a share of the colour), share of light let through a face, kind. */
  stuff: Float32Array
}
export const STUFF = 6
/** Closed bodies; leaves on cards, half of which is air; the ground. */
export const SOLID = 0, LEAF = 1

export interface TraceLamp { at: [number, number, number]; color: [number, number, number]; range: number }

export interface TraceScene {
  triangles: Triangles
  sun: { towards: [number, number, number]; color: [number, number, number] }
  /** Light by direction, longitude across and latitude from straight down up, as the sky's own panorama. */
  sky: { width: number; height: number; data: Float32Array }
  lamps: TraceLamp[]
}

const LEAF_SIZE = 4
/** Triangles closer to a lamp than this are its own shade. */
const LAMP_OWN = 0.42
const LAMP_SOFT = 0.1
const BOUNCES = 4

export interface Tree { nodes: Float32Array; links: Int32Array; order: Uint32Array }

/** A box tree over the triangles, split where the boxes come out smallest. */
export function buildTree({ count, corners }: Triangles): Tree {
  const order = Uint32Array.from({ length: count }, (_, i) => i)
  const low = new Float32Array(count * 3), high = new Float32Array(count * 3), mid = new Float32Array(count * 3)
  for (let t = 0; t < count; t++) for (let k = 0; k < 3; k++) {
    const a = corners[t * 9 + k], b = corners[t * 9 + 3 + k], c = corners[t * 9 + 6 + k]
    low[t * 3 + k] = Math.min(a, b, c); high[t * 3 + k] = Math.max(a, b, c)
    mid[t * 3 + k] = (low[t * 3 + k] + high[t * 3 + k]) / 2
  }
  const nodes: number[] = [], links: number[] = []
  const BINS = 16
  const build = (start: number, end: number): number => {
    const id = links.length / 2
    const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], m = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
    for (let i = start; i < end; i++) { const t = order[i] * 3; for (let k = 0; k < 3; k++) {
      b[k] = Math.min(b[k], low[t + k]); b[k + 3] = Math.max(b[k + 3], high[t + k])
      m[k] = Math.min(m[k], mid[t + k]); m[k + 3] = Math.max(m[k + 3], mid[t + k])
    } }
    nodes.push(...b)
    links.push(start, end - start)
    if (end - start <= LEAF_SIZE) return id
    let best = Infinity, axis = -1, cut = 0
    for (let k = 0; k < 3; k++) {
      const wide = m[k + 3] - m[k]
      if (wide < 1e-7) continue
      const n = new Uint32Array(BINS), bb = Array.from({ length: BINS }, () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity])
      for (let i = start; i < end; i++) {
        const t = order[i] * 3, bin = Math.min(BINS - 1, Math.floor(((mid[t + k] - m[k]) / wide) * BINS)), box = bb[bin]
        n[bin]++
        for (let q = 0; q < 3; q++) { if (low[t + q] < box[q]) box[q] = low[t + q]; if (high[t + q] > box[q + 3]) box[q + 3] = high[t + q] }
      }
      const area = (x: number[]) => { const u = x[3] - x[0], v = x[4] - x[1], w = x[5] - x[2]; return u < 0 ? 0 : u * v + v * w + w * u }
      const right = new Float64Array(BINS), box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]
      const grow = (x: number[]) => { for (let q = 0; q < 3; q++) { box[q] = Math.min(box[q], x[q]); box[q + 3] = Math.max(box[q + 3], x[q + 3]) } }
      for (let i = BINS - 1, c = 0; i > 0; i--) { grow(bb[i]); c += n[i]; right[i] = c * area(box) }
      box.splice(0, 6, Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity)
      for (let i = 0, c = 0; i < BINS - 1; i++) { grow(bb[i]); c += n[i]; const cost = c * area(box) + right[i + 1]; if (c && c < end - start && cost < best) { best = cost; axis = k; cut = m[k] + (wide * (i + 1)) / BINS } }
    }
    if (axis < 0) return id
    let i = start, j = end - 1
    while (i <= j) { if (mid[order[i] * 3 + axis] < cut) i++; else { const t = order[i]; order[i] = order[j]; order[j--] = t } }
    if (i === start || i === end) i = (start + end) >> 1
    build(start, i)
    // The first child follows its parent; a negative count marks a branch, the first link names the second child.
    const second = build(i, end)
    links[id * 2] = second
    links[id * 2 + 1] = -1
    return id
  }
  if (count) build(0, count)
  return { nodes: new Float32Array(nodes), links: new Int32Array(links), order }
}

/** Light gathered at the cells `z0` to `z1` of the grid: seven numbers a cell; a negative first one marks a cell inside something. */
export function gather(scene: TraceScene, tree: Tree, grid: BakeGrid, rays: number, z0: number, z1: number): Float32Array {
  const { corners, stuff } = scene.triangles, { nodes, links, order } = tree, { sky, sun, lamps } = scene
  const stack = new Int32Array(128)
  let ox = 0, oy = 0, oz = 0, dx = 0, dy = 0, dz = 0
  let hitT = 0, hit = -1

  /** The nearest triangle, or with `through` the share of light that gets past all of them. */
  const cast = (far: number, through: boolean, skipFrom = Infinity): number => {
    hitT = far; hit = -1
    let left = 1
    if (!links.length) return left
    const ix = 1 / (dx || 1e-12), iy = 1 / (dy || 1e-12), iz = 1 / (dz || 1e-12)
    let top = 0
    stack[top++] = 0
    while (top) {
      const n = stack[--top], b = n * 6
      const x1 = (nodes[b] - ox) * ix, x2 = (nodes[b + 3] - ox) * ix, y1 = (nodes[b + 1] - oy) * iy, y2 = (nodes[b + 4] - oy) * iy, z1 = (nodes[b + 2] - oz) * iz, z2 = (nodes[b + 5] - oz) * iz
      const near = Math.max(Math.min(x1, x2), Math.min(y1, y2), Math.min(z1, z2), 0), away = Math.min(Math.max(x1, x2), Math.max(y1, y2), Math.max(z1, z2), hitT)
      if (near > away) continue
      if (links[n * 2 + 1] < 0) {
        const second = links[n * 2], first = n + 1
        // The nearer child first, judged by its middle.
        const f = first * 6, s = second * 6
        const df = (nodes[f] + nodes[f + 3]) * dx + (nodes[f + 1] + nodes[f + 4]) * dy + (nodes[f + 2] + nodes[f + 5]) * dz
        const ds = (nodes[s] + nodes[s + 3]) * dx + (nodes[s + 1] + nodes[s + 4]) * dy + (nodes[s + 2] + nodes[s + 5]) * dz
        if (df < ds) { stack[top++] = second; stack[top++] = first } else { stack[top++] = first; stack[top++] = second }
        continue
      }
      for (let i = links[n * 2], end = i + links[n * 2 + 1]; i < end; i++) {
        const t = order[i], c = t * 9
        const ax = corners[c], ay = corners[c + 1], az = corners[c + 2]
        const ex = corners[c + 3] - ax, ey = corners[c + 4] - ay, ez = corners[c + 5] - az, fx = corners[c + 6] - ax, fy = corners[c + 7] - ay, fz = corners[c + 8] - az
        const px = dy * fz - dz * fy, py = dz * fx - dx * fz, pz = dx * fy - dy * fx
        const det = ex * px + ey * py + ez * pz
        if (det > -1e-14 && det < 1e-14) continue
        const inv = 1 / det, tx = ox - ax, ty = oy - ay, tz = oz - az
        const u = (tx * px + ty * py + tz * pz) * inv
        if (u < 0 || u > 1) continue
        const qx = ty * ez - tz * ey, qy = tz * ex - tx * ez, qz = tx * ey - ty * ex
        const v = (dx * qx + dy * qy + dz * qz) * inv
        if (v < 0 || u + v > 1) continue
        const at = (fx * qx + fy * qy + fz * qz) * inv
        if (at < 1e-4 || at >= hitT) continue
        if (through) {
          if (at > skipFrom) continue
          left *= stuff[t * STUFF + 4]
          if (left < 0.01) return 0
        } else { hitT = at; hit = t }
      }
    }
    return left
  }

  let seed = 1
  const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }

  /** Light from the sun and the lamps that lands on a face looking along n, on either of its sides. */
  const landed = [0, 0, 0]
  const direct = (x: number, y: number, z: number, nx: number, ny: number, nz: number, pass: number) => {
    landed[0] = landed[1] = landed[2] = 0
    const add = (color: readonly number[], power: number, lx: number, ly: number, lz: number, far: number, skip: number) => {
      const cos = nx * lx + ny * ly + nz * lz
      const share = cos > 0 ? cos * (1 - pass) : -cos * pass
      if (share <= 0) return
      const side = cos > 0 ? 2e-3 : -2e-3
      ox = x + nx * side; oy = y + ny * side; oz = z + nz * side; dx = lx; dy = ly; dz = lz
      const e = share * power * cast(far, true, skip)
      landed[0] += color[0] * e; landed[1] += color[1] * e; landed[2] += color[2] * e
    }
    add(sun.color, 1, sun.towards[0], sun.towards[1], sun.towards[2], 1e4, Infinity)
    for (const lamp of lamps) {
      const lx = lamp.at[0] + (random() - 0.5) * 2 * LAMP_SOFT - x, ly = lamp.at[1] + (random() - 0.5) * 2 * LAMP_SOFT - y, lz = lamp.at[2] + (random() - 0.5) * 2 * LAMP_SOFT - z
      const d = Math.hypot(lx, ly, lz)
      // What stands that close is its shade, already in the lamp's power; lit from so near it would show as specks on the floor.
      if (d >= LAMP_OWN && d < lamp.range) add(lamp.color, fade(d, lamp.range), lx / d, ly / d, lz / d, d, d - LAMP_OWN)
    }
  }

  const light = [0, 0, 0]
  let inside = false
  /** Light that comes back along a ray. */
  const follow = (x: number, y: number, z: number, ax: number, ay: number, az: number) => {
    let r = 1, g = 1, b = 1
    light[0] = light[1] = light[2] = 0
    inside = false
    ox = x; oy = y; oz = z; dx = ax; dy = ay; dz = az
    for (let bounce = 0, steps = 0; bounce < BOUNCES && steps < 24; steps++) {
      cast(1e4, false)
      if (hit < 0) {
        const px = Math.min(sky.width - 1, Math.floor((Math.atan2(dz, dx) / (2 * Math.PI) + 0.5) * sky.width)), py = Math.min(sky.height - 1, Math.floor((Math.asin(Math.max(-1, Math.min(1, dy))) / Math.PI + 0.5) * sky.height))
        const s = (py * sky.width + px) * 3
        light[0] += r * sky.data[s]; light[1] += g * sky.data[s + 1]; light[2] += b * sky.data[s + 2]
        return
      }
      const c = hit * 9, m = hit * STUFF
      const hx = ox + dx * hitT, hy = oy + dy * hitT, hz = oz + dz * hitT
      if (stuff[m + 5] === LEAF && random() < 0.5) { ox = hx + dx * 1e-3; oy = hy + dy * 1e-3; oz = hz + dz * 1e-3; continue }
      const ex = corners[c + 3] - corners[c], ey = corners[c + 4] - corners[c + 1], ez = corners[c + 5] - corners[c + 2], fx = corners[c + 6] - corners[c], fy = corners[c + 7] - corners[c + 1], fz = corners[c + 8] - corners[c + 2]
      let nx = ey * fz - ez * fy, ny = ez * fx - ex * fz, nz = ex * fy - ey * fx
      const l = Math.hypot(nx, ny, nz) || 1, back = nx * dx + ny * dy + nz * dz > 0
      const turn = (back ? -1 : 1) / l
      nx *= turn; ny *= turn; nz *= turn
      const pass = stuff[m + 4]
      if (back && steps === 0 && pass === 0 && stuff[m + 5] === SOLID) { inside = true; return }
      const cr = stuff[m], cg = stuff[m + 1], cb = stuff[m + 2], glow = stuff[m + 3]
      direct(hx, hy, hz, nx, ny, nz, pass)
      light[0] += r * cr * (glow + landed[0] / Math.PI); light[1] += g * cg * (glow + landed[1] / Math.PI); light[2] += b * cb * (glow + landed[2] / Math.PI)
      r *= cr; g *= cg; b *= cb
      if (Math.max(r, g, b) < 0.02) return
      const side = random() < pass ? -1 : 1
      // A direction over the face, as likely as it is straight: a point on a sphere sitting on it.
      const u = random() * 2 - 1, a = random() * 2 * Math.PI, s = Math.sqrt(1 - u * u)
      dx = nx * side + s * Math.cos(a); dy = ny * side + u; dz = nz * side + s * Math.sin(a)
      const dl = Math.hypot(dx, dy, dz) || 1
      dx /= dl; dy /= dl; dz /= dl
      ox = hx + nx * side * 2e-3; oy = hy + ny * side * 2e-3; oz = hz + nz * side * 2e-3
      bounce++
    }
  }

  // The same directions everywhere: what error is left changes smoothly from cell to cell instead of showing as noise.
  const ways = new Float32Array(rays * 3)
  for (let i = 0; i < rays; i++) { const y = 1 - (2 * (i + 0.5)) / rays, s = Math.sqrt(1 - y * y), a = i * 2.399963229728653; ways[i * 3] = Math.cos(a) * s; ways[i * 3 + 1] = y; ways[i * 3 + 2] = Math.sin(a) * s }

  const [nx, ny] = grid.count, { from, cell } = grid
  const out = new Float32Array(nx * ny * (z1 - z0) * 7)
  const luma = (r: number, g: number, b: number) => r * 0.2126 + g * 0.7152 + b * 0.0722
  for (let k = z0, o = 0; k < z1; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, o += 7) {
    const x = from[0] + (i + 0.5) * cell, y = from[1] + (j + 0.5) * cell, z = from[2] + (k + 0.5) * cell
    let r = 0, g = 0, b = 0, lx = 0, ly = 0, lz = 0, buried = 0
    for (let w = 0; w < rays; w++) {
      seed = Math.imul(w + 1, 0x9e3779b1) ^ Math.imul(o + 1, 0x85ebca6b) ^ Math.imul(k + 1, 0xc2b2ae35)
      const ax = ways[w * 3], ay = ways[w * 3 + 1], az = ways[w * 3 + 2]
      follow(x, y, z, ax, ay, az)
      if (inside) { buried++; continue }
      const v = luma(light[0], light[1], light[2])
      r += light[0]; g += light[1]; b += light[2]
      lx += ax * v; ly += ay * v; lz += az * v
    }
    if (buried > rays * 0.2) { out[o] = -1; continue }
    const n = 1 / Math.max(1, rays - buried)
    r *= n; g *= n; b *= n; lx *= n; ly *= n; lz *= n
    for (const lamp of lamps) {
      let seen = 0
      const vx = lamp.at[0] - x, vy = lamp.at[1] - y, vz = lamp.at[2] - z, d = Math.max(0.05, Math.hypot(vx, vy, vz))
      if (d >= lamp.range) continue
      const tries = 12
      for (let t = 0; t < tries; t++) {
        ox = x; oy = y; oz = z
        dx = vx + (random() - 0.5) * 2 * LAMP_SOFT; dy = vy + (random() - 0.5) * 2 * LAMP_SOFT; dz = vz + (random() - 0.5) * 2 * LAMP_SOFT
        const l = Math.hypot(dx, dy, dz) || 1
        dx /= l; dy /= l; dz /= l
        seen += cast(l, true, l - LAMP_OWN)
      }
      // As much as a face turned to it would get, shared out over the whole sphere.
      const e = ((seen / tries) * fade(Math.max(d, LAMP_OWN), lamp.range)) / (4 * Math.PI)
      const cr = lamp.color[0] * e, cg = lamp.color[1] * e, cb = lamp.color[2] * e, v = luma(cr, cg, cb)
      r += cr; g += cg; b += cb
      lx += (vx / d) * v; ly += (vy / d) * v; lz += (vz / d) * v
    }
    const all = Math.max(1e-6, luma(r, g, b))
    out[o] = r; out[o + 1] = g; out[o + 2] = b
    out[o + 3] = lx / all; out[o + 4] = ly / all; out[o + 5] = lz / all
    out[o + 6] = 1
  }
  return out
}

/** How three's point lights weaken with distance. */
function fade(d: number, range: number): number {
  const w = Math.max(0, Math.min(1, 1 - Math.pow(d / range, 4)))
  return (w * w) / Math.max(d * d, 0.01)
}

/** Cells inside things take the light of those beside them, so that a surface's own side of the grid is never dark. */
export function fillBuried(cells: Float32Array, [nx, ny, nz]: readonly [number, number, number]): void {
  for (let pass = 0; pass < 4; pass++) {
    const was = cells.slice()
    for (let k = 0, o = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, o += 7) {
      if (was[o] >= 0) continue
      const sum = new Float64Array(7)
      let n = 0
      for (let c = -1; c <= 1; c++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const x = i + a, y = j + b, z = k + c
        if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue
        const p = ((z * ny + y) * nx + x) * 7
        if (was[p] < 0) continue
        const w = 1 / (a * a + b * b + c * c)
        for (let q = 0; q < 7; q++) sum[q] += was[p + q] * w
        n += w
      }
      if (n) for (let q = 0; q < 7; q++) cells[o + q] = sum[q] / n
    }
  }
  for (let o = 0; o < cells.length; o += 7) if (cells[o] < 0) cells.fill(0, o, o + 7)
}
