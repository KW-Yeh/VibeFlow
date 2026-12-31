import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'
import type { BakeGrid } from './format'
import { SOLID, STUFF, type Triangles } from './trace'

/** Cells of a finished bake: about 3 MB on the graphics card. */
const CELLS = 370_000
const FINEST = 0.15
/** Metres kept free round what matters: the light of the grid gives way to the plain sky's over its last metre. */
const ROUND = 2
const HIGHEST = 6.2

/**
 * The box of a person's theme that is worth working out: where its characters go, its lamps and what is lit by
 * them, not the far hills. `share` above 1 makes the cells that much wider. (The built-in ones have theirs in scripts/bake-habitat.mjs.)
 */
export function gridOf(theme: HabitatTheme, { count, corners, stuff }: Triangles, share = 1): BakeGrid {
  const low = [Infinity, Infinity], high = [-Infinity, -Infinity]
  const reach = (x: number, z: number, by: number) => {
    low[0] = Math.min(low[0], x - by); low[1] = Math.min(low[1], z - by)
    high[0] = Math.max(high[0], x + by); high[1] = Math.max(high[1], z + by)
  }
  for (const { at } of theme.stations) reach(at[0], at[2], ROUND)
  for (const { at } of theme.rests ?? []) reach(at[0], at[2], ROUND)
  for (const [x, z, wide, deep] of theme.roam) { reach(x - wide / 2, z - deep / 2, ROUND); reach(x + wide / 2, z + deep / 2, ROUND) }
  for (const { at, range } of theme.lamps) reach(at[0], at[2], Math.min(ROUND, range))
  theme.ground.size.forEach((size, k) => { low[k] = Math.max(low[k], -size / 2 - 0.5); high[k] = Math.min(high[k], size / 2 + 0.5) })

  let top = 0
  for (let t = 0; t < count; t++) {
    const c = t * 9, x = corners[c], z = corners[c + 2]
    if (stuff[t * STUFF + 5] !== SOLID || x < low[0] || x > high[0] || z < low[1] || z > high[1]) continue
    top = Math.max(top, corners[c + 1], corners[c + 4], corners[c + 7])
  }
  const from: BakeGrid['from'] = [low[0], -0.2, low[1]], to = [high[0], Math.max(1.8, Math.min(HIGHEST, top + 0.3)), high[1]]
  const wide = from.map((v, k) => to[k] - v)
  const cell = Math.max(FINEST, Math.cbrt((wide[0] * wide[1] * wide[2]) / CELLS)) * share
  return { from, cell, count: wide.map((v) => Math.max(2, Math.ceil(v / cell))) as BakeGrid['count'] }
}
