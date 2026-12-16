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
import { commitVersion, listVersions, readInstructions } from '../packages/core/src/agent-members.ts'
import { buildAgentCommand, executorSessionId } from '../packages/core/src/launch.ts'
import { claudeProjectDir } from '../packages/core/src/progress-tracker.ts'
import { makeRepo } from './support/repo.mjs'
import { dispatched, settle } from './support/launch.mjs'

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
getStore().set('settings', { autoMode: true, workstationPath: workstation, agentCrew: { enabled: true } })

test.after(() => {
  fs.rmSync(storeDir, { recursive: true, force: true })
  fs.rmSync(workstation, { recursive: true, force: true })
  fs.rmSync(home, { recursive: true, force: true })
})

function setup(t, extra = {}) {
  getStore().set('agents', [])
  getStore().set('board', { backlog: [], in_progress: [], done: [] })
  const sessions = fakeSessions()
  const core = createCore({ sessions, bus: new EventBus(), version: '9.9.9', homeDir: home, prStatus: async () => null, ...extra })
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
  await assert.rejects(core.handlers['agents:create']({ name: 'x', maxConcurrent: 9 }), { code: 'INVALID_REQUEST' })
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
  const first = await dispatched(core, { agentId: agent.id, taskId: one.id })
  assert.equal(first.task.id, one.id, 'no new card')
  assert.equal(state(core).board.backlog.length, 0)
  assert.equal(columnOf(core, one.id), 'in_progress')
  assert.equal(first.task.agentId, agent.id)
  assert.equal(first.task.model, 'sonnet', 'the card\'s own model')
  assert.ok(first.task.worktreePath && first.task.branch, 'its own branch and worktree')
  assert.ok(sessions.alive.has(one.id))
  const two = await backlogCard(projectPath, { title: 'Two' })
  const three = await backlogCard(projectPath, { title: 'Three' })
  await dispatched(core, { agentId: agent.id, taskId: two.id })
  await assert.rejects(core.handlers['agents:dispatch']({ agentId: agent.id, taskId: three.id }), { code: 'SEAT_FULL' })
  assert.equal(columnOf(core, three.id), 'backlog')
  assert.equal(find(core, three.id).agentId, undefined)
  moveTo(core, two.id, 'done')
  await dispatched(core, { agentId: agent.id, taskId: three.id })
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
  await dispatched(core, { agentId: agent.id, taskId: ok.id })
  assert.equal(columnOf(core, ok.id), 'in_progress')
})

test('dispatching answers while the card is still launching', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W' })
  const card = await backlogCard(projectPath, { title: 'Slow' })
  let letStart
  const held = new Promise((resolve) => { letStart = resolve })
  const start = sessions.start.bind(sessions)
  sessions.start = async (key, opts) => { await held; return start(key, opts) }
  const { task } = await core.handlers['agents:dispatch']({ agentId: agent.id, taskId: card.id })
  assert.equal(task.agentId, agent.id)
  assert.equal(columnOf(core, card.id), 'in_progress')
  assert.equal(sessions.alive.has(card.id), false, 'the agent has not started yet')
  letStart()
  await settle(() => sessions.alive.has(card.id), 'the agent to start')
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
  await settle(async () => (await core.handlers['agents:runningIds']()).length === 1, 'the dispatched card to launch')
})

test('a dispatch that cannot start answers at once, then goes back to Backlog, keeps its member and frees its slot', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W' })
  const bad = await backlogCard(projectPath, { title: 'Bad', baseBranch: 'no-such-branch' })
  await dispatched(core, { agentId: agent.id, taskId: bad.id })
  const card = find(core, bad.id)
  assert.equal(columnOf(core, bad.id), 'backlog')
  assert.equal(card.agentId, agent.id)
  assert.ok(card.launchError)
  const good = await backlogCard(projectPath, { title: 'Good' })
  await dispatched(core, { agentId: agent.id, taskId: good.id })
  assert.equal(columnOf(core, good.id), 'in_progress')
})

