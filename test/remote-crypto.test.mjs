import test from 'node:test'
import assert from 'node:assert/strict'
import { createCipheriv, createECDH, createHash, createHmac } from 'node:crypto'

import {
  answerHandshake, checkPublicIdentity, createIdentity, exportIdentity, importIdentity, keyId, pairingCommitment, pairingNonce,
  pairingNumber, publicIdentity, signChallenge, startHandshake, verifyChallenge,
} from '../packages/core/src/remote/crypto.ts'

const CONTEXT = 'vibeflow 1 room device'

async function connect({ hostKnows, phoneKnows, hostContext = CONTEXT } = {}) {
  const [phone, host] = await Promise.all([createIdentity(false), createIdentity(true)])
  const [phonePublic, hostPublic] = await Promise.all([publicIdentity(phone), publicIdentity(host)])
  const start = await startHandshake({ local: phone, remote: (phoneKnows ?? hostPublic).dh, context: CONTEXT })
  const { reply, channel } = await answerHandshake({ local: host, remote: (hostKnows ?? phonePublic).dh, context: hostContext }, start.message)
  return { start, reply, host: channel, phone: await start.finish(reply), keys: { phone, host, phonePublic, hostPublic } }
}

test('a paired phone and host read each other, in both directions', async () => {
  const { phone, host } = await connect()
  assert.equal(await host.open(await phone.seal('允許')), '允許')
  assert.equal(await phone.open(await host.seal('done')), 'done')
  const many = await Promise.all(Array.from({ length: 20 }, (_, i) => host.seal(String(i))))
  assert.deepEqual(await Promise.all(many.map((m) => phone.open(m))), Array.from({ length: 20 }, (_, i) => String(i)))
})

test('the handshake is Noise KK, checked against a second implementation', async () => {
  // Written from the Noise spec with node:crypto, sharing no code with the module.
  const scalar = (n) => Buffer.concat([Buffer.alloc(31), Buffer.from([n])])
  const pair = (n) => { const e = createECDH('prime256v1'); e.setPrivateKey(scalar(n)); return e }
  const webPair = async (n) => {
    const pub = pair(n).getPublicKey()
    const jwk = { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }
    const ecdh = { name: 'ECDH', namedCurve: 'P-256' }
    return {
      privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: scalar(n).toString('base64url') }, ecdh, true, ['deriveBits']),
      publicKey: await crypto.subtle.importKey('jwk', jwk, ecdh, true, []),
    }
  }
  const [s, rs, e, re] = [pair(11), pair(22), pair(33), pair(44)]
  const pub = (k) => k.getPublicKey()
  const sha = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest()
  const mac = (key, ...parts) => createHmac('sha256', key).update(Buffer.concat(parts)).digest()
  const gcm = (key, n, ad, plain) => {
    const iv = Buffer.alloc(12); iv.writeBigUInt64BE(BigInt(n), 4)
    const c = createCipheriv('aes-256-gcm', key, iv); c.setAAD(ad)
    return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()])
  }
  let ck = Buffer.concat([Buffer.from('Noise_KK_P256_AESGCM_SHA256'), Buffer.alloc(5)])
  let h = ck, k
  const mix = (dh) => { const t = mac(ck, dh); ck = mac(t, Buffer.from([1])); k = mac(t, ck, Buffer.from([2])) }
  h = sha(h, Buffer.from(CONTEXT)); h = sha(h, pub(s)); h = sha(h, pub(rs))
  h = sha(h, pub(e)); mix(e.computeSecret(pub(rs))); mix(s.computeSecret(pub(rs)))
  let tag = gcm(k, 0, h, Buffer.alloc(0)); h = sha(h, tag)
  const message = Buffer.concat([pub(e), tag])
  h = sha(h, pub(re)); mix(re.computeSecret(pub(e))); mix(re.computeSecret(pub(s)))
  tag = gcm(k, 0, h, Buffer.alloc(0))
  const reply = Buffer.concat([pub(re), tag])
  const t = mac(ck); const toHost = mac(t, Buffer.from([1])); const toPhone = mac(t, toHost, Buffer.from([2]))

  const b64 = (k) => pub(k).toString('base64url')
  const start = await startHandshake({ local: { dh: await webPair(11) }, remote: b64(rs), context: CONTEXT, ephemeral: await webPair(33) })
  assert.equal(Buffer.from(start.message).toString('hex'), message.toString('hex'))
  const answer = await answerHandshake({ local: { dh: await webPair(22) }, remote: b64(s), context: CONTEXT, ephemeral: await webPair(44) }, start.message)
  assert.equal(Buffer.from(answer.reply).toString('hex'), reply.toString('hex'))
  const phone = await start.finish(answer.reply)
  await phone.seal('first')
  assert.deepEqual(Buffer.from(await phone.seal('hi')), gcm(toHost, 1, Buffer.alloc(0), Buffer.from('hi')))
  assert.deepEqual(Buffer.from(await answer.channel.seal('yo')), gcm(toPhone, 0, Buffer.alloc(0), Buffer.from('yo')))
})

