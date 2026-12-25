// What test/support/canvas-fuzz.mjs found in the factory: things that cross each
// other, changes the person makes by hand, and a host that ends half-way. Each
// one is played here on the real engine with real git.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createCanvasEngine } from '../packages/core/src/canvas-engine.ts'
import { holdsSlot, makeNode, researchProblems } from '../packages/core/src/canvas.ts'
import { backTargets, taskAsk } from '../packages/core/src/factory-view.ts'
import { FEATURE_SPEC, commitIn, harness, loop, plannedFeature } from './support/canvas.mjs'
import { git, writeFile } from './support/repo.mjs'

const TEST = 'test/bug.test.mjs'
const PASS = { verdict: 'pass', report: 'AC-1: pass｜fine' }
const FAIL = { verdict: 'fail', report: 'AC-1: fail｜no' }
/** implement → verify → finish; `locked` puts a step that writes the locked test in front. */
const FLOW = () => [makeNode('implement', 'i'), makeNode('verify', 'v', 'claude', { sendBack: { to: 'i', max: 3 } }), makeNode('finish', 'f')]
const LOCKED = () => [makeNode('reproduce', 'r', 'claude', { checks: ['commit'] }), ...FLOW()]

const ms = (n) => new Promise((r) => setTimeout(r, n))
const until = async (ok) => { while (!ok()) await ms(5) }
const plan = (h) => h.state().researches[0]
const task = (h) => h.task('a')
const lastStart = (h) => JSON.parse(h.log.starts.at(-1).command.slice('agent '.length))
const unsent = async () => { throw Object.assign(new Error('the input box still holds unsent text'), { code: 'TIMEOUT' }) }
const DIALOG = { waitingFor: 'permission', request: { id: 'd1', tool: 'Bash', text: 'ls' } }

async function running(t, nodes = FLOW(), extra = {}) {
  const h = await harness(t, { templates: [loop('one', nodes)] })
  h.addTask('a', { suggestedLoop: 'one', ...extra })
  h.engine.place('a', 'one')
  await h.settle()
  return h
}

/** The step at work reports and its turn ends. */
async function handsOff(h, report = {}) {
  const key = h.currentKey('a')
  h.engine.report(key, report)
  await h.turnEnds(key)
}

/** The step at work asks something and waits. */
async function asks(h, question = '要用哪一種？') {
  const key = h.currentKey('a')
  h.replies.set(key, question)
  await h.turnEnds(key)
  h.replies.delete(key)
}

/** An assessment that ends in a new version of the spec. */
async function assessed(h, id = 'a') {
  const { n } = h.task(id).adjustment
  const dir = path.join(h.deps.taskDir(id), 'adjust', String(n))
  const files = { 'spec.md': `${FEATURE_SPEC}- AC-2 more\n`, 'plan.md': '# 2', 'scope.json': '{"checks":[],"questions":[]}', 'adjust.json': '{"changes":["more"]}' }
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text)
  h.engine.adjustDone(`canvas_a_${id}_${n}`, { effect: 'spec' })
  await h.turnEnds(`canvas_a_${id}_${n}`)
}

/** The host ends and another one takes over; `alive` = its sessions outlived it, as with tmux. */
async function hostAgain(h, { alive = false } = {}) {
  h.engine.stopAll()
  if (!alive) h.alive.clear()
  h.log.tracked.length = 0
  h.log.watching.length = 0
  const engine = createCanvasEngine(h.deps)
  await engine.resume()
  for (let i = 0; i < 5; i += 1) {
    await ms(5)
    await engine.idle()
  }
  return engine
}

/** The clock looks again after a long while. */
async function later(h, engine = h.engine) {
  h.setNow(h.deps.now() + 3_600_000)
  await engine.checkSessions()
  for (let i = 0; i < 3; i += 1) {
    await ms(5)
    await engine.idle()
  }
}

/** A gate that holds a dependency back until it is opened. */
function gate() {
  let open
  const shut = new Promise((resolve) => { open = resolve })
  return { open, shut }
}

// ------------------------------------------------------ clicks that come late

test('a click that waited behind the last step does not undo a finished task', async (t) => {
  for (const act of ['stopLoop', 'rerun', 'goBack']) {
    const h = await running(t, [makeNode('implement', 'i', 'claude', { checks: [] }), makeNode('finish', 'f')])
    const scoring = gate()
    h.deps.scoreTaste = async () => { await scoring.shut; return true }
    const key = h.currentKey('a')
    h.engine.report(key, {})
    h.engine.onActivity(key, { state: 'waiting', waitingFor: 'input', at: h.deps.now() })
    await until(() => task(h).placement.index === 1)
    const click = h.engine[act]('a', 'i')
    scoring.open()
    await assert.rejects(click, { code: 'TASK_DONE' }, act)
    await h.settle()
    assert.equal(task(h).status, 'done', act)
  }
})

test('a report that is still checked while the plan is confirmed does not open it again', async (t) => {
  const h = await harness(t)
  const { id } = await plannedFeature(h)
  await h.engine.researchDone(id)
  const again = h.engine.researchDone(id)
  await ms(5)
  await h.engine.confirmResearch(id, plan(h).proposals, { start: true })
  await assert.rejects(again, { code: 'RESEARCH_CONFIRMED' })
  await h.settle()
  assert.equal(plan(h).status, 'confirmed')
  assert.equal(h.state().tasks.length, 1)
})

test('a report that crosses what the person just asked for is not taken for the answer to it', async (t) => {
  const h = await harness(t)
  const { id } = await plannedFeature(h)
  const report = h.engine.researchDone(id)
  await h.engine.setResearchKind(id, 'feature')
  assert.deepEqual((await report).problems, ['使用者剛才又補充了內容，先處理再回報一次'])
  assert.equal(plan(h).status, 'researching')
  assert.equal(h.log.delivered.length, 1)
})

