import * as THREE from 'three'

import type { Surface } from '../../../../packages/core/src/habitat-theme'
import { clamp, mix, seeded, smooth, type Random } from './noise'

/*
 * One tileable picture per surface, all in one texture array so that a whole
 * object draws with one material whatever it is made of. RG: normal, B:
 * roughness offset, A: how much of the second colour. The picture of `screen`
 * is its content instead: RGB colour, A cover.
 */

const N = 512
const MASK = N - 1

type Field = Float32Array

/** What a surface is when the theme does not say. `grain`: metres of one repeat. */
export interface SurfaceDefaults {
  grain: number
  roughness: number
  metalness: number
  subsurface: number
  /** Without a second colour: the first one times this. */
  second: number
  /** The pattern runs along the longest side of a part. */
  directed: boolean
}

const base: SurfaceDefaults = { grain: 1, roughness: 0.6, metalness: 0, subsurface: 0, second: 0.75, directed: false }
export const SURFACE_DEFAULTS: Record<Surface, SurfaceDefaults> = {
  plain: { ...base, second: 0.86 },
  grass: { ...base, grain: 1.3, roughness: 0.9, second: 0.55, subsurface: 0.35 },
  soil: { ...base, grain: 1.6, roughness: 0.95, second: 0.6 },
  bark: { ...base, grain: 0.9, roughness: 0.95, second: 0.42, directed: true },
  wood: { ...base, grain: 1.1, roughness: 0.55, second: 0.62, directed: true },
  leaf: { ...base, grain: 0.6, roughness: 0.55, second: 0.6, subsurface: 0.6 },
  stone: { ...base, grain: 1.2, roughness: 0.8, second: 0.68 },
  plaster: { ...base, grain: 1.6, roughness: 0.9, second: 0.9 },
  brick: { ...base, grain: 0.9, roughness: 0.85, second: 0.8 },
  tile: { ...base, grain: 1.2, roughness: 0.25, second: 0.6 },
  metal: { ...base, grain: 0.6, roughness: 0.35, metalness: 1, second: 0.8, directed: true },
  fabric: { ...base, grain: 0.16, roughness: 0.92, second: 0.72 },
  carpet: { ...base, grain: 0.5, roughness: 1, second: 0.75 },
  fur: { ...base, grain: 0.16, roughness: 0.8, second: 0.68, subsurface: 0.3 },
  feather: { ...base, grain: 0.22, roughness: 0.7, second: 0.72, subsurface: 0.2, directed: false },
  skin: { ...base, grain: 0.2, roughness: 0.5, second: 0.86, subsurface: 0.5 },
  paper: { ...base, grain: 0.4, roughness: 0.9, second: 0.94 },
  glass: { ...base, grain: 1, roughness: 0.06, second: 1 },
  screen: { ...base, grain: 1, roughness: 0.2, second: 1.6 },
  tatami: { ...base, grain: 0.5, roughness: 0.85, second: 0.72, directed: true },
}

const octaves = new Map<string, Field>()

/** Gradient noise repeating after px by py cells, about -1 to 1. */
function octave(px: number, py: number, seed: number): Field {
  // Few enough different ones that surfaces share them; neighbouring seeds stay apart.
  seed %= 3
  const key = `${px} ${py} ${seed}`
  const known = octaves.get(key)
  if (known) return known
  const random = seeded(seed * 7919 + px * 131 + py)
  const gx = new Float32Array(px * py), gy = new Float32Array(px * py)
  for (let i = 0; i < gx.length; i++) {
    const a = random() * Math.PI * 2
    gx[i] = Math.cos(a); gy[i] = Math.sin(a)
  }
  const out = new Float32Array(N * N)
  const left = new Int32Array(N), right = new Int32Array(N), part = new Float32Array(N), ease = new Float32Array(N)
  for (let x = 0; x < N; x++) {
    const u = (x * px) / N, ix = Math.floor(u), fx = u - ix
    left[x] = ix; right[x] = ix + 1 === px ? 0 : ix + 1; part[x] = fx; ease[x] = fx * fx * (3 - 2 * fx)
  }
  for (let y = 0; y < N; y++) {
    const v = (y * py) / N, iy = Math.floor(v), fy = v - iy
    const wy = fy * fy * (3 - 2 * fy)
    const r0 = iy * px, r1 = ((iy + 1) % py) * px
    for (let x = 0; x < N; x++) {
      const ix = left[x], jx = right[x], fx = part[x], wx = ease[x]
      const a = gx[r0 + ix] * fx + gy[r0 + ix] * fy
      const b = gx[r0 + jx] * (fx - 1) + gy[r0 + jx] * fy
      const c = gx[r1 + ix] * fx + gy[r1 + ix] * (fy - 1)
      const d = gx[r1 + jx] * (fx - 1) + gy[r1 + jx] * (fy - 1)
      const top = a + (b - a) * wx
      out[y * N + x] = (top + (c + (d - c) * wx - top) * wy) * 1.5
    }
  }
  octaves.set(key, out)
  return out
}

