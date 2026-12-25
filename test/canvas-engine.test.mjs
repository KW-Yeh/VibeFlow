import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { nightReport } from '../packages/core/src/canvas-night.ts'
import { createCanvasEngine, REMIND_MESSAGE } from '../packages/core/src/canvas-engine.ts'
import { currentNode, defaultCanvasState, makeNode, nodeSessionKey, parseCanvasKey } from '../packages/core/src/canvas.ts'
import { deleteBranch, provisionExistingBranch, provisionWorktree, removeWorktree, runGit } from '../packages/core/src/git.ts'
import { exists, git, makeRepo, writeFile } from './support/repo.mjs'

const tick = () => new Promise((r) => setTimeout(r, 0))

/** Every dependency of the engine, faked except git: the checks run on a real worktree. */
async function harness(t, { templates } = {}) {
  const { root, projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-canvas-'))
  t.after(() => fs.rmSync(store, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  let now = 1000
  let state = defaultCanvasState(0)
  if (templates) state.templates.push(...templates)
  const log = { starts: [], killed: [], delivered: [], keys: [], notes: [], tracked: [], scored: [], watching: [], scoreResult: true, pushProblem: null, preflights: [], preflightResult: { ok: true }, boardShift: false, awake: [] }
  const alive = new Set()
  const activity = new Map()
  const replies = new Map()
  const deps = {
    now: () => (now += 10),
    read: () => structuredClone(state),
    mutate: (fn) => (state = fn(structuredClone(state))),
    changed() {},
    notify: (kind, task) => log.notes.push({ kind, id: task.id, waiting: task.waiting?.kind }),
    researchDir: (id) => path.join(store, 'research', id),
    taskDir: (id) => path.join(store, 'tasks', id),
    readText: (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null),
    command: async (spec) => `agent ${JSON.stringify(spec)}`,
    canWrite: async () => true,
    async startSession(key, cwd, command) { log.starts.push({ key, cwd, command }); alive.add(key) },
    async killSession(key) { log.killed.push(key); alive.delete(key) },
    sessionAlive: async (key) => alive.has(key),
    async deliver(key, text) { log.delivered.push({ key, text }) },
    keys: (key, data) => log.keys.push({ key, data }),
    track: (target) => log.tracked.push(target),
    untrack() {},
    activity: (key) => activity.get(key) ?? null,
    transcripts: (key) => [`/transcripts/${key}.jsonl`],
    usage: () => undefined,
    lastReply: (key) => replies.get(key),
    provision: async (task) => {
      const workspacePath = path.join(root, 'ws')
      const made = task.adoptedBranch
        ? await provisionExistingBranch(task.projectPath, workspacePath, task.adoptedBranch, task.baseBranch ?? 'main')
        : await provisionWorktree(task.projectPath, workspacePath, task.id, task.baseBranch ?? null, null)
      return { branch: made.branch, worktreePath: made.worktreePath, workspacePath, baseBranch: made.baseBranch }
    },
    removeWorktree,
    deleteBranch,
    git: runGit,
    prStatus: async () => ({ number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN' }),
    lookUpPr: async (_p, number) => ({ number, url: `https://github.com/o/r/pull/${number}`, title: 'Fix it', branch: 'fix-it', base: 'main', repo: 'o/r', mine: true }),
    quotaChanged() {},
    pushProblem: async () => log.pushProblem,
    preflight: async (task, commands) => {
      log.preflights.push({ id: task.id, commands })
      return log.preflightResult
    },
    boardShift: () => log.boardShift,
    keepAwake: (on) => log.awake.push(on),
    watcher: {
      start: (key, target, onEvent) => log.watching.push({ key, target, onEvent }),
      stop() {},
      stopAll() {},
      isWatching: () => false,
    },
    watchStateFile: (id) => path.join(store, 'tasks', id, 'pr-watch.json'),
    scoreTaste: async (input, transcripts) => {
      log.scored.push({ input, transcripts })
      return log.scoreResult
    },
  }
  const engine = createCanvasEngine(deps)
  const task = (id) => state.tasks.find((x) => x.id === id)
  /** The agent ends its turn; the engine reacts as it would to the tracker. */
  async function turnEnds(key, extra = {}) {
    const a = { state: 'waiting', waitingFor: 'input', at: (now += 10), ...extra }
    activity.set(key, a)
    engine.onActivity(key, a)
    await settle()
  }
  async function settle() {
    for (let round = 0; round < 3; round += 1) {
      for (let i = 0; i < 10; i += 1) await tick()
      await engine.idle()
    }
  }
  function currentKey(id) {
    const run = task(id).runs.at(-1)
    return nodeSessionKey(id, run.seq)
  }
  /** A confirmed task, as if a research produced it. */
  function addTask(id, extra = {}) {
    state.tasks.push({ id, title: `task ${id}`, projectPath, projectName: 'project', after: [], status: 'confirmed', createdAt: 0, runs: [], ...extra })
    fs.mkdirSync(deps.taskDir(id), { recursive: true })
    fs.writeFileSync(path.join(deps.taskDir(id), 'spec.md'), '# spec\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1 works\n')
  }
  /** What the current step owes, every section answered. */
  function filled(key) {
    const parsed = parseCanvasKey(key)
    const node = parsed?.kind === 'node' ? currentNode(task(parsed.taskId)) : null
    return node?.deliverable?.sections.map((s) => `## ${s}\n無\n`).join('') || undefined
  }
  const reporting = { ...engine, report: (key, input) => engine.report(key, { report: filled(key), ...input }) }
  return { engine: reporting, bare: engine, deps, log, state: () => state, task, turnEnds, settle, currentKey, addTask, projectPath, root, alive, activity, replies, setNow: (at) => (now = at), setState: (s) => (state = s) }
}

const SMALL = { files: ['src/a.ts', 'test/a.test.ts'], contract: false, data: false, deps: false, reversible: true, checks: [], questions: [] }

function writeScope(h, researchId, scope = SMALL) {
  fs.writeFileSync(path.join(h.deps.researchDir(researchId), 'scope.json'), JSON.stringify(scope))
}

const FEATURE_SPEC = '# Export\n| 情境 | 預期 |\n|---|---|\n| a | b |\n## 範圍\n包含：csv\n不包含：xlsx\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1 csv\n'

/** A feature research that has written everything it owes, not reported yet. */
async function plannedFeature(h, { scope = SMALL, tasks = [{ key: 'a', title: 'export', criteria: ['AC-1'] }] } = {}) {
  const r = await h.engine.createResearch({ title: 'Add export', background: '', projectPath: h.projectPath, agent: 'claude' })
  h.engine.reportKind(r.id, 'feature', '要新增匯出')
  const dir = h.deps.researchDir(r.id)
  fs.writeFileSync(path.join(dir, 'spec.md'), FEATURE_SPEC)
  fs.writeFileSync(path.join(dir, 'plan.md'), '# plan')
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks }))
  if (scope) writeScope(h, r.id, scope)
  return { id: r.id, key: `canvas_r_${r.id}` }
}

function loop(id, nodes) {
  return { id, name: id, version: 1, nodes, updatedAt: 0 }
}

async function commitIn(worktree, file, content, message = 'work') {
  await writeFile(worktree, file, content)
  await git(worktree, 'add', '-A')
  await git(worktree, '-c', 'user.email=a@b.c', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', 'commit', '-m', message)
}

test('research: outputs are checked on report, confirmed into tasks, and the project stays untouched (AC-1, AC-2)', async (t) => {
  const h = await harness(t)
  const r = await h.engine.createResearch({ title: 'Add export', background: 'csv', projectPath: h.projectPath, agent: 'claude' })
  assert.equal(r.status, 'researching')
  const start = h.log.starts[0]
  assert.equal(start.key, `canvas_r_${r.id}`)
  assert.equal(start.cwd, h.deps.researchDir(r.id))
  assert.match(start.command, /"denyWrite":\[/)
  assert.equal(await git(h.projectPath, 'branch', '--list'), '* main')

  h.engine.reportKind(r.id, 'feature')
  let result = await h.engine.researchDone(r.id)
  assert.equal(result.ok, false)
  assert.ok(result.problems.includes('缺少 spec.md'))

  const dir = h.deps.researchDir(r.id)
  fs.writeFileSync(path.join(dir, 'spec.md'), '# Export\n| 情境 | 預期 |\n|---|---|\n| a | b |\n## 範圍\n包含：csv\n不包含：xlsx\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1 csv\n')
  fs.writeFileSync(path.join(dir, 'plan.md'), '# plan')
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: [{ key: 'a', title: 'backend', criteria: ['AC-1'] }, { key: 'b', title: 'ui', after: ['a'], criteria: ['AC-1'] }] }))
  assert.deepEqual((await h.engine.researchDone(r.id)).problems, ['缺少 scope.json（這次改動的範圍）'])
  writeScope(h, r.id)
  result = await h.engine.researchDone(r.id)
  assert.deepEqual(result, { ok: true, problems: [] })
  const research = h.state().researches[0]
  assert.equal(research.status, 'awaiting_confirm')
  assert.equal(research.proposals[0].loop, 'builtin:feature')

  const tasks = await h.engine.confirmResearch(r.id, research.proposals)
  assert.equal(tasks.length, 2)
  assert.deepEqual(h.state().tasks.map((x) => x.status), ['confirmed', 'confirmed'])
  assert.deepEqual(h.state().tasks[1].after, [tasks[0].id])
  assert.deepEqual(h.state().tasks[1].criteria, ['AC-1'])
  assert.ok(fs.readFileSync(path.join(h.deps.taskDir(tasks[0].id), 'spec.md'), 'utf8').includes('AC-1 csv'))
  assert.equal(h.state().researches[0].status, 'confirmed')
  assert.equal(await git(h.projectPath, 'branch', '--list'), '* main')
})

test('talking to a reported research reopens it, and the end of that turn checks it again (AC-31)', async (t) => {
  const h = await harness(t)
  const r = await h.engine.createResearch({ title: 'Add export', background: '', projectPath: h.projectPath, agent: 'claude' })
  h.engine.reportKind(r.id, 'feature')
  const key = `canvas_r_${r.id}`
  const dir = h.deps.researchDir(r.id)
  const research = () => h.state().researches[0]
  const tasks = (...titles) => fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: titles.map((title, i) => ({ key: `k${i}`, title, criteria: ['AC-1'] })) }))
  let at = 10_000
  const works = () => h.engine.onActivity(key, { state: 'working', at: (at += 5000) })
  const ends = async (extra = {}) => {
    h.engine.onActivity(key, { state: 'waiting', waitingFor: 'input', at: (at += 5000), ...extra })
    await h.settle()
  }

  await ends()
  assert.equal(research().status, 'researching')
  assert.equal(research().problems, undefined, 'a research that never reported is not checked on its own')

  fs.writeFileSync(path.join(dir, 'spec.md'), '# Export\n| 情境 | 預期 |\n|---|---|\n| a | b |\n## 範圍\n包含：csv\n不包含：xlsx\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1 csv\n')
  fs.writeFileSync(path.join(dir, 'plan.md'), '# plan')
  tasks('backend')
  writeScope(h, r.id)
  assert.equal((await h.engine.researchDone(r.id)).ok, true)
  await ends()

  for (const titles of [['backend', 'ui'], ['only one']]) {
    works()
    assert.equal(research().status, 'researching')
    tasks(...titles)
    await ends({ background: true })
    assert.equal(research().status, 'researching', 'background work is still going')
    await ends()
    assert.equal(research().status, 'awaiting_confirm')
    assert.deepEqual(research().proposals.map((p) => p.title), titles)
  }

  works()
  fs.rmSync(path.join(dir, 'plan.md'))
  await ends()
  assert.equal(research().status, 'researching')
  assert.deepEqual(research().problems, ['缺少 plan.md'])
  fs.writeFileSync(path.join(dir, 'plan.md'), '# plan')
  assert.deepEqual(await h.engine.recheckResearch(r.id), { ok: true, problems: [] })
  assert.equal(research().status, 'awaiting_confirm')
  works()
  assert.equal(research().status, 'researching', 'a question after 重新檢查 reopens it too')
  await ends()
  assert.equal(research().status, 'awaiting_confirm')

  await h.engine.continueResearch(r.id)
  assert.equal(research().status, 'researching')
  works()
  await ends()
  assert.equal(research().status, 'awaiting_confirm')
})

