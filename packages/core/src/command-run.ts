/* One shell command run to its end with nobody watching: bounded in time, cancellable, its output kept only for a failure. */
import { spawn } from 'node:child_process'

const OUTPUT_TAIL = 4000

export function commandEnv(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base, CI: '1', NODE_OPTIONS: '' }
  for (const name of Object.keys(env)) if (name.toUpperCase().startsWith('VIBEFLOW_')) delete env[name]
  return env
}

export interface RunOptions {
  timeoutMs: number
  signal?: AbortSignal
  env?: NodeJS.ProcessEnv
  /** What the failure says when `signal` ended it. */
  stopped?: string
  /** How many characters of output to keep. */
  keep?: number
}

/** The end of the output when the command failed, null when it passed. Resolves once the process is gone. */
export function runCommand(command: string, cwd: string, { timeoutMs, signal, env = commandEnv(), stopped = '已取消', keep: kept = OUTPUT_TAIL }: RunOptions): Promise<string | null> {
  return new Promise((resolve) => {
    const posix = process.platform !== 'win32'
    const child = spawn(command, { cwd, shell: true, detached: posix, windowsHide: true, env, stdio: ['ignore', 'pipe', 'pipe'] })
    let tail = ''
    let why = ''
    const keep = (chunk: Buffer) => {
      tail = (tail + chunk.toString('utf8')).slice(-kept)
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
    const abort = () => stop(stopped)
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
