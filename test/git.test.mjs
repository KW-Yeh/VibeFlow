import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import {
  getGitInfo,
  assertBranchAvailable,
  ensureLocalExclude,
  provisionDetachedWorktree,
  provisionExistingBranch,
  provisionWorktree,
  contentIds,
  removeWorktree,
  deleteBranch,
  syncBaseBranch,
  getWorktreeDiff,
  getWorktreeDiffEntries,
  getWorktreeDiffFile,
  commitAndPush,
  dropCoveredEntries,
  captureTaskOutcome,
  resetWorktreeToBase,
  checkedOutBranch,
  deleteBranchCreatedSince,
} from '../packages/core/src/git.ts'
import { ARTIFACTS_FALLBACK_DIR } from '../packages/core/src/artifacts.ts'
import { ATTACHMENTS_DIR } from '../packages/core/src/attachments.ts'
import { PROGRESS_EVENTS_DIR } from '../packages/core/src/launch.ts'
import {
  makeRepo,
  git,
  writeFile,
  exists,
} from './support/repo.mjs'

async function provision(projectPath, taskId, baseBranch, preferredBranch, opts) {
  const workspacePath = path.join(path.dirname(projectPath), 'workspace')
  await fs.mkdir(workspacePath, { recursive: true })
  return provisionWorktree(
    projectPath,
    workspacePath,
    taskId,
    baseBranch,
    preferredBranch,
    opts
  )
}

/** Workspace dir the `provision` helper provisions into. */
function workspaceOf(projectPath) {
  return path.join(path.dirname(projectPath), 'workspace')
}

/** Publish `branch` on origin and drop it locally, leaving a remote-only branch. */
async function pushRemoteOnlyBranch(projectPath, branch, file) {
  await git(projectPath, 'checkout', '-b', branch)
  await writeFile(projectPath, file, 'from the remote branch')
  await git(projectPath, 'add', '-A')
  await git(projectPath, 'commit', '-m', `feat: ${branch}`)
  await git(projectPath, 'push', '-u', 'origin', branch)
  await git(projectPath, 'checkout', 'main')
  await git(projectPath, 'branch', '-D', branch)
  await git(projectPath, 'update-ref', '-d', `refs/remotes/origin/${branch}`)
}

// --- getGitInfo ---

test('getGitInfo — empty path yields the empty info', async () => {
  const info = await getGitInfo('')
  assert.equal(info.isRepo, false)
  assert.equal(info.hasRemote, false)
})

test('getGitInfo — a non-repo directory is reported as not a repo', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-nonrepo-'))
  try {
    const info = await getGitInfo(dir)
    assert.equal(info.isRepo, false)
    assert.equal(info.defaultBase, null)
  } finally {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})

test('getGitInfo — repo with a remote reports remote + branches', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const info = await getGitInfo(projectPath)
    assert.equal(info.isRepo, true)
    assert.equal(info.hasRemote, true)
    assert.ok(info.remoteUrl && info.remoteUrl.length > 0)
    assert.equal(info.currentBranch, 'main')
    assert.ok(info.branches.includes('main'))
    assert.equal(info.defaultBase, 'main')
  } finally {
    await cleanup()
  }
})

test('checkedOutBranch — follows a branch switched in place; detached or missing is null', async () => {
  const { root, projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    assert.equal(await checkedOutBranch(projectPath), 'main')
    await git(projectPath, 'checkout', '-b', 'fix/follow-up')
    assert.equal(await checkedOutBranch(projectPath), 'fix/follow-up')
    await git(projectPath, 'checkout', '--detach')
    assert.equal(await checkedOutBranch(projectPath), null)
    assert.equal(await checkedOutBranch(path.join(root, 'missing')), null)
  } finally {
    await cleanup()
  }
})

test('deleteBranchCreatedSince — deletes a branch made after the card started, keeps an older one', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    await git(projectPath, 'branch', 'older')
    const since = Date.now() - 5000
    await git(projectPath, 'branch', 'fix/follow-up')
    assert.equal(await deleteBranchCreatedSince(projectPath, 'fix/follow-up', since), true)
    assert.equal(await deleteBranchCreatedSince(projectPath, 'older', Date.now() + 5000), false)
    assert.equal(await deleteBranchCreatedSince(projectPath, 'missing', since), false)
    const branches = await git(projectPath, 'branch', '--format=%(refname:short)')
    assert.deepEqual(branches.split('\n').filter(Boolean).sort(), ['main', 'older'])
  } finally {
    await cleanup()
  }
})

test('getGitInfo — repo without a remote has no remote info', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    const info = await getGitInfo(projectPath)
    assert.equal(info.isRepo, true)
    assert.equal(info.hasRemote, false)
    assert.equal(info.remoteUrl, null)
    assert.equal(info.defaultBase, 'main')
  } finally {
    await cleanup()
  }
})