function fbm(px: number, py: number, count: number, seed = 1, gain = 0.5): Field {
  const out = new Float32Array(N * N)
  let amplitude = 1, total = 0
  for (let i = 0; i < count && Math.max(px, py) <= N / 2; i++, px *= 2, py *= 2) {
    const layer = octave(px, py, seed)
    for (let k = 0; k < out.length; k++) out[k] += layer[k] * amplitude
    total += amplitude
    amplitude *= gain
  }
  for (let k = 0; k < out.length; k++) out[k] /= total
  return out
}

interface Cells { near: Field; gap: Field; id: Field }

/** Cellular noise: distance to the nearest seed, distance to the border, a random value per cell. */
function cells(px: number, py: number, seed: number, warp?: Field, amount = 0): Cells {
  const random = seeded(seed)
  const sx = new Float32Array(px * py), sy = new Float32Array(px * py), sv = new Float32Array(px * py)
  for (let i = 0; i < sx.length; i++) { sx[i] = random(); sy[i] = random(); sv[i] = random() }
  const near = new Float32Array(N * N), gap = new Float32Array(N * N), id = new Float32Array(N * N)
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const k = y * N + x
    const bend = warp ? warp[k] * amount : 0
    const u = (x * px) / N + bend, v = (y * py) / N + (warp ? warp[(k + 7717) % warp.length] * amount : 0)
    const ix = Math.floor(u), iy = Math.floor(v)
    let f1 = 9, f2 = 9, who = 0
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const c = ((((iy + j) % py) + py) % py) * px + ((((ix + i) % px) + px) % px)
      const dx = ix + i + sx[c] - u, dy = iy + j + sy[c] - v
      const d = dx * dx + dy * dy
      if (d < f1) { f2 = f1; f1 = d; who = sv[c] } else if (d < f2) f2 = d
    }
    near[k] = Math.sqrt(f1); gap[k] = Math.sqrt(f2) - near[k]; id[k] = who
  }
  return { near, gap, id }
}

/** Many short hairs or blades laid over each other: height in one field, a random value per stroke in the other. */
function strokes(count: number, length: number, width: number, spread: number, random: Random): { height: Field; id: Field } {
  const height = new Float32Array(N * N), id = new Float32Array(N * N)
  for (let s = 0; s < count; s++) {
    let x = random() * N, y = random() * N
    let angle = Math.PI / 2 + (random() - 0.5) * spread
    const curl = ((random() - 0.5) * spread * 0.6) / length
    const long = length * (0.6 + random() * 0.8)
    const value = random(), top = 0.35 + (s / count) * 0.65
    const reach = Math.ceil(width)
    for (let t = 0; t < long; t++) {
      const along = t / long
      const w = width * (1 - along * along * 0.85)
      const lift = top * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, along * 0.8 + 0.15)))
      const nx = -Math.sin(angle), ny = Math.cos(angle)
      for (let r = -reach; r <= reach; r += 0.7) {
        const q = 1 - (r * r) / (w * w)
        if (q <= 0) continue
        const k = ((Math.round(y + ny * r) & MASK) * N) + (Math.round(x + nx * r) & MASK)
        const h = lift * (0.55 + 0.45 * q)
        if (h > height[k]) { height[k] = h; id[k] = value }
      }
      x += Math.cos(angle); y += Math.sin(angle)
      angle += curl
    }
  }
  return { height, id }
}

/** `bump`: the usual steepness of the surface, whatever the scale of `height`. */
interface Relief { height: Field; second: Field; rough: Field; bump: number }

const field = (at: (k: number, x: number, y: number) => number): Field => {
  const out = new Float32Array(N * N)
  for (let y = 0, k = 0; y < N; y++) for (let x = 0; x < N; x++, k++) out[k] = at(k, x, y)
  return out
}
const flat = (value: number) => new Float32Array(N * N).fill(value)

