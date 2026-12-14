import test from 'node:test'
import assert from 'node:assert/strict'
import { createCodexUsageReader, fetchCodexUsage, parseCodexUsage } from '../packages/core/src/codex-usage.ts'

const NOW = 1_797_219_830_000
const fiveHour = { windowDurationMins: 300, usedPercent: 9, resetsAt: 1_797_220_800 }
const sevenDay = { windowDurationMins: 10080, usedPercent: 1, resetsAt: 1_797_714_000 }

test('prefers the codex bucket and identifies windows by duration even in reverse order', () => {
  const snap = parseCodexUsage({
    rateLimits: { primary: { ...fiveHour, usedPercent: 75 } },
    rateLimitsByLimitId: {
      other: { primary: { ...sevenDay, usedPercent: 85 } },
      codex: { primary: sevenDay, secondary: fiveHour },
    },
  }, NOW)
  assert.deepEqual(snap, {
    status: 'ok',
    capturedAt: NOW,
    fiveHour: { usedPercent: 9, resetsAt: 1_797_220_800_000, reset: false },
    sevenDay: { usedPercent: 1, resetsAt: 1_797_714_000_000, reset: false },
  })
})

test('a single codex bucket clamps percentages to 0–100', () => {
  const snap = parseCodexUsage({
    rateLimits: {
      limitId: 'codex',
      primary: { ...fiveHour, usedPercent: 105 },
      secondary: { ...sevenDay, usedPercent: -5 },
    },
  }, NOW)
  assert.equal(snap.fiveHour.usedPercent, 100)
  assert.equal(snap.sevenDay.usedPercent, 0)
})

test('a legacy response without a limitId can have just one expired window', () => {
  const snap = parseCodexUsage({ rateLimits: { primary: { ...fiveHour, resetsAt: 1_797_219_000 } } }, NOW)
  assert.equal(snap.status, 'ok')
  assert.deepEqual(snap.fiveHour, { usedPercent: 0, resetsAt: 1_797_219_000_000, reset: true })
  assert.equal(snap.sevenDay, null)
})

test('unrelated buckets, unknown durations and invalid percentages supply no usable windows', () => {
  for (const result of [
    { rateLimitsByLimitId: { other: { primary: fiveHour } } },
    { rateLimits: { limitId: 'other', primary: fiveHour } },
    { rateLimits: { primary: { ...fiveHour, windowDurationMins: 15 } } },
    { rateLimits: { primary: { ...fiveHour, usedPercent: '9' } } },
  ]) {
    assert.deepEqual(parseCodexUsage(result, NOW), { status: 'unavailable' })
  }
})

function fakeChannel(reply) {
  const sent = []
  const inbox = []
  const state = { closed: false }
  const channel = {
    send(message) {
      sent.push(message)
      if (message.method === 'initialize') inbox.push({ id: message.id, result: {} })
      if (message.method === 'account/rateLimits/read') inbox.push({ id: message.id, ...reply })
    },
    async next(match) {
      const i = inbox.findIndex(match)
      if (i < 0) throw new Error('no matching response')
      return inbox.splice(i, 1)[0]
    },
    close() {
      state.closed = true
    },
  }
  return { sent, state, open: () => channel }
}

test('codex usage initializes, reads only rate limits and closes the channel', async () => {
  const fake = fakeChannel({ result: { rateLimits: { primary: fiveHour } } })
  const snap = await fetchCodexUsage('1.2.3', fake.open)
  assert.equal(snap.status, 'ok')
  assert.deepEqual(fake.sent.map((m) => m.method), ['initialize', 'initialized', 'account/rateLimits/read'])
  assert.equal(fake.sent[0].params.clientInfo.version, '1.2.3')
  assert.equal(fake.state.closed, true)
})

test('codex usage reports unavailable and closes the channel on an RPC error', async () => {
  const fake = fakeChannel({ error: { code: -32000, message: 'request failed' } })
  assert.deepEqual(await fetchCodexUsage('1.2.3', fake.open), { status: 'unavailable' })
  assert.equal(fake.sent.at(-1).method, 'account/rateLimits/read')
  assert.equal(fake.state.closed, true)
})

test('tabs share one request until the 30 second cache expires', async (t) => {
  const clock = t.mock.method(Date, 'now', () => NOW)
  const fetch = t.mock.fn(async () => ({ status: 'unavailable' }))
  const read = createCodexUsageReader('1.2.3', fetch)
  await Promise.all([read(), read()])
  clock.mock.mockImplementation(() => NOW + 29_999)
  await read()
  assert.equal(fetch.mock.callCount(), 1)
  clock.mock.mockImplementation(() => NOW + 30_000)
  await read()
  assert.equal(fetch.mock.callCount(), 2)
})
