import test from 'node:test'
import assert from 'node:assert/strict'
import {
  builtinNodes,
  criteriaContract,
  criteriaIds,
  criteriaReportProblems,
  defaultCanvasState,
  judgeOutcome,
  lockOutcome,
  makeNode,
  matchesPattern,
  parseNodes,
  parseProposalInput,
  parseProposals,
  researchProblems,
  startable,
  validateTemplate,
  writeViolations,
  asksPerson,
  waitingRing,
} from '../packages/core/src/canvas.ts'
import { BUILTIN_REVISION, deliverableProblems, gatePass, holdsSlot, parseScope, refreshBuiltins, repeatedFailure, scopeSize } from '../packages/core/src/canvas.ts'
import { nodeBrief } from '../packages/core/src/canvas-brief.ts'

test('the five built-in loops end in 收工 and send back only to earlier nodes', () => {
  const state = defaultCanvasState(1)
  assert.deepEqual(state.templates.map((t) => t.name), ['新功能', 'Bug 修正', '重構', '小改動', 'PR 照護'])
  for (const t of state.templates) {
    assert.equal(t.nodes.at(-1).kind, 'finish')
    assert.deepEqual(validateTemplate(t.nodes).errors, [])
  }
  const feature = builtinNodes('feature')
  assert.deepEqual(feature.map((n) => n.name), ['實作', '驗收', '審查', '開 PR', '監看 PR review', '復盤', '收工'])
  assert.deepEqual(feature[1].sendBack, { to: feature[0].id, max: 3 })
  assert.deepEqual(feature[2].sendBack, { to: feature[0].id, max: 2 })
  const bug = builtinNodes('bug')
  assert.equal(bug[0].write, 'tests')
  assert.equal(bug[0].lock, true)
  assert.deepEqual(builtinNodes('pr').map((n) => n.kind), ['watch_pr', 'finish'])
  assert.equal(state.settings.maxRunning, 5)
})

test('a template that cannot run is refused; a judge that also writes code is only flagged', () => {
  const implement = makeNode('implement', 'a')
  const verify = makeNode('verify', 'b', 'claude', { sendBack: { to: 'c', max: 3 } })
  const later = makeNode('implement', 'c')
  const finish = makeNode('finish', 'd')
  const r = validateTemplate([implement, verify, later, finish])
  assert.ok(r.errors.some((e) => e.includes('退回目標必須在它前面')))
  assert.ok(validateTemplate([implement]).errors.some((e) => e.includes('收工')))
  const tooMany = validateTemplate([implement, makeNode('verify', 'b', 'claude', { sendBack: { to: 'a', max: 6 } }), finish])
  assert.ok(tooMany.errors.some((e) => e.includes('1 到 5')))
  const writingJudge = validateTemplate([implement, makeNode('verify', 'b', 'claude', { write: 'code' }), finish])
  assert.deepEqual(writingJudge.errors, [])
  assert.equal(writingJudge.warnings.length, 1)
})

test('a fail goes back while rounds last, then stops for the person', () => {
  const nodes = [makeNode('implement', 'a'), makeNode('verify', 'b', 'claude', { sendBack: { to: 'a', max: 2 } }), makeNode('finish', 'c')]
  assert.deepEqual(judgeOutcome({ nodes, index: 1, rounds: {} }, 'pass'), { kind: 'next', index: 2 })
  assert.deepEqual(judgeOutcome({ nodes, index: 1, rounds: {} }, 'fail'), { kind: 'send_back', index: 0, round: 1 })
  assert.deepEqual(judgeOutcome({ nodes, index: 1, rounds: { b: 1 } }, 'fail'), { kind: 'send_back', index: 0, round: 2 })
  assert.deepEqual(judgeOutcome({ nodes, index: 1, rounds: { b: 2 } }, 'fail'), { kind: 'exhausted', to: 0 })
})

test('a locked file changed counts against the rule that sends back to the node, if there is one', () => {
  const nodes = builtinNodes('bug')
  assert.deepEqual(lockOutcome({ nodes, index: 1, rounds: {} }), { kind: 'retry', ruleNode: 'b-3', round: 1 })
  assert.deepEqual(lockOutcome({ nodes, index: 1, rounds: { 'b-3': 3 } }), { kind: 'stop' })
  assert.deepEqual(lockOutcome({ nodes, index: 4, rounds: {} }), { kind: 'stop' })
})

