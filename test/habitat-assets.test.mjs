import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import zlib from 'node:zlib'
import fs from 'node:fs/promises'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { createCore } from '../packages/core/src/service.ts'
import { EventBus } from '../packages/core/src/events.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { getStore } from '../packages/core/src/store.ts'
import { themeDir } from '../packages/core/src/habitat-store.ts'
import { assetFile } from '../packages/core/src/habitat-assets.ts'
import { checkTheme } from '../packages/core/src/habitat-theme.ts'
import { ASSET_LABELS, assetsOf, BUILTIN, BUILTIN_ASSETS, withBuiltinAssets } from '../packages/core/src/habitat-builtin-assets.ts'
import { MAKER_KIT } from '../packages/core/src/habitat-maker-kit.ts'
import { makerGuide } from '../packages/core/src/habitat-prompts.ts'
import { measureModel, pictureSize, readModel, writeModel } from '../packages/core/src/habitat-model.ts'
import { makeTmpDir } from './support/tmp.mjs'
import { packBake } from '../renderer/lib/habitat/bake/format.ts'
import { miniTheme } from './support/habitat.mjs'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')

/** A cube of `size` metres standing on the ground. */
function cube(size = 1, more = {}) {
  const position = [], normal = [], uv = [], index = []
  for (let axis = 0; axis < 3; axis++) for (const side of [1, -1]) {
    const n = position.length / 3
    for (const [a, b] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const p = [0, 0, 0], q = [0, 0, 0]
      p[axis] = side * 0.5; p[(axis + 1) % 3] = a - 0.5; p[(axis + 2) % 3] = b - 0.5
      q[axis] = side
      position.push(p[0] * size, (p[1] + 0.5) * size, p[2] * size); normal.push(...q); uv.push(a, b)
    }
    index.push(...(side > 0 ? [n, n + 1, n + 2, n, n + 2, n + 3] : [n, n + 2, n + 1, n, n + 3, n + 2]))
  }
  const material = { color: [0.5, 0.25, 0.125, 1], roughness: 0.5, metalness: 0, emissive: [0, 0, 0], alpha: 'opaque', cutoff: 0.5, doubleSided: false }
  return { parts: [{ material: 0, position: new Float32Array(position), normal: new Float32Array(normal), uv: new Float32Array(uv), colour: null, index: new Uint32Array(index) }], materials: [{ ...material, ...more }], images: more.map === undefined ? [] : [{ mime: 'image/png', data: new Uint8Array(PNG), width: 1, height: 1 }] }
}

/** The file with its description changed by `edit`. */
function edited(bytes, edit) {
  const view = new DataView(bytes.buffer, bytes.byteOffset), length = view.getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + length)))
  edit(json)
  const text = Buffer.from(JSON.stringify(json)), padded = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, 32)]), head = Buffer.from(bytes.subarray(0, 20)), rest = Buffer.from(bytes.subarray(20 + length))
  head.writeUInt32LE(padded.length, 12); head.writeUInt32LE(20 + padded.length + rest.length, 8)
  return new Uint8Array(Buffer.concat([head, padded, rest]))
}

/** Six times the volume; positive when every face looks outwards. */
const volume = ({ parts }) => parts.reduce((sum, { position: p, index }) => {
  for (let i = 0; i < index.length; i += 3) {
    const [a, b, c] = [index[i] * 3, index[i + 1] * 3, index[i + 2] * 3]
    sum += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])
  }
  return sum
}, 0) / 6

test('a model written and read back is the same, its picture and glow with it', () => {
  const model = cube(0.8, { map: 0, emissive: [4, 2, 0], alpha: 'mask', cutoff: 0.25, doubleSided: true })
  const back = readModel(writeModel(model))
  assert.deepEqual(back.parts, model.parts)
  assert.deepEqual(back.materials, model.materials)
  assert.deepEqual(back.images, model.images)
  assert.deepEqual(measureModel(back), { size: [0.8, 0.8, 0.8], triangles: 12 })
  assert.deepEqual(pictureSize(PNG), { mime: 'image/png', width: 1, height: 1 })
})

