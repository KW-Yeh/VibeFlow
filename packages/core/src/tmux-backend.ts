import { execFile, execFileSync } from 'child_process'
import fs from 'fs'
import path from 'path'
import * as nodePty from 'node-pty'
import type { EventSink } from './events'
import { buildPtyEnv, defaultShell } from './pty'
import {
  safeSessionName,
  type ScrollState,
  type SessionBackend,
  type SessionStartOptions,
  type StartResult,
  type SessionScreen,
} from './session-backend'

/** Dedicated server socket, so the user's own tmux sessions and config are never touched. */
export const TMUX_SOCKET = 'vibeflow'

/**
 * VibeFlow's own tmux config (`-f`), so user `~/.tmux.conf` settings cannot
 * change how sessions behave. The status bar is off because the UI already
 * shows which card a terminal belongs to.
 */
export const TMUX_CONF = [
  'set -g default-terminal "xterm-256color"',
  'set -g status off',
  'set -g mouse on',
  'set -g history-limit 50000',
  'set -g escape-time 0',
  'set -g window-size latest',
  'set -g remain-on-exit off',
  '',
].join('\n')

/**
 * The machine's clipboard writer for tmux's `copy-command`. A mouse selection
 * must land on the system clipboard from the host itself: the browser refuses a
 * clipboard write that arrives over the WebSocket after the mouse is released.
 * The host only serves loopback, so its clipboard is the viewer's.
 */
export function systemCopyCommand(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = buildPtyEnv(),
  onPath: (bin: string) => boolean = (bin) => commandOnPath(bin, env.PATH ?? '')
): string | null {
  // pbcopy decodes stdin by locale, and the tmux server's environment may have none.
  if (platform === 'darwin') return 'LC_CTYPE=UTF-8 pbcopy'
  if (platform !== 'linux') return null
  if (env.WAYLAND_DISPLAY && onPath('wl-copy')) return 'wl-copy'
  if (env.DISPLAY && onPath('xclip')) return 'xclip -selection clipboard'
  return null
}

function commandOnPath(bin: string, pathList: string): boolean {
  return pathList.split(path.delimiter).some((dir) => {
    if (!dir) return false
    try {
      fs.accessSync(path.join(dir, bin), fs.constants.X_OK)
      return true
    } catch {
      return false
    }
  })
}

export type TmuxRun = (args: string[]) => Promise<{ code: number; stdout: string }>

