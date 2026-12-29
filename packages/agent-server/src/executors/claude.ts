/* Claude Code without a screen: stream-json both ways. */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Executor, PermissionAsk, TurnEvent, TurnOptions, TurnResult } from './types'
import { openLines, type Lines } from './lines'

type Json = Record<string, unknown>
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {})
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

const LIMIT_TEXT = /hit your .*limit|usage limit reached|limit reached.*reset/i
/** They need a screen, or plan things the server plans itself. */
const NO_SCREEN = ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'ScheduleWakeup', 'CronCreate', 'CronDelete']

/** An absolute path as Claude's rules write it: `//` in front, and C:\x as /c/x. */
export const rulePath = (dir: string): string => `/${dir.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d: string) => `/${d.toLowerCase()}`)}`

/** What is too long, or has too many lines, for a command line: cmd.exe ends one at the first line break. */
export interface ClaudeFiles { system: string; settings: string }

export function claudeSettings(o: TurnOptions): Record<string, unknown> {
  const write = (where: string) => [`Edit(${where})`, `Write(${where})`]
  return {
    permissions: {
      allow: o.readOnly ? [] : ['Bash(vf-agent *)', ...o.writeDirs.flatMap((d) => write(`${rulePath(d)}/**`)), ...o.writeFiles.flatMap((f) => write(rulePath(f)))],
      deny: o.denyDirs.flatMap((d) => write(`${rulePath(d)}/**`)),
    },
  }
}

export function claudeArgs(o: TurnOptions, fresh: string, files: ClaudeFiles): string[] {
  const dirs = [...o.readDirs, ...o.writeDirs, ...(o.library && !o.readOnly ? [o.library.libraryDir] : [])].filter((d) => d !== o.cwd)
  return [
    '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--replay-user-messages',
    ...(o.sessionId ? ['--resume', o.sessionId] : ['--session-id', fresh]),
    ...(o.model ? ['--model', o.model] : []),
    ...(o.effort && o.effort !== 'auto' ? ['--effort', o.effort] : []),
    '--settings', files.settings,
    '--append-system-prompt-file', files.system,
    ...(o.readOnly
      ? ['--tools', 'Read,Glob,Grep', '--strict-mcp-config', '--permission-mode', 'default', '--permission-prompts', 'none']
      : ['--include-partial-messages', '--permission-mode', o.autoMode ? 'auto' : 'default', '--permission-prompt-tool', 'stdio', '--disallowedTools', NO_SCREEN.join(',')]),
    ...(o.schema ? ['--json-schema', JSON.stringify(o.schema)] : []),
    ...(o.library && !o.readOnly ? ['--plugin-dir', o.library.pluginDir] : []),
    ...dirs.flatMap((d) => ['--add-dir', d]),
  ]
}

/** What a tool is about to do, whole for a person to decide on. */
export function describeTool(name: string, input: Json): { text: string; command?: string; path?: string } {
  const command = str(input.command)
  if (command) return { text: command, command }
  const file = str(input.file_path) || str(input.notebook_path)
  if (file) {
    const change = 'new_string' in input ? `\n--- 原本\n${str(input.old_string)}\n+++ 改成\n${str(input.new_string)}` : 'content' in input ? `\n${str(input.content)}` : ''
    return { text: `${file}${change}`, path: file }
  }
  return { text: Object.keys(input).length ? JSON.stringify(input, null, 1) : name }
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  return Array.isArray(content) ? content.map((c) => str(obj(c).text)).filter(Boolean).join('\n') : ''
}

