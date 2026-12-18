import type * as nodePty from 'node-pty'

interface WindowsPtyAgent {
  _getConsoleProcessList?: () => Promise<number[]>
}

/**
 * Ends a pty. Closing a ConPTY already ends every process attached to its console.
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
