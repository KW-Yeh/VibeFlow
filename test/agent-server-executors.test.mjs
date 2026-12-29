import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { claudeArgs, claudeExecutor, claudeSettings, readClaude, rulePath } from '../packages/agent-server/src/executors/claude.ts'
import { readCodex, threadParams, turnParams } from '../packages/agent-server/src/executors/codex.ts'
import { grantFor } from '../packages/agent-server/src/permissions.ts'
import { makeTmpDirSync } from './support/tmp.mjs'

const options = { cwd: '/w', prompt: 'p', systemPrompt: 's', readDirs: ['/proj'], writeDirs: ['/w', '/shared'], writeFiles: ['/a/MEMORY.md'], denyDirs: ['/proj'], autoMode: false, env: { PATH: '/bin', VIBEFLOW_AGENT_RUN: 't', SECRET: 'x' } }

/** Feeds messages as the CLIs sent them (docs/features/agent-server/plan.md, 實驗記錄) and collects what comes of them. */
function replay(make, messages, before = () => {}) {
  const events = []
  const results = []
  const reader = make((e) => events.push(e), (r) => results.push(r))
  before(reader)
  for (const m of messages) reader.message(m)
  return { reader, events, results }
}
const kinds = (events) => events.map((e) => e.type)
const result = { type: 'result', subtype: 'success', is_error: false, result: 'BANANA', usage: { input_tokens: 5, cache_read_input_tokens: 100, output_tokens: 7 } }

test('Claude: what it says and does, with a message read meanwhile', () => {
  const { events, results } = replay(readClaude, [
    { type: 'system', subtype: 'init', session_id: 'abc' },
    { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: '先' } } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'sleep 4' } }] } },
    { type: 'assistant', parent_tool_use_id: 'x', message: { content: [{ type: 'text', text: '子 agent' }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: [{ type: 'text', text: 'ok' }] }] } },
    { ...result, result: '還沒讀到' },
    { type: 'user', uuid: 'id-1', message: { role: 'user', content: '改做別的' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'BANANA' }] } },
    result,
  ], (r) => r.steer('id-1', '改做別的'))
  assert.deepEqual(kinds(events), ['session', 'delta', 'tool', 'tool-result', 'steered', 'said'])
  assert.deepEqual(results, [{ outcome: 'done', text: 'BANANA', usage: { input: 210, output: 14 } }], 'a result that came before the message was read is not the end')
})

test('Claude: a permission, a limit, a lost conversation and an interrupt', () => {
  const ask = replay(readClaude, [{ type: 'control_request', request_id: 'q', request: { subtype: 'can_use_tool', tool_name: 'Edit', input: { file_path: '/p/a.ts', old_string: 'a', new_string: 'b' } } }, { type: 'control_cancel_request', request_id: 'q' }])
  assert.deepEqual(kinds(ask.events), ['permission', 'permission-gone'])
  assert.equal(ask.events[0].ask.path, '/p/a.ts')
  assert.match(ask.events[0].ask.text, /原本\na\n\+\+\+ 改成\nb/)
  const limit = replay(readClaude, [{ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1700 } }, { ...result, is_error: true, result: "You've hit your session limit" }])
  assert.deepEqual([limit.results[0].outcome, limit.results[0].resetsAt], ['quota', 1_700_000])
  const lost = replay(readClaude, [{ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['No conversation found with session ID: x'] }])
  assert.equal(lost.results[0].lostSession, true)
  const stop = replay(readClaude, [{ type: 'result', subtype: 'error_during_execution', is_error: true }], (r) => r.interrupting())
  assert.equal(stop.results[0].outcome, 'interrupted')
})

test('Claude: may write where it works and nowhere in the project; who checks may only read', () => {
  const files = { system: '/t/system.md', settings: '/t/settings.json' }
  const args = claudeArgs({ ...options, systemPrompt: '第一行\n第二行' }, 'new-id', files)
  assert.ok(args.every((a) => !a.includes('\n')), 'cmd.exe ends a command at a line break')
  const settings = claudeSettings(options)
  assert.ok(settings.permissions.allow.includes('Write(//shared/**)') && settings.permissions.allow.includes('Edit(//a/MEMORY.md)'))
  assert.deepEqual(settings.permissions.deny, ['Edit(//proj/**)', 'Write(//proj/**)'])
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'default')
  assert.equal(args[args.indexOf('--session-id') + 1], 'new-id')
  assert.equal(rulePath('C:\\Users\\a'), '//c/Users/a')
  const check = claudeArgs({ ...options, readOnly: true, schema: { type: 'object' }, sessionId: 'old' }, 'new-id', files)
  assert.equal(check[check.indexOf('--tools') + 1], 'Read,Glob,Grep')
  assert.equal(check.includes('--permission-prompt-tool'), false)
  assert.deepEqual(claudeSettings({ ...options, readOnly: true }).permissions.allow, [])
  assert.equal(check[check.indexOf('--resume') + 1], 'old')
})

