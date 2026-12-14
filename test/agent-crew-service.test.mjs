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
import { commitVersion, readInstructions } from '../packages/core/src/agent-members.ts'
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
    // The Stop below is dated by its file's mtime, which Linux takes from a coarse clock
    // that can trail Date.now() by a few ms; a prompt dated "now" could then outrank it.
    JSON.stringify({ type: 'user', timestamp: new Date(Date.now() - 1000).toISOString(), message: { role: 'user', content: 'go' } }) + '\n')
  const dir = path.join(task.worktreePath, '.vibeflow-events')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${Date.now()}-stop.json`), JSON.stringify({ hook_event_name: 'Stop' }))
}

function moveTo(core, id, column) {
  const board = state(core).board
  const task = find(core, id)
  const next = { backlog: [], in_progress: [], done: [] }
  for (const c of Object.keys(next)) next[c] = board[c].filter((t) => t.id !== id)
  next[column] = [task, ...next[column]]
  return core.handlers['vibeflow:setBoard'](next)
}

async function backlogCard(projectPath, extra = {}) {
  const { task } = await createTaskFromInput({ projectPath, title: 'Card', ...extra })
  return task
}

test('AC-2: members need a unique name and stop at 12; the instruction goes to their folder', async (t) => {
  const { core } = setup(t)
  const { agent } = await core.handlers['agents:create']({ name: 'Dolly', instructions: '你負責前端', librarySkills: ['pr', 'pr'] })
  assert.match(agent.id, /^agent_[0-9a-f]{8}$/)
  assert.deepEqual(agent.librarySkills, ['pr'])
  assert.equal(state(core).agents.length, 1)
  assert.equal(readInstructions(storeDir, agent.id), '你負責前端')
  await assert.rejects(core.handlers['agents:create']({ name: 'dolly' }), { code: 'INVALID_NAME' })
  await assert.rejects(core.handlers['agents:create']({ name: 'x', maxConcurrent: 5 }), { code: 'INVALID_REQUEST' })
  await assert.rejects(core.handlers['agents:create']({ name: 'x', librarySkills: ['../up'] }), { code: 'INVALID_REQUEST' })
  for (let i = 0; i < 11; i++) await core.handlers['agents:create']({ name: `s${i}` })
  await assert.rejects(core.handlers['agents:create']({ name: 'thirteen' }), { code: 'SEATS_FULL' })
  core.handlers['agents:update']({ agentId: agent.id, name: 'Molly', maxConcurrent: 2, librarySkills: [], instructions: '改做後端' })
  const seat = state(core).agents[0]
  assert.equal(seat.name, 'Molly')
  assert.equal(seat.maxConcurrent, 2)
  assert.equal(seat.librarySkills, undefined)
  assert.equal(readInstructions(storeDir, agent.id), '改做後端')
})

test('AC-1 / AC-3: dispatching hands that Backlog card to the member and starts it with its own settings', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W', maxConcurrent: 2 })
  const one = await backlogCard(projectPath, { title: 'One', model: 'sonnet' })
  const first = await core.handlers['agents:dispatch']({ agentId: agent.id, taskId: one.id })
  assert.equal(first.task.id, one.id, 'no new card')
  assert.equal(state(core).board.backlog.length, 0)
  assert.equal(columnOf(core, one.id), 'in_progress')
  assert.equal(first.task.agentId, agent.id)
  assert.equal(first.task.model, 'sonnet', 'the card\'s own model')
  assert.ok(first.task.worktreePath && first.task.branch, 'its own branch and worktree')
  assert.ok(sessions.alive.has(one.id))
  const two = await backlogCard(projectPath, { title: 'Two' })
  const three = await backlogCard(projectPath, { title: 'Three' })
  await core.handlers['agents:dispatch']({ agentId: agent.id, taskId: two.id })
  await assert.rejects(core.handlers['agents:dispatch']({ agentId: agent.id, taskId: three.id }), { code: 'SEAT_FULL' })
  assert.equal(columnOf(core, three.id), 'backlog')
  assert.equal(find(core, three.id).agentId, undefined)
  moveTo(core, two.id, 'done')
  await core.handlers['agents:dispatch']({ agentId: agent.id, taskId: three.id })
  assert.equal(columnOf(core, three.id), 'in_progress')
})

test('AC-2 / AC-3: a card that left Backlog, or is not a member\'s to take, is refused and holds no slot', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W' })
  const card = await backlogCard(projectPath)
  moveTo(core, card.id, 'in_progress')
  await assert.rejects(core.handlers['agents:dispatch']({ agentId: agent.id, taskId: card.id }), { code: 'NOT_DISPATCHABLE' })
  const { task: master } = await createTaskFromInput({ role: 'master', title: 'M' })
  await assert.rejects(core.handlers['agents:dispatch']({ agentId: agent.id, taskId: master.id }), { code: 'NOT_DISPATCHABLE' })
  const ok = await backlogCard(projectPath)
  await core.handlers['agents:dispatch']({ agentId: agent.id, taskId: ok.id })
  assert.equal(columnOf(core, ok.id), 'in_progress')
})

test('two quick dispatches never both take the last slot', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W' })
  const a = await backlogCard(projectPath, { title: 'A' })
  const b = await backlogCard(projectPath, { title: 'B' })
  const results = await Promise.allSettled([
    core.handlers['agents:dispatch']({ agentId: agent.id, taskId: a.id }),
    core.handlers['agents:dispatch']({ agentId: agent.id, taskId: b.id }),
  ])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1)
  assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'SEAT_FULL')
})

test('a dispatch that cannot start goes back to Backlog, keeps its member and frees its slot', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W' })
  const bad = await backlogCard(projectPath, { title: 'Bad', baseBranch: 'no-such-branch' })
  await assert.rejects(core.handlers['agents:dispatch']({ agentId: agent.id, taskId: bad.id }), { code: 'LAUNCH_FAILED' })
  const card = find(core, bad.id)
  assert.equal(columnOf(core, bad.id), 'backlog')
  assert.equal(card.agentId, agent.id)
  assert.ok(card.launchError)
  const good = await backlogCard(projectPath, { title: 'Good' })
  await core.handlers['agents:dispatch']({ agentId: agent.id, taskId: good.id })
  assert.equal(columnOf(core, good.id), 'in_progress')
})

test('AC-13: removing a busy member leaves its card running and drops its folder', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W', instructions: 'x' })
  const card = await backlogCard(projectPath, { title: 'Keep me' })
  await core.handlers['agents:dispatch']({ agentId: agent.id, taskId: card.id })
  await core.handlers['agents:remove'](agent.id)
  assert.equal(state(core).agents.length, 0)
  assert.equal(columnOf(core, card.id), 'in_progress')
  assert.equal(find(core, card.id).agentId, undefined)
  assert.ok(sessions.alive.has(card.id), 'session not stopped')
  assert.equal(fs.existsSync(path.join(storeDir, 'agents', agent.id)), false)
})

test('the captains-removed notice is shown once', (t) => {
  const { core } = setup(t)
  getStore().set('agentCrewNotice', 'captains_removed')
  assert.equal(state(core).agentCrewNotice, 'captains_removed')
  core.handlers['agents:dismissNotice']()
  assert.equal(state(core).agentCrewNotice, undefined)
})

test('AC-15 / agent-team D12: a skin card runs in the skin folder on a temporary agent, has no git, and keeps the folder when done', async (t) => {
  const { core, sessions } = setup(t)
  const { task } = await core.handlers['agents:restyle']({ description: '改成綿羊牧場', skin: { new: 'sheep' } })
  assert.equal(task.role, 'skin')
  assert.ok(isRepolessTask(task))
  const skinFolder = path.join(storeDir, 'skins', 'sheep')
  assert.equal(path.resolve(find(core, task.id).worktreePath), path.resolve(skinFolder))
  assert.equal(task.branch, '')
  assert.equal(task.agentId, undefined)
  const launch = sessions.starts.find((s) => s.key === task.id).command
  assert.match(launch, /造型卡 agent/)
  assert.match(launch, /skin apply --store-path/)
  assert.match(launch, /改成綿羊牧場/)
  assert.deepEqual(await core.handlers['git:getDiff'](task.id), [])
  assert.equal(await core.handlers['git:listCommits'](task.id), null)
  assert.throws(() => core.handlers['skins:rename']({ from: 'sheep', to: 'lamb' }), { code: 'SKIN_IN_USE' })
  moveTo(core, task.id, 'done')
  await core.handlers['vibeflow:cleanupTask'](task.id)
  assert.ok(fs.existsSync(path.join(skinFolder, 'skin.json')), 'the skin is the result')
  await core.handlers['vibeflow:deleteTask'](task.id)
  assert.ok(fs.existsSync(path.join(skinFolder, 'skin.json')), 'deleting the card keeps the skin')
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

test('AC-1 / AC-6 / AC-9: a member\'s card launches with its instruction, experience and skills', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: '前端阿明', instructions: '只用 Tailwind token', maxConcurrent: 3 })
  commitVersion(storeDir, agent.id, {
    experience: '測試用 makeRepo', skills: { 'ui-check': { 'SKILL.md': '---\nname: ui-check\ndescription: check ui\n---\nlook\n' } },
    source: { kind: 'user' }, summary: 's',
  })

  const claudeCard = await backlogCard(projectPath, { title: 'C', agentCli: 'claude' })
  await core.handlers['agents:dispatch']({ agentId: agent.id, taskId: claudeCard.id })
  const claude = sessions.starts.find((s) => s.key === claudeCard.id).command
  assert.match(claude, /團隊成員「前端阿明」/)
  assert.ok(claude.indexOf('只用 Tailwind token') < claude.indexOf('測試用 makeRepo'), 'the instruction comes before the experience')
  const pluginDir = path.join(storeDir, 'agents', agent.id, 'plugin')
  assert.ok(claude.includes(`--plugin-dir '${pluginDir}'`))
  assert.ok(fs.existsSync(path.join(pluginDir, 'skills', 'ui-check', 'SKILL.md')))

  const codexCard = await backlogCard(projectPath, { title: 'X', agentCli: 'codex' })
  await core.handlers['agents:dispatch']({ agentId: agent.id, taskId: codexCard.id })
  const codex = sessions.starts.find((s) => s.key === codexCard.id).command
  const codexHome = path.join(storeDir, 'agents', agent.id, 'codex-home')
  assert.ok(codex.includes(`CODEX_HOME='${codexHome}'`))
  assert.ok(fs.existsSync(path.join(codexHome, 'skills', 'ui-check', 'SKILL.md')))
  assert.match(codex, /只用 Tailwind token/)

  core.handlers['agents:update']({ agentId: agent.id, instructions: '改用 CSS modules' })
  const plain = await backlogCard(projectPath, { title: 'P' })
  await core.handlers['agents:dispatch']({ agentId: agent.id, taskId: plain.id })
  assert.match(sessions.starts.find((s) => s.key === plain.id).command, /改用 CSS modules/)

  const other = await backlogCard(projectPath, { title: 'Nobody' })
  await core.handlers['vibeflow:startTask'](other.id)
  assert.doesNotMatch(sessions.starts.find((s) => s.key === other.id).command, /團隊成員/)
})
