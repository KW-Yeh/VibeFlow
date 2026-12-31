/*
 * The one kind of model file the habitat keeps (docs/features/habitat-baking): a GLB that
 * holds everything it needs. Core checks a file with this before keeping it, and the page
 * draws what this reads, so nothing in a file that is not read here can matter. Whatever
 * leads out of the file, needs an extension or is out of range is refused, never skipped.
 * Renderer-safe: imports nothing.
 */

export interface ModelImage {
  mime: 'image/png' | 'image/jpeg'
  data: Uint8Array
  width: number
  height: number
}

/** Colours are linear, as in glTF; pictures are places in `Model.images`. */
export interface ModelMaterial {
  color: [number, number, number, number]
  roughness: number
  metalness: number
  /** Light given off; may be above 1. */
  emissive: [number, number, number]
  map?: number
  normalMap?: number
  /** Green is roughness, blue is metalness. */
  roughMap?: number
  emissiveMap?: number
  alpha: 'opaque' | 'mask' | 'blend'
  cutoff: number
  doubleSided: boolean
}

/** Everything of one material, in metres, where it stands in the model. */
export interface ModelPart {
  material: number
  position: Float32Array
  normal: Float32Array
  /** From the top left of the picture. */
  uv: Float32Array
  colour: Float32Array | null
  index: Uint32Array
}

export interface Model {
  parts: ModelPart[]
  materials: ModelMaterial[]
  images: ModelImage[]
}

export const MODEL_LIMITS = { bytes: 16_000_000, triangles: 60_000, vertices: 180_000, materials: 12, images: 16, pixels: 2048, metres: 40, least: 0.01 } as const

/** What is wrong with a file, in the person's words. */
export class ModelError extends Error {
  code = 'BAD_MODEL'
}
const bad = (message: string): never => { throw new ModelError(message) }

type Json = Record<string, unknown>
const isRecord = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

function entry(list: unknown, at: unknown, what: string): Json {
  const found = Array.isArray(list) && Number.isInteger(at) ? (list as unknown[])[at as number] : undefined
  return isRecord(found) ? found : bad(`${what}指向不存在的項目`)
}

function numbers<T extends number[]>(value: unknown, fallback: T): T {
  if (value === undefined) return fallback
  if (!Array.isArray(value) || value.length !== fallback.length || !value.every((v) => typeof v === 'number' && Number.isFinite(v))) return bad('有欄位應該是數字清單')
  return value as T
}
const within = (value: unknown, fallback: number, max: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : fallback)

// ------------------------------------------------------------------ pictures

/** Width and height as the file says them; null when it is neither PNG nor JPEG. */
export function pictureSize(data: Uint8Array): Omit<ModelImage, 'data'> | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (data.length > 24 && view.getUint32(0) === 0x89504e47 && view.getUint32(4) === 0x0d0a1a0a) return { mime: 'image/png', width: view.getUint32(16), height: view.getUint32(20) }
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return null
  for (let at = 2; at + 9 < data.length;) {
    if (data[at] !== 0xff) return null
    const mark = data[at + 1]
    if (mark === 0xff) { at++; continue }
    if (mark >= 0xc0 && mark <= 0xcf && mark !== 0xc4 && mark !== 0xc8 && mark !== 0xcc) return { mime: 'image/jpeg', height: view.getUint16(at + 5), width: view.getUint16(at + 7) }
    at += 2 + view.getUint16(at + 2)
  }
  return null
}

// ------------------------------------------------------------------ reading

type Matrix = number[]
const SAME: Matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

function times(a: Matrix, b: Matrix): Matrix {
  return Array.from({ length: 16 }, (_, i) => {
    const row = i & 3, col = i >> 2
    return a[row] * b[col * 4] + a[row + 4] * b[col * 4 + 1] + a[row + 8] * b[col * 4 + 2] + a[row + 12] * b[col * 4 + 3]
  })
}

function placeOf(node: Json): Matrix {
  if (node.matrix !== undefined) return numbers(node.matrix, SAME)
  const [tx, ty, tz] = numbers(node.translation, [0, 0, 0]), [x, y, z, w] = numbers(node.rotation, [0, 0, 0, 1]), [sx, sy, sz] = numbers(node.scale, [1, 1, 1])
  return [
    (1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0,
    2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0,
    2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0,
    tx, ty, tz, 1,
  ]
}

const WIDTH: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }
/** Bytes, how to read one, and what a whole number stands for when it is a share of 1. */
const KINDS: Record<number, [number, (view: DataView, at: number) => number, number]> = {
  5121: [1, (v, at) => v.getUint8(at), 255],
  5123: [2, (v, at) => v.getUint16(at, true), 65535],
  5125: [4, (v, at) => v.getUint32(at, true), 4294967295],
  5126: [4, (v, at) => v.getFloat32(at, true), 1],
}