test('tasks split from one research start with their own scope and their siblings (AC-32)', async (t) => {
  const h = await harness(t, { templates: [loop('mini', [makeNode('implement', 'i'), makeNode('finish', 'f')])] })
  const r = await h.engine.createResearch({ title: 'x', background: '', projectPath: h.projectPath, agent: 'claude' })
  h.setState({ ...h.state(), researches: h.state().researches.map((q) => ({ ...q, status: 'awaiting_confirm' })) })
  const [a, b] = await h.engine.confirmResearch(r.id, [
    { key: 'a', title: 'JSON list', after: [], note: 'steps 1-2' },
    { key: 'b', title: 'XML sitemap', after: ['a'], note: ' steps 3-4 ' },
  ])
  assert.equal(b.note, 'steps 3-4')
  h.addTask('other', { researchId: 'another', title: 'UNRELATED' })
  h.engine.place(a.id, 'mini')
  await h.settle()
  const start = h.log.starts.find((s) => s.key === h.currentKey(a.id)).command
  assert.match(start, /這張只負責：\\nsteps 1-2\\n/)
  assert.match(start, /- 「XML sitemap」：steps 3-4/)
  assert.ok(!start.includes('UNRELATED'))
})

test('confirming closes a Claude research session; 追問 resumes it, and deleting keeps the tasks (AC-35, AC-36)', async (t) => {
  const h = await harness(t)
  const r = await h.engine.createResearch({ title: 'x', background: '', projectPath: h.projectPath, agent: 'claude' })
  const key = `canvas_r_${r.id}`
  h.setState({ ...h.state(), researches: h.state().researches.map((q) => ({ ...q, status: 'awaiting_confirm' })) })
  const [task] = await h.engine.confirmResearch(r.id, [{ key: 'a', title: 'a', after: [] }])
  assert.deepEqual(h.log.killed, [key])
  assert.equal(h.state().researches[0].sessionClosed, true)

  const reopened = await h.engine.continueResearch(r.id)
  assert.equal(reopened.status, 'confirmed')
  assert.equal(reopened.sessionClosed, undefined)
  assert.equal(h.log.starts.length, 2)
  assert.match(h.log.starts[1].command, /"resume":true/)
  assert.ok(h.alive.has(key))

  // The page hears of it before the folder goes, which can take a while on Windows.
  const heard = []
  h.deps.changed = () => heard.push({ left: h.state().researches.length, folder: fs.existsSync(h.deps.researchDir(r.id)) })
  await h.engine.deleteResearch(r.id)
  assert.deepEqual(heard, [{ left: 0, folder: true }])
  assert.ok(!h.alive.has(key))
  assert.ok(!fs.existsSync(h.deps.researchDir(r.id)))
  assert.equal(h.task(task.id).status, 'confirmed')
  assert.ok(fs.existsSync(h.deps.taskDir(task.id)))
})

test('a confirmed Codex research keeps its session, which cannot be resumed (AC-35)', async (t) => {
  const h = await harness(t)
  const r = await h.engine.createResearch({ title: 'x', background: '', projectPath: h.projectPath, agent: 'codex' })
  h.setState({ ...h.state(), researches: h.state().researches.map((q) => ({ ...q, status: 'awaiting_confirm' })) })
  await h.engine.confirmResearch(r.id, [{ key: 'a', title: 'a', after: [] }])
  await h.engine.resume()
  assert.deepEqual(h.log.killed, [])
  assert.equal(h.state().researches[0].sessionClosed, undefined)
})

test('a host start closes idle sessions of researches confirmed earlier, not a follow-up at work (AC-35)', async (t) => {
  const h = await harness(t)
  const make = () => h.engine.createResearch({ title: 'x', background: '', projectPath: h.projectPath, agent: 'claude' })
  const [idle, working, open] = [await make(), await make(), await make()]
  h.setState({ ...h.state(), researches: h.state().researches.map((q) => (q.id === open.id ? q : { ...q, status: 'confirmed' })) })
  h.activity.set(`canvas_r_${working.id}`, { state: 'working', at: 1 })
  await h.engine.resume()
  assert.deepEqual(h.log.killed, [`canvas_r_${idle.id}`])
})

test('重新檢查 recovers a research that was reopened before it was re-checked by itself', async (t) => {
  const h = await harness(t)
  const r = await h.engine.createResearch({ title: 'x', background: '', projectPath: h.projectPath, agent: 'claude' })
  h.engine.reportKind(r.id, 'investigation')
  assert.deepEqual((await h.engine.recheckResearch(r.id)).problems, ['缺少 conclusion.md'])
  fs.writeFileSync(path.join(h.deps.researchDir(r.id), 'conclusion.md'), '## 結論\nx\n## 證據\n`a.ts:1`\n## 排除了哪些可能\nx\n## 還不確定的部分\nx\n')
  assert.equal((await h.engine.recheckResearch(r.id)).ok, true)
  assert.equal(h.state().researches[0].status, 'concluded')
})

test('research that changes project files stops for the person with the files', async (t) => {
  const h = await harness(t)
  await writeFile(h.projectPath, 'dirty-before.txt', 'x')
  const r = await h.engine.createResearch({ title: 'x', background: '', projectPath: h.projectPath, agent: 'codex' })
  assert.match(h.log.starts[0].command, /"codexSandbox":"workspace-write"/)
  await writeFile(h.projectPath, 'src/new.ts', 'x')
  const result = await h.engine.researchDone(r.id)
  assert.deepEqual(result.files, ['src/new.ts'])
  assert.equal(h.state().researches[0].status, 'waiting')
})

