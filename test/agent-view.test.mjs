import test from 'node:test'
import assert from 'node:assert/strict'
import { checkCron } from '../packages/agent-server/src/triggers.ts'
import { agentWaits, assignmentTone, cronOf, doneText, goalsOf, goalTone, goalWord, limitReached, ordersOf, ordersText, orderText, repeatOf, timeline, usedText, whenText, workOf } from '../renderer/lib/agent-view.ts'

const LIMITS = { steps: 30, verifies: 3, activeMs: 7200_000 }
const USED = { steps: 2, verifies: 0, activeMs: 65_000, inputTokens: 1, outputTokens: 1500 }
const goal = (id, more = {}) => ({ id, agentId: 'a', title: id, text: id, criteria: [], status: 'running', limits: LIMITS, used: USED, grants: [], wakes: 0, createdAt: 1, ...more })
const wait = (kind, at = 1) => ({ status: 'waiting', waiting: { kind, reason: `為了 ${kind}`, at } })

test('what waits for the person: work to confirm, a draft, a question, a permission and an error, not a time or a limit', () => {
  const state = {
    agents: [{ id: 'a', name: '阿柴' }],
    goals: [goal('q', wait('question', 5)), goal('d', { status: 'draft', createdAt: 2 }), goal('t', wait('time')), goal('l', wait('quota')), goal('f', wait('factory')), goal('r'), goal('e', wait('error', 9))],
    threads: [{ id: 'dm-a', kind: 'direct', name: '阿柴', waiting: [{ agentId: 'a', request: { id: 'r.1', tool: 'Bash', text: 'rm x', scope: '' } }] }, { id: 'goal-q', kind: 'goal', name: 'q' }],
    assignments: [{ id: 's1', threadId: 'all', by: 'vibeflow', summary: '離線下單', status: 'draft', createdAt: 3, parts: [{}, {}] }, { id: 's2', threadId: 'all', by: 'a', summary: '做過的', status: 'running', createdAt: 1, parts: [] }],
  }
  assert.deepEqual(agentWaits(state).map((w) => w.goalId ?? w.threadId), ['dm-a', 'all', 'd', 'q', 'e'])
  assert.equal(agentWaits(state)[3].reason, '等你回答：為了 question')
  assert.deepEqual((({ name, title, assignmentId, reason }) => [name, title, assignmentId, reason])(agentWaits(state)[1]), ['VibeFlow', '離線下單', 's1', '等你確認分工：2 項'])
  assert.deepEqual([goalWord(goal('x', wait('quota'))), goalTone(goal('x', wait('quota'))), goalTone(goal('x', { status: 'draft' }))], ['等額度恢復', 'quiet', 'warning'])
})

test('goals: what needs the person, then what goes on, then the last to end', () => {
  const goals = [goal('old', { status: 'done', endedAt: 5 }), goal('new', { status: 'stopped', endedAt: 9 }), goal('on', { createdAt: 3 }), goal('ask', wait('question')), goal('other', { agentId: 'b' })]
  assert.deepEqual(goalsOf(goals, 'a').map((g) => g.id), ['ask', 'on', 'new', 'old'])
})

test('work: a goal whose order waits for the person waits too, and orders of no goal are kept apart', () => {
  const order = (id, goalId, status, at = 1) => ({ id, agentId: 'a', goalId, status, at, items: [] })
  const orders = [order('1', 'on', 'done', 9), order('2', 'on', 'going', 2), order('3', 'on', 'waiting', 1), order('4', 'run', 'going'), order('5', undefined, 'stopped', 8), order('6', undefined, 'going', 3), { ...order('7', undefined, 'going'), agentId: 'b' }]
  const { waiting, going, over, chat } = workOf([goal('on'), goal('run'), goal('ask', wait('question')), goal('end', { status: 'done', endedAt: 1 })], orders, 'a')
  const ids = (list) => list.map((x) => x.id).sort()
  assert.deepEqual([ids(waiting), ids(going), ids(over), chat.map((o) => o.id)], [['ask', 'on'], ['run'], ['end'], ['6', '5']])
  assert.deepEqual(ordersOf(orders, 'on').map((o) => o.id), ['3', '2', '1'])
})