test('nodes place, turn and mirror what they hold, and shapes of one material become one', () => {
  const file = edited(writeModel(cube(1)), (json) => {
    json.nodes = [{ children: [1, 2], translation: [0, 0, 0] }, { mesh: 0, translation: [2, 0, 0], scale: [-1, 2, 1] }, { mesh: 0, translation: [-2, 0, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] }]
  })
  const model = readModel(file)
  assert.equal(model.parts.length, 1)
  assert.deepEqual(measureModel(model), { size: [5, 2, 1], triangles: 24 })
  assert.ok(Math.abs(volume(model) - 3) < 1e-5, 'a mirrored one still faces outwards')
  const { position, normal } = model.parts[0]
  for (let i = 0; i < position.length; i += 3) assert.ok(Math.abs(Math.hypot(normal[i], normal[i + 1], normal[i + 2]) - 1) < 1e-6)
})

test('a file that leads out of itself, needs more than is supported or lies about its size is refused', () => {
  const good = writeModel(cube(1, { map: 0 }))
  const cases = [
    [(j) => { j.images[0] = { uri: 'https://example.com/a.png' } }, /外部/],
    [(j) => { j.buffers[0].uri = '../secret.bin' }, /外部/],
    [(j) => { j.extensionsRequired = ['KHR_draco_mesh_compression'] }, /KHR_draco_mesh_compression/],
    [(j) => { j.accessors[0].count = 9999 }, /超出檔案範圍/],
    [(j) => { j.accessors[0].count = 1e9 }, /太複雜/],
    [(j) => { j.bufferViews[0].byteLength = 1e9 }, /超出檔案範圍/],
    [(j) => { j.bufferViews[0].byteOffset = -4 }, /超出檔案範圍/],
    [(j) => { j.accessors[1].count = 3 }, /不一致/],
    [(j) => { j.meshes[0].primitives[0].mode = 1 }, /三角形/],
    [(j) => { j.nodes = [{ children: [0] }] }, /節點/],
    [(j) => { j.nodes[0].skin = 0 }, /骨架/],
    [(j) => { j.nodes[0].mesh = 7 }, /不存在/],
    [(j) => { j.nodes = []; j.scenes = [{}] }, /沒有模型/],
    [(j) => { j.nodes[0].translation = [0, 'x', 0] }, /數字/],
  ]
  for (const [edit, message] of cases) assert.throws(() => readModel(edited(good, edit)), { code: 'BAD_MODEL', message })
  assert.throws(() => readModel(new Uint8Array(PNG)), { code: 'BAD_MODEL' })
  assert.throws(() => readModel(good.subarray(0, good.length - 40)), /不完整/)
  const place = (at) => measureModel(readModel(edited(good, (j) => { j.nodes[0].translation = at })))
  assert.throws(() => place([0, 1, 0]), /y = 0/)
  assert.throws(() => place([3, 0, 0]), /中心/)
  assert.throws(() => measureModel(readModel(writeModel(cube(100)))), /公尺/)
})

