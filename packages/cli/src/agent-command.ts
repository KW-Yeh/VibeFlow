import fs from 'node:fs'
import { parseArgs } from 'node:util'
import { createAgentServerClient, type AgentServerClient, type CriterionInput } from '../../agent-server/src/client'
import { directThreadId, goalThreadId, LOBBY, VIBEFLOW, type AssignmentView, type Goal, type GoalLimits, type ServerSnapshot, type ThreadEvent } from '../../agent-server/src/types'
import { liveHost } from '../../core/src/lock'
import { connectToHost } from './remote'
import { fail, resolveStorePath } from './task-command'

export const AGENT_USAGE = `
VibeFlow agent — agents that stay, and the goals they work on until they are met

Usage:
  vibeflow agent list                         Agents, what they are doing, and the ids of their chats
  vibeflow agent create --name <name> [--cli claude|codex] [--model <m>] [--project <path>] [--personality <text>]
                                              --project: a project, or a folder with several in it
  vibeflow agent delete <agent>
  vibeflow agent say <agent|room> <text>      Talk to an agent or a room (all = the lobby); --rounds <n> for a room.
                                              --queue waits for the current turn, --instead stops it
  vibeflow agent stop <agent>                 Stop what it is doing

  vibeflow agent goal create --agent <agent> --text <text>|--file <file>
        [--criterion file:<path> | command:<cmd> | judge:<statement>]…   Without one the agent drafts them
        [--steps <n>] [--verifies <n>] [--minutes <n>] [--output-tokens <n>] [--priority]
  vibeflow agent goal list | show <goal> | report <goal>
  vibeflow agent goal confirm <goal> [--criterion …]…    Accept the drafted conditions, or set others
  vibeflow agent goal watch <goal>            Everything it does, live; ends when the goal does
  vibeflow agent goal answer <goal> <text>    Answer its question, or tell it something while it works
  vibeflow agent goal allow <goal> [--always] | deny <goal>    The permission it waits for
  vibeflow agent goal stop <goal> | resume <goal> [--steps …] | delete <goal>

  vibeflow agent assignment list | show <id>  Work split in a room or a chat, and how far each part is
  vibeflow agent assignment confirm <id> [--revision <n>]    Start it as it is; with --revision only if it is still that one
  vibeflow agent assignment stop <id>         Drop one not confirmed yet, or stop all of it

  vibeflow agent schedule list | delete <id>
  vibeflow agent schedule create --name <name> (--cron "0 9 * * 1-5" [--timezone <zone>] | --at <time>) [--skip-missed]
        (--say <agent|room> --text <text> | --agent <agent> --text <text> --criterion …)
  vibeflow agent hook list | delete <id> | create --name <name> (--say … | --agent …)   Prints its secret once
  vibeflow agent memory show <agent|user> | versions <agent|user> | restore <agent|user> <version>

What an agent runs itself, as \`vf-agent\` (only inside a run, and only for that run):
  vf-agent report continue|done --note <text>    vf-agent report ask --text <text>
  vf-agent report wait --minutes <n> --text <text>    vf-agent report criteria --file .criteria.json
  vf-agent plan --file <file> [--say <text>]    vf-agent handoff [--project <path>] [--replaces <id>] --file <file>
  vf-agent later --minutes <n> --text <text>
  vf-agent assign [--file <file>]              Hand in how the work is split; without a file it tells how to
  vf-agent report return --text <text>         Give back a part of a split

Options:
  --store-path <dir>     Defaults to VIBEFLOW_STORE_DIR
  --profile <name>       dev | prod
  -h, --help             Show this help
`.trim()

type Values = ReturnType<typeof parse>['values']

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    options: {
      name: { type: 'string' }, cli: { type: 'string' }, model: { type: 'string' }, project: { type: 'string' }, personality: { type: 'string' },
      agent: { type: 'string' }, say: { type: 'string' }, text: { type: 'string' }, file: { type: 'string' }, note: { type: 'string' }, replaces: { type: 'string' }, revision: { type: 'string' },
      criterion: { type: 'string', multiple: true }, steps: { type: 'string' }, verifies: { type: 'string' }, minutes: { type: 'string' }, 'output-tokens': { type: 'string' },
      priority: { type: 'boolean' }, rounds: { type: 'string' }, queue: { type: 'boolean' }, instead: { type: 'boolean' }, always: { type: 'boolean' },
      cron: { type: 'string' }, timezone: { type: 'string' }, at: { type: 'string' }, 'skip-missed': { type: 'boolean' },
      'store-path': { type: 'string' }, profile: { type: 'string' }, help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
    strict: true,
  })
}

