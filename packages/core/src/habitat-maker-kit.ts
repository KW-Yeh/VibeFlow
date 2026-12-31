/*
 * `glb.mjs`, put in the workshop of the agent that makes models: shapes, pictures and a
 * GLB writer that need nothing but Node, so making one works on any computer VibeFlow runs on.
 */
export const MAKER_KIT = String.raw`// VibeFlow 放在這裡的工具，每次開工會重寫；自己的程式請另存檔案。說明在 GUIDE.md。
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out')
const TAU = Math.PI * 2
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }

// A shape is { points: [x, y, z][], uvs: [u, v][] (metres), faces: [a, b, c][] }.
const empty = () => ({ points: [], uvs: [], faces: [] })

/** 一張 nu × nv 格的面；at(u, v) 回傳 [x, y, z]，u、v 是 0 到 1。thick 大於 0 就有厚度。 */
export function sheet(at, nu = 12, nv = 12, thick = 0) {
  const one = (flip) => {
    const s = empty()
    let along = 0
    for (let i = 0; i <= nu; i++) {
      if (i) along += Math.hypot(...sub(at(i / nu, 0.5), at((i - 1) / nu, 0.5)))
      let up = 0
      for (let j = 0; j <= nv; j++) {
        if (j) up += Math.hypot(...sub(at(i / nu, j / nv), at(i / nu, (j - 1) / nv)))
        s.points.push(at(i / nu, j / nv)); s.uvs.push([along, up])
      }
    }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const a = i * (nv + 1) + j, b = a + nv + 1
      s.faces.push(...(flip ? [[a, a + 1, b], [b, a + 1, b + 1]] : [[a, b, a + 1], [b, b + 1, a + 1]]))
    }
    return s
  }
  const front = one(false)
  if (!thick) return front
  const normals = smooth(front), back = one(true)
  back.points = back.points.map((p, i) => add(p, normals[i], -thick))
  const out = join(front, back), n = front.points.length, id = (i, j) => i * (nv + 1) + j
  const edge = [...Array.from({ length: nu + 1 }, (_, i) => id(i, 0)), ...Array.from({ length: nv }, (_, j) => id(nu, j + 1)), ...Array.from({ length: nu }, (_, i) => id(nu - 1 - i, nv)), ...Array.from({ length: nv }, (_, j) => id(0, nv - 1 - j))]
  for (let k = 1; k < edge.length; k++) out.faces.push([edge[k - 1], edge[k - 1] + n, edge[k]], [edge[k], edge[k - 1] + n, edge[k] + n])
  return out
}

function smooth(shape) {
  const sums = shape.points.map(() => [0, 0, 0])
  for (const f of shape.faces) { const n = cross(sub(shape.points[f[1]], shape.points[f[0]]), sub(shape.points[f[2]], shape.points[f[0]])); for (const i of f) sums[i] = add(sums[i], n) }
  return sums.map(unit)
}

/** 幾個形狀合成一個。 */
export function join(...shapes) {
  const out = empty()
  for (const s of shapes.flat()) {
    const n = out.points.length
    for (const p of s.points) out.points.push(p)
    for (const t of s.uvs) out.uvs.push(t)
    for (const f of s.faces) out.faces.push([f[0] + n, f[1] + n, f[2] + n])
  }
  return out
}

/** 先縮放，再依 x、y、z 轉（角度），最後移動。 */
export function put(shape, { at = [0, 0, 0], turn = [0, 0, 0], scale = 1 } = {}) {
  const k = typeof scale === 'number' ? [scale, scale, scale] : scale, [a, b, c] = turn.map((d) => (d * Math.PI) / 180)
  const move = ([x, y, z]) => {
    x *= k[0]; y *= k[1]; z *= k[2];
    [y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)];
    [x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)];
    [x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)]
    return [x + at[0], y + at[1], z + at[2]]
  }
  const mirrored = k[0] * k[1] * k[2] < 0
  return { points: shape.points.map(move), uvs: shape.uvs, faces: mirrored ? shape.faces.map(([p, q, r]) => [p, r, q]) : shape.faces }
}

/** 改變每個點：bend(shape, ([x, y, z]) => [x, y, z])，用來做彎曲、鼓起、扭轉、手工的歪斜。 */
export const bend = (shape, f) => ({ ...shape, points: shape.points.map((p) => f(p)) })

/** 圓角方塊，中心在原點。round 是圓角半徑（公尺），parts 是中間切幾段（要彎曲時加大）。 */
export function box(w, h, d, round = 0, steps = 3, parts = 1) {
  const half = [w / 2, h / 2, d / 2], r = Math.min(round, ...half), s = empty()
  const line = (k) => {
    const inner = half[k] - r, list = []
    if (r > 0) for (let i = 0; i < steps; i++) list.push(-half[k] + (r * i) / steps)
    for (let i = 0; i <= parts; i++) list.push(-inner + (2 * inner * i) / parts)
    if (r > 0) for (let i = steps - 1; i >= 0; i--) list.push(half[k] - (r * i) / steps)
    return list
  }
  for (let axis = 0; axis < 3; axis++) for (const side of [1, -1]) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3, us = line(u), vs = line(v), n = s.points.length
    for (const a of us) for (const b of vs) {
      const p = [0, 0, 0]
      p[axis] = side * half[axis]; p[u] = a; p[v] = b
      const core = p.map((c, k) => Math.max(-half[k] + r, Math.min(half[k] - r, c)))
      s.points.push(r > 0 ? add(core, unit(sub(p, core)), r) : p)
      // 木紋等圖案沿著長邊走。
      s.uvs.push(axis === 0 ? [b, a] : axis === 1 ? [b, a] : [a, b])
    }
    for (let i = 0; i + 1 < us.length; i++) for (let j = 0; j + 1 < vs.length; j++) {
      const a = n + i * vs.length + j, b = a + vs.length
      s.faces.push(...(side > 0 ? [[a, b, a + 1], [b, b + 1, a + 1]] : [[a, a + 1, b], [b, a + 1, b + 1]]))
    }
  }
  return s
}

/** 車床：profile 是由下到上的 [半徑, 高度]（公尺），繞 y 軸一圈。半徑 0 會封口。 */
export function lathe(profile, around = 32) {
  const s = empty()
  let up = 0
  const wide = Math.max(...profile.map((p) => p[0]))
  profile.forEach(([r, y], j) => {
    if (j) up += Math.hypot(r - profile[j - 1][0], y - profile[j - 1][1])
    for (let i = 0; i <= around; i++) { const a = (i / around) * TAU; s.points.push([Math.sin(a) * r, y, Math.cos(a) * r]); s.uvs.push([(i / around) * TAU * wide, up]) }
  })
  for (let j = 0; j + 1 < profile.length; j++) for (let i = 0; i < around; i++) {
    const a = j * (around + 1) + i, b = a + around + 1
    if (profile[j][0] > 0) s.faces.push([a, a + 1, b])
    if (profile[j + 1][0] > 0) s.faces.push([b, a + 1, b + 1])
  }
  return s
}

/** 圓柱，底在 y = 0。round 是上下緣的圓角。 */
export function cylinder(bottom, top, h, around = 32, round = 0) {
  const r = Math.min(round, bottom, top, h / 2), p = [[0, 0]]
  const arc = (x, y, from) => { for (let i = 0; i <= 3; i++) { const a = from + (i / 3) * (Math.PI / 2); p.push([x + Math.cos(a) * r, y + Math.sin(a) * r]) } }
  if (r > 0) { arc(bottom - r, r, -Math.PI / 2); arc(top - r, h - r, 0) } else p.push([bottom, 0], [top, h])
  p.push([0, h])
  return lathe(p, around)
}

/** 橢球，中心在原點，w × h × d 是完整的大小。 */
export const ball = (w, h = w, d = w, around = 24) => put(lathe(Array.from({ length: Math.ceil(around / 2) + 1 }, (_, i, n = Math.ceil(around / 2)) => [i === 0 || i === n ? 0 : Math.sin((i / n) * Math.PI) / 2, -Math.cos((i / n) * Math.PI) / 2]), around), { scale: [w, h, d] })

/** 通過各點的平滑管子。radius 是數字，或 (t) => 半徑，t 是 0 到 1。closed：頭尾相接。 */
export function tube(points, radius = 0.02, { around = 12, steps = 6, closed = false } = {}) {
  const n = points.length, get = (i) => points[closed ? (i + n) % n : Math.max(0, Math.min(n - 1, i))], way = [], legs = closed ? n : n - 1
  for (let i = 0; i < legs; i++) for (let j = 0; j < steps; j++) {
    const t = j / steps, [a, b, c, d] = [get(i - 1), get(i), get(i + 1), get(i + 2)]
    way.push([0, 1, 2].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t * t * t)))
  }
  way.push(closed ? way[0] : points[n - 1])
  const s = empty(), last = way.length - 1, r = typeof radius === 'function' ? radius : () => radius
  let side = null, along = 0
  way.forEach((p, i) => {
    const ahead = unit(sub(way[closed && i === last ? 1 : Math.min(last, i + 1)], way[closed && i === 0 ? last - 1 : Math.max(0, i - 1)]))
    side = unit(side ? sub(side, ahead.map((v) => v * dot(side, ahead))) : cross(ahead, Math.abs(ahead[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]))
    const other = cross(ahead, side), size = r(i / last)
    if (i) along += Math.hypot(...sub(p, way[i - 1]))
    for (let k = 0; k <= around; k++) { const a = (k / around) * TAU; s.points.push(add(add(p, side, Math.cos(a) * size), other, Math.sin(a) * size)); s.uvs.push([(k / around) * TAU * r(0.5), along]) }
  })
  for (let i = 0; i < last; i++) for (let k = 0; k < around; k++) { const a = i * (around + 1) + k, b = a + around + 1; s.faces.push([a, a + 1, b], [b, a + 1, b + 1]) }
  if (!closed) for (const [at, flip] of [[0, true], [last, false]]) {
    const m = s.points.push(way[at]) - 1, from = at * (around + 1)
    s.uvs.push([0, 0])
    for (let k = 0; k < around; k++) s.faces.push(flip ? [m, from + k + 1, from + k] : [m, from + k, from + k + 1])
  }
  return s
}

/** 把一個輪廓（逆時針的 [x, y]，不自我相交）拉出厚度，中心在 z = 0。 */
export function extrude(outline, depth) {
  const area = outline.reduce((sum, [x, y], i) => { const [p, q] = outline[(i + 1) % outline.length]; return sum + x * q - p * y }, 0)
  const line = area < 0 ? [...outline].reverse() : outline, n = line.length, s = empty()
  for (const z of [depth / 2, -depth / 2]) for (const [x, y] of line) { s.points.push([x, y, z]); s.uvs.push([x, y]) }
  const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]), left = line.map((_, i) => i)
  while (left.length > 2) {
    const ear = left.findIndex((_, k) => {
      const [a, b, c] = [left.at(k - 1), left[k], left[(k + 1) % left.length]]
      return turn(line[a], line[b], line[c]) > 0 && !left.some((q) => q !== a && q !== b && q !== c && turn(line[a], line[b], line[q]) >= 0 && turn(line[b], line[c], line[q]) >= 0 && turn(line[c], line[a], line[q]) >= 0)
    }), k = Math.max(0, ear), [a, b, c] = [left.at(k - 1), left[k], left[(k + 1) % left.length]]
    s.faces.push([a, b, c], [a + n, c + n, b + n])
    left.splice(k, 1)
  }
  let along = 0
  for (let i = 0; i < n; i++) {
    const [a, b] = [line[i], line[(i + 1) % n]], at = s.points.length, long = Math.hypot(b[0] - a[0], b[1] - a[1])
    for (const [p, u] of [[a, along], [b, along + long]]) for (const z of [depth / 2, -depth / 2]) { s.points.push([...p, z]); s.uvs.push([z, u]) }
    s.faces.push([at, at + 1, at + 2], [at + 2, at + 1, at + 3])
    along += long
  }
  return s
}

// ---- pictures ----

const crcs = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0 })
const crc = (data) => { let c = 0xffffffff; for (const b of data) c = crcs[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
/** 一張 size × size 的圖。at(u, v) 回傳 [r, g, b] 或 [r, g, b, a]，0 到 1；u、v 是 0 到 1，左右與上下要接得起來。 */
export function picture(size, at) {
  const rows = Buffer.alloc(size * (size * 4 + 1))
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const c = at((x + 0.5) / size, (y + 0.5) / size)
    for (let k = 0; k < 4; k++) rows[y * (size * 4 + 1) + 1 + x * 4 + k] = Math.round(255 * Math.max(0, Math.min(1, c[k] ?? 1)))
  }
  const chunk = (name, data) => { const body = Buffer.concat([Buffer.from(name), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc(body), body.length + 4); return out }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size); head.writeUInt32BE(size, 4); head.set([8, 6, 0, 0, 0], 8)
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}
/** 凹凸：height(u, v) 是 0 到 1，strength 1 是明顯的起伏。用在材質的 normal。 */
export const relief = (size, height, strength = 1) => picture(size, (u, v) => {
  const d = 1 / size, x = (height((u + d) % 1, v) - height((u - d + 1) % 1, v)) * strength * size * 0.02, y = (height(u, (v + d) % 1) - height(u, (v - d + 1) % 1)) * strength * size * 0.02
  return unit([-x, y, 1]).map((c) => c * 0.5 + 0.5)
})
/** 可以接起來的雜訊，0 到 1。scale 是一張圖裡有幾格（整數），detail 是疊幾層。 */
export function noise(u, v, scale = 8, detail = 3, seed = 1) {
  let sum = 0, all = 0
  for (let o = 0; o < detail; o++) {
    const n = Math.round(scale) * 2 ** o, k = 0.5 ** o, x = u * n, y = v * n, i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j
    const at = (a, b) => { const h = Math.sin(((a + n) % n) * 127.1 + ((b + n) % n) * 311.7 + (seed + o) * 74.7) * 43758.5453; return h - Math.floor(h) }
    const p = f * f * (3 - 2 * f), q = g * g * (3 - 2 * g)
    sum += k * ((at(i, j) * (1 - p) + at(i + 1, j) * p) * (1 - q) + (at(i, j + 1) * (1 - p) + at(i + 1, j + 1) * p) * q); all += k
  }
  return sum / all
}

// ---- the file ----

const linear = (hex) => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })

export class Model {
  #parts = new Map()
  /** look：color '#rrggbb'、roughness 0-1、metalness 0-1、glow 0-20、opacity 0-1、map／normal／glowMap（picture 或 relief）、tile（貼圖一張蓋幾公尺，預設 1）、crease（超過幾度算銳利的邊，預設 40）、cutout（依 map 的透明度挖洞）、doubleSided。 */
  add(shape, look, place) {
    if (!this.#parts.has(look)) this.#parts.set(look, [])
    this.#parts.get(look).push(place ? put(shape, place) : shape)
    return this
  }

  /** 移到地面中央，寫成 out/<name>.glb。about：{ label, source, author, license }。 */
  save(name, about = {}) {
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(name)) throw new Error('名稱只能用小寫英文、數字和 -')
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
    for (const list of this.#parts.values()) for (const s of list) for (const p of s.points) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[k]); max[k] = Math.max(max[k], p[k]) }
    const shift = [(min[0] + max[0]) / 2, min[1], (min[2] + max[2]) / 2]
    const chunks = [], bufferViews = [], accessors = [], images = [], pictures = new Map(), materials = [], primitives = []
    let length = 0, triangles = 0
    const keep = (data) => { const pad = Buffer.alloc((4 - (data.byteLength % 4)) % 4); chunks.push(Buffer.from(data.buffer, data.byteOffset, data.byteLength), pad); bufferViews.push({ buffer: 0, byteOffset: length, byteLength: data.byteLength }); length += data.byteLength + pad.length; return bufferViews.length - 1 }
    const texture = (png) => { if (!png) return undefined; if (!pictures.has(png)) pictures.set(png, images.push({ mimeType: 'image/png', bufferView: keep(png) }) - 1); return { index: pictures.get(png) } }
    for (const [look, list] of this.#parts) {
      const s = join(list), tile = look.tile ?? 1, crease = Math.cos(((look.crease ?? 40) * Math.PI) / 180), faces = []
      for (const f of s.faces) { const n = cross(sub(s.points[f[1]], s.points[f[0]]), sub(s.points[f[2]], s.points[f[0]])); if (Math.hypot(...n) > 1e-12) faces.push({ f, n, u: unit(n) }) }
      const key = (p) => p.map((v) => Math.round(v * 20000)).join(), round = new Map()
      for (const face of faces) for (const i of face.f) { const k = key(s.points[i]); if (!round.has(k)) round.set(k, []); round.get(k).push(face) }
      const seen = new Map(), position = [], normal = [], uv = [], index = []
      for (const face of faces) for (const i of face.f) {
        let sum = [0, 0, 0]
        for (const other of round.get(key(s.points[i]))) if (dot(other.u, face.u) >= crease) sum = add(sum, other.n)
        const n = unit(sum), p = sub(s.points[i], shift), t = [s.uvs[i][0] / tile, -s.uvs[i][1] / tile], k = [...p, ...n, ...t].map((v) => Math.round(v * 10000)).join()
        if (!seen.has(k)) { seen.set(k, position.length / 3); position.push(...p); normal.push(...n); uv.push(...t) }
        index.push(seen.get(k))
      }
      triangles += index.length / 3
      const access = (data, type, width, more = {}) => accessors.push({ bufferView: keep(data), componentType: data instanceof Float32Array ? 5126 : 5125, count: data.length / width, type, ...more }) - 1
      const low = [0, 1, 2].map((k) => position.reduce((m, v, i) => (i % 3 === k ? Math.min(m, Math.fround(v)) : m), Infinity)), high = [0, 1, 2].map((k) => position.reduce((m, v, i) => (i % 3 === k ? Math.max(m, Math.fround(v)) : m), -Infinity))
      primitives.push({ attributes: { POSITION: access(new Float32Array(position), 'VEC3', 3, { min: low, max: high }), NORMAL: access(new Float32Array(normal), 'VEC3', 3), TEXCOORD_0: access(new Float32Array(uv), 'VEC2', 2) }, indices: access(new Uint32Array(index), 'SCALAR', 1), material: materials.length })
      const color = linear(look.color ?? '#ffffff'), glow = look.glow ?? 0
      materials.push({
        pbrMetallicRoughness: { baseColorFactor: [...color, look.opacity ?? 1], roughnessFactor: look.roughness ?? 0.8, metallicFactor: look.metalness ?? 0, baseColorTexture: texture(look.map) },
        normalTexture: texture(look.normal), emissiveTexture: texture(look.glowMap),
        ...(glow > 0 ? { emissiveFactor: color, extensions: { KHR_materials_emissive_strength: { emissiveStrength: Math.max(1, glow) } } } : {}),
        ...(look.cutout ? { alphaMode: 'MASK', alphaCutoff: 0.5 } : (look.opacity ?? 1) < 1 ? { alphaMode: 'BLEND' } : {}), ...(look.doubleSided ? { doubleSided: true } : {}),
      })
    }
    const json = Buffer.from(JSON.stringify({ asset: { version: '2.0', generator: 'VibeFlow workshop' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }], meshes: [{ primitives }], materials, images, textures: images.map((_, source) => ({ source })), accessors, bufferViews, buffers: [{ byteLength: length }], extensionsUsed: ['KHR_materials_emissive_strength'] }))
    const text = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]), head = Buffer.alloc(20), mid = Buffer.alloc(8)
    head.writeUInt32LE(0x46546c67); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + text.length + length, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16)
    mid.writeUInt32LE(length); mid.writeUInt32LE(0x004e4942, 4)
    fs.mkdirSync(OUT, { recursive: true })
    const file = path.join(OUT, name + '.glb')
    fs.writeFileSync(path.join(OUT, name + '.json'), JSON.stringify(about, null, 2) + '\n')
    fs.writeFileSync(file + '.tmp', Buffer.concat([head, text, mid, ...chunks]))
    fs.renameSync(file + '.tmp', file)
    console.log(name + '.glb：' + max.map((v, k) => (v - min[k]).toFixed(2)).join(' × ') + ' 公尺，' + triangles + ' 個三角形')
  }
}
`
