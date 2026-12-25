// docs/features/factory-first/spec.md: planning that asks, steps that finish
// their own loose ends, sessions that come back, and tasks that keep their place.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { REMIND_MESSAGE } from '../packages/core/src/canvas-engine.ts'
import { makeNode } from '../packages/core/src/canvas.ts'
import { stepsOf } from '../packages/core/src/factory-view.ts'
import { FEATURE_SPEC, SMALL, commitIn, harness, loop, plannedFeature, writeScope } from './support/canvas.mjs'
import { git, writeFile } from './support/repo.mjs'

const plan = (h) => h.state().researches[0]
const planning = (h, extra = {}) => h.engine.createResearch({ title: '匯出月報', background: '', projectPath: h.projectPath, agent: 'claude', ...extra })
const specOf = (start) => JSON.parse(start.command.slice('agent '.length))
const FLOW = () => [makeNode('implement', 'i'), makeNode('verify', 'v', 'claude', { sendBack: { to: 'i', max: 3 } }), makeNode('finish', 'f')]

/** A task whose first step runs in a flow of implement → verify → finish. */
async function running(t, { nodes = FLOW(), ...extra } = {}) {
  const h = await harness(t, { templates: [loop('one', nodes)] })
  h.addTask('a', { suggestedLoop: 'one', ...extra })
  h.engine.place('a', 'one')
  await h.settle()
  return h
}

/** The step at work commits something, reports and ends its turn. */
async function handsOff(h, id = 'a', report = {}) {
  const key = h.currentKey(id)
  h.engine.report(key, report)
  await h.turnEnds(key)
}

const says = async (h, key, text) => {
  h.replies.set(key, text)
  await h.turnEnds(key)
}

// ------------------------------------------------------------------ planning

test('a plan that asks waits for the person with its question, and the answer goes into the same conversation (AC-9, AC-10)', async (t) => {
  const h = await harness(t)
  const { id } = await planning(h)
  const key = `canvas_r_${id}`
  await says(h, key, '匯出要用哪一種編碼？\n1. UTF-8 with BOM\n2. UTF-8')
  assert.equal(plan(h).status, 'waiting')
  assert.equal(plan(h).waiting.kind, 'question')
  assert.match(plan(h).waiting.message, /哪一種編碼/)
  assert.deepEqual(h.log.notes, [{ kind: 'waiting', id, waiting: 'question' }])
  assert.equal(h.log.delivered.length, 0, 'a question is not answered with a reminder')

  await assert.rejects(h.engine.decideResearch(id, 'reply', { note: ' ' }), /不能是空的/)
  await assert.rejects(h.engine.decideResearch(id, 'allow'), /不適用/)
  await h.engine.decideResearch(id, 'reply', { note: '用 1' })
  assert.equal(plan(h).status, 'researching')
  assert.equal(plan(h).waiting, undefined)
  assert.deepEqual(h.log.delivered.at(-1), { key, text: '<vibeflow from="person">\n用 1\n</vibeflow>' })

  // Answered in the terminal instead: seeing it at work again is enough.
  await says(h, key, '檔名要含月份嗎？')
  assert.equal(plan(h).status, 'waiting')
  h.engine.onActivity(key, { state: 'working', at: plan(h).waiting.at + 5 })
  assert.equal(plan(h).status, 'researching')
})

test('a plan that wrote everything and forgot to report is taken as reported (AC-10)', async (t) => {
  const h = await harness(t)
  const { id, key } = await plannedFeature(h)
  await says(h, key, '規格寫好了。')
  assert.equal(plan(h).status, 'awaiting_confirm')
  assert.equal(h.log.delivered.length, 0)
  assert.deepEqual(h.log.notes, [{ kind: 'ready', id, waiting: undefined }])
})

test('a plan that wrote everything but ends on a question asks it, whatever its gate says', async (t) => {
  for (const gate of ['always', 'auto']) {
    const h = await harness(t)
    h.engine.setGate('builtin:feature', gate)
    const { id, key } = await plannedFeature(h)
    await says(h, key, '草稿都寫好了，但我需要你決定：匯出要用 UTF-8 還是 Big5？')
    assert.equal(plan(h).waiting?.kind, 'question', gate)
    assert.equal(h.state().tasks.length, 0)
    // Nothing is missing, so looking again is enough to go on, by the gate's own rule.
    await h.engine.decideResearch(id, 'recheck')
    assert.equal(plan(h).status, gate === 'auto' ? 'confirmed' : 'awaiting_confirm')
  }
})

test('a finished plan its gate lets through starts by itself, though it forgot to report', async (t) => {
  const h = await harness(t)
  h.engine.setGate('builtin:feature', 'auto')
  const { key } = await plannedFeature(h)
  // One event only: Codex has no hook that says the same a second time.
  await says(h, key, '規格寫好了，請確認。')
  assert.equal(plan(h).status, 'confirmed')
  assert.equal(h.state().tasks[0].approval.by, 'auto')
})

test('a gate that lets a plan through does it when the turn ends, whatever still runs behind it, and says so when it cannot', async (t) => {
  const h = await harness(t)
  h.engine.setGate('builtin:feature', 'auto')
  const { id, key } = await plannedFeature(h)
  await h.engine.researchDone(id)
  await h.turnEnds(key, { background: 1 })
  assert.equal(plan(h).status, 'confirmed', 'its report is its word that it is done')

  const broken = await harness(t)
  broken.engine.setGate('builtin:feature', 'auto')
  const made = await plannedFeature(broken)
  await broken.engine.researchDone(made.id)
  broken.deps.taskDir = () => { throw new Error('EPERM') }
  await broken.turnEnds(made.key)
  assert.equal(plan(broken).autoPass, undefined)
  assert.deepEqual(broken.log.notes, [{ kind: 'ready', id: made.id, waiting: undefined }], 'the person is asked instead')
})

test('reading what a plan cost can bring news of it: its tasks are still made once', async (t) => {
  const h = await harness(t)
  h.engine.setGate('builtin:feature', 'auto')
  const { id, key } = await plannedFeature(h)
  await h.engine.researchDone(id)
  // The tracker reads the transcript when asked, and tells of what it finds before it answers.
  let told = 0
  h.deps.usage = () => {
    if (told++ < 3) h.engine.onActivity(key, { state: 'waiting', waitingFor: 'input', at: h.deps.now() })
    return undefined
  }
  await h.turnEnds(key)
  assert.equal(plan(h).status, 'confirmed')
  assert.equal(h.state().tasks.length, 1)
  assert.deepEqual(plan(h).taskIds, h.state().tasks.map((x) => x.id))
})

test('a plan deleted while its session is starting leaves no agent behind', async (t) => {
  const h = await harness(t)
  let release
  const { command } = h.deps
  h.deps.command = async (spec) => {
    await new Promise((resolve) => { release = resolve })
    return command(spec)
  }
  const making = planning(h)
  while (!release) await new Promise((r) => setTimeout(r, 1))
  const deleting = h.engine.deleteResearch(plan(h).id)
  release()
  await Promise.all([making, deleting])
  assert.equal(h.state().researches.length, 0)
  assert.equal(h.alive.size, 0)
})

test('a note sent while the plan is being confirmed goes into the conversation, and never opens the plan again', async (t) => {
  const h = await harness(t)
  const { id, key } = await plannedFeature(h)
  await h.engine.researchDone(id)
  await h.turnEnds(key)
  const note = h.engine.continueResearch(id, '也要 xlsx')
  await h.engine.confirmResearch(id, plan(h).proposals)
  await note
  assert.equal(plan(h).status, 'confirmed')
  assert.equal(h.state().tasks.length, 1)
})

test('a disk that is full while a turn ends does not take the host down', async (t) => {
  const h = await harness(t)
  const { id } = await planning(h)
  const seen = []
  const before = process.listeners('unhandledRejection')
  process.removeAllListeners('unhandledRejection')
  process.on('unhandledRejection', (err) => seen.push(err.message))
  const { mutate } = h.deps
  const { error } = console
  console.error = () => {}
  h.deps.mutate = () => { throw new Error('ENOSPC: no space left on device, write') }
  h.engine.onActivity(`canvas_r_${id}`, { state: 'waiting', waitingFor: 'input', at: h.deps.now() + 10 })
  await new Promise((r) => setTimeout(r, 50))
  h.deps.mutate = mutate
  console.error = error
  process.removeAllListeners('unhandledRejection')
  for (const listener of before) process.on('unhandledRejection', listener)
  assert.deepEqual(seen, [])
})

