import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  MAX_ASSET_BYTES,
  assetProblem,
  clearSkinSlot,
  contrastRatio,
  forkSkin,
  initSkin,
  listSkins,
  loadActiveSkin,
  removeSkinAvatar,
  renameSkin,
  skinSlots,
  sniffImage,
  uploadSkinAsset,
  validateSkinDir,
} from '../packages/core/src/skins.ts'

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082', 'hex')
const GIF = Buffer.from('474946383961010001000000002c00000000010001000002024401003b', 'hex')
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])
const SVG = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

function storeDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-skins-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }))
  return dir
}

function writeSkin(dir, name, skin, files = {}) {
  const root = path.join(dir, 'skins', name)
  fs.mkdirSync(path.join(root, 'img'), { recursive: true })
  for (const [f, bytes] of Object.entries(files)) fs.writeFileSync(path.join(root, f), bytes)
  fs.writeFileSync(path.join(root, 'skin.json'), JSON.stringify(skin))
  return root
}

const minimal = (extra = {}) => ({ schemaVersion: 1, avatars: [{ id: 'a', label: 'A', sprites: { idle: 'img/a.png' } }], ...extra })

test('images are recognised by content, never by name alone', () => {
  assert.equal(sniffImage(PNG), 'png')
  assert.equal(sniffImage(GIF), 'gif')
  assert.equal(sniffImage(WEBP), 'webp')
  assert.equal(sniffImage(SVG), 'svg')
  assert.equal(sniffImage(Buffer.from('hello')), null)
  assert.equal(assetProblem('a.png', PNG), null)
  assert.match(assetProblem('fake.png', Buffer.from('not an image')), /不是圖片/)
  assert.match(assetProblem('a.png', GIF), /GIF/)
  assert.match(assetProblem('a.jpg', PNG), /只接受/)
  assert.match(assetProblem('big.png', Buffer.concat([PNG, Buffer.alloc(MAX_ASSET_BYTES)])), /512 KB/)
})

test('the skeleton from init validates and loads', (t) => {
  const dir = storeDir(t)
  const root = initSkin(dir, 'sheep')
  assert.ok(fs.existsSync(path.join(root, 'GUIDE.md')))
  const v = validateSkinDir(root)
  assert.deepEqual(v.errors, [])
  const active = loadActiveSkin(dir, 'sheep')
  assert.equal(active.error, undefined)
  assert.equal(active.skin.name, 'sheep')
  assert.match(active.skin.avatars[0].sprites.idle, /^data:image\/svg\+xml;base64,/)
  // The image editor gets pictures, never paths into the store.
  const slots = skinSlots(dir, 'sheep')
  assert.ok(Object.values(slots.avatars[0].sprites).every((src) => src.startsWith('data:image/')))
  assert.throws(() => initSkin(dir, 'sheep'), /已經存在/)
  assert.throws(() => initSkin(dir, 'Bad Name'), /a-z/)
})

test('AC-9: unknown fields, URLs, escapes, oversize and fake images fail with a path', (t) => {
  const dir = storeDir(t)
  const cases = [
    [minimal({ html: '<b>x</b>' }), /html/],
    [minimal({ scene: { background: 'https://example.com/a.png' } }), /scene\.background/],
    [minimal({ scene: { background: '../outside.png' } }), /資料夾之外/],
    [minimal({ scene: { background: 'C:/Windows/a.png' } }), /scene\.background/],
    [minimal({ palette: { accent: 'red' } }), /palette\.accent/],
    [minimal({ states: { idle: { label: 'x'.repeat(13) } } }), /states\.idle\.label/],
    [minimal({ avatars: [] }), /avatars/],
    [minimal({ dashboard: [{ widget: 'iframe' }] }), /dashboard\[0\]\.widget/],
    [minimal({ avatars: [{ id: 'a', label: 'A', sprites: { idle: 'img/a.png' }, animation: { idle: 'spin' } }] }), /animation/],
  ]
  cases.forEach(([skin, pattern], i) => {
    const root = writeSkin(dir, `c${i}`, skin, { 'img/a.png': PNG })
    const v = validateSkinDir(root)
    assert.equal(v.ok, false, `case ${i}`)
    assert.match(v.errors.map((e) => `${e.path} ${e.message}`).join('\n'), pattern, `case ${i}`)
  })
  const fake = writeSkin(dir, 'fake', minimal(), { 'img/a.png': Buffer.from('nope') })
  assert.match(validateSkinDir(fake).errors[0].message, /不是圖片/)
  const big = writeSkin(dir, 'big', minimal(), { 'img/a.png': Buffer.concat([PNG, Buffer.alloc(MAX_ASSET_BYTES)]) })
  assert.match(validateSkinDir(big).errors[0].message, /512 KB/)
})