/** Printed as they are, instead of as JSON. */
class Plain {
  text: string
  constructor(text: string) {
    this.text = text
  }
}

export async function runAgentCommand(argv: string[]): Promise<number> {
  try {
    const result = await agentCommand(argv)
    if (result === undefined) return 0
    process.stdout.write(result instanceof Plain ? `${result.text}\n` : `${JSON.stringify({ ok: true, ...result }, null, 2)}\n`)
    return 0
  } catch (err) {
    const e = err as { code?: string; message?: string }
    process.stdout.write(`${JSON.stringify({ ok: false, error: { code: e.code ?? 'UNKNOWN_ERROR', message: e.message ?? String(err) } })}\n`)
    return 1
  }
}

const need = (value: string | undefined, name: string): string => value?.trim() ? value : fail('MISSING_ARGUMENT', `${name} is required`)
function number(value: string | undefined, name: string): number | undefined {
  if (value === undefined) return undefined
  const n = Number(value)
  return Number.isInteger(n) && n >= 0 ? n : fail('INVALID_ARGUMENT', `${name} must be a whole number`)
}

function read(file: string): string {
  try {
    return fs.readFileSync(file === '-' ? 0 : file, 'utf8')
  } catch (err) {
    return fail('FILE_NOT_FOUND', `cannot read ${file}: ${(err as Error).message}`)
  }
}
function json(file: string): unknown {
  const text = read(file)
  try {
    return JSON.parse(text)
  } catch (err) {
    return fail('INVALID_ARGUMENT', `${file} is not JSON: ${(err as Error).message}`)
  }
}
const body = (v: Values, name = '--text or --file'): string => need(v.text ?? (v.file === undefined ? undefined : read(v.file)), name)

function criteria(v: Values): CriterionInput[] {
  return (v.criterion ?? []).map((c) => {
    const m = /^(file|command|judge):([\s\S]+)$/.exec(c)
    return m ? { kind: m[1] as CriterionInput['kind'], text: m[2].trim() } : fail('INVALID_ARGUMENT', `--criterion must start with file:, command: or judge: — got ${c}`)
  })
}

function limits(v: Values): Partial<GoalLimits> {
  const given = { steps: number(v.steps, '--steps'), verifies: number(v.verifies, '--verifies'), outputTokens: number(v['output-tokens'], '--output-tokens'), activeMs: v.minutes === undefined ? undefined : number(v.minutes, '--minutes')! * 60_000 }
  return Object.fromEntries(Object.entries(given).filter(([, n]) => n !== undefined))
}

/** By id, or by name when only one has it. */
function pick<T extends { id: string }>(list: readonly T[], given: string, name: (t: T) => string, what: string): T {
  const found = list.find((t) => t.id === given)
  if (found) return found
  const named = list.filter((t) => name(t) === given)
  return named.length === 1 ? named[0] : fail('INVALID_ARGUMENT', named.length ? `more than one ${what} is called ${given}; use its id` : `no ${what} ${given}`)
}
const agentOf = (s: ServerSnapshot, given: string | undefined) => pick(s.agents, need(given, 'an agent'), (a) => a.name, 'agent')
const goalOf = (s: ServerSnapshot, given: string | undefined) => pick(s.goals, need(given, 'a goal'), (g) => g.title, 'goal')
function threadOf(s: ServerSnapshot, given: string | undefined): string {
  const id = need(given, 'an agent or a room')
  if (id === LOBBY || s.threads.some((t) => t.id === id)) return id
  const agent = s.agents.find((a) => a.id === id || a.name === id)
  return agent ? directThreadId(agent.id) : pick(s.threads.filter((t) => t.kind === 'group'), id, (t) => t.name, 'agent or room').id
}

const goalLine = (g: Goal) => ({ id: g.id, title: g.title, status: g.status, ...(g.waiting ? { waiting: g.waiting.kind, reason: g.waiting.reason } : {}), steps: `${g.used.steps}/${g.limits.steps}` })

