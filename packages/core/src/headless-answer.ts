/*
 * One-shot agent runs that only answer text (taste scoring, branch names):
 * how they are run and how their output and the conversation behind them are read.
 */
import fs from 'fs'
import type { AgentCliId } from './agents'
import type { TokenUsage } from './progress'

/** Kept from the end of the conversation, where the corrections usually are. */
export const TRANSCRIPT_BUDGET = 60_000
const USER_TURN_MAX = 4_000
const AGENT_TURN_MAX = 1_500

export interface Turn {
  role: 'user' | 'agent'
  text: string
}

function textOf(content: unknown, partTypes: readonly string[]): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((part): part is { type: string; text: string } => Boolean(part) && partTypes.includes((part as { type?: string }).type ?? '') && typeof (part as { text?: unknown }).text === 'string')
    .map((part) => part.text)
    .join('\n')
}

/** One transcript line as a turn: Claude's `user` / `assistant` entries, Codex's `event_msg` messages. */
export function turnOf(line: string): Turn | null {
  let entry: Record<string, unknown>
  try {
    entry = JSON.parse(line) as Record<string, unknown>
  } catch {
    return null
  }
  if (entry.isMeta === true || entry.isSidechain === true) return null
  const message = entry.message as { content?: unknown } | undefined
  if (entry.type === 'user' && message) {
    const text = textOf(message.content, ['text']).trim()
    if (!text || text.startsWith('<command-') || text.startsWith('<local-command')) return null
    return { role: 'user', text }
  }
  if (entry.type === 'assistant' && message) {
    const text = textOf(message.content, ['text']).trim()
    return text ? { role: 'agent', text } : null
  }
  const payload = entry.payload as { type?: string; message?: unknown } | undefined
  if (entry.type === 'event_msg' && typeof payload?.message === 'string' && payload.message.trim()) {
    if (payload.type === 'user_message') return { role: 'user', text: payload.message.trim() }
    if (payload.type === 'agent_message') return { role: 'agent', text: payload.message.trim() }
  }
  return null
}

function clip(text: string, max: number): string {
  const chars = [...text]
  return chars.length > max ? `${chars.slice(0, max).join('')}…（略）` : text
}

/** The conversation as plain turns, newest kept when it is too long. */
export function condenseTurns(turns: Turn[], budget = TRANSCRIPT_BUDGET): string {
  const out: string[] = []
  let used = 0
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]
    const block = `${t.role === 'user' ? '【使用者】' : '【agent】'}\n${clip(t.text, t.role === 'user' ? USER_TURN_MAX : AGENT_TURN_MAX)}`
    if (used + block.length > budget) {
      out.push('（更早的對話略過）')
      break
    }
    out.push(block)
    used += block.length + 2
  }
  return out.reverse().join('\n\n')
}

export function readTurns(files: readonly string[]): Turn[] {
  const turns: Turn[] = []
  for (const file of files) {
    let text: string
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      const turn = line.trim() ? turnOf(line) : null
      if (turn) turns.push(turn)
    }
  }
  return turns
}

/** CLI flags for a headless run. Plain tokens only: the prompt goes in on stdin (agent-print.ts). */
export function headlessArgs(agent: AgentCliId, model: string | undefined): string[] {
  return agent === 'claude'
    ? ['-p', '--permission-mode', 'dontAsk', '--no-session-persistence', '--output-format', 'json', ...(model ? ['--model', model] : [])]
    : ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--json', ...(model ? ['--model', model] : []), '-']
}

/** The agent's answer and what it cost, from the CLI's machine-readable output. */
export function readHeadlessOutput(agent: AgentCliId, stdout: string): { answer: string; usage?: TokenUsage } {
  if (agent === 'claude') {
    let out: Record<string, unknown>
    try {
      out = JSON.parse(stdout.trim()) as Record<string, unknown>
    } catch {
      throw new Error('Claude 的輸出不是 JSON')
    }
    if (out.is_error === true || typeof out.result !== 'string') throw new Error(typeof out.result === 'string' ? out.result : 'Claude 沒有回覆')
    const u = out.usage as Record<string, unknown> | undefined
    const n = (v: unknown) => (typeof v === 'number' ? v : 0)
    return {
      answer: out.result,
      ...(u ? { usage: { input: n(u.input_tokens), output: n(u.output_tokens), cacheRead: n(u.cache_read_input_tokens), cacheWrite: n(u.cache_creation_input_tokens), reasoning: 0 } } : {}),
    }
  }
  let answer = ''
  let usage: TokenUsage | undefined
  let failure = ''
  for (const line of stdout.split('\n')) {
    let event: Record<string, unknown>
    try {
      event = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const item = event.item as { type?: string; text?: unknown } | undefined
    if (event.type === 'item.completed' && item?.type === 'agent_message' && typeof item.text === 'string') answer = item.text
    if (event.type === 'turn.completed') {
      const u = event.usage as Record<string, number> | undefined
      if (u) {
        const cached = u.cached_input_tokens ?? 0
        usage = { input: (u.input_tokens ?? 0) - cached, output: u.output_tokens ?? 0, cacheRead: cached, cacheWrite: u.cache_write_input_tokens ?? 0, reasoning: u.reasoning_output_tokens ?? 0 }
      }
    }
    if (event.type === 'turn.failed' || event.type === 'error') {
      const err = (event.error as { message?: string } | undefined)?.message ?? (event.message as string | undefined)
      if (err) failure = err
    }
  }
  if (!answer) throw new Error(failure || 'Codex 沒有回覆')
  return { answer, ...(usage ? { usage } : {}) }
}
