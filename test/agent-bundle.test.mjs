import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { seatNameProblem } from '../packages/core/src/agent-crew.ts'
import { commitVersion, memberDir, readProfile, writeInstructions } from '../packages/core/src/agent-members.ts'
import { writeGuards } from '../packages/core/src/agent-guards.ts'
import { exportMembers, freeName, importMembers, parseBundle, previewBundle } from '../packages/core/src/agent-bundle.ts'

const skill = (name, extra = {}) => ({ 'SKILL.md': `---\nname: ${name}\ndescription: d\n---\nbody\n`, ...extra })

function storeDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-bundle-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }))
  return dir
}

function memberWithHistory(dir) {
  const seat = { id: 'agent_src', name: '阿明', maxConcurrent: 2, librarySkills: ['pr', 'nowhere'], createdAt: 1 }
  writeInstructions(dir, seat.id, '只做前端')
  commitVersion(dir, seat.id, { experience: '- A', skills: {}, source: { kind: 'retro', taskId: 't', title: 'T' }, summary: 'A', at: 1 })
  commitVersion(dir, seat.id, { experience: '- A\n- B', skills: { tool: skill('tool', { 'run.sh': 'echo' }) }, source: { kind: 'user' }, summary: 'B', at: 2 })
  return seat
}

test('AC-10: a member exported here comes back the same elsewhere, with its history and an import version', (t) => {
  const from = storeDir(t)
  const to = storeDir(t)
  const seat = memberWithHistory(from)
  const bundle = parseBundle(exportMembers(from, [seat]))
  assert.equal(bundle.members.length, 1)

  const existing = [{ id: 'agent_here', name: '阿明', createdAt: 1 }]
  const [preview] = previewBundle(bundle, existing, ['pr'])
  assert.equal(preview.suggestedName, '阿明 (2)')
  assert.equal(preview.sameNameId, 'agent_here')
  assert.deepEqual(preview.skills, [{ name: 'tool', files: 2, hasScripts: true }])
  assert.deepEqual(preview.missingLibrarySkills, ['nowhere'])
  assert.equal(preview.instructions, '只做前端')

  const { seats, imported } = importMembers(to, existing, bundle, [{ index: 0, name: preview.suggestedName }], seatNameProblem, 99)
  assert.equal(seats.length, 2)
  const [member] = imported
  assert.equal(member.maxConcurrent, 2)
  assert.deepEqual(member.librarySkills, ['pr', 'nowhere'])
  const profile = readProfile(to, member.id)
  const original = readProfile(from, seat.id)
  assert.equal(profile.instructions, original.instructions)
  assert.equal(profile.experience, original.experience)
  assert.deepEqual(profile.skills.map((s) => s.files), original.skills.map((s) => s.files))
  assert.deepEqual(profile.versions.map((v) => [v.n, v.source.kind, v.summary]), [[1, 'retro', 'A'], [2, 'user', 'B'], [3, 'import', '從成員包匯入']])
})

test('importing can replace a member, and refuses a taken name or one member too many', (t) => {
  const from = storeDir(t)
  const to = storeDir(t)
  const bundle = parseBundle(exportMembers(from, [memberWithHistory(from)]))
  const here = [{ id: 'agent_here', name: '阿明', avatar: 'cat', createdAt: 1, retro: { state: 'failed', taskId: 'x' } }]
  writeInstructions(to, 'agent_here', 'old')
  const { seats } = importMembers(to, here, bundle, [{ index: 0, name: '阿明', replaceId: 'agent_here' }], seatNameProblem)
  assert.equal(seats.length, 1)
  assert.equal(seats[0].avatar, 'cat', 'its place on the page stays')
  assert.equal(seats[0].retro, undefined)
  assert.equal(readProfile(to, 'agent_here').instructions, '只做前端')
  assert.throws(() => importMembers(to, here, bundle, [{ index: 0, name: '阿明' }], seatNameProblem), { code: 'INVALID_NAME' })
  const full = Array.from({ length: 12 }, (_, i) => ({ id: `agent_${i}`, name: `m${i}`, createdAt: 1 }))
  assert.throws(() => importMembers(to, full, bundle, [{ index: 0, name: 'new' }], seatNameProblem), { code: 'SEATS_FULL' })
})

test('a broken, foreign or newer pack is refused as a whole', () => {
  const good = { kind: 'vibeflow-agents', schemaVersion: 1, exportedAt: 1, members: [{ name: 'a', instructions: '', experience: '', skills: {}, versions: [], librarySkills: [] }] }
  assert.equal(parseBundle(JSON.stringify(good)).members[0].name, 'a')
  assert.throws(() => parseBundle('nope'), /JSON/)
  assert.throws(() => parseBundle(JSON.stringify({ ...good, kind: 'other' })), /成員包/)
  assert.throws(() => parseBundle(JSON.stringify({ ...good, schemaVersion: 3 })), { code: 'BUNDLE_TOO_NEW' })
  assert.deepEqual(parseBundle(JSON.stringify(good)).members[0].guards, [], 'a version-1 pack has no guards')
  const badGuard = { ...good.members[0], guards: [{ type: 'command', match: 'ab', reason: 'r' }] }
  assert.throws(() => parseBundle(JSON.stringify({ ...good, schemaVersion: 2, members: [badGuard] })), /第 1 條守則/)
  assert.throws(() => parseBundle(JSON.stringify({ ...good, members: [] })), /沒有成員/)
  const escape = { ...good.members[0], skills: { s: skill('s', { '../../evil.sh': 'x' }) } }
  assert.throws(() => parseBundle(JSON.stringify({ ...good, members: [escape] })), /路徑/)
  const long = { ...good.members[0], experience: 'x'.repeat(4001) }
  assert.throws(() => parseBundle(JSON.stringify({ ...good, members: [long] })), /經驗超過/)
  const badVersion = { ...good.members[0], versions: [{ n: 1, experience: 'x'.repeat(4001), skills: {}, source: { kind: 'user' }, summary: '', changedSkills: [] }] }
  assert.throws(() => parseBundle(JSON.stringify({ ...good, members: [badVersion] })), /v1/)
})

test('free names count up past every taken one', () => {
  assert.equal(freeName('a', []), 'a')
  assert.equal(freeName('A', ['a', 'a (2)']), 'A (3)')
})

test('AC-26: guards travel with the member and get fresh ids', (t) => {
  const from = storeDir(t)
  const to = storeDir(t)
  const seat = memberWithHistory(from)
  writeGuards(memberDir(from, seat.id), [{ id: 'g1', type: 'command', match: 'pr-watch', reason: 'PR 由系統監聽', source: { kind: 'proposal', taskId: 't' }, at: 1 }])
  const bundle = parseBundle(exportMembers(from, [seat]))
  assert.equal(bundle.schemaVersion, 2)
  assert.deepEqual(previewBundle(bundle, [], []).map((p) => p.guards), [[{ type: 'command', match: 'pr-watch', reason: 'PR 由系統監聽' }]])
  const { imported } = importMembers(to, [], bundle, [{ index: 0, name: '阿明' }], seatNameProblem)
  const guards = readProfile(to, imported[0].id).guards
  assert.deepEqual(guards.map((g) => [g.type, g.match, g.reason, g.source.kind]), [['command', 'pr-watch', 'PR 由系統監聽', 'user']])
  assert.notEqual(guards[0].id, 'g1')
})