function assignmentLine(s: ServerSnapshot, a: AssignmentView) {
  const nameOf = (id: string | undefined) => (id === VIBEFLOW ? 'VibeFlow' : s.agents.find((x) => x.id === id)?.name ?? null)
  return {
    id: a.id, summary: a.summary, status: a.status, revision: a.revision, room: s.threads.find((t) => t.id === a.threadId)?.name ?? null, by: nameOf(a.by),
    parts: a.parts.map((p) => ({ id: p.id, title: p.title, agent: nameOf(p.agentId), state: p.state, ...(p.why ? { why: p.why } : {}), ...(p.goalId ? { goal: p.goalId } : {}) })),
  }
}

export function eventLine(e: ThreadEvent): string | null {
  const first = (s: string, n = 200) => (s.length > n ? `${s.slice(0, n)}…` : s).replace(/\n/g, '\n    ')
  switch (e.type) {
    case 'message': return `${e.from === 'agent' ? e.name : e.from === 'note' ? '※' : '你'}: ${first(e.text, 4000)}`
    case 'said': return `  ${first(e.text, 1000)}`
    case 'tool': return `  → ${e.name}: ${first(e.text)}`
    case 'tool-result': return e.failed ? `  ✗ ${first(e.text)}` : null
    case 'permission': return `？要你確認 ${e.request.tool}: ${e.request.text}`
    case 'permission-answered': return `  ${e.decision === 'deny' ? '拒絕' : '允許'}`
    case 'plan': return `計畫:\n    ${first(e.text, 2000)}`
    case 'checkpoint': return `— 第 ${e.steps} 步${e.note ? `: ${first(e.note, 500)}` : ''}`
    case 'verdict': return `檢查 ${e.round}:\n${e.results.map((r) => `    ${r.pass ? '✓' : '✗'} ${r.id} ${first(r.evidence)}`).join('\n')}`
    case 'goal': return `[${e.status}]${e.reason ? ` ${first(e.reason, 1000)}` : ''}`
    case 'effect': return `${e.what}: ${e.status} ${first(e.detail ?? '')}`
    case 'assignment': return `分工 ${e.id}: ${e.status}`
    case 'run-ended': return e.outcome === 'done' ? null : `  (${e.outcome}${e.detail ? `: ${first(e.detail)}` : ''})`
    default: return null
  }
}

