#!/usr/bin/env node
// Cross-platform `npm test`: the type-stripping flags go through NODE_OPTIONS
// so they also reach the child process each test file runs in. An inline
// `NODE_OPTIONS=… node` prefix does not work in Windows' cmd.exe.
//
// The run gets a temp folder of its own: whatever a test leaves in it is a
// leak, so it is listed, removed, and fails the run. Watching the system temp
// folder instead would also count what other programs write there.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const files = process.argv.slice(2)
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-run-'))
const child = spawn(
  process.execPath,
  [
    '--test',
    // A node-pty session on Windows holds handles after it ends, so a finished
    // test file would never exit (see check-node-pty.mjs). Elsewhere a file that
    // does not exit is a real leak and should stay visible.
    ...(process.platform === 'win32' ? ['--test-force-exit'] : []),
    ...(files.length ? files : ['./test/**/*.test.mjs']),
  ],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      // os.tmpdir() reads TMPDIR on macOS/Linux and TEMP / TMP on Windows.
      TMPDIR: tempRoot,
      TEMP: tempRoot,
      TMP: tempRoot,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --experimental-strip-types --import ./test/support/register.mjs`.trim(),
    },
  }
)

// Ctrl+C reaches both processes; a plain `kill` only reaches this one. Either
// way this process stays alive until the child has exited, so the folder is removed.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))

child.on('exit', (code, signal) => {
  const leftovers = fs.readdirSync(tempRoot)
  fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10 })
  let exitCode = signal ? 1 : (code ?? 1)
  if (leftovers.length) {
    console.error(`\n✖ The run left ${leftovers.length} item(s) in the temp folder. Remove them in the test that created them:`)
    for (const name of leftovers) console.error(`  ${name}`)
    exitCode ||= 1
  }
  process.exit(exitCode)
})