test('write access: read-only allows nothing, tests-only allows test files', () => {
  assert.ok(matchesPattern('src/a.test.ts', '**/*.test.*'))
  assert.ok(matchesPattern('a.test.ts', '**/*.test.*'))
  assert.ok(matchesPattern('test/x/y.mjs', 'test/**'))
  assert.ok(!matchesPattern('src/test.ts', 'test/**'))
  assert.ok(matchesPattern('deep/dir/x.spec.js', '*.spec.*'))
  assert.deepEqual(writeViolations({ write: 'none' }, ['a.ts']), ['a.ts'])
  assert.deepEqual(writeViolations({ write: 'code' }, ['a.ts']), [])
  assert.deepEqual(writeViolations({ write: 'tests' }, ['src/a.ts', 'src/a.test.ts', 'e2e/flow.mjs']), ['src/a.ts'])
})

function task(id, extra = {}) {
  return { id, title: id, projectPath: '/p', projectName: 'p', after: [], status: 'queued', createdAt: 0, runs: [], ...extra }
}
function placed(at, extra = {}) {
  return { placement: { templateId: 't', templateName: 't', version: 1, nodes: [], index: 0, placedAt: at, rounds: {}, locks: [], ...extra } }
}

test('the running limit queues the sixth task; no limit starts everything; deps hold a task', () => {
  const running = [1, 2, 3, 4, 5].map((i) => task(`r${i}`, { status: 'running', ...placed(i) }))
  const sixth = task('six', placed(10))
  assert.deepEqual(startable({ researches: [], tasks: [...running, sixth], settings: { maxRunning: 5 } }), { start: [], slot: ['six'], deps: [], quota: [] })
  assert.deepEqual(startable({ researches: [], tasks: [...running, sixth], settings: { maxRunning: null } }).start, ['six'])
  const dep = task('dep', { status: 'confirmed' })
  const waiting = task('w', { after: ['dep'], ...placed(1) })
  assert.deepEqual(startable({ researches: [], tasks: [dep, waiting], settings: { maxRunning: 5 } }).deps, ['w'])
  assert.deepEqual(startable({ researches: [], tasks: [{ ...dep, status: 'done' }, waiting], settings: { maxRunning: 5 } }).start, ['w'])
})

test('a bug research needs a root cause; changing the kind changes what is checked (AC-15)', () => {
  const tasks = JSON.stringify({ tasks: [{ title: 'fix it' }] })
  const spec = '# Bug\n## 重現步驟\n1. open\n## 實際\nx\n## 預期\ny\n## 驗收條件\n- AC-1 重現案例通過\n'
  const bugMissing = researchProblems('bug', { spec, plan: '# plan', tasks, conclusion: null })
  assert.ok(bugMissing.includes('spec.md 缺少根因'))
  const withCause = `${spec}## 根因\nsrc/a.ts:12 在空字串時觸發\n`
  assert.deepEqual(researchProblems('bug', { spec: withCause, plan: '# plan', tasks, conclusion: null }), [])
  const asFeature = researchProblems('feature', { spec: withCause, plan: '# plan', tasks, conclusion: null })
  assert.ok(asFeature.some((p) => p.includes('行為表')))
  assert.ok(researchProblems(undefined, { spec, plan: null, tasks: null, conclusion: null })[0].includes('研究類型'))
  const conclusion = '## 結論\nok\n## 證據\nsrc/a.ts:3\n## 排除了哪些可能\n- x\n## 還不確定的部分\n- y\n'
  assert.deepEqual(researchProblems('investigation', { spec: null, plan: null, tasks: null, conclusion }), [])
})

test('tasks.json becomes proposals with loops and only known dependencies', () => {
  const r = parseProposals(JSON.stringify({ tasks: [{ key: 'a', title: 'A', loop: 'bug' }, { key: 'b', title: 'B', after: ['a', 'zz'] }, { title: '' }] }))
  assert.deepEqual(r.proposals, [
    { key: 'a', title: 'A', after: [], loop: 'builtin:bug' },
    { key: 'b', title: 'B', after: ['a'] },
  ])
  assert.ok('error' in parseProposals('nope'))
  assert.ok('error' in parseProposals('{"tasks":[]}'))
})