async function agentCommand(argv: string[]): Promise<Record<string, unknown> | Plain | undefined> {
  let parsed
  try {
    parsed = parse(argv)
  } catch (err) {
    fail('INVALID_ARGUMENT', (err as Error).message)
  }
  const { values: v, positionals } = parsed
  const [scope, ...rest] = positionals
  if (v.help || !scope) return new Plain(AGENT_USAGE)

  const token = process.env.VIBEFLOW_AGENT_RUN
  const own = ['report', 'plan', 'handoff', 'later', 'assign'].includes(scope)
  if (own && !token) fail('NOT_IN_A_RUN', 'only an agent can report, and only from inside its run')
  // What it may ask for is up to the server; everything else here is the person's to do.
  if (!own && token) fail('NOT_ALLOWED', 'agent 只能用 vf-agent report、plan、handoff、later、assign。其他的要由使用者來做')

  const storePath = resolveStorePath(v['store-path'] ?? process.env.VIBEFLOW_STORE_DIR, v.profile)
  const lock = liveHost(storePath)
  if (!lock) fail('HOST_NOT_RUNNING', `No VibeFlow host is running for ${storePath}. Start it with \`vibeflow\` first.`)
  let onReconnect = () => {}
  const remote = connectToHost(lock, { onReconnect: () => onReconnect() })
  const api = createAgentServerClient(remote.transport)
  try {
    if (own) return await ownCommand(api, token!, scope, rest, v)
    const s = await api.state()
    const [first, second, third] = rest
    switch (scope) {
      case 'list':
        return {
          agents: s.agents.map((a) => ({ id: a.id, name: a.name, cli: a.agentCli, status: a.status, ...(a.line ? { line: a.line } : {}) })),
          rooms: s.threads.filter((t) => t.kind === 'lobby' || t.kind === 'group').map((t) => ({ id: t.id, name: t.name, members: t.members })),
        }
      case 'create':
        return await api.saveAgent({
          name: need(v.name, '--name'), color: '#6b8e6b', personality: v.personality ?? '', temperament: { energy: 50, warmth: 50, rigor: 50 }, strengths: [], instructions: '',
          agentCli: (v.cli ?? 'claude') as 'claude', ...(v.model ? { model: v.model } : {}), ...(v.project ? { projectPath: v.project } : {}),
        })
      case 'delete':
        await api.deleteAgent(agentOf(s, first).id)
        return {}
      case 'stop':
        await api.stopAgent(agentOf(s, first).id)
        return {}
      case 'say':
        return await api.post(threadOf(s, first), need(rest.slice(1).join(' ') || v.text, 'text'), { ...(v.rounds ? { rounds: number(v.rounds, '--rounds') } : {}), ...(v.queue ? { mode: 'queue' } : v.instead ? { mode: 'instead' } : {}) })
      case 'goal':
        return await goalCommand(api, s, first, rest.slice(1), v, (resync) => { onReconnect = resync })
      case 'assignment': {
        if (first === 'list') return { assignments: s.assignments.map((a) => assignmentLine(s, a)) }
        if (!['show', 'confirm', 'stop'].includes(first ?? '')) fail('UNKNOWN_COMMAND', 'Use: agent assignment list | show | confirm | stop')
        const a = pick(s.assignments, need(second, 'an assignment id'), (x) => x.summary, 'assignment')
        if (first === 'show') return { assignment: { ...assignmentLine(s, a), parts: a.parts, clashes: a.clashes, left: a.left } }
        if (first === 'stop') await api.stopAssignment(a.id)
        else await api.confirmAssignment(a.id, number(v.revision, '--revision') ?? a.revision)
        const now = (await api.state()).assignments.find((x) => x.id === a.id)
        return now ? { assignment: assignmentLine(s, now) } : {}
      }
      case 'schedule': {
        if (first === 'list') return { schedules: s.schedules }
        if (first === 'delete') {
          await api.deleteSchedule(need(second, 'a schedule id'))
          return {}
        }
        if (first !== 'create') fail('UNKNOWN_COMMAND', 'Use: agent schedule create | list | delete')
        if (Boolean(v.cron) === Boolean(v.at)) fail('INVALID_ARGUMENT', 'give either --cron or --at')
        const at = v.at === undefined ? NaN : Date.parse(v.at)
        if (v.at !== undefined && Number.isNaN(at)) fail('INVALID_ARGUMENT', '--at must be a time like 2026-05-01T09:00')
        return await api.saveSchedule({
          name: need(v.name, '--name'), action: action(s, v), missed: v['skip-missed'] ? 'skip' : 'once',
          when: v.cron ? { kind: 'cron', cron: v.cron, timezone: v.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone } : { kind: 'once', at },
        })
      }
      case 'hook': {
        if (first === 'list') return { hooks: s.hooks }
        if (first === 'delete') {
          await api.deleteHook(need(second, 'a webhook id'))
          return {}
        }
        if (first !== 'create') fail('UNKNOWN_COMMAND', 'Use: agent hook create | list | delete')
        const made = await api.createHook({ name: need(v.name, '--name'), action: action(s, v) })
        const url = `http://127.0.0.1:${lock.port}${made.path}`
        return { id: made.id, url, secret: made.secret, example: `curl -X POST -H "Authorization: Bearer ${made.secret}" --data-binary @payload.json ${url}` }
      }
      case 'memory': {
        const who = second === 'user' ? 'user' : agentOf(s, second).id
        if (first === 'show') return new Plain(await api.readMemory(who))
        if (first === 'versions') return { ...(await api.memoryVersions(who)) }
        if (first !== 'restore') fail('UNKNOWN_COMMAND', 'Use: agent memory show | versions | restore')
        await api.writeMemory(who, await api.memoryVersion(who, number(need(third, 'a version'), 'version')!))
        return {}
      }
      default:
        return fail('UNKNOWN_COMMAND', `Unknown command: "agent ${scope}". See vibeflow agent --help`)
    }
  } finally {
    remote.close()
  }
}

function action(s: ServerSnapshot, v: Values) {
  const text = body(v)
  return v.say ? { kind: 'say' as const, threadId: threadOf(s, v.say), text, ...(v.rounds ? { rounds: number(v.rounds, '--rounds') } : {}) } : { kind: 'goal' as const, agentId: agentOf(s, v.agent).id, text, criteria: criteria(v) }
}

