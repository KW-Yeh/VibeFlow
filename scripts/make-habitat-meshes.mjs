#!/usr/bin/env node
// Works out the finer shapes of the built-in themes (docs/features/habitat-baking) from scripts/habitat-meshes/:
// renderer/public/habitat/meshes.bin and packages/core/src/habitat-meshes.ts. Shapes, smooth normals, how open every
// vertex lies, and plainer forms for afar are all settled here, so the page only copies them.
// Usage: node scripts/make-habitat-meshes.mjs   (then draw-habitat-things.mjs and bake-habitat.mjs)
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import zlib from 'node:zlib'
import * as esbuild from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), lib = path.join(root, 'renderer', 'lib', 'habitat')
/** Rays a vertex sends out, and how far off something still shades it, in metres. */
const RAYS = 96, REACH = 0.16

const module = async (contents) => {
  const { outputFiles } = await esbuild.build({ stdin: { contents, resolveDir: lib, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node' })
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`)
}

if (isMainThread) await main()
else {
  // The workshop's kit is a text that knows where it stands, so it is read from a file.
  const kit = await import(workerData.kit), { models } = await import('./habitat-meshes/models.mjs')
  const { buildTree, LEVELS, MeshoptSimplifier } = await module(`export { buildTree } from './bake/trace'; export { LEVELS } from './world/mesh-format'; export { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js'`)
  await MeshoptSimplifier.ready
  const makes = models(kit)
  parentPort.on('message', (i) => parentPort.postMessage({ i, group: finish(makes[i](), { buildTree, LEVELS, simplifier: MeshoptSimplifier }) }))
  parentPort.postMessage({ count: makes.length })
}

async function main() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'habitat-meshes-'))
  try {
    const { MAKER_KIT } = await import('../packages/core/src/habitat-maker-kit.ts')
    const file = path.join(folder, 'glb.mjs')
    fs.writeFileSync(file, MAKER_KIT)
    const groups = [], started = Date.now()
    let next = 0
    await Promise.all(Array.from({ length: os.availableParallelism() }, () => new Promise((resolve, reject) => {
      const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { kit: pathToFileURL(file).href } })
      let count = 0
      worker.on('error', reject)
      worker.on('message', (m) => {
        if (m.count) count = m.count
        else groups[m.i] = m.group
        if (next < count) worker.postMessage(next++)
        else worker.terminate().then(resolve)
      })
    })))
    const { packMeshes } = await module(`export { packMeshes } from './world/mesh-format'`)
    const meshes = groups.flat().sort((a, b) => (a.name < b.name ? -1 : 1))
    const twice = meshes.find((m, i) => m.name === meshes[i - 1]?.name)
    if (twice) throw new Error(`Two meshes are named ${twice.name}`)
    const hashes = meshes.map(({ mesh, size, middle }) => crypto.createHash('sha256').update(packMeshes('', [['', { ...mesh, levels: [mesh.levels[0]] }]])).update(JSON.stringify([size, middle])).digest('hex').slice(0, 8))
    const whole = crypto.createHash('sha256').update(packMeshes('', meshes.map(({ name, mesh }) => [name, mesh]))).digest('hex').slice(0, 12)
    const packed = zlib.gzipSync(packMeshes(whole, meshes.map(({ name, mesh }) => [name, mesh])), { level: 9 })
    fs.writeFileSync(path.join(root, 'renderer', 'public', 'habitat', 'meshes.bin'), packed)
    const lines = meshes.map(({ name, size, middle }, i) => `  '${name}': { size: [${size.join(', ')}], middle: [${middle.join(', ')}], hash: '${hashes[i]}' },\n`)
    fs.writeFileSync(path.join(root, 'packages', 'core', 'src', 'habitat-meshes.ts'), `/*
 * Written by scripts/make-habitat-meshes.mjs: the shapes a part can take from renderer/public/habitat/meshes.bin.
 * People's own copies of a built-in theme name these too, so a name that has shipped stays.
 */
export interface MeshInfo {
  /** Metres, and where the middle of that box is from the point the shape was made about (mostly its foot). */
  size: [number, number, number]
  middle: [number, number, number]
  /** Changes with the shape: light baked round it no longer fits. */
  hash: string
}

export const MESH_FILE = '${whole}'

export const MESHES: Record<string, MeshInfo> = {
${lines.join('')}}
`)
    for (const { name, mesh, size } of meshes) console.log(`${name.padEnd(24)} ${mesh.levels.map((l) => String(l.length / 3).padStart(6)).join('')}  ${size.join(' × ')}`)
    console.log(`${meshes.length} meshes, ${(packed.length / 1e6).toFixed(2)} MB, ${Math.round((Date.now() - started) / 1000)} s`)
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
}