test('getGitInfo — defaultBase prefers main over the current branch', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    await git(projectPath, 'checkout', '-b', 'develop')
    const info = await getGitInfo(projectPath)
    assert.equal(info.currentBranch, 'develop')
    assert.equal(info.defaultBase, 'main', 'main is preferred even when not current')
  } finally {
    await cleanup()
  }
})

// --- ensureLocalExclude ---

test('ensureLocalExclude — adds runtime directories to .git/info/exclude (idempotent)', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    await ensureLocalExclude(projectPath)
    const excludePath = path.join(projectPath, '.git', 'info', 'exclude')
    let content = await fs.readFile(excludePath, 'utf8')
    assert.ok(content.includes(`${ATTACHMENTS_DIR}/`))
    // With no workspace path the agent writes its artifacts dir into the worktree.
    assert.ok(content.includes(`${ARTIFACTS_FALLBACK_DIR}/`))
    assert.ok(content.includes(`${PROGRESS_EVENTS_DIR}/`))

    await ensureLocalExclude(projectPath)
    content = await fs.readFile(excludePath, 'utf8')
    const occurrences = content.split(`${ARTIFACTS_FALLBACK_DIR}/`).length - 1
    assert.equal(occurrences, 1)
  } finally {
    await cleanup()
  }
})

// --- provisionWorktree ---

test('provisionWorktree — creates a flattened worktree and leaves the remote alone', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/my-test')
    assert.equal(res.branch, 'feature/my-test')
    assert.equal(
      res.worktreePath,
      path.join(path.dirname(projectPath), 'workspace', 'feature-my-test')
    )
    assert.equal(res.baseBranch, 'main')
    assert.equal(res.pushed, false)
    assert.ok(await exists(res.worktreePath))
    const remoteBranches = await git(projectPath, 'branch', '-r')
    assert.ok(!remoteBranches.includes('origin/feature/my-test'))
    // No upstream either, so nothing reports the branch as in sync with origin/main.
    await assert.rejects(git(res.worktreePath, 'rev-parse', '--abbrev-ref', '@{upstream}'))
  } finally {
    await cleanup()
  }
})

test('provisionWorktree — without a remote, still creates worktree (pushed=false)', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/local-only')
    assert.equal(res.pushed, false)
    assert.ok(await exists(res.worktreePath))
  } finally {
    await cleanup()
  }
})

test('provisionWorktree — suffixes the task id when the branch is taken', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    await provision(projectPath, 'abc12345', 'main', 'feature/dup')
    const second = await provision(projectPath, 'def67890', 'main', 'feature/dup')
    assert.equal(second.branch, 'feature/dup-def67890')
    assert.equal(
      second.worktreePath,
      path.join(path.dirname(projectPath), 'workspace', 'feature-dup-def67890')
    )
  } finally {
    await cleanup()
  }
})

test('provisionWorktree — falls back to vf-<id> when no name is given', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', null)
    assert.equal(res.branch, 'vf-abc12345')
  } finally {
    await cleanup()
  }
})

test('provisionWorktree — falls back to vf-<id> for an invalid ref name', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'bad branch name')
    assert.equal(res.branch, 'vf-abc12345')
  } finally {
    await cleanup()
  }
})

test('provisionWorktree — base null resolves to the default base', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', null, 'feature/auto-base')
    assert.equal(res.baseBranch, 'main')
  } finally {
    await cleanup()
  }
})

// --- removeWorktree + deleteBranch ---

test('removeWorktree + deleteBranch — tear down a provisioned worktree', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/teardown')
    assert.ok(await exists(res.worktreePath))

    await removeWorktree(projectPath, res.worktreePath)
    assert.equal(await exists(res.worktreePath), false)

    await deleteBranch(projectPath, res.branch)
    const locals = await git(projectPath, 'branch', '--format=%(refname:short)')
    assert.ok(!locals.split('\n').includes('feature/teardown'))
  } finally {
    await cleanup()
  }
})

test('removeWorktree — is a no-op for an unknown path', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    await removeWorktree(
      projectPath,
      path.join(path.dirname(projectPath), 'workspace', 'never-existed')
    )
  } finally {
    await cleanup()
  }
})

// --- syncBaseBranch ---

test('syncBaseBranch — switches and fast-forwards with a remote', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    await git(projectPath, 'checkout', '-b', 'side')
    const res = await syncBaseBranch(projectPath, 'main')
    assert.equal(res.baseBranch, 'main')
    assert.equal(res.switched, true)
    assert.equal(res.pulled, true)
    assert.equal(await git(projectPath, 'rev-parse', '--abbrev-ref', 'HEAD'), 'main')
  } finally {
    await cleanup()
  }
})

