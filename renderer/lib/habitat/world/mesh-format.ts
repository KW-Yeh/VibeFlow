/*
 * The finer shapes of the built-in themes (docs/features/habitat-baking), worked out by
 * scripts/make-habitat-meshes.mjs: public/habitat/meshes.bin is gzip over a line of JSON
 * and then, mesh by mesh, its numbers as differences from the one before, high bytes apart from low.
 */

export interface Piece {
  /** One past its last vertex; it starts where the piece before it ended. */
  end: number
  /** The axis its grain follows. */
  along: 0 | 1 | 2
  /** Darker (-1) to lighter (1) than its material. */
  tone: number
}

export interface Mesh {
  /** -32767 to 32767 across its size, about its middle. */
  position: Int16Array
  /** -127 to 127. */
  normal: Int8Array
  /** How open each vertex lies: 255 is not shaded by its own neighbours at all. */
  open: Uint8Array
  pieces: Piece[]
  /** From all its triangles to a few. */
  levels: Uint16Array[]
}

/** How much of the detail each level is for: the first whose number the asked-for detail reaches. */
export const LEVELS = [{ share: 1, from: 0.7 }, { share: 0.32, from: 0.3 }, { share: 0.1, from: 0 }] as const

interface Head { hash: string; meshes: { name: string; count: number; pieces: [number, number, number][]; levels: number[] }[] }

/** Differences from `apart` places before, small ones first: 0, -1, 1, -2, … */
function squeeze(values: ArrayLike<number>, apart: number): Uint8Array {
  const n = values.length, out = new Uint8Array(n * 2)
  for (let i = 0; i < n; i++) {
    const plane = i % apart, at = plane * (n / apart) + (i - plane) / apart
    const d = values[i] - (i < apart ? 0 : values[i - apart]), z = d < 0 ? -d * 2 - 1 : d * 2
    // Up to 17 bits: the wrapped rest comes back right, as every value fits in 16.
    out[at] = z & 255
    out[n + at] = (z >> 8) & 255
  }
  return out
}

function unsqueeze<T extends Int16Array | Uint16Array | Int8Array | Uint8Array>(bytes: Uint8Array, out: T, apart: number, wide: boolean): T {
  const n = out.length, each = n / apart
  for (let i = 0; i < n; i++) {
    const plane = i % apart, at = plane * each + (i - plane) / apart, z = bytes[at] | (wide ? bytes[n + at] << 8 : 0)
    out[i] = (z & 1 ? -(z + 1) / 2 : z / 2) + (i < apart ? 0 : out[i - apart])
  }
  return out
}

/** Every step between two values must stay within 32767. */
export function packMeshes(hash: string, meshes: [string, Mesh][]): Uint8Array {
  const head: Head = { hash, meshes: meshes.map(([name, m]) => ({ name, count: m.open.length, pieces: m.pieces.map((p) => [p.end, p.along, p.tone]), levels: m.levels.map((l) => l.length) })) }
  const parts: Uint8Array[] = [new TextEncoder().encode(`${JSON.stringify(head)}\n`)]
  for (const [, m] of meshes) {
    // Half the reach, so that no step is too long for its two bytes.
    parts.push(squeeze(m.position.map((v) => v >> 1), 3))
    const whole = m.normal.length
    parts.push(squeeze(m.normal.map((v) => v >> 1), 3).subarray(0, whole), squeeze(m.open.map((v) => v >> 1), 1).subarray(0, m.open.length))
    for (const level of m.levels) parts.push(squeeze(level, 1))
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

/** Null when the bytes are not the meshes this version was written with. */
export function unpackMeshes(bytes: Uint8Array, hash: string): Map<string, Mesh> | null {
  const line = bytes.indexOf(10)
  if (line < 0) return null
  let head: Head
  try { head = JSON.parse(new TextDecoder().decode(bytes.subarray(0, line))) as Head } catch { return null }
  if (head.hash !== hash) return null
  let at = line + 1
  const take = (n: number) => bytes.subarray(at, at += n)
  const out = new Map<string, Mesh>()
  for (const m of head.meshes) {
    const position = unsqueeze(take(m.count * 6), new Int16Array(m.count * 3), 3, true).map((v) => v * 2)
    const normal = unsqueeze(take(m.count * 3), new Int8Array(m.count * 3), 3, false).map((v) => v * 2)
    const open = unsqueeze(take(m.count), new Uint8Array(m.count), 1, false).map((v) => v * 2 + 1)
    const levels = m.levels.map((n) => unsqueeze(take(n * 2), new Uint16Array(n), 1, true))
    out.set(m.name, { position, normal, open, pieces: m.pieces.map(([end, along, tone]) => ({ end, along: along as Piece['along'], tone })), levels })
  }
  return at === bytes.length ? out : null
}