test('what the workshop\'s tool makes passes the check, stands on the ground and faces outwards', async () => {
  const dir = await makeTmpDir('vf-kit-')
  await fs.writeFile(path.join(dir, 'glb.mjs'), MAKER_KIT)
  // The guide's own example has to run as it is written there.
  const example = /```js\n([^]*?)```/.exec(makerGuide())[1]
  await fs.writeFile(path.join(dir, 'wooden-stool.mjs'), example)
  const run = (file) => execFileSync(process.execPath, [path.join(dir, file)], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } })
  assert.match(run('wooden-stool.mjs'), /wooden-stool\.glb：0\.34 × 0\.4[56] × 0\.34 公尺/)
  const stool = readModel(new Uint8Array(await fs.readFile(path.join(dir, 'out', 'wooden-stool.glb'))))
  assert.equal(stool.images.length, 2)
  assert.equal(stool.materials.length, 1)

  await fs.writeFile(path.join(dir, 'shapes.mjs'), `
    import { Model, box, cylinder, ball, lathe, tube, extrude, sheet, put, bend, join } from ${JSON.stringify(pathToFileURL(path.join(dir, 'glb.mjs')).href)}
    const shapes = {
      box: box(1, 2, 3), round: box(1, 2, 3, 0.1), cylinder: cylinder(0.5, 0.4, 1), soft: cylinder(0.5, 0.5, 1, 32, 0.05), ball: ball(1, 2, 1),
      vase: lathe([[0, 0], [0.3, 0], [0.4, 0.5], [0.2, 1], [0.18, 1], [0.36, 0.5], [0, 0.05]]), tube: tube([[0, 0, 0], [0, 1, 0], [1, 1, 0]], 0.1), hoop: tube([[1, 0, 0], [0, 0, 1], [-1, 0, 0], [0, 0, -1]], 0.1, { closed: true }),
      plate: extrude([[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]], 0.5), turned: extrude([[0, 0], [0, 1], [1, 0]], 0.5), cloth: sheet((u, v) => [u, 0.1 * Math.sin(u * 6), -v], 12, 12, 0.02),
      mirrored: put(box(1, 1, 1, 0.1), { scale: [-1, 1, 1], turn: [10, 20, 30] }), bent: bend(box(1, 1, 1, 0.1, 3, 6), ([x, y, z]) => [x * (1 + 0.2 * y), y, z]), two: join(box(1, 1, 1), put(box(1, 1, 1), { at: [2, 0, 0] })),
    }
    for (const [name, shape] of Object.entries(shapes)) new Model().add(shape, { color: '#808080' }).save(name)`)
  run('shapes.mjs')
  const volumes = { box: 6, round: 5.9, cylinder: 0.63, soft: 0.77, ball: 1.02, vase: null, tube: null, hoop: null, plate: 1.5, turned: 0.25, cloth: null, mirrored: 0.98, bent: null, two: 2 }
  for (const [name, expected] of Object.entries(volumes)) {
    const model = readModel(new Uint8Array(await fs.readFile(path.join(dir, 'out', `${name}.glb`)))), got = volume(model)
    measureModel(model)
    assert.ok(got > 0.001 && (expected === null || Math.abs(got - expected) < 0.05), `${name}: ${got}`)
  }
})

test('every built-in thing listed is in its theme, and a theme that names one gets its parts and materials', () => {
  for (const [theme, labels] of Object.entries(ASSET_LABELS)) for (const key of Object.keys(labels)) assert.ok(BUILTIN[theme].objects[key]?.parts?.length, `${theme}.${key}`)
  assert.equal(new Set(BUILTIN_ASSETS.map((a) => a.name)).size, BUILTIN_ASSETS.length)
  const theme = miniTheme()
  theme.objects.barrel = { asset: 'farm.crate', solid: 2 }
  theme.objects.mine = { asset: 'sofa-01' }
  assert.deepEqual(checkTheme(theme).problems, [])
  assert.deepEqual(assetsOf(theme), ['farm.crate', 'sofa-01'])
  const whole = withBuiltinAssets(theme)
  assert.equal(whole.objects.barrel.solid, 2)
  assert.equal(whole.objects.barrel.parts.length, BUILTIN.farm.objects.crate.parts.length)
  for (const part of whole.objects.barrel.parts) assert.ok(part.material === 'accent' || whole.materials[part.material], part.material)
  assert.deepEqual(whole.objects.mine, { asset: 'sofa-01' })
  assert.equal(theme.objects.barrel.parts, undefined, 'the theme itself is left as it was')

  for (const asset of ['../x', 'https://example.com/a.glb', 'a/b', 'Sofa', '', 5, 'farm.crate.x']) {
    const bad = miniTheme()
    bad.objects.crate = { asset }
    assert.deepEqual(checkTheme(bad).problems.map((p) => p.path), ['objects.crate.asset'], String(asset))
  }
  for (const object of [{}, { parts: miniTheme().objects.crate.parts, asset: 'sofa-01' }]) {
    const bad = miniTheme()
    bad.objects.crate = object
    assert.deepEqual(checkTheme(bad).problems.map((p) => p.path), ['objects.crate'])
  }
})