/** One loose shape of the file, before those of one material are joined. */
interface Piece { material: number; position: Float32Array; normal: Float32Array; uv: Float32Array | null; colour: Float32Array | null; index: Uint32Array }

export function readModel(bytes: Uint8Array): Model {
  if (bytes.byteLength > MODEL_LIMITS.bytes) bad(`檔案超過 ${MODEL_LIMITS.bytes / 1e6} MB`)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2) bad('不是 GLB 檔（glTF 2.0）')
  let json: Json | null = null, body = new Uint8Array(0)
  for (let at = 12; at + 8 <= bytes.byteLength;) {
    const length = view.getUint32(at, true), kind = view.getUint32(at + 4, true)
    if (at + 8 + length > bytes.byteLength) bad('檔案不完整')
    const chunk = bytes.subarray(at + 8, at + 8 + length)
    if (kind === 0x4e4f534a && !json) {
      try {
        const parsed: unknown = JSON.parse(new TextDecoder().decode(chunk))
        if (isRecord(parsed)) json = parsed
      } catch { bad('檔案裡的說明不是 JSON') }
    } else if (kind === 0x004e4942 && !body.length) body = new Uint8Array(chunk)
    at += 8 + length
  }
  const file = json ?? bad('檔案裡沒有內容說明')
  const needs = file.extensionsRequired
  if (Array.isArray(needs) && needs.length) bad(`需要不支援的擴充：${needs.map(String).join('、').slice(0, 120)}`)
  for (const list of [file.buffers, file.images]) if (Array.isArray(list)) for (const item of list) {
    if (isRecord(item) && item.uri !== undefined) bad('檔案指向外部的資料；所有內容都要放在同一個 GLB 裡')
  }

  const slice = (at: unknown): { data: Uint8Array; stride: number } => {
    const found = entry(file.bufferViews, at, '資料區段')
    const start = Number(found.byteOffset ?? 0), length = Number(found.byteLength), stride = Number(found.byteStride ?? 0)
    if (found.buffer !== 0 || !Number.isInteger(start) || !Number.isInteger(length) || start < 0 || length < 0 || start + length > body.length || !Number.isInteger(stride) || stride < 0) bad('資料區段超出檔案範圍')
    return { data: body.subarray(start, start + length), stride }
  }
  const read = (at: unknown, type: string, kinds: number[], most: number): Float32Array | Uint32Array => {
    const found = entry(file.accessors, at, '資料')
    const width = WIDTH[type], kind = Number(found.componentType), count = Number(found.count), start = Number(found.byteOffset ?? 0)
    if (found.type !== type || !kinds.includes(kind) || found.sparse !== undefined) bad('有不支援的資料格式')
    if (!Number.isInteger(count) || count < 1 || count > most) bad(`模型太複雜：最多 ${MODEL_LIMITS.triangles} 個三角形、${MODEL_LIMITS.vertices} 個頂點`)
    const [size, get, whole] = KINDS[kind], { data, stride } = slice(found.bufferView), step = stride || size * width
    if (!Number.isInteger(start) || start < 0 || start + step * (count - 1) + size * width > data.length) bad('資料超出檔案範圍')
    const from = new DataView(data.buffer, data.byteOffset, data.byteLength)
    const out = type === 'SCALAR' ? new Uint32Array(count) : new Float32Array(count * width)
    for (let i = 0; i < count; i++) for (let k = 0; k < width; k++) out[i * width + k] = get(from, start + i * step + k * size) / (type === 'SCALAR' ? 1 : whole)
    if (out instanceof Float32Array && !out.every(Number.isFinite)) bad('有座標不是數字')
    return out
  }

  // ---- materials and the pictures they use ----
  const images: ModelImage[] = [], known = new Map<number, number>()
  const picture = (ref: unknown): number | undefined => {
    if (ref === undefined) return undefined
    if (!isRecord(ref)) return bad('貼圖的寫法不正確')
    if (ref.texCoord) bad('貼圖只能使用第一組 UV')
    const source = entry(file.textures, ref.index, '貼圖').source as number
    const seen = known.get(source)
    if (seen !== undefined) return seen
    const { data } = slice(entry(file.images, source, '貼圖').bufferView), found = pictureSize(data) ?? bad('貼圖只能是 PNG 或 JPEG')
    if (!(found.width > 0 && found.height > 0 && Math.max(found.width, found.height) <= MODEL_LIMITS.pixels)) bad(`貼圖的邊長最多 ${MODEL_LIMITS.pixels} 像素`)
    if (images.length >= MODEL_LIMITS.images) bad(`最多 ${MODEL_LIMITS.images} 張貼圖`)
    known.set(source, images.length)
    return images.push({ ...found, data }) - 1
  }
  const materialOf = (value: Json): ModelMaterial => {
    const pbr = isRecord(value.pbrMetallicRoughness) ? value.pbrMetallicRoughness : {}
    const strong = isRecord(value.extensions) && isRecord(value.extensions.KHR_materials_emissive_strength) ? within(value.extensions.KHR_materials_emissive_strength.emissiveStrength, 1, 20) : 1
    const map = picture(pbr.baseColorTexture), roughMap = picture(pbr.metallicRoughnessTexture), normalMap = picture(value.normalTexture), emissiveMap = picture(value.emissiveTexture)
    return {
      color: numbers(pbr.baseColorFactor, [1, 1, 1, 1]).map((v) => within(v, 1, 1)) as ModelMaterial['color'],
      roughness: within(pbr.roughnessFactor, 1, 1), metalness: within(pbr.metallicFactor, 1, 1),
      emissive: numbers(value.emissiveFactor, [0, 0, 0]).map((v) => within(v, 0, 1) * strong) as ModelMaterial['emissive'],
      ...(map === undefined ? {} : { map }), ...(normalMap === undefined ? {} : { normalMap }), ...(roughMap === undefined ? {} : { roughMap }), ...(emissiveMap === undefined ? {} : { emissiveMap }),
      alpha: value.alphaMode === 'MASK' ? 'mask' : value.alphaMode === 'BLEND' ? 'blend' : 'opaque', cutoff: within(value.alphaCutoff, 0.5, 1), doubleSided: value.doubleSided === true,
    }
  }
  const materials: ModelMaterial[] = [], materialAt = new Map<unknown, number>()
  const materialFor = (at: unknown): number => {
    const seen = materialAt.get(at)
    if (seen !== undefined) return seen
    if (materials.length >= MODEL_LIMITS.materials) bad(`最多 ${MODEL_LIMITS.materials} 種材質`)
    materialAt.set(at, materials.length)
    return materials.push(materialOf(at === undefined ? {} : entry(file.materials, at, '材質'))) - 1
  }

  // ---- shapes, each where its nodes put it ----
  const pieces: Piece[] = []
  let vertices = 0, triangles = 0, visited = 0
  const shape = (value: unknown, place: Matrix) => {
    if (!isRecord(value) || !isRecord(value.attributes)) return bad('有形狀的寫法不正確')
    if ((value.mode ?? 4) !== 4) bad('只支援三角形')
    if (value.targets !== undefined) bad('不支援變形目標（morph target）')
    const own = value.attributes
    let position = read(own.POSITION, 'VEC3', [5126], MODEL_LIMITS.vertices) as Float32Array
    const count = position.length / 3
    let index = value.indices === undefined ? Uint32Array.from({ length: count }, (_, i) => i) : read(value.indices, 'SCALAR', [5121, 5123, 5125], MODEL_LIMITS.triangles * 3) as Uint32Array
    if (index.length % 3 || index.some((i) => i >= count)) bad('三角形指向不存在的頂點')
    const each = (name: string, type: string, kinds: number[]) => {
      if (own[name] === undefined) return null
      const got = read(own[name], type, kinds, MODEL_LIMITS.vertices) as Float32Array
      return got.length === count * WIDTH[type] ? got : bad('頂點的資料數量不一致')
    }
    let normal = each('NORMAL', 'VEC3', [5126]), uv = each('TEXCOORD_0', 'VEC2', [5121, 5123, 5126])
    let colour: Float32Array | null = null
    if (own.COLOR_0 !== undefined) {
      const type = entry(file.accessors, own.COLOR_0, '資料').type === 'VEC4' ? 'VEC4' : 'VEC3', got = each('COLOR_0', type, [5121, 5123, 5126])!, step = WIDTH[type]
      colour = Float32Array.from({ length: count * 3 }, (_, i) => got[Math.floor(i / 3) * step + (i % 3)])
    }
    if (!normal) {
      // Without normals each triangle is flat, as glTF says.
      const pick = (from: Float32Array, width: number) => Float32Array.from({ length: index.length * width }, (_, i) => from[index[Math.floor(i / width)] * width + (i % width)])
      position = pick(position, 3); uv = uv && pick(uv, 2); colour = colour && pick(colour, 3)
      index = Uint32Array.from(index, (_, i) => i)
      normal = new Float32Array(position.length)
      for (let i = 0; i < position.length; i += 9) {
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = position.subarray(i, i + 9)
        const x = (by - ay) * (cz - az) - (bz - az) * (cy - ay), y = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), z = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
        for (let k = 0; k < 9; k += 3) normal.set([x, y, z], i + k)
      }
    }
    vertices += position.length / 3
    triangles += index.length / 3
    if (triangles > MODEL_LIMITS.triangles || vertices > MODEL_LIMITS.vertices) bad(`模型太複雜：最多 ${MODEL_LIMITS.triangles} 個三角形、${MODEL_LIMITS.vertices} 個頂點`)
    // Normals go by the cofactors, so uneven scales and mirrored nodes keep them right.
    const m = place
    const c = [m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8], m[2] * m[9] - m[1] * m[10], m[0] * m[10] - m[2] * m[8], m[1] * m[8] - m[0] * m[9], m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4]]
    const turned = m[0] * c[0] + m[1] * c[1] + m[2] * c[2] < 0, sign = turned ? -1 : 1
    for (let i = 0; i < position.length; i += 3) {
      const x = position[i], y = position[i + 1], z = position[i + 2], p = normal[i], q = normal[i + 1], r = normal[i + 2]
      for (let k = 0; k < 3; k++) position[i + k] = m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]
      const n = [0, 1, 2].map((k) => (c[k] * p + c[3 + k] * q + c[6 + k] * r) * sign), long = Math.hypot(...n)
      normal.set(long > 1e-20 ? n.map((v) => v / long) : [0, 1, 0], i)
    }
    if (turned) for (let i = 0; i < index.length; i += 3) [index[i + 1], index[i + 2]] = [index[i + 2], index[i + 1]]
    pieces.push({ material: materialFor(value.material), position, normal, uv, colour, index })
  }
  const visit = (at: unknown, above: Matrix, depth: number) => {
    if (depth > 32 || ++visited > 4000) bad('節點太多，或互相包含')
    const node = entry(file.nodes, at, '節點'), place = times(above, placeOf(node))
    if (node.skin !== undefined) bad('不支援骨架；請先套用姿勢再匯出')
    if (node.mesh !== undefined) for (const item of (entry(file.meshes, node.mesh, '網格').primitives as unknown[] | undefined) ?? []) shape(item, place)
    if (Array.isArray(node.children)) for (const child of node.children) visit(child, place, depth + 1)
  }
  const roots = entry(file.scenes, file.scene ?? 0, '場景').nodes
  if (Array.isArray(roots)) for (const at of roots) visit(at, SAME, 0)
  if (!pieces.length) bad('檔案裡沒有模型')
  return { parts: joined(pieces), materials, images }
}

