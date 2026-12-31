import * as THREE from 'three'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MTLLoader } from 'three/addons/loaders/MTLLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { TGALoader } from 'three/addons/loaders/TGALoader.js'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'

import { boundsOf, MODEL_LIMITS, type Model, type ModelImage, type ModelMaterial, type ModelPart } from '../../../../packages/core/src/habitat-model'
import { fewer } from './models'

/*
 * A person's file made into what the library keeps (docs/features/habitat-baking): one GLB in
 * metres with its pictures in it. The files picked are all it reads; an address in one is
 * looked up among them by its last name and never fetched.
 */

const MODELS = ['glb', 'gltf', 'fbx', 'obj', 'stl'] as const
const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'tga', 'bmp']
export const ACCEPTS = [...MODELS, 'mtl', 'bin', ...PICTURES].map((ext) => `.${ext}`).join(',')
/** All the files picked together. */
const MOST_BYTES = 300_000_000
const TEXTURE = 1024
/** One that comes with more is thinned out to this. */
const TRIANGLES = 40_000

export interface Converted {
  model: Model
  /** From the file's name, for a start. */
  name: string
  /** What was left out or changed, for the person to know. */
  notes: string[]
}

const extension = (name: string) => name.split('.').pop()!.toLowerCase()
const last = (url: string) => { const name = url.split(/[\\/]/).pop()!.split(/[?#]/)[0]; try { return decodeURIComponent(name).toLowerCase() } catch { return name.toLowerCase() } }
const BLANK = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=='

export async function convert(files: readonly File[]): Promise<Converted> {
  if (files.reduce((sum, f) => sum + f.size, 0) > MOST_BYTES) throw new Error(`檔案合計超過 ${MOST_BYTES / 1e6} MB`)
  const main = MODELS.map((ext) => files.find((f) => extension(f.name) === ext)).find(Boolean) ?? files.find((f) => PICTURES.includes(extension(f.name)))
  if (!main) throw new Error('請選擇 GLB、glTF、FBX、OBJ、STL 或圖片檔')
  const byName = new Map(files.map((f) => [f.name.toLowerCase(), f]))
  const missing = new Set<string>(), urls: string[] = [], notes: string[] = []
  const manager = new THREE.LoadingManager()
  const settled = new Promise<void>((resolve) => { manager.onLoad = resolve })
  manager.setURLModifier((url) => {
    if (/^(blob|data):/.test(url)) return url
    const file = byName.get(last(url))
    if (!file) { missing.add(last(url)); return BLANK }
    urls.push(URL.createObjectURL(file))
    return urls.at(-1)!
  })
  manager.addHandler(/\.tga$/i, new TGALoader(manager))
  try {
    manager.itemStart('file')
    let object: THREE.Object3D
    try {
      object = await open(main, files, manager)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (missing.size) throw new Error(`還缺少這些檔案，請一起選取：${[...missing].join('、')}`)
      if (/DRACO/i.test(message)) throw new Error('這個檔案用了 Draco 壓縮，目前不支援；請在匯出時關掉壓縮')
      if (/KTX2/i.test(message)) throw new Error('這個檔案的貼圖是 KTX2，目前不支援；請改用 PNG 或 JPEG 貼圖匯出')
      throw new Error(`讀不懂「${main.name}」：${message}`)
    }
    manager.itemEnd('file')
    await settled
    const pictures = [...missing].filter((name) => PICTURES.includes(extension(name)))
    if (pictures.length) notes.push(`找不到貼圖：${pictures.join('、')}。一起選取模型和貼圖可以補上。`)
    const model = await flatten(object, notes, missing.size > 0)
    return { model, name: main.name.replace(/\.[^.]+$/, ''), notes }
  } finally {
    for (const url of urls) URL.revokeObjectURL(url)
  }
}

async function open(main: File, files: readonly File[], manager: THREE.LoadingManager): Promise<THREE.Object3D> {
  const upright = (object: THREE.Object3D, scale: number, turn = 0) => { const group = new THREE.Group(); group.add(object); group.rotation.x = turn; group.scale.setScalar(scale); return group }
  switch (extension(main.name)) {
    case 'glb': case 'gltf': {
      const { scene } = await new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).parseAsync(await main.arrayBuffer(), '')
      return scene
    }
    case 'fbx': {
      const object = new FBXLoader(manager).parse(await main.arrayBuffer(), '')
      // The format counts in centimetres, times a factor of its own.
      return upright(object, (Number(object.userData.unitScaleFactor) || 1) / 100)
    }
    case 'obj': {
      const loader = new OBJLoader(manager), mtl = files.find((f) => extension(f.name) === 'mtl')
      if (mtl) {
        const materials = new MTLLoader(manager).parse(await mtl.text(), '')
        materials.preload()
        loader.setMaterials(materials)
      }
      return loader.parse(await main.text())
    }
    case 'stl': {
      const flat = new STLLoader(manager).parse(await main.arrayBuffer())
      // Made for printing: millimetres, with z up.
      return upright(new THREE.Mesh(toCreasedNormals(flat, 0.7), new THREE.MeshStandardMaterial({ color: '#b8b2a8', roughness: 0.7 })), 0.001, -Math.PI / 2)
    }
    default: {
      // A picture alone becomes a board a metre high with it on the front.
      const texture = extension(main.name) === 'tga' ? new TGALoader(manager).parse(await main.arrayBuffer()) : null
      const map = texture ? new THREE.DataTexture(texture.data as Uint8Array<ArrayBuffer>, texture.width, texture.height) : new THREE.Texture(await createImageBitmap(main))
      map.flipY = true
      const { width, height } = map.image as { width: number; height: number }, side = new THREE.MeshStandardMaterial({ color: '#e8e2d6', roughness: 0.8 })
      return new THREE.Mesh(new THREE.BoxGeometry(width / height, 1, 0.02), [side, side, side, side, new THREE.MeshStandardMaterial({ map, roughness: 0.75 }), side])
    }
  }
}

// ------------------------------------------------------------------ into one list of parts

interface Loose { key: string; material: ModelMaterial; position: number[]; normal: number[]; uv: number[]; colour: number[]; coloured: boolean; index: number[] }

async function flatten(root: THREE.Object3D, notes: string[], blanks: boolean): Promise<Model> {
  root.updateMatrixWorld(true)
  const images: ModelImage[] = [], drawn = new Map<string, Promise<{ at: number; holes: boolean }>>()
  const picture = async (texture: THREE.Texture | null | undefined, colour: boolean): Promise<{ at: number; holes: boolean } | undefined> => {
    if (!texture?.image) return undefined
    // What stood in for a picture that was not there.
    if (blanks && (texture.image as { width: number }).width === 1) return undefined
    const key = `${texture.source.uuid} ${colour}`
    let found = drawn.get(key)
    if (!found) {
      found = shrink(texture, colour).then(({ holes, ...image }) => ({ at: images.push(image) - 1, holes }))
      drawn.set(key, found)
    }
    return found
  }
  const known = new Map<THREE.Material, Promise<ModelMaterial>>()
  const materialOf = (m: THREE.Material): Promise<ModelMaterial> => {
    let found = known.get(m)
    if (!found) { found = read(m); known.set(m, found) }
    return found
  }
  const read = async (material: THREE.Material): Promise<ModelMaterial> => {
    // Every kind three has shares these names; one that lacks a field has none of it.
    const m = material as THREE.MeshPhysicalMaterial & Partial<THREE.MeshPhongMaterial>
    const map = await picture(m.map, true), normalMap = await picture(m.normalMap, false), roughMap = await picture(m.roughnessMap ?? m.metalnessMap, false), emissiveMap = await picture(m.emissiveMap, true)
    const clear = m.transmission > 0 ? 0.3 : m.opacity, glow = m.emissive ? m.emissive.clone().multiplyScalar(m.emissiveIntensity ?? 1) : new THREE.Color(0)
    return {
      color: [...(m.color ?? new THREE.Color(1, 1, 1)).toArray(), clear].map((v) => Math.min(1, Math.max(0, v))) as ModelMaterial['color'],
      roughness: m.roughness ?? (m.shininess === undefined ? 0.8 : Math.max(0.15, Math.sqrt(2 / (m.shininess + 2)))), metalness: m.metalness ?? 0,
      emissive: glow.toArray().map((v) => Math.min(20, v)) as ModelMaterial['emissive'],
      ...(map ? { map: map.at } : {}), ...(normalMap ? { normalMap: normalMap.at } : {}), ...(roughMap ? { roughMap: roughMap.at } : {}), ...(emissiveMap ? { emissiveMap: emissiveMap.at } : {}),
      // Leaves drawn see-through fight over which is in front; cut out they do not.
      alpha: clear < 1 ? 'blend' : m.alphaTest > 0 || (m.transparent && map?.holes) ? 'mask' : 'opaque', cutoff: m.alphaTest || 0.5, doubleSided: material.side !== THREE.FrontSide,
    }
  }

  const loose = new Map<string, Loose>()
  const meshes: THREE.Mesh[] = []
  root.traverse((object) => { if ((object as THREE.Mesh).isMesh) meshes.push(object as THREE.Mesh) })
  for (const mesh of meshes) {
    const source = mesh.geometry, position = source.getAttribute('position')
    if (!position?.count) continue
    // In the pose it stands in; the bones stay behind.
    const posed = new THREE.BufferGeometry(), at = new THREE.Vector3(), spots = new Float32Array(position.count * 3)
    for (let i = 0; i < position.count; i++) mesh.getVertexPosition(i, at).applyMatrix4(mesh.matrixWorld).toArray(spots, i * 3)
    posed.setAttribute('position', new THREE.BufferAttribute(spots, 3))
    if (source.index) posed.setIndex(source.index)
    const own = source.getAttribute('normal'), bent = (mesh as THREE.SkinnedMesh).isSkinnedMesh || Object.keys(source.morphAttributes).length > 0
    const mirrored = mesh.matrixWorld.determinant() < 0
    if (own && !bent) posed.setAttribute('normal', new THREE.BufferAttribute(Float32Array.from({ length: own.count * 3 }, (_, i) => own.getComponent(Math.floor(i / 3), i % 3)), 3).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld)))
    else {
      posed.computeVertexNormals()
      if (mirrored) { const n = posed.getAttribute('normal'); for (let i = 0; i < n.array.length; i++) n.array[i] *= -1 }
    }
    const normal = posed.getAttribute('normal'), colour = source.getAttribute('color'), count = source.index?.count ?? position.count
    const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const groups = Array.isArray(mesh.material) && source.groups.length ? source.groups : [{ start: 0, count, materialIndex: 0 }]
    for (const group of groups) {
      const material = list[group.materialIndex ?? 0]
      if (!material) continue
      const seen = await materialOf(material), pictured = [seen.map, seen.normalMap, seen.roughMap, seen.emissiveMap].some((v) => v !== undefined)
      // Plain colours go into the corners, so that a thing of twenty paints is still one thing to draw.
      const paint = !pictured && seen.alpha === 'opaque' && Math.max(...seen.emissive) === 0
      const own: ModelMaterial = paint ? { ...seen, color: [1, 1, 1, 1], roughness: Math.round(seen.roughness * 5) / 5, metalness: Math.round(seen.metalness) } : seen
      const key = JSON.stringify(own)
      let part = loose.get(key)
      if (!part) { part = { key, material: own, position: [], normal: [], uv: [], colour: [], coloured: false, index: [] }; loose.set(key, part) }
      const texture = (material as THREE.MeshStandardMaterial).map ?? (material as THREE.MeshStandardMaterial).normalMap ?? null
      const uv = texture?.channel === 1 ? source.getAttribute('uv1') : source.getAttribute('uv'), uvAt = new THREE.Vector2()
      if (texture?.matrixAutoUpdate) texture.updateMatrix()
      const tinted = colour && (material as THREE.MeshStandardMaterial).vertexColors
      if (paint || tinted) part.coloured = true
      const placed = new Map<number, number>(), end = Math.min(count, group.start + group.count)
      const vertex = (i: number) => {
        let v = placed.get(i)
        if (v === undefined) {
          v = part.position.length / 3
          placed.set(i, v)
          part.position.push(spots[i * 3], spots[i * 3 + 1], spots[i * 3 + 2])
          part.normal.push(normal.getX(i), normal.getY(i), normal.getZ(i))
          uvAt.set(uv?.getX(i) ?? 0, uv?.getY(i) ?? 0)
          if (texture) { uvAt.applyMatrix3(texture.matrix); if (texture.flipY) uvAt.y = 1 - uvAt.y }
          part.uv.push(uvAt.x, uvAt.y)
          for (let k = 0; k < 3; k++) part.colour.push((tinted ? colour.getComponent(i, k) : 1) * (paint ? seen.color[k] : 1))
        }
        return v
      }
      for (let i = group.start; i + 2 < end; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => vertex(source.index ? source.index.getX(i + k) : i + k))
        part.index.push(...(mirrored ? [a, c, b] : [a, b, c]))
      }
    }
  }
  const parts = [...loose.values()].filter((p) => p.index.length).map((p, material) => ({ material, from: p, part: weld(p, material) }))
  if (!parts.length) throw new Error('檔案裡沒有看得見的形狀')
  const total = parts.reduce((sum, { part }) => sum + part.index.length / 3, 0)
  if (total > TRIANGLES) {
    const share = TRIANGLES / total
    for (const each of parts) each.part = tidy(each.part, await fewer(each.part, (each.part.index.length / 3) * share, 0.05))
    const left = () => parts.reduce((sum, { part }) => sum + part.index.length / 3, 0)
    // Loose leaves and the like give way only when the shape may change more.
    if (left() > MODEL_LIMITS.triangles) for (const each of parts) each.part = tidy(each.part, await fewer(each.part, (each.part.index.length / 3) * (TRIANGLES / left()), 1))
    notes.push(`原本有 ${Math.round(total).toLocaleString()} 個三角形，已簡化成 ${Math.round(left()).toLocaleString()} 個。`)
  }
  return { parts: parts.map((p) => p.part), materials: parts.map((p) => p.from.material), images }
}

