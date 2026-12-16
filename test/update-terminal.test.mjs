import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  needsSudo,
  openUpdateTerminal,
  shellQuote,
  updateShellCommand,
  updateTerminalCommands,
} from '../packages/cli/src/update-terminal.ts'

const target = (sudo) => ({
  sudo,
  node: '/Users/me/.nvm/versions/node/v22.19.0/bin/node',
  cliEntry: '/Users/me/.nvm/versions/node/v22.19.0/lib/node_modules/@kw-yeh/vibeflow/dist/vibeflow.mjs',
})

test('the update command names the host install and adds sudo only when asked', () => {
  const plain = updateShellCommand(target(false))
  assert.equal(plain, `'${target(false).node}' '${target(false).cliEntry}' update`)
  assert.doesNotMatch(plain, /sudo/)

  const root = updateShellCommand(target(true))
  assert.match(root, /^sudo env PATH='\/Users\/me\/\.nvm\/versions\/node\/v22\.19\.0\/bin':"\$PATH" /)
  assert.ok(root.endsWith(plain))
})

test('every platform runs the command for the host install; Windows keeps its fixed command', () => {
  const windows = updateTerminalCommands('win32', target(true))
  assert.match(windows[0].args.join(' '), /vibeflow update/)
  assert.doesNotMatch(windows[0].args.join(' '), /sudo/)

  const mac = updateTerminalCommands('darwin', target(false))
  assert.match(mac[0].args.join(' '), /vibeflow\.mjs' update/)
  assert.doesNotMatch(mac[0].args.join(' '), /sudo/)

  const linux = updateTerminalCommands('linux', target(true))
  assert.ok(linux.length > 1)
  for (const command of linux) {
    assert.deepEqual(command.args.slice(-2), ['-c', `${updateShellCommand(target(true))}; exec sh`])
  }
})

test('paths with spaces and quotes survive the shell and AppleScript', () => {
  const odd = { sudo: false, node: process.execPath, cliEntry: "/tmp/it's a \"dir\"\\x/vibeflow.mjs" }
  const shell = updateShellCommand(odd)
  const argv = execFileSync('sh', ['-c', `printf '%s\\n' ${shell.replace(/ update$/, '')}`], { encoding: 'utf8' })
  assert.deepEqual(argv.trimEnd().split('\n'), [odd.node, odd.cliEntry])

  const script = updateTerminalCommands('darwin', odd)[0].args[3]
  const inner = script.replace(/^tell application "Terminal" to do script /, '')
  assert.equal(JSON.parse(inner), shell)
  assert.equal(shellQuote("a'b"), `'a'\\''b'`)
})

test('sudo is needed when any directory npm rewrites is not writable', () => {
  const root = '/usr/local/lib/node_modules/@kw-yeh/vibeflow'
  const checked = []
  assert.equal(needsSudo(root, (dir) => { checked.push(dir) }), false)
  assert.deepEqual(checked, [
    root,
    '/usr/local/lib/node_modules/@kw-yeh',
    '/usr/local/lib/node_modules',
    '/usr/local/bin',
  ])
  assert.equal(needsSudo(root, (dir) => { if (dir === '/usr/local/bin') throw new Error('EACCES') }), true)
})

test('needsSudo reads real permissions', { skip: process.platform === 'win32' && 'Windows ignores directory mode bits, and never adds sudo' }, (t) => {
  const prefix = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-sudo-'))
  const bin = path.join(prefix, 'bin')
  t.after(() => {
    fs.chmodSync(bin, 0o755)
    fs.rmSync(prefix, { recursive: true, force: true, maxRetries: 10 })
  })
  const pkg = path.join(prefix, 'lib', 'node_modules', '@kw-yeh', 'vibeflow')
  fs.mkdirSync(pkg, { recursive: true })
  fs.mkdirSync(bin)
  assert.equal(needsSudo(pkg), false)
  if (process.getuid?.() === 0) return
  fs.chmodSync(bin, 0o555)
  assert.equal(needsSudo(pkg), true)
})

test('a launch failure reaches the caller', async () => {
  const tried = []
  await openUpdateTerminal(target(false), 'darwin', async (command) => { tried.push(command.cmd) })
  assert.deepEqual(tried, ['osascript'])
  await assert.rejects(
    openUpdateTerminal(target(false), 'darwin', async () => { throw new Error('permission denied') }),
    /permission denied/
  )
})

test('Linux tries another terminal only when an executable is missing', async () => {
  const previous = process.env.DISPLAY
  process.env.DISPLAY = ':test'
  try {
    const tried = []
    await openUpdateTerminal(target(true), 'linux', async (command) => {
      tried.push(command.cmd)
      if (tried.length === 1) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
    })
    assert.deepEqual(tried, ['gnome-terminal', 'x-terminal-emulator'])
    await assert.rejects(
      openUpdateTerminal(target(true), 'linux', async () => { throw Object.assign(new Error('missing'), { code: 'ENOENT' }) }),
      /請手動執行更新指令/
    )
  } finally {
    if (previous === undefined) delete process.env.DISPLAY
    else process.env.DISPLAY = previous
  }
})