// ---- the library, through its handlers ----

async function setup(t) {
  const storeDir = await makeTmpDir('vf-assets-'), home = await makeTmpDir('vf-assets-home-')
  setPlatform(createNodePlatform({ userDataDir: storeDir }))
  getStore().set('settings', { workstationPath: path.join(home, 'ws') })
  const alive = new Set()
  const boot = () => {
    const sessions = {
      kind: 'pty', starts: [],
      async start(key, opts) { this.starts.push({ key, ...opts }); alive.add(key); return { pid: 1, scrollback: null } },
      write() {}, resize() {}, async kill(key) { alive.delete(key) }, async isAlive(key) { return alive.has(key) }, scrollback: () => '', async list() { return [...alive] }, shutdown() {},
    }
    const core = createCore({ sessions, bus: new EventBus(), version: '9.9.9', homeDir: home, prStatus: async () => null, resumeSettleMs: 0 })
    t.after(() => core.shutdown())
    return { core, sessions, call: async (name, ...args) => core.handlers[`habitat:${name}`](...args) }
  }
  return { storeDir, boot, ...boot() }
}
async function until(check, what) {
  for (let i = 0; i < 100; i += 1) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(`never happened: ${what}`)
}
const input = (name, size = 1, more = {}) => ({ name, label: '方塊', source: 'https://example.com', author: '', license: 'CC0', dataBase64: Buffer.from(writeModel(cube(size))).toString('base64'), ...more })

test('a model is added, pictured, replaced and deleted; the themes that use it follow', async (t) => {
  const { call, storeDir, boot, core } = await setup(t)
  assert.deepEqual((await call('state')).assets, [])
  await call('asset:add', input('cube-01'))
  const [asset] = (await call('state')).assets
  assert.deepEqual([asset.name, asset.label, asset.license, asset.by, asset.size, asset.triangles, asset.picture, asset.usedBy], ['cube-01', '方塊', 'CC0', 'import', [1, 1, 1], 12, false, []])
  assert.equal(assetFile('cube-01', 'model.glb').contentType, 'model/gltf-binary')

  const { id } = await call('theme:create', { name: '海邊', brief: '沙灘', base: 'farm', agentCli: 'claude' })
  const file = path.join(themeDir(id), 'theme.json'), theme = JSON.parse(await fs.readFile(file, 'utf8'))
  assert.match(await fs.readFile(path.join(themeDir(id), 'ASSETS.md'), 'utf8'), /`cube-01` \| 方塊 \| 1 × 1 × 1[^]*`washitsu\.kotatsu`：暖桌/)
  theme.objects.mine = { asset: 'cube-01' }
  theme.objects.chair = { asset: 'office.woodChair' }
  theme.placements.push({ object: 'mine' }, { object: 'chair' })
  await fs.writeFile(file, JSON.stringify(theme))
  const entry = async (c = call) => (await c('state')).themes.find((x) => x.id === id)
  await until(async () => (await call('state')).assets[0].usedBy.length, 'the theme uses it')
  const drawn = await call('theme:read', id)
  assert.deepEqual(drawn.models, { 'cube-01': asset.version })
  assert.ok(drawn.theme.objects.chair.parts.length > 0)
  assert.deepEqual((await entry()).missing, [])

  await call('asset:picture', { name: 'cube-01', version: asset.version, dataBase64: PNG.toString('base64') })
  assert.equal((await call('state')).assets[0].picture, true)
  await assert.rejects(call('asset:picture', { name: 'cube-01', version: asset.version, dataBase64: Buffer.from('<svg/>').toString('base64') }), { code: 'INVALID_REQUEST' })

  await assert.rejects(call('asset:add', input('cube-01', 2)), { code: 'NAME_TAKEN' })
  await call('asset:add', input('cube-01', 2, { replace: true }))
  const after = await call('theme:read', id)
  assert.ok(after.revision > drawn.revision, 'it is drawn again')
  assert.notEqual(after.models['cube-01'], asset.version)
  assert.equal((await call('state')).assets[0].picture, false)

  // Over a restart, from the folder alone.
  core.shutdown()
  const next = boot()
  assert.deepEqual((await next.call('state')).assets.map((a) => [a.name, a.size[0], a.usedBy]), [['cube-01', 2, ['海邊']]])
  await next.call('asset:delete', 'cube-01')
  assert.deepEqual([(await next.call('state')).assets, (await entry(next.call)).missing], [[], ['cube-01']])
  assert.deepEqual((await next.call('theme:read', id)).models, {})
  assert.match(await fs.readFile(path.join(themeDir(id), 'PROBLEMS.md'), 'utf8'), /`cube-01`/)
  assert.deepEqual(readdirSync(path.join(storeDir, 'habitat', 'assets')), [])
})

