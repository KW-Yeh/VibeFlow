import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { existsSync, realpathSync } from 'node:fs'
import { createCore } from '../packages/core/src/service.ts'
import { EventBus } from '../packages/core/src/events.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { getStore } from '../packages/core/src/store.ts'
import { mutateHabitat, readHabitat, themeDir } from '../packages/core/src/habitat-store.ts'
import { claudeProjectDir } from '../packages/core/src/progress-tracker.ts'
import { makeTmpDir } from './support/tmp.mjs'

function fakeSessions(alive = new Set()) {
  const exits = new Map()
  return {
    kind: 'pty',
    starts: [],
    writes: [],
    exits,
    async start(key, opts) {
      if (this.refuse) throw new Error('no shell')
      this.starts.push({ key, ...opts })
      exits.set(key, opts.onExit)
      alive.add(key)
      return { pid: 1, scrollback: null }
    },
    write(key, data) { this.writes.push({ key, data }) },
    resize() {},
    async kill(key) { alive.delete(key) },
    async isAlive(key) { return alive.has(key) },
    scrollback: () => 'earlier output',
    async list() { return Array.from(alive) },
    shutdown() {},
  }
}

/** `on`: the stored switch; left out, the store never had one. */
async function setup(t, { on } = {}) {
  const storeDir = await makeTmpDir('vf-habitat-')
  const home = await makeTmpDir('vf-habitat-home-')
  setPlatform(createNodePlatform({ userDataDir: storeDir }))
  getStore().set('settings', { workstationPath: path.join(home, 'ws'), ...(on === undefined ? {} : { experimental: { agentHabitat: on } }) })
  const alive = new Set()
  const boot = () => {
    const sessions = fakeSessions(alive)
    const bus = new EventBus()
    const snapshots = []
    bus.on((channel, payload) => { if (channel === 'habitat:changed') snapshots.push(payload) })
    const core = createCore({ sessions, bus, version: '9.9.9', homeDir: home, prStatus: async () => null, resumeSettleMs: 0 })
    t.after(() => core.shutdown())
    const call = async (name, ...args) => core.handlers[`habitat:${name}`](...args)
    return { core, sessions, snapshots, call }
  }
  return { storeDir, home, boot, ...boot() }
}

const DRAFT = {
  name: '阿柴', color: '#D08030', personality: '愛開玩笑但很可靠', temperament: { energy: 90, warmth: 80, rigor: 10 },
  strengths: ['測試', '測試', '文件'], instructions: '每天整理一次待辦', characters: { farm: 'dog', gone1234: 'cat' }, agentCli: 'claude',
}

async function until(check, what) {
  for (let i = 0; i < 100; i += 1) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(`never happened: ${what}`)
}

/** What Claude would have written after a turn that ended with `reply`. */
async function converse(home, id, reply, at = Date.now() + 10, stop = 'end_turn') {
  const { sessionId } = readHabitat().agents.find((a) => a.id === id)
  const dir = claudeProjectDir(home, realpathSync(path.join(path.dirname(path.dirname(themeDir('x'))), 'agents', id)))
  await fs.mkdir(dir, { recursive: true })
  const said = { type: 'assistant', timestamp: new Date(at).toISOString(), sessionId, message: { role: 'assistant', id: `m${at}`, stop_reason: stop, content: [{ type: 'text', text: reply }, ...(stop === 'tool_use' ? [{ type: 'tool_use', id: 'u1', name: 'Bash', input: { command: 'ls' } }] : [])], usage: { input_tokens: 1, output_tokens: 1 } } }
  await fs.appendFile(path.join(dir, `${sessionId}.jsonl`), `${JSON.stringify(said)}\n`)
}

test('an agent is made, kept, and changed without losing its conversation', async (t) => {
  const { call, storeDir, snapshots, core } = await setup(t)
  const { id } = await call('agent:save', DRAFT)
  const [agent] = (await call('state')).agents
  assert.equal(agent.status, 'asleep')
  assert.deepEqual(agent.strengths, ['測試', '文件'])
  assert.deepEqual(agent.characters, { farm: 'dog' }, 'a theme that is gone is left out')
  assert.ok(existsSync(path.join(storeDir, 'habitat', 'agents', id, 'MEMORY.md')))
  await call('agent:start', id)
  const { sessionId, startedAt } = readHabitat().agents[0]
  await call('agent:save', { ...DRAFT, id, name: '小柴', sessionId: 'forged', startedAt: 1 })
  assert.deepEqual([readHabitat().agents[0].name, readHabitat().agents[0].sessionId, readHabitat().agents[0].startedAt], ['小柴', sessionId, startedAt])
  assert.equal(snapshots.at(-1).agents[0].name, '小柴')
  assert.equal(core.handlers['vibeflow:getState']().habitat, undefined, 'the board never learns of it')
})

