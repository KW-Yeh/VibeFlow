import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { getSettings, getStore, resolveAppearanceSettings, DEFAULT_BACKGROUND_VISIBILITY } from '../packages/core/src/store.ts'
import { backgroundFile, removeBackground, writeBackground, MAX_BACKGROUND_BYTES } from '../packages/core/src/appearance.ts'
import { createCore } from '../packages/core/src/service.ts'
import { EventBus } from '../packages/core/src/events.ts'
import { removeSync } from './support/tmp.mjs'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP')])
const b64 = (buf) => buf.toString('base64')

const storeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-appearance-'))
setPlatform(createNodePlatform({ userDataDir: storeDir }))
getStore().set('settings', { autoMode: true, workstationPath: storeDir })
test.after(() => removeSync(storeDir))

function fakeSessions() {
  return { kind: 'pty', start: async () => ({}), write() {}, resize() {}, kill() {}, has: () => false, list: () => [], onData: () => () => {}, onExit: () => () => {}, shutdown() {} }
}

test('resolveAppearanceSettings fills defaults and drops junk', () => {
  assert.deepEqual(resolveAppearanceSettings({}), { background: null, visibility: DEFAULT_BACKGROUND_VISIBILITY })
  assert.equal(resolveAppearanceSettings({ appearance: { visibility: 140 } }).visibility, 100)
  assert.equal(resolveAppearanceSettings({ appearance: { visibility: -3 } }).visibility, 0)
  assert.equal(resolveAppearanceSettings({ appearance: { visibility: 'x' } }).visibility, DEFAULT_BACKGROUND_VISIBILITY)
  assert.equal(resolveAppearanceSettings({ appearance: { background: { ext: 'gif', version: 1 } } }).background, null)
  assert.deepEqual(resolveAppearanceSettings({ appearance: { background: { ext: 'webp', version: 7 } } }).background, { ext: 'webp', version: 7 })
})

test('writeBackground checks the bytes, replaces the old file and removeBackground clears it', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-bg-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  assert.equal(writeBackground(dir, { mime: 'image/png', dataBase64: b64(PNG) }), 'png')
  assert.ok(existsSync(path.join(dir, 'appearance', 'background.png')))
  assert.equal(writeBackground(dir, { mime: 'image/webp', dataBase64: b64(WEBP) }), 'webp')
  assert.ok(!existsSync(path.join(dir, 'appearance', 'background.png')), 'old extension removed')
  assert.equal(writeBackground(dir, { mime: 'image/jpeg', dataBase64: b64(JPG) }), 'jpg')

  assert.throws(() => writeBackground(dir, { mime: 'image/gif', dataBase64: b64(PNG) }), { code: 'UNSUPPORTED_IMAGE' })
  assert.throws(() => writeBackground(dir, { mime: 'image/png', dataBase64: b64(Buffer.from('<svg/>')) }), { code: 'UNSUPPORTED_IMAGE' })
  assert.throws(() => writeBackground(dir, { mime: 'image/png', dataBase64: b64(JPG) }), { code: 'UNSUPPORTED_IMAGE' }, 'mime must match the bytes')
  const big = Buffer.concat([PNG, Buffer.alloc(MAX_BACKGROUND_BYTES)])
  assert.throws(() => writeBackground(dir, { mime: 'image/png', dataBase64: b64(big) }), { code: 'IMAGE_TOO_LARGE' })

  assert.equal(backgroundFile(dir, { autoMode: true, appearance: { background: { ext: 'jpg', version: 1 } } })?.contentType, 'image/jpeg')
  assert.equal(backgroundFile(dir, { autoMode: true, appearance: { background: { ext: 'png', version: 1 } } }), null, 'missing file')
  removeBackground(dir)
  assert.ok(!existsSync(path.join(dir, 'appearance', 'background.jpg')))
})

test('appearance handlers write the image and settings; setSettings cannot', async (t) => {
  const core = createCore({ sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9' })
  t.after(() => core.shutdown())
  const h = core.handlers

  const state = await h['appearance:setBackground']({ mime: 'image/png', dataBase64: b64(PNG) })
  assert.equal(state.settings.appearance.background.ext, 'png')
  assert.ok(existsSync(path.join(storeDir, 'appearance', 'background.png')))

  await h['appearance:setVisibility'](60)
  assert.equal(resolveAppearanceSettings(getSettings()).visibility, 60)
  assert.equal(resolveAppearanceSettings(getSettings()).background?.ext, 'png', 'visibility keeps the image')
  await assert.rejects(async () => h['appearance:setVisibility'](101))
  await assert.rejects(async () => h['appearance:setBackground']({ mime: 'image/png' }))

  await h['vibeflow:setSettings']({ appearance: { background: { ext: 'jpg', version: 1 } } })
  assert.equal(resolveAppearanceSettings(getSettings()).background?.ext, 'png', 'setSettings ignores appearance')

  await h['appearance:clearBackground']()
  assert.equal(resolveAppearanceSettings(getSettings()).background, null)
  assert.equal(resolveAppearanceSettings(getSettings()).visibility, 60, 'clearing keeps visibility')
  assert.ok(!existsSync(path.join(storeDir, 'appearance', 'background.png')))
})
