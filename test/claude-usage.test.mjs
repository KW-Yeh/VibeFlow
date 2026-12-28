import test from 'node:test'
import assert from 'node:assert/strict'
import { createClaudeUsageReader, fetchClaudeUsage, parseClaudeUsage } from '../packages/core/src/claude-usage.ts'

const NOW = 1_797_219_830_000
const MINUTE = 60_000
const iso = (ms) => new Date(ms).toISOString()
const answer = (body) => ({ type: 'control_response', response: { subtype: 'success', request_id: 'vibeflow-usage', response: body } })
const limits = { five_hour: { utilization: 36, resets_at: iso(NOW + MINUTE) }, seven_day: { utilization: 72, resets_at: iso(NOW + 9 * MINUTE) } }
const reading = (usedPercent, capturedAt = NOW) => ({
  status: 'ok', capturedAt, fiveHour: { usedPercent, resetsAt: NOW + 60 * MINUTE, reset: false }, sevenDay: null,
})
const missing = () => ({ status: 'missing', path: 'x' })

test('reads both windows from the get_usage answer', () => {
  assert.deepEqual(parseClaudeUsage(answer({ rate_limits_available: true, rate_limits: limits }), NOW), {
    status: 'ok',
    capturedAt: NOW,
    fiveHour: { usedPercent: 36, resetsAt: NOW + MINUTE, reset: false },
    sevenDay: { usedPercent: 72, resetsAt: NOW + 9 * MINUTE, reset: false },
  })
})

test('a window can be missing, null or without a reset time', () => {
  const snap = parseClaudeUsage(answer({ rate_limits: { five_hour: null, seven_day: { utilization: 5, resets_at: null } } }), NOW)
  assert.equal(snap.fiveHour, null)
  assert.deepEqual(snap.sevenDay, { usedPercent: 5, resetsAt: null, reset: false })
})

test('an old CLI, an API key login and an unusable body give no reading', () => {
  for (const message of [
    { type: 'control_response', response: { subtype: 'error', request_id: 'vibeflow-usage', error: 'Unsupported control request subtype: get_usage' } },
    answer({ rate_limits_available: false, rate_limits: null }),
    answer({ rate_limits: { five_hour: { utilization: null, resets_at: null } } }),
    null,
  ]) assert.equal(parseClaudeUsage(message, NOW), null)
})

test('sends only the usage request — never a prompt — and closes the channel', async (t) => {
  t.mock.method(Date, 'now', () => NOW)
  const sent = []
  let closed = false
  const open = () => ({
    send: (m) => sent.push(m),
    async next(match) {
      const message = answer({ rate_limits: limits })
      assert.ok(match(message))
      assert.ok(!match({ type: 'system' }))
      return message
    },
    close: () => { closed = true },
  })
  assert.equal((await fetchClaudeUsage(open)).fiveHour.usedPercent, 36)
  assert.deepEqual(sent, [{ type: 'control_request', request_id: 'vibeflow-usage', request: { subtype: 'get_usage', skip_behaviors: true } }])
  assert.equal(closed, true)
})

test('a CLI that cannot start or dies gives no reading', async () => {
  assert.equal(await fetchClaudeUsage(() => { throw new Error('ENOENT') }), null)
  assert.equal(await fetchClaudeUsage(() => ({ send() {}, next: async () => { throw new Error('exited') }, close() {} })), null)
})

test('tabs share one request and the CLI is asked again after 5 minutes', async (t) => {
  let now = NOW
  t.mock.method(Date, 'now', () => now)
  const fetch = t.mock.fn(async () => reading(10, now))
  const read = createClaudeUsageReader(fetch, missing)
  await Promise.all([read(), read()])
  now += 5 * MINUTE - 1
  await read()
  assert.equal(fetch.mock.callCount(), 1)
  now += 1
  await read()
  assert.equal(fetch.mock.callCount(), 2)
})

test('failures keep the last reading and back off 5, 10, 20, then 30 minutes', async (t) => {
  let now = NOW
  t.mock.method(Date, 'now', () => now)
  let result = reading(10)
  const fetch = t.mock.fn(async () => result)
  const read = createClaudeUsageReader(fetch, missing)
  await read()
  result = null
  now += 5 * MINUTE
  assert.deepEqual(await read(), reading(10))
  let calls = 2
  for (const wait of [5, 10, 20, 30, 30]) {
    now += wait * MINUTE - 1
    await read()
    assert.equal(fetch.mock.callCount(), calls, `asked before ${wait} minutes`)
    now += 1
    await read()
    assert.equal(fetch.mock.callCount(), ++calls)
  }
  // The kept reading's window ended meanwhile.
  assert.deepEqual((await read()).fiveHour, { usedPercent: 0, resetsAt: NOW + 60 * MINUTE, reset: true })
})

test('the newer of the CLI answer and the status line snapshot wins', async (t) => {
  t.mock.method(Date, 'now', () => NOW)
  const snapshot = (usedPercent, capturedAt) => () => ({ ...reading(usedPercent, capturedAt), path: 'x' })
  const cli = async () => reading(10)
  assert.equal((await createClaudeUsageReader(cli, snapshot(20, NOW - 1))()).fiveHour.usedPercent, 10)
  assert.equal((await createClaudeUsageReader(cli, snapshot(20, NOW + 1))()).fiveHour.usedPercent, 20)
  assert.equal((await createClaudeUsageReader(cli, snapshot(20, null))()).fiveHour.usedPercent, 10)
  assert.deepEqual(await createClaudeUsageReader(async () => null, snapshot(20, NOW - 1))(), reading(20, NOW - 1))
  assert.deepEqual(await createClaudeUsageReader(async () => null, missing)(), { status: 'unavailable' })
})