test('a fail goes back with the report, then stops when rounds run out (AC-3, AC-7, AC-9, AC-13)', async (t) => {
  const nodes = [makeNode('implement', 'i'), makeNode('verify', 'v', 'claude', { sendBack: { to: 'i', max: 1 } }), makeNode('finish', 'f')]
  const h = await harness(t, { templates: [loop('mini', nodes)] })
  h.addTask('t1')
  h.engine.place('t1', 'mini')
  await h.settle()
  let task = h.task('t1')
  assert.equal(task.status, 'running')
  assert.ok(task.worktreePath && fs.existsSync(task.worktreePath))
  assert.equal(task.branch, 'vf-t1')
  assert.equal(h.log.starts.length, 1)
  assert.equal(h.log.starts[0].cwd, task.worktreePath)

  // 實作: commit, report, turn ends.
  await commitIn(task.worktreePath, 'src/a.ts', 'one')
  h.engine.report(h.currentKey('t1'), {})
  await h.turnEnds(h.currentKey('t1'))
  task = h.task('t1')
  assert.equal(task.placement.index, 1)
  assert.equal(task.runs[0].result, 'done')
  const verifyStart = h.log.starts.at(-1)
  assert.equal(verifyStart.key, nodeSessionKey('t1', 2))
  assert.match(verifyStart.command, /"disallowedTools":\["Edit","Write","NotebookEdit"\]/)

  // 驗收 fails once: back to 實作 with the report in its first message.
  assert.throws(() => h.engine.report(h.currentKey('t1'), {}), /verdict/)
  // A report that skips a criterion or contradicts its verdict is refused at once and nothing is recorded (AC-33).
  for (const bad of [{ verdict: 'fail' }, { verdict: 'fail', report: 'broken' }, { verdict: 'pass', report: 'AC-1: fail｜no header' }]) {
    assert.throws(() => h.engine.report(h.currentKey('t1'), bad), (e) => e.code === 'CRITERIA_REPORT' && /AC-1: pass 或 fail｜/.test(e.message))
  }
  assert.equal(h.task('t1').runs.at(-1).reportedAt, undefined)
  assert.equal(h.task('t1').runs.at(-1).hasReport, undefined)
  h.engine.report(h.currentKey('t1'), { verdict: 'fail', report: 'AC-1: fail｜csv header missing' })
  await h.turnEnds(h.currentKey('t1'))
  task = h.task('t1')
  assert.equal(task.placement.index, 0)
  assert.equal(task.placement.rounds.v, 1)
  assert.match(h.log.starts.at(-1).command, /要修正的項目：\\n- AC-1：csv header missing/)

  await commitIn(task.worktreePath, 'src/a.ts', 'two')
  h.engine.report(h.currentKey('t1'), {})
  await h.turnEnds(h.currentKey('t1'))
  assert.match(h.log.starts.at(-1).command, /## 上次沒過的條件\\nAC-1/)
  h.engine.report(h.currentKey('t1'), { verdict: 'fail', report: 'AC-1: fail｜still broken' })
  await h.turnEnds(h.currentKey('t1'))
  task = h.task('t1')
  assert.equal(task.status, 'waiting')
  assert.equal(task.waiting.kind, 'rounds_exhausted')
  assert.equal(task.waiting.report, 'AC-1: fail｜still broken')
  assert.deepEqual(h.log.notes.at(-1), { kind: 'waiting', id: 't1', waiting: 'rounds_exhausted' })

  // 再給一次 → back to 實作; then pass → 收工.
  await h.engine.decide('t1', 'more')
  await h.settle()
  await commitIn(h.task('t1').worktreePath, 'src/a.ts', 'three')
  h.engine.report(h.currentKey('t1'), {})
  await h.turnEnds(h.currentKey('t1'))
  h.engine.report(h.currentKey('t1'), { verdict: 'pass', report: 'AC-1: pass｜ok' })
  const worktree = h.task('t1').worktreePath
  await h.turnEnds(h.currentKey('t1'))
  task = h.task('t1')
  assert.equal(task.status, 'done')
  assert.equal(fs.existsSync(worktree), false)
  assert.ok((await git(h.projectPath, 'branch', '--list', 'vf-t1')).includes('vf-t1'))
  assert.equal(h.log.notes.at(-1).kind, 'done')
  // D21: every node's transcript and the task's diff go to taste scoring.
  assert.equal(h.log.scored.length, 1)
  assert.equal(h.log.scored[0].transcripts.length, 6)
  assert.match(h.log.scored[0].input.diff, /three/)
  assert.equal(task.tasteScoring, undefined, 'scoring was queued, the scorer reports its own progress')
})

test('a finished task keeps its taste scoring status: skipped with nothing to score, then the scorer\'s updates (AC-30)', async (t) => {
  const h = await harness(t, { templates: [loop('mini', [makeNode('implement', 'i'), makeNode('finish', 'f')])] })
  h.log.scoreResult = false
  h.addTask('t1')
  h.engine.place('t1', 'mini')
  await h.settle()
  await commitIn(h.task('t1').worktreePath, 'src/a.ts', 'one')
  h.engine.report(h.currentKey('t1'), {})
  await h.turnEnds(h.currentKey('t1'))
  assert.equal(h.task('t1').status, 'done')
  assert.equal(h.task('t1').tasteScoring, 'skipped')

  assert.equal(h.engine.setTasteScoring('t1', { tasteScoring: 'done', tasteCandidates: 2 }), true)
  assert.equal(h.task('t1').tasteScoring, 'done')
  assert.equal(h.task('t1').tasteCandidates, 2)
  assert.equal(h.engine.setTasteScoring('nope', { tasteScoring: 'done' }), false)
})

test('a read-only node that changes files stops with the files (AC-8)', async (t) => {
  const nodes = [makeNode('verify', 'v'), makeNode('finish', 'f')]
  const h = await harness(t, { templates: [loop('ro', nodes)] })
  h.addTask('t2')
  h.engine.place('t2', 'ro')
  await h.settle()
  await writeFile(h.task('t2').worktreePath, 'src/sneaky.ts', 'x')
  h.engine.report(h.currentKey('t2'), { verdict: 'pass', report: 'AC-1: pass｜fine' })
  await h.turnEnds(h.currentKey('t2'))
  const task = h.task('t2')
  assert.equal(task.waiting.kind, 'check_failed')
  assert.match(task.waiting.reason, /唯讀步驟改了檔案/)
  assert.deepEqual(task.waiting.files, ['src/sneaky.ts'])
})

test('the fix node changing the reproducing test is sent back with the files (AC-16)', async (t) => {
  const nodes = [
    makeNode('reproduce', 'r', 'claude', { checks: ['commit', 'clean'] }),
    makeNode('implement', 'x'),
    makeNode('verify', 'v', 'claude', { sendBack: { to: 'x', max: 3 } }),
    makeNode('finish', 'f'),
  ]
  const h = await harness(t, { templates: [loop('bug', nodes)] })
  h.addTask('t3')
  h.engine.place('t3', 'bug')
  await h.settle()
  const wt = h.task('t3').worktreePath
  await commitIn(wt, 'test/bug.test.mjs', 'assert fails')
  h.engine.report(h.currentKey('t3'), {})
  await h.turnEnds(h.currentKey('t3'))
  assert.equal(h.task('t3').placement.locks[0].files[0], 'test/bug.test.mjs')

  await commitIn(wt, 'test/bug.test.mjs', 'assert weakened')
  await commitIn(wt, 'src/fix.ts', 'fix')
  h.engine.report(h.currentKey('t3'), {})
  await h.turnEnds(h.currentKey('t3'))
  const task = h.task('t3')
  assert.equal(task.placement.index, 1)
  assert.equal(task.placement.rounds.v, 1)
  assert.equal(task.runs.at(-2).result, 'sent_back')
  assert.match(h.log.starts.at(-1).command, /test\/bug\.test\.mjs/)
  const handoff = task.placement.handoffSha
  assert.ok(handoff)
  assert.ok(h.log.starts.at(-1).command.includes(`git checkout ${handoff} -- `), 'the revert hint names the last hand-off, not the lock')

  // The retry starts from a HEAD that already holds the weakened test: not reverting still fails.
  await commitIn(wt, 'src/fix2.ts', 'fix again')
  h.engine.report(h.currentKey('t3'), {})
  await h.turnEnds(h.currentKey('t3'))
  assert.equal(h.task('t3').placement.rounds.v, 2)
  assert.equal(h.task('t3').runs.at(-2).result, 'sent_back')
})

test('a locked file accepted at an earlier hand-off does not fail later nodes (AC-25)', async (t) => {
  const nodes = [
    makeNode('reproduce', 'r', 'claude', { checks: ['commit'] }),
    makeNode('implement', 'x'),
    makeNode('implement', 'y', 'claude', { name: '再實作' }),
    makeNode('finish', 'f'),
  ]
  const h = await harness(t, { templates: [loop('lockflow', nodes)] })
  h.addTask('t9')
  h.engine.place('t9', 'lockflow')
  await h.settle()
  const wt = h.task('t9').worktreePath
  await commitIn(wt, 'test/sig.test.mjs', 'old signature')
  h.engine.report(h.currentKey('t9'), {})
  await h.turnEnds(h.currentKey('t9'))
  assert.equal(h.task('t9').placement.locks[0].files[0], 'test/sig.test.mjs')

  await commitIn(wt, 'test/sig.test.mjs', 'new signature')
  await commitIn(wt, 'src/sig.ts', 'new signature')
  h.engine.report(h.currentKey('t9'), {})
  await h.turnEnds(h.currentKey('t9'))
  assert.equal(h.task('t9').waiting.kind, 'check_failed')
  await h.engine.decide('t9', 'force')
  await h.settle()
  assert.equal(h.task('t9').placement.index, 2)

  await commitIn(wt, 'src/more.ts', 'more')
  h.engine.report(h.currentKey('t9'), {})
  await h.turnEnds(h.currentKey('t9'))
  assert.equal(h.task('t9').status, 'done', JSON.stringify(h.task('t9').waiting))
})

test('a turn that ends without a report, a permission prompt, and the person answering them', async (t) => {
  const nodes = [makeNode('implement', 'i'), makeNode('finish', 'f')]
  const h = await harness(t, { templates: [loop('one', nodes)] })
  h.addTask('t4')
  h.engine.place('t4', 'one')
  await h.settle()
  const key = h.currentKey('t4')
  await h.turnEnds(key)
  assert.equal(h.task('t4').waiting.kind, 'no_report')
  await h.engine.decide('t4', 'remind')
  assert.deepEqual(h.log.delivered.at(-1), { key, text: REMIND_MESSAGE })
  assert.equal(h.task('t4').status, 'running')

  const asks = (id, text) => {
    const a = { state: 'waiting', waitingFor: 'permission', at: 99999, ...(id ? { request: { id, tool: 'Bash', text } } : {}) }
    h.activity.set(key, a)
    h.engine.onActivity(key, a)
  }
  // A question, or a dialog nobody can name: Enter could pick anything.
  asks(null)
  assert.equal(h.task('t4').waiting.kind, 'permission')
  const typed = h.log.keys.length
  await assert.rejects(h.engine.decide('t4', 'allow'), { code: 'UNKNOWN_PROMPT' })

  asks('one', 'rm -rf build')
  assert.equal(h.task('t4').waiting.command, 'Bash: rm -rf build')
  asks('two', 'rm -rf dist')
  assert.equal(h.task('t4').waiting.request.id, 'two', 'the next dialog replaces the one before')
  await assert.rejects(h.engine.decide('t4', 'allow', { requestId: 'one' }), { code: 'STALE_PROMPT' })
  h.activity.set(key, { state: 'waiting', waitingFor: 'permission', at: 99999, request: { id: 'three', tool: 'Bash', text: 'x' } })
  await assert.rejects(h.engine.decide('t4', 'allow', { requestId: 'two' }), { code: 'STALE_PROMPT' }, 'the terminal moved on before the board heard')
  assert.equal(h.log.keys.length, typed, 'a refused answer types nothing')

  asks('two', 'rm -rf dist')
  await h.engine.decide('t4', 'allow', { requestId: 'two' })
  assert.deepEqual(h.log.keys.at(-1), { key, data: '\r' })
  await assert.rejects(h.engine.decide('t4', 'allow'), /沒有在等你/)
})

test('a background shell left running holds a node without a report, never one that reported (AC-37)', async (t) => {
  const h = await harness(t, { templates: [loop('bg', [makeNode('implement', 'w', 'claude', { checks: [] }), makeNode('review', 'r', 'codex')])] })
  h.addTask('t1')
  h.engine.place('t1', 'bg')
  await h.settle()
  const key = h.currentKey('t1')

  await h.turnEnds(key, { background: 1 })
  assert.equal(h.task('t1').status, 'running', 'the agent is still waiting for its own shell')
  assert.equal(h.task('t1').placement.index, 0)

  h.engine.report(key, {})
  await h.turnEnds(key, { background: 1 })
  assert.equal(h.task('t1').runs[0].result, 'done')
  assert.equal(h.task('t1').placement.index, 1)
  assert.notEqual(h.currentKey('t1'), key)
  assert.ok(h.log.killed.includes(key))
})

test('a turn that ends on a question waits with the agent\'s message, and the reply goes into the same session (AC-22)', async (t) => {
  const nodes = [makeNode('implement', 'i'), makeNode('finish', 'f')]
  const h = await harness(t, { templates: [loop('one', nodes)] })
  h.addTask('tq')
  h.engine.place('tq', 'one')
  await h.settle()
  const key = h.currentKey('tq')
  h.replies.set(key, '草稿：Thanks, fixed in abc123.\n\n要送出這則回覆嗎？')
  await h.turnEnds(key)
  const w = h.task('tq').waiting
  assert.equal(w.kind, 'question')
  assert.equal(w.message, '草稿：Thanks, fixed in abc123.\n\n要送出這則回覆嗎？')
  assert.deepEqual(h.log.notes.at(-1), { kind: 'waiting', id: 'tq', waiting: 'question' })
  assert.equal(h.log.killed.includes(key), false)

  await assert.rejects(h.engine.decide('tq', 'reply', { note: '  ' }), /不能是空的/)
  assert.equal(h.task('tq').waiting.kind, 'question')
  await assert.rejects(h.engine.decide('tq', 'pass'), /不適用/)

  await h.engine.decide('tq', 'reply', { note: ' 送出，但把 abc123 換成完整連結 ' })
  assert.deepEqual(h.log.delivered.at(-1), { key, text: '<vibeflow from="person">\n送出，但把 abc123 換成完整連結\n</vibeflow>' })
  assert.equal(h.task('tq').status, 'running')
  assert.equal(h.task('tq').waiting, undefined)
  assert.equal(h.task('tq').runs.at(-1).endedAt, undefined)

  await commitIn(h.task('tq').worktreePath, 'src/a.ts', 'a')
  h.engine.report(key, {})
  await h.turnEnds(key)
  assert.equal(h.task('tq').status, 'done', JSON.stringify(h.task('tq').waiting))
})

test('a question clears itself when the agent is answered in the terminal, and a reply needs a live session', async (t) => {
  const nodes = [makeNode('implement', 'i'), makeNode('finish', 'f')]
  const h = await harness(t, { templates: [loop('one', nodes)] })
  h.addTask('tr')
  h.engine.place('tr', 'one')
  await h.settle()
  const key = h.currentKey('tr')
  h.replies.set(key, '要用哪個 API？')
  await h.turnEnds(key)
  assert.equal(h.task('tr').waiting.kind, 'question')
  h.engine.onActivity(key, { state: 'working', at: h.task('tr').waiting.at + 5 })
  assert.equal(h.task('tr').status, 'running')
  assert.equal(h.task('tr').waiting, undefined)

  await h.turnEnds(key)
  assert.equal(h.task('tr').waiting.kind, 'question')
  h.alive.delete(key)
  await assert.rejects(h.engine.decide('tr', 'reply', { note: 'v2' }), /session 已經結束/)
  assert.equal(h.task('tr').waiting.kind, 'question')
})

test('a watch_pr event tells the agent to stop with its draft instead of reporting (AC-23)', async (t) => {
  const h = await harness(t)
  await git(h.projectPath, 'branch', 'fix-it')
  const task = await h.engine.adoptPr(h.projectPath, 7)
  h.engine.place(task.id, 'builtin:pr')
  await h.settle()
  await h.settle()
  const watch = h.log.watching.at(-1)
  watch.onEvent({ event: 'comments', pr: 7, count: 1 })
  await h.settle()
  const start = h.log.starts.at(-1)
  assert.match(start.command, /回覆草稿完整寫在最後的回覆裡停下，不要回報完成/)
  const key = h.currentKey(task.id)
  h.replies.set(key, '擬好的回覆：已改成 useMemo。要送出嗎？')
  await h.turnEnds(key)
  assert.equal(h.task(task.id).waiting.kind, 'question')
  assert.equal(h.task(task.id).runs.at(-1).endedAt, undefined)
})

test('refreshing the PR makes a watch between rounds check now, never while a node runs (AC-24)', async (t) => {
  const h = await harness(t)
  await git(h.projectPath, 'branch', 'fix-it')
  const task = await h.engine.adoptPr(h.projectPath, 7)
  assert.throws(() => h.engine.checkPrNow('nope'), /找不到工廠任務/)
  assert.equal(h.engine.checkPrNow(task.id), false, 'not placed yet')
  h.engine.place(task.id, 'builtin:pr')
  await h.settle()
  await h.settle()
  assert.equal(h.log.watching.length, 1)

  assert.equal(h.engine.checkPrNow(task.id), true)
  await h.settle()
  assert.equal(h.log.watching.length, 2, 'the watcher restarts, which polls at once')

  h.log.watching.at(-1).onEvent({ event: 'comments', pr: 7, count: 1 })
  await h.settle()
  assert.ok(h.task(task.id).runs.at(-1) && !h.task(task.id).runs.at(-1).endedAt)
  assert.equal(h.engine.checkPrNow(task.id), false, 'a node session is handling the PR')
  await h.settle()
  assert.equal(h.log.watching.length, 2)
})

test('drag back only while the branch holds no work (AC-5)', async (t) => {
  const nodes = [makeNode('implement', 'i'), makeNode('finish', 'f')]
  const h = await harness(t, { templates: [loop('one', nodes)] })
  h.addTask('t5')
  h.engine.place('t5', 'one')
  await h.settle()
  const wt = h.task('t5').worktreePath
  await h.engine.unplace('t5')
  assert.equal(h.task('t5').status, 'confirmed')
  assert.equal(fs.existsSync(wt), false)
  assert.equal(await git(h.projectPath, 'branch', '--list', 'vf-t5'), '')

  h.engine.place('t5', 'one')
  await h.settle()
  await commitIn(h.task('t5').worktreePath, 'a.txt', 'x')
  await assert.rejects(h.engine.unplace('t5'), /1 個 commit/)
  assert.equal(h.task('t5').status, 'running')
})

test('dependencies and the running limit hold tasks at the start node (AC-4, AC-19)', async (t) => {
  const nodes = [makeNode('implement', 'i'), makeNode('finish', 'f')]
  const h = await harness(t, { templates: [loop('one', nodes)] })
  h.engine.setMaxRunning(1)
  h.addTask('a')
  h.addTask('b')
  h.addTask('c', { after: ['a'] })
  h.engine.place('a', 'one')
  h.engine.place('b', 'one')
  h.engine.place('c', 'one')
  await h.settle()
  assert.equal(h.task('a').status, 'running')
  assert.equal(h.task('b').placement.queued, 'slot')
  assert.equal(h.task('c').placement.queued, 'deps')

  await commitIn(h.task('a').worktreePath, 'a.txt', 'x')
  h.engine.report(h.currentKey('a'), {})
  await h.turnEnds(h.currentKey('a'))
  assert.equal(h.task('a').status, 'done')
  assert.equal(h.task('b').status, 'running')
  assert.equal(h.task('c').placement.queued, 'slot')

  h.engine.setMaxRunning(null)
  await h.settle()
  assert.equal(h.task('c').status, 'running')
})

test('a dependency stopped while a task waits on it stops that task for the person', async (t) => {
  const nodes = [makeNode('implement', 'i'), makeNode('finish', 'f')]
  const h = await harness(t, { templates: [loop('one', nodes)] })
  h.addTask('a')
  h.addTask('c', { after: ['a'] })
  h.engine.place('a', 'one')
  h.engine.place('c', 'one')
  await h.settle()
  await h.engine.stopLoop('a')
  await h.settle()
  assert.equal(h.task('c').waiting.kind, 'deps_stopped')
  await h.engine.decide('c', 'start')
  await h.settle()
  assert.equal(h.task('c').status, 'running')
})

test('templates: saving bumps the version, running tasks keep theirs, built-ins restore (AC-6, AC-17)', async (t) => {
  const h = await harness(t)
  h.addTask('t6')
  h.engine.place('t6', 'builtin:feature')
  await h.settle()
  const feature = h.state().templates.find((x) => x.id === 'builtin:feature')
  const nodes = [...feature.nodes]
  nodes.splice(1, 0, makeNode('blank', 'extra', 'codex', { model: 'gpt-5.5', effort: 'high' }))
  const saved = h.engine.saveTemplate('builtin:feature', { nodes })
  assert.equal(saved.version, 2)
  assert.equal(saved.modified, true)
  assert.equal(h.task('t6').placement.version, 1)
  assert.equal(h.task('t6').placement.nodes.length, 7)
  assert.throws(() => h.engine.deleteTemplate('builtin:feature'), /不能刪除/)
  const restored = h.engine.restoreTemplate('builtin:feature')
  assert.equal(restored.version, 3)
  assert.equal(restored.nodes.length, 7)
  assert.equal(restored.modified, false)
  const custom = h.engine.createTemplate('mine')
  assert.deepEqual(custom.nodes.map((n) => n.kind), ['implement', 'finish'])
  assert.throws(() => h.engine.saveTemplate(custom.id, { nodes: [makeNode('implement', 'q')] }), /收工/)
})

test('taking over a PR makes a confirmed task on its branch, and the PR loop watches it (AC-18)', async (t) => {
  const h = await harness(t)
  await git(h.projectPath, 'checkout', '-b', 'fix-it')
  await git(h.projectPath, 'checkout', 'main')
  const task = await h.engine.adoptPr(h.projectPath, 42)
  assert.equal(task.status, 'confirmed')
  assert.equal(task.adoptedBranch, 'fix-it')
  assert.equal(task.suggestedLoop, 'builtin:pr')
  h.engine.place(task.id, 'builtin:pr')
  await h.settle()
  await h.settle()
  assert.equal(h.task(task.id).branch, 'fix-it')
  assert.equal(h.log.watching.length, 1)
  assert.equal(h.log.watching[0].target.pr, 42)
  h.log.watching[0].onEvent({ event: 'merged' })
  await h.settle()
  assert.equal(h.task(task.id).status, 'done')
  assert.ok(await exists(h.projectPath, '.git'))
})

/** A task at the PR loop's watch node, whose watcher just reported a review comment. */
async function watching(t, agent = 'claude') {
  const h = await harness(t, { templates: [loop('watch', [makeNode('watch_pr', 'w', agent, { checks: [] }), makeNode('finish', 'f')])] })
  await git(h.projectPath, 'branch', 'fix-it')
  const { id } = await h.engine.adoptPr(h.projectPath, 7)
  h.engine.place(id, 'watch')
  await h.settle()
  await h.settle()
  const event = async (e) => {
    h.log.watching.at(-1).onEvent({ pr: 7, ...e })
    await h.settle()
  }
  const handled = async () => {
    const key = h.currentKey(id)
    h.engine.report(key, {})
    await h.turnEnds(key)
  }
  await event({ event: 'comments', count: 1 })
  return { h, id, key: h.currentKey(id), event, handled, run: () => h.task(id).runs.at(-1) }
}

test('every PR event goes to the same session, which ends when the PR merges (AC-38)', async (t) => {
  const { h, id, key, event, handled, run } = await watching(t)
  await handled()
  assert.equal(h.task(id).status, 'running')
  assert.ok(run().idleAt)
  assert.deepEqual(h.log.killed, [])
  assert.equal(h.log.watching.length, 2, 'the watcher waits for the next event')

  // The person talks to the agent meanwhile: that turn hands nothing off.
  h.replies.set(key, '這裡用 useMemo 是因為…')
  await h.turnEnds(key)
  assert.equal(h.task(id).waiting, undefined)
  assert.equal(h.engine.checkPrNow(id), true)
  await h.settle()

  await event({ event: 'checks' })
  assert.equal(h.log.starts.length, 1)
  assert.equal(h.log.delivered.at(-1).key, key)
  assert.match(h.log.delivered.at(-1).text, /CI 沒過[\s\S]*canvas node done/)
  assert.equal(h.task(id).runs.length, 1)
  assert.equal(run().prEvents, 2)
  assert.equal(run().reportedAt, undefined, 'the earlier report does not answer for this event')
  assert.equal(h.engine.checkPrNow(id), false)
  await h.turnEnds(key)
  assert.equal(h.task(id).waiting.kind, 'question')
  h.engine.onActivity(key, { state: 'working', at: h.task(id).waiting.at + 5 })
  await handled()
  assert.ok(run().idleAt)

  await event({ event: 'merged' })
  assert.deepEqual(h.log.killed, [key])
  assert.equal(h.task(id).status, 'done')
  assert.deepEqual(h.task(id).runs.map((r) => r.nodeId), ['w', 'f'])
})

test('a PR event after the session ended resumes the Claude conversation; Codex starts a new one (AC-38)', async (t) => {
  const claude = await watching(t)
  await claude.handled()
  claude.h.alive.clear()
  const before = claude.h.log.watching.length
  await claude.h.engine.resume()
  await claude.h.settle()
  assert.equal(claude.h.task(claude.id).status, 'running', 'an idle watch session that ended is not lost')
  assert.equal(claude.h.log.watching.length, before + 1)
  await claude.event({ event: 'base' })
  const start = claude.h.log.starts.at(-1)
  const spec = JSON.parse(start.command.slice('agent '.length))
  assert.equal(start.key, claude.key)
  assert.equal(spec.resume, true)
  assert.equal(spec.sessionId, claude.run().sessionId)
  assert.match(spec.resumePrompt, /衝突/)
  assert.equal(claude.h.task(claude.id).runs.length, 1)

  const codex = await watching(t, 'codex')
  await codex.handled()
  codex.h.alive.clear()
  await codex.event({ event: 'base' })
  assert.notEqual(codex.h.currentKey(codex.id), codex.key)
  assert.equal(codex.h.task(codex.id).runs.length, 2)
  assert.match(codex.h.log.starts.at(-1).command, /衝突/)
})

test('a PR event that did not reach the session is kept for the retry (AC-38)', async (t) => {
  const { h, id, key, event, handled, run } = await watching(t)
  await handled()
  const deliver = h.deps.deliver
  h.deps.deliver = async () => { throw new Error('the input box still holds unsent text') }
  await event({ event: 'checks' })
  assert.equal(h.task(id).waiting.kind, 'pr_watch_failed')
  h.deps.deliver = deliver
  await h.engine.decide(id, 'retry')
  assert.equal(h.task(id).status, 'running')
  assert.match(h.log.delivered.at(-1).text, /CI 沒過/)
  assert.equal(run().prEvents, 2)

  // The session dies mid-event: retry goes on with the conversation, 重跑 starts a new one; both keep the event.
  h.alive.clear()
  await h.engine.resume()
  assert.equal(h.task(id).waiting.kind, 'session_lost')
  await h.engine.decide(id, 'retry')
  assert.equal(h.log.starts.at(-1).key, key)
  assert.match(h.log.starts.at(-1).command, /"resume":true/)
  await h.engine.rerun(id)
  assert.notEqual(h.currentKey(id), key)
  assert.match(h.log.starts.at(-1).command, /CI 沒過/)

  // The watcher itself failing keeps the idle session.
  await handled()
  await event({ event: 'error', message: 'gh signed out' })
  const killed = h.log.killed.length
  await h.engine.decide(id, 'retry')
  await h.settle()
  assert.equal(h.log.killed.length, killed)
  assert.equal(h.task(id).status, 'running')
})

test('a described job stops at the plan, then runs by itself once confirmed (factory-autopilot AC-1, AC-3)', async (t) => {
  const h = await harness(t)
  const text = `${'很長的第一行'.repeat(20)}\n其他說明`
  const { id: submitted } = await h.engine.submit({ text, projectPath: h.projectPath, agent: 'claude' })
  const made = h.state().researches.find((r) => r.id === submitted)
  assert.equal(made.title.length, 80)
  assert.equal(made.background, text)

  const { id, key } = await plannedFeature(h)
  assert.equal((await h.engine.researchDone(id)).ok, true)
  await h.turnEnds(key)
  const research = h.state().researches.find((r) => r.id === id)
  assert.equal(research.status, 'awaiting_confirm', 'the default gate asks')
  assert.equal(h.state().tasks.length, 0)

  const [task] = await h.engine.confirmResearch(id, research.proposals, { start: true })
  await h.settle()
  assert.equal(h.task(task.id).status, 'running')
  assert.equal(h.task(task.id).placement.templateId, 'builtin:feature')
  assert.equal(h.task(task.id).kindReason, '要新增匯出')
  assert.equal(h.task(task.id).approval.by, 'user')
  assert.equal(h.task(task.id).approval.size, 'small')
})

test('each kind of work goes to its own loop (factory-autopilot AC-3)', async (t) => {
  const h = await harness(t)
  const confirm = async (kind) => {
    const { id } = await plannedFeature(h)
    h.engine.reportKind(id, kind, `理由 ${kind}`)
    h.setState({ ...h.state(), researches: h.state().researches.map((r) => (r.id === id ? { ...r, status: 'researching' } : r)) })
    const dir = h.deps.researchDir(id)
    fs.writeFileSync(path.join(dir, 'spec.md'), `${FEATURE_SPEC}## 重現步驟\n1\n## 實際\nx\n## 預期\ny\n## 根因\nsrc/a.ts:1\n## 動機\nx\n## 不變的行為\n所有既有行為不變\n## 測試覆蓋\nsrc/a.ts 有 test/a.test.ts\n`)
    fs.writeFileSync(path.join(dir, 'plan.md'), '# plan\n## 呼叫端\n- src/b.ts\n')
    const result = await h.engine.researchDone(id)
    assert.deepEqual(result.problems, [], kind)
    const [task] = await h.engine.confirmResearch(id, h.state().researches.find((r) => r.id === id).proposals)
    return h.task(task.id)
  }
  for (const kind of ['feature', 'bug', 'refactor']) {
    const task = await confirm(kind)
    assert.equal(task.suggestedLoop, `builtin:${kind}`)
    assert.equal(task.kindReason, `理由 ${kind}`)
  }
  const r = await h.engine.createResearch({ title: 'why', background: '', projectPath: h.projectPath, agent: 'claude' })
  h.engine.reportKind(r.id, 'investigation', '只要答案')
  fs.writeFileSync(path.join(h.deps.researchDir(r.id), 'conclusion.md'), '## 結論\nx\n## 證據\n`a.ts:1`\n## 排除了哪些可能\nx\n## 還不確定的部分\nx\n')
  assert.equal((await h.engine.researchDone(r.id)).ok, true)
  assert.equal(h.state().researches.find((q) => q.id === r.id).status, 'concluded')
})

test('a gate that lets a plan through waits for the reporting turn to end (factory-autopilot AC-5)', async (t) => {
  const h = await harness(t)
  h.engine.setGate('builtin:feature', 'small')
  const { id, key } = await plannedFeature(h)
  await h.engine.researchDone(id)
  assert.equal(h.state().tasks.length, 0, 'the agent is still inside its own command')
  await h.turnEnds(key)
  const [task] = h.state().tasks
  assert.equal(task.approval.by, 'auto')
  assert.match(task.approval.reason, /範圍是「小」/)
  assert.equal(task.status, 'running')
  assert.equal(h.state().researches[0].status, 'confirmed')
  assert.ok(h.log.killed.includes(key))

  const asks = await plannedFeature(h, { scope: { ...SMALL, questions: [{ question: '欄位？', suggestion: '全部' }] } })
  await h.engine.researchDone(asks.id)
  await h.turnEnds(asks.key)
  assert.equal(h.state().researches.find((r) => r.id === asks.id).status, 'awaiting_confirm', 'an open question is never small')

  h.engine.setGate('builtin:feature', 'auto')
  const auto = await plannedFeature(h, { scope: { files: [], checks: [], questions: [{ question: '欄位？', suggestion: '全部' }] } })
  await h.engine.researchDone(auto.id)
  await h.turnEnds(auto.key)
  const last = h.state().tasks.at(-1)
  assert.equal(last.approval.reason, '關卡設定為「全自動」')
  assert.match(h.log.starts.at(-1).command, /假設（使用者還沒看過）/)
  assert.match(h.log.starts.at(-1).command, /欄位？ → 全部/)
  assert.throws(() => h.engine.setGate('builtin:pr', 'auto'), /不需要關卡/)
})

test('talking to the agent before its turn ends takes the automatic pass back', async (t) => {
  const h = await harness(t)
  h.engine.setGate('builtin:feature', 'auto')
  const { id, key } = await plannedFeature(h)
  await h.engine.researchDone(id)
  await h.engine.continueResearch(id, '改一下')
  await h.settle()
  assert.equal(h.state().researches[0].autoPass, undefined)
  assert.equal(h.state().tasks.length, 0)
  assert.ok(h.alive.has(key))
})

test('several tasks placed together keep their order (factory-autopilot AC-1)', async (t) => {
  const h = await harness(t)
  const { id } = await plannedFeature(h, { tasks: [{ key: 'ui', title: 'ui', after: ['api'], criteria: ['AC-1'] }, { key: 'api', title: 'api', criteria: ['AC-1'] }] })
  await h.engine.researchDone(id)
  const [ui, api] = await h.engine.confirmResearch(id, h.state().researches[0].proposals, { start: true })
  await h.settle()
  assert.equal(h.task(api.id).status, 'running')
  assert.equal(h.task(ui.id).status, 'queued')
  assert.equal(h.task(ui.id).placement.queued, 'deps')
})

test('a link to your own PR skips planning; anyone else\'s is refused (factory-autopilot AC-2)', async (t) => {
  const h = await harness(t)
  await git(h.projectPath, 'branch', 'fix-it')
  const submit = (text) => h.engine.submit({ text, projectPath: h.projectPath, agent: 'claude' })
  const { id } = await submit('幫我顧 https://github.com/o/r/pull/42')
  await h.settle()
  assert.equal(h.state().researches.length, 0)
  assert.equal(h.log.starts.length, 0)
  assert.equal(h.task(id).placement.templateId, 'builtin:pr')
  assert.equal(h.log.watching[0].target.pr, 42)
  await assert.rejects(submit('https://github.com/o/r/pull/42'), /已經有處理 PR #42/)
  await assert.rejects(submit('https://github.com/other/repo/pull/1'), /不是選擇的專案/)
  const lookUp = h.deps.lookUpPr
  h.deps.lookUpPr = async (...args) => ({ ...(await lookUp(...args)), mine: false })
  await assert.rejects(submit('https://github.com/o/r/pull/43'), /不是你開的/)
  assert.equal(h.state().tasks.length, 1)
})

test('a small plan that touched two code files stops before the PR; accepting goes on (factory-autopilot AC-6)', async (t) => {
  const nodes = [makeNode('implement', 'i'), makeNode('open_pr', 'p'), makeNode('finish', 'f')]
  const h = await harness(t, { templates: [loop('one', nodes)] })
  h.addTask('s', { scope: SMALL, approval: { by: 'auto', size: 'small', at: 0 } })
  h.engine.place('s', 'one')
  await h.settle()
  await commitIn(h.task('s').worktreePath, 'src/a.ts', 'x')
  await commitIn(h.task('s').worktreePath, 'src/b.ts', 'x')
  h.engine.report(h.currentKey('s'), {})
  await h.turnEnds(h.currentKey('s'))
  assert.equal(h.task('s').waiting.kind, 'scope_exceeded')
  assert.deepEqual(h.task('s').waiting.files, ['src/a.ts', 'src/b.ts'])
  assert.equal(h.log.starts.length, 1, 'no PR session yet')
  await h.engine.decide('s', 'pass')
  await h.settle()
  assert.equal(h.task('s').status, 'running')
  assert.equal(h.log.starts.length, 2)
})

test('the same criterion failing twice in a row stops before a third round (factory-autopilot AC-7)', async (t) => {
  const nodes = [makeNode('implement', 'i'), makeNode('verify', 'v', 'claude', { sendBack: { to: 'i', max: 5 } }), makeNode('finish', 'f')]
  const h = await harness(t, { templates: [loop('one', nodes)] })
  h.addTask('r', { criteria: ['AC-1'] })
  h.engine.place('r', 'one')
  await h.settle()
  const implement = async (n) => {
    await commitIn(h.task('r').worktreePath, 'a.txt', String(n))
    h.engine.report(h.currentKey('r'), {})
    await h.turnEnds(h.currentKey('r'))
  }
  const fail = async () => {
    h.engine.report(h.currentKey('r'), { verdict: 'fail', report: 'AC-1: fail｜還是空的' })
    await h.turnEnds(h.currentKey('r'))
  }
  await implement(1)
  await fail()
  assert.equal(h.task('r').status, 'running', 'one failure goes back by itself')
  await implement(2)
  await fail()
  assert.equal(h.task('r').waiting.kind, 'repeated_failure')
  assert.match(h.task('r').waiting.reason, /AC-1/)
  await h.engine.decide('r', 'more', { note: '看 log' })
  await h.settle()
  assert.equal(h.task('r').status, 'running')
  assert.equal(h.task('r').placement.nodes[h.task('r').placement.index].id, 'i')
})

test('a usage limit frees the slot, holds back the same CLI and carries on in the same session (factory-autopilot AC-28)', async (t) => {
  const nodes = (agent) => [makeNode('implement', 'i', agent), makeNode('finish', 'f')]
  const h = await harness(t, { templates: [loop('one', nodes('claude')), loop('two', nodes('codex'))] })
  h.engine.setMaxRunning(1)
  h.addTask('a')
  h.addTask('b')
  h.addTask('c')
  h.engine.place('a', 'one')
  h.engine.place('b', 'one')
  h.engine.place('c', 'two')
  await h.settle()
  const key = h.currentKey('a')
  await h.turnEnds(key, { waitingFor: 'quota', resetsAt: 9_000_000 })
  assert.equal(h.task('a').status, 'running')
  assert.equal(h.task('a').quotaWait.resetsAt, 9_000_000)
  assert.equal(h.task('b').placement.queued, 'quota')
  assert.equal(h.task('c').status, 'running', 'another CLI takes the slot')
  assert.deepEqual(h.engine.quotaWaits().map((w) => w.taskId), [key])

  assert.equal(await h.engine.resumeQuota(key), 'done')
  await h.settle()
  assert.equal(h.task('a').quotaWait, undefined)
  assert.deepEqual(h.log.delivered.map((d) => d.key), [key])
  h.engine.onActivity(key, h.activity.get(key))
  assert.equal(h.task('a').quotaWait, undefined, 'the old reading is not a new limit')

  h.engine.onActivity(key, { state: 'waiting', waitingFor: 'quota', at: 50_000 })
  h.alive.delete(key)
  const starts = h.log.starts.length
  await h.engine.resumeQuota(key)
  assert.equal(h.log.starts.length, starts + 1)
  assert.equal(h.log.starts.at(-1).key, key)
  assert.match(h.log.starts.at(-1).command, /"resume":true/)
})

test('a task waiting for the person or the PR leaves its slot to the next one', async (t) => {
  const h = await harness(t, { templates: [loop('ask', [makeNode('confirm', 'c'), makeNode('finish', 'f')]), loop('one', [makeNode('implement', 'i'), makeNode('finish', 'f')])] })
  h.engine.setMaxRunning(1)
  h.addTask('a')
  h.addTask('b')
  h.engine.place('a', 'ask')
  h.engine.place('b', 'one')
  await h.settle()
  assert.equal(h.task('a').waiting.kind, 'confirm')
  assert.equal(h.task('b').status, 'running')
})

const FLOW = () => [makeNode('implement', 'i'), makeNode('verify', 'v', 'claude', { sendBack: { to: 'i', max: 3 } }), makeNode('open_pr', 'p'), makeNode('finish', 'f')]

/** A task whose verify step is at work, on one commit. */
async function verifying(t, extra = {}, gate) {
  const h = await harness(t, { templates: [{ ...loop('one', FLOW()), ...(gate ? { gate } : {}) }] })
  h.addTask('a', extra)
  h.engine.place('a', 'one')
  await h.settle()
  await commitIn(h.task('a').worktreePath, 'src/a.ts', '1')
  h.engine.report(h.currentKey('a'), {})
  await h.turnEnds(h.currentKey('a'))
  assert.equal(h.task('a').placement.index, 1)
  h.activity.set(h.currentKey('a'), { state: 'working', at: h.deps.now() })
  return h
}

/** The assessing agent writes its draft and reports. */
async function assessed(h, id, effect, { spec, scope = SMALL, plan = {}, kind } = {}) {
  const a = h.task(id).adjustment
  const key = `canvas_a_${id}_${a.n}`
  const dir = path.join(h.deps.taskDir(id), 'adjust', String(a.n))
  if (spec) fs.writeFileSync(path.join(dir, 'spec.md'), spec)
  if (scope) fs.writeFileSync(path.join(dir, 'scope.json'), JSON.stringify(scope))
  fs.writeFileSync(path.join(dir, 'adjust.json'), JSON.stringify({ changes: ['AC-2 新增'], keeps: ['src/a.ts'], affects: [], ...plan }))
  const result = h.engine.adjustDone(key, { effect, kind, reason: '理由' })
  if (result.ok) await h.turnEnds(key)
  return result
}

const SPEC_V2 = '# spec\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1 works\n- AC-2 also\n'
const specOf = (h, id) => fs.readFileSync(path.join(h.deps.taskDir(id), 'spec.md'), 'utf8')

test('a hint that leaves the spec alone goes into the same session (factory-autopilot AC-14)', async (t) => {
  const h = await verifying(t)
  const node = h.currentKey('a')
  const runs = h.task('a').runs.length
  await h.engine.adjust('a', '先看 log')
  assert.equal(h.task('a').adjustment.status, 'assessing')
  assert.deepEqual(h.log.keys.at(-1), { key: node, data: '\x1b' })
  assert.throws(() => h.engine.report(node, { verdict: 'pass', report: 'AC-1: pass｜ok' }), /正在調整/)
  await h.turnEnds(node)
  assert.equal(h.task('a').status, 'running', 'the paused turn ending hands nothing off')

  assert.deepEqual(await assessed(h, 'a', 'none'), { ok: true, problems: [] })
  assert.equal(h.task('a').adjustment, undefined)
  assert.equal(h.task('a').runs.length, runs)
  assert.equal(h.log.delivered.at(-1).key, node)
  assert.match(h.log.delivered.at(-1).text, /先看 log/)
  assert.equal((await h.engine.versions('a')).versions.length, 1)
  assert.equal(h.task('a').adjustments[0].effect, 'none')
  assert.ok(h.log.killed.includes('canvas_a_a_1'))

  h.engine.onActivity(node, h.activity.get(node))
  await h.settle()
  assert.equal(h.task('a').status, 'running', 'the turn that was interrupted is not an answer')
  h.engine.report(node, { verdict: 'pass', report: 'AC-1: pass｜ok' })
  await h.turnEnds(node)
  assert.equal(h.task('a').placement.index, 2)
})

test('a new version goes back to coding, and older reviews stop counting (factory-autopilot AC-15, AC-17)', async (t) => {
  const h = await verifying(t, { criteria: ['AC-1'], pr: { number: 7, url: 'u' } })
  h.engine.report(h.currentKey('a'), { verdict: 'fail', report: 'AC-1: fail｜舊的證據' })
  await h.turnEnds(h.currentKey('a'))
  const head = await git(h.task('a').worktreePath, 'rev-parse', 'HEAD')
  assert.equal(h.task('a').placement.rounds.v, 1)
  await h.engine.adjust('a', '也要支援 AC-2')
  await assessed(h, 'a', 'spec', { spec: SPEC_V2 })
  assert.equal(h.task('a').waiting.kind, 'adjust')
  assert.match(h.task('a').waiting.reason, /AC-2 新增/)
  assert.ok(!specOf(h, 'a').includes('AC-2'), 'nothing changes before the person says so')
  assert.ok((await h.engine.versions('a')).draft.spec.includes('AC-2'))

  await h.engine.decide('a', 'adjust_apply')
  await h.settle()
  const task = h.task('a')
  assert.equal(task.placement.index, 0)
  assert.deepEqual(task.placement.rounds, {})
  assert.deepEqual(task.criteria, ['AC-1', 'AC-2'])
  assert.equal(task.pr.number, 7)
  assert.equal(task.runs.at(-1).specVersion, 2)
  assert.equal(await git(task.worktreePath, 'rev-parse', 'HEAD'), head)
  assert.match(h.log.starts.at(-1).command, /規格 v2/)
  assert.match(h.log.starts.at(-1).command, /AC-2 also/)
  assert.deepEqual((await h.engine.versions('a')).versions.map((v) => v.spec.includes('AC-2')), [false, true])

  await commitIn(task.worktreePath, 'src/b.ts', '2')
  h.engine.report(h.currentKey('a'), {})
  await h.turnEnds(h.currentKey('a'))
  assert.equal(h.task('a').placement.index, 1)
  assert.match(h.log.starts.at(-1).command, /規格 v2/)
  assert.doesNotMatch(h.log.starts.at(-1).command, /舊的證據|上次沒過的條件/)
})

test('dropping a change puts the spec and the step back (factory-autopilot AC-16)', async (t) => {
  const h = await verifying(t)
  const before = specOf(h, 'a')
  const node = h.currentKey('a')
  await h.engine.adjust('a', '改掉 AC-1')
  await assessed(h, 'a', 'spec', { spec: SPEC_V2 })
  await assert.rejects(h.engine.decide('a', 'stop'), /ADJUST|不適用|放棄/)
  await h.engine.decide('a', 'adjust_drop')
  await h.settle()
  assert.equal(specOf(h, 'a'), before)
  assert.equal(h.task('a').status, 'running')
  assert.equal(h.currentKey('a'), node)
  assert.equal(h.log.delivered.at(-1).key, node)
  assert.match(h.log.delivered.at(-1).text, /取消了調整/)
  assert.ok(!fs.existsSync(path.join(h.deps.taskDir('a'), 'adjust', '1')))
})

test('text sent during an assessment joins it (factory-autopilot AC-18)', async (t) => {
  const h = await verifying(t)
  await h.engine.adjust('a', '第一段')
  h.activity.set('canvas_a_a_1', { state: 'working', at: h.deps.now() })
  await h.engine.adjust('a', '第二段')
  assert.equal(h.task('a').adjustment.n, 1)
  assert.deepEqual(h.task('a').adjustment.texts.map((x) => x.text), ['第一段', '第二段'])
  assert.match(h.log.starts.at(-1).command, /第一段/)
  assert.match(h.log.starts.at(-1).command, /第二段/)
  await assessed(h, 'a', 'spec', { spec: SPEC_V2 })
  await h.engine.adjust('a', '第三段')
  assert.equal(h.task('a').status, 'running')
  assert.match(h.log.delivered.at(-1).text, /第三段/)
  await assessed(h, 'a', 'spec', { spec: SPEC_V2 })
  assert.equal((await h.engine.versions('a')).versions.length, 1)
  assert.equal(h.task('a').waiting.kind, 'adjust')
})

test('the gate decides a new version too, unless other tasks are reached (factory-autopilot AC-19)', async (t) => {
  const h = await verifying(t, {}, 'auto')
  await h.engine.adjust('a', '加 AC-2')
  await assessed(h, 'a', 'spec', { spec: SPEC_V2 })
  assert.equal(h.task('a').status, 'running')
  assert.equal(h.task('a').adjustments[0].by, 'auto')
  assert.ok(specOf(h, 'a').includes('AC-2'))
  await h.engine.adjust('a', '再改')
  await assessed(h, 'a', 'spec', { spec: `${SPEC_V2}- AC-3 x\n`, plan: { affects: ['task b'] } })
  assert.equal(h.task('a').waiting.kind, 'adjust')
})

test('a separate piece opens its own plan and leaves the task going', async (t) => {
  const h = await verifying(t)
  await h.engine.adjust('a', '順便做報表')
  await assessed(h, 'a', 'separate', { plan: { separate: '新增報表' } })
  await h.engine.decide('a', 'adjust_separate')
  await h.settle()
  assert.equal(h.state().researches[0].title, '新增報表')
  assert.ok(fs.existsSync(path.join(h.deps.researchDir(h.state().researches[0].id), 'base', 'spec.md')))
  assert.equal(h.task('a').status, 'running')
  assert.equal(h.task('a').adjustments[0].madeId, h.state().researches[0].id)
})

test('another flow needs an untouched branch (factory-autopilot AC-10)', async (t) => {
  const bug = '# x\n## 重現\n1\n實際 a 預期 b\n## 根因\n`a.ts:1` 觸發\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1 重現案例改為通過\n'
  const h = await harness(t)
  h.addTask('q', { kind: 'feature', suggestedLoop: 'builtin:feature' })
  h.engine.place('q', 'builtin:feature')
  await h.settle()
  await h.engine.changeFlow('q', 'bug')
  assert.match(h.log.starts.at(-1).command, /重現步驟/)
  fs.writeFileSync(path.join(h.deps.taskDir('q'), 'adjust', '1', 'plan.md'), 'plan')
  assert.deepEqual(await assessed(h, 'q', 'flow', { spec: bug, kind: 'bug' }), { ok: true, problems: [] })
  await h.engine.decide('q', 'adjust_apply')
  await h.settle()
  assert.equal(h.task('q').placement.templateId, 'builtin:bug')
  assert.equal(h.task('q').placement.index, 0)
  assert.equal(h.task('q').kind, 'bug')
  await commitIn(h.task('q').worktreePath, 'a.ts', '1')
  await assert.rejects(h.engine.changeFlow('q', 'feature'), /已經有 1 個 commit/)
})

test('an assessment that stops short keeps the text and can be tried again', async (t) => {
  const h = await verifying(t)
  await h.engine.adjust('a', '改一下')
  h.replies.set('canvas_a_a_1', '哪一個？')
  await h.turnEnds('canvas_a_a_1')
  assert.equal(h.task('a').waiting.kind, 'adjust')
  assert.equal(h.task('a').waiting.message, '哪一個？')
  await h.engine.decide('a', 'adjust_retry')
  assert.equal(h.task('a').adjustment.status, 'assessing')
  assert.equal(h.task('a').adjustment.texts[0].text, '改一下')
  h.alive.delete('canvas_a_a_1')
  await h.engine.resume()
  assert.match(h.task('a').waiting.reason, /重新啟動/)
})

test('a queued task keeps its place and starts on the new version', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW())] })
  h.engine.setMaxRunning(1)
  h.addTask('a')
  h.addTask('b')
  h.engine.place('a', 'one')
  h.engine.place('b', 'one')
  await h.settle()
  await h.engine.adjust('b', '加 AC-2')
  await assessed(h, 'b', 'spec', { spec: SPEC_V2 })
  await h.engine.decide('b', 'adjust_apply')
  assert.equal(h.task('b').status, 'queued')
  await h.engine.stopLoop('a')
  await h.settle()
  assert.equal(h.task('b').status, 'running')
  assert.match(h.log.starts.at(-1).command, /規格 v2/)
})

