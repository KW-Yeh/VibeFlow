import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import type { Autostart } from '../../core/src/client'

/*
 * VibeFlow at login: a LaunchAgent on macOS, a Run key on Windows. Both only
 * say what to start; nothing is started or stopped here. The CLI's own file
 * has to stay where it is, so a source checkout and npx cannot have it.
 */

const LABEL = 'com.vibeflow.host'
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
const RUN_NAME = 'VibeFlow'

export interface AutostartOptions {
  /** The bundled CLI file; null when run from source. */
  cliEntry: string | null
  userDataDir: string
  platform?: NodeJS.Platform
  home?: string
  node?: string
  path?: string
  /** `reg.exe` with these arguments: whether it worked. */
  reg?(args: string[]): boolean
}

const xml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** launchd gives almost no PATH; the CLIs are found on the one VibeFlow has now. */
export function launchAgent(command: string[], searchPath: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${command.map((part) => `    <string>${xml(part)}</string>`).join('\n')}
  </array>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${xml(searchPath)}</string></dict>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`
}

/** In a minimised window, which can be closed to stop it: node has no other way to run without one. */
export const runValue = (command: string[]): string => `cmd.exe /d /c start "VibeFlow" /min ${command.map((part) => (part.startsWith('--') ? part : `"${part}"`)).join(' ')}`

export function createAutostart(options: AutostartOptions) {
  const { cliEntry, userDataDir, platform = process.platform, home = os.homedir(), node = process.execPath } = options
  const reg = options.reg ?? ((args: string[]) => spawnSync('reg.exe', args, { stdio: 'ignore', windowsHide: true }).status === 0)
  const plist = path.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`)
  const supported = (platform === 'darwin' || platform === 'win32') && cliEntry !== null && !cliEntry.split(/[\\/]/).includes('_npx')
  const status = (): Autostart => ({
    supported,
    enabled: supported && (platform === 'darwin' ? fs.existsSync(plist) : reg(['query', RUN_KEY, '/v', RUN_NAME])),
  })
  return {
    status,
    set(on: boolean): Autostart {
      if (!supported) throw new Error('只有在 macOS 或 Windows 用 npm 全域安裝的 VibeFlow 可以開機自動啟動。')
      const command = [node, cliEntry!, '--no-open', '--store-path', userDataDir]
      if (platform === 'darwin') {
        if (on) {
          fs.mkdirSync(path.dirname(plist), { recursive: true })
          fs.writeFileSync(plist, launchAgent(command, options.path ?? process.env.PATH ?? ''))
        } else fs.rmSync(plist, { force: true })
      } else if (on ? !reg(['add', RUN_KEY, '/v', RUN_NAME, '/t', 'REG_SZ', '/d', runValue(command), '/f']) : status().enabled && !reg(['delete', RUN_KEY, '/v', RUN_NAME, '/f'])) {
        throw new Error('沒有辦法修改 Windows 的開機啟動設定。')
      }
      return status()
    },
  }
}

export function runAutostart(options: AutostartOptions, action: string | undefined): number {
  const autostart = createAutostart(options)
  try {
    if (action !== undefined && !['on', 'off', 'status'].includes(action)) {
      console.error('用法：vibeflow autostart on | off | status')
      return 1
    }
    const now = action === 'on' || action === 'off' ? autostart.set(action === 'on') : autostart.status()
    console.log(now.enabled ? '登入電腦時會啟動 VibeFlow。' : now.supported ? '登入電腦時不會啟動 VibeFlow。' : '這種安裝方式或作業系統不支援開機自動啟動。')
    return 0
  } catch (err) {
    console.error((err as Error).message)
    return 1
  }
}
