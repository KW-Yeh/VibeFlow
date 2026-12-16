import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  agentCrewBusyCards,
  agentCrewBusyMessage,
  agentCrewEnabled,
} from '../packages/core/src/agent-crew.ts'
import { createCore } from '../packages/core/src/service.ts'
import { EventBus } from '../packages/core/src/events.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { getStore } from '../packages/core/src/store.ts'
import { createTaskFromInput } from '../packages/core/src/tasks.ts'
import { readInstructions } from '../packages/core/src/agent-members.ts'
import { setTaskStatus } from '../packages/core/src/status-tags.ts'
import { taskStatus } from '../packages/core/src/status-keys.ts'
import { makeRepo } from './support/repo.mjs'
import { dispatched, settle } from './support/launch.mjs'

const card = (id, extra = {}) => ({ id, title: `card ${id}`, ...extra })
const board = (cols = {}) => ({ backlog: [], in_progress: [], done: [], ...cols })

test('agentCrewEnabled: only an explicit true turns the Agent page on', () => {
  assert.equal(agentCrewEnabled({}), false)
  assert.equal(agentCrewEnabled({ settings: {} }), false)
  assert.equal(agentCrewEnabled({ settings: { agentCrew: {} } }), false)
  assert.equal(agentCrewEnabled({ settings: { agentCrew: { enabled: false } } }), false)
  assert.equal(agentCrewEnabled({ settings: { agentCrew: { enabled: true } } }), true)
})

test('agentCrewBusyCards: pipeline cards not Done or ended, and In Progress member cards', () => {
  const cards = agentCrewBusyCards(board({
    backlog: [
      card('wait', { pipeline: { phase: 'running' } }),
      card('left-over', { agentId: 'm1' }),
      card('plain'),
    ],
    in_progress: [
      card('flow', { agentId: 'm1', pipeline: { phase: 'gate' } }),
      card('member', { agentId: 'm2' }),
      card('skin', { agentId: 'm2', role: 'skin' }),
      card('over', { pipeline: { phase: 'ended' } }),
      card('manual'),
    ],
    done: [card('finished', { agentId: 'm1', pipeline: { phase: 'running' } })],
  }))
  assert.deepEqual(cards.map((c) => c.id).sort(), ['flow', 'member', 'wait'])
})

test('agentCrewBusyMessage lists up to five titles and counts the rest', () => {
  const titles = (n) => Array.from({ length: n }, (_, i) => ({ title: `T${i + 1}` }))
  assert.equal(agentCrewBusyMessage(titles(2)), '還有 2 張卡在進行：T1、T2。先完成或停止流程再關閉')
  assert.equal(agentCrewBusyMessage(titles(7)), '還有 7 張卡在進行：T1、T2、T3、T4、T5，等 2 張。先完成或停止流程再關閉')
})