/** One part for each material: that is one thing to draw. */
function joined(pieces: Piece[]): ModelPart[] {
  const by = new Map<number, Piece[]>()
  for (const piece of pieces) by.set(piece.material, [...(by.get(piece.material) ?? []), piece])
  return [...by].map(([material, own]) => {
    const count = own.reduce((n, p) => n + p.position.length / 3, 0), length = own.reduce((n, p) => n + p.index.length, 0)
    const out: ModelPart = { material, position: new Float32Array(count * 3), normal: new Float32Array(count * 3), uv: new Float32Array(count * 2), colour: own.some((p) => p.colour) ? new Float32Array(count * 3).fill(1) : null, index: new Uint32Array(length) }
    let at = 0, next = 0
    for (const p of own) {
      out.position.set(p.position, at * 3)
      out.normal.set(p.normal, at * 3)
      if (p.uv) out.uv.set(p.uv, at * 2)
      if (p.colour) out.colour!.set(p.colour, at * 3)
      for (const i of p.index) out.index[next++] = i + at
      at += p.position.length / 3
    }
    return out
  })
}

// ------------------------------------------------------------------ what it is, and whether it can stand in a scene

export interface ModelFacts {
  /** Width, height and depth in metres. */
  size: [number, number, number]
  triangles: number
}