/** Reads the CLI's messages into turn events; kept apart from the process so recorded ones can be replayed. */
export function readClaude(on: (event: TurnEvent) => void, done: (result: TurnResult) => void) {
  const steered = new Map<string, string>()
  const inputs = new Map<string, Json>()
  let resetsAt: number | undefined
  let refused = false
  let interrupted = false
  let said = ''
  const usage = { input: 0, output: 0 }

  return {
    inputs,
    steer: (id: string, text: string) => void steered.set(id, text),
    interrupting: () => void (interrupted = true),
    message(m: Json): void {
      // A sub-agent's own words are not the agent's.
      const nested = m.parent_tool_use_id != null
      const message = obj(m.message)
      const blocks = Array.isArray(message.content) ? message.content.map(obj) : []
      if (m.type === 'system' && m.subtype === 'init' && m.session_id) on({ type: 'session', id: str(m.session_id) })
      else if (m.type === 'stream_event') {
        const delta = obj(obj(m.event).delta)
        if (!nested && delta.type === 'text_delta') on({ type: 'delta', text: str(delta.text) })
      } else if (m.type === 'assistant' && !nested) {
        for (const b of blocks) {
          if (b.type === 'text' && str(b.text).trim()) {
            said = str(b.text)
            on({ type: 'said', text: said })
          } else if (b.type === 'tool_use') on({ type: 'tool', name: str(b.name), text: describeTool(str(b.name), obj(b.input)).text })
        }
      } else if (m.type === 'user' && !nested) {
        for (const b of blocks) if (b.type === 'tool_result') on({ type: 'tool-result', text: contentText(b.content), failed: b.is_error === true })
        const text = contentText(message.content)
        for (const [id, given] of steered) {
          if (m.uuid !== id && text !== given) continue
          steered.delete(id)
          on({ type: 'steered', id })
          break
        }
      } else if (m.type === 'control_request') {
        const request = obj(m.request)
        if (request.subtype !== 'can_use_tool') return
        const input = obj(request.input)
        inputs.set(str(m.request_id), input)
        const tool = str(request.tool_name)
        const ask: PermissionAsk = { id: str(m.request_id), tool, ...describeTool(tool, input) }
        on({ type: 'permission', ask })
      } else if (m.type === 'control_cancel_request') {
        if (inputs.delete(str(m.request_id))) on({ type: 'permission-gone', id: str(m.request_id) })
      } else if (m.type === 'rate_limit_event') {
        const info = obj(m.rate_limit_info)
        refused = info.status === 'rejected'
        if (num(info.resetsAt)) resetsAt = num(info.resetsAt) * 1000
      } else if (m.type === 'result') {
        const u = obj(m.usage)
        usage.input += num(u.input_tokens) + num(u.cache_read_input_tokens) + num(u.cache_creation_input_tokens)
        usage.output += num(u.output_tokens)
        const text = str(m.result)
        const failed = m.is_error === true || (m.subtype !== undefined && m.subtype !== 'success')
        const errors = Array.isArray(m.errors) ? m.errors.map(String).join('；') : ''
        if (interrupted) return done({ outcome: 'interrupted', text: said, usage })
        if (failed && (refused || m.api_error_status === 429 || LIMIT_TEXT.test(text || errors))) return done({ outcome: 'quota', text: said, usage, ...(resetsAt ? { resetsAt } : {}) })
        if (failed) return done({ outcome: 'error', text: said, usage, error: text || errors || str(m.subtype), lostSession: /No conversation found/i.test(`${text} ${errors}`) })
        // A message that came as it was finishing starts one more turn, whose result is the one that counts.
        if (steered.size) return
        done({ outcome: 'done', text: text || said, usage, ...(m.structured_output !== undefined ? { structured: m.structured_output } : {}) })
      }
    },
    exited: (reason: string) => done(interrupted
      ? { outcome: 'interrupted', text: said, usage }
      : { outcome: 'error', text: said, usage, error: reason, lostSession: /No conversation found/i.test(reason) }),
  }
}

export const claudeExecutor: Executor = {
  start(options, on) {
    let lines: Lines | null = null
    let settle: (result: TurnResult) => void = () => {}
    let over = false
    const done = new Promise<TurnResult>((resolve) => { settle = resolve })
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibeflow-turn-'))
    const reader = readClaude(on, (result) => {
      if (over) return
      over = true
      lines?.end()
      // Before anyone hears of the end: the host may exit right after it.
      try {
        fs.rmSync(dir, { recursive: true, force: true })
      } catch {
        // Windows, while the CLI still has a file open.
        fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }, () => {})
      }
      settle(result)
    })
    const say = (uuid: string, text: string) => lines?.send({ type: 'user', uuid, message: { role: 'user', content: text } })
    const files = { system: path.join(dir, 'system.md'), settings: path.join(dir, 'settings.json') }
    fs.writeFileSync(files.system, options.systemPrompt, { mode: 0o600 })
    fs.writeFileSync(files.settings, JSON.stringify(claudeSettings(options)), { mode: 0o600 })
    lines = openLines('claude', claudeArgs(options, randomUUID(), files), {
      cwd: options.cwd,
      env: options.env,
      onMessage: reader.message,
      onExit: reader.exited,
    })
    if (lines.pid !== undefined) on({ type: 'process', pid: lines.pid })
    say(randomUUID(), options.prompt)
    return {
      done,
      async steer(id, text) {
        if (over) return false
        reader.steer(id, text)
        say(id, text)
        return true
      },
      answer(id, decision) {
        const input = reader.inputs.get(id)
        if (!input || over) return false
        reader.inputs.delete(id)
        const response = decision === 'deny' ? { behavior: 'deny', message: '使用者拒絕了這個動作。不要換個方式做同一件事；需要的話說明原因並詢問使用者。' } : { behavior: 'allow', updatedInput: input }
        lines?.send({ type: 'control_response', response: { subtype: 'success', request_id: id, response } })
        return true
      },
      interrupt() {
        if (over) return
        reader.interrupting()
        lines?.send({ type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } })
      },
    }
  },
}
