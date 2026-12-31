import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { parseArgs } from 'node:util'
import { spawn, spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'
import { liveHost, type LockInfo } from '../../core/src/lock'
import { createNodePlatform, getPlatform, setPlatform } from '../../core/src/platform'
import { getSettings, getState, getStore, setSettings } from '../../core/src/store'
import { recordRecentProject } from '../../core/src/recent-projects'
import { createBridge } from '../../core/src/client'
import { createLocalTransport } from '../../core/src/local-transport'
import { TmuxBackend, hasTmux } from '../../core/src/tmux-backend'
import { ensurePtySpawnHelper } from '../../core/src/pty-helper'
import { runTaskCommand, resolveStorePath, TASK_USAGE } from './task-command'
import { runDispatchCommand, runReleaseCommand, runReportCommand } from './release-command'
import { runTasteCommand } from './taste-command'
import { parseCanvasKey, type CanvasState } from '../../core/src/canvas'
import { readCanvas } from '../../core/src/canvas-store'
import { HABITAT_MAKER_KEY, isHabitatKey } from '../../core/src/habitat'
import { isAgentTerminalKey } from '../../agent-server/src/types'
import { factoryLists, findItem } from '../../core/src/factory-view'
import { runCanvasCommand } from './canvas-command'
import { runAgentCommand } from './agent-command'
import { runAutostart } from './autostart'
import { runTagCommand } from './tag-command'
import { isWebDir, loginUrl, startHost, type HostOptions, type RunningHost } from './host'
import { connectToHost } from './remote'
import { formatChecks, runDoctor } from './doctor'
import { runUpdate } from './update-command'
import { findBrew, promptTmuxInstall } from './tmux-setup'
import { HOST_TOKEN_ENV, RELAUNCH_EXIT_CODE, SUPERVISED_ENV, relaunchArgs, superviseRelaunch, takeHandedOverToken, takeSupervised } from './self-update'

const USAGE = `
VibeFlow — intent-driven kanban for coding agents

Usage:
  vibeflow                 Start (or reuse) the local core and open the Web UI
  vibeflow tui             Terminal UI on the same board and sessions
  vibeflow status          Running host, sessions and board summary
  vibeflow stop <id>...    Stop the agent sessions of these cards
  vibeflow stop --all      Stop every agent session
  vibeflow shutdown        Stop the host (tmux sessions keep running)
  vibeflow open <path>     Add a project folder to the recent list, then open the Web UI
  vibeflow autostart …     Start VibeFlow when you log in: on | off | status (macOS and Windows, global npm install)
  vibeflow doctor          Check Node, git, tmux, node-pty and the agent CLIs
                           (--skip agents,web,… leaves checks out, e.g. on CI)
  vibeflow update          Install the latest global npm release (a running Web UI host restarts into it)
  vibeflow task …          Create / update / tag / reorder cards; add artifacts (vibeflow task --help)
  vibeflow tag …           List / create / rename / delete the board's tags (vibeflow tag --help)
  vibeflow dispatch        下班派工: send tonight's 準備開工 cards out (vibeflow dispatch --help)
  vibeflow release …       The release switch: on | off | status (vibeflow release --help)
  vibeflow report …        Morning reports: list | show --report <id> (vibeflow report --help)
  vibeflow taste …         The taste loop: list | show | metrics | add | approve | reject | retire | enforce | retro
  vibeflow canvas …        What a canvas research or node session reports: research kind | research done | node done
  vibeflow agent …         Persistent agents: goals, chat, schedules, memory (vibeflow agent --help)

Options:
  --profile dev|prod       Store profile (dev = the "(development)" store npm run dev uses)
  --store-path <dir>       Explicit store directory
  --backend auto|tmux|pty  Session backend for a new host (default: auto = tmux when installed)
  --port <n>               Port for a new host (default: 47820, or a free one when taken)
  --no-open                Do not open a browser
  --json                   Machine-readable output (status)
  -v, --version            Print the version
  -h, --help               Show this help
`.trim()

interface Layout {
  version: string
  /** The Web UI's static export, when this install has one. */
  webDir: string | null
  /** Repo root when run from source. */
  sourceRoot: string | null
  /** The bundled CLI file, when run from the npm build. */
  cliEntry: string | null
}

/** Where this copy of VibeFlow lives: a source checkout or the npm bundle. */
function detectLayout(): Layout {
  const file = fileURLToPath(import.meta.url)
  const here = path.dirname(file)
  // npm bundle: dist/vibeflow.mjs with dist/web beside it.
  const bundledWeb = path.join(here, 'web')
  if (isWebDir(bundledWeb) || path.basename(here) === 'dist') {
    return {
      version: readVersion(path.join(here, '..', 'package.json')),
      webDir: isWebDir(bundledWeb) ? bundledWeb : null,
      sourceRoot: null,
      cliEntry: file,
    }
  }
  // Source: packages/cli/src/main.ts, the renderer exported to <root>/app.
  const root = path.resolve(here, '..', '..', '..')
  const override = process.env.VIBEFLOW_WEB_DIR
  const webDir = override && isWebDir(override) ? override : isWebDir(path.join(root, 'app')) ? path.join(root, 'app') : null
  return { version: readVersion(path.join(root, 'package.json')), webDir, sourceRoot: root, cliEntry: null }
}

function readVersion(pkgPath: string): string {
  try {
    return (JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version: string }).version
  } catch {
    return '0.0.0'
  }
}

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    options: {
      profile: { type: 'string' },
      'store-path': { type: 'string' },
      backend: { type: 'string' },
      port: { type: 'string' },
      'no-open': { type: 'boolean' },
      json: { type: 'boolean' },
      all: { type: 'boolean' },
      skip: { type: 'string' },
      version: { type: 'boolean', short: 'v' },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
    strict: true,
  })
}

