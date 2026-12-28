import test from 'node:test'
import assert from 'node:assert/strict'
import { NO_REMOTE, builtinNodes, defaultCanvasState } from '../packages/core/src/canvas.ts'
import {
  WAIT_ACTIONS, answersText, canvasAttentionItem, doingNow, factoryLists, findItem, leftWork, outcomeLine, planStop, sessionOf, spent, statusLine, stepsOf, taskAsk, tasteScoringLabel, typeLabel, waitedFor,
} from '../renderer/lib/canvas-view.ts'

const { templates } = defaultCanvasState(0)
const task = (id, status, extra = {}) => ({ id, title: id, projectPath: '/p/app', projectName: 'app', after: [], status, createdAt: 0, runs: [], ...extra })
const plan = (id, status, extra = {}) => ({ id, title: id, projectPath: '/p/app', projectName: 'app', background: '', agent: 'claude', sessionId: id, status, createdAt: 0, kind: 'feature', ...extra })
const placed = (index, extra = {}) => ({ templateId: 'builtin:feature', templateName: '新功能', version: 1, nodes: builtinNodes('feature'), index, rounds: {}, ...extra })
const ids = (items) => items.map((i) => i.id)

test('plans and tasks share the lists, and nothing shows twice (factory-autopilot AC-12)', () => {
  const state = {
    researches: [
      plan('asks', 'waiting', { waiting: { reason: 'x', at: 30 } }),
      plan('ready', 'awaiting_confirm', { reportedAt: 10 }),
      plan('passing', 'awaiting_confirm', { reportedAt: 5, autoPass: true }),
      plan('writing', 'researching', { createdAt: 9 }),
      plan('confirmed', 'confirmed', { taskIds: ['run'] }),
      plan('orphan', 'confirmed', { taskIds: ['gone'], confirmedAt: 1 }),
      plan('answer', 'concluded', { reportedAt: 50 }),
    ],
    tasks: [
      task('stuck', 'waiting', { waiting: { kind: 'question', reason: 'x', at: 20 }, placement: placed(0) }),
      task('run', 'running', { createdAt: 4, placement: placed(1) }),
      task('later', 'confirmed', { createdAt: 3 }),
      task('tonight', 'queued', { night: { at: 1 }, placement: placed(0) }),
      task('after-step', 'running', { createdAt: 2, night: { at: 1, afterStep: true }, placement: placed(0) }),
      task('old', 'done', { doneAt: 40 }),
    ],
  }
  const lists = factoryLists(state)
  assert.deepEqual(ids(lists.waiting), ['ready', 'stuck', 'asks'], 'the longest wait first')
  assert.deepEqual(ids(lists.running), ['writing', 'run', 'later', 'after-step', 'passing'])
  assert.deepEqual(ids(lists.done), ['answer', 'old', 'orphan'])
  assert.equal(findItem(state, 'run').kind, 'task')
  assert.equal(findItem(state, 'confirmed').kind, 'plan')
  assert.equal(findItem(state, null), null)
})

test('the steps start at planning, mark where it stands and leave 收工 out', () => {
  const steps = (id, status, extra) => stepsOf({ kind: 'task', id, task: task(id, status, extra) }, templates).map((s) => s.state)
  assert.deepEqual(steps('a', 'waiting', { researchId: 'r', placement: placed(1) }), ['done', 'done', 'wait', 'todo', 'todo', 'todo', 'todo'])
  assert.deepEqual(steps('a', 'queued', { placement: placed(0) }), Array(6).fill('todo'))
  assert.deepEqual(steps('a', 'confirmed', { suggestedLoop: 'builtin:pr' }), ['todo'])
  assert.ok(steps('a', 'done', { placement: placed(6) }).every((s) => s === 'done'))
  const planning = stepsOf({ kind: 'plan', id: 'p', plan: plan('p', 'researching') }, templates)
  assert.deepEqual(planning.slice(0, 2).map((s) => [s.label, s.state]), [['規劃', 'now'], ['實作', 'todo']])
  assert.equal(stepsOf({ kind: 'plan', id: 'p', plan: plan('p', 'concluded', { kind: 'investigation' }) }, templates).length, 1)
})

test('every reason to wait is asked as a question with a way to settle it (factory-autopilot AC-13)', async () => {
  const kinds = Object.keys(WAIT_ACTIONS)
  const removed = []
  const decisions = { decide: async () => {}, remove: async (id) => { removed.push(id) } }
  for (const kind of kinds) {
    const waiting = task('t', 'waiting', { placement: placed(2), waiting: { kind, reason: '原因', at: 1 }, ...(kind === 'adjust' ? { adjustment: { n: 1, status: 'proposed', effect: 'spec' } } : {}) })
    const item = canvasAttentionItem(waiting, decisions)
    assert.ok(item.title && item.title !== 't', `${kind} says what it asks`)
    assert.ok(item.actions.length > 0, `${kind} has a button`)
  }
  const failed = canvasAttentionItem(task('t', 'waiting', { placement: placed(0), waiting: { kind: 'launch_failed', reason: 'x', at: 1 } }), decisions)
  await failed.actions.find((a) => a.id === 'delete').run()
  assert.deepEqual(removed, ['t'])
})