test('AC-9: a symlink out of the skin folder is refused', (t) => {
  const dir = storeDir(t)
  const outside = path.join(dir, 'secret.png')
  fs.writeFileSync(outside, PNG)
  const root = writeSkin(dir, 'link', minimal())
  try {
    fs.symlinkSync(outside, path.join(root, 'img', 'a.png'))
  } catch {
    t.skip('symlinks need privileges here')
    return
  }
  assert.match(validateSkinDir(root).errors[0].message, /連結/)
})

test('a script inside an SVG is still only an <img> data URL', (t) => {
  const dir = storeDir(t)
  writeSkin(dir, 'svg', minimal({ avatars: [{ id: 'a', label: 'A', sprites: { idle: 'img/a.svg' } }] }), { 'img/a.svg': SVG })
  const active = loadActiveSkin(dir, 'svg')
  assert.equal(active.error, undefined)
  assert.match(active.skin.avatars[0].sprites.idle, /^data:image\/svg\+xml;base64,/)
})

test('low-contrast colours only warn and fall back', (t) => {
  const dir = storeDir(t)
  const root = writeSkin(dir, 'dim', minimal({ palette: { accent: '#202020', working: '#f2c14e' } }), { 'img/a.png': PNG })
  const v = validateSkinDir(root)
  assert.equal(v.ok, true)
  assert.equal(v.warnings[0].path, 'palette.accent')
  const active = loadActiveSkin(dir, 'dim')
  assert.equal(active.skin.palette.accent, undefined)
  assert.equal(active.skin.palette.working, '#f2c14e')
  assert.ok(contrastRatio('#ffffff', '#000000') > 20)
})

test('AC-9: a broken applied skin loads as the default with the reason', (t) => {
  const dir = storeDir(t)
  const root = initSkin(dir, 'cat')
  fs.writeFileSync(path.join(root, 'skin.json'), '{ broken')
  const active = loadActiveSkin(dir, 'cat')
  assert.equal(active.skin.name, null)
  assert.match(active.error, /JSON/)
  assert.equal(listSkins(dir)[0].ok, false)
})

test('AC-13: uploads go into a slot, bad files change nothing', (t) => {
  const dir = storeDir(t)
  forkSkin(dir, null, 'my-skin')
  const before = fs.readFileSync(path.join(dir, 'skins', 'my-skin', 'skin.json'), 'utf8')
  assert.throws(() => uploadSkinAsset(dir, 'my-skin', { slot: 'avatar:robot:working', fileName: 'x.png', dataBase64: Buffer.from('nope').toString('base64') }), /不是圖片/)
  assert.equal(fs.readFileSync(path.join(dir, 'skins', 'my-skin', 'skin.json'), 'utf8'), before)
  uploadSkinAsset(dir, 'my-skin', { slot: 'avatar:robot:working', fileName: 'run.png', dataBase64: PNG.toString('base64') })
  const skin = JSON.parse(fs.readFileSync(path.join(dir, 'skins', 'my-skin', 'skin.json'), 'utf8'))
  assert.match(skin.avatars[0].sprites.working, /^img\/up-robot-working-[0-9a-f]{8}\.png$/)
  uploadSkinAsset(dir, 'my-skin', { slot: 'background', fileName: 'bg.gif', dataBase64: GIF.toString('base64') })
  const { avatarId } = uploadSkinAsset(dir, 'my-skin', { slot: 'avatar:new:idle', fileName: 'me.png', dataBase64: PNG.toString('base64'), label: '我' })
  assert.equal(avatarId, 'custom-2')
  assert.equal(loadActiveSkin(dir, 'my-skin').skin.avatars[1].sprites.working, loadActiveSkin(dir, 'my-skin').skin.avatars[1].sprites.idle, 'missing states fall back to idle')
  clearSkinSlot(dir, 'my-skin', 'avatar:robot:working')
  const cleared = JSON.parse(fs.readFileSync(path.join(dir, 'skins', 'my-skin', 'skin.json'), 'utf8'))
  assert.equal(cleared.avatars[0].sprites.working, undefined)
  assert.equal(fs.readdirSync(path.join(dir, 'skins', 'my-skin', 'img')).filter((f) => f.startsWith('up-robot-working')).length, 0, 'an unreferenced upload is removed')
  assert.throws(() => clearSkinSlot(dir, 'my-skin', 'avatar:robot:idle'), /閒置圖不能清除/)
  removeSkinAvatar(dir, 'my-skin', 'custom-2')
  assert.throws(() => removeSkinAvatar(dir, 'my-skin', 'robot'), /至少要保留/)
})

test('renaming moves the folder', (t) => {
  const dir = storeDir(t)
  initSkin(dir, 'a')
  renameSkin(dir, 'a', 'b')
  assert.deepEqual(listSkins(dir).map((s) => s.name), ['b'])
  assert.equal(validateSkinDir(path.join(dir, 'skins', 'b')).ok, true)
})

