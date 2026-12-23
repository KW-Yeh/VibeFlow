/*
 * The check before a night shift: the plan's own commands on a throwaway
 * worktree of the base, so nothing the task owns exists yet.
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runGit } from './git'

const OUTPUT_TAIL = 4000
const PREFIX = 'vf-preflight-'
const STOPPED = '檢查已取消'
export const PREFLIGHT_COMMAND_MS = 15 * 60_000

export type PreflightResult = { ok: true } | { ok: false; command?: string; output: string }

export async function runPreflight(input: { projectPath: string; base: string; commands: readonly string[]; timeoutMs?: number; signal?: AbortSignal }): Promise<PreflightResult> {
  if (!input.commands.length) return { ok: true }
  await sweep(input.projectPath)
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), `${PREFIX}${process.pid}-`))
  const dir = path.join(parent, path.basename(input.projectPath))
  try {
    await runGit(input.projectPath, ['worktree', 'add', '--detach', dir, input.base])
    const unknown = unlistedCommands(dir, input.commands)
    if (unknown.length) return { ok: false, command: unknown[0], output: '這個指令不在專案的文件或設定檔裡，所以沒有執行。' }
    for (const command of input.commands) {
      if (input.signal?.aborted) return { ok: false, command, output: STOPPED }
      const failed = await run(command, dir, input.timeoutMs ?? PREFLIGHT_COMMAND_MS, input.signal)
      if (failed !== null) return { ok: false, command, output: failed }
    }
    return { ok: true }
  } catch (err) {
    return { ok: false, output: `建立檢查用的 worktree 失敗：${(err as Error).message.slice(0, 1000)}` }
  } finally {
    await runGit(input.projectPath, ['worktree', 'remove', '--force', dir]).catch(() => {})
    await fs.promises.rm(parent, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {})
    await runGit(input.projectPath, ['worktree', 'prune']).catch(() => {})
  }
}

function commandEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, CI: '1', NODE_OPTIONS: '' }
  for (const name of Object.keys(env)) if (name.toUpperCase().startsWith('VIBEFLOW_')) delete env[name]
  return env
}

const LISTING_FILES = ['AGENTS.md', 'CLAUDE.md', 'README.md', 'CONTRIBUTING.md', 'DEVELOPMENT.md', 'Makefile', 'justfile', 'Taskfile.yml', 'composer.json', 'pyproject.toml', 'tox.ini']
const INSTALLS = /^(npm (ci|install)|yarn( install)?( --frozen-lockfile| --immutable)?|pnpm (install|i)( --frozen-lockfile)?|bun install( --frozen-lockfile)?)$/
const SCRIPT = /^(?:npm (?:run )?|yarn (?:run )?|pnpm (?:run )?|bun run )([\w:.-]+)$/

const flat = (text: string) => text.trim().replace(/\s+/g, ' ')

/** Commands the project does not spell out itself: an agent wrote these, and they run with nobody watching. */
export function unlistedCommands(dir: string, commands: readonly string[]): string[] {
  const read = (file: string) => {
    try {
      return fs.readFileSync(path.join(dir, file), 'utf8')
    } catch {
      return ''
    }
  }
  let scripts: Record<string, unknown> | null = null
  try {
    const pkg = JSON.parse(read('package.json')) as { scripts?: Record<string, unknown> }
    scripts = pkg.scripts ?? {}
  } catch {
    // No package.json, or a broken one: it lists nothing.
  }
  let workflows: string[] = []
  try {
    workflows = fs.readdirSync(path.join(dir, '.github', 'workflows')).filter((f) => /\.ya?ml$/.test(f)).map((f) => path.join('.github', 'workflows', f))
  } catch {
    // No workflows.
  }
  const listed = new Set<string>()
  for (const text of [...LISTING_FILES, ...workflows].map(read)) {
    for (const [, span] of text.matchAll(/`([^`\n]+)`/g)) listed.add(flat(span))
    for (const line of text.split('\n')) listed.add(flat(line.replace(/^\s*(?:- )?(?:run:\s*)?(?:\$ )?/, '')))
  }
  const make = new Set([...read('Makefile').matchAll(/^([\w.-]+)\s*:(?!=)/gm)].map((m) => `make ${m[1]}`))
  return commands.filter((command) => {
    const c = flat(command)
    if (listed.has(c) || make.has(c)) return false
    if (!scripts) return true
    if (INSTALLS.test(c)) return false
    const name = SCRIPT.exec(c)?.[1]
    return !(name && Object.hasOwn(scripts, name))
  })
}

/** A host that was killed mid-check leaves its worktree registered; its folder name says whose it was. */
async function sweep(projectPath: string): Promise<void> {
  const list = await runGit(projectPath, ['worktree', 'list', '--porcelain']).catch(() => '')
  for (const line of list.split('\n')) {
    const dir = line.startsWith('worktree ') ? line.slice('worktree '.length) : ''
    const parent = path.dirname(dir)
    const pid = Number(new RegExp(`^${PREFIX}(\\d+)-`).exec(path.basename(parent))?.[1])
    if (!pid || alive(pid)) continue
    await runGit(projectPath, ['worktree', 'remove', '--force', dir]).catch(() => {})
    await fs.promises.rm(parent, { recursive: true, force: true }).catch(() => {})
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/** The end of the output when the command failed, null when it passed. */
function run(command: string, cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<string | null> {
  return new Promise((resolve) => {
    const posix = process.platform !== 'win32'
    const child = spawn(command, { cwd, shell: true, detached: posix, windowsHide: true, env: commandEnv(), stdio: ['ignore', 'pipe', 'pipe'] })
    let tail = ''
    let why = ''
    const keep = (chunk: Buffer) => {
      tail = (tail + chunk.toString('utf8')).slice(-OUTPUT_TAIL)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    const stop = (reason: string) => {
      why = reason
      if (!child.pid) return
      try {
        if (posix) process.kill(-child.pid, 'SIGKILL')
        else spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true })
      } catch {
        // It ended by itself in the meantime.
      }
    }
    const timer = setTimeout(() => stop(`超過 ${Math.round(timeoutMs / 60_000)} 分鐘沒有結束`), timeoutMs)
    const abort = () => stop(STOPPED)
    signal?.addEventListener('abort', abort, { once: true })
    const done = (result: string | null) => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', abort)
      resolve(result)
    }
    child.on('error', (err) => done(err.message))
    child.on('close', (code) => done(code === 0 && !why ? null : `${tail.trim()}${why ? `\n${why}` : `\n（結束代碼 ${code ?? '無'}）`}`.trim()))
  })
}
