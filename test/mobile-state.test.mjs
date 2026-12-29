import test from 'node:test'
import assert from 'node:assert/strict'
import { agentItems, boardItems, boardProjects, factoryItems, isRunning, waitingItems, workingItems } from '../packages/mobile/src/lists.ts'
import { answers, canRetry, keyCounts, needsWholeText, pending, stageText, wideAction } from '../packages/mobile/src/ops.ts'
import { createDraftSaver, withDraft } from '../packages/mobile/src/drafts.ts'
import { mustSend, signature } from '../packages/mobile/src/push.ts'

const ask = (id, order, since, actions = []) => ({ id, order, since, question: '?', evidence: [], actions })
const item = (key, more = {}) => ({ key, kind: key.split(':')[0], title: key, project: 'web', state: 'working', line: '', ...more })
const seen = { id: 'seen', label: '標成已讀', local: 'seen' }

const state = {
  items: Object.fromEntries([
    item('card:late', { state: 'waiting', ask: ask('late', 1, 200) }),
    item('card:early', { state: 'waiting', ask: ask('early', 1, 100) }),
    item('card:stopped', { state: 'stopped', project: 'api', ask: ask('stopped', 4, 1, [seen]) }),
    item('task:check', { state: 'waiting', ask: ask('check', 2, 1) }),
    item('card:run'),
    item('card:dead', { canResume: true }),
    item('task:run'),
  ].map((i) => [i.key, i])),
  lists: {
    board: { todo: [], running: ['card:run', 'card:late', 'card:early', 'card:stopped', 'card:dead', 'card:gone'], done: [] },
    factory: { waiting: ['task:check'], running: ['task:run'], night: [], done: [] },
  },
  night: { active: false },
  projects: [],
}
const keys = (items) => items.map((i) => i.key)

test('what waits is ordered by the computer\'s order, then by how long it has waited', () => {
  assert.deepEqual(keys(waitingItems(state, [])), ['card:early', 'card:late', 'task:check', 'card:stopped'])
})

test('only an ask that can be marked read leaves the list that way', () => {
  assert.deepEqual(keys(waitingItems(state, ['stopped', 'early'])), ['card:early', 'card:late', 'task:check'])
})

test('running items come from both lists, without those that wait', () => {
  assert.deepEqual(keys(workingItems(state)), ['card:run', 'card:dead', 'task:run'])
  assert.equal(isRunning(state.items['card:run']), true)
  assert.equal(isRunning(state.items['card:dead']), false, 'its session is gone')
})

test('board and factory lists keep the computer\'s order and skip unknown keys', () => {
  assert.deepEqual(keys(boardItems(state, 'running', '')), ['card:run', 'card:late', 'card:early', 'card:stopped', 'card:dead'])
  assert.deepEqual(keys(boardItems(state, 'running', 'api')), ['card:stopped'])
  assert.deepEqual(boardProjects(state), ['api', 'web'])
  assert.deepEqual(keys(factoryItems(state, 'waiting')), ['task:check'])
})

test('agents: goals going on, then the chats, then the goals that ended; none on a computer without them', () => {
  assert.equal(agentItems(state), null)
  const more = [item('goal:on'), item('goal:over', { state: 'done' }), item('chat:all', { state: 'idle' })]
  const withAgents = { ...state, items: Object.fromEntries(more.map((i) => [i.key, i])), lists: { ...state.lists, agents: { chats: ['chat:all'], goals: ['goal:on', 'goal:over'] } } }
  const shown = agentItems(withAgents)
  assert.deepEqual([keys(shown.open), keys(shown.over), keys(shown.chats)], [['goal:on'], ['goal:over'], ['chat:all']])
  assert.deepEqual(keys(workingItems(withAgents)), ['goal:on'])
})

const op = (stage, code) => ({ command: { name: 'act', item: 'card:a', ask: 'a1', action: 'allow' }, label: '允許一次', stage, code })

test('a command is on its way until the computer answered', () => {
  for (const stage of ['sent', 'accepted', 'checking']) {
    assert.equal(pending(op(stage)), true)
    assert.ok(stageText(op(stage)))
  }
  for (const stage of ['done', 'unchanged', 'failed']) assert.equal(pending(op(stage)), false)
  assert.equal(pending(undefined), false)
})

test('retry is offered only where the same command can still be right', () => {
  assert.equal(canRetry(op('failed', 'FAILED')), true)
  for (const code of ['STALE_PROMPT', 'ALREADY_SETTLED', 'UNKNOWN_ITEM', 'BAD_COMMAND', 'UNCERTAIN']) assert.equal(canRetry(op('failed', code)), false, code)
  assert.equal(canRetry(op('done')), false)
})

