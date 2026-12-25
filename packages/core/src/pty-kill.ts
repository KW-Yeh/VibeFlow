import { fork } from 'child_process'
import path from 'path'
import type * as nodePty from 'node-pty'
import { nodePtyRoot } from './pty-helper'

interface WindowsPtyAgent {
  _getConsoleProcessList?: () => Promise<number[]>
  exitCode?: number
}

/**
 * Ends a pty. Closing a ConPTY ends every process attached to its console, once the
 * shell is up (see killStartingPty for before that).
 *
 * node-pty 1.1.0's ConPTY kill() also asks a forked agent for the console's
 * processes, after the pty is closed; the agent fails (`AttachConsole failed`)
 * and five seconds later node-pty calls process.kill() on the shell's old pid,
 * which Windows may by then have given to an unrelated process
 * (node_modules/node-pty/lib/windowsPtyAgent.js, kill and _getConsoleProcessList).
 * That late lookup is turned off here.
 */
export function killPty(proc: nodePty.IPty, platform: NodeJS.Platform = process.platform): void {
  if (platform === 'win32') {
    // Private node-pty field: the only way to stop its delayed kill of a recycled pid (see above).
    const agent = (proc as unknown as { _agent?: WindowsPtyAgent })._agent
    if (agent && typeof agent._getConsoleProcessList === 'function') agent._getConsoleProcessList = () => Promise.resolve([])
  }
  proc.kill()
}

/** How long a shell may take to attach to its console before the pty is closed anyway. */
const ATTACH_MS = 5000

/** How long the processes of a closed console get to end by themselves. */
const CLOSE_MS = 1000

/**
 * The processes attached to the console of `shellPid`. A process can only look into one
 * console, so node-pty ships a script to ask from; it fails while the shell itself is
 * not attached yet.
 */
export function consoleProcesses(shellPid: number): Promise<number[]> {
  return new Promise((resolve) => {
    const root = nodePtyRoot()
    if (!root) return resolve([])
    const child = fork(path.join(root, 'lib', 'conpty_console_list_agent.js'), [String(shellPid)], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...process.env, NODE_OPTIONS: '' },
      execArgv: [],
      timeout: ATTACH_MS,
    })
    child.on('message', (message: { consoleProcessList?: number[] }) => {
      // The one asking is attached too while it asks.
      resolve((message.consoleProcessList ?? []).filter((pid) => pid !== child.pid))
    })
    child.on('error', () => resolve([]))
    child.on('exit', () => resolve([]))
  })
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** What killStartingPty asks of the system; replaced in tests. */
export interface ConsoleProcesses {
  attached(shellPid: number): Promise<number[]>
  isAlive(pid: number): boolean
  end(pid: number): void
}

const systemProcesses: ConsoleProcesses = {
  attached: consoleProcesses,
  isAlive,
  end: (pid) => {
    try {
      process.kill(pid)
    } catch {
      // ended by itself in the meantime
    }
  },
}

/**
 * Ends a pty whose shell may still be starting. On Windows a process that has not
 * finished attaching to the console misses its closing and lives on: Git Bash's
 * launcher, or the bash it starts, then holds the session's folder for good, while
 * node-pty reports the session as ended. So the console closes only once both are
 * attached, and one that was too young to act on the closing is ended after it.
 *
 * Do not end the processes before the console closes: node-pty forgets a pty whose
 * shell has exited, so its console never closes and whatever else runs in it lives on.
 */
export async function killStartingPty(
  proc: nodePty.IPty,
  platform: NodeJS.Platform = process.platform,
  processes: ConsoleProcesses = systemProcesses,
): Promise<void> {
  if (platform !== 'win32') return killPty(proc, platform)
  const agent = (proc as unknown as { _agent?: WindowsPtyAgent })._agent
  let pids: number[] = []
  for (const deadline = Date.now() + ATTACH_MS; agent?.exitCode === undefined && Date.now() < deadline; await pause(50)) {
    pids = await processes.attached(proc.pid)
    if (pids.length >= 2) break
  }
  killPty(proc, platform)
  // A pid is dropped the moment its process is seen gone, so one Windows gives to
  // another program afterwards is never ended.
  for (const deadline = Date.now() + CLOSE_MS; ; await pause(50)) {
    pids = pids.filter(processes.isAlive)
    if (!pids.length) return
    if (Date.now() >= deadline) return pids.forEach(processes.end)
  }
}