/** Meshes that stand together, ready to be written. */
function finish(group, tools) {
  const made = Object.entries(group).map(([name, pieces]) => ({ name, pieces, ...weld(name, pieces) }))
  const open = shade(made, tools.buildTree)
  return made.map(({ name, pieces, position, normal, ends, index, loose }, g) => {
    const low = [0, 1, 2].map((k) => { let v = Infinity; for (let i = k; i < position.length; i += 3) v = Math.min(v, position[i]); return v })
    const high = [0, 1, 2].map((k) => { let v = -Infinity; for (let i = k; i < position.length; i += 3) v = Math.max(v, position[i]); return v })
    const r = (v) => Math.round(v * 1e4) / 1e4
    const size = low.map((v, k) => Math.max(0.002, r(high[k] - v))), middle = low.map((v, k) => r((v + high[k]) / 2))
    const whole = Int16Array.from(position, (v, i) => Math.max(-32766, Math.min(32766, Math.round(((v - middle[i % 3]) / size[i % 3]) * 2 * 32766))))
    // A strewn thing gets fewer bits, any other a coarser skin over the same vertices.
    const levels = tools.LEVELS.map(({ share }, n) => {
      if (!n) return index
      if (loose) return index.filter((_, i) => (Math.floor(i / 3 / loose) * 0.618034) % 1 < share)
      const attributes = new Float32Array(open[g].length * 4)
      for (let i = 0; i < open[g].length; i++) { for (let k = 0; k < 3; k++) attributes[i * 4 + k] = normal[i * 3 + k]; attributes[i * 4 + 3] = open[g][i] / 255 }
      return tools.simplifier.simplifyWithAttributes(Uint32Array.from(index), Float32Array.from(position), 3, attributes, 4, [0.25, 0.25, 0.25, 0.35], null, Math.ceil((index.length / 3) * share) * 3, 0.06, n > 1 ? ['Prune'] : [])[0]
    })
    // Near its limit the simplifier can stop earlier when asked for less, or drop every piece of a thing in small pieces.
    if (!levels[2].length || levels[2].length > levels[1].length) levels[2] = levels[1]
    return { name, size, middle, mesh: { position: whole, normal: Int8Array.from(normal, (v) => Math.round(v * 126)), open: open[g], pieces: pieces.map((p, i) => ({ end: ends[i], along: 'xyz'.indexOf(p.along), tone: Math.round(p.tone * 100) / 100 })), levels: levels.map((l) => Uint16Array.from(l)) } }
  })
}

/** One vertex for every point and direction it faces: smooth across a piece, sharp where it bends more than its crease. */
function weld(name, pieces) {
  const position = [], normal = [], index = [], ends = []
  for (const { shape: { points, faces }, crease } of pieces) {
    const spots = new Map(), spot = points.map((p) => { const key = p.map((v) => Math.round(v * 2e4)).join(); if (!spots.has(key)) spots.set(key, spots.size); return spots.get(key) })
    const facing = [], round = Array.from({ length: spots.size }, () => []), kept = []
    for (const face of faces) {
      const [a, b, c] = face.map((i) => points[i])
      if (new Set(face.map((i) => spot[i])).size < 3) continue
      const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n)
      if (l < 1e-12) continue
      facing.push([...n.map((v) => v / l), l])
      for (const i of face) round[spot[i]].push(kept.length)
      kept.push(face)
    }
    const least = Math.cos((crease * Math.PI) / 180), known = new Map(), first = position.length / 3
    kept.forEach((face, f) => {
      for (const i of face) {
        const n = [0, 0, 0], own = facing[f]
        for (const g of round[spot[i]]) { const o = facing[g]; if (own[0] * o[0] + own[1] * o[1] + own[2] * o[2] >= least) for (let k = 0; k < 3; k++) n[k] += o[k] * o[3] }
        const l = Math.hypot(...n) || 1, key = `${spot[i]},${n.map((v) => Math.round((v / l) * 40)).join()}`
        if (!known.has(key)) { known.set(key, position.length / 3); position.push(...points[i]); normal.push(...n.map((v) => v / l)) }
        index.push(known.get(key))
      }
    })
    if (position.length / 3 === first) throw new Error(`${name} has an empty piece`)
    // Seen from their middle, faces that look inwards take up less than nothing.
    const middle = [0, 1, 2].map((k) => points.reduce((sum, p) => sum + p[k], 0) / points.length)
    const holds = faces.reduce((sum, face) => { const [a, b, c] = face.map((i) => points[i].map((v, k) => v - middle[k])); return sum + a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0]) }, 0)
    if (holds < 0) throw new Error(`Piece ${ends.length + 1} of ${name} is inside out: a lathe's outline goes up its outside`)
    ends.push(position.length / 3)
  }
  if (position.length / 3 > 65535) throw new Error(`${name} has more vertices than an index can name`)
  if (!position.every(Number.isFinite)) throw new Error(`${name} has a point that is nowhere`)
  return { position, normal, index, ends, loose: pieces[0].loose ?? 0 }
}

