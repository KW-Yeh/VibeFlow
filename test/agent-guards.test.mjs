import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { guardBlocks, guardPluginFiles, guardSpecProblem, parseProposal, proposalKey } from '../packages/core/src/agent-guards.ts'

const prWatch = { type: 'command', match: 'pr-watch', reason: 'PR 由系統監聽' }
const addressReview = { type: 'skill', match: 'address-review', reason: '回覆由使用者確認後送出' }

test('a guard needs a kind, a match of at least three characters on one line, and a reason', () => {
  assert.equal(guardSpecProblem(prWatch), null)
  assert.equal(guardSpecProblem(addressReview), null)
  assert.match(guardSpecProblem({ ...prWatch, type: 'regex' }), /種類/)
  assert.match(guardSpecProblem({ ...prWatch, match: ' ab ' }), /至少 3/)
  assert.match(guardSpecProblem({ ...prWatch, match: 'gh pr\ncomment' }), /換行/)
  assert.match(guardSpecProblem({ ...prWatch, reason: ' ' }), /為什麼/)
  assert.match(guardSpecProblem({ ...addressReview, match: 'address review' }), /skill 名稱/)
})

test('commands match by containing the text; skills by name, with or without a plugin prefix', () => {
  const guards = [prWatch, addressReview]
  assert.equal(guardBlocks(guards, { tool_name: 'Bash', tool_input: { command: 'npx pr-watch start' } }), prWatch)
  assert.equal(guardBlocks(guards, { tool_name: 'Bash', tool_input: { command: 'gh pr view' } }), undefined)
  assert.equal(guardBlocks(guards, { tool_name: 'Skill', tool_input: { skill: 'address-review' } }), addressReview)
  assert.equal(guardBlocks(guards, { tool_name: 'Skill', tool_input: { skill: 'my-plugin:address-review' } }), addressReview)
  assert.equal(guardBlocks(guards, { tool_name: 'Skill', tool_input: { skill: 'address-review-lite' } }), undefined)
  assert.equal(guardBlocks(guards, { tool_name: 'shell', tool_input: { command: ['bash', '-lc', 'pr-watch start'] } }), prWatch, 'Codex passes the command as argv')
  assert.equal(guardBlocks(guards, null), undefined)
})

test('proposals are checked and keyed by what they ask for', () => {
  assert.equal(parseProposal({ kind: 'guard', guard: { ...prWatch, match: 'ab' } }), null)
  assert.equal(parseProposal({ kind: 'promote', entry: '', text: 'x' }), null)
  const p = parseProposal({ kind: 'guard', guard: { ...prWatch, match: ' pr-watch ' }, quote: '別開', instructionLine: ' - 不要啟動 pr-watch ' })
  assert.deepEqual(p, { kind: 'guard', guard: prWatch, quote: '別開', instructionLine: '- 不要啟動 pr-watch' })
  assert.equal(proposalKey(p), 'guard:command:pr-watch')
  assert.equal(proposalKey({ kind: 'promote', entry: 'a', text: ' 先讀 spec ', reason: '' }), 'promote:先讀 spec')
})

test('AC-20 / AC-21: the plugin hook stops a guarded Bash or Skill call with its reason and lets everything else through', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-guard-hook-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }))
  for (const [rel, text] of Object.entries(guardPluginFiles([prWatch, addressReview]))) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    fs.writeFileSync(path.join(dir, rel), text)
  }
  const hooks = JSON.parse(fs.readFileSync(path.join(dir, 'hooks', 'hooks.json'), 'utf8'))
  assert.equal(hooks.hooks.PreToolUse[0].matcher, 'Bash|Skill')
  const run = (input) => spawnSync(process.execPath, [path.join(dir, 'guard-hook.mjs')], { input, encoding: 'utf8' })

  const blocked = run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'pr-watch start' } }))
  assert.equal(blocked.status, 2)
  assert.match(blocked.stderr, /被守則擋下：PR 由系統監聽/)
  assert.equal(run(JSON.stringify({ tool_name: 'Skill', tool_input: { skill: 'address-review' } })).status, 2)
  assert.equal(run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'npm test' } })).status, 0)
  assert.equal(run('not json').status, 0, 'a broken event never blocks')
  fs.writeFileSync(path.join(dir, 'guards.json'), '{ broken')
  assert.equal(run(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'pr-watch start' } })).status, 0, 'a broken guard file never blocks')
  assert.deepEqual(guardPluginFiles([]), {}, 'no guards, no hook')
})