test('syncBaseBranch — without an upstream, pulled is false', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    await git(projectPath, 'checkout', '-b', 'side')
    const res = await syncBaseBranch(projectPath, 'main')
    assert.equal(res.switched, true)
    assert.equal(res.pulled, false)
  } finally {
    await cleanup()
  }
})

// --- getWorktreeDiff ---

test('getWorktreeDiff — reports untracked, modified, and deleted files', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/diff')
    const wt = res.worktreePath

    await writeFile(wt, 'added.txt', 'brand new\n')
    await writeFile(wt, 'README.md', '# changed\n')

    const diff = await getWorktreeDiff(wt, 'main')
    const byPath = Object.fromEntries(diff.map((d) => [d.path, d]))

    assert.ok(byPath['added.txt'])
    assert.equal(byPath['added.txt'].status, '?')
    assert.equal(byPath['added.txt'].oldValue, '')
    assert.equal(byPath['added.txt'].newValue, 'brand new\n')

    assert.ok(byPath['README.md'])
    assert.equal(byPath['README.md'].status, 'M')
    // NOTE: oldValue is sourced from `git show` via the shared git() helper,
    // which trims stdout — so the trailing newline is gone. newValue comes from
    // a raw fs.readFile and keeps it. (See the trim-asymmetry note in the bug
    // report: an otherwise-unchanged trailing newline can render as a diff.)
    assert.equal(byPath['README.md'].oldValue, '# sandbox')
    assert.equal(byPath['README.md'].newValue, '# changed\n')
  } finally {
    await cleanup()
  }
})

test('getWorktreeDiff — includes committed changes vs the base', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/committed')
    const wt = res.worktreePath
    await writeFile(wt, 'feature.txt', 'shipped\n')
    await git(wt, 'add', '-A')
    await git(wt, 'commit', '-m', 'add feature.txt')

    const diff = await getWorktreeDiff(wt, 'main')
    assert.ok(diff.some((d) => d.path === 'feature.txt' && d.status === 'A'))
  } finally {
    await cleanup()
  }
})

test('getWorktreeDiff — truncates oversized file content', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/big')
    const wt = res.worktreePath
    await writeFile(wt, 'big.txt', 'x'.repeat(1024 * 1024 + 1))

    const diff = await getWorktreeDiff(wt, 'main')
    const big = diff.find((d) => d.path === 'big.txt')
    assert.ok(big)
    assert.equal(big.truncated, true)
    assert.ok(big.newValue.endsWith('… (truncated)'))
  } finally {
    await cleanup()
  }
})

// --- getWorktreeDiffEntries / getWorktreeDiffFile ---

test('getWorktreeDiffEntries — lists changed files without any content', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/entries')
    const wt = res.worktreePath
    await writeFile(wt, 'added.txt', 'brand new\n')
    await writeFile(wt, 'README.md', '# sandbox\nline a\nline b\n')

    const entries = await getWorktreeDiffEntries(wt, 'main')
    const byPath = Object.fromEntries(entries.map((e) => [e.path, e]))

    assert.equal(byPath['added.txt'].status, '?')
    assert.equal(byPath['README.md'].status, 'M')
    // The entry shape must not carry file bodies — that is the whole point.
    for (const entry of entries) {
      assert.equal(entry.oldValue, undefined)
      assert.equal(entry.newValue, undefined)
    }
  } finally {
    await cleanup()
  }
})

test('getWorktreeDiffEntries — reports numstat line counts for tracked files', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/numstat')
    const wt = res.worktreePath
    // README.md starts as '# sandbox\n', so this is exactly two added lines.
    await writeFile(wt, 'README.md', '# sandbox\nline a\nline b\n')

    const entries = await getWorktreeDiffEntries(wt, 'main')
    const readme = entries.find((e) => e.path === 'README.md')
    assert.equal(readme.additions, 2)
    assert.equal(readme.deletions, 0)
  } finally {
    await cleanup()
  }
})

test('a file name outside ASCII reads as it is, and its content is found (factory-first AC-34)', async (t) => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  await writeFile(projectPath, 'docs/說明.md', 'one\n')
  await git(projectPath, 'add', '-A')
  await git(projectPath, '-c', 'user.email=a@b.c', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', 'commit', '-m', 'docs')
  const { worktreePath } = await provision(projectPath, 'abc12345', 'main', 'feature/names')
  await writeFile(worktreePath, 'docs/說明.md', 'one\ntwo\n')
  await writeFile(worktreePath, 'docs/新檔案.md', 'fresh\n')
  const entries = await getWorktreeDiffEntries(worktreePath, 'main')
  assert.deepEqual(entries.map((e) => [e.path, e.status, e.additions]).sort(), [['docs/新檔案.md', '?', 0], ['docs/說明.md', 'M', 1]].sort())
  assert.equal((await getWorktreeDiffFile(worktreePath, 'main', 'docs/說明.md')).newValue, 'one\ntwo\n')
  assert.equal((await getWorktreeDiffFile(worktreePath, 'main', 'docs/新檔案.md')).newValue, 'fresh\n')
})

