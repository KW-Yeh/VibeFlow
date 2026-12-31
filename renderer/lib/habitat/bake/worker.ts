import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'
import { loadModels } from '../assets/models'
import { loadMeshes } from '../world/meshes'
import { gridOf } from './area'
import { encodeBake, packBake, type BakeGrid } from './format'
import { openSky, surveyTheme } from './survey'
import { buildTree, fillBuried, gather, type TraceScene, type Tree } from './trace'

/*
 * Works out the light of a theme beside the page (docs/features/habitat-baking, phase 4).
 * One worker leads: it builds the world, hands out slices of the grid and packs what comes
 * back. The others follow light. They talk over ports, so nothing of it passes through the page.
 */

export interface LeadOrder {
  theme: HabitatTheme
  models: Readonly<Record<string, string>>
  fingerprint: string
  /** The rough version is there already. */
  finish: boolean
  helpers: MessagePort[]
}
export type LeadNews =
  | { kind: 'progress'; done: number }
  | { kind: 'light'; dataBase64: string; rough: boolean }
  | { kind: 'failed'; reason: string }

interface Slice { grid: BakeGrid; rays: number; z: number }

/** A theme with more than this would take too much memory in each worker. */
const MOST_TRIANGLES = 1_500_000
/** The rough version first: wider cells and fewer rays, a small share of the work. */
const PASSES = [{ rough: true, share: 1.5, rays: 80 }, { rough: false, share: 1, rays: 256 }]

// The DOM's types are those of a page.
const page = self as unknown as { postMessage(news: LeadNews): void; onmessage: ((event: MessageEvent) => void) | null }

page.onmessage = ({ data }: MessageEvent<{ lead: LeadOrder } | { help: MessagePort }>) => {
  if ('help' in data) help(data.help)
  else void lead(data.lead).catch((err: unknown) => page.postMessage({ kind: 'failed', reason: err instanceof Error ? err.message : String(err) }))
}

function help(port: MessagePort): void {
  let scene: TraceScene | null = null, tree: Tree | null = null
  port.onmessage = ({ data }: MessageEvent<{ scene: TraceScene; tree: Tree } | Slice>) => {
    if ('scene' in data) { ({ scene, tree } = data); return }
    const cells = gather(scene!, tree!, data.grid, data.rays, data.z, data.z + 1)
    port.postMessage({ z: data.z, cells }, [cells.buffer as ArrayBuffer])
  }
}

async function lead({ theme, models, fingerprint, finish, helpers }: LeadOrder): Promise<void> {
  const [things] = await Promise.all([loadModels(models), loadMeshes(theme)])
  const scene = surveyTheme(theme, things, new OffscreenCanvas(1, 1), MOST_TRIANGLES)
  if (!scene) throw new Error('主題的東西太多')
  const tree = buildTree(scene.triangles), open = openSky(scene.sky)
  const passes = PASSES.filter((pass) => !pass.rough || !finish).map((pass) => {
    const grid = gridOf(theme, scene.triangles, pass.share)
    return { ...pass, grid, work: grid.count[0] * grid.count[1] * pass.rays }
  })
  const all = passes.reduce((sum, { work, grid }) => sum + work * grid.count[2], 0)
  // The last takes the lead's own copy: it is not needed here any more.
  helpers.forEach((port, i) => port.postMessage({ scene, tree }, i < helpers.length - 1 ? [] : [scene.triangles.corners.buffer, scene.triangles.stuff.buffer, tree.nodes.buffer, tree.links.buffer, tree.order.buffer] as ArrayBuffer[]))

  let done = 0
  for (const { grid, rays, rough, work } of passes) {
    const [nx, ny, nz] = grid.count, cells = new Float32Array(nx * ny * nz * 7)
    let next = 0
    await Promise.all(helpers.map((port) => new Promise<void>((resolve) => {
      const more = () => { if (next < nz) port.postMessage({ grid, rays, z: next++ } satisfies Slice); else resolve() }
      port.onmessage = ({ data }: MessageEvent<{ z: number; cells: Float32Array }>) => {
        cells.set(data.cells, data.z * nx * ny * 7)
        done += work
        page.postMessage({ kind: 'progress', done: done / all })
        more()
      }
      more()
    })))
    fillBuried(cells, grid.count)
    page.postMessage({ kind: 'light', rough, dataBase64: await packed(packBake(encodeBake(cells, grid, open, fingerprint, rough))) })
  }
}

async function packed(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const zip = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
  let text = ''
  for (let i = 0; i < zip.length; i += 32768) text += String.fromCharCode(...zip.subarray(i, i + 32768))
  return btoa(text)
}
