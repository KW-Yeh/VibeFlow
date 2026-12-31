import { LIGHT_HEAD, LIGHT_MAGIC, readLightHead } from '../../../../packages/core/src/habitat-light'
import { MESHES } from '../../../../packages/core/src/habitat-meshes'
import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'

/*
 * Light worked out beforehand (docs/features/habitat-baking): a grid of points
 * through a theme's middle, each holding the light that arrives there from the
 * sky, the lamps and everything they bounce off. The sun's own light is not in
 * it: that keeps its sharp shadow and is drawn live.
 *
 * A file is gzip over: a head (packages/core/src/habitat-light.ts), then two bytes-four
 * pictures of the grid, x fastest, then y, then z.
 */

export interface BakeGrid {
  /** Corner of the first cell, in metres; a value sits in the middle of its cell. */
  from: [number, number, number]
  /** Metres across one cell. */
  cell: number
  count: [number, number, number]
}

export interface Bake {
  fingerprint: string
  /** Worked out quickly, to be replaced by a finer one. */
  rough: boolean
  grid: BakeGrid
  /** Average light from all round (RGB9E5). */
  colour: Uint32Array
  /** Where it mostly comes from: the mean direction (length 0 to 1, as bytes about 128), then how much of the open sky's light there is. */
  lean: Uint8Array
}

/** Raise it when the same theme must be baked again: another format, or another way of building the world. */
export const BAKE_VERSION = 1

/** What a bake depends on. Characters, the camera, the look and the grade can change without making it wrong. `models`: the version of each of the library's that the theme uses. */
export function fingerprintOf(theme: HabitatTheme, models: Readonly<Record<string, string>> = {}): string {
  const { sky, ground, materials, objects, placements, stations, lamps, mirrors, ui } = theme
  const shapes = [...new Set(Object.values(objects).flatMap((o) => (o.parts ?? []).flatMap((p) => (p.shape === 'mesh' && p.mesh ? [p.mesh] : []))))].map((name) => `${name} ${MESHES[name]?.hash}`)
  const text = JSON.stringify([
    BAKE_VERSION, sky, ground, materials, objects, placements, stations.map(({ at, turn, props }) => [at, turn, props]),
    (theme.rests ?? []).map((r) => r.at), lamps, mirrors, ui.accent, theme.look.noise,
    ...shapes, ...Object.entries(models).map(([name, version]) => `${name}@${version}`).sort(),
  ])
  // cyrb53
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(16).padStart(14, '0')
}

export function packBake({ fingerprint, rough, grid, colour, lean }: Bake): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(LIGHT_HEAD + colour.byteLength + lean.byteLength)
  const view = new DataView(out.buffer)
  view.setUint32(0, LIGHT_MAGIC, true)
  view.setUint32(4, BAKE_VERSION, true)
  for (let i = 0; i < 14; i++) out[8 + i] = fingerprint.charCodeAt(i)
  out[22] = rough ? 1 : 0
  grid.from.forEach((v, i) => view.setFloat32(24 + i * 4, v, true))
  view.setFloat32(36, grid.cell, true)
  grid.count.forEach((v, i) => view.setUint32(40 + i * 4, v, true))
  out.set(new Uint8Array(colour.buffer, colour.byteOffset, colour.byteLength), LIGHT_HEAD)
  out.set(lean, LIGHT_HEAD + colour.byteLength)
  return out
}

/** Null when the bytes are not a bake this version reads. */
export function unpackBake(bytes: ArrayBuffer): Bake | null {
  const head = readLightHead(new Uint8Array(bytes))
  if (head?.version !== BAKE_VERSION) return null
  const { fingerprint, rough, grid } = head, cells = grid.count[0] * grid.count[1] * grid.count[2]
  return { fingerprint, rough, grid, colour: new Uint32Array(bytes, LIGHT_HEAD, cells), lean: new Uint8Array(bytes, LIGHT_HEAD + cells * 4, cells * 4) }
}

/** Three positive numbers in 32 bits, sharing one exponent, as WebGL's RGB9_E5 has them. */
export function toRgb9e5(r: number, g: number, b: number): number {
  const top = 65408
  const c = [r, g, b].map((v) => Math.min(top, Math.max(0, v || 0)))
  const most = Math.max(...c)
  if (most < 1e-9) return 0
  let e = Math.max(-16, Math.floor(Math.log2(most))) + 16
  let unit = Math.pow(2, e - 24)
  if (Math.floor(most / unit + 0.5) === 512) { e += 1; unit *= 2 }
  const [x, y, z] = c.map((v) => Math.floor(v / unit + 0.5))
  return ((e << 27) | (z << 18) | (y << 9) | x) >>> 0
}

/** What was gathered (trace.ts, seven numbers a cell) as it is kept; `open` is what a surface sees of the open sky on the whole. */
export function encodeBake(cells: Float32Array, grid: BakeGrid, open: number, fingerprint: string, rough: boolean): Bake {
  const count = cells.length / 7, colour = new Uint32Array(count), lean = new Uint8Array(count * 4)
  for (let i = 0; i < count; i++) {
    const c = cells.subarray(i * 7, i * 7 + 7)
    colour[i] = toRgb9e5(c[0], c[1], c[2])
    for (let k = 0; k < 3; k++) lean[i * 4 + k] = Math.round(128 + 127 * Math.max(-1, Math.min(1, c[3 + k])))
    lean[i * 4 + 3] = Math.round(255 * Math.min(1, (c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722) / open))
  }
  return { fingerprint, rough, grid, colour, lean }
}
