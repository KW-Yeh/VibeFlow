import test from 'node:test'
import assert from 'node:assert/strict'
import {
  condenseTurns,
  applyRetro,
  readRetroOutput,
  retroArgs,
  retroPrompt,
  tidyPrompt,
  turnOf,
} from '../packages/core/src/agent-retro.ts'

const skill = (name) => ({ 'SKILL.md': `---\nname: ${name}\ndescription: d\n---\nbody\n` })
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

test('the prompt carries the instruction, experience, skills, card and conversation', () => {
  const prompt = retroPrompt({
    memberName: '阿明', instructions: '只做前端', experience: '- 用 token',
    skills: { 'ui-check': skill('ui-check') },
    card: { title: '改按鈕', description: '換顏色', outcome: '1 個 commit' },
    transcript: '【使用者】\n不要用 raw color',
  })
  for (const part of ['「阿明」', '只做前端', '- 用 token', 'ui-check/SKILL.md', '改按鈕', '換顏色', '1 個 commit', '不要用 raw color']) {
    assert.ok(prompt.includes(part), part)
  }
})

const answer = (changes, extra = {}) => JSON.stringify({ changed: true, summary: 's', changes, ...extra })

test('a retro answer is checked before anything is written', () => {
  const current = { experience: 'old', skills: { keep: skill('keep'), drop: skill('drop') } }
  const ok = applyRetro('```json\n' + answer([
    { op: 'addEntry', text: 'X', reason: 'r' },
    { op: 'saveSkill', name: 'new-one', content: skill('new-one')['SKILL.md'], reason: 'r' },
    { op: 'removeSkill', name: 'drop', reason: 'r' },
  ]) + '\n```', current)
  assert.equal(ok.experience, 'old\n- X')
  assert.deepEqual(Object.keys(ok.skills).sort(), ['keep', 'new-one'])
  assert.deepEqual(ok.changes.map((c) => c.op), ['addEntry', 'saveSkill', 'removeSkill'])
  const none = applyRetro('{"changed": false, "summary": "沒什麼"}', current)
  assert.equal(none.changed, false)
  assert.equal(none.experience, 'old')
  assert.throws(() => applyRetro('no json here', current), /JSON/)
  assert.throws(() => applyRetro(JSON.stringify({ changed: true, changes: [] }), current), /summary/)
  assert.throws(() => applyRetro(answer([{ op: 'saveSkill', name: 'Bad Name', content: 'x', reason: 'r' }]), current), /skill/)
  assert.throws(() => applyRetro(answer([{ op: 'saveSkill', name: 'a', content: 'no frontmatter', reason: 'r' }]), current), /frontmatter/)
})

test('AC-19: one bad change refuses the whole retro', () => {
  const current = { experience: '- 先讀 spec\n- 測試用 makeRepo', skills: { keep: skill('keep') } }
  const bad = [
    [[{ op: 'editEntry', from: '不存在的那條', text: 'x', reason: 'r' }], /找不到要改的經驗/],
    [[{ op: 'removeEntry', from: '也不存在', reason: 'r' }], /找不到要改的經驗/],
    [[{ op: 'removeSkill', name: 'ghost', reason: 'r' }], /找不到要改的 skill/],
    [[{ op: 'mergeIntoSkill', name: 'm', content: skill('m')['SKILL.md'], entries: ['nope'], reason: 'r' }], /找不到要改的經驗/],
    [[{ op: 'addEntry', text: 'x'.repeat(1500), reason: 'r' }], /超過 1500 字/],
    [[{ op: 'setInstructions', text: 'x', reason: 'r' }], /不能做這種變更/],
    [[{ op: 'addGuard', match: 'pr-watch', reason: 'r' }], /不能做這種變更/],
    [[{ op: 'addEntry', text: 'x' }], /reason/],
  ]
  for (const [changes, error] of bad) assert.throws(() => applyRetro(answer(changes), current), error, JSON.stringify(changes))
  const tooMany = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`s${i}`, skill(`s${i}`)]))
  assert.throws(() => applyRetro(answer([{ op: 'saveSkill', name: 's10', content: skill('s10')['SKILL.md'], reason: 'r' }]), { experience: '', skills: tooMany }), /超過 10 個/)
  const legacy = { ...tooMany, s10: skill('s10') }
  const merged = applyRetro(answer([{ op: 'mergeIntoSkill', name: 's0', content: skill('s0')['SKILL.md'], skills: ['s1'], reason: 'r' }]), { experience: '', skills: legacy })
  assert.equal(Object.keys(merged.skills).length, 10, 'over the limit already: a retro may merge, not add (D24)')
})