test('getWorktreeDiffEntries — untracked files report zero line counts', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/untracked-numstat')
    const wt = res.worktreePath
    await writeFile(wt, 'fresh.txt', 'a\nb\nc\n')

    const entries = await getWorktreeDiffEntries(wt, 'main')
    const fresh = entries.find((e) => e.path === 'fresh.txt')
    assert.equal(fresh.status, '?')
    assert.equal(fresh.additions, 0)
    assert.equal(fresh.deletions, 0)
    assert.notEqual(fresh.revision, '')
  } finally {
    await cleanup()
  }
})

test('getWorktreeDiffEntries — revision changes for same-line-count edits', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/revision')
    const wt = res.worktreePath
    const filePath = path.join(wt, 'README.md')
    await writeFile(wt, 'README.md', '# first\n')
    const before = (await getWorktreeDiffEntries(wt, 'main')).find(
      (entry) => entry.path === 'README.md'
    )

    await writeFile(wt, 'README.md', '# later\n')
    const future = new Date(Date.now() + 2_000)
    await fs.utimes(filePath, future, future)
    const after = (await getWorktreeDiffEntries(wt, 'main')).find(
      (entry) => entry.path === 'README.md'
    )

    assert.equal(before.additions, after.additions)
    assert.equal(before.deletions, after.deletions)
    assert.notEqual(before.revision, after.revision)
  } finally {
    await cleanup()
  }
})

test('getWorktreeDiffEntries — { fetch: false } works with no remote at all', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/no-fetch')
    const wt = res.worktreePath
    await writeFile(wt, 'local.txt', 'local only\n')

    const entries = await getWorktreeDiffEntries(wt, 'main', { fetch: false })
    assert.ok(entries.some((e) => e.path === 'local.txt'))
  } finally {
    await cleanup()
  }
})

test('getWorktreeDiffFile — returns the same body getWorktreeDiff would', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/single')
    const wt = res.worktreePath
    await writeFile(wt, 'README.md', '# changed\n')

    const single = await getWorktreeDiffFile(wt, 'main', 'README.md')
    const fromFull = (await getWorktreeDiff(wt, 'main')).find(
      (d) => d.path === 'README.md'
    )
    assert.deepEqual(single, fromFull)
  } finally {
    await cleanup()
  }
})

test('getWorktreeDiffFile — null for a path that is not part of the diff', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/not-in-diff')
    const wt = res.worktreePath
    await writeFile(wt, 'changed.txt', 'yes\n')

    // Unchanged tracked file, an absent path, and an escape attempt must all be
    // refused — the renderer can only read what the diff already lists.
    for (const p of ['README.md', 'nope.txt', '../../../etc/hosts']) {
      assert.equal(await getWorktreeDiffFile(wt, 'main', p), null, `must refuse ${p}`)
    }
  } finally {
    await cleanup()
  }
})

// --- the base moving on while a card runs ---

const LINES = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']
const linesWith = (changes) => LINES.map((line, i) => changes[i] ?? line).join('\n') + '\n'

/**
 * A card that changed line 1 of shared.txt, after which another card's change to
 * line 9 of the same file (and a new file) landed on main.
 */
async function cardBehindBase(t, { withRemote = true } = {}) {
  const { projectPath, cleanup } = await makeRepo({ withRemote })
  t.after(cleanup)
  await writeFile(projectPath, 'shared.txt', linesWith({}))
  await git(projectPath, 'add', '-A')
  await git(projectPath, 'commit', '-m', 'add shared')
  if (withRemote) await git(projectPath, 'push', 'origin', 'main')

  const { worktreePath: wt } = await provision(projectPath, 'mb000001', 'main', 'feature/behind')
  await writeFile(wt, 'shared.txt', linesWith({ 0: 'ONE by this card' }))
  await git(wt, 'commit', '-am', 'change line one')

  await writeFile(projectPath, 'shared.txt', linesWith({ 8: 'NINE by another card' }))
  await writeFile(projectPath, 'other.txt', 'another card\n')
  await git(projectPath, 'add', '-A')
  await git(projectPath, 'commit', '-m', 'another card lands')
  if (withRemote) await git(projectPath, 'push', 'origin', 'main')
  return { projectPath, wt }
}

