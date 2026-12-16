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
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { makeRepo, git } from '../test/support/repo.mjs'
import { makeTmpDirSync } from '../test/support/tmp.mjs'
import { createCore } from '../packages/core/src/service.ts'
import { EventBus } from '../packages/core/src/events.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'
import { getStore, getStorePath, setBoard } from '../packages/core/src/store.ts'
import { applyScore, readLedger, tastePaths, writeLedger } from '../packages/core/src/taste/ledger.ts'
import { initSkin, skinDir } from '../packages/core/src/skins.ts'
import { frameDocument } from '../packages/core/src/skin-template.ts'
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
if [ "$1" = "-p" ]; then NODE_OPTIONS= exec "${process.execPath}" "${path.join(root, 'e2e', 'fake-claude-models.mjs')}"; fi
if [ -n "$FAKE_AGENT_ARGV_LOG" ]; then { echo '=== launch'; printf '%s\\n' "$@"; echo '=== end'; } >> "$FAKE_AGENT_ARGV_LOG"; fi
echo "fake-claude ready"
echo 'cjk-row:你「你」你「你」你「你」你「你」你「你」你「你」'
echo 'cjk-row:xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'
echo "https://example.com/plain-link"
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
  echo "got:$line"
done
`

/** A page with the Done column open: it starts as a narrow strip, which hides the cards most flows look at. */
async function openPage(browser, options) {
  const page = await browser.newPage(options)
  await page.addInitScript(() => window.localStorage.setItem('vibeflow:done-collapsed', 'false'))
  return page
}

/** Pages other than the first three live under 更多. */
async function goMore(page, label) {
  await page.locator('[role="tab"][aria-haspopup="menu"]').filter({ visible: true }).click()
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

async function launchBrowser() {
  const channel =
    process.env.VIBEFLOW_E2E_BROWSER ?? (process.platform === 'win32' ? 'msedge' : 'chrome')
  const executablePath = process.env.VIBEFLOW_E2E_EXECUTABLE
  const tmp = makeTmpDirSync('vf-browser-')
  const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp }
  try {
    return await chromium.launch(executablePath ? { executablePath, env } : { channel, env })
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
    if (Date.now() > deadline) assert.fail(`timed out waiting: ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