test('a stranger, a swapped key or another room never gets a channel', async () => {
  const other = await publicIdentity(await createIdentity(false))
  await assert.rejects(connect({ hostKnows: other }))
  await assert.rejects(connect({ phoneKnows: other }))
  await assert.rejects(connect({ hostContext: 'vibeflow 1 room2 device' }))
  const { start, keys } = await connect()
  await assert.rejects(answerHandshake({ local: keys.host, remote: keys.phonePublic.dh, context: CONTEXT }, start.message.slice(1)), /BAD_HANDSHAKE/)
})

test('a recorded first message gives its replayer nothing, and an old message does not open on a new channel', async () => {
  const { start, phone, keys } = await connect()
  const old = await phone.seal('允許')
  const replayed = await answerHandshake({ local: keys.host, remote: keys.phonePublic.dh, context: CONTEXT }, start.message)
  await assert.rejects(replayed.channel.open(old), /CHANNEL_BROKEN/)
})

test('a changed, repeated, reordered or dropped message ends the channel', async () => {
  for (const attack of ['change', 'repeat', 'reorder', 'reflect']) {
    const { phone, host } = await connect()
    const [a, b, c] = [await phone.seal('a'), await phone.seal('b'), await phone.seal('c')]
    if (attack === 'reorder') {
      await assert.rejects(host.open(b), /CHANNEL_BROKEN/)
    } else if (attack === 'reflect') {
      await assert.rejects(phone.open(a), /CHANNEL_BROKEN/)
      continue
    } else {
      assert.equal(await host.open(a), 'a')
      if (attack === 'change') b[0] ^= 1
      await assert.rejects(host.open(attack === 'repeat' ? a : b), /CHANNEL_BROKEN/)
    }
    await assert.rejects(host.open(attack === 'reorder' ? a : c), /CHANNEL_BROKEN/, attack)
  }
})

test('an answer to the relay works for one origin, room, role and nonce', async () => {
  const me = await createIdentity(false)
  const { sign } = await publicIdentity(me)
  const challenge = { origin: 'https://relay.example', room: 'r', role: 'device', nonce: 'n' }
  const signature = await signChallenge(me, challenge)
  assert.equal(await verifyChallenge(sign, challenge, signature), true)
  for (const change of [{ origin: 'https://evil.example' }, { room: 'r2' }, { role: 'host' }, { nonce: 'n2' }]) {
    assert.equal(await verifyChallenge(sign, { ...challenge, ...change }, signature), false)
  }
  assert.equal(await verifyChallenge('nonsense', challenge, signature), false)
  assert.equal(await verifyChallenge(sign, challenge, '!!'), false)
})

test('both screens show the same six digits, and a relay that swaps keys changes them', async () => {
  const side = async () => ({ ...(await publicIdentity(await createIdentity(false))), nonce: pairingNonce() })
  const [host, phone, relay] = await Promise.all([side(), side(), side()])
  const shown = await pairingNumber(host, phone)
  assert.match(shown, /^\d{6}$/)
  assert.equal(await pairingNumber({ ...host }, { ...phone }), shown)
  assert.notEqual(await pairingNumber(relay, phone), await pairingNumber(host, relay))
  const commitment = await pairingCommitment(host)
  for (const change of [{ dh: relay.dh }, { sign: relay.sign }, { nonce: relay.nonce }]) assert.notEqual(await pairingCommitment({ ...host, ...change }), commitment)
})

test('a host identity survives its file; a phone key cannot leave the phone', async () => {
  const host = await createIdentity(true)
  const back = await importIdentity(JSON.parse(JSON.stringify(await exportIdentity(host))))
  const open = await publicIdentity(host)
  assert.deepEqual(await publicIdentity(back), open)
  const challenge = { origin: 'o', room: 'r', role: 'host', nonce: 'n' }
  assert.equal(await verifyChallenge(open.sign, challenge, await signChallenge(back, challenge)), true)
  assert.equal(await keyId(open.sign), await keyId(open.sign))
  await assert.rejects(exportIdentity(await createIdentity(false)))
  await assert.rejects(checkPublicIdentity({ ...open, dh: 'BAAA' }))
})