const HOUR = 3_600_000
const nightAt = (h, day = 5) => new Date(1970, 0, day, h).getTime()

/** Tasks a, b, c… on tonight's list, checked. */
async function tonight(t, ids, { extra = {}, nodes = [makeNode('implement', 'i'), makeNode('finish', 'f')], add = true } = {}) {
  const h = await harness(t, { templates: [loop('one', nodes)] })
  h.setNow(nightAt(12))
  for (const id of ids) h.addTask(id, { suggestedLoop: 'one', ...extra })
  if (add) for (const id of ids) await h.engine.night.add(id)
  await h.engine.night.checksDone()
  await h.settle()
  return h
}

test('tonight\'s tasks touch nothing until the shift, then run in order within its limit (factory-autopilot AC-24, AC-25)', async (t) => {
  const h = await tonight(t, ['a', 'b', 'c'], { extra: { scope: { ...SMALL, checks: ['npm test'] } } })
  assert.deepEqual(h.log.preflights.map((p) => p.id), ['a', 'b', 'c'])
  assert.equal(h.log.starts.length, 0)
  assert.equal(await git(h.projectPath, 'branch', '--list'), '* main')
  h.engine.night.order(['c', 'a', 'b'])
  h.engine.night.start()
  await h.settle()
  assert.deepEqual(h.state().shift.started, ['c', 'a'])
  assert.equal(h.task('b').status, 'queued')
  assert.equal(h.log.awake.at(-1), true)
  assert.match(h.log.starts[0].command, /現在是夜班/)
  assert.throws(() => h.engine.night.start(), /已經在進行/)

  h.replies.set(h.currentKey('c'), '要用哪一種？')
  await h.turnEnds(h.currentKey('c'))
  assert.equal(h.task('c').waiting.kind, 'question')
  assert.equal(h.task('b').status, 'running', 'the slot goes to the next one (AC-27)')

  h.engine.night.end()
  assert.equal(h.log.awake.at(-1), false)
  const report = nightReport(h.state().shift, h.state().tasks)
  assert.deepEqual(report.aside.map((x) => x.id), ['c'])
  assert.deepEqual(report.others.map((x) => x.id), ['a', 'b'])
})

