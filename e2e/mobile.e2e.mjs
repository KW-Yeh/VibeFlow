// End-to-end: 手機遠端 with nothing replaced but the agent and Cloudflare's
// edge. A phone-sized browser runs the built app, the relay runs in workerd,
// and a real host serves the Web UI the phone is paired from.
//
//   npm run build:web && npm run test:e2e
//
// What needs a real phone (installing, push, the keyboard) is checked by hand:
// docs/features/mobile-remote/plan.md.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { makeRepo } from '../test/support/repo.mjs'
import { REGISTRATION_CODE, startRelay } from '../test/support/relay.mjs'
import { makeTmpDirSync } from '../test/support/tmp.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const webDir = path.join(root, 'app')
const appDir = path.join(root, 'dist-mobile')
const built = fs.existsSync(path.join(webDir, 'home', 'index.html')) && fs.existsSync(path.join(appDir, 'index.html'))

async function until(check, what, ms = 30_000) {
  const end = Date.now() + ms
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > end) assert.fail(`timed out waiting for ${typeof what === 'function' ? what() : what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

/** At every width the spec names: no sideways scroll, and nothing to press smaller than a finger. */
async function assertFits(page, where) {
  const size = page.viewportSize()
  for (const width of [360, 390, 430]) {
    await page.setViewportSize({ width, height: size.height })
    await page.waitForTimeout(150)
    const wrong = await page.evaluate(() => {
      const shown = (el) => el.checkVisibility() && !el.closest('[inert], [hidden], .sr-only')
      const scrolls = (el) => ['auto', 'scroll'].includes(getComputedStyle(el).overflowX) && el.matches('pre, .code, .table, [class*="overflow-auto"], [class*="overflow-x-auto"]')
      const wide = [document.scrollingElement, ...document.querySelectorAll('main, header, footer, nav, section, [role="dialog"]')].filter((el) => shown(el) && !scrolls(el) && el.scrollWidth > el.clientWidth + 1).map((el) => `${el.tagName} ${el.scrollWidth}>${el.clientWidth}`)
      const small = [...document.querySelectorAll('button, a[href], select, input, textarea')].filter(shown).map((el) => [el, el.getBoundingClientRect()]).filter(([el, r]) => r.width && (r.height < 43.5 || r.width < 43.5) && !el.closest('.doc')).map(([el, r]) => `${el.textContent || el.ariaLabel} ${Math.round(r.width)}x${Math.round(r.height)}`)
      return { wide, small }
    })
    assert.deepEqual(wrong, { wide: [], small: [] }, `${where} at ${width}px`)
  }
  await page.setViewportSize(size)
}

const options = { skip: !built && 'run npm run build:web and npm run build:mobile first', timeout: 170_000 }

/** A host with its Web UI, the relay, and a phone paired from one to the other. Null when no browser can be launched. */
async function pairedPhone(t) {
  const channel = process.env.VIBEFLOW_E2E_BROWSER ?? (process.platform === 'win32' ? 'msedge' : 'chrome')
  const executablePath = process.env.VIBEFLOW_E2E_EXECUTABLE
  const tmp = makeTmpDirSync('vf-e2e-phone-')
  const removeTmp = () => fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 10 })
  let browser
  try {
    browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel }), env: { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp } })
  } catch (err) {
    await removeTmp()
    t.skip(`no browser: ${err.message.split('\n')[0]}`)
    return null
  }

  const [store, workstation, bin, home] = ['store', 'ws', 'bin', 'home'].map((name) => path.join(tmp, name))
  for (const dir of [store, workstation, bin, home]) fs.mkdirSync(dir)
  const agentLog = path.join(tmp, 'agent.log')
  fs.writeFileSync(agentLog, '')
  const agentSaid = () => fs.readFileSync(agentLog, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const run = (name) => `NODE_OPTIONS= exec "${process.execPath}" "${path.join(root, 'e2e', name)}"`
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh
if [ "$1" = "-p" ]; then ${run('fake-claude-print.mjs')} "$@"; fi
if [ -n "$VIBEFLOW_CANVAS_KEY" ]; then ${run('fake-canvas-agent.mjs')} "$@"; fi
${run('fake-phone-agent.mjs')} "$@"
`, { mode: 0o755 })
  // Core asks for the models without a shell, and there Windows only finds a `.cmd`: the person's own CLI would answer.
  if (process.platform === 'win32') {
    fs.writeFileSync(path.join(bin, 'claude.cmd'), `@set NODE_OPTIONS=\r\n@"${process.execPath}" "${path.join(root, 'e2e', 'fake-claude-print.mjs')}" %*\r\n`)
  }
  const { projectPath, cleanup } = await makeRepo({ withRemote: true })
  const project = path.basename(projectPath)
  fs.writeFileSync(path.join(store, 'vibeflow-state.json'), JSON.stringify({
    version: 4, projectPath: null, board: { backlog: [], in_progress: [], done: [] },
    recentProjects: [{ path: projectPath, name: project, lastUsedAt: 1 }],
    settings: { autoMode: false, workstationPath: workstation },
  }))

  const relay = await startRelay(t, { app: appDir })
  const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
  const cli = [
    '--experimental-strip-types', '--no-warnings', '--import', pathToFileURL(path.join(root, 'test', 'support', 'register.mjs')).href,
    path.join(root, 'packages', 'cli', 'src', 'bin.ts'),
  ]
  const host = spawn(process.execPath, [...cli, '--store-path', store, '--backend', 'pty', '--no-open'], {
    env: { ...process.env, [pathKey]: `${bin}${path.delimiter}${process.env[pathKey]}`, HOME: home, USERPROFILE: home, VIBEFLOW_WEB_DIR: webDir, FAKE_AGENT_LOG: agentLog, TYPESAFE_API_KEY: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let hostLog = ''
  for (const out of [host.stdout, host.stderr]) out.on('data', (d) => { hostLog += d })
  let phone
  let finished = false
  t.after(async () => {
    if (!finished && phone) t.diagnostic(`the phone showed: ${await phone.locator('#app').innerText().catch(String)}`)
    await browser.close()
    // Asked to stop, not killed: an agent that is just starting leaves its launch file behind when the host dies under it.
    const ended = new Promise((resolve) => (host.exitCode === null && host.signalCode === null ? host.once('exit', resolve) : resolve()))
    spawn(process.execPath, [...cli, 'shutdown', '--store-path', store], { stdio: 'ignore' })
    const late = setTimeout(() => host.kill(), 15_000)
    await ended
    clearTimeout(late)
    await cleanup()
    await removeTmp()
  })
  const lock = await until(() => {
    try {
      const read = JSON.parse(fs.readFileSync(path.join(store, 'core.lock'), 'utf8'))
      return read.port ? read : null
    } catch { return null }
  }, () => `the host to start: ${hostLog}`)

  // The computer: the relay's address and code, on, a pairing code.
  const pc = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  pc.setDefaultTimeout(20_000)
  await pc.goto(`http://127.0.0.1:${lock.port}/home/?token=${encodeURIComponent(lock.token)}`)
  const openSettings = async () => {
    await pc.getByRole('button', { name: '設定', exact: true }).filter({ visible: true }).first().click()
    await pc.getByRole('button', { name: /^手機遠端/ }).click()
  }
  await openSettings()
  const remoteSwitch = pc.getByRole('switch', { name: '手機遠端', exact: true })
  assert.equal(await remoteSwitch.isDisabled(), true, 'nothing to connect to yet')
  await pc.getByLabel('中繼網址').fill(relay.url)
  await pc.getByLabel('註冊碼', { exact: true }).fill(REGISTRATION_CODE)
  await pc.getByRole('button', { name: '儲存中繼' }).click()
  await until(() => remoteSwitch.isEnabled(), 'the switch to be usable')
  await remoteSwitch.click()
  await pc.getByText('已連線到中繼').waitFor()
  await pc.getByRole('button', { name: '配對手機' }).click()
  const pairing = pc.getByRole('dialog', { name: '配對手機' })
  const code = (await pairing.locator('p.font-mono .sr-only').textContent()).replace(/\s/g, '')

  // The phone, from the QR code's address.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'zh-TW', reducedMotion: 'reduce' })
  phone = await context.newPage()
  phone.setDefaultTimeout(20_000)
  const problems = []
  phone.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()) })
  phone.on('pageerror', (e) => problems.push(String(e)))
  await phone.goto(`${relay.url}/#pair=${code}`)
  await phone.getByRole('button', { name: '繼續' }).waitFor()
  await until(() => new URL(phone.url()).hash === '', 'the code to leave the address bar')
  await assertFits(phone, 'pairing')
  await phone.getByRole('button', { name: '繼續' }).click()
  await phone.getByRole('button', { name: '數字相同' }).waitFor()
  const digits = (text) => text.replace(/\D/g, '')
  const onPhone = digits(await phone.getByLabel(/^數字/).textContent())
  const onComputer = digits(await pairing.locator('p.font-mono .sr-only').textContent())
  assert.match(onPhone, /^\d{6}$/)
  assert.equal(onPhone, onComputer)
  await phone.getByRole('button', { name: '數字相同' }).click()
  await pairing.getByRole('button', { name: '相符，允許' }).click()
  await pairing.getByText(/^已配對/).first().waitFor()
  await pairing.getByRole('button', { name: '完成' }).click()
  await phone.getByRole('button', { name: '先不要' }).click()
  await phone.getByText('沒有事要你處理').waitFor()
  await assertFits(phone, 'an empty 現在')

  /** The sheet behind 新增. */
  const create = async (kind) => {
    await phone.getByRole('button', { name: '新增' }).filter({ visible: true }).click()
    const sheet = phone.getByRole('dialog', { name: '新增' })
    await sheet.getByRole('button', { name: kind }).click()
    assert.deepEqual(await sheet.getByLabel('專案').locator('option').allTextContents(), [project])
    await assertFits(phone, `新增 ${kind}`)
    return sheet
  }
  return { pc, phone, store, remoteSwitch, agentSaid, problems, create, finish: () => { finished = true } }
}