test('waking gives it its character; waking again goes on with the same conversation', async (t) => {
  const { call, sessions, home, storeDir } = await setup(t)
  const project = await makeTmpDir('vf-habitat-project-')
  const { id } = await call('agent:save', { ...DRAFT, projectPath: project, model: 'opus', effort: 'high' })
  await call('agent:start', id)
  await call('agent:start', id)
  assert.equal(sessions.starts.length, 1, 'waking one that runs does nothing')
  const [first] = sessions.starts
  const { sessionId } = readHabitat().agents[0]
  assert.equal(first.key, `habitat_a_${id}`)
  assert.equal(first.cwd, path.join(storeDir, 'habitat', 'agents', id))
  for (const part of ['愛開玩笑但很可靠', '活力 90/100', '測試、文件', '每天整理一次待辦', 'MEMORY.md', '--model opus', '--effort high', `--session-id ${sessionId}`, `--add-dir '${project.replace(/\\/g, '/')}'`]) {
    assert.ok(first.command.includes(part), part)
  }
  assert.ok(!first.command.includes('VIBEFLOW_CLI'), 'it gets no way to write to the board')
  assert.equal((await call('state')).agents[0].status, 'working')

  await converse(home, id, '早安。\n要先看測試嗎？')
  const waiting = await until(async () => {
    const [a] = (await call('state')).agents
    return a.status === 'waiting' && a
  }, 'a question shows as waiting')
  assert.equal(waiting.line, '要先看測試嗎？')

  await call('agent:stop', id)
  assert.equal((await call('state')).agents[0].status, 'asleep')
  await call('agent:start', id)
  assert.ok(sessions.starts[1].command.includes(`claude --resume ${sessionId}`))
  assert.ok(!sessions.starts[1].command.includes('先讀 MEMORY.md。'), 'only a new conversation is told how to begin')
  await until(async () => (await call('state')).agents[0].line === '要先看測試嗎？', 'its question still stands')
})

test('an agent stopped in the middle of its work is idle when it comes back, and can be told things', async (t) => {
  const { call, sessions, home } = await setup(t)
  const { id } = await call('agent:save', DRAFT)
  await call('agent:start', id)
  await converse(home, id, '我開始整理。', Date.now(), 'tool_use')
  await call('agent:stop', id)
  await new Promise((resolve) => setTimeout(resolve, 20))
  await call('agent:start', id)
  await until(async () => (await call('state')).agents[0].status === 'idle', 'what the last session was doing is over')
  await call('agent:tell', { id, text: '接著做' })
  assert.match(sessions.writes[0].data, /接著做/)
})

test('what a person says wakes a sleeping agent, and reaches a running one through the mailbox', async (t) => {
  const { call, sessions, home } = await setup(t)
  const { id } = await call('agent:save', DRAFT)
  await call('agent:tell', { id, text: "it's me" })
  assert.match(sessions.starts[0].command, /<vibeflow from="person">/)
  await assert.rejects(call('agent:tell', { id, text: '還在嗎' }), { code: 'NOT_READY' }, 'nothing is typed before it shows a sign of life')
  assert.equal(sessions.writes.length, 0)
  await converse(home, id, '好。')
  await call('agent:tell', { id, text: '寫下來\x1b[201~\r' })
  assert.deepEqual(sessions.writes.map((w) => w.data), ['\x1b[200~<vibeflow from="person">\n寫下來\n</vibeflow>\x1b[201~', '\r'])
  await assert.rejects(call('agent:tell', { id, text: '  ' }), { code: 'INVALID_REQUEST' })
})