for (const withRemote of [true, false]) {
  test(`worktree diff — only the card's own changes once the base moved on (${withRemote ? 'origin' : 'local'} base)`, async (t) => {
    const { wt } = await cardBehindBase(t, { withRemote })

    const entries = await getWorktreeDiffEntries(wt, 'main')
    assert.deepEqual(
      entries.map(({ path, status, additions, deletions }) => ({ path, status, additions, deletions })),
      [{ path: 'shared.txt', status: 'M', additions: 1, deletions: 1 }]
    )

    const file = await getWorktreeDiffFile(wt, 'main', 'shared.txt')
    // git() trims stdout, so the old side has no trailing newline.
    assert.equal(file.oldValue, linesWith({}).trim())
    assert.equal(file.newValue, linesWith({ 0: 'ONE by this card' }))
    assert.deepEqual(await getWorktreeDiff(wt, 'main'), [file])
  })
}

test('worktree diff — uncommitted and untracked changes still appear once the base moved on', async (t) => {
  const { wt } = await cardBehindBase(t)
  await writeFile(wt, 'shared.txt', linesWith({ 0: 'ONE by this card', 1: 'TWO not committed' }))
  await writeFile(wt, 'README.md', '# sandbox\nnot committed\n')
  await writeFile(wt, 'fresh.txt', 'untracked\n')

  const entries = await getWorktreeDiffEntries(wt, 'main')
  const counts = Object.fromEntries(entries.map((e) => [e.path, [e.status, e.additions, e.deletions]]))
  assert.deepEqual(counts, {
    'shared.txt': ['M', 2, 2],
    'README.md': ['M', 1, 0],
    'fresh.txt': ['?', 0, 0],
  })
})

test('worktree diff — merging the base into the card leaves only the card\'s changes', async (t) => {
  const { wt } = await cardBehindBase(t)
  await git(wt, 'fetch', 'origin')
  await git(wt, 'merge', '--no-edit', 'origin/main')

  const file = await getWorktreeDiffFile(wt, 'main', 'shared.txt')
  assert.deepEqual([file.additions, file.deletions], [1, 1])
  assert.equal(file.oldValue, linesWith({ 8: 'NINE by another card' }).trim())
  assert.deepEqual((await getWorktreeDiffEntries(wt, 'main')).map((e) => e.path), ['shared.txt'])
})

test('worktree diff — without a merge base, compares against the base tip', async (t) => {
  const { wt } = await cardBehindBase(t)
  await git(wt, 'checkout', '--orphan', 'unrelated')
  await git(wt, 'commit', '-m', 'unrelated history')
  await writeFile(wt, 'shared.txt', linesWith({ 0: 'edited' }))

  const file = await getWorktreeDiffFile(wt, 'main', 'shared.txt')
  assert.deepEqual([file.additions, file.deletions], [2, 2])
  assert.equal(file.oldValue, linesWith({ 8: 'NINE by another card' }).trim())
})

test('captureTaskOutcome — counts only the card\'s own changes once the base moved on', async (t) => {
  const { wt } = await cardBehindBase(t)
  await git(wt, 'fetch', 'origin')

  const outcome = await captureTaskOutcome(wt, 'main')
  assert.deepEqual(outcome.commits.map((c) => c.subject), ['change line one'])
  assert.deepEqual(outcome.files, [{ path: 'shared.txt', status: 'M', additions: 1, deletions: 1 }])
  assert.deepEqual([outcome.additions, outcome.deletions], [1, 1])
})

// --- commitAndPush ---

test('commitAndPush — stages, commits, and publishes the never-pushed branch', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/finalize')
    const wt = res.worktreePath
    await writeFile(wt, 'shipit.txt', 'done\n')

    const fin = await commitAndPush(wt, 'feat: ship it')
    assert.equal(fin.committed, true)
    assert.equal(fin.pushed, true)

    const log = await git(wt, 'log', '-1', '--pretty=%s')
    assert.equal(log, 'feat: ship it')
    assert.equal(await git(wt, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/feature/finalize')
  } finally {
    await cleanup()
  }
})

test('commitAndPush — clean tree commits nothing', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/clean')
    const fin = await commitAndPush(res.worktreePath, 'noop')
    assert.equal(fin.committed, false)
  } finally {
    await cleanup()
  }
})

