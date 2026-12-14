import test from 'node:test'
import assert from 'node:assert/strict'
import {
  findBrew,
  openTmuxInstallTerminal,
  parseTmuxPromptAnswer,
  promptTmuxInstall,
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

function promptDeps(overrides = {}) {
  const calls = { asked: [], logs: [], installs: [], dismissed: 0 }
  const deps = {
    platform: 'darwin',
    interactive: true,
    hasTmux: () => false,
    findBrew: () => BREW,
    dismissed: () => false,
    dismiss: () => { calls.dismissed += 1 },
    ask: async (question) => { calls.asked.push(question); return '' },
    log: (message) => { calls.logs.push(message) },
    installWithBrew: (brew) => { calls.installs.push(brew); return 0 },
    ...overrides,
  }
  return { deps, calls }
}

test('answers: Enter and y install, d / 不再提示 / never dismiss, anything else skips', () => {
  for (const input of ['', '  ', 'y', 'Y', 'yes']) assert.equal(parseTmuxPromptAnswer(input), 'yes')
  for (const input of ['d', 'D', '不再提示', 'never']) assert.equal(parseTmuxPromptAnswer(input), 'never')
  for (const input of ['n', 'no', 'later', '?']) assert.equal(parseTmuxPromptAnswer(input), 'no')
})

test('the prompt is skipped without a terminal, on Windows, once dismissed, or with tmux', async () => {
  for (const overrides of [
    { interactive: false },
    { platform: 'win32' },
    { dismissed: () => true },
    { hasTmux: () => true },
  ]) {
    const { deps, calls } = promptDeps(overrides)
    assert.equal(await promptTmuxInstall(deps), 'skipped')
    assert.deepEqual(calls.asked, [])
    assert.deepEqual(calls.installs, [])
  }
})

test('yes installs with Homebrew in this terminal', async () => {
  const { deps, calls } = promptDeps()
  assert.equal(await promptTmuxInstall(deps), 'installed')
  assert.deepEqual(calls.asked, ['要安裝 tmux 嗎？[Y/n/d=不再提示] '])
  assert.deepEqual(calls.installs, [BREW])
  assert.equal(calls.dismissed, 0)
})

test('a failed install says how to retry and does not stop VibeFlow', async () => {
  const { deps, calls } = promptDeps({ installWithBrew: () => 1 })
  assert.equal(await promptTmuxInstall(deps), 'failed')
  assert.match(calls.logs.at(-1), /brew install tmux/)
})

test('no skips this time only; d stores the dismissal', async () => {
  const declined = promptDeps({ ask: async () => 'n' })
  assert.equal(await promptTmuxInstall(declined.deps), 'declined')
  assert.equal(declined.calls.dismissed, 0)
  assert.deepEqual(declined.calls.installs, [])

  const never = promptDeps({ ask: async () => 'd' })
  assert.equal(await promptTmuxInstall(never.deps), 'dismissed')
  assert.equal(never.calls.dismissed, 1)
  assert.deepEqual(never.calls.installs, [])
})

test('without Homebrew, or on Linux, yes prints how to install instead', async () => {
  const mac = promptDeps({ findBrew: () => null })
  assert.equal(await promptTmuxInstall(mac.deps), 'hint')
  assert.match(mac.calls.logs.at(-1), /https:\/\/brew\.sh/)
  assert.deepEqual(mac.calls.installs, [])

  const linux = promptDeps({ platform: 'linux' })
  assert.equal(await promptTmuxInstall(linux.deps), 'hint')
  assert.match(linux.calls.logs.at(-1), /sudo apt install tmux/)
  assert.deepEqual(linux.calls.installs, [])
})
