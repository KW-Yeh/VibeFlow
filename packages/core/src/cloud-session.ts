/*
 * Cloud sessions of the agent CLIs, for the factory (docs/features/cloud-tasks):
 * opening one, sending it words, and reading which environment the person
 * picked in Claude's own `/remote-env`. The CLIs' documented commands only:
 * no login is read and no private API is called.
 */
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as nodePty from 'node-pty'
import { quoteWindowsBin } from './agent-print'
import type { CloudEnvironment, CloudSession } from './canvas'
import { execEnv, resolvePtyFile } from './env'
import { stripAnsi } from './jira-auth'

const OPEN_TIMEOUT_MS = 3 * 60_000
const TELL_TIMEOUT_MS = 2 * 60_000
/** Once the link is on screen, how long the CLI gets to end by itself. */
const SETTLE_MS = 3000
/** What one command line can hold: 32,767 characters on Windows, 128 KB for one argument on Linux. */
const MAX_PROMPT_BYTES = process.platform === 'win32' ? 30_000 : 120_000

export interface OpenedSession {
  id: string
  url?: string
}

/** The session a `claude --cloud` run says it made. The prompt is echoed too, so only a link or the resume command counts. */
export function parseClaudeSession(screen: string): OpenedSession | null {
  // A narrow screen breaks a link over two lines.
  const text = stripAnsi(screen).replace(/\r/g, '')
  const link = /claude\.ai\/code\/((?:session|cse)_[A-Za-z0-9]+)/.exec(text)
  const id = link?.[1] ?? /--teleport[ =]((?:session|cse)_[A-Za-z0-9]+)/.exec(text)?.[1]
  return id ? { id, url: `https://claude.ai/code/${id}` } : null
}

/** What a run that made nothing says about it, in the CLI's own words. */
function lastWords(screen: string): string {
  const lines = stripAnsi(screen).split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean)
  const error = lines.filter((l) => /error|unable|failed|not (logged|signed)|login/i.test(l)).at(-1)
  return (error ?? lines.slice(-3).join(' ')).slice(0, 400)
}

export function claudeOpenArgs(environmentId: string, prompt: string): string[] {
  return ['--settings', JSON.stringify({ remote: { defaultEnvironmentId: environmentId } }), '--cloud', prompt]
}

/** Codex takes the prompt from stdin, so nothing of it is on the command line. */
export function codexOpenArgs(environmentId: string): string[] {
  return ['exec', '--cloud', '--env', environmentId, '--json', '-']
}

export function codexTellArgs(sessionId: string): string[] {
  return ['exec', 'resume', '--cloud', '--json', sessionId, '-']
}

/** The spec must arrive whole; the plan is only a suggestion and is left out first. */
export function fitPrompt(prompt: string, max = MAX_PROMPT_BYTES): string {
  const size = (s: string) => Buffer.byteLength(s)
  if (size(prompt) <= max) return prompt
  const plan = prompt.lastIndexOf('\n\n## plan\n')
  const short = plan === -1 ? prompt : `${prompt.slice(0, plan)}\n\n## plan\n（計畫太長，沒有附上。照 spec 自己決定做法。）`
  if (size(short) > max) throw new Error('規格太長，放不進一次啟動指令。先把任務拆小，或改在本機執行')
  return short
}

