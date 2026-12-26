import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { realpathSync } from 'node:fs'
import { createCore } from '../packages/core/src/service.ts'
import { EventBus } from '../packages/core/src/events.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { getState, getStore } from '../packages/core/src/store.ts'
import { makeNode } from '../packages/core/src/canvas.ts'
import { mutateCanvas, readCanvas } from '../packages/core/src/canvas-store.ts'
import { exists, git, makeRepo } from './support/repo.mjs'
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

async function setup(t, options = {}) {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const sessions = fakeSessions()
  const bus = new EventBus()
  const events = []
  bus.on((channel, payload) => events.push({ channel, payload }))
  const core = createCore({ sessions, bus, version: '9.9.9', prStatus: async () => null, ...options })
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

test('a task\'s whole change: its worktree while it has one, then the local branch, the PR\'s files, or a reason (AC-29, factory-first AC-22)', async (t) => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const ghCalls = []
  const core = createCore({
    sessions: fakeSessions(),
    bus: new EventBus(),
    version: '9.9.9',
    prStatus: async () => null,
    ghRunner: async (args) => {
      ghCalls.push(args)
      return [JSON.stringify({ filename: 'src/out.ts', status: 'added', additions: 1, deletions: 0, patch: '@@ -0,0 +1 @@\n+export {}' })].join('\n')
    },
  })
  t.after(() => core.shutdown())
  const baseSha = (await git(projectPath, 'rev-parse', 'HEAD')).trim()
  await git(projectPath, 'checkout', '-q', '-b', 'vf-done0001')
  await fs.mkdir(path.join(projectPath, 'src'), { recursive: true })
  await fs.writeFile(path.join(projectPath, 'src', 'out.ts'), 'export {}\n')
  await git(projectPath, 'add', '-A')
  await git(projectPath, '-c', 'user.email=a@b.c', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'out')
  await git(projectPath, 'checkout', '-q', 'main')

  const { getCanvasStore } = await import('../packages/core/src/canvas-store.ts')
  const done = { id: 'done0001', title: 'x', projectPath, projectName: 'p', after: [], status: 'done', createdAt: 1, doneAt: 2, runs: [], branch: 'vf-done0001', baseSha }
  getCanvasStore().set('tasks', [...getCanvasStore().get('tasks'), done, { ...done, id: 'live0001', status: 'running' }])

  const local = await core.handlers['canvas:task:rangeDiff']('done0001')
  assert.equal(local.source, 'git')
  assert.deepEqual(local.files.map((f) => [f.path, f.status, f.additions]), [['src/out.ts', 'A', 1]])
  const file = await core.handlers['canvas:task:rangeFile']('done0001', 'src/out.ts')
  assert.match(file.newValue, /^export \{\}/)
  assert.equal(ghCalls.length, 0)

  await git(projectPath, 'branch', '-q', '-D', 'vf-done0001')
  assert.deepEqual(await core.handlers['canvas:task:rangeDiff']('done0001'), { source: 'none', reason: 'branch 已刪除，也沒有 PR，看不到 diff。' })
  getCanvasStore().set('tasks', getCanvasStore().get('tasks').map((x) => (x.id === 'done0001' ? { ...x, pr: { number: 7, url: 'https://github.com/me/app/pull/7' } } : x)))
  const viaPr = await core.handlers['canvas:task:rangeDiff']('done0001')
  assert.equal(viaPr.source, 'github')
  assert.equal(viaPr.files[0].path, 'src/out.ts')
  assert.match(viaPr.files[0].patch, /\+export/)
  assert.deepEqual(ghCalls[0], ['api', 'repos/me/app/pulls/7/files?per_page=100', '--paginate', '--jq', '.[]'])
  assert.equal(await core.handlers['canvas:task:rangeFile']('done0001', 'src/out.ts'), null)

  // Still at work: what it committed, what it has not, and new files, all against where it started.
  const worktree = path.join(projectPath, '..', 'live')
  await git(projectPath, 'worktree', 'add', '-q', '-b', 'vf-live0001', worktree, baseSha)
  await fs.writeFile(path.join(worktree, 'done.ts'), 'a\n')
  await git(worktree, 'add', '-A')
  await git(worktree, '-c', 'user.email=a@b.c', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'one')
  await fs.writeFile(path.join(worktree, 'README.md'), 'changed\n')
  await fs.writeFile(path.join(worktree, 'new.ts'), 'b\n')
  getCanvasStore().set('tasks', getCanvasStore().get('tasks').map((x) => (x.id === 'live0001' ? { ...x, branch: 'vf-live0001', worktreePath: worktree } : x)))
  const live = await core.handlers['canvas:task:rangeDiff']('live0001')
  assert.equal(live.source, 'worktree')
  assert.deepEqual(live.files.map((f) => [f.path, f.status]).sort(), [['README.md', 'M'], ['done.ts', 'A'], ['new.ts', '?']])
  assert.equal((await core.handlers['canvas:task:rangeFile']('live0001', 'README.md')).newValue.trim(), 'changed')
  assert.equal(await core.handlers['canvas:task:rangeFile']('live0001', '../secret'), null)

  getCanvasStore().set('tasks', getCanvasStore().get('tasks').map((x) => (x.id === 'live0001' ? { ...x, branch: undefined, worktreePath: undefined } : x)))
  assert.deepEqual(await core.handlers['canvas:task:rangeDiff']('live0001'), { source: 'none', reason: '還沒開始，沒有變動。' })
  assert.throws(() => core.handlers['canvas:task:rangeDiff']('zz'), /unknown canvas task/)
})

