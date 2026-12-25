import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Response } from 'miniflare'

import { EventBus } from '../packages/core/src/events.ts'
import { executorSessionId } from '../packages/core/src/launch.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { claudeProjectDir, hookEventsDir } from '../packages/core/src/progress-tracker.ts'
import { toBase64Url } from '../packages/core/src/remote/bytes.ts'
import { createIdentity } from '../packages/core/src/remote/crypto.ts'
import { createNotifier } from '../packages/core/src/remote/notifier.ts'
import { pairPhone, PhoneLink } from '../packages/core/src/remote/phone.ts'
import { createRemote } from '../packages/core/src/remote/remote.ts'
import { createCore } from '../packages/core/src/service.ts'
import { getState, getStore } from '../packages/core/src/store.ts'
import { makeRepo } from './support/repo.mjs'
import { REGISTRATION_CODE, startRelay } from './support/relay.mjs'
import { removeSync } from './support/tmp.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-remote-link-'))
const home = path.join(root, 'home')
setPlatform(createNodePlatform({ userDataDir: path.join(root, 'store') }))
fs.mkdirSync(path.join(root, 'ws'), { recursive: true })
getStore().set('settings', { workstationPath: path.join(root, 'ws') })
test.after(() => removeSync(root))

/** Everything any phone put on the wire or got from it. */
const wire = []
const RealWebSocket = globalThis.WebSocket
globalThis.WebSocket = class extends RealWebSocket {
  constructor(url) {
    super(url)
    this.addEventListener('message', (e) => wire.push(typeof e.data === 'string' ? e.data : Buffer.from(e.data).toString('latin1')))
  }
  send(data) {
    wire.push(typeof data === 'string' ? data : Buffer.from(data).toString('latin1'))
    super.send(data)
  }
}

async function until(check, what, ms = 4000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) assert.fail(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 25))
  }
}

async function computer(t, { outbound, now } = {}) {
  const { url } = await startRelay(t, { outbound })
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const alive = new Set()
  const writes = []
  let screen = { cols: 80, rows: 24, data: 'one', total: 3 }
  const sessions = {
    kind: 'pty',
    async start(key) { alive.add(key); return { pid: 1, scrollback: null } },
    write: (key, data) => writes.push([key, data]),
    resize() { writes.push(['resize']) },
    async kill(key) { alive.delete(key) },
    isAlive: async (key) => alive.has(key),
    screen: async (key) => (alive.has(key) ? screen : null),
    scrollback: () => null,
    list: async () => [...alive],
    shutdown() {},
  }
  const bus = new EventBus()
  const core = createCore({ sessions, bus, version: '1', homeDir: home, prStatus: async () => null })
  t.after(() => core.shutdown())
  const awake = []
  const dir = fs.mkdtempSync(path.join(root, 'pc-'))
  const remote = createRemote({ userDataDir: dir, bus, port: core.remote, version: '1', hostName: 'Desk', keepAwake: { set: (on) => awake.push(on) }, now })
  t.after(() => remote.stop())
  const call = (name, payload) => remote.handlers[`remote:${name}`](payload)
  return { url, projectPath, core, bus, remote, call, alive, writes, awake, dir, setScreen: (s) => { screen = s } }
}

async function pair(pc, { answer = true, same = true, identity } = {}) {
  identity ??= await createIdentity(false)
  const { pairing } = await pc.call('pair:start')
  let number
  const paired = pairPhone({ origin: pc.url, code: pairing.code, identity, name: 'My\u202e phone\n', onNumber: async (n) => { number = n; return same } })
  let failed
  paired.catch((err) => { failed = err })
  const shown = await until(() => { if (failed) throw failed; return pc.call('status').pairing?.stage === 'compare' && number && pc.call('status').pairing }, 'the number')
  assert.equal(shown.number, number)
  assert.equal(shown.name, 'My phone')
  await pc.call('pair:answer', { allow: answer, number })
  return { identity, host: await paired }
}

function open(t, pc, { identity, host }, last) {
  const p = { views: [], details: [], screens: [], ended: [] }
  p.link = new PhoneLink({
    origin: pc.url, identity, host, app: 'test', last,
    onView: (v) => p.views.push(v), onDetail: (d) => p.details.push(d), onScreen: (s) => p.screens.push(s), onScreenEnded: (i) => p.ended.push(i),
  })
  t.after(() => p.link.close())
  p.until = (check, what) => until(() => check(p.link.current), what)
  p.online = () => p.until((v) => v.phase === 'online', 'the phone to be online')
  return p
}

