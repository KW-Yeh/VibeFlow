import fs from 'fs'
import path from 'path'
import { randomBytes } from 'crypto'
import { EventBus } from '../../core/src/events'
import { acquireLock, liveHost, releaseLock, updateLock, type LockInfo } from '../../core/src/lock'
import { createNodePlatform, setPlatform } from '../../core/src/platform'
import { syncBuiltinsAtStartup } from '../../core/src/library-builtins'
import { claudeTitleTranslator } from '../../core/src/branch-name'
import { createCore, type Core, type CoreHandlers } from '../../core/src/service'
import { createSessionBackend } from '../../core/src/sessions'
import { createRemote } from '../../core/src/remote/remote'
import { startWebServer, type WebServer } from '../../core/src/web-server'
import { backgroundFile } from '../../core/src/appearance'
import { assetFile } from '../../core/src/habitat-assets'
import { getSettings, getStorePath } from '../../core/src/store'
import { packageName } from './update-command'
import { createUpdateMonitor, UPDATE_CHECK_INTERVAL_MS } from './update-check'
import { needsSudo, openUpdateTerminal } from './update-terminal'
import { findBrew, openTmuxInstallTerminal, tmuxSetup } from './tmux-setup'
import { hasTmux } from '../../core/src/tmux-backend'
import { createAutostart } from './autostart'
import { createAgentHost } from './agent-host'
import { INSTALL_POLL_INTERVAL_MS, watchInstalledVersion } from './self-update'

/**
 * The browser keys site permissions (desktop notifications) by origin, port
 * included, so the Web UI keeps one address across host restarts.
 */
export const DEFAULT_HOST_PORT = 47820

export interface HostOptions {
  userDataDir: string
  version: string
  /** The renderer's static export; null serves the API only (TUI-only hosts). */
  staticDir: string | null
  /** Repo checkout root when run from source, for the agents' board CLI. */
  sourceRoot: string | null
  /** The bundled CLI, when run from the npm build. */
  cliEntry: string | null
  backend: 'auto' | 'tmux' | 'pty'
  port?: number
  /** Handed over by the host this one replaces after an update. */
  token?: string
  /** Restart into a newer npm install by itself; the caller relaunches on `restartRequested`. */
  autoRestart?: boolean
}

export interface RunningHost {
  core: Core
  server: WebServer
  lock: LockInfo
  /** Resolves with the new version once it is installed and the host may restart into it. */
  restartRequested: Promise<string>
  stop(): Promise<void>
}

export type HostStart = { kind: 'started'; host: RunningHost } | { kind: 'running'; lock: LockInfo }

/** Wait for a host that holds the lock but has not written its port yet. */
async function waitForPort(userDataDir: string, timeoutMs = 10_000): Promise<LockInfo | null> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const lock = liveHost(userDataDir)
    if (!lock) return null
    if (lock.port) return lock
    await new Promise((r) => setTimeout(r, 100))
  }
  return liveHost(userDataDir)
}

/**
 * Become this machine's core host (lock, core, Web server), or report the
 * host that already is. Only the host writes the store while it runs.
 */
