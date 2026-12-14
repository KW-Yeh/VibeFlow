import test from 'node:test'
import assert from 'node:assert/strict'
import {
  findBrew,
  openTmuxInstallTerminal,
  tmuxInstallTerminalCommands,
  tmuxSetup,
} from '../packages/cli/src/tmux-setup.ts'

const BREW = '/opt/homebrew/bin/brew'

test('a pty host on macOS with Homebrew suggests tmux and can install it', () => {
  assert.deepEqual(tmuxSetup({ platform: 'darwin', backend: 'pty', tmux: false, brew: BREW }), {
    needed: true,
    restartToUse: false,
    canInstall: true,
    installHint: 'brew install tmux',
  })
})

test('without Homebrew, or on Linux, the hint is shown but nothing is installed', () => {
  const mac = tmuxSetup({ platform: 'darwin', backend: 'pty', tmux: false, brew: null })
  assert.equal(mac.needed, true)
  assert.equal(mac.canInstall, false)
  assert.equal(mac.installHint, 'brew install tmux')

  const linux = tmuxSetup({ platform: 'linux', backend: 'pty', tmux: false, brew: null })
  assert.equal(linux.needed, true)
  assert.equal(linux.canInstall, false)
  assert.equal(linux.installHint, 'sudo apt install tmux')
})

test('a tmux host and Windows never suggest tmux', () => {
  for (const setup of [
    tmuxSetup({ platform: 'darwin', backend: 'tmux', tmux: true, brew: BREW }),
    tmuxSetup({ platform: 'win32', backend: 'pty', tmux: false, brew: null }),
  ]) {
    assert.equal(setup.needed, false)
    assert.equal(setup.restartToUse, false)
    assert.equal(setup.canInstall, false)
  }
})

test('tmux installed after a pty host started asks for a restart instead', () => {
  const setup = tmuxSetup({ platform: 'darwin', backend: 'pty', tmux: true, brew: BREW })
  assert.equal(setup.needed, false)
  assert.equal(setup.restartToUse, true)
  assert.equal(setup.canInstall, false)
})

test('findBrew prefers Homebrew locations, then PATH, and only on macOS', () => {
  const has = (files) => (file) => files.includes(file)
  assert.equal(findBrew('darwin', has([BREW, '/custom/bin/brew']), '/custom/bin'), BREW)
  assert.equal(findBrew('darwin', has(['/usr/local/bin/brew']), ''), '/usr/local/bin/brew')
  assert.equal(findBrew('darwin', has(['/custom/bin/brew']), '/usr/bin:/custom/bin'), '/custom/bin/brew')
  assert.equal(findBrew('darwin', has([]), '/usr/bin'), null)
  assert.equal(findBrew('linux', has([BREW]), '/usr/bin'), null)
})

test('the install terminal runs Homebrew by its full path', async () => {
  const [mac] = tmuxInstallTerminalCommands('darwin', BREW)
  assert.equal(mac.cmd, 'osascript')
  assert.equal(mac.args[3], `tell application "Terminal" to do script "'${BREW}' install tmux"`)

  const tried = []
  await openTmuxInstallTerminal(BREW, 'darwin', async (command) => { tried.push(command.cmd) })
  assert.deepEqual(tried, ['osascript'])
  await assert.rejects(
    openTmuxInstallTerminal(BREW, 'darwin', async () => { throw new Error('not allowed') }),
    /not allowed/
  )
})
