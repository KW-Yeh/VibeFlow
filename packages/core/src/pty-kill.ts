import { spawnSync } from 'child_process'
import type * as nodePty from 'node-pty'

interface WindowsPtyAgent {
  _getConsoleProcessList?: () => Promise<number[]>
}

type Run = (command: string, args: string[], options: { stdio: 'ignore'; windowsHide: boolean }) => unknown

/**
 * Ends a pty and everything its shell started.
 *
 * On Windows, node-pty 1.1.0's ConPTY kill() asks a forked agent for the console's
 * processes after it has already closed the pty; the shell is gone by then, the
 * agent fails (`AttachConsole failed`) and five seconds later node-pty calls
 * process.kill() on the shell's old pid, which Windows may have handed to an
 * unrelated process (node_modules/node-pty/lib/windowsPtyAgent.js, kill and
 * _getConsoleProcessList). The tree is ended here while that pid is still the
 * shell's, and the late lookup is turned off.
 */
export function killPty(proc: nodePty.IPty, platform: NodeJS.Platform = process.platform, run: Run = spawnSync): void {
  if (platform === 'win32') {
    if (proc.pid > 0) run('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true })
    // Private node-pty field: the only way to stop its delayed kill of a recycled pid (see above).
    const agent = (proc as unknown as { _agent?: WindowsPtyAgent })._agent
    if (agent && typeof agent._getConsoleProcessList === 'function') agent._getConsoleProcessList = () => Promise.resolve([])
  }
  proc.kill()
}
