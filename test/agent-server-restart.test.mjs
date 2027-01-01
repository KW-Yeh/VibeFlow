import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { ofRun, endRun, listProcesses, MARK_ENV, startedAt } from '../packages/agent-server/src/processes.ts'
import { createStore } from '../packages/agent-server/src/store.ts'
import { makeAgents, NOW, until } from './support/agents.mjs'
import { makeTmpDirSync } from './support/tmp.mjs'

const isCheck = (turn) => Boolean(turn.options.schema)

/** The factory outlives the host that crashed: what it was given stays given. */
function factory(orders = []) {
  return {
    orders,
    submit: async ({ origin, text }) => {
      orders.push({ origin, text })
      return { id: `f-${orders.length}` }
    },
    find(origin) {
      const i = orders.findIndex((o) => o.origin === origin)
      return i < 0 ? null : { id: `f-${i + 1}`, title: '工作單', outcome: 'done', items: [] }
    },
    result: () => '完成，PR 開好了',
  }
}

/** Sends one order, says something in between, and finishes: each write of it is a place to crash. */
const act = async (turn, cli) => {
  if (isCheck(turn)) return { outcome: 'done', structured: { results: [{ id: 'C2', pass: true, evidence: '有', sameAsBefore: false }] } }
  if (turn.prompt.includes('交給工廠的工作結束了')) {
    fs.writeFileSync(path.join(turn.options.cwd, 'done.txt'), 'x')
    await cli.report('done', { note: '好了' })
    return '收到工廠的結果'
  }
  await cli.report('handoff', { text: '# 工作單' })
  return '交出去了'
}

test('a host that ends at any single write goes on by itself, and sends no order twice', async () => {
  const crashes = []
  const f = factory()
  const h = makeAgents(act, { deps: { factory: f } })
  const real = { rename: fs.renameSync, append: fs.appendFileSync }
  const crash = () => {
    const to = makeTmpDirSync('vf-crash-')
    fs.cpSync(h.dir, to, { recursive: true })
    crashes.push({ dir: to, orders: [...f.orders] })
  }
  h.call('settings', { review: false })
  const agentId = h.agent({ projectPath: makeTmpDirSync('vf-proj-') })
  const { id } = h.call('goal:create', { agentId, text: '做事', criteria: [{ kind: 'file', text: 'done.txt' }, { kind: 'judge', text: '好' }] })
  fs.renameSync = (...a) => { real.rename(...a); crash() }
  fs.appendFileSync = (...a) => { real.append(...a); crash() }
  try {
    await h.server.start()
    await until(() => (h.server.tick(), h.goal(id).status === 'done'), 'the goal')
    await h.idle()
  } finally {
    fs.renameSync = real.rename
    fs.appendFileSync = real.append
  }
  await h.server.stop()
  assert.ok(crashes.length > 20, `${crashes.length} places to crash`)

  for (const [i, { dir, orders }] of crashes.entries()) {
    const g = factory(orders)
    const next = makeAgents(act, { dir, deps: { factory: g } })
    await next.server.start()
    await until(() => (next.server.tick(), next.goal(id).status === 'done'), `crash ${i} to finish; it is ${next.goal(id).status} ${JSON.stringify(next.goal(id).waiting)}`)
    await next.idle()
    assert.equal(g.orders.length, 1, `crash ${i}: one order`)
    const events = next.server.store.events(`goal-${id}`)
    assert.deepEqual(events.map((e) => e.seq), events.map((_, n) => n + 1), `crash ${i}: every event once, in order`)
    assert.equal(events.filter((e) => e.type === 'goal' && e.status === 'done').length, 1, `crash ${i}: done once`)
    await next.server.stop()
  }
})

test('a run that was cut off: its processes end first, then the agent is told to look what was done', async () => {
  const order = []
  const h = makeAgents(async () => undefined)
  h.call('settings', { review: false })
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '做事', criteria: [{ kind: 'file', text: 'a.txt' }] })
  await h.server.start()
  await until(() => h.state().threads[`goal-${id}`]?.sessions && Object.keys(h.state().threads[`goal-${id}`].sessions).length)
  const { mark } = h.state().runs[0]
  const copy = makeTmpDirSync('vf-crash-')
  fs.cpSync(h.dir, copy, { recursive: true })
  await h.server.stop()

  const next = makeAgents(async (turn, cli) => {
    order.push('turn')
    await cli.report('ask', { text: '?' })
    return ''
  }, { dir: copy, endRun: async (run) => (order.push(run.mark), true) })
  await next.server.start()
  await next.status(id, 'waiting')
  assert.deepEqual(order.slice(0, 2), [mark, 'turn'])
  assert.equal(next.turns[0].options.sessionId, 'session-1')
  assert.match(next.turns[0].prompt, /做到一半時中斷了/)
  await next.server.stop()
})

test('a run whose processes will not end is not done again', async () => {
  const h = makeAgents(async () => undefined)
  h.call('settings', { review: false })
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '做事', criteria: [{ kind: 'file', text: 'a.txt' }] })
  await h.server.start()
  await until(() => h.turns.length === 1)
  const copy = makeTmpDirSync('vf-crash-')
  fs.cpSync(h.dir, copy, { recursive: true })
  await h.server.stop()
  const next = makeAgents(async () => 'x', { dir: copy, endRun: async () => false })
  await next.server.start()
  assert.equal(next.turns.length, 0)
  assert.equal(next.goal(id).waiting.kind, 'error')
  await next.server.stop()
})

