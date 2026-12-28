/**
 * A card's progress and token usage, derived from the agent CLI's own JSONL
 * transcript rather than from anything the model is asked to write.
 *
 * Pure: every function here folds one already-read line (or one hook event)
 * into a plain state object. progress-tracker.ts owns the files.
 *
 * Neither CLI documents these formats, so each reducer reads as few fields as
 * it can and skips anything it does not recognise. test/fixtures/progress/
 * holds trimmed recordings that pin the shapes this was written against
 * (Claude Code 2.1.288, Codex 0.144.5).
 */

import type { PermissionRequest } from './permission-request'

/** Token counts, normalised across CLIs. `input` excludes cache reads and writes. */
export interface TokenUsage {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** Reasoning/thinking tokens — already included in `output`, shown separately. */
  reasoning: number
  /** Messages a person or a master sent the agent. Absent in usage stored before turns were counted: read it as 0. */
  turns?: number
}

export type TodoStatus = 'pending' | 'in_progress' | 'completed'

export interface TodoItem {
  /** Claude's TaskCreate id; absent for TodoWrite / update_plan items. */
  id?: string
  content: string
  /** Present-tense label Claude gives the in-progress item, when it does. */
  activeForm?: string
  status: TodoStatus
}

export type ActivityState = 'working' | 'waiting' | 'unknown'

export interface Activity {
  state: ActivityState
  /** Tool the agent is running right now (state 'working'). */
  tool?: string
  /** Why it stopped (state 'waiting'): end of turn, asking for a permission, or a usage limit. */
  waitingFor?: 'input' | 'permission' | 'quota'
  /**
   * waitingFor 'permission': the open dialog asks something other than a
   * permission (a choice, an MCP form) — what it asks, one question per line.
   */
  question?: string
  /** waitingFor 'quota': epoch ms the limit resets, when the agent said. */
  resetsAt?: number
  /**
   * waitingFor 'input': background tasks (shells, sub-agents) the agent started
   * and has not been told have ended. It carries on by itself when they do.
   */
  background?: number
  /** waitingFor 'permission': the open dialog's request; absent = unknown, so it can only be answered in the terminal. */
  request?: PermissionRequest
  /** Epoch ms of the last transcript line or hook event seen. */
  at?: number
}

export interface TaskProgress {
  /** The agent's latest todo list. null = it never made one. */
  todos: TodoItem[] | null
  /** This run's usage (every session in the worktree since the run began). */
  runUsage: TokenUsage
  /** Earlier runs (Task.usage) plus this one — what the card has cost so far. */
  totalUsage: TokenUsage
  /** Tokens the last request sent — how full the context window is. */
  contextTokens?: number
  activity: Activity
  /** The last message a person (or a master) sent the agent, clipped. */
  lastPrompt?: string
  /** The agent's own last reply, clipped. */
  lastReply?: string
  /** lastReply came after lastPrompt; absent = that prompt has no words in answer yet. */
  replied?: true
}

/** Longest lastPrompt / lastReply carried in progress; the rest stays in the transcript. */
export const PROGRESS_TEXT_MAX = 2000

function clipProgressText(text: string): string {
  const t = text.trim()
  return t.length > PROGRESS_TEXT_MAX ? `${t.slice(0, PROGRESS_TEXT_MAX - 1)}…` : t
}

const REPLY_GAP = '\n\n…（中間省略，完整內容在終端機）…\n\n'
const REPLY_HEAD = 400

/** A long reply keeps its opening and gives the rest to its end, where an agent asks what it needs. */
function clipReply(text: string): string {
  const t = text.trim()
  if (t.length <= PROGRESS_TEXT_MAX) return t
  return t.slice(0, REPLY_HEAD) + REPLY_GAP + t.slice(REPLY_HEAD + REPLY_GAP.length - PROGRESS_TEXT_MAX)
}

export type ProgressNotificationKind = 'step_completed' | 'all_completed' | 'waiting_input'

export interface ProgressNotification {
  kind: ProgressNotificationKind
  /** step_completed: the item that finished. */
  item?: string
  done?: number
  total?: number
  /** waiting_input: what it is waiting for. */
  waitingFor?: 'input' | 'permission' | 'quota'
  /** waiting_input: see Activity.question. */
  question?: string
}