test('at the end time nothing more starts, running tasks go on and the rest stay listed (factory-autopilot AC-29, AC-31)', async (t) => {
  const h = await tonight(t, ['a', 'b', 'c'])
  h.engine.night.settings({ auto: true, concurrency: 1 })
  h.setNow(nightAt(22, 5) + 1000)
  h.engine.night.tick()
  await h.settle()
  assert.equal(h.state().shift.by, 'auto')
  assert.equal(h.state().shift.endsAt, nightAt(7, 6))
  h.setNow(nightAt(7, 6))
  h.engine.night.tick()
  await h.settle()
  assert.equal(h.task('a').status, 'running')
  assert.ok(h.alive.has(h.currentKey('a')))
  assert.deepEqual(Object.keys(h.state().shift.notStarted), ['b', 'c'])
  assert.ok(h.task('b').night)
  await commitIn(h.task('a').worktreePath, 'a.txt', '1')
  h.engine.report(h.currentKey('a'), {})
  await h.turnEnds(h.currentKey('a'))
  assert.equal(h.task('a').status, 'done')
  assert.equal(h.task('b').status, 'queued')
  h.setNow(nightAt(22, 6) + HOUR)
  h.engine.night.tick()
  await h.settle()
  assert.deepEqual(h.state().shift.started, ['b'], 'the next night takes them up')
})

