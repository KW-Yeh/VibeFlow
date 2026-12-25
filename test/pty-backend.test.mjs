import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { PtyBackend, spillCommand, spillLongCommand } from '../packages/core/src/pty.ts'
import { findGitBash } from '../packages/core/src/git-bash.ts'

// Echoes through the program, not the tty, so `got:` proves this agent still runs.
const AGENT = `echo ready; while read line; do [ "$line" = quit ] && exit 0; echo "got:$line $(stty size)"; done`

async function until(check, what) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(`timed out waiting for ${what}`)
}

// A killed session on Windows holds its folder until the process is gone.
const removeFolder = (folder) => fs.rm(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })

async function setup(t) {
  // Keeps the user's shell rc files, and whatever they print, out of the test.
  const shell = process.env.SHELL
  process.env.SHELL = '/bin/sh'
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-pty-'))
  let output = ''
  const exits = []
  const backend = new PtyBackend({
    isDestroyed: () => false,
    send(channel, payload) {
      if (channel === 'pty:data') output += payload.data
      if (channel === 'pty:exit') exits.push(payload)
    },
  })
  t.after(async () => {
    // Not shutdown(): it cannot wait for a shell that is still starting.
    await Promise.all((await backend.list()).map((key) => backend.kill(key)))
    if (shell === undefined) delete process.env.SHELL
    else process.env.SHELL = shell
    await removeFolder(cwd)
  })
  return { backend, cwd, exits, output: () => output, clear: () => { output = '' } }
}

const skip = process.platform === 'win32' && !findGitBash() && 'Git Bash not installed'

test('opening a running session again joins it instead of replacing it', { skip }, async (t) => {
  const { backend, cwd, exits, output } = await setup(t)
  const first = await backend.start('card', { cwd, command: AGENT })
  await until(() => output().includes('ready'), 'the agent to start')

  let joinedExits = 0
  const joined = await backend.start('card', { cwd, cols: 100, rows: 30, onExit: () => { joinedExits += 1 } })
  assert.equal(joined.attached, true)
  assert.equal(joined.pid, first.pid)
  assert.match(joined.scrollback ?? '', /ready/)

  // On a busy Windows machine a console that is still resizing can drop the first
  // key typed into it, so the line is typed again until it arrives whole.
  let asked = 0
  await until(() => {
    if (asked++ % 20 === 0) backend.write('card', 'ping\n')
    return output().includes('got:ping 30 100')
  }, 'the original agent to answer at the new size')
  assert.deepEqual(exits, [])

  backend.write('card', 'quit\n')
  await until(() => joinedExits === 1, 'the joining frontend to hear the session end')
  assert.equal(exits[0].intentional, false)
})

test('a fresh start, a new command or another folder still replaces the session', { skip }, async (t) => {
  const { backend, cwd, exits, output, clear } = await setup(t)
  const elsewhere = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-pty-other-'))
  t.after(() => removeFolder(elsewhere))

  const replacements = [
    ['fresh', { cwd, fresh: true }],
    ['command', { cwd, command: AGENT }],
    ['cwd', { cwd: elsewhere }],
  ]
  for (const [name, options] of replacements) {
    clear()
    const before = exits.length
    const first = await backend.start(name, { cwd, command: AGENT })
    await until(() => output().includes('ready'), `the ${name} agent to start`)
    const second = await backend.start(name, options)
    assert.notEqual(second.attached, true, name)
    assert.notEqual(second.pid, first.pid, name)
    await until(() => exits.length > before, `the ${name} agent to end`)
    assert.equal(exits.at(-1).intentional, true, name)
    await backend.kill(name)
    await until(() => exits.length > before + 1, `the ${name} replacement to end`)
  }
})

test('a replacement keeps the size of the session it replaces unless it brings its own', { skip }, async (t) => {
  const { backend, cwd, output, clear } = await setup(t)
  await backend.start('card', { cwd, cols: 100, rows: 30, command: AGENT })
  await until(() => output().includes('ready'), 'the first agent to start')

  clear()
  await backend.start('card', { cwd, command: AGENT })
  await until(() => output().includes('ready'), 'the replacement to start')
  backend.write('card', 'ping\n')
  await until(() => output().includes('got:ping 30 100'), 'the replacement to report the inherited size')

  clear()
  await backend.start('card', { cwd, cols: 90, rows: 20, command: AGENT })
  await until(() => output().includes('ready'), 'the sized replacement to start')
  backend.write('card', 'ping\n')
  await until(() => output().includes('got:ping 20 90'), 'the replacement to report its own size')
})

test('a session with nothing to replace starts at the default size', { skip }, async (t) => {
  const { backend, cwd, output } = await setup(t)
  await backend.start('card', { cwd, command: AGENT })
  await until(() => output().includes('ready'), 'the agent to start')
  backend.write('card', 'ping\n')
  await until(() => output().includes('got:ping 24 80'), 'the agent to report the default size')
})

test('a session that already ended is started again', { skip }, async (t) => {
  const { backend, cwd, exits } = await setup(t)
  await backend.start('card', { cwd, command: 'exit 0' })
  await until(() => exits.length === 1, 'the command to end')
  const next = await backend.start('card', { cwd })
  assert.notEqual(next.attached, true)
  assert.equal(await backend.isAlive('card'), true)
})

test('a long command goes to bash through a file it deletes, a short one stays on the command line', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-spill-'))
  t.after(() => removeFolder(dir))
  assert.equal(spillLongCommand('echo hi', dir, 100), 'echo hi')
  const long = `echo '${'x'.repeat(200)}'`
  const wrapped = spillLongCommand(long, dir, 100)
  assert.match(wrapped, /eval "\$__vf_c"$/)
  const [file] = await fs.readdir(dir)
  assert.equal(await fs.readFile(path.join(dir, file), 'utf8'), long)
  const spilled = spillCommand(long, dir, 100)
  assert.equal(path.dirname(spilled.file), dir)
  assert.equal(spillCommand('echo hi', dir, 100).file, undefined)
})

// Git for Windows' bash.exe launcher cuts its command line near 8191 characters;
// a master's launch command is longer than that.
test('a launch command longer than the Windows command line limit still runs whole', { skip }, async (t) => {
  const { backend, cwd, exits, output } = await setup(t)
  const text = '隊長「提示」'.repeat(1500)
  await backend.start('long', { cwd, command: `printf '%s' '${text}' | wc -c; echo done-long` })
  await until(() => exits.length > 0, 'the long command to end')
  assert.match(output(), /done-long/)
  assert.doesNotMatch(output(), /unexpected EOF/)
  assert.match(output(), new RegExp(String(Buffer.byteLength(text))))
})
