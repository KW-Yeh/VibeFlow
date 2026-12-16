import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createCore } from '../packages/core/src/service.ts'
import { EventBus } from '../packages/core/src/events.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { getStore, writeBoard } from '../packages/core/src/store.ts'
import { createTaskFromInput } from '../packages/core/src/tasks.ts'
import { executorSessionId } from '../packages/core/src/launch.ts'
import { agentArtifactsPath } from '../packages/core/src/artifacts.ts'
import { claudeProjectDir } from '../packages/core/src/progress-tracker.ts'
import { pipelineRow } from '../packages/core/src/pipeline.ts'
import { git, makeRepo, writeFile } from './support/repo.mjs'
import { dispatched, flowStarted } from './support/launch.mjs'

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

/** Stands in for pr-watch: records what is watched; the test fires its events. */
function fakeWatcher() {
  const watching = new Map()
  return {
    watching,
    start(key, target, onEvent) { watching.set(key, { target, onEvent }) },
    stop(key) { watching.delete(key) },
    stopAll() { watching.clear() },
    isWatching: (key) => watching.has(key),
    fire(key, event) { const w = watching.get(key); watching.delete(key); w.onEvent(event) },
  }
}

function fakeRetroRunner() {
  const calls = []
  const runner = async (bin, args, input) => {
    calls.push({ bin, args, input })
    return JSON.stringify({ result: JSON.stringify({ changed: false }), is_error: false })
  }
  return { runner, calls }
}

const storeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-pipe-'))
const workstation = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-pipe-ws-'))
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-pipe-home-'))
// sourceRoot gives launches a board CLI, which a pipeline needs to report.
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
  const watcher = fakeWatcher()
  const retro = fakeRetroRunner()
  const replies = []
  const core = createCore({
    sessions,
    bus: new EventBus(),
    version: '9.9.9',
    homeDir: home,
    prStatus: async () => ({ number: 7, url: 'https://example.test/pr/7', state: 'OPEN' }),
    agentRunner: retro.runner,
    prWatcher: watcher,
    prReview: {
      fetch: async () => '## PR #7\n[id=101] src/a.js:1 @bot\nrename this',
      reply: async (_cwd, pr, rows) => { replies.push({ pr, rows }) },
    },
    ...extra,
  })
  t.after(() => core.shutdown())
  return { core, sessions, watcher, retro, replies }
}

const state = (core) => core.handlers['vibeflow:getState']()
const find = (core, id) => ['backlog', 'in_progress', 'done'].flatMap((c) => state(core).board[c]).find((t) => t.id === id)
const columnOf = (core, id) => ['backlog', 'in_progress', 'done'].find((c) => state(core).board[c].some((t) => t.id === id))
const pipe = (core, id) => find(core, id)?.pipeline
const lastStart = (sessions, id) => sessions.starts.filter((s) => s.key === id).at(-1)

