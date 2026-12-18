import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createTasteService } from '../packages/core/src/taste-service.ts'
import { REPROPOSE_WINDOW_MS } from '../packages/core/src/taste/ledger.ts'

const fence = (key, list) => '```json\n' + JSON.stringify({ [key]: list }) + '\n```'
const scored = (extra = {}) => ({ id: null, statement: 'Parse gh output once', why: 'w', scope: 'project', score: { recurs: 2, notDerivable: 1, costly: 1 }, proposal: { targetLayer: 'static', whyNotHigher: 'no types', change: 'lint rule', badExample: 'JSON.parse(stdout)' }, ...extra })

function setup(t, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-taste-svc-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }))
  let now = opts.now ?? 1_000_000
  let seq = 0
  const s = {
    dir,
    tasks: new Map(),
    answers: [...(opts.answers ?? [])],
    prompts: [],
    created: [],
    events: [],
    prStates: new Map(),
    ghCalls: [],
    running: new Map(),
    userTurns: opts.userTurns ?? [],
    others: [],
  }
  const svc = createTasteService({
    userDataDir: () => dir,
    findTask: (id) => s.tasks.get(id) ?? null,
    isRunning: () => true,
    updateTask: (id, patch) => s.tasks.set(id, { ...s.tasks.get(id), ...patch }),
    updateOtherTask: (id, patch) => s.others.push({ id, ...patch }),
    createTask: async (input) => {
      const id = `new${++seq}`
      s.created.push({ id, ...input })
      s.tasks.set(id, { id, title: input.title, description: input.description, projectPath: input.projectPath })
      return id
    },
    runAgent: async (_task, prompt) => {
      s.prompts.push(prompt)
      const projectPath = _task?.projectPath
      if (projectPath) {
        const n = (s.running.get(projectPath) ?? 0) + 1
        s.running.set(projectPath, n)
        s.maxRunning = Math.max(s.maxRunning ?? 0, n)
        await new Promise((r) => setTimeout(r, 5))
        s.running.set(projectPath, n - 1)
      }
      const next = s.answers.shift()
      if (next instanceof Error) throw next
      return next ?? fence('items', [])
    },
    gh: async (args) => {
      s.ghCalls.push(args)
      return JSON.stringify([{ body: 'please use the parse helper' }])
    },
    origin: async (p) => (p.includes('noorigin') ? null : `git@github.com:me/${path.basename(p)}.git`),
    diff: async (task) => {
      if (!fs.existsSync(task.worktreePath ?? '')) throw new Error('worktree gone')
      return '+JSON.parse(stdout)'
    },
    cwd: (task) => task.worktreePath ?? null,
    readUserTurns: () => s.userTurns,
    deliver: async () => {},
    saveArtifact: () => {},
    prState: async (task) => s.prStates.get(task.id) ?? null,
    emit: (channel, payload) => s.events.push({ channel, payload }),
    now: () => now,
    runChecks: async () => [],
  })
  const worktree = fs.mkdtempSync(path.join(dir, 'wt-'))
  const card = (id, extra = {}) => {
    const task = { id, title: `Card ${id}`, projectPath: '/repo/app', worktreePath: worktree, ...extra }
    s.tasks.set(id, task)
    return task
  }
  return { svc, s, card, worktree, tick: (ms) => (now += ms), at: () => now }
}

async function seedProposed(svc, s, card) {
  const task = card('src')
  const entry = await svc.mark('src', { file: 'a.ts', excerpt: 'JSON.parse(stdout)', note: 'Parse gh output once', polarity: 'bad' })
  s.answers.push(fence('items', [scored({ id: entry.id })]))
  assert.equal(await svc.captureForScoring(task, []), true)
  await svc.queueScoring('src')
  return entry.id
}

test('capture with no marks, user messages or PR stores nothing and queues nothing', async (t) => {
  const { svc, s, card } = setup(t, { userTurns: ['the card prompt'] })
  const task = card('t1')
  assert.equal(await svc.captureForScoring(task, ['x.jsonl']), false)
  await svc.queueScoring('t1')
  assert.equal(s.prompts.length, 0)
  assert.equal(s.tasks.get('t1').tasteScoring, undefined)
})

