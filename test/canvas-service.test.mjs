import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { createCore } from '../packages/core/src/service.ts'
import { EventBus } from '../packages/core/src/events.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { getState, getStore } from '../packages/core/src/store.ts'
import { makeNode } from '../packages/core/src/canvas.ts'
import { git, makeRepo } from './support/repo.mjs'
import { removeSync } from './support/tmp.mjs'

function fakeSessions() {
  const alive = new Set()
  return {
    kind: 'pty',
    starts: [],
    writes: [],
    async start(key, opts) {
      this.starts.push({ key, ...opts })
      alive.add(key)
      return { pid: 1, scrollback: null }
    },
    write(key, data) { this.writes.push({ key, data }) },
    resize() {},
    async kill(key) { alive.delete(key) },
    async isAlive(key) { return alive.has(key) },
    scrollback: () => 'earlier output',
    async list() { return Array.from(alive) },
    shutdown() {},
  }
}

const storeDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-canvas-service-'))
const workstation = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-canvas-ws-'))
setPlatform(createNodePlatform({ userDataDir: storeDir }))
getStore().set('settings', { workstationPath: workstation })
test.after(() => removeSync(storeDir, workstation))

async function setup(t) {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const sessions = fakeSessions()
  const bus = new EventBus()
  const events = []
  bus.on((channel, payload) => events.push({ channel, payload }))
  const core = createCore({ sessions, bus, version: '9.9.9', prStatus: async () => null })
  t.after(() => core.shutdown())
  return { core, sessions, events, projectPath }
}

test('a new research runs read-only in its own folder: no card, no branch (AC-1)', async (t) => {
  const { core, sessions, events, projectPath } = await setup(t)
  const before = getState().board
  const research = await core.handlers['canvas:research:create']({ title: 'Add export', background: 'csv only', projectPath })
  assert.equal(research.status, 'researching')
  assert.deepEqual(getState().board, before)
  assert.equal(await git(projectPath, 'branch', '--list'), '* main')
  const start = sessions.starts.find((s) => s.key === `canvas_r_${research.id}`)
  assert.equal(start.cwd, path.join(storeDir, 'canvas', 'research', research.id))
  assert.match(start.command, new RegExp(`VIBEFLOW_CANVAS_KEY='canvas_r_${research.id}'`))
  const rulePath = projectPath.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d) => `/${d.toLowerCase()}`)
  assert.ok(start.command.includes(`Edit(/${rulePath}/**)`), 'the project is denied in the POSIX form Claude matches against')
  assert.ok(start.command.includes(`--add-dir '${projectPath.replace(/\\/g, '/')}'`), 'launch commands carry forward-slash paths')
  assert.ok(events.some((e) => e.channel === 'canvas:changed'))
  assert.equal(core.handlers['canvas:state']().researches.length, 1)

  // The agent's CLI reports the kind; the person typing reaches the session.
  const r = core.handlers['canvas:research:report']({ sessionKey: `canvas_r_${research.id}`, kind: 'bug' })
  assert.equal(r.kind, 'bug')
  core.handlers['pty:input']({ sessionKey: `canvas_r_${research.id}`, data: 'hi' })
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.ok(sessions.writes.some((w) => w.key === `canvas_r_${research.id}`))
  const attached = await core.handlers['canvas:attach']({ sessionKey: `canvas_r_${research.id}`, cols: 80, rows: 24 })
  assert.equal(attached.scrollback, 'earlier output')
})

test('canvas handlers refuse what they do not know', async (t) => {
  const { core, projectPath } = await setup(t)
  assert.throws(() => core.handlers['pty:input']({ sessionKey: 'canvas_n_nope_1', data: 'x' }), /unknown canvas session/)
  assert.throws(() => core.handlers['canvas:report']({ sessionKey: 'canvas_n_nope_1' }), /找不到工廠任務/)
  assert.throws(() => core.handlers['canvas:research:report']({ sessionKey: 'terminal_x' }), /不是工廠研究/)
  await assert.rejects(core.handlers['canvas:research:create']({ title: 'x', projectPath: 'relative/path' }), /absolute/)
  await assert.rejects(core.handlers['canvas:research:create']({ title: '', projectPath }), /title/)
  assert.throws(() => core.handlers['canvas:template:save']({ templateId: 'builtin:feature', nodes: [{ kind: 'nope' }] }), /unknown kind/)
  assert.throws(() => core.handlers['canvas:template:save']({ templateId: 'builtin:feature', nodes: [makeNode('implement', 'a')] }), /收工/)
  const problems = core.handlers['canvas:template:validate']([makeNode('implement', 'a'), makeNode('verify', 'b', 'claude', { write: 'code' }), makeNode('finish', 'c')])
  assert.deepEqual(problems.errors, [])
  assert.equal(problems.warnings.length, 1)
  assert.throws(() => core.handlers['canvas:settings:save']({ maxRunning: 0 }), /上限/)
  assert.deepEqual(core.handlers['canvas:settings:save']({ maxRunning: null }), { maxRunning: null })
  assert.throws(() => core.handlers['canvas:task:place']({ taskId: 'zz', templateId: 'builtin:feature' }), /找不到工廠任務/)
  assert.throws(() => core.handlers['canvas:task:prPanel']({ taskId: 'zz' }), /unknown canvas task/)
  await assert.rejects(core.handlers['canvas:task:markPrReady']('zz'), /unknown canvas task/)
  assert.throws(() => core.handlers['canvas:task:checkPr']('zz'), /找不到工廠任務/)
})

test('a canvas task without a branch or PR has no PR panel, and cannot be marked ready (AC-24)', async (t) => {
  const { core, projectPath } = await setup(t)
  const { getCanvasStore } = await import('../packages/core/src/canvas-store.ts')
  getCanvasStore().set('tasks', [...getCanvasStore().get('tasks'), { id: 'nopr0001', title: 'x', projectPath, projectName: 'p', after: [], status: 'confirmed', createdAt: 1, runs: [] }])
  assert.deepEqual(await core.handlers['canvas:task:prPanel']({ taskId: 'nopr0001', force: true }), { status: 'not-applicable' })
  await assert.rejects(core.handlers['canvas:task:markPrReady']('nopr0001'), /沒有 PR/)
  assert.equal(core.handlers['canvas:task:checkPr']('nopr0001'), false)
})
