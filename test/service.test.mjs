import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createCore } from '../packages/core/src/service.ts'
import { EventBus } from '../packages/core/src/events.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { findTask, getStore, getStoreAtPath, listTerminals, setBoard, updateTask } from '../packages/core/src/store.ts'
import { createTaskFromInput } from '../packages/core/src/tasks.ts'
import { executorSessionId } from '../packages/core/src/launch.ts'
import { agentArtifactsPath } from '../packages/core/src/artifacts.ts'
import { claudeProjectDir } from '../packages/core/src/progress-tracker.ts'
import { makeNpmRepo } from './support/npm.mjs'
import { exists, git, makeRepo, writeFile } from './support/repo.mjs'
import { removeSync } from './support/tmp.mjs'

/** A SessionBackend that records what core asked of it. */
function fakeSessions() {
  const alive = new Set()
  return {
    kind: 'pty',
    starts: [],
    writes: [],
    killed: [],
    discarded: [],
    alive,
    async start(key, opts) {
      this.starts.push({ key, ...opts })
      alive.add(key)
      return { pid: 1, scrollback: null }
    },
    write(key, data) {
      this.writes.push({ key, data })
    },
    resize() {},
    async kill(key) {
      this.killed.push(key)
      alive.delete(key)
    },
    async isAlive(key) {
      return alive.has(key)
    },
    scrollback: () => null,
    discardScrollback(key) { this.discarded.push(key) },
    async list() {
      return Array.from(alive)
    },
    shutdown() {},
  }
}

/**
 * One store for the whole file: core reads it through the platform, which is
 * process-wide. Its workstation root is a throwaway directory.
 */
const storeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-service-'))
const workstation = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-service-ws-'))
setPlatform(createNodePlatform({ userDataDir: storeDir }))
getStore().set('settings', { autoMode: true, workstationPath: workstation })

test.after(() => removeSync(storeDir, workstation))

async function coreWithTask(t, { coreOptions = {}, task: taskInput = {} } = {}) {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const sessions = fakeSessions()
  const bus = new EventBus()
  // A continuation brief asks for the card's PR; no test should run the real `gh` in a worktree.
  const core = createCore({ sessions, bus, version: '9.9.9', prStatus: async () => null, ...coreOptions })
  // pty:start watches the worktree for sub-agent files; stop it with the test.
  t.after(() => core.shutdown())
  const { task } = await core.handlers['vibeflow:createTask']({
    title: 'Service card',
    description: 'check the launch',
    projectPath,
    baseBranch: null,
    agentCli: 'claude',
    ...taskInput,
  })
  return { core, sessions, bus, task }
}

test('terminal file handlers resolve session directories and only open on request', async (t) => {
  const { core, task } = await coreWithTask(t)
  const opened = []
  setPlatform({ ...createNodePlatform({ userDataDir: storeDir }), openPath: async (target) => { opened.push(target); return '' } })
  t.after(() => setPlatform(createNodePlatform({ userDataDir: storeDir })))
  await fs.writeFile(path.join(task.projectPath, 'preview.txt'), 'terminal preview')
  const key = 'terminal_01234567-89ab-4cde-8012-3456789abcde'
  await core.handlers['terminal:start']({ sessionKey: key, taskId: task.id })
  const request = { sessionKey: key, path: './preview.txt' }
  assert.equal((await core.handlers['terminal:readFile'](request)).text, 'terminal preview')
  assert.deepEqual(opened, [])
  assert.deepEqual(await core.handlers['terminal:existingFiles']({ sessionKey: key, paths: ['./preview.txt', './nope.txt'] }), ['./preview.txt'])
  await assert.rejects(async () => core.handlers['terminal:existingFiles']({ sessionKey: key, paths: './preview.txt' }))
  await assert.rejects(async () => core.handlers['terminal:existingFiles']({ sessionKey: 'standalone:missing', paths: [] }))
  assert.deepEqual(await core.handlers['terminal:openFile'](request), { ok: true })
  assert.deepEqual(opened, [path.join(task.projectPath, 'preview.txt')])
  assert.equal((await core.handlers['terminal:openFile']({ ...request, path: '.' })).ok, false)
  assert.equal(opened.length, 1)
  await assert.rejects(async () => core.handlers['terminal:readFile']({ ...request, sessionKey: 'standalone:missing' }))
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const running = core.handlers['vibeflow:getState']().board.backlog.find((item) => item.id === task.id)
  await fs.writeFile(path.join(running.worktreePath, 'preview.txt'), 'worktree preview')
  assert.equal((await core.handlers['terminal:readFile']({ sessionKey: task.id, path: './preview.txt' })).text, 'worktree preview')
  setPlatform({ ...createNodePlatform({ userDataDir: storeDir }), openPath: async () => 'OS refused' })
  assert.deepEqual(await core.handlers['terminal:openFile'](request), { ok: false, message: 'OS refused' })
})

test('an agent launch is built by core from the task, not sent by the frontend', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  await core.handlers['pty:start']({
    taskId: task.id,
    launch: {},
    // Anything a client tries to smuggle in is ignored.
    cwd: '/etc',
    command: 'rm -rf /',
  })
  const [start] = sessions.starts
  const launched = core.handlers['vibeflow:getState']().board.backlog.find((t2) => t2.id === task.id)
  assert.equal(start.key, task.id)
  assert.ok(launched.worktreePath, 'the launch provisioned the worktree')
  assert.equal(start.cwd, launched.worktreePath)
  const artifactsDir = agentArtifactsPath(launched.workspacePath, launched.worktreePath)
  assert.equal(await exists(path.join(artifactsDir, 'scratch')), true)
  const shellArtifactsDir = artifactsDir.replace(/\\/g, '/')
  assert.ok(start.command.includes(`VIBEFLOW_ARTIFACTS_DIR='${shellArtifactsDir}'`))
  assert.ok(start.command.includes(`VIBEFLOW_SCRATCH_DIR='${shellArtifactsDir}/scratch'`))
  assert.ok(!start.command.includes('Artifact 設定'))
  assert.match(start.command, /^export VIBEFLOW_TASK_ID=/)
  assert.match(start.command, /claude --session-id [0-9a-f-]{36} /)
  assert.ok(!start.command.includes('rm -rf'))
  assert.ok(!start.command.endsWith('\r'), 'the typing CR is stripped for -c')
})

test('a shell start has no command', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  await core.handlers['pty:start']({ taskId: task.id, sessionKey: `${task.id}:2` })
  assert.equal(sessions.starts[1].command, undefined)
})

test('a launch tells every frontend to clear that terminal; a shell beside it does not', async (t) => {
  const { core, bus, task } = await coreWithTask(t)
  const resets = []
  bus.on((channel, payload) => { if (channel === 'pty:reset') resets.push(payload.sessionKey) })
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  await core.handlers['pty:start']({ taskId: task.id, sessionKey: `${task.id}:2` })
  assert.deepEqual(resets, [task.id])
})

test('a shell is refused before the card has a worktree, never run in the project checkout', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  await assert.rejects(core.handlers['pty:start']({ taskId: task.id }), /還沒有 worktree/)
  assert.equal(sessions.starts.length, 0)
})

test('Backlog standalone terminals stay in the project without provisioning and release on close', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  const sessionKey = 'terminal_12345678-1234-1234-1234-123456789abc'
  await core.handlers['terminal:start']({ sessionKey, taskId: task.id })
  assert.equal(sessions.starts[0].cwd, task.projectPath)
  assert.equal(sessions.starts[0].command, undefined)
  assert.equal(task.worktreePath ?? null, null)
  core.handlers['pty:input']({ sessionKey, data: 'pwd\r' })
  assert.deepEqual(sessions.writes, [{ key: sessionKey, data: 'pwd\r' }])
  await core.handlers['pty:kill'](sessionKey)
  assert.deepEqual(sessions.killed, [sessionKey])
  assert.deepEqual(sessions.discarded, [sessionKey])
  assert.throws(() => core.handlers['pty:input']({ sessionKey, data: 'x' }), { code: 'INVALID_REQUEST' })
})

test('running-card standalone terminals use the branch worktree', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: [task], done: [] })
  const sessionKey = 'terminal_dddddddd-dddd-dddd-dddd-dddddddddddd'
  await core.handlers['terminal:start']({ sessionKey, taskId: task.id })
  const running = cardIn(core, 'in_progress', task.id)
  assert.ok(running.worktreePath)
  assert.equal(sessions.starts[0].cwd, running.worktreePath)
  assert.notEqual(sessions.starts[0].cwd, task.projectPath)
  assert.equal(sessions.starts[0].command, undefined)
})

test('completed-card standalone terminals use the project after worktree cleanup', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: [], done: [task] })
  await core.handlers['terminal:start']({
    sessionKey: 'terminal_eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee', taskId: task.id,
  })
  assert.equal(sessions.starts[0].cwd, task.projectPath)
  assert.equal(cardIn(core, 'done', task.id).worktreePath, undefined)
})

test('standalone terminals keep their opening order, the 終端機 page has no layout, and layout:set takes card ids only', async (t) => {
  const { core, task } = await coreWithTask(t)
  const a = 'terminal_a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1'
  const b = 'terminal_b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2'
  const c = 'terminal_c3c3c3c3-c3c3-4c3c-8c3c-c3c3c3c3c3c3'
  for (const key of [a, b, c]) await core.handlers['terminal:start']({ sessionKey: key, projectPath: task.projectPath })
  const keys = () => core.handlers['vibeflow:getState']().terminals.map((x) => x.sessionKey).filter((k) => [a, b, c].includes(k))
  assert.deepEqual(keys(), [a, b, c])
  assert.equal('page' in core.handlers['vibeflow:getState']().terminalLayouts, false)
  assert.throws(() => core.handlers['layout:set']({ scope: 'page', cells: [{ sessionKey: a, group: 0, cell: 0, span: 'one' }] }), { code: 'INVALID_REQUEST' })
  assert.throws(() => core.handlers['layout:set']({ scope: task.id, cells: [] }), { code: 'INVALID_REQUEST' })
  assert.throws(() => core.handlers['layout:set']({ scope: task.id, cells: [{ sessionKey: a, group: 0, cell: 0, span: 'all' }] }), { code: 'INVALID_REQUEST' })
  await core.handlers['pty:kill'](a)
  assert.deepEqual(keys(), [b, c])
})

