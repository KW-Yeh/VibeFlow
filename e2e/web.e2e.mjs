// End-to-end: the Web UI's main flow against a real core host, driven by
// Playwright, with a fake agent CLI in place of claude.
//
//   npm run build:web && npm run test:e2e
//
// The GitHub CLI is replaced too (e2e/fake-gh.mjs), so the work-item view
// runs on fixed Issues/PRs without the network — on macOS and Linux only: core
// spawns `gh` without a shell, which on Windows resolves only .exe/.com, so a
// script on PATH cannot stand in for the runner's own gh.exe.
//
// Uses a browser that is already installed (Edge on Windows, Chrome
// elsewhere) through playwright-core, so no browser download is needed.
// Override with VIBEFLOW_E2E_BROWSER=<channel> or
// VIBEFLOW_E2E_EXECUTABLE=<path>. Skipped when no browser can be launched.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { makeRepo, git } from '../test/support/repo.mjs'
import { miniTheme } from '../test/support/habitat.mjs'
import { MODEL_FILES, PNG, TABLE } from '../test/support/model-files.mjs'
import { makeTmpDirSync } from '../test/support/tmp.mjs'
import { createCore } from '../packages/core/src/service.ts'
import { EventBus } from '../packages/core/src/events.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { getStore, getStorePath, setBoard } from '../packages/core/src/store.ts'
import { applyScore, readLedger, tastePaths, writeLedger } from '../packages/core/src/taste/ledger.ts'
import { startWebServer } from '../packages/core/src/web-server.ts'
import { executorSessionId } from '../packages/core/src/launch.ts'
import { agentArtifactsPath } from '../packages/core/src/artifacts.ts'
import { claudeProjectDir } from '../packages/core/src/progress-tracker.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const webDir = path.join(root, 'app')

// The app's selects are listboxes: the value sits on the trigger, and the
// options exist only while the popup is open.
const selectValue = (trigger) => trigger.getAttribute('data-value')
async function chooseOption(trigger, value) {
  await trigger.click()
  const listbox = trigger.page().getByRole('listbox')
  // JSON quoting doubles backslashes, which CSS reads back as literal ones (Windows paths).
  await listbox.locator(`[role="option"][data-value=${JSON.stringify(value)}]`).click()
  await listbox.waitFor({ state: 'detached' })
}
async function readOptions(trigger) {
  await trigger.click()
  const listbox = trigger.page().getByRole('listbox')
  await listbox.waitFor()
  const options = await listbox.getByRole('option').evaluateAll((nodes) =>
    nodes.map((node) => ({ value: node.dataset.value, text: node.textContent }))
  )
  await trigger.page().keyboard.press('Escape')
  await listbox.waitFor({ state: 'detached' })
  return options
}

/**
 * The fake agent: announce, change a file, then echo what the user types.
 * `-p` is the host asking for the model catalog at startup instead.
 */
const FAKE_AGENT = `#!/bin/sh
if [ "$1" = "-p" ]; then NODE_OPTIONS= exec "${process.execPath}" "${path.join(root, 'e2e', 'fake-claude-print.mjs')}" "$@"; fi
if [ -n "$VIBEFLOW_CANVAS_KEY" ]; then NODE_OPTIONS= exec "${process.execPath}" "${path.join(root, 'e2e', 'fake-canvas-agent.mjs')}" "$@"; fi
case "$PWD" in */agent-server/agents/*|*/habitat/themes/*|*/habitat/workshop) NODE_OPTIONS= exec "${process.execPath}" "${path.join(root, 'e2e', 'fake-habitat-agent.mjs')}" "$@";; esac
if [ -n "$FAKE_AGENT_ARGV_LOG" ]; then { echo '=== launch'; printf '%s\\n' "$@"; echo '=== end'; } >> "$FAKE_AGENT_ARGV_LOG"; fi
echo "fake-claude ready"
echo 'cjk-row:你「你」你「你」你「你」你「你」你「你」你「你」'
echo 'cjk-row:xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
echo "https://example.com/plain-link，後面接全型字。"
printf '\\033]8;;https://example.com/osc-link\\033\\\\OSC link\\033]8;;\\033\\\\\\n'
echo "written by the fake agent" > fake-agent-output.txt
echo 'relative ./preview-relative.svg'
echo '~/preview-image.svg'
echo '"~/preview notes.md"'
echo '~/preview-missing.txt'
echo '~/preview-report.pdf'
echo '~/preview-long-directory/another-long-directory/and-one-more-long-directory/preview-wrapped-image.png'
while read -r line; do
  if [ "$line" = "spanning-paths" ]; then
    echo '~/preview shots/agent shot.png is ready'
    printf '~/preview-hard-wrap/agent-wra\\n  pped.png done\\n'
  fi
  if [ "$line" = "broken-url" ]; then
    cols=$(stty size | cut -d' ' -f2)
    printf "%*shttps://example.com/\\n  pull/broken-link，後面接全型字。\\n" "$((cols - 20))" ""
  fi
  echo "got:$line"
done
`

/**
 * Puts the fake `claude`, and a `codex` that is not there, in `dir`. Terminals run them
 * through sh; on Windows core also starts them through cmd.exe (the model catalog, a
 * commit message), which passes over a file without an extension and would run the
 * person's real CLI, so each gets a .cmd for those `-p` calls too.
 */
