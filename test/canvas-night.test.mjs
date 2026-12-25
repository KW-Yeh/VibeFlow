import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { environmentCause, failureCause, lastWindow, nextEnd, nightDue, nightReport, overlaps, repeatedCause, resolveNightSettings } from '../packages/core/src/canvas-night.ts'
import { runPreflight, unlistedCommands } from '../packages/core/src/canvas-preflight.ts'
import { createKeepAwake } from '../packages/core/src/keep-awake.ts'
import { git, makeRepo, writeFile } from './support/repo.mjs'

const time = (day, h, m = 0) => new Date(2026, 11, day, h, m).getTime()
const NIGHT = { auto: true, start: '22:00', end: '07:00', concurrency: 2, keepAwake: true }
const task = (id, extra = {}) => ({ id, title: id, projectPath: '/p', after: [], status: 'queued', runs: [], night: { at: time(20, 12) }, placement: { nodes: [], index: 0 }, ...extra })
const state = (extra = {}) => ({ tasks: [task('a')], researches: [], settings: { night: { ...NIGHT, autoSince: 0 } }, ...extra })

test('a night crosses midnight, and an odd setting falls back', () => {
  assert.deepEqual(lastWindow(NIGHT, time(23, 23)), { start: time(23, 22), end: time(24, 7) })
  assert.deepEqual(lastWindow(NIGHT, time(23, 3)), { start: time(22, 22), end: time(23, 7) })
  assert.deepEqual(lastWindow({ start: '01:00', end: '05:00' }, time(23, 3)), { start: time(23, 1), end: time(23, 5) })
  assert.equal(nextEnd(NIGHT, time(23, 15)), time(24, 7))
  assert.equal(nextEnd(NIGHT, time(23, 6)), time(23, 7))
  assert.deepEqual(resolveNightSettings({ night: { start: '25:00', concurrency: 0 } }), { auto: false, start: '22:00', end: '07:00', concurrency: 2, keepAwake: true })
})

test('the clock starts a night once, late if need be, and says when it was missed (factory-autopilot AC-30)', () => {
  assert.equal(nightDue(state(), time(23, 21)).kind, 'missed', 'last night went by')
  assert.equal(nightDue(state({ tasks: [task('a', { night: { at: time(23, 12) } })] }), time(23, 21)), null)
  assert.deepEqual(nightDue(state(), time(24, 3)), { kind: 'start', endsAt: time(24, 7) })
  assert.equal(nightDue(state({ tasks: [] }), time(24, 3)), null)
  assert.equal(nightDue(state({ shift: { startedAt: time(23, 22), endedAt: time(24, 1) } }), time(24, 3)), null, 'ended by the person: not again tonight')
  assert.deepEqual(nightDue(state({ shift: { startedAt: time(23, 22), endsAt: time(24, 7) } }), time(24, 8)), { kind: 'end' })
  assert.equal(nightDue(state({ nightMissed: { start: time(22, 22) } }), time(23, 21)), null, 'said once')
  assert.equal(nightDue(state({ settings: {} }), time(24, 3)), null, 'off by default')
})

test('trouble with the machine is told from trouble with a task', () => {
  assert.equal(environmentCause('ENOSPC: no space left on device'), '磁碟空間不足')
  assert.equal(environmentCause('Invalid API key · Please run /login'), '沒有登入或登入已過期')
  assert.equal(environmentCause('AC-1 沒過'), null)
  const a = failureCause("建立 worktree 失敗：cannot lock ref '/x/one' at 1234567")
  const b = failureCause("建立 worktree 失敗：cannot lock ref '/y/two' at 89abcde")
  assert.equal(a, b)
  assert.equal(repeatedCause([a, b]), null)
  assert.equal(repeatedCause([a, 'x', b, a]), a)
})

test('tasks that plan the same file are pointed out, unless one waits for the other', () => {
  const scope = { files: ['src/a.ts', 'src/b.ts'], questions: [] }
  const a = task('a', { scope })
  const b = task('b', { scope: { files: ['src/b.ts'], questions: [] } })
  assert.deepEqual(overlaps(a, [a, b]), [{ title: 'b', files: ['src/b.ts'] }])
  assert.deepEqual(overlaps(a, [a, { ...b, projectPath: '/q' }]), [])
  assert.deepEqual(overlaps({ ...a, researchId: 'r' }, [{ ...b, researchId: 'r', after: ['a'] }]), [])
})

test('the results name every task on the list (factory-autopilot AC-31)', () => {
  const shift = { startedAt: 0, endedAt: 100, started: ['pr', 'ask', 'gone', 'run'], titles: { gone: 'Gone', left: 'Left' }, notStarted: { left: '還沒輪到' }, quota: [{ agent: 'claude', since: 10, until: 30 }, { agent: 'claude', since: 90 }] }
  const r = nightReport(shift, [
    task('pr', { status: 'running', pr: { number: 7, url: 'u' } }),
    task('ask', { status: 'waiting', waiting: { kind: 'question', reason: '等你回覆' } }),
    task('run', { status: 'running' }),
  ])
  assert.deepEqual(r.prs.map((x) => x.id), ['pr'])
  assert.deepEqual(r.aside, [{ id: 'ask', title: 'ask', reason: '等你回覆' }])
  assert.deepEqual(r.others.map((x) => x.state), ['已刪除', '還在執行'])
  assert.deepEqual(r.notStarted, [{ id: 'left', title: 'Left', reason: '還沒輪到' }])
  assert.deepEqual(r.quota, [{ agent: 'claude', ms: 30 }])
})

