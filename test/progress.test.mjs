import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  activityFromHook,
  addUsage,
  claudeUsageTotal,
  describeNotification,
  diffProgress,
  emptyUsage,
  formatTokens,
  initialClaudeState,
  initialCodexState,
  latestActivity,
  normalizeUsage,
  PROGRESS_TEXT_MAX,
  progressSummary,
  reduceClaudeLine,
  reduceCodexLine,
  totalTokens,
} from '../packages/core/src/progress.ts'

// Trimmed recordings of real runs (Claude Code 2.1.288 / Codex 0.144.5), see
// progress.ts. Expected numbers below were summed from these files by hand.
const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'progress')
const lines = (name) => fs.readFileSync(path.join(FIXTURES, name), 'utf8').split('\n').filter(Boolean)
const foldClaude = (ls) => ls.reduce(reduceClaudeLine, initialClaudeState())
const foldCodex = (ls) => ls.reduce(reduceCodexLine, initialCodexState())

test('Claude TodoWrite — the last list wins, every step completed', () => {
  const state = foldClaude(lines('claude-todowrite.jsonl'))
  assert.deepEqual(
    state.todos.map((t) => [t.content, t.status]),
    [
      ['Create b.txt containing b', 'completed'],
      ['Create c.txt containing c', 'completed'],
      ['Use subagent to read a.txt and report content', 'completed'],
    ]
  )
})

test('Claude TodoWrite — a partial transcript shows the list as it was then', () => {
  const all = lines('claude-todowrite.jsonl')
  const thirdWrite = all.findIndex((l, i) => l.includes('"TodoWrite"') && all.slice(0, i).filter((x) => x.includes('"TodoWrite"')).length === 2)
  const state = foldClaude(all.slice(0, thirdWrite + 1))
  assert.deepEqual(state.todos.map((t) => t.status), ['completed', 'in_progress', 'pending'])
  assert.equal(state.activity.state, 'working')
  assert.equal(state.activity.tool, 'TodoWrite')
})

test('Claude TaskCreate/TaskUpdate — items keep their ids and follow updates', () => {
  const state = foldClaude(lines('claude-tasks.jsonl'))
  assert.deepEqual(
    state.todos.map((t) => [t.id, t.content, t.status]),
    [
      ['1', 'Create b.txt containing b', 'completed'],
      ['2', 'Create c.txt containing c', 'completed'],
      ['3', 'Use subagent to read a.txt and report', 'completed'],
    ]
  )
  assert.deepEqual(state.pendingTasks, {})
})

test('Claude TaskUpdate — deleted removes the item, failed update is ignored', () => {
  const create = (id, toolId, subject) => [
    JSON.stringify({ type: 'assistant', message: { id: `m${toolId}`, content: [{ type: 'tool_use', id: toolId, name: 'TaskCreate', input: { subject } }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: toolId }] }, toolUseResult: { task: { id, subject } } }),
  ]
  const update = (toolId, input, result) => [
    JSON.stringify({ type: 'assistant', message: { id: `m${toolId}`, content: [{ type: 'tool_use', id: toolId, name: 'TaskUpdate', input }] } }),
    JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: toolId }] }, toolUseResult: result }),
  ]
  const state = foldClaude([
    ...create('1', 't1', 'one'),
    ...create('2', 't2', 'two'),
    ...update('t3', { taskId: '1', status: 'deleted' }, { success: true }),
    ...update('t4', { taskId: '2', status: 'completed' }, { success: false }),
  ])
  assert.deepEqual(state.todos.map((t) => [t.id, t.status]), [['2', 'pending']])
})

test('Claude usage — one count per message id even when a reply spans lines', () => {
  const all = lines('claude-todowrite.jsonl')
  const assistantLines = all.filter((l) => l.includes('"type":"assistant"')).length
  const state = foldClaude(all)
  assert.ok(assistantLines > Object.keys(state.usageById).length, 'fixture repeats message ids')
  assert.deepEqual(claudeUsageTotal(state), {
    input: 94,
    output: 2364,
    cacheRead: 485121,
    cacheWrite: 22025,
    reasoning: 907,
    // The prompt counts; the <task-notification> a finished background agent leaves does not.
    turns: 1,
  })
  assert.equal(state.contextTokens, 48920)
})