function installFakeAgents(dir) {
  fs.writeFileSync(path.join(dir, 'claude'), FAKE_AGENT, { mode: 0o755 })
  fs.writeFileSync(path.join(dir, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
  if (process.platform !== 'win32') return
  fs.writeFileSync(path.join(dir, 'claude.cmd'), `@set NODE_OPTIONS=\r\n@"${process.execPath}" "${path.join(root, 'e2e', 'fake-claude-print.mjs')}" %*\r\n`)
  fs.writeFileSync(path.join(dir, 'codex.cmd'), '@exit /b 1\r\n')
}

/** A page with the Done column open: it starts as a narrow strip, which hides the cards most flows look at. */
async function openPage(browser, options) {
  const page = await browser.newPage(options)
  await page.addInitScript(() => window.localStorage.setItem('vibeflow:done-collapsed', 'false'))
  return page
}

/** VibeFlow opens on the factory; a flow that starts on the board asks for it. */
function boardUrl(address) {
  const url = new URL(address)
  url.searchParams.set('view', 'board')
  return url.href
}

/** A tab by the start of its name, which a waiting count may follow. */
const tabNamed = (page, name) => page.getByRole('tab', { name: new RegExp(`^${name}`) }).filter({ visible: true })

/** Pages other than the first three live under 更多. */
async function goMore(page, label) {
  await page.locator('[role="tab"][aria-haspopup="menu"]').filter({ visible: true }).click()
  const { left, right } = await page.getByRole('menu', { name: '更多', exact: true }).filter({ visible: true }).evaluate((menu) => menu.getBoundingClientRect().toJSON())
  assert.ok(left >= 0 && right <= page.viewportSize().width, `更多 runs off a ${page.viewportSize().width}px screen: ${left} to ${right}`)
  await page.getByRole('menuitem', { name: new RegExp(`^${label}`) }).click()
}

/** The 更多 menu's entries, read with the menu open and closed again. */
async function moreEntries(page) {
  const trigger = page.locator('[role="tab"][aria-haspopup="menu"]').filter({ visible: true })
  await trigger.click()
  const entries = await page.getByRole('menuitem').filter({ visible: true }).allTextContents()
  await page.keyboard.press('Escape')
  return entries
}

async function launchBrowser(args = []) {
  const channel =
    process.env.VIBEFLOW_E2E_BROWSER ?? (process.platform === 'win32' ? 'msedge' : 'chrome')
  const executablePath = process.env.VIBEFLOW_E2E_EXECUTABLE
  const tmp = makeTmpDirSync('vf-browser-')
  const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp }
  try {
    return await chromium.launch(executablePath ? { executablePath, env, args } : { channel, env, args })
  } catch (err) {
    return { error: err }
  }
}

function waitForLock(storeDir, timeoutMs = 30_000) {
  const file = path.join(storeDir, 'core.lock')
  const deadline = Date.now() + timeoutMs
  return new Promise((resolve, reject) => {
    const tick = () => {
      try {
        const lock = JSON.parse(fs.readFileSync(file, 'utf8'))
        if (lock.port) return resolve(lock)
      } catch {}
      if (Date.now() > deadline) return reject(new Error('host did not start'))
      setTimeout(tick, 200)
    }
    tick()
  })
}

async function eventually(check, what, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (!(await check())) {
    if (Date.now() > deadline) assert.fail(`timed out waiting: ${typeof what === 'function' ? what() : what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** The factory never scrolls sideways, whatever is open (factory-autopilot AC-12). */
async function assertFactoryFits(page) {
  const { width, height } = page.viewportSize()
  for (const w of [375, 768, 1440]) {
    await page.setViewportSize({ width: w, height: 900 })
    await page.waitForTimeout(150)
    const wide = await page.evaluate(() => {
      const visible = (el) => el.getClientRects().length > 0
      const roots = [document.scrollingElement, ...document.querySelectorAll('[data-canvas-header], [data-canvas-page], main[aria-label="流程設定"], [data-canvas-drawer] .overflow-y-auto')]
      return roots.filter((el) => visible(el) && el.scrollWidth > el.clientWidth + 1).map((el) => `${el.tagName} ${el.getAttribute('aria-label') ?? el.className} ${el.scrollWidth}>${el.clientWidth}`)
    })
    assert.deepEqual(wide, [], `no sideways scroll at ${w}px`)
  }
  await page.setViewportSize({ width, height })
}

/** Only a terminal on screen: another card's stays mounted while hidden, and keys typed before this one attaches are lost. */
async function waitForTerminal(page, needle, timeout = 30_000) {
  try {
    await page.waitForFunction(
      (n) => Array.from(document.querySelectorAll('.xterm-rows')).some((r) => r.getClientRects().length > 0 && r.textContent.includes(n)),
      needle,
      { timeout }
    )
  } catch (err) {
    // What the terminals did show tells a lost key from an agent that never started.
    const seen = await page.evaluate(() => ({
      typing: document.activeElement?.className,
      terminals: Array.from(document.querySelectorAll('.xterm-rows'), (r) => ({
        shown: r.getClientRects().length > 0,
        rows: Array.from(r.children, (row) => row.textContent.trimEnd()).filter(Boolean).slice(-12),
      })),
    })).catch(() => null)
    throw new Error(`no ${JSON.stringify(needle)} in a terminal: ${JSON.stringify(seen, null, 1)}`, { cause: err })
  }
}

/** The edit sheet fills its fields after it opens, so read the title once it has landed. */
async function waitForSheetTitle(page, dialogName, title) {
  const input = page.getByRole('dialog', { name: dialogName }).getByLabel('任務標題')
  let value = await input.inputValue()
  for (let attempt = 0; value !== title && attempt < 50; attempt++) {
    await page.waitForTimeout(100)
    value = await input.inputValue()
  }
  assert.equal(value, title)
}

/** Hover targets are only stable once the terminal's debounced refit after a viewport change has landed. */
async function waitForTerminalLayout(page) {
  await page.evaluate(() => new Promise((resolve) => {
    let last = ''
    let since = performance.now()
    const tick = () => {
      const size = [...document.querySelectorAll('.xterm-screen')].map((el) => `${el.clientWidth}x${el.clientHeight}`).join()
      if (size !== last) { last = size; since = performance.now() }
      if (performance.now() - since > 500) resolve(); else requestAnimationFrame(tick)
    }
    tick()
  }))
}

/** One rendered row: a label split by a wrap would otherwise match the whole terminal and hover its empty middle. */
const terminalRow = (page, label) => page.locator('.xterm-rows:visible > div').filter({ hasText: label }).first()

async function clickTerminalFile(page, label, target = label) {
  const row = terminalRow(page, label)
  await row.scrollIntoViewIfNeeded()
  const box = await row.boundingBox()
  assert.ok(box, `${label} is visible`)
  const x = box.x + Math.min(20, box.width / 2)
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.waitForFunction((expected) => [...document.querySelectorAll('.xterm')].some((term) => term.title === expected), target)
  await page.mouse.click(x, y)
  await page.getByRole('dialog', { name: '檔案預覽' }).waitFor()
}

/** A relative name is highlighted but neither titled nor opened: its cwd is a guess. */
async function clickRelativeTerminalFile(page, label) {
  const row = terminalRow(page, label)
  await row.scrollIntoViewIfNeeded()
  const box = await row.boundingBox()
  assert.ok(box, `${label} is visible`)
  const x = box.x + Math.min(20, box.width / 2)
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.click(x, y)
  await page.waitForTimeout(500)
  assert.equal(await page.getByRole('dialog', { name: '檔案預覽' }).count(), 0, `${label} opens nothing`)
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('.xterm')].every((term) => !term.title)), `${label} shows no link title`)
}

const PREVIEW_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="240" viewBox="0 0 480 240"><rect width="480" height="240" rx="16" fill="#1e293b"/><circle cx="90" cy="120" r="48" fill="#38bdf8"/><text x="160" y="115" fill="white" font-family="sans-serif" font-size="26">Terminal preview</text><text x="160" y="150" fill="#94a3b8" font-family="sans-serif" font-size="16">Local image opened in VibeFlow</text></svg>'
const PREVIEW_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64')

const canFakeGh = process.platform !== 'win32'
const hasWeb = fs.existsSync(path.join(webDir, 'home', 'index.html'))

/** Windows keeps a folder locked until the processes the host started in it have exited, which outlives teardown by a moment. */
const removeDir = (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10 })

test('Web UI: create, start, type, diff, approve, finish', { skip: !hasWeb && 'run npm run build:web first', timeout: 180_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) {
    t.skip(`no browser: ${browser.error.message.split('\n')[0]}`)
    return
  }
  t.after(() => browser.close())

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-e2e-'))
  const storeDir = path.join(tmp, 'store')
  const workstation = path.join(tmp, 'ws')
  const fakeBin = path.join(tmp, 'bin')
  // A private HOME: the user's shell rc cannot reorder PATH, and nothing
  // touches their real ~/.claude.
  const home = path.join(tmp, 'home')
  // Every launch of the fake agent appends its arguments here.
  const argvLog = path.join(tmp, 'agent-argv.log')
  fs.writeFileSync(argvLog, '')
  for (const d of [storeDir, workstation, fakeBin, home]) fs.mkdirSync(d, { recursive: true })
  installFakeAgents(fakeBin)
  if (canFakeGh) {
    fs.writeFileSync(
      path.join(fakeBin, 'gh'),
      `#!/bin/sh\nexec "${process.execPath}" "${path.join(root, 'e2e', 'fake-gh.mjs')}" "$@"\n`,
      { mode: 0o755 }
    )
  }
  fs.writeFileSync(
    path.join(storeDir, 'vibeflow-state.json'),
    JSON.stringify({
      version: 4,
      projectPath: null,
      board: { backlog: [], in_progress: [], done: [] },
      settings: { autoMode: true, workstationPath: workstation },
    })
  )
  const { projectPath, remotePath, cleanup } = await makeRepo({ withRemote: true })

  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const host = spawn(
    process.execPath,
    [
      '--experimental-strip-types',
      '--no-warnings',
      '--import',
      pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href,
      path.join(root, 'packages', 'cli', 'src', 'bin.ts'),
      '--store-path',
      storeDir,
      '--backend',
      'pty',
      '--no-open',
    ],
    {
      env: {
        ...process.env,
        [pathKey]: `${fakeBin}${path.delimiter}${process.env[pathKey]}`,
        HOME: home,
        USERPROFILE: home, // os.homedir() on Windows, which is what `~/` resolves against
        VIBEFLOW_WEB_DIR: webDir,
        FAKE_AGENT_ARGV_LOG: argvLog,
        TYPESAFE_API_KEY: '', // exercise the visible CLI-default fallback
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  )
  let hostLog = ''
  host.stdout.on('data', (d) => (hostLog += d))
  host.stderr.on('data', (d) => (hostLog += d))
  t.after(async () => {
    host.kill()
    await cleanup()
    await removeDir(tmp)
  })

  const lock = await waitForLock(storeDir)
  const base = `http://127.0.0.1:${lock.port}`
  const page = await openPage(browser)
  await page.goto(`${base}/home/?token=${encodeURIComponent(lock.token)}`)
  assert.equal(new URL(page.url()).search, '', 'the token leaves the address bar')
  // No side menu: the tab row switches pages and holds settings and new task.
  await page.getByRole('tab', { name: '看板' }).first().waitFor()
  assert.ok(!(await moreEntries(page)).some((entry) => entry.startsWith('Agent') && !entry.startsWith('Agent 棲地')), 'the removed Agent page has no entry')
  assert.equal(await page.locator('aside').filter({ has: page.getByRole('img', { name: 'VibeFlow' }) }).count(), 0)
  await goMore(page, '收件匣')
  assert.equal(await page.getByRole('tab', { name: '收件匣' }).last().getAttribute('aria-selected'), 'true')
  await page.getByRole('tab', { name: '看板' }).last().click()
  await page.locator('section[data-column="backlog"]').waitFor()
  // Every header carries the plan usage glance; its panel has both CLIs.
  const usage = page.getByRole('button', { name: /^方案額度/ }).filter({ visible: true })
  for (const [agent, name, other] of [['claude', 'Claude Code', 'Codex'], ['codex', 'Codex', 'Claude Code']]) {
    const cell = usage.locator(`[data-agent="${agent}"]`)
    await cell.hover()
    const hint = cell.locator('span[aria-hidden]')
    await page.waitForFunction((el) => getComputedStyle(el).opacity === '1', await hint.elementHandle())
    const text = (await hint.innerText()).trim()
    assert.ok(text.startsWith(name) && !text.includes(other), `${agent} hint: ${text}`)
  }
  await usage.click()
  const usagePanel = page.getByRole('dialog', { name: '方案額度' })
  await usagePanel.getByRole('region', { name: 'Claude Code' }).waitFor()
  await usagePanel.getByRole('region', { name: 'Codex' }).waitFor()
  await page.keyboard.press('Escape')
  await usagePanel.waitFor({ state: 'detached' })
  const sidebar = { getByRole: (role, { name }) => tabNamed(page, name) }

  if (canFakeGh) {
    // Models: the host asked the (fake) claude CLI at startup; the picker
    // offers what it answered, and codex falls back without a CLI.
    await page.waitForFunction(async () => {
      const [claude, codex] = await Promise.all([
        window.vibeflow.listAgentModels('claude'),
        window.vibeflow.listAgentModels('codex'),
      ])
      return claude.source === 'claude-cli' && !codex.pending
    }, null, { timeout: 20_000, polling: 250 })
    const codex = await page.evaluate(() => window.vibeflow.listAgentModels('codex'))
    assert.notEqual(codex.source, 'codex-app-server')
    // The page may have mounted before the host finished warming the catalog.
    // Reload after the bridge reports the ready list so the picker reads it.
    await page.reload()
    await page.getByRole('button', { name: '新增任務' }).filter({ visible: true }).first().click()
    const modelSelect = page.locator('button[name="agent-model"]')
    const hasFable = (options) => options.some((option) => option.text.includes('Fable 5.1'))
    if (!hasFable(await readOptions(modelSelect))) {
      // If the picker first read fallback models, changing agents asks core
      // again after the catalog has finished warming.
      const agentSelect = page.locator('button[name="agent-agent-cli"]')
      await chooseOption(agentSelect, 'codex')
      await chooseOption(agentSelect, 'claude')
    }
    let modelOptions = await readOptions(modelSelect)
    for (let attempt = 0; !hasFable(modelOptions) && attempt < 40; attempt++) {
      await page.waitForTimeout(250)
      modelOptions = await readOptions(modelSelect)
    }
    assert.ok(hasFable(modelOptions), 'the model picker lists the catalog')
    assert.equal(modelOptions.filter((option) => option.value === 'default').length, 0)
    assert.equal(await selectValue(modelSelect), '', 'a new card leaves its model to Jev')
    assert.equal(modelOptions.find((option) => option.value === '')?.text, '未指定（由 Jev 選擇，沒有金鑰時用 CLI 預設模型）')
    assert.equal(await selectValue(page.locator('button[name="task-effort"]')), 'auto')
    await page.getByRole('dialog', { name: '新增任務' }).getByRole('button', { name: '取消' }).click()
    await page.getByRole('dialog', { name: '新增任務' }).waitFor({ state: 'detached' })
  }

  // Create: the tab row's button opens the dialog; typed project path (the browser
  // has no folder dialog), title.
  await page.getByRole('button', { name: '新增任務' }).filter({ visible: true }).first().click()
  const newTask = page.getByRole('dialog', { name: '新增任務' })
  await newTask.getByLabel('輸入專案資料夾路徑').fill(projectPath)
  await newTask.getByLabel('輸入專案資料夾路徑').press('Enter')
  await newTask.getByLabel('任務標題').fill('E2E card')
  await newTask.getByRole('button', { name: '建立任務' }).click()
  await newTask.waitFor({ state: 'detached' })
  // A new Backlog card stays on the board: only running cards open in the workspace.
  await page.getByRole('button', { name: '開啟任務：E2E card', exact: true }).waitFor()
  assert.equal(await sidebar.getByRole('button', { name: '看板' }).getAttribute('aria-selected'), 'true')
  assert.equal(new URL(page.url()).searchParams.get('view'), 'board')

  // The card's extra shell is independent of its not-yet-provisioned worktree.
  await page.getByRole('button', { name: '在專案目錄開啟 Terminal：E2E card' }).click()
  await page.waitForFunction(() => document.activeElement?.classList.contains('xterm-helper-textarea'))
  await page.locator('.xterm-helper-textarea:visible').last().focus()
  await page.keyboard.type('pwd > vf-grid-pwd.txt')
  await page.keyboard.press('Enter')
  for (let attempt = 0; !fs.existsSync(path.join(projectPath, 'vf-grid-pwd.txt')) && attempt < 50; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.ok(fs.existsSync(path.join(projectPath, 'vf-grid-pwd.txt')), 'the shell wrote in the project root')
  await page.getByRole('button', { name: /關閉 Terminal/ }).click()
  await page.getByRole('dialog', { name: '關閉 Terminal' }).getByRole('button', { name: '確認關閉' }).click()

  // Start: the Backlog card's sheet starts it on the board; core builds the
  // launch and the fake agent runs in the worktree, shown in the workspace.
  await page.getByRole('tab', { name: '看板' }).click()
  await page.getByRole('button', { name: '開啟任務：E2E card', exact: true }).click()
  const startSheet = page.getByRole('dialog', { name: '編輯任務' })
  await startSheet.getByRole('button', { name: '開始', exact: true }).click()
  await startSheet.waitFor({ state: 'detached' })
  assert.equal(await sidebar.getByRole('button', { name: '看板' }).getAttribute('aria-selected'), 'true')
  await sidebar.getByRole('button', { name: '任務詳情' }).click()
  await page.locator('.xterm').first().waitFor({ state: 'visible' })
  await waitForTerminal(page, 'fake-claude ready')
  // Both rows span 56 cells, so CJK beside brackets must render as wide as ASCII.
  // On the macOS runner the first measurement has come out one cell short
  // (v4.11.79 CI); the trimming regression this guards never converges.
  const rowWidths = () => page.evaluate(() =>
    ['cjk-row:你', 'cjk-row:x'].map((prefix) => {
      const row = [...document.querySelectorAll('.xterm-rows > div')].find((el) => el.textContent.startsWith(prefix))
      if (!row) return null
      const range = document.createRange()
      range.selectNodeContents(row)
      return range.getBoundingClientRect().width
    })
  )
  // On the Windows runner a row has been missing between two paints (fix/e2e-argv-log CI).
  const settled = ([cjk, ascii]) => cjk !== null && ascii !== null && Math.abs(cjk - ascii) <= 2
  let widths = await rowWidths()
  const firstWidths = widths
  for (let i = 0; i < 50 && !settled(widths); i += 1) {
    await page.waitForTimeout(100)
    widths = await rowWidths()
  }
  if (!settled(firstWidths)) console.log(`# CJK row first measured ${firstWidths[0]}px vs ASCII ${firstWidths[1]}px`)
  assert.ok(settled(widths), `CJK row ${widths[0]}px matches ASCII row ${widths[1]}px`)
  // The started card joins the running list; leaving for the board and coming
  // back keeps the same terminal on screen.
  const runningList = page.getByRole('navigation', { name: '進行中的任務' })
  await runningList.getByRole('button', { name: /E2E card/ }).waitFor()
  await sidebar.getByRole('button', { name: '看板' }).click()
  await page.locator('.xterm').first().waitFor({ state: 'hidden' })
  await page.getByText('Jev：CLI 預設模型 · 模型預設 effort').first().waitFor()
  await sidebar.getByRole('button', { name: '任務詳情' }).click()
  await page.locator('.xterm').first().waitFor({ state: 'visible' })
  await waitForTerminal(page, 'fake-claude ready')
  const routedState = await page.evaluate(() => window.vibeflow.getState())
  assert.equal(routedState.board.in_progress[0]?.effort, 'auto')
  assert.equal(routedState.board.in_progress[0]?.model, undefined)
  assert.equal(routedState.board.in_progress[0]?.jevRoute?.status, 'fallback')
  assert.match(routedState.board.in_progress[0]?.jevRoute?.reason ?? '', /TYPESAFE_API_KEY/)

  // Only absolute paths open; `~/` keeps the labels short and resolves to the host's private HOME.
  const previewTask = routedState.board.in_progress[0]
  fs.writeFileSync(path.join(previewTask.worktreePath, 'preview-relative.svg'), PREVIEW_SVG)
  fs.writeFileSync(path.join(home, 'preview-image.svg'), PREVIEW_SVG)
  fs.writeFileSync(path.join(home, 'preview notes.md'), '# Terminal preview\n\nReadable markdown.\n<script>window.previewUnsafe = true</script>')
  fs.writeFileSync(path.join(home, 'preview-report.pdf'), '%PDF-1.7')
  const wrappedPath = '~/preview-long-directory/another-long-directory/and-one-more-long-directory/preview-wrapped-image.png'
  fs.mkdirSync(path.dirname(path.join(home, wrappedPath.slice(2))), { recursive: true })
  fs.writeFileSync(path.join(home, wrappedPath.slice(2)), PREVIEW_PNG)
  const fileDialog = page.getByRole('dialog', { name: '檔案預覽' })
  await clickRelativeTerminalFile(page, './preview-relative.svg')
  await clickTerminalFile(page, '~/preview-image.svg')
  await fileDialog.locator('img').waitFor()
  await page.waitForFunction(() => document.querySelector('[role="dialog"] img')?.naturalWidth === 480)
  const zoom = fileDialog.getByRole('slider')
  const beforeZoom = await zoom.inputValue()
  await zoom.focus()
  await page.keyboard.press('ArrowRight')
  assert.notEqual(await zoom.inputValue(), beforeZoom)
  await page.keyboard.press('Escape')
  await fileDialog.waitFor({ state: 'detached' })
  await clickTerminalFile(page, '"~/preview notes.md"', '~/preview notes.md')
  await fileDialog.getByRole('heading', { name: 'Terminal preview' }).waitFor()
  assert.equal(await page.evaluate(() => window.previewUnsafe), undefined)
  await page.keyboard.press('Escape')
  await clickTerminalFile(page, '~/preview-missing.txt')
  await fileDialog.getByRole('alert').filter({ hasText: '找不到' }).waitFor()
  await page.keyboard.press('Escape')
  await clickTerminalFile(page, '~/preview-report.pdf')
  await fileDialog.getByText(/此格式無法/).waitFor()
  await fileDialog.getByRole('button', { name: '用系統程式開啟' }).waitFor()
  await page.keyboard.press('Escape')
  await clickTerminalFile(page, '~/preview-long-directory/', wrappedPath)
  await fileDialog.locator('img').waitFor()
  await page.keyboard.press('Escape')

  // Both printed URLs and OSC 8 hyperlinks open safely in a new tab.
  await waitForTerminal(page, 'https://example.com/plain-link')
  for (const [text, url] of [
    ['https://example.com/plain-link', 'https://example.com/plain-link'],
    ['OSC link', 'https://example.com/osc-link'],
  ]) {
    const link = page.locator('.xterm-rows').getByText(text, { exact: false }).first()
    const box = await link.boundingBox()
    assert.ok(box, `${text} is visible in the terminal`)
    const x = box.x + Math.min(box.width / 2, 24)
    const y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.waitForFunction((expected) => document.querySelector('.xterm')?.title === expected, url)
    const popupPromise = page.waitForEvent('popup')
    await page.mouse.click(x, y)
    const popup = await popupPromise
    assert.equal(popup.url(), url)
    assert.equal(await popup.evaluate(() => window.opener), null)
    await popup.close()
  }

  // Type: keystrokes go over the WebSocket into the pty.
  await page.locator('.xterm-helper-textarea').first().focus()
  await page.keyboard.type('hello-e2e')
  await page.keyboard.press('Enter')
  await waitForTerminal(page, 'got:hello-e2e')
  // Unquoted spaces and agent-inserted line breaks link once the joined file exists.
  await page.keyboard.type('spanning-paths')
  await page.keyboard.press('Enter')
  await waitForTerminal(page, 'got:spanning-paths')
  for (const file of ['preview shots/agent shot.png', 'preview-hard-wrap/agent-wrapped.png']) {
    fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true })
    fs.writeFileSync(path.join(home, file), PREVIEW_PNG)
  }
  for (const [label, target] of [
    ['~/preview shots/agent', '~/preview shots/agent shot.png'],
    ['~/preview-hard-wrap/agent-wra', '~/preview-hard-wrap/agent-wrapped.png'],
    ['pped.png done', '~/preview-hard-wrap/agent-wrapped.png'],
  ]) {
    await clickTerminalFile(page, label, target)
    await fileDialog.locator('img').waitFor()
    await page.keyboard.press('Escape')
  }

  // A URL broken at the last column, the way an agent's renderer does it, is one link from either row.
  if (process.platform !== 'win32') {
    await page.keyboard.type('broken-url')
    await page.keyboard.press('Enter')
    await waitForTerminal(page, 'got:broken-url')
    const box = await terminalRow(page, 'pull/broken-link').boundingBox()
    const row = box.height
    for (const [x, y] of [[box.x + 40, box.y + row / 2], [box.x + box.width - 30, box.y - row / 2]]) {
      await page.mouse.move(x, y)
      await page.waitForFunction(() => document.querySelector('.xterm')?.title === 'https://example.com/pull/broken-link')
    }
  }

  // The preview fits every width. Narrowing the window re-wraps what the terminal
  // already printed (ConPTY hard-wraps it on Windows), so no link lookup follows.
  await clickTerminalFile(page, '~/preview-image.svg')
  await page.waitForFunction(() => document.querySelector('[role="dialog"] img')?.naturalWidth === 480)
  const evidence = process.env.VIBEFLOW_E2E_ARTIFACTS
  if (evidence) fs.mkdirSync(evidence, { recursive: true })
  for (const width of [375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    await page.waitForFunction(() => {
      const dialog = document.querySelector('[role="dialog"]')
      const box = dialog.getBoundingClientRect()
      return box.x >= 0 && box.right <= innerWidth && dialog.scrollWidth <= dialog.clientWidth && getComputedStyle(dialog).opacity === '1' && getComputedStyle(dialog).transform === 'none'
    })
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    if (evidence) await page.screenshot({ path: path.join(evidence, `a7-terminal-file-preview-${width}.png`) })
  }
  await page.keyboard.press('Escape')
  await fileDialog.waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await waitForTerminalLayout(page)

  // A reload opens the running agent again: same process, its output replayed.
  await page.reload()
  await sidebar.getByRole('button', { name: '任務詳情' }).click()
  await runningList.getByRole('button', { name: /E2E card/ }).click()
  await waitForTerminal(page, 'got:spanning-paths')
  await page.locator('.xterm-helper-textarea').first().focus()
  await page.keyboard.type('after-reload')
  await page.keyboard.press('Enter')
  await waitForTerminal(page, 'got:after-reload')

  // Diff: the file the agent wrote shows up.
  await page.getByRole('tab', { name: 'Git diff' }).click()
  await page.getByText('fake-agent-output.txt').first().waitFor({ timeout: 20_000 })

  // Inspector: fold it into the rail, reopen Git diff as a drawer, pin it back.
  const asideSplitter = page.getByRole('separator', { name: '調整終端機與側邊面板的寬度' })
  await page.getByRole('button', { name: '收合側欄' }).click()
  await asideSplitter.waitFor({ state: 'detached' })
  await page.getByRole('tab', { name: /Git diff/ }).click()
  await page.getByText('fake-agent-output.txt').first().waitFor()
  await page.getByRole('button', { name: '固定側欄' }).click()
  await asideSplitter.waitFor()

  // Approve over the same bridge the UI uses: commit + push to origin.
  const state = await page.evaluate(() => window.vibeflow.getState())
  const task = state.board.in_progress[0]
  assert.ok(task, 'the started card is In Progress')
  const approved = await page.evaluate((id) => window.vibeflow.approve(id, 'e2e: fake agent change'), task.id)
  assert.equal(approved.result.pushed, true, JSON.stringify(approved.result))
  assert.match(await git(remotePath, 'log', '--oneline', task.branch), /e2e: fake agent change/)

  // Diff grouped by commit: the approved commit lists its file; the choice survives a reload.
  await page.getByRole('radio', { name: '依 commit' }).click()
  await page.getByRole('button', { name: 'e2e: fake agent change' }).click({ timeout: 20_000 })
  await page.getByTitle('檢視 fake-agent-output.txt 的 diff').waitFor()
  await page.reload()
  await runningList.getByRole('button', { name: /E2E card/ }).click()
  await page.getByRole('tab', { name: /Git diff/ }).click()
  assert.equal(await page.getByRole('radio', { name: '依 commit' }).getAttribute('aria-checked'), 'true')
  await page.getByRole('radio', { name: '全部' }).click()

  // The toolbar is the card title, 完成 and ⋯; nothing is pushed out of reach at the default window size.
  const toolbarFit = await page.getByRole('button', { name: '更多動作' }).filter({ visible: true }).evaluate((button) => {
    const bar = button.closest('div.border-b')
    const box = bar.getBoundingClientRect()
    const clipped = [...bar.querySelectorAll('button')]
      .filter((control) => {
        const rect = control.getBoundingClientRect()
        return rect.left < box.left - 0.5 || rect.right > box.right + 0.5
      })
      .map((control) => control.getAttribute('aria-label') ?? control.textContent.trim())
    return { overflow: bar.scrollWidth - bar.clientWidth, clipped }
  })
  assert.deepEqual(toolbarFit, { overflow: 0, clipped: [] }, 'every terminal toolbar control stays inside the toolbar at 1280 wide')
  assert.equal(await page.getByRole('heading', { name: 'E2E card', level: 1 }).filter({ visible: true }).count(), 1, 'the toolbar names the card')

  // New session: holding the button swaps the agent for a fresh one whose first
  // message is a brief of the card's state, not the old conversation.
  // Only launches the fake agent has finished logging: it writes one argument per line.
  const launches = () => fs.readFileSync(argvLog, 'utf8').split('=== launch\n').slice(1).filter((entry) => entry.includes('=== end\n'))
  const launchedBefore = launches().length
  const runBefore = (await page.evaluate(() => window.vibeflow.getState())).board.in_progress[0].runId
  await page.getByRole('button', { name: '更多動作' }).filter({ visible: true }).click()
  await page.getByRole('menuitem', { name: /新 session 接續/ }).click({ delay: 1500 })
  for (let attempt = 0; launches().length === launchedBefore && attempt < 100; attempt++) await page.waitForTimeout(100)
  assert.equal(launches().length, launchedBefore + 1, 'the host started one new agent')
  const brief = launches().at(-1)
  assert.match(brief, /--session-id/)
  assert.match(brief, /任務標題：E2E card/)
  assert.match(brief, /e2e: fake agent change/, 'the commit made so far is in the brief')
  assert.match(brief, /## 接續指示/)
  // Both sessions print the ready line, so the old screen has to go first.
  await page.waitForFunction(() => !document.querySelector('.xterm-rows').textContent.includes('got:after-reload'), undefined, { timeout: 30_000 })
  await waitForTerminal(page, 'fake-claude ready')
  const continued = (await page.evaluate(() => window.vibeflow.getState())).board.in_progress[0]
  assert.notEqual(continued.runId, runBefore)
  assert.equal(continued.worktreePath, task.worktreePath, 'the same worktree carries on')
  await page.locator('.xterm-helper-textarea').first().focus()
  await page.keyboard.type('after-continue')
  await page.keyboard.press('Enter')
  await waitForTerminal(page, 'got:after-continue')

  // Finish: cleanup removes the worktree and keeps what the work amounted to.
  const done = await page.evaluate((id) => window.vibeflow.cleanupTask(id), task.id)
  const finished = [...done.board.in_progress, ...done.board.done, ...done.board.backlog].find((x) => x.id === task.id)
  assert.equal(finished.worktreePath, undefined)
  assert.ok(finished.outcome?.files.some((f) => f.path === 'fake-agent-output.txt'))
  assert.equal(fs.existsSync(task.worktreePath), false)
  // Its commit was pushed but never merged and the card has no PR: a reason, not an error.
  const recorded = finished.outcome.commits[0]
  assert.match(recorded.subject, /e2e: fake agent change/)
  const doneDiff = await page.evaluate(([id, sha]) => window.vibeflow.getDoneCommitDiff(id, sha), [task.id, recorded.sha])
  assert.equal(doneDiff.source, 'none', JSON.stringify(doneDiff))

  if (canFakeGh) {
    // Work items: a project whose origin is on GitHub lists its Issues; the
    // detail modal opens the create sheet prefilled with a reference to the item.
    const gh = await makeRepo({ withRemote: false })
    t.after(gh.cleanup)
    await git(gh.projectPath, 'remote', 'add', 'origin', 'https://github.com/e2e/VibeFlow.git')
    await page.evaluate(
      (projectPath) => window.vibeflow.createTask({ title: 'Seed card', projectPath, baseBranch: null }),
      gh.projectPath
    )
    await sidebar.getByRole('button', { name: '看板' }).click()
    await page.getByText('Seed card').first().waitFor()
    await goMore(page, '收件匣')
    await page.getByRole('tab', { name: /^Issues/ }).last().click()
    await page.getByRole('region', { name: 'e2e/clcom-frontend' }).waitFor()
    await page.getByRole('region', { name: 'e2e/VibeFlow' }).waitFor()
    assert.equal(await page.getByRole('button', { name: /^專案篩選/ }).count(), 0)
    assert.equal(await page.getByRole('button', { name: /^Assignee篩選/ }).count(), 0)
    assert.equal(await page.getByRole('button', { name: /^發起人篩選/ }).count(), 0)
    // clcom-frontend has no board card; global search still discovers it.
    await page.getByRole('button', { name: /#431/ }).click()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('button', { name: '建立看板卡片' }).click()
    const unmatched = page.getByRole('dialog', { name: '新增任務' })
    await unmatched.waitFor()
    assert.equal(await unmatched.getByRole('button', { name: '建立任務' }).isDisabled(), true, 'no local project yet')
    await unmatched.getByRole('button', { name: '取消' }).click()
    await unmatched.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: /#112/ }).click()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('button', { name: '建立看板卡片' }).click()
    const fromIssue = page.getByRole('dialog', { name: '新增任務' })
    assert.equal(await fromIssue.getByLabel('任務標題').inputValue(), '側邊欄搜尋在中文輸入法組字時會閃爍')
    assert.equal(await fromIssue.getByLabel('詳細描述').inputValue(), '參考 GitHub Issue e2e/VibeFlow#112：https://github.com/e2e/VibeFlow/issues/112')
    await fromIssue.getByRole('button', { name: '建立任務' }).click()
    await fromIssue.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: /#112/ }).click()
    await page.getByRole('button', { name: '前往卡片' }).waitFor()
    const converted = (await page.evaluate(() => window.vibeflow.getState())).board.backlog.find(
      (c) => c.github?.number === 112
    )
    assert.deepEqual(converted?.github, {
      kind: 'issue',
      repo: 'e2e/VibeFlow',
      number: 112,
      url: 'https://github.com/e2e/VibeFlow/issues/112',
    })
    assert.equal(converted.projectPath, gh.projectPath)
    assert.equal(converted.title, '側邊欄搜尋在中文輸入法組字時會閃爍')
    // The converted card is in Backlog, so 前往卡片 opens its sheet over the inbox.
    await page.getByRole('button', { name: '前往卡片' }).click()
    const convertedSheet = page.getByRole('dialog', { name: '編輯任務' })
    await waitForSheetTitle(page, '編輯任務', '側邊欄搜尋在中文輸入法組字時會閃爍')
    assert.equal(await sidebar.getByRole('button', { name: '收件匣' }).getAttribute('aria-selected'), 'true')
    await convertedSheet.getByRole('button', { name: '關閉編輯任務' }).click()
    await convertedSheet.waitFor({ state: 'detached' })
    // 前往卡片 closed the Issue detail, as the Jira one does: only the sheet was open.
    assert.equal(await page.getByRole('dialog').count(), 0)
    await sidebar.getByRole('button', { name: '看板' }).click()
    await page.getByRole('button', { name: '在 GitHub 開啟 Issue #112' }).waitFor()

    // PR filters remain independent of Issues and include reviewed PRs.
    await goMore(page, '收件匣')
    await page.getByRole('tab', { name: /^Pull Requests/ }).click()
    await page.getByRole('button', { name: /^Assignee篩選/ }).waitFor()
    await page.getByRole('button', { name: /#107/ }).waitFor()
    const listed = () =>
      page.$$eval('button[aria-pressed]', (cards) =>
        cards.flatMap((c) => c.querySelector('.truncate')?.textContent.match(/#(\d+)$/)?.slice(1).map(Number) ?? [])
      )
    const tick = async (filter, option) => {
      await page.getByRole('button', { name: new RegExp(`^${filter}篩選`) }).click()
      await page.getByRole('menuitemcheckbox', { name: option, exact: true }).click()
      await page.keyboard.press('Escape')
    }
    assert.deepEqual(await listed(), [107, 105, 103])
    await tick('發起人', 'dev-amy')
    assert.deepEqual(await listed(), [103])
    await tick('發起人', 'dev-ben')
    assert.deepEqual(await listed(), [107, 103])
    await tick('Assignee', '未指派')
    assert.deepEqual(await listed(), [107])
    await page.getByRole('button', { name: '清除篩選' }).click()
    assert.deepEqual(await listed(), [107, 105, 103])

    // PR panel: a running card whose branch has a PR shows it above its terminal.
    const { task: prCard } = await page.evaluate(
      (projectPath) => window.vibeflow.createTask({ title: 'PR panel card', projectPath, baseBranch: null }),
      gh.projectPath
    )
    await page.evaluate((id) => window.vibeflow.startTask(id), prCard.id)
    await sidebar.getByRole('button', { name: '任務詳情' }).click()
    await page.getByRole('navigation', { name: '進行中的任務' }).getByRole('button', { name: /PR panel card/ }).click()
    const summary = page.getByRole('region', { name: '接續摘要' }).filter({ hasText: 'PR #105' })
    await summary.waitFor()
    await summary.getByText('1 則未讀').waitFor()
    await summary.getByText('Draft', { exact: true }).waitFor()
    await summary.getByRole('button', { name: '展開 PR 狀態' }).click()
    await summary.getByRole('link', { name: 'build' }).waitFor()
    await summary.getByText('dev-amy').waitFor()
    assert.equal(await summary.getByText('已補上').count(), 0, "the viewer's own comment is left out")
    await summary.getByRole('button', { name: '已讀' }).click()
    assert.equal(await summary.getByText('1 則未讀').count(), 0)
    await summary.getByRole('button', { name: 'Ready for review' }).click()
    await summary.getByRole('button', { name: 'Ready for review' }).waitFor({ state: 'detached' })
    await summary.getByText('Ready for review', { exact: true }).waitFor()
    await page.reload()
    const reloaded = page.getByRole('region', { name: '接續摘要' }).filter({ hasText: 'PR #105' })
    await reloaded.waitFor()
    assert.equal(await reloaded.getByText('1 則未讀').count(), 0, 'read state survives a reload')
  }

  // Dragging a card starts its real agent; opening the card afterwards keeps
  // that same process rather than replacing it with a shell.
  await page.evaluate(
    (projectPath) => window.vibeflow.createTask({ title: 'Drag starts agent', projectPath, baseBranch: null }),
    projectPath
  )
  await page.reload()
  await sidebar.getByRole('button', { name: '看板' }).click()
  const draggedCard = page.getByRole('button', { name: '開啟任務：Drag starts agent', exact: true })
  await draggedCard.getByTitle('拖拉以移動卡片').dragTo(page.locator('section[data-column="in_progress"]'))
  await page.waitForFunction(async () => {
    const { board } = await window.vibeflow.getState()
    return board.in_progress.some((task) => task.title === 'Drag starts agent' && task.worktreePath)
  })
  assert.equal(await tabNamed(page, '看板').getAttribute('aria-selected'), 'true')
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="開啟任務：Drag starts agent"]').length === 1)
  await draggedCard.click()
  await waitForTerminal(page, 'fake-claude ready')
  await page.locator('.xterm-helper-textarea:visible').last().focus()
  await page.keyboard.type('still-the-agent')
  await page.keyboard.press('Enter')
  await waitForTerminal(page, 'got:still-the-agent')

  // Another origin cannot open the socket, even from the same browser.
  const other = await openPage(browser)
  await other.goto('about:blank')
  const refused = await other.evaluate(
    (url) =>
      new Promise((resolve) => {
        const ws = new WebSocket(url)
        ws.onopen = () => resolve(false)
        ws.onerror = () => resolve(true)
      }),
    `ws://127.0.0.1:${lock.port}/ws`
  )
  assert.equal(refused, true)
  assert.ok(!/Error/.test(hostLog), hostLog)
})

test('Web UI: update notice, version, Jira status columns, attachment links and folder-picked Backlog creation', { skip: !hasWeb && 'run npm run build:web first', timeout: 60_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-jira-e2e-'))
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  const { projectPath: newProjectPath, cleanup: cleanupNewProject } = await makeRepo({ withRemote: false })
  await git(projectPath, 'remote', 'add', 'origin', 'https://github.com/e2e/VibeFlow.git')
  let folderPicks = 0
  const openedUrls = []
  const jiraSearches = []
  setPlatform({ ...createNodePlatform({ userDataDir: tmp }),
    pickFolder: async () => ++folderPicks === 2 ? { path: newProjectPath } : { canceled: true },
    openExternal: async (url) => { openedUrls.push(url) },
  })
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws') })
  const bus = new EventBus()
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write() {}, resize() {},
    kill: async () => {}, isAlive: async () => false, scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const rows = [
    { key: 'WR-5729', fields: { summary: 'Fix login', status: { name: 'Architecture Review', statusCategory: { key: 'indeterminate' } },
      issuetype: { name: 'Story' }, duedate: '2026-10-29', customfield_10033: 8, parent: { key: 'WR-100' },
      attachment: [{ id: '12345', filename: 'design-notes.pdf', size: 123456 }],
      description: { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Context' }] }] } } },
    { key: 'WR-5730', fields: { summary: 'Review docs', status: { name: 'To Do', statusCategory: { key: 'new' } }, issuetype: { name: 'Task' } } },
  ]
  const core = createCore({ sessions, bus, version: '9.9.9',
    jiraAuthStatus: async () => ({ installed: true, authenticated: true, site: 'example.atlassian.net', email: 'me@example.com' }),
    acliRunner: async (args) => {
      if (args[2] === 'search') jiraSearches.push(args[args.indexOf('--jql') + 1])
      return JSON.stringify(args[2] === 'search' ? { issues: rows } : rows.find((row) => row.key === args[3]))
    },
    githubAuthStatus: async () => ({ installed: true, authenticated: true, login: 'me' }),
    ghRunner: async (args) => args[0] === 'search' && args[1] === 'issues' && args.includes('--assignee')
      ? JSON.stringify([{ repository: { nameWithOwner: 'e2e/VibeFlow' } }])
      : args[0] === 'issue' && args.includes('--assignee')
        ? JSON.stringify([{ number: 112, title: 'Fix sidebar', url: 'https://github.com/e2e/VibeFlow/issues/112',
          body: 'Details', createdAt: '2026-10-01T00:00:00Z' }]) : '[]',
  })
  let updateLaunches = 0
  let updateChecks = 0
  const server = await startWebServer({ handlers: {
    ...core.handlers,
    'host:updateStatus': () => ({ currentVersion: '9.9.9', latestVersion: '10.0.0' }),
    'host:checkUpdate': () => {
      updateChecks++
      if (updateChecks === 1) throw new Error('registry offline')
      return updateChecks === 2
        ? { status: 'current', currentVersion: '9.9.9' }
        : { status: 'available', currentVersion: '9.9.9', latestVersion: '10.1.0' }
    },
    'host:openUpdateTerminal': () => {
      updateLaunches++
      if (updateLaunches === 1) throw new Error('找不到可用的終端機')
    },
  }, bus, staticDir: webDir, token: 'jira-e2e-token' })
  t.after(async () => { core.shutdown(); await server.close() })
  t.after(async () => { await cleanup(); await cleanupNewProject(); await removeDir(tmp) })
  await core.handlers['vibeflow:createTask']({ title: 'Seed project', projectPath, baseBranch: null })
  const page = await openPage(browser, { viewport: { width: 1280, height: 800 } })
  await page.goto(boardUrl(server.loginUrl()))
  await page.getByText('VibeFlow v10.0.0 已發布', { exact: false }).waitFor()
  await page.getByRole('button', { name: '更新 VibeFlow' }).click()
  await page.getByRole('alert').getByText('找不到可用的終端機').waitFor()
  await page.getByRole('button', { name: '更新 VibeFlow' }).click()
  await page.getByRole('alert').getByText('找不到可用的終端機').waitFor({ state: 'hidden' })
  assert.equal(updateLaunches, 2)
  await page.getByRole('button', { name: '關閉更新提示' }).click()
  assert.equal(await page.getByText('VibeFlow v10.0.0 已發布', { exact: false }).count(), 0)
  bus.emit('update:available', { currentVersion: '9.9.9', latestVersion: '10.1.0' })
  await page.getByText('VibeFlow v10.1.0 已發布', { exact: false }).waitFor()
  await page.getByRole('button', { name: '設定', exact: true }).filter({ visible: true }).first().click()
  await page.getByText('VibeFlow 版本：v9.9.9').waitFor()
  const settings = page.getByRole('dialog')
  await settings.getByRole('button', { name: '檢查更新' }).click()
  await settings.getByRole('alert').getByText('registry offline', { exact: false }).waitFor()
  await settings.getByRole('button', { name: '檢查更新' }).click()
  await settings.getByText('已是最新版本（v9.9.9）').waitFor()
  await settings.getByRole('button', { name: '檢查更新' }).click()
  await settings.getByText('VibeFlow v10.1.0 已發布', { exact: false }).waitFor()
  await settings.getByRole('button', { name: '更新 VibeFlow' }).click()
  await settings.getByRole('button', { name: '更新 VibeFlow' }).waitFor()
  assert.equal(updateChecks, 3)
  assert.equal(updateLaunches, 3)
  const settingsNav = settings.getByRole('navigation', { name: '設定分類' })
  await settings.locator('textarea[name="system-prompt"]').fill('e2e draft')
  await settingsNav.getByRole('button', { name: /外觀/ }).click()
  await settings.getByLabel('背景可見度').waitFor()
  await settingsNav.getByRole('button', { name: /一般/ }).click()
  assert.equal(await settings.locator('textarea[name="system-prompt"]').inputValue(), 'e2e draft')
  await settingsNav.getByRole('button', { name: /模型與 Agent/ }).click()
  await page.getByLabel('Jev API key').fill('e2e-jev-secret')
  await page.getByRole('button', { name: '儲存金鑰' }).click()
  await page.getByText('已設定 Jev API key（本機儲存）').waitFor()
  assert.equal((await page.getByLabel('Jev API key').inputValue()), '')
  assert.equal(JSON.stringify(await page.evaluate(() => window.vibeflow.getState())).includes('e2e-jev-secret'), false)
  await page.getByRole('button', { name: '移除金鑰' }).click()
  await page.waitForFunction(async () => (await window.vibeflow.getJevKeyStatus()).source !== 'saved')
  await page.getByRole('button', { name: '取消' }).click()
  await goMore(page, '收件匣')
  await page.getByRole('tab', { name: /Jira/ }).waitFor()
  assert.equal(await page.getByRole('tab', { name: /Jira/ }).getAttribute('aria-selected'), 'true')
  assert.equal(await page.getByRole('separator', { name: '調整看板與工作區的高度' }).isVisible(), false)
  await page.getByText('Fix login').waitFor()
  assert.equal(await page.locator('button[aria-pressed]').count(), 2)
  assert.equal(await page.getByRole('button', { name: /^Status篩選/ }).count(), 0)
  assert.equal(await page.getByRole('region', { name: 'To Do，1 筆' }).count(), 1)
  assert.equal(await page.getByRole('region', { name: 'In Progress，1 筆' }).count(), 1)
  assert.equal(await page.getByRole('region', { name: 'To be Released，0 筆' }).count(), 1)
  assert.equal(await page.getByRole('region', { name: 'Done，0 筆' }).count(), 1)
  for (const width of [375, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    const pageWidth = await page.evaluate(() => document.documentElement.scrollWidth)
    assert.ok(pageWidth <= width, `Jira page overflows at ${width}px: ${pageWidth}px`)
  }
  await chooseOption(page.getByRole('combobox', { name: 'Jira 抓取範圍' }), 'all')
  for (let attempt = 0; jiraSearches.length < 2 && attempt < 30; attempt++) await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(jiraSearches.at(-1), 'assignee = currentUser() ORDER BY updated DESC')
  await page.reload()
  assert.equal(await selectValue(page.getByRole('combobox', { name: 'Jira 抓取範圍' })), 'all')
  await page.getByRole('button', { name: /WR-5729/ }).click()
  await page.getByRole('dialog').waitFor()
  assert.equal(await page.getByRole('link', { name: 'WR-5729' }).getAttribute('href'), 'https://example.atlassian.net/browse/WR-5729')
  assert.equal(await page.getByRole('link', { name: 'WR-100' }).getAttribute('href'), 'https://example.atlassian.net/browse/WR-100')
  assert.equal(await page.getByRole('link', { name: 'design-notes.pdf' }).getAttribute('href'), 'https://example.atlassian.net/rest/api/3/attachment/content/12345')
  await page.getByRole('link', { name: 'WR-5729' }).click()
  await page.getByRole('link', { name: 'WR-100' }).click()
  await page.getByRole('link', { name: 'design-notes.pdf' }).click()
  for (let attempt = 0; openedUrls.length < 3 && attempt < 20; attempt++) await new Promise((resolve) => setTimeout(resolve, 50))
  assert.deepEqual(openedUrls, [
    'https://example.atlassian.net/browse/WR-5729',
    'https://example.atlassian.net/browse/WR-100',
    'https://example.atlassian.net/rest/api/3/attachment/content/12345',
  ])
  assert.equal(await page.getByRole('button', { name: '在 Jira 開啟' }).count(), 0)
  await page.getByRole('button', { name: '建立看板卡片' }).click()
  const fromTicket = page.getByRole('dialog', { name: '新增任務' })
  await fromTicket.waitFor()
  assert.equal(await fromTicket.getByLabel('詳細描述').inputValue(), '參考 Jira WR-5729：https://example.atlassian.net/browse/WR-5729')
  // The first folder pick is canceled, the second returns the project.
  await fromTicket.getByRole('button', { name: '從資料夾選擇專案' }).click()
  await fromTicket.getByRole('button', { name: '從資料夾選擇專案' }).click()
  await fromTicket.getByRole('button', { name: '建立任務' }).click({ timeout: 10_000 })
  await fromTicket.waitFor({ state: 'detached' })
  const state = await page.evaluate(() => window.vibeflow.getState())
  assert.equal(state.board.backlog[0].jira.key, 'WR-5729')
  assert.equal(state.board.backlog[0].projectPath, newProjectPath)
  await page.getByRole('button', { name: /WR-5729/ }).click()
  await page.setViewportSize({ width: 375, height: 780 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), true)
  // The new card is in Backlog, so 前往卡片 opens its sheet over the inbox.
  await page.getByRole('button', { name: '前往卡片' }).click()
  const ticketSheet = page.getByRole('dialog', { name: '編輯任務' })
  await waitForSheetTitle(page, '編輯任務', state.board.backlog[0].title)
  assert.equal(await page.getByRole('tab', { name: '收件匣' }).filter({ visible: true }).getAttribute('aria-selected'), 'true')
  await ticketSheet.getByRole('button', { name: '關閉編輯任務' }).click()
  await ticketSheet.waitFor({ state: 'detached' })
  await goMore(page, '收件匣')
  await page.getByRole('tab', { name: /Issues/ }).last().click()
  await page.getByRole('button', { name: /#112/ }).click()
  await page.getByRole('dialog').waitFor()
  await page.getByRole('button', { name: '建立看板卡片' }).click()
  const fromIssue = page.getByRole('dialog', { name: '新增任務' })
  await fromIssue.getByRole('button', { name: '建立任務' }).click({ timeout: 10_000 })
  await fromIssue.waitFor({ state: 'detached' })
  const afterGithub = await page.evaluate(() => window.vibeflow.getState())
  assert.equal(afterGithub.board.backlog[0].github.number, 112)

  // factory-first AC-29, AC-30: work is handed to the factory's box, apart from what is already there, and nothing is sent.
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('button', { name: /#112/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: '交給工廠' }).click()
  const box = page.getByRole('textbox', { name: '要完成什麼？' })
  await page.waitForFunction(() => document.activeElement?.id === 'canvas-submit-text')
  assert.match(await box.inputValue(), /^Fix sidebar\n\n參考 GitHub Issue e2e\/VibeFlow#112：https:/)
  await tabNamed(page, '看板').click()
  await page.getByRole('button', { name: '開啟任務：Seed project', exact: true }).click()
  await page.getByRole('dialog', { name: '編輯任務' }).getByRole('button', { name: '交給工廠' }).click()
  await page.waitForFunction(() => document.activeElement?.id === 'canvas-submit-text')
  assert.match(await box.inputValue(), /^Seed project/)
  assert.ok(!(await box.inputValue()).includes('#112'), 'two pieces of work are never sent as one')
  await page.getByText('你原本寫的「Fix sidebar」先收起來了').waitFor()
  await page.getByRole('button', { name: '現在放回來' }).click()
  assert.match(await box.inputValue(), /^Fix sidebar/)
  const kept = await page.evaluate(() => window.vibeflow.getState())
  assert.ok(kept.board.backlog.some((task) => task.title === 'Seed project'), 'the card stays')
  assert.equal((await page.evaluate(() => window.vibeflow.canvas.state())).researches.length, 0)
})

test('Web UI: board cards close gaps after completing or deleting in the workspace', { skip: !hasWeb && 'run npm run build:web first', timeout: 60_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-board-layout-e2e-'))
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  setPlatform(createNodePlatform({ userDataDir: tmp }))
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws') })
  const bus = new EventBus()
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write() {}, resize() {},
    kill: async () => {}, isAlive: async () => false, scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const core = createCore({ sessions, bus, version: '9.9.9' })
  const tasks = []
  for (const title of ['Keep first', 'Finish second', 'Delete third', 'Keep fourth']) {
    tasks.push((await core.handlers['vibeflow:createTask']({ title, projectPath, baseBranch: null })).task)
  }
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: tasks, done: [] })
  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'board-layout-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await cleanup(); await removeDir(tmp) })
  const page = await openPage(browser, { viewport: { width: 1280, height: 900 }, reducedMotion: 'no-preference' })
  await page.goto(boardUrl(server.loginUrl()))
  const tab = (name) => tabNamed(page, name)
  const card = (title) => page.getByRole('button', { name: `開啟任務：${title}`, exact: true })
  // Check visual positions, not only DOM order: stale layout transforms leave
  // the right cards in the DOM but paint them over empty slots or each other.
  const expectPacked = async (heading, titles) => {
    await page.waitForFunction(({ heading, titles }) => {
      const section = [...document.querySelectorAll('section')].find((el) => el.querySelector('h2')?.textContent === heading)
      if (!section) return false
      const cards = [...section.querySelectorAll('[aria-label^="開啟任務："]')]
      if (cards.map((card) => card.getAttribute('aria-label')).join() !== titles.map((title) => `開啟任務：${title}`).join()) return false
      const list = cards[0].parentElement.parentElement
      let bottom = list.getBoundingClientRect().top + parseFloat(getComputedStyle(list).paddingTop) - list.scrollTop - 8
      return cards.every((card) => {
        const rect = card.getBoundingClientRect()
        const packed = Math.abs(rect.top - bottom - 8) < 1
        bottom = rect.bottom
        return packed
      })
    }, { heading, titles }, { timeout: 5000 })
  }
  await expectPacked('進行中', tasks.map((task) => task.title))
  await card('Finish second').click()
  await page.getByRole('button', { name: '完成', exact: true }).click()
  await page.getByRole('dialog', { name: '完成任務' }).getByRole('button', { name: '完成並清理', exact: true }).click()
  await page.getByRole('navigation', { name: '進行中的任務' }).getByRole('button', { name: /Finish second/ }).waitFor({ state: 'detached' })
  // Let the board update while display:none, as when the user stays in the workspace.
  await page.waitForTimeout(1000)
  await tab('看板').click()
  await expectPacked('進行中', ['Keep first', 'Delete third', 'Keep fourth'])
  await expectPacked('已完成', ['Finish second'])

  await card('Delete third').click()
  await page.getByRole('button', { name: '更多動作' }).filter({ visible: true }).click()
  await page.getByRole('menuitem', { name: '按住刪除任務' }).click({ delay: 1400 })
  await page.getByText('從左側選一張執行中的卡片。').waitFor()
  await page.waitForTimeout(1000)
  await tab('看板').click()
  await card('Delete third').waitFor({ state: 'detached' })
  await expectPacked('進行中', ['Keep first', 'Keep fourth'])
  assert.deepEqual(core.handlers['vibeflow:getState']().board.in_progress.map((task) => task.title), ['Keep first', 'Keep fourth'])

  // A Backlog card opens an editable sheet over the board; saving and
  // deleting happen there without leaving the board.
  await core.handlers['vibeflow:createTask']({ title: 'Sheet card', projectPath, baseBranch: null })
  await page.reload()
  await card('Sheet card').click()
  const sheet = page.getByRole('dialog', { name: '編輯任務' })
  await sheet.getByLabel('任務標題').fill('Sheet card renamed')
  await page.waitForTimeout(300)
  assert.equal(await sheet.getByLabel('任務標題').inputValue(), 'Sheet card renamed', 'the typed title survives the sheet settling')
  await sheet.getByRole('button', { name: '儲存變更' }).click()
  await sheet.waitFor({ state: 'detached' })
  assert.equal(await tabNamed(page, '看板').getAttribute('aria-selected'), 'true')
  await card('Sheet card renamed').click()
  assert.equal(await sheet.getByRole('button', { name: '取消' }).count(), 0)
  await sheet.getByRole('button', { name: /^按住刪除任務/ }).click({ delay: 1400 })
  await card('Sheet card renamed').waitFor({ state: 'detached' })
  assert.equal(core.handlers['vibeflow:getState']().board.backlog.length, 0)

  // 開始 in the sheet saves pending edits and starts the card; the board stays.
  await core.handlers['vibeflow:createTask']({ title: 'Start from sheet', projectPath, baseBranch: null })
  await page.reload()
  await card('Start from sheet').click()
  await sheet.getByLabel('任務標題').fill('Started from sheet')
  await page.waitForTimeout(300)
  assert.equal(await sheet.getByLabel('任務標題').inputValue(), 'Started from sheet', 'the typed title survives the sheet settling')
  await sheet.getByRole('button', { name: '開始', exact: true }).click()
  await sheet.waitFor({ state: 'detached' })
  const columnOf = (title) => {
    const { board } = core.handlers['vibeflow:getState']()
    return Object.keys(board).find((column) => board[column].some((task) => task.title === title))
  }
  const waitForColumn = async (title, column) => {
    for (let i = 0; i < 100 && columnOf(title) !== column; i += 1) await page.waitForTimeout(100)
    assert.equal(columnOf(title), column, `${title} ends up in ${column}`)
    // The copy it left behind animates out; it must not linger as a second card.
    for (let i = 0; i < 50 && await card(title).count() !== 1; i += 1) await page.waitForTimeout(100)
    assert.equal(await card(title).count(), 1)
  }
  await waitForColumn('Started from sheet', 'in_progress')
  assert.equal(await tabNamed(page, '看板').getAttribute('aria-selected'), 'true')

  // Only the grip drags, and only the allowed columns take the card.
  const drag = (title, column) => card(title).getByTitle('拖拉以移動卡片')
    .dragTo(page.locator(`section[data-column="${column}"]`))
  await core.handlers['vibeflow:createTask']({ title: 'Dragged card', projectPath, baseBranch: null })
  await page.reload()
  await card('Dragged card').waitFor()
  await drag('Dragged card', 'done')
  assert.equal(columnOf('Dragged card'), 'backlog')
  assert.equal(await page.getByRole('dialog').count(), 0)
  await drag('Dragged card', 'in_progress')
  await waitForColumn('Dragged card', 'in_progress')

  // Backwards costs the run, so it waits for a yes.
  await drag('Dragged card', 'backlog')
  const moveDialog = page.getByRole('dialog', { name: '移動任務' })
  await moveDialog.getByRole('button', { name: '取消' }).click()
  await moveDialog.waitFor({ state: 'detached' })
  assert.equal(columnOf('Dragged card'), 'in_progress')
  await drag('Dragged card', 'backlog')
  await moveDialog.getByRole('button', { name: '退回待辦' }).click()
  await waitForColumn('Dragged card', 'backlog')

  // Forward to Done is the 完成 flow; back from Done needs a yes too.
  await drag('Dragged card', 'in_progress')
  await waitForColumn('Dragged card', 'in_progress')
  await drag('Dragged card', 'done')
  await page.getByRole('dialog', { name: '完成任務' }).getByRole('button', { name: '完成並清理', exact: true }).click()
  await waitForColumn('Dragged card', 'done')
  await drag('Dragged card', 'in_progress')
  await moveDialog.getByRole('button', { name: '重新執行' }).click()
  await waitForColumn('Dragged card', 'in_progress')
  await drag('Dragged card', 'done')
  await page.getByRole('dialog', { name: '完成任務' }).getByRole('button', { name: '完成並清理', exact: true }).click()
  await waitForColumn('Dragged card', 'done')
  await drag('Dragged card', 'backlog')
  await moveDialog.getByRole('button', { name: '移回待辦' }).click()
  await waitForColumn('Dragged card', 'backlog')
})

test('Web UI: terminal grid opens the card column directory and selected folders, keeps and closes sessions', { skip: !hasWeb && 'run npm run build:web first', timeout: 60_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-terminal-e2e-'))
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  setPlatform(createNodePlatform({ userDataDir: tmp }))
  const workstationPath = path.join(tmp, 'workstation')
  fs.mkdirSync(workstationPath)
  getStore().set('settings', { autoMode: true, workstationPath })
  const starts = []
  const kills = []
  const bus = new EventBus()
  const sessions = {
    kind: 'pty', starts, kills,
    async start(key, options) { starts.push({ key, ...options }); return { pid: 1, scrollback: null } },
    write() {}, resize() {},
    async kill(key) { kills.push(key) },
    async isAlive() { return false }, scrollback: () => null,
    async list() { return [] }, shutdown() {},
  }
  const core = createCore({ sessions, bus, version: '9.9.9' })
  const first = await core.handlers['vibeflow:createTask']({ title: 'Backlog terminal', projectPath, baseBranch: null })
  const second = await core.handlers['vibeflow:createTask']({ title: 'Running terminal', projectPath, baseBranch: null })
  const third = await core.handlers['vibeflow:createTask']({ title: 'Done terminal', projectPath, baseBranch: null })
  core.handlers['vibeflow:setBoard']({ backlog: [first.task], in_progress: [second.task], done: [third.task] })
  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'terminal-e2e-token' })
  t.after(async () => { core.shutdown(); await server.close() })
  t.after(async () => { await cleanup(); await removeDir(tmp) })
  const page = await openPage(browser, { viewport: { width: 1280, height: 800 } })
  await page.goto(boardUrl(server.loginUrl()))
  assert.equal(await page.getByText(/個任務 · .*個專案/).count(), 0)

  for (const title of ['Backlog terminal', 'Running terminal', 'Done terminal']) {
    const directory = title === 'Running terminal' ? '分支' : '專案'
    await page.getByRole('button', { name: `在${directory}目錄開啟 Terminal：${title}` }).click()
    await page.getByRole('tab', { name: '終端機' }).waitFor()
    assert.equal(await page.getByRole('tab', { name: '終端機' }).getAttribute('aria-selected'), 'true')
    await page.getByRole('tab', { name: '看板' }).click()
    await page.getByRole('button', { name: `開啟任務：${title}` })
      .getByRole('button', { name: `查看 Terminal：${path.basename(projectPath)}` }).waitFor()
  }
  await page.waitForFunction(() => document.querySelectorAll('.xterm').length === 3)
  await eventually(() => starts.length === 3, 'every terminal starts its session')
  const runningCard = core.handlers['vibeflow:getState']().board.in_progress[0]
  assert.ok(runningCard.worktreePath)
  assert.deepEqual(
    starts.map(({ cwd }) => cwd).sort(),
    [projectPath, runningCard.worktreePath, projectPath].sort()
  )
  assert.ok(starts.every(({ command }) => command === undefined))
  await goMore(page, '終端機')
  const panes = page.locator('section[aria-label^="Terminal："]')
  fs.writeFileSync(path.join(projectPath, 'standalone-preview.png'), PREVIEW_PNG)
  const standalonePreview = path.join(projectPath, 'standalone-preview.png')
  bus.emit('pty:data', { sessionKey: starts[0].key, data: `${standalonePreview}\r\n` })
  await waitForTerminal(page, 'standalone-preview.png')
  // The temp dir's length decides where the path wraps; its first characters are always on the first row.
  await clickTerminalFile(page, standalonePreview.slice(0, 12), standalonePreview)
  await page.getByRole('dialog', { name: '檔案預覽' }).locator('img').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(starts.length, 3, 'preview keeps standalone sessions mounted')
  assert.equal(kills.length, 0, 'preview does not kill a terminal')
  const assertTerminalContentFits = () => page.waitForFunction(() =>
    [...document.querySelectorAll('section[aria-label^="Terminal："]')].every((pane) => {
      const host = pane.querySelector('[aria-label^="終端機："]')
      const screen = pane.querySelector('.xterm-screen')
      if (!host || !screen || getComputedStyle(host).paddingBottom !== '0px') return false
      const hostBounds = host.getBoundingClientRect()
      const screenBounds = screen.getBoundingClientRect()
      return screenBounds.bottom <= hostBounds.bottom + 1 && screenBounds.right <= hostBounds.right + 1
    }), null, { timeout: 5000 })
  // Two columns in opening order, every terminal half width and 640px high; nothing to drag.
  const boxes = await Promise.all([0, 1, 2].map((index) => panes.nth(index).boundingBox()))
  assert.ok(boxes.every((box) => box && box.height === 640))
  assert.ok(Math.abs(boxes[0].width - boxes[1].width) < 1 && Math.abs(boxes[0].width - boxes[2].width) < 1)
  assert.ok(boxes[1].y === boxes[0].y && boxes[1].x > boxes[0].x)
  assert.ok(boxes[2].y > boxes[0].y && boxes[2].x === boxes[0].x)
  assert.equal(await page.locator('[aria-label^="移動 Terminal"]').count(), 0)
  const scrollback = panes.first().locator('.xterm-viewport')
  assert.equal(await scrollback.evaluate((element) => getComputedStyle(element).scrollbarWidth), 'thin')
  assert.equal(await scrollback.evaluate((element) => getComputedStyle(element).overflowY), 'scroll')
  const gridScroll = page.locator('.terminal-grid-scroll')
  assert.equal(await gridScroll.evaluate((element) => getComputedStyle(element).scrollbarWidth), 'thin')
  const gridBox = await gridScroll.boundingBox()
  assert.ok(gridBox && Math.abs(boxes[1].x + boxes[1].width - (gridBox.x + gridBox.width - 16)) < 1)
  await page.setViewportSize({ width: 1600, height: 800 })
  const wideBoxes = await Promise.all([0, 1, 2].map((index) => panes.nth(index).boundingBox()))
  assert.ok(wideBoxes[1].y === wideBoxes[0].y && wideBoxes.every((box) => box.width > boxes[0].width))
  await assertTerminalContentFits()
  await page.setViewportSize({ width: 480, height: 800 })
  const narrowBoxes = await Promise.all([0, 1, 2].map((index) => panes.nth(index).boundingBox()))
  assert.ok(narrowBoxes[1].y > narrowBoxes[0].y && narrowBoxes[1].x === narrowBoxes[0].x)
  await assertTerminalContentFits()
  await page.setViewportSize({ width: 1280, height: 800 })
  assert.deepEqual(
    await panes.evaluateAll((sections) => sections.map((section) => section.getAttribute('aria-label'))),
    core.handlers['vibeflow:getState']().terminals.map((t) => `Terminal：${t.title}`)
  )
  await page.getByText(runningCard.worktreePath).waitFor()
  const titles = page.getByRole('textbox', { name: /編輯 Terminal 標題/ })
  await titles.first().fill('My shell')
  assert.equal(await titles.first().inputValue(), 'My shell')
  await page.getByRole('tab', { name: '看板' }).click()
  await page.getByRole('button', { name: '開啟任務：Backlog terminal' })
    .getByRole('button', { name: '查看 Terminal：My shell' }).click()
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Terminal：My shell')
  assert.equal(await page.getByRole('tab', { name: '終端機' }).getAttribute('aria-selected'), 'true')
  await page.getByRole('button', { name: '關閉 Terminal：My shell' }).click()
  const closeDialog = page.getByRole('dialog', { name: '關閉 Terminal' })
  await closeDialog.getByText('關閉「My shell」？').waitFor()
  assert.equal(kills.length, 0, 'opening the warning leaves the session running')
  await closeDialog.getByRole('button', { name: '取消' }).click()
  assert.equal(await panes.count(), 3, 'cancel keeps the terminal pane')
  assert.equal(kills.length, 0, 'cancel leaves the session running')
  await page.getByRole('button', { name: '關閉 Terminal：My shell' }).click()
  await closeDialog.getByRole('button', { name: '確認關閉' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.xterm').length === 2)
  assert.equal(kills.length, 1)
  // The ones after it move up without restarting.
  const [left, right] = await Promise.all([0, 1].map((index) => panes.nth(index).boundingBox()))
  assert.ok(left.y === right.y && right.x > left.x)
  assert.equal(starts.length, 3)
  await page.getByRole('tab', { name: '看板' }).click()
  assert.equal(await page.getByRole('button', { name: '查看 Terminal：My shell' }).count(), 0)
  await goMore(page, '終端機')

  await page.getByRole('button', { name: '新增 Terminal' }).click()
  await chooseOption(page.getByRole('combobox', { name: '專案資料夾' }), projectPath)
  await page.getByRole('button', { name: '開啟 Terminal' }).click()
  await page.waitForFunction(() => document.querySelectorAll('.xterm').length === 3)
  for (let attempt = 0; starts.length < 4 && attempt < 50; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.equal(starts.length, 4)
  assert.equal(starts.at(-1).cwd, projectPath)

  // A reload keeps the view in the URL and re-attaches every pane under its saved key and title.
  await titles.first().fill('Kept title')
  await titles.first().press('Enter')
  for (let attempt = 0; !core.handlers['vibeflow:getState']().terminals.some((e) => e.title === 'Kept title') && attempt < 50; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  const saved = core.handlers['vibeflow:getState']().terminals
  assert.ok(saved.some((e) => e.title === 'Kept title'), 'the rename reached core')
  assert.equal(saved.length, 3)
  assert.match(page.url(), /[?&]view=terminals/)
  await page.reload()
  await page.waitForFunction(() => document.querySelectorAll('.xterm').length === 3)
  assert.equal(await page.getByRole('tab', { name: '終端機' }).getAttribute('aria-selected'), 'true')
  assert.equal(await titles.first().inputValue(), 'Kept title')
  for (let attempt = 0; starts.length < 7 && attempt < 50; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.deepEqual(starts.slice(4).map(({ key }) => key).sort(), saved.map((e) => e.sessionKey).sort())
  assert.equal(kills.length, 1, 'a reload ends no session')

  await goMore(page, '收件匣')
  await page.reload()
  await page.getByRole('tab', { name: '收件匣' }).waitFor()
  assert.equal(await page.getByRole('tab', { name: '收件匣' }).getAttribute('aria-selected'), 'true')

  // Workspace page: with nothing picked it opens on the first running card.
  const menu = { getByRole: (role, { name }) => tabNamed(page, name) }
  await menu.getByRole('button', { name: '任務詳情' }).click()
  const running = page.getByRole('navigation', { name: '進行中的任務' })
  await running.getByRole('button', { name: /Running terminal/ }).waitFor()
  assert.equal(await running.getByRole('button', { name: /Running terminal/ }).getAttribute('aria-current'), 'page')
  const where = () => Object.fromEntries(new URL(page.url()).searchParams)
  assert.deepEqual(where(), { view: 'workspace', task: second.task.id })
  // A done card opened from the board shows its read-only sheet, not the workspace.
  await menu.getByRole('button', { name: '看板' }).click()
  await page.getByRole('button', { name: '開啟任務：Done terminal' }).click()
  const doneSheet = page.getByRole('dialog', { name: '任務詳情' })
  await doneSheet.getByText('任務詳情 · 已完成').waitFor()
  assert.equal(await doneSheet.getByRole('button', { name: '前往工作區' }).count(), 0)
  assert.equal(await menu.getByRole('button', { name: '看板' }).getAttribute('aria-selected'), 'true')
  await doneSheet.getByRole('button', { name: '關閉任務詳情' }).click()
  await doneSheet.waitFor({ state: 'detached' })
  await menu.getByRole('button', { name: '任務詳情' }).click()
  assert.equal(await running.getByRole('button', { name: /Done terminal/ }).count(), 0)
  await running.getByRole('button', { name: /Running terminal/ }).click()
  // The folded list survives a reload.
  await running.getByRole('button', { name: '收合任務清單' }).click()
  await page.reload()
  await page.getByRole('button', { name: '展開任務清單' }).waitFor()
  assert.equal(await running.getByRole('button', { name: 'Running terminal' }).getAttribute('aria-current'), 'page')
  await page.getByRole('button', { name: '展開任務清單' }).click()
  // An address from before the split (a bare card) opens that card's workspace.
  await page.goto(new URL(`?task=${second.task.id}`, page.url()).href)
  await page.waitForFunction((id) => new URL(location.href).searchParams.get('view') === 'workspace' && new URL(location.href).searchParams.get('task') === id, second.task.id)
  assert.deepEqual(where(), { view: 'workspace', task: second.task.id })
  // One naming a Backlog card shows that card's content in the workspace.
  await page.goto(new URL(`?task=${first.task.id}`, page.url()).href)
  await page.getByRole('heading', { name: 'Backlog terminal', level: 1 }).waitFor()
  assert.deepEqual(where(), { view: 'workspace', task: first.task.id })
  assert.equal(await running.getByRole('region', { name: '待辦' }).getByRole('button', { name: /Backlog terminal/ }).getAttribute('aria-current'), 'page')
  // 編輯 opens the same sheet the board does.
  await page.getByRole('button', { name: '編輯', exact: true }).filter({ visible: true }).click()
  const backlogSheet = page.getByRole('dialog', { name: '編輯任務' })
  await waitForSheetTitle(page, '編輯任務', 'Backlog terminal')
  await backlogSheet.getByRole('button', { name: '關閉編輯任務' }).click()
  await backlogSheet.waitFor({ state: 'detached' })
  // Dropped on the running list, a Backlog card starts.
  await running.getByRole('region', { name: '待辦' }).getByRole('button', { name: /Backlog terminal/ })
    .dragTo(running.getByRole('button', { name: /Running terminal/ }))
  for (let attempt = 0; !core.handlers['vibeflow:getState']().board.in_progress.some((t) => t.id === first.task.id) && attempt < 50; attempt++) {
    await page.waitForTimeout(100)
  }
  assert.ok(core.handlers['vibeflow:getState']().board.in_progress.some((t) => t.id === first.task.id), 'the dropped card is In Progress')
  await page.getByRole('region', { name: '接續摘要' }).filter({ visible: true }).waitFor()
  // One naming a Done card leaves nothing selected.
  await page.goto(new URL(`?task=${third.task.id}`, page.url()).href)
  await page.waitForFunction(() => !new URL(location.href).searchParams.has('task'))
  assert.deepEqual(where(), { view: 'workspace' })
  await page.getByText('從左側選一張執行中的卡片。').waitFor()
})

test('Web UI: cards reorder within a column and carry tags until Done', { skip: !hasWeb && 'run npm run build:web first', timeout: 60_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-tags-e2e-'))
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  setPlatform(createNodePlatform({ userDataDir: tmp }))
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws') })
  const bus = new EventBus()
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write() {}, resize() {},
    kill: async () => {}, isAlive: async () => false, scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const core = createCore({ sessions, bus, version: '9.9.9' })
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: [], done: [] })
  getStore().set('tags', [])
  for (const title of ['Alpha', 'Bravo', 'Charlie']) {
    await core.handlers['vibeflow:createTask']({ title, projectPath, baseBranch: null })
  }
  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'tags-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await cleanup(); await removeDir(tmp) })
  const page = await openPage(browser, { viewport: { width: 1280, height: 900 } })
  await page.goto(boardUrl(server.loginUrl()))
  const card = (title) => page.getByRole('button', { name: `開啟任務：${title}`, exact: true })
  // The card's own tags, not the picker it opens, which renders inside it.
  const chips = (title) => card(title).getByLabel('標籤', { exact: true })
  const backlog = () => core.handlers['vibeflow:getState']().board.backlog.map((task) => task.title)
  const waitFor = async (read, expected) => {
    for (let i = 0; i < 50 && JSON.stringify(read()) !== JSON.stringify(expected); i += 1) await page.waitForTimeout(100)
    assert.deepEqual(read(), expected)
  }
  await card('Alpha').waitFor()
  assert.deepEqual(backlog(), ['Charlie', 'Bravo', 'Alpha'])

  // Dropped on the upper half of a card in its own column: it lands before that card.
  await card('Alpha').getByTitle('拖拉以移動卡片').dragTo(card('Charlie'), { targetPosition: { x: 40, y: 6 } })
  await waitFor(backlog, ['Alpha', 'Charlie', 'Bravo'])
  assert.equal(await page.getByRole('dialog').count(), 0, 'a reorder opens no dialog')
  await page.reload()
  await card('Alpha').waitFor()
  const shown = await page.locator('section[data-column="backlog"] [aria-label^="開啟任務："]').evaluateAll(
    (cards) => cards.map((c) => c.getAttribute('aria-label').replace('開啟任務：', ''))
  )
  assert.deepEqual(shown, ['Alpha', 'Charlie', 'Bravo'])

  // A tag typed into the picker is created, applied and offered to the next card.
  await page.getByRole('button', { name: '任務選項：Charlie' }).click()
  await page.getByRole('menuitem', { name: '標籤…' }).click()
  const picker = page.getByRole('dialog', { name: '標籤：Charlie' })
  await picker.getByLabel('搜尋或新增標籤').fill('等待 PL review PR')
  await picker.getByLabel('搜尋或新增標籤').press('Enter')
  await chips('Charlie').getByText('等待 PL review PR').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '任務選項：Bravo' }).click()
  await page.getByRole('menuitem', { name: '標籤…' }).click()
  await page.getByRole('dialog', { name: '標籤：Bravo' }).getByRole('menuitemcheckbox', { name: '等待 PL review PR' }).click()
  await chips('Bravo').getByText('等待 PL review PR').waitFor()
  await page.keyboard.press('Escape')

  // Reaching Done takes a card's tags away; the tag stays on the board.
  const charlie = core.handlers['vibeflow:getState']().board.backlog.find((task) => task.title === 'Charlie')
  const board = core.handlers['vibeflow:getState']().board
  core.handlers['vibeflow:setBoard']({ ...board, backlog: board.backlog.filter((task) => task.id !== charlie.id), done: [charlie] })
  await page.reload()
  await card('Charlie').waitFor()
  assert.equal(await chips('Charlie').getByText('等待 PL review PR').count(), 0)
  await chips('Bravo').getByText('等待 PL review PR').waitFor()
  assert.equal(core.handlers['vibeflow:getState']().tags.length, 1)
})

test('Web UI: the settings footer saves the night shift section, and the tab underline follows 更多 pages', { skip: !hasWeb && 'run npm run build:web first', timeout: 60_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-settings-e2e-'))
  setPlatform(createNodePlatform({ userDataDir: tmp }))
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws') })
  const bus = new EventBus()
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write() {}, resize() {},
    kill: async () => {}, isAlive: async () => false, scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const core = createCore({ sessions, bus, version: '9.9.9' })
  const handlers = { ...core.handlers }
  const server = await startWebServer({ handlers, bus, staticDir: webDir, token: 'settings-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await removeDir(tmp) })
  const page = await openPage(browser, { viewport: { width: 1280, height: 900 } })
  await page.goto(boardUrl(server.loginUrl()))

  // One save covers every category; a refused save keeps the dialog and the draft.
  const saved = () => core.handlers['vibeflow:getState']().settings.autonomous
  const dialog = page.getByRole('dialog', { name: '設定' })
  const openSettings = async () => {
    await page.getByRole('button', { name: '設定', exact: true }).filter({ visible: true }).first().click()
    await dialog.getByRole('button', { name: '下班派工' }).click()
  }
  await openSettings()
  await dialog.getByLabel('concurrency').fill('4')
  await dialog.getByRole('button', { name: '通知' }).click()
  await dialog.getByRole('button', { name: '下班派工' }).click()
  assert.equal(await dialog.getByLabel('concurrency').inputValue(), '4', 'the draft survives a category switch')
  assert.equal(await dialog.getByRole('button', { name: /^儲存/ }).count(), 1, 'one save button')
  handlers['vibeflow:setSettings'] = () => { throw new Error('disk is full') }
  await dialog.getByRole('button', { name: '儲存設定' }).click()
  await dialog.getByText('disk is full').waitFor()
  assert.equal(await dialog.getByLabel('concurrency').inputValue(), '4')
  assert.equal(saved(), undefined)
  handlers['vibeflow:setSettings'] = core.handlers['vibeflow:setSettings']
  await dialog.getByRole('button', { name: '儲存設定' }).click()
  await dialog.waitFor({ state: 'detached' })
  assert.equal(saved().concurrency, 4)
  await openSettings()
  await eventually(async () => await dialog.getByLabel('concurrency').inputValue() === '4', 'the saved value is shown again')
  await dialog.getByRole('button', { name: '取消' }).click()
  await dialog.waitFor({ state: 'detached' })

  const underlined = (name) => eventually(async () => {
    const tab = await page.getByRole('tab', { name, selected: true }).filter({ visible: true }).boundingBox()
    const line = await page.locator('[role="tablist"][aria-label="檢視"] > span').filter({ visible: true }).boundingBox()
    return tab && line && Math.abs(tab.x - line.x) < 1.5 && Math.abs(tab.width - line.width) < 1.5
  }, `the underline sits under ${name}`, 5_000)
  await underlined('看板')
  for (const label of ['收件匣', '終端機', '收件匣']) {
    await goMore(page, label)
    await underlined(label)
  }
  await page.reload()
  await underlined('收件匣')
  await page.getByRole('tab', { name: '看板' }).filter({ visible: true }).click()
  await underlined('看板')
})

test('Web UI: open a retro card from the new-task menu', { skip: !hasWeb && 'run npm run build:web first', timeout: 60_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-retro-e2e-'))
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  setPlatform(createNodePlatform({ userDataDir: tmp }))
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws') })
  const bus = new EventBus()
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write() {}, resize() {},
    kill: async () => {}, isAlive: async () => false, scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const core = createCore({ sessions, bus, version: '9.9.9' })
  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'retro-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await cleanup(); await removeDir(tmp) })
  const page = await openPage(browser, { viewport: { width: 1280, height: 900 } })
  await page.goto(boardUrl(server.loginUrl()))
  await page.getByRole('button', { name: '更多新增方式' }).filter({ visible: true }).first().click()
  await page.getByRole('menuitem', { name: '開回溯卡…' }).click()
  const dialog = page.getByRole('dialog', { name: '開回溯卡' })
  const submit = dialog.getByRole('button', { name: '建立回溯卡' })
  assert.equal(await submit.isDisabled(), true, 'needs a project and an error')
  await dialog.getByLabel('輸入專案資料夾路徑').fill(projectPath)
  await dialog.getByLabel('輸入專案資料夾路徑').press('Enter')
  await dialog.getByLabel('錯誤描述').fill('PR column is blank after release')
  await submit.click()
  await dialog.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '開啟任務：回溯：PR column is blank after release', exact: true }).waitFor()
  const card = core.handlers['vibeflow:getState']().board.backlog[0]
  assert.equal(card.title, '回溯：PR column is blank after release')
  assert.equal(card.projectPath, projectPath)
  assert.match(card.description, /--moment production/)
})

test('Web UI: waiting cards lead the board and wait in a decision bar, with no 等你 page and a folded Done column', { skip: !hasWeb && 'run npm run build:web first', timeout: 90_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-queue-e2e-'))
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  setPlatform(createNodePlatform({ userDataDir: tmp }))
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws') })
  const bus = new EventBus()
  const writes = []
  const alive = new Set()
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write: (key, data) => writes.push([key, data]), resize() {},
    kill: async () => {}, isAlive: async (key) => alive.has(key), scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const core = createCore({ sessions, bus, version: '9.9.9' })
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: [], done: [] })
  for (const title of ['Quiet', 'Stopped', 'Stuck']) {
    await core.handlers['vibeflow:createTask']({ title, projectPath, baseBranch: null })
  }
  const state = () => core.handlers['vibeflow:getState']()
  const byTitle = (title) => state().board.backlog.find((task) => task.title === title)
  const [quiet, stopped, stuck] = ['Quiet', 'Stopped', 'Stuck'].map(byTitle)
  core.handlers['vibeflow:setBoard']({
    backlog: [],
    in_progress: [quiet, stopped, stuck],
    done: [],
  })
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 }
  const progress = (taskId, activity, lastReply) => bus.emit('progress:update', {
    taskId,
    progress: { todos: null, runUsage: usage, totalUsage: usage, activity, ...(lastReply ? { lastReply } : {}) },
  })
  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'queue-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await cleanup(); await removeDir(tmp) })

  // A new browser has never opened the Done column: it is the narrow strip.
  const fresh = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  await fresh.goto(boardUrl(server.loginUrl()))
  await fresh.getByRole('button', { name: '展開已完成' }).waitFor()
  await fresh.getByRole('button', { name: '展開已完成' }).click()
  await fresh.reload()
  await fresh.getByRole('button', { name: '收合' }).waitFor()
  assert.equal(await fresh.getByRole('button', { name: '展開已完成' }).count(), 0, 'an opened Done column stays open after a reload')
  await fresh.close()

  const page = await openPage(browser, { viewport: { width: 1280, height: 900 } })
  await page.goto(boardUrl(server.loginUrl()))
  await page.getByRole('button', { name: '開啟任務：Stuck', exact: true }).waitFor()
  const sendProgress = () => {
    progress(quiet.id, { state: 'working', tool: 'Edit', at: Date.now() })
    progress(stuck.id, { state: 'waiting', waitingFor: 'permission', at: Date.now() - 2 * 60_000 })
    progress(stopped.id, { state: 'waiting', waitingFor: 'input', at: Date.now() - 4 * 60_000 }, 'Finished the refactor')
  }
  sendProgress()

  // On the board the waiting cards lead In Progress and say why; there is no 等你 page.
  await page.getByText('· 2 張等你').first().waitFor()
  assert.equal(await page.getByRole('tab', { name: /^等你/ }).count(), 0, 'no 等你 tab')
  const order = await page.locator('section[data-column="in_progress"] [data-card-id]').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('data-card-id')))
  assert.deepEqual(order.slice(0, 2), [stuck.id, stopped.id])
  assert.deepEqual(state().board.in_progress.map((task) => task.id), [quiet.id, stopped.id, stuck.id], 'the stored order is untouched')

  // An address saved on the old 等你 page opens the factory and drops the item.
  const old = new URL(page.url())
  old.searchParams.set('view', 'queue')
  old.searchParams.set('item', `stuck:${stuck.id}`)
  await page.goto(old.href)
  await page.locator('[data-canvas-page]').waitFor()
  await page.waitForURL((url) => !url.searchParams.has('view') && !url.searchParams.has('item'))
  await tabNamed(page, '看板').click()
  await page.getByRole('button', { name: '開啟任務：Stuck', exact: true }).waitFor()
  sendProgress()
  await page.getByText('· 2 張等你').first().waitFor()

  // The card's sheet shows the wait; 打開終端機 goes to the workspace, whose decision bar does not repeat that button.
  await page.getByRole('button', { name: '開啟任務：Stuck', exact: true }).click()
  const sheet = page.getByRole('dialog', { name: '任務詳情' })
  await sheet.getByRole('region', { name: '等你', exact: true }).getByText('等你允許權限').waitFor()
  await sheet.getByRole('button', { name: '打開終端機' }).click()
  await sheet.waitFor({ state: 'detached' })
  const bar = page.getByRole('region', { name: '等你', exact: true })
  await bar.getByText('等你允許權限').waitFor()
  assert.equal(await bar.getByRole('button', { name: '打開終端機' }).count(), 0)
  // AC-11: the bar coming and going only changes the terminal's height, never mounts it again.
  await page.locator('.xterm').first().waitFor()
  await page.evaluate(() => { document.querySelector('.xterm').dataset.keep = 'same' })
  progress(stuck.id, { state: 'working', tool: 'Edit', at: Date.now() })
  await bar.waitFor({ state: 'detached' })
  progress(stuck.id, { state: 'waiting', waitingFor: 'permission', at: Date.now() })
  await bar.waitFor()
  assert.equal(await page.locator('.xterm[data-keep="same"]').count(), 1, 'the terminal was not mounted again')

  // A question is not called a permission, on the board or in the sheet.
  await page.getByRole('tab', { name: '看板' }).filter({ visible: true }).click()
  progress(stuck.id, { state: 'waiting', waitingFor: 'permission', question: 'A or B?（A／B）', at: Date.now() - 2 * 60_000 })
  await page.getByText('卡住：等你回答：A or B?（A／B）').first().waitFor()

  // One click shows everything the agent said with the cursor in the reply field; a reply that cannot be sent stays put.
  const openStopped = () => page.getByRole('button', { name: '開啟任務：Stopped', exact: true }).click()
  const stoppedBar = sheet.getByRole('region', { name: '等你', exact: true })
  const reply = stoppedBar.getByRole('textbox', { name: '回覆 agent' })
  const stopAgain = (text) => progress(stopped.id, { state: 'waiting', waitingFor: 'input', at: Date.now() }, text)
  stopAgain(`Finished the search box.\n\n${'What was done, line by line.\n'.repeat(40)}\nShould Esc clear the text?`)
  await openStopped()
  await stoppedBar.getByRole('region', { name: 'agent 最後的回覆' }).getByText('Should Esc clear the text?').waitFor()
  assert.equal(await stoppedBar.getByText('Finished the search box.').count(), 1, 'the first line is not said twice')
  const hidden = await stoppedBar.getByRole('region', { name: 'agent 最後的回覆' }).evaluate((el) => ({ above: el.scrollTop, below: el.scrollHeight - el.clientHeight - el.scrollTop }))
  assert.ok(hidden.above > 0 && hidden.below <= 1, `a long reply opens at its end, where the question is: ${JSON.stringify(hidden)}`)
  await reply.evaluate((el) => new Promise((resolve) => { const look = () => (document.activeElement === el ? resolve() : requestAnimationFrame(look)); look() }))
  await page.keyboard.type('yes')
  await page.keyboard.press('Enter')
  await stoppedBar.getByRole('alert').getByText('agent 沒有在執行').waitFor()
  assert.equal(await reply.inputValue(), 'yes', 'the words are still there')
  assert.deepEqual(writes.filter(([key]) => key === stopped.id), [])
  alive.add(stopped.id)
  await reply.press('Enter')
  await sheet.waitFor({ state: 'detached' })
  assert.deepEqual(writes.filter(([key]) => key === stopped.id).map(([, data]) => data), ['\x1b[200~<vibeflow from="person">\nyes\n</vibeflow>\x1b[201~', '\r'])
  await page.getByText('· 1 張等你').first().waitFor()

  // The card's next stop can be answered too.
  stopAgain(`Finished the refactor. ${'It took a while. '.repeat(20)}Should I merge it?`)
  await page.getByText('· 2 張等你').first().waitFor()
  await openStopped()
  await stoppedBar.getByText('Should I merge it?').waitFor()
  assert.ok(await stoppedBar.getByText('Should I merge it?').evaluate((el) => el.scrollWidth <= el.clientWidth), 'one long line wraps instead of being cut')
  await reply.fill('go on')
  assert.equal(await stoppedBar.getByRole('button', { name: '送出' }).isEnabled(), true, 'an earlier stop being settled does not lock this one')

  // 標成已讀 in a stopped card's sheet settles it there, and the board drops to one waiting card.
  await stoppedBar.getByRole('button', { name: '標成已讀' }).click()
  await stoppedBar.waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  await page.getByText('· 1 張等你').first().waitFor()

  // Nothing left to do: no card is pinned.
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: [quiet], done: [] })
  bus.emit('state:changed', state())
  await page.getByText(/張等你/).first().waitFor({ state: 'detached' })
})

test('Web UI: running cards open the workspace, an empty search says so, finishing counts unsaved work, shortcuts, readable canvas', { skip: !hasWeb && 'run npm run build:web first', timeout: 90_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-ux-e2e-'))
  const { projectPath, cleanup } = await makeRepo()
  setPlatform(createNodePlatform({ userDataDir: tmp }))
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws') })
  const bus = new EventBus()
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write() {}, resize() {},
    kill: async () => {}, isAlive: async () => false, scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const core = createCore({ sessions, bus, version: '9.9.9' })
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: [], done: [] })
  const state = () => core.handlers['vibeflow:getState']()
  const made = {}
  for (const title of ['Dirty', 'Clean', 'Unreadable', 'Waiting', 'Finished', 'Idea']) {
    await core.handlers['vibeflow:createTask']({ title, projectPath, baseBranch: 'main' })
    made[title] = state().board.backlog.find((task) => task.title === title)
  }
  const { task: master } = await core.handlers['vibeflow:createTask']({ title: 'Lead', role: 'master' })
  for (const title of ['Dirty', 'Clean', 'Unreadable']) {
    await core.handlers['pty:start']({ taskId: made[title].id, launch: {} })
    made[title] = state().board.backlog.find((task) => task.title === title)
  }
  fs.writeFileSync(path.join(made.Dirty.worktreePath, 'committed.txt'), 'c\n')
  await git(made.Dirty.worktreePath, 'add', '-A')
  await git(made.Dirty.worktreePath, 'commit', '-m', 'local only')
  fs.writeFileSync(path.join(made.Dirty.worktreePath, 'draft-1.txt'), '1\n')
  fs.writeFileSync(path.join(made.Dirty.worktreePath, 'draft-2.txt'), '2\n')
  fs.rmSync(path.join(made.Unreadable.worktreePath, '.git'))
  core.handlers['vibeflow:setBoard']({
    backlog: [made.Idea],
    in_progress: [made.Dirty, made.Clean, made.Unreadable, made.Waiting, master],
    done: [made.Finished],
  })
  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'ux-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await cleanup(); await removeDir(tmp) })

  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await page.goto(boardUrl(server.loginUrl()))
  const card = (title) => page.getByRole('button', { name: `開啟任務：${title}`, exact: true })
  const boardTab = page.getByRole('tab', { name: '看板' }).filter({ visible: true })
  const search = page.getByRole('searchbox', { name: '搜尋卡片' })
  await card('Dirty').waitFor()

  // A running card with nothing waiting goes straight to its workspace; a waiting or Backlog card opens its sheet.
  await card('Dirty').click()
  await page.waitForURL((url) => url.searchParams.get('view') === 'workspace' && url.searchParams.get('task') === made.Dirty.id)
  assert.equal(await page.getByRole('dialog').count(), 0)
  await page.getByText(/Claude Code · .+ · effort auto · Auto Mode 依設定/).filter({ visible: true }).waitFor()
  await boardTab.click()
  const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 }
  bus.emit('progress:update', {
    taskId: made.Waiting.id,
    progress: { todos: null, runUsage: usage, totalUsage: usage, activity: { state: 'waiting', waitingFor: 'permission', at: Date.now() } },
  })
  await page.getByText('· 1 張等你').waitFor()
  await card('Waiting').click()
  const sheet = page.getByRole('dialog', { name: '任務詳情' })
  await sheet.getByRole('region', { name: '等你', exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  await card('Idea').click()
  await page.getByRole('dialog', { name: '編輯任務' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  // On the factory's side `n` means the factory's box, not the board's form.
  await tabNamed(page, '工廠').click()
  await page.locator('[data-canvas-page]').waitFor()
  await page.keyboard.press('n')
  await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA' && document.activeElement.closest('[data-canvas-page]'))
  assert.equal(await page.getByRole('dialog').count(), 0)

  // On the board shortcuts stay the board's, and not while typing or with a dialog open.
  await boardTab.click()
  await page.keyboard.press('/')
  await page.waitForFunction(() => document.activeElement?.matches('[data-board-search]'))
  assert.equal(await search.inputValue(), '')
  await page.keyboard.type('n/n')
  assert.equal(await search.inputValue(), 'n/n')
  assert.equal(await page.getByRole('dialog').count(), 0)

  // Nothing matches: the board says so, and one action clears search and filters together.
  await search.fill('')
  await page.getByRole('button', { name: '專案篩選' }).click()
  await page.getByRole('menuitemcheckbox', { name: 'project' }).click()
  await page.keyboard.press('Escape')
  await search.fill('no such card')
  const notice = page.getByRole('status').filter({ hasText: '沒有符合的卡片' })
  await notice.waitFor()
  assert.equal(await page.getByText('尚無任務').count(), 0)
  await notice.getByRole('button', { name: '清除篩選' }).click()
  await card('Dirty').waitFor()
  assert.equal(await search.inputValue(), '')
  assert.equal(await page.getByRole('button', { name: '清除篩選' }).count(), 0)

  // A match inside the folded Done column is announced and one click away.
  await search.fill('Finished')
  await page.getByText('張符合', { exact: true }).waitFor()
  await page.getByRole('button', { name: '展開查看' }).click()
  await card('Finished').waitFor()
  await search.fill('')
  await search.blur()

  await page.keyboard.press('Control+n')
  await page.keyboard.press('Shift+N')
  assert.equal(await page.getByRole('dialog').count(), 0)
  await page.getByRole('tab', { name: /更多/ }).filter({ visible: true }).click()
  await page.keyboard.press('n')
  assert.equal(await page.getByRole('dialog').count(), 0, 'an open menu keeps the key')
  await page.keyboard.press('Escape')
  await page.keyboard.press('n')
  const form = page.getByRole('dialog', { name: '新增任務' })
  await form.waitFor()
  assert.equal(await form.getByLabel('任務標題').inputValue(), '', 'the key itself is not typed')
  await page.keyboard.press('Escape')
  await form.waitFor({ state: 'detached' })

  // Finishing says what would be lost, and never shows an unreadable count as none.
  const finish = page.getByRole('dialog', { name: '完成任務' })
  const drop = async (title) => {
    await card(title).getByTitle('拖拉以移動卡片').dragTo(page.locator('section[data-column="done"]'))
    await finish.waitFor()
  }
  const cancel = async () => {
    await finish.getByRole('button', { name: '取消' }).click()
    await finish.waitFor({ state: 'detached' })
  }
  await drop('Dirty')
  await finish.locator('[data-unsaved="lost"]').getByText('2 個檔案還沒 commit，1 個 commit 還沒推送').waitFor()
  await cancel()
  await drop('Clean')
  await finish.locator('[data-unsaved="clear"]').getByText('沒有未 commit 的檔案，沒有未推送的 commit').waitFor()
  await cancel()
  await drop('Unreadable')
  await finish.locator('[data-unsaved="unknown"]').getByText('請先確認要保留的變更都已經 commit 或 push').waitFor()
  await cancel()
  await drop('Lead')
  await finish.getByText('Master 沒有 worktree 與分支').waitFor()
  assert.equal(await finish.locator('[data-unsaved]').count(), 0)
  await cancel()

  // An empty factory opens on its box, with examples to try, and fits every width.
  const first = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  await first.goto(server.loginUrl())
  const box = first.getByRole('textbox', { name: '要完成什麼？' })
  await box.waitFor()
  assert.ok(await first.getByRole('button', { name: '開始規劃' }).isDisabled())
  await first.getByRole('button', { name: '匯出報表時，加上目前的篩選條件' }).click()
  assert.equal(await box.inputValue(), '匯出報表時，加上目前的篩選條件')
  await assertFactoryFits(first)
  await first.close()
})

test('Web UI: taste verify waits in the decision bar, a cardless proposal under 更多, a diff file is marked as taste', { skip: !hasWeb && 'run npm run build:web first', timeout: 120_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-taste-e2e-'))
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  fs.writeFileSync(path.join(projectPath, 'handler.ts'), 'export const handler = () => { try { run() } catch {} }\n')
  setPlatform(createNodePlatform({ userDataDir: tmp }))
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws') })
  const bus = new EventBus()
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write() {}, resize() {},
    kill: async () => {}, isAlive: async () => false, scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const core = createCore({ sessions, bus, version: '9.9.9' })
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: [], done: [] })
  await core.handlers['vibeflow:createTask']({ title: 'Checked card', projectPath, baseBranch: 'main' })
  const state = () => core.handlers['vibeflow:getState']()
  const card = state().board.backlog[0]
  await core.handlers['vibeflow:createTask']({ title: 'Finished card', projectPath, baseBranch: 'main' })
  const finished = state().board.backlog.find((task) => task.title === 'Finished card')
  const verify = (status, extra = {}) => ({ status, round: 2, maxRounds: 2, findings: 2, updatedAt: Date.now(), ...extra })
  const setVerify = (tasteVerify) => {
    setBoard({
      backlog: [],
      in_progress: [{ ...card, worktreePath: projectPath, branch: 'main', tasteVerify }],
      done: [finished],
    })
    bus.emit('state:changed', state())
  }
  setVerify(verify('needs_you', { items: [
    { entryId: null, file: 'handler.ts', problem: 'The catch block swallows the error' },
    { entryId: null, problem: 'Magic number in retry loop' },
  ] }))

  const entry = await core.handlers['taste:add']({ statement: 'Never swallow errors', why: 'Hidden failures cost a night', moment: 'review', projectPath })
  const listed = (await core.handlers['taste:list']()).find((l) => l.entries.some((e) => e.id === entry.id))
  const file = tastePaths(tmp).project(listed.project.key)
  writeLedger(file, applyScore(readLedger(file, listed.project), entry.id, { recurs: 2, notDerivable: 1, costly: 2 }, {
    targetLayer: 'static', whyNotHigher: 'no lint rule can see intent', change: 'add a lint rule', badExample: 'catch {}',
  }, Date.now()))

  const fromCard = await core.handlers['taste:add']({ statement: 'Name the retry budget', why: 'Magic numbers drift', moment: 'review', taskId: finished.id })
  writeLedger(file, applyScore(readLedger(file, listed.project), fromCard.id, { recurs: 2, notDerivable: 1, costly: 2 }, {
    targetLayer: 'static', whyNotHigher: 'a constant has no lint rule', change: 'add a lint rule', badExample: 'retry(3)',
  }, Date.now()))

  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'taste-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await cleanup(); await removeDir(tmp) })
  const page = await openPage(browser, { viewport: { width: 1280, height: 900 } })
  await page.goto(boardUrl(server.loginUrl()))
  await page.getByText('· 1 張等你').first().waitFor()

  await page.getByRole('button', { name: '開啟任務：Checked card', exact: true }).click()
  // The card's sheet carries the decision; 看這段 diff leaves it for the card's diff.
  const sheet = page.getByRole('dialog', { name: '任務詳情' })
  const item = (where, kind) => where.getByRole('region', { name: '等你', exact: true }).locator(`section[aria-label^="${kind}："]`)
  await item(sheet, '驗收需要你').getByRole('heading', { name: 'Checked card' }).waitFor()
  await item(sheet, '驗收需要你').getByText('The catch block swallows the error').waitFor()
  await item(sheet, '驗收需要你').getByText('還有 1 項').waitFor()
  await item(sheet, '驗收需要你').getByText('新候選').waitFor()
  await item(sheet, '驗收需要你').getByRole('button', { name: '看這段 diff' }).click()
  await sheet.waitFor({ state: 'detached' })
  const bar = page.getByRole('region', { name: '等你', exact: true })
  const dialog = page.getByRole('dialog', { name: /handler\.ts/ })
  await dialog.waitFor()

  await dialog.getByRole('button', { name: '標記品味' }).click()
  await dialog.getByRole('textbox', { name: '一句意見' }).fill('Do not swallow the error here')
  await dialog.getByRole('button', { name: '送出' }).click()
  await dialog.getByText('已加入候選').waitFor()
  const marked = await core.handlers['taste:list']()
  assert.ok(marked.flatMap((l) => l.entries).some((e) => e.evidence.some((ev) => ev.kind === 'diff_mark')), 'the mark became a candidate')
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })

  await bar.getByText('The catch block swallows the error').waitFor()
  await page.getByRole('tab', { name: '驗收紀錄' }).filter({ visible: true }).first().click()
  await page.getByRole('button', { name: '再驗收一次' }).waitFor()
  assert.equal(await page.getByRole('button', { name: '再驗收一次' }).locator('xpath=ancestor::section[@aria-label="等你"]').count(), 0, 'the log holds no decision button')
  await bar.getByRole('button', { name: '接受現況' }).click()
  await bar.waitFor({ state: 'detached' })

  // A proposal from a done card is decided in that card's 品味 row.
  await page.getByRole('tab', { name: '看板' }).filter({ visible: true }).click()
  const finishedCard = page.getByRole('button', { name: '開啟任務：Finished card', exact: true })
  await page.getByRole('button', { name: /^(展開已完成|收合)$/ }).first().waitFor()
  if (await page.getByRole('button', { name: '展開已完成' }).count()) await page.getByRole('button', { name: '展開已完成' }).click()
  await finishedCard.click()
  const doneSheet = page.getByRole('dialog', { name: '任務詳情' })
  const onCard = doneSheet.locator('section[aria-label^="品味提案："]')
  await doneSheet.getByText('1 個提案在等你', { exact: false }).waitFor()
  await onCard.getByRole('heading', { name: 'Name the retry budget' }).waitFor()
  await onCard.getByRole('button', { name: '拒絕…' }).click()
  await onCard.getByRole('textbox', { name: '拒絕的理由（必填）' }).fill('Fine as is')
  await onCard.getByRole('button', { name: '拒絕', exact: true }).click()
  await onCard.waitFor({ state: 'detached' })
  assert.equal((await core.handlers['taste:list']()).flatMap((l) => l.entries).find((e) => e.id === fromCard.id).status, 'rejected')
  await page.keyboard.press('Escape')
  await doneSheet.waitFor({ state: 'detached' })

  // A proposal with no card to sit on waits under 更多 › 品味提案.
  await page.getByRole('tab', { name: /^更多/ }).filter({ visible: true }).click()
  await page.getByRole('menuitem', { name: /品味提案/ }).click()
  const proposals = page.getByRole('dialog', { name: '品味提案' })
  const proposal = proposals.locator('section[aria-label^="品味提案："]')
  await proposal.getByRole('heading', { name: 'Never swallow errors' }).waitFor()
  await proposal.getByText(/no lint rule can see intent/).waitFor()
  await proposal.getByRole('button', { name: '拒絕…' }).click()
  assert.equal(await proposal.getByRole('button', { name: '拒絕', exact: true }).isDisabled(), true, 'a reason is required')
  await proposal.getByRole('textbox', { name: '拒絕的理由（必填）' }).fill('Too broad')
  await proposal.getByRole('button', { name: '拒絕', exact: true }).click()
  await proposals.getByText('沒有待決定的提案。').waitFor()
  assert.equal((await core.handlers['taste:list']()).flatMap((l) => l.entries).find((e) => e.id === entry.id).status, 'rejected')
  await page.keyboard.press('Escape')
  await proposals.waitFor({ state: 'detached' })
  await page.getByRole('tab', { name: /^更多/ }).filter({ visible: true }).click()
  assert.equal(await page.getByRole('menuitem', { name: /品味提案/ }).count(), 0, 'the entry goes once nothing waits')
})

test('Web UI: canvas — plan, confirm, a custom flow with a send-back and a confirm step, settings, the gate, the night, reload', { skip: !hasWeb && 'run npm run build:web first', timeout: 300_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-canvas-e2e-'))
  const storeDir = path.join(tmp, 'store')
  const fakeBin = path.join(tmp, 'bin')
  const home = path.join(tmp, 'home')
  for (const d of [storeDir, fakeBin, home]) fs.mkdirSync(d, { recursive: true })
  installFakeAgents(fakeBin)
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  fs.writeFileSync(
    path.join(storeDir, 'vibeflow-state.json'),
    JSON.stringify({
      version: 7,
      board: { backlog: [], in_progress: [], done: [] },
      settings: { autoMode: true, workstationPath: path.join(tmp, 'ws') },
      recentProjects: [{ path: projectPath, name: path.basename(projectPath), lastUsedAt: Date.now() }],
    })
  )
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const host = spawn(
    process.execPath,
    [
      '--experimental-strip-types', '--no-warnings',
      '--import', pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href,
      path.join(root, 'packages', 'cli', 'src', 'bin.ts'),
      '--store-path', storeDir, '--backend', 'pty', '--no-open',
    ],
    {
      env: { ...process.env, [pathKey]: `${fakeBin}${path.delimiter}${process.env[pathKey]}`, HOME: home, USERPROFILE: home, VIBEFLOW_WEB_DIR: webDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  )
  let hostLog = ''
  host.stdout.on('data', (d) => (hostLog += d))
  host.stderr.on('data', (d) => (hostLog += d))
  t.after(async () => {
    host.kill()
    await cleanup()
    await removeDir(tmp)
  })
  const canvas = () => JSON.parse(fs.readFileSync(path.join(storeDir, 'canvas-state.json'), 'utf8'))

  const lock = await waitForLock(storeDir)
  const page = await openPage(browser, { viewport: { width: 1440, height: 900 } })
  await page.goto(`http://127.0.0.1:${lock.port}/home/?token=${encodeURIComponent(lock.token)}`)
  const composer = page.getByRole('textbox', { name: '要完成什麼？' })
  await composer.waitFor()
  assert.equal(new URL(page.url()).searchParams.get('view'), null, 'the factory is what an address without a view opens')

  // AC-1, AC-2: a plan from the box, by keyboard alone; the fake agent writes spec, plan and tasks and reports done.
  await composer.focus()
  await page.keyboard.type('匯出月報')
  await page.getByText('會先判斷類型並寫好規格').waitFor()
  await page.keyboard.press('Control+Enter')
  const waitingCards = page.getByRole('region', { name: '等你決定' })
  await waitingCards.getByText('規格好了，請你確認').waitFor({ timeout: 30_000 })
  assert.equal(await composer.inputValue(), '')
  const board = await page.evaluate(() => window.vibeflow.getState())
  assert.equal(board.board.backlog.length + board.board.in_progress.length, 0, 'no board card')
  assert.deepEqual((await git(projectPath, 'branch', '--format=%(refname:short)')).split('\n'), ['main'], 'no branch')
  const research = () => canvas().researches[0]
  const openRow = (id) => page.locator(`[data-canvas-open="${id}"]`).first()
  const planDrawer = page.locator('[data-canvas-drawer="plan"]')
  await openRow(research().id).focus()
  await page.keyboard.press('Enter')
  await planDrawer.getByRole('region', { name: '確認規格' }).waitFor()
  await planDrawer.locator('[data-canvas-step="plan"] summary').first().click()
  await planDrawer.locator('summary', { hasText: 'spec.md' }).waitFor()
  await assertFactoryFits(page)

  // factory-autopilot AC-21, AC-22: its terminal takes input and keeps it across tabs, full screen and closing.
  const tab = (drawer, name) => drawer.getByRole('tab', { name, exact: true }).click()
  const planTerm = planDrawer.locator('.xterm').first()
  const say = async (text) => {
    await tab(planDrawer, 'Terminal')
    await waitForTerminal(page, 'fake-canvas-agent canvas_r_')
    await planTerm.click()
    await page.keyboard.type(`${text}\n`)
    await waitForTerminal(page, `got:${text}`)
  }
  await say('hello-research')
  await planDrawer.getByText(/目前步驟：規劃/).waitFor()
  await planTerm.evaluate((el) => { el.dataset.kept = 'yes' })
  await planDrawer.getByRole('button', { name: '展開全螢幕' }).click()
  assert.equal((await planDrawer.boundingBox()).width, 1440)
  await assertFactoryFits(page)
  await planDrawer.getByRole('button', { name: '縮回側邊欄' }).click()
  // Beside the list, which keeps 40% of the page.
  assert.equal((await planDrawer.boundingBox()).width, 864)
  const list = await page.locator('[data-canvas-page]').boundingBox()
  assert.ok(list.x + list.width <= (await planDrawer.boundingBox()).x + 1, 'the drawer covers nothing')
  await planDrawer.getByRole('button', { name: '追加或調整' }).click()
  await page.waitForFunction(() => document.activeElement?.id === 'canvas-adjust-text')
  await page.keyboard.press('Escape')
  await planDrawer.waitFor({ state: 'hidden' })
  await page.waitForFunction((id) => document.activeElement?.getAttribute('data-canvas-open') === id, research().id)
  await page.keyboard.press('Enter')
  await tab(planDrawer, 'Terminal')
  await waitForTerminal(page, 'got:hello-research')
  assert.equal(await planTerm.getAttribute('data-kept'), 'yes', 'the same terminal, never mounted again')

  // AC-31: talking to it again reopens it; the end of that turn checks the outputs without a report.
  const confirmRegion = planDrawer.getByRole('region', { name: '確認規格' })
  const confirmButton = confirmRegion.getByRole('button', { name: /^確認(並開始|，)/ })
  const settled = () => eventually(() => research().status === 'awaiting_confirm' && research().settledAt && Date.now() > research().reportedAt + 1200, 'the research is waiting to be confirmed')
  await settled()
  await say('retitle-task')
  await tab(planDrawer, '概覽')
  await planDrawer.getByText('這一回合結束後會自動重新檢查').waitFor()
  assert.equal(await confirmButton.count(), 0)
  await say('finish-turn')
  await eventually(() => research().status === 'awaiting_confirm' && research().proposals[0].title === '匯出按鈕（改）', 'the changed tasks are read again')
  await tab(planDrawer, '概覽')
  await confirmButton.waitFor()
  assert.equal(await planDrawer.getByRole('textbox', { name: '任務標題' }).inputValue(), '匯出按鈕（改）')
  await settled()
  await say('drop-plan')
  await tab(planDrawer, '概覽')
  await planDrawer.getByText('這一回合結束後會自動重新檢查').waitFor()
  await tab(planDrawer, 'Terminal')
  await planTerm.click()
  await page.keyboard.type('finish-turn\n')
  await tab(planDrawer, '概覽')
  await planDrawer.getByText(/缺：缺少 plan\.md/).first().waitFor()
  assert.equal(await confirmButton.count(), 0)
  fs.writeFileSync(path.join(storeDir, 'canvas', 'research', research().id, 'plan.md'), '# Plan\n')
  await planDrawer.getByRole('button', { name: '重新檢查' }).first().click()

  // AC-32: the task's scope can be edited here and goes with it.
  const scope = planDrawer.getByRole('textbox', { name: '「匯出按鈕（改）」的範圍' })
  await scope.waitFor()
  assert.equal(await scope.inputValue(), '只做 CSV')
  await scope.fill('只做 CSV 匯出，對應 AC-1')
  // factory-autopilot AC-3, AC-4: why this kind, and the size worked out from the agent's answers.
  assert.match(await planDrawer.locator('[data-canvas-kind-reason]').textContent(), /要新增匯出按鈕/)
  assert.match(await planDrawer.locator('[data-canvas-scope]').textContent(), /範圍：小/)
  assert.equal(await confirmButton.textContent(), '確認並開始 1 張任務')
  // Without a flow the task waits to be started in one of our own below.
  await chooseOption(planDrawer.getByRole('combobox', { name: '流程', exact: true }), '')
  assert.equal(await confirmButton.textContent(), '確認，產出 1 張任務')
  await confirmButton.click()
  await eventually(() => canvas().tasks[0]?.note === '只做 CSV 匯出，對應 AC-1', 'the task keeps its scope')
  const taskId = canvas().tasks[0].id
  const row = page.locator(`[data-canvas-row="${taskId}"]`)
  await row.waitFor()
  assert.match(await row.textContent(), /待開始，還沒選流程/)

  // AC-35: confirming closes the conversation; 追問 brings it back in a terminal that works.
  await tab(planDrawer, 'Terminal')
  await planDrawer.getByText('規格確認後，對話已關閉').waitFor()
  assert.equal(research().sessionClosed, true)
  await tab(planDrawer, '概覽')
  await planDrawer.getByRole('button', { name: '追問' }).click()
  await planTerm.waitFor()
  await say('follow-up')
  assert.equal(research().status, 'confirmed')
  await page.keyboard.press('Escape')
  assert.ok(await planDrawer.isVisible(), 'the agent gets Esc, not the drawer')

  // AC-36: a confirmed plan can be deleted; its task stays and no longer offers the way back.
  const taskDrawer = page.locator('[data-canvas-drawer="task"]')
  const backToPlan = taskDrawer.getByRole('button', { name: '看原本的規劃' })
  await tab(planDrawer, '概覽')
  await planDrawer.getByRole('button', { name: '匯出按鈕（改）', exact: true }).click()
  await backToPlan.click()
  // The answer comes late, as it does while Windows still holds the folder.
  await page.evaluate(() => {
    const { canvas } = window.vibeflow
    const remove = canvas.deleteResearch
    canvas.deleteResearch = async (id) => {
      await remove(id)
      await new Promise((resolve) => setTimeout(resolve, 1500))
      setTimeout(() => { window.lateDelete = true }, 200)
    }
  })
  const holdButton = planDrawer.getByRole('button', { name: '刪除規劃' })
  await holdButton.scrollIntoViewIfNeeded()
  const hold = await holdButton.boundingBox()
  await page.mouse.move(hold.x + hold.width / 2, hold.y + hold.height / 2)
  await page.mouse.down()
  await eventually(() => canvas().researches.length === 0, 'the research is deleted')
  await page.mouse.up()
  assert.equal(canvas().tasks.length, 1)
  await page.evaluate((id) => document.querySelector(`[data-canvas-open="${id}"]`).click(), taskId)
  await taskDrawer.getByRole('button', { name: '刪除任務' }).waitFor()
  await backToPlan.waitFor({ state: 'detached' })
  await page.waitForFunction(() => window.lateDelete)
  assert.ok(await taskDrawer.getByRole('button', { name: '刪除任務' }).isVisible(), 'a late deletion leaves the task drawer open')
  await tab(taskDrawer, 'Terminal')
  await taskDrawer.getByText('還沒開始').first().waitFor()
  await taskDrawer.getByRole('button', { name: '關閉側邊欄' }).click()

  // AC-6: a flow of our own — 執行 → 驗收 (back to 執行) → 等我確認 → 收工.
  await page.getByRole('button', { name: '流程設定' }).click()
  const settings = page.getByRole('main', { name: '流程設定' })
  assert.equal(await settings.getByRole('navigation', { name: '流程' }).locator('button[aria-current], button:has(span + span)').count(), 7, 'five built-in flows, the roles and the shared settings')
  await settings.getByRole('button', { name: '新增流程' }).click()
  const editor = settings.locator('[data-canvas-editor^="loop-"]')
  await editor.waitFor()
  await editor.getByText('沒寫的話，agent 不會選到它').waitFor()
  await editor.getByRole('textbox', { name: '判斷訊號' }).fill('只改文案')
  const insert = async (gap, kind) => {
    await editor.getByRole('button', { name: gap }).click()
    await editor.getByRole('group', { name: '選要插入的步驟' }).getByRole('button', { name: kind, exact: true }).click()
  }
  await insert('在執行和收工之間插入步驟', '驗收')
  const sendBackTo = editor.getByRole('combobox', { name: '退回到' })
  await chooseOption(sendBackTo, (await readOptions(sendBackTo)).find((o) => o.text.includes('執行')).value)

  // factory-autopilot AC-20: up to three principles, never a blank one.
  const principles = editor.getByRole('group', { name: '判斷準則' })
  const addPrinciple = principles.getByRole('button', { name: '新增準則' })
  await principles.getByText('2／3 條').waitFor()
  await addPrinciple.click()
  assert.ok(await addPrinciple.isDisabled())
  await principles.getByRole('textbox', { name: '準則 3' }).fill('先重現再下結論')
  await principles.getByText('最多 3 條，先刪掉一條才能新增。').waitFor()
  for (let i = 0; i < 2; i++) await principles.getByRole('button', { name: '刪除準則 1' }).click()
  await addPrinciple.click()
  await principles.getByText('先填完空白的那一條。').waitFor()
  await insert('在驗收和收工之間插入步驟', '等我確認')
  assert.equal(await editor.locator('ol[aria-label="步驟"] > li').count(), 4, '執行 → 驗收 → 等我確認 → 收工')
  await assertFactoryFits(page)
  await editor.getByRole('button', { name: '儲存為 v2' }).click()
  await editor.getByText('已存成 v2').waitFor()
  const own = canvas().templates.find((x) => !x.builtin)
  assert.equal(own.signals, '只改文案')
  assert.deepEqual(own.nodes[1].principles, ['先重現再下結論'])
  assert.deepEqual(own.nodes[1].sendBack, { to: own.nodes[0].id, max: 3 })

  // Restoring touches this step's principles only.
  const feature = settings.locator('[data-canvas-editor="builtin:feature"]')
  await settings.getByRole('button', { name: /^新功能/ }).click()
  assert.equal(await feature.getByRole('button', { name: '恢復內建準則' }).count(), 0)
  await feature.getByRole('textbox', { name: '要做的事' }).fill('照規格做')
  for (let i = 0; i < 3; i++) await feature.getByRole('button', { name: '刪除準則 1' }).click()
  await feature.getByText('這一步沒有準則，agent 只照流程內容做。').waitFor()
  await feature.getByRole('button', { name: '恢復內建準則' }).click()
  await feature.getByText('3／3 條').waitFor()
  assert.equal(await feature.getByRole('textbox', { name: '要做的事' }).inputValue(), '照規格做')
  await settings.getByRole('button', { name: '回到工廠' }).click()

  // AC-3: started in that flow, it runs 執行, fails 驗收 once, goes back, passes, then waits at 等我確認.
  await openRow(taskId).click()
  await chooseOption(taskDrawer.getByRole('combobox', { name: '用哪個流程開始' }), own.id)
  await taskDrawer.getByRole('button', { name: '開始', exact: true }).click()
  await tab(taskDrawer, 'Terminal')
  await taskDrawer.getByText(/目前步驟：執行/).waitFor()
  await waitForTerminal(page, `fake-canvas-agent canvas_n_${taskId}_1`)
  // factory-autopilot AC-22: the next step's session takes over the tab.
  await taskDrawer.getByText(/目前步驟：驗收/).waitFor({ timeout: 60_000 })
  await waitForTerminal(page, `fake-canvas-agent canvas_n_${taskId}_2`)
  await taskDrawer.getByRole('button', { name: '關閉側邊欄' }).click()
  await eventually(() => canvas().tasks[0]?.provisionedAt, 'the task gets a worktree')
  const branch = canvas().tasks[0].branch
  assert.ok((await git(projectPath, 'branch', '--list', branch)).includes(branch))
  await eventually(() => canvas().tasks[0]?.waiting?.kind === 'confirm', `the task waits at 等我確認\n${hostLog.slice(-2000)}`, 90_000)
  const runs = canvas().tasks[0].runs
  assert.deepEqual(runs.map((r) => [r.nodeName, r.verdict ?? null]), [['執行', null], ['驗收', 'fail'], ['執行', null], ['驗收', 'pass'], ['等我確認', null]])

  // AC-10: the waiting task leads the page with its question, and opens with its decision bar.
  const decision = page.locator(`[data-canvas-decision="${taskId}"]`)
  await decision.getByText('看過結果後，要通過嗎？').waitFor()
  await openRow(taskId).click()
  const bar = taskDrawer.getByRole('region', { name: '等你', exact: true })
  await bar.waitFor()
  assert.equal(new URL(page.url()).searchParams.get('task'), taskId)
  // factory-autopilot AC-10: a branch with commits keeps its flow, and says so.
  await taskDrawer.getByText(/不能改流程：/).waitFor()

  // AC-12: a reload keeps the open drawer.
  await page.reload()
  await bar.waitFor()

  // AC-13: 通過 finishes the task; the worktree goes, the branch stays.
  const worktree = canvas().tasks[0].worktreePath
  await bar.getByRole('button', { name: '通過' }).click()
  await eventually(() => canvas().tasks[0].status === 'done', 'the task is done')
  assert.ok(!fs.existsSync(worktree), 'worktree removed')
  assert.ok((await git(projectPath, 'branch', '--list', branch)).includes(branch), 'branch kept')
  await decision.waitFor({ state: 'detached' })

  // AC-27/28/29/30: the finished task is under 已完成 and opens read-only.
  const doneRow = page.locator(`[data-canvas-done="${taskId}"]`)
  await doneRow.waitFor()
  assert.match(await doneRow.textContent(), /沒有 PR · 停下 1 次 · 退回 1 次/)
  await tab(taskDrawer, 'Terminal')
  await taskDrawer.getByText('任務已完成，session 都已結束').waitFor()
  await page.reload()
  await taskDrawer.getByRole('tab', { name: '歷程' }).waitFor()
  assert.equal(new URL(page.url()).searchParams.get('task'), taskId)
  await tab(taskDrawer, 'Git diff')
  await taskDrawer.getByText('來源：本地 git').waitFor()
  await tab(taskDrawer, '歷程')
  await taskDrawer.getByText('#4', { exact: true }).waitFor()
  await tab(taskDrawer, '品味')
  await taskDrawer.locator('[data-canvas-output-scoring]').waitFor()
  await taskDrawer.getByRole('button', { name: '關閉側邊欄' }).click()

  // factory-autopilot AC-5, AC-6: a small plan passes its gate and starts by itself, then stops before the PR for changing more than it said.
  await page.getByRole('button', { name: '流程設定' }).click()
  await settings.getByRole('button', { name: /^新功能/ }).click()
  assert.ok(await feature.getByRole('radio', { name: /每次確認/ }).isChecked())
  await feature.getByRole('radio', { name: /小任務自動通過/ }).click()
  await eventually(() => canvas().templates.find((x) => x.id === 'builtin:feature').gate === 'small', 'the gate is saved')
  await settings.getByRole('button', { name: '回到工廠' }).click()
  const submit = async (text) => {
    await composer.fill(text)
    await page.getByRole('button', { name: '開始規劃' }).click()
    await eventually(async () => (await composer.inputValue()) === '', 'the box empties')
  }
  await submit('再匯出一次')
  const second = () => canvas().tasks[1]
  await eventually(() => second()?.provisionedAt, `the plan passes by itself\n${hostLog.slice(-2000)}`, 60_000)
  assert.equal(second().approval.by, 'auto')
  await eventually(() => second().waiting, `the task stops for the person\n${hostLog.slice(-2000)}`, 90_000)
  assert.equal(second().waiting.kind, 'scope_exceeded', JSON.stringify(second().waiting))
  await openRow(second().id).click()
  await taskDrawer.getByText(/規格自動通過/).waitFor()
  await bar.getByRole('button', { name: '接受這些改動' }).waitFor()
  await taskDrawer.getByRole('button', { name: '關閉側邊欄' }).click()

  // factory-autopilot AC-24, AC-26, AC-31: a plan for the night waits on the list, is checked at once, runs in the shift and is reported after it.
  const nightPanel = page.locator('[data-canvas-night]')
  assert.equal(await nightPanel.count(), 0, 'nothing on the list')
  await chooseOption(page.getByRole('combobox', { name: '規格通過後' }), 'night')
  await submit('晚上匯出')
  const third = () => canvas().tasks[2]
  await eventually(() => third()?.waiting?.kind === 'preflight', `no GitHub remote, so the check fails\n${hostLog.slice(-2000)}`, 60_000)
  assert.match(third().waiting.reason, /沒有 GitHub remote/)
  assert.equal(third().branch, undefined, 'nothing is made before the night')
  await nightPanel.locator('[data-canvas-night-task] button').first().click()
  await bar.getByRole('button', { name: '重新檢查' }).waitFor()
  await bar.getByRole('button', { name: '移出夜班' }).click()
  await eventually(() => third().status === 'confirmed' && !third().night, 'off the list')
  await page.evaluate(([taskId, templateId]) => window.vibeflow.canvas.nightAdd({ taskId, templateId }), [third().id, own.id])
  await nightPanel.getByText('入夜檢查通過').waitFor()
  await taskDrawer.getByRole('button', { name: '關閉側邊欄' }).click()
  await assertFactoryFits(page)
  await nightPanel.getByRole('button', { name: '開始夜班' }).click()
  await eventually(() => third().waiting?.kind === 'confirm', `the night runs it\n${hostLog.slice(-2000)}`, 90_000)
  await page.reload()
  await nightPanel.getByRole('button', { name: '結束夜班' }).click()
  const nightResults = page.locator('[data-canvas-night-report]')
  await nightResults.getByText('等你決定').waitFor()
  await page.reload()
  await nightResults.getByRole('button', { name: '看完了' }).click()
  await nightResults.waitFor({ state: 'detached' })
  await page.getByRole('combobox', { name: '規格通過後' }).getByText('排進夜班').waitFor()
})

test('Web UI: canvas — a node that stops on a question shows it and takes the answer from the decision bar, with the PR chip (AC-22, AC-24)', { skip: !hasWeb && 'run npm run build:web first', timeout: 120_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-canvas-ask-e2e-'))
  const storeDir = path.join(tmp, 'store')
  const fakeBin = path.join(tmp, 'bin')
  const home = path.join(tmp, 'home')
  for (const d of [storeDir, fakeBin, home]) fs.mkdirSync(d, { recursive: true })
  installFakeAgents(fakeBin)
  if (canFakeGh) {
    fs.writeFileSync(path.join(fakeBin, 'gh'), `#!/bin/sh\nexec "${process.execPath}" "${path.join(root, 'e2e', 'fake-gh.mjs')}" "$@"\n`, { mode: 0o755 })
  }
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  // The fake gh answers PR #105 for any branch of a repo named VibeFlow. Without it (Windows)
  // a github.com origin would send git to the real host through the credential manager.
  if (canFakeGh) await git(projectPath, 'remote', 'add', 'origin', 'https://github.com/e2e/VibeFlow.git')
  fs.writeFileSync(
    path.join(storeDir, 'vibeflow-state.json'),
    JSON.stringify({ version: 7, board: { backlog: [], in_progress: [], done: [] }, settings: { autoMode: true, workstationPath: path.join(tmp, 'ws') } })
  )
  fs.writeFileSync(
    path.join(storeDir, 'canvas-state.json'),
    JSON.stringify({ tasks: [{ id: 'adj00001', title: '問問題再調整', projectPath, projectName: path.basename(projectPath), after: [], status: 'confirmed', createdAt: Date.now(), runs: [] }, { id: 'ask00001', title: '問問題的任務', projectPath, projectName: path.basename(projectPath), after: [], status: 'confirmed', createdAt: Date.now(), runs: [] }], researches: [] })
  )
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const host = spawn(
    process.execPath,
    [
      '--experimental-strip-types', '--no-warnings',
      '--import', pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href,
      path.join(root, 'packages', 'cli', 'src', 'bin.ts'),
      '--store-path', storeDir, '--backend', 'pty', '--no-open',
    ],
    {
      env: { ...process.env, [pathKey]: `${fakeBin}${path.delimiter}${process.env[pathKey]}`, HOME: home, USERPROFILE: home, VIBEFLOW_WEB_DIR: webDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  )
  let hostLog = ''
  host.stdout.on('data', (d) => (hostLog += d))
  host.stderr.on('data', (d) => (hostLog += d))
  t.after(async () => {
    host.kill()
    await cleanup()
    await removeDir(tmp)
  })
  const canvas = () => JSON.parse(fs.readFileSync(path.join(storeDir, 'canvas-state.json'), 'utf8'))

  const asked = () => canvas().tasks.find((x) => x.id === 'ask00001')

  const lock = await waitForLock(storeDir)
  const page = await openPage(browser, { viewport: { width: 1440, height: 900 } })
  await page.goto(`http://127.0.0.1:${lock.port}/home/?token=${encodeURIComponent(lock.token)}`)
  const composer = page.getByRole('textbox', { name: '要完成什麼？' })
  await composer.waitFor()
  await page.evaluate(async () => {
    const template = await window.vibeflow.canvas.createTemplate({ name: '問答' })
    window.__askLoop = template.id
    await window.vibeflow.canvas.place({ taskId: 'ask00001', templateId: template.id })
  })

  await eventually(() => asked()?.waiting?.kind === 'question', `the node waits on its question\n${hostLog.slice(-2000)}`, 60_000)
  assert.match(asked().waiting.message, /要送出這則回覆嗎？/)
  await page.locator('[data-canvas-decision="ask00001"]').getByText('agent 在等你回答').waitFor()
  await page.locator('[data-canvas-open="ask00001"]').click()
  const nodeDrawer = page.locator('[data-canvas-drawer="task"]')
  const bar = nodeDrawer.getByRole('region', { name: '等你', exact: true })
  await bar.waitFor()
  const said = bar.getByRole('region', { name: 'agent 最後的回覆' })
  assert.match(await said.textContent(), /擬好的 PR 回覆：已改成 useMemo。\s*要送出這則回覆嗎？/)
  assert.match(await bar.textContent(), /等你回覆/)

  // AC-24: the drawer carries the card's PR chip; a draft PR can be marked ready from it.
  if (canFakeGh) {
    await nodeDrawer.getByText('PR #105').waitFor({ timeout: 20_000 })
    await nodeDrawer.getByText('Draft', { exact: true }).waitFor()
    await nodeDrawer.getByRole('button', { name: '展開 PR 狀態' }).click()
    await nodeDrawer.getByRole('link', { name: 'build' }).waitFor()
    await nodeDrawer.getByRole('button', { name: 'Ready for review' }).click()
    await nodeDrawer.getByRole('button', { name: 'Ready for review' }).waitFor({ state: 'detached' })
    await nodeDrawer.getByRole('button', { name: '收合 PR 狀態' }).click()
  }

  await bar.getByRole('textbox').fill('送出')
  await bar.getByRole('button', { name: '送出' }).click()
  await eventually(async () => !(await bar.isVisible()), 'the decision bar goes once answered')
  await eventually(() => asked().status === 'done', `the answered node reports and the task finishes\n${hostLog.slice(-2000)}`, 60_000)
  assert.equal(asked().runs.filter((r) => r.nodeName === '執行').length, 1, 'answered in the same session, not a rerun')

  // factory-autopilot AC-14, AC-15: a change typed in the drawer is assessed, confirmed and picked up.
  fs.mkdirSync(path.join(storeDir, 'canvas', 'tasks', 'adj00001'), { recursive: true })
  fs.writeFileSync(path.join(storeDir, 'canvas', 'tasks', 'adj00001', 'spec.md'), '# spec\n\n## 驗收條件\n\n- AC-1：先做到\n')
  const second = () => canvas().tasks.find((x) => x.id === 'adj00001')
  await page.evaluate(() => window.vibeflow.canvas.place({ taskId: 'adj00001', templateId: window.__askLoop }))
  await eventually(() => second().waiting?.kind === 'question', `the second task waits\n${hostLog.slice(-2000)}`, 60_000)
  await page.locator('[data-canvas-open="adj00001"]').click()
  await nodeDrawer.getByRole('heading', { name: '問問題再調整' }).waitFor()
  await nodeDrawer.getByRole('textbox', { name: '追加或調整' }).fill('多一條條件')
  await nodeDrawer.getByRole('button', { name: '送出調整' }).click()
  await bar.getByRole('button', { name: '確認新版' }).waitFor({ timeout: 60_000 })
  assert.match(await bar.textContent(), /新增 AC-2/)
  // factory-autopilot AC-23: the paused step stays readable without taking input.
  await nodeDrawer.getByRole('tab', { name: 'Terminal' }).click()
  await nodeDrawer.getByText(/正在評估調整，「執行」已暫停/).waitFor()
  await waitForTerminal(page, 'fake-canvas-agent canvas_n_adj00001_1')
  await nodeDrawer.locator('.xterm:visible').click()
  await page.keyboard.type('must-not-arrive\n')
  await nodeDrawer.getByRole('button', { name: '看評估的 session' }).click()
  await waitForTerminal(page, 'fake-canvas-agent canvas_a_adj00001_1')
  assert.ok(!(await nodeDrawer.locator('.xterm-rows').allTextContents()).join('').includes('must-not-arrive'))
  await nodeDrawer.getByRole('tab', { name: '概覽' }).click()
  await nodeDrawer.getByRole('region', { name: '新版草稿' }).getByText('AC-2').first().waitFor()
  await bar.getByRole('button', { name: '確認新版' }).click()
  await eventually(() => second().status === 'done', () => `the task finishes on the new version\n${JSON.stringify({ status: second().status, waiting: second().waiting, runs: second().runs })}\n${hostLog.slice(-2000)}`, 60_000)
  assert.equal(second().runs.at(-1).specVersion, 2)
  assert.match(fs.readFileSync(path.join(storeDir, 'canvas', 'tasks', 'adj00001', 'spec.md'), 'utf8'), /AC-2/)
  await nodeDrawer.getByText('規格 v2（使用中）').waitFor()
  await nodeDrawer.getByRole('textbox', { name: '以這張為基礎開新任務' }).waitFor()

  // Cut off from core, the page keeps what it last knew and takes no action.
  host.kill()
  await page.getByText('已和 VibeFlow 斷線').waitFor()
  assert.ok(await composer.isDisabled())
  assert.ok(await nodeDrawer.getByRole('textbox', { name: '以這張為基礎開新任務' }).isDisabled())
})

test('Web UI: factory — planning asks on the page, work survives the host ending, a project without a remote can finish (factory-first)', { skip: !hasWeb && 'run npm run build:web first', timeout: 180_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-factory-e2e-'))
  const storeDir = path.join(tmp, 'store')
  const fakeBin = path.join(tmp, 'bin')
  const home = path.join(tmp, 'home')
  for (const d of [storeDir, fakeBin, home]) fs.mkdirSync(d, { recursive: true })
  installFakeAgents(fakeBin)
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  fs.writeFileSync(
    path.join(storeDir, 'vibeflow-state.json'),
    JSON.stringify({
      version: 7,
      board: { backlog: [], in_progress: [], done: [] },
      settings: { autoMode: true, workstationPath: path.join(tmp, 'ws') },
      recentProjects: [{ path: projectPath, name: path.basename(projectPath), lastUsedAt: Date.now() }],
    })
  )
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  let hostLog = ''
  const startHost = () => {
    const child = spawn(
      process.execPath,
      [
        '--experimental-strip-types', '--no-warnings',
        '--import', pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href,
        path.join(root, 'packages', 'cli', 'src', 'bin.ts'),
        '--store-path', storeDir, '--backend', 'pty', '--no-open',
      ],
      {
        env: { ...process.env, [pathKey]: `${fakeBin}${path.delimiter}${process.env[pathKey]}`, HOME: home, USERPROFILE: home, VIBEFLOW_WEB_DIR: webDir },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    )
    child.stdout.on('data', (d) => (hostLog += d))
    child.stderr.on('data', (d) => (hostLog += d))
    return child
  }
  let host = startHost()
  t.after(async () => {
    host.kill()
    await cleanup()
    await removeDir(tmp)
  })
  const canvas = () => JSON.parse(fs.readFileSync(path.join(storeDir, 'canvas-state.json'), 'utf8'))
  const plan = () => canvas().researches[0]
  const task = () => canvas().tasks[0]

  const page = await openPage(browser, { viewport: { width: 1440, height: 900 } })
  const open = async () => {
    const lock = await waitForLock(storeDir)
    await page.goto(`http://127.0.0.1:${lock.port}/home/?token=${encodeURIComponent(lock.token)}`)
    await page.locator('[data-canvas-page]').waitFor()
  }
  await open()
  const composer = page.getByRole('textbox', { name: '要完成什麼？' })
  // AC-7, AC-8, AC-27: the first visit explains itself, says what this project lacks, and keeps a draft.
  await page.getByRole('region', { name: '工廠怎麼運作' }).getByText('Draft PR', { exact: false }).first().waitFor()
  await page.getByText('這個專案沒有 GitHub remote').waitFor()
  await composer.fill('規劃先問、做到一半：匯出月報')
  await page.reload()
  await page.getByText('會先判斷類型並寫好規格').waitFor()
  assert.equal(await composer.inputValue(), '規劃先問、做到一半：匯出月報')
  await composer.focus()
  await page.keyboard.press('Control+Enter')

  // AC-9: its question stands on the page, and is answered there.
  const card = () => page.locator(`[data-canvas-decision="${plan().id}"]`)
  await eventually(() => plan()?.waiting?.kind === 'question', `planning asks\n${hostLog.slice(-2000)}`, 30_000)
  await card().getByText('匯出要用哪一種編碼？').waitFor()
  assert.equal(await page.title(), '(1) VibeFlow')
  await page.getByRole('tab', { name: '工廠，1 件等你決定' }).or(page.getByRole('tab', { name: /^工廠/ })).filter({ visible: true }).first().waitFor()
  await card().getByRole('textbox').fill('用 1')
  await page.keyboard.press('Enter')
  await eventually(() => plan().status === 'awaiting_confirm', `the answer goes on\n${hostLog.slice(-2000)}`, 30_000)

  // AC-11: another answer than the one suggested goes back into the spec before anything starts.
  const reported = plan().reportedAt
  await card().getByRole('textbox').fill('不要')
  assert.equal(await card().getByRole('button', { name: /^確認並/ }).count(), 0)
  await card().getByRole('button', { name: '送出答案，更新規格' }).click()
  await eventually(() => plan().status === 'awaiting_confirm' && plan().reportedAt > reported, `the spec takes the answer\n${hostLog.slice(-2000)}`, 30_000)
  assert.equal(plan().scope.questions[0].suggestion, '不要')
  await card().getByText('驗收條件與 1 張任務').click()
  await card().getByText('AC-1').first().waitFor()
  await card().getByRole('button', { name: '確認並開始 1 張任務' }).click()

  // AC-15: the host ends in the middle of the step; the next one goes on in the same conversation and run.
  // Its conversation is filed under the folder links lead to: on macOS the temp folder is one.
  const begun = ({ worktreePath, runs: [{ sessionId }] }) => [worktreePath, fs.realpathSync(worktreePath)].some((dir) => fs.existsSync(path.join(claudeProjectDir(home, dir), `${sessionId}.jsonl`)))
  await eventually(() => task()?.runs[0]?.sessionId && begun(task()), `the step is at work\n${hostLog.slice(-2000)}`, 60_000)
  const ended = new Promise((resolve) => host.once('exit', resolve))
  host.kill('SIGKILL')
  await ended
  host = startHost()
  await eventually(() => task().runs[0].reopened === 1, `the step comes back\n${hostLog.slice(-2000)}`, 30_000)
  await open()
  await eventually(() => task().waiting, `the step ends and the flow goes on\n${hostLog.slice(-2000)}`, 90_000)
  assert.deepEqual(task().runs.slice(0, 2).map((r) => [r.nodeName, r.result]), [['實作', 'done'], ['驗收', 'fail']])

  // AC-14: there is nowhere to push, which is said without starting an agent; the branch stays.
  assert.equal(task().waiting.kind, 'pr_blocked', JSON.stringify(task().waiting))
  assert.ok(!task().runs.some((r) => r.nodeName === '開 PR'))
  const { id, branch } = task()
  const decision = page.locator(`[data-canvas-decision="${id}"]`)
  await decision.getByRole('button', { name: '不開 PR，直接收工' }).click()
  await eventually(() => task().status === 'done', () => `it finishes without one\n${JSON.stringify(task().waiting)}\n${hostLog.slice(-2000)}`, 60_000)
  assert.ok((await git(projectPath, 'branch', '--list', branch)).includes(branch), 'branch kept')

  // AC-23, AC-25, AC-28: its screenshots outlive it, the drawer stands beside the list, and the keyboard is enough.
  await page.locator(`[data-canvas-done="${id}"] [data-canvas-open]`).focus()
  await page.keyboard.press('Enter')
  const drawer = page.locator('[data-canvas-drawer="task"]')
  await drawer.getByRole('tab', { name: '概覽' }).focus()
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight')
  assert.match(await drawer.getByRole('tab', { selected: true }).textContent(), /^產出/)
  await drawer.getByText('AC-1.png').waitFor()
  const beside = async () => {
    const list = await page.locator('[data-canvas-page]').boundingBox()
    return list.x + list.width <= (await drawer.boundingBox()).x + 1
  }
  assert.ok(await beside())
  await page.setViewportSize({ width: 1024, height: 800 })
  assert.ok(!(await beside()), 'over the list where there is no room')
  await assertFactoryFits(page)

  // AC-24: the search reaches a finished task by its branch, and says when nothing fits.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.keyboard.press('Escape')
  await page.keyboard.press('/')
  await page.keyboard.type(branch.slice(0, 8))
  await page.getByText('找到 1 張').waitFor()
  await page.keyboard.type('zzz')
  await page.getByText('沒有符合條件的任務。').waitFor()
  await page.getByRole('button', { name: '清除條件' }).click()

  // AC-19: a finished task's record can go; its branch does not.
  await page.locator(`[data-canvas-done="${id}"] [data-canvas-open]`).click()
  await drawer.getByRole('tab', { name: '概覽' }).click()
  await drawer.getByRole('button', { name: '刪除紀錄' }).click({ delay: 1500 })
  await eventually(() => canvas().tasks.length === 0, 'the record is deleted')
  assert.ok((await git(projectPath, 'branch', '--list', branch)).includes(branch))

  // AC-16: an agent that ends by itself is said so, and goes on from there.
  await composer.fill('規劃中斷：匯出週報')
  await page.getByRole('button', { name: '開始規劃' }).click()
  const second = () => canvas().researches[1]
  await eventually(() => second()?.waiting?.kind === 'session_lost', `the exit is noticed\n${hostLog.slice(-2000)}`, 30_000)
  await page.locator(`[data-canvas-decision="${second().id}"]`).getByRole('button', { name: '繼續規劃' }).click()
  await eventually(() => second().status === 'awaiting_confirm', `planning goes on\n${hostLog.slice(-2000)}`, 30_000)
})

test('Web UI: factory — a small order skips the split, a large one goes from role to role and batch to batch (factory-roles)', { skip: !hasWeb && 'run npm run build:web first', timeout: 180_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-roles-e2e-'))
  const storeDir = path.join(tmp, 'store')
  const fakeBin = path.join(tmp, 'bin')
  const home = path.join(tmp, 'home')
  for (const d of [storeDir, fakeBin, home]) fs.mkdirSync(d, { recursive: true })
  installFakeAgents(fakeBin)
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  fs.writeFileSync(
    path.join(storeDir, 'vibeflow-state.json'),
    JSON.stringify({
      version: 7,
      board: { backlog: [], in_progress: [], done: [] },
      settings: { autoMode: true, workstationPath: path.join(tmp, 'ws') },
      recentProjects: [{ path: projectPath, name: path.basename(projectPath), lastUsedAt: Date.now() }],
    })
  )
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  let hostLog = ''
  const startHost = () => {
    const child = spawn(
      process.execPath,
      [
        '--experimental-strip-types', '--no-warnings',
        '--import', pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href,
        path.join(root, 'packages', 'cli', 'src', 'bin.ts'),
        '--store-path', storeDir, '--backend', 'pty', '--no-open',
      ],
      {
        env: { ...process.env, [pathKey]: `${fakeBin}${path.delimiter}${process.env[pathKey]}`, HOME: home, USERPROFILE: home, VIBEFLOW_WEB_DIR: webDir },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    )
    child.stdout.on('data', (d) => (hostLog += d))
    child.stderr.on('data', (d) => (hostLog += d))
    return child
  }
  const host = startHost()
  t.after(async () => {
    host.kill()
    await cleanup()
    await removeDir(tmp)
  })
  const canvas = () => JSON.parse(fs.readFileSync(path.join(storeDir, 'canvas-state.json'), 'utf8'))

  const page = await openPage(browser, { viewport: { width: 1440, height: 900 } })
  const open = async () => {
    const lock = await waitForLock(storeDir)
    await page.goto(`http://127.0.0.1:${lock.port}/home/?token=${encodeURIComponent(lock.token)}`)
    await page.locator('[data-canvas-page]').waitFor()
  }
  await open()
  const log = () => `\n${JSON.stringify({ r: canvas().researches.map((r) => [r.title, r.status, r.waiting]), t: canvas().tasks.map((x) => [x.title, x.status, x.waiting]) })}\n${hostLog.slice(-1500)}`
  const order = async (text, size) => {
    await page.getByRole('textbox', { name: '要完成什麼？' }).fill(text)
    if (size) await page.getByLabel('規模').selectOption({ label: size })
    await page.getByRole('button', { name: '開始規劃' }).click()
    await eventually(() => canvas().researches.some((r) => r.title === text), 'the order is taken')
  }
  const plan = (title) => canvas().researches.find((r) => r.title === title)
  const drawer = page.locator('[data-canvas-drawer]')
  const openPlan = async (id) => {
    await page.locator(`[data-canvas-open="${id}"]`).first().click()
    await drawer.getByRole('tab', { name: '概覽' }).click()
  }
  /** Everything a task does by itself, then the end the person gives it: there is no remote. */
  const finish = async (title) => {
    const task = () => canvas().tasks.find((x) => x.title === title)
    await eventually(() => task()?.waiting?.kind === 'pr_blocked', () => `${title} is done${log()}`, 90_000)
    await page.locator(`[data-canvas-decision="${task().id}"]`).getByRole('button', { name: '不開 PR，直接收工' }).click()
    await eventually(() => task().status === 'done', () => `${title} is put away${log()}`, 60_000)
    return task()
  }

  // A small order: one short plan, no split, two steps (AC-1, AC-2).
  await order('小改：按鈕文案')
  await eventually(() => plan('小改：按鈕文案').status === 'awaiting_confirm', () => `the small order is planned${log()}`, 30_000)
  assert.equal(plan('小改：按鈕文案').route, 'quick')
  await openPlan(plan('小改：按鈕文案').id)
  await drawer.getByText('小改動').first().waitFor()
  await assertFactoryFits(page)
  await drawer.getByRole('region', { name: '確認規格' }).getByRole('button', { name: /^確認並開始/ }).click()
  await finish('小改：按鈕文案')
  assert.equal(canvas().tasks[0].placement.templateName, '小改動')
  await page.keyboard.press('Escape')

  // A large one: every role in a session of its own, then a confirm that lists the batches (AC-5, AC-10).
  await order('大型：匯出報表')
  const large = () => plan('大型：匯出報表')
  await eventually(() => large().status === 'awaiting_confirm', () => `the roles plan it${log()}`, 40_000)
  assert.deepEqual(large().stages.map((x) => x.role), ['intake', 'pm', 'architect', 'po'])
  await openPlan(large().id)
  const batches = drawer.getByRole('region', { name: '批次' })
  await batches.getByText('第 2 批：xlsx 格式').waitFor()
  for (const role of ['產品經理', '架構師', '產品負責人']) await drawer.getByText(role).filter({ visible: true }).first().waitFor()
  await assertFactoryFits(page)
  if (process.env.VF_SHOTS) await page.screenshot({ path: path.join(process.env.VF_SHOTS, 'large-confirm.png') })
  await drawer.getByRole('region', { name: '確認規格' }).getByRole('button', { name: /^確認並開始/ }).click()
  await batches.getByText('在等「csv 格式」').waitFor()
  await page.locator(`[data-canvas-row="${large().id}"]`).getByText('第 1／2 批進行中').waitFor()
  await assertFactoryFits(page)
  if (process.env.VF_SHOTS) await page.screenshot({ path: path.join(process.env.VF_SHOTS, 'batches.png') })

  // The first batch ends, and the next is split by itself; its task is its own branch.
  const first = await finish('匯出 csv')
  await eventually(() => plan('大型：匯出報表：xlsx 格式')?.status === 'awaiting_confirm', () => `the second batch is split${log()}`, 60_000)
  const child = plan('大型：匯出報表：xlsx 格式')
  await openPlan(child.id)
  await drawer.getByText('屬於大型訂單：').waitFor()
  await assertFactoryFits(page)
  await drawer.getByRole('region', { name: '確認規格' }).getByRole('button', { name: /^確認並開始/ }).click()
  const second = await finish('匯出 xlsx')
  assert.ok(first.branch && second.branch && first.branch !== second.branch)
  await page.locator(`[data-canvas-row="${large().id}"]`).waitFor({ state: 'detached' })

  // Who does what is set in one place.
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '流程設定' }).click()
  const settings = page.getByRole('main', { name: '流程設定' })
  await settings.getByRole('navigation', { name: '流程' }).getByRole('button', { name: /^角色/ }).click()
  await settings.getByText('產品負責人').first().waitFor()
  await assertFactoryFits(page)
  if (process.env.VF_SHOTS) {
    await page.setViewportSize({ width: 375, height: 900 })
    await page.screenshot({ path: path.join(process.env.VF_SHOTS, 'roles-375.png') })
  }
})

test('Web UI: a factory task in the cloud — add an environment by picking it and by its id, choose it, follow the session, take its PR over', { skip: (!hasWeb && 'run npm run build:web first') || (!canFakeGh && 'the stand-ins for gh and git are shell scripts'), timeout: 180_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-cloud-e2e-'))
  const storeDir = path.join(tmp, 'store')
  const fakeBin = path.join(tmp, 'bin')
  const home = path.join(tmp, 'home')
  for (const d of [storeDir, fakeBin, path.join(home, '.claude')]) fs.mkdirSync(d, { recursive: true })
  installFakeAgents(fakeBin)
  const { root: repoRoot, projectPath, remotePath, cleanup } = await makeRepo({ withRemote: true })
  const settingsFile = path.join(home, '.claude', 'settings.json')
  fs.writeFileSync(settingsFile, JSON.stringify({ model: 'opus', remote: { defaultEnvironmentId: 'env_usual0001' } }))
  const told = path.join(tmp, 'cloud.jsonl')
  const pr = path.join(tmp, 'pr.json')
  // Claude Code's own list of environments, `claude --cloud`, a GitHub remote and `gh`, all made up.
  const script = (name, js) => {
    fs.writeFileSync(path.join(tmp, `${name}.cjs`), js)
    return `NODE_OPTIONS= exec "${process.execPath}" "${path.join(tmp, `${name}.cjs`)}" "$@"`
  }
  fs.renameSync(path.join(fakeBin, 'claude'), path.join(fakeBin, 'claude-here'))
  fs.writeFileSync(path.join(fakeBin, 'claude'), `#!/bin/sh
case " $* " in *" /remote-env "*|*" --cloud "*) ${script('cloud', `const fs = require('fs')
const args = process.argv.slice(2)
if (args.includes('/remote-env')) {
  console.log('Select remote environment\\r\\n > Node 22 (env_picked0002)')
  process.stdin.on('data', () => {
    const now = JSON.parse(fs.readFileSync(${JSON.stringify(settingsFile)}, 'utf8'))
    fs.writeFileSync(${JSON.stringify(settingsFile)}, JSON.stringify({ ...now, remote: { defaultEnvironmentId: 'env_picked0002' } }))
    console.log('Set default remote environment to Node 22 (env_picked0002)')
  })
} else {
  fs.appendFileSync(${JSON.stringify(told)}, JSON.stringify(args) + '\\n')
  console.log(args.includes('-p') ? '{"ok":true,"session_id":"session_01Fake"}' : 'View: https://claude.ai/code/session_01Fake')
}`)};; esac
exec "${path.join(fakeBin, 'claude-here')}" "$@"
`, { mode: 0o755 })
  const realGit = (process.env.PATH ?? '').split(path.delimiter).map((d) => path.join(d, 'git')).find((f) => fs.existsSync(f))
  fs.writeFileSync(path.join(fakeBin, 'git'), `#!/bin/sh\ncase "$*" in *"remote get-url origin"*) echo https://github.com/acme/shop.git; exit 0;; esac\nexec "${realGit}" "$@"\n`, { mode: 0o755 })
  fs.writeFileSync(path.join(fakeBin, 'gh'), `#!/bin/sh
case "$*" in
  "repo view"*) echo '{"viewerPermission":"ADMIN"}';;
  "pr view 7 "*"isCrossRepository"*) cat "${pr}";;
  "pr list"*"isCrossRepository"*) echo '[]';;
  *) exit 1;;
esac
`, { mode: 0o755 })
  fs.writeFileSync(path.join(storeDir, 'vibeflow-state.json'), JSON.stringify({
    version: 7,
    board: { backlog: [], in_progress: [], done: [] },
    settings: { autoMode: true, workstationPath: path.join(tmp, 'ws') },
    recentProjects: [{ path: projectPath, name: path.basename(projectPath), lastUsedAt: Date.now() }],
  }))
  const host = spawn(
    process.execPath,
    [
      '--experimental-strip-types', '--no-warnings',
      '--import', pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href,
      path.join(root, 'packages', 'cli', 'src', 'bin.ts'),
      '--store-path', storeDir, '--backend', 'pty', '--no-open',
    ],
    { env: { ...process.env, PATH: `${fakeBin}${path.delimiter}${process.env.PATH}`, HOME: home, VIBEFLOW_WEB_DIR: webDir }, stdio: ['ignore', 'pipe', 'pipe'] }
  )
  let hostLog = ''
  host.stdout.on('data', (d) => (hostLog += d))
  host.stderr.on('data', (d) => (hostLog += d))
  t.after(async () => {
    host.kill()
    await cleanup()
    await removeDir(tmp)
  })
  const canvas = () => JSON.parse(fs.readFileSync(path.join(storeDir, 'canvas-state.json'), 'utf8'))
  const lock = await waitForLock(storeDir)
  const page = await openPage(browser, { viewport: { width: 1440, height: 900 } })
  await page.goto(`http://127.0.0.1:${lock.port}/home/?token=${encodeURIComponent(lock.token)}`)
  const composer = page.getByRole('textbox', { name: '要完成什麼？' })
  await composer.waitFor()

  // With no environment yet, the choice itself leads to where they are added.
  const box = page.locator('[data-canvas-page]')
  await chooseOption(box.getByRole('combobox', { name: '執行位置' }), 'manage')
  const section = page.getByRole('region', { name: '雲端環境' })
  await section.getByText('還沒有加入環境').waitFor()
  await section.getByRole('button', { name: '加入 Claude Code 目前的預設環境' }).waitFor()
  await section.getByRole('button', { name: '從 Claude 帳號加入' }).click()
  await waitForTerminal(page, 'env_picked0002')
  await section.locator('.xterm-helper-textarea').focus()
  await page.keyboard.press('Enter')
  await section.locator('[data-cloud-environment="env_picked0002"]').waitFor()
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')), { model: 'opus', remote: { defaultEnvironmentId: 'env_usual0001' } }, 'the usual environment is back')

  await section.getByRole('textbox', { name: '環境 ID' }).fill('nope')
  await section.getByRole('button', { name: '用 ID 加入' }).click()
  await section.getByRole('alert').waitFor()
  await chooseOption(section.getByRole('combobox', { name: '環境屬於哪個 CLI' }), 'codex')
  await section.getByRole('textbox', { name: '環境 ID' }).fill('68ab12cd')
  await section.getByRole('textbox', { name: '顯示名稱' }).fill('Codex web')
  await section.getByRole('button', { name: '用 ID 加入' }).click()
  await section.locator('[data-cloud-environment="68ab12cd"]').waitFor()
  await section.getByRole('textbox', { name: '「Node 22」的名稱' }).fill('前端')
  await page.keyboard.press('Enter')
  await eventually(() => canvas().settings.cloudEnvironments.some((e) => e.name === '前端'), 'the new name is kept')
  await assertFactoryFits(page)
  await page.getByRole('button', { name: '回到工廠' }).click()

  // Chosen when it is handed over, and still there to change on the plan.
  await chooseOption(box.getByRole('combobox', { name: '執行位置' }), 'claude:env_picked0002')
  await composer.fill('匯出月報')
  await page.getByText('通過後交給 Claude 雲端').waitFor()
  await assertFactoryFits(page)
  await page.getByRole('button', { name: '開始規劃' }).click()
  const card = page.getByRole('region', { name: '等你決定' })
  await card.getByText('規格好了，請你確認').waitFor({ timeout: 30_000 })
  await page.locator(`[data-canvas-open="${canvas().researches[0].id}"]`).first().click()
  const plan = page.locator('[data-canvas-drawer="plan"]')
  const where = plan.getByRole('combobox', { name: '執行位置' })
  assert.equal(await selectValue(where), 'claude:env_picked0002')
  await assertFactoryFits(page)
  await plan.getByRole('button', { name: /^確認並開始/ }).click()

  // It runs over there: the row links to the session and nothing opens here.
  const task = () => canvas().tasks[0]
  await eventually(() => task()?.runs[0]?.cloud?.id === 'session_01Fake', () => `the session is known\n${JSON.stringify(task()?.waiting)}\n${hostLog.slice(-2000)}`)
  const id = task().id
  const row = page.locator(`[data-canvas-row="${id}"]`)
  await row.getByText(/雲端執行中/).waitFor()
  await row.getByRole('button', { name: '在瀏覽器打開「匯出按鈕」的雲端 session' }).waitFor()
  const start = task().branch
  assert.match(await git(remotePath, 'branch', '--list', start), new RegExp(start))
  const opened = JSON.parse(fs.readFileSync(told, 'utf8').split('\n')[0])
  assert.deepEqual(opened.slice(0, 3), ['--settings', '{"remote":{"defaultEnvironmentId":"env_picked0002"}}', '--cloud'])
  assert.match(opened[3], /按匯出下載 CSV/)
  await page.locator(`[data-canvas-open="${id}"]`).first().click()
  const drawer = page.locator('[data-canvas-drawer="task"]')
  await drawer.getByText('Claude 雲端「前端」').waitFor()
  await drawer.getByRole('button', { name: '打開雲端 session' }).waitFor()
  assert.equal(await drawer.getByText('改用其他流程').count(), 0)
  await assertFactoryFits(page)
  await drawer.getByRole('tab', { name: 'Terminal' }).click()
  await drawer.getByText('這一步在雲端執行').waitFor()
  await drawer.getByRole('tab', { name: '概覽' }).click()

  // Words reach the session; a link to its PR brings the task back to this computer.
  const message = drawer.getByRole('textbox', { name: '傳訊息給雲端 session' })
  await message.fill('檔名加月份')
  await drawer.getByRole('button', { name: '送出', exact: true }).click()
  await eventually(() => fs.readFileSync(told, 'utf8').includes('檔名加月份'), 'the message is sent')
  const clone = path.join(repoRoot, 'cloud')
  await git(repoRoot, 'clone', '-b', start, remotePath, clone)
  fs.mkdirSync(path.join(clone, 'src'))
  fs.writeFileSync(path.join(clone, 'src', 'export.ts'), 'export {}\n')
  await git(clone, 'add', '-A')
  await git(clone, '-c', 'user.name=cloud', '-c', 'user.email=cloud@example.com', 'commit', '-m', 'export')
  await git(clone, 'push', 'origin', 'HEAD:refs/heads/claude/export')
  fs.writeFileSync(pr, JSON.stringify({ number: 7, url: 'https://github.com/acme/shop/pull/7', state: 'OPEN', headRefName: 'claude/export', baseRefName: 'main', body: '', isCrossRepository: false, createdAt: new Date().toISOString() }))
  await eventually(async () => (await message.inputValue()) === '', 'the box is empty again')
  await message.fill('https://github.com/acme/shop/pull/7')
  await drawer.getByRole('button', { name: '送出', exact: true }).click()
  await eventually(() => task().branch === 'claude/export', () => `the PR is taken over\n${JSON.stringify(task().waiting)}\n${hostLog.slice(-2000)}`)
  await eventually(() => task().placement?.nodes[task().placement.index].kind === 'watch_pr', 'its PR is looked after here')
  assert.ok(fs.existsSync(path.join(task().worktreePath, 'src', 'export.ts')))
  await drawer.getByRole('tab', { name: 'Git diff' }).click()
  await drawer.getByText('export.ts').first().waitFor()

  // Stopped, a task without a PR could move; this one has one, so it stays here.
  await drawer.getByRole('tab', { name: '概覽' }).click()
  await drawer.getByRole('button', { name: '停止', description: /^按住以停止/ }).click({ delay: 1500 })
  await eventually(() => task().status === 'confirmed', 'stopped')
  assert.equal(await drawer.getByRole('combobox', { name: '執行位置' }).count(), 0)
})

// The page is driven without its scene: a runner draws WebGL2 in software, seconds a frame, and
// with no WebGL2 everything but the drawing must work anyway (agent-habitat, acceptance 7).
test('Web UI: habitat — on by default, switched off and on again, an agent goes on with its conversation, in a terminal and back, does a goal with its person, rooms and what they share, themes, reload, a designer\'s good and broken file (agent-habitat)', { skip: !hasWeb && 'run npm run build:web first', timeout: 180_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-habitat-e2e-'))
  const storeDir = path.join(tmp, 'store')
  const fakeBin = path.join(tmp, 'bin')
  const home = path.join(tmp, 'home')
  for (const d of [storeDir, fakeBin, home]) fs.mkdirSync(d, { recursive: true })
  installFakeAgents(fakeBin)
  fs.writeFileSync(
    path.join(storeDir, 'vibeflow-state.json'),
    JSON.stringify({ version: 7, board: { backlog: [], in_progress: [], done: [] }, settings: { autoMode: true, workstationPath: path.join(tmp, 'ws') } })
  )
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const host = spawn(
    process.execPath,
    [
      '--experimental-strip-types', '--no-warnings',
      '--import', pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href,
      path.join(root, 'packages', 'cli', 'src', 'bin.ts'),
      '--store-path', storeDir, '--backend', 'pty', '--no-open',
    ],
    {
      env: { ...process.env, [pathKey]: `${fakeBin}${path.delimiter}${process.env[pathKey]}`, HOME: home, USERPROFILE: home, VIBEFLOW_WEB_DIR: webDir },
      stdio: 'ignore',
    }
  )
  t.after(async () => {
    host.kill()
    await removeDir(tmp)
  })

  const lock = await waitForLock(storeDir)
  const page = await openPage(browser, { viewport: { width: 1440, height: 900 } })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return kind === 'webgl2' ? null : getContext.call(this, kind, ...rest) }
  })
  const scripts = []
  page.on('request', (request) => { if (request.resourceType() === 'script') scripts.push(path.basename(new URL(request.url()).pathname)) })

  // On by default: it is in the menu, and three.js waits until the page is opened.
  const chunks = path.join(webDir, '_next', 'static', 'chunks')
  const three = fs.readdirSync(chunks).filter((name) => name.endsWith('.js') && fs.readFileSync(path.join(chunks, name), 'utf8').includes('WebGLRenderer'))
  assert.ok(three.length > 0, 'the build holds three.js')
  const threeLoaded = () => scripts.filter((name) => three.includes(name))
  await page.goto(`http://127.0.0.1:${lock.port}/home/?token=${encodeURIComponent(lock.token)}`)
  await page.locator('[data-canvas-page]').waitFor()
  assert.ok((await moreEntries(page)).some((entry) => entry.includes('棲地')))
  assert.deepEqual(threeLoaded(), [])

  const toggle = async () => {
    await page.getByRole('button', { name: '設定', exact: true }).filter({ visible: true }).first().click()
    const dialog = page.getByRole('dialog', { name: '設定' })
    await dialog.getByRole('button', { name: '實驗功能' }).click()
    await dialog.getByRole('switch', { name: 'Agent 棲地' }).click()
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
  }
  // Switched off: no entry, and its address opens the factory, also after a reload.
  await toggle()
  const stored = () => JSON.parse(fs.readFileSync(path.join(storeDir, 'vibeflow-state.json'), 'utf8')).settings.experimental?.agentHabitat
  await eventually(() => stored() === false, 'the off choice is stored')
  await page.goto(`http://127.0.0.1:${lock.port}/home/?view=habitat`)
  await page.locator('[data-canvas-page]').waitFor()
  assert.ok(!(await moreEntries(page)).some((entry) => entry.includes('棲地')))
  assert.deepEqual(threeLoaded(), [])
  await toggle()
  await goMore(page, 'Agent 棲地')
  await page.getByText('這個瀏覽器沒有 WebGL2').waitFor()

  // An agent, renamed; leaving with unsaved changes asks, and Escape goes back to them.
  const roster = page.getByRole('navigation', { name: '名冊' })
  // The suggested roles, three at a time, round and round.
  const shown = page.getByRole('region', { name: '建議的角色' })
  const offered = () => shown.getByRole('listitem').count()
  assert.equal(await offered(), 3)
  await shown.getByRole('button', { name: '上一頁角色' }).click()
  await shown.getByRole('button', { name: '建立技術寫手' }).waitFor()
  assert.equal(await shown.getByRole('button', { name: '建立分析師' }).count(), 0)
  await shown.getByRole('button', { name: '下一頁角色' }).click()
  await page.getByRole('button', { name: '建立分析師' }).click()
  await roster.getByRole('button', { name: /分析師/ }).click()
  const panel = page.locator('[data-habitat-panel]')
  await panel.getByRole('tab', { name: '設定' }).click()
  // Long settings scroll inside the panel; its save button is never pushed off it.
  assert.equal(await panel.evaluate((el) => el.scrollHeight - el.clientHeight), 0)
  await panel.getByLabel('名字').fill('首席分析師')
  const leaving = page.getByRole('dialog', { name: '放棄還沒儲存的變更？' })
  await panel.getByRole('tab', { name: '對話' }).click()
  await leaving.waitFor()
  await page.keyboard.press('Escape')
  await leaving.waitFor({ state: 'detached' })
  await panel.getByRole('button', { name: '儲存', exact: true }).click()
  await roster.getByRole('button', { name: /首席分析師/ }).waitFor()

  // A message, and the next one in the same conversation; then its terminal, and back.
  await panel.getByRole('tab', { name: '對話' }).click()
  const say = async (label, text) => {
    await panel.getByRole('textbox', { name: label }).fill(text)
    await page.keyboard.press('Enter')
  }
  const log = panel.getByRole('log')
  await say('傳訊息給首席分析師', '你好')
  await log.getByText('這是第 1 則訊息。').waitFor()
  await panel.getByRole('button', { name: '在終端機接手' }).click()
  await waitForTerminal(page, 'fake-habitat-agent resumed')
  await roster.getByText('終端機中').waitFor()
  await panel.getByRole('button', { name: '關閉並交還' }).click()
  await say('傳訊息給首席分析師', '還記得嗎')
  await log.getByText('這是第 2 則訊息。').waitFor()
  await panel.getByRole('textbox', { name: '傳訊息給首席分析師' }).pressSequentially('@')
  assert.equal(await panel.getByRole('listbox').count(), 0, 'a direct chat names nobody')
  await panel.getByRole('textbox', { name: '傳訊息給首席分析師' }).fill('')
  assert.equal(await panel.getByRole('textbox', { name: '傳訊息給首席分析師' }).evaluate((el) => getComputedStyle(el).scrollbarWidth), 'none', 'a scrollbar would sit under the send button')

  // A goal without criteria: drafted, confirmed, a question, a permission, checked, reported.
  await panel.getByRole('tab', { name: '工作' }).click()
  await panel.getByText('按「交辦」就會出現在這裡').waitFor()
  // As the CLI makes one.
  await page.evaluate(async () => {
    const { agents } = await window.vibeflowAgents.state()
    await window.vibeflowAgents.createGoal({ agentId: agents[0].id, text: '寫一份離線同步的建議' })
  })
  const waits = page.getByRole('navigation', { name: '等你處理' })
  await waits.waitFor()
  await panel.getByRole('button', { name: /寫一份離線同步的建議/ }).click()
  assert.equal(await panel.getByLabel('條件 1', { exact: true }).inputValue(), '報告.md')
  await panel.getByRole('button', { name: '確認並開始' }).click()
  await panel.getByText('要用哪一種語言寫').first().waitFor()
  // From elsewhere, by the list of what waits.
  await roster.getByRole('button', { name: /首席分析師/ }).click()
  await waits.getByRole('button').click()
  // Where frames are slow the person types before the new panel takes the focus: it stays with them.
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame.bind(window)
    window.slowFrames = () => { window.requestAnimationFrame = frame }
    window.requestAnimationFrame = (draw) => window.setTimeout(() => frame(draw), 200)
  })
  await panel.getByRole('button', { name: /首席分析師：寫一份離線同步的建議/ }).click()
  await panel.getByRole('textbox', { name: '回答首席分析師' }).fill('中文')
  await page.waitForTimeout(500)
  await page.keyboard.press('Enter')
  await page.evaluate(() => window.slowFrames())
  const ask = panel.getByRole('region', { name: '首席分析師要你允許' })
  await ask.getByText('publish 報告.md').waitFor()
  await ask.getByRole('button', { name: '允許一次' }).click()
  await panel.getByRole('region', { name: '報告' }).getByText('報告.md 第一段').first().waitFor()
  await waits.waitFor({ state: 'detached' })
  await panel.getByRole('button', { name: '報告.md', exact: true }).click()
  await panel.getByText('發佈：allow').waitFor()
  await panel.getByRole('button', { name: '回工作' }).click()
  await panel.getByRole('button', { name: '所有工作' }).click()
  await panel.getByRole('button', { name: /寫一份離線同步的建議/ }).getByText('完成').waitFor()

  const tool = (name) => page.locator(`[data-habitat-tool="${name}"]`)

  // The lobby is one click away and reaches everyone; a room of one's own only who is in it (agent-habitat, 8).
  await shown.getByRole('button', { name: '關閉' }).click()
  await roster.getByRole('button', { name: '新增 agent' }).click()
  await panel.getByRole('button', { name: '從建議的角色挑選' }).click()
  await shown.getByRole('button', { name: '下一頁角色' }).click()
  await shown.getByRole('button', { name: '建立架構師' }).click()
  await roster.getByRole('button', { name: /架構師/ }).waitFor()
  await shown.getByRole('button', { name: '關閉' }).click()
  const roomList = page.getByRole('navigation', { name: '聊天室' })
  await roomList.getByRole('button', { name: /全體聊天室/ }).click()
  await say('傳訊息到全體聊天室', '大家覺得呢')
  await log.getByText('大家覺得呢').waitFor()
  await log.getByText(/聊天室聽到了/).nth(1).waitFor()
  await panel.getByRole('button', { name: '停止討論' }).waitFor({ state: 'detached' })
  assert.equal(await log.getByRole('listitem').count(), 3, 'who has nothing to add says nothing')

  // An @ lists who is in the room; picking writes the name and sends nothing.
  const tell = panel.getByRole('textbox', { name: '傳訊息到全體聊天室' })
  const mentions = panel.getByRole('listbox', { name: '點名成員' })
  await tell.pressSequentially('請@')
  assert.equal(await mentions.getByRole('option').count(), 3, 'both of them, and everyone')
  await tell.pressSequentially('架構')
  assert.equal(await mentions.getByRole('option').count(), 1)
  // An input method's Enter is its own.
  await tell.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  assert.equal(await tell.inputValue(), '請@架構')
  await page.keyboard.press('Escape')
  await mentions.waitFor({ state: 'detached' })
  await tell.pressSequentially('師')
  assert.equal(await mentions.count(), 0, 'closed stays closed for that @')
  await tell.fill('')
  await tell.pressSequentially('@')
  const first = await mentions.getByRole('option').nth(0).textContent()
  const second = await mentions.getByRole('option').nth(1).textContent()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  assert.equal(await tell.inputValue(), `@${second.slice(1)} `)
  await mentions.waitFor({ state: 'detached' })
  await tell.pressSequentially('@')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Tab')
  assert.equal(await tell.inputValue(), `@${second.slice(1)} @${second.slice(1)} `)
  await tell.pressSequentially('@')
  await mentions.getByRole('option').nth(0).click()
  assert.equal(await tell.inputValue(), `@${second.slice(1)} @${second.slice(1)} @${first.slice(1)} `)
  assert.ok(await tell.evaluate((box) => box === document.activeElement && box.selectionStart === box.value.length))
  // An @ typed where a picked or closed one was deleted is a new one, though an earlier name stays.
  const retype = async (keys) => {
    for (let i = 0; i < keys; i++) await page.keyboard.press('Backspace')
    await tell.pressSequentially('@')
    await mentions.waitFor()
  }
  await retype(`@${first.slice(1)} `.length)
  await page.keyboard.press('Escape')
  await mentions.waitFor({ state: 'detached' })
  await retype(1)
  await tell.fill('@沒有這個人')
  assert.equal(await mentions.count(), 0)
  await tell.fill('')
  assert.equal(await log.getByRole('listitem').count(), 3, 'nothing was sent')

  // What is shared there: the log is kept, and a file is added and opened.
  await panel.getByRole('tab', { name: '資源' }).click()
  await panel.getByRole('button', { name: /^LOG\.md/ }).click()
  await panel.getByText('大家覺得呢').waitFor()
  await panel.getByRole('button', { name: '回資源' }).click()
  await panel.locator('input[type=file]').setInputFiles({ name: '規格.txt', mimeType: 'text/plain', buffer: Buffer.from('先做離線版') })
  await panel.getByRole('button', { name: /^規格\.txt/ }).click()
  await panel.getByText('先做離線版').waitFor()

  await roomList.getByRole('button', { name: '新增聊天室' }).click()
  await panel.getByLabel('名稱').fill('架構討論')
  await panel.getByRole('checkbox', { name: /架構師/ }).check()
  await panel.getByRole('button', { name: '建立', exact: true }).click()
  await panel.getByRole('textbox', { name: '傳訊息到架構討論' }).fill('只問你')
  await page.keyboard.press('Enter')
  await log.getByText(/聊天室聽到了/).waitFor()
  assert.equal(await log.getByRole('listitem').count(), 2)
  // A schedule, a webhook another program calls, and what all of them know of their person.
  const places = page.getByRole('navigation', { name: '其他' })
  await places.getByRole('button', { name: '排程與 webhook' }).click()
  await panel.getByRole('button', { name: '新增排程' }).click()
  await panel.getByLabel('名稱').fill('每日整理')
  await panel.getByLabel('想要的結果').fill('整理昨天的進度')
  await panel.getByLabel('條件 1', { exact: true }).fill('列出昨天完成的事')
  await panel.getByRole('button', { name: '建立', exact: true }).click()
  await panel.getByText(/每天 09:00・下次/).waitFor()
  await panel.getByRole('button', { name: '新增 webhook' }).click()
  await panel.getByLabel('名稱').fill('測試失敗')
  await chooseOption(panel.getByLabel('要做什麼'), 'say')
  await chooseOption(panel.getByLabel('在哪個對話'), 'all')
  await panel.getByLabel('要說的話').fill('看一下這個')
  await panel.getByRole('button', { name: '建立', exact: true }).click()
  const shownOnce = await panel.getByRole('region', { name: '呼叫方式' }).innerText()
  const sent = await fetch(/https?:\S+/.exec(shownOnce)[0], { method: 'POST', headers: { Authorization: /Bearer [\w-]+/.exec(shownOnce)[0] }, body: '第 3 個測試壞了' })
  assert.equal(sent.status, 202)
  await panel.getByRole('button', { name: '我記下來了' }).click()
  await roomList.getByRole('button', { name: /全體聊天室/ }).click()
  await log.getByText('第 3 個測試壞了').waitFor()
  await places.getByRole('button', { name: '關於你' }).click()
  await panel.getByRole('textbox', { name: '關於你' }).fill('回答用中文')
  await panel.getByRole('button', { name: '儲存', exact: true }).click()
  await panel.getByText(/版本（/).click()
  await panel.getByRole('button', { name: /（目前）/ }).waitFor()

  await tool('themes').click()
  await panel.getByRole('button', { name: /辦公室/ }).click()
  await tool('themes').filter({ hasText: '辦公室' }).waitFor()
  const habitat = () => JSON.parse(fs.readFileSync(path.join(storeDir, 'habitat-state.json'), 'utf8'))

  await page.reload()
  await tool('themes').filter({ hasText: '辦公室' }).waitFor()
  await roster.getByRole('button', { name: /首席分析師/ }).waitFor()
  await log.getByText('大家覺得呢').waitFor()

  // Its designer's file: a good one shows at once, a broken one leaves what was there and says why.
  await tool('themes').click()
  await panel.getByRole('button', { name: '用 Agent 設計新主題' }).click()
  await panel.getByLabel('名稱').fill('深夜辦公室')
  await panel.getByLabel('想要的樣子').fill('晚上，只有檯燈亮著')
  await panel.getByRole('button', { name: '開始設計' }).click()
  await tool('themes').filter({ hasText: '深夜辦公室' }).waitFor()
  const file = path.join(storeDir, 'habitat', 'themes', habitat().themes[0].id, 'theme.json')
  const theme = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...theme, name: '海邊辦公室' }))
  await tool('themes').filter({ hasText: '海邊辦公室' }).waitFor()
  fs.writeFileSync(file, JSON.stringify({ ...theme, name: '壞掉的', script: 'alert(1)' }))
  await panel.getByText('theme.json 有 1 個問題').click()
  await panel.getByText('is not a known field').waitFor()
  assert.match(await tool('themes').innerText(), /海邊辦公室/)

  // The library: each kind of file comes in at its true size, whatever its unit and axes, with nothing to draw it.
  await panel.getByRole('tab', { name: '素材庫' }).click()
  await panel.getByRole('button', { name: '暖桌' }).waitFor()
  const bring = async (files) => {
    await panel.getByRole('button', { name: '匯入檔案' }).click()
    await panel.getByLabel('選擇模型檔案').setInputFiles(files)
  }
  const kept = (name) => JSON.parse(fs.readFileSync(path.join(storeDir, 'habitat', 'assets', name, 'asset.json'), 'utf8'))
  for (const [kind, files] of Object.entries(MODEL_FILES)) {
    await bring(files)
    await panel.getByLabel('名稱', { exact: true }).fill(`桌子 ${kind}`)
    await panel.getByLabel('主題裡的名稱').fill(`table-${kind}`)
    assert.equal(await panel.locator('form .text-warning').count(), 0, `${kind}: nothing to warn of`)
    await panel.getByRole('button', { name: '加入素材庫' }).click()
    await panel.getByText('沒有主題使用').waitFor()
    const { size, triangles } = kept(`table-${kind}`)
    assert.deepEqual([size.map((v) => Math.round(v * 1000) / 1000), triangles], [TABLE, 60], kind)
    await panel.getByRole('button', { name: '回素材庫' }).click()
  }
  // Files that belong together but came alone say which is missing; a picture becomes a board, sized by the person.
  await bring([MODEL_FILES.gltf[0]])
  await panel.getByRole('alert').filter({ hasText: 'table.bin' }).waitFor()
  await panel.getByLabel('選擇模型檔案').setInputFiles([MODEL_FILES.obj[0], MODEL_FILES.obj[1]])
  await panel.getByText('找不到貼圖：wood.png').waitFor()
  await panel.getByLabel('選擇模型檔案').setInputFiles({ name: 'Old Poster (2).png', mimeType: 'image/png', buffer: PNG })
  await panel.getByText('找不到貼圖').waitFor({ state: 'detached' })
  assert.equal(await panel.getByLabel('主題裡的名稱').inputValue(), 'old-poster-2')
  await panel.getByLabel('最長的一邊（公尺）').fill('0.5')
  await panel.getByRole('button', { name: '加入素材庫' }).click()
  await panel.getByText('沒有主題使用').waitFor()
  assert.deepEqual(kept('old-poster-2').size.map((v) => Math.round(v * 1000) / 1000), [0.5, 0.5, 0.01])
  // Its theme's designer is told where to put it; once it did, the library says who uses it, and deleting it is said there.
  await panel.getByRole('textbox', { name: /設計者要放在哪裡/ }).fill('牆上')
  await panel.getByRole('button', { name: '送出' }).click()
  await panel.getByText('已經告訴設計者').waitFor()
  fs.writeFileSync(file, JSON.stringify({ ...theme, name: '海報辦公室', objects: { ...theme.objects, poster2: { asset: 'old-poster-2' } }, placements: [...theme.placements, { object: 'poster2' }] }))
  await panel.getByText('會變成方塊').waitFor()
  // The agent that makes models: what it leaves in its folder is in the library at once.
  await panel.getByRole('button', { name: '回素材庫' }).click()
  await panel.getByRole('button', { name: /請 Agent 製作/ }).click()
  await panel.getByLabel('想要什麼素材').fill('一張小桌子')
  await panel.getByRole('button', { name: '送出' }).click()
  const out = path.join(storeDir, 'habitat', 'workshop', 'out')
  for (let i = 0; i < 100 && !fs.existsSync(out); i += 1) await page.waitForTimeout(50)
  fs.copyFileSync(path.join(storeDir, 'habitat', 'assets', 'table-glb', 'model.glb'), path.join(out, 'small-table.glb'))
  await panel.getByText('已經做好：small-table').waitFor()
  await panel.getByRole('button', { name: '終端機' }).click()
  await waitForTerminal(page, 'fake-habitat-agent new')

  // Off again: the page is left, its agents stay.
  await toggle()
  await page.locator('[data-canvas-page]').waitFor()
  assert.equal(await page.locator('[data-habitat-page]').count(), 0)
  assert.equal(JSON.parse(fs.readFileSync(path.join(storeDir, 'agent-server', 'state.json'), 'utf8')).agents.length, 2)
  assert.deepEqual(errors, [])
})