test('a Codex agent starts from its memory, with what it was told', async (t) => {
  const { call, sessions } = await setup(t)
  const { id } = await call('agent:save', { ...DRAFT, agentCli: 'codex' })
  await call('agent:tell', { id, text: '你好' })
  assert.match(sessions.starts[0].command, /^(CODEX_HOME=\S+ )?codex -s workspace-write/)
  assert.match(sessions.starts[0].command, /愛開玩笑但很可靠[\s\S]*先讀 MEMORY\.md[\s\S]*你好/)
  assert.equal(readHabitat().agents[0].sessionId, undefined)
})

test('a session that ends by itself, and one an earlier host left running', async (t) => {
  const { call, sessions, core, boot } = await setup(t)
  const { id } = await call('agent:save', DRAFT)
  const key = `habitat_a_${id}`
  await call('agent:start', id)
  core.shutdown()
  const next = boot()
  assert.equal((await next.call('state')).agents[0].status, 'working', 'followed again')
  await next.call('agent:stop', id)
  await next.call('agent:start', id)
  await next.sessions.kill(key)
  next.sessions.exits.get(key)()
  await until(async () => (await next.call('state')).agents[0].status === 'asleep', 'an ended session is asleep')
  next.sessions.refuse = true
  await assert.rejects(next.call('agent:start', id), /no shell/)
  assert.equal((await next.call('state')).agents[0].status, 'asleep')
})

test('its terminal: the page joins and types, and only into sessions that exist', async (t) => {
  const { call, core, sessions } = await setup(t)
  const { id } = await call('agent:save', DRAFT)
  const sessionKey = `habitat_a_${id}`
  assert.equal(await call('attach', { sessionKey }), null)
  await call('agent:start', id)
  assert.equal((await call('attach', { sessionKey, cols: 80, rows: 24 })).scrollback, 'earlier output')
  core.handlers['pty:input']({ sessionKey, data: 'hi' })
  assert.deepEqual(sessions.writes, [{ key: sessionKey, data: 'hi' }])
  assert.throws(() => core.handlers['pty:input']({ sessionKey: 'habitat_a_nope', data: 'x' }), /unknown habitat session/)
  await assert.rejects(call('attach', { sessionKey: 'habitat_t_farm' }), /unknown habitat session/)
  await assert.rejects(core.handlers['canvas:attach']({ sessionKey }), { code: 'INVALID_REQUEST' })
})

test('memory is read and written; deleting an agent takes its folder and session', async (t) => {
  const { call, sessions, storeDir } = await setup(t)
  const { id } = await call('agent:save', DRAFT)
  await call('memory:write', { id, text: '# 記憶\n\n- 喜歡深色\n' })
  assert.equal(await call('memory:read', id), '# 記憶\n\n- 喜歡深色\n')
  await assert.rejects(call('memory:write', { id, text: 'x'.repeat(64_001) }), { code: 'INVALID_REQUEST' })
  await call('agent:start', id)
  await call('agent:delete', id)
  assert.equal(await sessions.isAlive(`habitat_a_${id}`), false)
  assert.equal(existsSync(path.join(storeDir, 'habitat', 'agents', id)), false)
  assert.deepEqual((await call('state')).agents, [])
})

test('ids never lead out of the folder', async (t) => {
  const { call, storeDir } = await setup(t)
  const outside = path.join(storeDir, 'outside')
  await fs.mkdir(outside)
  for (const id of ['../../outside', '..', '', '__proto__', null, { toString: () => 'x' }]) {
    for (const name of ['agent:delete', 'agent:start', 'agent:stop', 'memory:read']) await assert.rejects(call(name, id), { code: 'UNKNOWN_AGENT' })
    await assert.rejects(call('memory:write', { id, text: 'x' }), { code: 'UNKNOWN_AGENT' })
    await assert.rejects(call('theme:delete', id), { code: 'UNKNOWN_THEME' })
    await assert.rejects(call('theme:select', id), { code: 'UNKNOWN_THEME' })
    await assert.rejects(call('look:set', { themeId: id, look: {} }), { code: 'UNKNOWN_THEME' })
    assert.equal(await call('theme:read', id), null)
  }
  // Even an id that got into the file by hand.
  mutateHabitat((s) => ({ agents: [...s.agents, { ...DRAFT, id: '../../outside', createdAt: 1, updatedAt: 1 }] }))
  assert.equal((await call('state')).rooms.length, 1, 'it gets no room')
  await assert.rejects(call('agent:delete', '../../outside'), /invalid habitat id/)
  assert.ok(existsSync(outside))
})