test('files attached to new work are bounded, and kept with the plan (factory-first AC-4)', async (t) => {
  const { core, projectPath } = await setup(t)
  const submit = core.handlers['canvas:submit']
  const file = { name: 'shot.png', mime: 'image/png', dataBase64: Buffer.from('x').toString('base64') }
  assert.throws(() => submit({ text: 'a', projectPath, attachments: Array(11).fill(file) }), /at most 10/)
  assert.throws(() => submit({ text: 'a', projectPath, attachments: [{ ...file, dataBase64: 'A'.repeat(14_000_000) }] }), /超過 10 MB/)
  assert.throws(() => submit({ text: 'a', projectPath, attachments: [{ name: 'x' }] }), /dataBase64/)
  assert.throws(() => submit({ text: 'a', projectPath, kind: 'nope' }), /kind/)
  const { id } = await submit({ text: '照截圖改', projectPath, kind: 'bug', attachments: [file, { ...file, name: '../../evil.sh' }] })
  const plan = readCanvas().researches.find((r) => r.id === id)
  assert.equal(plan.kind, 'bug')
  assert.deepEqual(plan.attachments.map((n) => n.replace(/^[0-9a-f]+-/, '')), ['shot.png', 'evil.sh'])
  assert.deepEqual((await fs.readdir(path.join(storeDir, 'canvas', 'research', id, 'attachments'))).sort(), [...plan.attachments].sort())
})

test('a factory session that ends by itself is heard, and the person is told (factory-first AC-10, AC-16)', async (t) => {
  const { core, sessions, events, projectPath } = await setup(t)
  const { id } = await core.handlers['canvas:submit']({ text: '匯出月報', projectPath })
  const key = `canvas_r_${id}`
  const start = sessions.starts.find((s) => s.key === key)
  await sessions.kill(key)
  start.onExit()
  const waiting = () => readCanvas().researches.find((r) => r.id === id).waiting
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(waiting(), undefined, 'a computer shutting down ends the agent first: the host may be next')
  for (let i = 0; i < 100 && !waiting(); i += 1) await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(waiting().kind, 'session_lost')
  assert.deepEqual(events.filter((e) => e.channel === 'canvas:notify').map((e) => e.payload), [{ taskId: id, kind: 'waiting', title: '匯出月報', reason: '規劃的 agent 一啟動就結束了，可能沒有安裝、沒有登入，或設定有問題' }], 'it never showed a sign of life')
  await assert.rejects(core.handlers['canvas:research:decide']({ researchId: id, action: 'allow' }), /不適用/)
  await core.handlers['canvas:research:decide']({ researchId: id, action: 'go_on' })
  assert.equal(readCanvas().researches.find((r) => r.id === id).status, 'researching')
  assert.ok(await sessions.isAlive(key))
})