const CARD_HTML = '<div data-bind="name"></div><div data-bind="status"></div><img src="asset:img/frame.png">'

test('layout card: the built-in trading card unless the skin brings its own', (t) => {
  const dir = storeDir(t)
  writeSkin(dir, 'plain', minimal({ scene: { layout: 'card' } }), { 'img/a.png': PNG })
  const plain = loadActiveSkin(dir, 'plain')
  assert.equal(plain.error, undefined)
  assert.equal(plain.skin.scene.layout, 'card')
  assert.deepEqual([plain.skin.card.width, plain.skin.card.height], [300, 420])
  assert.match(plain.skin.card.html, /data-bind="hp"/)

  writeSkin(dir, 'own', minimal({ scene: { layout: 'card', html: 'scene.html' }, card: { html: 'card.html', width: 260, height: 360 } }), { 'img/a.png': PNG, 'img/frame.png': PNG, 'card.html': CARD_HTML, 'scene.html': '<h1 data-bind="title"></h1>' })
  const own = loadActiveSkin(dir, 'own').skin
  assert.match(own.card.html, /src="data:image\/png;base64,/)
  assert.doesNotMatch(own.card.html, /asset:/)
  assert.deepEqual([own.card.width, own.card.height], [260, 360])
  assert.match(own.scene.html, /data-bind="title"/)

  // Other layouts carry no card; a background template works with any of them.
  writeSkin(dir, 'grid', minimal({ scene: { html: 'scene.html' } }), { 'img/a.png': PNG, 'scene.html': '<div></div>' })
  const grid = loadActiveSkin(dir, 'grid').skin
  assert.equal(grid.card, undefined)
  assert.equal(grid.scene.html, '<div></div>')
})

test('a bad template makes the skin invalid and names the field', (t) => {
  const dir = storeDir(t)
  const cards = (extra, scene = { layout: 'card' }) => minimal({ scene, card: extra })
  const cases = [
    [cards({ html: 'card.html' }), { 'card.html': `${CARD_HTML}<script></script>` }, /card\.html.*script/],
    [cards({ html: '../card.html' }), {}, /card\.html/],
    [cards({ html: 'card.txt' }), { 'card.txt': CARD_HTML }, /\.html/],
    [cards({ html: 'card.html' }), { 'card.html': CARD_HTML }, /frame\.png：找不到/],
    [cards({ html: 'card.html' }), { 'card.html': `<div data-bind="name"></div><div data-bind="status"></div>${' '.repeat(65 * 1024)}` }, /64 KB/],
    [cards({ width: 100 }), {}, /card\.width/],
    [cards({ height: 1.5 }), {}, /card\.height/],
    [cards({}, { layout: 'grid' }), {}, /只在 scene\.layout 是 card/],
    [minimal({ scene: { html: 'nope.html' } }), {}, /scene\.html/],
  ]
  cases.forEach(([skin, files, pattern], i) => {
    const root = writeSkin(dir, `t${i}`, skin, { 'img/a.png': PNG, ...files })
    const v = validateSkinDir(root)
    assert.equal(v.ok, false, `case ${i}`)
    assert.match(v.errors.map((e) => `${e.path} ${e.message}`).join('\n'), pattern, `case ${i}`)
  })
})

test('an upload replaced on a slot stays while a template still names it', (t) => {
  const dir = storeDir(t)
  writeSkin(dir, 'keep', minimal(), { 'img/a.png': PNG })
  uploadSkinAsset(dir, 'keep', { slot: 'background', fileName: 'bg.png', dataBase64: PNG.toString('base64') })
  const root = path.join(dir, 'skins', 'keep')
  const skin = JSON.parse(fs.readFileSync(path.join(root, 'skin.json'), 'utf8'))
  const ref = skin.scene.background
  fs.writeFileSync(path.join(root, 'scene.html'), `<img src="asset:${ref}">`)
  fs.writeFileSync(path.join(root, 'skin.json'), JSON.stringify({ ...skin, scene: { ...skin.scene, html: 'scene.html' } }))
  clearSkinSlot(dir, 'keep', 'background')
  assert.ok(fs.existsSync(path.join(root, ref)))
  assert.equal(loadActiveSkin(dir, 'keep').error, undefined)
})

test('skin init writes the built-in card as card.html, unused until the skin names it', (t) => {
  const dir = storeDir(t)
  const root = initSkin(dir, 'start')
  assert.match(fs.readFileSync(path.join(root, 'card.html'), 'utf8'), /data-bind="status"/)
  const skin = JSON.parse(fs.readFileSync(path.join(root, 'skin.json'), 'utf8'))
  assert.equal(skin.scene.layout, 'grid')
  fs.writeFileSync(path.join(root, 'skin.json'), JSON.stringify({ ...skin, scene: { layout: 'card' }, card: { html: 'card.html' } }))
  assert.deepEqual(validateSkinDir(root).errors, [])
})