const RELIEFS: Record<Exclude<Surface, 'screen'>, () => Relief> = {
  plain() {
    const a = fbm(16, 16, 5, 1), b = fbm(3, 3, 4, 2)
    return { height: a, second: field((k) => 0.4 + b[k]), rough: field((k) => 0.5 + b[k] * 0.7 + a[k] * 0.4), bump: 0.05 }
  },
  grass() {
    const { height, id } = strokes(26000, 25, 2, 2.6, seeded(11))
    const b = fbm(4, 4, 4, 3)
    return { height: field((k) => height[k] + b[k] * 0.3), second: field((k) => 1.05 - height[k] * 1.05 + (id[k] - 0.5) * 0.6 + b[k] * 0.5), rough: field((k) => 0.45 + id[k] * 0.3 - height[k] * 0.15), bump: 0.5 }
  },
  soil() {
    const f = fbm(5, 5, 6, 4, 0.62), pebble = cells(26, 26, 5, fbm(8, 8, 2, 6), 0.4), coarse = fbm(3, 3, 4, 7)
    const lump = field((k) => (pebble.id[k] > 0.72 ? Math.sqrt(Math.max(0, 1 - (pebble.near[k] / 0.42) ** 2)) * (pebble.id[k] - 0.4) : 0))
    return { height: field((k) => f[k] + lump[k] * 0.55), second: field((k) => 0.45 + coarse[k] * 0.9 - f[k] * 0.9 - lump[k] * 0.7), rough: field((k) => 0.6 - lump[k] * 0.5 + coarse[k] * 0.6), bump: 0.42 }
  },
  bark() {
    const warp = fbm(5, 3, 4, 8), fine = fbm(24, 5, 4, 9, 0.6), broad = fbm(3, 2, 3, 10)
    const plate = cells(11, 3, 12, warp, 0.95)
    const height = field((k) => smooth(0.02, 0.42, plate.gap[k]) * (0.75 + plate.id[k] * 0.35) + fine[k] * 0.32)
    return { height, second: field((k) => 1.05 - height[k] * 1.1 + broad[k] * 0.5), rough: field((k) => 0.75 - height[k] * 0.4 + fine[k] * 0.4), bump: 0.7 }
  },
  wood() {
    const warp = fbm(3, 1, 3, 13), fibre = fbm(64, 3, 3, 14, 0.7), broad = fbm(2, 1, 3, 15)
    const ring = field((k, x) => {
      const t = (x / N) * 9 + warp[k] * 1.9
      const f = t - Math.floor(t)
      return f * f * (1 - smooth(0.86, 1, f))
    })
    return {
      height: field((k) => -ring[k] * 0.55 + fibre[k] * 0.45), second: field((k) => ring[k] * 0.75 + fibre[k] * 0.5 + broad[k] * 0.5 + 0.12),
      rough: field((k) => 0.45 + ring[k] * 0.25 + fibre[k] * 0.5 + broad[k] * 0.4), bump: 0.15,
    }
  },
  leaf() {
    // Overlapping leaves, for hedges and conifers made of plain shapes.
    const height = new Float32Array(N * N), id = new Float32Array(N * N), random = seeded(17)
    for (let s = 0; s < 900; s++) {
      const cx = random() * N, cy = random() * N, a = Math.PI / 2 + (random() - 0.5) * 2.4
      const long = 20 + random() * 18, wide = long * 0.36, value = random(), top = 0.4 + (s / 900) * 0.6
      const ca = Math.cos(a), sa = Math.sin(a)
      for (let j = -long; j <= long; j++) for (let i = -long; i <= long; i++) {
        const u = (i * ca + j * sa) / long, v = (-i * sa + j * ca) / wide
        if (u < -1 || u > 1) continue
        const edge = (1 - u * u) * (1 - u * 0.35)
        if (Math.abs(v) > edge) continue
        const k = ((Math.round(cy + j) & MASK) * N) + (Math.round(cx + i) & MASK)
        const h = top + 0.12 * u - 0.16 * Math.abs(v) - (Math.abs(v) < 0.06 ? 0.05 : 0)
        if (h > height[k]) { height[k] = h; id[k] = value }
      }
    }
    return { height, second: field((k) => 1.25 - height[k] * 1.15 + (id[k] - 0.5) * 0.6), rough: field((k) => 0.35 + id[k] * 0.35 + (1 - height[k]) * 0.4), bump: 0.6 }
  },
  stone() {
    const f = fbm(4, 4, 7, 18, 0.58), warp = fbm(6, 6, 4, 19), crack = cells(4, 4, 20, warp, 0.7), speck = fbm(90, 90, 2, 21)
    return {
      height: field((k) => f[k] - (1 - smooth(0, 0.035, crack.gap[k])) * 0.28 + speck[k] * 0.06), second: field((k) => 0.4 - f[k] * 1.1 + speck[k] * 0.45 + (1 - smooth(0, 0.045, crack.gap[k])) * 0.4),
      rough: field((k) => 0.55 + f[k] * 0.8 + speck[k] * 0.3), bump: 0.34,
    }
  },
  plaster() {
    const f = fbm(5, 5, 4, 22), fine = fbm(48, 48, 3, 23), trowel = fbm(9, 12, 4, 24)
    return { height: field((k) => fine[k] * 0.4 + trowel[k] * 0.45), second: field((k) => 0.4 + f[k] * 1.1 + trowel[k] * 0.4), rough: field((k) => 0.5 + trowel[k] * 0.7), bump: 0.1 }
  },
  brick() {
    const f = fbm(20, 20, 4, 25), edge = fbm(28, 28, 2, 26), random = seeded(27)
    const tone = Float32Array.from({ length: 64 }, random)
    const brick = field((k, x, y) => {
      const v = (y / N) * 12, row = Math.floor(v), u = (x / N) * 4 + (row % 2) * 0.5
      const dx = Math.min(u % 1, 1 - (u % 1)) * 0.225, dy = Math.min(v % 1, 1 - (v % 1)) * 0.075
      const d = Math.min(dx, dy) + edge[k] * 0.0022
      return smooth(0.0035, 0.0095, d)
    })
    const own = field((_k, x, y) => tone[(Math.floor((y / N) * 12) * 4 + (Math.floor((x / N) * 4 + (Math.floor((y / N) * 12) % 2) * 0.5) % 4)) & 63])
    return { height: field((k, x, y) => brick[k] * (0.9 + own[k] * 0.25 + (own[k] - 0.5) * (((y * 12) / N) % 1 - 0.5) * 0.35) + f[k] * 0.16), second: field((k) => (1 - brick[k]) * 1.1 + brick[k] * (own[k] * 0.42 + f[k] * 0.3)), rough: field((k) => 0.65 - brick[k] * 0.25 + own[k] * 0.2 + f[k] * 0.5), bump: 0.4 }
  },
  tile() {
    const f = fbm(4, 4, 4, 28), random = seeded(29), tone = Float32Array.from({ length: 16 }, random)
    const own = field((_k, x, y) => tone[(x >> 7) + (y >> 7) * 4])
    const body = field((_k, x, y) => {
      const d = Math.min(x & 127, 127 - (x & 127), y & 127, 127 - (y & 127))
      return smooth(0.8, 4.5, d)
    })
    return { height: field((k, x, y) => body[k] + ((own[k] - 0.5) * ((x & 127) - 64) + (own[(k + 5) & (N * N - 1)] - 0.5) * ((y & 127) - 64)) * 0.0012 + f[k] * 0.03), second: field((k) => (1 - body[k]) + body[k] * (own[k] * 0.2 + f[k] * 0.3)), rough: field((k) => 0.42 + (1 - body[k]) * 0.58 + own[k] * 0.1 + f[k] * 0.5), bump: 0.1 }
  },
  metal() {
    const brush = fbm(128, 2, 2, 30, 0.7), smudge = fbm(4, 4, 5, 31), scratch = strokes(90, 90, 0.9, 3, seeded(32)).height
    return { height: field((k) => brush[k] * 0.5 - scratch[k] * 0.5), second: field((k) => 0.3 + smudge[k] * 0.8 + brush[k] * 0.3), rough: field((k) => 0.5 + smudge[k] * 1.1 + brush[k] * 0.3 + scratch[k] * 0.25), bump: 0.035 }
  },
  fabric() {
    const soft = fbm(6, 6, 4, 33), slub = fbm(8, 64, 2, 34), slub2 = fbm(64, 8, 2, 35)
    const threads = 48
    const height = field((k, x, y) => {
      const u = (x / N) * threads, v = (y / N) * threads
      const over = (Math.floor(u) + Math.floor(v)) % 2 === 0
      const a = Math.sin((u % 1) * Math.PI), b = Math.sin((v % 1) * Math.PI)
      return over ? Math.sqrt(a) * (0.55 + 0.45 * b) + slub2[k] * 0.25 : Math.sqrt(b) * (0.55 + 0.45 * a) + slub[k] * 0.25
    })
    return { height, second: field((k) => 0.7 - height[k] * 0.5 + soft[k] * 0.5), rough: field((k) => 0.65 - height[k] * 0.2 + soft[k] * 0.4), bump: 0.5 }
  },
  tatami() {
    // Rushes laid side by side over the warp: long ribs along v, tied down in lines across.
    const soft = fbm(5, 5, 4, 43), fibre = fbm(6, 96, 2, 44), random = seeded(45), rushes = 56
    const tone = Float32Array.from({ length: rushes }, random)
    const own = field((_k, x) => tone[Math.floor((x / N) * rushes)])
    const height = field((k, x, y) => {
      const u = ((x / N) * rushes) % 1, v = ((y / N) * 14 + (Math.floor((x / N) * rushes) % 2) * 0.5) % 1
      return Math.sqrt(Math.max(0, 1 - (u * 2 - 1) ** 2)) * (0.72 + 0.28 * smooth(0, 0.12, Math.min(v, 1 - v))) + fibre[k] * 0.1
    })
    return { height, second: field((k) => 0.85 - height[k] * 0.6 + (own[k] - 0.5) * 0.7 + soft[k] * 0.5), rough: field((k) => 0.6 - height[k] * 0.2 + own[k] * 0.2), bump: 0.4 }
  },
  carpet() {
    const tuft = cells(58, 58, 36, fbm(20, 20, 2, 37), 0.5), soft = fbm(4, 4, 4, 38)
    const height = field((k) => 1 - tuft.near[k] * 1.1 + tuft.id[k] * 0.3)
    return { height, second: field((k) => 0.9 - height[k] * 0.6 + soft[k] * 0.6 + tuft.id[k] * 0.25), rough: field((k) => 0.6 - soft[k] * 0.2), bump: 0.6 }
  },
  fur() {
    const { height, id } = strokes(9000, 74, 2.1, 0.75, seeded(39)), clump = fbm(7, 4, 4, 40)
    return { height: field((k) => height[k] + clump[k] * 0.4), second: field((k) => 1 - height[k] * 0.9 + (id[k] - 0.5) * 0.35 + clump[k] * 0.6), rough: field((k) => 0.45 + id[k] * 0.3 + clump[k] * 0.4), bump: 0.42 }
  },
  feather() {
    // Rows of rounded feathers, each row over the tips of the one below; barbs run out from the shaft.
    const random = seeded(41), tone = Float32Array.from({ length: 64 }, random), soft = fbm(5, 5, 4, 42)
    const height = new Float32Array(N * N), second = new Float32Array(N * N)
    for (let y = 0, k = 0; y < N; y++) for (let x = 0; x < N; x++, k++) {
      let best = -1
      for (let r = 0; r < 3; r++) {
        const v = (y / N) * 8, row = Math.floor(v) + r - 1
        const u = (x / N) * 6 + (((row % 2) + 2) % 2) * 0.5
        const cell = Math.floor(u), du = (u - cell - 0.5) * 2, dv = v - row
        const long = dv / 1.75
        if (long < 0 || long > 1) continue
        // Tips point to small v (down the body); the lower row's tip lies on top.
        const wide = Math.sqrt(1 - (1 - Math.min(1, long * 2.1)) ** 2) * 1.12
        if (Math.abs(du) > wide) continue
        const h = 1 - long * 0.62 - du * du * 0.16
        if (h > best) {
          best = h
          const barb = Math.sin((Math.abs(du) * 9 - long * 15) * 5) * 0.03
          const shaft = Math.abs(du) < 0.05 ? 0.07 : 0
          height[k] = h + barb + shaft
          const rim = smooth(0.72, 1, Math.abs(du) / wide) + (1 - smooth(0, 0.2, long)) * 0.7
          second[k] = 0.25 + tone[((((row + 8) % 8) * 6 + (cell % 6)) & 63)] * 0.3 + rim * 0.35 + long * 0.55 + barb * 4 + soft[k] * 0.4
        }
      }
    }
    return { height, second, rough: field((k) => 0.45 + second[k] * 0.3), bump: 0.4 }
  },
  skin() {
    const pore = cells(110, 110, 43, fbm(16, 16, 2, 44), 0.5), soft = fbm(5, 5, 4, 45)
    return { height: field((k) => Math.min(pore.near[k], 0.5) + soft[k] * 0.35), second: field((k) => 0.3 + soft[k] * 0.6), rough: field((k) => 0.5 + soft[k] * 0.8 - pore.near[k] * 0.12), bump: 0.05 }
  },
  paper() {
    const f = fbm(40, 40, 3, 46), soft = fbm(4, 4, 4, 47)
    return { height: f, second: field((k) => 0.35 + soft[k] * 0.7 + f[k] * 0.4), rough: field((k) => 0.5 + soft[k] * 0.4), bump: 0.08 }
  },
  glass() {
    const smudge = fbm(3, 3, 5, 48)
    return { height: smudge, second: flat(0), rough: field((k) => 0.45 + smudge[k] * 0.8), bump: 0.008 }
  },
}