test('a reply that reaches the disk just after the turn ended is still the one that is read', async (t) => {
  const h = await running(t)
  await planning(h)
  const keys = [`canvas_r_${plan(h).id}`, h.currentKey('a')]
  h.deps.pause = async () => { for (const key of keys) h.replies.set(key, '要用哪一種編碼？') }
  for (const key of keys) await says(h, key, '我先看過專案了。')
  assert.equal(plan(h).waiting?.kind, 'question')
  assert.equal(h.task('a').waiting?.kind, 'question')
  assert.equal(h.log.delivered.length, 0, 'nobody is reminded of what they just did')
})

test('a question asked while a background shell runs is heard; anything else waits for the shell (AC-9)', async (t) => {
  const h = await running(t)
  await planning(h)
  const keys = [`canvas_r_${plan(h).id}`, h.currentKey('a')]
  const waits = () => [plan(h).waiting?.kind, h.task('a').waiting?.kind]
  for (const key of keys) {
    h.replies.set(key, '開發伺服器起來了，等它編譯完。')
    await h.turnEnds(key, { background: 1 })
  }
  assert.deepEqual(waits(), [undefined, undefined])
  for (const key of keys) {
    h.replies.set(key, '開發伺服器起來了。要用哪一種編碼？')
    await h.turnEnds(key, { background: 1 })
  }
  assert.deepEqual(waits(), ['question', 'question'])
})

test('a turn that ended behind a server left running is followed up after a while (AC-13)', async (t) => {
  const h = await running(t)
  await planning(h)
  const keys = [`canvas_r_${plan(h).id}`, h.currentKey('a')]
  const rest = async (minutes) => {
    h.setNow(h.deps.now() + minutes * 60_000)
    await h.engine.checkSessions()
    await h.settle()
  }
  const stops = async () => { for (const key of keys) { h.replies.set(key, '開發伺服器開著，都驗過了。'); await h.turnEnds(key, { background: 1 }) } }
  await stops()
  await rest(5)
  assert.equal(h.log.delivered.length, 0, 'it may still be waiting for what it started')
  await rest(15)
  assert.equal(h.log.delivered.length, 2)
  await stops()
  await rest(20)
  assert.deepEqual([plan(h).waiting?.kind, h.task('a').waiting?.kind], ['no_report', 'no_report'])
})

test('a dialog closed in the terminal does not leave the page waiting for it', async (t) => {
  const h = await running(t)
  await planning(h)
  for (const key of [`canvas_r_${plan(h).id}`, h.currentKey('a')]) {
    const a = { state: 'waiting', waitingFor: 'permission', at: h.deps.now(), request: { id: 'one', tool: 'Bash', text: 'npm ls' } }
    h.activity.set(key, a)
    h.engine.onActivity(key, a)
    h.replies.set(key, '好，先不裝。要改用內建的嗎？')
    await h.turnEnds(key)
  }
  assert.equal(plan(h).waiting.kind, 'question')
  assert.equal(h.task('a').waiting.kind, 'question')
})

test('the kind cannot be changed under an open dialog: the agent could not be told', async (t) => {
  const h = await harness(t)
  const { id } = await planning(h)
  const a = { state: 'waiting', waitingFor: 'permission', at: 5000, request: { id: 'one', tool: 'Bash', text: 'npm ls' } }
  h.activity.set(`canvas_r_${id}`, a)
  h.engine.onActivity(`canvas_r_${id}`, a)
  await assert.rejects(h.engine.setResearchKind(id, 'bug'), { code: 'TARGET_BLOCKED' })
  assert.equal(plan(h).waiting.request.id, 'one')
})

test('tasks that wait on each other go back to the agent, and cannot be confirmed (AC-33)', async (t) => {
  const h = await harness(t)
  const both = [{ key: 'a', title: 'backend', after: ['b'], criteria: ['AC-1'] }, { key: 'b', title: 'ui', after: ['a'], criteria: ['AC-1'] }]
  const { id } = await plannedFeature(h, { tasks: both })
  assert.match((await h.engine.researchDone(id)).problems.join(), /互相等待，沒有一張能開始：「backend」、「ui」/)

  // Made by the person, in the split editor.
  fs.writeFileSync(path.join(h.deps.researchDir(id), 'tasks.json'), JSON.stringify({ tasks: both.map((x) => ({ ...x, after: [] })) }))
  await h.engine.researchDone(id)
  await assert.rejects(h.engine.confirmResearch(id, both), { code: 'WAITING_RING' })
  const [a, b] = await h.engine.confirmResearch(id, [{ ...both[0], after: [] }, both[1]])
  assert.throws(() => h.engine.editTask(a.id, { after: [b.id] }), { code: 'WAITING_RING' })
})

test('a plan whose attached files are gone can still be confirmed', async (t) => {
  const h = await harness(t)
  const { id } = await plannedFeature(h)
  h.setState({ ...h.state(), researches: h.state().researches.map((r) => ({ ...r, attachments: ['x-shot.png'] })) })
  await h.engine.researchDone(id)
  assert.equal((await h.engine.confirmResearch(id, plan(h).proposals)).length, 1)
})

test('a plan that stops short is told once what is missing, then the person hears both of its replies', async (t) => {
  const h = await harness(t)
  const { id } = await planning(h)
  const key = `canvas_r_${id}`
  h.engine.reportKind(id, 'feature')
  await says(h, key, '我先看過專案了。')
  assert.equal(plan(h).status, 'researching')
  assert.match(h.log.delivered.at(-1).text, /還缺：[\s\S]*缺少 spec\.md[\s\S]*VF canvas research done/)
  assert.equal(h.log.notes.length, 0)

  await says(h, key, '如上。')
  assert.equal(plan(h).waiting.kind, 'no_report')
  assert.match(plan(h).waiting.reason, /缺少 spec\.md/)
  assert.equal(plan(h).waiting.message, '我先看過專案了。\n\n如上。')
  assert.equal(h.log.delivered.length, 1, 'told once, not again')

  await h.engine.decideResearch(id, 'go_on')
  assert.equal(plan(h).status, 'researching')
  assert.match(h.log.delivered.at(-1).text, /接著完成剛才的規劃/)
})

test('a turn that ended before the last thing the agent was told is not its answer', async (t) => {
  const h = await harness(t)
  const { id } = await planning(h)
  h.engine.onActivity(`canvas_r_${id}`, { state: 'waiting', waitingFor: 'input', at: plan(h).askedAt - 1 })
  await h.settle()
  assert.equal(plan(h).status, 'researching')
  assert.equal(h.log.delivered.length, 0)
})

test('a plan that asks for a permission is answered from the page, and only the dialog that was read (AC-9)', async (t) => {
  const h = await harness(t)
  const { id } = await planning(h)
  const key = `canvas_r_${id}`
  const asks = (request) => {
    const a = { state: 'waiting', waitingFor: 'permission', at: 99_999, ...(request ? { request } : {}) }
    h.activity.set(key, a)
    h.engine.onActivity(key, a)
  }
  asks({ id: 'one', tool: 'Bash', text: 'npm ls' })
  assert.equal(plan(h).waiting.kind, 'permission')
  await assert.rejects(h.engine.decideResearch(id, 'allow', { requestId: 'zero' }), { code: 'STALE_PROMPT' })
  assert.equal(h.log.keys.length, 0)
  await h.engine.decideResearch(id, 'allow', { requestId: 'one' })
  assert.deepEqual(h.log.keys.at(-1), { key, data: '\r' })
  assert.equal(plan(h).status, 'researching')

  asks({ id: 'two', tool: 'Bash', text: 'rm -rf /' })
  await h.engine.decideResearch(id, 'deny', { note: '只能讀' })
  assert.deepEqual(h.log.keys.at(-1), { key, data: '\x1b' })
  assert.match(h.log.delivered.at(-1).text, /只能讀/)

  // One nobody can name is answered in the terminal.
  asks(null)
  await assert.rejects(h.engine.decideResearch(id, 'allow'), { code: 'UNKNOWN_PROMPT' })
})