test('a finished row says the PR, the stops and the send-backs; old tasks have no stop count', () => {
  const done = (extra) => ({ kind: 'task', id: 't', task: task('t', 'done', extra) })
  assert.equal(outcomeLine(done({ pr: { number: 7 }, stops: 2, runs: [{ result: 'fail' }, { result: 'pass' }] })), 'PR #7 · 停下 2 次 · 退回 1 次')
  assert.equal(outcomeLine(done({})), '沒有 PR · 退回 0 次')
  assert.deepEqual([leftWork(done({})), leftWork(done({ worktreePath: '/w' })), leftWork({ kind: 'task', task: task('t', 'running', { worktreePath: '/w' }) })], [false, true, false])
  assert.equal(typeLabel(done({}), templates), '未選流程')
  assert.equal(statusLine(done({}), [], 0), '完成')
})

test('the taste line says what the scorer did, and old tasks have no record (AC-30)', () => {
  assert.equal(tasteScoringLabel({}), '品味評分沒有紀錄')
  assert.equal(tasteScoringLabel({ tasteScoring: 'queued' }), '品味評分排隊中')
  assert.equal(tasteScoringLabel({ tasteScoring: 'done', tasteCandidates: 3 }), '評出 3 個品味候選')
  assert.equal(tasteScoringLabel({ tasteScoring: 'skipped' }), '沒有可評的材料')
})

const offers = (t) => taskAsk(t).offers.map((o) => o.id)
const primary = (asked) => asked.offers.find((o) => o.primary)?.id

test('each wait offers what fits where the task stands (factory-first AC-12, AC-14, AC-16)', () => {
  const at = (index, kind, extra = {}) => task('t', 'waiting', { placement: placed(index), waiting: { kind, reason: 'x', at: 1 }, ...extra })
  assert.ok(!offers(at(0, 'check_failed')).includes('finish'), '實作 has no PR to skip')
  assert.ok(offers(at(3, 'check_failed')).includes('finish'), '開 PR has')
  assert.equal(primary(taskAsk(at(0, 'check_failed'))), 'fix')

  const run = { seq: 1, nodeId: 'f-1', nodeName: '實作', startedAt: 1, sessionId: 's' }
  assert.equal(primary(taskAsk(at(0, 'session_lost', { runs: [run] }))), 'go_on')
  const codex = at(0, 'session_lost', { runs: [{ ...run, sessionId: undefined }] })
  assert.deepEqual([offers(codex), primary(taskAsk(codex))], [['retry', 'stop'], 'retry'])
  assert.equal(taskAsk(codex).offers[0].label, '重跑這一步')

  const watch = taskAsk(at(4, 'pr_watch_failed')).offers.find((o) => o.id === 'finish')
  assert.equal(watch.label, '不再監看，直接收工', 'its PR is already there')

  const blocked = (reason) => primary(taskAsk(at(3, 'pr_blocked', { waiting: { kind: 'pr_blocked', reason, at: 1 } })))
  assert.deepEqual([blocked(NO_REMOTE), blocked('gh 沒有登入')], ['finish', 'retry'], 'signing in is worth another look, a missing remote is not')
  const night = task('t', 'waiting', { placement: placed(0), waiting: { kind: 'preflight', reason: `入夜檢查沒過：${NO_REMOTE}`, at: 1 } })
  assert.equal(primary(taskAsk(night)), 'start')
})