test('a task that waits its turn has no step to run again or go back from', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW())] })
  h.addTask('a')
  h.addTask('b', { after: ['a'] })
  h.engine.place('b', 'one')
  await h.settle()
  assert.equal(h.task('b').waiting.kind, 'deps_stopped')
  await assert.rejects(h.engine.rerun('b'), { code: 'NOT_BEGUN' })
  await assert.rejects(h.engine.goBack('b', 'i'), { code: 'NOT_BEGUN' })
  await h.engine.decide('b', 'start')
  await h.settle()
  assert.equal(holdsSlot(h.task('b')), true)
})

test('停止 does not wait for a message that waits for the input box, and nobody is told the task waits', async (t) => {
  const h = await running(t)
  // The mailbox holds a message back for as long as there is unsent text, and asks whether it is still wanted.
  h.deps.deliver = async (_key, _text, still) => {
    while (still()) await ms(5)
    throw Object.assign(new Error('the sender may no longer send'), { code: 'NOT_ALLOWED' })
  }
  const key = h.currentKey('a')
  h.engine.report(key, {})
  h.engine.onActivity(key, { state: 'waiting', waitingFor: 'input', at: h.deps.now() })
  await until(() => task(h).runs[0].fixes === 1)
  await h.engine.stopLoop('a')
  assert.equal(task(h).status, 'confirmed')
  assert.deepEqual(h.log.notes, [])
})

test('an answer is refused while the terminal holds unsent text, and the card stays as it was', async (t) => {
  const h = await running(t)
  await asks(h)
  const { waiting } = task(h)
  h.deps.unready = async () => '終端機的輸入框還有沒送出的文字，先送出或清掉再回覆'
  await assert.rejects(h.engine.decide('a', 'reply', { note: '第一種' }), { code: 'NOT_READY', message: /還有沒送出的文字/ })
  assert.deepEqual(task(h).waiting, waiting)

  const { id } = await plannedFeature(h)
  await assert.rejects(h.engine.continueResearch(id, '再加一條'), { code: 'NOT_READY' })
  assert.deepEqual(h.log.delivered, [])
  // One whose session is gone is started for it: there is no input box to wait for.
  h.alive.clear()
  await h.engine.decide('a', 'reply', { note: '第一種' })
  assert.match(lastStart(h).resumePrompt, /第一種/)
})

// ------------------------------------------------------------------ the queue

test('off the night list while a change is assessed, the task is where a person would look for it', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW())] })
  h.addTask('a', { suggestedLoop: 'one' })
  await h.engine.night.add('a')
  await h.settle()
  await h.engine.adjust('a', 'more')
  await h.engine.night.remove('a')
  assert.ok(task(h).adjustment, 'the assessment goes on')
  await assessed(h)
  await h.engine.decide('a', 'adjust_apply')
  await h.settle()
  assert.deepEqual([task(h).status, task(h).placement, task(h).night, task(h).adjustments[0].version], ['confirmed', undefined, undefined, 2])

  // One with work on its branch keeps its place, for the person to start.
  h.engine.place('a', 'one')
  await h.settle()
  await h.engine.stopLoop('a')
  await h.engine.night.add('a')
  await h.settle()
  await h.engine.adjust('a', 'and more')
  await h.engine.night.remove('a')
  await h.engine.decide('a', 'adjust_drop')
  await h.settle()
  assert.deepEqual([task(h).status, task(h).placement.queued], ['queued', 'held'])
  await h.engine.night.startNow('a')
  await h.settle()
  assert.equal(task(h).status, 'running')
})

test('a new version of a task that waits its turn goes on waiting for it', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW())] })
  h.addTask('a')
  h.addTask('b', { after: ['a'] })
  h.engine.place('a', 'one')
  h.engine.place('b', 'one')
  await h.settle()
  await h.engine.stopLoop('a')
  assert.equal(h.task('b').waiting.kind, 'deps_stopped')
  await h.engine.adjust('b', 'more')
  await assessed(h, 'b')
  await h.engine.continueTask('a')
  await h.engine.decide('b', 'adjust_apply')
  await h.settle()
  assert.deepEqual([h.task('b').status, h.task('b').runs.length], ['queued', 0])

  const night = await harness(t, { templates: [loop('one', [makeNode('implement', 'i'), makeNode('open_pr', 'p'), makeNode('finish', 'f')])] })
  night.addTask('a', { suggestedLoop: 'one' })
  night.log.pushProblem = 'gh 沒有登入'
  await night.engine.night.add('a')
  await night.engine.night.checksDone()
  await night.settle()
  assert.equal(night.task('a').waiting.kind, 'preflight')
  await night.engine.adjust('a', 'more')
  await assessed(night)
  await night.engine.decide('a', 'adjust_apply')
  await night.engine.night.checksDone()
  await night.settle()
  assert.ok(night.task('a').night, 'still on tonight\'s list, and checked again')
  assert.equal(night.task('a').runs.length, 0)
})

test('a new version of a stopped task that waits for a free slot starts from the coding step with the news', async (t) => {
  const h = await running(t)
  h.engine.setMaxRunning(1)
  await commitIn(task(h).worktreePath, 'src/a.ts', '1')
  await handsOff(h)
  await h.engine.stopLoop('a')
  h.addTask('b')
  h.engine.place('b', 'one')
  await h.settle()
  await h.engine.continueTask('a')
  await h.settle()
  assert.deepEqual([task(h).placement.queued, task(h).placement.index], ['slot', 1])
  await h.engine.adjust('a', 'more')
  await assessed(h)
  await h.engine.decide('a', 'adjust_apply')
  await h.engine.stopLoop('b')
  await h.settle()
  assert.equal(task(h).runs.at(-1).nodeId, 'i')
  assert.match(lastStart(h).prompt, /規格更新成 v2/)
})