test('capture stores material that survives the worktree being removed', async (t) => {
  const { svc, s, card, worktree } = setup(t, { userTurns: ['prompt', '不要吞掉錯誤'] })
  const task = card('t1', { outcome: { pr: { url: 'https://github.com/me/app/pull/7', number: 7, state: 'OPEN', title: 'x' } } })
  s.answers.push(fence('items', [scored()]))
  assert.equal(await svc.captureForScoring(task, ['x.jsonl']), true)
  fs.rmSync(worktree, { recursive: true, force: true, maxRetries: 10 })
  await svc.queueScoring('t1')
  assert.equal(s.tasks.get('t1').tasteScoring, 'done')
  assert.equal(s.tasks.get('t1').tasteCandidates, 1)
  assert.ok(s.prompts[0].includes('不要吞掉錯誤'))
  assert.ok(s.prompts[0].includes('+JSON.parse(stdout)'))
  assert.ok(s.prompts[0].includes('please use the parse helper'))
  assert.deepEqual(s.ghCalls[0], ['api', 'repos/me/app/pulls/7/comments', '--paginate'])
  const [, project] = svc.list()
  assert.equal(project.entries[0].status, 'proposed')
  assert.equal(svc.pendingCount(), 1)
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'taste', 'pending')), [])
})

test('a task that is not a card (工廠) gets its scoring status through updateOtherTask (AC-30)', async (t) => {
  const { svc, s } = setup(t, { userTurns: ['brief', '測試要先跑過'] })
  s.answers.push(fence('items', [scored()]))
  const input = { id: 'canvas1', title: 'Factory task', projectPath: '/repo/app', diff: async () => '+x' }
  assert.equal(await svc.captureMaterial(input, ['n1.jsonl']), true)
  await svc.queueScoring('canvas1')
  assert.deepEqual(s.others.map(({ id, ...p }) => p), [{ tasteScoring: 'queued' }, { tasteScoring: 'running' }, { tasteScoring: 'done', tasteCandidates: 1 }])
  assert.ok(s.others.every((o) => o.id === 'canvas1'))
  assert.equal(s.tasks.has('canvas1'), false)
})

test('scoring runs one card at a time per project', async (t) => {
  const { svc, s, card } = setup(t, { userTurns: ['prompt', 'fix this'] })
  for (const id of ['a', 'b', 'c']) await svc.captureForScoring(card(id), [])
  await Promise.all(['a', 'b', 'c'].map((id) => svc.queueScoring(id)))
  assert.equal(s.prompts.length, 3)
  assert.equal(s.maxRunning, 1)
})

test('a card reopened after capture is scored from the captured material only', async (t) => {
  const { svc, s, card } = setup(t, { userTurns: ['prompt', 'first correction'] })
  await svc.captureForScoring(card('t1'), [])
  s.userTurns = ['prompt', 'later message']
  s.tasks.set('t1', { ...s.tasks.get('t1'), title: 'Renamed' })
  await svc.queueScoring('t1')
  assert.ok(s.prompts[0].includes('first correction'))
  assert.ok(!s.prompts[0].includes('later message'))
  assert.ok(s.prompts[0].includes('Card t1'))
})

test('scoring timeout or bad output marks failed and keeps candidates unscored', async (t) => {
  const { svc, s, card } = setup(t, { answers: ['not json'] })
  card('t1')
  const entry = await svc.add({ statement: 'rule', why: '', moment: 'diff', taskId: 't1' })
  assert.equal(await svc.captureForScoring(s.tasks.get('t1'), []), true)
  await svc.queueScoring('t1')
  assert.equal(s.tasks.get('t1').tasteScoring, 'failed')
  const project = svc.list().find((l) => l.project)
  assert.equal(project.entries.find((e) => e.id === entry.id).status, 'candidate')
  assert.equal(project.entries.find((e) => e.id === entry.id).score, undefined)
})

test('tasteScoringOff skips capture and setScoring turns it back on', async (t) => {
  const { svc, s, card } = setup(t, { userTurns: ['prompt', 'fix'] })
  assert.equal(await svc.captureForScoring(card('t1', { tasteScoringOff: true }), []), false)
  svc.setScoring('t1', true)
  assert.equal(s.tasks.get('t1').tasteScoringOff, undefined)
  assert.equal(await svc.captureForScoring(s.tasks.get('t1'), []), true)
})