test('Claude sub-agent transcript — usage counted on its own', () => {
  const state = foldClaude(lines('claude-todowrite-subagent.jsonl'))
  assert.deepEqual(claudeUsageTotal(state), { input: 18, output: 355, cacheRead: 28623, cacheWrite: 31752, reasoning: 190, turns: 0 })
  assert.equal(state.todos, null)
})

test('Claude activity — end_turn means waiting for input', () => {
  const state = foldClaude(lines('claude-tasks.jsonl'))
  assert.equal(state.activity.state, 'waiting')
  assert.equal(state.activity.waitingFor, 'input')
  assert.ok(state.activity.at > 0)
  assert.ok(state.startedAt <= state.activity.at)
})

test('Codex update_plan — last plan wins; usage is the last cumulative count', () => {
  const state = foldCodex(lines('codex-plan.jsonl'))
  assert.equal(state.cwd, '/repo')
  assert.deepEqual(
    state.todos.map((t) => [t.content, t.status]),
    [
      ['Create b.txt containing b', 'completed'],
      ['Create c.txt containing c', 'completed'],
    ]
  )
  // total_token_usage: input 95820 of which 67840 cached.
  assert.deepEqual(state.usage, { input: 27980, output: 262, cacheRead: 67840, cacheWrite: 0, reasoning: 19, turns: 1 })
  assert.equal(state.contextTokens, 16139)
  assert.equal(state.activity.state, 'waiting')
})

test('Codex — a run in progress shows the tool being called', () => {
  const all = lines('codex-plan.jsonl')
  const state = foldCodex(all.slice(0, all.findIndex((l) => l.includes('apply_patch')) + 1))
  assert.deepEqual(state.activity, { state: 'working', tool: 'apply_patch', at: state.activity.at })
  assert.deepEqual(state.todos.map((t) => t.status), ['in_progress', 'pending'])
})

test('no todo tool used — todos stay null', () => {
  const state = foldClaude([
    JSON.stringify({ type: 'assistant', timestamp: '2026-10-05T00:00:00Z', message: { id: 'm1', stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 2 }, content: [{ type: 'text', text: 'hi' }] } }),
  ])
  assert.equal(state.todos, null)
  assert.equal(totalTokens(claudeUsageTotal(state)), 3)
})

test('broken and truncated lines are skipped, the rest still counts', () => {
  const all = lines('claude-todowrite.jsonl')
  const broken = ['not json', '{"type":"assistant","message":', '42', 'null', ...all, all[5].slice(0, 30)]
  assert.deepEqual(foldClaude(broken).todos, foldClaude(all).todos)
  assert.deepEqual(claudeUsageTotal(foldClaude(broken)), claudeUsageTotal(foldClaude(all)))
  const codex = lines('codex-plan.jsonl')
  assert.deepEqual(foldCodex(['{', ...codex, '{"type":"event_msg","payload":{"type":"token_count","info":null}}']).usage, foldCodex(codex).usage)
})

test('Claude — turns count only messages someone sent the agent', () => {
  const user = (fields, content) => JSON.stringify({ type: 'user', timestamp: '2026-10-05T14:00:00Z', ...fields, message: { role: 'user', content } })
  const state = foldClaude([
    user({ origin: { kind: 'human' } }, '任務標題：Fix it'),
    user({ origin: { kind: 'human' } }, [{ type: 'text', text: '<vibeflow from="m1 Master">next</vibeflow>' }]),
    user({ origin: { kind: 'task-notification' } }, '<task-notification>done</task-notification>'),
    user({ isMeta: true }, 'Base directory for this skill: …'),
    user({ isSidechain: true }, 'sub-agent prompt'),
    user({ isCompactSummary: true }, 'This session is being continued…'),
    user({}, [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }]),
    // Older Claude Code writes no origin: these prefixes are what is left to tell them apart.
    user({}, '<local-command-stdout>ok</local-command-stdout>'),
    user({}, '<command-name>/clear</command-name>'),
    user({}, '[Request interrupted by user]'),
    user({}, 'typed without origin'),
  ])
  assert.equal(state.turns, 3)
  assert.equal(claudeUsageTotal(state).turns, 3)
})