test('without its conversation the agent gets the goal, the plan, what happened and the files', async () => {
  const h = makeAgents(async (turn, cli) => {
    if (cli.n === 1) {
      fs.writeFileSync(path.join(turn.options.cwd, 'half.md'), 'x')
      await cli.report('plan', { text: '- 第一步\n- 第二步' })
      await cli.report('continue', { note: '第一步好了' })
      return '做了第一步'
    }
    if (turn.options.sessionId) return { outcome: 'error', error: 'No conversation found', lostSession: true }
    await cli.report('ask', { text: '?' })
    return ''
  })
  h.call('settings', { review: false })
  const { id } = h.call('goal:create', { agentId: h.agent(), text: '寫兩段', criteria: [{ kind: 'file', text: 'a.txt' }] })
  await h.server.start()
  await h.status(id, 'waiting')
  for (const part of ['寫兩段', '- 第二步', '第一步好了', 'half.md', 'C1']) assert.ok(h.turns[2].prompt.includes(part), part)
  await h.server.stop()
})

test('a record cut off in its last line is mended; one damaged inside is left alone', () => {
  const dir = makeTmpDirSync('vf-agents-')
  const events = []
  const open = () => createStore(dir, { now: () => NOW, onEvent: (_id, e) => events.push(e) })
  const first = open()
  for (const text of ['一', '二', '三']) first.commit((d) => d.add('t1', { type: 'message', from: 'person', text }))
  const file = path.join(dir, 'events', 't1.jsonl')
  fs.appendFileSync(file, '{"seq":4,"at":1,"ty')
  const second = open()
  assert.deepEqual(second.events('t1').map((e) => e.text), ['一', '二', '三'])
  second.commit((d) => d.add('t1', { type: 'message', from: 'person', text: '四' }))
  assert.deepEqual(open().events('t1').map((e) => e.seq), [1, 2, 3, 4])
  assert.throws(() => second.commit((d) => { d.state.goals.push({}); throw new Error('no') }), /no/)
  assert.equal(second.state.goals.length, 0)

  const lines = fs.readFileSync(file, 'utf8').split('\n')
  lines[1] = 'broken'
  fs.writeFileSync(file, lines.join('\n'))
  const third = open()
  assert.throws(() => third.commit((d) => d.add('t1', { type: 'message', from: 'person', text: '五' })), /第 2 行/)
  assert.equal(fs.readFileSync(file, 'utf8'), lines.join('\n'))
})

test('details go after their time, what was said and decided stays', () => {
  const dir = makeTmpDirSync('vf-agents-')
  let now = NOW
  const store = createStore(dir, { now: () => now, onEvent() {} })
  store.commit((d) => d.add('t1', { type: 'message', from: 'person', text: '早' }))
  store.log('t1', { type: 'tool', runId: 'r', name: 'Bash', text: 'ls' })
  now += 1000
  store.log('t1', { type: 'tool', runId: 'r', name: 'Bash', text: 'pwd' })
  store.prune(now)
  assert.deepEqual(store.events('t1').map((e) => e.text), ['早', 'pwd'])
  store.log('t1', { type: 'tool', runId: 'r', name: 'Bash', text: 'id' })
  assert.equal(createStore(dir, { now: () => now, onEvent() {} }).last('t1').seq, 4)
})

test('everything a run started is found and ended, also what left its process group', { skip: process.platform === 'win32' }, async () => {
  const dir = makeTmpDirSync('vf-procs-')
  const file = path.join(dir, 'ticks')
  const mark = `mark-${process.pid}`
  // A command in a group of its own whose parent is gone, as after a killed CLI.
  const child = `require('fs'); setInterval(() => require('fs').appendFileSync(${JSON.stringify(file)}, 'x'), 20)`
  const parent = spawn(process.execPath, ['-e', `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { detached: true, stdio: 'ignore' }).unref(); setInterval(() => {}, 1000)`], { env: { ...process.env, NODE_OPTIONS: '', [MARK_ENV]: mark }, stdio: 'ignore' })
  await until(() => fs.existsSync(file), 'the command to write')
  const pidStarted = await startedAt(parent.pid)
  parent.kill('SIGKILL')
  await until(async () => !(await listProcesses()).some((p) => p.pid === parent.pid))
  assert.equal(await endRun({ mark, pid: parent.pid, pidStarted }), true)
  const size = fs.statSync(file).size
  await new Promise((r) => setTimeout(r, 120))
  assert.equal(fs.statSync(file).size, size)
  assert.equal(await endRun({ mark: 'nobody', pid: process.pid, pidStarted: 'another time' }), true, 'a pid that went to another process is not touched')
})

test('on Windows, children of a CLI that ended are its own only when they began after it', () => {
  const all = [{ pid: 7, ppid: 5, started: '200', marked: false }, { pid: 8, ppid: 5, started: '050', marked: false }, { pid: 9, ppid: 7, started: '210', marked: false }]
  const found = (run, on = 'win32') => ofRun(all, run, on).map((p) => p.pid)
  assert.deepEqual(found({ pid: 5, pidStarted: '100' }), [7, 9])
  assert.deepEqual(found({ pid: 5 }), [], 'not known when it began: the number may have been someone else\'s')
  assert.deepEqual(found({ pid: 5, pidStarted: '100' }, 'linux'), [])
})