test('AC-13: removing a busy member leaves its card running and drops its folder', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W', instructions: 'x' })
  const card = await backlogCard(projectPath, { title: 'Keep me' })
  await dispatched(core, { agentId: agent.id, taskId: card.id })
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
  await dispatched(core, { agentId: agent.id, taskId: claudeCard.id })
  const claude = sessions.starts.find((s) => s.key === claudeCard.id).command
  assert.match(claude, /團隊成員「前端阿明」/)
  assert.ok(claude.indexOf('只用 Tailwind token') < claude.indexOf('測試用 makeRepo'), 'the instruction comes before the experience')
  const pluginDir = path.join(storeDir, 'agents', agent.id, 'plugin')
  assert.ok(claude.includes(`--plugin-dir '${pluginDir.replace(/\\/g, '/')}'`))
  assert.ok(fs.existsSync(path.join(pluginDir, 'skills', 'ui-check', 'SKILL.md')))

  const codexCard = await backlogCard(projectPath, { title: 'X', agentCli: 'codex' })
  await dispatched(core, { agentId: agent.id, taskId: codexCard.id })
  const codex = sessions.starts.find((s) => s.key === codexCard.id).command
  const codexHome = path.join(storeDir, 'agents', agent.id, 'codex-home')
  assert.ok(codex.includes(`CODEX_HOME='${codexHome.replace(/\\/g, '/')}'`))
  assert.ok(fs.existsSync(path.join(codexHome, 'skills', 'ui-check', 'SKILL.md')))
  assert.match(codex, /只用 Tailwind token/)

  core.handlers['agents:update']({ agentId: agent.id, instructions: '改用 CSS modules' })
  const plain = await backlogCard(projectPath, { title: 'P' })
  await dispatched(core, { agentId: agent.id, taskId: plain.id })
  assert.match(sessions.starts.find((s) => s.key === plain.id).command, /改用 CSS modules/)

  const other = await backlogCard(projectPath, { title: 'Nobody' })
  await core.handlers['vibeflow:startTask'](other.id)
  assert.doesNotMatch(sessions.starts.find((s) => s.key === other.id).command, /團隊成員/)
})

test('AC-14 / AC-15 / AC-17: a member session runs in the picked folder with the member, one at a time, and remembers the pick', async (t) => {
  const { core, sessions } = setup(t)
  getStore().set('terminals', [])
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: '阿明', instructions: '只用 Tailwind token' })
  commitVersion(storeDir, agent.id, {
    experience: '測試用 makeRepo', skills: { 'ui-check': { 'SKILL.md': '---\nname: ui-check\ndescription: check ui\n---\nlook\n' } },
    source: { kind: 'user' }, summary: 's',
  })

  const { sessionKey } = await core.handlers['agents:openSession']({ agentId: agent.id, projectPath, agentCli: 'claude', model: 'haiku' })
  const start = sessions.starts.find((s) => s.key === sessionKey)
  assert.equal(start.cwd, projectPath)
  assert.match(start.command, /^claude /, 'no board environment: the session is not a card')
  assert.match(start.command, /團隊成員「阿明」/)
  assert.match(start.command, /測試用 makeRepo/)
  assert.match(start.command, /--model haiku/)
  assert.ok(start.command.includes(`--plugin-dir '${path.join(storeDir, 'agents', agent.id, 'plugin').replace(/\\/g, '/')}'`))
  assert.doesNotMatch(start.command, /--session-id|--dangerously-skip-permissions| -- '/)
  assert.ok(start.command.endsWith('; exec "$SHELL" -l'))
  const saved = state(core).terminals.find((x) => x.sessionKey === sessionKey)
  assert.deepEqual([saved.memberId, saved.projectPath, saved.title], [agent.id, projectPath, `阿明 · ${path.basename(projectPath)}`])
  assert.deepEqual(state(core).agents[0].sessionDefaults, { projectPath, agentCli: 'claude', model: 'haiku' })

  await assert.rejects(core.handlers['agents:openSession']({ agentId: agent.id, projectPath, agentCli: 'claude' }), { code: 'SESSION_OPEN' })
  await assert.rejects(core.handlers['agents:openSession']({ agentId: agent.id, projectPath, agentCli: 'claude', model: 'x; rm -rf ~' }), { code: 'INVALID_REQUEST' })
  await assert.rejects(core.handlers['agents:openSession']({ agentId: agent.id, projectPath: 'relative', agentCli: 'claude' }), { code: 'INVALID_REQUEST' })

  // A page attaching to the session keeps it the member's.
  await core.handlers['terminal:start']({ sessionKey, projectPath })
  assert.equal(state(core).terminals.find((x) => x.sessionKey === sessionKey).memberId, agent.id)

  await core.handlers['pty:kill'](sessionKey)
  assert.equal(state(core).terminals.some((x) => x.memberId === agent.id), false)
  const codex = await core.handlers['agents:openSession']({ agentId: agent.id, projectPath, agentCli: 'codex' })
  const codexStart = sessions.starts.find((s) => s.key === codex.sessionKey).command
  assert.ok(codexStart.includes(`CODEX_HOME='${path.join(storeDir, 'agents', agent.id, 'codex-home').replace(/\\/g, '/')}'`))
  assert.doesNotMatch(codexStart, /--model/)
  assert.deepEqual(state(core).agents[0].sessionDefaults, { projectPath, agentCli: 'codex' })
})