test('standalone terminals accept an existing absolute folder and reject invalid requests', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  const sessionKey = 'terminal_aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  await core.handlers['terminal:start']({ sessionKey, projectPath: task.projectPath })
  assert.equal(sessions.starts[0].cwd, task.projectPath)
  await assert.rejects(core.handlers['terminal:start']({ sessionKey: 'bad', projectPath: task.projectPath }), { code: 'INVALID_REQUEST' })
  await assert.rejects(core.handlers['terminal:start']({ sessionKey: 'terminal_bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', projectPath: path.join(task.projectPath, 'missing') }), { code: 'INVALID_REQUEST' })
  await assert.rejects(core.handlers['terminal:start']({ sessionKey: 'terminal_cccccccc-cccc-cccc-cccc-cccccccccccc', taskId: task.id, projectPath: task.projectPath }), { code: 'INVALID_REQUEST' })
})

test('a standalone terminal without a task or folder opens in the home directory', async (t) => {
  const { core, sessions } = await coreWithTask(t)
  const sessionKey = 'terminal_f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f3f3'
  const recentBefore = getStore().get('recentProjects')
  await core.handlers['terminal:start']({ sessionKey })
  assert.equal(sessions.starts[0].cwd, os.homedir())
  const state = core.handlers['vibeflow:getState']()
  assert.deepEqual(state.terminals.find((e) => e.sessionKey === sessionKey), { sessionKey, title: '~' })
  assert.deepEqual(getStore().get('recentProjects'), recentBefore, 'the home directory is not a recent project')
})

test('standalone terminals are listed in the store until closed, and keep their title', async (t) => {
  const { core, task } = await coreWithTask(t)
  const sessionKey = 'terminal_f0f0f0f0-f0f0-f0f0-f0f0-f0f0f0f0f0f0'
  await core.handlers['terminal:start']({ sessionKey, projectPath: task.projectPath })
  const entry = () => core.handlers['vibeflow:getState']().terminals.find((e) => e.sessionKey === sessionKey)
  assert.deepEqual(entry(), { sessionKey, title: path.basename(task.projectPath), projectPath: task.projectPath })
  core.handlers['terminal:rename']({ sessionKey, title: '  build  ' })
  assert.equal(entry().title, 'build')
  core.handlers['terminal:rename']({ sessionKey, title: '   ' })
  assert.equal(entry().title, 'build', 'a blank title is ignored')
  await core.handlers['terminal:start']({ sessionKey, projectPath: task.projectPath })
  assert.equal(entry().title, 'build', 'a restart keeps the saved title')
  assert.throws(() => core.handlers['terminal:rename']({ sessionKey: 'terminal_missing', title: 'x' }), { code: 'INVALID_REQUEST' })
  await core.handlers['pty:kill'](sessionKey)
  assert.equal(entry(), undefined)
})

test('starting a running standalone pty again re-attaches instead of replacing the shell', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  const sessionKey = 'terminal_f1f1f1f1-f1f1-f1f1-f1f1-f1f1f1f1f1f1'
  await core.handlers['terminal:start']({ sessionKey, projectPath: task.projectPath })
  sessions.scrollback = () => 'earlier output'
  const again = await core.handlers['terminal:start']({ sessionKey, projectPath: task.projectPath, cols: 90, rows: 30 })
  assert.equal(sessions.starts.length, 1)
  assert.equal(again.attached, true)
  assert.equal(again.scrollback, 'earlier output')
})

test('a standalone terminal key cannot be reused for another directory', async (t) => {
  const { core, task } = await coreWithTask(t)
  const sessionKey = 'terminal_f2f2f2f2-f2f2-f2f2-f2f2-f2f2f2f2f2f2'
  await core.handlers['terminal:start']({ sessionKey, projectPath: task.projectPath })
  await assert.rejects(core.handlers['terminal:start']({ sessionKey, taskId: task.id }), { code: 'INVALID_REQUEST' })
})

test('closing a standalone terminal core never listed is a no-op, not an error', async (t) => {
  const { core, sessions } = await coreWithTask(t)
  const sessionKey = 'terminal_f6f6f6f6-f6f6-f6f6-f6f6-f6f6f6f6f6f6'
  await core.handlers['pty:kill'](sessionKey)
  assert.deepEqual(sessions.killed, [sessionKey])
  await assert.rejects(async () => core.handlers['pty:kill']('nope'), { code: 'INVALID_REQUEST' })
})

test('deleting a card closes the standalone terminals opened for it', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  const sessionKey = 'terminal_f3f3f3f3-f3f3-f3f3-f3f3-f3f3f3f3f3f3'
  await core.handlers['terminal:start']({ sessionKey, taskId: task.id })
  await core.handlers['vibeflow:deleteTask'](task.id)
  assert.ok(sessions.killed.includes(sessionKey))
  assert.equal(listTerminals().some((e) => e.sessionKey === sessionKey), false)
})

test('resuming a session that is still running re-attaches instead of relaunching', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  sessions.alive.add(task.id)
  await core.handlers['pty:start']({ taskId: task.id, launch: { resume: true } })
  assert.equal(sessions.starts[0].command, undefined)
  assert.equal(sessions.starts[0].fresh, false)
})

test('unknown tasks and foreign session keys are refused', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  await assert.rejects(core.handlers['pty:start']({ taskId: 'nope1234' }), { code: 'INVALID_REQUEST' })
  await assert.rejects(
    core.handlers['pty:start']({ taskId: task.id, sessionKey: 'other123:tab' }),
    { code: 'INVALID_REQUEST' }
  )
  assert.throws(() => core.handlers['pty:input']({ sessionKey: 'nope1234', data: 'x' }), {
    code: 'INVALID_REQUEST',
  })
  core.handlers['pty:input']({ sessionKey: `${task.id}:2`, data: 'ls\r' })
  assert.deepEqual(sessions.writes, [{ key: `${task.id}:2`, data: 'ls\r' }])
})

test('a board write can move cards but not add them or rewrite their worktree', async (t) => {
  const { core, task } = await coreWithTask(t)
  const state = core.handlers['vibeflow:setBoard']({
    backlog: [],
    in_progress: [{ ...task, worktreePath: '/tmp/elsewhere', launchedAt: 123 }],
    done: [{ id: 'forged01', title: 'forged', branch: 'x' }],
  })
  const moved = state.board.in_progress.find((t2) => t2.id === task.id)
  assert.equal(moved.worktreePath, task.worktreePath)
  assert.equal(moved.launchedAt, 123)
  assert.equal(state.board.done.some((t2) => t2.id === 'forged01'), false)
})

test('agents:listModels validates the agent and serves the builtin claude aliases', async (t) => {
  const { core } = await coreWithTask(t)
  const list = await core.handlers['agents:listModels']({ agentId: 'claude' })
  assert.equal(list.source, 'builtin')
  assert.ok(list.models.some((m) => m.id === 'sonnet'))
  assert.throws(() => core.handlers['agents:listModels']({ agentId: 'gemini' }), { code: 'INVALID_REQUEST' })
  assert.throws(() => core.handlers['agents:listModels']('claude'), { code: 'INVALID_REQUEST' })
})

/** A model catalog that answers from memory and records what it was asked. */
function fakeCatalog(models) {
  const calls = []
  const list = (source) => ({ models, source })
  return {
    calls,
    async get(id) { calls.push(['get', id]); return list('builtin') },
    async refresh(id) { calls.push(['refresh', id]); return list('claude-cli') },
    warm() { calls.push(['warm']) },
    findModel(id, modelId) {
      if (id !== 'claude') return undefined
      return modelId ? models.find((m) => m.id === modelId) : models.find((m) => m.isDefault)
    },
  }
}

