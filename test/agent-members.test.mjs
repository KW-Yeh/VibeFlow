import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import {
  EXPERIENCE_MAX,
  VERSIONS_KEPT,
  commitVersion,
  contentProblem,
  memberDir,
  pruneVersions,
  readExperience,
  readInstructions,
  readProfile,
  readVersion,
  removeMemberFiles,
  restoreVersions,
  skillFilesProblem,
  skillHasScripts,
  writeInstructions,
} from '../packages/core/src/agent-members.ts'

const skill = (name, body = 'do it') => ({ 'SKILL.md': `---\nname: ${name}\ndescription: ${name} skill\n---\n${body}\n` })

function storeDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-members-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }))
  return dir
}

test('a new member reads as empty, with no versions', (t) => {
  const dir = storeDir(t)
  assert.deepEqual(readProfile(dir, 'agent_a'), { instructions: '', experience: '', version: 0, skills: [], versions: [], guards: [], proposals: [], codexEnforced: false })
})

test('member ids cannot reach outside the agents folder', () => {
  assert.throws(() => memberDir('/s', '../etc'), /invalid member id/)
  assert.throws(() => memberDir('/s', 'agent_a/../../x'), /invalid member id/)
})

test('every commit is a version; skills are replaced as a set and their last author is kept', (t) => {
  const dir = storeDir(t)
  writeInstructions(dir, 'agent_a', '只做前端')
  commitVersion(dir, 'agent_a', {
    experience: '用 makeRepo', skills: { 'repo-tests': skill('repo-tests') },
    source: { kind: 'retro', taskId: 't1', title: 'T1' }, summary: '學到測試寫法', at: 10,
  })
  const v2 = commitVersion(dir, 'agent_a', {
    experience: '用 makeRepo，清掉暫存', skills: { 'repo-tests': skill('repo-tests'), notes: skill('notes') },
    source: { kind: 'user' }, summary: '使用者編輯', at: 20,
  })
  assert.equal(v2.n, 2)
  assert.deepEqual(v2.changedSkills, ['notes'])
  const profile = readProfile(dir, 'agent_a')
  assert.equal(profile.instructions, '只做前端')
  assert.equal(profile.experience, '用 makeRepo，清掉暫存')
  assert.equal(profile.version, 2)
  assert.deepEqual(profile.skills.map((s) => [s.name, s.by]), [['notes', 'user'], ['repo-tests', 'retro']])
  assert.deepEqual(profile.versions.map((v) => [v.n, v.source.kind, v.summary]), [[1, 'retro', '學到測試寫法'], [2, 'user', '使用者編輯']])
  assert.equal(profile.versions[0].experience, undefined, 'the list carries no full text')

  const v3 = commitVersion(dir, 'agent_a', { experience: readVersion(dir, 'agent_a', 1).experience, skills: readVersion(dir, 'agent_a', 1).skills, source: { kind: 'rollback', from: 1 }, summary: '回到 v1' })
  assert.deepEqual(v3.changedSkills, ['notes'])
  assert.equal(readExperience(dir, 'agent_a'), '用 makeRepo')
  assert.equal(fs.existsSync(path.join(memberDir(dir, 'agent_a'), 'skills', 'notes')), false)
})

test('content that breaks the limits is refused and nothing is written', (t) => {
  const dir = storeDir(t)
  assert.match(contentProblem('x'.repeat(EXPERIENCE_MAX + 1), {}), /經驗超過/)
  assert.equal(contentProblem('經'.repeat(EXPERIENCE_MAX), {}), null, 'counted in characters, not bytes')
  assert.match(contentProblem('', { 'Bad Name': skill('x') }), /skill 名稱/)
  assert.match(contentProblem('', { ok: { 'README.md': 'x' } }), /SKILL\.md/)
  assert.throws(() => commitVersion(dir, 'agent_a', { experience: 'x'.repeat(EXPERIENCE_MAX + 1), skills: {}, source: { kind: 'user' }, summary: '' }))
  assert.equal(readProfile(dir, 'agent_a').version, 0)
})

test('skill files stay inside the skill and need a frontmatter with name and description', () => {
  assert.equal(skillFilesProblem(skill('a')), null)
  assert.match(skillFilesProblem({ ...skill('a'), '../x.sh': 'rm -rf' }), /路徑/)
  assert.match(skillFilesProblem({ ...skill('a'), 'a/./b.md': '' }), /路徑/)
  assert.match(skillFilesProblem({ 'SKILL.md': 'no frontmatter' }), /frontmatter/)
  assert.match(skillFilesProblem({ 'SKILL.md': '---\nname: a\n---\n' }), /frontmatter/)
  assert.equal(skillHasScripts(skill('a')), false)
  assert.equal(skillHasScripts({ ...skill('a'), 'scripts/run.sh': 'echo' }), true)
})

test('removing a member drops its folder', (t) => {
  const dir = storeDir(t)
  writeInstructions(dir, 'agent_a', 'x')
  removeMemberFiles(dir, 'agent_a')
  assert.equal(readInstructions(dir, 'agent_a'), '')
  assert.equal(fs.existsSync(memberDir(dir, 'agent_a')), false)
})

test('D30: a member keeps only its newest versions and never reuses a number', (t) => {
  const dir = storeDir(t)
  for (let i = 1; i <= VERSIONS_KEPT + 2; i++) commitVersion(dir, 'agent_a', { experience: `- ${i}`, skills: {}, source: { kind: 'user' }, summary: `v${i}` })
  const profile = readProfile(dir, 'agent_a')
  assert.deepEqual(profile.versions.map((v) => v.n), [3, 4, 5, 6, 7])
  assert.equal(profile.version, VERSIONS_KEPT + 2)
  assert.equal(readVersion(dir, 'agent_a', 2), null)
  assert.equal(commitVersion(dir, 'agent_a', { experience: '- 8', skills: {}, source: { kind: 'user' }, summary: 'v8' }).n, 8)
})

test('D30: versions written before the limit are cut down to the newest ones', (t) => {
  const dir = storeDir(t)
  restoreVersions(dir, 'agent_a', Array.from({ length: 9 }, (_, i) => ({ n: i + 1, at: i, source: { kind: 'user' }, summary: '', experience: '', skills: {}, changedSkills: [] })))
  pruneVersions(dir, 'agent_a')
  assert.deepEqual(readProfile(dir, 'agent_a').versions.map((v) => v.n), [5, 6, 7, 8, 9])
})