test('turning scoring off drops material that is queued but not started', async (t) => {
  const { svc, s, card } = setup(t, { userTurns: ['prompt', 'fix'] })
  card('t1')
  assert.equal(await svc.captureForScoring(s.tasks.get('t1'), []), true)
  const blocker = svc.queueScoring('t1')
  assert.equal(s.tasks.get('t1').tasteScoring, 'queued')
  svc.setScoring('t1', false)
  await blocker
  assert.equal(s.prompts.length, 0)
  assert.equal(s.tasks.get('t1').tasteScoringOff, true)
  assert.equal(s.tasks.get('t1').tasteScoring, undefined)
  assert.deepEqual(fs.readdirSync(path.join(s.dir, 'taste', 'pending')), [])
})

test('turning scoring off while a card is being scored keeps the flag and lets the run finish', async (t) => {
  const { svc, s, card } = setup(t, { userTurns: ['prompt', 'fix'], answers: [fence('items', [scored()])] })
  card('t1')
  await svc.captureForScoring(s.tasks.get('t1'), [])
  const run = svc.queueScoring('t1')
  await new Promise((r) => setTimeout(r, 1))
  svc.setScoring('t1', false)
  await run
  assert.equal(s.tasks.get('t1').tasteScoring, 'done')
  assert.equal(s.tasks.get('t1').tasteScoringOff, true)
})

test('mark records a diff catch with its polarity on a new candidate', async (t) => {
  const { svc, card, s } = setup(t)
  card('t1')
  await svc.add({ statement: 'warm-up', why: '', moment: 'diff', taskId: 't1' })
  const entry = await svc.mark('t1', { file: 'a.ts', excerpt: 'try {} catch {}', note: 'Do not swallow errors', polarity: 'good' })
  assert.equal(entry.status, 'candidate')
  assert.deepEqual(entry.catches.map((c) => c.moment), ['diff'])
  assert.equal(entry.evidence[0].polarity, 'good')
  assert.equal(entry.evidence[0].kind, 'diff_mark')
  assert.ok(s.events.some((e) => e.channel === 'taste:changed'))
  await assert.rejects(svc.mark('t1', { file: 'a.ts', excerpt: '', note: ' ', polarity: 'bad' }), { code: 'TASTE_BAD_INPUT' })
  await assert.rejects(svc.mark('t1', { file: 'a.ts', excerpt: '', note: 'x', polarity: 'meh' }), { code: 'TASTE_BAD_INPUT' })
})

test('approve creates a backlog upgrade card in the entry\'s project and links upgradeTaskId', async (t) => {
  const { svc, s, card } = setup(t)
  const id = await seedProposed(svc, s, card)
  const { entry, upgradeTaskId } = await svc.approve(id, {})
  assert.equal(entry.status, 'approved')
  assert.equal(entry.upgradeTaskId, upgradeTaskId)
  const created = s.created.find((c) => c.id === upgradeTaskId)
  assert.equal(created.projectPath, '/repo/app')
  assert.equal(created.status, 'backlog')
  assert.match(created.title, /^品味升級：/)
})

test('approving a personal entry needs a projectPath and creates a linked project entry', async (t) => {
  const { svc, s } = setup(t, { answers: [] })
  const personal = await svc.add({ statement: 'Name things by intent', why: '', moment: 'review' })
  const ledgerFile = path.join(s.dir, 'taste', 'personal.json')
  const l = JSON.parse(fs.readFileSync(ledgerFile, 'utf8'))
  l.entries[0] = { ...l.entries[0], status: 'proposed', score: { recurs: 2, notDerivable: 2, costly: 0 }, proposal: { targetLayer: 'doc', whyNotHigher: 'judgement', change: 'AGENTS.md', badExample: 'x', at: 1 } }
  fs.writeFileSync(ledgerFile, JSON.stringify(l))
  await assert.rejects(svc.approve(personal.id, {}), { code: 'TASTE_PROJECT_REQUIRED' })
  const { entry } = await svc.approve(personal.id, { projectPath: '/repo/other' })
  assert.equal(entry.personalId, personal.id)
  assert.equal(entry.scope, 'project')
  const views = svc.list()
  assert.equal(views.find((v) => !v.project).entries[0].status, 'approved')
})