test('AC-9: settings.agentCrew.enabled is read only by agentCrewEnabled and the one-time migration', () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const allowed = new Set(['packages/core/src/agent-crew.ts', 'packages/core/src/store.ts'])
  const readers = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`
      if (entry.isDirectory()) { if (!['node_modules', '.next'].includes(entry.name)) walk(rel); continue }
      if (!/\.(ts|tsx)$/.test(entry.name) || allowed.has(rel)) continue
      const lines = fs.readFileSync(path.join(root, rel), 'utf8').split('\n')
      lines.forEach((line, i) => { if (/agentCrew\??\.enabled/.test(line) && !line.includes('must be a boolean')) readers.push(`${rel}:${i + 1}`) })
    }
  }
  for (const dir of ['packages', 'renderer']) walk(dir)
  assert.deepEqual(readers, [])
})

// --- handlers ---

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-crew-off-'))
const workstation = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-crew-off-ws-'))
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-crew-off-home-'))
setPlatform(createNodePlatform({ userDataDir: storeDir, sourceRoot: repoRoot }))
getStore().set('settings', { autoMode: true, workstationPath: workstation, agentCrew: { enabled: true } })

test.after(() => {
  for (const dir of [storeDir, workstation, home]) fs.rmSync(dir, { recursive: true, force: true })
})

function fakeSessions() {
  const alive = new Set()
  return {
    kind: 'pty', starts: [], alive,
    async start(key, opts) { this.starts.push({ key, ...opts }); alive.add(key); return { pid: 1, scrollback: null } },
    write() {}, resize() {},
    async kill(key) { alive.delete(key) },
    async isAlive(key) { return alive.has(key) },
    scrollback: () => null, discardScrollback() {},
    async list() { return Array.from(alive) },
    shutdown() {},
  }
}

function setup(t, extra = {}) {
  getStore().set('agents', [])
  getStore().set('board', { backlog: [], in_progress: [], done: [] })
  getStore().set('release', { enabled: false })
  getStore().set('batches', [])
  getStore().set('reports', [])
  setCrew(true)
  const sessions = fakeSessions()
  const core = createCore({ sessions, bus: new EventBus(), version: '9.9.9', homeDir: home, prStatus: async () => null, quotaProbe: async () => true, ...extra })
  t.after(() => core.shutdown())
  return { core, sessions }
}

function setCrew(enabled) {
  getStore().set('settings', { ...getStore().get('settings'), agentCrew: { enabled } })
}

const state = (core) => core.handlers['vibeflow:getState']()
const find = (core, id) => ['backlog', 'in_progress', 'done'].flatMap((c) => state(core).board[c]).find((x) => x.id === id)

async function repo(t) {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  return projectPath
}

async function backlogCard(projectPath, extra = {}) {
  const { task } = await createTaskFromInput({ projectPath, title: 'Card', ...extra })
  return task
}

function moveTo(core, id, column) {
  const board = state(core).board
  const moved = find(core, id)
  const next = { backlog: [], in_progress: [], done: [] }
  for (const c of Object.keys(next)) next[c] = board[c].filter((x) => x.id !== id)
  next[column] = [moved, ...next[column]]
  return core.handlers['vibeflow:setBoard'](next)
}

const code = (c) => (err) => err.code === c

test('AC-3 / AC-8: while off, dispatch, pipeline start, retro and tidy are refused and nothing changes; turning it on again finds the member as it was', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W', instructions: '只做後端' })
  const one = await backlogCard(projectPath, { title: 'One' })
  const done = await backlogCard(projectPath, { title: 'Old' })
  moveTo(core, done.id, 'done')
  setCrew(false)
  const before = JSON.stringify({ board: state(core).board, agents: state(core).agents })

  await assert.rejects(core.handlers['agents:dispatch']({ agentId: agent.id, taskId: one.id }), code('AGENT_CREW_OFF'))
  await assert.rejects(core.handlers['pipeline:start']({ taskId: one.id, stages: ['implement'], config: {} }), code('AGENT_CREW_OFF'))
  assert.throws(() => core.handlers['agents:retro']({ agentId: agent.id, taskId: done.id }), code('AGENT_CREW_OFF'))
  assert.throws(() => core.handlers['agents:tidy'](agent.id), code('AGENT_CREW_OFF'))
  assert.match((await core.handlers['agents:dispatch']({ agentId: agent.id, taskId: one.id }).catch((e) => e)).message, /Agent 頁已關閉/)

  assert.equal(JSON.stringify({ board: state(core).board, agents: state(core).agents }), before)
  assert.equal(readInstructions(storeDir, agent.id), '只做後端')

  setCrew(true)
  const result = await dispatched(core, { agentId: agent.id, taskId: one.id })
  assert.equal(result.task.agentId, agent.id)
})

test('AC-4: while off, a member\'s card reaching Done is not looked back on', async (t) => {
  const calls = []
  const { core } = setup(t, { agentRunner: async (...args) => { calls.push(args); return '{}' } })
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W' })
  const one = await backlogCard(projectPath, { title: 'One' })
  await dispatched(core, { agentId: agent.id, taskId: one.id })
  setCrew(false)
  moveTo(core, one.id, 'done')
  await core.handlers['vibeflow:cleanupTask'](one.id)
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(find(core, one.id).retro, undefined)
  assert.equal(state(core).agents[0].retro, undefined)
  assert.equal(calls.length, 0)
})

test('AC-5: while off, the night shift sends out ordinary cards and marks a member\'s card stuck with the reason', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W' })
  core.handlers['vibeflow:setSettings']({ autonomous: { concurrency: 2 } })
  const member = await backlogCard(projectPath, { title: 'Member card', agentId: agent.id })
  const plain = await backlogCard(projectPath, { title: 'Plain card' })
  for (const c of [member, plain]) setTaskStatus(getStore(), { taskId: c.id, status: 'ready', source: 'user' })
  setCrew(false)

  core.handlers['vibeflow:setRelease']({ enabled: true })
  await settle(() => sessions.alive.has(plain.id) && taskStatus(find(core, member.id)) === 'stuck', 'the night shift to settle')
  assert.equal(find(core, plain.id) && state(core).board.in_progress.some((x) => x.id === plain.id), true)
  assert.match(find(core, member.id).statusNote.reason, /AGENT_CREW_OFF|Agent 頁已關閉/)
  assert.equal(sessions.alive.has(member.id), false)
})

test('AC-5: while off, the night shift does not release a pipeline card scheduled for tonight', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const flow = await backlogCard(projectPath, { title: 'Flow card' })
  const plain = await backlogCard(projectPath, { title: 'Plain card' })
  const board = state(core).board
  getStore().set('board', { ...board, backlog: board.backlog.map((x) => (x.id === flow.id ? { ...x, pipeline: { phase: 'scheduled', stages: ['implement'] } } : x)) })
  for (const c of [flow, plain]) setTaskStatus(getStore(), { taskId: c.id, status: 'ready', source: 'user' })
  setCrew(false)

  core.handlers['vibeflow:setRelease']({ enabled: true })
  await settle(() => sessions.alive.has(plain.id) && taskStatus(find(core, flow.id)) === 'stuck', 'the night shift to settle')
  assert.match(find(core, flow.id).statusNote.reason, /Agent 頁已關閉/)
  assert.equal(sessions.alive.has(flow.id), false)
})

test('AC-6: switching off is refused while a member runs a card or a pipeline card is not over, and the answer names the cards', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W' })
  const one = await backlogCard(projectPath, { title: 'Running one' })
  await dispatched(core, { agentId: agent.id, taskId: one.id })

  const refused = () => core.handlers['vibeflow:setSettings']({ agentCrew: { enabled: false } })
  assert.throws(refused, (err) => err.code === 'AGENT_CREW_BUSY' && err.message.includes('Running one'))
  assert.equal(state(core).settings.agentCrew.enabled, true)

  moveTo(core, one.id, 'done')
  const leftover = await backlogCard(projectPath, { title: 'Back in Backlog', agentId: agent.id })
  assert.ok(find(core, leftover.id).agentId, 'a failed start leaves the member on a Backlog card')
  const board = state(core).board
  getStore().set('board', { ...board, backlog: board.backlog.map((x) => (x.id === leftover.id ? { ...x, pipeline: { phase: 'running' } } : x)) })
  assert.throws(refused, code('AGENT_CREW_BUSY'))

  getStore().set('board', { ...board, backlog: board.backlog.map((x) => (x.id === leftover.id ? { ...x, pipeline: { phase: 'ended' } } : x)) })
  refused()
  assert.equal(state(core).settings.agentCrew.enabled, false, 'a Backlog card that only keeps a member does not hold the page open')
  assert.equal(state(core).agents.length, 1, 'switching off keeps the members')
})

test('AC-6: writing false again while already off is not a switch-off and is never refused', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'W' })
  const one = await backlogCard(projectPath, { title: 'One' })
  await dispatched(core, { agentId: agent.id, taskId: one.id })
  setCrew(false)
  core.handlers['vibeflow:setSettings']({ agentCrew: { enabled: false } })
  assert.equal(state(core).settings.agentCrew.enabled, false)
})
