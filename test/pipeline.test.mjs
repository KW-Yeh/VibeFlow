import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {
  GATE_COPY,
  childDepsDone,
  migratePipeline,
  nextStage,
  parseSplit,
  pipelineStartProblem,
  normalizeStages,
  parseFeedback,
  pipelineConfigProblem,
  pipelineHandoff,
  pipelineRow,
  sameVerifier,
  sortPipelineCards,
  stageMemberId,
} from '../packages/core/src/pipeline.ts'
import { specHasCriteria } from '../packages/core/src/pipeline-checks.ts'
import { stageBrief } from '../packages/core/src/pipeline-brief.ts'

const base = (extra = {}) => ({
  stages: ['plan', 'implement', 'verify', 'pr', 'feedback'],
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

test('AC-16: a row has five cells, one action, and waiting rows come first', () => {
  const running = { id: 'r', title: 'R', pipeline: base({ stage: 'implement', stages: ['plan', 'implement', 'verify'] }) }
  const row = pipelineRow(running)
  assert.deepEqual(row.cells.map((c) => c.state), ['done', 'running', 'pending', 'skipped', 'skipped'])
  assert.equal(row.action, '查看')
  assert.equal(row.status, '實作進行中')
  const waiting = { id: 'w', title: 'W', pipeline: base({ phase: 'gate', gate: { kind: 'confirm_plan', at: 2 } }) }
  assert.equal(pipelineRow(waiting).action, GATE_COPY.confirm_plan.action)
  assert.equal(pipelineRow(waiting).cells[0].state, 'gate')
  assert.deepEqual(sortPipelineCards([running, waiting]).map((t) => t.id), ['w', 'r'])
  const slot = { id: 's', title: 'S', pipeline: base({ phase: 'waiting_slot', stage: 'verify' }) }
  assert.equal(pipelineRow(slot).status, '驗收・等成員空位')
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

test('AC-19: an old pipeline drops the acceptance-test stage; a card standing in it waits at flow_updated', () => {
  const old = base({ stages: ['plan', 'tests', 'implement'], stage: 'tests' })
  const moved = migratePipeline(old)
  assert.deepEqual(moved.stages, ['plan', 'implement'])
  assert.equal(moved.gate.kind, 'flow_updated')
  assert.deepEqual(migratePipeline(base({ stages: ['tests', 'implement'], stage: 'implement' })).stages, ['implement'])
  const current = base()
  assert.equal(migratePipeline(current), current)
})

test('a split is checked before any card is created', () => {
  const card = (extra) => ({ key: 'a', title: 'A', project: '/r/api', ...extra })
  assert.match(parseSplit('x').error, /JSON/)
  assert.match(parseSplit('{"cards":[]}').error, /沒有任何卡片/)
  assert.match(parseSplit(JSON.stringify({ cards: [card({ project: 'rel' })] })).error, /絕對路徑/)
  assert.match(parseSplit(JSON.stringify({ cards: [card({ template: 'quick' })] })).error, /template/)
  assert.match(parseSplit(JSON.stringify({ cards: [card({ after: ['z'] })] })).error, /不存在/)
  assert.match(parseSplit(JSON.stringify({ cards: [card(), card()] })).error, /重複/)
  assert.match(parseSplit(JSON.stringify({ cards: [card({ branch: 'x' }), card({ key: 'b', branch: 'x' })] })).error, /同一個 branch/)
  const ok = parseSplit(JSON.stringify({ cards: [card({ key: 'b', after: ['a'] }), card()] }))
  assert.deepEqual(ok.items.map((i) => [i.key, i.template]), [['a', 'full'], ['b', 'full']], 'earlier cards first')
})

test('a card of a master waits for an earlier card: in another repo until its PR, in the same repo until it ends', () => {
  const before = (projectPath, pipeline) => ({ id: 'a', title: 'A', projectPath, pipeline })
  const next = { id: 'b', title: 'B', projectPath: '/r/web', after: ['a'] }
  const board = (a) => ({ backlog: [], in_progress: [a, next], done: [] })
  assert.equal(childDepsDone(next, board(before('/r/api', base({ stage: 'verify' })))), false)
  assert.equal(childDepsDone(next, board(before('/r/api', base({ stage: 'feedback', phase: 'watching' })))), true)
  assert.equal(childDepsDone(next, board(before('/r/web', base({ stage: 'feedback', phase: 'watching' })))), false)
  assert.equal(childDepsDone(next, board(before('/r/web', base({ phase: 'ended' })))), true)
  assert.equal(childDepsDone(next, board(before('/r/web', base())), ['a']), true, 'skipped')
})

test('a master may start a pipeline; its own cards and cards without a branch may not', () => {
  const board = { backlog: [{ id: 'm', title: 'M', role: 'master' }, { id: 'c', title: 'C', masterId: 'm' }, { id: 'n', title: 'N', noBranch: true }], in_progress: [], done: [] }
  assert.equal(pipelineStartProblem(board, 'm'), null)
  assert.match(pipelineStartProblem(board, 'c'), /master/)
  assert.match(pipelineStartProblem(board, 'n'), /branch/)
  assert.match(pipelineStartProblem(board, 'x'), /待辦/)
})

test('hand-off: a stage that reported and ended its turn is wrapping up', () => {
  const plan = { id: 'r1', stage: 'plan', round: 1, startedAt: 10 }
  const p = base({ stageStartedAt: 10, history: [plan], reported: { at: 50 } })
  assert.equal(pipelineHandoff({ pipeline: p }, { state: 'working', at: 60 }), null)
  assert.deepEqual(pipelineHandoff({ pipeline: p }, { state: 'waiting', waitingFor: 'input', at: 70 }), { step: 'wrapping', from: '規劃', since: 70 })
  assert.equal(pipelineHandoff({ pipeline: p }, { state: 'waiting', waitingFor: 'input', background: 1, at: 70 }), null)
  assert.equal(pipelineHandoff({ pipeline: base({ history: [plan] }) }, { state: 'waiting', waitingFor: 'input', at: 70 }), null)
})

test('hand-off: waiting for a slot or a new session counts until the new agent acts', () => {
  const plan = { id: 'r1', stage: 'plan', round: 1, startedAt: 10, endedAt: 80 }
  const waiting = base({ stage: 'implement', phase: 'waiting_slot', stageStartedAt: 10, history: [plan], config: { implement: { memberId: 'm2' } } })
  assert.deepEqual(pipelineHandoff({ pipeline: waiting }, null), { step: 'waiting_slot', from: '規劃', to: '實作', memberId: 'm2', since: 80 })

  const impl = { id: 'r2', stage: 'implement', round: 1, startedAt: 100 }
  const starting = base({ stage: 'implement', stageStartedAt: 100, history: [plan, impl], config: { implement: { memberId: 'm2' } } })
  const expected = { step: 'starting', from: '規劃', to: '實作', memberId: 'm2', since: 100 }
  assert.deepEqual(pipelineHandoff({ pipeline: starting }, { state: 'waiting', waitingFor: 'input', at: 90 }), expected)
  assert.deepEqual(pipelineHandoff({ pipeline: starting }, { state: 'unknown', at: 120 }), expected)
  assert.equal(pipelineHandoff({ pipeline: starting }, { state: 'working', at: 120 }), null)
})

test('hand-off: a first session, a gate or a card outside a pipeline is no hand-off', () => {
  const first = base({ stageStartedAt: 10, history: [{ id: 'r1', stage: 'plan', round: 1, startedAt: 10 }] })
  assert.equal(pipelineHandoff({ pipeline: first }, null), null)
  assert.equal(pipelineHandoff({ pipeline: base({ phase: 'waiting_slot' }) }, null), null)
  assert.equal(pipelineHandoff({ pipeline: base({ phase: 'gate', history: [{ id: 'r1', stage: 'plan', round: 1, startedAt: 1, endedAt: 2 }] }) }, null), null)
  assert.equal(pipelineHandoff({}, null), null)
})
