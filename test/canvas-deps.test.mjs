import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import { makeNode } from '../packages/core/src/canvas.ts'
import { tokenView } from '../packages/core/src/factory-view.ts'
import { git } from './support/repo.mjs'
import { harness, loop } from './support/canvas.mjs'
import { makeNpmRepo } from './support/npm.mjs'

const label = (h) => tokenView(h.task('a'), h.state().tasks, h.deps.now()).label

async function npmTask(t, options) {
  const { projectPath, cleanup } = await makeNpmRepo(options)
  t.after(cleanup)
  const h = await harness(t, { templates: [loop('one', [makeNode('implement', 'i'), makeNode('implement', 'j'), makeNode('finish', 'f')])] })
  h.addTask('a', { projectPath, baseBranch: 'main' })
  h.engine.place('a', 'one')
  return { h, projectPath }
}

async function pending(h) {
  for (let i = 0; i < 500 && h.task('a').dependencies?.status !== 'pending'; i += 1) await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(h.task('a').dependencies?.status, 'pending')
}

test('a task\'s first step starts once its worktree has its own dependencies (worktree-deps-sync AC-2, AC-3)', async (t) => {
  const { h } = await npmTask(t)
  await pending(h)
  assert.equal(label(h), '正在安裝依賴')
  assert.equal(h.log.starts.length, 0)
  await h.settle()
  assert.equal(h.log.starts.length, 1)
  const { dependencies, worktreePath } = h.task('a')
  assert.equal(dependencies, undefined)
  assert.equal(JSON.parse(await fs.readFile(path.join(worktreePath, 'node_modules/dep/package.json'), 'utf8')).version, '2.0.0')
})

test('a step starts without dependencies that could not be installed, and the task says so (worktree-deps-sync AC-4)', async (t) => {
  const { projectPath, cleanup } = await makeNpmRepo()
  t.after(cleanup)
  await fs.writeFile(path.join(projectPath, 'package.json'), JSON.stringify({ name: 'app', version: '1.0.0', dependencies: { other: '1.0.0' } }))
  await git(projectPath, 'commit', '-am', 'lockfile left behind')
  const h = await harness(t, { templates: [loop('one', [makeNode('implement', 'i'), makeNode('finish', 'f')])] })
  h.addTask('a', { projectPath, baseBranch: 'main' })
  h.engine.place('a', 'one')
  await h.settle()
  assert.equal(h.log.starts.length, 1)
  assert.equal(h.task('a').dependencies.status, 'failed')
})

test('stopping a task ends its install at once; starting it again installs on the same branch (worktree-deps-sync AC-6, AC-7)', async (t) => {
  const { h } = await npmTask(t, { slow: true })
  await pending(h)
  const { branch, worktreePath } = h.task('a')
  const before = performance.now()
  await h.engine.stopLoop('a')
  assert.ok(performance.now() - before < 20_000, 'it does not wait for the install to finish')
  assert.equal(h.task('a').status, 'confirmed')
  assert.equal(h.log.starts.length, 0)
  const pkg = path.join(worktreePath, 'package.json')
  const { scripts, ...rest } = JSON.parse(await fs.readFile(pkg, 'utf8'))
  await fs.writeFile(pkg, JSON.stringify(rest))
  h.engine.place('a', 'one')
  await h.settle()
  assert.equal(h.log.starts.length, 1)
  assert.deepEqual([h.task('a').branch, h.task('a').dependencies], [branch, undefined])
})
