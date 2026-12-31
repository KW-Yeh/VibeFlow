/*
 * The head of a file of light worked out beforehand (docs/features/habitat-baking).
 * Imports nothing: the page writes and reads whole files (renderer/lib/habitat/bake/format.ts),
 * core only has to know what it is keeping for a person's theme.
 */

/** 'VBAK' */
export const LIGHT_MAGIC = 0x4b414256
export const LIGHT_HEAD = 52
/** `bytes` as it travels and is kept, packed; `cells` of its grid, eight bytes each. */
export const LIGHT_LIMITS = { bytes: 8_000_000, cells: 600_000 } as const

export interface LightHead {
  version: number
  /** Of the theme it was worked out for. */
  fingerprint: string
  /** A first, quick version: a finer one is to follow. */
  rough: boolean
  grid: { from: [number, number, number]; cell: number; count: [number, number, number] }
}

/** Null when the bytes, unpacked, are not such a file or not all of one. */
export function readLightHead(bytes: Uint8Array): LightHead | null {
  if (bytes.byteLength < LIGHT_HEAD) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(0, true) !== LIGHT_MAGIC) return null
  const three = (read: (i: number) => number) => [read(0), read(1), read(2)] as [number, number, number]
  const from = three((i) => view.getFloat32(24 + i * 4, true)), cell = view.getFloat32(36, true), count = three((i) => view.getUint32(40 + i * 4, true))
  const cells = count[0] * count[1] * count[2], fingerprint = String.fromCharCode(...bytes.subarray(8, 22))
  if (!cells || cells > LIGHT_LIMITS.cells || bytes.byteLength !== LIGHT_HEAD + cells * 8 || !/^[0-9a-f]{14}$/.test(fingerprint) || !from.every(Number.isFinite) || !(cell > 0 && cell < 100)) return null
  return { version: view.getUint32(4, true), fingerprint, rough: bytes[22] === 1, grid: { from, cell, count } }
}
