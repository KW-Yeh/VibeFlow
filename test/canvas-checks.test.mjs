import test from 'node:test'
import assert from 'node:assert/strict'
import { checkNode } from '../packages/core/src/canvas-checks.ts'
import { makeNode } from '../packages/core/src/canvas.ts'
import { git, makeRepo, writeFile } from './support/repo.mjs'

async function commit(repo, file, content, message = 'work') {
  await writeFile(repo, file, content)
  await git(repo, 'add', '-A')
  await git(repo, '-c', 'user.email=a@b.c', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', 'commit', '-m', message)
  return git(repo, 'rev-parse', 'HEAD')
}

/** A repo where a 特徵測試 node locked `test/locked.test.ts`, then a later run changed it and was handed off. */
async function lockedRepo(t) {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const lockSha = await commit(projectPath, 'test/locked.test.ts', 'v1')
  const handoff = await commit(projectPath, 'test/locked.test.ts', 'v2 for the new signature')
  const locks = [{ nodeId: 'char', sha: lockSha, files: ['test/locked.test.ts'] }]
  const check = (lockBase) => checkNode({
    worktree: projectPath,
    node: makeNode('watch_pr', 'watch'),
    startSha: lockBase,
    lockBase,
    locks,
    hasReport: true,
    pr: async () => null,
  })
  return { repo: projectPath, lockSha, handoff, locks, check }
}

test('a locked file changed before the last hand-off does not fail a later run (AC-25)', async (t) => {
  const { repo, check } = await lockedRepo(t)
  const handoff = await git(repo, 'rev-parse', 'HEAD')
  await commit(repo, 'src/other.ts', 'unrelated')
  const result = await check(handoff)
  assert.deepEqual(result.lockedChanged, [])
  assert.ok(!result.problems.includes('改到了鎖定的檔案'))
})

test('a locked file this run commits, or leaves changed in the worktree, still fails (AC-25)', async (t) => {
  const { repo, handoff, check } = await lockedRepo(t)
  await commit(repo, 'test/locked.test.ts', 'v3 weakened')
  let result = await check(handoff)
  assert.deepEqual(result.lockedChanged, ['test/locked.test.ts'])
  assert.ok(result.problems.includes('改到了鎖定的檔案'))

  await git(repo, 'reset', '--hard', handoff)
  await writeFile(repo, 'test/locked.test.ts', 'edited, not committed')
  result = await check(handoff)
  assert.deepEqual(result.lockedChanged, ['test/locked.test.ts'])

  await writeFile(repo, 'test/locked.test.ts', 'v2 for the new signature')
  result = await check(handoff)
  assert.deepEqual(result.lockedChanged, [], 'restored to the hand-off counts as untouched')
})

test('without a hand-off base the lock commit is the base, as before', async (t) => {
  const { check } = await lockedRepo(t)
  const result = await check(undefined)
  assert.deepEqual(result.lockedChanged, ['test/locked.test.ts'])
})
