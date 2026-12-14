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

export type TmuxPromptAnswer = 'yes' | 'no' | 'never'

/** Enter alone means yes, as `[Y/n/d=不再提示]` shows. Anything unrecognised skips this time. */
export function parseTmuxPromptAnswer(input: string): TmuxPromptAnswer {
  const answer = input.trim().toLowerCase()
  if (answer === '' || answer === 'y' || answer === 'yes') return 'yes'
  if (answer === 'd' || answer === '不再提示' || answer === 'never') return 'never'
  return 'no'
}

export interface TmuxPromptDeps {
  platform: NodeJS.Platform
  /** stdin and stdout are both terminals. */
  interactive: boolean
  hasTmux: () => boolean
  findBrew: () => string | null
  dismissed: () => boolean
  dismiss: () => void
  ask: (question: string) => Promise<string>
  log: (message: string) => void
  /** Runs `<brew> install tmux` in this terminal; returns its exit status. */
  installWithBrew: (brew: string) => number
}

export type TmuxPromptResult = 'skipped' | 'installed' | 'failed' | 'declined' | 'dismissed' | 'hint'

export async function promptTmuxInstall(deps: TmuxPromptDeps): Promise<TmuxPromptResult> {
  if (deps.platform === 'win32' || !deps.interactive || deps.dismissed() || deps.hasTmux()) return 'skipped'
  deps.log('沒有偵測到 tmux。沒有 tmux 時，關掉 vibeflow 會讓執行中的 agent 一起結束，新版裝好後 host 也可能無法自動重新啟動。')
  const answer = parseTmuxPromptAnswer(await deps.ask('要安裝 tmux 嗎？[Y/n/d=不再提示] '))
  if (answer === 'never') {
    deps.dismiss()
    deps.log('之後不會再詢問。要安裝時，執行 vibeflow doctor 可以看到安裝指令。')
    return 'dismissed'
  }
  if (answer === 'no') return 'declined'
  const brew = deps.platform === 'darwin' ? deps.findBrew() : null
  if (!brew) {
    deps.log(deps.platform === 'darwin'
      ? '找不到 Homebrew。請先安裝 Homebrew（https://brew.sh），再執行 brew install tmux。'
      : '請執行 sudo apt install tmux，或用你的套件管理工具安裝 tmux。')
    return 'hint'
  }
  if (deps.installWithBrew(brew) !== 0) {
    deps.log('tmux 安裝失敗。可以稍後自行執行 brew install tmux。')
    return 'failed'
  }
  return 'installed'
}
