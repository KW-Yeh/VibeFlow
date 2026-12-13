import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cardRuntime,
  contextShare,
  captainStatus,
  crewDashboard,
  seatLimit,
  seatLimitProblem,
  seatNameProblem,
  seatStatus,
  slaveLimitProblem,
  slaveSummary,
} from '../packages/core/src/agent-crew.ts'

const usage = (n) => ({ input: n, output: n, cacheRead: 0, cacheWrite: 0, reasoning: 0 })
const card = (id, extra = {}) => ({ id, title: id, branch: '', createdAt: 1, ...extra })
const board = (b = {}) => ({ backlog: [], in_progress: [], done: [], ...b })
const worker = (extra = {}) => ({ id: 'agent_w', name: 'W', agentCli: 'claude', createdAt: 1, ...extra })
const captain = (extra = {}) => ({ id: 'agent_c', name: 'C', kind: 'captain', agentCli: 'claude', masterTaskId: 'm', createdAt: 1, ...extra })
const act = (state, extra = {}) => ({ activity: { state, ...extra } })

test('seat limits default by kind and stay within 1–4', () => {
  assert.equal(seatLimit(worker()), 1)
  assert.equal(seatLimit(captain()), 3)
  assert.equal(seatLimit(worker({ maxConcurrent: 4 })), 4)
  assert.equal(seatLimit(worker({ maxConcurrent: 9 })), 1)
  assert.equal(seatLimitProblem(2), null)
  assert.ok(seatLimitProblem(0))
  assert.ok(seatLimitProblem(1.5))
})

test('seat names are required, short and unique ignoring case', () => {
  const seats = [{ id: 'a', name: 'Dolly' }]
  assert.ok(seatNameProblem('  ', seats))
  assert.ok(seatNameProblem('x'.repeat(25), seats))
  assert.match(seatNameProblem('dolly', seats), /已經有/)
  assert.equal(seatNameProblem('dolly', seats, 'a'), null, 'renaming itself is fine')
  assert.equal(seatNameProblem('Molly', seats), null)
})

test('one card per state row of the spec', () => {
  assert.deepEqual(cardRuntime(act('working', { tool: 'Edit' }), true), { status: 'working', tool: 'Edit' })
  assert.deepEqual(cardRuntime(act('waiting', { waitingFor: 'input' }), true), { status: 'waiting', waitingFor: 'input' })
  assert.deepEqual(cardRuntime(act('waiting', { waitingFor: 'permission' }), true), { status: 'waiting', waitingFor: 'permission' })
  assert.deepEqual(cardRuntime(act('waiting', { waitingFor: 'input', background: 2 }), true), { status: 'working' })
  assert.deepEqual(cardRuntime(act('working'), false), { status: 'stopped' })
  assert.deepEqual(cardRuntime(null, true), { status: 'working' }, 'just started, no transcript yet')
  assert.deepEqual(cardRuntime(null, null), { status: 'stopped' })
})

test('a worker is idle without cards, and shows its most urgent card', () => {
  const seat = worker({ maxConcurrent: 3 })
  assert.equal(seatStatus(seat, board(), {}, new Set()).status, 'idle')
  const b = board({ in_progress: [card('a', { agentId: 'agent_w' }), card('b', { agentId: 'agent_w' }), card('c', { agentId: 'agent_w' })] })
  const running = new Set(['a', 'b'])
  const s = seatStatus(seat, b, { a: act('waiting', { waitingFor: 'input' }), b: act('working') }, running)
  assert.equal(s.status, 'working')
  assert.equal(s.taskId, 'b')
  assert.equal(s.running, 3)
  assert.equal(s.hasSlot, false)
  const perm = seatStatus(seat, b, { a: act('waiting', { waitingFor: 'permission' }), b: act('working') }, running)
  assert.deepEqual([perm.status, perm.waitingFor, perm.taskId], ['waiting', 'permission', 'a'])
})

test('AC-20: the limit decides dispatching, not the shown state', () => {
  const seat = worker({ maxConcurrent: 2 })
  const one = board({ in_progress: [card('a', { agentId: 'agent_w' })] })
  assert.equal(seatStatus(seat, one, {}, new Set(['a'])).hasSlot, true)
  const two = board({ in_progress: [card('a', { agentId: 'agent_w' }), card('b', { agentId: 'agent_w' })] })
  assert.equal(seatStatus(seat, two, {}, new Set(['a', 'b'])).hasSlot, false)
  const review = board({ in_progress: [card('a', { agentId: 'agent_w' })], done: [card('b', { agentId: 'agent_w' })] })
  const s = seatStatus(seat, review, { a: act('waiting', { waitingFor: 'input' }) }, new Set(['a']))
  assert.equal(s.status, 'waiting')
  assert.equal(s.hasSlot, true)
})