test('an answer finds a plan whose session has ended: Claude in its conversation, Codex from the beginning (AC-17)', async (t) => {
  for (const agent of ['claude', 'codex']) {
    const h = await harness(t)
    const { id } = await planning(h, { agent })
    const key = `canvas_r_${id}`
    await says(h, key, '要哪一種？')
    h.alive.clear()
    await h.engine.decideResearch(id, 'reply', { note: '第一種' })
    const again = specOf(h.log.starts.at(-1))
    assert.equal(h.log.starts.length, 2)
    assert.equal(again.resume, agent === 'claude')
    if (agent === 'claude') {
      assert.match(again.resumePrompt, /第一種/)
      assert.equal(h.log.delivered.length, 0)
    } else {
      assert.equal(again.resumePrompt, undefined)
      assert.match(again.prompt, /匯出月報[\s\S]*第一種/, 'in its first message: typing into a CLI that is still starting can be lost')
      assert.equal(h.log.delivered.length, 0)
    }
  }
})

test('the kind the person chose is not judged again (AC-5)', async (t) => {
  const h = await harness(t)
  const { id } = await h.engine.submit({ text: '搜尋很慢', projectPath: h.projectPath, agent: 'claude', kind: 'investigation' })
  assert.match(specOf(h.log.starts[0]).prompt, /類型：調查（使用者指定）/)
  h.engine.reportKind(id, 'bug', '看起來像 bug')
  assert.equal(plan(h).kind, 'investigation')
})

test('attached files reach the plan and every step, and outlive the plan (AC-4)', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW())] })
  const { id } = await h.engine.submit({
    text: '照截圖改', projectPath: h.projectPath, agent: 'claude',
    attachments: [{ name: 'shot.png', mime: 'image/png', dataBase64: Buffer.from('png').toString('base64') }],
  })
  const [name] = plan(h).attachments
  assert.match(name, /-shot\.png$/)
  const file = path.join(h.deps.researchDir(id), 'attachments', name)
  assert.equal(fs.readFileSync(file, 'utf8'), 'png')
  assert.ok(specOf(h.log.starts[0]).prompt.includes(`- ${file}`))

  h.engine.reportKind(id, 'feature')
  const dir = h.deps.researchDir(id)
  fs.writeFileSync(path.join(dir, 'spec.md'), FEATURE_SPEC)
  fs.writeFileSync(path.join(dir, 'plan.md'), '# plan')
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks: [{ key: 'a', title: 'export', loop: 'one', criteria: ['AC-1'] }] }))
  writeScope(h, id)
  await h.engine.researchDone(id)
  const [task] = await h.engine.confirmResearch(id, plan(h).proposals, { start: true })
  await h.settle()
  await h.engine.deleteResearch(id)
  const own = path.join(h.deps.taskDir(task.id), 'attachments', name)
  assert.equal(fs.readFileSync(own, 'utf8'), 'png')
  const step = specOf(h.log.starts.at(-1))
  assert.ok(step.prompt.includes(`- ${own}`))
  assert.ok(step.readDirs.includes(path.join(h.deps.taskDir(task.id), 'attachments')))
})

test('project files that changed meanwhile are the person\'s to accept, and planning goes on from there', async (t) => {
  const h = await harness(t)
  const { id } = await plannedFeature(h)
  await writeFile(h.projectPath, 'notes.txt', 'mine')
  await h.engine.researchDone(id)
  assert.equal(plan(h).waiting.kind, 'files_changed')
  assert.deepEqual(plan(h).waiting.files, ['notes.txt'])
  await h.engine.decideResearch(id, 'go_on')
  assert.equal(plan(h).status, 'awaiting_confirm', 'what it had written was complete')
  assert.equal(h.log.delivered.length, 0)
})

test('changing what a finished investigation is for starts its ended session again', async (t) => {
  const h = await harness(t)
  const { id } = await planning(h)
  h.engine.reportKind(id, 'investigation')
  fs.writeFileSync(path.join(h.deps.researchDir(id), 'conclusion.md'), '## 結論\nx\n## 證據\n`a.ts:1`\n## 排除了哪些可能\nx\n## 還不確定的部分\nx\n')
  await h.engine.researchDone(id)
  assert.equal(plan(h).status, 'concluded')
  assert.deepEqual(h.log.notes.at(-1), { kind: 'ready', id, waiting: undefined })
  h.alive.clear()
  await h.engine.setResearchKind(id, 'bug')
  assert.equal(plan(h).status, 'researching')
  assert.match(specOf(h.log.starts.at(-1)).resumePrompt, /類型改成「Bug 修正」/)
})

test('an answer that could not be sent puts the plan back, but never over something that happened meanwhile', async (t) => {
  const h = await harness(t)
  const { id, key } = await plannedFeature(h)
  fs.rmSync(path.join(h.deps.researchDir(id), 'plan.md'))
  await says(h, key, '要哪一種？')
  const deliver = h.deps.deliver
  h.deps.deliver = async () => { throw new Error('the input box still holds unsent text') }
  await assert.rejects(h.engine.decideResearch(id, 'reply', { note: '第一種' }), /unsent/)
  assert.equal(plan(h).waiting.kind, 'question')

  h.deps.deliver = async () => {
    // Answered in the terminal while the message waited its turn.
    fs.writeFileSync(path.join(h.deps.researchDir(id), 'plan.md'), '# plan')
    await h.engine.researchDone(id)
    throw new Error('the input box still holds unsent text')
  }
  await assert.rejects(h.engine.decideResearch(id, 'reply', { note: '第一種' }), /unsent/)
  assert.equal(plan(h).status, 'awaiting_confirm')
  assert.equal(plan(h).proposals.length, 1)
  h.deps.deliver = deliver
})

// --------------------------------------------------------------------- steps

test('a step that forgot to commit is sent back to do it, and hands off without the person (AC-12)', async (t) => {
  const h = await running(t)
  const key = h.currentKey('a')
  await writeFile(h.task('a').worktreePath, 'src/a.ts', '1')
  await handsOff(h)
  assert.equal(h.task('a').status, 'running')
  assert.equal(h.task('a').waiting, undefined)
  assert.equal(h.log.delivered.at(-1).key, key)
  assert.match(h.log.delivered.at(-1).text, /這個步驟沒有 commit[\s\S]*worktree 還有沒 commit 的變更[\s\S]*- src\/a\.ts/)

  await commitIn(h.task('a').worktreePath, 'src/a.ts', '2')
  // The report it already wrote still stands.
  h.bare.report(key, {})
  await h.turnEnds(key)
  assert.equal(h.task('a').placement.index, 1)
  assert.equal(h.task('a').runs[0].result, 'done')
  assert.equal(h.log.notes.length, 0)
})

test('treating a step as done and looking again keep its session: 重新檢查 never runs it from the start', async (t) => {
  const h = await running(t, { nodes: [makeNode('verify', 'v'), makeNode('finish', 'f')] })
  const key = h.currentKey('a')
  const { worktreePath } = h.task('a')
  await writeFile(worktreePath, 'oops.txt', 'x')
  for (let i = 0; i < 2; i += 1) await says(h, key, '做好了。')
  await h.engine.decide('a', 'treat_done')
  assert.equal(h.task('a').waiting.kind, 'check_failed')
  fs.rmSync(path.join(worktreePath, 'oops.txt'))
  await h.engine.decide('a', 'retry')
  await h.settle()
  assert.equal(h.task('a').runs.length, 1)
  assert.equal(h.log.starts.length, 1)
})