export function boundsOf(parts: readonly Pick<ModelPart, 'position'>[]): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const { position } of parts) for (let i = 0; i < position.length; i++) {
    const k = i % 3
    if (position[i] < min[k]) min[k] = position[i]
    if (position[i] > max[k]) max[k] = position[i]
  }
  return { min, max }
}

/** Throws when it does not stand on the ground round its own origin, as everything a theme places does. */
export function measureModel(model: Model): ModelFacts {
  const { min, max } = boundsOf(model.parts), size = max.map((v, k) => Math.round((v - min[k]) * 1000) / 1000) as [number, number, number]
  const most = Math.max(...size)
  if (!(most >= MODEL_LIMITS.least && most <= MODEL_LIMITS.metres)) bad(`最長的一邊是 ${most} 公尺；要在 ${MODEL_LIMITS.least} 到 ${MODEL_LIMITS.metres} 公尺之間，單位是公尺`)
  const off = most * 0.03 + 0.005
  if (Math.abs(min[1]) > off) bad(`底部在 y = ${min[1].toFixed(3)}；要站在 y = 0`)
  if (Math.abs(min[0] + max[0]) / 2 > off * 2 || Math.abs(min[2] + max[2]) / 2 > off * 2) bad('底面的中心要在 x = 0、z = 0')
  return { size, triangles: model.parts.reduce((n, p) => n + p.index.length / 3, 0) }
}

