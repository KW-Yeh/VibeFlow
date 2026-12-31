import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { mesh } from '../packages/core/src/habitat-build.ts'
import { FARM_THEME } from '../packages/core/src/habitat-farm.ts'
import { MESHES, MESH_FILE } from '../packages/core/src/habitat-meshes.ts'
import { OFFICE_THEME } from '../packages/core/src/habitat-office.ts'
import { checkTheme } from '../packages/core/src/habitat-theme.ts'
import { WASHITSU_THEME } from '../packages/core/src/habitat-washitsu.ts'
import { fingerprintOf } from '../renderer/lib/habitat/bake/format.ts'
import { MeshBuffer } from '../renderer/lib/habitat/world/buffer.ts'
import { packMeshes, unpackMeshes } from '../renderer/lib/habitat/world/mesh-format.ts'
import { takeMeshes } from '../renderer/lib/habitat/world/meshes.ts'
import { addPart, partMatrix } from '../renderer/lib/habitat/world/parts.ts'
import { miniTheme } from './support/habitat.mjs'

const bytes = new Uint8Array(zlib.gunzipSync(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'renderer', 'public', 'habitat', 'meshes.bin'))))
const meshes = unpackMeshes(bytes, MESH_FILE)
const stuff = { surface: 'plain', layer: 0, a: [200, 100, 50, 128], b: [100, 50, 25, 0], grain: 0.5, subsurface: 0, glow: 0, accent: 0 }

test('the file of shapes is the one the table was written with, and every shape is used', () => {
  assert.ok(meshes, 'run node scripts/make-habitat-meshes.mjs')
  assert.deepEqual([...meshes.keys()], Object.keys(MESHES))
  const used = new Set([FARM_THEME, OFFICE_THEME, WASHITSU_THEME].flatMap((t) => Object.values(t.objects).flatMap((o) => (o.parts ?? []).map((p) => p.mesh))))
  assert.deepEqual(Object.keys(MESHES).filter((name) => !used.has(name)), [])
})

test('every shape fills its box, faces outwards and has plainer forms', () => {
  for (const [name, { position, normal, open, pieces, levels }] of meshes) {
    const count = open.length, { size } = MESHES[name]
    assert.equal(position.length, count * 3); assert.equal(normal.length, count * 3)
    assert.equal(pieces.at(-1).end, count, name)
    assert.ok(levels.every((l) => l.length % 3 === 0 && l.every((i) => i < count)), name)
    assert.ok(levels[0].length > levels[1].length && levels[1].length >= levels[2].length && levels[2].length > 0, `${name}: ${levels.map((l) => l.length / 3)}`)
    for (let k = 0; k < 3; k++) {
      const own = position.filter((_, i) => i % 3 === k), reach = Math.max(...own) - Math.min(...own)
      assert.ok(reach > 65000 || size[k] < 0.005, `${name} fills ${reach} of its box`)
    }
    let wrong = 0
    const at = (v) => [0, 1, 2].map((k) => position[v * 3 + k] * size[k])
    for (let i = 0; i < levels[0].length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => at(levels[0][i + k])), u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k])
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
      const facing = [0, 1, 2].reduce((sum, v) => sum + n.reduce((s, x, k) => s + x * normal[levels[0][i + v] * 3 + k], 0), 0)
      if (facing < 0) wrong++
    }
    assert.ok(wrong <= levels[0].length / 3 * 0.01, `${name}: ${wrong} faces look the other way`)
  }
})

test('shapes come back as they were written, and another version is refused', () => {
  const one = { position: Int16Array.of(-32766, 0, 32766, 32766, -32766, 0, 10, 20, -30), normal: Int8Array.of(0, 126, 0, -126, 0, 0, 90, 0, -90), open: Uint8Array.of(255, 1, 127), pieces: [{ end: 2, along: 1, tone: 0 }, { end: 3, along: 0, tone: -0.35 }], levels: [Uint16Array.of(0, 1, 2, 2, 1, 0), Uint16Array.of(0, 1, 2), Uint16Array.of(2, 1, 0)] }
  const packed = packMeshes('abc', [['one', one]])
  assert.deepEqual(unpackMeshes(packed, 'abc').get('one'), one)
  assert.equal(unpackMeshes(packed, 'abd'), null)
  assert.equal(unpackMeshes(packed.slice(0, -1), 'abc'), null)
  assert.equal(unpackMeshes(new Uint8Array(4), 'abc'), null)
})

test('a shape stands on the foot it was made about, however it is turned and stretched', () => {
  const { middle } = MESHES.pumpkin, scale = [0.5, 0.8, 0.6], at = [1, 2, -3]
  const part = mesh('pumpkin', 'pumpkin', at, { scale, turn: [20, 130, -40] })
  const foot = new THREE.Vector3(...middle.map((v, k) => -v * scale[k])).applyMatrix4(partMatrix(part))
  foot.toArray().forEach((v, k) => assert.ok(Math.abs(v - at[k]) < 0.002, `${foot.toArray()}`))
})

test('a block stands in until the shapes are there; then detail decides how many triangles are drawn', () => {
  const part = mesh('kettle', 'iron'), draw = (detail) => { const b = new MeshBuffer(); addPart(b, part, stuff, { detail }); return b }
  const plain = draw(1).index.length
  assert.ok(plain > 0)
  assert.ok(takeMeshes(bytes))
  const counts = [1, 0.42, 0.1].map((d) => draw(d).index.length)
  assert.deepEqual(counts, meshes.get('kettle').levels.map((l) => l.length))
  const b = draw(1), high = Math.max(...b.position.filter((_, i) => i % 3 === 1)), { size, middle } = MESHES.kettle
  assert.ok(Math.abs(high - (middle[1] + size[1] / 2)) < 0.002)
  assert.equal(takeMeshes(new Uint8Array(3)), false)
  assert.equal(draw(1).index.length, counts[0], 'a bad file leaves the good shapes')
})

test('a theme can only name shapes there are, and its light depends on them', () => {
  const change = (part) => { const t = miniTheme(); t.objects.crate.parts[0] = { ...t.objects.crate.parts[0], shape: 'mesh', ...part }; return t }
  const paths = (t) => checkTheme(t).problems?.map((p) => p.path) ?? []
  assert.deepEqual(paths(change({ mesh: 'kettle' })), [])
  assert.deepEqual(paths(change({ mesh: 'constructor' })), ['objects.crate.parts[0].mesh'])
  assert.deepEqual(paths(change({})), ['objects.crate.parts[0].mesh'])
  const before = fingerprintOf(change({ mesh: 'kettle' })), { hash } = MESHES.kettle
  MESHES.kettle.hash = 'other'
  try { assert.notEqual(fingerprintOf(change({ mesh: 'kettle' })), before) } finally { MESHES.kettle.hash = hash }
})