/** Quote for POSIX sh. */
function q(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

function defaultRun(env: NodeJS.ProcessEnv): TmuxRun {
  return (args) =>
    new Promise((resolve) => {
      execFile('tmux', args, { env }, (err, stdout) => {
        const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0
        resolve({ code, stdout: String(stdout ?? '') })
      })
    })
}

/** True when a usable tmux is on PATH. Windows is never treated as having one. */
export function hasTmux(): boolean {
  if (process.platform === 'win32') return false
  try {
    execFileSync('tmux', ['-V'], { stdio: 'ignore', env: buildPtyEnv() })
    return true
  } catch {
    return false
  }
}

export interface TmuxBackendOptions {
  /** Directory for the config file, output logs and exit-status files. */
  stateDir: string
  /** Injected in tests; defaults to running the tmux binary. */
  run?: TmuxRun
  /** Injected in tests; defaults to node-pty running `tmux attach`. */
  attach?: (args: string[], cols: number, rows: number) => nodePty.IPty
  /** Injected in tests; defaults to `systemCopyCommand()`. */
  copyCommand?: string | null
}

interface Client {
  proc: nodePty.IPty
  onExit?: () => void
}

/**
 * Sessions live in a tmux server on the `vibeflow` socket and outlive core,
 * the UI and the TUI. Core watches one through a node-pty `tmux attach`
 * client, so the Web terminal behaves as it does with PtyBackend. Several
 * attached clients (another tab, the TUI) are kept in sync by tmux itself.
 *
 * Each session's output is appended to `<stateDir>/logs/<name>.log` by
 * `pipe-pane`. The exit status is written next to it by the wrapper around the
 * command, because tmux discards it when the pane closes.
 */
export class TmuxBackend implements SessionBackend {
  readonly kind = 'tmux' as const
  private readonly clients = new Map<string, Client>()
  /** Attach clients we closed on purpose, whose exit must not report the session as ended. */
  private readonly detached = new WeakSet<nodePty.IPty>()
  /** Sessions we killed, so their exit reads as intentional. */
  private readonly killed = new Set<string>()
  private readonly run: TmuxRun
  private readonly confPath: string
  private readonly logDir: string
  private readonly copyCommand: string | null

  private readonly sink: EventSink
  private readonly options: TmuxBackendOptions

  constructor(sink: EventSink, options: TmuxBackendOptions) {
    this.sink = sink
    this.options = options
    this.run = options.run ?? defaultRun(buildPtyEnv())
    this.confPath = path.join(options.stateDir, 'tmux.conf')
    this.logDir = path.join(options.stateDir, 'logs')
    this.copyCommand = options.copyCommand !== undefined ? options.copyCommand : systemCopyCommand()
  }

  /** `tmux -L vibeflow -f <conf> …` */
  private tmux(...args: string[]): Promise<{ code: number; stdout: string }> {
    return this.run(['-L', TMUX_SOCKET, '-f', this.confPath, ...args])
  }

  sessionName(key: string): string {
    return `vf-${safeSessionName(key)}`
  }

  logPath(key: string): string {
    return path.join(this.logDir, `${this.sessionName(key)}.log`)
  }

  private statusPath(key: string): string {
    return path.join(this.logDir, `${this.sessionName(key)}.status`)
  }

  private commandPath(key: string): string {
    return path.join(this.logDir, `${this.sessionName(key)}.cmd`)
  }

  private ensureFiles(): void {
    fs.mkdirSync(this.logDir, { recursive: true })
    fs.writeFileSync(this.confPath, TMUX_CONF)
  }

  /**
   * The pane's command: the login shell running `command` (or staying
   * interactive), then the exit status saved where `readExitCode` finds it.
   */
  paneCommand(key: string, command?: string): string {
    const shell = defaultShell()
    let inner = `${q(shell)} -l`
    if (command) {
      // tmux refuses a command over its message size ("command too long", ~16 KB), and a card's
      // prompt and system prompt ride inline in its launch command, so the shell sources it from a file.
      const file = this.commandPath(key)
      fs.writeFileSync(file, command.endsWith('\n') ? command : `${command}\n`, { mode: 0o600 })
      inner = `${q(shell)} -lic ${q(`. ${q(file)}`)}`
    }
    const status = q(this.statusPath(key))
    return `${inner}; code=$?; printf %s "$code" > ${status}; exit "$code"`
  }

  async isAlive(key: string): Promise<boolean> {
    const { code } = await this.tmux('has-session', '-t', `=${this.sessionName(key)}`)
    return code === 0
  }

  async list(): Promise<string[]> {
    const { code, stdout } = await this.tmux('list-sessions', '-F', '#{session_name}')
    if (code !== 0) return []
    return stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((name) => name.startsWith('vf-'))
      .map((name) => name.slice(3))
  }

  async start(key: string, options: SessionStartOptions): Promise<StartResult> {
    const { cwd, command, onExit, fresh = false } = options
    // A replacement without a size of its own keeps the old one: nothing tells the
    // frontend's terminal to resize just because the program behind it changed.
    const previous = this.clients.get(key)?.proc
    const cols = options.cols ?? previous?.cols ?? 80
    const rows = options.rows ?? previous?.rows ?? 24
    this.ensureFiles()
    const name = this.sessionName(key)
    const alive = await this.isAlive(key)
    const reattach = alive && !command && !fresh

    // Drop our old client first: replacing a session, like PtyBackend's
    // kill-and-restart, reports no exit for the one being replaced.
    this.detach(key)
    if (!reattach) {
      if (alive) await this.tmux('kill-session', '-t', `=${name}`)
      fs.rmSync(this.statusPath(key), { force: true })
      const created = await this.tmux(
        'new-session', '-d', '-s', name, '-x', String(cols), '-y', String(rows),
        '-c', cwd, this.paneCommand(key, command)
      )
      if (created.code !== 0) throw new Error(`tmux new-session failed for ${name}`)
      await this.tmux('pipe-pane', '-o', '-t', `=${name}`, `cat >> ${q(this.logPath(key))}`)
    }
    // Server-wide options, set on every start because the server may predate this host.
    // Hyperlinks a program sets (OSC 8) are dropped unless the client's terminal is said to take them; tmux before 3.4 ignores this.
    await this.tmux('set-option', '-s', 'terminal-features[99]', 'xterm-256color:hyperlinks')
    if (this.copyCommand) await this.tmux('set-option', '-s', 'copy-command', this.copyCommand)

    const proc = this.options.attach
      ? this.options.attach(this.attachArgs(key), cols, rows)
      : nodePty.spawn('tmux', this.attachArgs(key), {
          name: 'xterm-256color',
          cwd,
          env: { ...buildPtyEnv(), TMUX: '' },
          cols,
          rows,
        })
    this.clients.set(key, { proc, onExit })
    proc.onData((data) => {
      // A client we closed still prints tmux's goodbye (`[lost tty]` on SIGHUP); it belongs to no screen.
      if (this.detached.has(proc)) return
      if (!this.sink.isDestroyed()) this.sink.send('pty:data', { sessionKey: key, data })
    })
    proc.onExit(() => {
      void this.onClientExit(key, proc)
    })
    return { pid: proc.pid, scrollback: null, attached: reattach }
  }

  async screen(key: string): Promise<SessionScreen | null> {
    const target = `=${this.sessionName(key)}:`
    const [size, pane] = await Promise.all([
      this.tmux('display-message', '-p', '-t', target, '#{pane_width} #{pane_height} #{cursor_x} #{cursor_y}'),
      this.tmux('capture-pane', '-p', '-e', '-t', target),
    ])
    const [cols, rows, x, y] = size.stdout.trim().split(' ').map(Number)
    if (size.code !== 0 || pane.code !== 0 || !cols || !rows) return null
    return { cols, rows, data: `${pane.stdout.replace(/\n$/, '').replace(/\n/g, '\r\n')}\x1b[${(y || 0) + 1};${(x || 0) + 1}H` }
  }

  scrollback(): string | null {
    return null
  }

  /** The attached client sits on the alternate screen, so history is tmux copy-mode. */
  async isScrolledBack(key: string): Promise<boolean> {
    const { code, stdout } = await this.tmux(
      'display-message', '-p', '-t', `=${this.sessionName(key)}:`, '#{pane_in_mode}'
    )
    return code === 0 && stdout.trim() === '1'
  }

  async scrollToBottom(key: string): Promise<void> {
    // Fails harmlessly ("not in a mode") when already live; never reaches the pane's program.
    await this.tmux('send-keys', '-t', `=${this.sessionName(key)}:`, '-X', 'cancel')
  }

  async scrollState(key: string): Promise<ScrollState | null> {
    const { code, stdout } = await this.tmux(
      'display-message', '-p', '-t', `=${this.sessionName(key)}:`,
      '#{pane_in_mode} #{scroll_position} #{history_size} #{pane_height}'
    )
    if (code !== 0) return null
    const [mode, position, history, rows] = stdout.trim().split(' ')
    const h = Number(history)
    const r = Number(rows)
    if (!Number.isFinite(h) || !Number.isFinite(r)) return null
    // scroll_position is empty outside copy-mode.
    return { inMode: mode === '1', history: h, position: Number(position) || 0, rows: r }
  }

  async scrollTo(key: string, position: number): Promise<void> {
    if (position <= 0) return this.scrollToBottom(key)
    const target = `=${this.sessionName(key)}:`
    await this.tmux('copy-mode', '-t', target)
    // goto-line counts lines up from the live screen and clamps to the history.
    await this.tmux('send-keys', '-t', target, '-X', 'goto-line', String(Math.floor(position)))
  }

  attachArgs(key: string): string[] {
    return ['-L', TMUX_SOCKET, '-f', this.confPath, 'attach-session', '-t', `=${this.sessionName(key)}`]
  }

  /** The attach client ended: either we closed it, or the session itself is gone. */
  private async onClientExit(key: string, proc: nodePty.IPty): Promise<void> {
    if (this.detached.has(proc)) return
    const client = this.clients.get(key)
    if (client?.proc !== proc) return
    // A client can also drop without the session ending (tmux detach key);
    // then the task is still running and nothing is reported.
    if (await this.isAlive(key)) {
      this.clients.delete(key)
      return
    }
    this.clients.delete(key)
    const intentional = this.killed.delete(key)
    const exitCode = this.readExitCode(key) ?? (intentional ? 129 : 0)
    if (!this.sink.isDestroyed()) {
      this.sink.send('pty:exit', { sessionKey: key, exitCode, intentional })
    }
    client.onExit?.()
  }

  readExitCode(key: string): number | null {
    try {
      const code = Number(fs.readFileSync(this.statusPath(key), 'utf8').trim())
      return Number.isFinite(code) ? code : null
    } catch {
      return null
    }
  }

  /** Close this process's attach client; the tmux session keeps running. */
  private detach(key: string): void {
    const client = this.clients.get(key)
    if (!client) return
    this.detached.add(client.proc)
    this.clients.delete(key)
    try {
      client.proc.kill()
    } catch {
      // already gone
    }
  }

  write(key: string, data: string): void {
    this.clients.get(key)?.proc.write(data)
  }

  isAttached(key: string): boolean {
    return this.clients.has(key)
  }

  async hasForeignClients(key: string): Promise<boolean> {
    const { code, stdout } = await this.tmux('list-clients', '-t', `=${this.sessionName(key)}`, '-F', '#{client_pid}')
    if (code !== 0) return false
    const own = this.clients.get(key)?.proc.pid
    return stdout.split('\n').some((line) => line.trim() && Number(line) !== own)
  }

  resize(key: string, cols: number, rows: number): void {
    try {
      this.clients.get(key)?.proc.resize(Math.max(cols, 1), Math.max(rows, 1))
    } catch {
      // the client already exited
    }
  }

  async kill(key: string): Promise<void> {
    const client = this.clients.get(key)
    this.killed.add(key)
    await this.tmux('kill-session', '-t', `=${this.sessionName(key)}`)
    if (!client) {
      this.killed.delete(key)
      return
    }
    // The attach client exits on its own once the session is gone and
    // reports it (intentional). Detached clients report nothing.
  }

  shutdown(): void {
    for (const key of Array.from(this.clients.keys())) this.detach(key)
  }
}
