import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'
import { BAKED } from './baked'
import { fingerprintOf, unpackBake, type Bake } from './format'

/** The file with this theme's light, when VibeFlow ships one and the theme is still as it was baked. */
export const bakedFile = (theme: HabitatTheme): string | null => BAKED[fingerprintOf(theme)] ?? null

let last: { file: string; bake: Promise<Bake | null> } | null = null

/** Null when there is none or it cannot be had: the scene is then lit live, as any other theme. */
export function loadBake(theme: HabitatTheme): Promise<Bake | null> {
  const file = bakedFile(theme)
  if (!file) return Promise.resolve(null)
  if (last?.file === file) return last.bake
  const bake = read(file, fingerprintOf(theme)).catch(() => {
    last = null
    return null
  })
  last = { file, bake }
  return bake
}

async function read(file: string, fingerprint: string): Promise<Bake | null> {
  const response = await fetch(`/habitat/${file}`)
  if (!response.ok || !response.body) throw new Error(`${response.status}`)
  const bytes = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const bake = unpackBake(bytes)
  return bake?.fingerprint === fingerprint ? bake : null
}
