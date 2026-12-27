/** Seeded randomness and gradient noise used while a theme is built. */

export type Random = () => number

export function seeded(seed: number): Random {
  let a = (seed | 0) + 0x6d2b79f5
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function hashText(text: string): number {
  let h = 2166136261
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619)
  return h >>> 0
}

export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (lo: number, hi: number, v: number) => {
  const t = clamp((v - lo) / (hi - lo), 0, 1)
  return t * t * (3 - 2 * t)
}

const TABLE = new Uint8Array(512)
const GRAD = new Float32Array(256 * 3)
{
  const random = seeded(1977)
  const order = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  for (let i = 0; i < 512; i++) TABLE[i] = order[i & 255]
  for (let i = 0; i < 256; i++) {
    const z = random() * 2 - 1
    const a = random() * Math.PI * 2
    const r = Math.sqrt(1 - z * z)
    GRAD.set([Math.cos(a) * r, z, Math.sin(a) * r], i * 3)
  }
}

const ease = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)

function corner(ix: number, iy: number, iz: number, x: number, y: number, z: number): number {
  const g = TABLE[TABLE[TABLE[ix & 255] + (iy & 255)] + (iz & 255)] * 3
  return GRAD[g] * x + GRAD[g + 1] * y + GRAD[g + 2] * z
}

/** Gradient noise, about -1 to 1. */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z)
  const fx = x - ix, fy = y - iy, fz = z - iz
  const u = ease(fx), v = ease(fy), w = ease(fz)
  const a = mix(corner(ix, iy, iz, fx, fy, fz), corner(ix + 1, iy, iz, fx - 1, fy, fz), u)
  const b = mix(corner(ix, iy + 1, iz, fx, fy - 1, fz), corner(ix + 1, iy + 1, iz, fx - 1, fy - 1, fz), u)
  const c = mix(corner(ix, iy, iz + 1, fx, fy, fz - 1), corner(ix + 1, iy, iz + 1, fx - 1, fy, fz - 1), u)
  const d = mix(corner(ix, iy + 1, iz + 1, fx, fy - 1, fz - 1), corner(ix + 1, iy + 1, iz + 1, fx - 1, fy - 1, fz - 1), u)
  return mix(mix(a, b, v), mix(c, d, v), w) * 1.5
}

export function fbm3(x: number, y: number, z: number, octaves: number): number {
  let sum = 0, amplitude = 0.5, f = 1
  for (let i = 0; i < octaves; i++) {
    sum += noise3(x * f, y * f, z * f) * amplitude
    amplitude *= 0.5
    f *= 2.03
  }
  return sum
}