test('Claude — an interrupt puts the agent back at its prompt', () => {
  const line = (type, message) => JSON.stringify({ type, timestamp: '2026-10-05T14:00:00Z', message })
  const state = foldClaude([
    line('assistant', { id: 'm1', content: [{ type: 'tool_use', id: 'b1', name: 'Bash', input: {} }] }),
    line('user', { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'b1', content: 'cancelled', is_error: true }] }),
    line('user', { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] }),
  ])
  assert.equal(state.activity.state, 'waiting')
  assert.equal(state.activity.waitingFor, 'input')
})

test('Codex — each user_message is a turn, and token_count keeps the count', () => {
  const ev = (payload) => JSON.stringify({ type: 'event_msg', timestamp: '2026-10-05T14:00:00Z', payload })
  const state = foldCodex([
    ev({ type: 'user_message', message: 'one' }),
    ev({ type: 'token_count', info: { total_token_usage: { input_tokens: 10, output_tokens: 1 } } }),
    ev({ type: 'user_message', message: 'two' }),
  ])
  assert.equal(state.usage.turns, 2)
  assert.equal(state.usage.input, 10)
})

test('usage helpers — add, total, normalize', () => {
  const a = { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, reasoning: 1 }
  assert.deepEqual(addUsage(a, a), { input: 2, output: 4, cacheRead: 6, cacheWrite: 8, reasoning: 2, turns: 0 })
  assert.equal(addUsage(a, { ...emptyUsage(), turns: 3 }).turns, 3, 'usage stored before turns were counted reads as 0')
  assert.equal(totalTokens(a), 10)
  assert.deepEqual(normalizeUsage({ input: 5, output: 'x' }), { ...emptyUsage(), input: 5 })
  assert.equal(normalizeUsage('nope'), undefined)
})

test('hook events — permission vs idle vs working; newer reading wins', () => {
  assert.deepEqual(activityFromHook({ hook_event_name: 'Notification', notification_type: 'permission_prompt' }, 5), { state: 'waiting', waitingFor: 'permission', at: 5 })
  assert.deepEqual(activityFromHook({ hook_event_name: 'Notification', notification_type: 'idle_prompt' }, 5), { state: 'waiting', waitingFor: 'input', at: 5 })
  assert.deepEqual(activityFromHook({ hook_event_name: 'Stop' }, 5), { state: 'waiting', waitingFor: 'input', at: 5 })
  assert.deepEqual(activityFromHook({ hook_event_name: 'UserPromptSubmit' }, 5), { state: 'working', at: 5 })
  assert.equal(activityFromHook({ hook_event_name: 'SessionStart' }, 5), null)
  assert.equal(activityFromHook({ hook_event_name: 'Notification', notification_type: 'auth_success' }, 5), null, 'news is not a wait')
  assert.equal(activityFromHook({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: {} }, 5).waitingFor, 'permission')
  assert.equal(activityFromHook({ hook_event_name: 'PermissionRequest', agent_id: 'sub', tool_name: 'Bash', tool_input: {} }, 5), null)
  assert.equal(activityFromHook('junk', 5), null)

  const transcript = { state: 'working', tool: 'Bash', at: 10 }
  const permission = { state: 'waiting', waitingFor: 'permission', at: 11 }
  assert.equal(latestActivity(transcript, permission), permission)
  // Approved: the tool_result lands after the hook and the transcript wins again.
  assert.equal(latestActivity({ state: 'working', at: 12 }, permission).state, 'working')
  assert.equal(latestActivity(transcript, null), transcript)
})