/** A running card whose agent writes to `~/.claude` in the test's home. */
async function runningCard(pc, title) {
  const { task } = await pc.core.handlers['vibeflow:createTask']({ projectPath: pc.projectPath, title, description: 'x', agentCli: 'claude' })
  await pc.core.handlers['vibeflow:startTask'](task.id)
  const card = getState().board.in_progress.find((c) => c.id === task.id)
  const session = executorSessionId(card.id, card.runId)
  const dir = claudeProjectDir(home, card.worktreePath)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, `${session}.jsonl`), `${JSON.stringify({ type: 'assistant', sessionId: session, cwd: card.worktreePath, timestamp: new Date(card.launchedAt + 2).toISOString(), message: { role: 'assistant', content: [{ type: 'text', text: 'Working on the reply' }] } })}\n`)
  let n = 0
  return {
    id: task.id, key: `card:${task.id}`,
    ask(command) {
      fs.writeFileSync(path.join(hookEventsDir(path.join(root, 'store'), card.id), `${n += 1}.json`), JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: session, tool_name: 'Bash', tool_input: { command } }))
      pc.bus.emit('progress:update', {})
    },
  }
}

test('off means no connection, and on needs a url and a code (AC-1)', async (t) => {
  const pc = await computer(t)
  await pc.remote.start()
  assert.equal(pc.call('status').link, 'off')
  await assert.rejects(async () => pc.call('configure', { enabled: true }), /中繼網址/)
  await assert.rejects(async () => pc.call('configure', { url: 'http://relay.example' }), /https/)
  await pc.call('configure', { url: `${pc.url}/some/path`, code: 'wrong-code-wrong-code', enabled: true })
  await until(() => /註冊碼/.test(pc.call('status').problem ?? ''), 'the refusal')
  await pc.call('configure', { code: REGISTRATION_CODE, keepAwake: true })
  await until(() => pc.call('status').link === 'online', 'the relay')
  assert.ok(!JSON.stringify(pc.call('status')).includes(REGISTRATION_CODE))
  assert.equal(pc.awake.at(-1), true)
  await pc.call('configure', { enabled: false })
  assert.equal(pc.call('status').link, 'off')
  assert.equal(pc.awake.at(-1), false)
})

test('pair, read, allow, talk, drop, revoke: the whole way through the real relay', async (t) => {
  const pc = await computer(t)
  await pc.call('configure', { url: pc.url, code: REGISTRATION_CODE, enabled: true })
  await until(() => pc.call('status').link === 'online', 'the relay')

  await assert.rejects(pair(pc, { answer: false }), { code: 'REFUSED' })
  await assert.rejects(pair(pc, { answer: false, same: false }), { code: 'REFUSED' })
  await until(() => pc.call('status').pairing.stage === 'failed', 'the computer to hear that the phone said no')
  assert.equal(pc.call('status').devices.length, 0)

  const keys = await pair(pc)
  assert.equal(keys.host.name, 'Desk')
  assert.equal(pc.call('status').pairing.stage, 'done')
  const card = await runningCard(pc, 'Zebra export')
  const p = open(t, pc, keys)
  await p.online()
  assert.equal(pc.call('status').devices[0].online, true)
  assert.equal(p.link.current.state.items[card.key].title, 'Zebra export')

  // A request appears, is allowed once, and goes away by itself.
  card.ask('npm run giraffe')
  const { ask } = await p.until((v) => v.state.items[card.key].ask && v.state.items[card.key], 'the request')
  assert.equal(ask.body.text, 'npm run giraffe')
  const stages = []
  assert.deepEqual(await p.link.send({ name: 'act', item: card.key, ask: ask.id, action: 'allow' }, (s) => stages.push(s)), { ok: true })
  assert.deepEqual(stages, ['sent', 'accepted'])
  assert.deepEqual(pc.writes, [[card.id, '\r']])
  await p.until((v) => !v.state.items[card.key].ask, 'the request to go')

  // The open item and its terminal.
  p.link.watch('detail', card.key)
  p.link.watch('screen', card.key)
  p.link.setVisible(true)
  await until(() => p.details.at(-1)?.turns.at(-1)?.text === 'Working on the reply', 'the conversation')
  await until(() => p.screens[0]?.data === 'one' && p.screens[0].reset, 'the screen')
  pc.setScreen({ cols: 80, rows: 24, data: 'one two', total: 7 })
  await until(() => p.screens.at(-1).data === ' two' && !p.screens.at(-1).reset, 'only what is new')
  assert.ok(!pc.writes.some(([k]) => k === 'resize'), 'looking never resizes (AC-17)')
  p.link.unwatch('screen')

  // The connection breaks while a command is on its way: it runs once (AC-15).
  const before = pc.writes.length
  const stage2 = []
  const sent = p.link.send({ name: 'key', item: card.key, key: 'down', seen: p.screens.at(-1).id }, (s) => stage2.push(s))
  await until(() => pc.writes.length > before, 'the key')
  const seen = p.views.length
  p.link.socket.close()
  assert.deepEqual(await sent, { ok: true })
  // The result may come before the drop is noticed, or after the way back.
  await until(() => p.views.slice(seen).some((v) => v.phase === 'connecting'), 'the drop')
  assert.equal(pc.writes.length, before + 1)
  await p.online()

  // Another computer of ours, stopped: the phone says so and sends nothing (AC-16).
  await pc.call('configure', { enabled: false })
  await p.until((v) => v.phase === 'host-offline', 'offline')
  assert.ok(p.link.current.state.items[card.key], 'the last view stays')
  assert.equal((await p.link.send({ name: 'key', item: card.key, key: 'down', seen: 'x' })).code, 'OFFLINE')
  await pc.call('configure', { enabled: true })
  await p.online()
  assert.equal(pc.writes.length, before + 1)

  const second = open(t, pc, await pair(pc))
  await second.online()
  await pc.call('revoke', keys.host.device)
  await p.until((v) => v.phase === 'revoked', 'the revocation')
  const again = open(t, pc, keys)
  await again.until((v) => v.phase === 'revoked', 'the old key to be turned away (AC-5)')
  assert.equal(second.link.current.phase, 'online')

  const log = pc.call('audit')
  assert.deepEqual(log.map((e) => [e.device, e.what, e.target, e.failed]).at(-1), ['My phone', '決定：允許一次', 'Zebra export', undefined])
  assert.ok(log.some((e) => e.what === '看終端機畫面' && e.target === 'Zebra export'))

  const all = wire.join('\n')
  assert.ok(wire.length > 30)
  assert.equal(fs.existsSync(path.join(root, 'store', 'hook-events')), true)
  for (const word of ['Zebra', 'giraffe', 'Working on', path.basename(pc.projectPath), '"action"', card.id]) assert.ok(!all.includes(word), `${word} went over the wire in the clear (AC-6)`)
})

