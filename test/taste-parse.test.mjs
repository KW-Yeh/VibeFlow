import test from 'node:test'
import assert from 'node:assert/strict'
import { parseScoring, parseVerifyFindings } from '../packages/core/src/taste/parse.ts'
import { findingsMessage, retroCardText, reproposePrompt, scorerPrompt, upgradeCardText, verifierPrompt } from '../packages/core/src/taste/prompts.ts'

const fence = (obj) => '```json\n' + JSON.stringify(obj) + '\n```'

const entry = (extra = {}) => ({
  id: 'abc12345',
  statement: 'Parse gh output through parseGhJson',
  why: 'gh output is not a stable interface',
  scope: 'project',
  layer: null,
  status: 'candidate',
  evidence: [{ kind: 'diff_mark', excerpt: 'JSON.parse(stdout)', at: 1 }],
  catches: [],
  decisions: [],
  layerHistory: [],
  createdAt: 1,
  updatedAt: 1,
  ...extra,
})

test('parseVerifyFindings reads the last fenced json block', () => {
  const answer = `thinking...\n${fence({ findings: [{ entryId: 'x', problem: 'old', fix: 'old' }] })}\nfinal:\n${fence({ findings: [{ entryId: null, file: 'a.ts', problem: 'swallows errors', fix: 'rethrow', fromCheck: true }] })}`
  assert.deepEqual(parseVerifyFindings(answer), [{ entryId: null, file: 'a.ts', problem: 'swallows errors', fix: 'rethrow', fromCheck: true }])
})

test('parseVerifyFindings rejects output without json', () => {
  assert.throws(() => parseVerifyFindings('looks fine to me'), { code: 'TASTE_BAD_OUTPUT' })
  assert.throws(() => parseVerifyFindings('```json\n{oops\n```'), { code: 'TASTE_BAD_OUTPUT' })
})

test('parseVerifyFindings rejects a finding missing problem', () => {
  assert.throws(() => parseVerifyFindings(fence({ findings: [{ entryId: null, fix: 'x' }] })), { code: 'TASTE_BAD_OUTPUT' })
})

test('parseScoring reads items with proposals', () => {
  const items = parseScoring(fence({ items: [{ id: 'abc12345', statement: 'rule', why: 'because', scope: 'project', score: { recurs: 2, notDerivable: 1, costly: 1 }, proposal: { targetLayer: 'static', whyNotHigher: 'no type', change: 'lint', badExample: 'bad()' } }] }))
  assert.equal(items[0].proposal.targetLayer, 'static')
  assert.deepEqual(items[0].score, { recurs: 2, notDerivable: 1, costly: 1 })
})

test('parseScoring rejects a score outside 0..2', () => {
  assert.throws(() => parseScoring(fence({ items: [{ id: null, statement: 'r', score: { recurs: 3, notDerivable: 0, costly: 0 } }] })), { code: 'TASTE_BAD_OUTPUT' })
  assert.throws(() => parseScoring(fence({ items: [{ id: null, statement: 'r', score: { recurs: 1, notDerivable: 0, costly: 0 }, proposal: { targetLayer: 'prompt', change: 'x', badExample: 'y' } }] })), { code: 'TASTE_BAD_OUTPUT' })
})

test('upgradeCardText asks for the bad example to be caught and for taste enforce', () => {
  const { title, description } = upgradeCardText(entry({ status: 'approved', proposal: { targetLayer: 'static', whyNotHigher: 'w', change: 'add a lint rule', badExample: 'JSON.parse(stdout).number', at: 1 } }))
  assert.match(title, /^品味升級：/)
  assert.ok(description.includes('JSON.parse(stdout).number'))
  assert.ok(description.includes('vibeflow taste enforce --layer static'))
})

test('upgradeCardText forbids ledger ids, scores and ledger references in repo changes', () => {
  const { description } = upgradeCardText(entry({ proposal: { targetLayer: 'doc', whyNotHigher: 'w', change: 'c', badExample: 'b', at: 1 } }))
  assert.match(description, /不要出現品味 id、分數或「見帳本」/)
  assert.ok(!description.includes('abc12345'))
})

test('retroCardText tells the agent to add candidates with --moment production', () => {
  const { title, description } = retroCardText('PR status column is blank after release\nstack...')
  assert.equal(title, '回溯：PR status column is blank after release')
  assert.ok(description.includes('vibeflow taste add'))
  assert.ok(description.includes('--moment production'))
})

test('scorerPrompt includes the user\'s messages as correction signals', () => {
  const prompt = scorerPrompt({ candidates: [entry()], known: [], material: { taskTitle: 'Card', diffSummary: 'diff', userMessages: ['不要吞掉錯誤'], prComments: ['use the parse helper'] } })
  assert.ok(prompt.includes('不要吞掉錯誤'))
  assert.ok(prompt.includes('use the parse helper'))
  assert.match(prompt, /修正訊號/)
})

test('verifierPrompt lists promoted tastes only', () => {
  const prompt = verifierPrompt({ entries: [entry({ id: 'p1', status: 'promoted', layer: 'doc', enforcement: { layer: 'doc', where: 'AGENTS.md' } }), entry({ id: 'c1', statement: 'candidate only' })], checks: [], diff: '+x' })
  assert.ok(prompt.includes('[p1]'))
  assert.ok(!prompt.includes('candidate only'))
})

test('reproposePrompt names the entry id and the evidence', () => {
  const prompt = reproposePrompt(entry({ status: 'promoted', layer: 'doc' }), ['caught in review'])
  assert.ok(prompt.includes('"id":"abc12345"'))
  assert.ok(prompt.includes('caught in review'))
})

test('findingsMessage numbers the findings with their round', () => {
  const text = findingsMessage([{ entryId: null, file: 'a.ts', problem: 'p', fix: 'f', fromCheck: false }], 1, 2)
  assert.match(text, /第 1\/2 輪找到 1 個問題/)
  assert.match(text, /1\. a\.ts：p\n {3}修法：f/)
})