async function waitForTerminal(page, needle, timeout = 30_000) {
  await page.waitForFunction(
    (n) => Array.from(document.querySelectorAll('.xterm-rows')).some((r) => r.textContent.includes(n)),
    needle,
    { timeout }
  )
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
  fs.writeFileSync(path.join(fakeBin, 'claude'), FAKE_AGENT, { mode: 0o755 })
  if (canFakeGh) {
    // No codex in this run, whatever the machine has installed.
    fs.writeFileSync(path.join(fakeBin, 'codex'), '#!/bin/sh\nexit 1\n', { mode: 0o755 })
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
  assert.ok(!(await moreEntries(page)).some((entry) => entry.startsWith('Agent')), 'a new store opens with the Agent page off')
  assert.equal(await page.locator('aside').filter({ has: page.getByRole('img', { name: 'VibeFlow' }) }).count(), 0)
  await goMore(page, '收件匣')
  assert.equal(await page.getByRole('tab', { name: '收件匣' }).last().getAttribute('aria-selected'), 'true')
  await page.getByRole('tab', { name: '看板' }).last().click()
  await page.locator('section[data-column="backlog"]').waitFor()
  const sidebar = { getByRole: (role, { name }) => page.getByRole('tab', { name, exact: true }).filter({ visible: true }) }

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
  assert.equal(new URL(page.url()).searchParams.get('view'), null)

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
  await waitForTerminal(page, 'fake-claude ready')
  const continued = (await page.evaluate(() => window.vibeflow.getState())).board.in_progress[0]
  assert.notEqual(continued.runId, runBefore)
  assert.equal(continued.worktreePath, task.worktreePath, 'the same worktree carries on')
  assert.equal(await page.locator('.xterm-rows').first().evaluate((rows) => rows.textContent.includes('got:after-reload')), false, 'the old session\'s screen is gone')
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
    await page.getByRole('button', { name: '建立卡片' }).click()
    const unmatched = page.getByRole('dialog', { name: '新增任務' })
    await unmatched.waitFor()
    assert.equal(await unmatched.getByRole('button', { name: '建立任務' }).isDisabled(), true, 'no local project yet')
    await unmatched.getByRole('button', { name: '取消' }).click()
    await unmatched.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: /#112/ }).click()
    await page.getByRole('dialog').waitFor()
    await page.getByRole('button', { name: '建立卡片' }).click()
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
  assert.equal(await page.getByRole('tab', { name: '看板', exact: true }).filter({ visible: true }).getAttribute('aria-selected'), 'true')
  await page.waitForFunction(() => document.querySelectorAll('[aria-label="開啟任務：Drag starts agent"]').length === 1)
  await draggedCard.click()
  await page.getByRole('dialog', { name: '任務詳情' }).getByRole('button', { name: '前往工作區' }).click()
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
  await page.goto(server.loginUrl())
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
  await page.getByRole('button', { name: '建立卡片' }).click()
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
  await page.getByRole('button', { name: '建立卡片' }).click()
  const fromIssue = page.getByRole('dialog', { name: '新增任務' })
  await fromIssue.getByRole('button', { name: '建立任務' }).click({ timeout: 10_000 })
  await fromIssue.waitFor({ state: 'detached' })
  const afterGithub = await page.evaluate(() => window.vibeflow.getState())
  assert.equal(afterGithub.board.backlog[0].github.number, 112)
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
  await page.goto(server.loginUrl())
  const tab = (name) => page.getByRole('tab', { name, exact: true }).filter({ visible: true })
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
  await page.getByRole('dialog', { name: '任務詳情' }).getByRole('button', { name: '前往工作區' }).click()
  await page.getByRole('button', { name: '完成', exact: true }).click()
  await page.getByRole('dialog', { name: '完成任務' }).getByRole('button', { name: '完成並清理', exact: true }).click()
  await page.getByRole('navigation', { name: '進行中的任務' }).getByRole('button', { name: /Finish second/ }).waitFor({ state: 'detached' })
  // Let the board update while display:none, as when the user stays in the workspace.
  await page.waitForTimeout(1000)
  await tab('看板').click()
  await expectPacked('進行中', ['Keep first', 'Delete third', 'Keep fourth'])
  await expectPacked('已完成', ['Finish second'])

  await card('Delete third').click()
  await page.getByRole('dialog', { name: '任務詳情' }).getByRole('button', { name: '前往工作區' }).click()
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
  assert.equal(await page.getByRole('tab', { name: '看板', exact: true }).filter({ visible: true }).getAttribute('aria-selected'), 'true')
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
  assert.equal(await page.getByRole('tab', { name: '看板', exact: true }).filter({ visible: true }).getAttribute('aria-selected'), 'true')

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
  await page.goto(server.loginUrl())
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
  for (let attempt = 0; starts.length < 3 && attempt < 50; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.equal(starts.length, 3)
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
  const menu = { getByRole: (role, { name }) => page.getByRole('tab', { name, exact: true }).filter({ visible: true }) }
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
  await page.goto(server.loginUrl())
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

test('Web UI: multi-card workspace groups running cards, moves one to a half and keeps it across a reload', { skip: !hasWeb && 'run npm run build:web first', timeout: 90_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-multi-card-e2e-'))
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
  const tasks = []
  for (const title of ['Card 1', 'Card 2', 'Card 3', 'Card 4', 'Card 5', 'Card 6']) {
    tasks.push((await core.handlers['vibeflow:createTask']({ title, projectPath, baseBranch: null })).task)
  }
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: tasks, done: [] })
  core.handlers['vibeflow:setSettings']({ experimental: { multiCardWorkspace: true } })
  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'multi-card-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await cleanup(); await removeDir(tmp) })
  const page = await openPage(browser, { viewport: { width: 1440, height: 900 } })
  await page.goto(server.loginUrl())
  const state = () => core.handlers['vibeflow:getState']()
  const groups = () => page.locator('[data-workspace-group]').allTextContents()
  const pane = (title) => page.locator('[data-workspace-pane]', { has: page.locator('h1', { hasText: title }) })

  await page.getByRole('tab', { name: '任務詳情', exact: true }).filter({ visible: true }).click()
  assert.equal(await page.getByRole('radiogroup', { name: '工作區模式' }).count(), 0)
  await page.locator('[data-workspace-group]').nth(1).waitFor()
  assert.deepEqual(await groups(), ['第 1 組4 張自動', '第 2 組2 張自動'])

  await pane('Card 3').getByRole('button', { name: '版面', exact: true }).click()
  await page.getByRole('menuitem', { name: '靠左', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('[data-workspace-group]')?.textContent.includes('左一右二'))
  assert.deepEqual(state().workspaceGrid, { order: ['Card 3', 'Card 1', 'Card 2', 'Card 4', 'Card 5', 'Card 6'].map((title) => tasks.find((task) => task.title === title).id), groups: ['l1r2'] })
  const box = await pane('Card 3').boundingBox()
  const small = await pane('Card 1').boundingBox()
  assert.ok(box.height > small.height * 1.8, 'the card moved to the left half spans both rows')

  await page.reload()
  await page.locator('[data-workspace-group]').nth(1).waitFor()
  assert.deepEqual(await groups(), ['第 1 組3 張左一右二', '第 2 組3 張自動'])
})

test('Web UI: Agent page adds a member, dispatches a Backlog card to it, follows a skin and hides when switched off', { skip: !hasWeb && 'run npm run build:web first', timeout: 90_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-crew-e2e-'))
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  setPlatform(createNodePlatform({ userDataDir: tmp }))
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws'), agentCrew: { enabled: true } })
  getStore().set('agents', [])
  const bus = new EventBus()
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write() {}, resize() {},
    kill: async () => {}, isAlive: async () => true, scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const core = createCore({ sessions, bus, version: '9.9.9' })
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: [], done: [] })
  core.handlers['usage:planSnapshot'] = () => ({ status: 'missing', path: '~/.claude/usage-snapshot.json' })
  const readCodex = t.mock.fn(() => ({
    status: 'ok', capturedAt: Date.now(),
    fiveHour: { usedPercent: 23, resetsAt: Date.now() + 3600000, reset: false },
    sevenDay: { usedPercent: 8, resetsAt: Date.now() + 86400000, reset: false },
  }))
  core.handlers['usage:codexSnapshot'] = readCodex
  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'crew-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await cleanup(); await removeDir(tmp) })
  const page = await openPage(browser, { viewport: { width: 1440, height: 900 } })
  await page.goto(server.loginUrl())
  const state = () => core.handlers['vibeflow:getState']()
  const agentTab = () => ({
    waitFor: () => eventually(async () => (await moreEntries(page)).some((entry) => entry.startsWith('Agent')), 'the Agent entry in 更多'),
    click: () => goMore(page, 'Agent'),
  })

  await agentTab().waitFor()
  assert.equal(readCodex.mock.callCount(), 0)
  await agentTab().click()
  await page.getByRole('button', { name: '匯入成員' }).first().waitFor()
  const usage = page.getByRole('region', { name: '方案用量' })
  const codexUsage = usage.getByRole('region', { name: 'Codex' })
  await usage.getByText(/還沒有用量快照/).waitFor()
  await codexUsage.getByText('剩 77%').waitFor()
  await codexUsage.getByText('剩 92%').waitFor()
  assert.equal(await codexUsage.getByRole('meter', { name: '5 小時已用' }).getAttribute('aria-valuenow'), '23')
  const evidence = process.env.VIBEFLOW_E2E_ARTIFACTS
  if (evidence) {
    fs.mkdirSync(evidence, { recursive: true })
    await usage.screenshot({ path: path.join(evidence, 'plan-usage.png') })
  }
  await page.getByRole('tab', { name: '看板', exact: true }).filter({ visible: true }).click()
  await usage.waitFor({ state: 'detached' })
  assert.equal(readCodex.mock.callCount(), 1)
  core.handlers['usage:planSnapshot'] = () => ({
    status: 'ok', capturedAt: Date.now(), path: '~/.claude/usage-snapshot.json',
    fiveHour: { usedPercent: 37, resetsAt: null, reset: false }, sevenDay: null,
  })
  readCodex.mock.mockImplementation(() => ({ status: 'unavailable' }))
  await agentTab().click()
  await codexUsage.getByText(/暫時無法取得用量/).waitFor()
  await usage.getByText('剩 63%').waitFor()
  assert.equal(readCodex.mock.callCount(), 2)

  // A member added from the page starts idle, with the instruction the person wrote.
  await page.getByRole('button', { name: '新增成員' }).first().click()
  const seatDialog = page.getByRole('dialog', { name: '新增成員' })
  await seatDialog.getByRole('textbox', { name: '名稱' }).fill('阿明')
  await seatDialog.getByRole('textbox', { name: '指示' }).fill('只寫文件')
  await page.evaluate(() => {
    const w = /** @type {any} */ (window)
    w.__nameTakenSeen = false
    w.__nameTakenObserver = new MutationObserver(() => {
      if (document.body.textContent?.includes('已經有叫這個名字的成員')) w.__nameTakenSeen = true
    })
    w.__nameTakenObserver.observe(document.body, { childList: true, subtree: true, characterData: true })
  })
  const createSeat = core.handlers['agents:create']
  core.handlers['agents:create'] = async (payload) => {
    const result = await createSeat(payload)
    await new Promise((resolve) => setTimeout(resolve, 300))
    return result
  }
  await seatDialog.getByRole('button', { name: '新增', exact: true }).click()
  await page.getByRole('article', { name: '阿明' }).waitFor()
  await seatDialog.waitFor({ state: 'detached' })
  core.handlers['agents:create'] = createSeat
  assert.equal(
    await page.evaluate(() => { const w = /** @type {any} */ (window); w.__nameTakenObserver.disconnect(); return w.__nameTakenSeen }),
    false,
    'the new member never counts as a name clash with itself while it is being saved'
  )
  assert.equal(state().agents.length, 1)
  assert.equal(core.handlers['agents:profile'](state().agents[0].id).instructions, '只寫文件')
  await page.getByRole('article', { name: '阿明' }).getByText('閒置').waitFor()

  // A second member takes a Backlog card: it moves to In Progress and starts (AC-1).
  await core.handlers['vibeflow:createTask']({ title: 'Add a README', projectPath, baseBranch: null, model: 'haiku' })
  await core.handlers['agents:create']({ name: '小美' })
  const seat = page.getByRole('article', { name: '小美' })
  await seat.waitFor()
  await seat.getByRole('button', { name: '派工', exact: true }).click()
  const dispatch = page.getByRole('dialog', { name: '派工給「小美」' })
  await dispatch.getByRole('radio', { name: /Add a README/ }).click()
  await dispatch.getByRole('button', { name: '派工並開始' }).click()
  await dispatch.waitFor({ state: 'detached' })
  const card = state().board.in_progress.find((task) => task.title === 'Add a README')
  assert.ok(card, 'the dispatch put the card in In Progress')
  assert.equal(card.agentId, state().agents.find((a) => a.name === '小美').id)
  assert.equal(card.model, 'haiku', 'the card keeps its own model')
  // 派工 answers once the card is In Progress; its worktree comes with the launch behind it.
  await eventually(() => state().board.in_progress.find((task) => task.id === card.id)?.worktreePath, 'the card has its worktree')
  await seat.getByText('1 / 1', { exact: true }).waitFor()
  await seat.getByText('已達同時任務上限 1 / 1', { exact: false }).waitFor()
  assert.equal(await seat.getByRole('button', { name: '派工', exact: true }).isDisabled(), true, 'a full seat takes no more work')

  // A member's own session opens on the 終端機 page; the member card then links to it (agent-team AC-14, AC-15).
  core.handlers['env:detectAgents'] = async () => [{ id: 'claude', bin: 'claude', name: 'Claude Code' }]
  core.handlers['agents:listModels'] = async () => ({ models: [] })
  const ming = page.getByRole('article', { name: '阿明' })
  await ming.getByRole('button', { name: '開啟 阿明 的 session' }).click()
  const sessionDialog = page.getByRole('dialog', { name: '開啟「阿明」的 session' })
  await chooseOption(sessionDialog.getByRole('combobox', { name: '專案資料夾' }), projectPath)
  await sessionDialog.getByRole('button', { name: '開始' }).click()
  await sessionDialog.waitFor({ state: 'detached' })
  const sessionTitle = `阿明 · ${path.basename(projectPath)}`
  await page.getByRole('region', { name: `Terminal：${sessionTitle}` }).waitFor()
  assert.equal(await page.getByRole('tab', { name: '終端機' }).getAttribute('aria-selected'), 'true')
  const memberSession = state().terminals.find((x) => x.memberId === state().agents.find((a) => a.name === '阿明').id)
  assert.equal(memberSession?.title, sessionTitle)
  await agentTab().click()
  await ming.getByRole('button', { name: `前往 阿明 的 session：${sessionTitle}` }).click()
  await page.waitForFunction((label) => document.activeElement?.getAttribute('aria-label') === label, `Terminal：${sessionTitle}`)
  assert.equal(state().terminals.filter((x) => x.memberId).length, 1)
  await agentTab().click()

  // A skin applied from outside the page shows without a reload.
  const name = 'sheep'
  const storeDir = path.dirname(getStorePath())
  if (fs.existsSync(skinDir(storeDir, name))) fs.rmSync(skinDir(storeDir, name), { recursive: true, force: true })
  initSkin(storeDir, name)
  t.after(() => fs.rmSync(skinDir(storeDir, name), { recursive: true, force: true }))
  const file = path.join(skinDir(storeDir, name), 'skin.json')
  const skin = JSON.parse(fs.readFileSync(file, 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...skin, title: '綿羊牧場', unit: '綿羊', states: { idle: { label: '吃草中' } } }, null, 2))
  core.handlers['skins:apply'](name)
  await page.getByRole('heading', { name: '綿羊牧場' }).waitFor()
  await page.getByRole('article', { name: '阿明' }).getByText('吃草中').waitFor()
  assert.ok(await page.getByRole('button', { name: '新增成員' }).first().isVisible(), 'a skin never renames a button (AC-10)')

  // Layout card: the built-in trading card, filled with the seat's data.
  const rest = { ...skin, title: '綿羊牧場', unit: '綿羊', states: { idle: { label: '吃草中' } } }
  // This host has no file watcher: applying again is what tells the page.
  const writeSkinFile = (extra) => {
    fs.writeFileSync(file, JSON.stringify({ ...rest, ...extra }, null, 2))
    core.handlers['skins:apply'](name)
  }
  writeSkinFile({ scene: { layout: 'card' } })
  const face = page.getByRole('article', { name: '阿明' }).frameLocator('iframe')
  await face.locator('[data-bind="name"]').getByText('阿明').waitFor()
  await face.locator('[data-bind="status"]').getByText('吃草中').waitFor()
  assert.equal(await face.locator('[data-bind="hp"]').textContent(), '100')
  assert.equal(await seat.getByRole('button', { name: '派工', exact: true }).isDisabled(), true, 'the card layout keeps the buttons')
  await seat.frameLocator('iframe').locator('[data-bind="task"]').getByText('Add a README').waitFor()
  await page.getByRole('button', { name: '阿明 詳情' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /移除/ }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  // The skin's own card and background; editing the file redraws them.
  fs.writeFileSync(path.join(skinDir(storeDir, name), 'card.html'), '<style>html[data-status="idle"] b { color: rgb(1, 2, 3) }</style><b data-bind="name"></b><i data-bind="status"></i>')
  fs.writeFileSync(path.join(skinDir(storeDir, name), 'scene.html'), '<h1 data-bind="title"></h1>')
  writeSkinFile({ scene: { layout: 'card', html: 'scene.html' }, card: { html: 'card.html', width: 240, height: 300 } })
  await face.locator('b').getByText('阿明').waitFor()
  assert.equal(await face.locator('b').evaluate((el) => getComputedStyle(el).color), 'rgb(1, 2, 3)')
  await page.frameLocator('iframe:has(~ main)').locator('h1').getByText('綿羊牧場').waitFor()

  // AC-4: what a template frame is given can neither run scripts nor reach out.
  // A real listener, because the browser also reports requests its CSP stopped.
  const outside = []
  const listener = http.createServer((req, res) => { outside.push(req.url); res.end() })
  await new Promise((resolve) => listener.listen(0, '127.0.0.1', resolve))
  t.after(() => listener.close())
  const remote = `http://127.0.0.1:${listener.address().port}`
  const ran = await page.evaluate(async (html) => {
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-same-origin')
    frame.srcdoc = html
    await new Promise((resolve) => { frame.onload = resolve; document.body.append(frame) })
    await new Promise((resolve) => setTimeout(resolve, 500))
    const ran = Boolean(window.__pwned) || Boolean(frame.contentWindow.__pwned)
    frame.remove()
    return ran
  }, frameDocument(`<script>window.__pwned = 1; parent.__pwned = 1</script><img src="x" onerror="parent.__pwned = 1"><img src="${remote}/img"><style>@import "${remote}/css"; b { background: url(${remote}/bg) }</style><b>b</b>`))
  assert.equal(ran, false, 'no script runs in a template frame')
  assert.deepEqual(outside, [], 'nothing leaves the frame')
  writeSkinFile({ scene: { layout: 'grid' } })
  await page.getByRole('article', { name: '阿明' }).locator('iframe').waitFor({ state: 'detached' })

  // A member's card is still running: the switch refuses to go off and says which card.
  await page.getByRole('button', { name: '設定', exact: true }).filter({ visible: true }).click()
  await page.getByRole('button', { name: /^實驗功能/ }).click()
  const agentSwitch = page.getByRole('switch', { name: 'Agent 協作頁（實驗）' })
  const memberCount = state().agents.length
  await agentSwitch.click()
  await page.getByText(/還有 1 張卡在進行：Add a README/).waitFor()
  assert.equal(await agentSwitch.getAttribute('aria-checked'), 'true')
  assert.equal(state().settings.agentCrew.enabled, true)

  // Once the card is Done, switching off hides the tab and the board stays.
  const board = state().board
  core.handlers['vibeflow:setBoard']({ ...board, in_progress: [], done: [...board.in_progress, ...board.done] })
  await agentSwitch.click()
  await page.keyboard.press('Escape')
  await page.getByRole('tab', { name: '看板', exact: true }).filter({ visible: true }).waitFor()
  assert.equal(state().settings.agentCrew.enabled, false)
  await page.waitForFunction(() => ![...document.querySelectorAll('[role="tab"]')].some((tab) => tab.textContent.startsWith('Agent')))
  assert.ok(state().board.done.some((task) => task.title === 'Add a README'))
  assert.equal(state().agents.length, memberCount, 'switching off keeps the members')
})

