import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { runSkinCommand } from '../packages/cli/src/skin-command.ts'
import { getStoreAtPath } from '../packages/core/src/store.ts'
import { makeStore } from './support/store.mjs'

async function run(args) {
  const out = []
  const write = process.stdout.write
  process.stdout.write = (chunk) => { out.push(String(chunk)); return true }
  try {
    const code = await runSkinCommand([...args, '--json'])
    return { code, json: JSON.parse(out.join('')) }
  } finally {
    process.stdout.write = write
  }
}

test('AC-8: init → validate → apply, then reset', async (t) => {
  const { storeDir, cleanup } = await makeStore('vf-skin-cli-')
  t.after(cleanup)
  const s = ['--store-path', storeDir]
  const init = await run(['init', 'sheep', ...s])
  assert.equal(init.code, 0)
  assert.ok(fs.existsSync(path.join(init.json.dir, 'skin.json')))
  assert.equal((await run(['validate', 'sheep', ...s])).json.valid, true)
  assert.equal((await run(['apply', 'sheep', ...s])).code, 0)
  assert.equal(getStoreAtPath(storeDir).get('settings').agentCrew.skin, 'sheep')
  // The page closes a skin card's notice when this moves.
  const appliedAt = getStoreAtPath(storeDir).get('settings').agentCrew.skinAppliedAt
  assert.equal(typeof appliedAt, 'number')
  const list = await run(['list', ...s])
  assert.equal(list.json.active, 'sheep')
  await run(['reset', ...s])
  assert.equal(getStoreAtPath(storeDir).get('settings').agentCrew.skin, undefined)
  assert.match((await run(['schema'])).json.schema, /schemaVersion/)
})

test('AC-9: apply refuses an invalid skin and keeps the current one', async (t) => {
  const { storeDir, cleanup } = await makeStore('vf-skin-cli-')
  t.after(cleanup)
  const s = ['--store-path', storeDir]
  await run(['init', 'cat', ...s])
  await run(['apply', 'cat', ...s])
  await run(['init', 'bad', ...s])
  const file = path.join(storeDir, 'skins', 'bad', 'skin.json')
  const skin = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...skin, script: 'alert(1)', scene: { background: 'http://x/y.png' } }))
  const v = await run(['validate', 'bad', ...s])
  assert.equal(v.code, 1)
  assert.deepEqual(v.json.errors.map((e) => e.path).sort(), ['scene.background', 'script'])
  const apply = await run(['apply', 'bad', ...s])
  assert.equal(apply.code, 1)
  assert.equal(apply.json.error.code, 'INVALID_SKIN')
  assert.equal(getStoreAtPath(storeDir).get('settings').agentCrew.skin, 'cat')
})