test('a step is not blamed for what an earlier one left uncommitted, nor told to remove it', async (t) => {
  const h = await running(t)
  const { worktreePath } = h.task('a')
  await commitIn(worktreePath, 'src/a.ts', '1')
  await writeFile(worktreePath, 'src/a.ts', 'and more, not committed')
  await writeFile(worktreePath, 'src/新檔案.ts', 'the first step forgot it')
  for (let i = 0; i < 3; i += 1) await handsOff(h)
  assert.deepEqual(h.task('a').waiting.files, ['src/a.ts', 'src/新檔案.ts'])
  await h.engine.decide('a', 'force')
  assert.equal(h.task('a').placement.index, 1)

  await writeFile(worktreePath, 'src/mine.ts', 'written by the read-only step')
  await handsOff(h, 'a', { verdict: 'pass', report: 'AC-1: pass｜fine' })
  assert.deepEqual(h.task('a').waiting.files, ['src/mine.ts'])
  await h.engine.decide('a', 'fix')
  assert.match(h.log.delivered.at(-1).text, /只處理你在這一步改的檔案/)
  assert.ok(!h.log.delivered.at(-1).text.includes('src/a.ts'))

  // Running the step again does not make its own doing an earlier one's.
  await handsOff(h, 'a', { verdict: 'pass', report: 'AC-1: pass｜fine' })
  assert.equal(h.task('a').waiting.kind, 'check_failed')
  h.unwritten.add(h.task('a').runs.at(-1).sessionId)
  h.alive.clear()
  await h.engine.decide('a', 'fix')
  await h.settle()
  assert.equal(h.task('a').runs.length, 3)
  await handsOff(h, 'a', { verdict: 'pass', report: 'AC-1: pass｜fine' })
  assert.deepEqual(h.task('a').waiting?.files, ['src/mine.ts'])
  fs.rmSync(path.join(worktreePath, 'src/mine.ts'))
  await h.engine.decide('a', 'retry')
  assert.equal(h.task('a').placement.index, 2)
})

test('what the person changed in the worktree is never held against a step, nor undone by it (AC-35)', async (t) => {
  const TEST = 'test/bug.test.mjs'
  const nodes = [
    makeNode('reproduce', 'r', 'claude', { checks: ['commit'] }),
    makeNode('implement', 'i'),
    makeNode('verify', 'v', 'claude', { sendBack: { to: 'i', max: 1 } }),
    makeNode('watch_pr', 'w', 'claude', { checks: [] }),
    makeNode('finish', 'f'),
  ]
  const h = await running(t, { nodes })
  const { worktreePath: wt } = h.task('a')
  const starts = (id) => h.task('a').runs.filter((r) => r.nodeId === id).length
  await commitIn(wt, TEST, 'a wrong test')
  await handsOff(h)
  assert.deepEqual(h.task('a').placement.locks[0].files, [TEST])

  // Stopped, the locked test put right by hand, once committed and once not.
  await h.engine.stopLoop('a')
  await commitIn(wt, TEST, 'put right')
  await writeFile(wt, TEST, 'and once more')
  await h.engine.continueTask('a')
  await h.settle()
  await commitIn(wt, 'src/a.ts', '1')
  await handsOff(h)
  assert.equal(starts('i'), 2, 'not sent back to undo it')
  assert.equal(h.task('a').placement.index, 2)

  // Out of rounds, and changed again before it gets another.
  const fails = { verdict: 'fail', report: 'AC-1: fail｜no' }
  await handsOff(h, 'a', fails)
  await commitIn(wt, 'src/a.ts', '2')
  await handsOff(h)
  await handsOff(h, 'a', { ...fails, report: 'AC-1: fail｜still no' })
  assert.ok(['rounds_exhausted', 'repeated_failure'].includes(h.task('a').waiting?.kind))
  await commitIn(wt, TEST, 'the test was wrong after all')
  await h.engine.decide('a', 'more')
  await commitIn(wt, 'src/a.ts', '3')
  const before = starts('i')
  await handsOff(h)
  assert.equal(starts('i'), before)
  await handsOff(h, 'a', { verdict: 'pass', report: 'AC-1: pass｜fine' })
  assert.equal(h.task('a').placement.index, 3)

  // Between two events of the PR.
  await h.settle()
  h.log.watching.at(-1).onEvent({ event: 'checks', pr: 7, reason: 'lint' })
  await h.settle()
  await handsOff(h)
  await commitIn(wt, TEST, 'asked for in the review')
  h.log.watching.at(-1).onEvent({ event: 'checks', pr: 7, reason: 'lint again' })
  await h.settle()
  await handsOff(h)
  assert.equal(starts('w'), 1, JSON.stringify(h.task('a').waiting))
  assert.ok(h.task('a').runs.at(-1).idleAt, 'handled, and back to watching')
})

test('a stopped task the night takes on keeps what the person changed as well (AC-35)', async (t) => {
  const nodes = [makeNode('reproduce', 'r', 'claude', { checks: ['commit'] }), makeNode('implement', 'i'), makeNode('finish', 'f')]
  const h = await running(t, { nodes })
  const { worktreePath: wt } = h.task('a')
  await commitIn(wt, 'test/bug.test.mjs', 'a wrong test')
  await handsOff(h)
  await h.engine.stopLoop('a')
  await commitIn(wt, 'test/bug.test.mjs', 'put right')
  h.setNow(new Date(2026, 6, 1, 23).getTime())
  await h.engine.night.add('a')
  await h.engine.night.checksDone()
  await h.settle()
  h.engine.night.start()
  await h.settle()
  assert.equal(h.task('a').status, 'running', JSON.stringify(h.task('a').waiting))
  await commitIn(wt, 'src/a.ts', '1')
  await handsOff(h)
  assert.equal(h.task('a').status, 'done', 'not sent back to undo it')
})

test('a step that cannot finish its loose ends stops after two tries, and the person can send it back again (AC-12)', async (t) => {
  const h = await running(t)
  for (let i = 0; i < 3; i += 1) await handsOff(h)
  assert.equal(h.log.delivered.length, 2)
  assert.equal(h.task('a').waiting.kind, 'check_failed')
  assert.equal(h.task('a').runs.length, 1)

  // Looking again asks nobody; asking the agent starts the count over.
  await h.engine.decide('a', 'retry')
  await h.settle()
  assert.equal(h.task('a').waiting.kind, 'check_failed')
  assert.equal(h.log.delivered.length, 2)
  await h.engine.decide('a', 'fix')
  assert.equal(h.task('a').status, 'running')
  assert.match(h.log.delivered.at(-1).text, /- 這個步驟沒有 commit/)
  await handsOff(h)
  assert.equal(h.log.delivered.length, 4)
})

test('an agent that wakes up by itself does not start the count over: nobody is there to stop it at night', async (t) => {
  const h = await running(t)
  const key = h.currentKey('a')
  for (let i = 0; i < 3; i += 1) await handsOff(h)
  assert.equal(h.log.delivered.length, 2)
  h.engine.onActivity(key, { state: 'working', at: h.task('a').waiting.at + 5 })
  assert.equal(h.task('a').status, 'running')
  await handsOff(h)
  assert.equal(h.task('a').waiting.kind, 'check_failed')
  assert.equal(h.log.delivered.length, 2)
})

test('a message to a step that could not be sent leaves what happened meanwhile alone', async (t) => {
  const h = await running(t)
  const key = h.currentKey('a')
  await says(h, key, '要用哪個 API？')
  h.deps.deliver = async () => {
    const a = { state: 'waiting', waitingFor: 'permission', at: 99_999, request: { id: 'x', tool: 'Bash', text: 'ls' } }
    h.activity.set(key, a)
    h.engine.onActivity(key, a)
    throw new Error('the agent is on a permission dialog')
  }
  await assert.rejects(h.engine.decide('a', 'reply', { note: 'v2' }), /permission dialog/)
  assert.equal(h.task('a').waiting.kind, 'permission', 'the dialog that is open now is the one to answer')
})

test('a step that forgets to report is reminded once; its first words are kept (AC-13)', async (t) => {
  const h = await running(t)
  const key = h.currentKey('a')
  await says(h, key, '匯出按鈕做好了。')
  assert.equal(h.task('a').status, 'running')
  assert.deepEqual(h.log.delivered, [{ key, text: REMIND_MESSAGE }])
  await says(h, key, '都完成了。')
  assert.equal(h.task('a').waiting.kind, 'no_report')
  assert.equal(h.task('a').waiting.message, '匯出按鈕做好了。\n\n都完成了。')

  // An answer starts a new exchange: forgetting again is reminded again.
  await h.engine.decide('a', 'reply', { note: '那就回報' })
  await says(h, key, '好。')
  assert.equal(h.task('a').status, 'running')
  assert.equal(h.log.delivered.at(-1).text, REMIND_MESSAGE)
})

