import test from 'node:test'
import assert from 'node:assert/strict'

import { createIdentity, keyId, publicIdentity, signChallenge } from '../packages/core/src/remote/crypto.ts'
import { CLOSE } from '../packages/core/src/remote/relay-protocol.ts'
import { dial, REGISTRATION_CODE, startRelay } from './support/relay.mjs'

async function someone() {
  const identity = await createIdentity(true)
  const { sign } = await publicIdentity(identity)
  return { identity, sign, id: await keyId(sign) }
}

async function host(url, who, { code = REGISTRATION_CODE, origin = url } = {}) {
  const line = dial(url, `/ws/host/${who.id}`)
  const { nonce } = await line.next()
  line.send({ t: 'auth', sign: who.sign, signature: await signChallenge(who.identity, { origin, room: who.id, role: 'host', nonce }), ...(code ? { code } : {}) })
  return line
}

async function phone(url, room, who, { as = who, role = 'device' } = {}) {
  const line = dial(url, `/ws/device/${room}/${as.id}`)
  const first = await line.next()
  if (first.nonce) line.send({ t: 'auth', signature: await signChallenge(who.identity, { origin: url, room, role, nonce: first.nonce }) })
  return line
}

test('only a computer with the registration code gets a room, and needs it once', async (t) => {
  const { url } = await startRelay(t)
  const pc = await someone()
  assert.equal(await (await host(url, pc, { code: null })).closed, CLOSE.denied)
  assert.equal(await (await host(url, pc, { code: 'guess' })).closed, CLOSE.denied)
  const first = await host(url, pc)
  assert.deepEqual(await first.next(), { t: 'ready', online: [] })
  const again = await host(url, pc, { code: null })
  assert.deepEqual(await again.next(), { t: 'ready', online: [] })
  assert.equal(await first.closed, CLOSE.replaced)

  // Another computer's key, or an answer made for another relay, opens nothing.
  const other = await someone()
  assert.equal(await (await host(url, { ...other, id: pc.id })).closed, CLOSE.denied)
  assert.equal(await (await host(url, pc, { origin: 'https://elsewhere.example' })).closed, CLOSE.denied)
  again.send('ping')
  assert.equal(await again.next(), 'pong', 'the refused ones did not push it out')
})

test('a relay without a registration code takes no computer at all', async (t) => {
  const { url } = await startRelay(t, { registration: null })
  assert.equal(await (await host(url, await someone())).closed, CLOSE.denied)
})

test('a phone gets in only while the computer lists it (AC-3)', async (t) => {
  const { url } = await startRelay(t)
  const [pc, mine, stranger] = await Promise.all([someone(), someone(), someone()])
  const line = await host(url, pc)
  await line.next()
  assert.equal(await (await phone(url, pc.id, mine)).closed, CLOSE.denied, 'no list yet: nobody was taken off it')
  line.send({ t: 'devices', list: [{ id: mine.id, sign: mine.sign }] })
  assert.deepEqual(await line.next(), { t: 'devices-saved' })

  const p = await phone(url, pc.id, mine)
  const ready = await p.next()
  assert.equal(ready.host, true)
  assert.match(ready.vapid, /^[A-Za-z0-9_-]{87}$/)
  assert.deepEqual(await line.next(), { t: 'online', device: mine.id })

  // A browser's one push subscription is made for one key, so every computer of the relay uses the same.
  const second = await someone()
  const lineTwo = await host(url, second)
  await lineTwo.next()
  lineTwo.send({ t: 'devices', list: [{ id: mine.id, sign: mine.sign }] })
  await lineTwo.next()
  assert.equal((await (await phone(url, second.id, mine)).next()).vapid, ready.vapid)
  assert.equal(await (await phone(url, pc.id, stranger, { as: mine })).closed, CLOSE.denied, 'a listed id with another key')
  assert.equal(await (await phone(url, pc.id, mine, { role: 'host' })).closed, CLOSE.denied, 'an answer for the other role')

  // Payloads pass as they are, each to its own side.
  p.send(Buffer.from([1, 2, 3]))
  const up = await line.next()
  assert.equal(up.subarray(0, 24).toString(), mine.id)
  assert.deepEqual([...up.subarray(24)], [1, 2, 3])
  line.send(Buffer.concat([Buffer.from(mine.id), Buffer.from([9])]))
  assert.deepEqual([...(await p.next())], [9])

  line.send({ t: 'devices', list: [] })
  // The two may come in either order.
  const last = [await line.next(), await line.next()].map((m) => m.t).sort()
  assert.equal(await p.closed, CLOSE.revoked, 'taken off the list, cut off at once')
  assert.deepEqual(last, ['devices-saved', 'offline'])
  assert.equal(await (await phone(url, pc.id, mine)).closed, CLOSE.revoked)
})

