import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

export interface TerminalCommand { cmd: string; args: string[]; waitForExit?: boolean }

/** The install the running host came from: what the update terminal must update. */
export interface UpdateTarget {
  /** Run npm as root: the install's directories are not writable by this user. */
  sudo: boolean
  /** The Node binary running the host. */
  node: string
  /** The host's bundled CLI file. */
  cliEntry: string
}

type AccessCheck = (dir: string, mode: number) => void

/**
 * `npm install -g` replaces the package directory and rewrites the bin link, so
 * it needs the package's parent and the prefix's `bin` to be writable.
 */
export function needsSudo(packageRoot: string, access: AccessCheck = fs.accessSync): boolean {
  // Only macOS and Linux add sudo, so the install layout is POSIX: <prefix>/lib/node_modules and <prefix>/bin.
  const p = path.posix
  const dirs = [packageRoot, p.dirname(packageRoot)]
  let dir = packageRoot
  while (p.basename(dir) !== 'node_modules' && p.dirname(dir) !== dir) dir = p.dirname(dir)
  if (p.basename(dir) === 'node_modules') {
    dirs.push(dir)
    dirs.push(p.join(p.dirname(p.dirname(dir)), 'bin'))
  }
  try {
    for (const target of dirs) access(target, fs.constants.W_OK)
    return false
  } catch {
    return true
  }
}

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * Names the host's own node and CLI rather than `vibeflow` on PATH: under sudo
 * PATH is replaced (secure_path), which can miss an nvm install or find another
 * one. npm is found on PATH and starts through `#!/usr/bin/env node`, so the
 * host's node directory goes first.
 */
export function updateShellCommand(target: UpdateTarget): string {
  const run = `${shellQuote(target.node)} ${shellQuote(target.cliEntry)} update`
  if (!target.sudo) return run
  return `sudo env PATH=${shellQuote(path.dirname(target.node))}:"$PATH" ${run}`
}

function appleScriptString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
}

/** Commands that open the platform's terminal on `command`, in the order to try them. */
export function terminalCommands(platform: NodeJS.Platform, command: string): TerminalCommand[] {
  if (platform === 'darwin') {
    return [{ cmd: 'osascript', args: [
      '-e', 'tell application "Terminal" to activate',
      '-e', `tell application "Terminal" to do script ${appleScriptString(command)}`,
    ], waitForExit: true }]
  }
  const keepOpen = `${command}; exec sh`
  return [
    { cmd: 'gnome-terminal', args: ['--', 'sh', '-c', keepOpen] },
    { cmd: 'x-terminal-emulator', args: ['-e', 'sh', '-c', keepOpen] },
    { cmd: 'konsole', args: ['-e', 'sh', '-c', keepOpen] },
    { cmd: 'xfce4-terminal', args: ['-x', 'sh', '-c', keepOpen] },
    { cmd: 'xterm', args: ['-e', 'sh', '-c', keepOpen] },
  ]
}

/** No command text comes from the browser: the update command is built here from the host's own install. */
export function updateTerminalCommands(platform: NodeJS.Platform, target: UpdateTarget): TerminalCommand[] {
  if (platform === 'win32') {
    return [{ cmd: 'powershell.exe', args: ['-NoProfile', '-Command', "Start-Process cmd.exe -ArgumentList '/k vibeflow update'"], waitForExit: true }]
  }
  return terminalCommands(platform, updateShellCommand(target))
}

export function launchTerminal(command: TerminalCommand): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command.cmd, command.args, {
      detached: !command.waitForExit,
      stdio: command.waitForExit ? ['ignore', 'ignore', 'pipe'] : 'ignore',
      windowsHide: false,
    })
    child.once('error', reject)
    if (command.waitForExit) {
      let stderr = ''
      child.stderr?.on('data', (chunk) => { stderr += String(chunk) })
      child.once('close', (code) => code === 0
        ? resolve()
        : reject(new Error(stderr.trim() || `無法開啟終端機（結束碼 ${code ?? 'unknown'}）`)))
    } else {
      child.once('spawn', () => { child.unref(); resolve() })
    }
  })
}

export interface TerminalErrors { noDesktop: string; noTerminal: string }

export async function openTerminal(
  commands: TerminalCommand[],
  errors: TerminalErrors,
  platform: NodeJS.Platform = process.platform,
  run: (command: TerminalCommand) => Promise<void> = launchTerminal
): Promise<void> {
  if (platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) throw new Error(errors.noDesktop)
  for (const command of commands) {
    try {
      await run(command)
      return
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
  }
  throw new Error(errors.noTerminal)
}

export function openUpdateTerminal(
  target: UpdateTarget,
  platform: NodeJS.Platform = process.platform,
  run: (command: TerminalCommand) => Promise<void> = launchTerminal
): Promise<void> {
  return openTerminal(updateTerminalCommands(platform, target), {
    noDesktop: '找不到圖形桌面，無法開啟更新終端機。',
    noTerminal: '找不到可用的終端機，請手動執行更新指令。',
  }, platform, run)
}