test('Web UI: a pipeline dispatch stops at 確認規劃, the plan reads in the panel and approving it hands the card on', { skip: !hasWeb && 'run npm run build:web first', timeout: 90_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-pipe-e2e-'))
  const home = path.join(tmp, 'home')
  const { projectPath, cleanup } = await makeRepo({ withRemote: false })
  setPlatform(createNodePlatform({ userDataDir: tmp, sourceRoot: root }))
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws'), agentCrew: { enabled: true } })
  getStore().set('agents', [])
  const bus = new EventBus()
  const starts = []
  const sessions = {
    kind: 'pty', start: async (opts) => { starts.push(opts); return { pid: 1, scrollback: null } }, write() {}, resize() {},
    kill: async () => {}, isAlive: async () => true, scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const core = createCore({ sessions, bus, version: '9.9.9', homeDir: home, agentRunner: async () => ({ stdout: '{}', stderr: '', code: 0 }) })
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: [], done: [] })
  core.handlers['usage:planSnapshot'] = () => ({ status: 'missing', path: '~/.claude/usage-snapshot.json' })
  core.handlers['usage:codexSnapshot'] = () => ({ status: 'unavailable' })
  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'pipe-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await cleanup(); await removeDir(tmp) })
  const state = () => core.handlers['vibeflow:getState']()
  const card = () => [...state().board.backlog, ...state().board.in_progress].find((x) => x.title === 'Remember me')

  await core.handlers['agents:create']({ name: '規劃者' })
  await core.handlers['agents:create']({ name: '實作者' })
  await core.handlers['vibeflow:createTask']({ title: 'Remember me', projectPath, baseBranch: null })
  const page = await openPage(browser, { viewport: { width: 1440, height: 900 } })
  await page.goto(server.loginUrl())
  await goMore(page, 'Agent')

  // 流程派工: pick the card, keep only 規劃 and 實作, give each a member.
  await page.getByRole('button', { name: '流程派工' }).click()
  const dispatch = page.getByRole('dialog', { name: '流程派工' })
  await dispatch.getByRole('radio', { name: /Remember me/ }).click()
  await dispatch.getByRole('button', { name: '下一步' }).click()
  for (const stage of ['驗收', '開 PR']) await dispatch.getByRole('checkbox', { name: `啟用${stage}`, exact: true }).click()
  await chooseOption(dispatch.getByRole('combobox', { name: '規劃的成員' }), state().agents.find((a) => a.name === '規劃者').id)
  await chooseOption(dispatch.getByRole('combobox', { name: '實作的成員' }), state().agents.find((a) => a.name === '實作者').id)
  await dispatch.getByRole('button', { name: '開始流程' }).click()
  await dispatch.waitFor({ state: 'detached' })
  assert.deepEqual(card().pipeline.stages, ['plan', 'implement'])
  assert.equal(card().pipeline.stage, 'plan')
  const section = page.getByRole('region', { name: '流程' })
  await section.getByText('規劃進行中').waitFor()

  // The planner writes spec and plan, reports, and ends its turn: the card waits on the person.
  await eventually(() => card().worktreePath && card().pipeline.history.at(-1)?.launchedAt, 'the plan stage has launched')
  const task = card()
  const artifacts = agentArtifactsPath(task.workspacePath, task.worktreePath)
  fs.mkdirSync(artifacts, { recursive: true })
  fs.writeFileSync(path.join(artifacts, 'spec.md'), '# Remember me\n\n## 驗收條件\n\n- AC-1: the login survives a restart\n')
  fs.writeFileSync(path.join(artifacts, 'plan.md'), '# Plan\n\n1. Add the checkbox\n')
  fs.writeFileSync(path.join(artifacts, 'tests.md'), '- 沒有自動化測試，手動驗證登入\n')
  await core.handlers['pipeline:report']({ taskId: task.id })
  const transcripts = claudeProjectDir(home, task.worktreePath)
  fs.mkdirSync(transcripts, { recursive: true })
  fs.writeFileSync(path.join(transcripts, `${executorSessionId(task.id, task.runId)}.jsonl`), [
    { type: 'user', timestamp: new Date(Date.now() - 1000).toISOString(), message: { role: 'user', content: 'go' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n')
  const events = path.join(task.worktreePath, '.vibeflow-events')
  fs.mkdirSync(events, { recursive: true })
  fs.writeFileSync(path.join(events, `${Date.now()}-stop.json`), JSON.stringify({ hook_event_name: 'Stop' }))
  await section.getByRole('button', { name: '確認規劃' }).waitFor({ timeout: 20_000 })
  await eventually(async () => (await moreEntries(page)).some((entry) => entry.startsWith('Agent') && entry.includes('1 在等你')), 'the Agent entry counts one waiting card')

  // 確認規劃 opens the panel on spec.md; approving hands the card to the implementer.
  await section.getByRole('button', { name: '確認規劃' }).click()
  const panel = page.getByRole('dialog', { name: 'Remember me' })
  await panel.getByRole('heading', { name: 'Remember me' }).waitFor()
  await panel.getByText('AC-1: the login survives a restart').waitFor()
  assert.match(page.url(), /task=/)
  await panel.getByRole('button', { name: '確認並繼續' }).click()
  await panel.waitFor({ state: 'detached' })
  await section.getByText('實作進行中').waitFor({ timeout: 20_000 })
  assert.equal(card().agentId, state().agents.find((a) => a.name === '實作者').id)
})

test('Web UI: a pipeline decision is sent in the background, the panel moves on and can be closed while the host answers', { skip: !hasWeb && 'run npm run build:web first', timeout: 90_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-pipe-bg-e2e-'))
  setPlatform(createNodePlatform({ userDataDir: tmp, sourceRoot: root }))
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws'), agentCrew: { enabled: true } })
  getStore().set('agents', [])
  const bus = new EventBus()
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write() {}, resize() {},
    kill: async () => {}, isAlive: async () => true, scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const planner = 'agent_plan0001'
  getStore().set('agents', [{ id: planner, name: '規劃者', createdAt: Date.now() }])
  const now = Date.now()
  const gated = (id, title) => ({
    id, title, description: '', projectPath: tmp, projectName: 'p', createdAt: now, agentId: planner,
    pipeline: {
      stages: ['plan', 'implement'], config: { plan: { memberId: planner }, implement: { memberId: planner } }, confirmPlan: true, maxRounds: 3,
      stage: 'plan', phase: 'gate', gate: { kind: 'confirm_plan', at: now }, round: 1, stageStartedAt: now - 1000, feedback: 0,
      cardDefaults: {}, history: [{ id: `r-${id}`, stage: 'plan', round: 1, memberId: planner, startedAt: now - 1000 }], startedAt: now - 2000,
    },
  })
  // A board write cannot invent cards, so the two waiting cards go into the store before the host starts.
  getStore().set('board', { backlog: [], in_progress: [gated('aaaa1111', 'First card'), gated('bbbb2222', 'Second card')], done: [] })
  const core = createCore({ sessions, bus, version: '9.9.9', homeDir: path.join(tmp, 'home'), agentRunner: async () => ({ stdout: '{}', stderr: '', code: 0 }) })
  core.handlers['usage:planSnapshot'] = () => ({ status: 'missing', path: '~/.claude/usage-snapshot.json' })
  core.handlers['usage:codexSnapshot'] = () => ({ status: 'unavailable' })
  const state = () => core.handlers['vibeflow:getState']()
  const asked = []
  const answers = []
  core.handlers['pipeline:decide'] = (payload) => {
    asked.push(payload.taskId)
    return new Promise((resolve, reject) => answers.push({ resolve: () => resolve(state()), reject }))
  }
  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'pipe-bg-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await removeDir(tmp) })

  const page = await openPage(browser, { viewport: { width: 1440, height: 900 } })
  await page.goto(server.loginUrl())
  await goMore(page, 'Agent')
  const section = page.getByRole('region', { name: '流程' })
  await section.getByRole('button', { name: '確認規劃' }).first().click()
  const first = page.getByRole('dialog', { name: 'First card' })
  await first.getByRole('button', { name: '確認並繼續' }).click()

  // The host has not answered, yet the panel is already on the next waiting card and it can be decided too.
  const second = page.getByRole('dialog', { name: 'Second card' })
  await second.getByRole('heading', { name: 'Second card' }).waitFor()
  assert.equal(await second.getByRole('button', { name: '確認並繼續' }).isEnabled(), true)
  await second.getByRole('button', { name: '確認並繼續' }).click()
  await eventually(() => asked.length === 2, 'both decisions reached the host')
  assert.deepEqual(asked, ['aaaa1111', 'bbbb2222'])

  // With every card sent, the panel still closes before the host answers.
  await page.keyboard.press('Escape')
  await second.waitFor({ state: 'detached' })
  await section.waitFor()

  // A decision that fails after the panel closed lands in the page's notice.
  answers[0].resolve()
  answers[1].reject(Object.assign(new Error('啟動失敗：boom'), { code: 'LAUNCH_FAILED' }))
  await page.getByRole('alert').filter({ hasText: '「Second card」' }).waitFor()
  assert.equal(await page.getByRole('dialog').count(), 0, 'a late answer does not reopen the panel')
})

test('Web UI: a master card on the pipeline stops at 確認拆分, its cards get the templates picked there', { skip: !hasWeb && 'run npm run build:web first', timeout: 90_000 }, async (t) => {
  const browser = await launchBrowser()
  if (browser.error) { t.skip(`no browser: ${browser.error.message.split('\n')[0]}`); return }
  t.after(() => browser.close())
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-master-e2e-'))
  const home = path.join(tmp, 'home')
  const api = await makeRepo({ withRemote: false })
  setPlatform(createNodePlatform({ userDataDir: tmp, sourceRoot: root }))
  getStore().set('settings', { autoMode: true, workstationPath: path.join(tmp, 'ws'), agentCrew: { enabled: true } })
  getStore().set('agents', [])
  const bus = new EventBus()
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write() {}, resize() {},
    kill: async () => {}, isAlive: async () => true, scrollback: () => null,
    list: async () => [], shutdown() {},
  }
  const core = createCore({ sessions, bus, version: '9.9.9', homeDir: home, agentRunner: async () => ({ stdout: '{}', stderr: '', code: 0 }) })
  core.handlers['vibeflow:setBoard']({ backlog: [], in_progress: [], done: [] })
  core.handlers['usage:planSnapshot'] = () => ({ status: 'missing', path: '~/.claude/usage-snapshot.json' })
  core.handlers['usage:codexSnapshot'] = () => ({ status: 'unavailable' })
  const server = await startWebServer({ handlers: core.handlers, bus, staticDir: webDir, token: 'master-e2e' })
  t.after(async () => { core.shutdown(); await server.close(); await api.cleanup(); await removeDir(tmp) })
  const state = () => core.handlers['vibeflow:getState']()
  const all = () => [...state().board.backlog, ...state().board.in_progress, ...state().board.done]
  const master = () => all().find((x) => x.title === 'Split me')

  await core.handlers['agents:create']({ name: '拆分者' })
  await core.handlers['agents:create']({ name: '實作者' })
  await core.handlers['vibeflow:createTask']({ title: 'Split me', role: 'master', projects: [api.projectPath] })
  const page = await openPage(browser, { viewport: { width: 1440, height: 900 } })
  await page.goto(server.loginUrl())
  await goMore(page, 'Agent')

  // A master card gets its own stages plus what its cards run with.
  await page.getByRole('button', { name: '流程派工' }).click()
  const dispatch = page.getByRole('dialog', { name: '流程派工' })
  await dispatch.getByRole('radio', { name: /Split me/ }).click()
  await dispatch.getByRole('button', { name: '下一步' }).click()
  const id = (name) => state().agents.find((a) => a.name === name).id
  await chooseOption(dispatch.getByRole('combobox', { name: '拆分的成員' }), id('拆分者'))
  await chooseOption(dispatch.getByRole('combobox', { name: '整合驗收的成員' }), id('拆分者'))
  for (const stage of ['規劃', '實作', '驗收', '開 PR']) await chooseOption(dispatch.getByRole('combobox', { name: `${stage}的成員`, exact: true }), id('實作者'))
  await dispatch.getByRole('button', { name: '開始流程' }).click()
  await dispatch.waitFor({ state: 'detached' })
  assert.equal(master().pipeline.kind, 'master')
  const section = page.getByRole('region', { name: '流程' })
  await section.getByText('拆分進行中').waitFor()

  // The split session writes spec and split.json and ends its turn.
  const task = master()
  const artifacts = agentArtifactsPath(task.workspacePath, task.worktreePath)
  fs.mkdirSync(artifacts, { recursive: true })
  fs.writeFileSync(path.join(artifacts, 'spec.md'), '# Split me\n\n契約：GET /hello\n')
  fs.writeFileSync(path.join(artifacts, 'split.json'), JSON.stringify({ cards: [
    { key: 'api', title: 'Hello API', description: 'add GET /hello', project: api.projectPath, template: 'full' },
  ] }))
  await core.handlers['pipeline:report']({ taskId: task.id })
  const transcripts = claudeProjectDir(home, task.worktreePath)
  fs.mkdirSync(transcripts, { recursive: true })
  fs.writeFileSync(path.join(transcripts, `${executorSessionId(task.id, task.runId)}.jsonl`), [
    { type: 'user', timestamp: new Date(Date.now() - 1000).toISOString(), message: { role: 'user', content: 'go' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'done' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n')
  const events = path.join(task.worktreePath, '.vibeflow-events')
  fs.mkdirSync(events, { recursive: true })
  fs.writeFileSync(path.join(events, `${Date.now()}-stop.json`), JSON.stringify({ hook_event_name: 'Stop' }))
  await section.getByRole('button', { name: '確認拆分' }).waitFor({ timeout: 20_000 })

  // 確認拆分 lists the card; switching it to 直接實作 starts it at implement.
  await section.getByRole('button', { name: '確認拆分' }).click()
  const panel = page.getByRole('dialog', { name: 'Split me' })
  await panel.getByText('契約：GET /hello').waitFor()
  await chooseOption(panel.getByRole('combobox', { name: 'Hello API的流程範本' }), 'implement')
  await panel.getByRole('button', { name: '確認並建立子卡' }).click()
  await panel.waitFor({ state: 'detached' })
  await section.getByText(/子卡 0 \/ 1 已開 PR/).waitFor({ timeout: 20_000 })
  const child = all().find((x) => x.title === 'Hello API')
  assert.equal(child.masterId, task.id)
  assert.deepEqual(child.pipeline.stages, ['implement', 'verify', 'pr', 'feedback'])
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
  await page.goto(server.loginUrl())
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
  const sessions = {
    kind: 'pty', start: async () => ({ pid: 1, scrollback: null }), write() {}, resize() {},
    kill: async () => {}, isAlive: async () => false, scrollback: () => null,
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
  await fresh.goto(server.loginUrl())
  await fresh.getByRole('button', { name: '展開已完成' }).waitFor()
  await fresh.getByRole('button', { name: '展開已完成' }).click()
  await fresh.reload()
  await fresh.getByRole('button', { name: '收合' }).waitFor()
  assert.equal(await fresh.getByRole('button', { name: '展開已完成' }).count(), 0, 'an opened Done column stays open after a reload')
  await fresh.close()

  const page = await openPage(browser, { viewport: { width: 1280, height: 900 } })
  await page.goto(server.loginUrl())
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

  // An address saved on the old 等你 page opens the board and drops the item.
  const old = new URL(page.url())
  old.searchParams.set('view', 'queue')
  old.searchParams.set('item', `stuck:${stuck.id}`)
  await page.goto(old.href)
  await page.getByRole('button', { name: '開啟任務：Stuck', exact: true }).waitFor()
  sendProgress()
  await page.getByText('· 2 張等你').first().waitFor()
  await page.waitForURL((url) => !url.searchParams.has('view') && !url.searchParams.has('item'))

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

  // 標成已讀 in a stopped card's sheet settles it there, and the board drops to one waiting card.
  await page.getByRole('tab', { name: '看板' }).filter({ visible: true }).click()
  await page.getByRole('button', { name: '開啟任務：Stopped', exact: true }).click()
  const stoppedBar = sheet.getByRole('region', { name: '等你', exact: true })
  await stoppedBar.getByText('Finished the refactor').waitFor()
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
  await page.goto(server.loginUrl())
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