test('a project no PR can be opened for stops before the PR step, and can finish without one (AC-14)', async (t) => {
  const nodes = [makeNode('implement', 'i', 'claude', { checks: [] }), makeNode('open_pr', 'p'), makeNode('watch_pr', 'w'), makeNode('retro', 'r'), makeNode('finish', 'f')]
  const h = await running(t, { nodes })
  h.log.pushProblem = '這個專案沒有 GitHub remote，開不了 PR'
  await commitIn(h.task('a').worktreePath, 'src/a.ts', '1')
  await handsOff(h)
  assert.equal(h.task('a').waiting.kind, 'pr_blocked')
  assert.match(h.task('a').waiting.reason, /沒有 GitHub remote/)
  assert.equal(h.log.starts.length, 1, 'no agent is asked to try')

  await h.engine.decide('a', 'retry')
  await h.settle()
  assert.equal(h.task('a').waiting.kind, 'pr_blocked')
  const { branch, worktreePath } = h.task('a')
  await h.engine.decide('a', 'finish')
  assert.equal(h.task('a').placement.nodes[h.task('a').placement.index].id, 'r', 'the steps after the PR still run')
  await handsOff(h)
  assert.equal(h.task('a').status, 'done')
  assert.ok(!fs.existsSync(worktreePath))
  assert.ok((await git(h.projectPath, 'branch', '--list', branch)).includes(branch))
})

test('finishing without a PR is offered where a PR is the trouble, nowhere else (AC-14)', async (t) => {
  const h = await running(t)
  for (let i = 0; i < 3; i += 1) await handsOff(h)
  await assert.rejects(h.engine.decide('a', 'finish'), { code: 'INVALID_ACTION' })

  const nodes = [makeNode('open_pr', 'p'), makeNode('watch_pr', 'w'), makeNode('finish', 'f')]
  const pr = await running(t, { nodes })
  pr.deps.prStatus = async () => null
  for (let i = 0; i < 3; i += 1) await handsOff(pr)
  assert.equal(pr.task('a').waiting.kind, 'check_failed')
  await pr.engine.decide('a', 'finish')
  assert.equal(pr.task('a').status, 'done')
  assert.deepEqual(pr.task('a').runs.map((r) => [r.nodeId, r.result]), [['p', 'skipped'], ['w', 'skipped'], ['f', 'done']])
  const steps = stepsOf({ kind: 'task', id: 'a', task: pr.task('a') }, [])
  assert.deepEqual(steps.map((s) => s.state), ['skipped', 'skipped'], 'a step passed over does not read as done')
})

test('finishing never throws away what was not committed: the worktree stays until the person deals with it', async (t) => {
  const h = await running(t, { nodes: [makeNode('open_pr', 'p'), makeNode('finish', 'f')] })
  h.deps.prStatus = async () => null
  const { worktreePath, branch } = h.task('a')
  await writeFile(worktreePath, 'src/left.ts', '1')
  for (let i = 0; i < 3; i += 1) await handsOff(h)
  await h.engine.decide('a', 'finish')
  assert.equal(h.task('a').status, 'done')
  assert.equal(fs.readFileSync(path.join(worktreePath, 'src/left.ts'), 'utf8'), '1')
  assert.equal(h.task('a').worktreePath, worktreePath, 'the page can still show it and open a shell there')
  await assert.rejects(h.engine.deleteTask('a'), /src\/left\.ts.*還沒 commit/)

  await commitIn(worktreePath, 'src/left.ts', '1')
  await h.engine.deleteTask('a')
  assert.ok(!fs.existsSync(worktreePath))
  assert.ok((await git(h.projectPath, 'branch', '--list', branch)).includes(branch))
})

// ------------------------------------------------------------------ sessions

test('after a host restart a step goes on in its own conversation, three times at most (AC-15)', async (t) => {
  const h = await running(t)
  const key = h.currentKey('a')
  const first = specOf(h.log.starts[0])
  for (let i = 0; i < 3; i += 1) {
    h.alive.clear()
    await h.engine.resume()
    await h.settle()
    assert.equal(h.task('a').status, 'running')
    const again = specOf(h.log.starts.at(-1))
    assert.equal(h.log.starts.at(-1).key, key)
    assert.equal(again.resume, true)
    assert.equal(again.sessionId, first.sessionId)
    assert.match(again.resumePrompt, /接回同一個對話[\s\S]*不要從頭重來/)
  }
  assert.equal(h.task('a').runs.length, 1, 'still the same run')
  h.alive.clear()
  await h.engine.resume()
  await h.settle()
  assert.equal(h.task('a').waiting.kind, 'session_lost')

  // The person sending it on starts the count over.
  await h.engine.decide('a', 'go_on')
  assert.equal(h.task('a').status, 'running')
  h.alive.clear()
  await h.engine.resume()
  assert.equal(h.task('a').status, 'running')
})

test('a step that had reported when the host ended is handed off, not run again (AC-15)', async (t) => {
  const h = await running(t)
  const key = h.currentKey('a')
  await commitIn(h.task('a').worktreePath, 'src/a.ts', '1')
  h.engine.report(key, {})
  h.alive.clear()
  await h.engine.resume()
  await h.settle()
  assert.equal(h.task('a').placement.index, 1)
  assert.equal(h.log.starts.filter((s) => s.key === key).length, 1)
})

test('what waited for the person when the host ended still takes the answer; a dialog that is gone is asked again (AC-15, AC-17)', async (t) => {
  const h = await running(t)
  const key = h.currentKey('a')
  await says(h, key, '要用哪個 API？')
  h.alive.clear()
  await h.engine.resume()
  assert.equal(h.task('a').waiting.kind, 'question')
  assert.equal(h.log.starts.length, 1)
  await h.engine.decide('a', 'reply', { note: 'v2' })
  assert.match(specOf(h.log.starts.at(-1)).resumePrompt, /v2/)

  h.engine.onActivity(key, { state: 'waiting', waitingFor: 'permission', at: 99_999, request: { id: 'x', tool: 'Bash', text: 'ls' } })
  assert.equal(h.task('a').waiting.kind, 'permission')
  h.alive.clear()
  await h.engine.resume()
  assert.equal(h.task('a').status, 'running')
  assert.equal(h.task('a').waiting, undefined)
  assert.equal(h.log.starts.length, 3)
})

test('Codex has no conversation to go on with: an answer runs the step again with what was said (AC-17)', async (t) => {
  const h = await running(t, { nodes: [makeNode('implement', 'i', 'codex'), makeNode('finish', 'f')] })
  await says(h, h.currentKey('a'), '要用哪個 API？')
  h.alive.clear()
  await h.engine.decide('a', 'reply', { note: '用 v2' })
  await h.settle()
  assert.equal(h.task('a').runs.length, 2)
  const again = specOf(h.log.starts.at(-1))
  assert.equal(again.resume, undefined)
  assert.match(again.prompt, /要用哪個 API？[\s\S]*用 v2/)
})

test('planning goes on after a host restart, from the beginning when nothing was written down (AC-15)', async (t) => {
  const h = await harness(t)
  const { id } = await planning(h)
  h.alive.clear()
  await h.engine.resume()
  assert.match(specOf(h.log.starts.at(-1)).resumePrompt, /接著完成剛才的規劃/)
  assert.equal(plan(h).status, 'researching')

  h.unwritten.add(plan(h).sessionId)
  h.alive.clear()
  await h.engine.resume()
  const fresh = specOf(h.log.starts.at(-1))
  assert.equal(fresh.resume, false)
  assert.match(fresh.prompt, /匯出月報/)

  h.alive.clear()
  await h.engine.resume()
  h.alive.clear()
  await h.engine.resume()
  assert.equal(plan(h).waiting.kind, 'session_lost')
  assert.equal(h.log.starts.length, 4)
  assert.deepEqual(h.log.notes, [{ kind: 'waiting', id, waiting: 'session_lost' }])
})