// -------------------------------------------------------- whose change it is

/** Every way a step gets going again after the person had time to change something. */
const WAYS = {
  '停止, then 接著做': async (h, edit) => {
    await h.engine.stopLoop('a')
    await edit()
    await h.engine.continueTask('a')
  },
  'an answer to its question': async (h, edit) => {
    await asks(h, '鎖定的測試寫錯了，要怎麼辦？')
    await edit()
    await h.engine.decide('a', 'reply', { note: '我改好了，繼續' })
  },
  'the question answered in the terminal': async (h, edit) => {
    await asks(h)
    await edit()
    h.engine.onActivity(h.currentKey('a'), { state: 'working', at: h.deps.now() })
  },
  'a question, then 停止': async (h, edit) => {
    await asks(h)
    await edit()
    await h.engine.stopLoop('a')
    await h.engine.continueTask('a')
  },
  'a dialog it was allowed': async (h, edit) => {
    await h.turnEnds(h.currentKey('a'), DIALOG)
    await edit()
    await h.engine.decide('a', 'allow', { requestId: 'd1' })
  },
  '請 agent 修正': async (h, edit) => {
    for (let i = 0; i < 3; i += 1) await handsOff(h)
    assert.equal(task(h).waiting.kind, 'check_failed')
    await edit()
    await h.engine.decide('a', 'fix')
  },
  'a session that would not start, then 重跑': async (h, edit) => {
    const { startSession } = h.deps
    h.deps.startSession = async () => { throw new Error('spawn EPERM') }
    await h.engine.rerun('a')
    await h.settle()
    assert.equal(task(h).waiting.kind, 'launch_failed')
    await edit()
    h.deps.startSession = startSession
    await h.engine.rerun('a')
  },
  'a usage limit': async (h, edit) => {
    const key = h.currentKey('a')
    await h.turnEnds(key, { waitingFor: 'quota' })
    assert.ok(task(h).quotaWait)
    await edit()
    await h.engine.resumeQuota(key)
  },
  'a change to the task that was dropped': async (h, edit) => {
    await h.engine.adjust('a', 'more')
    await h.settle()
    await edit()
    await h.engine.decide('a', 'adjust_drop')
  },
}

for (const [way, goes] of Object.entries(WAYS)) {
  test(`what the person put right by hand is not undone: ${way}`, async (t) => {
    const h = await running(t, LOCKED())
    const { worktreePath: wt } = task(h)
    await commitIn(wt, TEST, 'a wrong test')
    await handsOff(h)
    assert.deepEqual(task(h).placement.locks[0].files, [TEST])
    await goes(h, async () => {
      await commitIn(wt, TEST, 'put right')
      await writeFile(wt, TEST, 'and once more, not committed')
      await writeFile(wt, 'notes.md', 'mine')
    })
    await h.settle()
    assert.doesNotMatch(h.log.starts.at(-1).command, /要還原|還原成/)
    // Its own work, and only that.
    await writeFile(wt, 'src/a.ts', '1')
    await git(wt, 'add', 'src/a.ts')
    await git(wt, '-c', 'user.email=a@b.c', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'work', '--', 'src/a.ts')
    await handsOff(h)
    assert.equal(task(h).placement.index, 2, JSON.stringify(task(h).waiting))
    assert.equal(fs.readFileSync(path.join(wt, TEST), 'utf8'), 'and once more, not committed')
  })
}

test('what the person changed while a new version was assessed, or before the PR was merged, counts for nobody', async (t) => {
  const h = await running(t, [...LOCKED().slice(0, 3), makeNode('open_pr', 'p'), makeNode('finish', 'f')])
  const { worktreePath: wt } = task(h)
  await commitIn(wt, TEST, 'a wrong test')
  await handsOff(h)
  await commitIn(wt, 'src/a.ts', '1')
  await handsOff(h)
  h.log.pushProblem = 'gh 沒有登入'
  await handsOff(h, PASS)
  assert.equal(task(h).waiting.kind, 'pr_blocked')
  await commitIn(wt, TEST, 'put right')
  await h.engine.adjust('a', 'more')
  await assessed(h)
  await h.engine.decide('a', 'adjust_apply')
  await h.settle()
  await commitIn(wt, 'src/a.ts', '2')
  await handsOff(h)
  assert.equal(task(h).placement.index, 2, JSON.stringify(task(h).waiting))

  const merged = await running(t, [makeNode('implement', 'i'), makeNode('watch_pr', 'w'), makeNode('retro', 'r'), makeNode('finish', 'f')])
  await commitIn(task(merged).worktreePath, 'src/a.ts', '1')
  await handsOff(merged)
  await writeFile(task(merged).worktreePath, 'notes.md', 'mine')
  merged.log.watching.at(-1).onEvent({ event: 'merged', pr: 7 })
  await merged.settle()
  await handsOff(merged)
  assert.equal(task(merged).status, 'done', 'a read-only step is not blamed for it')
})

test('looking again after the person helped out judges the agent by its own files only', async (t) => {
  const h = await running(t, LOCKED())
  const { worktreePath: wt } = task(h)
  await commitIn(wt, TEST, 'fails')
  await commitIn(wt, 'src/not-mine-to-write.ts', 'by the agent')
  await handsOff(h)
  assert.deepEqual(task(h).waiting.files, ['src/not-mine-to-write.ts'])
  await commitIn(wt, 'src/helper.ts', 'by the person')
  await h.engine.decide('a', 'retry')
  assert.deepEqual(task(h).waiting.files, ['src/not-mine-to-write.ts'], 'what the agent did is still there')
  await git(wt, 'rm', '-q', 'src/not-mine-to-write.ts')
  await git(wt, '-c', 'user.email=a@b.c', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'put right')
  await h.engine.decide('a', 'retry')
  assert.equal(task(h).placement.index, 1, JSON.stringify(task(h).waiting))
  assert.deepEqual(task(h).placement.locks[0].files, [TEST], 'only what the step may write is locked')
})

