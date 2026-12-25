import test from 'node:test'
import assert from 'node:assert/strict'

import { builtinNodes, defaultCanvasState, nodeSessionKey } from '../packages/core/src/canvas.ts'
import { WAIT_ACTIONS } from '../packages/core/src/factory-view.ts'
import { createGateway, createLedger, parseCommand, screenId } from '../packages/core/src/remote/gateway.ts'
import { buildState, createHider, cutText, projectId } from '../packages/core/src/remote/snapshot.ts'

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
    screen: { cols: 80, rows: 24, data: 'one' },
  }
  const call = (name, result) => async (...args) => { w.calls.push([name, ...args.filter((a) => typeof a !== 'function')]); return result }
  w.port = {
    source: async () => ({ board: w.board, canvas: w.canvas, progress: (k) => w.progress.get(k) ?? null, alive: w.alive, projects: [{ path: PROJECT, name: 'reports-web' }], home: HOME, tasteOf: () => null, now: NOW }),
    isAlive: async (k) => w.alive.has(k),
    screen: async () => w.screen,
    keys: (...args) => { w.calls.push(['keys', ...args]) },
    message: call('message', { via: 'typed' }),
    startCard: call('startCard'), resumeCard: call('resumeCard'), verifyAgain: call('verifyAgain'), acceptVerify: call('acceptVerify'),
    createCard: call('createCard', { id: 'new1' }), submitFactory: call('submitFactory', { id: 'plan1', kind: 'plan' }),
    decide: call('decide'), adjust: call('adjust'), place: call('place'), continueTask: call('continueTask'), continuePlan: call('continuePlan'), decidePlan: call('decidePlan'), confirmPlan: call('confirmPlan'), night: call('night'),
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
  for (const c of [null, [], 'act', { name: 'start', item: '../x' }, { name: 'key', item: 'card:run', key: 'ctrl-c', seen: 'x' }, { name: 'key', item: 'card:run', key: 'enter' }, { name: 'create', kind: 'card', project: 'p', title: 'x'.repeat(201), start: true },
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

test('a plan that stopped is answered from the phone, whatever it stopped for (factory-first AC-31)', async () => {
  for (const kind of ['question', 'no_report', 'permission', 'session_lost', 'launch_failed', 'files_changed', undefined]) {
    const w = world()
    w.canvas.researches = [{ id: 'p1', title: 'Paging', projectPath: PROJECT, projectName: 'reports-web', agent: 'claude', status: 'waiting', createdAt: 1, sessionId: 's', baseline: [],
      waiting: { ...(kind ? { kind } : {}), reason: `see ${PROJECT}`, message: 'which one?', at: 5, ...(kind === 'permission' ? { request: request('r') } : {}) } }]
    const item = (await w.state()).items['plan:p1']
    assert.equal(item.state, 'waiting')
    assert.ok(!JSON.stringify(item).includes('someone'))
    if (kind === 'question') {
      assert.equal(item.ask.body.text, 'which one?')
      assert.equal(item.composer.placeholder, '回答 agent')
    }
    const buttons = item.ask.actions.filter((a) => !a.local)
    assert.ok(buttons.length > 0, String(kind))
    for (const b of buttons) {
      const outcome = await w.run({ name: 'act', item: 'plan:p1', ask: item.ask.id, action: b.id, ...(b.input ? { value: 'the first' } : {}) })
      assert.equal(outcome.state, 'done', `${kind} ${b.id}`)
      const [name, id, action, opts] = w.calls.at(-1)
      assert.deepEqual([name, id, action], ['decidePlan', 'p1', b.id])
      if (b.input) assert.equal(opts.note, 'the first')
      if (kind === 'permission') assert.equal(opts.requestId, 'r')
    }
  }
})

test('factory work says what its agent does, and a stopped task goes on from its place (factory-first AC-18, AC-31)', async () => {
  const w = world()
  w.canvas.tasks = [running({ status: 'running', waiting: undefined })]
  const key = nodeSessionKey('t1', 1)
  w.alive.add(key)
  w.progress.set(key, reading({ state: 'working', tool: 'Edit', at: NOW }, { todos: [{ content: 'a', status: 'completed' }, { content: 'b', activeForm: 'Writing b', status: 'in_progress' }] }))
  const item = (await w.state()).items['task:t1']
  assert.deepEqual(item.todos, { done: 1, total: 2 })
  assert.match(item.line, /Writing b$/)

  const { placement } = w.canvas.tasks[0]
  w.canvas.tasks = [running({ status: 'confirmed', waiting: undefined, placement: undefined, parked: placement, runs: [] })]
  assert.equal((await w.state()).items['task:t1'].canStart, true)
  assert.equal((await w.run({ name: 'start', item: 'task:t1' })).state, 'done')
  assert.deepEqual(w.calls.at(-1), ['continueTask', 't1'])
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

test('a key that answers goes only to the screen that was seen', async () => {
  const w = world()
  const press = (key, seen) => w.run({ name: 'key', item: 'card:run', key, seen })
  const seen = screenId(w.screen)
  assert.equal((await press('enter', seen)).state, 'done')
  w.screen = { ...w.screen, data: 'one\x1b]0;a new title\x07' }
  assert.equal((await press('1', seen)).state, 'done', 'a title is not on the screen')
  w.screen = { ...w.screen, data: 'rm -rf x ?' }
  for (const key of ['enter', '1', '2', '3']) assert.equal((await press(key, seen)).error.code, 'STALE_PROMPT')
  assert.deepEqual(w.calls.map((c) => c[2]), ['\r', '1'])
  for (const key of ['esc', 'up', 'down']) assert.equal((await press(key, seen)).state, 'done', 'these approve nothing')
})

test('a phone taken off the list runs nothing more, whatever it had queued', async () => {
  const w = world()
  let allowed = true
  let release
  w.port.message = async (id, text, still) => { w.calls.push(['message', text]); if (w.calls.length === 1) await new Promise((r) => { release = r }); if (!still()) throw Object.assign(new Error('no'), { code: 'NOT_ALLOWED' }); w.calls.push(['typed', text]) ; return { via: 'typed' } }
  const ledger = createLedger(w.gateway, 'phone', () => {}, () => 0, () => allowed)
  const all = Array.from({ length: 5 }, (_, i) => ledger.run(`m${i}`, { name: 'message', item: 'card:run', mode: 'card', text: `m${i}` }, async () => {}))
  while (!release) await new Promise((r) => setTimeout(r, 5))
  allowed = false
  release()
  for (const outcome of await Promise.all(all)) assert.equal(outcome.error.code, 'BLOCKED')
  assert.deepEqual(w.calls, [['message', 'm0']])
})

test('nobody can flood the computer, or push the log out with noise', async () => {
  const w = world()
  const audit = []
  let now = 0
  const ledger = createLedger(w.gateway, 'phone', (e) => audit.push(e), () => now)
  const bad = (i) => ledger.run(`b${i}`, { name: 'nope' }, async () => {})
  for (let i = 0; i < 200; i += 1) await bad(i)
  assert.equal(audit.length, 2, 'one line for the bad command, one for too many')
  assert.equal((await ledger.run('x', { name: 'start', item: 'card:todo' }, async () => {})).error.code, 'BLOCKED')
  assert.deepEqual(w.calls, [])
  now += 5000
  assert.equal((await ledger.run('y', { name: 'start', item: 'card:todo' }, async () => {})).state, 'done')

  w.port.message = () => new Promise(() => {})
  now += 60_000
  for (let i = 0; i < 20; i += 1) void ledger.run(`w${i}`, { name: 'message', item: 'card:run', mode: 'card', text: 'hi' }, async () => {})
  assert.equal((await ledger.run('z', { name: 'start', item: 'card:todo' }, async () => {})).error.code, 'BLOCKED', 'twenty are still running')
})

test('a log that cannot be written stops nothing', async (t) => {
  t.mock.method(console, 'error', () => {})
  const w = world()
  const ledger = createLedger(w.gateway, 'phone', () => { throw new Error('ENOSPC') })
  assert.equal((await ledger.run('a', { name: 'start', item: 'card:todo' }, async () => {})).state, 'done')
})

test('what happened on the computer is told without its folders', async () => {
  const w = world()
  w.port.startCard = async () => { throw new Error(`cannot create ${PROJECT}\\x`) }
  const made = await w.run({ name: 'create', kind: 'card', project: projectId(PROJECT), title: 'T', start: true })
  assert.match(made.note, /cannot create <reports-web>/)
  const ledger = createLedger(w.gateway, 'phone', () => {})
  const pushed = await ledger.run('p', { name: 'push', subscription: null, prefs: { waiting: true, done: true, night: true, hideTitle: false } }, async () => { throw new Error(`EPERM ${HOME}`) })
  assert.ok(!pushed.error.message.includes('someone'))
})

test('two folders never look the same', async () => {
  const w = world()
  const other = 'D:\\work\\reports-web'
  w.board.in_progress.push(card('two', { projectPath: other, worktreePath: `${other}\\.vibeflow\\vf-2` }), card('here', { projectPath: other, worktreePath: other, inPlace: true }))
  w.progress.set('run', asking('a', `rm -rf ${WORKTREE} ${other}\\.vibeflow\\vf-2 ${PROJECT} ${other}`))
  w.progress.set('here', asking('b', `rm -rf ${other}`))
  const state = await w.state()
  assert.equal(state.items['card:run'].ask.body.text, 'rm -rf <工作目錄> <其他工作目錄 vf-2> <reports-web> <reports-web 2>')
  assert.equal(state.items['card:here'].ask.body.text, 'rm -rf <reports-web 2>', 'the project folder itself is no worktree')
  assert.equal(state.items['card:two'].project, 'reports-web 2')
})

test('hiding folders takes no longer on text made to be slow', async () => {
  const w = world()
  w.board.in_progress = Array.from({ length: 100 }, (_, i) => card(`p${i}`, { projectPath: '/srv/app', worktreePath: `/srv/app/.vibeflow/vf-${i}` }))
  const hide = createHider({ ...(await w.port.source()), home: '/home/me' })
  const started = performance.now()
  hide('/'.repeat(100_000))
  hide('/srv'.repeat(25_000))
  assert.ok(performance.now() - started < 2000)
  assert.equal(hide('see ///srv//app/x'), 'see <reports-web>/x')
})

test('text is cut between words, so no half folder is left', () => {
  assert.equal(cutText('short', 10, '…'), 'short')
  assert.equal(cutText(`${'a '.repeat(50)}/home/someone/x`, 108, '…').includes('/home'), false)
  assert.ok(cutText('字'.repeat(5000), 2000, '…').length > 900)
})
