import test from 'node:test'
import assert from 'node:assert/strict'

import { builtinNodes, defaultCanvasState, nodeSessionKey } from '../packages/core/src/canvas.ts'
import { WAIT_ACTIONS } from '../packages/core/src/factory-view.ts'
import { createGateway, createLedger, parseCommand } from '../packages/core/src/remote/gateway.ts'
import { buildState, createHider, projectId } from '../packages/core/src/remote/snapshot.ts'

const NOW = 10_000_000
const HOME = 'C:\\Users\\someone'
const PROJECT = `${HOME}\\code\\reports-web`
const WORKTREE = `${PROJECT}\\.vibeflow\\vf-1`

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 }
const reading = (activity, extra = {}) => ({ todos: null, runUsage: usage, totalUsage: usage, activity, ...extra })
const request = (id, text = 'npm test') => ({ id, tool: 'Bash', text })
const asking = (id, text) => reading({ state: 'waiting', waitingFor: 'permission', at: NOW - 1000, ...(id ? { request: request(id, text) } : {}) })
const stopped = (extra) => reading({ state: 'waiting', waitingFor: 'input', at: NOW - 5000 }, extra)
const card = (id, extra = {}) => ({ id, title: `Card ${id}`, branch: `vf-${id}`, projectPath: PROJECT, projectName: 'reports-web', worktreePath: WORKTREE, launchedAt: 1, ...extra })

function world() {
  const w = {
    board: { backlog: [card('todo', { worktreePath: undefined })], in_progress: [card('run')], done: [] },
    canvas: defaultCanvasState(NOW),
    progress: new Map([['run', reading({ state: 'working', tool: 'Edit', at: NOW })]]),
    alive: new Set(['run']),
    calls: [],
  }
  const call = (name, result) => async (...args) => { w.calls.push([name, ...args]); return result }
  w.port = {
    source: async () => ({ board: w.board, canvas: w.canvas, progress: (k) => w.progress.get(k) ?? null, alive: w.alive, projects: [{ path: PROJECT, name: 'reports-web' }], home: HOME, tasteOf: () => null, now: NOW }),
    isAlive: async (k) => w.alive.has(k),
    keys: (...args) => { w.calls.push(['keys', ...args]) },
    message: call('message', { via: 'typed' }),
    startCard: call('startCard'), resumeCard: call('resumeCard'), verifyAgain: call('verifyAgain'), acceptVerify: call('acceptVerify'),
    createCard: call('createCard', { id: 'new1' }), submitFactory: call('submitFactory', { id: 'plan1', kind: 'plan' }),
    decide: call('decide'), adjust: call('adjust'), place: call('place'), continuePlan: call('continuePlan'), confirmPlan: call('confirmPlan'), night: call('night'),
    readItem: call('readItem', `see ${PROJECT}\\spec.md`),
  }
  w.gateway = createGateway(w.port)
  w.state = async () => buildState(await w.port.source())
  w.run = async (c) => (await w.gateway.run(parseCommand(c))).outcome
  return w
}

const running = (task) => ({ id: 't1', title: 'Import', projectPath: PROJECT, projectName: 'reports-web', after: [], createdAt: 1, status: 'waiting', worktreePath: WORKTREE, provisionedAt: 2,
  placement: { templateId: 'builtin-feature', templateName: '新功能', version: 1, nodes: builtinNodes('feature'), index: 1, placedAt: 1, rounds: {}, locks: [] },
  runs: [{ seq: 1, nodeId: builtinNodes('feature')[1].id, nodeName: 'x', startedAt: 1 }], ...task })