test('refresh promotes on MERGED and reopens on CLOSED', async (t) => {
  const { svc, s, card } = setup(t)
  const id = await seedProposed(svc, s, card)
  const { upgradeTaskId } = await svc.approve(id, {})
  svc.enforce(upgradeTaskId, { layer: 'static', where: 'eslint no-raw-gh-json', command: 'npm run lint' })
  s.prStates.set(upgradeTaskId, 'OPEN')
  await svc.refresh()
  assert.equal(svc.list().find((v) => v.project).entries.find((e) => e.id === id).status, 'approved')
  s.prStates.set(upgradeTaskId, 'MERGED')
  await svc.refresh()
  const promoted = svc.list().find((v) => v.project).entries.find((e) => e.id === id)
  assert.equal(promoted.status, 'promoted')
  assert.equal(promoted.enforcement.command, 'npm run lint')

  const second = await seedProposed(svc, s, card)
  const up2 = (await svc.approve(second, {})).upgradeTaskId
  s.prStates.set(up2, 'CLOSED')
  await svc.refresh()
  assert.equal(svc.list().find((v) => v.project).entries.find((e) => e.id === second).status, 'proposed')
})

test('enforce from a non-upgrade card is refused', async (t) => {
  const { svc } = setup(t)
  assert.throws(() => svc.enforce('nope', { layer: 'doc', where: 'AGENTS.md' }), { code: 'NOT_AN_UPGRADE_CARD' })
})

async function promotedDoc(t) {
  const ctx = setup(t)
  const { svc, s, card } = ctx
  const id = await seedProposed(svc, s, card)
  const file = fs.readdirSync(path.join(s.dir, 'taste', 'projects'))[0]
  const ledgerFile = path.join(s.dir, 'taste', 'projects', file)
  const { upgradeTaskId } = await svc.approve(id, { layer: 'doc' })
  svc.enforce(upgradeTaskId, { layer: 'doc', where: 'AGENTS.md' })
  s.prStates.set(upgradeTaskId, 'MERGED')
  await svc.refresh()
  return { ...ctx, id, ledgerFile }
}

async function verifyWithCatch(ctx, taskId, entryId) {
  ctx.s.answers.push(fence('findings', [{ entryId, problem: 'raw JSON.parse', fix: 'use the helper' }]))
  ctx.s.tasks.set(taskId, { ...ctx.s.tasks.get('src'), id: taskId, tasteVerify: undefined })
  await ctx.svc.verify.start(taskId)
  ctx.svc.verify.stop(taskId)
  ctx.tick(1000)
}

test('a third doc-layer catch queues a re-proposal that lands as a proposed entry', async (t) => {
  const ctx = await promotedDoc(t)
  const { svc, s, id } = ctx
  await verifyWithCatch(ctx, 'v0', id)
  await svc.idle()
  const before = svc.list().find((v) => v.project).entries.find((e) => e.id === id)
  assert.equal(before.catches.length, 2, 'the diff mark plus one verify catch')
  assert.equal(before.repropose, undefined)
  s.answers.push(fence('findings', [{ entryId: id, problem: 'raw JSON.parse', fix: 'use the helper' }]))
  s.answers.push(fence('items', [{ id, statement: 'Parse gh output once', why: 'w', score: { recurs: 2, notDerivable: 0, costly: 1 }, proposal: { targetLayer: 'static', whyNotHigher: 'no types', change: 'lint rule', badExample: 'JSON.parse(stdout)' } }]))
  s.tasks.set('v2', { ...s.tasks.get('src'), id: 'v2', tasteVerify: undefined })
  await svc.verify.start('v2')
  await svc.idle()
  const entry = svc.list().find((v) => v.project).entries.find((e) => e.id === id)
  assert.equal(entry.status, 'proposed')
  assert.equal(entry.repropose.outcome, 'proposed')
  assert.equal(entry.layer, 'doc')
  assert.ok(s.prompts.at(-1).includes('文件擋不住它'))
  assert.equal(svc.pendingCount(), 1)
})

