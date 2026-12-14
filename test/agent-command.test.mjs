import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { runAgentCommand } from '../packages/cli/src/agent-command.ts'
import { getStoreAtPath } from '../packages/core/src/store.ts'
import { commitVersion, readProfile, writeInstructions } from '../packages/core/src/agent-members.ts'
import { makeStore } from './support/store.mjs'

async function run(args, io) {
  const out = []
  const write = process.stdout.write
  process.stdout.write = (chunk) => { out.push(String(chunk)); return true }
  try {
    const code = await runAgentCommand([...args, '--json'], io)
    return { code, json: JSON.parse(out.join('')) }
  } finally {
    process.stdout.write = write
  }
}

test('AC-11: agent export and import carry a member between stores', async (t) => {
  const a = await makeStore('vf-agent-cli-a-')
  const b = await makeStore('vf-agent-cli-b-')
  t.after(a.cleanup)
  t.after(b.cleanup)
  getStoreAtPath(a.storeDir).set('agents', [{ id: 'agent_one', name: '阿明', createdAt: 1 }])
  writeInstructions(a.storeDir, 'agent_one', '只做前端')
  commitVersion(a.storeDir, 'agent_one', { experience: '- A', skills: {}, source: { kind: 'user' }, summary: 'A' })

  const file = path.join(a.storeDir, 'pack.json')
  const exported = await run(['export', '阿明', '--out', file, '--store-path', a.storeDir])
  assert.equal(exported.code, 0)
  assert.ok(fs.existsSync(file))
  assert.equal((await run(['export', 'nobody', '--store-path', a.storeDir])).json.error.code, 'UNKNOWN_AGENT')

  const refused = await run(['import', file, '--store-path', b.storeDir])
  assert.equal(refused.json.error.code, 'CONFIRM_REQUIRED')
  const imported = await run(['import', file, '--yes', '--store-path', b.storeDir])
  assert.equal(imported.code, 0)
  const [member] = imported.json.imported
  assert.equal(member.name, '阿明')
  assert.equal(readProfile(b.storeDir, member.id).instructions, '只做前端')
  assert.equal(readProfile(b.storeDir, member.id).experience, '- A')
  const again = await run(['import', file, '--yes', '--store-path', b.storeDir])
  assert.equal(again.json.imported[0].name, '阿明 (2)')
  assert.deepEqual((await run(['list', '--store-path', b.storeDir])).json.members.map((m) => m.name), ['阿明', '阿明 (2)'])
})

test('without --yes a person is asked, and a no imports nothing', async (t) => {
  const a = await makeStore('vf-agent-cli-c-')
  t.after(a.cleanup)
  getStoreAtPath(a.storeDir).set('agents', [{ id: 'agent_one', name: 'X', createdAt: 1 }])
  const file = path.join(a.storeDir, 'pack.json')
  await run(['export', '--all', '--out', file, '--store-path', a.storeDir])
  const asked = []
  const error = console.error
  console.error = () => {}
  const out = []
  const write = process.stdout.write
  process.stdout.write = (chunk) => { out.push(String(chunk)); return true }
  try {
    const code = await runAgentCommand(['import', file, '--store-path', a.storeDir], { confirm: async (q) => { asked.push(q); return false } })
    assert.equal(code, 0)
  } finally {
    process.stdout.write = write
    console.error = error
  }
  assert.equal(asked.length, 1)
  assert.match(out.join(''), /沒有匯入/)
  assert.equal(getStoreAtPath(a.storeDir).get('agents').length, 1)
})