function pack({ height, second, rough, bump }: Relief): Uint8Array {
  let sum = 0
  for (let k = 0; k < height.length; k += 7) {
    const dx = height[(k & ~MASK) | ((k + 1) & MASK)] - height[(k & ~MASK) | ((k - 1) & MASK)]
    sum += dx * dx
  }
  const scale = (bump * 0.75) / Math.max(1e-6, Math.sqrt(sum / (height.length / 7)))
  const out = new Uint8Array(N * N * 4)
  for (let y = 0, k = 0; y < N; y++) {
    const up = ((y + 1) & MASK) * N, down = ((y - 1) & MASK) * N
    for (let x = 0; x < N; x++, k++) {
      const row = y * N
      const sx = clamp((height[row + ((x + 1) & MASK)] - height[row + ((x - 1) & MASK)]) * scale, -2.2, 2.2)
      const sy = clamp((height[up + x] - height[down + x]) * scale, -2.2, 2.2)
      const inv = 127.5 / Math.sqrt(1 + sx * sx + sy * sy)
      out[k * 4] = 127.5 - sx * inv
      out[k * 4 + 1] = 127.5 - sy * inv
      out[k * 4 + 2] = clamp(rough[k], 0, 1) * 255
      out[k * 4 + 3] = clamp(second[k], 0, 1) * 255
    }
  }
  return out
}