test('a conversation is found where Claude files it: under the folder a link leads to (factory-first AC-15)', async (t) => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-canvas-home-'))
  t.after(() => removeSync(home))
  const { core, sessions, projectPath } = await setup(t, { homeDir: home })
  const { id } = await core.handlers['canvas:submit']({ text: '匯出月報', projectPath })
  await sessions.kill(`canvas_r_${id}`)
  const dir = path.join(storeDir, 'canvas', 'research', id)
  const moved = path.join(home, `moved-${id}`)
  await fs.rename(dir, moved)
  await fs.symlink(moved, dir, 'junction')
  t.after(() => fs.rm(dir, { force: true }))
  const { sessionId } = readCanvas().researches.find((r) => r.id === id)
  const folder = realpathSync(dir).replace(/[^a-zA-Z0-9]/g, '-')
  await fs.mkdir(path.join(home, '.claude', 'projects', folder), { recursive: true })
  await fs.writeFile(path.join(home, '.claude', 'projects', folder, `${sessionId}.jsonl`), '')
  await core.handlers['canvas:research:continue']({ researchId: id })
  assert.ok(sessions.starts.at(-1).command.includes(`[ -f "$HOME/.claude/projects/${folder}/${sessionId}.jsonl" ]; then claude --resume ${sessionId}`))
})

test('a step\'s screenshots are listed and read from the task\'s own folder, and nothing outside it (factory-first AC-23)', async (t) => {
  const { core, sessions, projectPath } = await setup(t)
  mutateCanvas((s) => ({ ...s, tasks: [...s.tasks, { id: 'shot0001', title: 'x', projectPath, projectName: 'p', after: [], status: 'confirmed', createdAt: 1, runs: [] }] }))
  const { dir, files } = core.handlers['canvas:task:artifacts']('shot0001')
  assert.deepEqual(files, [])
  assert.equal(core.handlers['canvas:task:openArtifacts']('shot0001'), '還沒有產出')
  core.handlers['canvas:task:place']({ taskId: 'shot0001', templateId: 'builtin:feature' })
  for (let i = 0; i < 100 && !sessions.starts.some((s) => s.key === 'canvas_n_shot0001_1'); i += 1) await new Promise((resolve) => setTimeout(resolve, 50))
  assert.ok(sessions.starts.at(-1).command.includes(`VIBEFLOW_ARTIFACTS_DIR='${dir.replace(/\\/g, '/')}'`))
  await fs.writeFile(path.join(dir, 'AC-1.png'), 'png')
  await fs.writeFile(path.join(dir, '..', 'spec.md'), 'secret')
  assert.deepEqual(core.handlers['canvas:task:artifacts']('shot0001').files.map((f) => [f.name, f.kind]), [['AC-1.png', 'image']])
  assert.match(core.handlers['canvas:task:artifact']('shot0001', 'AC-1.png').dataUrl, /^data:image\/png/)
  assert.equal(core.handlers['canvas:task:artifact']('shot0001', '../spec.md'), null)
  assert.throws(() => core.handlers['canvas:task:artifacts']('zz'), /unknown canvas task/)
})

test('one text starts planning, or goes to PR 照護 when it links your own PR (factory-autopilot AC-1, AC-2)', async (t) => {
  const pr = { number: 5, url: 'https://github.com/o/r/pull/5', title: 'Fix', headRefName: 'fix-it', baseRefName: 'main', state: 'OPEN', author: { login: 'me' } }
  let author = 'me'
  const ghRunner = async (args) => (args[0] === 'api' ? JSON.stringify({ login: 'me' }) : JSON.stringify({ ...pr, author: { login: author } }))
  const { core, projectPath } = await setup(t, { ghRunner })
  await git(projectPath, 'remote', 'add', 'origin', 'https://github.com/o/r.git')
  await git(projectPath, 'branch', 'fix-it')
  const submit = core.handlers['canvas:submit']
  assert.throws(() => submit({ text: '  ', projectPath }), /text/)
  const planned = await submit({ text: '匯出月報\n只做 CSV', projectPath })
  const research = core.handlers['canvas:state']().researches.find((r) => r.id === planned.id)
  assert.equal(research.title, '匯出月報')
  assert.equal(research.background, '匯出月報\n只做 CSV')

  author = 'someone'
  await assert.rejects(submit({ text: pr.url, projectPath }), /不是你開的/)
  author = 'me'
  const watched = await submit({ text: pr.url, projectPath })
  assert.equal(core.handlers['canvas:state']().tasks.find((x) => x.id === watched.id).placement.templateId, 'builtin:pr')
})