test('a result the person corrects before they pass it is not the next step\'s doing', async (t) => {
  const h = await running(t, [makeNode('implement', 'i'), makeNode('confirm', 'c'), makeNode('review', 'r'), makeNode('finish', 'f')])
  await commitIn(task(h).worktreePath, 'src/a.ts', '1')
  await handsOff(h)
  assert.equal(task(h).waiting.kind, 'confirm')
  await writeFile(task(h).worktreePath, 'src/a.ts', 'corrected')
  await h.engine.decide('a', 'pass')
  await h.settle()
  await handsOff(h, { verdict: 'pass' })
  assert.equal(task(h).status, 'done', JSON.stringify(task(h).waiting))
})

test('what an agent did to a locked file does not get past the hand-off by a stop, a failed start or another run', async (t) => {
  const ways = {
    stopped: async (h) => {
      await h.engine.stopLoop('a')
      await h.engine.continueTask('a')
    },
    'stopped, with something else changed by hand': async (h) => {
      await h.engine.stopLoop('a')
      await commitIn(task(h).worktreePath, 'notes.md', 'mine')
      await h.engine.continueTask('a')
    },
    'run again': (h) => h.engine.rerun('a'),
    'failed to start': async (h) => {
      const { startSession } = h.deps
      h.deps.startSession = async () => { throw new Error('spawn EPERM') }
      await h.engine.rerun('a')
      await h.settle()
      h.deps.startSession = startSession
      await h.engine.decide('a', 'retry')
    },
  }
  for (const [way, goes] of Object.entries(ways)) {
    const h = await running(t, LOCKED())
    const { worktreePath: wt } = task(h)
    await commitIn(wt, TEST, 'fails')
    await handsOff(h)
    const { handoffSha } = task(h).placement
    await commitIn(wt, TEST, 'weakened')
    await goes(h)
    await h.settle()
    // Told as it starts, not only once it is done.
    assert.ok(lastStart(h).prompt.includes(`git checkout ${handoffSha} -- ${TEST}`), way)
    assert.deepEqual(task(h).runs.at(-1).restore, [TEST], way)
    await commitIn(wt, 'src/a.ts', '1')
    await handsOff(h)
    assert.equal(task(h).placement.index, 1, way)
    assert.equal(task(h).runs.at(-2).result, 'sent_back', way)
    await git(wt, 'checkout', '-q', handoffSha, '--', TEST)
    await commitIn(wt, 'src/a.ts', '2')
    await handsOff(h)
    assert.equal(task(h).placement.index, 2, way)
  }
})

test('a change of their own the person takes back is not asked for again', async (t) => {
  const h = await running(t, LOCKED())
  const { worktreePath: wt } = task(h)
  await commitIn(wt, TEST, 'fails')
  await handsOff(h)
  await asks(h)
  await writeFile(wt, TEST, 'tried something')
  await h.engine.rerun('a')
  await h.settle()
  assert.equal(task(h).runs.at(-1).restore, undefined)
  await h.engine.stopLoop('a')
  await git(wt, 'checkout', '-q', '--', TEST)
  await h.engine.continueTask('a')
  await h.settle()
  assert.equal(task(h).runs.at(-1).restore, undefined)
  await commitIn(wt, 'src/a.ts', '1')
  await handsOff(h)
  assert.equal(task(h).placement.index, 2, JSON.stringify(task(h).waiting))
})

test('a version of a locked file that is the person\'s is what an agent has to go back to', async (t) => {
  const h = await running(t, LOCKED())
  const { worktreePath: wt } = task(h)
  await commitIn(wt, TEST, 'a wrong test')
  await handsOff(h)
  await asks(h)
  await commitIn(wt, TEST, 'put right')
  const mine = await git(wt, 'rev-parse', `HEAD:${TEST}`)
  await h.engine.decide('a', 'reply', { note: '改好了' })
  await commitIn(wt, TEST, 'weakened after all')
  await handsOff(h)
  assert.match(lastStart(h).prompt, new RegExp(`${TEST} 要還原成使用者改過的版本（git show ${mine.slice(0, 12)}）`))
  assert.doesNotMatch(lastStart(h).prompt, /git checkout/)
  await commitIn(wt, TEST, 'put right')
  await handsOff(h)
  assert.equal(task(h).placement.index, 2, JSON.stringify(task(h).waiting))
})