test('Codex: the same events from its own protocol', () => {
  const read = (on, done) => readCodex(on, done, true)
  const { events, results } = replay(read, [
    { method: 'item/started', params: { item: { type: 'commandExecution', id: '1', command: 'ls' } } },
    { id: 0, method: 'item/commandExecution/requestApproval', params: { itemId: '1', command: "/bin/bash -lc 'npm test'", reason: '要測試' } },
    { method: 'serverRequest/resolved', params: { requestId: 0 } },
    { method: 'item/completed', params: { item: { type: 'commandExecution', status: 'completed', exitCode: 1, aggregatedOutput: 'no' } } },
    { method: 'item/started', params: { item: { type: 'userMessage', content: [{ type: 'text', text: '改' }] } } },
    { method: 'item/completed', params: { item: { type: 'agentMessage', text: '{"ok":true}' } } },
    { method: 'thread/tokenUsage/updated', params: { tokenUsage: { last: { inputTokens: 3, outputTokens: 2 } } } },
    { method: 'turn/completed', params: { turn: { status: 'completed' } } },
  ], (r) => r.steer('id-1', '改'))
  assert.deepEqual(kinds(events), ['tool', 'permission', 'permission-gone', 'tool-result', 'steered', 'said'])
  assert.equal(events[3].failed, true)
  assert.deepEqual(results, [{ outcome: 'done', text: '{"ok":true}', usage: { input: 3, output: 2 }, structured: { ok: true } }])
  const limit = replay(read, [{ method: 'turn/completed', params: { turn: { status: 'failed', error: { message: 'x', codexErrorInfo: 'usageLimitExceeded' } } } }])
  assert.equal(limit.results[0].outcome, 'quota')
})

test('Codex: a sandbox with only its folders, and its commands get what they report with', () => {
  assert.deepEqual(turnParams(options, 't').sandboxPolicy.writableRoots, ['/w', '/shared', '/a'])
  assert.equal(turnParams({ ...options, readOnly: true }, 't').sandboxPolicy.type, 'readOnly')
  assert.equal(threadParams(options).approvalPolicy, 'on-request')
  assert.equal(threadParams({ ...options, autoMode: true }).approvalPolicy, 'never')
  assert.deepEqual(threadParams(options).config.shell_environment_policy.set, { PATH: '/bin', VIBEFLOW_AGENT_RUN: 't' })
})

test('what counts as the same kind of action is narrow', () => {
  const key = (command) => grantFor({ id: '', tool: 'Bash', text: command, command }).key
  assert.equal(key('git status'), 'command:git status')
  assert.equal(key('git status -s'), key('git status'))
  assert.equal(key("/bin/bash -lc 'git status'"), key('git status'))
  assert.notEqual(key('git push'), key('git status'))
  for (const c of ['git status; rm -rf x', 'git status && x', 'git status $(x)', 'git status > a', 'git status | sh', 'git status\nrm x', './run x', 'rm -rf /']) assert.match(key(c), /^exact:/, c)
  const file = (p, tool = 'Write') => grantFor({ id: '', tool, text: p, path: p }).key
  assert.equal(file('/a/b/x'), file('/a/b/y'))
  assert.notEqual(file('/a/b/x'), file('/a/b/c/x'))
  assert.notEqual(file('/a/b/x'), file('/a/b/../x'))
})

test('a CLI that is not there is an error, not a hang', async () => {
  const dir = makeTmpDirSync('vf-exec-')
  const left = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('vibeflow-turn-'))
  const r = await claudeExecutor.start({ ...options, cwd: dir, env: { PATH: dir } }, () => {}).done
  assert.deepEqual(left(), [], 'its instructions are gone by the time it is over')
  assert.equal(r.outcome, 'error')
  assert.match(r.error, /claude/)
})

test('a stand-in CLI on the PATH is driven through a whole turn', { skip: process.platform === 'win32' }, async () => {
  const dir = makeTmpDirSync('vf-exec-')
  fs.writeFileSync(path.join(dir, 'claude'), `#!${process.execPath}
const out = (o) => console.log(JSON.stringify(o))
require('readline').createInterface({ input: process.stdin }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.type === 'user') { out({ type: 'system', subtype: 'init', session_id: 's' }); out({ type: 'control_request', request_id: 'q', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'x' } } }) }
  if (m.type === 'control_response') { const { behavior, updatedInput } = m.response.response; out({ type: 'result', subtype: 'success', result: behavior + updatedInput.command }) }
}).on('close', () => process.exit(0))
`, { mode: 0o755 })
  const events = []
  const turn = claudeExecutor.start({ ...options, cwd: dir, env: { PATH: `${dir}:${process.env.PATH}` } }, (e) => {
    events.push(e.type)
    if (e.type === 'permission') queueMicrotask(() => turn.answer('q', 'goal'))
  })
  assert.equal((await turn.done).text, 'allowx')
  assert.deepEqual(events, ['process', 'session', 'permission'])
})