test('criteria need ids, and a split gives every one of them to a task', () => {
  assert.deepEqual(criteriaIds('## 驗收條件\n- [ ] AC-1：a\n2. **AC-02** b\n### AC-3\n- see AC-9\n| AC-4 | d |\n## 其他\n- AC-5 x'), ['AC-1', 'AC-2', 'AC-3', 'AC-4'])
  assert.deepEqual(criteriaIds('see AC-9\nAC-1: a'), ['AC-1'])
  const check = (spec, tasks) => researchProblems('refactor', { spec: `所有既有行為不變，覆蓋盤點\n## 驗收條件\n${spec}`, plan: '呼叫端', tasks: JSON.stringify({ tasks }), conclusion: null })
  assert.match(check('- it works', [{ title: 'A' }]).join(), /沒有編號/)
  assert.match(check('- AC-1 a\n- AC-1 b', [{ title: 'A' }]).join(), /編號重複：AC-1/)
  const spec = '- AC-1 a\n- AC-2 b'
  assert.deepEqual(check(spec, [{ title: 'A' }]), [])
  assert.deepEqual(check(spec, [{ title: 'A', criteria: ['ac-01'] }, { title: 'B', criteria: ['AC-1', 'AC-2'] }]), [])
  assert.match(check(spec, [{ title: 'A', criteria: ['AC-1'] }, { title: 'B' }]).join(), /「B」缺少 criteria/)
  assert.match(check(spec, [{ title: 'A', criteria: ['AC-1'] }, { title: 'B', criteria: ['AC-1'] }]).join(), /沒有任務負責：AC-2/)
  assert.match(check(spec, [{ title: 'A', criteria: ['AC-1', 'AC-2', 'AC-7'] }]).join(), /沒有的驗收條件：AC-7/)
  assert.deepEqual(parseProposalInput([{ key: 'a', title: 'A', after: [], criteria: ['ac-1'] }])[0].criteria, ['AC-1'])
})

test('only a judging 驗收 that reads the criteria has a contract, for the task\'s own share', () => {
  const spec = '## 驗收條件\n- AC-1 a\n- AC-2 b'
  const verify = makeNode('verify', 'v')
  assert.deepEqual(criteriaContract(verify, spec, ['AC-2'], true), { ids: ['AC-2'], allowNa: false })
  assert.deepEqual(criteriaContract(verify, spec, undefined, true), { ids: ['AC-1', 'AC-2'], allowNa: true })
  assert.deepEqual(criteriaContract(verify, spec, undefined, false), { ids: ['AC-1', 'AC-2'], allowNa: false })
  assert.equal(criteriaContract(makeNode('review', 'r'), spec, undefined, false), undefined)
  assert.equal(criteriaContract({ ...verify, reads: ['spec'] }, spec, undefined, false), undefined)
  assert.equal(criteriaContract(verify, '## 驗收條件\n- no ids', undefined, false), undefined)
  assert.equal(criteriaContract(verify, null, undefined, false), undefined)
})

test('a 驗收 report answers each criterion with evidence and agrees with its verdict', () => {
  const c = { ids: ['AC-1', 'AC-2'], allowNa: false }
  const check = (verdict, text, contract = c) => criteriaReportProblems(contract, verdict, text).join('；')
  assert.equal(check('pass', '# 驗收\r\n- **AC-1**: pass｜npm test 12/12\r\nAC-2：PASS | opened the page'), '')
  assert.match(check('pass', 'AC-1: pass｜ok'), /沒有回報 AC-2/)
  assert.match(check('pass', 'AC-1: pass｜ok\nAC-2: pass'), /AC-2 沒有附證據/)
  assert.match(check('pass', 'AC-1: pass｜ok\nAC-2: fail｜broken'), /AC-2 是 fail，不能判定 pass/)
  assert.match(check('pass', 'AC-1: pass｜ok\nAC-2: pass｜ok\n其他: fail｜tsc'), /其他 是 fail/)
  assert.match(check('fail', 'AC-1: pass｜ok\nAC-2: pass｜ok'), /沒有任何一條是 fail/)
  assert.equal(check('fail', 'AC-1: pass｜ok\nAC-2: pass｜ok\n其他: fail｜tsc'), '')
  assert.match(check('fail', 'AC-1: pass｜ok\nAC-1: fail｜no\nAC-2: pass｜ok'), /AC-1 回報了不只一次/)
  assert.match(check('pass', 'AC-1: pass｜ok\nAC-2: n/a｜不在這張任務'), /AC-2 不能回報 n\/a/)
  const split = { ...c, allowNa: true }
  assert.equal(check('pass', 'AC-1: pass｜ok\nAC-2: n/a｜不在這張任務', split), '')
  assert.match(check('pass', 'AC-1: n/a｜x\nAC-2: n/a｜x', split), /不能每一條都回報 n\/a/)
})