test('a file the person left uncommitted is nobody\'s to commit, and does not hold the step up', async (t) => {
  const h = await running(t)
  const { worktreePath: wt } = task(h)
  await writeFile(wt, 'src/half.ts', 'by the agent, not committed')
  await h.engine.stopLoop('a')
  await writeFile(wt, 'notes.md', 'mine')
  await h.engine.continueTask('a')
  await h.settle()
  const { prompt } = lastStart(h)
  assert.match(prompt, /## 不是你的變動\n.*：notes\.md/)
  assert.match(prompt, /## 上一個 session 沒做完的變動\n.*：src\/half\.ts/)

  await commitIn(wt, 'src/a.ts', '1')
  await git(wt, 'reset', '-q', '--soft', 'HEAD~1')
  await git(wt, 'reset', '-q', '--', 'notes.md', 'src/half.ts')
  await git(wt, '-c', 'user.email=a@b.c', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'work')
  await handsOff(h)
  assert.match(h.log.delivered.at(-1).text, /src\/half\.ts/, 'its own loose end is still asked for')
  assert.ok(!h.log.delivered.at(-1).text.includes('notes.md'))
  await git(wt, 'add', 'src/half.ts')
  await git(wt, '-c', 'user.email=a@b.c', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'the rest')
  await handsOff(h)
  assert.equal(task(h).placement.index, 1, JSON.stringify(task(h).waiting))

  // Sent back, the coding step comes by the same file again.
  await handsOff(h, FAIL)
  await writeFile(wt, 'src/a.ts', '2')
  await git(wt, '-c', 'user.email=a@b.c', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', 'commit', '-q', '-am', 'again')
  await handsOff(h)
  assert.equal(task(h).placement.index, 1, JSON.stringify(task(h).waiting))
})

test('where git cannot say who changed what, it is never held against the person', async (t) => {
  const h = await running(t, LOCKED())
  const { worktreePath: wt } = task(h)
  await commitIn(wt, TEST, 'a wrong test')
  await handsOff(h)
  const index = path.resolve(wt, await git(wt, 'rev-parse', '--git-path', 'HEAD'))
  const head = fs.readFileSync(index)
  fs.writeFileSync(index, 'garbage')
  await h.engine.stopLoop('a')
  assert.deepEqual(task(h).parked.left, { files: {} })
  fs.writeFileSync(index, head)
  await commitIn(wt, TEST, 'put right')
  await h.engine.continueTask('a')
  await h.settle()
  await commitIn(wt, 'src/a.ts', '1')
  await handsOff(h)
  assert.equal(task(h).placement.index, 2, JSON.stringify(task(h).waiting))
})

// ------------------------------------------------- nothing is lost on the way

test('a task whose base could not be read keeps its branch when it is deleted', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW())] })
  h.addTask('a')
  const { git: run } = h.deps
  let failed = 0
  h.deps.git = async (...args) => {
    if (failed++ < 1) throw new Error('index.lock')
    return run(...args)
  }
  h.engine.place('a', 'one')
  await h.settle()
  const { worktreePath, branch, baseSha } = task(h)
  assert.ok(baseSha, 'read again as the first step begins')
  await commitIn(worktreePath, 'src/a.ts', 'work')
  h.setState({ ...h.state(), tasks: h.state().tasks.map((x) => ({ ...x, baseSha: undefined })) })
  await h.engine.stopLoop('a')
  await h.engine.deleteTask('a')
  assert.ok(await git(h.projectPath, 'branch', '--list', branch))
})

test('a worktree somebody deleted is made again on its branch, with what was committed', async (t) => {
  const h = await running(t, LOCKED())
  const { worktreePath: wt, branch, baseSha } = task(h)
  await commitIn(wt, TEST, 'fails')
  await handsOff(h)
  await h.engine.stopLoop('a')
  fs.rmSync(wt, { recursive: true, force: true })
  await h.engine.continueTask('a')
  await h.settle()
  assert.equal(task(h).status, 'running', JSON.stringify(task(h).waiting))
  assert.deepEqual([task(h).worktreePath, task(h).branch, task(h).baseSha], [wt, branch, baseSha])
  assert.ok(fs.existsSync(path.join(wt, TEST)))
  await commitIn(wt, 'src/a.ts', '1')
  await handsOff(h)
  assert.equal(task(h).placement.index, 2, JSON.stringify(task(h).waiting))

  // The branch is gone too: what the earlier steps did cannot be had back, but the task can begin anew.
  await h.engine.stopLoop('a')
  fs.rmSync(wt, { recursive: true, force: true })
  await git(h.projectPath, 'worktree', 'prune')
  await git(h.projectPath, 'branch', '-D', branch)
  await h.engine.continueTask('a')
  await h.settle()
  assert.match(task(h).waiting.reason, /都不在了.*從頭開始/)
  await h.engine.decide('a', 'stop')
  h.engine.place('a', 'one')
  await h.settle()
  assert.equal(task(h).status, 'running', JSON.stringify(task(h).waiting))
  assert.ok(fs.existsSync(task(h).worktreePath))
})

