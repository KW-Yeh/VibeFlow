import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import { npmInstallsFor, provisionWorktree, removeWorktree } from '../packages/core/src/git.ts'
import { cancelInstall, installDependencies, planInstalls } from '../packages/core/src/worktree-deps.ts'
import { exists, git, makeRepo, writeFile } from './support/repo.mjs'
import { makeNpmRepo } from './support/npm.mjs'

const json = async (file) => JSON.parse(await fs.readFile(file, 'utf8'))

async function provisioned(t, options) {
  const repo = await makeNpmRepo(options)
  t.after(repo.cleanup)
  const made = await provisionWorktree(repo.projectPath, path.join(repo.root, 'ws'), 'abc123', 'main', 'feature/deps')
  return { ...repo, made, installs: () => npmInstallsFor(repo.projectPath, made.worktreePath) }
}

test('a worktree gets the versions of its own lockfile, not the main checkout\'s', async (t) => {
  const { projectPath, made, installs } = await provisioned(t)
  assert.deepEqual(made.dependencies, { status: 'pending' })
  assert.equal(await exists(path.join(made.worktreePath, 'node_modules')), false, 'the old folder is not copied')
  assert.deepEqual(await installDependencies(made.worktreePath, installs), { status: 'installed' })
  assert.equal((await json(path.join(made.worktreePath, 'node_modules/dep/package.json'))).version, '2.0.0')
  assert.equal((await json(path.join(projectPath, 'node_modules/dep/package.json'))).version, '1.0.0')
  assert.equal(await git(made.worktreePath, 'status', '--porcelain'), '')
})

test('a project never installed in the main checkout is left alone', async (t) => {
  const { made, installs } = await provisioned(t, { installed: false })
  assert.equal(made.dependencies, undefined)
  assert.deepEqual(await installs(), [])
})

test('a failed install leaves no node_modules and says why', async (t) => {
  const { made, installs } = await provisioned(t)
  await writeFile(made.worktreePath, 'package.json', JSON.stringify({ name: 'app', version: '1.0.0', dependencies: { other: '1.0.0' } }))
  await writeFile(made.worktreePath, 'node_modules/half/index.js', '')
  const result = await installDependencies(made.worktreePath, installs)
  assert.equal(result.status, 'failed')
  assert.match(result.reason, /package-lock\.json|lock file/)
  assert.ok(result.reason.length <= 301)
  assert.equal(await exists(path.join(made.worktreePath, 'node_modules')), false)
})

test('an install that takes too long is ended', async (t) => {
  const { made, installs } = await provisioned(t, { slow: true })
  const result = await installDependencies(made.worktreePath, installs, 1500)
  assert.equal(result.status, 'failed')
  assert.match(result.reason, /沒有結束/)
})

test('a cancelled install is gone before the worktree is removed', async (t) => {
  const { projectPath, made, installs } = await provisioned(t, { slow: true })
  const work = installDependencies(made.worktreePath, installs)
  await cancelInstall(made.worktreePath)
  assert.deepEqual(await work, { status: 'cancelled' })
  await removeWorktree(projectPath, made.worktreePath)
  assert.equal(await exists(made.worktreePath), false)
})

test('workspaces are installed with their root, projects with a lockfile of their own by themselves, others are not npm\'s', async (t) => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const pkg = (dir, extra = {}) => writeFile(projectPath, path.join(dir, 'package.json'), JSON.stringify({ name: 'x', ...extra }))
  const lock = (dir, packages = {}) => writeFile(projectPath, path.join(dir, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages }))
  await pkg('.'); await lock('.', { '': {}, 'packages/a': {} })
  await pkg('packages/a')
  await pkg('tools/own'); await lock('tools/own')
  await pkg('tools/yarn')
  await pkg('tools/pnpm', { packageManager: 'pnpm@10.0.0' }); await lock('tools/pnpm')
  const entries = ['node_modules', 'packages/a/node_modules', 'tools/own/node_modules', 'tools/yarn/node_modules', 'tools/pnpm/node_modules', '.venv', '.env']
  assert.deepEqual(await planInstalls(projectPath, entries), [
    { dir: '.', modules: ['node_modules', 'packages/a/node_modules'] },
    { dir: 'tools/own', modules: ['tools/own/node_modules'] },
  ])
})

test('dependencies npm does not install are still copied', async (t) => {
  const { root, projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  await writeFile(projectPath, '.gitignore', 'node_modules/\n.venv/\n')
  await writeFile(projectPath, 'package.json', '{"name":"app"}')
  await writeFile(projectPath, 'yarn.lock', '')
  await git(projectPath, 'add', '-A')
  await git(projectPath, 'commit', '-m', 'yarn')
  await writeFile(projectPath, 'node_modules/dep/index.js', 'ok')
  await writeFile(projectPath, '.venv/bin/tool', 'ok')
  const made = await provisionWorktree(projectPath, path.join(root, 'ws'), 'abc123', 'main', 'feature/yarn')
  assert.equal(made.dependencies, undefined)
  for (const file of ['node_modules/dep/index.js', '.venv/bin/tool']) {
    for (let i = 0; i < 100 && !(await exists(path.join(made.worktreePath, file))); i++) await new Promise((r) => setTimeout(r, 20))
    assert.ok(await exists(path.join(made.worktreePath, file)), file)
  }
})
