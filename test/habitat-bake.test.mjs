import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { LIGHT_LIMITS } from '../packages/core/src/habitat-light.ts'
import { FARM_THEME } from '../packages/core/src/habitat-farm.ts'
import { OFFICE_THEME } from '../packages/core/src/habitat-office.ts'
import { WASHITSU_THEME } from '../packages/core/src/habitat-washitsu.ts'
import { BAKED } from '../renderer/lib/habitat/bake/baked.ts'
import { gridOf } from '../renderer/lib/habitat/bake/area.ts'
import { lightFor } from '../renderer/lib/habitat/bake/load.ts'
import { encodeBake, fingerprintOf, packBake, toRgb9e5, unpackBake } from '../renderer/lib/habitat/bake/format.ts'
import { buildTree, fillBuried, gather, SOLID } from '../renderer/lib/habitat/bake/trace.ts'
import { BUILTIN_ASSETS } from '../packages/core/src/habitat-builtin-assets.ts'
import { THINGS } from '../renderer/lib/habitat/things.ts'
import { miniTheme } from './support/habitat.mjs'

const files = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'renderer', 'public', 'habitat')

test('light that ships belongs to a built-in theme as it is now', () => {
  assert.equal(Object.keys(BAKED).length, 3, 'every built-in theme has its light')
  const themes = [FARM_THEME, OFFICE_THEME, WASHITSU_THEME].map((theme) => fingerprintOf(theme))
  for (const [fingerprint, file] of Object.entries(BAKED)) {
    assert.ok(themes.includes(fingerprint), `${file} was baked from another version of its theme: run node scripts/bake-habitat.mjs ${path.basename(file, '.bin')}`)
    assert.ok(fs.statSync(path.join(files, file)).size < 5e6, `${file} is over 5 MB`)
    const bytes = zlib.gunzipSync(fs.readFileSync(path.join(files, file)))
    const bake = unpackBake(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
    assert.equal(bake?.fingerprint, fingerprint)
  }
  assert.deepEqual(fs.readdirSync(files).sort(), [...Object.values(BAKED), 'meshes.bin', 'things.webp'].sort(), 'no file is left that nothing reads')
})

test('the picture of the built-in things shows the ones there are', () => {
  assert.deepEqual(THINGS, BUILTIN_ASSETS.map((a) => a.name), 'run node scripts/draw-habitat-things.mjs')
})

test('a bake holds for a theme until something that carries or stops light changes', () => {
  const change = (work) => { const theme = miniTheme(); work(theme); return fingerprintOf(theme) }
  const as = change(() => {})
  assert.equal(change((t) => { t.name = 'other'; t.camera.orbit.fov = 50; t.style.grade.exposure = 1.3 }), as)
  assert.notEqual(change((t) => { Object.values(t.materials)[0].color = '#123456' }), as)
  assert.notEqual(change((t) => { t.sky.sunTurn += 5 }), as)
  assert.notEqual(change((t) => { t.placements = [] }), as)
  const theme = miniTheme(), using = (models) => fingerprintOf(theme, models)
  assert.equal(using({}), as)
  assert.notEqual(using({ sofa: 'v1' }), as)
  assert.notEqual(using({ sofa: 'v1' }), using({ sofa: 'v2' }), 'a model that was replaced')
  assert.equal(using({ sofa: 'v1', lamp: 'v1' }), using({ lamp: 'v1', sofa: 'v1' }))
})

test('a bake is read back as it was written, and nothing else is taken for one', () => {
  const grid = { from: [-1, 0, 2], cell: 0.25, count: [2, 1, 3] }
  const bake = { fingerprint: '0123456789abcd', rough: false, grid, colour: Uint32Array.from({ length: 6 }, (_, i) => i * 1e8), lean: Uint8Array.from({ length: 24 }, (_, i) => i) }
  const bytes = packBake(bake)
  assert.deepEqual(unpackBake(bytes.buffer), bake)
  assert.equal(unpackBake(packBake({ ...bake, rough: true }).buffer).rough, true)
  assert.equal(unpackBake(bytes.slice(0, -1).buffer), null)
  assert.equal(unpackBake(new ArrayBuffer(8)), null)
  bytes[0] ^= 1
  assert.equal(unpackBake(bytes.buffer), null)
})

test('light that ships goes before what this computer worked out, and either only for the theme as it is', () => {
  const theme = miniTheme(), fingerprint = fingerprintOf(theme), light = { fingerprint, rough: true, version: 'abc' }
  assert.equal(lightFor(theme), null)
  assert.deepEqual(lightFor(theme, {}, 'mine', light), { url: '/habitat-assets/mine/light.bin?v=abc', fingerprint, rough: true })
  assert.equal(lightFor({ ...theme, lamps: [{ at: [0, 1, 0], color: '#ffffff', power: 1, range: 2 }] }, {}, 'mine', light), null)
  const copy = { ...FARM_THEME, name: '我的農場' }
  assert.equal(lightFor(copy, {}, 'mine', { ...light, fingerprint: fingerprintOf(copy) }).url, '/habitat/farm.bin')
})

test('the grid of a person\'s theme covers where its characters go and its lamps, within what a graphics card is given', () => {
  const theme = miniTheme(), box = { count: 1, corners: new Float32Array([0, 2.5, 0, 1, 2.5, 0, 0, 2.5, 1]), stuff: new Float32Array([0, 0, 0, 0, 0, SOLID]) }
  const endOf = ({ from, cell, count }) => from.map((v, k) => v + count[k] * cell)
  const small = gridOf(theme, box), end = endOf(small)
  assert.ok(small.from[0] <= -4.5 && end[0] >= 4.5 && small.from[2] <= -4.5 && end[2] >= 4.5 && end[1] >= 2.8 && end[1] < 3.1)
  assert.ok(gridOf(theme, box, 1.5).cell > small.cell * 1.49)
  const wide = { ...theme, ground: { ...theme.ground, size: [200, 200] }, roam: [[0, 0, 150, 150]], lamps: [{ at: [-80, 2, 0], color: '#ffffff', power: 1, range: 6 }] }
  const far = gridOf(wide, box)
  assert.ok(far.from[0] <= -82 && endOf(far)[0] >= 77)
  for (const { count } of [small, far]) assert.ok(count.reduce((a, b) => a * b) < LIGHT_LIMITS.cells, `${count}`)
})

test('what was gathered is packed as light, lean and share of the open sky', () => {
  const grid = { from: [0, 0, 0], cell: 1, count: [2, 1, 1] }
  const bake = encodeBake(new Float32Array([1, 1, 1, 0, 1, 0, 1, 0.25, 0.25, 0.25, -2, 0, 0, 1]), grid, 1, '0123456789abcd', true)
  assert.equal(bake.colour[0], toRgb9e5(1, 1, 1))
  assert.deepEqual([...bake.lean], [128, 255, 128, 255, 1, 128, 128, 64])
})

test('light in 32 bits stays within half a percent of the brightest colour', () => {
  for (const c of [[1, 0.5, 0.25], [0.001, 0.002, 0.0005], [80, 3, 12], [0, 0, 0], [0.9999, 1.9999, 0.3]]) {
    const packed = toRgb9e5(...c), unit = 2 ** ((packed >>> 27) - 24)
    const got = [packed & 511, (packed >>> 9) & 511, (packed >>> 18) & 511].map((v) => v * unit)
    got.forEach((v, i) => assert.ok(Math.abs(v - c[i]) <= Math.max(...c) * 0.005, `${c} came back as ${got}`))
  }
})

// ---- Following light ----

/** Two triangles over four corners, seen from the side they go round counter-clockwise. */
const quad = (a, b, c, d) => [...a, ...b, ...c, ...a, ...c, ...d]
const floor = (y, color = [0.5, 0.5, 0.5], size = 50) => ({ corners: quad([-size, y, -size], [-size, y, size], [size, y, size], [size, y, -size]), stuff: [...color, 0, 0, SOLID] })
const sceneOf = (parts, more = {}) => {
  const corners = parts.flatMap((p) => p.corners), stuff = parts.flatMap((p) => Array.from({ length: p.corners.length / 9 }, () => p.stuff).flat())
  return {
    triangles: { count: corners.length / 9, corners: new Float32Array(corners), stuff: new Float32Array(stuff) },
    sun: { towards: [0, 1, 0], color: [0, 0, 0] }, lamps: [],
    sky: { width: 2, height: 2, data: new Float32Array(12).fill(1) }, ...more,
  }
}
const black = { width: 2, height: 2, data: new Float32Array(12) }
/** One cell, half a metre wide, about a point. */
const at = (scene, [x, y, z], rays = 200) => gather(scene, buildTree(scene.triangles), { from: [x - 0.25, y - 0.25, z - 0.25], cell: 0.5, count: [1, 1, 1] }, rays, 0, 1)
const close = (got, want, by, what) => assert.ok(Math.abs(got - want) <= by, `${what}: ${got} is not ${want}`)

test('under an open sky a cell gets all of it, from everywhere alike', () => {
  const cell = at(sceneOf([]), [0, 1, 0])
  close(cell[0], 1, 1e-4, 'light')
  for (const k of [3, 4, 5]) close(cell[k], 0, 0.01, 'lean')
})

test('a dark ground takes the lower half; a pale one gives some of it back, in its colour', () => {
  const dark = at(sceneOf([floor(0, [0, 0, 0])]), [0, 1, 0])
  close(dark[0], 0.5, 0.02, 'light')
  assert.ok(dark[4] > 0.45, 'it comes from above')
  const red = at(sceneOf([floor(0, [0.8, 0.1, 0.1])]), [0, 1, 0])
  close(red[0], 0.9, 0.03, 'red')
  close(red[1], 0.55, 0.03, 'green')
})

test('the sun is only in what it lights: the ground in shadow gives nothing back', () => {
  const sun = { towards: [0, 1, 0], color: [Math.PI, Math.PI, Math.PI] }
  close(at(sceneOf([floor(0)], { sun, sky: black }), [0, 1, 0])[0], 0.25, 0.02, 'half of the directions see ground half as bright as the sun makes it')
  const shaded = at(sceneOf([floor(0), { corners: quad([-50, 5, -50], [50, 5, -50], [50, 5, 50], [-50, 5, 50]), stuff: floor(5).stuff }], { sun, sky: black }), [0, 1, 0])
  close(shaded[0], 0, 0.01, 'light under a roof')
})

test('a lamp reaches a cell unless something stands between them; paper lets part of it through', () => {
  const lamps = [{ at: [0, 1, 2], color: [4 * Math.PI, 0, 0], range: 20 }]
  const open = at(sceneOf([], { lamps, sky: black }), [0, 1, 0])
  close(open[0], 0.25, 0.01, 'a quarter at two metres')
  assert.ok(open[5] > 0.95, 'it leans towards the lamp')
  const wall = (pass) => ({ corners: quad([3, -3, 1], [-3, -3, 1], [-3, 4, 1], [3, 4, 1]), stuff: [0, 0, 0, 0, pass, SOLID] })
  close(at(sceneOf([wall(0)], { lamps, sky: black }), [0, 1, 0])[0], 0, 1e-3, 'behind a wall')
  close(at(sceneOf([wall(0.5)], { lamps, sky: black }), [0, 1, 0])[0], 0.125, 0.01, 'behind paper')
})

test('a cell inside something is marked, and then takes the light beside it', () => {
  const h = 1, faces = [
    quad([-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]), quad([h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h]),
    quad([h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h]), quad([-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h]),
    quad([-h, h, h], [h, h, h], [h, h, -h], [-h, h, -h]), quad([-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h]),
  ].map((corners) => ({ corners, stuff: [0.5, 0.5, 0.5, 0, 0, SOLID] }))
  assert.equal(at(sceneOf(faces), [0, 0, 0])[0], -1)
  assert.ok(at(sceneOf(faces), [0, 3, 0])[0] > 0.8)
  const cells = new Float32Array([-1, 0, 0, 0, 0, 0, 0, 0.6, 0.5, 0.4, 0, 1, 0, 1])
  fillBuried(cells, [2, 1, 1])
  assert.deepEqual([...cells.subarray(0, 7)], [...cells.subarray(7)])
})

test('the tree finds what trying every triangle finds', () => {
  let seed = 7
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const parts = Array.from({ length: 300 }, () => {
    const p = [random() * 6 - 3, random() * 6 - 3, random() * 6 - 3], near = () => p.map((v) => v + random() - 0.5)
    // Thin enough to pass a little light, so that neither side counts as inside.
    return { corners: [...p, ...near(), ...near()], stuff: [0, 0, 0, 0, 0.001, SOLID] }
  })
  const scene = sceneOf(parts), tree = buildTree(scene.triangles)
  const flat = { nodes: new Float32Array([-9, -9, -9, 9, 9, 9]), links: Int32Array.from([0, 300]), order: Uint32Array.from({ length: 300 }, (_, i) => i) }
  const grid = { from: [-2, -2, -2], cell: 1, count: [4, 4, 4] }
  assert.deepEqual(gather(scene, tree, grid, 40, 0, 4), gather(scene, flat, grid, 40, 0, 4))
})