test('a button that runs a command needs its end on screen, whatever it is called', () => {
  const code = { ...ask('a1', 1, 1), body: { kind: 'code', text: 'rm' } }
  assert.equal(needsWholeText(code, { id: 'allow', label: '允許一次' }), true)
  assert.equal(needsWholeText(code, { id: 'x', label: '好' }), true)
  assert.equal(needsWholeText(code, { id: 'deny', label: '拒絕', input: { kind: 'text' } }), false)
  assert.equal(needsWholeText(code, { id: 'terminal', label: '終端機', local: 'terminal' }), false)
  assert.equal(needsWholeText({ ...code, body: { kind: 'text', text: 'hi' } }, { id: 'allow', label: '允許一次' }), false)
})

test('an answer belongs to the ask it was given to', () => {
  assert.equal(answers(op('done'), ask('a1', 1, 1)), true)
  assert.equal(answers(op('done'), ask('a2', 1, 1)), false)
  assert.equal(answers(undefined, ask('a1', 1, 1)), false)
})

test('a key that chooses answers only the screen it was meant for', () => {
  const drawn = { id: 'b', since: 1000 }
  for (const key of ['enter', '1', '2', '3']) {
    assert.equal(keyCounts(key, drawn, 'b', 1399), false, 'the screen is new')
    assert.equal(keyCounts(key, drawn, 'b', 1400), true)
    assert.equal(keyCounts(key, drawn, null, 1400), true, 'pressed without a pointer')
    assert.equal(keyCounts(key, drawn, 'a', 5000), false, 'the finger came down on the one before')
  }
  for (const key of ['esc', 'up', 'down']) assert.equal(keyCounts(key, drawn, 'a', 1000), true)
})

test('the main button takes the odd row', () => {
  assert.equal(wideAction([{ id: 'a' }, { id: 'b' }]), null)
  assert.equal(wideAction([{ id: 'a' }, { id: 'b', primary: true }, { id: 'c' }]), 'b')
  assert.equal(wideAction([{ id: 'a' }]), 'a')
})

function memory() {
  const saved = new Map()
  return { saved, writes: 0, async get(k) { return saved.get(k) }, async set(k, v) { this.writes++; saved.set(k, v) }, async remove(k) { saved.delete(k) } }
}

test('drafts: an emptied field is dropped, the others stay', () => {
  const drafts = withDraft(withDraft({}, 'message:card:a', '先不要改'), 'create:text', 'x')
  assert.deepEqual(withDraft(drafts, 'create:text', ''), { 'message:card:a': '先不要改' })
})

test('drafts: typing is written once it pauses, and at once when the app is hidden', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const kv = memory()
  const saver = createDraftSaver(kv, 'drafts:r')
  saver.save({ a: '1' })
  saver.save({ a: '12' })
  assert.equal(kv.writes, 0)
  t.mock.timers.tick(300)
  assert.equal(kv.writes, 1)
  assert.deepEqual(kv.saved.get('drafts:r'), { a: '12' })
  saver.save({ a: '123' })
  await saver.flush()
  assert.deepEqual(kv.saved.get('drafts:r'), { a: '123' })
  t.mock.timers.tick(1000)
  assert.equal(kv.writes, 2, 'nothing left to write')
})

test('drafts: cleared ones are not written back by a late timer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const kv = memory()
  const saver = createDraftSaver(kv, 'drafts:r')
  saver.save({ a: '1' })
  await saver.clear()
  t.mock.timers.tick(1000)
  assert.equal(kv.saved.size, 0)
})

test('push: a computer is told again when the subscription or a choice changed, or after a day', () => {
  const prefs = { waiting: true, done: true, night: true, hideTitle: false }
  const sub = { endpoint: 'https://push.example/1', p256dh: 'p', auth: 'a' }
  const now = 1_800_000_000_000
  const sent = { signature: signature(sub, prefs), at: now }
  assert.equal(mustSend(undefined, sent.signature, now), true)
  assert.equal(mustSend(sent, signature({ ...sub }, { ...prefs }), now + 1000), false)
  assert.equal(mustSend(sent, signature({ ...sub, endpoint: 'https://push.example/2' }, prefs), now), true)
  assert.equal(mustSend(sent, signature(sub, { ...prefs, hideTitle: true }), now), true)
  assert.equal(mustSend(sent, signature(null, prefs), now), true)
  assert.equal(mustSend(sent, sent.signature, now + 25 * 60 * 60 * 1000), true)
})