/** Four fields of slow noise, for what varies over metres rather than millimetres. */
function macro(): Uint8Array {
  const parts = [fbm(3, 3, 6, 50, 0.55), fbm(5, 5, 5, 51), fbm(9, 9, 5, 52, 0.6), fbm(24, 24, 3, 53)]
  const out = new Uint8Array(N * N * 4)
  for (let k = 0; k < N * N; k++) for (let c = 0; c < 4; c++) out[k * 4 + c] = clamp(0.5 + parts[c][k] * 0.95, 0, 1) * 255
  return out
}

/** Where hairs stand: R height of the hair's cone, G how long it grows, B its tone, A clumps. */
function strands(): Uint8Array {
  const c = cells(40, 40, 54), clump = fbm(8, 8, 4, 55)
  const out = new Uint8Array(N * N * 4)
  for (let k = 0; k < N * N; k++) {
    out[k * 4] = clamp(1 - c.near[k] * 1.25, 0, 1) * 255
    out[k * 4 + 1] = clamp(0.62 + c.id[k] * 0.38 + clump[k] * 0.35, 0, 1) * 255
    out[k * 4 + 2] = ((c.id[k] * 7.13) % 1) * 255
    out[k * 4 + 3] = clamp(0.5 + clump[k], 0, 1) * 255
  }
  return out
}