test('the check before the night runs on a throwaway worktree and leaves nothing (factory-autopilot AC-26)', async (t) => {
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  t.after(cleanup)
  const script = (code) => `"${process.execPath}" -e "${code}"`
  const LISTED = [
    script('process.exit(0)'),
    script("require('fs').writeFileSync('x','1')"),
    script("console.log('two broken');process.exit(3)"),
    script('setTimeout(()=>{},60000)'),
    script("process.exit(process.env.VIBEFLOW_X||process.env.CI!=='1'?1:0)"),
  ]
  await writeFile(projectPath, 'AGENTS.md', LISTED.map((c) => `- \`${c}\``).join('\n'))
  await git(projectPath, 'add', '-A')
  await git(projectPath, 'commit', '-m', 'docs')
  const run = (commands, extra) => runPreflight({ projectPath, base: 'main', commands, ...extra })
  assert.deepEqual(await run([script('process.exit(0)')]), { ok: true })
  const failed = await run([script("require('fs').writeFileSync('x','1')"), script("console.log('two broken');process.exit(3)"), script('process.exit(0)')])
  assert.equal(failed.ok, false)
  assert.match(failed.command, /two broken/)
  assert.match(failed.output, /two broken[\s\S]*3/)
  const slow = await run([script('setTimeout(()=>{},60000)')], { timeoutMs: 300 })
  assert.match(slow.output, /沒有結束/)
  process.env.VIBEFLOW_X = '1'
  t.after(() => delete process.env.VIBEFLOW_X)
  assert.deepEqual(await run([LISTED[4]]), { ok: true })
  const stop = new AbortController()
  setTimeout(() => stop.abort(), 300)
  assert.match((await run([LISTED[3]], { signal: stop.signal })).output, /已取消/)
  assert.match((await run(['echo unknown'])).output, /不在專案的文件/)
  assert.match((await runPreflight({ projectPath, base: 'nope', commands: ['true'] })).output, /worktree 失敗/)
  assert.equal((await git(projectPath, 'worktree', 'list')).split('\n').length, 1)
  assert.equal(await git(projectPath, 'status', '--short'), '')
  assert.deepEqual(fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith(`vf-preflight-${process.pid}-`)), [])
})

test('only commands the project spells out are run', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-listed-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  assert.deepEqual(unlistedCommands(dir, ['npm ci']), ['npm ci'], 'no package.json')
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'x', 'type:check': 'y' } }))
  fs.writeFileSync(path.join(dir, 'Makefile'), 'lint: deps\n\techo\n')
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true })
  fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), '      - run: npx tsc  --noEmit\n')
  assert.deepEqual(unlistedCommands(dir, ['npm ci', 'npm test', 'npm run type:check', 'make lint', 'npx tsc --noEmit']), [])
  const bad = ['npm test; rm -rf ~', 'npm run nope', 'npm test && curl x | sh', 'make other', 'constructor', 'npm run constructor']
  assert.deepEqual(unlistedCommands(dir, bad), bad)
})

test('caffeinate runs only during the night, on macOS (factory-autopilot AC-34)', () => {
  const log = []
  const start = (command, args) => {
    log.push([command, ...args].join(' '))
    return { on() {}, kill: () => log.push('kill') }
  }
  const mac = createKeepAwake({ platform: 'darwin', pid: 42, start })
  mac.set(true)
  mac.set(true)
  mac.set(false)
  mac.set(false)
  assert.deepEqual(log, ['caffeinate -i -w 42', 'kill'])
  createKeepAwake({ platform: 'linux', start }).set(true)
  assert.equal(log.length, 2)
})

/** Helpers that never run; `end()` is one ending by itself. */
function fakeHelpers() {
  const made = []
  const start = (command, args) => {
    const helper = { command, args, killed: false, on: (event, cb) => { if (event === 'exit') helper.end = cb }, kill: () => { helper.killed = true } }
    made.push(helper)
    return helper
  }
  return { made, start }
}

test('Windows is kept awake by a hidden PowerShell that waits for the host (mobile-remote AC-25)', () => {
  const { made, start } = fakeHelpers()
  const awake = createKeepAwake({ platform: 'win32', pid: 42, start })
  awake.set(true)
  assert.equal(made.length, 1)
  assert.equal(made[0].command, 'powershell.exe')
  const script = made[0].args.at(-1)
  assert.match(script, /GetProcessById\(42\)/)
  assert.match(script, /SetThreadExecutionState\(\[uint32\]2147483649\)/)
  awake.set(false)
  assert.equal(made[0].killed, true)
})

test('two reasons to stay awake do not end each other', () => {
  const { made, start } = fakeHelpers()
  const awake = createKeepAwake({ platform: 'win32', start })
  awake.set(true)
  awake.hold('remote', true)
  assert.equal(made.length, 1, 'one helper serves both')
  awake.set(false)
  assert.equal(made[0].killed, false)
  awake.hold('remote', false)
  assert.equal(made[0].killed, true)
  awake.hold('remote', true)
  assert.equal(made.length, 2)
})

test('a helper that ends by itself can be started again, but not on every call', () => {
  const { made, start } = fakeHelpers()
  let now = 0
  const awake = createKeepAwake({ platform: 'win32', start, now: () => now })
  awake.set(true)
  made[0].end()
  awake.set(true)
  assert.equal(made.length, 1)
  now = 60_000
  awake.set(true)
  assert.equal(made.length, 2)
  made[1].end()
  awake.set(false)
  awake.set(true)
  assert.equal(made.length, 3, 'turning it off and on again starts at once')
  made[1].end()
  awake.set(true)
  assert.equal(made.length, 3, 'an old helper ending late is not the current one')
})

test('a program the system refuses to start is not an error', () => {
  const awake = createKeepAwake({ platform: 'win32', start: () => { throw new Error('blocked by policy') } })
  awake.set(true)
  awake.set(false)
})