test('the gate handler takes only known gates and keeps the version (factory-autopilot AC-5)', async (t) => {
  const { core } = await setup(t)
  const set = core.handlers['canvas:template:gate']
  const before = core.handlers['canvas:state']().templates.find((x) => x.id === 'builtin:bug')
  assert.equal(before.gate, undefined)
  assert.throws(() => set({ templateId: 'builtin:bug', gate: 'never' }), /gate/)
  const after = set({ templateId: 'builtin:bug', gate: 'small' })
  assert.equal(after.gate, 'small')
  assert.equal(after.version, before.version)
})

test('the factory\'s night and the board\'s 下班派工 never run together, and night settings are checked (factory-autopilot 夜班)', async (t) => {
  const { core, projectPath } = await setup(t)
  t.after(() => {
    getStore().set('release', { enabled: false })
    mutateCanvas((s) => ({ ...s, tasks: [], shift: { ...s.shift, endedAt: 1 } }))
  })
  const night = (name, ...args) => core.handlers[`canvas:night:${name}`](...args)
  assert.throws(() => night('start'), (e) => e.code === 'NOTHING_TONIGHT')
  const nodes = [makeNode('confirm', 'c'), makeNode('finish', 'f')]
  mutateCanvas((s) => ({
    ...s,
    tasks: [{ id: 'n1', title: 'N', projectPath, projectName: 'p', baseBranch: 'main', after: [], status: 'queued', createdAt: 1, runs: [], night: { at: 1 }, placement: { templateId: 'x', templateName: 'x', version: 1, nodes, index: 0, rounds: {}, locks: [], placedAt: 1, queued: 'night' } }],
  }))
  getStore().set('release', { enabled: true })
  assert.throws(() => night('start'), /下班派工/)
  getStore().set('release', { enabled: false })
  night('start')
  assert.ok(readCanvas().shift.startedAt)
  assert.throws(() => core.handlers['vibeflow:setRelease']({ enabled: true }), /工廠的夜班正在進行/)
  night('end')
  assert.ok(readCanvas().shift.endedAt)
  night('seen')
  assert.equal(readCanvas().shift.seen, true)

  night('settings', { start: '23:00', concurrency: 3 })
  assert.equal(readCanvas().settings.night.start, '23:00')
  assert.throws(() => night('settings', { end: '23:00' }), /不能相同/)
  assert.throws(() => night('settings', { start: '9' }), /HH:MM/)
  assert.throws(() => night('settings', { auto: 'yes' }), /boolean/)
  assert.throws(() => core.handlers['canvas:submit']({ text: 'x', projectPath, schedule: 'later' }), /schedule/)
})

test('the planning agent comes from the settings when none is given, and signals are bounded', async (t) => {
  const { core, projectPath } = await setup(t)
  t.after(() => mutateCanvas((s) => ({ ...s, settings: { ...s.settings, planning: undefined } })))
  const save = core.handlers['canvas:settings:save']
  save({ maxRunning: 3 })
  save({ planning: { agent: 'codex' } })
  assert.deepEqual([readCanvas().settings.maxRunning, readCanvas().settings.planning.agent], [3, 'codex'])
  assert.throws(() => save({ planning: { agent: 'nope' } }))
  assert.throws(() => save({ planning: {} }))
  await core.handlers['canvas:submit']({ text: '加上匯出', projectPath })
  assert.equal(readCanvas().researches.at(-1).agent, 'codex')
  const { id, nodes } = readCanvas().templates[0]
  assert.throws(() => core.handlers['canvas:template:save']({ templateId: id, nodes, signals: 'x'.repeat(501) }), /signals/)
})

test('a factory task\'s branch is named after its title, and two alike never share one', async (t) => {
  const { core, sessions, projectPath } = await setup(t, { titleTranslator: async () => 'export-orders' })
  const { getCanvasStore } = await import('../packages/core/src/canvas-store.ts')
  const add = (id, title, kind) => getCanvasStore().set('tasks', [...getCanvasStore().get('tasks'), { id, title, kind, projectPath, projectName: 'p', after: [], status: 'confirmed', createdAt: 1, runs: [] }])
  add('name0001', '匯出訂單', 'feature')
  add('name0002', '匯出訂單', 'feature')
  add('name0003', '訂單總額不對', 'bug')
  const ids = ['name0001', 'name0002', 'name0003']
  for (const taskId of ids) core.handlers['canvas:task:place']({ taskId, templateId: 'builtin:feature' })
  const branches = () => ids.map((id) => getCanvasStore().get('tasks').find((x) => x.id === id).branch)
  // Until its session starts, git still works in the folder, and Windows cannot remove it.
  const started = (id) => sessions.starts.some((x) => x.key.startsWith(`canvas_n_${id}_`))
  for (let i = 0; i < 400 && !ids.every(started); i++) await new Promise((r) => setTimeout(r, 50))
  assert.ok(ids.every(started), 'every task started')
  const [a, b, c] = branches()
  assert.equal([a, b].filter((x) => x === 'feature/export-orders').length, 1)
  assert.equal([a, b].filter((x) => /^feature\/export-orders-name000[12]$/.test(x)).length, 1)
  assert.equal(c, 'fix/export-orders')
})