test('a check that fails goes to the person, who can check again or start anyway (factory-autopilot AC-26)', async (t) => {
  const h = await tonight(t, ['a'], { add: false, extra: { scope: { ...SMALL, checks: ['npm test'] } } })
  h.log.preflightResult = { ok: false, command: 'npm test', output: '1 failing' }
  await h.engine.night.add('a')
  await h.engine.night.checksDone()
  assert.equal(h.task('a').waiting.kind, 'preflight')
  assert.equal(h.task('a').waiting.command, 'npm test')
  assert.equal(h.task('a').waiting.report, '1 failing')
  h.engine.night.start()
  await h.settle()
  assert.equal(h.log.starts.length, 0)
  h.log.preflightResult = { ok: true }
  await h.engine.decide('a', 'retry')
  await h.engine.night.checksDone()
  await h.settle()
  assert.equal(h.task('a').status, 'running')

  const g = await tonight(t, ['x'], { nodes: [makeNode('implement', 'i'), makeNode('open_pr', 'p'), makeNode('finish', 'f')], add: false })
  g.log.pushProblem = 'gh 沒有登入'
  await g.engine.night.add('x')
  await g.engine.night.checksDone()
  assert.match(g.task('x').waiting.reason, /gh 沒有登入/)
  await g.engine.decide('x', 'start')
  await g.settle()
  assert.equal(g.task('x').status, 'running')
  assert.equal(g.task('x').night, undefined)
})