export async function startHost(options: HostOptions): Promise<HostStart> {
  setPlatform(
    createNodePlatform({
      userDataDir: options.userDataDir,
      sourceRoot: options.sourceRoot,
      cliEntry: options.cliEntry,
    })
  )
  const lock: LockInfo = {
    pid: process.pid,
    port: 0,
    token: options.token ?? randomBytes(32).toString('base64url'),
    version: options.version,
    startedAt: Date.now(),
  }
  const acquired = acquireLock(options.userDataDir, lock)
  if (!acquired.acquired) {
    const running = acquired.holder.port ? acquired.holder : await waitForPort(options.userDataDir)
    if (running) return { kind: 'running', lock: running }
    // The holder died while starting; take over.
    return startHost(options)
  }

  try {
    // Only the lock holder writes the library, so this runs after acquiring it.
    await syncBuiltinsAtStartup()
    const bus = new EventBus()
    const sessions = createSessionBackend(bus.sink(), {
      prefer: options.backend,
      stateDir: options.userDataDir,
    })
    const core = createCore({ sessions, bus, version: options.version, titleTranslator: claudeTitleTranslator })
    const agents = await createAgentHost({ core, bus, userDataDir: options.userDataDir })
    const { phone } = agents
    const remote = createRemote({
      userDataDir: options.userDataDir,
      bus,
      port: phone ? { ...core.remote, agents: phone, source: async () => ({ ...await core.remote.source(), agents: await phone.view() }) } : core.remote,
      version: options.version,
    })
    let updateTimer: ReturnType<typeof setInterval> | null = null
    let installTimer: ReturnType<typeof setInterval> | null = null
    const packageRoot = options.cliEntry ? path.dirname(path.dirname(options.cliEntry)) : null
    const updates = createUpdateMonitor({
      packageName: options.sourceRoot || !packageRoot ? null : packageName(packageRoot),
      currentVersion: options.version,
      onChange: (update) => bus.emit('update:available', update),
    })
    // An unavailable registry leaves the last successful result intact.
    const checkUpdates = () => void updates.refresh().catch(() => {})
    const currentTmuxSetup = () => tmuxSetup({
      platform: process.platform,
      backend: sessions.kind,
      tmux: sessions.kind === 'pty' && hasTmux(),
      brew: findBrew(),
    })
    const autostart = createAutostart({ cliEntry: options.sourceRoot ? null : options.cliEntry ?? null, userDataDir: options.userDataDir })
    let stopping: Promise<void> | null = null
    const handlers: CoreHandlers = {
      ...core.handlers,
      ...remote.handlers,
      ...agents.handlers,
      // `vibeflow shutdown`. Replies first, then stops.
      'host:shutdown': () => {
        setTimeout(() => void stop(), 50)
      },
      'host:info': () => ({
        pid: process.pid,
        version: options.version,
        backend: sessions.kind,
        startedAt: lock.startedAt,
      }),
      'host:updateStatus': () => updates.status(),
      'host:checkUpdate': () => updates.refresh(),
      'host:openUpdateTerminal': () => {
        if (!updates.status() || !options.cliEntry || !packageRoot) throw new Error('目前沒有可從全域 npm 安裝更新的版本。')
        return openUpdateTerminal({ sudo: process.platform !== 'win32' && needsSudo(packageRoot), node: process.execPath, cliEntry: options.cliEntry })
      },
      'host:autostart': () => autostart.status(),
      'host:setAutostart': (on) => autostart.set(on === true),
      'host:tmuxSetup': () => currentTmuxSetup(),
      'host:openTmuxInstallTerminal': () => {
        const brew = findBrew()
        if (!brew || !currentTmuxSetup().canInstall) throw new Error('目前不需要安裝 tmux，或這台電腦無法自動安裝。')
        return openTmuxInstallTerminal(brew)
      },
    }
    const server = await startWebServer({
      handlers,
      bus,
      token: lock.token,
      staticDir: options.staticDir,
      port: options.port ?? DEFAULT_HOST_PORT,
      fallbackToFreePort: options.port === undefined,
      onHook: agents.hook,
      backgroundFile: () => backgroundFile(path.dirname(getStorePath()), getSettings()),
      assetFile,
    })
    lock.port = server.port
    updateLock(options.userDataDir, lock)
    const stopWatch = core.watchStore()
    core.warmModelCatalog()
    agents.start()
    void remote.start().catch((err) => console.error('[remote] could not start:', (err as Error).message))
    let requestRestart: (version: string) => void = () => {}
    const restartRequested = new Promise<string>((resolve) => { requestRestart = resolve })
    if (updates.supported && options.cliEntry && packageRoot) {
      checkUpdates()
      updateTimer = setInterval(checkUpdates, UPDATE_CHECK_INTERVAL_MS)
      const installs = watchInstalledVersion({
        packageRoot,
        cliEntry: options.cliEntry,
        currentVersion: options.version,
        onInstalled: (version) => {
          if (!options.autoRestart) {
            updates.markInstalled(version, '終端機介面（TUI）host 不會自動重新啟動')
            return
          }
          // pty sessions end with this process; tmux sessions outlive it.
          void (sessions.kind === 'pty' ? sessions.list() : Promise.resolve([])).then((running) => {
            if (running.length > 0) {
              updates.markInstalled(version, `有 ${running.length} 個執行中的終端機 session，重新啟動會中斷它們；全部結束後會自動重新啟動`)
            } else {
              requestRestart(version)
            }
          }).catch(() => {})
        },
      })
      installTimer = setInterval(() => void installs.tick(), INSTALL_POLL_INTERVAL_MS)
    }

    const stop = () =>
      (stopping ??= (async () => {
        updates.stop()
        if (updateTimer) clearInterval(updateTimer)
        if (installTimer) clearInterval(installTimer)
        stopWatch()
        remote.stop()
        // Before core: what an agent's own commands reach must outlive them.
        await agents.stop().catch((err: Error) => console.error('[agent-server]', err.message))
        core.shutdown()
        await server.close()
        releaseLock(options.userDataDir)
      })())

    return { kind: 'started', host: { core, server, lock, restartRequested, stop } }
  } catch (err) {
    releaseLock(options.userDataDir)
    throw err
  }
}

/** `http://127.0.0.1:<port>/home/?token=…` for a lock, the address a browser opens first. */
export function loginUrl(lock: LockInfo, pathname = '/home/'): string {
  return `http://127.0.0.1:${lock.port}${pathname}?token=${encodeURIComponent(lock.token)}`
}

/** A static export is usable when it has the board page. */
export function isWebDir(dir: string): boolean {
  return fs.existsSync(path.join(dir, 'home', 'index.html'))
}