export function emptyUsage(): TokenUsage {
  return { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0, turns: 0 }
}

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    reasoning: a.reasoning + b.reasoning,
    turns: (a.turns ?? 0) + (b.turns ?? 0),
  }
}

/** Every token the usage represents (reasoning is part of output). */
export function totalTokens(u: TokenUsage): number {
  return u.input + u.output + u.cacheRead + u.cacheWrite
}

/** Accept only a TokenUsage-shaped value (persisted store data is untrusted). */
export function normalizeUsage(value: unknown): TokenUsage | undefined {
  if (!value || typeof value !== 'object') return undefined
  const v = value as Record<string, unknown>
  const n = (k: string) => (typeof v[k] === 'number' && Number.isFinite(v[k]) ? (v[k] as number) : 0)
  return { input: n('input'), output: n('output'), cacheRead: n('cacheRead'), cacheWrite: n('cacheWrite'), reasoning: n('reasoning'), turns: n('turns') }
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

function todoStatus(v: unknown): TodoStatus | null {
  return v === 'pending' || v === 'in_progress' || v === 'completed' ? v : null
}

function parseTime(v: unknown): number | undefined {
  if (typeof v !== 'string') return undefined
  const t = Date.parse(v)
  return Number.isNaN(t) ? undefined : t
}

function parseLine(line: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(line)
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Claude Code
// ---------------------------------------------------------------------------

export interface ClaudeState {
  todos: TodoItem[] | null
  /** Usage per assistant message id: one reply is split over several lines that repeat it. */
  usageById: Record<string, TokenUsage>
  /** TaskCreate / TaskUpdate inputs waiting for their tool_result. */
  pendingTasks: Record<string, { name: string; input: Record<string, unknown> }>
  contextTokens?: number
  activity: Activity
  /** First timestamp in the file — when the session began. */
  startedAt?: number
  turns: number
  /** Ids of background tasks launched and not yet reported back by a task-notification. */
  background: string[]
  lastPrompt?: string
  lastReply?: string
  /** See TaskProgress.replied. */
  replied?: boolean
}

export function initialClaudeState(): ClaudeState {
  return { todos: null, usageById: {}, pendingTasks: {}, activity: { state: 'unknown' }, turns: 0, background: [] }
}

/** The id a tool result says now runs in the background: a shell (`backgroundTaskId`) or an async sub-agent. */
function backgroundLaunch(result: Record<string, unknown> | undefined): string | null {
  if (!result) return null
  if (typeof result.backgroundTaskId === 'string') return result.backgroundTaskId
  if (result.isAsync === true && typeof result.agentId === 'string') return result.agentId
  return null
}

const TASK_NOTIFICATION = /^<task-notification>[\s\S]*?<task-id>([^<]+)<\/task-id>/
const NOTIFIED_STATUS = /<status>([^<]*)<\/status>/

/** The background task a task-notification reports finished, if this line is one. */
function backgroundEnded(message: Record<string, unknown>): string | null {
  const content = message.content
  const text = typeof content === 'string'
    ? content
    : Array.isArray(content) ? (content as Record<string, unknown>[]).find((b) => b?.type === 'text')?.text : undefined
  return notifiedEnd(text)
}

function notifiedEnd(text: unknown): string | null {
  if (typeof text !== 'string') return null
  const id = TASK_NOTIFICATION.exec(text.trimStart())?.[1]
  if (!id) return null
  return NOTIFIED_STATUS.exec(text)?.[1] === 'running' ? null : id
}

/** Text Claude Code writes as a user line on its own; versions without `origin` only tell it apart by these. */
const CLAUDE_MACHINE_PROMPT = /^(<local-command-(stdout|stderr|caveat)>|<task-notification>|<command-name>|\[Request interrupted)/

/** Whether a user line is a message someone sent the agent, rather than a tool result, injected context or a notice. */
function isClaudePrompt(entry: Record<string, unknown>, message: Record<string, unknown>): boolean {
  if (entry.isMeta || entry.isSidechain || entry.isCompactSummary) return false
  const content = message.content
  const blocks = Array.isArray(content) ? (content as Record<string, unknown>[]) : []
  if (blocks.some((b) => b?.type === 'tool_result')) return false
  const text = typeof content === 'string' ? content : blocks.find((b) => b?.type === 'text')?.text
  if (typeof text !== 'string' || !text.trim()) return false
  const origin = entry.origin as Record<string, unknown> | undefined
  if (origin && typeof origin === 'object') return origin.kind === 'human'
  return !CLAUDE_MACHINE_PROMPT.test(text)
}

/** An interrupt ends the turn without a Stop hook: the agent is back at its prompt. */
function isClaudeInterrupt(entry: Record<string, unknown>, message: Record<string, unknown>): boolean {
  if (entry.isSidechain) return false
  const content = message.content
  const blocks = Array.isArray(content) ? (content as Record<string, unknown>[]) : []
  const text = typeof content === 'string' ? content : blocks.find((b) => b?.type === 'text')?.text
  return typeof text === 'string' && text.startsWith('[Request interrupted')
}

function promptText(message: Record<string, unknown>): string | undefined {
  const content = message.content
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return undefined
  const text = (content as Record<string, unknown>[])
    .filter((b) => b?.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string)
    .join('\n')
  return text || undefined
}

const STOP_TOOLS = new Set(['TaskStop', 'KillShell', 'KillBash'])

function claudeUsage(u: Record<string, unknown>): TokenUsage {
  const details = u.output_tokens_details as Record<string, unknown> | undefined
  return {
    input: num(u.input_tokens),
    output: num(u.output_tokens),
    cacheRead: num(u.cache_read_input_tokens),
    cacheWrite: num(u.cache_creation_input_tokens),
    reasoning: num(details?.thinking_tokens),
  }
}

function todoWriteItems(input: Record<string, unknown>): TodoItem[] | null {
  if (!Array.isArray(input.todos)) return null
  const items: TodoItem[] = []
  for (const raw of input.todos) {
    if (!raw || typeof raw !== 'object') continue
    const t = raw as Record<string, unknown>
    const status = todoStatus(t.status)
    if (typeof t.content !== 'string' || !status) continue
    items.push({
      content: t.content,
      status,
      ...(typeof t.activeForm === 'string' ? { activeForm: t.activeForm } : {}),
    })
  }
  return items
}

/** TaskCreate / TaskUpdate change one item at a time; apply one to the list. */
function applyClaudeTask(
  todos: TodoItem[] | null,
  name: string,
  input: Record<string, unknown>,
  result: Record<string, unknown> | undefined
): TodoItem[] | null {
  if (name === 'TaskCreate') {
    const task = result?.task as Record<string, unknown> | undefined
    const id = task && (typeof task.id === 'string' || typeof task.id === 'number') ? String(task.id) : undefined
    const content = typeof input.subject === 'string' ? input.subject : typeof task?.subject === 'string' ? task.subject : null
    if (!content) return todos
    const item: TodoItem = {
      ...(id ? { id } : {}),
      content,
      status: 'pending',
      ...(typeof input.activeForm === 'string' ? { activeForm: input.activeForm } : {}),
    }
    return [...(todos ?? []), item]
  }
  // TaskUpdate
  if (result && result.success === false) return todos
  const id = typeof input.taskId === 'string' || typeof input.taskId === 'number' ? String(input.taskId) : null
  if (!id || !todos) return todos
  if (input.status === 'deleted') return todos.filter((t) => t.id !== id)
  const status = todoStatus(input.status)
  return todos.map((t) => {
    if (t.id !== id) return t
    return {
      ...t,
      ...(status ? { status } : {}),
      ...(typeof input.subject === 'string' ? { content: input.subject } : {}),
      ...(typeof input.activeForm === 'string' ? { activeForm: input.activeForm } : {}),
    }
  })
}

/**
 * A usage-limit reply: Claude writes a synthetic assistant line flagged as an
 * API error. The reset time is epoch seconds under `quotaLimits` (newer CLIs)
 * or `apiErrorParams.rate_limit_info`. null = not a usage limit.
 */
export function claudeQuotaLimit(entry: Record<string, unknown>): { resetsAt?: number } | null {
  if (entry.type !== 'assistant' || entry.isSidechain || entry.isApiErrorMessage !== true) return null
  if (entry.error !== 'rate_limit' && entry.apiError !== 'usage_limit_reached') return null
  const quota = entry.quotaLimits as Record<string, unknown> | undefined
  const info = (entry.apiErrorParams as Record<string, unknown> | undefined)?.rate_limit_info as Record<string, unknown> | undefined
  const seconds = [quota?.resetsAt, info?.resetsAt].find((v) => typeof v === 'number' && Number.isFinite(v) && v > 0) as number | undefined
  return seconds ? { resetsAt: seconds * 1000 } : {}
}

/** An AskUserQuestion call as text: each question with its choices, one per line. */
function askedQuestions(input: Record<string, unknown>): string | undefined {
  const questions = Array.isArray(input.questions) ? (input.questions as Record<string, unknown>[]) : []
  const lines = questions.flatMap((q) => {
    if (typeof q?.question !== 'string' || !q.question.trim()) return []
    const labels = (Array.isArray(q.options) ? (q.options as Record<string, unknown>[]) : [])
      .map((o) => o?.label)
      .filter((label): label is string => typeof label === 'string')
    return [`${q.question.trim().replace(/\s+/g, ' ')}${labels.length ? `（${labels.join('／')}）` : ''}`]
  })
  return lines.length ? clipProgressText(lines.join('\n')) : undefined
}

/** Fold one Claude transcript line into the state. Unknown or broken lines leave it unchanged. */
export function reduceClaudeLine(state: ClaudeState, line: string): ClaudeState {
  const entry = parseLine(line)
  if (!entry) return state
  const at = parseTime(entry.timestamp)
  const next: ClaudeState = { ...state, startedAt: state.startedAt ?? at }
  const message = entry.message as Record<string, unknown> | undefined
  const content = Array.isArray(message?.content) ? (message!.content as Record<string, unknown>[]) : []

  const quota = claudeQuotaLimit(entry)
  if (quota) {
    next.activity = { state: 'waiting', waitingFor: 'quota', ...(quota.resetsAt ? { resetsAt: quota.resetsAt } : {}), at }
    return next
  }
  // Until the model itself answers again or a person writes, the agent is
  // still held by the limit: notices written after it (a sub-agent that
  // failed on the same limit) are not work resuming.
  const heldByQuota = state.activity.waitingFor === 'quota'

  // Claude Code 2.1.3xx writes a finished background task's notification as a
  // queue operation instead of a user line.
  if (entry.type === 'queue-operation') {
    const ended = notifiedEnd(entry.content)
    if (ended && state.background.includes(ended)) next.background = state.background.filter((id) => id !== ended)
    return next
  }

  if (entry.type === 'assistant' && message) {
    if (heldByQuota && (entry.isSidechain || message.model === '<synthetic>')) return next
    const usage = message.usage as Record<string, unknown> | undefined
    if (usage && typeof message.id === 'string') {
      const u = claudeUsage(usage)
      next.usageById = { ...state.usageById, [message.id]: u }
      next.contextTokens = u.input + u.cacheRead + u.cacheWrite
    }
    let tool: string | undefined
    let question: string | undefined
    for (const block of content) {
      if (block?.type !== 'tool_use' || typeof block.name !== 'string') continue
      tool = block.name
      const input = (block.input && typeof block.input === 'object' ? block.input : {}) as Record<string, unknown>
      const stopped = STOP_TOOLS.has(block.name) ? input.task_id ?? input.shell_id ?? input.bash_id : undefined
      if (typeof stopped === 'string' && !entry.isSidechain) next.background = (next.background ?? []).filter((id) => id !== stopped)
      question = block.name === 'AskUserQuestion' ? askedQuestions(input) : undefined
      if (block.name === 'TodoWrite') {
        const items = todoWriteItems(input)
        if (items) next.todos = items
      } else if ((block.name === 'TaskCreate' || block.name === 'TaskUpdate') && typeof block.id === 'string') {
        next.pendingTasks = { ...next.pendingTasks, [block.id]: { name: block.name, input } }
      }
    }
    if (!entry.isSidechain) {
      const reply = content
        .filter((b) => b?.type === 'text' && typeof b.text === 'string')
        .map((b) => (b.text as string).trim())
        .filter(Boolean)
        .join('\n\n')
      if (reply) {
        next.lastReply = clipReply(reply)
        next.replied = true
      }
    }
    if (question) next.activity = { state: 'waiting', waitingFor: 'permission', question, at }
    else if (tool) next.activity = { state: 'working', tool, at }
    else if (message.stop_reason === 'end_turn') next.activity = { state: 'waiting', waitingFor: 'input', at }
    else next.activity = { state: 'working', at }
    return next
  }

  if (entry.type === 'user' && message) {
    const result = entry.toolUseResult && typeof entry.toolUseResult === 'object'
      ? (entry.toolUseResult as Record<string, unknown>)
      : undefined
    let pending = next.pendingTasks
    for (const block of content) {
      if (block?.type !== 'tool_result' || typeof block.tool_use_id !== 'string') continue
      const call = pending[block.tool_use_id]
      if (!call) continue
      next.todos = applyClaudeTask(next.todos, call.name, call.input, result)
      pending = { ...pending }
      delete pending[block.tool_use_id]
    }
    next.pendingTasks = pending
    const background = state.background ?? []
    const launched = backgroundLaunch(result)
    const ended = backgroundEnded(message)
    if (launched || ended) next.background = [...background, ...(launched ? [launched] : [])].filter((id) => id !== ended)
    const prompt = isClaudePrompt(entry, message)
    if (prompt) {
      next.turns = state.turns + 1
      next.replied = false
      const text = promptText(message)
      if (text) next.lastPrompt = clipProgressText(text)
    }
    if (heldByQuota && !prompt) return next
    next.activity = isClaudeInterrupt(entry, message) ? { state: 'waiting', waitingFor: 'input', at } : { state: 'working', at }
    return next
  }

  return next
}

export function claudeUsageTotal(state: ClaudeState): TokenUsage {
  return { ...Object.values(state.usageById).reduce(addUsage, emptyUsage()), turns: state.turns }
}

/**
 * The newest text the executor itself wrote, from transcript lines in file
 * order. Sub-agents write into the same file marked `isSidechain`; what they
 * say is not the card's own account of its work.
 */
export function claudeLastReply(lines: readonly string[]): string | undefined {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const entry = parseLine(lines[i])
    if (!entry || entry.type !== 'assistant' || entry.isSidechain) continue
    const message = entry.message as Record<string, unknown> | undefined
    const content = Array.isArray(message?.content) ? (message!.content as Record<string, unknown>[]) : []
    const text = content
      .filter((b) => b?.type === 'text' && typeof b.text === 'string')
      .map((b) => (b.text as string).trim())
      .filter(Boolean)
      .join('\n\n')
    if (text) return text
  }
  return undefined
}

// ---------------------------------------------------------------------------
// Codex
// ---------------------------------------------------------------------------

export interface CodexState {
  /** session_meta cwd — which worktree this rollout belongs to. */
  cwd?: string
  startedAt?: number
  todos: TodoItem[] | null
  /** token_count is cumulative per rollout: the last one is the total. */
  usage: TokenUsage
  contextTokens?: number
  activity: Activity
  lastPrompt?: string
  lastReply?: string
  /** See TaskProgress.replied. */
  replied?: boolean
}

export function initialCodexState(): CodexState {
  return { todos: null, usage: emptyUsage(), activity: { state: 'unknown' } }
}

function codexUsage(u: Record<string, unknown>): TokenUsage {
  // Codex counts cached tokens inside input_tokens; split them out to match Claude.
  const cached = num(u.cached_input_tokens)
  return {
    input: Math.max(0, num(u.input_tokens) - cached),
    output: num(u.output_tokens),
    cacheRead: cached,
    cacheWrite: num(u.cache_write_input_tokens),
    reasoning: num(u.reasoning_output_tokens),
  }
}

function planItems(argumentsJson: unknown): TodoItem[] | null {
  if (typeof argumentsJson !== 'string') return null
  const args = parseLine(argumentsJson)
  if (!args || !Array.isArray(args.plan)) return null
  const items: TodoItem[] = []
  for (const raw of args.plan) {
    if (!raw || typeof raw !== 'object') continue
    const p = raw as Record<string, unknown>
    const status = todoStatus(p.status)
    if (typeof p.step === 'string' && status) items.push({ content: p.step, status })
  }
  return items
}

/** Fold one Codex rollout line into the state. Unknown or broken lines leave it unchanged. */
export function reduceCodexLine(state: CodexState, line: string): CodexState {
  const entry = parseLine(line)
  if (!entry) return state
  const at = parseTime(entry.timestamp)
  const payload = (entry.payload && typeof entry.payload === 'object' ? entry.payload : {}) as Record<string, unknown>

  if (entry.type === 'session_meta') {
    return {
      ...state,
      cwd: typeof payload.cwd === 'string' ? payload.cwd : state.cwd,
      startedAt: parseTime(payload.timestamp) ?? at ?? state.startedAt,
    }
  }
  if (entry.type === 'response_item' && (payload.type === 'function_call' || payload.type === 'custom_tool_call')) {
    const name = typeof payload.name === 'string' ? payload.name : undefined
    const next: CodexState = { ...state, activity: { state: 'working', tool: name, at } }
    if (name === 'update_plan') {
      const items = planItems(payload.arguments)
      if (items) next.todos = items
    }
    return next
  }
  if (entry.type === 'event_msg') {
    if (payload.type === 'token_count') {
      const info = payload.info as Record<string, unknown> | null | undefined
      const total = info?.total_token_usage as Record<string, unknown> | undefined
      if (!total) return state
      const last = info?.last_token_usage as Record<string, unknown> | undefined
      return { ...state, usage: { ...codexUsage(total), turns: state.usage.turns }, contextTokens: last ? num(last.input_tokens) : state.contextTokens }
    }
    if (payload.type === 'task_complete') {
      const said = typeof payload.last_agent_message === 'string' && payload.last_agent_message.trim() ? { lastReply: clipReply(payload.last_agent_message), replied: true } : {}
      return { ...state, ...said, activity: { state: 'waiting', waitingFor: 'input', at } }
    }
    if (payload.type === 'agent_message' && typeof payload.message === 'string' && payload.message.trim()) {
      return { ...state, lastReply: clipReply(payload.message), replied: true }
    }
    if (payload.type === 'user_message') {
      const prompt = typeof payload.message === 'string' && payload.message.trim() ? clipProgressText(payload.message) : state.lastPrompt
      return { ...state, lastPrompt: prompt, replied: false, usage: { ...state.usage, turns: (state.usage.turns ?? 0) + 1 }, activity: { state: 'working', at } }
    }
    if (payload.type === 'task_started') {
      return { ...state, activity: { state: 'working', at } }
    }
  }
  return state
}

// ---------------------------------------------------------------------------
// Hook events (Claude --settings hooks; see launch.ts PROGRESS_EVENTS_DIR)
// ---------------------------------------------------------------------------

/** Notifications that report something without waiting for the person. */
const NOT_A_WAIT = new Set(['auth_success', 'auth_storage_failure', 'elicitation_complete', 'agent_completed', 'quota_auto_resume_stale', 'quota_auto_resume_disabled', 'plugin_notification'])

/** https://code.claude.com/docs/en/hooks#notification */
function activityFromNotification(e: Record<string, unknown>, at: number): Activity | null {
  const type = e.notification_type
  // Older CLIs name no type.
  if (typeof type !== 'string' || type.endsWith('permission_prompt')) return { state: 'waiting', waitingFor: 'permission', at }
  if (NOT_A_WAIT.has(type)) return null
  if (type === 'idle_prompt') return { state: 'waiting', waitingFor: 'input', at }
  if (type === 'elicitation_response' || type === 'quota_auto_resume_fired') return { state: 'working', at }
  // An MCP form, or a type not known here: a dialog may be up, so nothing is typed into it.
  const message = typeof e.message === 'string' ? e.message.trim() : ''
  return { state: 'waiting', waitingFor: 'permission', question: message ? clipProgressText(message) : '內容在終端機', at }
}

/**
 * What a hook event says about activity, or null when it adds nothing the
 * transcript does not already show. Only hooks tell us about a permission
 * prompt; the transcript just shows a tool call that has not returned yet.
 */
export function activityFromHook(event: unknown, at: number): Activity | null {
  if (!event || typeof event !== 'object') return null
  const e = event as Record<string, unknown>
  switch (e.hook_event_name) {
    case 'PermissionRequest':
      // A sub-agent's may be refused without a dialog; the Notification tells if one is up.
      return e.agent_id === undefined ? { state: 'waiting', waitingFor: 'permission', at } : null
    case 'Notification':
      return activityFromNotification(e, at)
    case 'Stop':
      return { state: 'waiting', waitingFor: 'input', at }
    case 'UserPromptSubmit':
    case 'PostToolUse':
      return { state: 'working', at }
    default:
      return null
  }
}

/** The newer of two activity readings (transcript vs hook); ties go to `b`. */
export function latestActivity(a: Activity, b: Activity | null | undefined): Activity {
  if (!b) return a
  if (a.at == null) return b
  if (b.at == null) return a
  return b.at >= a.at ? b : a
}

// ---------------------------------------------------------------------------
// Notifications
// ---------------------------------------------------------------------------

function sameItem(a: TodoItem, b: TodoItem): boolean {
  return a.id != null || b.id != null ? a.id === b.id : a.content === b.content
}

/**
 * What changed between two readings that is worth telling the user. `prev`
 * undefined = first reading (host start, new tracker): it is the baseline, so
 * nothing that happened before it is announced again.
 */
export function diffProgress(prev: TaskProgress | undefined, next: TaskProgress): ProgressNotification[] {
  if (!prev) return []
  const out: ProgressNotification[] = []
  const todos = next.todos ?? []
  const before = prev.todos ?? []
  const done = todos.filter((t) => t.status === 'completed').length
  for (const item of todos) {
    if (item.status !== 'completed') continue
    const old = before.find((b) => sameItem(b, item))
    if (old?.status === 'completed') continue
    out.push({ kind: 'step_completed', item: item.content, done, total: todos.length })
  }
  const allDone = (list: TodoItem[]) => list.length > 0 && list.every((t) => t.status === 'completed')
  if (allDone(todos) && !allDone(before)) {
    out.push({ kind: 'all_completed', done, total: todos.length })
  }
  if (next.activity.state === 'waiting' && prev.activity.state !== 'waiting' && !next.activity.background) {
    const { waitingFor = 'input', question } = next.activity
    out.push({ kind: 'waiting_input', waitingFor, ...(question ? { question } : {}) })
  }
  return out
}

// ---------------------------------------------------------------------------
// Text (TUI; the Web UI keeps its own copy in renderer/components/task-progress.tsx
// because the renderer may only import core's types-only modules)
// ---------------------------------------------------------------------------

/** 950 · 12.3k · 1.24M */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n)
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`
  return `${(n / 1_000_000).toFixed(2)}M`
}

/** One notification as a sentence about the card. */
export function describeNotification(n: ProgressNotification): string {
  switch (n.kind) {
    case 'step_completed':
      return `完成 ${n.done}/${n.total} — ${n.item ?? ''}`
    case 'all_completed':
      return '所有步驟已完成'
    case 'waiting_input':
      if (n.question) return `等你回答：${n.question.split('\n')[0]}`
      return n.waitingFor === 'permission' ? '等待你允許權限' : n.waitingFor === 'quota' ? '等待額度重置' : '等待你的輸入'
  }
}

/** A card's progress in one short line: `3/7 · 12.3k tok · 等待輸入`. Empty when there is nothing to say. */
export function progressSummary(progress: TaskProgress | null | undefined, usage?: TokenUsage): string {
  const parts: string[] = []
  const todos = progress?.todos
  if (todos && todos.length) parts.push(`${todos.filter((t) => t.status === 'completed').length}/${todos.length}`)
  const total = progress?.totalUsage ?? usage
  if (total && totalTokens(total) > 0) parts.push(`${formatTokens(totalTokens(total))} tok`)
  if (progress?.activity.state === 'waiting') {
    const waitingFor = progress.activity.waitingFor
    parts.push(progress.activity.question ? '等你回答' : waitingFor === 'permission' ? '等待權限' : waitingFor === 'quota' ? '等待額度' : '等待輸入')
  }
  return parts.join(' · ')
}
