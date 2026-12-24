import test from 'node:test'
import assert from 'node:assert/strict'
import { fromBase64Url, toBase64Url } from '../packages/core/src/remote/bytes.ts'
import { encryptPush, MAX_PUSH_PLAINTEXT } from '../packages/core/src/remote/web-push.ts'
import { createVapidKeys, isPushEndpoint, pushTopic, vapidAuthorization, vapidPublicKey } from '../packages/relay/src/push.ts'

// RFC 8291, section 5.
const RFC = {
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  receiver: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  senderPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  sender: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  message:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
}

test('a push is encrypted exactly as the RFC 8291 example', async () => {
  const raw = fromBase64Url(RFC.sender)
  const point = { kty: 'EC', crv: 'P-256', x: toBase64Url(raw.slice(1, 33)), y: toBase64Url(raw.slice(33)) }
  const curve = { name: 'ECDH', namedCurve: 'P-256' }
  const keys = {
    publicKey: await crypto.subtle.importKey('jwk', point, curve, true, []),
    privateKey: await crypto.subtle.importKey('jwk', { ...point, d: RFC.senderPrivate }, curve, false, ['deriveBits']),
  }
  const sealed = await encryptPush({ p256dh: RFC.receiver, auth: RFC.auth }, 'When I grow up, I want to be a watermelon', {
    keys,
    salt: fromBase64Url(RFC.salt),
  })
  assert.equal(toBase64Url(sealed), RFC.message)
})

test('every push uses its own key and salt, and one that cannot fit is refused', async () => {
  const target = { p256dh: RFC.receiver, auth: RFC.auth }
  const [a, b] = await Promise.all([encryptPush(target, 'same'), encryptPush(target, 'same')])
  assert.notEqual(toBase64Url(a), toBase64Url(b))
  assert.equal((await encryptPush(target, 'x'.repeat(MAX_PUSH_PLAINTEXT))).length, 4096)
  await assert.rejects(encryptPush(target, 'x'.repeat(MAX_PUSH_PLAINTEXT + 1)), /PUSH_TOO_LARGE/)
})

test('the VAPID header verifies with the key the phone subscribed to', async () => {
  const keys = await createVapidKeys()
  const now = Date.UTC(2026, 0, 1)
  const header = await vapidAuthorization(keys, 'https://web.push.apple.com/abc', 'https://relay.example', now)
  const [, token, key] = header.match(/^vapid t=([^,]+), k=(.+)$/)
  assert.equal(key, await vapidPublicKey(keys))
  const [head, claims, signature] = token.split('.')
  assert.deepEqual(JSON.parse(Buffer.from(claims, 'base64url')), {
    aud: 'https://web.push.apple.com',
    exp: now / 1000 + 12 * 3600,
    sub: 'https://relay.example',
  })
  const verifier = await crypto.subtle.importKey('raw', fromBase64Url(key), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  assert.ok(await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, verifier, fromBase64Url(signature), Buffer.from(`${head}.${claims}`)))
})

test('a topic always decodes as base64url and fits the 32 characters allowed', async () => {
  for (const name of ['spike', '等你', 'x'.repeat(200)]) {
    const topic = await pushTopic(name)
    assert.equal(topic.length, 32)
    assert.equal(fromBase64Url(topic).length, 24)
    assert.equal(await pushTopic(name), topic)
  }
  assert.notEqual(await pushTopic('a'), await pushTopic('b'))
})

test('the relay only posts to push services', () => {
  for (const ok of ['https://web.push.apple.com/x', 'https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x'])
    assert.ok(isPushEndpoint(ok), ok)
  for (const bad of ['http://web.push.apple.com/x', 'https://push.apple.com.evil.test/x', 'https://evilpush.apple.com.test', 'https://notpush.apple.com/x', 'https://127.0.0.1/x', 'https://web.push.apple.com:8443/x', 'https://a:b@web.push.apple.com/x', 'nope'])
    assert.ok(!isPushEndpoint(bad), bad)
})