/** Corners that are alike become one, which also lets the thinning see that faces meet. */
function weld(p: Loose, material: number): ModelPart {
  const seen = new Map<string, number>(), kept: number[] = [], index = new Uint32Array(p.index.length)
  p.index.forEach((v, i) => {
    const key = [0, 1, 2].map((k) => `${Math.fround(p.position[v * 3 + k])},${Math.round(p.normal[v * 3 + k] * 500)},${Math.round(p.colour[v * 3 + k] * 255)}`).join() + `,${Math.round(p.uv[v * 2] * 8192)},${Math.round(p.uv[v * 2 + 1] * 8192)}`
    let at = seen.get(key)
    if (at === undefined) { at = kept.push(v) - 1; seen.set(key, at) }
    index[i] = at
  })
  const pick = (from: number[], width: number) => Float32Array.from({ length: kept.length * width }, (_, i) => from[kept[Math.floor(i / width)] * width + (i % width)])
  return { material, position: pick(p.position, 3), normal: pick(p.normal, 3), uv: pick(p.uv, 2), colour: p.coloured ? pick(p.colour, 3) : null, index }
}

/** Without the corners nothing uses any more. */
function tidy(part: ModelPart, index: Uint32Array): ModelPart {
  const at = new Map<number, number>(), kept: number[] = []
  const next = index.map((v) => { let to = at.get(v); if (to === undefined) { to = kept.push(v) - 1; at.set(v, to) } return to })
  const pick = (from: Float32Array, width: number) => Float32Array.from({ length: kept.length * width }, (_, i) => from[kept[Math.floor(i / width)] * width + (i % width)])
  return { material: part.material, position: pick(part.position, 3), normal: pick(part.normal, 3), uv: pick(part.uv, 2), colour: part.colour && pick(part.colour, 3), index: next }
}