test('resetWorktreeToBase — drops commits, edits and untracked files', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/redo')
    const wt = res.worktreePath
    const baseHead = await git(wt, 'rev-parse', 'HEAD')
    await writeFile(wt, 'committed.txt', 'first run\n')
    await git(wt, 'add', '-A')
    await git(wt, 'commit', '-m', 'first run')
    await writeFile(wt, 'README.md', '# edited\n')
    await writeFile(wt, 'stray/untracked.txt', 'leftover\n')

    await resetWorktreeToBase(wt, 'main')

    assert.equal(await git(wt, 'rev-parse', 'HEAD'), baseHead)
    assert.equal(await git(wt, 'status', '--porcelain'), '')
    assert.equal(await exists(path.join(wt, 'committed.txt')), false)
    assert.equal(await exists(path.join(wt, 'stray')), false)
  } finally {
    await cleanup()
  }
})

test('resetWorktreeToBase — keeps attachments, removes fallback artifacts', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'abc12345', 'main', 'feature/redo-runtime')
    const wt = res.worktreePath
    await writeFile(wt, `${ATTACHMENTS_DIR}/spec.png`, 'png')
    await writeFile(wt, `${ARTIFACTS_FALLBACK_DIR}/report.md`, 'old run')

    await resetWorktreeToBase(wt, 'main')

    assert.equal(await exists(path.join(wt, ATTACHMENTS_DIR, 'spec.png')), true)
    assert.equal(await exists(path.join(wt, ARTIFACTS_FALLBACK_DIR)), false)
  } finally {
    await cleanup()
  }
})

// --- explicit (user-typed) branch names ---

test('assertBranchAvailable — accepts a free, well-formed name', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const workspacePath = workspaceOf(projectPath)
    await fs.mkdir(workspacePath, { recursive: true })
    await assertBranchAvailable(projectPath, workspacePath, 'feature/typed-by-hand')
  } finally {
    await cleanup()
  }
})

test('assertBranchAvailable — rejects a malformed name and a local collision', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const workspacePath = workspaceOf(projectPath)
    await fs.mkdir(workspacePath, { recursive: true })

    await assert.rejects(
      () => assertBranchAvailable(projectPath, workspacePath, 'bad branch name'),
      (err) => err.code === 'INVALID_BRANCH_NAME'
    )

    await git(projectPath, 'branch', 'feature/taken')
    await assert.rejects(
      () => assertBranchAvailable(projectPath, workspacePath, 'feature/taken'),
      (err) => err.code === 'BRANCH_ALREADY_EXISTS'
    )
  } finally {
    await cleanup()
  }
})

test('assertBranchAvailable — rejects a name whose worktree dir is occupied', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const workspacePath = workspaceOf(projectPath)
    await fs.mkdir(path.join(workspacePath, 'feature-occupied'), { recursive: true })
    await assert.rejects(
      () => assertBranchAvailable(projectPath, workspacePath, 'feature/occupied'),
      (err) => err.code === 'WORKTREE_DIR_EXISTS'
    )
  } finally {
    await cleanup()
  }
})

test('assertBranchAvailable — a branch that exists only on origin is not a collision', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const workspacePath = workspaceOf(projectPath)
    await fs.mkdir(workspacePath, { recursive: true })
    await pushRemoteOnlyBranch(projectPath, 'feature/published', 'remote-only.txt')

    // It is adopted rather than recreated, so provisioning must not be blocked.
    await assertBranchAvailable(projectPath, workspacePath, 'feature/published')
  } finally {
    await cleanup()
  }
})

test('provisionWorktree — an explicit name is used verbatim, never suffixed', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    await provision(projectPath, 'abc12345', 'main', 'feature/exact')
    // The auto path would suffix the second card; the explicit path must not.
    const second = await provision(projectPath, 'def67890', 'main', 'feature/exact-2', {
      explicitBranch: true,
    })
    assert.equal(second.branch, 'feature/exact-2')
  } finally {
    await cleanup()
  }
})

test('provisionWorktree — an explicit name matching an origin branch checks it out', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    await pushRemoteOnlyBranch(projectPath, 'feature/published', 'remote-only.txt')

    const res = await provision(projectPath, 'abc12345', 'main', 'feature/published', {
      explicitBranch: true,
    })

    assert.equal(res.branch, 'feature/published')
    assert.equal(res.pushed, true)
    // The remote branch's work is present — nothing was branched off main.
    assert.ok(await exists(path.join(res.worktreePath, 'remote-only.txt')))
    const head = await git(res.worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD')
    assert.equal(head, 'feature/published')
    const upstream = await git(
      res.worktreePath, 'rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'
    )
    assert.equal(upstream, 'origin/feature/published')
  } finally {
    await cleanup()
  }
})

test('dropCoveredEntries — a directory entry absorbs the files inside it', () => {
  // What `git ls-files --others --ignored --exclude-standard --directory`
  // actually returns for a repo with an ignored `certificates/` folder.
  assert.deepEqual(
    dropCoveredEntries([
      '.next',
      'certificates',
      'certificates/localhost-key.pem',
      'certificates/localhost.pem',
      'next-env.d.ts',
      'node_modules',
    ]),
    ['.next', 'certificates', 'next-env.d.ts', 'node_modules']
  )
})