const catalogModels = [
  { id: 'claude-opus-4-6', label: 'Opus 4.6', efforts: ['low', 'medium', 'high', 'max'] },
  { id: 'haiku', label: 'Haiku 4.5', efforts: [] },
  { id: 'sonnet', label: 'Sonnet 5.5', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
  { id: 'opus', label: 'Opus 5.5', efforts: ['low', 'medium', 'high', 'xhigh'], isDefault: true },
]

test('agents:listModels reads the catalog, and only a refresh asks the CLI', async (t) => {
  const catalog = fakeCatalog(catalogModels)
  const { core } = await coreWithTask(t, { coreOptions: { modelCatalog: catalog } })
  assert.equal((await core.handlers['agents:listModels']({ agentId: 'claude' })).source, 'builtin')
  assert.equal((await core.handlers['agents:listModels']({ agentId: 'claude', refresh: true })).source, 'claude-cli')
  assert.deepEqual(catalog.calls, [['get', 'claude'], ['refresh', 'claude']])
})

test('createCore does not ask any agent CLI by itself', async (t) => {
  const catalog = fakeCatalog(catalogModels)
  const { core } = await coreWithTask(t, { coreOptions: { modelCatalog: catalog } })
  assert.deepEqual(catalog.calls, [])
  core.warmModelCatalog()
  assert.deepEqual(catalog.calls, [['warm']])
})

async function launchedCommand(t, taskInput) {
  const { core, sessions, task } = await coreWithTask(t, {
    coreOptions: { modelCatalog: fakeCatalog(catalogModels) },
    task: taskInput,
  })
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const stored = core.handlers['vibeflow:getState']().board.backlog.find((t2) => t2.id === task.id)
  return { command: sessions.starts[0].command, stored }
}

test('a launch lowers an effort the model does not accept, leaving the card as picked', async (t) => {
  const { command, stored } = await launchedCommand(t, { model: 'claude-opus-4-6', effort: 'xhigh' })
  assert.match(command, /--model claude-opus-4-6 --effort high /)
  assert.equal(stored.effort, 'xhigh')
})

test('a launch sends no effort to a model that takes none', async (t) => {
  const { command } = await launchedCommand(t, { model: 'haiku', effort: 'high' })
  assert.match(command, /--model haiku /)
  assert.ok(!command.includes('--effort'))
})

test('a launch without a picked model leaves the model to the CLI and fits the effort to its default', async (t) => {
  const { command } = await launchedCommand(t, { effort: 'ultra' })
  assert.ok(!command.includes('--model'), command)
  assert.match(command, /--effort xhigh /)
})

test('a launch passes the effort through when the model is unknown', async (t) => {
  const { command } = await launchedCommand(t, { model: 'claude-custom-1', effort: 'max' })
  assert.match(command, /--model claude-custom-1 --effort max /)
})

test('auto effort uses Jev for the selected model and manual effort bypasses it', async (t) => {
  const calls = []
  const router = { async route(task, list) {
    calls.push({ task, list })
    return { status: 'routed', effort: 'high' }
  } }
  const { core, sessions, task } = await coreWithTask(t, {
    coreOptions: { modelCatalog: fakeCatalog(catalogModels), jevRouter: router },
    task: { model: 'sonnet' },
  })
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  assert.equal(calls.length, 1)
  assert.match(sessions.starts[0].command, /--model sonnet --effort high /)
  const routed = core.handlers['vibeflow:getState']().board.backlog.find((item) => item.id === task.id)
  assert.equal(routed.model, 'sonnet')
  assert.equal(routed.effort, 'auto')
  assert.equal(routed.jevRoute.effort, 'high')
  await core.handlers['pty:start']({ taskId: task.id, launch: { resume: true }, fresh: true })
  assert.equal(calls.length, 1)

  const fixed = await coreWithTask(t, {
    coreOptions: { modelCatalog: fakeCatalog(catalogModels), jevRouter: router },
    task: { model: 'sonnet', effort: 'medium' },
  })
  await fixed.core.handlers['pty:start']({ taskId: fixed.task.id, launch: {} })
  assert.equal(calls.length, 1)
  assert.match(fixed.sessions.starts[0].command, /--model sonnet --effort medium /)
})

test('the card shows Jev routing before the agent starts', async (t) => {
  let seen
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const router = { async route() {
    await gate
    return { status: 'routed', effort: 'high' }
  } }
  const { core, sessions, task } = await coreWithTask(t, {
    coreOptions: { modelCatalog: fakeCatalog(catalogModels), jevRouter: router },
  })
  const read = () => core.handlers['vibeflow:getState']().board.backlog.find((item) => item.id === task.id).jevRoute
  const started = core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const deadline = Date.now() + 5000
  while (read()?.status !== 'routing' && Date.now() < deadline) await new Promise((r) => setTimeout(r, 10))
  seen = read()
  assert.equal(seen.status, 'routing')
  assert.equal(sessions.starts.length, 0)
  release()
  await started
  assert.equal(read().status, 'routed')
})

test('a card without a model runs on the model Jev picked, with the scout analysis, until it restarts', async (t) => {
  const calls = []
  const router = { async route(task, _list, opts) {
    calls.push({ task, opts })
    opts.onPhase?.('scouting')
    return { status: 'routed', model: 'sonnet', effort: 'medium', complexity: 'unclear', scoutModel: 'opus', context: '影響 login.ts' }
  } }
  const { core, sessions, task } = await coreWithTask(t, {
    coreOptions: { modelCatalog: fakeCatalog(catalogModels), jevRouter: router },
  })
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].opts.scout, true)
  assert.ok(calls[0].opts.cwd, 'the scout reads the provisioned worktree')
  const command = sessions.starts[0].command
  assert.match(command, /--model sonnet --effort medium /)
  assert.ok(command.includes('前置分析（opus，僅供參考）'))
  assert.ok(command.includes('影響 login.ts'))
  const stored = core.handlers['vibeflow:getState']().board.backlog.find((item) => item.id === task.id)
  assert.equal(stored.model, undefined, 'the card still leaves its model to Jev')
  assert.equal(stored.jevRoute.model, 'sonnet')

  sessions.alive.delete(task.id)
  await core.handlers['pty:start']({ taskId: task.id, launch: { resume: true }, fresh: true })
  assert.equal(calls.length, 1, 'a resume reuses the decision')
  assert.match(sessions.starts[1].command, /--model sonnet --effort medium /)
  assert.ok(!sessions.starts[1].command.includes('前置分析'))
})

test('a manual effort is fitted to the model Jev picked', async (t) => {
  const router = { async route() { return { status: 'routed', model: 'claude-opus-4-6' } } }
  const { core, sessions, task } = await coreWithTask(t, {
    coreOptions: { modelCatalog: fakeCatalog(catalogModels), jevRouter: router },
    task: { effort: 'xhigh' },
  })
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  assert.match(sessions.starts[0].command, /--model claude-opus-4-6 --effort high /)
})

test('updateTask rejects an unknown effort', async (t) => {
  const { core, task } = await coreWithTask(t)
  await assert.rejects(
    core.handlers['vibeflow:updateTask']({ taskId: task.id, title: 'x', effort: 'turbo' }),
    { code: 'INVALID_REQUEST' }
  )
})

test('the API-key connection channels are gone', async (t) => {
  const { core } = await coreWithTask(t)
  assert.equal(core.handlers['settings:connectAgent'], undefined)
  assert.equal(core.handlers['settings:refreshAgentModels'], undefined)
})

test('Jev key settings expose status only and never put the key in board state', async (t) => {
  const { core } = await coreWithTask(t)
  const key = 'test-jev-secret'
  const status = core.handlers['settings:saveJevApiKey']({ apiKey: key })
  assert.deepEqual(status, { configured: true, source: 'saved' })
  assert.deepEqual(core.handlers['settings:jevKeyStatus'](), status)
  assert.equal(JSON.stringify(core.handlers['vibeflow:getState']()).includes(key), false)
  assert.equal((await fs.readFile(path.join(storeDir, 'jev-api-key'), 'utf8')), key)
  assert.throws(() => core.handlers['settings:saveJevApiKey']({ apiKey: 123 }), { code: 'INVALID_REQUEST' })
  core.handlers['settings:removeJevApiKey']()
  assert.equal((await fs.readdir(storeDir)).includes('jev-api-key'), false)
})

test('only http(s) links can be opened on the host', async (t) => {
  const { core } = await coreWithTask(t)
  assert.throws(() => core.handlers['shell:openExternal']('file:///etc/passwd'), { code: 'INVALID_REQUEST' })
  assert.throws(() => core.handlers['shell:openExternal']('javascript:alert(1)'), { code: 'INVALID_REQUEST' })
})

test('deleting a task tears down every terminal it has', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  sessions.alive.add(task.id)
  sessions.alive.add(`${task.id}:2`)
  sessions.alive.add('someone-else')
  await core.handlers['vibeflow:deleteTask'](task.id)
  assert.deepEqual(sessions.killed.sort(), [task.id, `${task.id}:2`].sort())
  assert.equal(
    core.handlers['vibeflow:getState']().board.backlog.some((t2) => t2.id === task.id),
    false
  )
})

test('events reach every bus listener', async (t) => {
  const { bus } = await coreWithTask(t)
  const seen = []
  const off = bus.on((channel, payload) => seen.push([channel, payload]))
  bus.emit('pty:data', { sessionKey: 'k', data: 'x' })
  off()
  bus.emit('pty:data', { sessionKey: 'k', data: 'y' })
  assert.deepEqual(seen, [['pty:data', { sessionKey: 'k', data: 'x' }]])
})