test('AC-16 / removing a member: its session stays open, no longer the member\'s, and nothing is looked back on', async (t) => {
  const { runner, calls } = fakeRetroRunner([])
  const { core } = setup(t, { agentRunner: runner })
  getStore().set('terminals', [])
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W', instructions: 'x' })
  const { sessionKey } = await core.handlers['agents:openSession']({ agentId: agent.id, projectPath, agentCli: 'claude' })
  await core.handlers['pty:kill'](sessionKey)
  const again = await core.handlers['agents:openSession']({ agentId: agent.id, projectPath, agentCli: 'claude' })
  await core.handlers['agents:remove'](agent.id)
  const kept = state(core).terminals.find((x) => x.sessionKey === again.sessionKey)
  assert.ok(kept)
  assert.equal(kept.memberId, undefined)
  assert.equal(kept.title, `W · ${path.basename(projectPath)}`)
  assert.equal(calls.length, 0)
})

/** A fake headless agent: answers retros in order and records what it was asked. */
function fakeRetroRunner(answers) {
  const calls = []
  let active = 0
  const runner = async (bin, args, input) => {
    // Taste scoring runs on the same Done cards (taste-loop D11) but is not a retro.
    if (input.startsWith('你是 VibeFlow 的品味')) return JSON.stringify({ result: '```json\n{"items":[]}\n```' })
    active++
    calls.push({ bin, args, input, concurrent: active })
    await new Promise((r) => setTimeout(r, 30))
    active--
    const next = answers.shift()
    if (next instanceof Error) throw next
    return JSON.stringify({ result: typeof next === 'string' ? next : JSON.stringify(next), is_error: false, usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } })
  }
  return { runner, calls }
}

async function until(check, what) {
  for (let i = 0; i < 200; i++) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  assert.fail(`timed out waiting for ${what}`)
}