test('a 驗收 brief lists the lines its report needs, and what failed last time', () => {
  const base = {
    taskTitle: 'T', loopName: 'L', position: 2, total: 3, spec: 'S', plan: null, criteria: '- AC-2 b', reports: [], locks: [], lockNames: {}, canWrite: true,
    ownCriteria: ['AC-2'], siblings: [{ title: 'B', criteria: ['AC-1'] }], contract: { ids: ['AC-2'], allowNa: false }, lastFailed: ['AC-2'], node: makeNode('verify', 'v'),
  }
  const brief = nodeBrief(base)
  assert.match(brief, /負責的驗收條件：AC-2/)
  assert.match(brief, /- 「B」（AC-1）/)
  assert.match(brief, /\nAC-2: pass 或 fail｜/)
  assert.match(brief, /## 上次沒過的條件\nAC-2。.*全部重驗/)
  assert.ok(!brief.includes('n/a'))
})

test('node input is checked field by field', () => {
  const good = parseNodes([{ ...makeNode('verify', 'v'), extra: 'dropped' }, makeNode('finish', 'f')])
  assert.equal(good[0].judge, true)
  assert.equal('extra' in good[0], false)
  assert.throws(() => parseNodes([{ ...makeNode('verify', 'v'), kind: 'rm -rf' }]))
  assert.throws(() => parseNodes([{ ...makeNode('verify', 'v'), id: '../x' }]))
  assert.throws(() => parseNodes([]))
})

test('a node brief carries only what the node reads (AC-9)', () => {
  const base = {
    taskTitle: 'T', loopName: 'L', position: 2, total: 3,
    spec: 'SPEC-TEXT\n## 驗收條件\n- AC-1 works', plan: 'PLAN-TEXT', criteria: '- AC-1 works',
    reports: [{ nodeName: '實作', seq: 1, text: 'REPORT-TEXT' }], baseSha: 'abc', locks: [], lockNames: {}, canWrite: true,
  }
  const verify = nodeBrief({ ...base, node: makeNode('verify', 'v') })
  assert.ok(verify.includes('SPEC-TEXT'))
  assert.ok(!verify.includes('PLAN-TEXT'))
  assert.ok(!verify.includes('REPORT-TEXT'))
  assert.ok(verify.includes('git diff abc..HEAD'))
  assert.ok(verify.includes('--verdict pass|fail'))
  const implement = nodeBrief({ ...base, node: makeNode('implement', 'i'), feedback: 'FIX-THIS' })
  assert.ok(implement.includes('PLAN-TEXT') && implement.includes('REPORT-TEXT') && implement.includes('FIX-THIS'))
  assert.ok(!implement.includes('--verdict'))
  assert.ok(!implement.includes('這張任務的範圍'))
})

test('a split task is told its own share and what its siblings do (AC-32)', () => {
  const base = {
    taskTitle: 'JSON list', loopName: 'x', position: 1, total: 5, spec: 'S', plan: 'P', criteria: '', reports: [], locks: [], lockNames: {}, canWrite: true,
    note: 'plan 步驟 1、2', siblings: [{ title: 'XML sitemap', note: 'plan 步驟 3、4' }, { title: 'docs' }],
  }
  const implement = nodeBrief({ ...base, node: makeNode('implement', 'i') })
  assert.match(implement, /拆成 3 張任務。這張只負責：\nplan 步驟 1、2\n/)
  assert.match(implement, /不要在這張做：\n- 「XML sitemap」：plan 步驟 3、4\n- 「docs」\n/)
  assert.ok(!implement.includes('判定 fail'))
  assert.match(nodeBrief({ ...base, node: makeNode('verify', 'v') }), /做了其他任務的部分，而這張不需要它也能運作，判定 fail/)
  assert.match(nodeBrief({ ...base, note: undefined, node: makeNode('implement', 'i') }), /這張只負責：\nJSON list\n/)
  const alone = nodeBrief({ ...base, siblings: [], node: makeNode('implement', 'i') })
  assert.ok(alone.includes('## 這張任務的範圍\nplan 步驟 1、2') && !alone.includes('其他任務'))
})

test('the size of a plan is worked out; a missing answer is never small (factory-autopilot AC-4)', () => {
  const small = { files: ['src/a.ts', 'test/a.test.ts'], contract: false, data: false, deps: false, reversible: true, questions: [] }
  assert.equal(scopeSize(small, 1), 'small')
  for (const key of ['files', 'contract', 'data', 'deps', 'reversible']) {
    const { [key]: _gone, ...rest } = small
    assert.equal(scopeSize(rest, 1), 'medium', key)
  }
  assert.equal(scopeSize(undefined, 1), 'medium')
  assert.equal(scopeSize({ ...small, files: [] }, 1), 'medium')
  assert.equal(scopeSize({ ...small, files: ['a.ts', 'b.ts'] }, 1), 'medium')
  assert.equal(scopeSize({ ...small, contract: true }, 1), 'medium')
  assert.equal(scopeSize(small, 2), 'medium')
  assert.equal(scopeSize(small, 3), 'large')
  assert.equal(scopeSize({ ...small, data: true }, 1), 'large')
  assert.equal(scopeSize({ ...small, reversible: false }, 1), 'large')

  assert.deepEqual(parseScope('{"files":["./a.ts","a.ts"],"contract":"no","checks":[" npm test ",""]}'), { scope: { checks: ['npm test'], files: ['a.ts'], questions: [] } })
  assert.match(parseScope('{"files":[]}').error, /checks/)
  assert.ok('error' in parseScope('nope'))
  assert.match(parseScope('{"checks":[],"questions":[{"question":"x"}]}').error, /suggestion/)
})

test('a gate asks unless every loop agrees not to (factory-autopilot AC-5)', () => {
  const scope = { questions: [] }
  assert.equal(gatePass([undefined], 'small', scope), null)
  assert.equal(gatePass(['always'], 'small', scope), null)
  assert.ok(gatePass(['small'], 'small', scope))
  assert.equal(gatePass(['small'], 'medium', scope), null)
  assert.ok(gatePass(['auto'], 'large', scope))
  assert.equal(gatePass(['auto', 'always'], 'small', scope), null)
  assert.equal(gatePass(['auto'], 'small', undefined), null)
  assert.equal(gatePass([], 'small', scope), null)
})

test('only a task that can move holds a slot', () => {
  const placement = { index: 0, nodes: [{ id: 'w', kind: 'watch_pr' }], rounds: {}, locks: [] }
  const base = { status: 'running', placement, provisionedAt: 1, runs: [] }
  assert.equal(holdsSlot(base), false, 'watching a quiet PR')
  assert.equal(holdsSlot({ ...base, runs: [{ nodeId: 'w', seq: 1 }] }), true)
  assert.equal(holdsSlot({ ...base, runs: [{ nodeId: 'w', seq: 1, idleAt: 5 }] }), false)
  const building = { ...base, placement: { ...placement, nodes: [{ id: 'i', kind: 'implement' }] } }
  assert.equal(holdsSlot(building), true)
  assert.equal(holdsSlot({ ...building, status: 'waiting' }), false)
  assert.equal(holdsSlot({ ...building, quotaWait: { agent: 'claude', phase: 'run', since: 1 } }), false)
})

test('repeated failures are the criteria that failed both times, not the catch-all', () => {
  assert.deepEqual(repeatedFailure(['AC-1', 'AC-2'], ['AC-2', 'AC-3']), ['AC-2'])
  assert.deepEqual(repeatedFailure(['其他'], ['其他']), [])
})

test('unedited built-in loops follow a new revision, edited ones and gates stay (factory-autopilot AC-11)', () => {
  const [feature, ...rest] = defaultCanvasState(1).templates
  const edited = { ...rest[0], modified: true, nodes: [] }
  assert.equal(refreshBuiltins([feature, ...rest], 9), null)
  const next = refreshBuiltins([{ ...feature, gate: 'auto', nodes: [] }, edited, ...rest.slice(1)], 9, BUILTIN_REVISION + 1)
  assert.equal(next[0].version, feature.version + 1)
  assert.ok(next[0].nodes.length)
  assert.equal(next[0].gate, 'auto')
  assert.deepEqual(next[1], edited)
  assert.equal(refreshBuiltins(rest, 9).length, 5)
})

test('a report answers every section of its deliverable (factory-autopilot AC-8)', () => {
  const { deliverable } = makeNode('implement', 'i')
  const full = deliverable.sections.map((s) => `## ${s}\n無\n`).join('\n')
  assert.deepEqual(deliverableProblems(deliverable, full), [])
  assert.deepEqual(deliverableProblems(deliverable, full.replace('## 沒做或沒驗證\n無\n', '')), ['缺少「沒做或沒驗證」'])
  assert.deepEqual(deliverableProblems(deliverable, full.replace('## 完成對照\n無', '## 完成對照：\r\n')), ['「完成對照」沒有內容，沒有就寫「無」'])
  assert.equal(deliverableProblems(deliverable, '').length, deliverable.sections.length)
  assert.deepEqual(deliverableProblems(undefined, ''), [], 'an older loop asks for none')
})

test('a step keeps at most three principles, without blank ones (factory-autopilot AC-20)', () => {
  const node = makeNode('review', 'r')
  const parse = (over) => parseNodes([{ ...node, ...over }])[0]
  assert.deepEqual(parse({}).principles, node.principles)
  assert.deepEqual(parse({}).deliverable, node.deliverable)
  assert.deepEqual(parse({ principles: ['a', '  ', ' b '] }).principles, ['a', 'b'])
  assert.equal(parse({ principles: [' '] }).principles, undefined)
  assert.throws(() => parse({ principles: ['a', 'b', 'c', 'd'] }), /at most 3/)
  assert.throws(() => parse({ deliverable: { name: 'x', sections: ['a\nb'] } }), /one line/)
})

test('a judge never sees the report of the step that wrote the code (factory-autopilot AC-9)', () => {
  const reports = [{ nodeName: '實作', seq: 1, text: 'TRUST-ME', fromWriter: true }, { nodeName: '驗收', seq: 2, text: 'CHECKED' }]
  const brief = (kind, over = {}) => nodeBrief({ taskTitle: 't', loopName: 'l', node: makeNode(kind, 'n', 'claude', { reads: ['reports'], ...over }), position: 1, total: 3, spec: null, plan: null, criteria: '', reports, locks: [], lockNames: {}, canWrite: true })
  for (const kind of ['verify', 'review']) {
    assert.doesNotMatch(brief(kind), /TRUST-ME/)
    assert.match(brief(kind), /CHECKED/)
  }
  assert.match(brief('open_pr'), /TRUST-ME[\s\S]*PR 內文的全文[\s\S]*## 沒驗證與風險/)
  assert.match(brief('implement'), /## 判斷準則\n- 規格是約束/)
  assert.doesNotMatch(brief('implement', { principles: undefined }), /判斷準則/)
})

test('a reply that asks is told from one that only says it is done (factory-first AC-13)', () => {
  for (const asks of ['要送出這則回覆嗎？', 'Which one do you want?', '擬好的草稿：…\n\n請確認後我再發出。', '有兩種做法，需要你決定。', 'Let me know how to proceed.', `${'x'.repeat(5000)}\n要用哪一個？`]) {
    assert.ok(asksPerson(asks), asks.slice(-40))
  }
  for (const done of ['匯出按鈕做好了，測試都過。', 'All done. 12 tests pass.', `為什麼會慢？因為沒有分頁。\n${'已經改好。'.repeat(200)}`, '']) {
    assert.ok(!asksPerson(done), done.slice(-40))
  }
})

test('tasks that wait on each other are found, however long the ring is', () => {
  const item = (key, ...after) => ({ key, after })
  assert.deepEqual(waitingRing([item('a'), item('b', 'a'), item('c', 'a', 'b')]), [])
  assert.deepEqual(waitingRing([item('a', 'b'), item('b', 'a')]), ['a', 'b'])
  assert.deepEqual(waitingRing([item('free'), item('a', 'c'), item('b', 'a'), item('c', 'b'), item('later', 'c')]), ['a', 'b', 'c', 'later'])
  assert.deepEqual(waitingRing([item('a', 'gone')]), [], 'one that is not in the list holds nobody up')
})