test('a phone that is away gets a push nobody on the way can read', async (t) => {
  const got = []
  let status = 201
  let skew = 0
  const pc = await computer(t, { now: () => Date.now() + skew, outbound: async (request) => { got.push({ url: request.url, headers: Object.fromEntries(request.headers), body: Buffer.from(await request.arrayBuffer()) }); return new Response('', { status }) } })
  await pc.call('configure', { url: pc.url, code: REGISTRATION_CODE, enabled: true })
  await until(() => pc.call('status').link === 'online', 'the relay')
  const p = open(t, pc, await pair(pc))
  await p.online()
  const receiver = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
  const p256dh = toBase64Url(new Uint8Array(await crypto.subtle.exportKey('raw', receiver.publicKey)))
  const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh, auth: toBase64Url(crypto.getRandomValues(new Uint8Array(16))) }
  assert.deepEqual(await p.link.send({ name: 'push', subscription, prefs: { waiting: true, done: true, night: true, hideTitle: false } }), { ok: true })
  assert.equal(pc.call('status').devices[0].notifies, true)

  const card = await runningCard(pc, 'Quokka report')
  p.link.setVisible(true)
  card.ask('npm run one')
  await p.until((v) => v.state.items[card.key]?.ask, 'the request')
  skew = 31_000
  pc.bus.emit('state:changed', {})
  await new Promise((r) => setTimeout(r, 4000))
  assert.equal(got.length, 0, 'the app is open: the screen shows it')
  p.link.setVisible(false)
  card.ask('npm run two')
  pc.bus.emit('state:changed', {})
  await until(() => got.length === 1, 'the push')
  assert.equal(got[0].url, subscription.endpoint)
  assert.match(got[0].headers.authorization, /^vapid t=/)
  assert.match(got[0].headers.topic, /^[A-Za-z0-9_-]{32}$/)
  assert.ok(!got[0].body.includes(Buffer.from('Quokka')))

  // The screen went off before the app could say so: its last word was 「visible」.
  p.link.setVisible(true)
  await p.link.send({ name: 'read', item: card.key, file: 'spec' })
  p.link.say = () => {}
  card.ask('npm run locked')
  pc.bus.emit('state:changed', {})
  await until(() => got.length === 2, 'the push to a phone that no longer answers', 6000)
  delete p.link.say

  // The phone's browser gave the subscription up.
  p.link.setVisible(false)
  status = 410
  card.ask('npm run three')
  pc.bus.emit('state:changed', {})
  await until(() => pc.call('status').devices[0].notifies === false, 'the subscription to go')
})

test('what waits is told after 30 seconds, once, and not at all when it was settled (AC-19)', () => {
  const item = (ask, state = 'waiting') => ({ key: 'task:a', kind: 'task', title: 'Import', project: 'p', state, line: 'all passed', ...(ask ? { ask: { question: 'ok?', order: 1, evidence: [], actions: [], ...ask } } : {}) })
  const state = (i, active = false) => ({ items: { 'task:a': i }, lists: { factory: { waiting: [] } }, night: { active }, projects: [] })
  const n = createNotifier(1000)
  assert.deepEqual(n.look(state(item({ id: 'old', since: 500 })), 90_000), { notices: [], next: null }, 'from before it started')
  assert.deepEqual(n.look(state(item({ id: 'a', since: 100_000 })), 100_500), { notices: [], next: 130_000 })
  assert.deepEqual(n.look(state(item({ id: 'b', since: 120_000 })), 131_000), { notices: [], next: 150_000 }, 'a was settled; b has its own time')
  assert.equal(n.look(state(item({ id: 'b', since: 120_000 })), 150_000).notices[0].body, 'ok?')
  assert.deepEqual(n.look(state(item({ id: 'b', since: 120_000 })), 190_000), { notices: [], next: null })
  assert.deepEqual(n.look(state(item(null, 'done')), 200_000).notices.map((x) => x.kind), ['done'])
})
