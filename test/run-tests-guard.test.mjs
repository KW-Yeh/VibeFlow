import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { makeTmpDirSync } from './support/tmp.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** Runs scripts/run-tests.mjs on one fixture, with `outer` as the system temp folder. */
function run(fixture) {
  const outer = makeTmpDirSync('vf-guard-outer-')
  const env = { ...process.env, TMPDIR: outer, TEMP: outer, TMP: outer }
  delete env.NODE_OPTIONS
  // Left in place, the inner `node --test` takes this run for one of its own test files and runs nothing.
  delete env.NODE_TEST_CONTEXT
  const result = spawnSync(
    process.execPath,
    ['scripts/run-tests.mjs', `./test/fixtures/tmp-guard/${fixture}.fixture.mjs`],
    { cwd: root, env, encoding: 'utf8' }
  )
  return { ...result, outerEntries: fs.readdirSync(outer) }
}

test('a run that leaves a temp directory fails and names it', () => {
  const { status, stderr } = run('leaks')
  assert.notEqual(status, 0)
  assert.match(stderr, /vf-guard-leak-/)
})

test('a run that leaves a file fails and names it', () => {
  const { status, stderr } = run('leaks-file')
  assert.equal(status, 1, stderr)
  assert.match(stderr, /left 1 item[\s\S]*vf-guard-leak\.log/)
})

test('a failing run that also leaks still names the leak', () => {
  const { status, stderr } = run('failing-leaks')
  assert.notEqual(status, 0)
  assert.match(stderr, /vf-guard-failing-leak-/)
})

test('a run whose tests clean up passes', () => {
  const { status, stderr } = run('clean')
  assert.equal(status, 0, stderr)
  assert.doesNotMatch(stderr, /left \d+ item/)
})

test('the run removes its own temp folder, leaks included', () => {
  for (const fixture of ['leaks', 'leaks-file', 'clean']) {
    assert.deepEqual(run(fixture).outerEntries, [], fixture)
  }
})
