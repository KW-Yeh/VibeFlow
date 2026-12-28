#!/usr/bin/env node
// Cross-platform `npm test`: the type-stripping flags go through NODE_OPTIONS
// so they also reach the child process each test file runs in. An inline
// `NODE_OPTIONS=… node` prefix does not work in Windows' cmd.exe.
//
// The run gets a temp folder of its own: whatever a test leaves in it is a
// leak, so it is listed, removed, and fails the run. Watching the system temp
// folder instead would also count what other programs write there.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

// Options (`--name=value`, one word each) go to node; without a file named, every suite runs.
const args = process.argv.slice(2)
const options = args.filter((arg) => arg.startsWith('-'))
const files = args.filter((arg) => !arg.startsWith('-'))
// Tests never use the person's git credentials. On Windows runners the credential
// helper is Git Credential Manager, which writes its own files into TEMP whenever a
// test's git touches an https remote, and those read as a leak.
const gitConfigCount = Number(process.env.GIT_CONFIG_COUNT) || 0
const noCredentials = {
  GIT_CONFIG_COUNT: String(gitConfigCount + 1),
  [`GIT_CONFIG_KEY_${gitConfigCount}`]: 'credential.helper',
  [`GIT_CONFIG_VALUE_${gitConfigCount}`]: '',
  GIT_TERMINAL_PROMPT: '0',
}
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-run-'))
const child = spawn(
  process.execPath,
  [
    '--test',
    // A node-pty session on Windows holds handles after it ends, so a finished
    // test file would never exit (see check-node-pty.mjs). Elsewhere a file that
    // does not exit is a real leak and should stay visible.
    ...(process.platform === 'win32' ? ['--test-force-exit'] : []),
    ...options,
    ...(files.length ? files : ['./test/**/*.test.mjs']),
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      ...noCredentials,
      // os.tmpdir() reads TMPDIR on macOS/Linux and TEMP / TMP on Windows.
      TMPDIR: tempRoot,
      TEMP: tempRoot,
      TMP: tempRoot,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --experimental-strip-types --import ./test/support/register.mjs`.trim(),
    },
  }
)

for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))

function tree(dir, depth = 0, lines = []) {
  if (depth > 3 || lines.length > 60) return lines
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    const mtime = fs.statSync(full, { throwIfNoEntry: false })?.mtime.toISOString() ?? '?'
    lines.push(`${'  '.repeat(depth + 1)}${entry.name}${entry.isDirectory() ? '/' : ''}  ${mtime}`)
    if (entry.isDirectory()) tree(full, depth + 1, lines)
  }
  return lines
}

child.on('exit', (code, signal) => {
  const leftovers = fs.readdirSync(tempRoot)
  const listProcesses = () => process.platform === 'win32' && process.env.CI
    ? spawnSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.Name) $($_.CommandLine)" }'], { encoding: 'utf8' }).stdout
    : ''
  const processes = leftovers.length ? listProcesses() : ''
  const contents = leftovers.map((name) => {
    const st = fs.statSync(path.join(tempRoot, name))
    const lines = [`  created ${st.birthtime.toISOString()}, changed ${st.mtime.toISOString()}, now ${new Date().toISOString()}`]
    return { name, lines: st.isDirectory() ? [...lines, ...tree(path.join(tempRoot, name))] : lines }
  })
  let exitCode = signal ? 1 : (code ?? 1)
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10 })
  } catch (err) {
    console.error(`\n✖ The run's temp folder is still in use (${err.code}): a process a test started is still running.`)
    const running = listProcesses()
    if (running) console.error(`\nProcesses still running:\n${running}`)
    exitCode ||= 1
  }
  if (leftovers.length) {
    console.error(`\n✖ The run left ${leftovers.length} item(s) in the temp folder. Remove them in the test that created them:`)
    for (const { name, lines } of contents) console.error([`  ${name}`, ...lines].join('\n'))
    if (processes) console.error(`\nProcesses still running:\n${processes}`)
    exitCode ||= 1
  }
  process.exit(exitCode)
})
