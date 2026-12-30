/*
 * npm dependencies of a new worktree, installed from its own lockfile: the
 * main checkout's `node_modules` answers to whatever was last installed there.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { commandEnv, runCommand } from './command-run'
import { execEnv } from './env'

export const INSTALL_TIMEOUT_MS = 10 * 60_000
const INSTALL_COMMAND = 'npm ci --prefer-offline --include=dev --no-audit --no-fund'
const REASON_MAX = 300
// npm prints its usage after the reason, which would push the reason out of a short tail.
const OUTPUT_KEPT = 64_000

/** Absent on a card or task = nothing to install, or installed. */
export interface WorktreeDependencies {
  status: 'pending' | 'failed'
  reason?: string
}

/** One `npm ci`: the folder it runs in, and the `node_modules` it answers for. Relative to the worktree, with `/`. */
export interface NpmInstall {
  dir: string
  modules: string[]
}

export type InstallResult = { status: 'installed' } | { status: 'failed'; reason: string } | { status: 'cancelled' }

async function readJson(file: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

/** The lockfile of a folder npm looks after, null for any other. */
async function npmLock(dir: string): Promise<Record<string, unknown> | null> {
  const [pkg, lock] = await Promise.all([readJson(path.join(dir, 'package.json')), readJson(path.join(dir, 'package-lock.json'))])
  if (!pkg || !lock) return null
  return typeof pkg.packageManager === 'string' && !pkg.packageManager.startsWith('npm@') ? null : lock
}

/** Which of the main checkout's `node_modules` the worktree's own lockfiles account for; the rest are not npm's to install. */
export async function planInstalls(worktreePath: string, entries: readonly string[]): Promise<NpmInstall[]> {
  const installs = new Map<string, NpmInstall>()
  for (const entry of entries) {
    if (path.posix.basename(entry) !== 'node_modules') continue
    const owner = path.posix.dirname(entry)
    for (let dir = owner; ; dir = path.posix.dirname(dir)) {
      const lock = await npmLock(path.join(worktreePath, dir))
      const covered = lock && (dir === owner || Object.hasOwn((lock.packages as object | undefined) ?? {}, path.posix.relative(dir, owner)))
      if (covered) {
        const install = installs.get(dir) ?? { dir, modules: [] }
        install.modules.push(entry)
        installs.set(dir, install)
        break
      }
      if (dir === '.') break
    }
  }
  return [...installs.values()]
}

/** What `npm start` leaves in the host's environment describes VibeFlow, not the project being installed. */
function installEnv(): NodeJS.ProcessEnv {
  const env = commandEnv(execEnv())
  for (const name of Object.keys(env)) if (/^npm_(lifecycle_|package_|command$|config_local_prefix$)/.test(name)) delete env[name]
  return env
}

function reasonOf(output: string): string {
  const lines = output.trim().split('\n')
  const errors: string[] = []
  for (const line of lines) {
    const text = /^npm (?:error|ERR!)\s+(.*)$/.exec(line)?.[1]?.trim()
    // From here on it is npm's own manual page, or where it put its log.
    if (text === 'Clean install a project' || text?.startsWith('A complete log of this run')) break
    if (text) errors.push(text)
  }
  const last = lines.at(-1) ?? ''
  const text = [...errors, last].join('；')
  return text.length > REASON_MAX ? `${text.slice(0, REASON_MAX)}…` : text
}

const running = new Map<string, { abort: AbortController; done: Promise<InstallResult> }>()

/** Install into a worktree. A failure leaves no `node_modules` behind, so what is missing shows as missing. */
export function installDependencies(worktreePath: string, plan: () => Promise<readonly NpmInstall[]>, timeoutMs = INSTALL_TIMEOUT_MS): Promise<InstallResult> {
  const current = running.get(worktreePath)
  if (current) return current.done
  const abort = new AbortController()
  const done = install(worktreePath, plan, timeoutMs, abort.signal).finally(() => running.delete(worktreePath))
  running.set(worktreePath, { abort, done })
  return done
}

async function install(worktreePath: string, plan: () => Promise<readonly NpmInstall[]>, timeoutMs: number, signal: AbortSignal): Promise<InstallResult> {
  const deadline = Date.now() + timeoutMs
  for (const { dir, modules } of await plan()) {
    if (signal.aborted) return { status: 'cancelled' }
    const output = await runCommand(INSTALL_COMMAND, path.join(worktreePath, dir), { timeoutMs: Math.max(1, deadline - Date.now()), signal, env: installEnv(), keep: OUTPUT_KEPT })
    if (signal.aborted) return { status: 'cancelled' }
    if (output === null) continue
    await Promise.all([path.posix.join(dir, 'node_modules'), ...modules].map((entry) =>
      fs.rm(path.join(worktreePath, entry), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {})))
    return { status: 'failed', reason: reasonOf(output) }
  }
  return { status: 'installed' }
}

/** End an install and wait until its process is gone: a folder it still writes to cannot be removed. */
export async function cancelInstall(worktreePath: string): Promise<void> {
  const current = running.get(worktreePath)
  if (!current) return
  current.abort.abort()
  await current.done.catch(() => {})
}

export function cancelAllInstalls(): void {
  for (const { abort } of running.values()) abort.abort()
}