function openClaude(environmentId: string, cwd: string, prompt: string): Promise<OpenedSession> {
  return new Promise((resolve, reject) => {
    let pty: nodePty.IPty
    try {
      const env = { ...execEnv(), TERM: 'xterm-256color' }
      // Wide, so that the link stays on one line.
      pty = nodePty.spawn(resolvePtyFile('claude', env), claudeOpenArgs(environmentId, prompt), { name: 'xterm-256color', cwd, env, cols: 240, rows: 50 })
    } catch (err) {
      reject(new Error(`Claude Code 沒有啟動：${(err as Error).message}`))
      return
    }
    let screen = ''
    let found: OpenedSession | null = null
    let settle: ReturnType<typeof setTimeout> | undefined
    let done = false
    const end = (err?: Error) => {
      if (done) return
      done = true
      clearTimeout(timer)
      clearTimeout(settle)
      try { pty.kill() } catch { /* Already gone. */ }
      if (found) resolve(found)
      else reject(err)
    }
    const timer = setTimeout(() => end(new Error(
      /trust/i.test(stripAnsi(screen))
        ? `Claude Code 停在信任資料夾的畫面。先在終端機到 ${cwd} 執行一次 claude 並選擇信任，再重試`
        : `等了 ${OPEN_TIMEOUT_MS / 60_000} 分鐘沒有結果，不確定有沒有開成。先到 claude.ai/code 看一下。最後的畫面：${lastWords(screen)}`
    )), OPEN_TIMEOUT_MS)
    pty.onData((chunk) => {
      screen = (screen + chunk).slice(-256_000)
      if (found) return
      found = parseClaudeSession(screen)
      if (found) settle = setTimeout(end, SETTLE_MS)
    })
    pty.onExit(({ exitCode }) => end(new Error(lastWords(screen) || `Claude Code 結束了（exit ${exitCode}）`)))
  })
}

/** Runs one Codex turn in the cloud; resolves once the thread is known, while the turn goes on over there. */
function runCodex(args: string[], cwd: string, prompt: string, ended: () => void): Promise<OpenedSession> {
  return new Promise((resolve, reject) => {
    const opts = { cwd, env: execEnv(), windowsHide: true }
    // The arguments are plain words, so cmd.exe can carry them (see agent-print.ts).
    const child = process.platform === 'win32'
      ? spawn([quoteWindowsBin('codex'), ...args].join(' '), { ...opts, shell: true })
      : spawn('codex', args, opts)
    let rest = ''
    let errors = ''
    let opened = false
    const timer = setTimeout(() => {
      if (opened) return
      child.kill()
      reject(new Error('Codex 沒有回應，不確定有沒有開成。先到 chatgpt.com/codex 看一下'))
    }, OPEN_TIMEOUT_MS)
    // Its events only tell what happened: the turn itself runs in the cloud and does not need this process.
    timer.unref()
    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n')
      rest = lines.pop()!
      for (const line of lines) {
        const event = codexEvent(line)
        if (event?.thread && !opened) {
          opened = true
          clearTimeout(timer)
          resolve({ id: event.thread })
        }
        if (event?.error) errors = event.error
        if (event?.over && opened) ended()
      }
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => { errors = (errors + chunk).slice(-4000) })
    child.on('error', (err) => { clearTimeout(timer); reject(new Error(`Codex 沒有啟動：${err.message}`)) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (opened) return
      reject(new Error(/unexpected argument '--(cloud|env)'/.test(errors) ? '這個版本的 Codex CLI 還不能從指令開雲端任務，先更新（codex update）' : lastWords(errors) || `Codex 結束了（exit ${code}）`))
    })
    child.stdin.on('error', () => {})
    child.stdin.end(prompt)
  })
}

export function codexEvent(line: string): { thread?: string; over?: boolean; error?: string } | null {
  try {
    const e = JSON.parse(line) as { type?: string; thread_id?: unknown; message?: unknown; error?: { message?: unknown } }
    if (e.type === 'thread.started' && typeof e.thread_id === 'string') return { thread: e.thread_id }
    if (e.type === 'turn.completed') return { over: true }
    const said = e.error?.message ?? e.message
    if (e.type === 'turn.failed') return { over: true, ...(typeof said === 'string' ? { error: said } : {}) }
    if (e.type === 'error' && typeof said === 'string') return { error: said }
  } catch {
    // Not an event.
  }
  return null
}