describe('手機遠端', { concurrency: true }, () => {
  test('a card: create, allow, talk, watch, go offline, revoke', options, async (t) => {
    const run = await pairedPhone(t)
    if (!run) return
    const { pc, phone, remoteSwitch, agentSaid, problems, create, finish } = run

    // A card made on the phone runs on the computer, and what it asks shows whole.
    const sheet = await create('看板卡片')
    await sheet.getByLabel('標題').fill('Export the report')
    await sheet.getByLabel('描述').fill('Everything, please')
    await sheet.getByRole('button', { name: '建立卡片' }).click()
    await phone.getByRole('heading', { name: 'Export the report' }).waitFor()
    const card = phone.getByRole('region', { name: '等你決定：Export the report' }).filter({ visible: true })
    await card.waitFor()
    assert.match(await card.innerText(), /npm run export -- --all/)
    const allow = card.getByRole('button', { name: '允許一次' })
    assert.equal(await allow.isDisabled(), true, 'its end was not on screen')
    await card.getByRole('button', { name: /^展開全部/ }).click()
    await phone.waitForTimeout(300)
    assert.equal(await allow.isDisabled(), true, 'opened, and its end is still below')
    await phone.getByRole('main').filter({ visible: true }).evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await until(() => allow.isEnabled(), 'the button once the end was seen')
    await assertFits(phone, 'a permission request')
    await phone.waitForTimeout(800)
    assert.deepEqual(agentSaid().filter((e) => e.answered), [])
    await allow.click()
    await until(() => agentSaid().some((e) => e.answered), 'the agent to be allowed')
    assert.deepEqual(agentSaid().filter((e) => e.answered), [{ answered: 'enter' }])
    await allow.waitFor({ state: 'detached' })
    await phone.getByText('Exported.').filter({ visible: true }).first().waitFor()

    // A message, with a first character Claude Code would run as a shell command.
    // In its form: xterm has a text box of its own on the terminal page.
    const box = phone.locator('form').getByRole('textbox').filter({ visible: true })
    await box.fill('!and now the PDF')
    await phone.getByRole('button', { name: '送出' }).filter({ visible: true }).click()
    const { message } = await until(() => agentSaid().find((e) => e.message), 'the message')
    assert.match(message, /<vibeflow from="person">\s*!and now the PDF\s*<\/vibeflow>/)
    assert.ok(!message.startsWith('!'))
    await until(async () => (await box.inputValue()) === '', 'the text box to empty')
    await assertFits(phone, 'a card')

    // Its screen: drawn on the phone without changing the computer's.
    const sizes = agentSaid().filter((e) => e.resize).length
    await phone.getByRole('button', { name: '終端機' }).click()
    await until(async () => /Understood\./.test(await phone.getByLabel('終端機畫面的文字').textContent()), 'the terminal screen')
    await assertFits(phone, 'the terminal')
    await phone.waitForTimeout(600)
    await phone.getByRole('button', { name: 'Esc' }).click()
    await phone.getByText('電腦已收到 Esc').waitFor()
    assert.equal(agentSaid().filter((e) => e.resize).length, sizes, 'the terminal kept its size')
    await phone.goBack()

    // The computer stops: what was seen and typed stays, and nothing goes out by itself.
    await box.fill('a draft for later')
    await phone.waitForTimeout(400)
    assert.equal(await box.inputValue(), 'a draft for later')
    await remoteSwitch.click()
    await phone.getByText('電腦離線').filter({ visible: true }).first().waitFor()
    assert.equal(await phone.getByRole('button', { name: '送出' }).filter({ visible: true }).isDisabled(), true)
    assert.ok(await phone.getByText('Exported.').filter({ visible: true }).first().isVisible())
    await phone.reload()
    await phone.getByRole('heading', { name: 'Export the report' }).waitFor()
    await until(async () => (await box.inputValue()) === 'a draft for later', 'the draft after a reload')
    await remoteSwitch.click()
    await until(() => phone.getByRole('button', { name: '送出' }).filter({ visible: true }).isEnabled(), 'the connection to come back')
    await phone.waitForTimeout(1500)
    assert.equal(agentSaid().filter((e) => e.message).length, 1, 'nothing was sent by itself')
    await phone.goBack()

    // The computer knows what was done, by which phone, and can end it.
    await pc.getByRole('button', { name: '重新整理操作紀錄' }).click()
    const audit = pc.getByRole('table')
    await audit.getByText('決定：允許一次').first().waitFor()
    assert.ok(!(await audit.innerText()).includes('and now the PDF'), 'a message is not kept')
    await pc.getByRole('button', { name: /^撤銷/ }).click()
    await pc.getByRole('button', { name: '確定撤銷' }).click()
    await phone.getByText('這支手機已經被移除').waitFor()
    await pc.getByText('還沒有配對的手機').waitFor()
    const kept = await phone.evaluate(() => new Promise((resolve) => {
      const open = indexedDB.open('vibeflow', 1)
      open.onsuccess = () => { const all = open.result.transaction('kv').objectStore('kv').getAllKeys(); all.onsuccess = () => resolve(all.result) }
    }))
    assert.deepEqual(kept.filter((key) => /^(hosts|identity|last|drafts)/.test(key)), [])
    assert.deepEqual(problems.filter((p) => !/WebSocket connection/.test(p)), [], 'no errors on the phone')
    finish()
  })

  test('a factory task: hand it over, read its spec, confirm it', options, async (t) => {
    const run = await pairedPhone(t)
    if (!run) return
    const { phone, store, problems, create, finish } = run

    // A factory task from the phone: its spec is read there and confirmed.
    const sheet = await create('工廠任務')
    await sheet.getByLabel('要完成什麼？').fill('匯出月報')
    await sheet.getByRole('button', { name: '開始規劃' }).click()
    const plan = phone.getByRole('region', { name: /^等你決定/ }).filter({ visible: true })
    await plan.waitFor({ timeout: 60_000 })
    await phone.getByRole('button', { name: '規格', exact: true }).click()
    await phone.getByText('按匯出下載 CSV').filter({ visible: true }).first().waitFor()
    await assertFits(phone, 'a spec')
    await phone.waitForTimeout(800)
    await phone.getByRole('button', { name: /確認並開始/ }).click()
    const tasks = () => JSON.parse(fs.readFileSync(path.join(store, 'canvas-state.json'), 'utf8')).tasks
    await until(() => tasks().some((task) => task.title === '匯出按鈕'), 'the task the spec makes')
    const tabs = phone.getByRole('navigation', { name: '主選單' }).filter({ visible: true })
    for (let i = 0; i < 4 && !(await tabs.isVisible()); i += 1) {
      await phone.goBack()
      await phone.waitForTimeout(300)
    }
    for (const tab of ['工廠', '看板', '現在']) {
      await tabs.getByRole('button', { name: new RegExp(`^${tab}`) }).click()
      await phone.getByRole('main').filter({ visible: true }).waitFor()
      await assertFits(phone, tab)
    }

    // A large order: a role's question is answered here, and its plan confirmed with its batches in sight (factory-roles AC-20).
    const next = await create('工廠任務')
    await next.getByLabel('要完成什麼？').fill('大型、先問：匯出報表')
    await next.getByRole('button', { name: '開始規劃' }).click()
    await phone.getByText('要先做哪一種格式？').filter({ visible: true }).first().waitFor({ timeout: 60_000 })
    await phone.getByText(/產品經理/).filter({ visible: true }).first().waitFor()
    await assertFits(phone, 'a role\'s question')
    await phone.waitForTimeout(800)
    await phone.getByRole('button', { name: /^回覆/ }).filter({ visible: true }).first().click()
    await phone.getByRole('textbox').filter({ visible: true }).first().fill('先做 csv')
    await phone.waitForTimeout(1000) // a press right after the card moved is not taken
    await phone.getByRole('button', { name: '送出' }).filter({ visible: true }).first().click()
    await phone.getByRole('button', { name: /確認並開始/ }).waitFor({ timeout: 60_000 })
    await assertFits(phone, 'a large plan')
    await phone.waitForTimeout(800)
    await phone.getByRole('button', { name: /確認並開始/ }).click()
    await until(() => tasks().some((task) => task.title === '匯出 csv'), 'the first batch\'s task')
    for (let i = 0; i < 4 && !(await tabs.isVisible()); i += 1) {
      await phone.goBack()
      await phone.waitForTimeout(300)
    }
    await tabs.getByRole('button', { name: /^工廠/ }).click()
    await phone.getByText(/第 1／2 批進行中/).filter({ visible: true }).first().waitFor()
    await assertFits(phone, 'an order in batches')

    await phone.getByRole('button', { name: '設定' }).click()
    await assertFits(phone, 'the phone\'s settings')
    await phone.goBack()
    assert.deepEqual(problems, [], 'no errors on the phone')
    finish()
  })
  test('an agent: confirm its goal, answer, allow, read the report, talk with it', options, async (t) => {
    const run = await pairedPhone(t)
    if (!run) return
    const { pc, phone, problems, finish } = run
    const tabs = phone.getByRole('navigation', { name: '主選單' }).filter({ visible: true })
    assert.equal(await tabs.getByRole('button', { name: 'Agent' }).count(), 0, 'no agents, no tab')
    await pc.evaluate(async () => {
      const agents = window.vibeflowAgents
      const { id } = await agents.saveAgent({ name: '分析師', color: '#d98a4e', personality: '', temperament: { energy: 50, warmth: 50, rigor: 50 }, strengths: ['需求釐清'], instructions: '', agentCli: 'claude' })
      await agents.createGoal({ agentId: id, text: '寫一份離線同步的建議' })
    })
    const settle = () => phone.waitForTimeout(800) // a press right after a request appears is not taken
    const ask = phone.getByRole('region', { name: '等你決定：寫一份離線同步的建議' }).filter({ visible: true })
    await ask.getByText('有這個檔案：報告.md').waitFor()
    await assertFits(phone, 'a goal\'s criteria')
    await settle()
    await ask.getByRole('button', { name: '確認並開始' }).click()
    await ask.getByText('要用哪一種語言寫').waitFor()
    await settle()
    await ask.getByRole('button', { name: '回覆' }).click()
    await ask.getByRole('textbox').fill('中文')
    await settle()
    await ask.getByRole('button', { name: '送出' }).click()
    await ask.getByText('publish 報告.md').waitFor()
    await assertFits(phone, 'an agent\'s permission')
    await settle()
    await ask.getByRole('button', { name: '允許一次' }).click()
    await phone.getByText('沒有事要你處理').waitFor()

    await tabs.getByRole('button', { name: 'Agent' }).click()
    await assertFits(phone, 'Agent')
    await phone.getByRole('button', { name: /寫一份離線同步的建議/ }).filter({ visible: true }).click()
    await phone.getByRole('button', { name: '報告', exact: true }).click()
    await phone.getByText('報告.md 第一段').filter({ visible: true }).first().waitFor()
    await assertFits(phone, 'a goal\'s report')
    await phone.goBack()
    await phone.getByText('有這個檔案：報告.md').filter({ visible: true }).waitFor()
    await assertFits(phone, 'a goal')
    await phone.goBack()
    await phone.getByRole('button', { name: /閒著：\s*分析師/ }).filter({ visible: true }).click()
    await phone.getByRole('textbox', { name: '跟分析師說話' }).fill('在嗎')
    await phone.getByRole('button', { name: '送出' }).filter({ visible: true }).click()
    await phone.getByText('這是第 1 則訊息。').waitFor()
    await assertFits(phone, 'a chat')

    // Work split on the computer is confirmed from the phone (room-assignments 15).
    await phone.goBack()
    await pc.evaluate(() => window.vibeflowAgents.requestAssignment('all', '離線也要能下單'))
    await tabs.getByRole('button', { name: '現在' }).click()
    const split = phone.getByRole('region', { name: '等你決定：全體聊天室' }).filter({ visible: true })
    await split.getByText('確認後會在電腦上執行：echo ok').waitFor()
    await split.getByText('1. 比較離線同步的做法').waitFor()
    await assertFits(phone, 'work that was split')
    await settle()
    await split.getByRole('button', { name: '確認並開始' }).click()
    await phone.getByRole('region', { name: '等你決定：比較離線同步的做法' }).filter({ visible: true }).getByText('要用哪一種語言寫').waitFor()
    assert.equal((await pc.evaluate(() => window.vibeflowAgents.state())).assignments[0].status, 'running')
    assert.deepEqual(problems, [], 'no errors on the phone')
    finish()
  })
})
