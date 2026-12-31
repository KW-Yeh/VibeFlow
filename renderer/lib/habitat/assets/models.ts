import * as THREE from 'three'
import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js'

import { boundsOf, readModel, type Model, type ModelMaterial, type ModelPart } from '../../../../packages/core/src/habitat-model'

/* The library's models on their way to the scene (docs/features/habitat-baking). */

/** Share of the triangles left in the form drawn far away. */
const PLAIN = 0.25

export interface LoadedModel extends Model {
  /** For each part, fewer triangles over the same vertices; null when it has few already. */
  plain: (Uint32Array | null)[]
  bitmaps: ImageBitmap[]
  size: [number, number, number]
}
export type Models = ReadonlyMap<string, LoadedModel>

export async function fewer(part: ModelPart, triangles: number, error: number): Promise<Uint32Array> {
  await MeshoptSimplifier.ready
  // The normals count too, or a round edge would turn into a dent.
  return MeshoptSimplifier.simplifyWithAttributes(part.index, part.position, 3, part.normal, 3, [0.4, 0.4, 0.4], null, Math.max(1, Math.round(triangles)) * 3, error, ['Prune'])[0]
}

export async function prepare(model: Model): Promise<LoadedModel> {
  const plain = await Promise.all(model.parts.map((part) => (part.index.length < 900 ? null : fewer(part, (part.index.length / 3) * PLAIN, 0.04))))
  const bitmaps = await Promise.all(model.images.map((image) => createImageBitmap(new Blob([new Uint8Array(image.data)], { type: image.mime }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' })))
  const { min, max } = boundsOf(model.parts)
  return { ...model, plain, bitmaps, size: [0, 1, 2].map((k) => max[k] - min[k]) as LoadedModel['size'] }
}

/** Not kept: for looking at it once. */
export async function fetchModel(name: string, version: string): Promise<LoadedModel> {
  const response = await fetch(`/habitat-assets/${name}/model.glb?v=${version}`)
  if (!response.ok) throw new Error(`${response.status}`)
  return prepare(readModel(new Uint8Array(await response.arrayBuffer())))
}

const kept = new Map<string, Promise<LoadedModel | null>>()
const keyOf = (name: string, version: string) => `${name}@${version}`

export function loadModel(name: string, version: string): Promise<LoadedModel | null> {
  const key = keyOf(name, version)
  let model = kept.get(key)
  if (!model) {
    model = fetchModel(name, version).catch((err: unknown) => {
      console.warn(`[habitat] ${name}:`, err)
      kept.delete(key)
      return null
    })
    kept.set(key, model)
  }
  return model
}

/** Those that cannot be had are left out: a box stands in for them. */
export async function loadModels(wanted: Readonly<Record<string, string>>): Promise<Models> {
  const loaded = await Promise.all(Object.entries(wanted).map(async ([name, version]) => [name, await loadModel(name, version)] as const))
  const still = new Set(Object.entries(wanted).map(([name, version]) => keyOf(name, version)))
  for (const key of kept.keys()) if (!still.has(key)) kept.delete(key)
  return new Map(loaded.flatMap(([name, model]) => (model ? [[name, model]] : [])))
}

/** A model's pictures as textures, each made when first asked for. */
export function texturesOf(model: LoadedModel): { of(m: ModelMaterial): THREE.MeshStandardMaterialParameters; dispose(): void } {
  const made = new Map<string, THREE.Texture>()
  const texture = (image: number | undefined, colour: boolean): THREE.Texture | null => {
    if (image === undefined) return null
    const key = `${image} ${colour}`
    let found = made.get(key)
    if (!found) {
      found = new THREE.Texture(model.bitmaps[image])
      found.flipY = false
      found.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace
      found.wrapS = found.wrapT = THREE.RepeatWrapping
      found.anisotropy = 8
      found.needsUpdate = true
      made.set(key, found)
    }
    return found
  }
  return {
    of(m) {
      const [r, g, b, opacity] = m.color, strong = Math.max(...m.emissive, 1), rough = texture(m.roughMap, false)
      return {
        color: new THREE.Color(r, g, b), map: texture(m.map, true), roughness: m.roughness, metalness: m.metalness, roughnessMap: rough, metalnessMap: rough, normalMap: texture(m.normalMap, false),
        emissive: new THREE.Color(...m.emissive).multiplyScalar(1 / strong), emissiveIntensity: strong, emissiveMap: texture(m.emissiveMap, true),
        side: m.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
        ...(m.alpha === 'mask' ? { alphaTest: Math.max(0.01, m.cutoff) } : {}), ...(m.alpha === 'blend' ? { transparent: true, opacity, depthWrite: false } : {}),
      }
    },
    dispose() { for (const each of made.values()) each.dispose() },
  }
}

/** All its triangles, and after them those of the plain form. */
export function geometryOf(part: ModelPart, plain: Uint32Array | null): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.BufferAttribute(part.position, 3))
  g.setAttribute('normal', new THREE.BufferAttribute(part.normal, 3))
  g.setAttribute('uv', new THREE.BufferAttribute(part.uv, 2))
  if (part.colour) g.setAttribute('color', new THREE.BufferAttribute(part.colour, 3))
  const index = new Uint32Array(part.index.length + (plain?.length ?? 0))
  index.set(part.index)
  if (plain) index.set(plain, part.index.length)
  g.setIndex(new THREE.BufferAttribute(index, 1))
  return g
}
