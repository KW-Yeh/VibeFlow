// Factory tasks that run in the cloud (docs/features/cloud-tasks): the engine
// with a real remote and fake cloud sessions.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { builtinNodes, cloudNodes, currentNode, holdsSlot, parseCloudEnvironment, parseNodes, parseProposalInput, parseProposals, startable } from '../packages/core/src/canvas.ts'
import { cloudBrief } from '../packages/core/src/canvas-brief.ts'
import { stepsOf, taskAsk, taskItem, tokenView } from '../packages/core/src/factory-view.ts'
import { exists, git } from './support/repo.mjs'
import { commitIn, harness, plannedFeature } from './support/canvas.mjs'

const CLOUD = { agent: 'claude', id: 'env_0123456789', name: 'Default' }
const HOUR = 3_600_000

/** Place a cloud task and let its session open. */
async function inTheCloud(t, extra = {}) {
  const h = await harness(t, { withRemote: true })
  h.addTask('a', { cloud: CLOUD, ...extra })
  h.engine.place('a', 'builtin:feature')
  await h.settle()
  return h
}

const markOf = (h, id = 'a') => h.task(id).runs.at(-1).cloud.mark

/** What the cloud does: a commit on a branch of its own, and a PR with the mark. */
async function cloudOpensPr(h, { branch = 'claude/work', state = 'OPEN', mark = markOf(h), number = 12, file = 'src/a.ts' } = {}) {
  const clone = path.join(h.root, `cloud-${number}`)
  await git(h.root, 'clone', h.remotePath, clone)
  await git(clone, 'checkout', '-b', branch, `origin/${h.task('a').branch}`)
  await commitIn(clone, file, 'export {}\n')
  await git(clone, 'push', 'origin', `HEAD:refs/heads/${branch}`)
  h.log.cloudPrs.push({ number, url: `https://github.com/o/r/pull/${number}`, state, branch, base: 'main', mark })
}

/** The engine's clock, a while later. */
async function later(h, ms) {
  h.setNow(h.deps.now() + ms)
  await h.engine.checkSessions()
  await h.settle()
}

test('a cloud task has one step up to the PR and keeps what the flow has after it', () => {
  const nodes = cloudNodes(builtinNodes('feature'), CLOUD)
  assert.equal(nodes[0].kind, 'cloud')
  assert.deepEqual(nodes.slice(1).map((n) => n.kind), builtinNodes('feature').slice(builtinNodes('feature').findIndex((n) => n.kind === 'open_pr') + 1).map((n) => n.kind))
  assert.ok(nodes.every((n) => !n.sendBack || nodes.some((x) => x.id === n.sendBack.to)))
  // A flow that never opens a PR still ends.
  assert.deepEqual(cloudNodes(builtinNodes('feature').filter((n) => !['open_pr', 'watch_pr'].includes(n.kind)), CLOUD).map((n) => n.kind), ['cloud', 'finish'])
  assert.throws(() => parseNodes([nodes[0]]), /unknown kind/, 'nobody can put the step in a flow of their own')
})

test('environment ids are checked for each CLI', () => {
  assert.deepEqual(parseCloudEnvironment({ agent: 'claude', id: ' env_abcd1234 ', name: '' }), { agent: 'claude', id: 'env_abcd1234', name: 'env_abcd1234' })
  assert.equal(parseCloudEnvironment({ agent: 'codex', id: '68ab-12cd', name: 'web' }).name, 'web')
  for (const bad of [null, {}, { agent: 'claude', id: '68ab12cd' }, { agent: 'codex', id: 'a b' }, { agent: 'codex', id: '--env' }, { agent: 'codex', id: 'a;rm' }, { agent: 'other', id: 'env_abcd1234' }]) {
    assert.throws(() => parseCloudEnvironment(bad), undefined, JSON.stringify(bad))
  }
})

test('only the person chooses the cloud, never the plan', () => {
  assert.equal(parseProposals(JSON.stringify({ tasks: [{ key: 'a', title: 'x', cloud: CLOUD }] })).proposals[0].cloud, undefined)
  assert.equal(parseProposalInput([{ key: 'a', title: 'x', cloud: CLOUD }])[0].cloud.id, CLOUD.id)
  assert.throws(() => parseProposalInput([{ key: 'a', title: 'x', cloud: 'env' }]))
})

