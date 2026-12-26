// Opening cloud sessions and reading the picked environment, with stand-ins
// for the CLIs on PATH: no account is touched.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { removeSync } from './support/tmp.mjs'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-cloud-'))
test.after(() => removeSync(dir))
const bin = path.join(dir, 'bin')
fs.mkdirSync(bin)
// Read once per process, so it has to be there before anything asks.
process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`
const { claudeTold, codexEvent, createCloudPicker, findCloudPr, fitPrompt, openCloudSession, parseClaudeSession, pickedName, readClaudeDefault, restoreClaudeDefault, tellCloudSession } = await import('../packages/core/src/cloud-session.ts')

const posix = { skip: process.platform === 'win32' && 'the stand-ins are shell scripts' }
// The harness's NODE_OPTIONS name a file relative to the repo: not for these.
const stub = (name, script) => {
  fs.writeFileSync(path.join(dir, `${name}.cjs`), script)
  fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nNODE_OPTIONS= exec '${process.execPath}' '${path.join(dir, `${name}.cjs`)}' "$@"\n`, { mode: 0o755 })
}

test('a session is read from the link or the resume command, not from an echoed prompt', () => {
  assert.equal(parseClaudeSession('> fix session_store in session_abc'), null)
  assert.equal(parseClaudeSession('\x1b[2mView: \x1b[0mhttps://claude.ai/code/session_01AbC\x1b[0m?m=0').id, 'session_01AbC')
  assert.deepEqual(parseClaudeSession('Resume with: claude --teleport cse_9z'), { id: 'cse_9z', url: 'https://claude.ai/code/cse_9z' })
})

test('claude is started with the environment for this run only, and ends once the link is known', posix, async () => {
  const seen = path.join(dir, 'claude.json')
  stub('claude', `require('fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify(process.argv.slice(2)))
console.log('Created cloud session: x\\nView: https://claude.ai/code/session_01Fake')
setInterval(() => {}, 1000)`)
  const opened = await openCloudSession({ agent: 'claude', id: 'env_abcd' }, dir, '任務：a\n"b" $c', () => {})
  assert.deepEqual(opened, { id: 'session_01Fake', url: 'https://claude.ai/code/session_01Fake' })
  assert.deepEqual(JSON.parse(fs.readFileSync(seen, 'utf8')), ['--settings', '{"remote":{"defaultEnvironmentId":"env_abcd"}}', '--cloud', '任務：a\n"b" $c'])
})

test('a claude that makes nothing says why in its own words', posix, async () => {
  stub('claude', `console.log('Loading\\nError: Unable to create cloud session: no access'); process.exit(1)`)
  await assert.rejects(openCloudSession({ agent: 'claude', id: 'env_abcd' }, dir, 'x', () => {}), /Unable to create cloud session: no access/)
})

test('codex gets the prompt on stdin; its thread is known at once and its end is told', posix, async () => {
  const seen = path.join(dir, 'codex.json')
  stub('codex', `let input = ''
process.stdin.on('data', (d) => { input += d }).on('end', () => {
  require('fs').writeFileSync(${JSON.stringify(seen)}, JSON.stringify([process.argv.slice(2), input]))
  console.log('{"type":"thread.started","thread_id":"t-1"}')
  setTimeout(() => console.log('{"type":"turn.completed"}'), 50)
})`)
  let over
  const ended = new Promise((resolve) => { over = resolve })
  assert.deepEqual(await openCloudSession({ agent: 'codex', id: 'e1' }, dir, '任務', over), { id: 't-1' })
  await ended
  assert.deepEqual(JSON.parse(fs.readFileSync(seen, 'utf8')), [['exec', '--cloud', '--env', 'e1', '--json', '-'], '任務'])
  await tellCloudSession({ agent: 'codex', id: 't-1' }, dir, '再改', () => {})
  assert.deepEqual(JSON.parse(fs.readFileSync(seen, 'utf8')), [['exec', 'resume', '--cloud', '--json', 't-1', '-'], '再改'])
})

test('a codex that cannot says so: too old, or signed out', posix, async () => {
  stub('codex', `console.error("error: unexpected argument '--cloud' found"); process.exit(2)`)
  await assert.rejects(openCloudSession({ agent: 'codex', id: 'e1' }, dir, 'x', () => {}), /更新/)
  stub('codex', `console.error('Error: Sign in with ChatGPT and reopen Codex to use Cloud.'); process.exit(1)`)
  await assert.rejects(openCloudSession({ agent: 'codex', id: 'e1' }, dir, 'x', () => {}), /Sign in with ChatGPT/)
  assert.deepEqual(codexEvent('{"type":"turn.failed","error":{"message":"no"}}'), { over: true, error: 'no' })
  assert.equal(codexEvent('not json'), null)
})