// ------------------------------------------------------------------ writing

export function writeModel(model: Model): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [], views: Json[] = [], accessors: Json[] = []
  let length = 0
  const add = (data: ArrayBufferView): number => {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength), padded = new Uint8Array(Math.ceil(bytes.length / 4) * 4)
    padded.set(bytes)
    views.push({ buffer: 0, byteOffset: length, byteLength: bytes.length })
    chunks.push(padded)
    length += padded.length
    return views.length - 1
  }
  const access = (data: Float32Array | Uint32Array, type: string, more: Json = {}) => accessors.push({ bufferView: add(data), componentType: data instanceof Float32Array ? 5126 : 5125, count: data.length / WIDTH[type], type, ...more }) - 1
  const primitives = model.parts.map((part) => ({
    attributes: {
      POSITION: access(part.position, 'VEC3', boundsOf([part])), NORMAL: access(part.normal, 'VEC3'), TEXCOORD_0: access(part.uv, 'VEC2'),
      ...(part.colour ? { COLOR_0: access(part.colour, 'VEC3') } : {}),
    },
    indices: access(part.index, 'SCALAR'), material: part.material,
  }))
  const glowing = model.materials.some((m) => Math.max(...m.emissive) > 1)
  const texture = (index?: number) => (index === undefined ? undefined : { index })
  const materials = model.materials.map((m) => {
    const strong = Math.max(1, ...m.emissive)
    return {
      pbrMetallicRoughness: { baseColorFactor: m.color, roughnessFactor: m.roughness, metallicFactor: m.metalness, baseColorTexture: texture(m.map), metallicRoughnessTexture: texture(m.roughMap) },
      normalTexture: texture(m.normalMap), emissiveTexture: texture(m.emissiveMap), emissiveFactor: m.emissive.map((v) => v / strong),
      ...(strong > 1 ? { extensions: { KHR_materials_emissive_strength: { emissiveStrength: strong } } } : {}),
      ...(m.alpha === 'opaque' ? {} : { alphaMode: m.alpha.toUpperCase(), ...(m.alpha === 'mask' ? { alphaCutoff: m.cutoff } : {}) }), ...(m.doubleSided ? { doubleSided: true } : {}),
    }
  })
  const images = model.images.map((image) => ({ mimeType: image.mime, bufferView: add(image.data) }))
  const json = new TextEncoder().encode(JSON.stringify({
    asset: { version: '2.0', generator: 'VibeFlow' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives }], materials,
    ...(images.length ? { images, textures: images.map((_, source) => ({ source })) } : {}), ...(glowing ? { extensionsUsed: ['KHR_materials_emissive_strength'] } : {}),
    accessors, bufferViews: views, buffers: [{ byteLength: length }],
  }))
  const text = Math.ceil(json.length / 4) * 4, out = new Uint8Array(12 + 8 + text + 8 + length), view = new DataView(out.buffer)
  view.setUint32(0, 0x46546c67, true); view.setUint32(4, 2, true); view.setUint32(8, out.length, true)
  view.setUint32(12, text, true); view.setUint32(16, 0x4e4f534a, true)
  out.fill(0x20, 20, 20 + text)
  out.set(json, 20)
  view.setUint32(20 + text, length, true); view.setUint32(24 + text, 0x004e4942, true)
  let at = 28 + text
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length }
  return out
}
