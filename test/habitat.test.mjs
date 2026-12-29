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

async function until(check, what) {
  for (let i = 0; i < 100; i += 1) {
    const value = await check()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(`never happened: ${what}`)
}

const DESIGN = { name: '海邊', brief: '沙灘', base: 'farm', agentCli: 'claude' }

test('an agent\'s characters are kept by theme, and what an older version kept with the agent still counts', async (t) => {
  const { call, snapshots } = await setup(t)
  mutateHabitat(() => ({ agents: [{ id: 'aaaa1111', characters: { farm: 'dog' } }] }))
  assert.deepEqual((await call('state')).characters, { aaaa1111: { farm: 'dog' } })
  await call('characters:set', { agentId: 'bbbb2222', characters: { farm: 'cat', gone1234: 'x' } })
  assert.deepEqual(snapshots.at(-1).characters, { aaaa1111: { farm: 'dog' }, bbbb2222: { farm: 'cat' } }, 'a theme that is gone is left out')
  await call('characters:set', { agentId: 'aaaa1111', characters: null })
  assert.deepEqual((await call('state')).characters, { bbbb2222: { farm: 'cat' } })
  for (const p of [{ agentId: '../x', characters: {} }, { agentId: 'a', characters: { farm: '../x' } }, { agentId: 'a', characters: [] }]) await assert.rejects(call('characters:set', p), { code: 'INVALID_REQUEST' })
})

test('ids never lead out of the folder', async (t) => {
  const { call } = await setup(t)
  for (const id of ['../../outside', '..', '', '__proto__', null, { toString: () => 'x' }]) {
    await assert.rejects(call('theme:delete', id), { code: 'UNKNOWN_THEME' })
    await assert.rejects(call('theme:select', id), { code: 'UNKNOWN_THEME' })
    await assert.rejects(call('look:set', { themeId: id, look: {} }), { code: 'UNKNOWN_THEME' })
    assert.equal(await call('theme:read', id), null)
  }
})

test('with the feature off no designer starts, and one that runs is left alone', async (t) => {
  const { call, core, sessions } = await setup(t)
  const { id } = await call('theme:create', DESIGN)
  assert.throws(() => core.handlers['vibeflow:setSettings']({ experimental: { agentHabitat: 'yes' } }), { code: 'INVALID_REQUEST' })
  core.handlers['vibeflow:setSettings']({ experimental: { agentHabitat: false } })
  await assert.rejects(call('theme:create', DESIGN), { code: 'HABITAT_OFF' })
  await assert.rejects(call('theme:tell', { id, text: 'y' }), { code: 'HABITAT_OFF' })
  assert.equal(await sessions.isAlive(`habitat_t_${id}`), true)
  await call('theme:stop', id)
  assert.equal(await sessions.isAlive(`habitat_t_${id}`), false)
})

test('the feature is on until it is switched off, and a stored off stays off', async (t) => {
  const fresh = await setup(t)
  assert.equal(getStore().get('settings').experimental, undefined)
  await fresh.call('theme:create', DESIGN)
  const off = await setup(t, { on: false })
  await assert.rejects(off.call('theme:create', DESIGN), { code: 'HABITAT_OFF' })
  // Another flag left by a removed feature does not count as a choice.
  getStore().set('settings', { ...getStore().get('settings'), experimental: { multiCardWorkspace: true } })
  await off.call('theme:create', DESIGN)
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
  await call('characters:set', { agentId: 'aaaa1111', characters: { farm: 'dog', [id]: 'crab' } })
  await call('theme:select', id)
  await call('look:set', { themeId: id, look: { ao: 0.2 } })
  await call('look:set', { themeId: 'farm', look: { sky: 1 } })
  const s = await call('state')
  assert.deepEqual([s.activeTheme, s.looks], [id, { [id]: { ao: 0.2 }, farm: { sky: 1 } }])
  for (const look of [{ ao: 2 }, { shine: 1 }, { ao: '1' }, [], 'x', JSON.parse('{"__proto__":1}')]) await assert.rejects(call('look:set', { themeId: 'farm', look }), { code: 'INVALID_REQUEST' })
  await call('look:set', { themeId: 'farm', look: null })
  await call('theme:delete', id)
  const after = await call('state')
  assert.deepEqual([after.activeTheme, after.looks, after.themes.map((x) => x.id)], ['farm', {}, ['farm', 'office', 'washitsu']])
  assert.deepEqual(after.characters, { aaaa1111: { farm: 'dog' } })
  assert.equal(await sessions.isAlive(`habitat_t_${id}`), false)
  assert.deepEqual([await fs.readdir(path.join(storeDir, 'habitat', 'themes')), await fs.readdir(path.join(storeDir, 'habitat', 'kept'))], [[], []])
  for (const name of ['theme:delete', 'theme:stop']) await assert.rejects(call(name, 'farm'), { code: 'BUILTIN_THEME' })
})

test('a theme whose designer could not start leaves nothing behind', async (t) => {
  const { call, sessions, storeDir } = await setup(t)
  sessions.refuse = true
  await assert.rejects(call('theme:create', { name: '海邊', brief: '沙灘', base: 'farm', agentCli: 'claude' }), /no shell/)
  assert.deepEqual((await call('state')).themes.map((x) => x.id), ['farm', 'office', 'washitsu'])
  assert.deepEqual(await fs.readdir(path.join(storeDir, 'habitat', 'themes')), [])
  sessions.refuse = false
  for (const patch of [{ name: '' }, { brief: '' }, { agentCli: 'x' }]) await assert.rejects(call('theme:create', { name: 'x', brief: 'y', base: 'farm', agentCli: 'claude', ...patch }), { code: 'INVALID_REQUEST' })
  await assert.rejects(call('theme:create', { name: 'x', brief: 'y', base: '../farm', agentCli: 'claude' }), { code: 'UNKNOWN_THEME' })
})
