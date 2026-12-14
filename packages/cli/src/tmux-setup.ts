import fs from 'node:fs'
import path from 'node:path'
import type { TmuxSetup } from '../../core/src/client'
import { launchTerminal, openTerminal, shellQuote, terminalCommands, type TerminalCommand } from './update-terminal'

const BREW_PATHS = ['/opt/homebrew/bin/brew', '/usr/local/bin/brew']

/** Homebrew's own locations first: a terminal's shell may not have them on PATH. */
export function findBrew(
  platform: NodeJS.Platform = process.platform,
  exists: (file: string) => boolean = fs.existsSync,
  pathEnv: string | undefined = process.env.PATH
): string | null {
  if (platform !== 'darwin') return null
  const candidates = [...BREW_PATHS, ...(pathEnv ?? '').split(path.delimiter).filter(Boolean).map((dir) => path.join(dir, 'brew'))]
  return candidates.find((file) => exists(file)) ?? null
}

export function tmuxSetup(options: {
  platform: NodeJS.Platform
  backend: 'pty' | 'tmux'
  tmux: boolean
  brew: string | null
}): TmuxSetup {
  const { platform, backend, tmux, brew } = options
  const onPty = platform !== 'win32' && backend === 'pty'
  return {
    needed: onPty && !tmux,
    restartToUse: onPty && tmux,
    canInstall: onPty && !tmux && brew !== null,
    installHint: platform === 'darwin' ? 'brew install tmux' : platform === 'win32' ? '' : 'sudo apt install tmux',
  }
}

export function tmuxInstallTerminalCommands(platform: NodeJS.Platform, brew: string): TerminalCommand[] {
  return terminalCommands(platform, `${shellQuote(brew)} install tmux`)
}

export function openTmuxInstallTerminal(
  brew: string,
  platform: NodeJS.Platform = process.platform,
  run: (command: TerminalCommand) => Promise<void> = launchTerminal
): Promise<void> {
  return openTerminal(tmuxInstallTerminalCommands(platform, brew), {
    noDesktop: '找不到圖形桌面，無法開啟終端機。請自行執行 brew install tmux。',
    noTerminal: '找不到可用的終端機，請自行執行 brew install tmux。',
  }, platform, run)
}