test('nothing but the known commands gets in, and no handler name does (AC-7)', async () => {
  const names = (await import('node:fs')).readFileSync(new URL('../packages/core/src/service.ts', import.meta.url), 'utf8').matchAll(/^ {4}'([a-z-]+:[A-Za-z:-]+)':/gim)
  const handlers = [...names].map((m) => m[1])
  assert.ok(handlers.length > 100, `found ${handlers.length} handlers`)
  for (const name of [...handlers, 'constructor', '__proto__', '', null, 7]) assert.throws(() => parseCommand({ name, item: 'card:run', taskId: 'run' }), { code: 'BAD_COMMAND' }, String(name))
  for (const c of [null, [], 'act', { name: 'start', item: '../x' }, { name: 'key', item: 'card:run', key: 'ctrl-c' }, { name: 'create', kind: 'card', project: 'p', title: 'x'.repeat(201), start: true },
    { name: 'message', item: 'card:run', mode: 'card', text: 'x'.repeat(20_001) }, { name: 'message', item: 'card:run', mode: 'card', text: '  ' }]) assert.throws(() => parseCommand(c), { code: 'BAD_COMMAND' })
  assert.deepEqual(parseCommand({ name: 'start', item: 'card:a', cwd: 'C:\\', command: 'rm' }), { name: 'start', item: 'card:a' }, 'extra fields are dropped')
})

test('allow presses Enter for the request that was read, and only that one (AC-10)', async () => {
  const w = world()
  w.progress.set('run', asking('one', 'npm publish'))
  const first = (await w.state()).items['card:run'].ask
  assert.equal(first.body.text, 'npm publish')
  assert.deepEqual(first.actions.map((a) => a.id), ['deny', 'allow'])
  const allow = { name: 'act', item: 'card:run', ask: first.id, action: 'allow' }

  w.progress.set('run', asking('two', 'rm -rf dist'))
  assert.equal((await w.run(allow)).error.code, 'STALE_PROMPT')
  w.progress.set('run', reading({ state: 'working', at: NOW }))
  assert.equal((await w.run(allow)).error.code, 'ALREADY_SETTLED')
  assert.deepEqual(w.calls, [], 'a refused answer presses nothing')

  w.progress.set('run', asking('one', 'npm publish'))
  assert.equal((await w.run(allow)).state, 'done')
  assert.deepEqual(w.calls, [['keys', 'run', '\r']])
})

test('a request that changes between the look and the key is not answered', async () => {
  const w = world()
  w.progress.set('run', asking('one'))
  const ask = (await w.state()).items['card:run'].ask.id
  const source = w.port.source
  let looks = 0
  w.port.source = async () => { if ((looks += 1) === 2) w.progress.set('run', asking('two')); return source() }
  assert.equal((await w.run({ name: 'act', item: 'card:run', ask, action: 'allow' })).error.code, 'STALE_PROMPT')
  assert.deepEqual(w.calls, [])
})

test('a question, or a dialog nobody can name, only opens the terminal (AC-11)', async () => {
  const w = world()
  w.progress.set('run', asking(null))
  const { ask, composer } = (await w.state()).items['card:run']
  assert.deepEqual(ask.actions.map((a) => [a.id, a.local]), [['terminal', 'terminal']])
  assert.ok(composer.off)
  for (const action of ['allow', 'terminal']) assert.equal((await w.run({ name: 'act', item: 'card:run', ask: ask.id, action })).error.code, 'BAD_COMMAND')
  assert.equal((await w.run({ name: 'message', item: 'card:run', mode: 'card', text: 'yes' })).error.code, 'BLOCKED')
  assert.deepEqual(w.calls, [])
})

test('deny presses Esc, then hands over the reason', async () => {
  const w = world()
  w.progress.set('run', asking('one'))
  const ask = (await w.state()).items['card:run'].ask.id
  assert.equal((await w.run({ name: 'act', item: 'card:run', ask, action: 'deny', value: '先跑測試' })).state, 'done')
  assert.deepEqual(w.calls, [['keys', 'run', '\x1b'], ['message', 'run', '先跑測試']])
})

test('every way the factory waits has a button on the phone, and the computer takes each (AC-12)', async () => {
  for (const kind of Object.keys(WAIT_ACTIONS)) {
    const w = world()
    const extra = kind === 'permission' ? { request: request('r') } : {}
    w.canvas.tasks = [running({ waiting: { kind, reason: 'why', at: 5, ...extra }, ...(kind === 'adjust' ? { adjustment: { n: 1, texts: [], status: 'failed', paused: {} } } : {}) })]
    w.alive.add(nodeSessionKey('t1', 1))
    const { ask } = (await w.state()).items['task:t1']
    const buttons = ask.actions.filter((a) => !a.local)
    assert.ok(buttons.length > 0, kind)
    for (const b of buttons) {
      const value = b.input?.kind === 'choice' ? b.input.options[0].value : b.input ? 'because' : undefined
      const outcome = await w.run({ name: 'act', item: 'task:t1', ask: ask.id, action: b.id, ...(value ? { value } : {}) })
      assert.equal(outcome.state, 'done', `${kind} ${b.id}`)
      const [name, id, action, opts] = w.calls.at(-1)
      assert.deepEqual([name, id, action], ['decide', 't1', b.id])
      assert.ok(WAIT_ACTIONS[kind].includes(action))
      if (kind === 'permission') assert.equal(opts.requestId, 'r')
      if (['stop', 'force', 'treat_done'].includes(b.id)) assert.equal(b.hold, true, `${b.id} is held down`)
    }
  }
})