test('hook events — only a notification that waits on the person reads as a wait, and never as a permission it is not', () => {
  const read = (notification_type, message) => activityFromHook({ hook_event_name: 'Notification', ...(notification_type ? { notification_type } : {}), ...(message ? { message } : {}) }, 5)
  const permission = { state: 'waiting', waitingFor: 'permission', at: 5 }
  const working = { state: 'working', at: 5 }
  const asks = (question) => ({ ...permission, question })
  // Every type in https://code.claude.com/docs/en/hooks#notification
  const expected = {
    permission_prompt: permission,
    idle_prompt: { state: 'waiting', waitingFor: 'input', at: 5 },
    auth_success: null,
    auth_storage_failure: null,
    elicitation_dialog: asks('內容在終端機'),
    elicitation_url_dialog: asks('內容在終端機'),
    elicitation_complete: null,
    elicitation_response: working,
    agent_needs_input: asks('內容在終端機'),
    agent_completed: null,
    quota_auto_resume_fired: working,
    quota_auto_resume_stale: null,
    quota_auto_resume_disabled: null,
    plugin_notification: null,
  }
  for (const [type, activity] of Object.entries(expected)) assert.deepEqual(read(type), activity, type)
  assert.deepEqual(read(undefined), permission, 'an older CLI names no type')
  assert.deepEqual(read('something_new'), asks('內容在終端機'), 'an unknown type may be a dialog, but is not called a permission')
  assert.deepEqual(read('elicitation_dialog', 'Which workspace?'), asks('Which workspace?'))
})

test('Claude AskUserQuestion — the card waits with every question until the answer lands', () => {
  const ask = (questions) => JSON.stringify({ type: 'assistant', timestamp: '2026-12-25T03:00:00.000Z', message: { id: 'q', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name: 'AskUserQuestion', input: { questions } }] } })
  const asked = reduceClaudeLine(initialClaudeState(), ask([
    { question: '要包含已完成的卡片嗎？', options: [{ label: '包含' }, { label: '不包含' }] },
    { question: 'Esc 要做什麼？' },
  ]))
  const at = Date.parse('2026-12-25T03:00:00.000Z')
  assert.deepEqual(asked.activity, { state: 'waiting', waitingFor: 'permission', question: '要包含已完成的卡片嗎？（包含／不包含）\nEsc 要做什麼？', at })
  const answered = reduceClaudeLine(asked, JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }))
  assert.equal(answered.activity.state, 'working')
  assert.equal(answered.activity.question, undefined)
  assert.deepEqual(reduceClaudeLine(initialClaudeState(), ask('junk')).activity, { state: 'working', tool: 'AskUserQuestion', at }, 'an unknown shape is just a tool call')
})

const reading = (todos, activity = { state: 'working' }) => ({
  todos,
  runUsage: emptyUsage(),
  totalUsage: emptyUsage(),
  activity,
})
const item = (content, status, id) => ({ content, status, ...(id ? { id } : {}) })

test('diffProgress — first reading is a baseline, never announced', () => {
  assert.deepEqual(diffProgress(undefined, reading([item('a', 'completed')], { state: 'waiting' })), [])
})

test('diffProgress — step completed, then all completed, each once', () => {
  const r1 = reading([item('a', 'in_progress'), item('b', 'pending')])
  const r2 = reading([item('a', 'completed'), item('b', 'in_progress')])
  const r3 = reading([item('a', 'completed'), item('b', 'completed')])
  assert.deepEqual(diffProgress(r1, r2), [{ kind: 'step_completed', item: 'a', done: 1, total: 2 }])
  assert.deepEqual(diffProgress(r2, r3), [
    { kind: 'step_completed', item: 'b', done: 2, total: 2 },
    { kind: 'all_completed', done: 2, total: 2 },
  ])
  assert.deepEqual(diffProgress(r3, r3), [])
})

test('diffProgress — matches TaskCreate items by id, not text', () => {
  const r1 = reading([item('a', 'pending', '1')])
  const r2 = reading([item('a (renamed)', 'completed', '1')])
  assert.equal(diffProgress(r1, r2).filter((n) => n.kind === 'step_completed').length, 1)
  assert.deepEqual(diffProgress(r2, reading([item('a (renamed again)', 'completed', '1')])), [])
})

test('diffProgress — waiting fires on the transition only', () => {
  const working = reading(null, { state: 'working' })
  const waiting = reading(null, { state: 'waiting', waitingFor: 'permission' })
  assert.deepEqual(diffProgress(working, waiting), [{ kind: 'waiting_input', waitingFor: 'permission' }])
  assert.deepEqual(diffProgress(waiting, waiting), [])
  assert.deepEqual(diffProgress(reading(null, { state: 'unknown' }), reading(null, { state: 'waiting' })), [
    { kind: 'waiting_input', waitingFor: 'input' },
  ])
})

