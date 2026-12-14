import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {
  GATE_COPY,
  nextStage,
  normalizeStages,
  parseFeedback,
  pipelineConfigProblem,
  pipelineRow,
  sameVerifier,
  sortPipelineCards,
  stageMemberId,
} from '../packages/core/src/pipeline.ts'
import { specHasCriteria } from '../packages/core/src/pipeline-checks.ts'
import { stageBrief } from '../packages/core/src/pipeline-brief.ts'

const base = (extra = {}) => ({
  stages: ['plan', 'tests', 'implement', 'verify', 'pr', 'feedback'],
  config: {},
  confirmPlan: true,
  maxRounds: 3,
  stage: 'plan',
  phase: 'running',
  round: 1,
  stageStartedAt: 1,
  feedback: 0,
  cardDefaults: {},
  history: [],
  startedAt: 1,
  ...extra,
})

test('D4: stages keep their order, implement is always on, and feedback needs a PR', () => {
  assert.deepEqual(normalizeStages(['verify', 'plan']), ['plan', 'implement', 'verify'])
  assert.deepEqual(normalizeStages(['implement', 'feedback']), ['implement'])
  assert.deepEqual(normalizeStages(['feedback', 'pr']), ['implement', 'pr', 'feedback'])
  assert.equal(nextStage({ stages: ['implement', 'pr'] }, 'implement'), 'pr')
  assert.equal(nextStage({ stages: ['implement', 'pr'] }, 'verify'), 'pr')
  assert.equal(nextStage({ stages: ['implement'] }, 'implement'), null)
})

test('PR feedback sorts with its own member (or the verifier) and fixes with the implementer', () => {
  const config = { implement: { memberId: 'i' }, verify: { memberId: 'v' } }
  assert.equal(stageMemberId({ config }, 'feedback', 'triage'), 'v')
  assert.equal(stageMemberId({ config: { ...config, feedback: { memberId: 'f' } } }, 'feedback', 'triage'), 'f')
  assert.equal(stageMemberId({ config }, 'feedback', 'fix'), 'i')
  assert.equal(stageMemberId({ config }, 'feedback', 'rebase'), 'i')
})

test('a dispatch needs a member for every stage that runs; the same verifier is only flagged (D6)', () => {
  const seats = [{ id: 'a', name: 'A' }]
  assert.match(pipelineConfigProblem(['implement'], {}, seats), /實作/)
  assert.match(pipelineConfigProblem(['implement'], { implement: { memberId: 'gone' } }, seats), /已被移除/)
  assert.equal(pipelineConfigProblem(['implement'], { implement: { memberId: 'a' } }, seats), null)
  assert.equal(sameVerifier({ implement: { memberId: 'a' }, verify: { memberId: 'a' } }), true)
  assert.equal(sameVerifier({ implement: { memberId: 'a' }, verify: { memberId: 'b' } }), false)
})

test('AC-16: a row has six cells, one action, and waiting rows come first', () => {
  const running = { id: 'r', title: 'R', pipeline: base({ stage: 'implement', stages: ['plan', 'implement', 'verify'] }) }
  const row = pipelineRow(running)
  assert.deepEqual(row.cells.map((c) => c.state), ['done', 'skipped', 'running', 'pending', 'skipped', 'skipped'])
  assert.equal(row.action, '查看')
  assert.equal(row.status, '實作進行中')
  const waiting = { id: 'w', title: 'W', pipeline: base({ phase: 'gate', gate: { kind: 'confirm_plan', at: 2 } }) }
  assert.equal(pipelineRow(waiting).action, GATE_COPY.confirm_plan.action)
  assert.equal(pipelineRow(waiting).cells[0].state, 'gate')
  assert.deepEqual(sortPipelineCards([running, waiting]).map((t) => t.id), ['w', 'r'])
  const slot = { id: 's', title: 'S', pipeline: base({ phase: 'waiting_slot', stage: 'tests' }) }
  assert.equal(pipelineRow(slot).status, '驗收測試・等成員空位')
  assert.equal(pipelineRow({ id: 'x', title: 'X' }), null)
})

test('a spec has acceptance criteria when it names an AC or lists items under 驗收條件', () => {
  assert.equal(specHasCriteria('- AC-1: works'), true)
  assert.equal(specHasCriteria('## 驗收條件\n\n- 可以登入\n'), true)
  assert.equal(specHasCriteria('## 驗收條件\n\n## 其他\n- x'), false)
  assert.equal(specHasCriteria('# nothing'), false)
})

test('the feedback file is read strictly enough to act on', () => {
  assert.deepEqual(parseFeedback('nope'), { error: '分流報告不是合法的 JSON' })
  assert.match(parseFeedback('{"items":[{"id":1,"decision":"maybe"}]}').error, /decision/)
  const ok = parseFeedback('{"items":[{"id":"5","kind":"conversation","body":"b","decision":"ask","reason":"r","reply":"x"}]}')
  assert.deepEqual(ok.items, [{ id: 5, kind: 'conversation', body: 'b', decision: 'ask', reason: 'r', reply: 'x' }])
})

test('a stage brief carries the card, the stage\'s work, the person\'s note and how to report', () => {
  const brief = stageBrief({ title: 'T', description: 'D', stage: 'verify', round: 2, maxRounds: 3, artifactsDir: '/a', baseBranch: 'main', stages: ['implement', 'verify'], locked: ['t.js'], note: 'N' })
  assert.match(brief, /任務標題：T/)
  assert.match(brief, /## 使用者的意見（最優先）\nN/)
  assert.ok(brief.includes(path.join('/a', 'verify-r2.md')))
  assert.match(brief, /- t\.js/)
  assert.match(brief, /卡片描述就是需求/)
  assert.match(brief, /VF task stage done --store-path "\$VIBEFLOW_STORE_DIR" --verdict pass\|fail/)
})