/** No larger than needed; JPEG unless something shows through it. */
async function shrink(texture: THREE.Texture, colour: boolean): Promise<ModelImage & { holes: boolean }> {
  const source = texture.image as { width: number; height: number; data?: ArrayLike<number> }
  const k = Math.min(1, TEXTURE / Math.max(source.width, source.height)), width = Math.max(1, Math.round(source.width * k)), height = Math.max(1, Math.round(source.height * k))
  const canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d', { willReadFrequently: true })!
  let picture = source as unknown as CanvasImageSource
  if (source.data) {
    const raw = new OffscreenCanvas(source.width, source.height)
    raw.getContext('2d')!.putImageData(new ImageData(Uint8ClampedArray.from(source.data), source.width, source.height), 0, 0)
    picture = raw
  }
  pen.drawImage(picture, 0, 0, width, height)
  let holes = false
  if (colour) { const { data } = pen.getImageData(0, 0, width, height); for (let i = 3; i < data.length && !holes; i += 4) holes = data[i] < 250 }
  const mime = holes ? 'image/png' as const : 'image/jpeg' as const
  const blob = await canvas.convertToBlob({ type: mime, quality: 0.9 })
  return { mime, data: new Uint8Array(await blob.arrayBuffer()), width, height, holes }
}

// ------------------------------------------------------------------ how it stands