test('a failed dispatch is an error until a later one starts; it holds no slot', () => {
  const seat = worker()
  const failed = board({ backlog: [card('x', { agentId: 'agent_w', launchError: 'no repo', createdAt: 5 })] })
  const s = seatStatus(seat, failed, {}, new Set())
  assert.deepEqual([s.status, s.error, s.hasSlot], ['error', 'no repo', true])
  const later = board({ backlog: [card('x', { agentId: 'agent_w', launchError: 'no repo', createdAt: 5 })], in_progress: [card('y', { agentId: 'agent_w', createdAt: 6 })] })
  assert.equal(seatStatus(seat, later, {}, new Set(['y'])).status, 'working')
})

test('a captain follows its master card', () => {
  const seat = captain()
  const live = board({ in_progress: [card('m', { role: 'master', agentId: 'agent_c' })] })
  assert.equal(captainStatus(seat, live, { m: act('waiting', { waitingFor: 'input' }) }, new Set(['m'])).status, 'idle')
  assert.equal(captainStatus(seat, live, { m: act('waiting', { waitingFor: 'input' }) }, new Set(['m'])).hasSlot, true)
  assert.equal(captainStatus(seat, live, { m: act('working') }, new Set(['m'])).status, 'working')
  assert.equal(captainStatus(seat, live, { m: act('waiting', { waitingFor: 'permission' }) }, new Set(['m'])).status, 'waiting')
  assert.equal(captainStatus(seat, live, {}, new Set()).status, 'stopped')
  const failed = board({ backlog: [card('m', { role: 'master', launchError: 'boom' })] })
  assert.equal(captainStatus(seat, failed, {}, new Set()).status, 'error')
  assert.equal(captainStatus(seat, board(), {}, new Set()).status, 'error', 'master gone')
})

test('AC-17: a slave waiting for review leaves its captain free to take work', () => {
  const seat = captain()
  const b = board({ in_progress: [card('m', { role: 'master' }), card('s1', { masterId: 'm' })], backlog: [card('s2', { masterId: 'm' })] })
  const progress = { m: act('waiting', { waitingFor: 'input' }), s1: act('waiting', { waitingFor: 'input' }) }
  assert.equal(seatStatus(seat, b, progress, new Set(['m', 's1'])).status, 'idle')
  assert.deepEqual(slaveSummary(seat, b, progress, new Set(['m', 's1'])), { total: 1, working: 0, review: 1, permission: 0, queued: 1 })
  const perm = slaveSummary(seat, b, { ...progress, s1: act('waiting', { waitingFor: 'permission' }) }, new Set(['m', 's1']))
  assert.equal(perm.permission, 1)
  assert.equal(perm.permissionTaskId, 's1')
})

test('D13: slaves of a captain are capped, waiting-for-review ones included', () => {
  const seats = [captain({ maxConcurrent: 1 })]
  const b = board({ in_progress: [card('s1', { masterId: 'm' })], backlog: [card('s2', { masterId: 'm' })] })
  assert.match(slaveLimitProblem(seats, b, { id: 's2', masterId: 'm' }), /1 \/ 1/)
  assert.equal(slaveLimitProblem(seats, board({ backlog: [card('s2', { masterId: 'm' })] }), { id: 's2', masterId: 'm' }), null)
  assert.equal(slaveLimitProblem(seats, b, { id: 's9', masterId: 'other' }), null, 'a plain master is not capped')
})

test('AC-7: dashboard counts and tokens agree with the cards', () => {
  const seats = [worker(), captain()]
  const b = board({
    in_progress: [card('a', { agentId: 'agent_w', usage: usage(1) }), card('m', { role: 'master', agentId: 'agent_c', usage: usage(2) }), card('s1', { masterId: 'm' })],
    done: [card('d', { agentId: 'agent_w', usage: usage(10) }), card('s0', { masterId: 'm', usage: usage(3) }), card('k', { role: 'skin', usage: usage(4) })],
  })
  const progress = { a: { ...act('working'), totalUsage: usage(5) }, m: { ...act('waiting', { waitingFor: 'input' }), totalUsage: usage(7) }, s1: { ...act('working'), totalUsage: usage(1) } }
  const d = crewDashboard(seats, b, progress, new Set(['a', 'm', 's1']))
  assert.deepEqual(d.counts, { idle: 1, working: 1, waiting: 0, stopped: 0, error: 0 })
  const w = d.rows.find((r) => r.id === 'agent_w')
  assert.equal(w.tokens.input, 15, 'live total of the running card + stored usage of the done one')
  assert.equal(w.done, 1)
  const c = d.rows.find((r) => r.id === 'agent_c')
  assert.equal(c.coordination.input, 7)
  assert.equal(c.tokens.input, 4)
  assert.equal(c.done, 1)
  const temp = d.rows.find((r) => r.id === 'temp')
  assert.equal(temp.tokens.input, 4)
  assert.equal(temp.done, 1)
})

test('context share is nominal, and a request past 200k proves a 1M window', () => {
  assert.equal(contextShare(undefined), 0)
  assert.equal(contextShare(50_000), 0.25)
  assert.equal(contextShare(200_000), 1)
  assert.equal(contextShare(400_000), 0.4)
  assert.equal(contextShare(2_000_000), 1)
})