test('diffProgress — an empty list is never all completed', () => {
  assert.deepEqual(diffProgress(reading(null), reading([])), [])
})

test('text — tokens, notification sentences, one-line summary', () => {
  assert.deepEqual([950, 1234, 12345, 1_234_567].map(formatTokens), ['950', '1.2k', '12k', '1.23M'])
  assert.equal(describeNotification({ kind: 'step_completed', item: 'a', done: 1, total: 3 }), '完成 1/3 — a')
  assert.equal(describeNotification({ kind: 'all_completed', done: 3, total: 3 }), '所有步驟已完成')
  assert.equal(describeNotification({ kind: 'waiting_input', waitingFor: 'permission' }), '等待你允許權限')
  const asking = reading(null, { state: 'waiting', waitingFor: 'permission', question: 'A 還是 B？\nC？' })
  const [asked] = diffProgress(reading(null), asking)
  assert.equal(describeNotification(asked), '等你回答：A 還是 B？')
  assert.equal(progressSummary(asking), '等你回答')
  const p = {
    ...reading([item('a', 'completed'), item('b', 'pending')], { state: 'waiting', waitingFor: 'input' }),
    totalUsage: { input: 12000, output: 345, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
  }
  assert.equal(progressSummary(p), '1/2 · 12k tok · 等待輸入')
  assert.equal(progressSummary(null, { input: 950, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 }), '950 tok')
  assert.equal(progressSummary(null), '')
})

test('Claude usage limit — the synthetic API-error line means waiting for quota, with its reset time (AC-6)', () => {
  const all = lines('claude-rate-limit.jsonl')
  const limitAt = all.findIndex((l) => l.includes('"error":"rate_limit"'))
  const atLimit = foldClaude(all.slice(0, limitAt + 1))
  assert.equal(atLimit.activity.state, 'waiting')
  assert.equal(atLimit.activity.waitingFor, 'quota')
  assert.equal(atLimit.activity.resetsAt, 1795424400 * 1000)
  // The sub-agent's failure notice that follows does not count as work resuming.
  const after = foldClaude(all)
  assert.equal(after.activity.waitingFor, 'quota')
  assert.equal(after.turns, 1, 'the notice is not a prompt')
})

test('Claude usage limit — a person writing or the model answering again ends the wait', () => {
  const held = foldClaude(lines('claude-rate-limit.jsonl'))
  const prompt = JSON.stringify({ type: 'user', timestamp: '2026-11-23T09:01:00.000Z', origin: { kind: 'human' }, message: { role: 'user', content: '繼續' } })
  assert.equal(reduceClaudeLine(held, prompt).activity.state, 'working')
  const reply = JSON.stringify({ type: 'assistant', timestamp: '2026-11-23T09:01:05.000Z', message: { id: 'msg_9', model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] } })
  assert.equal(reduceClaudeLine(held, reply).activity.waitingFor, 'input')
})

test('Claude usage limit — falls back to rate_limit_info, and to no reset time at all', () => {
  const base = { type: 'assistant', isApiErrorMessage: true, error: 'rate_limit', timestamp: '2026-11-23T06:24:38.142Z', message: { id: 'x', model: '<synthetic>', content: [] } }
  const withInfo = reduceClaudeLine(initialClaudeState(), JSON.stringify({ ...base, apiErrorParams: { rate_limit_info: { resetsAt: 100 } } }))
  assert.equal(withInfo.activity.resetsAt, 100_000)
  const without = reduceClaudeLine(initialClaudeState(), JSON.stringify(base))
  assert.equal(without.activity.waitingFor, 'quota')
  assert.equal(without.activity.resetsAt, undefined)
  const sidechain = reduceClaudeLine(initialClaudeState(), JSON.stringify({ ...base, isSidechain: true }))
  assert.notEqual(sidechain.activity.waitingFor, 'quota', "a sub-agent's limit is not the card's")
})

