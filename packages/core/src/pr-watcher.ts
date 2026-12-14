import { execFile, spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'

export type PrWatchEventKind = 'comments' | 'checks' | 'base' | 'merged' | 'closed' | 'timeout' | 'error'

export interface PrWatchEvent {
  event: PrWatchEventKind
  pr?: number
  reason?: string
  message?: string
  count?: number
}

export interface PrWatchTarget {
  cwd: string
  pr: number
  stateFile: string
}

export interface PrWatcher {
  start(key: string, target: PrWatchTarget, onEvent: (event: PrWatchEvent) => void): void
  stop(key: string): void
  stopAll(): void
  isWatching(key: string): boolean
}

export interface PrScripts {
  /** pr-watch.mjs; null when this install ships no builtin skills. */
  watch(): string | null
  /** address-review's review.mjs. */
  review(): string | null
}

export function builtinPrScripts(builtinDir: () => string | null): PrScripts {
  const inDir = (...parts: string[]) => {
    const dir = builtinDir()
    return dir ? path.join(dir, ...parts) : null
  }
  return {
    watch: () => inDir('pr-watch', 'scripts', 'pr-watch.mjs'),
    review: () => inDir('address-review', 'scripts', 'review.mjs'),
  }
}

function lastJsonLine(stdout: string): PrWatchEvent | null {
  const lines = stdout.trim().split('\n').reverse()
  for (const line of lines) {
    try {
      const value = JSON.parse(line) as PrWatchEvent
      if (value && typeof value.event === 'string') return value
    } catch {
      // progress output; keep looking
    }
  }
  return null
}

/**
 * Runs pr-watch.mjs in the background for each watched card: the script
 * waits on its own and exits with one event; a timeout runs it again. While
 * it waits no agent session exists, so nothing is spent.
 */
export function createPrWatcher(scripts: Pick<PrScripts, 'watch'>, opts: { interval?: number; node?: string } = {}): PrWatcher {
  const children = new Map<string, ChildProcess>()

  function run(key: string, target: PrWatchTarget, onEvent: (event: PrWatchEvent) => void): void {
    const script = scripts.watch()
    if (!script) {
      onEvent({ event: 'error', message: '這個安裝沒有內建的 pr-watch 腳本' })
      return
    }
    const args = [script, '--pr', String(target.pr), '--state', target.stateFile, '--interval', String(opts.interval ?? 60)]
    const child = spawn(opts.node ?? process.execPath, args, { cwd: target.cwd, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_OPTIONS: '' } })
    children.set(key, child)
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stderr?.on('data', (chunk: Buffer) => { stderr = (stderr + chunk.toString()).slice(-2000) })
    child.on('error', (err) => {
      if (children.get(key) !== child) return
      children.delete(key)
      onEvent({ event: 'error', message: err.message })
    })
    child.on('close', (code) => {
      if (children.get(key) !== child) return
      children.delete(key)
      const event = lastJsonLine(stdout) ?? { event: 'error' as const, message: stderr.trim() || `pr-watch 結束（exit ${code}）` }
      if (event.event === 'timeout') {
        run(key, target, onEvent)
        return
      }
      onEvent(event)
    })
  }

  return {
    start(key, target, onEvent) {
      this.stop(key)
      run(key, target, onEvent)
    },
    stop(key) {
      const child = children.get(key)
      children.delete(key)
      child?.kill()
    },
    stopAll() {
      for (const key of [...children.keys()]) this.stop(key)
    },
    isWatching: (key) => children.has(key),
  }
}

export interface ReviewReply {
  /** An inline review comment's id; absent posts a PR conversation comment. */
  id?: number
  body: string
}

function runNode(script: string, args: string[], cwd: string, input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [script, ...args], { cwd, maxBuffer: 4 * 1024 * 1024, timeout: 120_000, env: { ...process.env, NODE_OPTIONS: '' } }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim().slice(0, 1000)))
      else resolve(String(stdout))
    })
    if (input !== undefined) child.stdin?.end(input)
  })
}

/** The PR's unanswered review items, as address-review prints them. */
export function fetchPendingReviews(scripts: Pick<PrScripts, 'review'>, cwd: string, pr: number): Promise<string> {
  const script = scripts.review()
  if (!script) return Promise.reject(new Error('這個安裝沒有內建的 address-review 腳本'))
  return runNode(script, ['fetch', String(pr)], cwd)
}

/** Post replies through address-review, each marked as handled so the watcher does not report it again. */
export async function postReviewReplies(scripts: Pick<PrScripts, 'review'>, cwd: string, pr: number, rows: ReviewReply[]): Promise<void> {
  if (!rows.length) return
  const script = scripts.review()
  if (!script) throw new Error('這個安裝沒有內建的 address-review 腳本')
  await runNode(script, ['reply', String(pr)], cwd, JSON.stringify(rows))
}