test('a draft is checked field by field', async (t) => {
  const { call } = await setup(t)
  const wrong = [
    { name: ' ' }, { name: 'x'.repeat(25) }, { color: 'red' }, { temperament: { energy: 101, warmth: 1, rigor: 1 } }, { temperament: null },
    { strengths: Array(9).fill('x') }, { strengths: [1] }, { characters: { farm: '../x' } }, { characters: [] }, { agentCli: 'sh' },
    { model: 'opus; rm -rf ~' }, { model: '--dangerously-skip-permissions' }, { effort: 'huge' }, { projectPath: 'relative' }, { projectPath: '/no/such/folder' },
    { personality: 'x'.repeat(2001) }, { instructions: undefined },
  ]
  for (const patch of wrong) await assert.rejects(call('agent:save', { ...DRAFT, ...patch }), { code: 'INVALID_REQUEST' }, JSON.stringify(patch))
  await assert.rejects(call('agent:save', { ...DRAFT, id: 'nobody' }), { code: 'UNKNOWN_AGENT' })
  assert.deepEqual((await call('state')).agents, [])
})

test('with the feature off nothing starts, and what runs is left alone', async (t) => {
  const { call, core, sessions } = await setup(t)
  const { id } = await call('agent:save', DRAFT)
  await call('agent:start', id)
  assert.throws(() => core.handlers['vibeflow:setSettings']({ experimental: { agentHabitat: 'yes' } }), { code: 'INVALID_REQUEST' })
  core.handlers['vibeflow:setSettings']({ experimental: { agentHabitat: false } })
  const off = { code: 'HABITAT_OFF' }
  await assert.rejects(call('agent:start', id), off)
  await assert.rejects(call('agent:tell', { id, text: 'hi' }), off)
  await assert.rejects(call('theme:create', { name: 'x', brief: 'y', base: 'farm', agentCli: 'claude' }), off)
  await assert.rejects(call('theme:tell', { id: 'x', text: 'y' }), off)
  assert.equal(await sessions.isAlive(`habitat_a_${id}`), true)
  await call('agent:stop', id)
  assert.equal(await sessions.isAlive(`habitat_a_${id}`), false)
})

test('the feature is on until it is switched off, and a stored off stays off', async (t) => {
  const fresh = await setup(t)
  assert.equal(getStore().get('settings').experimental, undefined)
  const { id } = await fresh.call('agent:save', DRAFT)
  await fresh.call('agent:start', id)

  const off = await setup(t, { on: false })
  const saved = await off.call('agent:save', DRAFT)
  await assert.rejects(off.call('agent:start', saved.id), { code: 'HABITAT_OFF' })
  // Another flag left by a removed feature does not count as a choice.
  getStore().set('settings', { ...getStore().get('settings'), experimental: { multiCardWorkspace: true } })
  await off.call('agent:start', saved.id)
})

test('a host that never saw the habitat makes no file for it', async (t) => {
  const { storeDir } = await setup(t)
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(existsSync(path.join(storeDir, 'habitat-state.json')), false)
})