type Values = ReturnType<typeof parse>['values']

/** Read once, before any session can be spawned with it in its environment. */
const handedOverToken = takeHandedOverToken()
const supervised = takeSupervised()

function hostOptions(values: Values, layout: Layout, userDataDir: string, withWeb = true): HostOptions {
  const backend = values.backend ?? 'auto'
  if (!['auto', 'tmux', 'pty'].includes(backend)) throw new Error('--backend must be auto | tmux | pty')
  const port = values.port ? Number(values.port) : undefined
  if (port !== undefined && !(Number.isInteger(port) && port > 0 && port < 65536)) throw new Error('--port must be a port number')
  return {
    userDataDir,
    version: layout.version,
    staticDir: withWeb ? layout.webDir : null,
    sourceRoot: layout.sourceRoot,
    cliEntry: layout.cliEntry,
    backend: backend as HostOptions['backend'],
    port,
    token: handedOverToken,
  }
}

/** Asks before a host starts, so a tmux installed here is picked up by that host. */
async function offerTmux(userDataDir: string, installedMessage: string): Promise<void> {
  setPlatform(createNodePlatform({ userDataDir }))
  const result = await promptTmuxInstall({
    platform: process.platform,
    interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    hasTmux,
    findBrew: () => findBrew(),
    dismissed: () => getSettings().tmuxPromptDismissed === true,
    dismiss: () => { setSettings({ tmuxPromptDismissed: true }) },
    ask: async (question) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout })
      try {
        return await rl.question(question)
      } finally {
        rl.close()
      }
    },
    log: (message) => console.log(message),
    installWithBrew: (brew) => spawnSync(brew, ['install', 'tmux'], { stdio: 'inherit' }).status ?? 1,
  })
  if (result === 'installed') console.log(installedMessage)
}

async function openBrowser(url: string): Promise<void> {
  try {
    await getPlatform().openExternal(url)
  } catch {
    // Printed anyway; the user can open it by hand.
  }
}

/**
 * Run the newly installed CLI as the host that replaces this one, and stay its
 * parent so the terminal that started VibeFlow keeps its output and Ctrl+C.
 */
