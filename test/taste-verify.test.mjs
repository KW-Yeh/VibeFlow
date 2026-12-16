import test from 'node:test'
import assert from 'node:assert/strict'
import { createVerifyLoop, VERIFY_MAX_ROUNDS } from '../packages/core/src/taste-verify.ts'
import { addCandidate, emptyLedger } from '../packages/core/src/taste/ledger.ts'

const fence = (findings) => '```json\n' + JSON.stringify({ findings }) + '\n```'
const finding = (extra = {}) => ({ entryId: null, file: 'a.ts', problem: 'swallows errors', fix: 'rethrow', ...extra })

function promotedLedger() {
  const { ledger, entry } = addCandidate(emptyLedger(null), { statement: 'Parse gh output once', why: 'w', scope: 'project', evidence: { kind: 'manual', at: 1 } }, 1)
  return { ledger: { ...ledger, entries: [{ ...entry, status: 'promoted', layer: 'static', enforcement: { layer: 'static', where: 'lint', command: 'npm run lint' } }] }, id: entry.id }
}

function setup({ answers = [], checks = [], task = {}, running = true } = {}) {
  let now = 1000
  const state = { task: { id: 't1', title: 'Card', ...task }, running, states: [], delivered: [], artifacts: [], ledgerWrites: 0, caught: [], timers: [], answers: [...answers] }
  const initial = promotedLedger()
  state.entryId = initial.id
  state.ledger = initial.ledger
  const loop = createVerifyLoop({
    task: (id) => (id === state.task.id ? state.task : null),
    isRunning: () => state.running,
    ledger: () => state.ledger,
    saveLedger: (_t, l) => {
      state.ledger = l
      state.ledgerWrites += 1
    },
    runChecks: async () => (typeof checks === 'function' ? checks() : checks),
    runVerifier: async () => {
      const next = state.answers.shift()
      if (next instanceof Error) throw next
      return next ?? fence([])
    },
    diff: async () => '+x',
    cwd: (t) => (t.role === 'master' ? null : '/tmp/wt'),
    saveArtifact: (_t, name, content) => state.artifacts.push({ name, content }),
    deliver: async (_id, text) => {
      state.delivered.push(text)
    },
    setState: (_id, s) => {
      state.task = { ...state.task, tasteVerify: s }
      state.states.push(s.status)
    },
    caught: (_t, ids) => state.caught.push(...ids),
    now: () => now,
    setTimer: (fn, ms) => {
      const timer = { fn, ms, cancelled: false }
      state.timers.push(timer)
      return () => {
        timer.cancelled = true
      }
    },
  })
  const turnEnded = () => {
    now += 10
    loop.onActivity('t1', { state: 'waiting', waitingFor: 'input', at: now })
  }
  const settle = () => new Promise((r) => setImmediate(r))
  return { loop, state, turnEnded, settle, tick: (ms) => (now += ms) }
}

test('no findings passes on round 1', async () => {
  const { loop, state } = setup({ answers: [fence([])] })
  await loop.start('t1')
  assert.deepEqual(state.states, ['checking', 'reviewing', 'passed'])
  assert.equal(state.delivered.length, 0)
  assert.equal(loop.busy('t1'), false)
  assert.equal(state.artifacts[0].name, 'taste-verify-1.json')
})

test('findings deliver one message and wait for the turn to end', async () => {
  const { loop, state, turnEnded, settle } = setup({ answers: [fence([finding()]), fence([])] })
  await loop.start('t1')
  assert.equal(state.task.tasteVerify.status, 'fixing')
  assert.equal(state.delivered.length, 1)
  assert.match(state.delivered[0], /第 1\/2 輪找到 1 個問題/)
  loop.onActivity('t1', { state: 'working', at: 5000 })
  loop.onActivity('t1', { state: 'waiting', waitingFor: 'input', at: 1 })
  await settle()
  assert.equal(state.task.tasteVerify.status, 'fixing')
  turnEnded()
  await settle()
  await settle()
  assert.equal(state.task.tasteVerify.status, 'passed')
  assert.equal(state.task.tasteVerify.round, 2)
})

test('a turn still running background tasks or asking permission does not count as ended', async () => {
  const { loop, state, settle } = setup({ answers: [fence([finding()])] })
  await loop.start('t1')
  loop.onActivity('t1', { state: 'waiting', waitingFor: 'input', background: 1, at: 9999 })
  loop.onActivity('t1', { state: 'waiting', waitingFor: 'permission', at: 9999 })
  await settle()
  assert.equal(state.task.tasteVerify.status, 'fixing')
})