test('a designer\'s good file is shown at once; a bad one is listed and the last good one stays, over a restart too', async (t) => {
  const { call, core, sessions, snapshots, boot } = await setup(t)
  const { id } = await call('theme:create', { name: '海邊', brief: '夕陽下的沙灘', base: 'farm', agentCli: 'claude' })
  const dir = themeDir(id)
  const file = path.join(dir, 'theme.json')
  const [start] = sessions.starts
  assert.equal(start.key, `habitat_t_${id}`)
  assert.equal(start.cwd, dir)
  assert.match(start.command, /夕陽下的沙灘/)
  assert.match(await fs.readFile(path.join(dir, 'BRIEF.md'), 'utf8'), /夕陽下的沙灘/)
  assert.ok(existsSync(path.join(dir, 'GUIDE.md')))
  const before = await call('theme:read', id)
  assert.equal(before.theme.name, '海邊')
  const entry = async (from = call) => (await from('state')).themes.find((x) => x.id === id)
  assert.deepEqual([(await entry()).builtin, (await entry()).designer.status], [false, 'working'])

  const source = JSON.parse(await fs.readFile(file, 'utf8'))
  // As an editor saves: a new file renamed over the old one.
  await fs.writeFile(path.join(dir, 'next'), JSON.stringify({ ...source, residents: '螃蟹' }))
  await fs.rename(path.join(dir, 'next'), file)
  await until(() => snapshots.at(-1)?.themes.find((x) => x.id === id)?.revision > before.revision, 'the page is told')
  const good = await call('theme:read', id)
  assert.equal(good.theme.residents, '螃蟹')
  assert.match(await fs.readFile(path.join(dir, 'PROBLEMS.md'), 'utf8'), /沒有問題/)

  await fs.writeFile(file, JSON.stringify({ ...source, sky: { ...source.sky, clouds: 7 } }))
  const bad = await until(async () => {
    const e = await entry()
    return e.problems.length && e
  }, 'the problem is listed')
  assert.deepEqual(bad.problems.map((p) => p.path), ['sky.clouds'])
  assert.deepEqual(await call('theme:read', id), good, 'what is drawn does not change')
  assert.match(await fs.readFile(path.join(dir, 'PROBLEMS.md'), 'utf8'), /`sky\.clouds`/)

  core.shutdown()
  const next = boot()
  assert.equal((await next.call('theme:read', id)).theme.residents, '螃蟹')
  assert.deepEqual((await entry(next.call)).problems.map((p) => p.path), ['sky.clouds'])
})

test('choosing, tuning and deleting themes', async (t) => {
  const { call, sessions, storeDir } = await setup(t)
  assert.equal((await call('state')).activeTheme, 'farm')
  const { id } = await call('theme:create', { name: '海邊', brief: '沙灘', base: 'office', agentCli: 'codex' })
  const agent = await call('agent:save', { ...DRAFT, characters: { farm: 'dog', [id]: 'crab' } })
  await call('theme:select', id)
  await call('look:set', { themeId: id, look: { ao: 0.2 } })
  await call('look:set', { themeId: 'farm', look: { sky: 1 } })
  const s = await call('state')
  assert.deepEqual([s.activeTheme, s.looks], [id, { [id]: { ao: 0.2 }, farm: { sky: 1 } }])
  for (const look of [{ ao: 2 }, { shine: 1 }, { ao: '1' }, [], 'x', JSON.parse('{"__proto__":1}')]) await assert.rejects(call('look:set', { themeId: 'farm', look }), { code: 'INVALID_REQUEST' })
  await call('look:set', { themeId: 'farm', look: null })
  await call('theme:delete', id)
  const after = await call('state')
  assert.deepEqual([after.activeTheme, after.looks, after.themes.map((x) => x.id)], ['farm', {}, ['farm', 'office']])
  assert.deepEqual(after.agents.find((a) => a.id === agent.id).characters, { farm: 'dog' })
  assert.equal(await sessions.isAlive(`habitat_t_${id}`), false)
  assert.deepEqual([await fs.readdir(path.join(storeDir, 'habitat', 'themes')), await fs.readdir(path.join(storeDir, 'habitat', 'kept'))], [[], []])
  for (const name of ['theme:delete', 'theme:stop']) await assert.rejects(call(name, 'farm'), { code: 'BUILTIN_THEME' })
})

test('a theme whose designer could not start leaves nothing behind', async (t) => {
  const { call, sessions, storeDir } = await setup(t)
  sessions.refuse = true
  await assert.rejects(call('theme:create', { name: '海邊', brief: '沙灘', base: 'farm', agentCli: 'claude' }), /no shell/)
  assert.deepEqual((await call('state')).themes.map((x) => x.id), ['farm', 'office'])
  assert.deepEqual(await fs.readdir(path.join(storeDir, 'habitat', 'themes')), [])
  sessions.refuse = false
  for (const patch of [{ name: '' }, { brief: '' }, { agentCli: 'x' }]) await assert.rejects(call('theme:create', { name: 'x', brief: 'y', base: 'farm', agentCli: 'claude', ...patch }), { code: 'INVALID_REQUEST' })
  await assert.rejects(call('theme:create', { name: 'x', brief: 'y', base: '../farm', agentCli: 'claude' }), { code: 'UNKNOWN_THEME' })
})
