import test from 'node:test'
import assert from 'node:assert/strict'
import { condenseTurns, headlessArgs, readHeadlessOutput, turnOf } from '../packages/core/src/headless-answer.ts'

const line = (o) => JSON.stringify(o)

test('turns come from Claude and Codex messages, never from tool output or meta lines', () => {
  assert.deepEqual(turnOf(line({ type: 'user', message: { role: 'user', content: '測試一律用 makeRepo' } })), { role: 'user', text: '測試一律用 makeRepo' })
  assert.equal(turnOf(line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'huge' }] } })), null)
  assert.equal(turnOf(line({ type: 'user', isMeta: true, message: { content: 'x' } })), null)
  assert.equal(turnOf(line({ type: 'user', message: { content: '<command-name>/clear</command-name>' } })), null)
  assert.deepEqual(turnOf(line({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: '好' }, { type: 'tool_use' }] } })), { role: 'agent', text: '好' })
  assert.deepEqual(turnOf(line({ type: 'event_msg', payload: { type: 'user_message', message: '改用 pnpm' } })), { role: 'user', text: '改用 pnpm' })
  assert.deepEqual(turnOf(line({ type: 'event_msg', payload: { type: 'agent_message', message: 'ok' } })), { role: 'agent', text: 'ok' })
  assert.equal(turnOf('not json'), null)
})

test('a long conversation keeps its newest turns', () => {
  const turns = Array.from({ length: 50 }, (_, i) => ({ role: i % 2 ? 'agent' : 'user', text: `turn ${i} ${'x'.repeat(100)}` }))
  const text = condenseTurns(turns, 1000)
  assert.match(text, /^（更早的對話略過）/)
  assert.match(text, /turn 49/)
  assert.doesNotMatch(text, /turn 0 /)
  assert.ok(text.length < 1200)
})

test('headless flags are plain tokens and the CLIs\' machine output is read for the answer and its cost', () => {
  assert.deepEqual(headlessArgs('claude', 'haiku'), ['-p', '--permission-mode', 'dontAsk', '--no-session-persistence', '--output-format', 'json', '--model', 'haiku'])
  assert.equal(headlessArgs('codex', undefined).at(-1), '-')
  const claude = readHeadlessOutput('claude', JSON.stringify({ result: '{"changed":false}', is_error: false, usage: { input_tokens: 2, output_tokens: 9, cache_read_input_tokens: 5, cache_creation_input_tokens: 100 } }))
  assert.equal(claude.answer, '{"changed":false}')
  assert.deepEqual(claude.usage, { input: 2, output: 9, cacheRead: 5, cacheWrite: 100, reasoning: 0 })
  assert.throws(() => readHeadlessOutput('claude', JSON.stringify({ result: 'usage limit reached', is_error: true })), /usage limit/)
  const codex = readHeadlessOutput('codex', [
    line({ type: 'thread.started' }),
    line({ type: 'item.completed', item: { type: 'agent_message', text: '{"changed":false}' } }),
    line({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 9, reasoning_output_tokens: 3 } }),
  ].join('\n'))
  assert.equal(codex.answer, '{"changed":false}')
  assert.deepEqual(codex.usage, { input: 60, output: 9, cacheRead: 40, cacheWrite: 0, reasoning: 3 })
  assert.throws(() => readHeadlessOutput('codex', line({ type: 'turn.failed', error: { message: 'model not supported' } })), /model not supported/)
})
