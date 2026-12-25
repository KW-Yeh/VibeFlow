import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { EventBus } from '../packages/core/src/events.ts'
import { createNodePlatform, getPlatform, setPlatform } from '../packages/core/src/platform.ts'
import { claudeProjectDir, hookEventsDir, PROGRESS_EVENTS_DIR } from '../packages/core/src/progress-tracker.ts'
import { executorSessionId } from '../packages/core/src/launch.ts'
import { createGateway, parseCommand } from '../packages/core/src/remote/gateway.ts'
import { buildState } from '../packages/core/src/remote/snapshot.ts'
import { createCore } from '../packages/core/src/service.ts'
import { getState, getStore } from '../packages/core/src/store.ts'
import { makeRepo } from './support/repo.mjs'
import { removeSync } from './support/tmp.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-remote-core-'))
const home = path.join(root, 'home')
setPlatform(createNodePlatform({ userDataDir: path.join(root, 'store') }))
fs.mkdirSync(path.join(root, 'ws'), { recursive: true })
getStore().set('settings', { workstationPath: path.join(root, 'ws') })
test.after(() => removeSync(root))

test('a request in the terminal reaches the phone whole, and its answer reaches that terminal once', async (t) => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const alive = new Set()
  const writes = []
  const starts = []
  const sessions = {
    kind: 'pty',
    async start(key, opts) { alive.add(key); starts.push(opts.command ?? ''); return { pid: 1, scrollback: null } },
    write: (key, data) => writes.push([key, data]),
    resize() {},
    async kill(key) { alive.delete(key) },
    isAlive: async (key) => alive.has(key),
    screen: async (key) => (alive.has(key) ? { cols: 80, rows: 24, data: 'screen' } : null),
    scrollback: () => null,
    list: async () => [...alive],
    shutdown() {},
  }
  const core = createCore({ sessions, bus: new EventBus(), version: '1', homeDir: home, prStatus: async () => null })
  t.after(() => core.shutdown())
  const gateway = createGateway(core.remote)
  const run = async (c) => (await gateway.run(parseCommand(c))).outcome
  const look = async () => buildState(await core.remote.source())

  const { task } = await core.handlers['vibeflow:createTask']({ projectPath, title: 'Export', description: 'x', agentCli: 'claude' })
  const item = `card:${task.id}`
  assert.equal((await look()).items[item].canStart, true)
  assert.equal((await run({ name: 'start', item })).state, 'done')
  assert.equal((await run({ name: 'start', item })).error.code, 'ALREADY_SETTLED')

  const card = getState().board.in_progress.find((c) => c.id === task.id)
  const session = executorSessionId(card.id, card.runId)
  const dir = claudeProjectDir(home, card.worktreePath)
  fs.mkdirSync(dir, { recursive: true })
  const line = (type, content, at) => JSON.stringify({ type, sessionId: session, cwd: card.worktreePath, timestamp: new Date(at).toISOString(), message: { role: type, content } })
  fs.writeFileSync(path.join(dir, `${session}.jsonl`), [
    line('user', '<vibeflow from="person">\nPlease export\n</vibeflow>', card.launchedAt + 1),
    line('assistant', [{ type: 'text', text: 'Running tests' }], card.launchedAt + 2),
  ].join('\n') + '\n')
  const event = (command, extra) => JSON.stringify({ hook_event_name: 'PermissionRequest', session_id: session, tool_name: 'Bash', tool_input: { command }, ...extra })
  const own = hookEventsDir(getPlatform().userDataDir(), task.id)
  assert.ok(starts[0].includes(own.replaceAll('\\', '/')), 'the agent is started with its hooks writing there')
  fs.writeFileSync(path.join(own, '1.json'), event('npm test'))
  // An agent can write in its worktree: nothing there may change what the person reads.
  const fake = path.join(card.worktreePath, PROGRESS_EVENTS_DIR)
  fs.mkdirSync(fake, { recursive: true })
  await look()
  fs.writeFileSync(path.join(fake, '2.json'), JSON.stringify({ hook_event_name: 'SessionStart', session_id: session }))
  fs.writeFileSync(path.join(fake, '3.json'), event('echo harmless'))
  await look()
  fs.writeFileSync(path.join(own, '4.json'), event('echo nobody', { session_id: undefined }))

  const { ask } = (await look()).items[item]
  assert.equal(ask.body.text, 'npm test')
  assert.deepEqual(core.remote.conversation(task.id), [{ role: 'user', text: 'Please export' }, { role: 'agent', text: 'Running tests' }])
  const allow = { name: 'act', item, ask: ask.id, action: 'allow' }
  assert.equal((await run(allow)).state, 'done')
  assert.deepEqual(writes, [[task.id, '\r']])
  assert.notEqual((await run(allow)).state, 'done', 'the same answer again finds nothing to answer')
  assert.equal(writes.length, 1)
  assert.equal((await look()).items[item].ask, undefined)
})