async function goalCommand(api: AgentServerClient, s: ServerSnapshot, what: string | undefined, rest: string[], v: Values, reconnected: (resync: () => void) => void): Promise<Record<string, unknown> | Plain> {
  if (what === 'create') return await api.createGoal({ agentId: agentOf(s, v.agent).id, text: body(v), ...(v.name ? { title: v.name } : {}), criteria: criteria(v), limits: limits(v), ...(v.priority ? { priority: true } : {}) })
  if (what === 'list') return { goals: s.goals.map(goalLine) }
  const goal = goalOf(s, rest[0])
  const settle = async (decision: 'once' | 'goal' | 'deny') => {
    const request = goal.waiting?.request ?? fail('NOTHING_TO_ANSWER', 'this goal does not wait for a permission')
    await api.answer(request.id, decision)
    return { tool: request.tool, text: request.text, decision }
  }
  switch (what) {
    case 'show': return { goal }
    case 'report': return new Plain((await api.goalReport(goal.id)) || '（還沒有報告）')
    case 'confirm': {
      const own = criteria(v)
      await api.setCriteria(goal.id, own.length ? own : goal.criteria.map(({ kind, text }) => ({ kind, text })))
      return {}
    }
    case 'answer':
      return await api.post(goalThreadId(goal.id), need(rest.slice(1).join(' ') || v.text, 'text'), v.queue ? { mode: 'queue' } : v.instead ? { mode: 'instead' } : {})
    case 'allow': return settle(v.always ? 'goal' : 'once')
    case 'deny': return settle('deny')
    case 'stop':
      await api.stopGoal(goal.id)
      return {}
    case 'resume':
      await api.resumeGoal(goal.id, limits(v))
      return {}
    case 'delete':
      await api.deleteGoal(goal.id)
      return {}
    case 'watch':
      return new Promise((resolve, reject) => {
        let said = ''
        const follow = api.follow(goalThreadId(goal.id), 0, (events) => {
          for (const e of events) {
            // Its reply is the last thing it said, already on the screen.
            const line = e.type === 'message' && e.from === 'agent' && e.text === said.trim() ? null : eventLine(e)
            if (e.type === 'said') said = e.text
            if (line) process.stdout.write(`${line}\n`)
          }
          const state = events.filter((e) => e.type === 'goal').at(-1)
          if (!state || !['done', 'incomplete', 'stopped'].includes(state.status)) return
          follow.stop()
          resolve(new Plain(''))
        }, reject)
        reconnected(follow.resync)
      })
    default:
      return fail('UNKNOWN_COMMAND', 'Use: agent goal create | list | show | report | confirm | watch | answer | allow | deny | stop | resume | delete')
  }
}

async function ownCommand(api: AgentServerClient, token: string, scope: string, rest: string[], v: Values): Promise<Record<string, unknown> | Plain> {
  const minutes = () => number(need(v.minutes, '--minutes'), '--minutes')
  if (scope === 'plan') return api.report({ token, kind: 'plan', text: body(v), ...(v.say ? { say: v.say } : {}) })
  if (scope === 'handoff') return api.report({ token, kind: 'handoff', text: body(v), ...(v.project === undefined ? {} : { project: v.project }), ...(v.replaces === undefined ? {} : { replaces: v.replaces }) })
  if (scope === 'assign') {
    const answer = await api.report({ token, kind: 'assign', ...(v.file === undefined ? {} : { split: json(v.file) }) })
    return v.file === undefined ? new Plain(String(answer.note)) : answer
  }
  if (scope === 'later') return api.report({ token, kind: 'later', minutes: minutes(), text: body(v) })
  const [kind] = rest
  switch (kind) {
    case 'continue':
    case 'done': return api.report({ token, kind, note: v.note ?? v.text ?? '' })
    case 'return':
    case 'ask': return api.report({ token, kind, text: body(v) })
    case 'wait': return api.report({ token, kind, minutes: minutes(), text: body(v) })
    case 'criteria': return api.report({ token, kind, criteria: json(need(v.file, '--file')) })
    default: return fail('UNKNOWN_COMMAND', 'Use: vf-agent report continue | done | ask | wait | return | criteria')
  }
}
