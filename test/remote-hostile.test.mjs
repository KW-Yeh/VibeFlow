// What the relay, a phone or another account on this computer could try
// (docs/features/mobile-remote/plan.md, 安全審查).
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { WebSocketServer } from 'ws'

import { createIdentity, keyId, pairingCommitment, pairingNonce, publicIdentity, startHandshake } from '../packages/core/src/remote/crypto.ts'
import { concat } from '../packages/core/src/remote/bytes.ts'
import { pairPhone, PhoneLink } from '../packages/core/src/remote/phone.ts'
import { createRelayClient } from '../packages/core/src/remote/relay-client.ts'
import { CLOSE, FRAME, sealContext } from '../packages/core/src/remote/relay-protocol.ts'
import { createPhoneSession } from '../packages/core/src/remote/session.ts'
import { createRemoteStore } from '../packages/core/src/remote/store.ts'
import { dial, startRelay } from './support/relay.mjs'
import { makeTmpDirSync, removeSync } from './support/tmp.mjs'

/** Something that answers at the relay's address and says what it likes. */
async function fakeRelay(t, onSocket) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise((r) => server.on('listening', r))
  t.after(() => { for (const c of server.clients) c.terminate(); server.close() })
  server.on('connection', onSocket)
  return `http://127.0.0.1:${server.address().port}`
}
const soon = (ms = 50) => new Promise((r) => setTimeout(r, ms))

test('nothing a relay says ends the host', async (t) => {
  const identity = await createIdentity(true)
  for (const said of ['oops', 'null', '7', '{}', '{"t":"challenge","nonce":{"toString":1}}', '{"t":"challenge"}']) {
    const url = await fakeRelay(t, (socket) => socket.send(said))
    const problem = await new Promise((resolve) => {
      const client = createRelayClient({ url, code: 'x', identity, onLink: (_, why) => { client.close(); resolve(why) }, onControl: () => {}, onFrame: () => {} })
    })
    assert.match(problem, /看不懂/, said)
  }
})

test('a relay cannot tell a phone that the computer allowed it', async (t) => {
  const me = await createIdentity(false)
  const relay = { ...(await publicIdentity(await createIdentity(true))), nonce: pairingNonce() }
  const url = await fakeRelay(t, async (socket) => {
    const say = (data) => socket.send(JSON.stringify({ t: 'pair', data }))
    socket.once('message', () => { say({ step: 'open', ...relay }); say({ step: 'allowed' }) })
    say({ step: 'commit', commitment: await pairingCommitment(relay), host: 'Desk' })
  })
  let answer
  let done = false
  const pair = () => pairPhone({ origin: url, code: 'ABCDEFGH', identity: me, name: 'p', onNumber: () => new Promise((r) => { answer = r }) }).finally(() => { done = true })
  const refused = pair()
  refused.catch(() => {})
  while (!answer) await soon(5)
  await soon()
  assert.equal(done, false, 'the person has not compared the numbers yet')
  answer(false)
  await assert.rejects(refused, { code: 'REFUSED' })
})

test('a phone forgets a computer only when the relay had its list', async (t) => {
  let code = CLOSE.denied
  const url = await fakeRelay(t, (socket) => socket.close(code))
  const [identity, pc] = [await createIdentity(false), await publicIdentity(await createIdentity(true))]
  const phases = []
  const link = new PhoneLink({ origin: url, identity, app: 'test', host: { ...pc, room: await keyId(pc.sign), device: 'd'.repeat(24), name: 'Desk' }, onView: (v) => phases.push(v.phase), onDetail() {}, onScreen() {}, onScreenEnded() {} })
  t.after(() => link.close())
  while (!phases.includes('host-offline')) await soon(5)
  assert.ok(!phases.includes('revoked'))
  code = CLOSE.revoked
  for (let i = 0; !phases.includes('revoked') && i < 100; i += 1) await soon()
  assert.equal(phases.at(-1), 'revoked')
})

test('a session that ended does not come back with a message still being opened', async () => {
  const [host, phone] = [await createIdentity(true), await createIdentity(false)]
  const [hostKeys, phoneKeys] = await Promise.all([publicIdentity(host), publicIdentity(phone)])
  const context = sealContext('room', 'device')
  for (const how of ['end', 'close']) {
    for (let i = 0; i < 20; i += 1) {
      const sent = []
      const session = createPhoneSession({
        identity: host, room: 'room', device: { id: 'device', dh: phoneKeys.dh }, host: { name: 'Desk', version: '1', run: 'r' },
        ledger: {}, send: (f) => sent.push(f), onLive: () => {}, onWatch: () => {}, savePush: async () => {}, state: async () => ({ items: {}, lists: {}, night: {}, projects: [] }), detail: async () => null, screen: async () => null, refresh: () => {},
      })
      const start = await startHandshake({ local: phone, remote: hostKeys.dh, context })
      session.receive(concat(new Uint8Array([FRAME.start]), start.message))
      while (!sent.length) await soon(1)
      const channel = await start.finish(sent[0].slice(1))
      const hello = concat(new Uint8Array([FRAME.sealed]), await channel.seal(JSON.stringify({ type: 'hello', protocol: 1, app: 'x' })))
      session.receive(hello)
      for (let turns = 0; turns < i % 6; turns += 1) await Promise.resolve()
      session[how]()
      await soon(5)
      assert.equal(session.live, false)
    }
  }
})

