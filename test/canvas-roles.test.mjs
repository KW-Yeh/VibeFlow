import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'

import { builtinNodes, defaultCanvasState, makeNode, parseNodes, refreshBuiltins } from '../packages/core/src/canvas.ts'
import { nodeBrief } from '../packages/core/src/canvas-brief.ts'
import { MAX_ROLE_EXTRA, parseRoles, ROLE_IDS, ROLE_METHODS, stepMethods, withRoleAgents } from '../packages/core/src/canvas-roles.ts'
import { createNodePlatform } from '../packages/core/src/platform.ts'
import { roleDocs, roleText } from '../packages/core/src/roles.ts'
import { harness, loop } from './support/canvas.mjs'

const DIR = path.resolve('packages/core/builtin-roles')
const files = () => fs.readdirSync(DIR, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.relative(DIR, path.join(f.parentPath, f.name)).split(path.sep).join('/'))
const lastStart = (h) => h.log.starts.at(-1).command

test('every role and method ships, stays short, and carries nothing of the tool it was adapted from (factory-roles AC-16)', () => {
  const texts = files().filter((f) => f.endsWith('.md') && f !== 'SOURCES.md')
  assert.deepEqual(texts.sort(), [...ROLE_IDS.map((id) => `${id}.md`), ...ROLE_IDS.flatMap((id) => ROLE_METHODS[id].map((m) => `methods/${m}.md`))].sort())
  for (const f of texts) {
    const text = fs.readFileSync(path.join(DIR, f), 'utf8')
    assert.ok(Buffer.byteLength(text) <= 6144, `${f} is over 6 KB`)
    assert.doesNotMatch(text, /\buv\b|_bmad|bmad|tickets\.py|\{\{|\{%/i, f)
  }
})

test('the licence and the source of each text ship with them (factory-roles AC-16)', () => {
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

test('a step carries the method of its kind of work; one without a role carries none (factory-roles AC-14)', () => {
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

test('the role settings are checked field by field (factory-roles AC-18)', () => {
  assert.deepEqual(parseRoles({ pm: { agent: 'codex', model: ' x ', extra: ' a ' }, ux: { off: true }, dev: {} }), { pm: { agent: 'codex', model: 'x', extra: 'a' }, ux: { off: true } })
  for (const bad of [null, [], { boss: {} }, { pm: { off: true } }, { pm: { agent: 'x' } }, { pm: { effort: 'x' } }, { pm: { extra: 'x'.repeat(MAX_ROLE_EXTRA + 1) } }]) assert.throws(() => parseRoles(bad))
})

test("a role's CLI goes to the steps that name none of their own (factory-roles AC-18)", () => {
  const nodes = [makeNode('implement', 'i'), { ...makeNode('implement', 'j'), model: 'mine' }, makeNode('review', 'r', 'codex'), makeNode('verify', 'v')]
  const set = withRoleAgents(nodes, { dev: { agent: 'claude', model: 'big', effort: 'high' }, reviewer: { extra: 'only words' } })
  assert.deepEqual(set.map((n) => [n.agent, n.model, n.effort]), [['claude', 'big', 'high'], ['claude', 'mine', undefined], ['codex', undefined, undefined], ['claude', undefined, undefined]])
})

test('a placed task runs with the role: its CLI from the start, its words as they are now (factory-roles AC-14, AC-18)', async (t) => {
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