/** Run in the page: nothing is drawn, which takes a long time without a graphics card. */
function noScene() {
  const getContext = HTMLCanvasElement.prototype.getContext
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return kind === 'webgl2' ? null : getContext.call(this, kind, ...rest) }
}

/** Asked to stop, not killed: on Windows that leaves the files of an agent that is at work behind. */
async function endHost(host, storeDir) {
  const ended = new Promise((resolve) => (host.exitCode === null && host.signalCode === null ? host.once('exit', resolve) : resolve()))
  spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href, path.join(root, 'packages', 'cli', 'src', 'bin.ts'), 'shutdown', '--store-path', storeDir], { stdio: 'ignore' })
  const late = setTimeout(() => host.kill(), 15_000)
  await ended
  clearTimeout(late)
}

/** A host over a store seeded by `seed`, its page at the habitat without a scene. */
async function openHabitat(t, browser, seed) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-habitat-work-e2e-'))
  const [storeDir, fakeBin, home] = ['store', 'bin', 'home'].map((d) => path.join(tmp, d))
  for (const d of [storeDir, fakeBin, home]) fs.mkdirSync(d, { recursive: true })
  installFakeAgents(fakeBin)
  const write = (name, value) => {
    const file = path.join(storeDir, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
  }
  write('vibeflow-state.json', { version: 7, board: { backlog: [], in_progress: [], done: [] }, settings: { autoMode: true, workstationPath: path.join(tmp, 'ws') } })
  await seed({ tmp, storeDir, fakeBin, write })
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const host = spawn(
    process.execPath,
    [
      '--experimental-strip-types', '--no-warnings',
      '--import', pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href,
      path.join(root, 'packages', 'cli', 'src', 'bin.ts'),
      '--store-path', storeDir, '--backend', 'pty', '--no-open',
    ],
    { env: { ...process.env, [pathKey]: `${fakeBin}${path.delimiter}${process.env[pathKey]}`, HOME: home, USERPROFILE: home, VIBEFLOW_WEB_DIR: webDir }, stdio: 'ignore' }
  )
  t.after(async () => {
    await endHost(host, storeDir)
    await removeDir(tmp)
  })
  const lock = await waitForLock(storeDir)
  const page = await openPage(browser, { viewport: { width: 1280, height: 900 } })
  page.setDefaultTimeout(15_000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  await page.addInitScript(noScene)
  await page.goto(`http://127.0.0.1:${lock.port}/home/?view=habitat&token=${encodeURIComponent(lock.token)}`)
  await page.getByText('這個瀏覽器沒有 WebGL2').waitFor()
  return { page, errors, tmp, storeDir, lock }
}

const seededAgent = (id, name, more = {}) => ({ id, name, color: '#5b8bd9', personality: '', temperament: { energy: 50, warmth: 50, rigor: 50 }, strengths: [], instructions: '', agentCli: 'claude', createdAt: 1, updatedAt: 1, ...more })

test('Web UI: habitat — an agent\'s work shows every order of it in the factory, and the way there (room-assignments 13, 14, 16)', { skip: !hasWeb && 'run npm run build:web first', timeout: 120_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const { page, errors } = await openHabitat(t, browser, ({ tmp, write }) => {
    const project = path.join(tmp, 'shop')
    fs.mkdirSync(path.join(project, '.git'), { recursive: true })
    const limits = { steps: 30, verifies: 3, activeMs: 7_200_000 }
    const goal = (id, title, more) => ({ id, agentId: 'a1', title, text: title, criteria: [{ id: 'C1', kind: 'judge', text: '好' }], limits, used: { steps: 2, verifies: 0, activeMs: 60_000, inputTokens: 1, outputTokens: 1 }, grants: [], wakes: 0, createdAt: 5, ...more })
    const effect = (id, text, more) => ({ id, runId: 'r', agentId: 'a1', threadId: 'goal-g1', goalId: 'g1', kind: 'factory', status: 'submitted', text, projectPath: project, factoryId: id, at: Number(id.slice(1)), ...more })
    write('agent-server/state.json', {
      version: 1, agents: [seededAgent('a1', '阿開', { projectPath: project })], rooms: [], threads: {}, jobs: [], runs: [], schedules: [], hooks: [], proposals: [], rejected: [], quota: {}, outbox: [], habitatMoved: 1,
      goals: [
        goal('g1', '讓商店可以離線使用', { status: 'waiting', waiting: { kind: 'factory', reason: '工作單交給工廠了，做完會繼續', at: 5 } }),
        goal('g2', '比較三個離線同步的做法', { status: 'done', endedAt: 9 }),
      ],
      effects: [
        effect('o1', '離線快取'), effect('o2', '同步佇列'), effect('o3', '修正離線時圖示不見，而且這張訂單的標題長到一行放不下，要能好好地截斷'),
        ...[4, 5, 6].map((n) => effect(`o${n}`, `小調整 ${n}`, { status: 'settled', last: { id: `o${n}`, title: `小調整 ${n}`, outcome: 'done', items: [] } })),
        effect('o7', '改 README', { threadId: 'all', goalId: undefined }),
      ],
    })
    const task = (id, title, more) => ({ id: `t-${id}`, origin: id, title, projectPath: project, projectName: 'shop', after: [], status: 'done', createdAt: 1, runs: [], ...more })
    const placement = { templateId: 'x', templateName: '一般', version: 1, placedAt: 1, rounds: {}, locks: [], index: 0, nodes: [{ id: 'n', kind: 'confirm', name: '人工確認', agent: 'claude', prompt: '', write: 'none', reads: [], checks: [] }] }
    write('canvas-state.json', {
      version: 1, templates: [], settings: { maxRunning: 2 },
      researches: [{ id: 'p-o1', origin: 'o1', title: '離線快取', background: '離線快取', projectPath: project, projectName: 'shop', agent: 'claude', status: 'confirmed', createdAt: 1, sessionId: 's', baseline: [], sessionClosed: true, taskIds: ['t-a', 't-b'] }],
      tasks: [
        { ...task('a', '快取商品'), origin: undefined, researchId: 'p-o1', pr: { number: 11, url: 'https://github.com/acme/shop/pull/11', over: 'merged' } },
        { ...task('b', '快取購物車'), origin: undefined, researchId: 'p-o1', status: 'waiting', placement, waiting: { kind: 'confirm', reason: '看過結果後，要通過嗎？', at: 1 } },
        task('o2', '同步佇列', { pr: { number: 12, url: 'https://github.com/acme/shop/pull/12', over: 'closed' } }),
        task('o3', '修正離線時圖示不見，而且這張訂單的標題長到一行放不下，要能好好地截斷', { status: 'confirmed', placement: undefined, suggestedLoop: 'x' }),
        task('o7', '改 README', { pr: { number: 13, url: 'https://github.com/acme/shop/pull/13', over: 'merged' } }),
      ],
    })
  })
  const panel = page.locator('[data-habitat-panel]')
  await page.getByRole('navigation', { name: '名冊' }).getByRole('button', { name: /阿開/ }).click()
  // An order of its goal waits in the factory, so the goal waits for the person too.
  await panel.getByRole('tab', { name: '工作（1 等你）' }).click()
  const orders = panel.getByRole('list', { name: '讓商店可以離線使用的訂單' })
  const rows = orders.locator('[data-factory-order]')
  await rows.first().getByText('shop · 2 項，1 項結束，1 項等你').waitFor()
  assert.equal(await rows.count(), 5, 'the rest on request')
  assert.match(await rows.first().innerText(), /快取購物車\n*人工確認 · 等你確認/)
  await panel.getByRole('button', { name: '顯示其他 1 張訂單' }).click()
  assert.equal(await rows.count(), 6)
  await orders.getByText('shop · PR 沒有合併就關閉').waitFor()
  assert.equal(await orders.getByText('已從工廠刪除').count(), 3, 'deleted there, still named here')
  await panel.getByRole('region', { name: '聊天中送出的訂單' }).getByText('shop · 完成，PR 已合併').waitFor()
  await panel.getByRole('region', { name: '結束的' }).getByRole('button', { name: /比較三個離線同步的做法/ }).waitFor()
  const fits = () => panel.evaluate((el) => [...el.querySelectorAll('*')].every((x) => x.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1))
  assert.ok(await fits(), 'nothing reaches out of the panel')
  await page.setViewportSize({ width: 390, height: 800 })
  assert.ok(await fits(), 'nor on a narrow page')
  await page.setViewportSize({ width: 1280, height: 900 })
  // The same list stands in the goal itself; a task opens where it is.
  await panel.getByRole('button', { name: /讓商店可以離線使用/ }).first().click()
  await panel.getByRole('region', { name: '工廠訂單' }).getByRole('button', { name: '快取購物車' }).click()
  await page.getByRole('heading', { name: '快取購物車' }).first().waitFor()
  assert.deepEqual(errors, [])
})

test('Web UI: habitat — what was agreed is handed out on one card: changed, confirmed, done part by part and summed up (room-assignments 1, 5, 6, 12, 15)', { skip: !hasWeb && 'run npm run build:web first', timeout: 180_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const { page, errors, lock, storeDir } = await openHabitat(t, browser, ({ write }) => {
    write('agent-server/state.json', {
      version: 1, agents: [seededAgent('a1', '阿開'), seededAgent('a2', '小測', { color: '#d8695f' })], rooms: [], threads: {}, goals: [], effects: [], jobs: [], runs: [], schedules: [], hooks: [], proposals: [], rejected: [], quota: {}, outbox: [], habitatMoved: 1,
    })
  })
  const panel = page.locator('[data-habitat-panel]')
  const log = panel.getByRole('log')
  const assign = panel.getByRole('button', { name: '交辦', exact: true })
  const box = panel.getByRole('textbox', { name: '傳訊息到全體聊天室' })
  assert.ok(await assign.isDisabled(), 'there is nothing to hand out yet')
  await box.fill('離線也要能下單，就這樣做')
  await assign.click()
  await log.getByText('離線也要能下單，就這樣做').waitFor()

  // VibeFlow split it, for want of a product owner, and says so.
  const card = log.getByRole('region', { name: '分工：離線也能下單，先有做法再寫說明' })
  await card.getByText('這裡沒有產品負責人，這次由 VibeFlow 拆。').waitFor()
  assert.equal(await box.inputValue(), '', 'what was typed went with it')
  await card.getByText('先開始 1 項，其他的等前面完成').waitFor()
  await card.getByText('echo ok').waitFor()
  const fits = () => log.evaluate((el) => [...el.querySelectorAll('*')].every((x) => x.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1))
  assert.ok(await fits(), 'the card stays in the conversation')

  // A part is changed without asking anyone; what is typed is not lost by leaving.
  await card.getByRole('button', { name: '修改「比較離線同步的做法」' }).click()
  const edit = card.getByRole('group', { name: '修改「比較離線同步的做法」' })
  await edit.getByLabel('標題', { exact: true }).fill('選一個離線同步的做法')
  assert.ok(await card.getByRole('button', { name: '確認並開始' }).isDisabled())
  await panel.getByRole('tab', { name: '設定' }).click()
  const leaving = page.getByRole('dialog', { name: '放棄還沒儲存的變更？' })
  await leaving.waitFor()
  await page.keyboard.press('Escape')
  await edit.getByLabel('誰負責').click()
  await page.getByRole('option', { name: '小測' }).click()
  await page.setViewportSize({ width: 390, height: 800 })
  assert.ok(await fits(), 'nor does it on a narrow page')
  await page.setViewportSize({ width: 1280, height: 900 })
  await edit.getByRole('button', { name: '儲存' }).click()
  await card.getByRole('heading', { name: '選一個離線同步的做法' }).waitFor()

  // Another window sees the same card, and only one of them can confirm it.
  const other = await openPage(browser, { viewport: { width: 1280, height: 900 } })
  await other.addInitScript(noScene)
  await other.goto(`http://127.0.0.1:${lock.port}/home/?view=habitat&token=${encodeURIComponent(lock.token)}`)
  await other.getByRole('navigation', { name: '等你處理' }).getByRole('button').click()
  await other.getByRole('button', { name: /VibeFlow：離線也能下單/ }).click()
  await other.getByRole('button', { name: '確認並開始' }).click()
  await card.getByRole('button', { name: '確認並開始' }).waitFor({ state: 'detached' })
  await other.close()

  // The first is at work and asks; the second waits for it.
  const parts = card.locator('[data-part]')
  await parts.nth(0).getByText('等你處理').waitFor()
  await parts.nth(1).getByText('等「選一個離線同步的做法」完成').waitFor()
  await parts.nth(0).getByRole('button', { name: '選一個離線同步的做法' }).click()
  const finish = async (name) => {
    await panel.getByRole('textbox', { name: `回答${name}` }).fill('中文')
    await page.keyboard.press('Enter')
    await panel.getByRole('button', { name: '允許一次' }).click()
    await panel.getByRole('region', { name: '報告' }).waitFor()
  }
  await finish('小測')
  await panel.getByRole('button', { name: '所有工作' }).click()
  await panel.getByRole('region', { name: '結束的' }).getByRole('button', { name: /^來自「全體聊天室」的分工/ }).click()
  await parts.nth(0).getByText('完成', { exact: true }).waitFor()
  await parts.nth(1).getByText('等你處理').waitFor()
  await parts.nth(1).getByRole('button', { name: /寫給店家看的說明/ }).click()
  await finish('小測')
  await panel.getByRole('button', { name: '回到對話' }).click()
  await log.getByText('兩項都做完了，沒有缺漏。').waitFor()
  await log.getByText('分工：離線也能下單，先有做法再寫說明（結束，2／2 項完成）').waitFor()

  // With a product owner in the house it is theirs to split.
  await assign.click()
  await card.getByRole('button', { name: '建立產品負責人' }).click()
  await page.getByRole('navigation', { name: '名冊' }).getByRole('button', { name: /產品負責人/ }).waitFor()
  await card.getByText('這裡沒有產品負責人').waitFor({ state: 'detached' })
  await assign.click()
  await card.getByText('由 產品負責人 拆').waitFor()
  await log.getByText('分好了，先選做法。').waitFor()
  await log.getByText(/（已換成新的分工）/).waitFor()
  assert.equal(await card.count(), 1)
  await card.getByRole('button', { name: '不做了' }).click()
  await card.waitFor({ state: 'detached' })
  await panel.getByRole('tab', { name: '設定' }).click()
  await panel.getByLabel('負責分工').click()
  await page.getByRole('option', { name: '阿開' }).click()
  await panel.getByRole('tab', { name: '對話' }).click()
  await assign.click()
  await card.getByText('由 阿開 拆').waitFor()

  // Confirmed in a terminal the card goes on at once, and not a second time.
  const cli = (...argv) => JSON.parse(spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href, path.join(root, 'packages', 'cli', 'src', 'bin.ts'), 'agent', 'assignment', ...argv, '--store-path', storeDir], { encoding: 'utf8' }).stdout)
  const draft = cli('list').assignments.find((a) => a.status === 'draft')
  assert.deepEqual([draft.room, draft.by, draft.parts.map((p) => p.agent)], ['全體聊天室', '阿開', ['阿開', '小測']])
  assert.equal(cli('confirm', draft.id, '--revision', '9').error.code, 'CHANGED')
  assert.equal(cli('confirm', draft.id).assignment.parts[1].state, 'waiting')
  await card.getByRole('button', { name: '確認並開始' }).waitFor({ state: 'detached' })
  assert.equal(cli('confirm', draft.id).error.code, 'ALREADY_SETTLED')
  cli('stop', draft.id)
  await card.waitFor({ state: 'detached' })

  // On another page a notification tells of the next one, and leads to its card.
  await page.getByRole('navigation', { name: '名冊' }).getByRole('button', { name: /阿開/ }).click()
  await page.getByRole('tab', { name: /^工廠/ }).filter({ visible: true }).first().click()
  await page.locator('[data-canvas-page]').waitFor()
  await page.evaluate(() => window.vibeflowAgents.requestAssignment('all'))
  await page.getByLabel('通知', { exact: true }).getByRole('button', { name: /在等你：分工好了，等你確認/ }).click()
  await card.getByRole('button', { name: '確認並開始' }).waitFor()
  assert.deepEqual(errors, [])
})