test('an assessment comes back in its conversation, or from the beginning with everything that was said (AC-15)', async (t) => {
  const h = await running(t)
  await h.engine.adjust('a', '也要 AC-2')
  h.alive.delete('canvas_a_a_1')
  await h.engine.resume()
  assert.equal(specOf(h.log.starts.at(-1)).resume, true)

  h.unwritten.add(h.task('a').adjustment.sessionId)
  h.alive.delete('canvas_a_a_1')
  await h.engine.resume()
  const fresh = specOf(h.log.starts.at(-1))
  assert.equal(fresh.resume, false)
  assert.match(fresh.prompt, /也要 AC-2[\s\S]*接著完成這次評估/)
})

test('an agent that ends by itself stops the task at once; going on keeps the conversation, running again starts a new one (AC-16)', async (t) => {
  const h = await running(t)
  const key = h.currentKey('a')
  h.replies.set(key, '寫到一半')
  h.activity.set(key, { state: 'working', at: h.deps.now() })
  h.alive.delete(key)
  await h.engine.sessionEnded(key)
  assert.equal(h.task('a').waiting.kind, 'session_lost')
  assert.match(h.task('a').waiting.reason, /的 session 結束了，還沒回報結果/)
  assert.equal(h.task('a').waiting.message, '寫到一半')
  assert.deepEqual(h.log.notes.at(-1), { kind: 'waiting', id: 'a', waiting: 'session_lost' })
  await h.engine.decide('a', 'go_on')
  assert.equal(h.log.starts.at(-1).key, key)
  assert.equal(specOf(h.log.starts.at(-1)).sessionId, specOf(h.log.starts[0]).sessionId)

  h.alive.delete(key)
  await h.engine.sessionEnded(key)
  await h.engine.decide('a', 'retry')
  assert.notEqual(h.currentKey('a'), key)
  assert.equal(h.task('a').runs.length, 2)
})

test('the engine ending a session is not an agent ending by itself', async (t) => {
  const h = await running(t)
  const key = h.currentKey('a')
  await commitIn(h.task('a').worktreePath, 'src/a.ts', '1')
  // tmux tells of every end, the engine's own kills too.
  const kill = h.deps.killSession
  h.deps.killSession = async (k) => { await kill(k); void h.engine.sessionEnded(k) }
  await handsOff(h)
  assert.equal(h.task('a').placement.index, 1)
  assert.equal(h.task('a').status, 'running')
  await h.engine.sessionEnded(key)
  assert.equal(h.task('a').waiting, undefined)
  await h.engine.stopLoop('a')
  await h.settle()
  assert.equal(h.task('a').status, 'confirmed')
  assert.equal(h.log.notes.length, 0)
})

test('an end nobody heard is found by the clock, and nothing alive is touched (AC-16)', async (t) => {
  const h = await running(t)
  const { id } = await planning(h)
  await h.engine.checkSessions()
  assert.equal(h.log.notes.length, 0)
  h.alive.clear()
  await h.engine.checkSessions()
  assert.equal(h.task('a').waiting.kind, 'session_lost')
  assert.equal(plan(h).waiting.kind, 'session_lost')
  await h.engine.decideResearch(id, 'go_on')
  assert.equal(specOf(h.log.starts.at(-1)).resume, true)
  await h.engine.checkSessions()
  assert.equal(plan(h).status, 'researching')
})

test('an agent that never says anything is at a screen only the person can answer (AC-32)', async (t) => {
  const h = await running(t)
  await planning(h)
  const key = h.currentKey('a')
  const later = async (seconds) => {
    h.setNow(h.deps.now() + seconds * 1000)
    await h.engine.checkSessions()
  }
  await later(60)
  assert.equal(h.task('a').waiting, undefined, 'a slow start is not trouble')
  await later(60)
  for (const w of [h.task('a').waiting, plan(h).waiting]) {
    assert.equal(w.kind, 'permission')
    assert.equal(w.request, undefined, 'nobody can press 允許 for a screen that cannot be read')
    assert.match(w.reason, /信任.*登入/)
  }
  const told = h.log.notes.length
  await later(60)
  assert.equal(h.log.notes.length, told, 'said once')

  // Answered in the terminal: the first sign of work clears it, and quiet work later on is not a stuck start.
  for (const k of [key, `canvas_r_${plan(h).id}`]) {
    const a = { state: 'working', at: h.deps.now() }
    h.activity.set(k, a)
    h.engine.onActivity(k, a)
  }
  assert.equal(h.task('a').status, 'running')
  assert.equal(plan(h).status, 'researching')
  await later(600)
  assert.equal(h.task('a').waiting, undefined)
  assert.equal(plan(h).waiting, undefined)
})

test('an agent in the middle of a long command is not taken for one that never started (AC-32)', async (t) => {
  const h = await harness(t)
  const { id } = await planning(h)
  const key = `canvas_r_${id}`
  const a = { state: 'working', tool: 'Task', at: h.deps.now() }
  h.activity.set(key, a)
  h.engine.onActivity(key, a)
  await h.engine.continueResearch(id, '也要支援 xlsx')
  h.setNow(h.deps.now() + 600_000)
  await h.engine.checkSessions()
  assert.equal(plan(h).status, 'researching')
  assert.equal(h.log.notes.length, 0)
})

test('at night a machine that is not signed in stops the starting instead of using up the list (AC-32)', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW())] })
  h.setNow(new Date(2026, 6, 1, 23).getTime())
  const ids = ['a', 'b', 'c', 'd', 'e', 'g']
  for (const id of ids) {
    h.addTask(id, { suggestedLoop: 'one' })
    await h.engine.night.add(id)
  }
  await h.engine.night.checksDone()
  await h.settle()
  h.engine.night.start()
  await h.settle()
  for (let i = 0; i < 6; i += 1) {
    h.setNow(h.deps.now() + 100_000)
    await h.engine.checkSessions()
    await h.settle()
  }
  assert.match(h.state().shift.stopped, /沒有動靜/)
  assert.ok(ids.filter((id) => h.task(id).status === 'queued').length >= 2, 'the rest keep their place')
})

test('at night an agent that quits as soon as it starts stops the starting too', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW())] })
  h.setNow(new Date(2026, 6, 1, 23).getTime())
  const ids = ['a', 'b', 'c', 'd', 'e', 'g']
  for (const id of ids) {
    h.addTask(id, { suggestedLoop: 'one' })
    await h.engine.night.add(id)
  }
  await h.engine.night.checksDone()
  await h.settle()
  // Not installed, a broken configuration: it is gone before it wrote a word.
  const { startSession } = h.deps
  h.deps.startSession = async (key, cwd, command) => {
    await startSession(key, cwd, command)
    h.unwritten.add(specOf({ command }).sessionId)
    h.alive.delete(key)
    setTimeout(() => void h.engine.sessionEnded(key), 0)
  }
  h.engine.night.start()
  for (let i = 0; i < 10; i += 1) await h.settle()
  assert.match(h.state().shift.stopped, /一啟動就結束/)
  assert.ok(ids.filter((id) => h.task(id).status === 'queued').length >= 2)
  assert.match(h.task('a').waiting.reason, /一啟動就結束.*登入/)
})

test('a step a restart ended is not taken for an agent that cannot start (AC-15)', async (t) => {
  const h = await harness(t, { templates: [loop('one', [makeNode('implement', 'i', 'codex'), makeNode('finish', 'f')])] })
  h.setNow(new Date(2026, 6, 1, 23).getTime())
  h.addTask('a', { suggestedLoop: 'one' })
  await h.engine.night.add('a')
  await h.engine.night.checksDone()
  await h.settle()
  h.engine.night.start()
  await h.settle()
  // A new host never followed the sessions of the last one.
  for (let i = 0; i < 2; i += 1) {
    h.alive.clear()
    h.activity.clear()
    await h.engine.resume()
    await h.settle()
  }
  assert.match(h.task('a').waiting.reason, /重新啟動過/)
  assert.deepEqual(h.state().shift.failures, [])
})