export async function openCloudSession(target: Pick<CloudEnvironment, 'agent' | 'id'>, cwd: string, prompt: string, ended: () => void): Promise<OpenedSession> {
  if (target.agent === 'claude') return openClaude(target.id, cwd, fitPrompt(prompt))
  return runCodex(codexOpenArgs(target.id), cwd, prompt, ended)
}

/** What `claude -p … --cloud <id> --output-format json` answered; the reason when it did not go through. */
export function claudeTold(output: string): string | null {
  const line = output.split('\n').map((l) => l.trim()).filter((l) => l.startsWith('{')).at(-1)
  try {
    const answer = JSON.parse(line ?? '') as { ok?: boolean; error?: unknown }
    return answer.ok ? null : typeof answer.error === 'string' ? answer.error : '雲端 session 沒有收下訊息'
  } catch {
    return lastWords(output) || '雲端 session 沒有回應'
  }
}

export async function tellCloudSession(session: Pick<CloudSession, 'agent' | 'id'>, cwd: string, text: string, ended: () => void): Promise<void> {
  if (session.agent === 'codex') {
    await runCodex(codexTellArgs(session.id), cwd, text, ended)
    return
  }
  const env = execEnv()
  const why = await new Promise<string | null>((resolve) => {
    // A message that starts with - would be read as an option.
    const child = execFile(resolvePtyFile('claude', env), ['-p', /^-/.test(text) ? ` ${text}` : text, '--cloud', session.id, '--output-format', 'json'], { cwd, env, timeout: TELL_TIMEOUT_MS, windowsHide: true }, (err, stdout, stderr) => {
      resolve(err && !stdout.trim() ? lastWords(stderr) || err.message : claudeTold(stdout))
    })
    child.stdin?.end()
  })
  if (why) throw new Error(`訊息沒有送到：${why}`)
}

// ------------------------------------------------ picking an environment
//
// Claude Code lists the account's environments only in its own `/remote-env`,
// which saves the choice as the default in the user's settings. So that is
// opened for the person, the choice is read from the file, and the default they
// had is put back.

export type CloudPickEvent =
  | { type: 'starting' }
  | { type: 'output'; data: string }
  | { type: 'picked'; id: string; name: string }
  | { type: 'error'; error: string }
  | { type: 'cancelled' }

export function claudeSettingsFile(home = os.homedir()): string {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json')
}

type Settings = Record<string, unknown> & { remote?: Record<string, unknown> }

/** Null when the file is there but cannot be read as settings: then it is never written. */
function readSettings(file: string): Settings | null {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Settings) : null
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'ENOENT' ? {} : null
  }
}

export function readClaudeDefault(file = claudeSettingsFile()): string | null {
  const id = readSettings(file)?.remote?.defaultEnvironmentId
  return typeof id === 'string' && id ? id : null
}

/** Put the default environment back to what it was, and touch nothing else in the file. */
export function restoreClaudeDefault(file: string, before: string | null): void {
  const settings = readSettings(file)
  if (!settings || readClaudeDefault(file) === before) return
  const { defaultEnvironmentId: _picked, ...remote } = settings.remote ?? {}
  if (before) settings.remote = { ...remote, defaultEnvironmentId: before }
  else if (Object.keys(remote).length) settings.remote = remote
  else delete settings.remote
  // A linked settings file stays a link.
  const real = fs.realpathSync(file)
  const temp = `${real}.vibeflow-${process.pid}`
  fs.writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, { mode: fs.statSync(real).mode })
  fs.renameSync(temp, real)
}

