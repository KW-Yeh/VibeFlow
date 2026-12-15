/*
 * A member's guards and proposals (docs/features/agent-team/spec.md D21, D22):
 *   <member dir>/guards.json      Guard[]: what the host stops before the agent runs it
 *   <member dir>/proposals.json   what a retro asked for and the person has to answer
 * Functions take the member's folder, so this module needs nothing from agent-members.
 */
import fs from 'fs'
import path from 'path'

export type GuardType = 'command' | 'skill'

export interface GuardSpec {
  type: GuardType
  match: string
  reason: string
}

export type GuardSource = { kind: 'user' } | { kind: 'proposal'; taskId?: string; title?: string }

export interface Guard extends GuardSpec {
  id: string
  source: GuardSource
  at: number
}

export type ProposalBody =
  | { kind: 'guard'; guard: GuardSpec; quote: string; instructionLine?: string }
  | { kind: 'promote'; entry: string; text: string; reason: string }

export type Proposal = ProposalBody & {
  id: string
  at: number
  /** The retro that made it: a card, or a tidy. */
  from: { taskId?: string; title?: string; tidy?: true }
}

export interface ProposalFile {
  pending: Proposal[]
  rejected: { key: string; at: number }[]
}

export const PROPOSAL_MAX = 10
const MATCH_MIN = 3
const MATCH_MAX = 200
const REASON_MAX = 300

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T
  } catch {
    return fallback
  }
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`)
  fs.renameSync(tmp, file)
}

/** Why a guard cannot be kept, or null. */
export function guardSpecProblem(value: unknown): string | null {
  if (!value || typeof value !== 'object') return '守則格式錯誤'
  const g = value as Record<string, unknown>
  if (g.type !== 'command' && g.type !== 'skill') return '守則種類只能是 command 或 skill'
  if (typeof g.match !== 'string') return '守則缺少比對文字'
  const match = g.match.trim()
  if ([...match].length < MATCH_MIN) return `比對文字至少 ${MATCH_MIN} 個字元`
  if ([...match].length > MATCH_MAX) return `比對文字最多 ${MATCH_MAX} 個字元`
  if (/[\r\n]/.test(match)) return '比對文字不能換行'
  if (g.type === 'skill' && !/^[A-Za-z0-9:_-]+$/.test(match)) return 'skill 名稱只能用英文、數字、冒號、底線和連字號'
  if (typeof g.reason !== 'string' || !g.reason.trim()) return '守則要寫為什麼禁止'
  if ([...g.reason.trim()].length > REASON_MAX) return `理由最多 ${REASON_MAX} 個字元`
  return null
}

export function normalizeGuardSpec(g: GuardSpec): GuardSpec {
  return { type: g.type, match: g.match.trim(), reason: g.reason.trim() }
}

export function readGuards(memberFolder: string): Guard[] {
  const raw = readJson<unknown>(path.join(memberFolder, 'guards.json'), [])
  return Array.isArray(raw) ? raw.filter((g): g is Guard => guardSpecProblem(g) === null && typeof (g as Guard).id === 'string') : []
}

export function writeGuards(memberFolder: string, guards: readonly Guard[]): void {
  writeJson(path.join(memberFolder, 'guards.json'), guards)
}

export function readProposals(memberFolder: string): ProposalFile {
  const raw = readJson<Partial<ProposalFile>>(path.join(memberFolder, 'proposals.json'), {})
  return {
    pending: Array.isArray(raw.pending) ? raw.pending : [],
    rejected: Array.isArray(raw.rejected) ? raw.rejected : [],
  }
}

export function writeProposals(memberFolder: string, file: ProposalFile): void {
  writeJson(path.join(memberFolder, 'proposals.json'), file)
}

/** Two proposals with the same key ask for the same thing. */
export function proposalKey(p: ProposalBody): string {
  return p.kind === 'guard' ? `guard:${p.guard.type}:${p.guard.match.trim()}` : `promote:${p.text.trim()}`
}

/** A proposal a retro answered with, checked; null when it is not one. */
export function parseProposal(value: unknown): ProposalBody | null {
  if (!value || typeof value !== 'object') return null
  const p = value as Record<string, unknown>
  if (p.kind === 'guard') {
    if (guardSpecProblem(p.guard)) return null
    const quote = typeof p.quote === 'string' ? p.quote.trim().slice(0, 1000) : ''
    const line = typeof p.instructionLine === 'string' && p.instructionLine.trim() ? p.instructionLine.trim() : undefined
    return { kind: 'guard', guard: normalizeGuardSpec(p.guard as GuardSpec), quote, ...(line ? { instructionLine: line } : {}) }
  }
  if (p.kind === 'promote') {
    if (typeof p.entry !== 'string' || !p.entry.trim() || typeof p.text !== 'string' || !p.text.trim()) return null
    return { kind: 'promote', entry: p.entry.trim(), text: p.text.trim(), reason: typeof p.reason === 'string' ? p.reason.trim() : '' }
  }
  return null
}

/**
 * The guard a tool call runs into, or undefined. Self-contained and untyped
 * in its body: the plugin's hook script is this function's source text.
 */
export function guardBlocks(guards: readonly GuardSpec[], event: unknown): GuardSpec | undefined {
  const e = (event && typeof event === 'object' ? event : {}) as { tool_name?: unknown; tool_input?: Record<string, unknown> }
  const input = e.tool_input && typeof e.tool_input === 'object' ? e.tool_input : {}
  const raw = input.command ?? input.cmd
  const command = Array.isArray(raw) ? raw.join(' ') : typeof raw === 'string' ? raw : ''
  const skillRaw = e.tool_name === 'Skill' && typeof input.skill === 'string' ? input.skill : ''
  const skill = skillRaw.slice(skillRaw.lastIndexOf(':') + 1)
  return guards.find((g) => (g.type === 'command' ? command !== '' && command.includes(g.match) : skill !== '' && (skill === g.match || skillRaw === g.match)))
}

/** The hook Claude runs before every Bash and Skill call of a member's session. */
export function guardHookSource(): string {
  return [
    "import fs from 'node:fs'",
    "import path from 'node:path'",
    "import { fileURLToPath } from 'node:url'",
    `const guardBlocks = ${guardBlocks.toString()}`,
    "let input = ''",
    'for await (const chunk of process.stdin) input += chunk',
    'let hit',
    'try {',
    "  const guards = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'guards.json'), 'utf8'))",
    '  hit = guardBlocks(Array.isArray(guards) ? guards : [], JSON.parse(input))',
    '} catch {}',
    'if (hit) {',
    "  process.stderr.write(`被守則擋下：${hit.reason}（${hit.type === 'command' ? '指令含' : 'skill'}「${hit.match}」）\\n`)",
    '  process.exit(2)',
    '}',
    'process.exit(0)',
    '',
  ].join('\n')
}

/** Files a member's Claude plugin carries for its guards, relative to the plugin root. */
export function guardPluginFiles(guards: readonly GuardSpec[]): Record<string, string> {
  if (!guards.length) return {}
  const hooks = {
    hooks: {
      PreToolUse: [{ matcher: 'Bash|Skill', hooks: [{ type: 'command', command: 'node "${CLAUDE_PLUGIN_ROOT}/guard-hook.mjs"' }] }],
    },
  }
  return {
    'hooks/hooks.json': `${JSON.stringify(hooks, null, 2)}\n`,
    'guard-hook.mjs': guardHookSource(),
    'guards.json': `${JSON.stringify(guards.map(normalizeGuardSpec), null, 2)}\n`,
  }
}

/** One line per guard, for the member's system prompt. */
export function guardPromptLines(guards: readonly GuardSpec[]): string[] {
  return guards.map((g) => `- ${g.type === 'command' ? '執行含' : '使用 skill'}「${g.match}」${g.type === 'command' ? '的指令' : ''}：${g.reason}`)
}
