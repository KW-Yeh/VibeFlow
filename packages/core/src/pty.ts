import * as nodePty from 'node-pty'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { randomUUID } from 'crypto'
import type { EventSink } from './events'
import type { SessionBackend, SessionScreen, SessionStartOptions, StartResult } from './session-backend'
import { buildEnv } from './env'
import { findGitBash, GIT_BASH_MISSING_MESSAGE } from './git-bash'
import { killPty, killStartingPty } from './pty-kill'

// Procs we tore down on purpose (session kill / phase switch). node-pty's
// kill() sends SIGHUP, so the shell exits 129 — an expected teardown, not a
// crash. The renderer reads this flag to avoid a false「異常結束」warning.
const intentionalKills = new WeakSet<nodePty.IPty>()

/** What `screen` hands to someone who only looks. */
const MAX_SCREEN = 64 * 1024
const MAX_SCROLLBACK = 512 * 1024  // 512 KB per session

/** How long Git Bash may take to come up on a busy machine; a session killed sooner may still be starting. */
const STARTING_MS = 10_000

// When VibeFlow itself is launched from an agent session (e.g. `npm start` run
// inside Claude Code), the app process inherits that session's markers and
// buildEnv() copies them wholesale. A terminal tab is the user's own top-level
// shell, not a child of that agent, so a CLI started in it would otherwise
// mis-detect itself as a nested session and disable transcript saving.
// Listed explicitly rather than matched by prefix so deliberate user config
// (ANTHROPIC_API_KEY, CLAUDE_CONFIG_DIR, …) still passes through.
const INHERITED_AGENT_SESSION_VARS = [
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_HOST_SESSION_ID',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
]

/** Shared augmented env (sane PATH) plus the terminal-specific TERM. */
export function buildPtyEnv(): Record<string, string> {
  const env: Record<string, string> = { ...buildEnv(), TERM: 'xterm-256color' }
  for (const key of INHERITED_AGENT_SESSION_VARS) delete env[key]
  return env
}

export function defaultShell(): string {
  if (process.platform === 'win32') {
    // Launch commands are written in POSIX sh syntax; Git Bash is required to run them.
    return findGitBash() ?? 'powershell.exe'
  }
  return process.env.SHELL || '/bin/zsh'
}

/**
 * Login-shell arguments for `shell`: run `command` when given, else stay
 * interactive. Launch commands are POSIX sh, so on Windows only Git Bash can
 * run them; the PowerShell fallback reports what is missing and exits 1 so the
 * renderer shows the failure and hands back an interactive shell.
 */
