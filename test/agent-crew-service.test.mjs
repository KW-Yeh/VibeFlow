import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createCore } from '../packages/core/src/service.ts'
import { EventBus } from '../packages/core/src/events.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { getStore, isRepolessTask } from '../packages/core/src/store.ts'
import { createTaskFromInput } from '../packages/core/src/tasks.ts'
import { createNotifier } from '../packages/core/src/notifier.ts'
import { buildAgentCommand, executorSessionId } from '../packages/core/src/launch.ts'
import { claudeProjectDir } from '../packages/core/src/progress-tracker.ts'
import { makeRepo } from './support/repo.mjs'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))

function fakeSessions() {
  const alive = new Set()
  return {
    kind: 'pty', starts: [], writes: [], alive,
    async start(key, opts) { this.starts.push({ key, ...opts }); alive.add(key); return { pid: 1, scrollback: null } },
    write(key, data) { this.writes.push({ key, data }) },
    resize() {},
    async kill(key) { alive.delete(key) },
    async isAlive(key) { return alive.has(key) },
    scrollback: () => null,
    discardScrollback() {},
    async list() { return Array.from(alive) },
    shutdown() {},
  }
}

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-crew-'))
const workstation = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-crew-ws-'))
// Agent transcripts are read from here instead of the real ~/.claude.
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-crew-home-'))
// sourceRoot gives launches a board CLI, which a skin card needs.
setPlatform(createNodePlatform({ userDataDir: storeDir, sourceRoot: repoRoot }))
getStore().set('settings', { autoMode: true, workstationPath: workstation })

test.after(() => {
  fs.rmSync(storeDir, { recursive: true, force: true })
  fs.rmSync(workstation, { recursive: true, force: true })
  fs.rmSync(home, { recursive: true, force: true })
})

function setup(t) {
  getStore().set('agents', [])
  getStore().set('board', { backlog: [], in_progress: [], done: [] })
  const sessions = fakeSessions()
  const core = createCore({ sessions, bus: new EventBus(), version: '9.9.9', homeDir: home, prStatus: async () => null })
  t.after(() => core.shutdown())
  return { core, sessions }
}

const state = (core) => core.handlers['vibeflow:getState']()
const columnOf = (core, id) => ['backlog', 'in_progress', 'done'].find((c) => state(core).board[c].some((t) => t.id === id))
const find = (core, id) => ['backlog', 'in_progress', 'done'].flatMap((c) => state(core).board[c]).find((t) => t.id === id)

async function repo(t) {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  return projectPath
}