test('the plan hands the chosen environment to its tasks', async (t) => {
  const h = await harness(t)
  const plan = await plannedFeature(h)
  h.setState({ ...h.state(), researches: h.state().researches.map((r) => ({ ...r, cloud: CLOUD })) })
  assert.equal((await h.engine.researchDone(plan.id)).ok, true)
  const [proposal] = h.state().researches[0].proposals
  assert.deepEqual(proposal.cloud, CLOUD)
  const [task] = await h.engine.confirmResearch(plan.id, [proposal])
  assert.deepEqual(task.cloud, CLOUD)
})

test('cloud tasks take none of the places of this computer', async (t) => {
  const h = await harness(t, { withRemote: true })
  h.engine.setMaxRunning(1)
  h.addTask('local')
  h.engine.place('local', 'builtin:feature')
  await h.settle()
  for (const id of ['a', 'b']) {
    h.addTask(id, { cloud: CLOUD })
    h.engine.place(id, 'builtin:feature')
  }
  h.addTask('queued')
  h.engine.place('queued', 'builtin:feature')
  await h.settle()
  assert.equal(h.log.opened.length, 2)
  assert.equal(holdsSlot(h.task('a')), false)
  assert.equal(h.task('queued').status, 'queued')
  assert.deepEqual(startable(h.state()).slot, ['queued'])
  assert.equal(h.log.starts.length, 1, 'no agent of the cloud tasks runs here')
})

test('the session gets the whole task, on a branch GitHub has', async (t) => {
  const h = await inTheCloud(t, { note: '只做 CSV', attachments: ['shot.png'] })
  const [opened] = h.log.opened
  const task = h.task('a')
  assert.deepEqual(opened.target, CLOUD)
  assert.equal(opened.cwd, task.worktreePath)
  for (const part of ['# spec', '只做 CSV', 'shot.png', markOf(h), `從分支 ${task.branch} 開始`, 'Draft PR']) assert.ok(opened.prompt.includes(part), part)
  assert.doesNotMatch(opened.prompt, /VF canvas|^-/)
  assert.equal(await git(h.projectPath, 'ls-remote', 'origin', `refs/heads/${task.branch}`).then((s) => s.split('\t')[0]), task.baseSha)
  assert.equal(task.runs.at(-1).cloud.id, 'session_1')
  assert.equal(currentNode(task).kind, 'cloud')
  assert.match(tokenView(task, h.state().tasks, h.deps.now()).label, /^雲端執行中/)
})

test('its PR brings the task back: the branch is here, the starting one is gone, and the PR is watched', async (t) => {
  const h = await inTheCloud(t)
  const before = h.task('a')
  await cloudOpensPr(h)
  await later(h, 61_000)
  const task = h.task('a')
  assert.equal(task.pr.number, 12)
  assert.equal(task.branch, 'claude/work')
  assert.equal(currentNode(task).kind, 'watch_pr')
  assert.equal(task.status, 'running')
  assert.equal(await git(task.worktreePath, 'branch', '--show-current'), 'claude/work')
  assert.ok(await exists(path.join(task.worktreePath, 'src/a.ts')))
  assert.equal(task.baseSha, before.baseSha, 'the diff is the whole PR')
  assert.equal(await exists(before.worktreePath), false)
  assert.equal(await git(h.projectPath, 'branch', '--list', before.branch), '')
  assert.equal(await git(h.projectPath, 'ls-remote', 'origin', `refs/heads/${before.branch}`), '')
  assert.equal(h.log.watching.at(-1).target.pr, 12)
  assert.deepEqual(stepsOf(taskItem(task), h.state().templates).slice(0, 2).map((s) => s.state), ['done', 'now'])
})

test('a PR on the branch it started from keeps that branch', async (t) => {
  const h = await inTheCloud(t)
  const { branch } = h.task('a')
  await cloudOpensPr(h, { branch })
  await later(h, 61_000)
  assert.equal(h.task('a').branch, branch)
  assert.ok(await exists(path.join(h.task('a').worktreePath, 'src/a.ts')))
  assert.notEqual(await git(h.projectPath, 'ls-remote', 'origin', `refs/heads/${branch}`), '')
})

test('a PR already merged finishes the task', async (t) => {
  const h = await inTheCloud(t)
  await cloudOpensPr(h, { state: 'MERGED' })
  await later(h, 61_000)
  assert.equal(h.task('a').status, 'done')
  assert.equal(h.task('a').worktreePath, undefined)
})