test('entries are matched without their list marker and merged into a skill together', () => {
  const current = { experience: '- 先讀 spec\n- Docker build 前不要帶 AWS env\n* ECR push 先 SHA 再 latest', skills: { old: skill('old') } }
  const r = applyRetro(answer([
    { op: 'mergeIntoSkill', name: 'ci-docker-ecr', content: skill('ci-docker-ecr')['SKILL.md'], entries: ['Docker build 前不要帶 AWS env', '- ECR push 先 SHA 再 latest'], skills: ['old'], reason: '同一個主題' },
    { op: 'editEntry', from: '先讀 spec', text: '開工先讀 spec 與驗收條件', reason: '更具體' },
  ]), current)
  assert.equal(r.experience, '- 開工先讀 spec 與驗收條件')
  assert.deepEqual(Object.keys(r.skills), ['ci-docker-ecr'])
  assert.deepEqual(r.changes[0], { op: 'mergeIntoSkill', name: 'ci-docker-ecr', entries: ['Docker build 前不要帶 AWS env', '- ECR push 先 SHA 再 latest'], skills: ['old'], reason: '同一個主題' })
  assert.equal('content' in r.changes[0], false, 'a skill\'s text lives in the version, not in the change list')
})

test('experience over the limit must come back under it', () => {
  const long = Array.from({ length: 40 }, (_, i) => `- 條目 ${i} ${'x'.repeat(50)}`).join('\n')
  assert.throws(() => applyRetro(answer([{ op: 'addEntry', text: '新的', reason: 'r' }]), { experience: long, skills: {} }), /超過 1500 字/)
  const entries = long.split('\n').slice(0, 30)
  const r = applyRetro(answer([{ op: 'mergeIntoSkill', name: 'topic', content: skill('topic')['SKILL.md'], entries, reason: 'r' }]), { experience: long, skills: {} })
  assert.equal(r.experience.split('\n').length, 10)
})

test('proposals are checked, never repeated, and capped; a bad one does not spoil the changes', () => {
  const guard = (match) => ({ kind: 'guard', guard: { type: 'command', match, reason: '系統會監聽 PR' }, quote: '不要開 pr-watch' })
  const current = {
    experience: '- A',
    skills: {},
    pending: [{ kind: 'guard', guard: { type: 'command', match: 'pending-one', reason: 'r' }, quote: '' }],
    rejected: ['guard:command:turned-down'],
  }
  const r = applyRetro(answer([{ op: 'addEntry', text: 'B', reason: 'r' }], {
    proposals: [guard(' pr-watch '), guard('pr-watch'), guard('pending-one'), guard('turned-down'), guard('ab'), { kind: 'promote', entry: '- A', text: '一律先讀 spec', reason: 'r' }, { kind: 'other' }],
  }), current)
  assert.equal(r.experience, '- A\n- B')
  assert.deepEqual(r.proposals.map((p) => (p.kind === 'guard' ? p.guard.match : p.text)), ['pr-watch', '一律先讀 spec'])
  assert.equal(r.droppedProposals, 2, 'a two-character match and an unknown kind')
  const full = { ...current, pending: Array.from({ length: 9 }, (_, i) => guard(`full-${i}`)) }
  const capped = applyRetro(JSON.stringify({ changed: false, summary: '', proposals: [guard('one'), guard('two')] }), full)
  assert.deepEqual(capped.proposals.map((p) => p.guard.match), ['one'])
  assert.equal(capped.droppedProposals, 1)
  assert.equal(capped.changed, false)
})

test('a tidy prompt carries the member\'s content but no card', () => {
  const prompt = tidyPrompt({
    memberName: '阿明', instructions: '只做前端', experience: 'x'.repeat(1600), skills: {},
    guards: [{ type: 'command', match: 'pr-watch', reason: '系統會監聽' }], rejected: ['guard:command:old'],
  })
  for (const part of ['整理', '只做前端', '超過 1500 字', 'pr-watch', 'guard:command:old', 'mergeIntoSkill']) assert.ok(prompt.includes(part), part)
  assert.ok(!prompt.includes('卡片：'))
})

test('headless flags are plain tokens and the CLIs\' machine output is read for the answer and its cost', () => {
  assert.deepEqual(retroArgs('claude', 'haiku'), ['-p', '--permission-mode', 'dontAsk', '--no-session-persistence', '--output-format', 'json', '--model', 'haiku'])
  assert.equal(retroArgs('codex', undefined).at(-1), '-')
  const claude = readRetroOutput('claude', JSON.stringify({ result: '{"changed":false}', is_error: false, usage: { input_tokens: 2, output_tokens: 9, cache_read_input_tokens: 5, cache_creation_input_tokens: 100 } }))
  assert.equal(claude.answer, '{"changed":false}')
  assert.deepEqual(claude.usage, { input: 2, output: 9, cacheRead: 5, cacheWrite: 100, reasoning: 0 })
  assert.throws(() => readRetroOutput('claude', JSON.stringify({ result: 'usage limit reached', is_error: true })), /usage limit/)
  const codex = readRetroOutput('codex', [
    line({ type: 'thread.started' }),
    line({ type: 'item.completed', item: { type: 'agent_message', text: '{"changed":false}' } }),
    line({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 9, reasoning_output_tokens: 3 } }),
  ].join('\n'))
  assert.equal(codex.answer, '{"changed":false}')
  assert.deepEqual(codex.usage, { input: 60, output: 9, cacheRead: 40, cacheWrite: 0, reasoning: 3 })
  assert.throws(() => readRetroOutput('codex', line({ type: 'turn.failed', error: { message: 'model not supported' } })), /model not supported/)
})
