import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'
import { MESH_FILE } from '../../../../packages/core/src/habitat-meshes'
import { unpackMeshes, type Mesh } from './mesh-format'

let meshes: ReadonlyMap<string, Mesh> = new Map()
let coming: Promise<void> | null = null

/** Undefined until they have come, or when the file could not be had: a plain rounded block stands in. */
export const meshOf = (name: string): Mesh | undefined => meshes.get(name)

/** Also how the scripts and tests, which have the file at hand, give them. */
export function takeMeshes(bytes: Uint8Array): boolean {
  const got = unpackMeshes(bytes, MESH_FILE)
  if (got) meshes = got
  return got !== null
}

const usesMeshes = (theme: HabitatTheme) => [...Object.values(theme.objects), ...Object.values(theme.characters)].some((o) => o.parts?.some((p) => p.shape === 'mesh'))

/** Before a theme that uses them is built. Fetched once; a failure is tried again with the next theme. */
export function loadMeshes(theme: HabitatTheme): Promise<void> {
  if (meshes.size || !usesMeshes(theme)) return Promise.resolve()
  coming ??= fetch(`/habitat/meshes.bin?v=${MESH_FILE}`).then(async (response) => {
    if (!response.ok || !response.body) throw new Error(`${response.status}`)
    if (!takeMeshes(new Uint8Array(await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()))) throw new Error('another version')
  }).catch(() => { coming = null })
  return coming
}