test('a name or file that cannot be used leaves nothing behind', async (t) => {
  const { call, storeDir } = await setup(t)
  for (const name of ['../out', '', 'A', '.', 'a/b', 'a.b', null]) await assert.rejects(call('asset:add', input(name)), { code: 'INVALID_REQUEST' })
  await assert.rejects(call('asset:add', input('x', 100)), { code: 'BAD_MODEL' })
  await assert.rejects(call('asset:add', input('x', 1, { dataBase64: 'AAAA' })), { code: 'BAD_MODEL' })
  for (const name of ['../x', 'farm.barrel', null]) await assert.rejects(call('asset:delete', name), { code: 'UNKNOWN_ASSET' })
  assert.equal(existsSync(path.join(storeDir, 'habitat', 'assets')), false)
  for (const [name, file] of [['..', 'model.glb'], ['x', '../../habitat-state.json'], ['x', 'asset.json'], ['%2e%2e', 'model.glb']]) assert.equal(assetFile(name, file), null)
})

test('the maker is one agent: what it leaves in out/ comes into the library or is told what is wrong', async (t) => {
  const { call, storeDir, sessions, boot, core } = await setup(t)
  const shop = path.join(storeDir, 'habitat', 'workshop')
  assert.equal((await call('state')).maker, null)
  await call('maker:tell', { text: '一張木椅', agentCli: 'claude', effort: 'high' })
  const [start] = sessions.starts
  assert.deepEqual([start.key, start.cwd], ['habitat_m_maker', shop])
  assert.match(start.command, /一張木椅/)
  for (const file of ['GUIDE.md', 'glb.mjs', 'BRIEF.md']) assert.ok(existsSync(path.join(shop, file)), file)
  assert.equal((await call('state')).maker.status, 'working')
  await call('asset:add', input('mine'))

  await fs.writeFile(path.join(shop, 'out', 'chair.json'), JSON.stringify({ label: '木椅', license: '自製' }))
  await fs.writeFile(path.join(shop, 'out', 'chair.glb'), writeModel(cube(1)))
  await fs.writeFile(path.join(shop, 'out', 'broken.glb'), 'no')
  await fs.writeFile(path.join(shop, 'out', 'mine.glb'), writeModel(cube(3)))
  const state = await until(async () => { const s = await call('state'); return s.maker.problems.length === 2 && s.assets.length === 2 && s }, 'the files are looked at')
  assert.deepEqual(state.maker.problems.map((p) => p.file), ['broken.glb', 'mine.glb'])
  const chair = state.assets.find((a) => a.name === 'chair')
  assert.deepEqual([chair.label, chair.license, chair.by], ['木椅', '自製', 'agent'])
  assert.equal(state.assets.find((a) => a.name === 'mine').size[0], 1, 'what the person brought is not written over')
  assert.match(await fs.readFile(path.join(shop, 'PROBLEMS.md'), 'utf8'), /`broken\.glb`/)

  core.shutdown()
  const next = boot()
  const again = await until(async () => { const s = await next.call('state'); return s.maker?.problems.length === 2 && s }, 'the files are looked at again')
  assert.equal(again.assets.find((a) => a.name === 'chair').addedAt, chair.addedAt, 'an unchanged one is left')
  await next.call('asset:delete', 'chair')
  assert.equal(existsSync(path.join(shop, 'out', 'chair.glb')), false)
  await next.call('maker:stop')
  assert.equal((await next.call('state')).maker.status, 'asleep')
  assert.deepEqual((await next.call('state')).assets.map((a) => a.name), ['mine'])
})