test('a message goes where the text box said it would, or nowhere', async () => {
  const w = world()
  assert.deepEqual(await w.run({ name: 'message', item: 'card:run', mode: 'card', text: ' hi ' }), { state: 'done', note: 'agent 已收到' })
  assert.deepEqual(w.calls.at(-1), ['message', 'run', 'hi'])
  w.canvas.tasks = [running({ waiting: { kind: 'question', reason: '?', at: 5 } })]
  assert.equal((await w.run({ name: 'message', item: 'task:t1', mode: 'answer', text: 'keep' })).state, 'done')
  assert.deepEqual(w.calls.at(-1), ['decide', 't1', 'reply', { note: 'keep' }])
  w.canvas.tasks = [running({ status: 'running', waiting: undefined })]
  const before = w.calls.length
  assert.equal((await w.run({ name: 'message', item: 'task:t1', mode: 'answer', text: 'keep' })).error.code, 'STALE_PROMPT', 'an answer never turns into a change that pauses the step')
  assert.equal(w.calls.length, before)
  w.alive.clear()
  assert.equal((await w.run({ name: 'message', item: 'card:run', mode: 'card', text: 'hi' })).error.code, 'NOT_RUNNING')
})

test('a plan is confirmed with the split on the computer', async () => {
  const w = world()
  w.canvas.researches = [{ id: 'p1', title: 'Paging', projectPath: PROJECT, projectName: 'reports-web', agent: 'claude', status: 'awaiting_confirm', createdAt: 1, reportedAt: 2, sessionId: 's', baseline: [], kind: 'bug',
    scope: { files: ['a'], contract: false, data: false, deps: false, reversible: true, checks: [], questions: [{ question: 'how many?', suggestion: '50' }] }, proposals: [{ key: 'a', title: 'Page it', after: [], loop: 'builtin-bug' }] }]
  const { ask } = (await w.state()).items['plan:p1']
  assert.deepEqual(ask.questions, [{ question: 'how many?', suggestion: '50' }])
  assert.equal((await w.run({ name: 'act', item: 'plan:p1', ask: ask.id, action: 'confirm_night', value: '[{"title":"evil"}]' })).state, 'done')
  assert.deepEqual(w.calls, [['confirmPlan', 'p1', 'night']])
  w.canvas.researches[0].proposals.push({ key: 'b', title: 'More', after: [] })
  assert.equal((await w.run({ name: 'act', item: 'plan:p1', ask: ask.id, action: 'confirm_now' })).error.code, 'STALE_PROMPT', 'the split changed since it was read')
})

test('new work goes only to a project the computer listed (AC-18)', async () => {
  const w = world()
  const project = projectId(PROJECT)
  assert.deepEqual(await w.run({ name: 'create', kind: 'card', project, title: 'T', start: true }), { state: 'done', item: 'card:new1' })
  assert.deepEqual(w.calls, [['createCard', { projectPath: PROJECT, title: 'T' }], ['startCard', 'new1']])
  assert.deepEqual(await w.run({ name: 'create', kind: 'factory', project, text: 'do it', schedule: 'night' }), { state: 'done', item: 'plan:plan1' })
  for (const other of [PROJECT, '../x']) assert.equal((await w.run({ name: 'create', kind: 'factory', project: other, text: 'x', schedule: 'now' })).error.code, 'BAD_COMMAND')
})

