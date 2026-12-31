import type { HabitatThemeLight } from '../../../../packages/core/src/habitat'
import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'
import { BAKED } from './baked'
import { fingerprintOf, unpackBake, type Bake } from './format'

type Versions = Readonly<Record<string, string>>

/** Light that fits a theme as it is now, and where to get it. */
export interface Lit { url: string; fingerprint: string; rough: boolean }

/** What VibeFlow ships goes first; then what this computer has worked out (`light`, of theme `id`). Null when neither fits: the scene is then lit live. */
export function lightFor(theme: HabitatTheme, models: Versions = {}, id = '', light: HabitatThemeLight | null = null): Lit | null {
  const fingerprint = fingerprintOf(theme, models), file = BAKED[fingerprint]
  if (file) return { url: `/habitat/${file}`, fingerprint, rough: false }
  return light?.fingerprint === fingerprint ? { url: `/habitat-assets/${id}/light.bin?v=${light.version}`, fingerprint, rough: light.rough } : null
}

let last: { url: string; bake: Promise<Bake | null> } | null = null

/** Null when it cannot be had. */
export function loadBake({ url, fingerprint }: Lit): Promise<Bake | null> {
  if (last?.url === url) return last.bake
  const bake = read(url, fingerprint).catch(() => {
    last = null
    return null
  })
  last = { url, bake }
  return bake
}

async function read(url: string, fingerprint: string): Promise<Bake | null> {
  const response = await fetch(url)
  if (!response.ok || !response.body) throw new Error(`${response.status}`)
  const bytes = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  const bake = unpackBake(bytes)
  return bake?.fingerprint === fingerprint ? bake : null
}