test('library built-in handlers validate input and use the registered shipped dir', async (t) => {
  const shipped = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-service-builtin-'))
  t.after(() => {
    setPlatform(createNodePlatform({ userDataDir: storeDir }))
    return fs.rm(shipped, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  await fs.mkdir(path.join(shipped, 'probe'))
  await fs.writeFile(path.join(shipped, 'probe', 'SKILL.md'), '---\nname: probe\ndescription: p\n---\n')
  setPlatform(createNodePlatform({ userDataDir: storeDir, builtinSkillsDir: shipped }))
  const core = createCore({ sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9' })
  t.after(() => core.shutdown())

  assert.deepEqual(await core.handlers['library:removedBuiltins'](), [])
  await assert.rejects(core.handlers['library:restoreBuiltin']({ name: 42 }), { code: 'INVALID_REQUEST' })
  await assert.rejects(core.handlers['library:restoreBuiltin']({ name: '../etc' }), /內建/)

  const entry = await core.handlers['library:restoreBuiltin']({ name: 'probe' })
  assert.equal(entry.name, 'probe')
  assert.deepEqual(entry.builtin, { modified: false, updateAvailable: false })
  const listed = (await core.handlers['library:list']()).find((e) => e.name === 'probe')
  assert.deepEqual(listed.builtin, { modified: false, updateAvailable: false })

  await core.handlers['library:delete']({ kind: 'skill', name: 'probe' })
  assert.deepEqual(await core.handlers['library:removedBuiltins'](), ['probe'])
})

// Every repo here is named `project`, so cards share one workstation folder.
let lazyCards = 0

async function coreWithRemoteTask(t, extra = {}) {
  const branch = `feature/lazy-card-${++lazyCards}`
  const repo = await makeRepo()
  t.after(repo.cleanup)
  const sessions = fakeSessions()
  const core = createCore({ sessions, bus: new EventBus(), version: '9.9.9' })
  t.after(() => core.shutdown())
  const { task } = await core.handlers['vibeflow:createTask']({
    title: 'Lazy card',
    projectPath: repo.projectPath,
    baseBranch: null,
    branch,
    ...extra,
  })
  return { core, sessions, task, branch, ...repo }
}

const cardIn = (core, col, id) =>
  core.handlers['vibeflow:getState']().board[col].find((t2) => t2.id === id)

test('the branch is cut from the base as it is at launch, and is not pushed', async (t) => {
  const { core, task, branch, projectPath, remotePath, root } = await coreWithRemoteTask(t)
  // origin/main moves on while the card waits in Backlog.
  const other = path.join(root, 'other')
  await git(root, 'clone', remotePath, other)
  await git(other, 'config', 'user.email', 'qa@vibeflow.test')
  await git(other, 'config', 'user.name', 'VibeFlow QA')
  await fs.writeFile(path.join(other, 'later.txt'), 'later\n')
  await git(other, 'add', '-A')
  await git(other, 'commit', '-m', 'later')
  await git(other, 'push', 'origin', 'main')
  const latest = await git(other, 'rev-parse', 'HEAD')

  assert.equal(await git(projectPath, 'branch', '--list', branch), '')
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })

  const launched = cardIn(core, 'backlog', task.id)
  assert.equal(launched.pushed, false)
  assert.equal(typeof launched.provisionedAt, 'number')
  assert.equal(await git(launched.worktreePath, 'rev-parse', 'HEAD'), latest)
  assert.equal(await git(remotePath, 'branch', '--list', branch), '')
})

test('commit diff handlers read the branch\'s own commits and refuse anything else', async (t) => {
  const { core, task } = await coreWithRemoteTask(t)
  assert.equal(await core.handlers['git:listCommits'](task.id), null)
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const { worktreePath } = cardIn(core, 'backlog', task.id)
  await fs.writeFile(path.join(worktreePath, 'feature.txt'), 'f\n')
  await git(worktreePath, 'add', 'feature.txt')
  await git(worktreePath, 'commit', '-m', 'feature')
  const sha = await git(worktreePath, 'rev-parse', 'HEAD')
  await fs.writeFile(path.join(worktreePath, 'draft.txt'), 'd\n')

  const listed = await core.handlers['git:listCommits'](task.id)
  assert.deepEqual(listed.commits.map((c) => c.subject), ['feature'])
  assert.equal(listed.working.fileCount, 1)
  assert.deepEqual((await core.handlers['git:getCommitEntries'](task.id, sha)).map((e) => e.path), ['feature.txt'])
  assert.deepEqual((await core.handlers['git:getCommitEntries'](task.id, 'working')).map((e) => e.path), ['draft.txt'])
  assert.equal((await core.handlers['git:getCommitFile'](task.id, sha, 'feature.txt')).newValue, 'f')

  for (const ref of ['HEAD', 'main..HEAD', '--all', 7]) {
    await assert.rejects(async () => core.handlers['git:getCommitEntries'](task.id, ref), { code: 'INVALID_REQUEST' })
  }
  // A done-card read only takes shas the card recorded in its outcome.
  await assert.rejects(async () => core.handlers['git:getDoneCommitDiff'](task.id, sha.slice(0, 7)), { code: 'INVALID_REQUEST' })
  await assert.rejects(async () => core.handlers['git:getDoneCommitFile'](task.id, sha.slice(0, 7), 'feature.txt'), { code: 'INVALID_REQUEST' })
})

test('unsaved work counts files and commits, and an unreadable count is null instead of zero', async (t) => {
  const { core, task, projectPath } = await coreWithRemoteTask(t)
  const read = () => core.handlers['git:getUnsavedWork'](task.id)
  assert.equal(await read(), null, 'no worktree yet')
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const { worktreePath } = cardIn(core, 'backlog', task.id)
  assert.deepEqual(await read(), { uncommitted: 0, unpushed: 0 })

  await fs.writeFile(path.join(worktreePath, 'feature.txt'), 'f\n')
  await git(worktreePath, 'add', 'feature.txt')
  await git(worktreePath, 'commit', '-m', 'feature')
  await fs.writeFile(path.join(worktreePath, 'feature.txt'), 'edited\n')
  await fs.writeFile(path.join(worktreePath, 'draft.txt'), 'd\n')
  assert.deepEqual(await read(), { uncommitted: 2, unpushed: 1 }, 'a branch with no upstream still counts its commits')

  await git(worktreePath, 'push', 'origin', 'HEAD')
  assert.deepEqual(await read(), { uncommitted: 2, unpushed: 0 })

  // Without its .git the folder sits inside the project's own repository.
  await fs.rm(path.join(worktreePath, '.git'))
  assert.deepEqual(await read(), { uncommitted: null, unpushed: null })
  await fs.rm(worktreePath, { recursive: true, force: true })
  assert.deepEqual(await read(), { uncommitted: null, unpushed: null })
  await git(projectPath, 'worktree', 'prune')
})

test('two launches at once provision one worktree', async (t) => {
  const { core, sessions, task } = await coreWithRemoteTask(t)
  await Promise.all([
    core.handlers['pty:start']({ taskId: task.id, launch: {} }),
    core.handlers['pty:start']({ taskId: task.id, sessionKey: `${task.id}:2` }),
  ])
  assert.equal(sessions.starts.length, 2)
  assert.equal(sessions.starts[0].cwd, sessions.starts[1].cwd)
})

test('a launch that cannot provision sends the card back to Backlog unstarted', async (t) => {
  const { core, task, branch, projectPath } = await coreWithRemoteTask(t)
  core.handlers['vibeflow:setBoard']({
    backlog: [],
    in_progress: [{ ...task, launchedAt: 1 }],
    done: [],
  })
  // Someone takes the name while the card waits.
  await git(projectPath, 'branch', branch)

  await assert.rejects(core.handlers['pty:start']({ taskId: task.id, launch: {} }), {
    code: 'BRANCH_ALREADY_EXISTS',
  })
  const back = cardIn(core, 'backlog', task.id)
  assert.ok(back)
  assert.equal(back.launchedAt, undefined)
  assert.equal(back.worktreePath, undefined)
  assert.match(back.launchError, /本地已有同名分支/)
})

test('only a Backlog card can be edited', async (t) => {
  const { core, task, branch } = await coreWithRemoteTask(t)
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: [task], done: [] })
  await assert.rejects(
    core.handlers['vibeflow:updateTask']({ taskId: task.id, title: 'changed' }),
    /只有待辦/
  )
})

test('renaming an unprovisioned card only rewrites the store', async (t) => {
  const { core, task, branch, projectPath } = await coreWithRemoteTask(t)
  await core.handlers['vibeflow:updateTask']({ taskId: task.id, title: task.title, branch: `${branch}-renamed` })
  const renamed = cardIn(core, 'backlog', task.id)
  assert.equal(renamed.branch, `${branch}-renamed`)
  assert.equal(renamed.branchExplicit, true)
  assert.equal(await git(projectPath, 'branch', '--list', 'feature/*'), '')
  await assert.rejects(
    core.handlers['vibeflow:updateTask']({ taskId: task.id, title: task.title, branch: 'bad..name' }),
    { code: 'INVALID_BRANCH_NAME' }
  )
})

test('renaming a provisioned Backlog card gives up its clean worktree', async (t) => {
  const { core, task, branch, projectPath } = await coreWithRemoteTask(t)
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const { worktreePath } = cardIn(core, 'backlog', task.id)

  await core.handlers['vibeflow:updateTask']({ taskId: task.id, title: task.title, branch: `${branch}-renamed` })

  const renamed = cardIn(core, 'backlog', task.id)
  assert.equal(renamed.worktreePath, undefined)
  assert.equal(renamed.launchedAt, undefined)
  assert.equal(await exists(worktreePath), false)
  assert.equal(await git(projectPath, 'branch', '--list', branch), '')
})

test('a provisioned Backlog card with changes keeps its branch', async (t) => {
  const { core, task, branch } = await coreWithRemoteTask(t)
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const { worktreePath } = cardIn(core, 'backlog', task.id)
  await writeFile(worktreePath, 'work.txt', 'work\n')

  await assert.rejects(
    core.handlers['vibeflow:updateTask']({ taskId: task.id, title: task.title, branch: `${branch}-renamed` }),
    /已有變更/
  )
  assert.equal(cardIn(core, 'backlog', task.id).branch, branch)
})

test('dialog:pickFolder asks the host platform, and a second request joins the open dialog', async (t) => {
  t.after(() => setPlatform(createNodePlatform({ userDataDir: storeDir })))
  const calls = []
  let answer
  setPlatform({
    ...createNodePlatform({ userDataDir: storeDir }),
    pickFolder: (opts) => {
      calls.push(opts)
      return new Promise((resolve) => (answer = resolve))
    },
  })
  const core = createCore({ sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9' })
  t.after(() => core.shutdown())

  const first = core.handlers['dialog:pickFolder']({ title: '選擇專案資料夾' })
  const second = core.handlers['dialog:pickFolder']()
  answer({ path: '/picked' })
  assert.deepEqual(await first, { path: '/picked' })
  assert.deepEqual(await second, { path: '/picked' })
  assert.deepEqual(calls, [{ title: '選擇專案資料夾', defaultPath: undefined }])
  assert.throws(() => core.handlers['dialog:pickFolder']({ title: 42 }), { code: 'INVALID_REQUEST' })
})

test('dialog:pickFolder reports unsupported when the host has no dialog', async (t) => {
  t.after(() => setPlatform(createNodePlatform({ userDataDir: storeDir })))
  const { pickFolder: _none, ...headless } = createNodePlatform({ userDataDir: storeDir })
  setPlatform(headless)
  const core = createCore({ sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9' })
  t.after(() => core.shutdown())
  assert.deepEqual(await core.handlers['dialog:pickFolder'](), { unsupported: true })
})

// --- progress ---

const PROGRESS_FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'progress', 'claude-todowrite.jsonl')

/** A core whose agent transcripts live under a throwaway home, plus one launched card. */
async function coreWithProgress(t, coreOptions = {}) {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-service-home-'))
  t.after(() => fs.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  const bus = new EventBus()
  const events = []
  bus.on((channel, payload) => events.push({ channel, payload }))
  const sessions = fakeSessions()
  const core = createCore({ sessions, bus, version: '9.9.9', homeDir: home, prStatus: async () => null, ...coreOptions })
  t.after(() => core.shutdown())
  const { task: created } = await createTaskFromInput({ projectPath, title: 'Progress card', status: 'in_progress' })
  // The renderer stamps launchedAt when it starts a card; the fixture was recorded 2026-10-05.
  const launchedAt = Date.parse('2026-10-05T14:00:00Z')
  const state = getStore().get('board')
  getStore().set('board', {
    ...state,
    in_progress: state.in_progress.map((t) => (t.id === created.id ? { ...t, launchedAt } : t)),
  })
  const task = { ...created, launchedAt }
  const dir = claudeProjectDir(home, task.worktreePath)
  await fs.mkdir(dir, { recursive: true })
  const transcript = path.join(dir, `${executorSessionId(task.id, task.runId)}.jsonl`)
  const lines = (await fs.readFile(PROGRESS_FIXTURE, 'utf8')).split('\n').filter(Boolean)
  return { core, task, events, transcript, lines, sessions, home }
}

const writeLines = (file, lines) => fs.appendFile(file, lines.map((l) => l + '\n').join(''))

test('progress:get — validates the task id; null before there is a transcript', async (t) => {
  const { core, task } = await coreWithProgress(t)
  await assert.rejects(Promise.resolve().then(() => core.handlers['progress:get']('nope')))
  assert.equal(await core.handlers['progress:get'](task.id), null)
})

test('progress — a launch follows the card and pushes progress:update', async (t) => {
  const { core, task, events, transcript, lines } = await coreWithProgress(t)
  await writeLines(transcript, lines)
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const update = events.find((e) => e.channel === 'progress:update')
  assert.ok(update, 'progress:update emitted')
  assert.equal(update.payload.taskId, task.id)
  assert.equal(update.payload.progress.todos.length, 3)
  const now = await core.handlers['progress:get'](task.id)
  assert.equal(now.totalUsage.output, 2364)
})

test('progress — notifications follow settings.notifications', async (t) => {
  const { core, task, events, transcript, lines } = await coreWithProgress(t)
  const writes = lines.map((l, i) => (l.includes('"TodoWrite"') ? i : -1)).filter((i) => i >= 0)
  await writeLines(transcript, lines.slice(0, writes[1] + 1))
  await core.handlers['progress:get'](task.id)
  core.handlers['vibeflow:setSettings']({ notifications: { stepCompleted: true } })
  await writeLines(transcript, lines.slice(writes[1] + 1, writes[2] + 1))
  await core.handlers['progress:get'](task.id)
  const notes = events.filter((e) => e.channel === 'progress:notify')
  assert.equal(notes.length, 1)
  assert.equal(notes[0].payload.title, 'Progress card')
  assert.deepEqual(notes[0].payload.notifications.map((n) => n.kind), ['step_completed'])

  core.handlers['vibeflow:setSettings']({ notifications: { enabled: false } })
  await writeLines(transcript, lines.slice(writes[2] + 1))
  await core.handlers['progress:get'](task.id)
  assert.equal(events.filter((e) => e.channel === 'progress:notify').length, 1, 'master switch off')
  const stored = getStore().get('settings').notifications
  assert.deepEqual(stored, { enabled: false, stepCompleted: true, allCompleted: true, waitingInput: true, desktop: false })
  core.handlers['vibeflow:setSettings']({ notifications: undefined })
})

test('progress — restart and completion fold the run into Task.usage', async (t) => {
  const { core, task, transcript, lines } = await coreWithProgress(t)
  await writeLines(transcript, lines)
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const { task: reset } = await core.handlers['vibeflow:resetTaskRun'](task.id)
  assert.equal(reset.usage.output, 2364, 'first run kept after restart')
  assert.notEqual(reset.runId, task.runId)
  // The second run writes nothing yet; completing keeps the first run's tokens.
  await core.handlers['vibeflow:cleanupTask'](task.id)
  const done = getStore().get('board').in_progress.find((t) => t.id === task.id)
  assert.equal(done.usage.output, 2364)
  assert.equal(done.worktreePath, undefined)
  assert.equal(await core.handlers['progress:get'](task.id), null)
})

test('createTask names a Chinese title through the injected translator, and only then', async (t) => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const calls = []
  const titleTranslator = async (title) => { calls.push(title); return 'login-flow' }
  const translating = createCore({ sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9', titleTranslator })
  const plain = createCore({ sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9' })
  t.after(() => { translating.shutdown(); plain.shutdown() })
  const create = (core, title) => core.handlers['vibeflow:createTask']({ title, projectPath, baseBranch: null })

  assert.equal((await create(translating, '登入流程')).task.branch, 'feature/login-flow')
  assert.equal((await create(translating, 'QA')).task.branch.startsWith('vf-'), true)
  assert.deepEqual(calls, ['登入流程'])

  // A core built without a translator (tests, e2e) never starts one.
  assert.equal((await create(plain, '登入流程')).task.branch.startsWith('vf-'), true)
  assert.deepEqual(calls, ['登入流程'])
})

const PR ={ number: 12, state: 'OPEN', url: 'https://github.com/acme/demo/pull/12' }

/** A running card: the fixture's transcript is on disk and the agent has been launched once. */
async function launchedCard(t, coreOptions) {
  const ctx = await coreWithProgress(t, { prStatus: async () => PR, ...coreOptions })
  await writeLines(ctx.transcript, ctx.lines)
  await ctx.core.handlers['pty:start']({ taskId: ctx.task.id, launch: {} })
  return ctx
}

const newSessionTranscript = (ctx, task) =>
  path.join(claudeProjectDir(ctx.home, ctx.task.worktreePath), `${executorSessionId(task.id, task.runId)}.jsonl`)

test('terminal:fork — forks the card\'s session into a terminal of its own, without hooks, beside the card', async (t) => {
  const ctx = await launchedCard(t)
  const { core, task, sessions, events } = ctx
  const result = await core.handlers['terminal:fork'](task.id)
  const start = sessions.starts.at(-1)
  assert.equal(start.key, result.sessionKey)
  assert.equal(start.cwd, task.worktreePath)
  assert.match(result.sessionKey, /^terminal_[0-9a-f-]{36}$/)
  const main = executorSessionId(task.id, task.runId)
  assert.ok(start.command.includes(`claude --resume ${main} --fork-session --session-id ${result.forkSessionId} `), start.command)
  assert.match(start.command, /^export VIBEFLOW_TASK_ID=/)
  assert.ok(!start.command.includes('.vibeflow-inbox') && !start.command.includes('.vibeflow-events'), 'no hooks')
  assert.ok(start.command.endsWith('; exec "$SHELL" -l'), start.command)
  assert.equal(result.inWorkspace, true)
  const state = core.handlers['vibeflow:getState']()
  const saved = state.terminals.find((x) => x.sessionKey === result.sessionKey)
  assert.equal(saved.taskId, task.id)
  assert.equal(saved.forkSessionId, result.forkSessionId)
  assert.deepEqual(state.terminalLayouts.workspace[task.id].map((c) => [c.sessionKey, c.cell, c.span]), [
    [task.id, 0, 'col'], [result.sessionKey, 1, 'col'],
  ])
  assert.ok(state.terminals.some((c) => c.sessionKey === result.sessionKey))
  // A frontend attaching to the fork must not turn it into a plain terminal.
  await core.handlers['terminal:start']({ sessionKey: result.sessionKey, taskId: task.id })
  assert.equal(listTerminals().find((x) => x.sessionKey === result.sessionKey).forkSessionId, result.forkSessionId)
  assert.ok(events.some((e) => e.channel === 'terminal:forked' && e.payload.sessionKey === result.sessionKey && e.payload.inWorkspace))

  // The fork copies the card's history, usage included: none of it is the card's.
  const forkTranscript = path.join(claudeProjectDir(ctx.home, task.worktreePath), `${result.forkSessionId}.jsonl`)
  await writeLines(forkTranscript, ctx.lines)
  const progress = await core.handlers['progress:get'](task.id)
  assert.equal(progress.totalUsage.output, 2364)
  assert.equal(progress.todos.length, 3)

  // A fourth fork does not fit the workspace and lives on the 終端機 page only.
  await core.handlers['terminal:fork'](task.id)
  await core.handlers['terminal:fork'](task.id)
  const fourth = await core.handlers['terminal:fork'](task.id)
  assert.equal(fourth.inWorkspace, false)
  const layouts = core.handlers['vibeflow:getState']().terminalLayouts
  assert.equal(layouts.workspace[task.id].length, 4)
  assert.ok(!layouts.workspace[task.id].some((c) => c.sessionKey === fourth.sessionKey))
  assert.ok(core.handlers['vibeflow:getState']().terminals.some((c) => c.sessionKey === fourth.sessionKey))

  // Closing a fork frees its cell; deleting the card forgets the workspace.
  await core.handlers['pty:kill'](result.sessionKey)
  assert.ok(!core.handlers['vibeflow:getState']().terminalLayouts.workspace[task.id].some((c) => c.sessionKey === result.sessionKey))
  await core.handlers['vibeflow:deleteTask'](task.id)
  const after = core.handlers['vibeflow:getState']()
  assert.equal(after.terminalLayouts.workspace[task.id], undefined)
  assert.ok(!after.terminals.some((x) => x.taskId === task.id))
})

test('terminal:fork — refuses cards that never ran and Codex cards, and opens nothing', async (t) => {
  const ctx = await coreWithProgress(t)
  const { core, task, sessions } = ctx
  await assert.rejects(core.handlers['terminal:fork'](task.id), { code: 'NOT_RUNNING' })
  const { task: codex } = await createTaskFromInput({ projectPath: task.projectPath, title: 'Codex card', status: 'in_progress', agentCli: 'codex' })
  await assert.rejects(core.handlers['terminal:fork'](codex.id), { code: 'NOT_SUPPORTED' })
  const { task: backlog } = await createTaskFromInput({ projectPath: task.projectPath, title: 'Backlog card' })
  await assert.rejects(core.handlers['terminal:fork'](backlog.id), { code: 'NOT_RUNNING' })
  assert.equal(sessions.starts.length, 0)
  assert.ok(!core.handlers['vibeflow:getState']().terminals.some((x) => [task.id, codex.id, backlog.id].includes(x.taskId)))
})

test('continueTask — a new session on the same worktree: usage folded, the brief as its first message', async (t) => {
  const ctx = await launchedCard(t)
  const { core, task, sessions } = ctx
  assert.equal(task.runId, undefined, 'a card nobody restarted has no runId')
  const worktree = task.worktreePath
  await writeFile(worktree, 'done.txt', 'done')
  await git(worktree, 'add', 'done.txt')
  await git(worktree, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-m', 'feat: done thing')
  await writeFile(worktree, 'wip.txt', 'wip')

  const before = sessions.starts.length
  const { task: next, state } = await core.handlers['vibeflow:continueTask']({ taskId: task.id, force: true })

  assert.ok(next.runId && next.runId !== task.runId)
  assert.ok(next.launchedAt > task.launchedAt)
  assert.equal(next.usage.output, 2364, 'the first session\'s tokens moved into Task.usage')
  assert.equal(next.worktreePath, worktree)
  assert.equal(next.branch, task.branch)
  assert.equal(state.board.in_progress.find((c) => c.id === task.id).runId, next.runId)
  assert.deepEqual(sessions.killed, [], 'the old session is replaced by the start, never killed first')
  assert.equal(sessions.starts.length, before + 1)
  const { command } = sessions.starts[before]
  assert.ok(command.includes(`--session-id ${executorSessionId(task.id, next.runId)}`), command)
  assert.ok(!command.includes('--resume'), command)
  for (const part of [
    '任務標題：Progress card',
    'feat: done thing',
    'wip.txt',
    '#12 OPEN https://github.com/acme/demo/pull/12',
    'Create b.txt containing b',
    '## 前一個 session 的最後一則回覆',
    '## 接續指示',
  ]) {
    assert.ok(command.includes(part), `${part} is in the brief`)
  }

  // The new session's tokens add to the folded ones; the old transcript is not counted twice.
  await writeLines(newSessionTranscript(ctx, next), [JSON.stringify({
    type: 'assistant',
    isSidechain: false,
    timestamp: new Date().toISOString(),
    message: {
      role: 'assistant',
      id: 'msg_continued',
      stop_reason: 'end_turn',
      usage: { input_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 50, output_tokens: 100 },
      content: [{ type: 'text', text: 'carrying on' }],
    },
  })])
  assert.equal((await core.handlers['progress:get'](task.id)).totalUsage.output, 2364 + 100)
  await core.handlers['vibeflow:cleanupTask'](task.id)
  assert.equal(getStore().get('board').in_progress.find((c) => c.id === task.id).usage.output, 2364 + 100)
})

test('cleanupTask — removes a branch the agent made in the worktree, never one that already existed', async (t) => {
  const { core, task } = await coreWithTask(t)
  const { projectPath } = task
  await git(projectPath, 'branch', 'theirs')
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const { task: other } = await core.handlers['vibeflow:createTask']({ title: 'Other card', projectPath, baseBranch: null, agentCli: 'claude' })
  await core.handlers['pty:start']({ taskId: other.id, launch: {} })

  const mine = findTask(task.id)
  const theirs = findTask(other.id)
  await new Promise((r) => setTimeout(r, 1100))
  await git(mine.worktreePath, 'checkout', '-b', 'fix/follow-up')
  await git(theirs.worktreePath, 'checkout', 'theirs')
  await core.handlers['vibeflow:cleanupTask'](task.id)
  await core.handlers['vibeflow:cleanupTask'](other.id)

  const branches = (await git(projectPath, 'branch', '--format=%(refname:short)')).split('\n').filter(Boolean).sort()
  assert.deepEqual(branches, ['main', 'theirs'])
})

test('continueTask — only a launched card in In Progress; a refusal changes nothing', async (t) => {
  const { core, task } = await coreWithTask(t)
  const board = () => JSON.stringify(core.handlers['vibeflow:getState']().board)
  const before = board()
  await assert.rejects(core.handlers['vibeflow:continueTask']({ taskId: task.id }), { code: 'NOT_IN_PROGRESS' })
  await assert.rejects(core.handlers['vibeflow:continueTask']({ taskId: 'nope' }), { code: 'INVALID_REQUEST' })
  await assert.rejects(core.handlers['vibeflow:continueTask']({ taskId: task.id, force: 'yes' }), { code: 'INVALID_REQUEST' })
  await assert.rejects(core.handlers['vibeflow:continueTask']('nope'), { code: 'INVALID_REQUEST' })

  const { task: unlaunched } = await createTaskFromInput({ projectPath: task.projectPath, title: 'Never ran', status: 'in_progress' })
  await assert.rejects(core.handlers['vibeflow:continueTask']({ taskId: unlaunched.id }), { code: 'NOT_LAUNCHED' })

  const stored = getStore().get('board')
  getStore().set('board', {
    ...stored,
    in_progress: stored.in_progress.filter((c) => c.id !== unlaunched.id),
    done: [{ ...unlaunched, launchedAt: Date.now() }, ...stored.done],
  })
  await assert.rejects(core.handlers['vibeflow:continueTask']({ taskId: unlaunched.id }), { code: 'NOT_IN_PROGRESS' })
  assert.equal(board().includes(unlaunched.id), true)
  assert.equal(JSON.stringify(core.handlers['vibeflow:getState']().board.backlog), JSON.stringify(JSON.parse(before).backlog))
})

test('continueTask — a working agent is only interrupted with force; an idle one or none is not asked', async (t) => {
  const busy = await coreWithProgress(t)
  const toolCall = busy.lines.findIndex((l) => l.includes('"TodoWrite"'))
  await writeLines(busy.transcript, busy.lines.slice(0, toolCall + 1))
  await busy.core.handlers['pty:start']({ taskId: busy.task.id, launch: {} })
  assert.equal((await busy.core.handlers['progress:get'](busy.task.id)).activity.state, 'working')
  await assert.rejects(busy.core.handlers['vibeflow:continueTask']({ taskId: busy.task.id }), { code: 'AGENT_BUSY' })
  assert.equal(busy.sessions.starts.length, 1, 'refused before anything was replaced')
  assert.equal(findTask(busy.task.id).runId, undefined)
  await busy.core.handlers['vibeflow:continueTask']({ taskId: busy.task.id, force: true })
  assert.equal(busy.sessions.starts.length, 2)

  const idle = await launchedCard(t)
  assert.equal((await idle.core.handlers['progress:get'](idle.task.id)).activity.state, 'waiting')
  await idle.core.handlers['vibeflow:continueTask']({ taskId: idle.task.id })
  assert.equal(idle.sessions.starts.length, 2)

  const none = await coreWithProgress(t)
  await writeLines(none.transcript, none.lines)
  assert.equal(await none.sessions.isAlive(none.task.id), false)
  const { task: next } = await none.core.handlers['vibeflow:continueTask']({ taskId: none.task.id })
  assert.ok(next.runId)
  assert.equal(none.sessions.starts.length, 1)
})

test('continueTask — a second request while one is starting is refused; a failed start puts the card back', async (t) => {
  const { core, task, sessions } = await launchedCard(t)
  const start = sessions.start.bind(sessions)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  sessions.start = async (key, opts) => {
    await gate
    return start(key, opts)
  }
  const first = core.handlers['vibeflow:continueTask']({ taskId: task.id, force: true })
  await assert.rejects(core.handlers['vibeflow:continueTask']({ taskId: task.id, force: true }), { code: 'ALREADY_CONTINUING' })
  release()
  await first

  const before = findTask(task.id)
  sessions.start = async () => {
    throw new Error('boom')
  }
  await assert.rejects(core.handlers['vibeflow:continueTask']({ taskId: task.id, force: true }), /boom/)
  const after = findTask(task.id)
  assert.equal(after.runId, before.runId)
  assert.equal(after.launchedAt, before.launchedAt)
  assert.deepEqual(after.usage, before.usage)

  sessions.start = start
  await core.handlers['vibeflow:continueTask']({ taskId: task.id, force: true })
  assert.notEqual(findTask(task.id).runId, before.runId, 'the card is not stuck after a failure')
})

test('continueTask — unread inbox messages stay for the new session', async (t) => {
  const { core, task } = await launchedCard(t)
  const inbox = path.join(task.worktreePath, '.vibeflow-inbox')
  await fs.mkdir(inbox, { recursive: true })
  await fs.writeFile(path.join(inbox, '0000000000001-000001'), '<vibeflow from="x">hi</vibeflow>')
  await core.handlers['vibeflow:continueTask']({ taskId: task.id, force: true })
  assert.equal(await fs.readFile(path.join(inbox, '0000000000001-000001'), 'utf8'), '<vibeflow from="x">hi</vibeflow>')
})

test('continueTask — a Codex card gets a new Codex run with the brief and no pinned session', async (t) => {
  const { core, task, sessions } = await coreWithTask(t, {
    task: { agentCli: 'codex', model: 'gpt-5.5', effort: 'high' },
  })
  await core.handlers['vibeflow:startTask'](task.id)
  const before = sessions.starts.length
  await core.handlers['vibeflow:continueTask']({ taskId: task.id, force: true })
  const { command } = sessions.starts[before]
  assert.match(command, /codex /)
  assert.ok(!command.includes('--session-id'), command)
  assert.ok(command.includes('任務標題：Service card'), command)
  assert.ok(command.includes('## 接續指示'), command)
  assert.ok(!command.includes('最後一則回覆'), 'a Codex rollout has no reply reader')
})

test('a card converted from GitHub keeps its source ref; a ref outside github.com is refused', async (t) => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const core = createCore({ sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9' })
  t.after(() => core.shutdown())
  const github = { kind: 'issue', repo: 'acme/demo', number: 42, url: 'https://github.com/acme/demo/issues/42' }

  const { task } = await core.handlers['vibeflow:createTask']({
    title: 'From issue', projectPath, baseBranch: null, github,
  })
  assert.deepEqual(task.github, github)
  // What is on disk is what a restarted app reads back.
  const stored = getStore().get('board').backlog.find((c) => c.id === task.id)
  assert.deepEqual(stored.github, github)

  await assert.rejects(
    core.handlers['vibeflow:createTask']({
      title: 'Bad', projectPath, baseBranch: null,
      github: { ...github, url: 'https://evil.example/acme/demo/issues/42' },
    }),
    { code: 'INVALID_REQUEST' }
  )
})

test('github:inbox discovers related repos and maps board projects through the injected gh', async (t) => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  await git(projectPath, 'remote', 'add', 'origin', 'https://github.com/acme/demo.git')
  const calls = []
  const core = createCore({
    sessions: fakeSessions(),
    bus: new EventBus(),
    version: '9.9.9',
    githubAuthStatus: async () => ({ installed: true, authenticated: true, login: 'me' }),
    ghRunner: async (args) => {
      calls.push(args)
      if (args[0] === 'search' && args[1] === 'issues' && args.includes('--assignee')) {
        return JSON.stringify([{ repository: { nameWithOwner: 'acme/demo' } }])
      }
      if (args[0] === 'issue' && args.includes('--assignee')) {
        return JSON.stringify([{ number: 7, title: 'Fix it', url: 'https://github.com/acme/demo/issues/7', createdAt: '2026-10-01T00:00:00Z' }])
      }
      return '[]'
    },
  })
  t.after(() => core.shutdown())
  await core.handlers['vibeflow:createTask']({ title: 'Card', projectPath, baseBranch: null })

  const inbox = await core.handlers['github:inbox']()
  assert.equal(inbox.status, 'ok')
  const repo = inbox.repos.find((r) => r.repo === 'acme/demo')
  assert.equal(repo.projectPath, projectPath)
  assert.deepEqual(repo.issues.map((i) => i.number), [7])
  assert.ok(calls.some((args) => args[0] === 'search' && !args.includes('-R')))
  assert.ok(calls.filter((args) => args[0] !== 'search').every((args) => args.includes('acme/demo')))

  await assert.rejects(core.handlers['github:inbox']('force'), { code: 'INVALID_REQUEST' })
})

test('github:prPanel answers not-applicable for unstarted and master cards without calling gh, and validates its input', async (t) => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  await git(projectPath, 'remote', 'add', 'origin', 'https://github.com/acme/demo.git')
  const calls = []
  const core = createCore({
    sessions: fakeSessions(),
    bus: new EventBus(),
    version: '9.9.9',
    githubAuthStatus: async () => ({ installed: true, authenticated: true, login: 'me' }),
    ghRunner: async (args) => {
      calls.push(args)
      return '{}'
    },
  })
  t.after(() => core.shutdown())
  const { task: card } = await core.handlers['vibeflow:createTask']({ title: 'Card', projectPath, baseBranch: null })
  const { task: master } = await core.handlers['vibeflow:createTask']({ title: 'Plan', role: 'master' })

  assert.deepEqual(await core.handlers['github:prPanel']({ taskId: card.id }), { status: 'not-applicable' })
  assert.deepEqual(await core.handlers['github:prPanel']({ taskId: master.id, force: true }), { status: 'not-applicable' })
  assert.equal(calls.length, 0)

  await assert.rejects(core.handlers['github:prPanel']({ taskId: 'nope' }), { code: 'INVALID_REQUEST' })
  await assert.rejects(core.handlers['github:prPanel'](card.id), { code: 'INVALID_REQUEST' })
  await assert.rejects(core.handlers['github:markPrReady'](card.id))
  assert.equal(calls.length, 0)
})

test('jira:inbox uses injected acli and a Jira-sourced card persists its ref', async (t) => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const calls = []
  const core = createCore({
    sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9',
    jiraAuthStatus: async () => ({ installed: true, authenticated: true, site: 'example.atlassian.net', email: 'me@example.com' }),
    acliRunner: async (args) => { calls.push(args); return JSON.stringify(args[2] === 'search' ? [{ key: 'WR-5729', fields: { summary: 'Fix login', status: { name: 'To Do' } } }] : { key: 'WR-5729', fields: {} }) },
  })
  t.after(() => core.shutdown())
  const inbox = await core.handlers['jira:inbox']({ force: true })
  assert.equal(inbox.status, 'ok')
  assert.equal(inbox.tickets[0].key, 'WR-5729')
  assert.equal(calls.length, 2)
  assert.match(calls[0].join(' '), /openSprints\(\)/)
  await core.handlers['jira:inbox']({ scope: 'all' })
  assert.match(calls[2].join(' '), /assignee = currentUser\(\) ORDER BY updated DESC/)

  const jira = { key: 'WR-5729', site: 'example.atlassian.net', url: 'https://example.atlassian.net/browse/WR-5729' }
  const { task } = await core.handlers['vibeflow:createTask']({ title: 'WR-5729 Fix login', projectPath, baseBranch: null, jira })
  assert.deepEqual(task.jira, jira)
  assert.deepEqual(getStore().get('board').backlog.find((row) => row.id === task.id).jira, jira)
  await assert.rejects(core.handlers['vibeflow:createTask']({ title: 'Bad', projectPath, baseBranch: null, jira: { ...jira, url: 'https://evil.example' } }), { code: 'INVALID_REQUEST' })
  assert.throws(() => core.handlers['jira:inbox']('force'), { code: 'INVALID_REQUEST' })
  assert.throws(() => core.handlers['jira:inbox']({ scope: 'project = OTHER' }), { code: 'INVALID_REQUEST' })
  assert.throws(() => core.handlers['vibeflow:setSettings']({ jira: { storyPointsFields: ['bad'] } }), { code: 'INVALID_REQUEST' })
})

test('tags: the frontend tags a running card, a board write keeps them, and Done clears them', async (t) => {
  const { core, task } = await coreWithTask(t)
  const start = getStore().get('board')
  core.handlers['vibeflow:setBoard']({ ...start, backlog: start.backlog.filter((c) => c.id !== task.id), in_progress: [task, ...start.in_progress] })
  let state = core.handlers['vibeflow:setTaskTags']({ taskId: task.id, add: ['等待 PL review PR'] })
  const tag = state.tags.find((x) => x.name === '等待 PL review PR')
  assert.ok(tag)
  assert.deepEqual(findTask(task.id).tags, [tag.id])

  // A frontend's stale board snapshot carries no tags; core keeps its own.
  const board = getStore().get('board')
  core.handlers['vibeflow:setBoard']({ ...board, in_progress: board.in_progress.map((c) => ({ ...c, tags: undefined })) })
  assert.deepEqual(findTask(task.id).tags, [tag.id])

  const before = getStore().get('board')
  state = core.handlers['vibeflow:setBoard']({
    ...before,
    in_progress: before.in_progress.filter((c) => c.id !== task.id),
    done: [findTask(task.id), ...before.done],
  })
  assert.equal(findTask(task.id).tags, undefined)
  assert.ok(state.tags.some((x) => x.id === tag.id))
  assert.throws(() => core.handlers['vibeflow:setTaskTags']({ taskId: task.id, add: [tag.id] }), { code: 'TASK_DONE' })
})

test('tags: create, rename and delete go through the handler table and validate input', async (t) => {
  const { core, task } = await coreWithTask(t)
  let state = core.handlers['tags:create']({ name: 'svc-tag', color: 'teal' })
  const tag = state.tags.find((x) => x.name === 'svc-tag')
  core.handlers['vibeflow:setTaskTags']({ taskId: task.id, add: [tag.id] })
  state = core.handlers['tags:update']({ tagId: tag.id, name: 'svc-renamed' })
  assert.equal(state.tags.find((x) => x.id === tag.id).name, 'svc-renamed')
  core.handlers['tags:delete'](tag.id)
  assert.equal(findTask(task.id).tags, undefined)
  assert.throws(() => core.handlers['tags:create']({ name: 42 }), /name must be a string/)
  assert.throws(() => core.handlers['vibeflow:setTaskTags']({ taskId: task.id, add: 'x' }), /add must be a list/)
  assert.throws(() => core.handlers['vibeflow:setTaskTags']({ taskId: 'nope', add: ['x'] }), /unknown task/)
})

test('moveTask reorders within a column and refuses an anchor elsewhere', async (t) => {
  const { core, task: first } = await coreWithTask(t)
  const { task: second } = await core.handlers['vibeflow:createTask']({
    title: 'Second', projectPath: first.projectPath, baseBranch: null, agentCli: 'claude',
  })
  let backlog = getStore().get('board').backlog.map((c) => c.id)
  assert.ok(backlog.indexOf(second.id) < backlog.indexOf(first.id))
  core.handlers['vibeflow:moveTask']({ taskId: second.id, beforeId: null })
  backlog = getStore().get('board').backlog.map((c) => c.id)
  assert.equal(backlog.at(-1), second.id)
  core.handlers['vibeflow:moveTask']({ taskId: second.id, beforeId: first.id })
  backlog = getStore().get('board').backlog.map((c) => c.id)
  assert.equal(backlog.indexOf(second.id) + 1, backlog.indexOf(first.id))

  const board = getStore().get('board')
  core.handlers['vibeflow:setBoard']({ ...board, backlog: board.backlog.filter((c) => c.id !== first.id), in_progress: [first, ...board.in_progress] })
  assert.throws(() => core.handlers['vibeflow:moveTask']({ taskId: second.id, beforeId: first.id }), { code: 'INVALID_MOVE' })
})

test('the tmux 「不再提示」 choice is a boolean kept in the store', async (t) => {
  const { core } = await coreWithTask(t)
  assert.equal(core.handlers['vibeflow:getState']().settings.tmuxPromptDismissed, undefined)
  assert.throws(() => core.handlers['vibeflow:setSettings']({ tmuxPromptDismissed: 'yes' }), { code: 'INVALID_REQUEST' })
  const state = core.handlers['vibeflow:setSettings']({ tmuxPromptDismissed: true })
  assert.equal(state.settings.tmuxPromptDismissed, true)
  assert.equal(getStore().get('settings').tmuxPromptDismissed, true)
})

test('the Claude fullscreen setting is a boolean that reaches the next launch', async (t) => {
  const { core, sessions, task } = await coreWithTask(t)
  assert.throws(() => core.handlers['vibeflow:setSettings']({ claudeFullscreen: 'yes' }), { code: 'INVALID_REQUEST' })
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  assert.ok(sessions.starts[0].command.includes('CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN'))
  assert.ok(!sessions.starts[0].command.includes('"tui"'))
  const state = core.handlers['vibeflow:setSettings']({ claudeFullscreen: true })
  assert.equal(state.settings.claudeFullscreen, true)
  await core.handlers['pty:kill'](task.id)
  await core.handlers['pty:start']({ taskId: task.id, launch: { resume: true } })
  const resumed = sessions.starts.at(-1).command
  assert.ok(!resumed.includes('CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN'))
  assert.ok(resumed.includes('"tui":"fullscreen"'))
})

const claudeAnswer = (answer) => JSON.stringify({ result: answer })
const findingsAnswer = (findings) => claudeAnswer('```json\n' + JSON.stringify({ findings }) + '\n```')

test('taste:verify rejects an unknown task id', async (t) => {
  const { core } = await coreWithTask(t)
  await assert.rejects(Promise.resolve().then(() => core.handlers['taste:verify']('nope')))
})

test('taste:dismissVerify only accepts a verify that is waiting for you', async (t) => {
  const { core, task } = await coreWithTask(t, { task: { status: 'in_progress' } })
  assert.throws(() => core.handlers['taste:dismissVerify'](task.id), { code: 'TASTE_VERIFY_NOT_WAITING' })
  updateTask(task.id, { tasteVerify: { status: 'needs_you', round: 2, maxRounds: 2, findings: 1, updatedAt: 1 } })
  const v = core.handlers['taste:dismissVerify'](task.id)
  assert.equal(v.status, 'passed')
  assert.equal(typeof v.acceptedAt, 'number')
})

test('taste:setScoring validates its arguments and switches the card', async (t) => {
  const { core, task } = await coreWithTask(t, { task: { status: 'done' } })
  await assert.rejects(Promise.resolve().then(() => core.handlers['taste:setScoring']({ taskId: task.id, enabled: 'no' })))
  await assert.rejects(Promise.resolve().then(() => core.handlers['taste:setScoring']({ taskId: 'nope', enabled: false })))
  assert.deepEqual(core.handlers['taste:setScoring']({ taskId: task.id, enabled: false }), { tasteScoringOff: true })
  assert.deepEqual(core.handlers['taste:setScoring']({ taskId: task.id, enabled: true }), { tasteScoringOff: false })
})

test('taste:mark validates its arguments', async (t) => {
  const { core, task } = await coreWithTask(t)
  await assert.rejects(Promise.resolve().then(() => core.handlers['taste:mark']({ taskId: task.id, file: 'a.ts', excerpt: '', note: 'n', polarity: 'meh' })))
  await assert.rejects(Promise.resolve().then(() => core.handlers['taste:mark']({ taskId: task.id, file: 1, excerpt: '', note: 'n', polarity: 'bad' })))
  await assert.rejects(Promise.resolve().then(() => core.handlers['taste:mark']({ taskId: 'nope', file: 'a.ts', excerpt: '', note: 'n', polarity: 'bad' })))
  const entry = await core.handlers['taste:mark']({ taskId: task.id, file: 'a.ts', excerpt: 'x', note: 'Do not swallow errors', polarity: 'bad' })
  assert.equal(entry.status, 'candidate')
  assert.ok(core.handlers['taste:list']().some((v) => v.entries.some((e) => e.id === entry.id)))
})

test('progress waiting reaches the taste verify loop', async (t) => {
  const answers = [findingsAnswer([{ entryId: null, file: 'a.ts', problem: 'swallows errors', fix: 'rethrow' }]), findingsAnswer([])]
  const prompts = []
  const agentRunner = async (_agent, _args, prompt) => {
    prompts.push(prompt)
    return answers.shift()
  }
  const { core, task, transcript, lines, sessions } = await coreWithProgress(t, { agentRunner })
  await writeLines(transcript, lines)
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const first = await core.handlers['taste:verify'](task.id)
  assert.equal(first.status, 'fixing')
  assert.ok(sessions.writes.some((w) => w.key === task.id && w.data.includes('品味驗收第 1/2 輪')))
  const later = new Date(Date.now() + 1000).toISOString()
  await writeLines(transcript, lines.slice(-3).map((l) => l.replace(/"timestamp":"[^"]+"/, `"timestamp":"${later}"`)))
  await core.handlers['progress:get'](task.id)
  for (let i = 0; i < 50 && findTask(task.id).tasteVerify?.status !== 'passed'; i++) await new Promise((r) => setTimeout(r, 20))
  assert.equal(findTask(task.id).tasteVerify.status, 'passed')
  assert.equal(findTask(task.id).tasteVerify.round, 2)
  assert.equal(prompts.length, 2)
})

test('cleanup captures taste material before the worktree is removed', async (t) => {
  const prompts = []
  const agentRunner = async (_agent, _args, prompt) => {
    prompts.push(prompt)
    return claudeAnswer('```json\n{"items":[]}\n```')
  }
  const { core, task } = await coreWithTask(t, { coreOptions: { agentRunner }, task: { status: 'in_progress' } })
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const worktree = findTask(task.id).worktreePath
  await fs.writeFile(path.join(worktree, 'changed.ts'), 'export const x = JSON.parse(stdout)\n')
  await git(worktree, 'add', 'changed.ts')
  await core.handlers['taste:mark']({ taskId: task.id, file: 'changed.ts', excerpt: 'JSON.parse(stdout)', note: 'Parse gh output once', polarity: 'bad' })
  await core.handlers['vibeflow:cleanupTask'](task.id)
  assert.equal(await exists(worktree), false)
  for (let i = 0; i < 50 && !prompts.length; i++) await new Promise((r) => setTimeout(r, 20))
  assert.equal(prompts.length, 1)
  assert.ok(prompts[0].includes('JSON.parse(stdout)'), 'the diff was read while the worktree existed')
  for (let i = 0; i < 50 && findTask(task.id).tasteScoring !== 'done'; i++) await new Promise((r) => setTimeout(r, 20))
  assert.equal(findTask(task.id).tasteScoring, 'done')
})

test('watchStore announces each change once, whoever wrote it', async (t) => {
  const { core, bus, task } = await coreWithTask(t)
  const settle = () => new Promise((resolve) => setTimeout(resolve, 800))
  const stop = core.watchStore()
  t.after(stop)
  await settle()
  let states = []
  t.after(bus.on((channel, payload) => { if (channel === 'state:changed') states.push(payload) }))

  await core.handlers['vibeflow:setTaskStatus']({ taskId: task.id, status: 'running' })
  await settle()
  assert.equal(states.length, 1, 'a handler that broadcasts is not announced again')

  states = []
  await core.handlers['tags:create']({ name: 'watched', color: 'blue' })
  await settle()
  assert.equal(states.length, 1, 'a handler that does not broadcast still reaches the other frontends')
  assert.ok(states[0].tags.some((tag) => tag.name === 'watched'))

  states = []
  getStoreAtPath(storeDir).set('projectPath', '/from/the/cli')
  await settle()
  assert.equal(states.length, 1, 'a write by another process is announced')
  assert.equal(states[0].projectPath, '/from/the/cli')
})

const INSTALLED = async (dir) => JSON.parse(await fs.readFile(path.join(dir, 'node_modules/dep/package.json'), 'utf8')).version
const anyCard = (core, id) => Object.values(core.handlers['vibeflow:getState']().board).flat().find((c) => c.id === id)

async function until(check) {
  for (let i = 0; i < 500; i += 1) {
    if (await check()) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.fail('timed out')
}

async function npmCards(t, { cards = 1, ...repo } = {}) {
  const { projectPath, cleanup } = await makeNpmRepo(repo)
  t.after(cleanup)
  const sessions = fakeSessions()
  const start = () => {
    const core = createCore({ sessions, bus: new EventBus(), version: '9.9.9', prStatus: async () => null })
    t.after(() => core.shutdown())
    return core
  }
  const core = start()
  const tasks = []
  for (let i = 0; i < cards; i += 1) {
    tasks.push((await core.handlers['vibeflow:createTask']({ title: `npm card ${i}`, projectPath, baseBranch: 'main', agentCli: 'claude' })).task)
  }
  return { core, start, sessions, projectPath, tasks }
}

test('the agent and a shell start only once the worktree has its own dependencies (worktree-deps-sync AC-1, AC-3)', async (t) => {
  const { core, sessions, tasks: [task] } = await npmCards(t)
  const agent = core.handlers['pty:start']({ taskId: task.id, launch: {} })
  await until(() => anyCard(core, task.id).dependencies?.status === 'pending')
  const shell = core.handlers['pty:start']({ taskId: task.id, sessionKey: `${task.id}:2` })
  assert.equal(sessions.starts.length, 0)
  await Promise.all([agent, shell])
  assert.equal(sessions.starts.length, 2)
  const card = anyCard(core, task.id)
  assert.equal(card.dependencies, undefined)
  assert.equal(await INSTALLED(card.worktreePath), '2.0.0')
})

test('a failed install starts the agent anyway and is told until the next launch (worktree-deps-sync AC-4)', async (t) => {
  const { core, sessions, projectPath, tasks: [task] } = await npmCards(t)
  const pkg = path.join(projectPath, 'package.json')
  await fs.writeFile(pkg, JSON.stringify({ name: 'app', version: '1.0.0', dependencies: { other: '1.0.0' } }))
  await git(projectPath, 'commit', '-am', 'lockfile left behind')
  await core.handlers['pty:start']({ taskId: task.id, launch: {} })
  const card = anyCard(core, task.id)
  assert.equal(sessions.starts.length, 1)
  assert.equal(card.dependencies.status, 'failed')
  assert.match(card.dependencies.reason, /lock file|package-lock/)
  assert.equal(await exists(path.join(card.worktreePath, 'node_modules')), false)
  sessions.alive.clear()
  await core.handlers['pty:start']({ taskId: task.id, launch: { resume: true } })
  assert.equal(anyCard(core, task.id).dependencies, undefined)
})

test('cards of one project install side by side, and deleting one ends its install (worktree-deps-sync AC-5, AC-6)', async (t) => {
  const { core, sessions, tasks } = await npmCards(t, { cards: 2, slow: true })
  const launches = tasks.map((task) => core.handlers['pty:start']({ taskId: task.id, launch: {} }).then(() => 'started', () => 'ended'))
  await until(() => tasks.every((task) => anyCard(core, task.id).dependencies?.status === 'pending'))
  const folders = tasks.map((task) => anyCard(core, task.id).worktreePath)
  for (const task of tasks) await core.handlers['vibeflow:deleteTask'](task.id)
  assert.deepEqual(await Promise.all(launches), ['ended', 'ended'])
  assert.equal(sessions.starts.length, 0)
  for (const folder of folders) assert.equal(await exists(folder), false)
})

test('an install the host did not finish is done by the next start, on the same branch (worktree-deps-sync AC-7)', async (t) => {
  const { core, start, sessions, projectPath, tasks: [task] } = await npmCards(t, { slow: true })
  const launch = core.handlers['pty:start']({ taskId: task.id, launch: {} })
  await until(() => anyCard(core, task.id).dependencies?.status === 'pending')
  const { worktreePath, branch } = anyCard(core, task.id)
  core.shutdown()
  await assert.rejects(launch)
  assert.equal(anyCard(core, task.id).dependencies.status, 'pending')
  const pkg = path.join(worktreePath, 'package.json')
  const { scripts, ...rest } = JSON.parse(await fs.readFile(pkg, 'utf8'))
  await fs.writeFile(pkg, JSON.stringify(rest))
  const next = start()
  await next.handlers['pty:start']({ taskId: task.id, launch: {} })
  const card = anyCard(next, task.id)
  assert.deepEqual([card.worktreePath, card.branch, card.dependencies], [worktreePath, branch, undefined])
  assert.equal(await INSTALLED(worktreePath), '2.0.0')
  assert.equal(sessions.starts.length, 1)
  assert.equal((await git(projectPath, 'branch', '--list', `${branch}*`)).split('\n').length, 1)
})