test('one id runs once, whatever the connection does (AC-15), and every command is written down (AC-21)', async () => {
  const w = world()
  const audit = []
  const ledger = createLedger(w.gateway, 'phone', (e) => audit.push(e), () => 7)
  const push = async () => {}
  const send = () => ledger.run('id-1', { name: 'message', item: 'card:run', mode: 'card', text: 'secret words' }, push)
  const [a, b] = await Promise.all([send(), send()])
  assert.deepEqual(a, b)
  await send()
  assert.equal(w.calls.length, 1)
  assert.equal(ledger.outcome('id-1').state, 'done')
  assert.equal(ledger.outcome('never-sent'), null)
  await ledger.run('id-2', { name: 'pty:input', data: 'x' }, push)
  assert.deepEqual(audit, [{ at: 7, device: 'phone', command: 'message', target: 'card:run', title: 'Card run', result: 'done' }, { at: 7, device: 'phone', command: 'invalid', result: 'BAD_COMMAND' }])
  assert.ok(!JSON.stringify(audit).includes('secret words'))
})

test('a slow message does not hold back an answer to the same item', async () => {
  const w = world()
  w.port.message = () => new Promise(() => {})
  void w.run({ name: 'message', item: 'card:run', mode: 'card', text: 'hi' })
  await new Promise((r) => setTimeout(r, 10))
  w.progress.set('run', asking('one'))
  const ask = (await w.state()).items['card:run'].ask.id
  assert.equal((await w.run({ name: 'act', item: 'card:run', ask, action: 'allow' })).state, 'done')
})

test('no folder, token or setting leaves the computer (AC-8)', async () => {
  const w = world()
  const secret = 'sk-secret-token'
  const posix = '/c/Users/someone/code/reports-web/.vibeflow/vf-1'
  w.progress.set('run', { ...asking('one', `cat ${posix}/a.txt && type ${WORKTREE}\\b.txt`), lastPrompt: secret })
  w.board.in_progress[0] = card('run', { statusNote: { status: 'stuck', reason: secret, at: 1 }, workspacePath: `${HOME}\\Desktop\\ws`, attachments: [`${HOME}\\${secret}`], jevRoute: { reason: secret } })
  w.board.in_progress.push(card('err', { launchError: `cannot create ${WORKTREE.replaceAll('\\', '/')}` }))
  w.board.done = [card('old', { description: secret, outcome: { commits: [], files: [], additions: 0, deletions: 0, capturedAt: 5 } })]
  w.canvas.tasks = [running({ waiting: { kind: 'question', reason: 'why', message: `look in ${PROJECT}\\src`, at: 5 } })]
  const state = await w.state()
  const sent = JSON.stringify(state)
  assert.ok(!sent.includes(secret))
  assert.ok(!/someone|[A-Z]:\\\\|\/c\/Users/i.test(sent), sent.match(/.{30}(someone|[A-Z]:\\\\|\/c\/Users).{30}/i)?.[0])
  assert.equal(state.items['card:run'].ask.body.text, 'cat <工作目錄>/a.txt && type <工作目錄>\\b.txt')
  assert.deepEqual(state.projects, [{ id: projectId(PROJECT), name: 'reports-web' }])
  assert.equal((await w.run({ name: 'read', item: 'task:t1', what: 'spec' })).text, 'see <reports-web>\\spec.md')
})

test('a folder is hidden only as a whole name', async () => {
  const hide = createHider({ ...(await world().port.source()), home: '/home/me' })
  assert.equal(hide('/home/me/x /home/me2/x'), '~/x /home/me2/x')
})

test('the tabs: what waits, what runs, what is over', async () => {
  const w = world()
  w.board.in_progress.push(card('stop'))
  w.progress.set('stop', stopped({ lastReply: 'All done' }))
  w.alive.delete('stop')
  w.board.done = Array.from({ length: 30 }, (_, i) => card(`d${i}`, { outcome: { commits: [], files: [], additions: 0, deletions: 0, capturedAt: i } }))
  const s = await w.state()
  assert.deepEqual(s.lists.board.running, ['card:run', 'card:stop'])
  assert.equal(s.lists.board.done.length, 20)
  assert.equal(s.lists.board.done[0], 'card:d29')
  assert.equal(s.items['card:run'].line, 'Edit')
  assert.equal(s.items['card:stop'].ask.body.text, 'All done')
  assert.equal(s.items['card:stop'].canResume, true)
  assert.equal(s.items['card:todo'].canStart, true)
})
