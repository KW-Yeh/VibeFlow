import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { builtinNodes, defaultCanvasState, makeNode, parseNodes, refreshBuiltins, researchSessionKey } from '../packages/core/src/canvas.ts'
import { nodeBrief } from '../packages/core/src/canvas-brief.ts'
import { MAX_ROLE_EXTRA, parseRoles, ROLE_IDS, ROLE_LABELS, ROLE_METHODS, stepMethods, withRoleAgents } from '../packages/core/src/canvas-roles.ts'
import { ARCHITECTURE_SECTIONS, batchViews, BRIEF_SECTIONS, orderOf, planUsages, stageOf, stageProblems, UX_SECTIONS } from '../packages/core/src/canvas-stages.ts'
import { createNodePlatform } from '../packages/core/src/platform.ts'
import { roleDocs, roleText } from '../packages/core/src/roles.ts'
import { adjustProblems } from '../packages/core/src/canvas-adjust.ts'
import { buildState } from '../packages/core/src/remote/snapshot.ts'
import { factoryLists, findItem, planAsk, planStop, stageCost, statusLine, stepsOf, taskAsk } from '../packages/core/src/factory-view.ts'
import { commitIn, FEATURE_SPEC, harness, loop, SMALL } from './support/canvas.mjs'

const DIR = path.resolve('packages/core/builtin-roles')
const files = () => fs.readdirSync(DIR, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(DIR, path.join(f.parentPath, f.name)).split(path.sep).join('/'))
const lastStart = (h) => h.log.starts.at(-1).command