test('a plan that stopped asks in the same shape as a task (factory-first AC-9)', () => {
  const stopped = (waiting) => planStop(plan('p', 'waiting', { waiting: { reason: '原因', at: 1, ...waiting } }))
  assert.equal(planStop(plan('p', 'researching')), null)
  assert.deepEqual([stopped({ kind: 'question' }).title, primary(stopped({ kind: 'question' }))], ['agent 在等你回答', 'reply'])
  assert.deepEqual(stopped({ kind: 'files_changed', files: ['a.ts', 'b.ts'] }).evidence, ['原因', '檔案：a.ts、b.ts'])
  const many = (n) => stopped({ kind: 'files_changed', files: Array.from({ length: n }, (_, i) => `node_modules/${i}.js`) }).evidence[1]
  assert.match(many(30), /^檔案：node_modules\/0\.js、.*…等 30 個$/)
  assert.ok(many(500).length < 400 && many(500).endsWith('…等 500 個以上'), 'a forgotten node_modules does not fill the page')
  assert.deepEqual(stopped({ kind: 'permission', request: { id: 'r', tool: 'Bash', text: 'ls' } }).offers.map((o) => o.id), ['allow', 'deny'])
  const unknown = stopped({ kind: 'permission' })
  assert.match(unknown.title, /終端機/)
  assert.ok(!unknown.offers.some((o) => o.id === 'allow'), 'Enter could pick anything')
  assert.deepEqual(stopped({}).offers.map((o) => o.id), ['go_on'], 'one stopped before reasons were kept')

  // Esc on a trust or login screen would quit the agent.
  const silent = { kind: 'permission', silent: true, reason: '沒有動靜', at: 1 }
  assert.deepEqual(planStop(plan('p', 'waiting', { waiting: silent })).offers, [])
  const step = task('t', 'waiting', { placement: placed(0), waiting: silent })
  assert.deepEqual([taskAsk(step).title, offers(step)], ['agent 沒有動靜，請到終端機看一下', ['stop']])
  const none = { decide: async () => {}, decidePlan: async () => {}, remove: async () => {} }
  assert.equal(canvasAttentionItem(step, none).actions[0].id, 'open-terminal')
})

test('a changed answer goes back in the person\'s words, an unchanged one as agreed (factory-first AC-11)', () => {
  const text = answersText([{ question: '編碼？', suggestion: 'BOM' }, { question: '上限？', suggestion: '1 萬筆' }], ['BOM', ' 5 千筆 '])
  assert.match(text, /1\. 編碼？ → BOM（照你的建議）\n2\. 上限？ → 5 千筆\n/)
  assert.match(text, /scope\.json/)
})

test('a row says what its agent does, how long it waited and what it cost (factory-first AC-20, AC-21, AC-26)', () => {
  const activity = (extra) => ({ activity: { state: 'working', ...extra }, todos: null })
  assert.equal(doingNow(null), null)
  assert.deepEqual(doingNow(activity({ tool: 'Bash' })), { text: '執行指令', done: 0, total: 0 })
  assert.equal(doingNow(activity({ tool: 'mcp__db__query' })).text, '使用 db__query')
  assert.equal(doingNow(activity({})).text, '思考中')
  assert.equal(doingNow({ activity: { state: 'waiting', waitingFor: 'input' }, todos: null }), null)
  const todos = [{ content: '讀規格', status: 'completed' }, { content: '寫匯出', activeForm: '正在寫匯出', status: 'in_progress' }, { content: '測試', status: 'pending' }]
  assert.deepEqual(doingNow({ ...activity({ tool: 'Edit' }), todos }), { text: '正在寫匯出', done: 1, total: 3 })

  const since = (minutes) => waitedFor({ kind: 'task', task: task('t', 'waiting', { waiting: { kind: 'question', at: 1e9 } }) }, 1e9 + minutes * 60_000)
  assert.deepEqual([0, 12, 59, 60, 23 * 60, 49 * 60].map(since), ['剛剛', '等了 12 分', '等了 59 分', '等了 1 小時', '等了 23 小時', '等了 2 天'])

  const u = (n) => ({ input: n, output: n, cacheRead: n, cacheWrite: n, reasoning: 0 })
  assert.equal(spent([undefined, null]), null)
  assert.deepEqual(spent([u(1), undefined, u(2)]), { ...u(3), turns: 0 })
})

test('a stopped task says where it stands, and the session of an item is the one at work', () => {
  const parked = { kind: 'task', task: task('t', 'confirmed', { parked: placed(1) }) }
  assert.equal(statusLine(parked, [], 0), '已停止，停在「驗收」')
  assert.deepEqual(stepsOf(parked, templates).slice(0, 3).map((s) => s.state), ['done', 'todo', 'todo'], 'what it finished still shows')
  assert.equal(statusLine({ kind: 'plan', plan: plan('p', 'researching', { createdAt: 0 }) }, [], 5 * 60_000), '規劃中 · 5 分')
  assert.equal(statusLine({ kind: 'plan', plan: plan('p', 'waiting', { waiting: { kind: 'question', reason: 'x', at: 1 } }) }, [], 0), '等你回覆')
  assert.equal(sessionOf({ kind: 'plan', id: 'p', plan: { id: 'p' } }), 'canvas_r_p')
  assert.equal(sessionOf({ kind: 'task', id: 't', task: task('t', 'running', { runs: [{ seq: 1, endedAt: 2 }, { seq: 2 }] }) }), 'canvas_n_t_2')
  assert.equal(sessionOf({ kind: 'task', id: 't', task: task('t', 'done') }), null)
})