async function finishCard(core, task, said) {
  const card = find(core, task.id)
  const dir = claudeProjectDir(home, card.worktreePath)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${executorSessionId(card.id, card.runId)}.jsonl`), [
    { type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: card.title } },
    { type: 'assistant', message: { content: [{ type: 'text', text: '用 fs.mkdtemp 建了 repo' }] } },
    { type: 'user', message: { role: 'user', content: said } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n')
  moveTo(core, task.id, 'done')
  await core.handlers['vibeflow:cleanupTask'](task.id)
}

test('AC-4 / AC-5: a member\'s card reaching Done is looked back on, and the next card carries what was learned', async (t) => {
  const { runner, calls } = fakeRetroRunner([{ changed: true, summary: '測試改用 makeRepo', changes: [{ op: 'addEntry', text: '測試一律用 makeRepo', reason: '使用者導正' }] }])
  const { core, sessions } = setup(t, { agentRunner: runner })
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: '阿明', instructions: '只做後端' })
  const first = await backlogCard(projectPath, { title: '補測試', model: 'haiku' })
  await dispatched(core, { agentId: agent.id, taskId: first.id })
  await finishCard(core, first, '測試一律用 makeRepo，不要自己 mkdtemp')

  await until(() => find(core, first.id).retro?.at, 'the retro')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].bin, 'claude')
  assert.ok(calls[0].args.includes('haiku'), 'the card\'s own model (D11)')
  assert.match(calls[0].input, /測試一律用 makeRepo，不要自己 mkdtemp/)
  assert.match(calls[0].input, /只做後端/)
  const seat = state(core).agents[0]
  assert.equal(seat.retro, undefined)
  assert.equal(seat.retroUsage.input, 10)
  assert.equal(seat.version, 1)
  assert.equal(seat.seenVersion, undefined, 'a retro\'s version is new to the person')
  assert.equal(find(core, first.id).retro.version, 1)
  const versions = listVersions(storeDir, agent.id)
  assert.deepEqual(versions.map((v) => [v.n, v.source.kind, v.source.taskId, v.summary]), [[1, 'retro', first.id, '測試改用 makeRepo']])

  const next = await backlogCard(projectPath, { title: '再補一個' })
  await dispatched(core, { agentId: agent.id, taskId: next.id })
  assert.match(sessions.starts.find((s) => s.key === next.id).command, /測試一律用 makeRepo/)
  await assert.rejects(Promise.resolve().then(() => core.handlers['agents:retro']({ agentId: agent.id, taskId: first.id })), { code: 'ALREADY_REVIEWED' })
})

test('AC-8: a failed retro keeps the experience and can be retried; two Done cards are looked back on one after the other', async (t) => {
  const { runner, calls } = fakeRetroRunner([
    new Error('usage limit'),
    { changed: true, summary: 'A', changes: [{ op: 'addEntry', text: 'A', reason: 'r' }] },
    { changed: true, summary: 'B', changes: [{ op: 'addEntry', text: 'B', reason: 'r' }] },
    { changed: true, summary: 'C', changes: [{ op: 'addEntry', text: 'C', reason: 'r' }] },
  ])
  const { core } = setup(t, { agentRunner: runner })
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W', maxConcurrent: 3 })
  const a = await backlogCard(projectPath, { title: 'A' })
  await dispatched(core, { agentId: agent.id, taskId: a.id })
  await finishCard(core, a, 'a')
  await until(() => state(core).agents[0].retro?.state === 'failed', 'the failure')
  assert.match(state(core).agents[0].retro.error, /usage limit/)
  assert.equal(listVersions(storeDir, agent.id).length, 0)
  assert.equal(find(core, a.id).retro.at, undefined)

  core.handlers['agents:retro']({ agentId: agent.id, taskId: a.id })
  await until(() => find(core, a.id).retro?.at, 'the retry')
  assert.equal(state(core).agents[0].retro, undefined)

  const b = await backlogCard(projectPath, { title: 'B' })
  const c = await backlogCard(projectPath, { title: 'C' })
  await dispatched(core, { agentId: agent.id, taskId: b.id })
  await dispatched(core, { agentId: agent.id, taskId: c.id })
  await Promise.all([finishCard(core, b, 'b'), finishCard(core, c, 'c')])
  await until(() => find(core, b.id).retro?.at && find(core, c.id).retro?.at, 'both retros')
  assert.ok(calls.every((call) => call.concurrent === 1), 'never two retros of one member at once')
  assert.match(calls[3].input, /- A\n- B/, 'the second builds on the first')
  assert.deepEqual(listVersions(storeDir, agent.id).map((v) => v.summary), ['A', 'B', 'C'])
})

test('AC-18 / AC-25: a tidy folds long experience into a skill, records each change, and leaves proposals for the person', async (t) => {
  const long = Array.from({ length: 30 }, (_, i) => `- Docker 條目 ${i} ${'x'.repeat(50)}`)
  const skillText = '---\nname: ci-docker\ndescription: Docker build 與 ECR\n---\n做法\n'
  const { runner, calls } = fakeRetroRunner([{
    changed: true,
    summary: '把 Docker 的條目收成 skill',
    changes: [{ op: 'mergeIntoSkill', name: 'ci-docker', content: skillText, entries: long.slice(0, 25), reason: '都是 Docker build' }],
    proposals: [{ kind: 'guard', guard: { type: 'command', match: 'pr-watch', reason: '系統會監聽 PR' }, quote: '不要開 pr-watch' }],
  }])
  const { core, sessions } = setup(t, { agentRunner: runner })
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: '阿明' })
  core.handlers['agents:setExperience']({ agentId: agent.id, experience: long.join('\n') })
  assert.equal(state(core).agents[0].tidyDue, true, 'over 1,500 characters waits for a tidy, and still saves (D24)')
  const card = await backlogCard(projectPath, { title: '補測試', model: 'haiku' })
  await dispatched(core, { agentId: agent.id, taskId: card.id })
  assert.match(sessions.starts.find((s) => s.key === card.id).command, /Docker 條目 29/, 'the whole experience still launches')

  core.handlers['agents:tidy'](agent.id)
  await assert.rejects(Promise.resolve().then(() => core.handlers['agents:tidy'](agent.id)), { code: 'RETRO_RUNNING' })
  await until(() => !state(core).agents[0].retro, 'the tidy')
  assert.equal(calls.length, 1)
  assert.ok(calls[0].args.includes('haiku'), 'the member\'s newest card\'s model')
  assert.ok(!calls[0].input.includes('卡片：'))
  const seat = state(core).agents[0]
  assert.equal(seat.tidyDue, undefined)
  assert.equal(seat.pendingProposals, 1)
  const versions = listVersions(storeDir, agent.id)
  const last = versions[versions.length - 1]
  assert.equal(last.source.kind, 'tidy')
  assert.deepEqual(last.changes.map((c) => [c.op, c.name, c.reason]), [['mergeIntoSkill', 'ci-docker', '都是 Docker build']])
  const profile = core.handlers['agents:profile'](agent.id)
  assert.equal(profile.experience.split('\n').length, 5)
  assert.deepEqual(profile.skills.map((x) => x.name), ['ci-docker'])
})

test('AC-20 / AC-22 / AC-23: a retro only proposes; an accepted guard reaches the next launch, a rejected one is not asked again', async (t) => {
  const guard = { type: 'command', match: 'pr-watch', reason: 'PR 由系統監聽' }
  const { runner, calls } = fakeRetroRunner([
    {
      changed: true,
      summary: '記下不要開 pr-watch',
      changes: [{ op: 'addEntry', text: '開工先讀 spec', reason: 'r' }],
      proposals: [
        { kind: 'guard', guard, quote: '不要開 pr-watch', instructionLine: '- 不要啟動 pr-watch' },
        { kind: 'guard', guard: { type: 'skill', match: 'address-review', reason: '回覆由使用者確認' }, quote: 'x' },
        { kind: 'promote', entry: '開工先讀 spec', text: '開工先讀 spec 與驗收條件', reason: '每張卡都適用' },
      ],
    },
    { changed: false, summary: '', proposals: [{ kind: 'guard', guard: { type: 'skill', match: 'address-review', reason: 'r' }, quote: 'x' }] },
  ])
  const { core, sessions } = setup(t, { agentRunner: runner })
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: '阿明', instructions: '只做後端\n- 不要啟動 pr-watch', maxConcurrent: 3 })
  const first = await backlogCard(projectPath, { title: '補測試' })
  await dispatched(core, { agentId: agent.id, taskId: first.id })
  await finishCard(core, first, '不要開 pr-watch')
  await until(() => find(core, first.id).retro?.at, 'the retro')

  let profile = core.handlers['agents:profile'](agent.id)
  assert.equal(profile.guards.length, 0, 'a retro never makes a guard itself')
  assert.equal(profile.codexEnforced, false)
  assert.equal(state(core).agents[0].pendingProposals, 3)
  const [guardProposal, skillProposal, promote] = profile.proposals
  assert.deepEqual(guardProposal.from, { taskId: first.id, title: '補測試' })

  profile = core.handlers['agents:resolveProposal']({ agentId: agent.id, id: guardProposal.id, accept: true, dropInstructionLine: true })
  assert.deepEqual(profile.guards.map((g) => [g.type, g.match, g.source.kind]), [['command', 'pr-watch', 'proposal']])
  assert.equal(readInstructions(storeDir, agent.id), '只做後端', 'the instruction line the guard replaces is gone')
  profile = core.handlers['agents:resolveProposal']({ agentId: agent.id, id: skillProposal.id, accept: false })
  profile = core.handlers['agents:resolveProposal']({ agentId: agent.id, id: promote.id, accept: true })
  assert.equal(readInstructions(storeDir, agent.id), '只做後端\n開工先讀 spec 與驗收條件')
  assert.equal(profile.experience, '', 'the promoted entry leaves the experience')
  assert.equal(profile.versions[profile.versions.length - 1].source.kind, 'user')
  assert.equal(state(core).agents[0].pendingProposals, undefined)

  const next = await backlogCard(projectPath, { title: '再一張' })
  await dispatched(core, { agentId: agent.id, taskId: next.id })
  const command = sessions.starts.find((s) => s.key === next.id).command
  const pluginDir = path.join(storeDir, 'agents', agent.id, 'plugin')
  assert.ok(command.includes(`--plugin-dir '${pluginDir.replace(/\\/g, '/')}'`), 'guards alone are enough for a member plugin')
  assert.ok(fs.existsSync(path.join(pluginDir, 'hooks', 'hooks.json')))
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(pluginDir, 'guards.json'), 'utf8')), [guard])
  assert.match(command, /下列動作會被系統擋下/)
  assert.match(command, /執行含「pr-watch」的指令：PR 由系統監聽/)

  const codexCard = await backlogCard(projectPath, { title: 'Codex', agentCli: 'codex' })
  await dispatched(core, { agentId: agent.id, taskId: codexCard.id })
  assert.match(sessions.starts.find((s) => s.key === codexCard.id).command, /執行含「pr-watch」的指令/, 'AC-24: Codex reads the guards in its prompt')

  await finishCard(core, next, 'ok')
  await until(() => find(core, next.id).retro?.at, 'the second retro')
  assert.match(calls[1].input, /使用者拒絕過的提議：\n- guard:skill:address-review/)
  assert.equal(core.handlers['agents:profile'](agent.id).proposals.length, 0, 'a turned-down proposal is not asked again')

  const saved = core.handlers['agents:saveGuard']({ agentId: agent.id, guard: { type: 'skill', match: 'pr-watch-skill', reason: '同上' } })
  const id = saved.guards[1].id
  core.handlers['agents:saveGuard']({ agentId: agent.id, guard: { id, type: 'skill', match: 'pr-watch-skill', reason: '改過' } })
  assert.equal(core.handlers['agents:profile'](agent.id).guards[1].reason, '改過')
  core.handlers['agents:deleteGuard']({ agentId: agent.id, id })
  assert.equal(core.handlers['agents:profile'](agent.id).guards.length, 1)
  assert.throws(() => core.handlers['agents:saveGuard']({ agentId: agent.id, guard: { type: 'command', match: 'ab', reason: 'r' } }), /至少 3/)
})

test('cards of no member, or of a removed one, are not looked back on', async (t) => {
  const { runner, calls } = fakeRetroRunner([])
  const { core } = setup(t, { agentRunner: runner })
  const projectPath = await repo(t)
  const plain = await backlogCard(projectPath, { title: 'plain' })
  await core.handlers['vibeflow:startTask'](plain.id)
  await finishCard(core, plain, 'x')
  const { agent } = await core.handlers['agents:create']({ name: 'Gone' })
  const card = await backlogCard(projectPath, { title: 'orphan' })
  await dispatched(core, { agentId: agent.id, taskId: card.id })
  await core.handlers['agents:remove'](agent.id)
  await finishCard(core, card, 'y')
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(calls.length, 0)
  assert.equal(find(core, plain.id).retro, undefined)
})

test('AC-6 / AC-7: a person edits the experience and skills, rolls back, and every change is a version', async (t) => {
  const { core } = setup(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W' })
  const id = agent.id
  let profile = core.handlers['agents:setExperience']({ agentId: id, experience: '- 我寫的' })
  assert.equal(profile.version, 1)
  profile = core.handlers['agents:saveSkill']({ agentId: id, name: 'notes', content: '---\nname: notes\ndescription: n\n---\nx\n' })
  assert.deepEqual(profile.skills.map((s) => [s.name, s.by]), [['notes', 'user']])
  assert.throws(() => core.handlers['agents:saveSkill']({ agentId: id, name: 'Bad', content: 'x' }), { code: 'INVALID_REQUEST' })
  assert.throws(() => core.handlers['agents:saveSkill']({ agentId: id, name: 'bad', content: 'no frontmatter' }), { code: 'INVALID_REQUEST' })
  profile = core.handlers['agents:rollback']({ agentId: id, n: 1 })
  assert.equal(profile.version, 3)
  assert.equal(profile.skills.length, 0)
  assert.deepEqual(profile.versions.map((v) => v.source.kind), ['user', 'user', 'rollback'])
  assert.equal(core.handlers['agents:version']({ agentId: id, n: 2 }).skills.notes['SKILL.md'].includes('name: notes'), true)
  assert.throws(() => core.handlers['agents:version']({ agentId: id, n: 9 }), { code: 'NOT_FOUND' })
  assert.throws(() => core.handlers['agents:deleteSkill']({ agentId: id, name: 'notes' }), { code: 'NOT_FOUND' })

  assert.equal(state(core).agents[0].version, 3)
  assert.equal(state(core).agents[0].seenVersion, 3, 'a person\'s own edit counts as seen')
  getStore().set('agents', state(core).agents.map((s) => ({ ...s, seenVersion: 1 })))
  core.handlers['agents:markSeen'](id)
  assert.equal(state(core).agents[0].seenVersion, 3)

  getStore().set('agents', state(core).agents.map((s) => ({ ...s, retro: { state: 'running', taskId: 'x' } })))
  assert.throws(() => core.handlers['agents:setExperience']({ agentId: id, experience: 'y' }), { code: 'RETRO_RUNNING' })
})

test('AC-10 via handlers: export, preview with a warning-worthy skill, and import under a free name', async (t) => {
  const { core } = setup(t)
  const { agent } = await core.handlers['agents:create']({ name: '阿明', instructions: '只做前端' })
  core.handlers['agents:saveSkill']({ agentId: agent.id, name: 'tool', content: '---\nname: tool\ndescription: t\n---\n' })
  const { text, names } = core.handlers['agents:export']({ agentIds: [agent.id] })
  assert.deepEqual(names, ['阿明'])
  const [preview] = await core.handlers['agents:importPreview'](text)
  assert.equal(preview.suggestedName, '阿明 (2)')
  await assert.rejects(Promise.resolve().then(() => core.handlers['agents:importPreview']('{}')), { code: 'INVALID_BUNDLE' })
  const { imported } = core.handlers['agents:import']({ text, picks: [{ index: 0, name: preview.suggestedName }] })
  assert.equal(state(core).agents.length, 2)
  const profile = core.handlers['agents:profile'](imported[0])
  assert.equal(profile.instructions, '只做前端')
  assert.deepEqual(profile.skills.map((s) => s.name), ['tool'])
})

test('D30: a host that starts on a member with many versions keeps only the newest', async (t) => {
  const { core } = setup(t)
  const { agent } = await core.handlers['agents:create']({ name: '阿華' })
  const versions = path.join(storeDir, 'agents', agent.id, 'versions')
  fs.mkdirSync(versions, { recursive: true })
  for (let n = 1; n <= 8; n++) {
    fs.writeFileSync(path.join(versions, `${n}.json`), JSON.stringify({ n, at: n, source: { kind: 'user' }, summary: '', experience: '', skills: {}, changedSkills: [] }))
  }
  const restarted = createCore({ sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9', homeDir: home, prStatus: async () => null })
  t.after(() => restarted.shutdown())
  assert.deepEqual(fs.readdirSync(versions).map((f) => Number(f.slice(0, -5))).sort((a, b) => a - b), [4, 5, 6, 7, 8])
})

test('D24: a host that starts on member files written elsewhere shows their proposals and a due tidy', async (t) => {
  const { core } = setup(t)
  const { agent } = await core.handlers['agents:create']({ name: '阿華' })
  const folder = path.join(storeDir, 'agents', agent.id)
  fs.mkdirSync(folder, { recursive: true })
  fs.writeFileSync(path.join(folder, 'experience.md'), Array.from({ length: 40 }, (_, i) => `- 條目 ${i} ${'y'.repeat(50)}`).join('\n'))
  fs.writeFileSync(path.join(folder, 'proposals.json'), JSON.stringify({
    pending: [{ id: 'p1', at: 1, from: { tidy: true }, kind: 'promote', entry: '- 條目 0', text: '條目 0', reason: '常用' }],
    rejected: [],
  }))
  const seats = getStore().get('agents')
  const restarted = createCore({ sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9', homeDir: home, prStatus: async () => null })
  t.after(() => restarted.shutdown())
  assert.deepEqual(seats.map((s) => [s.tidyDue, s.pendingProposals]), [[undefined, undefined]])
  const seat = state(restarted).agents[0]
  assert.equal(seat.tidyDue, true)
  assert.equal(seat.pendingProposals, 1)
})