test('every role and method ships, stays short, and carries nothing of the tool it was adapted from (factory-roles AC-19)', () => {
  const texts = files().filter((f) => f.endsWith('.md') && f !== 'SOURCES.md')
  assert.deepEqual(texts.sort(), ['methods/assigning.md', ...ROLE_IDS.map((id) => `${id}.md`), ...ROLE_IDS.flatMap((id) => ROLE_METHODS[id].map((m) => `methods/${m}.md`))].sort())
  for (const f of texts) {
    const text = fs.readFileSync(path.join(DIR, f), 'utf8')
    assert.ok(Buffer.byteLength(text) <= 6144, `${f} is over 6 KB`)
    assert.doesNotMatch(text, /\buv\b|_bmad|bmad|tickets\.py|\{\{|\{%/i, f)
  }
})

test('the licence and the source of each text ship with them (factory-roles AC-19)', () => {
  assert.match(fs.readFileSync(path.join(DIR, 'LICENSE-BMAD'), 'utf8'), /Copyright \(c\) 2025 BMad Code, LLC/)
  const sources = fs.readFileSync(path.join(DIR, 'SOURCES.md'), 'utf8')
  assert.match(sources, /[0-9a-f]{40}/)
  for (const f of files().filter((x) => x.endsWith('.md') && x !== 'SOURCES.md')) assert.ok(sources.includes(`\`${f}\``), `${f} has no source`)
})

test('the role folder is found beside the bundle or in a checkout, and an install without it still works', () => {
  assert.equal(createNodePlatform({ cliEntry: path.join('/opt', 'vf', 'dist', 'vibeflow.mjs') }).builtinRolesDir(), path.join('/opt', 'vf', 'dist', 'builtin-roles'))
  assert.equal(createNodePlatform({ sourceRoot: '/src/vf' }).builtinRolesDir(), path.join('/src/vf', 'packages', 'core', 'builtin-roles'))
  assert.equal(roleText('pm', [], undefined, null), '')
  assert.match(roleText('pm', [], '只寫英文', null), /只寫英文/)
  assert.equal(roleDocs(DIR).roles.length, ROLE_IDS.length)
})

test('a step carries the method of its kind of work; one without a role carries none', () => {
  assert.deepEqual(stepMethods(makeNode('implement', 'i'), 'feature'), ['implement'])
  assert.deepEqual(stepMethods(makeNode('implement', 'i'), 'bug'), ['debug', 'implement'])
  assert.deepEqual(stepMethods(makeNode('implement', 'i'), 'refactor'), ['refactor', 'implement'])
  assert.deepEqual(stepMethods(makeNode('review', 'r'), 'feature'), ['review'])
  assert.deepEqual(stepMethods({ kind: 'implement' }, 'bug'), [])
})

test('a step keeps its role through a save, and an unknown role is refused', () => {
  const nodes = [makeNode('implement', 'i'), makeNode('finish', 'f')]
  assert.equal(parseNodes(nodes)[0].role, 'dev')
  assert.equal('role' in parseNodes([{ ...nodes[0], role: undefined }, nodes[1]])[0], false)
  assert.throws(() => parseNodes([{ ...nodes[0], role: 'boss' }, nodes[1]]), /unknown role/)
})

test('shipped flows take the roles on an update, changed ones do not', () => {
  const state = defaultCanvasState(0)
  const old = state.templates.map((t) => ({ ...t, builtinRevision: 2, nodes: t.nodes.map(({ role, ...n }) => n) }))
  old[0].modified = true
  const next = refreshBuiltins(old, 1)
  assert.equal(next[0].nodes.some((n) => n.role), false)
  assert.equal(next[1].nodes.some((n) => n.role), true)
})

test('the role settings are checked field by field (factory-roles AC-16)', () => {
  assert.deepEqual(parseRoles({ pm: { agent: 'codex', model: ' x ', extra: ' a ' }, ux: { off: true }, dev: {} }), { pm: { agent: 'codex', model: 'x', extra: 'a' }, ux: { off: true } })
  for (const bad of [null, [], { boss: {} }, { pm: { off: true } }, { pm: { agent: 'x' } }, { pm: { effort: 'x' } }, { pm: { extra: 'x'.repeat(MAX_ROLE_EXTRA + 1) } }]) assert.throws(() => parseRoles(bad))
})

test("a role's CLI goes to the steps that name none of their own (factory-roles AC-16)", () => {
  const nodes = [makeNode('implement', 'i'), { ...makeNode('implement', 'j'), model: 'mine' }, makeNode('review', 'r', 'codex'), makeNode('verify', 'v')]
  const set = withRoleAgents(nodes, { dev: { agent: 'claude', model: 'big', effort: 'high' }, reviewer: { extra: 'only words' } })
  assert.deepEqual(set.map((n) => [n.agent, n.model, n.effort]), [['claude', 'big', 'high'], ['claude', 'mine', undefined], ['codex', undefined, undefined], ['claude', undefined, undefined]])
})

test('a placed task runs with the role: its CLI from the start, its words as they are now (factory-roles AC-16)', async (t) => {
  const h = await harness(t, { templates: [loop('f', builtinNodes('feature'))] })
  h.engine.setRoles({ dev: { agent: 'codex', model: 'gpt-x', extra: '不要用 lodash' } })
  h.addTask('t1', { kind: 'feature' })
  await h.engine.place('t1', 'f')
  await h.settle()
  const start = lastStart(h)
  assert.match(start, /你的角色：開發者/)
  assert.match(start, /完成之前/)
  assert.match(start, /不要用 lodash/)
  assert.match(start, /"agent":"codex","model":"gpt-x"/)
})

test('a review is told where the spec is, not what it says (factory-roles AC-14)', () => {
  const node = makeNode('review', 'r')
  const base = { taskTitle: 't', node, spec: '# secret-spec', specFile: '/tasks/t/spec.md', criteria: '- AC-1 works', plan: 'the plan', reports: [], locks: [], lockNames: {}, canWrite: true, baseSha: 'abc' }
  const cold = nodeBrief({ ...base, role: roleText('reviewer', ['review'], undefined, DIR) })
  assert.match(cold, /第二段才讀/)
  assert.match(cold, /\/tasks\/t\/spec\.md/)
  assert.doesNotMatch(cold, /secret-spec/)
  const plain = nodeBrief({ ...base, node: { ...node, role: undefined } })
  assert.match(plain, /secret-spec/)
})

// ------------------------------------------------------------------- sizes

const QUICK_SPEC = '## 要改什麼\n按鈕文案\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1：文案是「匯出」\n## 怎麼驗證\nnpm test\n'
const plan = (h, id) => h.state().researches.find((r) => r.id === id)
const write = (h, id, files) => {
  for (const [name, body] of Object.entries(files)) fs.writeFileSync(path.join(h.deps.researchDir(id), name), typeof body === 'string' ? body : JSON.stringify(body))
}
const guide = (h, id) => fs.readFileSync(path.join(h.deps.researchDir(id), 'guide.md'), 'utf8')
const order = (h, extra = {}) => h.engine.createResearch({ title: '改按鈕文案', background: '', projectPath: h.projectPath, agent: 'claude', ...extra })

/** A confirmed small change at its coding step. */
async function quickTask(h) {
  const r = await order(h)
  h.engine.reportRoute(r.id, 'quick', { kind: 'feature', reason: '一處文案' })
  write(h, r.id, { 'spec.md': QUICK_SPEC, 'scope.json': SMALL })
  assert.deepEqual(await h.engine.researchDone(r.id), { ok: true, problems: [] })
  const [task] = await h.engine.confirmResearch(r.id, plan(h, r.id).proposals, { start: true })
  await h.settle()
  return task.id
}

test('an order is sized with a reason, and what is asked of it follows the size (factory-roles AC-2)', async (t) => {
  const h = await harness(t)
  const r = await order(h)
  assert.match(lastStart(h), /小改動（quick）/)
  assert.doesNotMatch(lastStart(h), /tasks\.json 的格式/)
  assert.throws(() => h.engine.reportRoute(r.id, 'quick'), /--kind/)
  assert.throws(() => h.engine.reportRoute(r.id, 'quick', { kind: 'investigation' }), /調查不分規模/)
  h.engine.reportRoute(r.id, 'quick', { kind: 'bug', reason: '一行' })
  assert.match(guide(h, r.id), /短規格怎麼寫[\s\S]*找根因的方法[\s\S]*要改什麼/)
  assert.doesNotMatch(guide(h, r.id), /tasks\.json 的格式/)
  h.engine.reportRoute(r.id, 'standard', { reason: '其實不只一處' })
  assert.match(guide(h, r.id), /tasks\.json 的格式/)
  assert.deepEqual(plan(h, r.id).routeHistory.map((x) => [x.route, x.by, x.reason]), [['quick', 'agent', '一行'], ['standard', 'agent', '其實不只一處']])
})

test('the agent cannot change a size the person chose, the person can (factory-roles AC-2)', async (t) => {
  const h = await harness(t)
  const r = await order(h, { route: 'quick', kind: 'feature' })
  assert.match(lastStart(h), /規模：小改動（使用者指定，不能改）/)
  assert.match(guide(h, r.id), /短規格/)
  assert.throws(() => h.engine.reportRoute(r.id, 'standard', { kind: 'feature' }), /使用者指定了「小改動」/)
  await h.engine.setResearchRoute(r.id, 'standard')
  assert.equal(plan(h, r.id).route, 'standard')
  assert.match(h.log.delivered.at(-1).text, /改成「一般」規模[\s\S]*guide\.md/)
  assert.match(guide(h, r.id), /tasks\.json 的格式/)
})

test('a small change owes a short spec and becomes one task in its own flow (factory-roles AC-3)', async (t) => {
  const h = await harness(t)
  const r = await order(h)
  h.engine.reportRoute(r.id, 'quick', { kind: 'feature' })
  assert.deepEqual((await h.engine.researchDone(r.id)).problems, ['缺少 spec.md', '缺少 scope.json（這次改動的範圍）'])
  const many = Array.from({ length: 6 }, (_, i) => `- AC-${i + 1}：x`).join('\n')
  write(h, r.id, { 'spec.md': `## 要改什麼\nx\n## 驗收條件\n${many}\n`, 'scope.json': SMALL })
  const { problems } = await h.engine.researchDone(r.id)
  assert.equal(problems.length, 3)
  assert.match(problems.join(), /最多 5 條.*不能改變的行為.*怎麼驗證/)
  write(h, r.id, { 'spec.md': QUICK_SPEC })
  assert.equal((await h.engine.researchDone(r.id)).ok, true)
  assert.deepEqual(plan(h, r.id).proposals, [{ key: 'a', title: '改按鈕文案', after: [], loop: 'builtin:quick' }])
})

test('a scope that is not small cannot pass as a small change; who chose the size decides what the agent does (factory-roles AC-3)', async (t) => {
  const h = await harness(t)
  const wide = { ...SMALL, files: ['src/a.ts', 'src/b.ts'] }
  const own = await order(h)
  h.engine.reportRoute(own.id, 'quick', { kind: 'feature' })
  write(h, own.id, { 'spec.md': QUICK_SPEC, 'scope.json': wide })
  assert.match((await h.engine.researchDone(own.id)).problems.join(), /改報 VF canvas research route standard/)
  const chosen = await order(h, { route: 'quick', kind: 'feature' })
  write(h, chosen.id, { 'spec.md': QUICK_SPEC, 'scope.json': wide })
  assert.match((await h.engine.researchDone(chosen.id)).problems.join(), /使用者指定的，不要自己改/)
})

test('a small change that grew stops before its PR and moves to a full flow with its commits (factory-roles AC-4)', async (t) => {
  const h = await harness(t)
  const id = await quickTask(h)
  assert.equal(h.task(id).placement.templateId, 'builtin:quick')
  const { worktreePath } = h.task(id)
  await commitIn(worktreePath, 'src/a.ts', 'a')
  await commitIn(worktreePath, 'src/b.ts', 'b')
  h.engine.report(h.currentKey(id), {})
  await h.turnEnds(h.currentKey(id))
  h.engine.report(h.currentKey(id), { verdict: 'pass', report: '## 結論\n可以\nAC-1: pass｜看過\n' + h.task(id).placement.nodes[1].deliverable.sections.map((s) => `## ${s}\n無\n`).join('') })
  await h.turnEnds(h.currentKey(id))
  assert.equal(h.task(id).waiting.kind, 'scope_exceeded')
  assert.match(h.task(id).waiting.reason, /小改動/)
  assert.ok(taskAsk(h.task(id)).offers.some((o) => o.id === 'upgrade'))

  await h.engine.decide(id, 'upgrade')
  await h.settle()
  const { n } = h.task(id).adjustment
  const key = `canvas_a_${id}_${n}`
  const dir = path.join(h.deps.taskDir(id), 'adjust', String(n))
  fs.writeFileSync(path.join(dir, 'spec.md'), FEATURE_SPEC)
  fs.writeFileSync(path.join(dir, 'plan.md'), '# plan')
  fs.writeFileSync(path.join(dir, 'scope.json'), JSON.stringify({ ...SMALL, files: ['src/a.ts', 'src/b.ts'] }))
  fs.writeFileSync(path.join(dir, 'adjust.json'), JSON.stringify({ changes: ['範圍變大'] }))
  assert.deepEqual(h.engine.adjustDone(key, { effect: 'flow', kind: 'feature' }), { ok: true, problems: [] })
  await h.turnEnds(key)
  await h.engine.decide(id, 'adjust_apply')
  await h.settle()
  const now = h.task(id)
  assert.equal(now.placement.templateId, 'builtin:feature')
  assert.equal(now.placement.nodes[now.placement.index].kind, 'implement')
  assert.equal(now.quick, undefined)
  assert.equal(now.worktreePath, worktreePath)
  assert.ok(fs.existsSync(path.join(worktreePath, 'src/b.ts')))
})

test('changing a small change on the way keeps it small, or says how to grow it', () => {
  const plan = { plan: { changes: ['x'], keeps: [], tests: false, affects: [] } }
  const files = (scope) => ({ spec: `${QUICK_SPEC}- AC-2：y`, plan: null, tasks: null, conclusion: null, scope: JSON.stringify(scope) })
  const before = { spec: QUICK_SPEC, plan: null }
  assert.deepEqual(adjustProblems('spec', 'feature', before, files(SMALL), plan, true), [])
  assert.match(adjustProblems('spec', 'feature', before, files({ ...SMALL, deps: true }), plan, true).join(), /--effect flow --kind feature/)
})

// ----------------------------------------------------- one role after another

const keyOf = (h, id) => researchSessionKey(plan(h, id))
const specOf = (h) => JSON.parse(lastStart(h).slice('agent '.length))
const doc = (names, extra = '') => names.map((n) => `## ${n}\n內容 ${extra}\n`).join('')
const PARTS = {
  analyst: { 'brief.md': doc(BRIEF_SECTIONS) },
  pm: { 'spec.md': FEATURE_SPEC },
  ux: { 'ux.md': doc(UX_SECTIONS, 'AC-1') },
  architect: { 'architecture.md': doc(ARCHITECTURE_SECTIONS) },
  po: { 'plan.md': '# plan', 'tasks.json': { tasks: [{ key: 'a', title: '匯出', criteria: ['AC-1'] }] }, 'scope.json': SMALL },
}
/** The current role writes its part, reports and ends its turn. */
async function play(h, id, role = stageOf(plan(h, id))) {
  write(h, id, PARTS[role])
  const key = keyOf(h, id)
  const r = await h.engine.researchDone(id)
  assert.deepEqual(r.problems, [], role)
  await h.turnEnds(key)
}
async function large(h, withRoles = ['ux', 'architect'], extra = {}) {
  const r = await order(h, extra)
  h.engine.reportRoute(r.id, 'large', { kind: 'feature', with: withRoles, reason: '兩個能力' })
  await h.turnEnds(keyOf(h, r.id))
  return r.id
}

test('a large order goes from role to role, each in a new session told only the order and what came before (factory-roles AC-5)', async (t) => {
  const h = await harness(t)
  const r = await order(h, { background: '要能匯出月報' })
  const first = keyOf(h, r.id)
  h.engine.reportRoute(r.id, 'large', { kind: 'feature', with: ['ux', 'architect'], reason: '兩個能力' })
  assert.equal(h.log.starts.length, 1, 'the turn is not cut off')
  await h.turnEnds(first)
  const seen = []
  const sessions = new Set([first])
  for (const role of ['pm', 'ux', 'architect', 'po']) {
    const spec = specOf(h)
    assert.equal(stageOf(plan(h, r.id)), role)
    assert.equal(spec.resume, false)
    assert.match(spec.prompt, /要能匯出月報/)
    assert.ok(!sessions.has(spec.key))
    sessions.add(spec.key)
    for (const file of ['spec.md', 'ux.md', 'architecture.md']) assert.equal(spec.prompt.includes(`- ${file}`), seen.includes(file), `${role} ${file}`)
    assert.match(guide(h, r.id), new RegExp(`你的角色：${ROLE_LABELS[role]}`))
    await play(h, r.id)
    seen.push(...Object.keys(PARTS[role]))
  }
  assert.equal(plan(h, r.id).status, 'awaiting_confirm')
  assert.equal(h.log.killed.length, 4)
  assert.deepEqual([...h.alive], [keyOf(h, r.id)])
})

test('an order without screens skips the UX designer and says why; a role switched off never comes (factory-roles AC-6)', async (t) => {
  const h = await harness(t)
  h.engine.setRoles({ architect: { off: true } })
  const id = await large(h, ['architect'], { })
  assert.deepEqual(plan(h, id).roles, ['pm', 'po'])
  assert.match(guide(h, id), /沒有 UX 設計師[\s\S]*沒有架構師/)
  await play(h, id)
  await play(h, id)
  assert.match(planAsk(plan(h, id)).summary, /略過UX 設計師、架構師：兩個能力/)
  assert.deepEqual(stepsOf({ kind: 'plan', id, plan: plan(h, id) }, []).map((s) => s.label), ['接單判斷', '產品經理', '產品負責人'])
})

test('a plan sent back is redone from that role on, and the third time the person decides (factory-roles AC-7)', async (t) => {
  const h = await harness(t)
  const id = await large(h, ['architect'])
  await play(h, id)
  await play(h, id)
  for (let round = 1; round <= 2; round += 1) {
    assert.equal(stageOf(plan(h, id)), 'po')
    assert.throws(() => h.engine.reportBack(id, 'ux', '缺畫面'), /只能退回給 pm、architect/)
    h.engine.reportBack(id, 'pm', '沒有寫失敗情境')
    await h.turnEnds(keyOf(h, id))
    assert.equal(stageOf(plan(h, id)), 'pm')
    assert.match(specOf(h).prompt, /產品負責人退回：沒有寫失敗情境[\s\S]*已經寫過一版/)
    await play(h, id)
    assert.equal(stageOf(plan(h, id)), 'architect')
    await play(h, id)
  }
  const starts = h.log.starts.length
  h.engine.reportBack(id, 'pm', '還是沒有')
  await h.turnEnds(keyOf(h, id))
  assert.equal(h.log.starts.length, starts)
  assert.equal(plan(h, id).waiting.kind, 'sent_back')
  assert.deepEqual(planStop(plan(h, id)).offers.map((o) => o.id), ['send_back', 'reply'])
  await h.engine.decideResearch(id, 'send_back')
  assert.equal(stageOf(plan(h, id)), 'pm')
  assert.match(specOf(h).prompt, /還是沒有/)
})

test('a role cannot pass with a file of an earlier role changed (factory-roles AC-8)', async (t) => {
  const h = await harness(t)
  const id = await large(h, [])
  await play(h, id)
  write(h, id, { ...PARTS.po, 'spec.md': FEATURE_SPEC.replace('AC-1 csv', 'AC-1 xlsx') })
  const { ok, problems } = await h.engine.researchDone(id)
  assert.equal(ok, false)
  assert.match(problems.join(), /spec\.md 由產品經理負責.*given\/spec\.md.*research back pm/)
  fs.copyFileSync(path.join(h.deps.researchDir(id), 'given', 'spec.md'), path.join(h.deps.researchDir(id), 'spec.md'))
  assert.equal((await h.engine.researchDone(id)).ok, true)
})

test('a large plan waits for the person whatever the gate, and what they want changed goes to the role they pick (factory-roles AC-9)', async (t) => {
  const h = await harness(t)
  h.engine.setGate('builtin:feature', 'auto')
  const id = await large(h, ['ux'])
  for (let i = 0; i < 3; i += 1) await play(h, id)
  assert.equal(plan(h, id).status, 'awaiting_confirm')
  assert.equal(plan(h, id).autoPass, undefined)
  assert.equal(h.state().tasks.length, 0)
  await assert.rejects(h.engine.continueResearch(id, '換個說法', 'architect'), /指定由誰處理/)
  await h.engine.continueResearch(id, '按鈕放上面', 'ux')
  assert.equal(stageOf(plan(h, id)), 'ux')
  assert.match(specOf(h).prompt, /按鈕放上面/)
  await play(h, id)
  assert.equal(stageOf(plan(h, id)), 'po')
  await play(h, id)
  await h.engine.continueResearch(id, '也要 xlsx')
  assert.equal(stageOf(plan(h, id)), 'pm', 'a question about what it does is the product manager\'s')
})

test('what the designer and the architect decided goes with every task (factory-roles AC-11)', async (t) => {
  const h = await harness(t)
  const id = await large(h)
  for (let i = 0; i < 4; i += 1) await play(h, id)
  const [task] = await h.engine.confirmResearch(id, plan(h, id).proposals)
  const text = fs.readFileSync(path.join(h.deps.taskDir(task.id), 'plan.md'), 'utf8')
  assert.match(text, /# plan[\s\S]*畫面與流程[\s\S]*共用決策/)
})

test('an unclear order stops at the analyst\'s conclusion; planning goes on in its direction, or it is closed (factory-roles AC-13)', async (t) => {
  const h = await harness(t)
  const r = await order(h)
  h.engine.reportRoute(r.id, 'clarify', { reason: '不知道給誰用' })
  await h.turnEnds(keyOf(h, r.id))
  assert.equal(stageOf(plan(h, r.id)), 'analyst')
  await play(h, r.id)
  assert.equal(plan(h, r.id).waiting.kind, 'brief')
  assert.deepEqual(planStop(plan(h, r.id)).offers.map((o) => o.label), ['照這個方向規劃', '回覆…', '不做，結案'])
  await h.engine.decideResearch(r.id, 'plan_it')
  assert.equal(stageOf(plan(h, r.id)), 'intake')
  assert.match(specOf(h).prompt, /brief\.md/)
  assert.doesNotMatch(specOf(h).prompt, /先釐清（clarify）/)
  assert.throws(() => h.engine.reportRoute(r.id, 'clarify'), /已經釐清過/)
  h.engine.reportRoute(r.id, 'standard', { kind: 'feature' })
  assert.match(guide(h, r.id), /tasks\.json 的格式/)

  const other = await order(h, { route: 'clarify' })
  assert.equal(stageOf(plan(h, other.id)), 'analyst', 'the person asked for it, so nobody judges first')
  await play(h, other.id)
  await h.engine.decideResearch(other.id, 'close')
  assert.equal(plan(h, other.id).status, 'concluded')
  // 轉成任務 later on.
  await h.engine.setResearchKind(other.id, 'feature')
  assert.equal(stageOf(plan(h, other.id)), 'intake')
  assert.equal(plan(h, other.id).status, 'researching')
})

test('a role\'s session comes back as the same role after a restart, and one that had handed over does not (factory-roles AC-15)', async (t) => {
  const h = await harness(t)
  const id = await large(h, [])
  const key = keyOf(h, id)
  h.alive.clear()
  await h.engine.resume()
  assert.deepEqual([specOf(h).key, specOf(h).resume], [key, true])
  write(h, id, PARTS.pm)
  await h.engine.researchDone(id)
  h.alive.clear()
  await h.engine.resume()
  assert.equal(stageOf(plan(h, id)), 'po')
})

test('news from a session that has handed over changes nothing', async (t) => {
  const h = await harness(t)
  const r = await order(h)
  const old = keyOf(h, r.id)
  h.engine.reportRoute(r.id, 'large', { kind: 'feature' })
  await h.turnEnds(old)
  const before = JSON.stringify(plan(h, r.id))
  h.engine.onActivity(old, { state: 'waiting', waitingFor: 'quota', at: 1e9 })
  await h.engine.sessionEnded(old)
  assert.equal(JSON.stringify(plan(h, r.id)), before)
  assert.equal(h.engine.knowsKey(old), false)
})

test('each planning role uses its own CLI and model, and what it took is kept (factory-roles AC-16, AC-17)', async (t) => {
  const h = await harness(t)
  h.engine.setRoles({ pm: { agent: 'claude', model: 'opus' }, po: { agent: 'codex' } })
  const r = await order(h, { model: 'haiku' })
  h.usage.set(keyOf(h, r.id), { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 })
  h.engine.reportRoute(r.id, 'large', { kind: 'feature', with: ['ux'] })
  await h.turnEnds(keyOf(h, r.id))
  assert.deepEqual([specOf(h).agent, specOf(h).model], ['claude', 'opus'])
  h.usage.set(keyOf(h, r.id), { input: 10, output: 20, cacheRead: 0, cacheWrite: 0 })
  await play(h, r.id)
  assert.deepEqual([specOf(h).agent, specOf(h).model], ['claude', 'haiku'], 'one without a setting takes what the order was given')
  await play(h, r.id)
  assert.equal(specOf(h).agent, 'codex')
  assert.equal(planUsages(plan(h, r.id)).reduce((n, u) => n + u.input, 0), 11)
  const pm = stageCost(plan(h, r.id), 'pm', h.deps.now())
  assert.ok(pm.ms > 0)
  assert.equal(pm.usage.output, 20)
})

test('the person can make a running plan large, or take one back from its roles', async (t) => {
  const h = await harness(t)
  const r = await order(h)
  h.engine.reportKind(r.id, 'feature')
  await h.engine.setResearchRoute(r.id, 'large')
  assert.match(h.log.delivered.at(-1).text, /research route large --kind[\s\S]*architect/)
  assert.match((await h.engine.researchDone(r.id)).problems.join(), /需要哪些角色/)
  h.engine.reportRoute(r.id, 'large', { kind: 'feature', with: [] })
  await h.turnEnds(keyOf(h, r.id))
  assert.equal(stageOf(plan(h, r.id)), 'pm')
  assert.throws(() => h.engine.reportRoute(r.id, 'large', { kind: 'feature' }), /規模已經決定/)
  await h.engine.setResearchRoute(r.id, 'standard')
  assert.equal(stageOf(plan(h, r.id)), 'intake')
  assert.equal(plan(h, r.id).roles, undefined)
  assert.match(specOf(h).prompt, /規模：一般（使用者指定/)
})

// -------------------------------------------------------------------- batches

const ORDER_SPEC = `${FEATURE_SPEC}- AC-2 xlsx\n- AC-3 pdf\n`
const BATCHES = [
  { key: 'one', title: 'csv', goal: '能匯出 csv', criteria: ['AC-1'] },
  { key: 'two', title: 'xlsx', after: ['one'], criteria: ['AC-2'] },
  { key: 'three', title: 'pdf', after: ['two'], criteria: ['AC-3'] },
]
/** A large order in batches, confirmed. */
async function batchedOrder(h, batches = BATCHES) {
  const id = await large(h, ['architect'])
  write(h, id, { 'spec.md': ORDER_SPEC })
  await h.engine.researchDone(id)
  await h.turnEnds(keyOf(h, id))
  await play(h, id)
  write(h, id, { ...PARTS.po, 'batches.json': { batches } })
  assert.deepEqual((await h.engine.researchDone(id)).problems, [])
  await h.turnEnds(keyOf(h, id))
  const tasks = await h.engine.confirmResearch(id, plan(h, id).proposals)
  return { id, tasks }
}
const views = (h, id) => batchViews(plan(h, id), h.state())
/** The task ends as if its PR had been merged. */
async function merged(h, id) {
  const state = h.state()
  h.setState({ ...state, tasks: state.tasks.map((t) => (t.id === id ? { ...t, status: 'done', pr: { number: 7, url: 'https://github.com/o/r/pull/7' } } : t)) })
  h.engine.pump()
  await h.settle()
}

test('batches hold every criterion once, in an order that can start, a handful of stories at a time', () => {
  const files = (batches, tasks = [{ key: 'a', title: 'x', criteria: ['AC-1'] }]) => ({ spec: ORDER_SPEC, plan: '# plan', conclusion: null, scope: JSON.stringify(SMALL), brief: null, ux: null, architecture: null, tasks: JSON.stringify({ tasks }), batches: batches && JSON.stringify({ batches }) })
  const lacks = (...a) => stageProblems('po', 'feature', files(...a)).join()
  assert.equal(lacks(BATCHES), '')
  assert.match(lacks(null), /沒有任務負責：AC-2、AC-3/, 'without batches the tasks do it all')
  assert.match(lacks(BATCHES.slice(0, 2)), /沒有批次負責：AC-3/)
  assert.match(lacks([...BATCHES, { key: 'four', title: 'x', criteria: ['AC-3'] }]), /AC-3 屬於不只一批/)
  assert.match(lacks([{ ...BATCHES[0], after: ['two'] }, ...BATCHES.slice(1)]), /第一批不能等別批/)
  assert.match(lacks([BATCHES[0], { ...BATCHES[1], after: ['three'] }, BATCHES[2]]), /互相等待/)
  assert.match(lacks([BATCHES[0], { ...BATCHES[1], after: ['nope'] }, BATCHES[2]]), /不存在：nope/)
  assert.match(lacks([BATCHES[0], BATCHES[0]]), /key 重複/)
  assert.match(lacks(BATCHES, Array.from({ length: 7 }, (_, i) => ({ key: `k${i}`, title: `${i}`, criteria: ['AC-1'] }))), /最多 6 個 story/)
})

test('the first batch becomes tasks, the rest say what they wait for, and the next is split once it is done (factory-roles AC-10, AC-11)', async (t) => {
  const h = await harness(t)
  const { id, tasks } = await batchedOrder(h)
  assert.deepEqual(tasks.map((x) => [x.title, x.criteria]), [['匯出', ['AC-1']]])
  assert.deepEqual(views(h, id).map((v) => [v.state, v.waitsFor.map((b) => b.title)]), [['running', []], ['waiting', ['csv']], ['waiting', ['xlsx']]])
  const item = findItem(h.state(), id)
  assert.ok(factoryLists(h.state()).running.some((x) => x.id === id))
  assert.equal(statusLine(item, h.state().tasks, 0, h.state().researches), '第 1／3 批進行中')
  // The phone lists it the same way.
  const phone = buildState({ board: { backlog: [], in_progress: [], done: [] }, canvas: h.state(), progress: () => null, alive: new Set(), projects: [], home: '', tasteOf: () => null, now: 0 })
  assert.ok(phone.lists.factory.running.includes(`plan:${id}`))
  assert.deepEqual([phone.items[`plan:${id}`].state, phone.items[`plan:${id}`].line], ['working', '第 1／3 批進行中'])

  fs.mkdirSync(path.join(h.deps.taskDir(tasks[0].id), 'runs'), { recursive: true })
  await merged(h, tasks[0].id)
  const child = h.state().researches.find((r) => r.parentId === id)
  assert.equal(child.title, '改按鈕文案：xlsx')
  assert.equal(plan(h, id).batches[1].researchId, child.id)
  assert.match(lastStart(h), /一批：xlsx[\s\S]*AC-2[\s\S]*order-spec\.md[\s\S]*architecture\.md[\s\S]*previous\.md/)
  assert.match(guide(h, child.id), /你的角色：產品負責人[\s\S]*只規劃這一批[\s\S]*tasks\.json 的格式/)
  assert.match(fs.readFileSync(path.join(h.deps.researchDir(child.id), 'previous.md'), 'utf8'), /第 1 批：csv[\s\S]*pull\/7/)
  assert.throws(() => h.engine.reportRoute(child.id, 'large', { kind: 'feature' }), /一批/)
  await assert.rejects(h.engine.setResearchKind(child.id, 'bug'), /跟著訂單/)

  // Split and confirmed like any plan, it is what the third waits for.
  write(h, child.id, { ...PARTS.po, 'spec.md': FEATURE_SPEC.replace('AC-1 csv', 'AC-2 xlsx') + '\n## 共用決策的變更\n改用 utf-16\n', 'tasks.json': { tasks: [{ key: 'a', title: 'xlsx', criteria: ['AC-2'] }] } })
  assert.deepEqual((await h.engine.researchDone(child.id)).problems, [])
  const [second] = await h.engine.confirmResearch(child.id, plan(h, child.id).proposals)
  assert.match(fs.readFileSync(path.join(h.deps.taskDir(second.id), 'plan.md'), 'utf8'), /共用決策（architecture\.md）/)
  assert.equal(orderOf(second.researchId, h.state().researches).id, id)
  await merged(h, second.id)
  const third = plan(h, plan(h, id).batches[2].researchId)
  assert.match(fs.readFileSync(path.join(h.deps.researchDir(third.id), 'previous.md'), 'utf8'), /改用 utf-16/)
})

test('batches that do not wait for each other are split at the same time', async (t) => {
  const h = await harness(t)
  const { id } = await batchedOrder(h, [BATCHES[0], { ...BATCHES[1], after: [] }, BATCHES[2]])
  h.engine.pump()
  h.engine.pump()
  await h.settle()
  assert.deepEqual(views(h, id).map((v) => v.state), ['running', 'planning', 'waiting'])
  assert.equal(h.state().researches.filter((r) => r.parentId === id).length, 1, 'asked twice, planned once')
})

test('what waits for a cancelled batch stays put until the person starts it (factory-roles AC-12)', async (t) => {
  const h = await harness(t)
  const { id, tasks } = await batchedOrder(h)
  await h.engine.setBatch(id, 'two', 'cancel')
  await merged(h, tasks[0].id)
  assert.deepEqual(views(h, id).map((v) => v.state), ['done', 'cancelled', 'waiting'])
  assert.equal(statusLine(findItem(h.state(), id), h.state().tasks, 0, h.state().researches), '第 3／3 批在等「xlsx」')
  await assert.rejects(h.engine.setBatch(id, 'one', 'start'), /已經開始/)
  await assert.rejects(h.engine.setBatch(id, 'one', 'cancel'), /已經開始/)
  await h.engine.setBatch(id, 'three', 'start')
  assert.deepEqual(views(h, id).map((v) => v.state), ['done', 'cancelled', 'planning'])
  await h.engine.setBatch(id, 'two', 'start')
  assert.deepEqual(views(h, id).map((v) => v.state), ['done', 'planning', 'planning'])
})

test('a batch\'s plan that was deleted is not made again by itself, and the order ends once nothing is left', async (t) => {
  const h = await harness(t)
  const { id, tasks } = await batchedOrder(h, BATCHES.map((b, i) => (i === 2 ? { ...b, after: ['one'] } : b)))
  await merged(h, tasks[0].id)
  for (const b of plan(h, id).batches.slice(1)) await h.engine.deleteResearch(b.researchId)
  h.engine.pump()
  await h.settle()
  assert.deepEqual(views(h, id).map((v) => v.state), ['done', 'lost', 'lost'])
  assert.ok(!factoryLists(h.state()).running.some((x) => x.id === id))
})

test('splitting a batch takes its turn with what is done to the order, however slow the machine', async (t) => {
  const h = await harness(t)
  const { id, tasks } = await batchedOrder(h)
  const { git } = h.deps
  h.deps.git = async (...args) => { await new Promise((resolve) => setTimeout(resolve, 150)); return git(...args) }
  await merged(h, tasks[0].id)
  assert.equal(views(h, id)[1].state, 'planning', 'work on it is waited for')

  // An order deleted meanwhile: its batch was still told what it is part of.
  const other = await batchedOrder(h)
  const { tasks: all } = h.state()
  h.setState({ ...h.state(), tasks: all.map((x) => (x.id === other.tasks[0].id ? { ...x, status: 'done' } : x)) })
  h.engine.pump()
  await h.engine.deleteResearch(other.id)
  await h.settle()
  assert.match(lastStart(h), /大型訂單「改按鈕文案」的一批：xlsx/)
})
