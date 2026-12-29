/* A CLI spoken to in JSON lines, for as long as one turn takes. */
import { spawn } from 'node:child_process'

/** One argument for a `.cmd` shim, which cmd.exe reads twice. */
export function cmdArg(arg: string): string {
  const quoted = `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`
  const caret = (s: string) => s.replace(/([()\][%!^"`<>&|;, *?])/g, '^$1')
  return caret(caret(quoted))
}

export interface Lines {
  pid: number | undefined
  send(message: unknown): void
  /** No more is coming: a CLI that is done ends. */
  end(): void
}

export function openLines(bin: string, args: readonly string[], options: {
  cwd: string
  env: Record<string, string>
  onMessage(message: Record<string, unknown>): void
  /** Once, when it is gone or never started. */
  onExit(reason: string): void
}): Lines {
  const windows = process.platform === 'win32'
  const proc = windows
    ? spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/s', '/c', `"${[bin, ...args.map(cmdArg)].join(' ')}"`], { cwd: options.cwd, env: options.env, windowsHide: true, windowsVerbatimArguments: true })
    // Its own group: Ctrl+C on the host is the host's to handle.
    : spawn(bin, [...args], { cwd: options.cwd, env: options.env, detached: true })
  let buffered = ''
  let stderr = ''
  let over = false
  const exit = (reason: string) => {
    if (over) return
    over = true
    options.onExit(reason)
  }
  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data', (chunk: string) => {
    buffered += chunk
    let at: number
    while ((at = buffered.indexOf('\n')) >= 0) {
      const line = buffered.slice(0, at).trim()
      buffered = buffered.slice(at + 1)
      let message: unknown
      try {
        message = JSON.parse(line)
      } catch {
        continue
      }
      if (message && typeof message === 'object' && !over) options.onMessage(message as Record<string, unknown>)
    }
  })
  proc.stderr.setEncoding('utf8')
  proc.stderr.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-2000)
  })
  proc.stdin.on('error', () => {})
  proc.on('error', (err: NodeJS.ErrnoException) => exit(err.code === 'ENOENT' ? `找不到 ${bin} 指令` : err.message))
  // Not 'close': a command it left running holds the pipes open.
  proc.on('exit', (code, signal) => setImmediate(() => exit(`${bin} ${signal ? `被 ${signal} 結束` : `以代碼 ${code} 結束`}${stderr.trim() ? `：${stderr.trim()}` : ''}`)))
  return {
    pid: proc.pid,
    send(message) {
      if (!over) proc.stdin.write(`${JSON.stringify(message)}\n`)
    },
    end: () => proc.stdin.end(),
  }
}