test('a message counts only when claude says it went through', posix, async () => {
  assert.equal(claudeTold('{"ok":true,"session_id":"s"}\n'), null)
  assert.equal(claudeTold('{"ok":false,"error":"gone"}'), 'gone')
  stub('claude', `console.log(JSON.stringify({ ok: process.argv[3] === 'hi', error: 'archived' }))`)
  await tellCloudSession({ agent: 'claude', id: 'session_1' }, dir, 'hi', () => {})
  await assert.rejects(tellCloudSession({ agent: 'claude', id: 'session_1' }, dir, 'no', () => {}), /archived/)
})

test('a prompt too long loses its plan, never its spec', () => {
  const spec = 'x'.repeat(100)
  const fitted = fitPrompt(`head\n\n## spec\n${spec}\n\n## plan\n${'y'.repeat(500)}`, 300)
  assert.ok(fitted.includes(spec))
  assert.doesNotMatch(fitted, /yyy/)
  assert.throws(() => fitPrompt(spec, 50), /規格太長/)
})

test('the default environment goes back to what it was and the rest of the file stays', () => {
  const file = path.join(dir, 'settings.json')
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ model: 'x', remote: { defaultEnvironmentId: 'env_new', other: 1 } }))
  restoreClaudeDefault(file, 'env_old')
  assert.deepEqual(read(), { model: 'x', remote: { defaultEnvironmentId: 'env_old', other: 1 } })
  restoreClaudeDefault(file, null)
  assert.deepEqual(read(), { model: 'x', remote: { other: 1 } })
  assert.equal(readClaudeDefault(file), null)
  fs.writeFileSync(file, '{ broken')
  restoreClaudeDefault(file, null)
  assert.equal(fs.readFileSync(file, 'utf8'), '{ broken')
})

test('picking: the choice is reported with its name and the old default put back', posix, async () => {
  const file = path.join(dir, 'pick.json')
  fs.writeFileSync(file, JSON.stringify({ remote: { defaultEnvironmentId: 'env_old' } }))
  const picker = path.join(bin, 'picker')
  stub('picker', `const fs = require('fs')
if (process.argv[2] !== '/remote-env') process.exit(1)
console.log('Select environment')
process.stdin.on('data', () => {
  fs.writeFileSync(${JSON.stringify(file)}, JSON.stringify({ remote: { defaultEnvironmentId: 'env_new' }, theme: 'dark' }))
  console.log('Set default environment to Node 22 (env_new)')
})`)
  const run = async (act) => {
    const events = []
    let done
    const over = new Promise((resolve) => { done = resolve })
    const pick = createCloudPicker((e) => {
      events.push(e)
      if (e.type === 'output' && /Select/.test(e.data)) act(pick)
      if (['picked', 'error', 'cancelled'].includes(e.type)) done()
    }, { file, bin: picker, pollMs: 20, settleMs: 200 })
    pick.start()
    await over
    return events.at(-1)
  }
  assert.deepEqual(await run((p) => p.input('\r')), { type: 'picked', id: 'env_new', name: 'Node 22' })
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { remote: { defaultEnvironmentId: 'env_old' }, theme: 'dark' })
  assert.deepEqual(await run((p) => p.cancel()), { type: 'cancelled' })
  assert.equal(pickedName('nothing here', 'env_new'), '')
})

test('a PR is known by its mark; one on the branch counts only without another mark and when new enough', () => {
  const row = (number, extra) => ({ number, url: '', state: 'OPEN', headRefName: 'x', baseRefName: 'main', body: '', isCrossRepository: false, createdAt: new Date(10_000_000).toISOString(), ...extra })
  const find = { mark: 'vibeflow-task: a-1', since: 10_000_000 }
  const pick = (rows) => findCloudPr(rows, find, 'mine')?.number
  assert.equal(pick([row(1), row(2, { body: 'text\nvibeflow-task: a-1' })]), 2)
  assert.equal(pick([row(1, { body: 'vibeflow-task: a-12' })]), undefined, 'a-12 is not a-1')
  assert.equal(pick([row(1, { headRefName: 'mine' })]), 1)
  assert.equal(pick([row(1, { headRefName: 'mine', body: 'vibeflow-task: a-2' })]), undefined)
  assert.equal(pick([row(1, { headRefName: 'mine', createdAt: new Date(0).toISOString() })]), undefined)
  assert.equal(pick([row(1, { isCrossRepository: true, body: 'vibeflow-task: a-1' })]), undefined)
})