test('round limit reached with findings becomes needs_you', async () => {
  const { loop, state, turnEnded, settle } = setup({ answers: [fence([finding()]), fence([finding(), finding({ problem: 'second' })])] })
  await loop.start('t1')
  turnEnded()
  await settle()
  await settle()
  assert.equal(VERIFY_MAX_ROUNDS, 2)
  assert.equal(state.task.tasteVerify.status, 'needs_you')
  assert.equal(state.task.tasteVerify.findings, 2)
  assert.equal(state.delivered.length, 1)
  assert.equal(loop.busy('t1'), false)
})

test('a turn that never ends becomes stalled after the timeout', async () => {
  const { loop, state } = setup({ answers: [fence([finding()])] })
  await loop.start('t1')
  assert.equal(state.timers.length, 1)
  assert.equal(state.timers[0].ms, 30 * 60_000)
  state.timers[0].fn()
  assert.equal(state.task.tasteVerify.status, 'stalled')
  assert.equal(loop.busy('t1'), false)
})

test('moving the card out of In Progress stops the loop', async () => {
  const { loop, state, turnEnded, settle } = setup({ answers: [fence([finding()]), fence([])] })
  await loop.start('t1')
  state.running = false
  turnEnded()
  await settle()
  assert.equal(loop.busy('t1'), false)
  assert.equal(state.task.tasteVerify.status, 'fixing')
  assert.equal(state.answers.length, 1)
})

test('unparseable verifier output marks failed with the reason', async () => {
  const { loop, state } = setup({ answers: ['looks fine'] })
  await loop.start('t1')
  assert.equal(state.task.tasteVerify.status, 'failed')
  assert.match(state.task.tasteVerify.error, /json/)
})

test('start refuses a pipeline card with TASTE_PIPELINE_CARD', async () => {
  const { loop } = setup({ task: { pipeline: { phase: 'running' } } })
  await assert.rejects(loop.start('t1'), { code: 'TASTE_PIPELINE_CARD' })
})

test('start refuses a master card, a non-running card and a busy card', async () => {
  await assert.rejects(setup({ task: { role: 'master' } }).loop.start('t1'), { code: 'NOT_A_REPO_CARD' })
  await assert.rejects(setup({ running: false }).loop.start('t1'), { code: 'TASK_NOT_RUNNING' })
  const { loop } = setup({ answers: [fence([finding()])] })
  await loop.start('t1')
  await assert.rejects(loop.start('t1'), { code: 'VERIFY_BUSY' })
})

test('findings without a taste become candidates; failed checks record static catches', async () => {
  let entryId
  const { loop, state } = setup({
    answers: [fence([finding({ entryId: 'unknown' }), finding({ problem: 'from check', fromCheck: true })])],
    checks: () => [{ entryId, command: 'npm run lint', ok: false, output: 'boom' }],
  })
  entryId = state.entryId
  await loop.start('t1')
  const promoted = state.ledger.entries.find((e) => e.id === entryId)
  assert.deepEqual(promoted.catches.map((c) => c.moment), ['static'])
  const candidates = state.ledger.entries.filter((e) => e.status === 'candidate')
  assert.equal(candidates.length, 2)
  assert.equal(candidates[0].evidence[0].kind, 'verify_finding')
  assert.deepEqual(state.caught, [entryId])
})

test('a verify finding against a promoted taste records a verify catch', async () => {
  const s = setup()
  s.state.answers.push(fence([finding({ entryId: s.state.entryId })]))
  await s.loop.start('t1')
  const entry = s.state.ledger.entries.find((e) => e.id === s.state.entryId)
  assert.deepEqual(entry.catches.map((c) => c.moment), ['verify'])
  assert.equal(s.state.ledger.entries.length, 1)
})

test('accept takes a needs_you card as passed and refuses one that is not waiting', async () => {
  const { loop, state } = setup({ answers: [fence([])] })
  await loop.start('t1')
  assert.throws(() => loop.accept('t1'), { code: 'TASTE_VERIFY_NOT_WAITING' })
  state.task = { ...state.task, tasteVerify: { ...state.task.tasteVerify, status: 'stalled' } }
  loop.accept('t1')
  assert.equal(state.task.tasteVerify.status, 'passed')
  assert.equal(state.task.tasteVerify.acceptedAt, 1000)
})