test('a phone learns when its computer goes and comes back', async (t) => {
  const { url } = await startRelay(t)
  const [pc, mine] = await Promise.all([someone(), someone()])
  const line = await host(url, pc)
  await line.next()
  line.send({ t: 'devices', list: [{ id: mine.id, sign: mine.sign }] })
  assert.deepEqual(await line.next(), { t: 'devices-saved' })
  const p = await phone(url, pc.id, mine)
  await p.next()
  line.socket.close()
  assert.deepEqual(await p.next(), { t: 'host', online: false })
  const back = await host(url, pc)
  assert.deepEqual(await back.next(), { t: 'ready', online: [mine.id] })
  assert.deepEqual(await p.next(), { t: 'host', online: true })
})

test('nothing is passed on before a socket has proven itself', async (t) => {
  const { url } = await startRelay(t)
  const [pc, mine] = await Promise.all([someone(), someone()])
  const line = await host(url, pc)
  await line.next()
  line.send({ t: 'devices', list: [{ id: mine.id, sign: mine.sign }] })
  assert.deepEqual(await line.next(), { t: 'devices-saved' })
  const eager = dial(url, `/ws/device/${pc.id}/${mine.id}`)
  await eager.next()
  eager.send(Buffer.from([1]))
  assert.equal(await eager.closed, CLOSE.badMessage)
  line.send('ping')
  assert.equal(await line.next(), 'pong', 'and the computer heard nothing of it')
})

test('a pairing code leads to its computer once', async (t) => {
  const { url } = await startRelay(t)
  const pc = await someone()
  const line = await host(url, pc)
  await line.next()
  assert.equal(await dial(url, '/ws/pair/ABCD2345').closed, CLOSE.badCode)
  line.send({ t: 'pair-open', code: 'ABCD2345' })
  assert.deepEqual(await line.next(), { t: 'pair-opened', code: 'ABCD2345', ok: true })
  const p = dial(url, '/ws/pair/ABCD2345')
  assert.deepEqual(await p.next(), { t: 'joined' })
  assert.deepEqual(await line.next(), { t: 'pair-joined' })
  p.send({ t: 'pair', data: { step: 'phone' } })
  assert.deepEqual(await line.next(), { t: 'pair', data: { step: 'phone' } })
  line.send({ t: 'pair', data: { step: 'open' } })
  assert.deepEqual(await p.next(), { t: 'pair', data: { step: 'open' } })
  assert.equal(await dial(url, '/ws/pair/ABCD2345').closed, CLOSE.badCode, 'used')
  // Someone pairing is not a device: no payload, no push.
  p.send(Buffer.from([1]))
  assert.equal(await p.closed, CLOSE.badMessage)
  assert.deepEqual(await line.next(), { t: 'pair-left' })

  line.send({ t: 'pair-open', code: 'EFGH2345' })
  line.send({ t: 'pair-close' })
  line.send({ t: 'pair-open', code: 'JKMN2345' })
  assert.equal((await line.next()).code, 'EFGH2345')
  assert.equal((await line.next()).code, 'JKMN2345')
  assert.equal(await dial(url, '/ws/pair/EFGH2345').closed, CLOSE.badCode, 'closed by the computer')
})

test('another site cannot use a phone\'s connection, and unknown paths lead nowhere', async (t) => {
  const { url } = await startRelay(t)
  const pc = await someone()
  assert.equal(await dial(url, `/ws/host/${pc.id}`, { Origin: 'https://evil.example' }).closed, 1006)
  assert.equal(await dial(url, '/ws/host/short').closed, 1006)
  assert.equal((await fetch(`${url}/ws/host/${pc.id}`)).status, 426)
  assert.equal(await (await fetch(`${url}/anything`)).text(), 'app')
})

test('a push goes to a push service or nowhere', async (t) => {
  const { url } = await startRelay(t)
  const line = await host(url, await someone())
  await line.next()
  line.send({ t: 'push', id: 'a', endpoint: 'https://internal.example/x', body: 'AAAA', topic: 'x', ttl: 60 })
  assert.deepEqual(await line.next(), { t: 'push-result', id: 'a', status: 0, reason: 'ENDPOINT_NOT_ALLOWED' })
})