/** The name Claude shows beside the id, where it does. */
export function pickedName(screen: string, id: string): string {
  for (const line of stripAnsi(screen).split(/[\r\n]+/).reverse()) {
    const at = line.indexOf(id)
    if (at === -1) continue
    const name = line.slice(0, at).replace(/^.*\b(?:to|environment:?|using)\s+/i, '').replace(/^[^\p{L}\p{N}]+|[\s(（·:-]+$/gu, '')
    if (name) return name.slice(0, 60)
  }
  return ''
}

export interface CloudPicker {
  start(): void
  input(data: string): void
  cancel(): void
}

export function createCloudPicker(onEvent: (event: CloudPickEvent) => void, { file = claudeSettingsFile(), bin = 'claude', pollMs = 300, settleMs = 1200 }: { file?: string; bin?: string; pollMs?: number; settleMs?: number } = {}): CloudPicker {
  let stop: ((why: 'cancelled' | 'over') => void) | null = null
  let write: (data: string) => void = () => {}

  function start(): void {
    stop?.('cancelled')
    onEvent({ type: 'starting' })
    if (!readSettings(file)) return onEvent({ type: 'error', error: `讀不懂 ${file}，先修好它的格式` })
    const before = readClaudeDefault(file)
    const stamp = () => { try { return fs.statSync(file).mtimeMs } catch { return 0 } }
    const began = stamp()
    let pty: nodePty.IPty
    try {
      const env = { ...execEnv(), TERM: 'xterm-256color' }
      pty = nodePty.spawn(resolvePtyFile(bin, env), ['/remote-env'], { name: 'xterm-256color', cwd: os.homedir(), env, cols: 100, rows: 24 })
    } catch (err) {
      return onEvent({ type: 'error', error: `Claude Code 沒有啟動：${(err as Error).message}` })
    }
    let screen = ''
    let over = false
    write = (data) => pty.write(data)
    /** Chosen: another default, or the same one saved again and named on screen. */
    const picked = () => {
      const id = readClaudeDefault(file)
      return id && (id !== before || (stamp() !== began && stripAnsi(screen).includes(id))) ? id : null
    }
    const end = (why: 'cancelled' | 'over') => {
      if (over) return
      over = true
      clearInterval(poll)
      clearTimeout(settle)
      stop = null
      write = () => {}
      const id = picked()
      try { pty.kill() } catch { /* Already gone. */ }
      try {
        restoreClaudeDefault(file, before)
      } catch (err) {
        return onEvent({ type: 'error', error: `沒能把 Claude Code 的預設環境改回去：${(err as Error).message}` })
      }
      if (id) onEvent({ type: 'picked', id, name: pickedName(screen, id) })
      else onEvent(why === 'cancelled' ? { type: 'cancelled' } : { type: 'error', error: '沒有選擇環境就結束了' })
    }
    stop = end
    let settle: ReturnType<typeof setTimeout> | undefined
    const poll = setInterval(() => {
      // A moment for it to finish writing, and to say the name.
      if (!settle && picked()) settle = setTimeout(() => end('over'), settleMs)
    }, pollMs)
    pty.onData((chunk) => {
      if (over) return
      screen = (screen + chunk).slice(-64_000)
      onEvent({ type: 'output', data: chunk })
    })
    pty.onExit(() => end('over'))
  }

  return { start, input: (data) => write(data), cancel: () => stop?.('cancelled') }
}

// ------------------------------------------------------------- its PR

export interface CloudPrRow {
  number: number
  url: string
  state: string
  headRefName: string
  baseRefName: string
  body: string
  isCrossRepository: boolean
  createdAt: string
}

/** The PR of one cloud session: by its mark, else one on the task's own branch that nobody else's mark is on. */
export function findCloudPr(rows: readonly CloudPrRow[], { mark, since }: { mark: string; since: number }, branch: string | undefined): CloudPrRow | undefined {
  const marks = (r: CloudPrRow): string[] => (r.body.match(/vibeflow-task: [\w-]+/g) ?? [])
  const own = rows.filter((r) => !r.isCrossRepository)
  // GitHub's clock and this one differ a little.
  return own.find((r) => marks(r).includes(mark)) ?? own.find((r) => r.headRefName === branch && !marks(r).length && Date.parse(r.createdAt) >= since - 5 * 60_000)
}