test('a running task joins the list after its step and goes on from the next (夜班)', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW())] })
  h.addTask('a')
  h.engine.place('a', 'one')
  await h.settle()
  await h.engine.night.add('a')
  assert.equal(h.task('a').status, 'running')
  await commitIn(h.task('a').worktreePath, 'a.txt', '1')
  h.engine.report(h.currentKey('a'), {})
  await h.turnEnds(h.currentKey('a'))
  assert.equal(h.task('a').status, 'queued')
  assert.equal(h.task('a').placement.index, 1)
  assert.equal(h.log.starts.length, 1)
  await h.engine.night.remove('a')
  assert.equal(h.task('a').placement.queued, 'held')
  await h.settle()
  assert.equal(h.log.starts.length, 1, 'taken off the list, it waits for 開始')
  await h.engine.night.startNow('a')
  await h.settle()
  assert.equal(h.log.starts.length, 2)
  assert.equal(h.task('a').placement.index, 1)
})

test('a restart keeps the shift: nothing runs twice, a lost session runs again once (factory-autopilot AC-30)', async (t) => {
  const h = await tonight(t, ['a', 'b'])
  h.engine.night.start()
  await h.settle()
  const starts = h.log.starts.length
  await h.engine.resume()
  await h.settle()
  assert.equal(h.log.starts.length, starts, 'sessions still there go on')
  h.alive.delete(h.currentKey('a'))
  await h.engine.resume()
  await h.settle()
  assert.equal(h.log.starts.length, starts + 1)
  assert.equal(h.task('a').status, 'running')
  h.alive.delete(h.currentKey('a'))
  await h.engine.resume()
  await h.settle()
  assert.equal(h.task('a').waiting.kind, 'session_lost')
  assert.deepEqual(h.state().shift.started, ['a', 'b'])
})