async function relaunchHost(host: RunningHost, cliEntry: string, userDataDir: string, version: string): Promise<number> {
  const port = host.lock.port
  const token = host.lock.token
  const backend = host.core.sessions.kind
  console.log(`\n已安裝 VibeFlow ${version}，正在重新啟動 host…`)
  await host.stop()
  let child: ReturnType<typeof spawn> | undefined
  // Ctrl+C and a closed terminal reach the child through the process group;
  // a kill aimed at this pid alone is passed on.
  process.on('SIGINT', () => {})
  process.on('SIGHUP', () => {})
  process.on('SIGTERM', () => { child?.kill('SIGTERM') })
  return superviseRelaunch(() => new Promise((resolve) => {
    child = spawn(process.execPath, relaunchArgs(cliEntry, { userDataDir, port, backend }), {
      stdio: 'inherit',
      env: { ...process.env, [HOST_TOKEN_ENV]: token, [SUPERVISED_ENV]: '1' },
    })
    child.once('error', (err) => {
      console.error(`無法啟動新版 host：${err.message}。請執行 vibeflow 重新啟動。`)
      resolve(1)
    })
    child.once('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)))
  }))
}

/** Stop the host cleanly on Ctrl+C / kill, then exit. */
function stopOnSignals(host: RunningHost): Promise<void> {
  return new Promise((resolve) => {
    const stop = () => {
      void host.stop().then(resolve)
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
    process.once('SIGHUP', stop)
  })
}

async function cmdWeb(values: Values, layout: Layout, userDataDir: string, pathname = '/home/'): Promise<number> {
  const running = liveHost(userDataDir)
  if (running?.port) {
    const url = loginUrl(running, pathname)
    console.log(`VibeFlow 已在執行（pid ${running.pid}）：${url}`)
    if (!values['no-open']) await openBrowser(url)
    return 0
  }
  if (!layout.webDir) {
    console.error('找不到 Web UI 的靜態檔。從原始碼執行時請先執行：npm run build:web')
    return 1
  }
  // A host restarted by an update, or one told to use pty, is not asked.
  if (!handedOverToken && values.backend !== 'pty') await offerTmux(userDataDir, 'tmux 已安裝，這次啟動就會使用 tmux。')
  const started = await startHost({ ...hostOptions(values, layout, userDataDir), autoRestart: true })
  if (started.kind === 'running') return cmdWeb(values, layout, userDataDir, pathname)
  const { host } = started
  const url = loginUrl(host.lock, pathname)
  console.log(`VibeFlow ${layout.version} · ${host.core.sessions.kind} sessions · 資料：${userDataDir}`)
  console.log(`Web UI：${url}`)
  console.log('按 Ctrl+C 停止。')
  // First start on a machine with a problem: say so once, up front.
  const checks = await runDoctor({ userDataDir, webDir: layout.webDir })
  if (checks.some((c) => c.level === 'fail')) console.log(`\n環境檢查發現問題：\n${formatChecks(checks)}\n`)
  if (!values['no-open']) await openBrowser(url)
  const ended = await Promise.race([
    stopOnSignals(host).then(() => null),
    host.restartRequested,
  ])
  // restartRequested only resolves for an npm install, which always has a cliEntry.
  if (ended === null || !layout.cliEntry) return 0
  if (supervised) {
    console.log(`\n已安裝 VibeFlow ${ended}，正在重新啟動 host…`)
    await host.stop()
    return RELAUNCH_EXIT_CODE
  }
  return relaunchHost(host, layout.cliEntry, userDataDir, ended)
}

async function cmdTui(values: Values, layout: Layout, userDataDir: string): Promise<number> {
  const { runTui } = await import('../../tui/src/index')
  const running = liveHost(userDataDir)
  if (running?.port) {
    setPlatform(createNodePlatform({ userDataDir }))
    const remote = connectToHost(running)
    try {
      await runTui({
        api: remote.api,
        userDataDir,
        isHost: false,
        openWeb: () => void openBrowser(loginUrl(running)),
      })
    } finally {
      remote.close()
    }
    return 0
  }
  // No host: this process becomes it, serving the Web UI too so `w` works.
  const started = await startHost(hostOptions(values, layout, userDataDir))
  if (started.kind === 'running') return cmdTui(values, layout, userDataDir)
  const { host } = started
  try {
    await runTui({
      api: createBridge(createLocalTransport(host.core)),
      userDataDir,
      isHost: true,
      openWeb: layout.webDir ? () => void openBrowser(loginUrl(host.lock)) : undefined,
    })
  } finally {
    await host.stop()
  }
  return 0
}

async function withHost<T>(lock: LockInfo, fn: (remote: ReturnType<typeof connectToHost>) => Promise<T>): Promise<T> {
  const remote = connectToHost(lock)
  try {
    return await fn(remote)
  } finally {
    remote.close()
  }
}

async function cmdStatus(values: Values, userDataDir: string): Promise<number> {
  setPlatform(createNodePlatform({ userDataDir }))
  const running = liveHost(userDataDir)
  let backend: string
  let sessions: string[]
  // The running host owns the factory's file: reading it here could upgrade it under a host of another version.
  let factory: CanvasState | null = null
  if (running?.port) {
    const info = await withHost(running, async (r) => ({ ...(await r.api.term.list()), factory: await r.api.canvas.state().catch(() => null) }))
    backend = info.backend
    sessions = info.sessions
    factory = info.factory
  } else if (hasTmux()) {
    // tmux sessions outlive the host; they are still worth reporting.
    backend = 'tmux'
    sessions = await new TmuxBackend({ send() {}, isDestroyed: () => true }, { stateDir: userDataDir }).list()
  } else {
    backend = 'pty'
    sessions = []
  }
  const board = getState().board
  if (!running?.port) factory = readCanvas()
  const lists = factory && factoryLists(factory)
  const title = (key: string) => {
    const parsed = parseCanvasKey(key)
    if (parsed) return `工廠：${factory && findItem(factory, parsed.kind === 'research' ? parsed.id : parsed.taskId)?.title || '（已刪除）'}`
    if (isHabitatKey(key)) return key === HABITAT_MAKER_KEY ? 'Agent 棲地：製作素材' : 'Agent 棲地：主題設計'
    if (isAgentTerminalKey(key)) return 'Agent 的對話'
    return [...board.backlog, ...board.in_progress, ...board.done].find((t) => t.id === key.split(':')[0])?.title ?? '（不在看板上）'
  }
  if (values.json) {
    console.log(
      JSON.stringify(
        {
          host: running ? { pid: running.pid, port: running.port, version: running.version } : null,
          backend,
          sessions: sessions.map((key) => ({ key, title: title(key) })),
          board: { backlog: board.backlog.length, in_progress: board.in_progress.length, done: board.done.length },
          factory: lists && { waiting: lists.waiting.length, running: lists.running.length, done: lists.done.length },
        },
        null,
        2
      )
    )
    return 0
  }
  console.log(running ? `Host：執行中（pid ${running.pid}，port ${running.port}，v${running.version}）` : 'Host：未執行')
  console.log(`Sessions（${backend}）：${sessions.length === 0 ? '無' : ''}`)
  for (const key of sessions) console.log(`  ● ${key}  ${title(key)}`)
  if (lists) console.log(`工廠：等你決定 ${lists.waiting.length} · 進行中 ${lists.running.length} · 已完成 ${lists.done.length}`)
  console.log(`看板：待辦 ${board.backlog.length} · 進行中 ${board.in_progress.length} · 已完成 ${board.done.length}`)
  return 0
}

async function cmdStop(values: Values, ids: string[], userDataDir: string): Promise<number> {
  if (!values.all && ids.length === 0) {
    console.error('用法：vibeflow stop <taskId>... 或 vibeflow stop --all')
    return 1
  }
  setPlatform(createNodePlatform({ userDataDir }))
  const running = liveHost(userDataDir)
  if (running?.port) {
    return withHost(running, async (r) => {
      const keys = values.all ? (await r.api.term.list()).sessions : ids
      for (const key of keys) r.api.term.kill(key)
      // `kill` is fire-and-forget; one answered call flushes them.
      await r.api.term.list()
      console.log(keys.length ? `已停止：${keys.join(', ')}` : '沒有執行中的 session')
      return 0
    })
  }
  if (!hasTmux()) {
    console.log('Host 未執行，也沒有 tmux session：沒有要停止的 agent。')
    return 0
  }
  const tmux = new TmuxBackend({ send() {}, isDestroyed: () => true }, { stateDir: userDataDir })
  const keys = values.all ? await tmux.list() : ids
  for (const key of keys) await tmux.kill(key)
  console.log(keys.length ? `已停止：${keys.join(', ')}` : '沒有執行中的 session')
  return 0
}

async function cmdShutdown(userDataDir: string): Promise<number> {
  const running = liveHost(userDataDir)
  if (!running?.port) {
    console.log('Host 未執行。')
    return 0
  }
  await withHost(running, (r) => r.invoke('host:shutdown'))
  console.log(`已停止 host（pid ${running.pid}）。`)
  return 0
}

async function cmdOpen(values: Values, target: string | undefined, layout: Layout, userDataDir: string): Promise<number> {
  if (!target) {
    console.error('用法：vibeflow open <path>')
    return 1
  }
  const dir = path.resolve(target)
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    console.error(`不是資料夾：${dir}`)
    return 1
  }
  const running = liveHost(userDataDir)
  if (running?.port) {
    await withHost(running, (r) => r.invoke('projects:record', dir))
  } else {
    setPlatform(createNodePlatform({ userDataDir }))
    recordRecentProject(getStore(), dir)
  }
  console.log(`已加入最近使用的專案：${dir}`)
  return cmdWeb(values, layout, userDataDir)
}

export async function main(argv: string[]): Promise<number> {
  ensurePtySpawnHelper()
  if (argv[0] === 'task') {
    if (argv.includes('--help') || argv.includes('-h') || argv.length === 1) {
      console.log(TASK_USAGE)
      return 0
    }
    return runTaskCommand(argv.slice(1))
  }
  if (argv[0] === 'tag') return runTagCommand(argv.slice(1))
  if (argv[0] === 'dispatch') return runDispatchCommand(argv.slice(1))
  if (argv[0] === 'release') return runReleaseCommand(argv.slice(1))
  if (argv[0] === 'report') return runReportCommand(argv.slice(1))
  if (argv[0] === 'taste') return runTasteCommand(argv.slice(1))
  if (argv[0] === 'canvas') return runCanvasCommand(argv.slice(1))
  if (argv[0] === 'agent') return runAgentCommand(argv.slice(1))
  let parsed
  try {
    parsed = parse(argv)
  } catch (err) {
    console.error((err as Error).message)
    console.error('執行 vibeflow --help 查看用法')
    return 1
  }
  const { values, positionals } = parsed
  const layout = detectLayout()
  if (values.version) {
    console.log(layout.version)
    return 0
  }
  if (values.help) {
    console.log(USAGE)
    return 0
  }
  const userDataDir = resolveStorePath(values['store-path'], values.profile)
  const [command = 'web', ...rest] = positionals
  try {
    switch (command) {
      case 'web':
      case 'start':
        return await cmdWeb(values, layout, userDataDir)
      case 'tui':
        return await cmdTui(values, layout, userDataDir)
      case 'status':
        return await cmdStatus(values, userDataDir)
      case 'stop':
        return await cmdStop(values, rest, userDataDir)
      case 'shutdown':
        return await cmdShutdown(userDataDir)
      case 'update':
        if (rest.length) throw new Error('vibeflow update 不接受其他參數')
        {
          const code = runUpdate(layout)
          if (code === 0) {
            await offerTmux(userDataDir, 'tmux 已安裝。執行中的 host 要重新啟動才會改用 tmux：先結束執行中的卡片，再執行 vibeflow shutdown 和 vibeflow。')
          }
          return code
        }
      case 'open':
        return await cmdOpen(values, rest[0], layout, userDataDir)
      case 'autostart':
        return runAutostart({ cliEntry: layout.cliEntry, userDataDir }, rest[0])
      case 'doctor': {
        const skip = values.skip?.split(',').map((x) => x.trim()).filter(Boolean)
        const checks = await runDoctor({ userDataDir, webDir: layout.webDir, skip })
        console.log(formatChecks(checks))
        return checks.some((c) => c.level === 'fail') ? 1 : 0
      }
      default:
        console.error(`未知的指令：${command}\n\n${USAGE}`)
        return 1
    }
  } catch (err) {
    console.error(`vibeflow: ${(err as Error).message}`)
    return 1
  }
}