test('light the page worked out is kept with its theme, over a restart, until the theme goes', async (t) => {
  const { call, storeDir, boot, core } = await setup(t)
  const packed = (fingerprint, rough, more = {}) => zlib.gzipSync(packBake({ fingerprint, rough, grid: { from: [0, 0, 0], cell: 0.5, count: [2, 1, 1] }, colour: new Uint32Array(2), lean: new Uint8Array(8), ...more })).toString('base64')
  const { id } = await call('theme:create', { name: '海邊', brief: '沙灘', base: 'farm', agentCli: 'claude' })
  const lightOf = async (c = call) => (await c('state')).themes.find((x) => x.id === id)?.light
  const save = (dataBase64, themeId = id) => call('light:save', { themeId, dataBase64 })
  assert.equal(await lightOf(), null)
  assert.equal(assetFile(id, 'light.bin'), null)

  await save(packed('0123456789abcd', true))
  const rough = await lightOf()
  assert.deepEqual([rough.fingerprint, rough.rough], ['0123456789abcd', true])
  await save(packed('0123456789abcd', false))
  const fine = await lightOf()
  assert.equal(fine.rough, false)
  assert.notEqual(fine.version, rough.version)
  await save(packed('0123456789abcd', true))
  assert.deepEqual(await lightOf(), fine, 'a slower window does not undo it')
  const { file } = assetFile(id, 'light.bin')
  assert.equal(readFileSync(file).toString('base64'), packed('0123456789abcd', false))

  const bad = Buffer.from('not light').toString('base64'), short = zlib.gzipSync(zlib.gunzipSync(Buffer.from(packed('0123456789abcd', false), 'base64')).subarray(0, -1)).toString('base64')
  const bomb = zlib.gzipSync(Buffer.alloc(20_000_000)).toString('base64')
  for (const data of [bad, short, bomb, packed('../../../../xx', false), 7]) await assert.rejects(save(data), { code: 'INVALID_REQUEST' })
  await assert.rejects(save('A'.repeat(12_000_000)), { code: 'TOO_LARGE' })
  await assert.rejects(save(packed('0123456789abcd', false), 'farm'), { code: 'BUILTIN_THEME' })
  await assert.rejects(save(packed('0123456789abcd', false), '../farm'), { code: 'UNKNOWN_THEME' })
  assert.deepEqual(await lightOf(), fine)
  for (const name of ['..', '../themes', 'x']) assert.equal(assetFile(name, 'light.bin'), null)

  core.shutdown()
  const next = boot()
  assert.deepEqual(await lightOf(next.call), fine)
  await next.call('theme:delete', id)
  assert.deepEqual(readdirSync(path.join(storeDir, 'habitat', 'light')), [])
})