/** An editor window: sidebar, coloured lines of code, a chart. V runs upwards. */
function screen(): Uint8Array {
  const out = new Uint8Array(N * N * 4)
  const random = seeded(60)
  const fill = (x: number, y: number, w: number, h: number, c: number[], a: number) => {
    for (let j = Math.max(0, y | 0); j < Math.min(N, y + h); j++) for (let i = Math.max(0, x | 0); i < Math.min(N, x + w); i++) {
      const k = ((N - 1 - j) * N + i) * 4
      out[k] = c[0]; out[k + 1] = c[1]; out[k + 2] = c[2]; out[k + 3] = a * 255
    }
  }
  const white = [255, 255, 255]
  const inks = [[130, 190, 255], [255, 190, 120], [150, 235, 170], [225, 160, 255], [235, 240, 250]]
  fill(0, 0, N, N, white, 0.05)
  fill(0, 0, N, 26, white, 0.16)
  for (let i = 0; i < 3; i++) fill(12 + i * 18, 9, 9, 9, inks[(i + 1) % 5], 0.8)
  fill(90, 8, 110, 11, white, 0.45)
  fill(0, 26, 104, N, white, 0.1)
  for (let i = 0; i < 16; i++) fill(14 + (i % 4 ? 12 : 0), 44 + i * 27, 34 + random() * 40, 9, i === 5 ? inks[0] : white, i === 5 ? 0.9 : 0.3)
  let indent = 0
  for (let i = 0; i < 21; i++) {
    let x = 136 + indent * 18
    fill(114, 42 + i * 21, 10, 8, white, 0.18)
    const words = random() < 0.12 ? 0 : 1 + Math.floor(random() * 4)
    for (let w = 0; w < words && x < 330; w++) {
      const long = 14 + random() * 48
      fill(x, 42 + i * 21, long, 9, inks[Math.floor(random() * 5)], 0.85)
      x += long + 8
    }
    indent = clamp(indent + Math.floor(random() * 3) - 1, 0, 4)
  }
  fill(356, 40, 144, 190, white, 0.09)
  for (let i = 0; i < 8; i++) { const h = 24 + random() * 120; fill(370 + i * 16, 218 - h, 10, h, inks[i % 2 ? 0 : 2], 0.85) }
  fill(356, 244, 144, 236, white, 0.09)
  for (let i = 0; i < 9; i++) fill(370, 260 + i * 23, 40 + random() * 76, 9, i % 3 ? white : inks[1], i % 3 ? 0.35 : 0.8)
  return out
}