test('a file error while a phone is served ends nothing', async (t) => {
  t.mock.method(console, 'error', () => {})
  const [host, phone] = [await createIdentity(true), await createIdentity(false)]
  const [hostKeys, phoneKeys] = await Promise.all([publicIdentity(host), publicIdentity(phone)])
  const sent = []
  const broken = async () => { throw new Error('EBUSY') }
  const session = createPhoneSession({
    identity: host, room: 'room', device: { id: 'device', dh: phoneKeys.dh }, host: { name: 'Desk', version: '1', run: 'r' },
    ledger: { run: broken, settled: () => null }, send: (f) => sent.push(f), onLive: () => {}, onWatch: () => {}, savePush: broken,
    state: async () => ({ items: {}, lists: {}, night: {}, projects: [] }), detail: broken, screen: broken, refresh: () => {},
  })
  t.after(() => session.close())
  const start = await startHandshake({ local: phone, remote: hostKeys.dh, context: sealContext('room', 'device') })
  session.receive(concat(new Uint8Array([FRAME.start]), start.message))
  while (!sent.length) await soon(1)
  const channel = await start.finish(sent[0].slice(1))
  for (const m of [{ type: 'hello', protocol: 1, app: 'x' }, { type: 'watch', what: 'detail', item: 'card:a' }, { type: 'watch', what: 'screen', item: 'card:a' }, { type: 'command', id: '1', command: {} }]) {
    session.receive(concat(new Uint8Array([FRAME.sealed]), await channel.seal(JSON.stringify(m))))
  }
  await soon()
  session.update({ items: {}, lists: {}, night: {}, projects: [] })
  await soon()
  // An unhandled rejection would have failed this test.
  assert.equal(session.live, true)
})

test('only this account can read the keys', async (t) => {
  const dir = makeTmpDirSync('vf-remote-keys-')
  t.after(() => removeSync(dir))
  if (process.platform === 'win32') execFileSync('icacls', [dir, '/grant', '*S-1-5-32-545:(OI)(CI)(RX)'], { windowsHide: true })
  const store = createRemoteStore(dir)
  await store.identity()
  store.saveCode('a'.repeat(20))
  // Windows writes its built-in administrator, which CI runs as, as LA.
  const sid = process.platform === 'win32' && /S-1-[\d-]+/.exec(execFileSync(path.join(process.env.SystemRoot, 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true }))[0]
  const me = sid && /^S-1-5-21-.*-500$/.test(sid) ? 'LA' : sid
  for (const name of ['', 'identity.json', 'registration-code']) {
    const file = path.join(dir, 'remote', name)
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o077, 0)
    else {
      const list = execFileSync('icacls', [file, '/save', path.join(dir, 'acl.txt'), '/q'], { windowsHide: true }) && fs.readFileSync(path.join(dir, 'acl.txt'), 'utf16le')
      const who = [...list.matchAll(/;;;([^)]+)\)/g)].map((m) => m[1]).sort()
      assert.deepEqual(who, [me, 'SY'].sort(), `who can read ${name || 'the folder'}: ${list}`)
    }
  }
})

test('strangers cannot fill a room, and are counted by address', async (t) => {
  const { url } = await startRelay(t)
  const room = 'r'.repeat(24)
  const lines = []
  for (let i = 0; i < 51; i += 1) {
    lines.push(dial(url, `/ws/device/${room}/${'d'.repeat(24)}`))
    await lines[i].next()
  }
  assert.equal(await lines[0].closed, CLOSE.timeout, 'the one that waited longest makes room')
  assert.equal(lines[50].socket.readyState, 1)
  for (const l of lines) l.socket.terminate()

  const limited = await startRelay(t, { perMinute: 3 })
  // Counted by the clock's minute: do not start just before the next one.
  const left = 60_000 - (Date.now() % 60_000)
  if (left < 5000) await new Promise((resolve) => setTimeout(resolve, left + 100))
  const answers = []
  for (let i = 0; i < 5; i += 1) answers.push(await new Promise((resolve) => {
    const { socket } = dial(limited.url, `/ws/device/${room}/${'d'.repeat(24)}`)
    socket.on('open', () => { resolve(101); socket.terminate() })
    socket.on('unexpected-response', (_, res) => resolve(res.statusCode))
  }))
  assert.deepEqual(answers, [101, 101, 101, 429, 429])
})