test('dropCoveredEntries — matches whole path segments, not string prefixes', () => {
  assert.deepEqual(
    dropCoveredEntries(['cert', 'certificates/localhost.pem']),
    ['cert', 'certificates/localhost.pem']
  )
})

test('dropCoveredEntries — drops a descendant nested several levels down', () => {
  assert.deepEqual(
    dropCoveredEntries(['a', 'a/b/c/d.txt', 'a2/b.txt']),
    ['a', 'a2/b.txt']
  )
})

// --- captureTaskOutcome ---

test('captureTaskOutcome — records the branch commits and its changed files', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'out00001', 'main', 'feature/outcome')
    const wt = res.worktreePath

    await writeFile(wt, 'added.txt', 'brand new\n')
    await git(wt, 'add', '-A')
    await git(wt, 'commit', '-m', 'feat: add the file')
    await writeFile(wt, 'README.md', '# sandbox\nchanged\n')
    await git(wt, 'add', '-A')
    await git(wt, 'commit', '-m', 'docs: rewrite the readme')

    const outcome = await captureTaskOutcome(wt, 'main')

    // Newest first, so the last thing done reads first on the card.
    assert.deepEqual(
      outcome.commits.map((c) => c.subject),
      ['docs: rewrite the readme', 'feat: add the file']
    )
    for (const commit of outcome.commits) {
      assert.match(commit.sha, /^[0-9a-f]{7,}$/)
    }

    const paths = outcome.files.map((f) => f.path).sort()
    assert.deepEqual(paths, ['README.md', 'added.txt'])
    assert.ok(outcome.additions > 0)
    assert.equal(typeof outcome.capturedAt, 'number')
    assert.equal(outcome.truncated, undefined)
    // Stage two fills this in; a capture without gh must not invent one.
    assert.equal(outcome.pr, undefined)
  } finally {
    await cleanup()
  }
})

test('captureTaskOutcome — a branch that changed nothing yields null', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'out00002', 'main', 'feature/untouched')
    // Nothing committed, nothing edited: there is no outcome worth keeping, and
    // null is what tells the caller to leave an earlier snapshot alone.
    assert.equal(await captureTaskOutcome(res.worktreePath, 'main'), null)
  } finally {
    await cleanup()
  }
})

test('captureTaskOutcome — uncommitted work still counts as a changed file', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const res = await provision(projectPath, 'out00003', 'main', 'feature/dirty')
    const wt = res.worktreePath
    await writeFile(wt, 'scratch.txt', 'not committed\n')

    const outcome = await captureTaskOutcome(wt, 'main')

    assert.equal(outcome.commits.length, 0)
    assert.deepEqual(outcome.files.map((f) => f.path), ['scratch.txt'])
  } finally {
    await cleanup()
  }
})

test('provisionWorktree — a name someone else pushed, or one differing only in case, counts as taken', async (t) => {
  const { root, projectPath, remotePath, cleanup } = await makeRepo()
  t.after(cleanup)
  const other = path.join(root, 'other')
  await git(root, 'clone', '-q', remotePath, other)
  await git(other, 'push', '-q', 'origin', 'main:refs/heads/feature/login')
  await git(projectPath, 'branch', 'feature/Dark-Mode')
  const ws = path.join(root, 'ws')
  await fs.mkdir(ws)
  assert.equal((await provisionWorktree(projectPath, ws, 'aaaa1111', 'main', 'feature/login')).branch, 'feature/login-aaaa1111')
  assert.equal((await provisionWorktree(projectPath, ws, 'bbbb2222', 'main', 'feature/dark-mode')).branch, 'feature/dark-mode-bbbb2222')
})

test('provisionWorktree — a branch named like the prefix, or below the name, does not stop it', async (t) => {
  const { root, projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  await git(projectPath, 'branch', 'feature')
  await git(projectPath, 'branch', 'fix/cart/total')
  const ws = path.join(root, 'ws')
  await fs.mkdir(ws)
  assert.equal((await provisionWorktree(projectPath, ws, 'aaaa1111', 'main', 'feature/login')).branch, 'feature-login')
  assert.equal((await provisionWorktree(projectPath, ws, 'bbbb2222', 'main', 'feature/login')).branch, 'feature-login-bbbb2222')
  assert.equal((await provisionWorktree(projectPath, ws, 'cccc3333', 'main', 'fix/cart')).branch, 'fix/cart-cccc3333')
})

// A failed provision takes back what it made. What was there before is
// somebody's: a card at work, or a factory task that kept its worktree because
// it held work no branch has.
test('provisioning — a branch already out in its folder keeps that folder and the work in it', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const workspacePath = workspaceOf(projectPath)
    await git(projectPath, 'branch', 'fix-it')
    const first = await provisionExistingBranch(projectPath, workspacePath, 'fix-it', 'main')
    await writeFile(first.worktreePath, 'notes.md', 'never committed')
    await assert.rejects(provisionExistingBranch(projectPath, workspacePath, 'fix-it', 'main'), { code: 'WORKTREE_DIR_EXISTS' })
    assert.ok(await exists(path.join(first.worktreePath, 'notes.md')))
    assert.equal(await git(first.worktreePath, 'rev-parse', '--abbrev-ref', 'HEAD'), 'fix-it')
  } finally {
    await cleanup()
  }
})