test('an agent that ends just before its host is left for the next host to bring back (AC-15)', async (t) => {
  const h = await running(t)
  const key = h.currentKey('a')
  h.activity.set(key, { state: 'working', at: h.deps.now() })
  let go
  h.deps.pause = () => new Promise((resolve) => { go = resolve })
  h.alive.delete(key)
  const told = h.engine.sessionEnded(key)
  h.engine.stopAll()
  go()
  await told
  assert.equal(h.task('a').status, 'running')
})

test('a store that fails during a restart does not switch the clock off for good', async (t) => {
  const h = await running(t)
  const { read } = h.deps
  h.deps.read = () => { throw new Error('EIO') }
  await assert.rejects(h.engine.resume(), /EIO/)
  h.deps.read = read
  h.alive.clear()
  await h.engine.checkSessions()
  assert.equal(h.task('a').waiting.kind, 'session_lost')
})

test('the clock leaves what a restart is still bringing back alone (AC-15)', async (t) => {
  const h = await harness(t, { templates: [loop('pr', [makeNode('review', 'r'), makeNode('open_pr', 'p'), makeNode('finish', 'f')]), loop('two', FLOW())] })
  h.addTask('a', { suggestedLoop: 'pr' })
  h.addTask('b', { suggestedLoop: 'two' })
  h.engine.place('a', 'pr')
  h.engine.place('b', 'two')
  await h.settle()
  h.engine.report(h.currentKey('a'), { verdict: 'pass' })
  h.alive.clear()
  let release
  h.deps.pushProblem = () => new Promise((resolve) => { release = () => resolve(null) })
  const coming = h.engine.resume()
  while (!release) await new Promise((r) => setTimeout(r, 5))
  await h.engine.checkSessions()
  assert.equal(h.log.notes.length, 0)
  release()
  await coming
  await h.settle()
  assert.equal(h.task('b').status, 'running')
})

test('a PR step brought back to a login screen is noticed like any other (AC-32)', async (t) => {
  const h = await harness(t)
  await git(h.projectPath, 'branch', 'fix-it')
  const { id } = await h.engine.submit({ text: 'https://github.com/o/r/pull/42 修 CI', projectPath: h.projectPath, agent: 'claude' })
  await h.settle()
  const key = h.currentKey(id)
  const a = { state: 'working', at: h.deps.now() }
  h.activity.set(key, a)
  h.engine.onActivity(key, a)
  h.alive.clear()
  await h.engine.resume()
  h.setNow(h.deps.now() + 100_000)
  await h.engine.checkSessions()
  assert.equal(h.task(id).waiting.silent, true)
})

test('an assessment stopped by a usage limit goes on after a restart and the reset', async (t) => {
  const h = await running(t)
  await h.engine.adjust('a', '也要 AC-2')
  const key = 'canvas_a_a_1'
  h.engine.onActivity(key, { state: 'waiting', waitingFor: 'quota', at: h.deps.now(), resetsAt: h.deps.now() + 1000 })
  h.alive.clear()
  await h.engine.resume()
  assert.equal(await h.engine.resumeQuota(key), 'done')
  assert.ok(h.alive.has(key))
  assert.equal(h.task('a').adjustment.status, 'assessing')
  assert.equal(h.task('a').adjustment.quotaWait, undefined)
})

test('one plan or task that cannot come back does not keep the others from it (AC-15)', async (t) => {
  const h = await running(t)
  await planning(h)
  h.addTask('b', { suggestedLoop: 'one' })
  h.engine.place('b', 'one')
  await h.settle()
  h.alive.clear()
  const { sessionAlive } = h.deps
  h.deps.sessionAlive = async (key) => {
    if (key.startsWith('canvas_r_') || key === 'canvas_n_a_1') throw new Error('tmux went away')
    return sessionAlive(key)
  }
  await h.engine.resume()
  assert.ok(h.alive.has('canvas_n_b_1'))
})

test('an agent without the CLI to report with is not told to report', async (t) => {
  const h = await running(t)
  h.deps.canWrite = async () => false
  await says(h, h.currentKey('a'), '做好了。')
  assert.equal(h.log.delivered.length, 0)
  assert.equal(h.task('a').waiting.kind, 'no_report')
})

test('at night an agent that ends by itself is sent on once without anybody (AC-16)', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW())] })
  h.setNow(new Date(2026, 6, 1, 23).getTime())
  h.addTask('a', { suggestedLoop: 'one' })
  await h.engine.night.add('a')
  await h.engine.night.checksDone()
  await h.settle()
  h.engine.night.start()
  await h.settle()
  const key = h.currentKey('a')
  h.alive.delete(key)
  await h.engine.sessionEnded(key)
  assert.equal(h.task('a').status, 'running')
  assert.equal(h.log.starts.at(-1).key, key)
  h.alive.delete(key)
  await h.engine.sessionEnded(key)
  assert.equal(h.task('a').waiting.kind, 'session_lost')
})

// ------------------------------------------------------------ the person's hand

test('a stopped task keeps its place and goes on from there with what the step had been told (AC-18)', async (t) => {
  const h = await running(t)
  await commitIn(h.task('a').worktreePath, 'src/a.ts', '1')
  await handsOff(h)
  h.engine.report(h.currentKey('a'), { verdict: 'fail', report: 'AC-1: fail｜少一欄' })
  await h.turnEnds(h.currentKey('a'))
  assert.equal(h.task('a').placement.index, 0)
  await h.engine.stopLoop('a')
  assert.equal(h.task('a').status, 'confirmed')
  assert.equal(h.task('a').placement, undefined)
  assert.equal(h.task('a').parked.index, 0)
  const runs = h.task('a').runs.length

  await h.engine.continueTask('a')
  await h.settle()
  assert.equal(h.task('a').parked, undefined)
  assert.equal(h.task('a').runs.length, runs + 1)
  assert.deepEqual(h.task('a').placement.rounds, { v: 1 })
  assert.match(specOf(h.log.starts.at(-1)).prompt, /退回的原因[\s\S]*少一欄/)

  await commitIn(h.task('a').worktreePath, 'src/a.ts', '2')
  await handsOff(h)
  await h.engine.stopLoop('a')
  await h.engine.continueTask('a')
  await h.settle()
  assert.equal(h.task('a').placement.index, 1, 'from 驗收, not from the first step')
  await assert.rejects(h.engine.continueTask('a'), { code: 'NOT_STOPPED' })
})

test('a task that waited on a stopped one goes on waiting once that goes on (AC-18)', async (t) => {
  const h = await running(t)
  h.addTask('b', { suggestedLoop: 'one', after: ['a'] })
  h.engine.place('b', 'one')
  await h.settle()
  await h.engine.stopLoop('a')
  assert.equal(h.task('b').waiting.kind, 'deps_stopped')
  await h.engine.continueTask('a')
  await h.settle()
  assert.equal(h.task('b').status, 'queued')
  assert.equal(h.task('b').placement.queued, 'deps')
  assert.deepEqual(h.task('b').after, ['a'])
})

test('a spec changed while the task was stopped sends it back to the coding step with the news (AC-18)', async (t) => {
  const h = await running(t)
  await commitIn(h.task('a').worktreePath, 'src/a.ts', '1')
  await handsOff(h)
  await h.engine.stopLoop('a')
  await h.engine.adjust('a', '也要 AC-2')
  const dir = path.join(h.deps.taskDir('a'), 'adjust', '1')
  fs.writeFileSync(path.join(dir, 'spec.md'), '# spec\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1 works\n- AC-2 also\n')
  fs.writeFileSync(path.join(dir, 'scope.json'), JSON.stringify(SMALL))
  fs.writeFileSync(path.join(dir, 'adjust.json'), JSON.stringify({ changes: ['新增 AC-2'], keeps: [], affects: [] }))
  h.addTask('other')
  h.engine.adjustDone('canvas_a_a_1', { effect: 'spec', kind: 'feature', reason: '多一條' })
  await h.turnEnds('canvas_a_a_1')
  if (h.task('a').waiting) await h.engine.decide('a', 'adjust_apply')
  await h.settle()
  assert.equal(h.task('a').status, 'confirmed')
  assert.equal(h.task('a').parked.index, 0)
  await h.engine.continueTask('a')
  await h.settle()
  assert.match(specOf(h.log.starts.at(-1)).prompt, /規格更新成 v2[\s\S]*新增 AC-2/)
})

