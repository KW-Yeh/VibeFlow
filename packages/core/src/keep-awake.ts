import { spawn, type ChildProcess } from 'node:child_process'

export interface KeepAwake {
  set(on: boolean): void
}

/** `-w` ends caffeinate with this process even when VibeFlow is killed. macOS only. */
export function createKeepAwake(opts: { platform?: NodeJS.Platform; pid?: number; start?: (command: string, args: string[]) => Pick<ChildProcess, 'kill' | 'on'> } = {}): KeepAwake {
  const platform = opts.platform ?? process.platform
  const start = opts.start ?? ((command, args) => spawn(command, args, { stdio: 'ignore' }))
  let child: Pick<ChildProcess, 'kill' | 'on'> | null = null
  return {
    set(on) {
      if (platform !== 'darwin' || on === Boolean(child)) return
      if (!on) {
        child?.kill()
        child = null
        return
      }
      const made = start('caffeinate', ['-i', '-w', String(opts.pid ?? process.pid)])
      child = made
      const gone = () => {
        if (child === made) child = null
      }
      made.on('error', gone)
      made.on('exit', gone)
    },
  }
}
