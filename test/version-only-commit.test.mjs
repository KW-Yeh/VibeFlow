import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { git, makeRepo } from './support/repo.mjs'

const script = path.resolve('scripts/version-only-commit.mjs')
const written = (json) => `${JSON.stringify(json, null, 2)}\n`
const pkg = (version, more = {}) => written({ name: 'x', version, scripts: { test: 'a' }, ...more })
const lock = (version, more = {}) => written({ name: 'x', version, lockfileVersion: 3, packages: { '': { name: 'x', version }, 'node_modules/y': { version: '1.0.0' }, ...more } })

/** What the script says of a commit with these files, on top of one at 1.0.0. */
async function judge(t, files) {
  const { projectPath: cwd, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const commit = async (given) => {
    for (const [name, text] of Object.entries(given)) await (text === null ? fs.rm(path.join(cwd, name)) : fs.writeFile(path.join(cwd, name), text))
    await git(cwd, 'add', '-A')
    await git(cwd, 'commit', '--allow-empty', '-m', 'x')
    return git(cwd, 'rev-parse', 'HEAD')
  }
  // As on the release runner, whatever this machine does to line ends.
  await git(cwd, 'config', 'core.autocrlf', 'false')
  const parent = await commit({ 'package.json': pkg('1.0.0'), 'package-lock.json': lock('1.0.0') })
  await commit(files)
  const { status, stdout, stderr } = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } })
  return { status, stdout: stdout.trim(), stderr, parent }
}

test('a commit that only raises the version answers its parent', async (t) => {
  const { status, stdout, stderr, parent } = await judge(t, { 'package.json': pkg('1.1.0'), 'package-lock.json': lock('1.1.0') })
  assert.deepEqual([status, stdout], [0, parent], stderr)
})

const both = { 'package.json': pkg('1.1.0'), 'package-lock.json': lock('1.1.0') }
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
    const { status, stdout, stderr } = await judge(t, files)
    assert.deepEqual([status, stdout], [1, ''])
    assert.ok(stderr.includes(why), stderr)
  })
}