test('review comments wait for the morning, CI does not (factory-autopilot AC-32)', async (t) => {
  const h = await tonight(t, ['z'], { nodes: [makeNode('watch_pr', 'w', 'claude', { checks: [] }), makeNode('finish', 'f')] })
  h.addTask('a', { pr: { number: 7, url: 'u' } })
  h.engine.place('a', 'one')
  await h.settle()
  h.engine.night.start()
  await h.settle()
  const watch = () => h.log.watching.filter((w) => w.key === 'a').at(-1)
  watch().onEvent({ event: 'comments', pr: 7, count: 2 })
  await h.settle()
  assert.equal(h.task('a').runs.length, 0)
  assert.equal(h.task('a').heldPrEvents.length, 1)
  watch().onEvent({ event: 'checks', pr: 7 })
  await h.settle()
  assert.equal(h.task('a').runs.length, 1)
  h.engine.report(h.currentKey('a'), {})
  await h.turnEnds(h.currentKey('a'))
  assert.equal(h.task('a').heldPrEvents.length, 1)
  assert.equal(h.task('a').status, 'running', JSON.stringify(h.task('a').waiting))
  h.engine.night.end()
  await h.settle()
  assert.equal(h.task('a').heldPrEvents, undefined)
  assert.match(h.log.delivered.at(-1).text, /2 則新的 review comment/)
})

test('the same trouble three times stops the starting, and the list stays (夜班)', async (t) => {
  const h = await tonight(t, ['a', 'b', 'c', 'd'])
  h.engine.night.settings({ concurrency: 1 })
  h.deps.provision = async () => { throw new Error('ENOSPC: no space left on device') }
  h.engine.night.start()
  await h.settle()
  assert.equal(h.state().shift.stopped, '磁碟空間不足')
  assert.deepEqual(h.state().shift.started, ['a', 'b', 'c'])
  assert.equal(h.task('d').status, 'queued')
  h.engine.night.end()
  assert.match(h.state().shift.notStarted.d, /磁碟空間不足/)
})

test('the plan\'s own schedule decides where confirmed tasks go, and a moved base is checked first (夜班)', async (t) => {
  const h = await harness(t)
  h.engine.setGate('builtin:feature', 'auto')
  const r = await h.engine.submit({ text: 'Add export', projectPath: h.projectPath, agent: 'claude', schedule: 'night' })
  h.engine.reportKind(r.id, 'feature', 'x')
  const dir = h.deps.researchDir(r.id)
  fs.writeFileSync(path.join(dir, 'spec.md'), FEATURE_SPEC)
  fs.writeFileSync(path.join(dir, 'plan.md'), '# plan')
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: [{ key: 'a', title: 'export', criteria: ['AC-1'] }] }))
  writeScope(h, r.id)
  await h.engine.researchDone(r.id)
  await h.turnEnds(`canvas_r_${r.id}`)
  await h.engine.night.checksDone()
  const [task] = h.state().tasks
  assert.equal(task.placement.queued, 'night')
  assert.ok(task.night)
  await commitIn(h.projectPath, 'src/a.ts', 'moved')
  h.log.boardShift = true
  assert.throws(() => h.engine.night.start(), /下班派工/)
  h.log.boardShift = false
  h.engine.night.start()
  await h.settle()
  assert.match(h.log.starts.at(-1).command, /先核對規格/)
})

test('a report without its sections is refused at once, and PR records add up in one report (factory-autopilot AC-8)', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW()), loop('watch', [makeNode('watch_pr', 'w', 'claude', { checks: [] }), makeNode('finish', 'f')])] })
  h.addTask('a')
  h.engine.place('a', 'one')
  await h.settle()
  assert.throws(() => h.bare.report(h.currentKey('a'), {}), (e) => e.code === 'DELIVERABLE' && /完成對照[\s\S]*沒做或沒驗證/.test(e.message))
  assert.equal(h.task('a').runs[0].reportedAt, undefined)

  h.addTask('b', { pr: { number: 7, url: 'u' } })
  h.engine.place('b', 'watch')
  await h.settle()
  const record = (what) => `## 每則狀況的處置與理由\n${what}\n## 對應的 commit\n無\n`
  const event = async (what, ...reports) => {
    h.log.watching.filter((w) => w.key === 'b').at(-1).onEvent({ event: 'checks', pr: 7, reason: what })
    await h.settle()
    for (const r of reports) h.bare.report(h.currentKey('b'), { report: record(r) })
    await h.turnEnds(h.currentKey('b'))
  }
  await event('one', 'first')
  await event('two', 'draft', 'second')
  const text = fs.readFileSync(path.join(h.deps.taskDir('b'), 'runs', '1.md'), 'utf8')
  assert.match(text, /# 第 1 次狀況\n[\s\S]*first[\s\S]*# 第 2 次狀況\n[\s\S]*second/)
  assert.doesNotMatch(text, /draft/)
  assert.match(h.log.delivered.at(-1).text, /--report -[\s\S]*對應的 commit/)
})

test('a flow of one\'s own is offered to the planner by its signals, and an unknown flow falls back to the kind (factory-autopilot AC-2)', async (t) => {
  const h = await harness(t)
  const own = h.engine.createTemplate('文案')
  h.engine.saveTemplate('builtin:bug', { nodes: h.state().templates.find((x) => x.id === 'builtin:bug').nodes, signals: '線上出錯時' })
  await h.engine.createResearch({ title: 'silent', background: '', projectPath: h.projectPath, agent: 'claude' })
  assert.ok(!h.log.starts.at(-1).command.includes(own.id), 'without signals it is only picked by hand')
  assert.match(h.log.starts.at(-1).command, /Bug 修正（bug）：線上出錯時/)

  h.engine.saveTemplate(own.id, { nodes: own.nodes, signals: '只改文案' })
  const r = await h.engine.createResearch({ title: 'copy', background: '', projectPath: h.projectPath, agent: 'claude' })
  const { command } = h.log.starts.at(-1)
  assert.ok(command.includes(own.id) && command.includes('只改文案'))

  const dir = h.deps.researchDir(r.id)
  h.engine.reportKind(r.id, 'feature')
  fs.writeFileSync(path.join(dir, 'spec.md'), FEATURE_SPEC)
  fs.writeFileSync(path.join(dir, 'plan.md'), '# plan')
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: [{ key: 'a', title: 'mine', loop: own.id, criteria: ['AC-1'] }, { key: 'b', title: 'gone', loop: 'loop-gone', criteria: ['AC-1'] }] }))
  writeScope(h, r.id)
  assert.deepEqual(await h.engine.researchDone(r.id), { ok: true, problems: [] })
  assert.deepEqual(h.state().researches.find((x) => x.id === r.id).proposals.map((p) => p.loop), [own.id, 'builtin:feature'])
})

test('changing only the signals does not cut a built-in off from later versions; restoring clears them', async (t) => {
  const h = await harness(t)
  const { nodes } = h.state().templates.find((x) => x.id === 'builtin:feature')
  const saved = h.engine.saveTemplate('builtin:feature', { nodes, signals: ' 新畫面 ' })
  assert.equal(saved.signals, '新畫面')
  assert.ok(!saved.modified)
  assert.equal(h.engine.saveTemplate('builtin:feature', { nodes: nodes.map((n, i) => (i ? n : { ...n, principles: ['一條'] })) }).modified, true)
  const restored = h.engine.restoreTemplate('builtin:feature')
  assert.equal(restored.signals, undefined)
  assert.deepEqual(restored.nodes[0].principles, nodes[0].principles)
})

test('every stop is counted, and a task says why it cannot change its flow (factory-autopilot AC-10)', async (t) => {
  const h = await harness(t, { templates: [loop('ask', [makeNode('confirm', 'c-1'), makeNode('confirm', 'c-2'), makeNode('finish', 'c-3')])] })
  h.addTask('a')
  h.engine.place('a', 'ask')
  await h.settle()
  assert.equal(h.task('a').stops, 1)
  await h.engine.decide('a', 'pass')
  await h.settle()
  assert.equal(h.task('a').stops, 2)

  const v = await verifying(t)
  fs.mkdirSync(v.deps.taskDir('a'), { recursive: true })
  fs.writeFileSync(path.join(v.deps.taskDir('a'), 'spec.md'), FEATURE_SPEC)
  assert.match((await v.engine.versions('a')).flowBlocker, /commit|變動/)
  fs.rmSync(path.join(v.deps.taskDir('a'), 'spec.md'))
  assert.match((await v.engine.versions('a')).flowBlocker, /沒有規格/)
})

test('a stopped task can be deleted while its branch holds nothing, and not once it does', async (t) => {
  const h = await harness(t)
  for (const id of ['clean', 'worked']) {
    h.addTask(id)
    h.engine.place(id, 'builtin:feature')
  }
  await h.settle()
  await commitIn(h.task('worked').worktreePath, 'src/a.ts', '1')
  const { worktreePath } = h.task('clean')
  for (const id of ['clean', 'worked']) await h.engine.stopLoop(id)
  assert.equal(h.task('clean').worktreePath, worktreePath)
  assert.throws(() => h.engine.deleteTask('clean'), /worktree/)
  await h.engine.unplace('clean')
  h.engine.deleteTask('clean')
  assert.ok(!fs.existsSync(worktreePath))
  await assert.rejects(h.engine.unplace('worked'), /commit/)
  assert.ok(fs.existsSync(h.task('worked').worktreePath))
})

test('an assessment folder that cannot be removed never stops the next step', async (t) => {
  const remove = fs.promises.rm
  const removeSync = fs.rmSync
  const locked = (dir) => /[\\/]adjust[\\/]\d+$/.test(String(dir))
  const busy = () => Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
  t.after(() => { fs.promises.rm = remove; fs.rmSync = removeSync })
  fs.promises.rm = async (dir, ...rest) => { if (locked(dir)) throw busy(); return remove(dir, ...rest) }
  fs.rmSync = (dir, ...rest) => { if (locked(dir)) throw busy(); return removeSync(dir, ...rest) }

  for (const action of ['adjust_apply', 'adjust_drop']) {
    const h = await verifying(t)
    await h.engine.adjust('a', '也要支援 AC-2')
    await assessed(h, 'a', 'spec', { spec: SPEC_V2 })
    const sent = h.log.starts.length + h.log.delivered.length
    await h.engine.decide('a', action)
    await h.settle()
    assert.equal(h.task('a').status, 'running')
    assert.equal(h.log.starts.length + h.log.delivered.length, sent + 1, `${action}: an agent is told to go on`)
  }
})