export function shellArgs(shell: string, command?: string): string[] {
  const isPosixShell =
    process.platform !== 'win32' || shell.toLowerCase().endsWith('bash.exe')
  if (isPosixShell) return command ? ['-lic', command] : ['-l']
  if (command) {
    const message = GIT_BASH_MISSING_MESSAGE.replace(/'/g, "''")
    return ['-NoProfile', '-NonInteractive', '-Command', `Write-Host '${message}' -ForegroundColor Yellow; exit 1`]
  }
  return ['-NoProfile']
}

/**
 * Git for Windows' `bin\bash.exe` launcher cuts its command line at about
 * 8191 characters, so a long launch command (a master's or a skin card's
 * system prompt) reached bash with an unclosed quote. Past this many
 * characters the command goes to bash through a private file instead: bash
 * reads it, deletes it and evals it.
 */
export const LONG_COMMAND_CHARS = 6000

/** The command bash runs, and the file it reads it from when it was too long (already deleted once bash ran). */
export function spillCommand(command: string, dir = os.tmpdir(), limit = LONG_COMMAND_CHARS): { command: string; file?: string } {
  if (command.length <= limit) return { command }
  const file = path.join(dir, `vibeflow-launch-${randomUUID()}.sh`)
  fs.writeFileSync(file, command, { mode: 0o600 })
  const posix = file.replace(/\\/g, '/').replace(/'/g, `'\\''`)
  return { command: `__vf_f='${posix}'; __vf_c=$(cat "$__vf_f"); rm -f "$__vf_f"; unset __vf_f; eval "$__vf_c"`, file }
}

export function spillLongCommand(command: string, dir = os.tmpdir(), limit = LONG_COMMAND_CHARS): string {
  return spillCommand(command, dir, limit).command
}

interface PtySession {
  proc: nodePty.IPty
  cwd: string
  /** Until when the session's shell may still be starting (Git Bash on Windows, see killStartingPty). */
  startingUntil: number
  onExit?: () => void
  /** A spilled launch command; bash deletes it, unless the session ends before bash starts. */
  spill?: string
}

const removeSpill = (file: string | undefined) => {
  if (file) fs.rmSync(file, { force: true })
}

/**
 * Sessions owned by this process: node-pty children of core. They end when
 * core ends. This is the only backend on Windows, where there is no tmux.
 */
export class PtyBackend implements SessionBackend {
  readonly kind = 'pty' as const
  private readonly sessions = new Map<string, PtySession>()
  /**
   * Scrollback ring buffer. It survives `kill` so a remounting terminal can
   * replay what happened before it unmounted, and is cleared when a new
   * *command* starts (a phase switch means a fresh terminal).
   */
  private readonly scrollbacks = new Map<string, string>()

  /** Everything ever appended, so a viewer can tell what is new. */
  private readonly written = new Map<string, number>()

  private readonly sink: EventSink

  constructor(sink: EventSink) {
    this.sink = sink
  }

  private appendScrollback(key: string, data: string): void {
    const cur = (this.scrollbacks.get(key) ?? '') + data
    this.written.set(key, (this.written.get(key) ?? 0) + data.length)
    // ponytail: slice from the end to keep the most-recent output
    this.scrollbacks.set(key, cur.length > MAX_SCROLLBACK ? cur.slice(-MAX_SCROLLBACK) : cur)
  }

  async start(key: string, options: SessionStartOptions): Promise<StartResult> {
    const { cwd, command, onExit, fresh = false } = options
    const running = this.sessions.get(key)
    if (running && !command && !fresh && running.cwd === cwd) {
      running.onExit = onExit
      if (options.cols && options.rows) this.resize(key, options.cols, options.rows)
      return { pid: running.proc.pid, scrollback: this.scrollback(key), attached: true }
    }

    // Capture scrollback before the old PTY is killed. A new command means a new
    // phase (planning → execution), and an explicitly fresh interactive shell
    // is a new terminal session. Both start with an empty buffer; ordinary
    // remounts preserve output that arrived while the renderer was unmounted.
    const clearScrollback = Boolean(command) || fresh
    const scrollback = clearScrollback ? null : (this.scrollbacks.get(key) ?? null)
    if (clearScrollback) this.scrollbacks.delete(key)

    // A replacement without a size of its own keeps the old one: nothing tells the
    // frontend's terminal to resize just because the program behind it changed.
    const cols = options.cols ?? running?.proc.cols ?? 80
    const rows = options.rows ?? running?.proc.rows ?? 24
    void this.killNow(key)

    const shell = defaultShell()
    const spilled = command && process.platform === 'win32' ? spillCommand(command) : null
    const launch = spilled ? spilled.command : command
    const proc = nodePty.spawn(shell, shellArgs(shell, launch), {
      name: 'xterm-256color',
      cwd,
      env: buildPtyEnv(),
      cols,
      rows,
    })
    const startingUntil = process.platform === 'win32' && shell.toLowerCase().endsWith('bash.exe') ? Date.now() + STARTING_MS : 0
    const session: PtySession = { proc, cwd, startingUntil, onExit, ...(spilled?.file ? { spill: spilled.file } : {}) }
    this.sessions.set(key, session)

    proc.onData((data) => {
      if (intentionalKills.has(proc)) return
      this.appendScrollback(key, data)
      if (!this.sink.isDestroyed()) this.sink.send('pty:data', { sessionKey: key, data })
    })
    proc.onExit(({ exitCode }) => {
      removeSpill(session.spill)
      const intentional = intentionalKills.has(proc)
      if (!this.sink.isDestroyed())
        this.sink.send('pty:exit', { sessionKey: key, exitCode, intentional })
      // Guard against a stale exit: a kill-and-restart replaces the map entry
      // before the old process's exit event fires, and that old event must not
      // deregister (or fire callbacks for) the new session.
      if (this.sessions.get(key) === session) {
        this.sessions.delete(key)
        session.onExit?.()
      }
    })

    return { pid: proc.pid, scrollback }
  }

  write(key: string, data: string): void {
    this.sessions.get(key)?.proc.write(data)
  }

  resize(key: string, cols: number, rows: number): void {
    try {
      this.sessions.get(key)?.proc.resize(Math.max(cols, 1), Math.max(rows, 1))
    } catch {
      // resize can throw if the pty already exited — safe to ignore
    }
  }

  /**
   * Forgets the session at once; the promise settles when its console was closed. `wait: false`
   * closes it before returning, for a host that is about to exit.
   */
  private async killNow(key: string, wait = true): Promise<void> {
    const session = this.sessions.get(key)
    if (!session) return
    const { proc } = session
    intentionalKills.add(proc)
    this.sessions.delete(key)
    const starting = wait && Date.now() < session.startingUntil
    const ended = (async () => (starting ? killStartingPty(proc) : killPty(proc)))().catch(() => {
      // already dead
    })
    removeSpill(session.spill)
    await ended
  }

  async kill(key: string): Promise<void> {
    await this.killNow(key)
  }

  async isAlive(key: string): Promise<boolean> {
    return this.sessions.has(key)
  }

  async list(): Promise<string[]> {
    return Array.from(this.sessions.keys())
  }

  async screen(key: string): Promise<SessionScreen | null> {
    const session = this.sessions.get(key)
    if (!session) return null
    const all = this.scrollbacks.get(key) ?? ''
    // From a line start: cutting inside an escape sequence would print its rest.
    const cut = all.length > MAX_SCREEN ? all.indexOf('\n', all.length - MAX_SCREEN) + 1 : 0
    return { cols: session.proc.cols, rows: session.proc.rows, data: all.slice(cut), total: this.written.get(key) ?? 0 }
  }

  scrollback(key: string): string | null {
    return this.scrollbacks.get(key) ?? null
  }

  discardScrollback(key: string): void {
    this.scrollbacks.delete(key)
  }

  async isScrolledBack(): Promise<boolean> {
    return false
  }

  async scrollToBottom(): Promise<void> {}

  async scrollState(): Promise<null> {
    return null
  }

  async scrollTo(): Promise<void> {}

  shutdown(): void {
    for (const key of Array.from(this.sessions.keys())) void this.killNow(key, false)
  }
}
