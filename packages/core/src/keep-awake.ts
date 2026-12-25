import { spawn, type ChildProcess } from 'node:child_process'

type Helper = Pick<ChildProcess, 'kill' | 'on'>

export interface KeepAwake {
  /** `hold` for the caller that has only one reason. */
  set(on: boolean): void
  /** Each name is a reason of its own: automatic sleep is allowed again once the last one lets go. */
  hold(name: string, on: boolean): void
}

/** A helper that keeps ending by itself is not started again on every call. */
const RETRY_MS = 60_000

/**
 * What keeps this computer from sleeping when idle (the display may still turn
 * off). Both watch `pid`, so they end with VibeFlow even when it is killed.
 */
function helperCommand(platform: NodeJS.Platform, pid: number): [command: string, args: string[]] | null {
  if (platform === 'darwin') return ['caffeinate', ['-i', '-w', String(pid)]]
  if (platform !== 'win32') return null
  // The request belongs to the thread that made it and ends with it, so the
  // same script has to stay and wait. 2147483649 = ES_CONTINUOUS | ES_SYSTEM_REQUIRED.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$owner = [Diagnostics.Process]::GetProcessById(${pid})`,
    `$power = Add-Type -PassThru -Namespace VibeFlow -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'`,
    'if ($power::SetThreadExecutionState([uint32]2147483649) -eq 0) { exit 1 }',
    '$owner.WaitForExit()',
  ].join('; ')
  return ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]]
}

/** Windows and macOS; elsewhere it does nothing. */
export function createKeepAwake(opts: {
  platform?: NodeJS.Platform
  pid?: number
  start?: (command: string, args: string[]) => Helper
  now?: () => number
} = {}): KeepAwake {
  const helper = helperCommand(opts.platform ?? process.platform, opts.pid ?? process.pid)
  // Without NUL, PowerShell writes its module cache into the working directory when the profile has no AppData.
  const env = { ...process.env, PSModuleAnalysisCachePath: 'NUL' }
  const start = opts.start ?? ((command, args) => spawn(command, args, { stdio: 'ignore', windowsHide: true, env }))
  const now = opts.now ?? Date.now
  const holds = new Set<string>()
  let child: Helper | null = null
  let failedAt: number | null = null

  const begin = () => {
    if (!helper || child || (failedAt !== null && now() - failedAt < RETRY_MS)) return
    try {
      const made = start(...helper)
      child = made
      const gone = () => {
        if (child !== made) return
        child = null
        failedAt = now()
      }
      made.on('error', gone)
      made.on('exit', gone)
    } catch {
      // Windows throws here when a policy blocks the program.
      failedAt = now()
    }
  }

  const hold = (name: string, on: boolean) => {
    if (on) {
      holds.add(name)
      begin()
      return
    }
    holds.delete(name)
    if (holds.size) return
    const ended = child
    child = null
    failedAt = null
    ended?.kill()
  }

  return { hold, set: (on) => hold('default', on) }
}