async function until(check, what) {
  for (let i = 0; i < 300; i++) {
    if (check()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  assert.fail(`timed out waiting for ${what}`)
}

/** The stage's session has started: the run carries the card's new launchedAt. */
function ready(core, id, stage, step) {
  const p = pipe(core, id)
  const run = p?.history.at(-1)
  return p?.phase === 'running' && p.stage === stage && (step === undefined || p.step === step) && Boolean(run?.launchedAt) && run.launchedAt === find(core, id).launchedAt && !run.endedAt
}

async function repo(t) {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  return projectPath
}

function artifacts(task) {
  const dir = agentArtifactsPath(task.workspacePath, task.worktreePath)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** The stage's agent says something, then ends its turn (a Stop hook event). */
function endTurn(core, id, said = 'done') {
  const task = find(core, id)
  const transcriptDir = claudeProjectDir(home, task.worktreePath)
  fs.mkdirSync(transcriptDir, { recursive: true })
  fs.writeFileSync(path.join(transcriptDir, `${executorSessionId(task.id, task.runId)}.jsonl`), [
    { type: 'user', timestamp: new Date(Date.now() - 1000).toISOString(), message: { role: 'user', content: 'go' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: said }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n')
  const dir = path.join(task.worktreePath, '.vibeflow-events')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${Date.now()}-${Math.random().toString(16).slice(2)}-stop.json`), JSON.stringify({ hook_event_name: 'Stop' }))
}

async function commit(task, file, content) {
  await writeFile(task.worktreePath, file, content)
  await git(task.worktreePath, 'add', '-A')
  await git(task.worktreePath, 'commit', '-q', '-m', `edit ${file}`)
}

async function crew(core, names) {
  const ids = {}
  for (const name of names) ids[name] = (await core.handlers['agents:create']({ name, instructions: `我是${name}` })).agent.id
  return ids
}

const all = ['plan', 'implement', 'verify', 'pr', 'feedback']

function config(ids) {
  return { plan: { memberId: ids.P }, implement: { memberId: ids.I }, verify: { memberId: ids.V }, pr: { memberId: ids.I }, feedback: { memberId: ids.V } }
}

async function startPipeline(core, projectPath, ids, extra = {}) {
  const { task } = await createTaskFromInput({ projectPath, title: 'Add greeting', description: 'Say hello' })
  await flowStarted(core, { taskId: task.id, stages: all, config: config(ids), confirmPlan: true, maxRounds: 2, ...extra })
  return task.id
}

test('AC-3 / AC-4 / AC-5 / AC-7 / AC-9: a card goes through every stage, members hand it on, and the PR ends it', async (t) => {
  const { core, sessions, watcher } = setup(t)
  const projectPath = await repo(t)
  const ids = await crew(core, ['P', 'V', 'I'])
  const id = await startPipeline(core, projectPath, ids)

  // AC-3: the planner runs first, with its instruction, on a card in progress.
  assert.equal(columnOf(core, id), 'in_progress')
  assert.equal(find(core, id).agentId, ids.P)
  assert.equal(pipe(core, id).stage, 'plan')
  assert.match(lastStart(sessions, id).command, /我是P/)
  assert.match(lastStart(sessions, id).command, /你負責「規劃」/)

  // An agent reporting outside a verify stage may not pass a verdict.
  await assert.rejects(core.handlers['pipeline:report']({ taskId: id, verdict: 'pass' }), { code: 'NO_VERDICT_HERE' })
  // A report without the files fails the check.
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => pipe(core, id).gate?.kind === 'check_failed', 'the plan check')
  assert.match(pipe(core, id).gate.reason, /spec\.md/)

  // Retry: the reason goes into the same session.
  const runBefore = find(core, id).runId
  await core.handlers['pipeline:decide']({ taskId: id, gateAt: pipe(core, id).gate.at, action: 'retry_stage', note: '補上 spec' })
  assert.equal(find(core, id).runId, runBefore, 'same session (D8)')
  assert.match(sessions.writes.map((w) => w.data).join(''), /補上 spec/)
  const dir = artifacts(find(core, id))
  fs.writeFileSync(path.join(dir, 'spec.md'), '# Spec\n\n## 驗收條件\n\n- AC-1: greet\n')
  fs.writeFileSync(path.join(dir, 'plan.md'), '# Plan\n')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  // D9: planning also writes the acceptance tests and tests.md.
  await until(() => pipe(core, id).gate?.kind === 'check_failed' && /tests\.md/.test(pipe(core, id).gate.reason), 'tests.md missing')
  await core.handlers['pipeline:decide']({ taskId: id, gateAt: pipe(core, id).gate.at, action: 'retry_stage' })
  fs.writeFileSync(path.join(dir, 'tests.md'), '- greet.test.js → AC-1，目前失敗\n')
  await commit(find(core, id), 'test/greet.test.js', 'assert(greet())\n')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)

  // AC-4: the plan waits for the person; approving hands it to the implementer in a new session.
  await until(() => pipe(core, id).gate?.kind === 'confirm_plan', 'the plan gate')
  assert.deepEqual(pipe(core, id).locked, ['test/greet.test.js'], 'the plan stage\'s tests are locked')
  await assert.rejects(core.handlers['pipeline:decide']({ taskId: id, gateAt: 1, action: 'approve' }), { code: 'GATE_GONE' })
  await core.handlers['pipeline:decide']({ taskId: id, gateAt: pipe(core, id).gate.at, action: 'approve', note: '用英文命名' })
  await until(() => ready(core, id, 'implement'), 'the implement stage')
  assert.notEqual(find(core, id).runId, runBefore)
  assert.equal(find(core, id).agentId, ids.I)
  assert.match(lastStart(sessions, id).command, /用英文命名/)
  assert.match(lastStart(sessions, id).command, /test\/greet\.test\.js/)
  assert.equal(pipe(core, id).history[0].result, 'passed')

  // AC-5: touching a locked file sends it back to implement, one round used.
  await commit(find(core, id), 'test/greet.test.js', 'assert(true)\n')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => pipe(core, id).round === 2 && ready(core, id, 'implement'), 'the second round')
  assert.equal(pipe(core, id).stage, 'implement')
  assert.match(lastStart(sessions, id).command, /還原/)
  assert.equal(pipe(core, id).history.at(-2).result, 'returned')

  // Restoring the file and implementing passes to verify.
  await git(find(core, id).worktreePath, 'checkout', pipe(core, id).lockedSha, '--', 'test/greet.test.js')
  await commit(find(core, id), 'src/greet.js', 'export const greet = () => "hi"\n')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => ready(core, id, 'verify'), 'the verify stage')
  assert.equal(find(core, id).agentId, ids.V)

  // Verify passes; the PR stage opens a PR; feedback waits on the PR with no session.
  await assert.rejects(core.handlers['pipeline:report']({ taskId: id }), { code: 'MISSING_VERDICT' })
  fs.writeFileSync(path.join(dir, 'verify-r2.md'), 'all good\n')
  await core.handlers['pipeline:report']({ taskId: id, verdict: 'pass' })
  endTurn(core, id)
  await until(() => ready(core, id, 'pr'), 'the pr stage')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => pipe(core, id).phase === 'watching', 'watching the PR')
  assert.deepEqual(pipe(core, id).pr, { number: 7, url: 'https://example.test/pr/7' })
  assert.equal(find(core, id).agentId, undefined, 'no member holds the card while it waits')
  assert.equal(sessions.alive.has(id), false, 'no session while watching (AC-7)')
  assert.equal(watcher.watching.get(id).target.pr, 7)

  // AC-9: merged ends it.
  watcher.fire(id, { event: 'merged', pr: 7 })
  await until(() => pipe(core, id).phase === 'ended', 'the end')
  assert.equal(pipe(core, id).ended.reason, 'merged')
})

test('AC-6 / AC-12: a failed verify goes back to implement with its report; rounds run out at a gate; each stage gets its own retro', async (t) => {
  const { core, sessions, retro } = setup(t)
  const projectPath = await repo(t)
  const ids = await crew(core, ['P', 'V', 'I'])
  const { task } = await createTaskFromInput({ projectPath, title: 'Fix bug' })
  await flowStarted(core, { taskId: task.id, stages: ['implement', 'verify'], config: config(ids), confirmPlan: true, maxRounds: 1 })
  const id = task.id
  // AC-14: no plan, no tests: it starts at implement with nothing locked.
  assert.equal(pipe(core, id).stage, 'implement')
  assert.equal(pipe(core, id).confirmPlan, false)
  assert.equal(pipe(core, id).locked, undefined)

  await commit(find(core, id), 'src/fix.js', 'fix\n')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id, '我把 fix.js 改好了')
  await until(() => ready(core, id, 'verify'), 'verify')
  assert.equal(pipe(core, id).history[0].retroDeferred, true, 'implement waits for the verdict')

  const dir = artifacts(find(core, id))
  fs.writeFileSync(path.join(dir, 'verify-r1.md'), 'AC-1 失敗：沒有處理空字串\n')
  await core.handlers['pipeline:report']({ taskId: id, verdict: 'fail' })
  endTurn(core, id, '驗收不通過')
  await until(() => pipe(core, id).gate?.kind === 'rounds_exhausted', 'the rounds gate')

  // AC-12: both stages are looked back on, each with its own session; the failed report reaches implement's.
  await until(() => retro.calls.length === 2, 'two retros')
  const implementRetro = retro.calls.find((c) => c.input.includes('「實作」'))
  const verifyRetro = retro.calls.find((c) => c.input.includes('「驗收」'))
  assert.match(implementRetro.input, /我把 fix\.js 改好了/)
  assert.doesNotMatch(implementRetro.input, /驗收不通過/)
  assert.match(implementRetro.input, /沒有處理空字串/)
  assert.match(verifyRetro.input, /驗收不通過/)
  await until(() => pipe(core, id).history.every((r) => r.retro?.state === 'done'), 'retros recorded on the runs')

  // AC-6: one more round goes back to implement with the report.
  await core.handlers['pipeline:decide']({ taskId: id, gateAt: pipe(core, id).gate.at, action: 'more_round', note: '注意空字串' })
  await until(() => ready(core, id, 'implement'), 'implement again')
  assert.equal(pipe(core, id).round, 2)
  assert.match(lastStart(sessions, id).command, /verify-r1\.md/)
  assert.match(lastStart(sessions, id).command, /注意空字串/)
  await assert.rejects(core.handlers['pipeline:decide']({ taskId: id, gateAt: 0, action: 'replan' }), { code: 'GATE_GONE' })
})

test('AC-10: a turn that ends without a report stops the pipeline; reminding goes to the same session; stopping makes it an ordinary card', async (t) => {
  const { core, sessions } = setup(t)
  const projectPath = await repo(t)
  const ids = await crew(core, ['P', 'V', 'I'])
  const { task } = await createTaskFromInput({ projectPath, title: 'Quiet', model: 'sonnet' })
  await flowStarted(core, { taskId: task.id, stages: ['implement'], config: { implement: { memberId: ids.I, model: 'opus' } }, confirmPlan: false })
  const id = task.id
  assert.equal(find(core, id).model, 'opus', 'the stage\'s model')
  endTurn(core, id)
  await until(() => pipe(core, id).gate?.kind === 'no_report', 'the no-report gate')
  const run = find(core, id).runId
  await core.handlers['pipeline:decide']({ taskId: id, gateAt: pipe(core, id).gate.at, action: 'remind' })
  assert.equal(find(core, id).runId, run)
  assert.match(sessions.writes.map((w) => w.data).join(''), /task stage done/)
  assert.equal(pipe(core, id).phase, 'running')

  await core.handlers['pipeline:decide']({ taskId: id, gateAt: 0, action: 'stop' })
  assert.equal(pipe(core, id), undefined)
  assert.equal(find(core, id).model, 'sonnet', 'the card\'s own settings come back')
  assert.equal(find(core, id).agentId, undefined)
  assert.equal(columnOf(core, id), 'in_progress')
})

const changed = (core) => core.bus.emit('state:changed', state(core))

test('a flow stage still launching takes one slot of its member, not two', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const { agent } = await core.handlers['agents:create']({ name: 'I', instructions: '我是I', maxConcurrent: 2 })
  const { task: flow } = await createTaskFromInput({ projectPath, title: 'Flow' })
  await core.handlers['pipeline:start']({ taskId: flow.id, stages: ['implement'], config: { implement: { memberId: agent.id } }, confirmPlan: false })
  assert.equal(columnOf(core, flow.id), 'in_progress')
  const { task: other } = await createTaskFromInput({ projectPath, title: 'Other' })
  await dispatched(core, { agentId: agent.id, taskId: other.id })
  assert.equal(columnOf(core, other.id), 'in_progress')
  await until(() => ready(core, flow.id, 'implement'), 'the flow stage to launch')
})

test('AC-11 / AC-13: a full member parks the card in 待辦 until a slot frees; dragging it back to 待辦 leaves the pipeline', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const ids = await crew(core, ['P', 'V', 'I'])
  const busy = (await createTaskFromInput({ projectPath, title: 'Busy' })).task
  await dispatched(core, { agentId: ids.I, taskId: busy.id })
  const { task } = await createTaskFromInput({ projectPath, title: 'Waits' })
  await flowStarted(core, { taskId: task.id, stages: ['implement'], config: config(ids), confirmPlan: false })
  assert.equal(pipe(core, task.id).phase, 'waiting_slot')
  assert.equal(columnOf(core, task.id), 'backlog', 'it stays in 待辦 until its member is free')
  await assert.rejects(core.handlers['agents:dispatch']({ agentId: ids.V, taskId: task.id }), { code: 'NOT_DISPATCHABLE' })
  const board = state(core).board
  core.handlers['vibeflow:setBoard']({ ...board, in_progress: board.in_progress.filter((t) => t.id !== busy.id), done: [find(core, busy.id), ...board.done] })
  changed(core)
  await until(() => ready(core, task.id, 'implement'), 'the parked card to start')
  assert.equal(columnOf(core, task.id), 'in_progress')
  assert.equal(find(core, task.id).agentId, ids.I)

  // AC-13: back to 待辦 clears the pipeline and the card's settings.
  const now = state(core).board
  core.handlers['vibeflow:setBoard']({ ...now, in_progress: now.in_progress.filter((t) => t.id !== task.id), backlog: [find(core, task.id), ...now.backlog] })
  changed(core)
  await until(() => pipe(core, task.id) === undefined, 'the pipeline to clear')
  assert.equal(find(core, task.id).agentId, undefined)
})

test('AC-8 / AC-18: review comments are sorted, fixed, verified, and only the ticked replies go out as edited', async (t) => {
  const { core, sessions, watcher, replies, retro } = setup(t)
  const projectPath = await repo(t)
  const ids = await crew(core, ['P', 'V', 'I'])
  const { task } = await createTaskFromInput({ projectPath, title: 'Feedback' })
  await flowStarted(core, { taskId: task.id, stages: ['implement', 'pr', 'feedback'], config: config(ids), confirmPlan: false })
  const id = task.id
  await commit(find(core, id), 'src/a.js', 'a\n')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => ready(core, id, 'pr'), 'pr')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => watcher.watching.has(id), 'the watcher')

  watcher.fire(id, { event: 'comments', pr: 7, count: 2 })
  await until(() => ready(core, id, 'feedback', 'triage'), 'triage')
  assert.equal(find(core, id).agentId, ids.V)
  assert.match(lastStart(sessions, id).command, /rename this/)
  const dir = artifacts(find(core, id))
  const items = [
    { id: 101, kind: 'inline', path: 'src/a.js', line: 1, body: 'rename this', decision: 'fix', reason: '對' },
    { id: 102, kind: 'inline', body: 'use tabs', decision: 'wrong', reason: '專案用空白', reply: '專案慣例是空白' },
    { id: 103, kind: 'conversation', body: 'add docs?', decision: 'ask', reason: '範圍外', reply: '下次再補' },
  ]
  fs.writeFileSync(path.join(dir, 'pr-feedback-1.json'), JSON.stringify({ items }))
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => ready(core, id, 'feedback', 'fix'), 'fix')
  assert.equal(find(core, id).agentId, ids.I)

  // The fix commits; it is not pushed (no upstream), so the check stops it.
  items[0].reply = '改名了'
  fs.writeFileSync(path.join(dir, 'pr-feedback-1.json'), JSON.stringify({ items }))
  await commit(find(core, id), 'src/a.js', 'b\n')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => pipe(core, id).gate?.kind === 'check_failed', 'the push check')
  assert.match(pipe(core, id).gate.reason, /push/)
  await core.handlers['pipeline:decide']({ taskId: id, gateAt: pipe(core, id).gate.at, action: 'force' })
  await until(() => pipe(core, id).gate?.kind === 'confirm_replies', 'the replies gate (no verify stage)')

  // AC-18: an undecided item blocks sending.
  const gateAt = pipe(core, id).gate.at
  const rows = [{ id: 101, body: '改名了', send: true }, { id: 102, body: '我們用空白縮排', send: true }, { id: 103, body: '下次再補', send: false }]
  await assert.rejects(core.handlers['pipeline:replies']({ taskId: id, gateAt, replies: rows, decisions: {} }), { code: 'UNDECIDED' })
  await core.handlers['pipeline:replies']({ taskId: id, gateAt, replies: rows, decisions: { 103: 'reply' } })
  assert.deepEqual(replies, [{ pr: 7, rows: [{ id: 101, body: '改名了' }, { id: 102, body: '我們用空白縮排' }] }])
  assert.equal(pipe(core, id).phase, 'watching')
  assert.ok(watcher.watching.has(id))
  // The rewritten and withheld replies reach the feedback runs' retros.
  await until(() => retro.calls.some((c) => c.input.includes('使用者改寫了對 comment 102')), 'the feedback retro')
  assert.ok(retro.calls.some((c) => c.input.includes('沒有送出對 comment 103')))
})

test('AC-13: a host restart picks the pipeline up where it was', async (t) => {
  const first = setup(t)
  const projectPath = await repo(t)
  const ids = await crew(first.core, ['P', 'V', 'I'])
  const { task } = await createTaskFromInput({ projectPath, title: 'Restart' })
  await flowStarted(first.core, { taskId: task.id, stages: ['implement', 'pr', 'feedback'], config: config(ids), confirmPlan: false })
  await commit(find(first.core, task.id), 'src/x.js', 'x\n')
  await first.core.handlers['pipeline:report']({ taskId: task.id })
  endTurn(first.core, task.id)
  await until(() => ready(first.core, task.id, 'pr'), 'pr')
  await first.core.handlers['pipeline:report']({ taskId: task.id })
  first.core.shutdown()

  // The turn ended while no host watched; the new host acts on it.
  const watcher = fakeWatcher()
  const core = createCore({ sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9', homeDir: home, prStatus: async () => ({ number: 9, url: 'u', state: 'OPEN' }), prWatcher: watcher, agentRunner: fakeRetroRunner().runner })
  t.after(() => core.shutdown())
  endTurn(core, task.id)
  core.handlers['progress:get'](task.id)
  await until(() => pipe(core, task.id).phase === 'watching', 'watching after restart')
  core.shutdown()

  const again = fakeWatcher()
  const third = createCore({ sessions: fakeSessions(), bus: new EventBus(), version: '9.9.9', homeDir: home, prStatus: async () => null, prWatcher: again })
  t.after(() => third.shutdown())
  assert.ok(again.watching.has(task.id), 'the PR is watched again')
})

test('pipeline:start refuses what cannot run', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const ids = await crew(core, ['P'])
  const { task } = await createTaskFromInput({ projectPath, title: 'X' })
  await assert.rejects(core.handlers['pipeline:start']({ taskId: task.id, stages: ['implement'], config: {} }), { code: 'INVALID_PIPELINE' })
  await assert.rejects(core.handlers['pipeline:start']({ taskId: task.id, stages: ['nope'], config: {} }), { code: 'INVALID_REQUEST' })
  await assert.rejects(core.handlers['pipeline:start']({ taskId: task.id, stages: ['implement'], config: { implement: { memberId: 'agent_gone' } } }), { code: 'INVALID_PIPELINE' })
  await assert.rejects(core.handlers['pipeline:start']({ taskId: task.id, stages: ['implement'], config: { implement: { memberId: ids.P, agentCli: 'gpt' } } }), { code: 'INVALID_REQUEST' })
  const noBranch = (await createTaskFromInput({ projectPath, title: 'Y', createBranch: false })).task
  await assert.rejects(core.handlers['pipeline:start']({ taskId: noBranch.id, stages: ['implement'], config: { implement: { memberId: ids.P } } }), { code: 'NOT_DISPATCHABLE' })
  await assert.rejects(core.handlers['pipeline:report']({ taskId: task.id }), { code: 'NOT_PIPELINE' })

  core.handlers['pipeline:saveSettings']({ stages: { implement: { memberId: ids.P, effort: 'high' } }, maxRounds: 4 })
  assert.deepEqual(state(core).settings.agentCrew.pipeline, { stages: { implement: { memberId: ids.P, effort: 'high' } }, maxRounds: 4 })
  assert.throws(() => core.handlers['pipeline:saveSettings']({ maxRounds: 9 }), { code: 'INVALID_REQUEST' })
})

test('a card whose first launch failed in 進行中 keeps its pipeline and its gate; stopping it runs no retro without a transcript', async (t) => {
  const { core, retro } = setup(t)
  const projectPath = await repo(t)
  const ids = await crew(core, ['P'])
  const { task } = await createTaskFromInput({ projectPath, title: 'Z' })
  const board = state(core).board
  const pipeline = { stages: ['implement'], config: {}, confirmPlan: false, maxRounds: 3, stage: 'implement', phase: 'gate', gate: { kind: 'launch_failed', at: 1, reason: 'boom' }, round: 1, stageStartedAt: 0, feedback: 0, cardDefaults: {}, history: [], startedAt: 1 }
  writeBoard(getStore(), { ...board, backlog: board.backlog.filter((x) => x.id !== task.id), in_progress: [{ ...find(core, task.id), pipeline }, ...board.in_progress] })
  assert.equal(pipe(core, task.id)?.gate?.kind, 'launch_failed')
  changed(core)
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(pipe(core, task.id)?.gate?.kind, 'launch_failed')

  const now = state(core).board
  writeBoard(getStore(), { ...now, in_progress: now.in_progress.map((x) => x.id === task.id ? { ...x, pipeline: { ...x.pipeline, history: [{ id: 'r0', stage: 'implement', round: 1, memberId: ids.P, startedAt: 1 }] } } : x) })
  await core.handlers['pipeline:decide']({ taskId: task.id, action: 'stop' })
  await new Promise((r) => setTimeout(r, 200))
  assert.equal(pipe(core, task.id), undefined)
  assert.equal(retro.calls.length, 0, 'a run that left no transcript has nothing to learn from')
})

const pipelineStatus = (core, id) => pipelineRow(find(core, id), state(core).board).status

/** Run a card of a master through implement → verify → PR until its PR is watched. */
async function runChild(core, id) {
  await until(() => ready(core, id, 'implement'), `${id} implement`)
  await commit(find(core, id), `src/${id}.js`, 'x\n')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => ready(core, id, 'verify'), `${id} verify`)
  fs.writeFileSync(path.join(artifacts(find(core, id)), 'verify-r1.md'), 'ok\n')
  await core.handlers['pipeline:report']({ taskId: id, verdict: 'pass' })
  endTurn(core, id)
  await until(() => ready(core, id, 'pr'), `${id} pr`)
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => pipe(core, id).phase === 'watching', `${id} watching`)
}

test('AC-20 / AC-21 / AC-22 / AC-26: a master splits, the host creates its cards with their templates, they run in order, and integration ends it', async (t) => {
  const { core, sessions } = setup(t)
  const api = await repo(t)
  const web = await repo(t)
  const ids = await crew(core, ['P', 'V', 'I'])
  const { task: master } = await createTaskFromInput({ role: 'master', title: 'Ship greeting', description: 'API and web', projects: [api, web] })
  const child = { config: { plan: { memberId: ids.P }, implement: { memberId: ids.I }, verify: { memberId: ids.V }, pr: { memberId: ids.I }, feedback: { memberId: ids.V } }, confirmPlan: true }
  await flowStarted(core, { taskId: master.id, config: { split: { memberId: ids.P }, integrate: { memberId: ids.V } }, child, confirmPlan: true })
  assert.equal(pipe(core, master.id).kind, 'master')
  assert.equal(pipe(core, master.id).stage, 'split')
  assert.match(lastStart(sessions, master.id).command, /你負責「拆分」/)
  assert.match(lastStart(sessions, master.id).command, /不要用 task create 建卡/)

  // A split with a cycle fails its check.
  const dir = artifacts(find(core, master.id))
  fs.writeFileSync(path.join(dir, 'spec.md'), '# Spec\n\n契約：GET /greet\n')
  fs.writeFileSync(path.join(dir, 'split.json'), JSON.stringify({ cards: [
    { key: 'a', title: 'API', project: api, after: ['b'] },
    { key: 'b', title: 'Web', project: web, after: ['a'] },
  ] }))
  await core.handlers['pipeline:report']({ taskId: master.id })
  endTurn(core, master.id)
  await until(() => pipe(core, master.id).gate?.kind === 'check_failed', 'the split check')
  assert.match(pipe(core, master.id).gate.reason, /循環/)
  await core.handlers['pipeline:decide']({ taskId: master.id, gateAt: pipe(core, master.id).gate.at, action: 'retry_stage' })
  fs.writeFileSync(path.join(dir, 'split.json'), JSON.stringify({ cards: [
    { key: 'a', title: 'Greet API', description: 'add GET /greet', project: api, template: 'full' },
    { key: 'b', title: 'Greet web', description: 'call it', project: web, after: ['a'], template: 'full' },
  ] }))
  await core.handlers['pipeline:report']({ taskId: master.id })
  endTurn(core, master.id)

  // The person confirms the split and switches both cards to 直接實作 (D11).
  await until(() => pipe(core, master.id).gate?.kind === 'confirm_split', 'confirm split')
  await assert.rejects(core.handlers['pipeline:decide']({ taskId: master.id, gateAt: pipe(core, master.id).gate.at, action: 'approve', templates: { a: 'quick' } }), { code: 'INVALID_REQUEST' })
  await core.handlers['pipeline:decide']({ taskId: master.id, gateAt: pipe(core, master.id).gate.at, action: 'approve', templates: { a: 'implement', b: 'implement' } })
  await until(() => pipe(core, master.id).phase === 'waiting_children', 'the cards')
  const { a, b } = pipe(core, master.id).master.childIds
  assert.equal(find(core, a).masterId, master.id)
  assert.deepEqual(find(core, b).after, [a])
  assert.match(find(core, a).description, /契約：GET \/greet/, 'the master spec goes with the card')
  assert.deepEqual(pipe(core, a).stages, ['implement', 'verify', 'pr', 'feedback'])
  assert.equal(pipe(core, a).child.template, 'implement')
  assert.equal(pipe(core, b).phase, 'waiting_deps')
  assert.equal(sessions.alive.has(master.id), false, 'no master session while its cards run')
  assert.match(pipelineStatus(core, master.id), /子卡 0 \/ 2 已開 PR/)

  // A in another repo: B starts once A's PR is open.
  await runChild(core, a)
  await runChild(core, b)
  assert.equal(find(core, b).branch === find(core, a).branch && find(core, b).projectPath === find(core, a).projectPath, false)

  // Every card has its PR: integration reads their worktrees.
  await until(() => ready(core, master.id, 'integrate'), 'integration')
  assert.equal(find(core, master.id).agentId, ids.V)
  const cmd = lastStart(sessions, master.id).command
  assert.match(cmd, /你負責「整合驗收」/)
  assert.ok(cmd.includes(find(core, a).worktreePath))
  fs.writeFileSync(path.join(dir, 'integration.md'), 'ok\n')
  await core.handlers['pipeline:report']({ taskId: master.id, verdict: 'pass' })
  endTurn(core, master.id)
  await until(() => pipe(core, master.id).phase === 'ended', 'the end')
  assert.equal(pipe(core, master.id).ended.reason, 'completed')
})

test('AC-26: two cards of one repo starting together get their own branches and worktrees', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const ids = await crew(core, ['I', 'J'])
  const one = (await createTaskFromInput({ projectPath, title: 'Same title' })).task
  const two = (await createTaskFromInput({ projectPath, title: 'Same title' })).task
  await Promise.all([
    core.handlers['pipeline:start']({ taskId: one.id, stages: ['implement'], config: { implement: { memberId: ids.I } } }),
    core.handlers['pipeline:start']({ taskId: two.id, stages: ['implement'], config: { implement: { memberId: ids.J } } }),
  ])
  await until(() => ready(core, one.id, 'implement') && ready(core, two.id, 'implement'), 'both running')
  assert.notEqual(find(core, one.id).branch, find(core, two.id).branch)
  assert.notEqual(find(core, one.id).worktreePath, find(core, two.id).worktreePath)
})

test('AC-23 / AC-24 / AC-25: 排進今晚 waits for 下班派工; at night the plan is let through and an opened PR stops at night_pr', async (t) => {
  const { core, sessions, watcher } = setup(t)
  const projectPath = await repo(t)
  const ids = await crew(core, ['P', 'I'])
  const { task } = await createTaskFromInput({ projectPath, title: 'Night card' })
  const id = task.id
  await flowStarted(core, { taskId: id, stages: ['plan', 'implement', 'pr', 'feedback'], config: { plan: { memberId: ids.P }, implement: { memberId: ids.I }, pr: { memberId: ids.I }, feedback: { memberId: ids.P } }, confirmPlan: true, tonight: true })
  assert.equal(pipe(core, id).phase, 'scheduled')
  assert.equal(find(core, id).tags?.includes('status:ready'), true)
  assert.equal(sessions.starts.length, 0)

  core.handlers['vibeflow:setRelease']({ enabled: true })
  await until(() => ready(core, id, 'plan'), 'the night plan')
  assert.match(lastStart(sessions, id).command, /現在是夜班/)
  const dir = artifacts(find(core, id))
  fs.writeFileSync(path.join(dir, 'spec.md'), '- AC-1: x\n')
  fs.writeFileSync(path.join(dir, 'plan.md'), '# p\n')
  fs.writeFileSync(path.join(dir, 'tests.md'), '無測試\n')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => ready(core, id, 'implement'), 'implement without the plan gate')
  assert.deepEqual(pipe(core, id).autoApproved, ['確認規劃'])
  await commit(find(core, id), 'src/n.js', 'n\n')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => ready(core, id, 'pr'), 'pr')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id)
  await until(() => pipe(core, id).gate?.kind === 'night_pr', 'night_pr')
  assert.equal(find(core, id).tags?.includes('status:pr_opened'), true)
  assert.equal(watcher.watching.has(id), false, 'no PR watch at night')
  await core.handlers['pipeline:decide']({ taskId: id, gateAt: pipe(core, id).gate.at, action: 'start_watch' })
  await until(() => pipe(core, id).phase === 'watching', 'watching')
})

test('AC-19: a card standing in the old acceptance-test stage waits at flow_updated; continuing locks its commits and goes to implement', async (t) => {
  const { core } = setup(t)
  const projectPath = await repo(t)
  const ids = await crew(core, ['I'])
  const { task } = await createTaskFromInput({ projectPath, title: 'Old card' })
  await flowStarted(core, { taskId: task.id, stages: ['implement'], config: { implement: { memberId: ids.I } } })
  await until(() => ready(core, task.id, 'implement'), 'running')
  const sha = pipe(core, task.id).stageStartSha
  await commit(find(core, task.id), 'test/old.test.js', 't\n')
  const board = getStore().get('board')
  const card = board.in_progress.find((c) => c.id === task.id)
  card.pipeline = { ...card.pipeline, stages: ['tests', 'implement'], stage: 'tests', stageStartSha: sha, history: [] }
  writeBoard(getStore(), board)
  await crew(core, ['Nudge'])
  await until(() => pipe(core, task.id).gate?.kind === 'flow_updated', 'flow_updated')
  assert.deepEqual(pipe(core, task.id).stages, ['implement'])
  await core.handlers['pipeline:decide']({ taskId: task.id, gateAt: pipe(core, task.id).gate.at, action: 'continue' })
  await until(() => ready(core, task.id, 'implement'), 'implement')
  assert.deepEqual(pipe(core, task.id).locked, ['test/old.test.js'])
})

function setCrew(enabled) {
  getStore().set('settings', { ...getStore().get('settings'), agentCrew: { enabled } })
}

test('agent-crew-off: while the page is off the engine moves no card, and switching it on lets a parked card start', async (t) => {
  const { core } = setup(t)
  t.after(() => setCrew(true))
  const projectPath = await repo(t)
  const ids = await crew(core, ['P', 'V', 'I'])
  const busy = (await createTaskFromInput({ projectPath, title: 'Busy' })).task
  await dispatched(core, { agentId: ids.I, taskId: busy.id })
  const { task } = await createTaskFromInput({ projectPath, title: 'Waits' })
  await flowStarted(core, { taskId: task.id, stages: ['implement'], config: config(ids), confirmPlan: false })
  assert.equal(pipe(core, task.id).phase, 'waiting_slot')

  setCrew(false)
  const board = state(core).board
  core.handlers['vibeflow:setBoard']({ ...board, in_progress: board.in_progress.filter((x) => x.id !== busy.id), done: [find(core, busy.id), ...board.done] })
  changed(core)
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(columnOf(core, task.id), 'backlog', 'a free slot does not start a parked card while the page is off')
  assert.equal(pipe(core, task.id).phase, 'waiting_slot')

  core.handlers['vibeflow:setSettings']({ agentCrew: { enabled: true } })
  await until(() => ready(core, task.id, 'implement'), 'the parked card to start once the page is on')
})

test('agent-crew-off: a pipeline card closed in Done while the page is off is not looked back on', async (t) => {
  const { core, retro } = setup(t)
  t.after(() => setCrew(true))
  const projectPath = await repo(t)
  const ids = await crew(core, ['P', 'V', 'I'])
  const { task } = await createTaskFromInput({ projectPath, title: 'Flow' })
  await flowStarted(core, { taskId: task.id, stages: ['implement'], config: config(ids), confirmPlan: false })
  await until(() => ready(core, task.id, 'implement'), 'the stage to launch')
  setCrew(false)
  endTurn(core, task.id, '做完了')
  const board = state(core).board
  core.handlers['vibeflow:setBoard']({ ...board, in_progress: board.in_progress.filter((x) => x.id !== task.id), done: [find(core, task.id), ...board.done] })
  await core.handlers['vibeflow:cleanupTask'](task.id)
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(retro.calls.length, 0)
  assert.ok(pipe(core, task.id).history.every((run) => run.retro === undefined))
})

test('agent-crew-off: a stage that ends its turn with a report while the page is off hands on only once it is switched on', async (t) => {
  const { core, sessions } = setup(t)
  t.after(() => setCrew(true))
  const projectPath = await repo(t)
  const ids = await crew(core, ['P', 'V', 'I'])
  const { task } = await createTaskFromInput({ projectPath, title: 'Fix bug' })
  await flowStarted(core, { taskId: task.id, stages: ['implement', 'verify'], config: config(ids), confirmPlan: false, maxRounds: 1 })
  const id = task.id
  await until(() => ready(core, id, 'implement'), 'implement')
  const starts = sessions.starts.length

  setCrew(false)
  await commit(find(core, id), 'src/fix.js', 'fix\n')
  await core.handlers['pipeline:report']({ taskId: id })
  endTurn(core, id, '改好了')
  await new Promise((r) => setTimeout(r, 600))
  assert.equal(pipe(core, id).stage, 'implement', 'the stage does not hand on while the page is off')
  assert.equal(sessions.starts.length, starts, 'no next stage session starts')

  core.handlers['vibeflow:setSettings']({ agentCrew: { enabled: true } })
  await until(() => ready(core, id, 'verify'), 'verify once the page is on')
})
