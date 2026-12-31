import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { git, makeRepo } from './support/repo.mjs'

const script = path.resolve('scripts/tested-commits.mjs')
const written = (json) => `${JSON.stringify(json, null, 2)}\n`
const pkg = (version, more = {}) => written({ name: 'x', version, scripts: { test: 'a' }, ...more })
const lock = (version, more = {}) => written({ name: 'x', version, lockfileVersion: 3, packages: { '': { name: 'x', version }, 'node_modules/y': { version: '1.0.0' }, ...more } })

/** A repository whose first commit is at 1.0.0, `commit` for more and `run` for what the script says there. */
async function repo(t) {
  const { projectPath: cwd, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const commit = async (given) => {
    for (const [name, text] of Object.entries(given)) {
      const file = path.join(cwd, name)
      await fs.mkdir(path.dirname(file), { recursive: true })
      await (text === null ? fs.rm(file) : fs.writeFile(file, text))
    }
    await git(cwd, 'add', '-A')
    await git(cwd, 'commit', '--allow-empty', '-m', 'x')
    return git(cwd, 'rev-parse', 'HEAD')
  }
  const run = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } })
    return { status, commits: stdout.split('\n').filter(Boolean), stderr }
  }
  // As on the release runner, whatever this machine does to line ends.
  await git(cwd, 'config', 'core.autocrlf', 'false')
  // `code` keeps the walk from going on to what makeRepo made.
  const first = await commit({ 'package.json': pkg('1.0.0'), 'package-lock.json': lock('1.0.0'), 'code.js': '1\n' })
  return { cwd, commit, run, first }
}

const both = { 'package.json': pkg('1.1.0'), 'package-lock.json': lock('1.1.0') }

test('a commit that only raises the version goes by the ones before it, back over documents', async (t) => {
  const { commit, run, first } = await repo(t)
  const docs = await commit({ 'docs/a.md': 'a\n', 'docs/說明.md': 'b\n', 'AGENTS.md': 'c\n', 'test/README.md': 'd\n' })
  const release = await commit(both)
  assert.deepEqual(run('--version').commits, [docs, first])
  assert.deepEqual(run().commits, [release, docs, first])
})

test('a merge is judged by what it adds to what it was merged into', async (t) => {
  const { cwd, commit, run, first } = await repo(t)
  await git(cwd, 'checkout', '-b', 'release')
  await commit(both)
  await git(cwd, 'checkout', '-')
  const other = await commit({ 'code.js': '2\n' })
  await git(cwd, 'merge', '--no-ff', '--no-edit', 'release')
  assert.deepEqual(run('--version').commits, [other])
  assert.equal(run(first, 'release').status, 1)
  assert.equal(run(first, first).status, 0)
})

test('a commit that raises no version goes by itself, and is no release', async (t) => {
  const { commit, run } = await repo(t)
  const code = await commit({ 'code.js': '2\n' })
  assert.deepEqual(run().commits, [code])
  for (const name of ['README.md', 'packages/core/builtin-skills/pr/SKILL.md', 'docs/run.mjs', 'x/docs/a.md']) {
    const last = await commit({ [name]: 'x\n' })
    assert.deepEqual(run().commits, [last], `${name} is no document`)
    assert.equal(run(`${last}^`, last).status, 1)
  }
  const last = await commit({ 'docs/a.md': 'a\n' })
  assert.equal(run(`${last}^`, last).status, 0)
  assert.equal(run('--version').status, 1)
})

for (const [what, [why, files]] of Object.entries({
  'nothing changed': ['changes nothing', {}],
  'another file too': ['changes README.md, package-lock.json, package.json', { ...both, 'README.md': '# changed\n' }],
  'one of the two only': ['changes package.json', { 'package.json': pkg('1.1.0') }],
  'a script changed along': ['package.json changes more', { ...both, 'package.json': pkg('1.1.0', { scripts: { test: 'b' } }) }],
  'a dependency\'s version changed along': ['package-lock.json changes more', { ...both, 'package-lock.json': lock('1.1.0', { 'node_modules/y': { version: '1.0.1' } }) }],
  'the files disagree': ['do not agree', { ...both, 'package-lock.json': lock('1.2.0') }],
  'something that is no version': ['do not agree', { 'package.json': pkg('x; y'), 'package-lock.json': lock('x; y') }],
  'a key given twice': ['not written the way', { ...both, 'package.json': pkg('1.1.0').replace('"name"', '"name": "z",\n  "name"') }],
  'not JSON': ['JSON', { ...both, 'package.json': '{' }],
  'a file removed': ['not simply modified', { 'package.json': pkg('1.1.0'), 'package-lock.json': null }],
})) {
  test(`anything else is tested: ${what}`, async (t) => {
    const { commit, run } = await repo(t), last = await commit(files)
    const { status, commits, stderr } = run('--version')
    assert.deepEqual([status, commits], [1, []])
    assert.ok(stderr.includes(why), stderr)
    if (what !== 'nothing changed') assert.deepEqual(run().commits, [last])
  })
}