const pictures = new Map<string, Uint8Array>()

function picture(name: Surface | 'macro' | 'strands'): Uint8Array {
  let data = pictures.get(name)
  if (!data) {
    data = name === 'macro' ? macro() : name === 'strands' ? strands() : name === 'screen' ? screen() : pack(RELIEFS[name]())
    pictures.set(name, data)
  }
  return data
}

export interface SurfaceMaps {
  texture: THREE.DataArrayTexture
  /** Layer of each surface in use. */
  layer(surface: Surface): number
}

export const MACRO_LAYER = 0
export const STRANDS_LAYER = 1

export function buildSurfaceMaps(used: ReadonlySet<Surface>): SurfaceMaps {
  const names = ['macro', 'strands', ...used] as const
  const data = new Uint8Array(N * N * 4 * names.length)
  names.forEach((name, i) => data.set(picture(name), i * N * N * 4))
  octaves.clear()
  const texture = new THREE.DataArrayTexture(data, N, N, names.length)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  texture.needsUpdate = true
  // The pixels stay in `pictures`; once on the GPU the joined copy is dead weight.
  const layers = new Map<string, number>(names.map((name, i) => [name, i]))
  return { texture, layer: (surface) => layers.get(surface) ?? layers.get('plain') ?? 0 }
}

// ---- leaf cards ----

const CELL = 256
/** Cells of the atlas: a broad-leaved sprig, the same with many small leaves for large cards, long blades, round petals. */
export const LEAF_CELLS = { broad: 0, spray: 1, blade: 2, petal: 3 } as const

let leafPixels: Uint8Array[] | null = null