test('provisioning — another branch whose folder has the same name is left alone, whatever way the new one is made', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  try {
    const workspacePath = workspaceOf(projectPath)
    await pushRemoteOnlyBranch(projectPath, 'fix/a-b', 'remote.txt')
    const mine = await provision(projectPath, 't1', 'main', 'fix/a/b')
    await writeFile(mine.worktreePath, 'notes.md', 'never committed')
    // `fix/a-b` and `fix/a/b` are both the folder fix-a-b.
    await assert.rejects(provisionExistingBranch(projectPath, workspacePath, 'fix/a-b', 'main'), { code: 'WORKTREE_DIR_EXISTS' })
    await assert.rejects(provision(projectPath, 't2', 'main', 'fix/a-b', { explicitBranch: true }), { code: 'WORKTREE_DIR_EXISTS' })
    assert.ok(await exists(path.join(mine.worktreePath, 'notes.md')))
    assert.equal(await git(projectPath, 'branch', '--list', 'fix/a-b'), '')
  } finally {
    await cleanup()
  }
})

test('provisioning — a branch that was there before is never deleted by a failure', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    await git(projectPath, 'checkout', '-q', '-b', 'vf-t1')
    await writeFile(projectPath, 'work.txt', 'only here')
    await git(projectPath, 'add', '-A')
    await git(projectPath, 'commit', '-q', '-m', 'work')
    await git(projectPath, 'checkout', '-q', 'main')
    await assert.rejects(provision(projectPath, 't1', 'main'))
    assert.match(await git(projectPath, 'log', '--oneline', '-1', 'vf-t1'), /work/)
  } finally {
    await cleanup()
  }
})

test('provisioning — a worktree whose folder somebody deleted can be made again on its branch', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    const made = await provision(projectPath, 't1', 'main')
    await writeFile(made.worktreePath, 'work.txt', 'committed')
    await git(made.worktreePath, 'add', '-A')
    await git(made.worktreePath, 'commit', '-q', '-m', 'work')
    await fs.rm(made.worktreePath, { recursive: true, force: true })
    const again = await provisionExistingBranch(projectPath, workspaceOf(projectPath), made.branch, 'main')
    assert.equal(again.worktreePath, made.worktreePath)
    assert.ok(await exists(path.join(again.worktreePath, 'work.txt')))
    const detached = await provisionDetachedWorktree(projectPath, workspaceOf(projectPath), 't2', 'main')
    assert.ok(await exists(path.join(detached.worktreePath, 'README.md')))
  } finally {
    await cleanup()
  }
})

test('contentIds — says what a file holds as git would store it, and which files are gone', async () => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  try {
    await git(projectPath, 'config', 'core.autocrlf', 'true')
    await writeFile(projectPath, 'a.txt', 'one\ntwo\n')
    await writeFile(projectPath, 'b.txt', 'one\r\ntwo\r\n')
    await writeFile(projectPath, '新檔案 1.txt', 'other')
    const many = Array.from({ length: 230 }, (_, i) => `many/${i}.txt`)
    for (const [i, f] of many.entries()) await writeFile(projectPath, f, String(i))
    const ids = await contentIds(projectPath, ['a.txt', 'b.txt', '新檔案 1.txt', 'gone.txt', 'many', ...many])
    assert.equal(ids['a.txt'], ids['b.txt'], 'line endings do not count')
    assert.equal(ids['a.txt'], await git(projectPath, 'hash-object', 'a.txt'))
    assert.match(ids['新檔案 1.txt'], /^[0-9a-f]{40}$/)
    assert.equal(ids['gone.txt'], '')
    assert.ok(ids.many && !/^[0-9a-f]{40}$/.test(ids.many), 'a folder is not a file, nor gone')
    assert.equal(ids['many/229.txt'], await git(projectPath, 'hash-object', 'many/229.txt'))
    assert.deepEqual(await contentIds(projectPath, []), {})
  } finally {
    await cleanup()
  }
})