/** Make the card's agent look as if it ended its turn (a Stop hook event). */
function endTurn(task) {
  const transcriptDir = claudeProjectDir(home, task.worktreePath)
  fs.mkdirSync(transcriptDir, { recursive: true })
  fs.writeFileSync(path.join(transcriptDir, `${executorSessionId(task.id, task.runId)}.jsonl`),
    JSON.stringify({ type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: 'go' } }) + '\n')
  const dir = path.join(task.worktreePath, '.vibeflow-events')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${Date.now()}-stop.json`), JSON.stringify({ hook_event_name: 'Stop' }))
}

/** Dispatch to a captain, retrying while the tracker has not yet read its Stop event. */
async function dispatchOnceIdle(core, payload, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      return await core.handlers['agents:dispatch'](payload)
    } catch (err) {
      if (err.code !== 'CAPTAIN_BUSY' || Date.now() > deadline) throw err
      await new Promise((r) => setTimeout(r, 25))
    }
  }
}

function moveTo(core, id, column) {
  const board = state(core).board
  const task = find(core, id)
  const next = { backlog: [], in_progress: [], done: [] }
  for (const c of Object.keys(next)) next[c] = board[c].filter((t) => t.id !== id)
  next[column] = [task, ...next[column]]
  return core.handlers['vibeflow:setBoard'](next)
}

test('AC-2: seats need a unique name and stop at 12', async (t) => {
  const { core } = setup(t)
  const { agent } = await core.handlers['agents:create']({ name: 'Dolly' })
  assert.match(agent.id, /^agent_[0-9a-f]{8}$/)
  assert.equal(state(core).agents.length, 1)
  await assert.rejects(core.handlers['agents:create']({ name: 'dolly' }), { code: 'INVALID_NAME' })
  await assert.rejects(core.handlers['agents:create']({ name: 'x', maxConcurrent: 5 }), { code: 'INVALID_REQUEST' })
  for (let i = 0; i < 11; i++) await core.handlers['agents:create']({ name: `s${i}` })
  await assert.rejects(core.handlers['agents:create']({ name: 'thirteen' }), { code: 'SEATS_FULL' })
  core.handlers['agents:update']({ agentId: agent.id, name: 'Molly', maxConcurrent: 2 })
  assert.equal(state(core).agents[0].name, 'Molly')
  assert.equal(state(core).agents[0].maxConcurrent, 2)
})

test('AC-3 / AC-5 / AC-20: dispatching starts a card per free slot; Done frees one', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W', projectPath, maxConcurrent: 2, model: 'sonnet' })
  const first = await core.handlers['agents:dispatch']({ agentId: agent.id, title: 'One' })
  assert.equal(columnOf(core, first.task.id), 'in_progress')
  assert.equal(first.task.agentId, agent.id)
  assert.equal(first.task.model, 'sonnet', 'the seat\'s model')
  assert.ok(first.task.worktreePath && first.task.branch, 'its own branch and worktree')
  assert.ok(sessions.alive.has(first.task.id))
  const second = await core.handlers['agents:dispatch']({ agentId: agent.id, title: 'Two' })
  await assert.rejects(core.handlers['agents:dispatch']({ agentId: agent.id, title: 'Three' }), { code: 'SEAT_FULL' })
  moveTo(core, second.task.id, 'done')
  const third = await core.handlers['agents:dispatch']({ agentId: agent.id, title: 'Three' })
  assert.equal(columnOf(core, third.task.id), 'in_progress')
})

test('two quick dispatches never both take the last slot', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W', projectPath })
  const results = await Promise.allSettled([
    core.handlers['agents:dispatch']({ agentId: agent.id, title: 'A' }),
    core.handlers['agents:dispatch']({ agentId: agent.id, title: 'B' }),
  ])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'SEAT_FULL')
})

test('a dispatch that cannot start goes back to Backlog and frees its slot', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W', projectPath })
  await assert.rejects(core.handlers['agents:dispatch']({ agentId: agent.id, title: 'Bad', baseBranch: 'no-such-branch' }), { code: 'LAUNCH_FAILED' })
  const card = state(core).board.backlog[0]
  assert.equal(card.agentId, agent.id)
  assert.ok(card.launchError)
  const ok = await core.handlers['agents:dispatch']({ agentId: agent.id, title: 'Good' })
  assert.equal(columnOf(core, ok.task.id), 'in_progress')
})

test('AC-6: removing a busy seat leaves its card running', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W', projectPath })
  const { task } = await core.handlers['agents:dispatch']({ agentId: agent.id, title: 'Keep me' })
  await core.handlers['agents:remove'](agent.id)
  assert.equal(state(core).agents.length, 0)
  assert.equal(columnOf(core, task.id), 'in_progress')
  assert.equal(find(core, task.id).agentId, undefined)
  assert.ok(sessions.alive.has(task.id), 'session not stopped')
})

test('AC-16 / AC-18 / AC-19: a captain runs a master, caps its slaves and survives a restart', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'Cap', kind: 'captain', maxConcurrent: 1 })
  const seat = state(core).agents[0]
  const master = find(core, seat.masterTaskId)
  assert.equal(master.role, 'master')
  assert.equal(master.agentId, agent.id)
  assert.equal(columnOf(core, master.id), 'in_progress')
  const launch = sessions.starts.find((s) => s.key === master.id).command
  assert.match(launch, /隊長「Cap」/)
  assert.match(launch, /最多 1 張/)

  // Busy until the master ends its turn.
  await assert.rejects(core.handlers['agents:dispatch']({ agentId: agent.id, title: 'T' }), { code: 'CAPTAIN_BUSY' })
  endTurn(master)
  const sent = await dispatchOnceIdle(core, { agentId: agent.id, title: 'Split this', description: 'two parts', projectPath, baseBranch: 'main' })
  assert.equal(sent.delivered, true)
  assert.ok(state(core).board.backlog.length === 0, 'no card is created for a captain')

  // The master's slaves: the first starts, the second is refused and queues.
  const { task: s1 } = await createTaskFromInput({ projectPath, title: 'part 1', masterId: master.id })
  const { task: s2 } = await createTaskFromInput({ projectPath, title: 'part 2', masterId: master.id })
  await core.handlers['vibeflow:startTask'](s1.id)
  await assert.rejects(core.handlers['vibeflow:startTask'](s2.id), { code: 'SLAVE_LIMIT' })
  assert.equal(columnOf(core, s2.id), 'backlog')
  assert.equal(find(core, s2.id).launchError, undefined, 'queued, not failed')
  await assert.rejects(createTaskFromInput({ projectPath, title: 'part 3', masterId: master.id, status: 'in_progress' }), { code: 'SLAVE_LIMIT' })

  // s1 leaves In Progress: the master hears a slot freed, once.
  const writesBefore = sessions.writes.length
  moveTo(core, s1.id, 'done')
  await new Promise((r) => setTimeout(r, 2500))
  const typed = sessions.writes.slice(writesBefore).filter((w) => w.key === master.id).map((w) => w.data).join('')
  assert.match(typed, /名額空出/)
  assert.match(typed, new RegExp(s2.id))
  await core.handlers['vibeflow:startTask'](s2.id)

  // Restart: new run of the master, slave untouched.
  const runBefore = find(core, master.id).runId
  await core.handlers['agents:restartCaptain'](agent.id)
  assert.notEqual(find(core, master.id).runId, runBefore)
  assert.ok(sessions.alive.has(master.id))
  assert.equal(columnOf(core, s2.id), 'in_progress')
  assert.ok(sessions.alive.has(s2.id))

  // Remove: the master card goes, the slave stays and loses its master.
  await core.handlers['agents:remove'](agent.id)
  assert.equal(find(core, master.id), undefined)
  assert.equal(columnOf(core, s2.id), 'in_progress')
  assert.equal(find(core, s2.id).masterId, undefined)
})

test('the notifier says a slot freed only when cards queue and a slot is open', async () => {
  const delivered = []
  const n = createNotifier({ cardOf: () => null, canReceive: async () => 'yes', deliver: async (m, text) => delivered.push(text) })
  n.slotFreed('m', [{ id: 'a', title: 'A' }], { running: 1, limit: 1 }, ['b'])
  n.slotFreed('m', [{ id: 'a', title: 'A' }], { running: 0, limit: 1 }, [])
  n.slotFreed('m', [{ id: 'a', title: 'A' }], { running: 0, limit: 1 }, ['b'])
  await new Promise((r) => setTimeout(r, 10))
  assert.equal(delivered.length, 1)
  assert.match(delivered[0], /卡片 a「A」.*名額空出.*b/)
})

test('AC-15: a skin card runs in the skin folder, has no git, and keeps the folder when done', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'Painter', projectPath })
  const { task } = await core.handlers['agents:restyle']({ description: '改成綿羊牧場', skin: { new: 'sheep' }, agentId: agent.id })
  assert.equal(task.role, 'skin')
  assert.ok(isRepolessTask(task))
  const skinFolder = path.join(storeDir, 'skins', 'sheep')
  assert.equal(path.resolve(find(core, task.id).worktreePath), path.resolve(skinFolder))
  assert.equal(task.branch, '')
  assert.equal(task.agentId, agent.id)
  const launch = sessions.starts.find((s) => s.key === task.id).command
  assert.match(launch, /造型卡 agent/)
  assert.match(launch, /skin apply --store-path/)
  assert.match(launch, /改成綿羊牧場/)
  assert.deepEqual(await core.handlers['git:getDiff'](task.id), [])
  assert.equal(await core.handlers['git:listCommits'](task.id), null)
  // The painter is busy with it (limit 1); a captain can never paint.
  await assert.rejects(core.handlers['agents:dispatch']({ agentId: agent.id, title: 'x' }), { code: 'SEAT_FULL' })
  const { agent: cap } = await core.handlers['agents:create']({ name: 'Cap', kind: 'captain' })
  await assert.rejects(core.handlers['agents:restyle']({ description: 'x', skin: 'sheep', agentId: cap.id }), { code: 'CAPTAIN_NOT_ALLOWED' })
  assert.throws(() => core.handlers['skins:rename']({ from: 'sheep', to: 'lamb' }), { code: 'SKIN_IN_USE' })
  moveTo(core, task.id, 'done')
  await core.handlers['vibeflow:cleanupTask'](task.id)
  assert.ok(fs.existsSync(path.join(skinFolder, 'skin.json')), 'the skin is the result')
  await core.handlers['vibeflow:deleteTask'](task.id)
  assert.ok(fs.existsSync(path.join(skinFolder, 'skin.json')), 'deleting the card keeps the skin')
  await core.handlers['agents:remove'](cap.id)
})

test('a temporary agent paints without a seat, and editing a card keeps it repoless', async (t) => {
  const { core } = setup(t)
  const { task } = await core.handlers['agents:restyle']({ description: 'cats', skin: { new: 'cats' } })
  assert.equal(task.agentId, undefined)
  const launch = buildAgentCommand({ ...find(core, task.id) }, '', { boardCli: { storeDir, cliPath: '/x/vibeflow.mjs' } })
  assert.match(launch, /要修改的造型：cats/)
})

test('AC-13 via handlers: uploading on the default copies it into 「我的造型」 and applies it', async (t) => {
  const { core } = setup(t)
  getStore().set('settings', { ...getStore().get('settings'), agentCrew: {} })
  const png = '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4c50000000049454e44ae426082' // pragma: allowlist secret
  const result = core.handlers['skins:uploadAsset']({ slot: 'avatar:robot:idle', fileName: 'me.png', dataBase64: Buffer.from(png, 'hex').toString('base64') })
  assert.equal(result.forked, true)
  assert.match(result.skin, /^my-skin/)
  assert.equal(state(core).settings.agentCrew.skin, result.skin)
  // A fork switches the skin but is not an apply: a skin card's notice must stay up.
  assert.equal(state(core).settings.agentCrew.skinAppliedAt, undefined)
  const active = core.handlers['skins:getActive']()
  assert.match(active.skin.avatars[0].sprites.idle, /^data:image\/png/)
  assert.throws(() => core.handlers['skins:uploadAsset']({ slot: 'avatar:robot:idle', fileName: 'x.png', dataBase64: Buffer.from('nope').toString('base64') }), /不是圖片/)
  assert.equal(core.handlers['skins:uploadAsset']({ slot: 'avatar:robot:working', fileName: 'w.png', dataBase64: Buffer.from(png, 'hex').toString('base64') }).forked, false)
  assert.throws(() => core.handlers['skins:apply']('nope'), /./)
  core.handlers['skins:apply'](null)
  assert.equal(state(core).settings.agentCrew.skin, undefined)
  assert.equal(typeof state(core).settings.agentCrew.skinAppliedAt, 'number')
})

test('setSettings turns the Agent page off and on, but never picks a skin', (t) => {
  const { core } = setup(t)
  core.handlers['vibeflow:setSettings']({ agentCrew: { enabled: false, skin: 'sneaky' } })
  const { skinAppliedAt: _stamp, ...crew } = state(core).settings.agentCrew
  assert.deepEqual(crew, { enabled: false })
  core.handlers['vibeflow:setSettings']({ agentCrew: { enabled: true } })
  assert.equal(state(core).settings.agentCrew.enabled, true)
  assert.throws(() => core.handlers['vibeflow:setSettings']({ agentCrew: { enabled: 'yes' } }), /agentCrew\.enabled/)
})

test('AC-12: a store from before the Agent page opens with no seats and the default skin', async (t) => {
  const { core } = setup(t)
  const settings = getStore().get('settings')
  getStore().delete('agents')
  getStore().set('settings', { autoMode: true, workstationPath: workstation })
  t.after(() => getStore().set('settings', settings))
  assert.deepEqual(state(core).agents ?? [], [])
  const active = core.handlers['skins:getActive']()
  assert.equal(active.error, undefined)
  assert.equal(active.requested, null)
  assert.deepEqual(await core.handlers['agents:runningIds'](), [])
  const { state: after } = await core.handlers['agents:create']({ name: '新來的' }).then((r) => ({ state: r.state ?? state(core) }))
  assert.equal(after.agents.length, 1)
})