test('Claude background tasks — counted from launch until their task-notification (Claude Code 2.1.332 shapes)', () => {
  const all = lines('claude-background.jsonl')
  const atEnd = foldClaude(all.slice(0, 5))
  assert.deepEqual(atEnd.background, ['b97377cfi', 'agent-changepayment'], 'a background shell and an async sub-agent')
  assert.equal(atEnd.activity.waitingFor, 'input')
  assert.deepEqual(foldClaude(all.slice(0, 6)).background, ['agent-changepayment'], 'a completed notice ends its task')
  assert.deepEqual(foldClaude(all).background, [], 'a failed one ends it too')
})

test('Claude background tasks — a queue-operation notice or a TaskStop ends them (Claude Code 2.1.3xx shapes)', () => {
  const all = lines('claude-background-queue.jsonl')
  const waiting = foldClaude(all.slice(0, 6))
  assert.deepEqual(waiting.background, ['b7m13up68', 'bci06g6fw'])
  assert.equal(waiting.activity.waitingFor, 'input')
  assert.deepEqual(foldClaude(all.slice(0, 7)).background, ['bci06g6fw'], 'the enqueued notice ends its task')
  assert.deepEqual(foldClaude(all.slice(0, 8)).background, ['bci06g6fw'], 'the matching remove changes nothing')
  assert.deepEqual(foldClaude(all.slice(0, 9)).background, [], 'TaskStop ends the task it names')
})

test('Claude last prompt and reply — the newest human message and the newest executor text', () => {
  const all = lines('claude-background-queue.jsonl')
  assert.equal(foldClaude(all.slice(0, 6)).lastReply, '測試和 CI 都在背景跑，結束後我會收到通知。')
  const end = foldClaude(all)
  assert.equal(end.lastPrompt, '跑完整測試，CI 跑完再 push')
  assert.equal(end.lastReply, '測試通過。CI 我先停掉了，等你決定要不要 push。')
  const notice = reduceClaudeLine(end, JSON.stringify({ type: 'user', origin: { kind: 'task-notification' }, message: { role: 'user', content: '<task-notification>x</task-notification>' } }))
  assert.equal(notice.lastPrompt, end.lastPrompt, 'a notification is not a prompt')
  const side = reduceClaudeLine(end, JSON.stringify({ type: 'assistant', isSidechain: true, message: { id: 'sx', content: [{ type: 'text', text: 'sub-agent says' }] } }))
  assert.equal(side.lastReply, end.lastReply, "a sub-agent's text is not the card's reply")
  const long = reduceClaudeLine(end, JSON.stringify({ type: 'assistant', message: { id: 'lx', content: [{ type: 'text', text: 'x'.repeat(5000) }] } }))
  assert.equal(long.lastReply.length, PROGRESS_TEXT_MAX)
  const report = reduceClaudeLine(end, JSON.stringify({ type: 'assistant', message: { id: 'ly', content: [{ type: 'text', text: `改好了。${'x'.repeat(5000)}要不要一起改 mobile？` }] } }))
  assert.ok(report.lastReply.startsWith('改好了。'))
  assert.ok(report.lastReply.endsWith('要不要一起改 mobile？'), 'the question at the end is never what gets cut')
})

test('Codex last prompt and reply — user_message and task_complete', () => {
  let s = initialCodexState()
  s = reduceCodexLine(s, JSON.stringify({ type: 'event_msg', payload: { type: 'user_message', message: '修好登入' } }))
  s = reduceCodexLine(s, JSON.stringify({ type: 'event_msg', payload: { type: 'agent_message', message: '先看 session 設定' } }))
  assert.equal(s.lastReply, '先看 session 設定')
  s = reduceCodexLine(s, JSON.stringify({ type: 'event_msg', payload: { type: 'task_complete', last_agent_message: '已修好' } }))
  assert.equal(s.lastPrompt, '修好登入')
  assert.equal(s.lastReply, '已修好')
  assert.equal(s.activity.waitingFor, 'input')
})

test('a waiting agent with background tasks does not notify that it waits for input', () => {
  const prev = { todos: null, activity: { state: 'working', at: 1 } }
  assert.deepEqual(diffProgress(prev, { todos: null, activity: { state: 'waiting', waitingFor: 'input', background: 1, at: 2 } }), [])
  assert.equal(diffProgress(prev, { todos: null, activity: { state: 'waiting', waitingFor: 'input', at: 2 } }).length, 1)
})