test('a step run again, or started only later, still gets the reason it was sent back with', async (t) => {
  const h = await running(t)
  await commitIn(task(h).worktreePath, 'src/a.ts', '1')
  await handsOff(h)
  const { startSession } = h.deps
  h.deps.startSession = async () => { throw new Error('spawn EPERM') }
  await handsOff(h, { ...FAIL, report: 'AC-1: fail｜the total is off by one' })
  assert.equal(task(h).waiting.kind, 'launch_failed')
  h.deps.startSession = startSession
  await h.engine.decide('a', 'retry')
  await h.settle()
  assert.match(lastStart(h).prompt, /## 退回的原因（最優先）\n[\s\S]*off by one/)

  // The host ends after the step was assigned and before its session began.
  await commitIn(task(h).worktreePath, 'src/a.ts', '2')
  await handsOff(h)
  const starting = gate()
  h.deps.canWrite = async () => { await starting.shut; return true }
  h.engine.report(h.currentKey('a'), { ...FAIL, report: 'AC-1: pass｜fine\n其他: fail｜the header is missing' })
  h.engine.onActivity(h.currentKey('a'), { state: 'waiting', waitingFor: 'input', at: h.deps.now() })
  await until(() => task(h).placement.index === 0)
  h.deps.canWrite = async () => true
  await hostAgain(h)
  assert.equal(task(h).runs.at(-1).nodeId, 'i')
  assert.match(lastStart(h).prompt, /header is missing/)
})

test('news of a PR that comes while nobody can take it is kept', async (t) => {
  const nodes = [makeNode('watch_pr', 'w', 'claude', { checks: [] }), makeNode('finish', 'f')]
  const h = await running(t, nodes)
  const told = (text) => h.log.delivered.filter((d) => d.text.includes(text)).length + h.log.starts.filter((s) => s.command.includes(text)).length
  const { onEvent } = h.log.watching.at(-1)
  onEvent({ event: 'checks', pr: 7, reason: 'lint' })
  await h.settle()
  assert.equal(told('lint'), 1)
  // Both come while it is at work on the first.
  onEvent({ event: 'base', pr: 7 })
  onEvent({ event: 'comments', pr: 7, count: 2 })
  onEvent({ event: 'comments', pr: 7, count: 3 })
  await h.settle()
  assert.equal(told('PR 跟 base 有衝突'), 0)
  await handsOff(h)
  assert.equal(told('PR 跟 base 有衝突'), 1)
  await handsOff(h)
  assert.equal(told('有 5 則新的 review comment'), 1)
  await handsOff(h)
  assert.equal(task(h).heldPrEvents, undefined)
  assert.ok(task(h).runs.at(-1).idleAt)

  // Merged while a change is assessed: nothing else about the PR matters any more.
  const last = h.log.watching.at(-1)
  await h.engine.adjust('a', 'more')
  last.onEvent({ event: 'checks', pr: 7, reason: 'again' })
  last.onEvent({ event: 'merged', pr: 7 })
  await h.settle()
  await h.engine.decide('a', 'adjust_drop')
  await h.settle()
  assert.equal(task(h).status, 'done')
  assert.equal(told('again'), 0)
})

test('a PR is not watched for a task that was stopped while GitHub was asked', async (t) => {
  const h = await harness(t, { templates: [loop('w', [makeNode('watch_pr', 'w', 'claude', { checks: [] }), makeNode('finish', 'f')])] })
  h.addTask('a')
  const github = gate()
  h.deps.prStatus = async () => { await github.shut; return null }
  h.engine.place('a', 'w')
  await until(() => task(h).worktreePath)
  await ms(50)
  await h.engine.stopLoop('a')
  github.open()
  await h.settle()
  assert.equal(task(h).status, 'confirmed')
  assert.equal(h.log.watching.length, 0)
})

test('comments held for the morning are handed over with the watch ended: it would report what nobody can take', async (t) => {
  const h = await harness(t, { templates: [loop('one', FLOW())] })
  h.addTask('n', { suggestedLoop: 'one' })
  await h.engine.night.add('n')
  await h.engine.night.checksDone()
  h.engine.night.start()
  await git(h.projectPath, 'branch', 'fix-it')
  const { id } = await h.engine.submit({ text: 'https://github.com/o/r/pull/42', projectPath: h.projectPath, agent: 'claude' })
  await h.settle()
  h.log.watching.at(-1).onEvent({ event: 'comments', pr: 42, count: 2 })
  await h.settle()
  assert.equal(h.deps.watcher.isWatching(id), true, 'watched through the night')
  assert.equal(h.task(id).runs.length, 0)
  h.engine.night.end()
  await h.settle()
  assert.equal(h.deps.watcher.isWatching(id), false)
  assert.match(h.log.starts.at(-1).command, /2 則新的 review comment/)
})

test('a plan that could not be told something stands as it did', async (t) => {
  const kind = await harness(t)
  const made = await plannedFeature(kind)
  await kind.engine.researchDone(made.id)
  await kind.turnEnds(made.key)
  kind.deps.deliver = unsent
  const kept = () => JSON.parse(JSON.stringify(plan(kind)))
  const before = kept()
  await assert.rejects(kind.engine.setResearchKind(made.id, 'refactor'), { code: 'TIMEOUT' })
  assert.deepEqual(kept(), before)

  const files = await harness(t)
  const r = await files.engine.createResearch({ title: 'x', background: '', projectPath: files.projectPath, agent: 'claude' })
  await writeFile(files.projectPath, 'mine.txt', 'x')
  await files.engine.researchDone(r.id)
  await files.turnEnds(`canvas_r_${r.id}`)
  files.deps.deliver = unsent
  await assert.rejects(files.engine.decideResearch(r.id, 'go_on'), { code: 'TIMEOUT' })
  assert.equal(plan(files).waiting.kind, 'files_changed')

  // Two at once: the second waits for what became of the first.
  const two = await harness(t)
  const both = await plannedFeature(two)
  await two.engine.researchDone(both.id)
  await two.turnEnds(both.key)
  two.deps.deliver = async () => { await ms(20); return unsent() }
  const notes = await Promise.allSettled([two.engine.continueResearch(both.id, 'one'), two.engine.continueResearch(both.id, 'two')])
  assert.deepEqual(notes.map((n) => n.status), ['rejected', 'rejected'])
  assert.equal(plan(two).status, 'awaiting_confirm')
  assert.equal(plan(two).proposals.length, 1)
})

test('looking at a plan again leaves an open dialog to be answered', async (t) => {
  const h = await harness(t)
  const { id } = await h.engine.createResearch({ title: 'x', background: '', projectPath: h.projectPath, agent: 'claude' })
  await h.turnEnds(`canvas_r_${id}`, DIALOG)
  await assert.rejects(h.engine.recheckResearch(id), { code: 'TARGET_BLOCKED' })
  assert.equal(plan(h).waiting.kind, 'permission')
})

test('two tasks under one key are sent back to the agent, and never made', async (t) => {
  const h = await harness(t)
  const tasks = [{ key: 'a', title: 'x', criteria: ['AC-1'] }, { key: 'a', title: 'y', criteria: ['AC-1'] }]
  const { id } = await plannedFeature(h, { tasks })
  assert.deepEqual((await h.engine.researchDone(id)).problems, ['tasks.json 的 key 重複：a'])
  // From a plan an older version let through.
  h.setState({ ...h.state(), researches: [{ ...plan(h), status: 'awaiting_confirm', proposals: tasks.map((x) => ({ ...x, after: [] })) }] })
  await assert.rejects(h.engine.confirmResearch(id, plan(h).proposals), { code: 'SAME_KEY' })
  assert.equal(h.state().tasks.length, 0)
})

test('a plan its gate lets through is not held up by a dialog that comes after its report', async (t) => {
  const h = await harness(t)
  h.engine.setGate('builtin:feature', 'auto')
  const { id, key } = await plannedFeature(h)
  await h.engine.researchDone(id)
  await h.turnEnds(key, DIALOG)
  assert.equal(plan(h).status, 'confirmed')
  assert.equal(h.state().tasks[0].status, 'running')
})

test('an assessment is not refused for the scope VibeFlow wrote for it', async (t) => {
  const h = await running(t, FLOW(), { scope: { files: ['src/a.ts'], questions: [] } })
  await h.engine.adjust('a', 'more')
  const dir = path.join(h.deps.taskDir('a'), 'adjust', '1')
  fs.writeFileSync(path.join(dir, 'spec.md'), `${FEATURE_SPEC}- AC-2 more\n`)
  fs.writeFileSync(path.join(dir, 'plan.md'), '# 2')
  fs.writeFileSync(path.join(dir, 'adjust.json'), '{"changes":["more"]}')
  assert.deepEqual(h.engine.adjustDone('canvas_a_a_1', { effect: 'spec' }).problems, [])
})

test('a step sent on after a change was dropped gets its brief when it never had a conversation', async (t) => {
  const h = await running(t)
  await h.engine.adjust('a', 'more')
  h.unwritten.add(task(h).runs[0].sessionId)
  h.alive.delete(h.currentKey('a'))
  await h.engine.decide('a', 'adjust_drop')
  await h.settle()
  assert.ok(!lastStart(h).resume)
  assert.match(lastStart(h).prompt, /## spec\.md/)
})

test('only steps one can go back to are offered for it', () => {
  const nodes = [makeNode('implement', 'i'), makeNode('confirm', 'c'), makeNode('review', 'r'), makeNode('finish', 'f')]
  assert.deepEqual(backTargets({ placement: { nodes, index: 2 } }).map((n) => n.id), ['i'])
})

test('a report with one long unbroken word is read at once', () => {
  const conclusion = (evidence) => ({ conclusion: `## 結論\nx\n## 證據\n${evidence}\n## 排除\nx\n## 不確定\nx` })
  const began = performance.now()
  assert.deepEqual(researchProblems('investigation', conclusion('ab12'.repeat(50_000))), ['「證據」要附上 `檔案:行號`'])
  assert.deepEqual(researchProblems('investigation', conclusion('a.b/'.repeat(50_000))), ['「證據」要附上 `檔案:行號`'])
  assert.ok(performance.now() - began < 1000)
  for (const good of ['src/a.ts:3', '見（src/a-b/c.d.ts:12）', '在src/a.ts:3，還有', '../x/y.py:1', `${'a'.repeat(200)}/b.go:7`]) {
    assert.deepEqual(researchProblems('investigation', conclusion(good)), [], good)
  }
})

// ------------------------------------------------- a host that ends half-way

test('a PR task whose worktree was being made when the host ended is made one, and does what it was given', async (t) => {
  const h = await harness(t)
  const { provision } = h.deps
  h.deps.provision = () => new Promise(() => {})
  await git(h.projectPath, 'branch', 'fix-it')
  void h.engine.submit({ text: 'https://github.com/o/r/pull/42 把 CI 修好', projectPath: h.projectPath, agent: 'claude' })
  await until(() => h.state().tasks[0]?.status === 'running')
  h.deps.provision = provision
  await hostAgain(h)
  assert.match(lastStart(h).prompt, /把 CI 修好/)
})

test('a dialog between two events of a PR does not end the watch, whether it is answered or its session is gone', async (t) => {
  const nodes = [makeNode('watch_pr', 'w', 'claude', { checks: [] }), makeNode('finish', 'f')]
  const between = async () => {
    const h = await running(t, nodes)
    h.log.watching.at(-1).onEvent({ event: 'checks', pr: 7 })
    await h.settle()
    await handsOff(h)
    return h
  }
  const gone = await between()
  await gone.turnEnds(gone.currentKey('a'), DIALOG)
  assert.equal(task(gone).waiting.kind, 'permission')
  await hostAgain(gone)
  assert.deepEqual([task(gone).status, gone.log.watching.length], ['running', 1])

  // The watch had failed, and then a dialog took its place on the card.
  for (const answer of ['allow', 'esc']) {
    const h = await between()
    h.log.watching.at(-1).onEvent({ event: 'error', message: 'gh' })
    await h.settle()
    assert.equal(task(h).waiting.kind, 'pr_watch_failed')
    await h.turnEnds(h.currentKey('a'), DIALOG)
    assert.equal(h.deps.watcher.isWatching('a'), false)
    if (answer === 'allow') await h.engine.decide('a', 'allow', { requestId: 'd1' })
    else await h.turnEnds(h.currentKey('a'))
    await h.settle()
    assert.deepEqual([task(h).status, h.deps.watcher.isWatching('a')], ['running', true], answer)
  }

  // News that comes while it is open waits until it is answered.
  const h = await between()
  const { onEvent } = h.log.watching.at(-1)
  await h.turnEnds(h.currentKey('a'), DIALOG)
  onEvent({ event: 'base', pr: 7 })
  await h.settle()
  assert.equal(task(h).waiting.kind, 'permission')
  await h.engine.decide('a', 'allow', { requestId: 'd1' })
  await h.settle()
  assert.match(h.log.delivered.at(-1).text, /衝突/)
})

test('a host that ends while a dropped change is put away leaves the task as it was', async (t) => {
  const h = await running(t)
  await asks(h)
  await h.engine.adjust('a', 'more')
  const { killSession } = h.deps
  h.deps.killSession = () => new Promise(() => {})
  void h.engine.decide('a', 'adjust_drop')
  await ms(20)
  h.deps.killSession = killSession
  // Its session is closed first, so nothing is left behind that nobody knows of; the person drops it once more.
  const engine = await hostAgain(h)
  assert.ok(task(h).adjustment)
  await later(h, engine)
  await engine.decide('a', 'adjust_drop')
  assert.equal(taskAsk(task(h)).title, 'agent 在等你回答')
  assert.equal(task(h).status, 'waiting')
})

test('a step told something a moment before it is paused is stopped too, and what it still does is its own', async (t) => {
  const h = await running(t, LOCKED())
  const { worktreePath: wt } = task(h)
  await commitIn(wt, TEST, 'fails')
  await handsOff(h)
  const key = h.currentKey('a')
  h.replies.set(key, '做完了。')
  await h.turnEnds(key)
  assert.equal(task(h).runs.at(-1).reminded, true)
  await h.engine.adjust('a', 'more')
  assert.deepEqual(h.log.keys.at(-1), { key, data: '\x1b' })
  // It goes on all the same.
  h.engine.onActivity(key, { state: 'working', at: h.deps.now() })
  await h.settle()
  await commitIn(wt, TEST, 'weakened')
  await h.turnEnds(key)
  await h.engine.decide('a', 'adjust_drop')
  await h.settle()
  await commitIn(wt, 'src/a.ts', '1')
  await handsOff(h)
  assert.deepEqual(task(h).runs.at(-1).restore, [TEST])
})

test('with sessions that outlive the host, a paused step is followed again', async (t) => {
  const h = await running(t)
  const key = h.currentKey('a')
  await h.engine.adjust('a', 'more')
  const engine = await hostAgain(h, { alive: true })
  await engine.decide('a', 'adjust_drop')
  assert.ok(h.log.tracked.some((x) => x.taskId === key))
})

test('what was on its way to an agent when the host ended is sent by the next one', async (t) => {
  for (const alive of [true, false]) {
    const h = await running(t)
    await asks(h)
    const { deliver } = h.deps
    h.deps.deliver = () => new Promise(() => {})
    void h.engine.decide('a', 'reply', { note: '第一種' })
    await until(() => task(h).status === 'running')
    h.deps.deliver = deliver
    await hostAgain(h, { alive })
    const told = alive ? h.log.delivered.at(-1).text : lastStart(h).resumePrompt
    assert.match(told, /第一種/, `alive: ${alive}`)
    assert.equal(task(h).runs[0].telling, undefined)

    const p = await harness(t)
    const { id } = await plannedFeature(p)
    p.deps.deliver = () => new Promise(() => {})
    void p.engine.continueResearch(id, '也要 xlsx')
    await until(() => plan(p).telling)
    p.deps.deliver = deliver
    h.log.delivered.length = 0
    await hostAgain(p, { alive })
    assert.match(alive ? h.log.delivered.at(-1).text : lastStart(p).resumePrompt, /也要 xlsx/, `alive: ${alive}`)
    assert.equal(plan(p).telling, undefined)
  }
})

test('after a restart an agent that shows no sign of life is still noticed, one at work is not taken for it', async (t) => {
  const h = await running(t)
  const engine = await hostAgain(h, { alive: true })
  await later(h, engine)
  assert.equal(task(h).waiting?.silent, true)

  const busy = await running(t)
  const key = busy.currentKey('a')
  busy.activity.set(key, { state: 'working', at: busy.deps.now() })
  await later(busy, await hostAgain(busy, { alive: true }))
  assert.equal(task(busy).status, 'running')
})

test('a write that fails between two steps does not leave the task with nobody at work', async (t) => {
  const h = await running(t)
  await commitIn(task(h).worktreePath, 'src/a.ts', '1')
  t.mock.method(console, 'error', () => {})
  const { mutate } = h.deps
  let failed = 0
  h.deps.mutate = (fn) => {
    if (!failed && fn(structuredClone(h.state())).tasks[0].runs.length === 2) {
      failed = 1
      throw new Error('EPERM')
    }
    return mutate(fn)
  }
  await handsOff(h)
  if (task(h).status === 'running') await later(h)
  if (task(h).waiting) await h.engine.decide('a', 'retry')
  await h.settle()
  assert.equal(failed, 1)
  assert.equal(task(h).runs.at(-1).nodeId, 'v')
  assert.equal(h.alive.has(h.currentKey('a')), true)
})

test('a turn whose end could not be written down is heard again', async (t) => {
  const h = await running(t)
  await commitIn(task(h).worktreePath, 'src/a.ts', '1')
  const key = h.currentKey('a')
  h.engine.report(key, {})
  t.mock.method(console, 'error', () => {})
  const { mutate } = h.deps
  h.deps.mutate = () => { throw new Error('ENOSPC') }
  await h.turnEnds(key)
  h.deps.mutate = mutate
  assert.equal(task(h).placement.index, 0)
  await later(h)
  assert.equal(task(h).placement.index, 1)

  // An assessment as well, when the person was never asked about it.
  await h.engine.adjust('a', 'more')
  h.deps.notify = () => { throw new Error('ENOSPC') }
  await assessed(h)
  h.deps.notify = () => {}
  h.setState({ ...h.state(), tasks: h.state().tasks.map((x) => ({ ...x, status: 'running', waiting: undefined })) })
  await later(h)
  assert.equal(task(h).waiting?.kind, 'adjust')
})

test('an agent that never began on what it was told is brought up after a while', async (t) => {
  const h = await running(t)
  await asks(h)
  await h.engine.decide('a', 'reply', { note: '第一種' })
  await h.engine.checkSessions()
  await h.settle()
  assert.equal(task(h).status, 'running', 'it has only just been told')
  h.replies.set(h.currentKey('a'), '要用哪一種？')
  await later(h)
  assert.equal(task(h).waiting?.kind, 'question')
})