test('a worktree somebody deleted by hand does not hold its task; commits on the branch still count as work (AC-19)', async (t) => {
  const h = await running(t)
  const { worktreePath, branch } = h.task('a')
  assert.equal((await h.engine.versions('a')).flowBlocker, null)
  await commitIn(worktreePath, 'src/a.ts', '1')
  fs.rmSync(worktreePath, { recursive: true, force: true })
  assert.match((await h.engine.versions('a')).flowBlocker, /1 個 commit/)
  await h.engine.stopLoop('a')
  await h.engine.deleteTask('a')
  assert.equal(h.state().tasks.length, 0)
  assert.ok(await git(h.projectPath, 'branch', '--list', branch))
})

test('a stopped task put on tonight\'s list goes on from its place (AC-18)', async (t) => {
  const h = await running(t)
  await commitIn(h.task('a').worktreePath, 'src/a.ts', '1')
  await handsOff(h)
  await h.engine.stopLoop('a')
  await h.engine.night.add('a')
  assert.equal(h.task('a').placement.index, 1)
  assert.equal(h.task('a').placement.queued, 'night')
  assert.equal(h.task('a').parked, undefined)
})

test('a worktree git cannot read is never taken for a clean one (AC-19)', async (t) => {
  const h = await running(t)
  const { worktreePath } = h.task('a')
  await writeFile(worktreePath, 'src/b.ts', 'a day of work')
  const good = path.resolve(worktreePath, (await git(worktreePath, 'rev-parse', '--git-path', 'index')).trim())
  const kept = fs.readFileSync(good)
  fs.writeFileSync(good, 'garbage')
  assert.match((await h.engine.versions('a')).flowBlocker, /讀不到/)
  assert.ok(fs.existsSync(path.join(worktreePath, 'src/b.ts')))
  fs.writeFileSync(good, kept)
  await h.engine.stopLoop('a')
  const index = (await git(worktreePath, 'rev-parse', '--git-path', 'index')).trim()
  fs.writeFileSync(path.resolve(worktreePath, index), 'garbage')
  await assert.rejects(h.engine.deleteTask('a'), /讀不到/)
  assert.ok(fs.existsSync(path.join(worktreePath, 'src/b.ts')))

  const orphan = await running(t)
  const at = orphan.task('a').worktreePath
  await commitIn(at, 'src/a.ts', '1')
  await git(at, 'checkout', '-q', '--orphan', 'scratch')
  await orphan.engine.stopLoop('a')
  await assert.rejects(orphan.engine.deleteTask('a'), { code: 'HAS_CHANGES' })
  assert.ok(fs.existsSync(at))
})

test('a stopped task whose change belongs elsewhere is settled, not left waiting', async (t) => {
  const h = await running(t)
  await commitIn(h.task('a').worktreePath, 'src/a.ts', '1')
  await h.engine.stopLoop('a')
  await h.engine.adjust('a', '其實這是 bug')
  const dir = path.join(h.deps.taskDir('a'), 'adjust', '1')
  fs.writeFileSync(path.join(dir, 'spec.md'), '# spec\n## 重現步驟\nx\n## 根因\n`a.ts:1` x\n實際 x 預期 y\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1 works\n')
  fs.writeFileSync(path.join(dir, 'plan.md'), '# plan')
  fs.writeFileSync(path.join(dir, 'scope.json'), JSON.stringify(SMALL))
  fs.writeFileSync(path.join(dir, 'adjust.json'), JSON.stringify({ changes: ['改成 bug'], keeps: [], affects: [] }))
  assert.equal(h.engine.adjustDone('canvas_a_a_1', { effect: 'flow', kind: 'bug', reason: 'x' }).ok, true)
  await h.turnEnds('canvas_a_a_1')
  await h.engine.decide('a', 'adjust_separate')
  assert.deepEqual([h.task('a').status, h.task('a').waiting, Boolean(h.task('a').parked)], ['confirmed', undefined, true])
  await h.engine.continueTask('a')
})

test('commits count wherever the worktree stands: deleting never takes the only thing that holds them (AC-19)', async (t) => {
  const h = await running(t)
  const { worktreePath, branch, baseSha } = h.task('a')
  await commitIn(worktreePath, 'src/a.ts', '1')
  await git(worktreePath, 'checkout', '-q', '--detach', baseSha)
  await h.engine.stopLoop('a')
  await h.engine.deleteTask('a')
  assert.ok((await git(h.projectPath, 'branch', '--list', branch)).includes(branch), 'its commits are on the branch, not under HEAD')

  const loose = await running(t)
  const at = loose.task('a').worktreePath
  await git(at, 'checkout', '-q', '--detach')
  await commitIn(at, 'src/a.ts', '1')
  await loose.engine.stopLoop('a')
  await assert.rejects(loose.engine.deleteTask('a'), /不在任何分支上/)
  assert.ok(fs.existsSync(at))
})

test('a finished task can be deleted, and a task that waited on it goes on (AC-19)', async (t) => {
  const h = await running(t, { nodes: [makeNode('implement', 'i', 'claude', { checks: [] }), makeNode('finish', 'f')] })
  h.addTask('b', { suggestedLoop: 'one', after: ['a', 'c'] })
  h.addTask('c')
  await commitIn(h.task('a').worktreePath, 'src/a.ts', '1')
  const { branch } = h.task('a')
  await handsOff(h)
  assert.equal(h.task('a').status, 'done')
  h.engine.place('b', 'one')
  await h.settle()
  await h.engine.deleteTask('a')
  assert.equal(h.task('a'), undefined)
  assert.deepEqual(h.task('b').after, ['c'])
  assert.ok((await git(h.projectPath, 'branch', '--list', branch)).includes(branch))
})

test('what is written after a PR link is handed to its session at once; a link further on is planned (AC-6)', async (t) => {
  const h = await harness(t)
  await git(h.projectPath, 'branch', 'fix-it')
  const submit = (text) => h.engine.submit({ text, projectPath: h.projectPath, agent: 'claude' })
  const { id } = await submit('https://github.com/o/r/pull/42 CI 一直掛，先看 build')
  await h.settle()
  assert.match(specOf(h.log.starts[0]).prompt, /## PR 狀況\n使用者要你處理：\nCI 一直掛，先看 build/)
  assert.equal(h.task(id).runs[0].prEvents, 1)

  await submit('照 https://github.com/o/r/pull/7 的做法改匯出')
  assert.equal(plan(h).title, '照 https://github.com/o/r/pull/7 的做法改匯出')
  assert.equal(h.state().tasks.length, 1)
})

test('text after a PR link needs no space before it, as Chinese is written (AC-6)', async (t) => {
  for (const [after, said] of [['，CI 一直掛', 'CI 一直掛'], ['請修正測試', '請修正測試'], ['/files#diff-1）幫我處理留言', '幫我處理留言']]) {
    const h = await harness(t)
    await git(h.projectPath, 'branch', 'fix-it')
    const { id } = await h.engine.submit({ text: `https://github.com/o/r/pull/42${after}`, projectPath: h.projectPath, agent: 'claude' })
    await h.settle()
    assert.equal(h.task(id).runs[0].prEvent, `使用者要你處理：\n${said}`)
  }
})

test('each step is told where its screenshots go, and can write there (AC-23)', async (t) => {
  const h = await running(t)
  const dir = path.join(h.deps.taskDir('a'), 'artifacts')
  const start = specOf(h.log.starts[0])
  assert.ok(fs.existsSync(dir))
  assert.deepEqual(start.readDirs, [dir])
  assert.equal(start.env.VIBEFLOW_ARTIFACTS_DIR, dir.replace(/\\/g, '/'))
  await commitIn(h.task('a').worktreePath, 'src/a.ts', '1')
  await handsOff(h)
  assert.match(specOf(h.log.starts.at(-1)).prompt, /截圖存到 "\$VIBEFLOW_ARTIFACTS_DIR"/)
})