function drawLeaves(): Uint8Array {
  const size = CELL * 2
  const out = new Float32Array(size * size * 4)
  for (let k = 0; k < size * size; k++) { out[k * 4] = 0; out[k * 4 + 1] = 0; out[k * 4 + 2] = 0.5 }
  const leaf = (cell: number, x: number, y: number, angle: number, long: number, wide: number, tip: number, tone: number, tilt: number) => {
    const ox = (cell & 1) * CELL, oy = (cell >> 1) * CELL
    const ca = Math.cos(angle), sa = Math.sin(angle)
    const tx = x + ca * long, ty = y + sa * long, pad = wide + 2
    const x0 = Math.max(2, Math.floor(Math.min(x, tx) - pad)), x1 = Math.min(CELL - 3, Math.max(x, tx) + pad)
    const y0 = Math.max(2, Math.floor(Math.min(y, ty) - pad)), y1 = Math.min(CELL - 3, Math.max(y, ty) + pad)
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
      const across = -(px - x) * sa + (py - y) * ca
      if (across > wide + 1 || across < -wide - 1) continue
      const u = ((px - x) * ca + (py - y) * sa) / long
      if (u < -0.02 || u > 1.02) continue
      const half = wide * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(clamp(u, 0, 1), tip))), 0.8)
      const cover = clamp(half - Math.abs(across) + 0.5, 0, 1)
      if (cover <= 0) continue
      const k = ((oy + py) * size + ox + px) * 4
      const v = across / Math.max(1, wide)
      const vein = Math.abs(across) < 1.1 ? 0.22 : Math.abs(((u * 7 - Math.abs(v) * 1.6) % 1) - 0.5) < 0.09 ? 0.1 : 0
      const fold = clamp(across / Math.max(1, wide * 0.5), -1, 1) * 0.45
      const nx = -sa * fold + ca * tilt, ny = ca * fold + sa * tilt
      const a = Math.max(cover, 0)
      out[k] = mix(out[k], nx, a); out[k + 1] = mix(out[k + 1], ny, a)
      out[k + 2] = mix(out[k + 2], clamp(tone + vein * 0.5 + u * 0.12 - Math.abs(v) * 0.08, 0, 1), a)
      out[k + 3] = Math.max(out[k + 3], a)
    }
  }
  const random = seeded(71)
  for (const cell of [LEAF_CELLS.broad, LEAF_CELLS.spray]) {
    // Twigs fan out from the bottom, leaves alternate along each, the front ones last.
    const fine = cell === LEAF_CELLS.spray ? 0.52 : 1
    for (let layer = 0; layer < 3; layer++) for (let twig = 0; twig < 7 / fine; twig++) {
      const a = Math.PI / 2 + (twig - 3 / fine) * 0.4 * fine + (random() - 0.5) * 0.3
      const long = 120 + random() * 90
      const leaves = Math.round(10 / fine)
      for (let i = 1; i <= leaves; i++) {
        const t = i / leaves + (random() - 0.5) * 0.06
        const x = 128 + Math.cos(a) * long * t, y = 22 + Math.sin(a) * long * t
        const side = i % 2 ? 1 : -1
        leaf(cell, x, y, a + side * (0.7 + random() * 0.5) * (i === leaves ? 0.1 : 1), (27 + random() * 13) * fine, (10.5 + random() * 4) * fine, 0.8, 0.15 + layer * 0.17 + random() * 0.34, (random() - 0.5) * 0.7)
      }
    }
  }
  for (let i = 0; i < 46; i++) {
    const a = Math.PI / 2 + (random() - 0.5) * 1.7
    leaf(2, 128 + (random() - 0.5) * 60, 6, a, 130 + random() * 110, 3.4 + random() * 3, 0.5, 0.2 + (i / 46) * 0.4 + random() * 0.2, (random() - 0.5) * 0.6)
  }
  for (let flower = 0; flower < 9; flower++) {
    const fx = 40 + (flower % 3) * 88 + (random() - 0.5) * 30, fy = 40 + Math.floor(flower / 3) * 88 + (random() - 0.5) * 30
    const turn = random() * 6
    for (let i = 0; i < 6; i++) leaf(3, fx, fy, turn + (i * Math.PI) / 3, 32 + random() * 6, 13, 1.25, 0.45 + random() * 0.3, 0.5)
  }
  const bytes = new Uint8Array(size * size * 4)
  for (let k = 0; k < size * size; k++) {
    bytes[k * 4] = (out[k * 4] * 0.5 + 0.5) * 255
    bytes[k * 4 + 1] = (out[k * 4 + 1] * 0.5 + 0.5) * 255
    bytes[k * 4 + 2] = out[k * 4 + 2] * 255
    bytes[k * 4 + 3] = out[k * 4 + 3] * 255
  }
  return bytes
}

const histogram = (data: Uint8Array) => {
  const tally = new Uint32Array(256)
  for (let k = 3; k < data.length; k += 4) tally[data[k]]++
  return tally
}

/** Half the size, colours weighted by cover, alpha raised until as much of the card shows as before; else crowns thin out with distance. */
function shrink(data: Uint8Array, size: number, target: number): Uint8Array {
  const half = size / 2, out = new Uint8Array(half * half * 4)
  for (let y = 0; y < half; y++) for (let x = 0; x < half; x++) {
    let r = 0, g = 0, b = 0, a = 0, w = 0
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
      const k = ((y * 2 + j) * size + x * 2 + i) * 4, q = data[k + 3] + 0.5
      r += data[k] * q; g += data[k + 1] * q; b += data[k + 2] * q; a += data[k + 3]; w += q
    }
    const k = (y * half + x) * 4
    out[k] = r / w; out[k + 1] = g / w; out[k + 2] = b / w; out[k + 3] = a / 4
  }
  const tally = histogram(out)
  let threshold = 255, seen = 0
  while (threshold > 16 && (seen += tally[threshold]) < target * half * half) threshold--
  for (let k = 3; k < out.length; k += 4) out[k] = Math.min(255, (out[k] * 128) / threshold)
  return out
}

export function buildLeafTexture(): THREE.DataTexture {
  if (!leafPixels) {
    leafPixels = [drawLeaves()]
    const target = histogram(leafPixels[0]).subarray(128).reduce((sum, n) => sum + n, 0) / (CELL * CELL * 4)
    for (let size = CELL * 2; size > 1; size /= 2) leafPixels.push(shrink(leafPixels[leafPixels.length - 1], size, target))
  }
  const size = CELL * 2
  const texture = new THREE.DataTexture(leafPixels[0], size, size)
  texture.mipmaps = leafPixels.map((data, i) => ({ data, width: size >> i, height: size >> i })) as typeof texture.mipmaps
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.magFilter = THREE.LinearFilter
  texture.generateMipmaps = false
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}
