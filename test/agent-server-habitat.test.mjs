import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { makeAgents, NOW, PROFILE } from './support/agents.mjs'
import { makeTmpDirSync } from './support/tmp.mjs'

/** A store as VibeFlow left it before the agents moved: two of them, a room, and what was said. */
function oldStore() {
  const storeDir = makeTmpDirSync('vf-old-')
  const write = (name, data) => {
    const file = path.join(storeDir, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data))
  }
  const agent = (id, more) => ({ ...PROFILE, id, characters: { farm: 'dog' }, createdAt: 1, updatedAt: 2, ...more })
  write('habitat-state.json', {
    version: 1, themes: [], activeTheme: 'farm', looks: {},
    agents: [agent('aaaa1111', { name: '阿柴', sessionId: 'old-session', startedAt: 3, model: 'opus' }), agent('bbbb2222', { name: '小二', agentCli: 'codex' }), agent('../evil', { name: '壞' })],
    rooms: [{ id: 'cccc3333', name: '架構討論', members: ['aaaa1111', 'gone0000'], createdAt: 5 }],
  })
  write('habitat/agents/aaaa1111/MEMORY.md', '# 記憶\n\n- 喜歡短句\n')
  write('habitat/agents/bbbb2222/MEMORY.md', '# 記憶\n')
  write('habitat/rooms/dm-aaaa1111.json', { messages: [{ seq: 7, at: 100, from: 'person', text: '早' }, { seq: 8, at: 200, from: 'agent', agentId: 'aaaa1111', name: '阿柴', text: '早安' }], next: 9, heard: { aaaa1111: 7 }, open: false })
  write('habitat/rooms/cccc3333.json', { messages: [{ seq: 1, at: 300, from: 'person', text: '還沒有人聽到' }], next: 2, heard: {}, open: true })
  write('habitat/shared/cccc3333/規格.txt', '先做離線版')
  write('habitat/shared/cccc3333/LOG.md', '舊的')
  return storeDir
}
const listing = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => !f.startsWith('agent-server')).sort()

test('the habitat\'s agents, memories, talks, rooms and files are taken over once, and its files stay', async () => {
  const storeDir = oldStore()
  const before = listing(storeDir)
  const ended = []
  const dir = path.join(storeDir, 'agent-server')
  const boot = () => makeAgents(async () => '在', { dir, deps: { habitat: { storeDir, endSession: async (key) => void ended.push(key) } } })
  const h = boot()
  const asked = h.server.start()
  assert.equal((await h.call('state')).agents.length, 2, 'a page that asks meanwhile waits for them')
  await asked
  assert.deepEqual(ended, ['habitat_a_aaaa1111', 'habitat_a_bbbb2222'])
  assert.deepEqual(h.state().rooms, [{ id: 'cccc3333', name: '架構討論', members: ['aaaa1111'], createdAt: 5 }])
  assert.deepEqual(h.server.store.events('dm-aaaa1111').map((e) => [e.at, e.from, e.text]), [[100, 'person', '早'], [200, 'agent', '早安']])
  assert.match(h.call('memory:read', 'aaaa1111'), /喜歡短句/)
  assert.deepEqual(h.call('files', 'cccc3333').files.map((f) => f.name), ['LOG.md', '規格.txt'])
  assert.match(Buffer.from(h.call('file:read', { threadId: 'cccc3333', name: 'LOG.md' }), 'base64').toString(), /還沒有人聽到/)
  await h.idle()
  assert.equal(h.turns.length, 0, 'an old message is not answered now')

  h.call('post', { threadId: 'dm-aaaa1111', text: '還記得嗎' })
  await h.idle()
  assert.equal(h.turns[0].options.sessionId, 'old-session')
  assert.equal(h.turns[0].options.cwd, path.join(storeDir, 'habitat', 'agents', 'aaaa1111'), 'Claude finds a conversation by its folder')
  assert.doesNotMatch(h.turns[0].prompt, /早安/)
  await h.server.stop()
  assert.deepEqual(listing(storeDir), before)

  const again = boot()
  await again.server.start()
  assert.equal(again.state().agents.length, 2)
  assert.equal(again.said('dm-aaaa1111').length, 4)
  await again.server.stop()
})

test('a move cut off anywhere begins again, and one that cannot be read leaves the server working', async () => {
  const storeDir = oldStore()
  const dir = path.join(storeDir, 'agent-server')
  const cut = makeAgents(async () => '在', { dir, deps: { habitat: { storeDir, endSession: async () => { throw new Error('cut off') } } } })
  await cut.server.start()
  assert.equal(cut.state().habitatMoved, undefined)
  cut.agent({ name: '新的' })
  await cut.server.stop()
  const next = makeAgents(async () => '在', { dir, deps: { habitat: { storeDir, endSession: async () => {} } } })
  await next.server.start()
  assert.deepEqual(next.state().agents.map((a) => a.name), ['新的', '阿柴', '小二'])
  assert.equal(next.state().habitatMoved, NOW)
  await next.server.stop()
})