// Drawn in software: a room this small takes seconds, where the built-in ones would take many minutes.
test('Web UI: habitat — the light of a theme of one\'s own is worked out in the background, rough then finished, put on without building again, and there after a reload (habitat-baking)', { skip: !hasWeb && 'run npm run build:web first', timeout: 240_000 }, async (t) => {
  const browser = await launchBrowser(['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const page = await openPage(browser, { viewport: { width: 1000, height: 700 } })
  if (!await page.evaluate(() => Boolean(new OffscreenCanvas(1, 1).getContext('webgl2')))) { t.skip('no WebGL2 here'); return }

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-light-e2e-'))
  const storeDir = path.join(tmp, 'store'), home = path.join(tmp, 'home'), folder = path.join(storeDir, 'habitat', 'themes', 'mine1')
  for (const d of [folder, home]) fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(folder, 'theme.json'), JSON.stringify({ ...miniTheme(), ground: { size: [6, 6], material: 'wood' }, roam: [[0, 0, 3, 3]], lamps: [{ at: [1, 1.5, 1], color: '#ffaa66', power: 4, range: 4 }] }))
  fs.writeFileSync(path.join(storeDir, 'habitat-state.json'), JSON.stringify({ version: 1, themes: [{ id: 'mine1', createdAt: 1, agentCli: 'claude' }], activeTheme: 'mine1', looks: {} }))
  const host = spawn(
    process.execPath,
    [
      '--experimental-strip-types', '--no-warnings',
      '--import', pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href,
      path.join(root, 'packages', 'cli', 'src', 'bin.ts'),
      '--store-path', storeDir, '--backend', 'pty', '--no-open',
    ],
    { env: { ...process.env, HOME: home, USERPROFILE: home, VIBEFLOW_WEB_DIR: webDir }, stdio: 'ignore' }
  )
  t.after(async () => {
    host.kill()
    await removeDir(tmp)
  })
  const lock = await waitForLock(storeDir)
  const errors = [], lights = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('response', (r) => { if (r.url().includes('/light.bin')) lights.push(`${r.status()} ${r.url()}`) })
  await page.goto(`http://127.0.0.1:${lock.port}/home/?token=${encodeURIComponent(lock.token)}`)
  await page.locator('[data-canvas-page]').waitFor()
  await page.goto(`http://127.0.0.1:${lock.port}/home/?view=habitat`)
  // The card for a place nobody lives in lies over the button in a window this small.
  await page.locator('[data-habitat-tool="themes"]').evaluate((button) => button.click())
  const work = page.locator('[data-habitat-light-work]')
  await page.locator('[data-habitat-light-work="waiting"]').waitFor({ timeout: 60_000 })
  await page.locator('[data-habitat-light-work="working"]').waitFor({ timeout: 60_000 })
  await work.waitFor({ state: 'detached', timeout: 120_000 })
  assert.equal(await page.getByRole('checkbox', { name: /光影/ }).count(), 1, 'the switch stays')
  await eventually(() => lights.length === 2, 'the rough light, then the finished one')
  assert.ok(lights.every((line) => line.startsWith('200 ')), lights.join())
  assert.deepEqual(fs.readdirSync(path.join(storeDir, 'habitat', 'light')), ['mine1.bin'])

  await page.reload()
  await eventually(() => lights.length === 3, 'used from the start')
  assert.equal(lights[2], lights[1])
  assert.deepEqual(errors, [])
})