/** For every vertex of every mesh, the share of its near surroundings that is open, as bytes. */
function shade(made, buildTree) {
  const corners = Float32Array.from(made.flatMap(({ position, index }) => index.flatMap((i) => [position[i * 3], position[i * 3 + 1], position[i * 3 + 2]])))
  const { nodes, links, order } = buildTree({ count: corners.length / 9, corners }), stack = new Int32Array(256)
  const near = (o, d) => {
    let best = REACH, top = 0
    const inv = d.map((v) => 1 / (v || 1e-12))
    stack[top++] = 0
    while (top) {
      const n = stack[--top], b = n * 6
      let from = 0, to = best
      for (let k = 0; k < 3; k++) { const p = (nodes[b + k] - o[k]) * inv[k], q = (nodes[b + 3 + k] - o[k]) * inv[k]; from = Math.max(from, Math.min(p, q)); to = Math.min(to, Math.max(p, q)) }
      if (from > to) continue
      if (links[n * 2 + 1] < 0) { stack[top++] = links[n * 2]; stack[top++] = n + 1; continue }
      for (let i = links[n * 2], end = i + links[n * 2 + 1]; i < end; i++) {
        const c = order[i] * 9, ax = corners[c], ay = corners[c + 1], az = corners[c + 2], ex = corners[c + 3] - ax, ey = corners[c + 4] - ay, ez = corners[c + 5] - az, fx = corners[c + 6] - ax, fy = corners[c + 7] - ay, fz = corners[c + 8] - az
        const px = d[1] * fz - d[2] * fy, py = d[2] * fx - d[0] * fz, pz = d[0] * fy - d[1] * fx, det = ex * px + ey * py + ez * pz
        if (Math.abs(det) < 1e-15) continue
        const tx = o[0] - ax, ty = o[1] - ay, tz = o[2] - az, u = (tx * px + ty * py + tz * pz) / det
        if (u < 0 || u > 1) continue
        const qx = ty * ez - tz * ey, qy = tz * ex - tx * ez, qz = tx * ey - ty * ex, v = (d[0] * qx + d[1] * qy + d[2] * qz) / det
        if (v < 0 || u + v > 1) continue
        const at = (fx * qx + fy * qy + fz * qz) / det
        if (at > 1e-5 && at < best) best = at
      }
    }
    return best
  }
  return made.map(({ position, normal }) => Uint8Array.from({ length: position.length / 3 }, (_, i) => {
    const n = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]], a = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]
    let x = [n[1] * a[2] - n[2] * a[1], n[2] * a[0] - n[0] * a[2], n[0] * a[1] - n[1] * a[0]]
    const l = Math.hypot(...x)
    x = x.map((v) => v / l)
    const y = [n[1] * x[2] - n[2] * x[1], n[2] * x[0] - n[0] * x[2], n[0] * x[1] - n[1] * x[0]], from = [0, 1, 2].map((k) => position[i * 3 + k] + n[k] * 8e-4)
    let shut = 0
    for (let r = 0; r < RAYS; r++) {
      const q = Math.sqrt((r + 0.5) / RAYS), t = r * 2.399963 + i, c = Math.cos(t) * q, s = Math.sin(t) * q, z = Math.sqrt(1 - q * q)
      const d = [0, 1, 2].map((k) => x[k] * c + y[k] * s + n[k] * z)
      // Under the foot is a floor, whatever the thing is put on.
      const floor = d[1] < 0 && from[1] >= 0 ? -from[1] / d[1] : Infinity
      shut += (1 - Math.min(near(from, d), floor) / REACH > 0 ? (1 - Math.min(near(from, d), floor) / REACH) ** 0.7 : 0)
    }
    return Math.round(255 * (1 - 0.92 * (shut / RAYS)))
  }))
}