test('a re-proposal answered doc_is_max is not retried for 8 weeks', async (t) => {
  const ctx = await promotedDoc(t)
  const { svc, s, id } = ctx
  await verifyWithCatch(ctx, 'v0', id)
  await svc.idle()
  s.answers.push(fence('findings', [{ entryId: id, problem: 'p', fix: 'f' }]))
  s.answers.push(fence('items', [{ id, statement: 'Parse gh output once', score: { recurs: 2, notDerivable: 0, costly: 0 }, reason: 'it is about tone' }]))
  s.tasks.set('v2', { ...s.tasks.get('src'), id: 'v2', tasteVerify: undefined })
  await svc.verify.start('v2')
  await svc.idle()
  const entry = svc.list().find((v) => v.project).entries.find((e) => e.id === id)
  assert.equal(entry.status, 'promoted')
  assert.equal(entry.repropose.outcome, 'doc_is_max')
  const promptsBefore = s.prompts.length
  s.answers.push(fence('findings', [{ entryId: id, problem: 'p', fix: 'f' }]))
  s.tasks.set('v9', { ...s.tasks.get('src'), id: 'v9', tasteVerify: undefined })
  await svc.verify.start('v9')
  await svc.idle()
  assert.equal(s.prompts.length, promptsBefore + 1)
  assert.ok(REPROPOSE_WINDOW_MS > 0)
})

test('retiring a promoted entry creates a backlog withdrawal card; retiring a candidate does not', async (t) => {
  const ctx = await promotedDoc(t)
  const { svc, s, id, card } = ctx
  const before = s.created.length
  const { entry, withdrawTaskId } = await svc.retire(id, 'wrong call')
  assert.equal(entry.status, 'retired')
  assert.equal(entry.withdrawTaskId, withdrawTaskId)
  const created = s.created.at(-1)
  assert.equal(s.created.length, before + 1)
  assert.match(created.title, /^撤回品味：/)
  assert.equal(created.status, 'backlog')
  card('c1')
  const candidate = await svc.mark('c1', { file: 'b.ts', excerpt: 'x', note: 'some rule', polarity: 'bad' })
  const second = await svc.retire(candidate.id, 'no')
  assert.equal(second.withdrawTaskId, undefined)
  assert.equal(s.created.length, before + 1)
})

test('the taste service never reads member experience, guards or pipeline state', () => {
  const src = fileURLToPath(new URL('../packages/core/src/', import.meta.url))
  for (const name of ['taste-service.ts', 'taste-verify.ts']) {
    const text = fs.readFileSync(path.join(src, name), 'utf8')
    const imports = Array.from(text.matchAll(/from\s+['"]([^'"]+)['"]/g), (m) => m[1])
    for (const banned of ['./agent-members', './agent-guards', './pipeline', './pipeline-engine']) {
      assert.ok(!imports.includes(banned), `${name} imports ${banned}`)
    }
  }
})

test('metrics returns the digest line', async (t) => {
  const { svc } = setup(t)
  assert.equal(svc.metrics().line, null)
  await svc.add({ statement: 'rule', why: '', moment: 'review' })
  assert.match(svc.metrics().line, /^品味：/)
})

test('createRetro makes a backlog card in the project', async (t) => {
  const { svc, s } = setup(t)
  const id = await svc.createRetro('/repo/app', 'PR column blank')
  assert.equal(s.created[0].id, id)
  assert.match(s.created[0].title, /^回溯：PR column blank/)
  await assert.rejects(svc.createRetro('/repo/app', ' '), { code: 'TASTE_BAD_INPUT' })
})

test('a scoring job that is still running when the host stops writes nothing', async (t) => {
  const { svc, s, card } = setup(t, { userTurns: ['the card prompt', 'use the helper'] })
  const task = card('t1')
  assert.equal(await svc.captureForScoring(task, ['x.jsonl']), true)
  s.answers.push(fence('items', [scored()]))
  const run = svc.queueScoring('t1')
  svc.stop()
  await run
  assert.notEqual(s.tasks.get('t1').tasteScoring, 'done')
  assert.equal(s.prompts.length, 0, 'the scorer was never asked')
  assert.equal((await svc.list()).flatMap((l) => l.entries).length, 0, 'no scored items were written')
})
