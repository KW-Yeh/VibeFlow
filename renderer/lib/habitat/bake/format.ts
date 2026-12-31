import { MESHES } from '../../../../packages/core/src/habitat-meshes'
import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'

/*
 * Light worked out beforehand (docs/features/habitat-baking): a grid of points
 * through a theme's middle, each holding the light that arrives there from the
 * sky, the lamps and everything they bounce off. The sun's own light is not in
 * it: that keeps its sharp shadow and is drawn live.
 *
 * A file is gzip over: magic, version, fingerprint, grid, then two bytes-four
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
  grid: BakeGrid
  /** Average light from all round (RGB9E5). */
  colour: Uint32Array
  /** Where it mostly comes from: the mean direction (length 0 to 1, as bytes about 128), then how much of the open sky's light there is. */
  lean: Uint8Array
}

const MAGIC = 0x4b414256 // 'VBAK'
/** Raise it when the same theme must be baked again: another format, or another way of building the world. */
export const BAKE_VERSION = 1
const HEAD = 52

/** What a bake depends on. Characters, the camera, the look and the grade can change without making it wrong. */
export function fingerprintOf(theme: HabitatTheme): string {
  const { sky, ground, materials, objects, placements, stations, lamps, mirrors, ui } = theme
  const shapes = [...new Set(Object.values(objects).flatMap((o) => (o.parts ?? []).flatMap((p) => (p.shape === 'mesh' && p.mesh ? [p.mesh] : []))))].map((name) => `${name} ${MESHES[name]?.hash}`)
  const text = JSON.stringify([
    BAKE_VERSION, sky, ground, materials, objects, placements, stations.map(({ at, turn, props }) => [at, turn, props]),
    (theme.rests ?? []).map((r) => r.at), lamps, mirrors, ui.accent, theme.look.noise,
    ...shapes,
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

export function packBake({ fingerprint, grid, colour, lean }: Bake): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(HEAD + colour.byteLength + lean.byteLength)
  const view = new DataView(out.buffer)
  view.setUint32(0, MAGIC, true)
  view.setUint32(4, BAKE_VERSION, true)
  for (let i = 0; i < 14; i++) out[8 + i] = fingerprint.charCodeAt(i)
  grid.from.forEach((v, i) => view.setFloat32(24 + i * 4, v, true))
  view.setFloat32(36, grid.cell, true)
  grid.count.forEach((v, i) => view.setUint32(40 + i * 4, v, true))
  out.set(new Uint8Array(colour.buffer, colour.byteOffset, colour.byteLength), HEAD)
  out.set(lean, HEAD + colour.byteLength)
  return out
}

/** Null when the bytes are not a bake this version reads. */
export function unpackBake(bytes: ArrayBuffer): Bake | null {
  if (bytes.byteLength < HEAD) return null
  const view = new DataView(bytes)
  if (view.getUint32(0, true) !== MAGIC || view.getUint32(4, true) !== BAKE_VERSION) return null
  const three = (read: (i: number) => number) => [read(0), read(1), read(2)] as [number, number, number]
  const count = three((i) => view.getUint32(40 + i * 4, true))
  const cells = count[0] * count[1] * count[2]
  if (!cells || bytes.byteLength !== HEAD + cells * 8) return null
  return {
    fingerprint: String.fromCharCode(...new Uint8Array(bytes, 8, 14)),
    grid: { from: three((i) => view.getFloat32(24 + i * 4, true)), cell: view.getFloat32(36, true), count },
    colour: new Uint32Array(bytes, HEAD, cells),
    lean: new Uint8Array(bytes, HEAD + cells * 4, cells * 4),
  }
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