export interface Stance {
  /** Quarter turns about x (lying down to standing up) and about y (which way is the front). */
  tilt: number
  turn: number
  /** Metres along its longest side. */
  longest: number
}

const quarter = (n: number): [number, number] => ([[1, 0], [0, 1], [-1, 0], [0, -1]] as const)[((n % 4) + 4) % 4] as [number, number]

export function longestOf(model: Model): number {
  const { min, max } = boundsOf(model.parts)
  return Math.max(...max.map((v, k) => v - min[k]))
}

/** A size to start from: files that say nothing of their unit are taken for centimetres, then millimetres, when they would fill a house. */
export function likelySize(model: Model): number {
  let long = longestOf(model)
  for (const by of [100, 10]) if (long > 20) long /= by
  return Math.min(MODEL_LIMITS.metres, Math.max(MODEL_LIMITS.least, Math.round(long * 1000) / 1000))
}

/** Turned, sized and set down on the ground round its middle. */
export function stood(model: Model, { tilt, turn, longest }: Stance): Model {
  const [ct, st] = quarter(tilt), [cy, sy] = quarter(turn), k = longest / longestOf(model)
  const rotate = (from: Float32Array, scale: number) => {
    const out = new Float32Array(from.length)
    for (let i = 0; i < from.length; i += 3) {
      const x = from[i] * scale, y = (from[i + 1] * ct - from[i + 2] * st) * scale, z = (from[i + 1] * st + from[i + 2] * ct) * scale
      out[i] = x * cy + z * sy; out[i + 1] = y; out[i + 2] = z * cy - x * sy
    }
    return out
  }
  const parts = model.parts.map((part) => ({ ...part, position: rotate(part.position, k), normal: rotate(part.normal, 1) }))
  const { min, max } = boundsOf(parts), shift = [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2]
  for (const { position } of parts) for (let i = 0; i < position.length; i++) position[i] -= shift[i % 3]
  return { ...model, parts }
}