test('where an order is, in one line', () => {
  const item = (stage, more = {}) => ({ id: stage, title: stage, stage, ...more })
  assert.equal(orderText({ status: 'sending', items: [] }), '正在送到工廠')
  assert.equal(orderText({ status: 'gone', items: [item('完成', { over: true })] }), '已從工廠刪除')
  assert.equal(orderText({ status: 'waiting', items: [item('規格等你確認', { waits: true })] }), '等你：規格等你確認')
  assert.equal(orderText({ status: 'waiting', items: [item('完成', { over: true }), item('實作'), item('審查', { waits: true })] }), '3 項，1 項結束，1 項等你')
})

test('a limit reached offers more of that one only', () => {
  assert.equal(limitReached(goal('g')), null)
  assert.deepEqual(limitReached(goal('g', { used: { ...USED, steps: 30 } })), { steps: 40 })
  assert.deepEqual(limitReached(goal('g', { used: { ...USED, verifies: 3 }, limits: { ...LIMITS, outputTokens: 1000 } })), { verifies: 5, outputTokens: 3000 })
  assert.deepEqual(usedText(goal('g')), ['2／30 步', '驗證 0／3 次', '執行 1 分鐘（上限 2 小時）', '輸出 2k token'])
})

test('a record reads as lines: a reply said twice counts once, results tell what failed', () => {
  const events = [
    { type: 'message', from: 'person', text: '開始', source: 'webhook', external: '{"x":1}' },
    { type: 'run-started', runId: 'r', agentId: 'a', what: 'step' },
    { type: 'tool', runId: 'r', name: 'Bash', text: 'ls' },
    { type: 'tool-result', runId: 'r', text: 'no', failed: true, full: 'f.txt' },
    { type: 'said', runId: 'r', text: '好了 ' },
    { type: 'message', from: 'agent', name: '阿柴', text: '好了' },
    { type: 'run-ended', runId: 'r', outcome: 'done' },
    { type: 'verdict', round: 1, results: [{ id: 'c1', pass: true, evidence: '有' }, { id: 'c2', pass: false, evidence: '沒有' }] },
    { type: 'goal', status: 'incomplete', reason: '到了上限' },
  ].map((e, i) => ({ seq: i + 1, at: 1, ...e }))
  assert.deepEqual(timeline(events).map((e) => [e.kind, e.label, e.failed ?? false]), [
    ['person', 'Webhook', false], ['mark', '執行一步開始', false], ['work', 'Bash', false], ['work', '失敗', true], ['agent', '說', false], ['verdict', '第 1 次驗證：1／2 通過', true], ['mark', '工作：未完成', false],
  ])
  assert.equal(timeline(events)[0].text, '開始\n\n{"x":1}')
  assert.equal(timeline(events)[3].full, 'f.txt')
})

test('a schedule\'s fields make a cron the server takes, and come back from it', () => {
  for (const [repeat, day, text] of [['daily', 1, '每天 09:05'], ['weekdays', 1, '平日 09:05'], ['weekly', 0, '每週日 09:05']]) {
    const cron = cronOf(repeat, '09:05', day)
    checkCron(cron, 'Asia/Taipei', Date.now())
    assert.deepEqual(repeatOf(cron), { repeat, time: '09:05', weekday: day })
    assert.equal(whenText({ kind: 'cron', cron, timezone: 'Asia/Taipei' }, 'Asia/Taipei'), text)
  }
  assert.equal(repeatOf('*/20 9 * * 1,3').repeat, 'custom')
  assert.equal(whenText({ kind: 'cron', cron: '0 9 1 * *', timezone: 'UTC' }, 'Asia/Taipei'), 'cron 0 9 1 * *（UTC）')
})

test('split work in few words: how much is done, what of it needs the person, and the pull requests a part waits for', () => {
  const parts = (...states) => ({ status: 'running', parts: states.map((state) => ({ state })) })
  assert.equal(doneText(parts('done', 'cancelled', 'going')), '1／2 項完成')
  assert.deepEqual([parts('going', 'waiting'), parts('going', 'needs'), parts('done', 'blocked'), { status: 'draft', parts: [] }, { status: 'over', parts: [] }].map(assignmentTone), ['work', 'warning', 'warning', 'warning', 'quiet'])
  const order = (status, ...items) => ({ status, items })
  assert.equal(ordersText([order('going', { pr: { number: 12 } }), order('done', { pr: { number: 11 }, over: true })]), '2 張訂單（1 張結束）・PR #12 還沒合併')
  assert.equal(ordersText([order('waiting', {})]), '1 張訂單・工廠等你處理')
})
