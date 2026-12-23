import test from 'node:test'
import assert from 'node:assert/strict'
import { isLockFile, isMigrationFile, scopeViolations, taskChanges } from '../packages/core/src/canvas-scope.ts'
import { runGit } from '../packages/core/src/git.ts'
import { git, makeRepo, writeFile } from './support/repo.mjs'

const scope = { files: ['src/a.ts'], contract: false, data: false, deps: false, reversible: true, questions: [] }

test('lock and migration files are told apart from the rest', () => {
  assert.ok(isLockFile('packages/x/package-lock.json'))
  assert.ok(isLockFile('Cargo.lock'))
  assert.equal(isLockFile('src/lock.ts'), false)
  assert.ok(isMigrationFile('db/migrations/001.sql'))
  assert.equal(isMigrationFile('src/migration-notes.md'), false)
})

test('only what the plan did not allow for is a violation (factory-autopilot AC-6)', () => {
  const auto = { scope, approval: { by: 'auto', size: 'small', at: 1 } }
  assert.deepEqual(scopeViolations(auto, ['src/a.ts', 'test/a.test.ts']).reasons, [])
  assert.deepEqual(scopeViolations(auto, ['src/a.ts', 'src/b.ts']).files, ['src/a.ts', 'src/b.ts'])
  assert.deepEqual(scopeViolations({ ...auto, scopeAccepted: ['src/a.ts', 'src/b.ts'] }, ['src/a.ts', 'src/b.ts']).reasons, [])
  assert.equal(scopeViolations({ ...auto, scopeAccepted: ['src/a.ts', 'src/b.ts'] }, ['src/a.ts', 'src/b.ts', 'src/c.ts']).reasons.length, 1)

  const byPerson = { scope, approval: { by: 'user', size: 'small', at: 1 } }
  assert.deepEqual(scopeViolations(byPerson, ['src/a.ts', 'src/b.ts']).reasons, [])
  assert.deepEqual(scopeViolations(byPerson, ['package-lock.json', 'db/migrations/1.sql']).files, ['db/migrations/1.sql', 'package-lock.json'])
  assert.deepEqual(scopeViolations({ ...byPerson, scope: { ...scope, deps: true, data: true } }, ['package-lock.json', 'db/migrations/1.sql']).reasons, [])
  assert.deepEqual(scopeViolations({ approval: byPerson.approval }, ['package-lock.json']).reasons, [], 'tasks from before scopes are not checked')
})

test('a base merged in along the way is not the task\'s own change', async (t) => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const commit = async (file, content) => {
    await writeFile(projectPath, file, content)
    await git(projectPath, 'add', '-A')
    await git(projectPath, 'commit', '-m', file)
  }
  const baseSha = await git(projectPath, 'rev-parse', 'HEAD')
  await git(projectPath, 'checkout', '-b', 'work')
  await commit('中文 檔.ts', 'x')
  await git(projectPath, 'checkout', 'main')
  await commit('package-lock.json', '{}')
  await git(projectPath, 'checkout', 'work')
  await git(projectPath, 'merge', 'main', '--no-edit')
  assert.deepEqual(await taskChanges(runGit, projectPath, baseSha, 'main'), ['中文 檔.ts'])
})