test('a PR whose branch is still out in another worktree says whose, and leaves the work in there alone', async (t) => {
  const { core, projectPath } = await setup(t)
  const { getCanvasStore } = await import('../packages/core/src/canvas-store.ts')
  const find = (id) => getCanvasStore().get('tasks').find((x) => x.id === id)
  const add = (id, extra) => getCanvasStore().set('tasks', [...getCanvasStore().get('tasks'), { id, title: `任務 ${id}`, projectPath, projectName: 'p', after: [], status: 'confirmed', createdAt: 1, runs: [], ...extra }])
  const waits = async (id) => {
    for (let i = 0; i < 200 && !find(id).waiting; i++) await new Promise((r) => setTimeout(r, 25))
    return find(id).waiting.reason
  }
  // A finished task that kept its worktree, since it held something no branch has.
  const kept = path.join(workstation, 'kept')
  await git(projectPath, 'branch', 'fix-it')
  await git(projectPath, 'worktree', 'add', '-q', kept, 'fix-it')
  await fs.writeFile(path.join(kept, 'notes.md'), 'never committed')
  add('held0001', { status: 'done', branch: 'fix-it', worktreePath: kept })
  add('held0002', { adoptedBranch: 'fix-it', baseBranch: 'main' })
  core.handlers['canvas:task:place']({ taskId: 'held0002', templateId: 'builtin:pr' })
  assert.match(await waits('held0002'), /分支「fix-it」還在工廠任務「任務 held0001」的 worktree 裡/)
  assert.ok(await exists(path.join(kept, 'notes.md')))

  // Out in the project folder itself, where the person works.
  await git(projectPath, 'checkout', '-q', '-b', 'mine')
  add('held0003', { adoptedBranch: 'mine', baseBranch: 'main' })
  core.handlers['canvas:task:place']({ taskId: 'held0003', templateId: 'builtin:pr' })
  assert.match(await waits('held0003'), /分支「mine」正在 .*project 使用。先在那裡切到別的分支/)
  await git(projectPath, 'worktree', 'remove', '--force', kept)
})

test('cloud environments: kept in the settings, chosen by id, refused when not on the list', async (t) => {
  const { core, projectPath } = await setup(t)
  const h = core.handlers
  const env = { agent: 'claude', id: 'env_abcd1234', name: 'Node' }
  assert.deepEqual((await h['canvas:settings:save']({ cloudEnvironments: [env] })).cloudEnvironments, [env])
  for (const bad of ['x', [{ agent: 'claude', id: '--x' }], [env, env]]) assert.throws(() => h['canvas:settings:save']({ cloudEnvironments: bad }))
  t.after(() => mutateCanvas((s) => ({ ...s, settings: { ...s.settings, cloudEnvironments: undefined } })))
  const { id } = await h['canvas:submit']({ text: 'Add export', projectPath, cloud: { agent: 'claude', id: env.id, name: 'made up' } })
  assert.deepEqual(readCanvas().researches.find((r) => r.id === id).cloud, env)
  assert.throws(() => h['canvas:submit']({ text: 'x', projectPath, cloud: { agent: 'claude', id: 'env_other000' } }), /不在清單/)
  mutateCanvas((s) => ({ ...s, tasks: [...s.tasks, { id: 'cloudy', title: 'x', projectPath, projectName: 'p', after: [], status: 'confirmed', createdAt: 0, runs: [] }] }))
  assert.deepEqual(h['canvas:task:edit']({ taskId: 'cloudy', cloud: { agent: 'claude', id: env.id } }).cloud, env)
  assert.deepEqual(h['canvas:task:edit']({ taskId: 'cloudy', title: 'y' }).cloud, env, 'nothing said leaves it')
  assert.equal(h['canvas:task:edit']({ taskId: 'cloudy', cloud: null }).cloud, undefined)
})