test('what came back outside the scope waits for the person, and goes on once accepted', async (t) => {
  const h = await inTheCloud(t, { scope: { files: ['src/a.ts'], questions: [], checks: [] } })
  await cloudOpensPr(h, { file: 'package-lock.json' })
  await later(h, 61_000)
  assert.equal(h.task('a').waiting.kind, 'scope_exceeded')
  assert.match(h.task('a').waiting.reason, /^PR 帶回本機後/)
  await h.engine.decide('a', 'pass')
  await h.settle()
  assert.equal(currentNode(h.task('a')).kind, 'watch_pr')
  assert.equal(h.task('a').status, 'running')
})

test('bringing the PR back can be tried again without a second session', async (t) => {
  const h = await inTheCloud(t)
  await cloudOpensPr(h)
  fs.writeFileSync(path.join(h.task('a').worktreePath, 'mine.txt'), 'x')
  await later(h, 61_000)
  assert.equal(h.task('a').waiting.kind, 'launch_failed')
  assert.match(h.task('a').waiting.reason, /PR #12.*mine\.txt/)
  fs.rmSync(path.join(h.task('a').worktreePath, 'mine.txt'))
  await h.engine.decide('a', 'retry')
  await h.settle()
  assert.equal(h.log.opened.length, 1)
  assert.equal(currentNode(h.task('a')).kind, 'watch_pr')
})

test('a session that did not open says why, and a retry opens another', async (t) => {
  const h = await harness(t, { withRemote: true })
  const open = h.deps.openCloud
  h.deps.openCloud = async () => { throw new Error('Not signed in') }
  h.addTask('a', { cloud: CLOUD })
  h.engine.place('a', 'builtin:feature')
  await h.settle()
  assert.equal(h.task('a').waiting.kind, 'launch_failed')
  assert.match(h.task('a').waiting.reason, /Not signed in/)
  h.deps.openCloud = open
  await h.engine.decide('a', 'retry')
  await h.settle()
  assert.equal(h.task('a').runs.at(-1).cloud.id, 'session_1')
})

test('a project no PR can be opened for never starts a session', async (t) => {
  const h = await harness(t, { withRemote: true })
  h.log.pushProblem = '這個專案沒有 GitHub remote，開不了 PR'
  h.addTask('a', { cloud: CLOUD })
  h.engine.place('a', 'builtin:feature')
  await h.settle()
  assert.equal(h.task('a').waiting.kind, 'launch_failed')
  assert.equal(h.log.opened.length, 0)
})

test('GitHub is asked at most once a minute, and a quiet session asks the person', async (t) => {
  const h = await inTheCloud(t)
  await later(h, 0)
  const asked = h.log.cloudAsked
  await later(h, 15_000)
  assert.equal(h.log.cloudAsked, asked)
  await later(h, 60_000)
  assert.equal(h.log.cloudAsked, asked + 1)
  await later(h, 3 * HOUR)
  assert.equal(h.task('a').waiting.kind, 'cloud_quiet')
  assert.deepEqual(taskAsk(h.task('a')).offers.map((o) => o.label), ['繼續等', '傳訊息…', '重開雲端 session', '停止'])
  await h.engine.decide('a', 'go_on')
  assert.equal(h.task('a').status, 'running')
  await later(h, HOUR)
  assert.equal(h.task('a').status, 'running')
  await later(h, 2 * HOUR)
  await h.engine.decide('a', 'reply', { note: '先開 PR' })
  assert.deepEqual(h.log.told, [{ id: 'session_1', text: '先開 PR' }])
  assert.equal(h.task('a').status, 'running')
  // A PR ends the wait, whatever the person was asked.
  await later(h, 3 * HOUR)
  assert.equal(h.task('a').status, 'waiting')
  await cloudOpensPr(h)
  await later(h, 61_000)
  assert.equal(currentNode(h.task('a')).kind, 'watch_pr')
})

test('a session known to be over without a PR asks soon', async (t) => {
  const h = await inTheCloud(t)
  h.log.opened[0].ended()
  await later(h, 60_000)
  assert.equal(h.task('a').status, 'running')
  await later(h, 5 * 60_000)
  assert.match(h.task('a').waiting.reason, /已經停下/)
})

test('words go to the session; a link names the PR that lacks the mark', async (t) => {
  const h = await inTheCloud(t)
  await h.engine.adjust('a', '也要支援 TSV')
  assert.deepEqual(h.log.told.map((x) => x.text), ['也要支援 TSV'])
  assert.equal(h.task('a').adjustment, undefined)
  await cloudOpensPr(h, { mark: 'none' })
  await later(h, 61_000)
  assert.equal(h.task('a').pr, undefined)
  await assert.rejects(h.engine.adjust('a', 'https://github.com/other/r/pull/12'), { code: 'NO_PR' })
  await h.engine.adjust('a', 'https://github.com/o/r/pull/12')
  await h.settle()
  assert.equal(currentNode(h.task('a')).kind, 'watch_pr')
})

test('stopping lets the session go on, and going on follows it again', async (t) => {
  const h = await inTheCloud(t)
  const mark = markOf(h)
  await h.engine.stopLoop('a')
  assert.equal(h.task('a').parked.cloud.id, 'session_1')
  const asked = h.log.cloudAsked
  await later(h, 10 * 60_000)
  assert.equal(h.log.cloudAsked, asked)
  await h.engine.continueTask('a')
  await h.settle()
  assert.equal(h.log.opened.length, 1)
  assert.equal(markOf(h), mark)
  // 重開 is how the person asks for another one; the first one's PR is then not this task's.
  await h.engine.rerun('a')
  await h.settle()
  assert.equal(h.log.opened.length, 2)
  assert.notEqual(markOf(h), mark)
})

test('stopped while its session is being opened, it still knows that session', async (t) => {
  const h = await harness(t, { withRemote: true })
  let opened
  h.deps.openCloud = () => new Promise((resolve) => { opened = resolve })
  h.addTask('a', { cloud: CLOUD })
  h.engine.place('a', 'builtin:feature')
  for (let i = 0; i < 200 && !opened; i += 1) await new Promise((r) => setTimeout(r, 10))
  await h.engine.stopLoop('a')
  opened({ id: 'session_9' })
  await h.settle()
  assert.equal(h.task('a').status, 'confirmed')
  assert.equal(h.task('a').parked.cloud.id, 'session_9')
})

test('a host that ended while opening a session asks before opening another', async (t) => {
  const h = await inTheCloud(t)
  h.setState({ ...h.state(), tasks: h.state().tasks.map((x) => ({ ...x, runs: x.runs.map(({ cloud: _, ...r }) => r) })) })
  await later(h, 0)
  assert.equal(h.task('a').waiting.kind, 'launch_failed')
  assert.equal(h.log.opened.length, 1)
})

test('where a task runs can change while it stands outside its flow', async (t) => {
  const h = await inTheCloud(t)
  assert.throws(() => h.engine.editTask('a', { cloud: null }), { code: 'NOT_CONFIRMED' })
  await h.engine.stopLoop('a')
  h.engine.editTask('a', { cloud: null })
  assert.equal(h.task('a').cloud, undefined)
  assert.equal(h.task('a').parked, undefined, 'the steps of the cloud are not those of this computer')
  h.engine.place('a', 'builtin:feature')
  await h.settle()
  assert.equal(h.log.starts.length, 1)
  await h.engine.stopLoop('a')
  h.setState({ ...h.state(), tasks: h.state().tasks.map((x) => ({ ...x, pr: { number: 1, url: 'u' } })) })
  assert.throws(() => h.engine.editTask('a', { cloud: CLOUD }), { code: 'HAS_PR' })
})

test('deleting a stopped cloud task takes its starting branch off GitHub, unless something was added', async (t) => {
  const h = await inTheCloud(t)
  const { branch } = h.task('a')
  await h.engine.stopLoop('a')
  await h.engine.deleteTask('a')
  assert.equal(await git(h.projectPath, 'ls-remote', 'origin', `refs/heads/${branch}`), '')
  const other = await inTheCloud(t)
  const kept = other.task('a').branch
  await cloudOpensPr(other, { branch: kept, mark: 'none' })
  await other.engine.stopLoop('a')
  await other.engine.deleteTask('a')
  assert.notEqual(await git(other.projectPath, 'ls-remote', 'origin', `refs/heads/${kept}`), '')
})

test('the night list takes a cloud task without checking on this computer, but not one already there', async (t) => {
  const h = await inTheCloud(t)
  await assert.rejects(h.engine.night.add('a'), { code: 'IN_CLOUD' })
  h.addTask('b', { cloud: CLOUD, scope: { checks: ['npm test'], questions: [] } })
  await h.engine.night.add('b', 'builtin:feature')
  await h.engine.night.checksDone()
  assert.equal(h.log.preflights.length, 0)
  assert.equal(h.task('b').night.preflight.ok, true)
})

test('a brief leaves out what the task does not have', () => {
  const brief = cloudBrief({ taskTitle: 'x', mark: 'vibeflow-task: a-1', spec: 's', plan: null })
  assert.doesNotMatch(brief, /undefined|null|## plan|附了檔案|## 這張任務的範圍/)
})
