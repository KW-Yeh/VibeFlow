/*
 * What moves the agents along: messages and goals become jobs, a job becomes a
 * run of one CLI turn, and what comes of it is committed before the next starts.
 * Nothing here is only in memory that a restart would need.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import type { AgentCliId } from '../../core/src/agents'
import { leadOf } from './assignments'
import type { Executor, PermissionAsk, Turn, TurnEvent, TurnOptions, TurnResult } from './executors/types'
import { listFiles, readText, type Paths } from './files'
import { grantFor } from './permissions'
import { MARK_ENV, type RunProcesses } from './processes'
import {
  agentSystemPrompt, CONTINUE, directPrompt, draftPrompt, failedPrompt, isPass, mentionedIn, newest, recordText, roomPrompt, stepPrompt, VERIFY_SCHEMA, VERIFY_SYSTEM, verifyPrompt,
  closePrompt, handIn, SPLIT_SCHEMA, SPLIT_SYSTEM, splitAlone, splitGuide, splitPrompt,
} from './prompts'
import { occupies, pickNext, slotFor } from './queue'
import { addressed, ROUTE_MS, ROUTE_SCHEMA, ROUTE_SYSTEM, routed, routedPlainly, routePrompt, ROUTER, starts, type Reply } from './routing'
import { projectsIn } from './scope'
import { createSplitting } from './splitting'
import type { Draft, Store } from './store'
import {
  directThreadId, GOAL_OVER, goalThreadId, LIMITS, LOBBY, ROOM_LOG, VIBEFLOW,
  type Assignment, type Criterion, type CriterionKind, type CriterionResult, type Decision, type Goal, type GoalLimits, type GoalWait, type Job, type NoticePayload, type PermissionRequest,
  type RunRecord, type ServerAgent, type Source, type Split, type Talk, type ThreadEvent, type ThreadKind,
} from './types'
import { checkFile, judged, numbered, runCheck, sameFailure } from './verify'

/** A room goes on without who takes longer; what it says is still posted. */
const HOLD_MS = 5 * 60_000
/** Told to an agent that starts without a conversation. */
const CONTEXT = 20
const KILL_MS = 5_000
/** VibeFlow's own split has nobody to ask when it hangs. */
const SPLIT_MS = 5 * 60_000
const SPLIT_TRIES = 3
/** A split is handed in through this, in the shared folder where it is not listed. */
const HANDED_IN = '.assignment.json'
const DETAIL_MAX = 2_000
const RESULT_MAX = 600

export type Report =
  | { kind: 'continue'; note: string }
  | { kind: 'done'; note: string }
  | { kind: 'ask'; text: string }
  | { kind: 'wait'; until: number; text: string }
  | { kind: 'return'; text: string }
  | { kind: 'criteria'; items: { kind: CriterionKind; text: string }[] }

export interface EngineDeps {
  store: Store
  paths: Paths
  now(): number
  executors: Record<AgentCliId, Executor>
  autoMode(): boolean
  /** Environment of a run, before what is only its own. */
  env(): Record<string, string>
  library(): Promise<TurnOptions['library'] | null>
  /** Whether `vf-agent` can be called: without it a goal cannot report, so none is started. */
  canReport: boolean
  startedAt(pid: number): Promise<string | undefined>
  endRun(target: RunProcesses): Promise<boolean>
  delta(threadId: string, agentId: string, text: string): void
  notice(payload: NoticePayload): void
  quota(cli: AgentCliId): void
  changed(): void
  /** After every run that may have written its memory, before anything else of that agent starts. */
  wrote(agentId: string): void
  /** Work of another kind, with its own ending. */
  review: { options(job: Job): Promise<Partial<TurnOptions> | null>; done(job: Job, result: TurnResult): void }
  /** `submitted` effects of a run that ended: is there still something to wait for? */
  waitsForFactory(goalId: string): boolean
  /** What a goal's orders came to, and how each of them is told. */
  orders(goalId: string): { pass: boolean; evidence: string; lines: string[] }
  /** How work is split, as shipped. */
  method(): string
  versions(agentId: string): { agent: number; user: number }
}

interface Live {
  token: string
  turn?: Turn
  report?: Report
  /** Every message up to here is in its prompt or was read since. */
  told: number
  /** Messages handed to it while it works, by id. */
  steering: Map<string, number>
  asks: Map<string, PermissionAsk>
  /** Answers that wait until its agent is free again. */
  answers: Map<string, Decision>
  abort: AbortController
  stop?: 'person' | 'limit' | 'instead'
  /** Time it did not work because it waited for the person. */
  waited: number
  waitingSince?: number
  results?: CriterionResult[]
  what?: string
  /** The split it handed in, and how often it was sent back. */
  handed?: string
  refused?: number
}

function fail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code })
}

export type Engine = ReturnType<typeof createEngine>

export function createEngine(deps: EngineDeps) {
  const { store, paths } = deps
  const live = new Map<string, Live>()
  const executing = new Map<string, Promise<void>>()
  let open = false
  let closed = false

  // ---------------------------------------------------------------- what there is

  const agentOf = (id: string) => store.state.agents.find((a) => a.id === id)
  const goalOf = (id: string | undefined) => store.state.goals.find((g) => g.id === id)

  function threadOf(id: string): { id: string; kind: ThreadKind; name: string; members: string[]; goal?: Goal } | null {
    const { agents, rooms, goals } = store.state
    if (id === LOBBY) return { id, kind: 'lobby', name: '全體聊天室', members: agents.map((a) => a.id) }
    const alone = agents.find((a) => directThreadId(a.id) === id)
    if (alone) return { id, kind: 'direct', name: alone.name, members: [alone.id] }
    const goal = goals.find((g) => goalThreadId(g.id) === id)
    if (goal) return { id, kind: 'goal', name: goal.title, members: [goal.agentId], goal }
    const room = rooms.find((r) => r.id === id)
    return room ? { id, kind: 'group', name: room.name, members: room.members.filter((m) => agents.some((a) => a.id === m)) } : null
  }
  const needThread = (id: string) => threadOf(id) ?? fail('UNKNOWN_THREAD', '找不到這個對話')
  const needGoal = (id: string) => goalOf(id) ?? fail('UNKNOWN_GOAL', '找不到這個工作')

  type Message = Extract<ThreadEvent, { type: 'message' }>
  const messages = (threadId: string) => store.events(threadId).filter((e): e is Message => e.type === 'message')
  /** What it has not been told: everyone else's words, and in a room not VibeFlow's notes. */
  function unheard(threadId: string, agentId: string): Message[] {
    const heard = store.state.threads[threadId]?.heard[agentId] ?? 0
    return messages(threadId).filter((m) => m.seq > heard && m.from !== 'note' && m.agentId !== agentId)
  }

  const runIn = (agentId: string, threadId: string) => store.state.runs.find((r) => r.job.agentId === agentId && r.job.threadId === threadId)

  function writeLog(threadId: string): void {
    const thread = threadOf(threadId)
    if (!thread || thread.kind === 'goal') return
    const lines = messages(threadId).slice(-300).map((m) => `## ${m.from === 'person' ? '使用者' : m.from === 'note' ? 'VibeFlow' : m.name}（${new Date(m.at).toISOString()}）\n\n${m.text}\n`)
    const dir = paths.shared(threadId)
    try {
      fs.mkdirSync(dir, { recursive: true })
      const file = path.join(dir, ROOM_LOG)
      // Renamed into place, so it never goes through a link left where it was.
      const tmp = path.join(dir, `.${randomUUID().slice(0, 8)}.tmp`)
      fs.writeFileSync(tmp, `# ${thread.name}的對話記錄\n\n${lines.join('\n')}`)
      fs.renameSync(tmp, file)
    } catch (err) {
      console.error('[agent-server]', err)
    }
  }

  // ---------------------------------------------------------------- jobs

  function enqueue(d: Draft, job: Omit<Job, 'id' | 'at'> & { at?: number }): void {
    const about = (j: Pick<Job, 'split'>) => `${j.split?.closes ?? ''} ${j.split?.returned?.part ?? ''}`
    if (d.state.jobs.some((j) => j.agentId === job.agentId && j.threadId === job.threadId && j.kind === job.kind && about(j) === about(job))) return
    d.state.jobs.push({ id: randomUUID().slice(0, 8), at: deps.now(), ...job })
  }

  const goalIn = (d: Draft, id: string) => d.state.goals.find((g) => g.id === id)

  function setGoal(d: Draft, goal: Goal, status: Goal['status'], reason?: string): void {
    if (goal.status === status && !reason) return
    goal.status = status
    if (status !== 'waiting') delete goal.waiting
    if (GOAL_OVER.includes(status)) goal.endedAt = deps.now()
    else delete goal.endedAt
    d.add(goalThreadId(goal.id), { type: 'goal', status, ...(reason ? { reason } : {}) })
  }

  function goalWaits(d: Draft, goal: Goal, wait: Omit<GoalWait, 'at'>): void {
    goal.waiting = { ...wait, at: deps.now() }
    setGoal(d, goal, 'waiting', wait.reason)
    if (['question', 'permission', 'error'].includes(wait.kind)) notices.push({ goalId: goal.id, title: goal.title, kind: 'waiting', reason: wait.reason })
    if (['question', 'permission', 'error'].includes(wait.kind)) splitting.needs(d, goal, wait.reason)
  }

  function carryOn(d: Draft, goal: Goal, next?: string, kind: 'step' | 'verify' | 'draft' = 'step', level: Job['level'] = 2): void {
    if (next) goal.next = next
    setGoal(d, goal, kind === 'verify' ? 'verifying' : kind === 'draft' ? 'drafting' : goal.startedAt ? 'running' : 'queued')
    enqueue(d, { kind, agentId: goal.agentId, threadId: goalThreadId(goal.id), goalId: goal.id, level, ...(goal.priority ? { priority: true } : {}) })
  }

  /** Told once the commit they belong to is on the disk. */
  let notices: NoticePayload[] = []
  function commit<T>(change: (d: Draft) => T): T {
    notices = []
    const result = store.commit(change)
    const told = notices
    notices = []
    for (const n of told) deps.notice(n)
    deps.changed()
    return result
  }

  function limitReached(goal: Goal, forVerify = false): string | null {
    const { limits, used } = goal
    if (used.activeMs >= limits.activeMs) return `實際執行時間到了上限（${Math.round(limits.activeMs / 60_000)} 分鐘）`
    if (limits.outputTokens && used.outputTokens >= limits.outputTokens) return `輸出 token 到了上限（${limits.outputTokens}）`
    if (forVerify ? used.verifies >= limits.verifies : used.steps >= limits.steps) return forVerify ? `檢查了 ${limits.verifies} 次還沒通過` : `到了 ${limits.steps} 步的上限`
    return null
  }

  function endGoal(d: Draft, goal: Goal, status: 'done' | 'incomplete' | 'stopped', reason?: string): void {
    d.state.jobs = d.state.jobs.filter((j) => j.goalId !== goal.id)
    setGoal(d, goal, status, reason)
    writeReport(goal, reason)
    // A part that is done is one line in its room; the person is told when all of them are.
    if (status === 'incomplete' || (status === 'done' && !goal.assignment)) notices.push({ goalId: goal.id, title: goal.title, kind: status, reason: reason ?? null })
    const heard = d.thread(goalThreadId(goal.id)).heard[goal.agentId] ?? 0
    // Said while it was being checked: it still gets an answer.
    if (status !== 'stopped' && unheardAfter(goalThreadId(goal.id), goal.agentId, heard)) enqueue(d, { kind: 'reply', agentId: goal.agentId, threadId: goalThreadId(goal.id), level: 1 })
    if (status !== 'stopped' && d.state.settings.review) enqueue(d, { kind: 'review', agentId: goal.agentId, threadId: goalThreadId(goal.id), goalId: goal.id, level: 5 })
    splitting.ended(d, goal, reason)
  }

  function writeReport(goal: Goal, reason?: string): void {
    const minutes = Math.round(goal.used.activeMs / 60_000)
    const result = (c: Criterion) => goal.results?.find((r) => r.id === c.id)
    const files = listFiles(paths.work(goal))
    const text = [
      `# ${goal.title}`, '',
      `**結果**：${goal.status === 'done' ? '完成' : goal.status === 'incomplete' ? '未完成' : '已停止'}${reason ? `，${reason}` : ''}`, '',
      ...(goal.note ? [goal.note, ''] : []),
      '## 完成條件', '',
      ...goal.criteria.map((c) => {
        const r = result(c)
        return `- **${c.id} ${r ? (r.pass ? '通過' : '沒通過') : '還沒檢查'}**：${c.text}${r ? `\n  - ${r.evidence.replace(/\n/g, '\n    ')}` : ''}`
      }),
      '', '## 產出的檔案', '', ...(files.length ? files.map((f) => `- ${f}`) : ['（沒有）']),
      '', '## 花費', '', `- ${goal.used.steps} 步、檢查 ${goal.used.verifies} 次、實際執行 ${minutes} 分鐘`, `- 輸入 ${goal.used.inputTokens} token、輸出 ${goal.used.outputTokens} token`, '',
    ].join('\n')
    fs.mkdirSync(path.dirname(paths.report(goal)), { recursive: true })
    fs.writeFileSync(paths.report(goal), text)
  }

  /** Work on a split that is going on already: nobody's talk, so stopping that leaves it. */
  const owed = (j: Job): boolean => Boolean(j.split?.closes || j.split?.returned)
  const apart = (agentId: string): boolean => agentId === ROUTER || agentId === VIBEFLOW

  // ---------------------------------------------------------------- work split among agents

  const splitting = createSplitting({
    now: deps.now, paths, enqueue, threadOf,
    notice: (n) => { notices.push(n) },
    addGoal: (d, o) => addGoal(d, { ...o, limits: { ...d.state.settings.limits, ...(d.state.settings.limits.outputTokens ? {} : { outputTokens: undefined }) } }),
    stopGoal(d, goal, reason) {
      endGoal(d, goal, 'stopped', reason)
      stopped.push(goal.id)
    },
  })
  /** Goals ended inside a commit whose runs are to be stopped after it. */
  const stopped: string[] = []
  function stopRuns(): void {
    for (const id of stopped.splice(0)) for (const run of store.state.runs) if (run.job.goalId === id) stopRun(run.id, 'person')
  }

  const leadIn = (threadId: string): string | null => {
    const thread = threadOf(threadId)
    if (!thread || thread.kind === 'goal') return null
    if (thread.kind === 'direct') return thread.members[0]
    const { agents, rooms, settings } = store.state
    return leadOf(agents.filter((a) => thread.members.includes(a.id)), threadId === LOBBY ? settings.lead : rooms.find((r) => r.id === threadId)?.lead)
  }

  const nameOf = (id: string): string => (id === VIBEFLOW ? 'VibeFlow' : agentOf(id)?.name ?? '')
  const byPerson = (m: Message): boolean => m.from === 'person' && (!m.source || m.source === 'person')

  /** Whether an answer may hand in a split: only to the person's own words, and from who is asked for it. The message, or undefined. */
  function mayAssign(job: Job, told: number): number | undefined {
    const thread = threadOf(job.threadId)
    if (!thread || thread.kind === 'goal' || !deps.canReport) return undefined
    const said = unheard(job.threadId, job.agentId).filter((m) => byPerson(m) && m.seq <= told)
    if (thread.members.length === 1 || leadIn(job.threadId) === job.agentId) return said.at(-1)?.seq
    const named = store.state.threads[job.threadId]?.named?.[job.agentId]
    return said.find((m) => m.seq === named)?.seq
  }

  const draftIn = (threadId: string, instead?: Split['returned']): Assignment | undefined =>
    store.state.assignments.filter((a) => a.threadId === threadId && a.status === 'draft' && a.instead?.id === instead?.id && a.instead?.part === instead?.part).at(-1)

  function guideFor(threadId: string, split?: Split): string {
    const members = store.state.agents.filter((a) => threadOf(threadId)!.members.includes(a.id))
    return splitGuide({
      method: deps.method(), draft: split?.closes ? undefined : draftIn(threadId, split?.returned), nameOf,
      members: members.map((a) => ({ ...a, projects: a.projectPath ? projectsIn(a.projectPath) : [], going: store.state.goals.filter((g) => g.agentId === a.id && !GOAL_OVER.includes(g.status)).length })),
    })
  }

  const handedIn = (threadId: string): string => path.join(paths.shared(threadId), HANDED_IN)

  function splitAbout(split: Split): { returned?: { title: string; why: string } } {
    const part = split.returned && store.state.assignments.find((a) => a.id === split.returned!.id)?.parts.find((p) => p.id === split.returned!.part)
    return part ? { returned: { title: part.title, why: part.returned ?? '' } } : {}
  }

  function closing(id: string, guide: string, file: string | null): string {
    const a = store.state.assignments.find((x) => x.id === id)!
    return closePrompt({
      summary: a.summary, guide, file, asked: a.parts.map((p) => `- ${p.title}：${p.text.replace(/\s+/g, ' ').slice(0, 500)}`).join('\n'),
      parts: a.parts.map((p) => {
        const goal = goalOf(p.goalId)
        return { title: p.title, owner: p.agentId ? nameOf(p.agentId) : '沒有負責人', state: p.cancelled ? '取消了，沒有做' : '完成', ...(goal?.note ? { note: goal.note } : {}), ...(goal ? { report: paths.report(goal) } : {}), orders: p.goalId ? deps.orders(p.goalId).lines : [] }
      }),
    })
  }

  /** Now it is its turn to split, in the room's talk when there is one. */
  function startSplit(d: Draft, threadId: string, talk: Talk | undefined, seq: number): void {
    const by = leadIn(threadId) ?? VIBEFLOW
    if (talk) {
      talk.since = deps.now()
      if (!talk.due.includes(by)) talk.due.push(by)
      if (talk.picked && !talk.picked.includes(by)) talk.picked.push(by)
    }
    enqueue(d, { kind: 'split', agentId: by, threadId, level: 1, split: { seq } })
  }

  /** What VibeFlow's own session answered, when no agent splits the work. */
  function finishSplit(d: Draft, run: RunRecord, result: TurnResult | null, stop: Live['stop']): void {
    const { threadId, split } = run.job as Job & { split: Split }
    const { talk } = d.thread(threadId)
    if (talk) {
      talk.due = talk.due.filter((id) => id !== VIBEFLOW)
      talk.since = deps.now()
      talk.answered = true
    }
    const tell = (text: string) => d.add(threadId, { type: 'message', from: 'note', text })
    const over = () => { if (split.closes) splitting.closed(d, split.closes) }
    if (result?.outcome !== 'done') {
      over()
      if (stop === 'person') return
      const why = !result ? '沒有可以用的 CLI' : result.outcome === 'quota' ? '用量額度已滿' : stop === 'limit' ? '等太久了' : result.error ?? '中斷了'
      return void tell(split.closes ? `總結沒有寫出來：${why}。` : `VibeFlow 沒有分好工作：${why}。再按一次「交辦」，或用 @ 請一個 agent 分工。`)
    }
    const answer = (result.structured ?? {}) as { say?: unknown; parts?: unknown }
    const say = typeof answer.say === 'string' ? answer.say.trim() : ''
    let offered = false
    if (Array.isArray(answer.parts) && answer.parts.length) {
      try {
        splitting.offer(d, splitting.read(d.state.agents, threadId, answer), { threadId, by: VIBEFLOW, seq: split.seq, ...(split.returned ? { instead: split.returned } : {}) })
        offered = true
      } catch (err) {
        const tries = (split.tries ?? 0) + 1
        if (tries < SPLIT_TRIES) {
          if (talk) talk.due.push(VIBEFLOW)
          return enqueue(d, { ...run.job, split: { ...split, tries, problems: (err as Error).message } })
        }
        tell(`VibeFlow 試了 ${tries} 次，分工還是不能用：\n${(err as Error).message}`)
        return over()
      }
    }
    if (say) tell(say)
    else if (!offered && !split.closes) tell('VibeFlow 沒有交出分工，也沒有說原因。再說清楚一點要做什麼，再按一次「交辦」。')
    over()
  }

  function addGoal(d: Draft, o: { agentId: string; text: string; title: string; criteria: { kind: CriterionKind; text: string }[]; limits: GoalLimits; priority?: boolean; trigger?: string; source?: Source; external?: string; level?: Job['level']; assignment?: Goal['assignment'] }): string {
    const id = randomUUID().slice(0, 8)
    const goal: Goal = {
      id, agentId: o.agentId, title: o.title, text: o.text, criteria: numbered(o.criteria), status: o.criteria.length ? 'queued' : 'drafting', limits: o.limits,
      used: { steps: 0, verifies: 0, activeMs: 0, inputTokens: 0, outputTokens: 0 }, grants: [], wakes: 0, createdAt: deps.now(), ...(o.priority ? { priority: true } : {}), ...(o.trigger ? { trigger: o.trigger } : {}), ...(o.assignment ? { assignment: o.assignment } : {}),
    }
    d.state.goals.push(goal)
    const said = d.add(goalThreadId(id), { type: 'message', from: 'person', text: o.text, ...(o.source ?? (o.assignment && 'server') ? { source: o.source ?? 'server' } : {}) })
    // Every prompt of the goal has it already.
    d.thread(goalThreadId(id)).heard[o.agentId] = said.seq
    if (o.external) d.add(goalThreadId(id), { type: 'message', from: 'person', source: 'webhook', text: '這次觸發附帶的內容：', external: o.external })
    d.add(goalThreadId(id), { type: 'goal', status: goal.status })
    enqueue(d, { kind: o.criteria.length ? 'step' : 'draft', agentId: o.agentId, threadId: goalThreadId(id), goalId: id, level: o.level ?? 3, ...(o.priority ? { priority: true } : {}) })
    return id
  }

  // ---------------------------------------------------------------- rooms

  function leaveOut(d: Draft, threadId: string, agentId: string, why?: string): void {
    const talk = d.thread(threadId).talk
    if (talk) {
      talk.due = talk.due.filter((id) => id !== agentId)
      if (!talk.out.includes(agentId)) talk.out.push(agentId)
    }
    d.state.jobs = d.state.jobs.filter((j) => j.agentId !== agentId || j.threadId !== threadId || owed(j))
    // Without a reason it was stopped, which is only worth telling about one that was named.
    const named = d.thread(threadId).named?.[agentId] !== undefined
    if (!why && !named) return
    if (talk) talk.answered = true
    const direct = threadId === directThreadId(agentId)
    const failed = why && `${direct ? '沒有回應' : '沒有加入討論'}：${why}`
    d.add(threadId, { type: 'message', from: 'note', text: `${agentOf(agentId)?.name ?? ''}${named ? `被點名了，但${failed || '還沒回覆就停下了。'}` : failed}` })
  }

  /** They answer in this order, one after another (`held`), so that each knows what was said before it. */
  function beginRound(d: Draft, threadId: string, talk: Talk, who: readonly string[]): void {
    talk.since = deps.now()
    for (const agentId of who) {
      if (talk.picked && !talk.picked.includes(agentId)) talk.picked.push(agentId)
      if (!talk.due.includes(agentId)) talk.due.push(agentId)
      enqueue(d, { kind: 'reply', agentId, threadId, level: 1 })
    }
  }

  /** The next round once nobody holds this one; the talk is over when nobody has anything new to hear. */
  function advance(threadId: string): void {
    const room = threadOf(threadId)
    const talk = store.state.threads[threadId]?.talk
    if (!talk || !room || talk.routing) return
    const blocked = (id: string) => Boolean(runIn(id, threadId)?.waiting)
    const holding = talk.due.filter((id) => (id === VIBEFLOW || room.members.includes(id)) && !blocked(id))
    if (holding.length && deps.now() - talk.since < HOLD_MS) return
    const next = talk.round >= talk.rounds ? [] : room.members.filter((id) => (talk.picked?.includes(id) ?? true) && !talk.out.includes(id) && !talk.due.includes(id) && unheard(threadId, id).length)
    if (!next.length && talk.due.length) return
    commit((d) => {
      const t = d.thread(threadId).talk!
      if (next.length) {
        t.round += 1
        return beginRound(d, threadId, t, next)
      }
      if (!t.answered) d.add(threadId, { type: 'message', from: 'note', text: '這次沒有人回應。' })
      delete d.thread(threadId).talk
    })
    writeLog(threadId)
  }

  const isRoom = (threadId: string) => ['group', 'lobby'].includes(threadOf(threadId)?.kind ?? '')

  /** Deciding who answers is small work: Claude's fastest model when there is a Claude agent in the room. */
  function routerCli(threadId: string): AgentCliId | undefined {
    const members = threadOf(threadId)?.members ?? []
    const clis = members.flatMap((id) => agentOf(id)?.agentCli ?? []).filter((cli) => !store.state.quota[cli])
    return clis.find((cli) => cli === 'claude') ?? clis[0]
  }

  function finishRoute(d: Draft, threadId: string, result: TurnResult | null): void {
    const talk = d.thread(threadId).talk
    // Stopped, or more was said meanwhile and all of it is decided together.
    if (!talk?.routing || d.state.jobs.some((j) => j.kind === 'route' && j.threadId === threadId)) return
    const members = threadOf(threadId)!.members.map((id) => agentOf(id)!)
    const asked = messages(threadId).filter((m) => m.seq >= talk.routing! && m.from === 'person')
    delete talk.routing
    // Only the person is listened to here, so nobody else's words can have work handed out.
    if (result?.outcome === 'done' && starts(result.structured) && deps.canReport && asked.some(byPerson)) return startSplit(d, threadId, talk, asked.filter(byPerson).at(-1)!.seq)
    const picks: Reply[] = (result?.outcome === 'done' ? routed(result.structured, members) : null) ?? routedPlainly(asked.map((m) => m.text).join('\n'), members)
    if (!picks.length && !talk.due.length) {
      talk.answered = true
      d.add(threadId, { type: 'message', from: 'note', text: '這句話看起來不需要回應。要找誰就用 @ 點名。' })
    }
    for (const { id, part } of picks) if (part) (talk.parts ??= {})[id] = part
    beginRound(d, threadId, talk, picks.map((p) => p.id))
  }

  // ---------------------------------------------------------------- a run

  function folders(threadId: string, agent: ServerAgent, goal?: Goal) {
    return { memory: paths.memory(agent), user: paths.user, shared: paths.shared(goal ? directThreadId(agent.id) : threadId), ...(goal ? { work: paths.work(goal) } : {}) }
  }

  /** The rooms an agent is in, whose shared folders it may write. */
  const sharedOf = (agentId: string) => [LOBBY, directThreadId(agentId), ...store.state.rooms.filter((r) => r.members.includes(agentId)).map((r) => r.id)].map((id) => paths.shared(id))

  async function optionsFor(run: RunRecord, l: Live, fresh: boolean): Promise<TurnOptions | null> {
    const { job } = run
    const thread = threadOf(job.threadId)
    if (job.kind === 'route') {
      const talk = store.state.threads[job.threadId]?.talk
      const cli = routerCli(job.threadId)
      if (!thread || !cli || !talk?.routing) return null
      // A folder of its own with nothing in it: what agents wrote in the shared one must not tell it anything.
      const cwd = path.join(paths.dir, ROUTER)
      fs.mkdirSync(cwd, { recursive: true })
      const all = messages(job.threadId).filter((m) => m.from !== 'note')
      return {
        cwd, ...(cli === 'claude' ? { model: 'haiku' } : { effort: 'low' as const }), autoMode: false, env: { ...deps.env(), [MARK_ENV]: run.mark },
        prompt: routePrompt({ members: thread.members.map((id) => agentOf(id)!), draft: Boolean(draftIn(job.threadId)), before: all.filter((m) => m.seq < talk.routing!).slice(-8), asked: all.filter((m) => m.seq >= talk.routing! && m.from === 'person') }),
        systemPrompt: ROUTE_SYSTEM, readDirs: [], writeDirs: [], writeFiles: [], denyDirs: [], readOnly: true, schema: ROUTE_SCHEMA,
      }
    }
    if (job.agentId === VIBEFLOW) {
      const cli = routerCli(job.threadId)
      if (!thread || !cli || !job.split) return null
      const cwd = path.join(paths.dir, ROUTER)
      fs.mkdirSync(cwd, { recursive: true })
      const guide = guideFor(job.threadId, job.split)
      const all = messages(job.threadId).filter((m) => m.from !== 'note').slice(-80)
      return {
        cwd, autoMode: false, env: { ...deps.env(), [MARK_ENV]: run.mark }, systemPrompt: SPLIT_SYSTEM,
        prompt: job.split.closes ? `${closing(job.split.closes, guide, null)}\n\n總結寫在 say。沒有要提出新的分工時，parts 回覆空的清單。` : splitAlone({ messages: all, guide, problems: job.split.problems, ...splitAbout(job.split) }),
        readDirs: [], writeDirs: [], writeFiles: [], denyDirs: [], readOnly: true, schema: SPLIT_SCHEMA,
      }
    }
    const agent = agentOf(job.agentId)
    if (!agent || !thread) return null
    const goal = goalOf(job.goalId) ?? thread.goal
    const f = folders(job.threadId, agent, goal)
    const session = fresh ? undefined : store.state.threads[job.threadId]?.sessions[agent.id]
    const sessionId = session?.cli === agent.agentCli ? session.id : undefined
    const cwd = goal ? paths.work(goal) : paths.agent(agent)
    const shared = sharedOf(agent.id)
    for (const dir of [cwd, path.dirname(f.memory), ...shared]) fs.mkdirSync(dir, { recursive: true })
    if (agent.projectPath && !fs.existsSync(agent.projectPath)) fail('NO_PROJECT', `找不到它可以使用的資料夾 ${agent.projectPath}，請先在設定裡改掉`)
    const common = {
      cwd, model: agent.model, effort: agent.effort, autoMode: deps.autoMode(),
      env: { ...deps.env(), [MARK_ENV]: run.mark, VIBEFLOW_AGENT_RUN: l.token },
    }
    if (job.kind === 'review') {
      const o = await deps.review.options(job)
      return o && { ...common, prompt: '', systemPrompt: '', readDirs: [], writeDirs: [], writeFiles: [], denyDirs: [], readOnly: true, ...o }
    }
    if (job.kind === 'verify') {
      const open = goal!.criteria.filter((c) => c.kind === 'judge')
      return { ...common, prompt: verifyPrompt(goal!, open, cwd), systemPrompt: VERIFY_SYSTEM, readDirs: agent.projectPath ? [agent.projectPath] : [], writeDirs: [], writeFiles: [], denyDirs: [], readOnly: true, schema: VERIFY_SCHEMA }
    }
    const library = (await deps.library()) ?? undefined
    const systemPrompt = [library?.promptText.trim(), agentSystemPrompt(agent, f, deps.canReport)].filter(Boolean).join('\n\n')
    const said = unheard(job.threadId, agent.id)
    l.told = Math.max(l.told, store.last(job.threadId).message)
    const again = Boolean(job.trigger === 'again')
    const isFresh = !sessionId
    let prompt: string
    const may = job.kind === 'reply' && mayAssign(job, l.told) !== undefined
    if (job.kind === 'draft') prompt = draftPrompt(goal!, said)
    else if (job.kind === 'split') {
      const guide = guideFor(job.threadId, job.split)
      const file = handedIn(job.threadId)
      prompt = job.split!.closes
        ? [...(isFresh ? ['先讀你的記憶。', ''] : []), closing(job.split!.closes, guide, file), ...(said.length ? ['', '## 你還沒看過的對話', newest(said).text] : []), '', '你這一輪最後的回覆會原樣貼到對話裡。'].join('\n')
        : splitPrompt({ messages: isFresh ? messages(job.threadId).filter((m) => m.from !== 'note').slice(-80) : said, fresh: isFresh, again, guide, file, ...splitAbout(job.split!) })
    } else if (job.kind === 'step') {
      prompt = stepPrompt({
        goal: goal!, first: !goal!.used.steps, fresh: isFresh, messages: said, files: isFresh ? listFiles(cwd) : [],
        recent: isFresh ? recordText(store.events(job.threadId), 8_000) : '', canReport: deps.canReport, projectPath: agent.projectPath,
      })
    } else if (thread.kind === 'direct' || thread.kind === 'goal') {
      const before = isFresh ? messages(job.threadId).filter((m) => m.from !== 'note' && !said.includes(m)).slice(-CONTEXT) : []
      prompt = directPrompt({ messages: said, before, fresh: isFresh, again, canReport: deps.canReport, mayAssign: may })
    } else {
      const talk = store.state.threads[job.threadId]?.talk
      const members = store.state.agents.filter((a) => thread.members.includes(a.id))
      const all = messages(job.threadId).filter((m) => m.from !== 'note')
      prompt = roomPrompt({ room: thread.name, shared: paths.shared(job.threadId), self: agent, members, messages: isFresh ? all.slice(-CONTEXT) : said, round: talk?.round ?? 1, rounds: talk?.rounds ?? 1, fresh: isFresh, ...(talk?.round === 1 ? { part: talk.parts?.[agent.id] } : {}), mustReply: store.state.threads[job.threadId]?.named?.[agent.id] !== undefined, mayAssign: may })
    }
    // A conversation keeps the instructions it began with, so what changed since is said.
    const known = session && store.state.threads[job.threadId].heard[`${agent.id}~profile`]
    const profile = profileOf(systemPrompt)
    if (sessionId && known !== undefined && known !== profile) prompt = `你的設定改過了，從現在起以這份為準：\n\n${systemPrompt}\n\n---\n\n${prompt}`
    return {
      ...common, prompt, systemPrompt, ...(sessionId ? { sessionId } : {}),
      readDirs: [...(agent.projectPath ? [agent.projectPath] : []), paths.dir],
      writeDirs: [...(goal ? [cwd] : []), ...shared],
      writeFiles: [f.memory],
      denyDirs: agent.projectPath ? [agent.projectPath] : [],
      library,
    }
  }
  const profileOf = (text: string): number => Number.parseInt(createHash('sha256').update(text).digest('hex').slice(0, 12), 16)

  function onEvent(run: RunRecord, l: Live, e: TurnEvent): void {
    if (closed) return
    const { threadId, agentId, goalId } = run.job
    // It says nothing to anyone: only what comes of it counts.
    if (apart(run.job.agentId) && e.type !== 'process') return
    switch (e.type) {
      case 'process':
        void deps.startedAt(e.pid).then((pidStarted) => {
          if (live.has(run.id)) commit((d) => Object.assign(d.state.runs.find((r) => r.id === run.id) ?? {}, { pid: e.pid, ...(pidStarted ? { pidStarted } : {}) }))
        }).catch(() => {})
        return
      case 'session':
        if (run.job.kind !== 'verify' && run.job.kind !== 'review') {
          const cli = agentOf(agentId)?.agentCli
          if (cli && store.state.threads[threadId]?.sessions[agentId]?.id !== e.id) commit((d) => { d.thread(threadId).sessions[agentId] = { cli, id: e.id } })
        }
        return
      case 'delta':
        if (run.job.kind !== 'verify' && run.job.kind !== 'review') deps.delta(threadId, agentId, e.text)
        return
      case 'said':
        l.what = e.text
        store.log(threadId, { type: 'said', runId: run.id, text: e.text })
        return deps.changed()
      case 'tool':
        l.what = `${e.name}：${e.text.split('\n')[0]}`
        store.log(threadId, { type: 'tool', runId: run.id, name: e.name, text: e.text.slice(0, DETAIL_MAX) })
        return deps.changed()
      case 'tool-result': {
        let full: string | undefined
        if (e.text.length > RESULT_MAX) {
          full = `${randomUUID().slice(0, 12)}.txt`
          fs.mkdirSync(paths.outputs(threadId), { recursive: true })
          fs.writeFileSync(path.join(paths.outputs(threadId), full), e.text)
        }
        return store.log(threadId, { type: 'tool-result', runId: run.id, text: e.text.slice(0, RESULT_MAX), ...(e.failed ? { failed: true } : {}), ...(full ? { full } : {}) })
      }
      case 'steered': {
        const seq = l.steering.get(e.id)
        l.steering.delete(e.id)
        if (seq) l.told = Math.max(l.told, seq)
        return
      }
      case 'permission': {
        const { key, scope } = grantFor(e.ask)
        if (goalOf(goalId)?.grants.includes(key)) {
          l.turn?.answer(e.ask.id, 'once')
          return
        }
        l.asks.set(e.ask.id, e.ask)
        const request: PermissionRequest = { id: `${run.id}.${e.ask.id}`, tool: e.ask.tool, text: e.ask.text, scope }
        l.waitingSince ??= deps.now()
        commit((d) => {
          d.state.runs.find((r) => r.id === run.id)!.waiting ??= request
          d.add(threadId, { type: 'permission', runId: run.id, request })
          const goal = goalId && goalIn(d, goalId)
          if (goal && goal.waiting?.kind !== 'permission') goalWaits(d, goal, { kind: 'permission', reason: `要你確認 ${e.ask.tool}：${e.ask.text.split('\n')[0].slice(0, 200)}`, request })
        })
        advance(threadId)
        return pump()
      }
      case 'permission-gone':
        if (l.asks.delete(e.id)) settled(run.id, `${run.id}.${e.id}`)
    }
  }

  /** One request is over: the run works again, or goes on to wait for the next one. */
  function settled(runId: string, requestId: string, decision?: Decision): void {
    const l = live.get(runId)
    const record = store.state.runs.find((r) => r.id === runId)
    if (!l || !record) return
    const open = [...l.asks.values()].filter((a) => `${runId}.${a.id}` !== requestId && !l.answers.has(a.id))
    commit((d) => {
      const run = d.state.runs.find((r) => r.id === runId)!
      const next = open[0]
      if (next) run.waiting = { id: `${runId}.${next.id}`, tool: next.tool, text: next.text, scope: grantFor(next).scope }
      else delete run.waiting
      if (decision) d.add(run.job.threadId, { type: 'permission-answered', runId, requestId, decision })
      const goal = run.job.goalId && goalIn(d, run.job.goalId)
      if (!goal || goal.waiting?.kind !== 'permission') return
      if (run.waiting) goal.waiting = { ...goal.waiting, request: run.waiting, reason: `要你確認 ${run.waiting.tool}：${run.waiting.text.split('\n')[0].slice(0, 200)}` }
      else setGoal(d, goal, run.job.kind === 'draft' ? 'drafting' : 'running')
    })
    if (!open.length && l.waitingSince !== undefined) {
      l.waited += deps.now() - l.waitingSince
      l.waitingSince = undefined
    }
  }

  /** Hands over answers whose agent is not at something else now. */
  function deliverAnswers(): void {
    for (const [runId, l] of live) {
      if (!l.answers.size) continue
      const run = store.state.runs.find((r) => r.id === runId)
      if (!run) continue
      const others = store.state.runs.filter((r) => r.id !== runId)
      if (others.some((r) => occupies(r) && r.job.agentId === run.job.agentId) || !slotFor(1, others, store.state.settings.maxRunning)) continue
      for (const [askId, decision] of [...l.answers]) {
        l.answers.delete(askId)
        l.asks.delete(askId)
        l.turn?.answer(askId, decision)
        settled(runId, `${runId}.${askId}`, decision)
      }
    }
  }

  async function takeTurn(run: RunRecord, l: Live): Promise<TurnResult | null> {
    for (const fresh of [false, true]) {
      const options = await optionsFor(run, l, fresh)
      if (!options) return null
      if (l.stop || closed) return { outcome: 'interrupted', text: '', usage: { input: 0, output: 0 } }
      const cli = apart(run.job.agentId) ? routerCli(run.job.threadId)! : agentOf(run.job.agentId)!.agentCli
      if (options.systemPrompt && !options.readOnly) {
        const profile = profileOf(options.systemPrompt)
        if (store.state.threads[run.job.threadId]?.heard[`${run.job.agentId}~profile`] !== profile) commit((d) => { d.thread(run.job.threadId).heard[`${run.job.agentId}~profile`] = profile })
      }
      // The turn's own events may come before start() has returned.
      const early: TurnEvent[] = []
      const turn = deps.executors[cli].start(options, (e) => (l.turn ? onEvent(run, l, e) : early.push(e)))
      l.turn = turn
      for (const e of early) onEvent(run, l, e)
      if (l.stop) turn.interrupt()
      const result = await turn.done
      if (!result.lostSession || fresh || !options.sessionId) return result
      l.turn = undefined
    }
    return null
  }

  async function verify(run: RunRecord, l: Live): Promise<TurnResult | null> {
    const goal = goalOf(run.job.goalId)
    if (!goal) return null
    const work = paths.work(goal)
    fs.mkdirSync(work, { recursive: true })
    const results: CriterionResult[] = []
    const note = (c: Criterion, r: { pass: boolean; evidence: string }) => results.push({ id: c.id, ...r, ...(!r.pass && sameFailure(goal, c.id, r.evidence) ? { again: true } : {}) })
    for (const c of goal.criteria.filter((x) => x.kind === 'file')) note(c, checkFile(work, c.text))
    for (const c of goal.criteria.filter((x) => x.kind === 'command')) {
      if (l.stop || closed) break
      l.what = `檢查：${c.text}`
      note(c, await runCheck(c.text, work, { ...deps.env(), [MARK_ENV]: run.mark }, () => {}, l.abort.signal))
    }
    for (const c of goal.criteria.filter((x) => x.kind === 'orders')) note(c, deps.orders(goal.id))
    const usage = { input: 0, output: 0 }
    if (l.stop || closed) return { outcome: 'interrupted', text: '', usage }
    const open = goal.criteria.filter((c) => c.kind === 'judge')
    let result: TurnResult = { outcome: 'done', text: '', usage }
    if (open.length && results.every((r) => r.pass)) {
      l.what = '由另一個人檢查成果'
      const turn = await takeTurn(run, l)
      if (!turn || turn.outcome !== 'done') return turn
      const answers = judged(open, turn.structured, goal)
      if (!answers) return { ...turn, outcome: 'error', error: '檢查者沒有交出結果' }
      results.push(...answers)
      result = turn
    } else for (const c of open) results.push({ id: c.id, pass: false, evidence: '其他條件還沒通過，這一條先不檢查' })
    l.results = goal.criteria.flatMap((c) => results.find((r) => r.id === c.id) ?? [])
    return result
  }

  async function execute(run: RunRecord): Promise<void> {
    const l = live.get(run.id)!
    let result: TurnResult | null
    try {
      result = run.job.kind === 'verify' ? await verify(run, l) : await takeTurn(run, l)
    } catch (err) {
      result = { outcome: 'error', text: '', usage: { input: 0, output: 0 }, error: (err as Error).message }
    }
    const record = store.state.runs.find((r) => r.id === run.id) ?? run
    const clean = await deps.endRun(record).catch(() => false)
    live.delete(run.id)
    // The run stays in the state: the next host picks it up from there.
    if (closed) return
    if (l.waitingSince !== undefined) l.waited += deps.now() - l.waitingSince
    const active = Math.max(0, deps.now() - run.startedAt - l.waited)
    if (!['verify', 'review', 'route'].includes(run.job.kind)) deps.wrote(run.job.agentId)
    finish(run, l, result, active, clean)
    writeLog(run.job.threadId)
    if (threadOf(run.job.threadId)) advance(run.job.threadId)
    deps.changed()
    pump()
  }

  function begin(job: Job): void {
    const run: RunRecord = { id: randomUUID().slice(0, 12), job, mark: randomUUID(), startedAt: deps.now() }
    live.set(run.id, { token: `${run.id}.${randomUUID()}`, told: 0, steering: new Map(), asks: new Map(), answers: new Map(), abort: new AbortController(), waited: 0 })
    commit((d) => {
      d.state.jobs = d.state.jobs.filter((j) => j.id !== job.id)
      d.state.runs.push(run)
      const goal = job.goalId && goalIn(d, job.goalId)
      if (goal && job.kind === 'step') {
        if (!goal.startedAt) {
          goal.startedAt = deps.now()
          goal.memory = deps.versions(goal.agentId)
        }
        setGoal(d, goal, 'running')
      }
      if (threadOf(job.threadId)) d.add(job.threadId, { type: 'run-started', runId: run.id, agentId: job.agentId, what: job.kind })
    })
    const work = execute(run).catch((err: unknown) => console.error('[agent-server]', err))
    executing.set(run.id, work)
    void work.finally(() => executing.delete(run.id))
  }

  // ---------------------------------------------------------------- what comes of a run

  function finish(run: RunRecord, l: Live, result: TurnResult | null, active: number, clean: boolean): void {
    const { job } = run
    const agent = agentOf(job.agentId)
    if (result?.outcome === 'quota' && agent) {
      commit((d) => { d.state.quota[agent.agentCli] ??= { since: deps.now(), ...(result.resetsAt ? { resetsAt: result.resetsAt } : {}) } })
      deps.quota(agent.agentCli)
    }
    if (job.kind === 'route' && threadOf(job.threadId)) {
      commit((d) => {
        d.state.runs = d.state.runs.filter((r) => r.id !== run.id)
        d.add(job.threadId, { type: 'run-ended', runId: run.id, outcome: result?.outcome ?? 'interrupted', ...(result?.error ? { detail: result.error.slice(0, 500) } : {}) })
        finishRoute(d, job.threadId, result)
      })
      return
    }
    if (job.agentId === VIBEFLOW && threadOf(job.threadId)) {
      commit((d) => {
        d.state.runs = d.state.runs.filter((r) => r.id !== run.id)
        d.add(job.threadId, { type: 'run-ended', runId: run.id, outcome: result?.outcome ?? 'interrupted', ...(result?.error ? { detail: result.error.slice(0, 500) } : {}) })
        finishSplit(d, run, result, l.stop)
      })
      return
    }
    if (!threadOf(job.threadId) || !agent) {
      commit((d) => { d.state.runs = d.state.runs.filter((r) => r.id !== run.id) })
      return
    }
    const outcome = result?.outcome ?? 'interrupted'
    if (job.kind === 'review') {
      commit((d) => {
        d.state.runs = d.state.runs.filter((r) => r.id !== run.id)
        d.add(job.threadId, { type: 'run-ended', runId: run.id, outcome, ...(result?.error ? { detail: result.error.slice(0, 500) } : {}) })
        // The person's work goes first; what was learned from can still be looked at later.
        if (outcome === 'quota') enqueue(d, { ...job })
      })
      if (result?.outcome === 'done') deps.review.done(job, result)
      return
    }
    commit((d) => {
      d.state.runs = d.state.runs.filter((r) => r.id !== run.id)
      d.add(job.threadId, { type: 'run-ended', runId: run.id, outcome, ...(result?.error ? { detail: result.error.slice(0, 500) } : {}) })
      const thread = d.thread(job.threadId)
      const goal = job.goalId ? goalIn(d, job.goalId) : undefined
      if (goal && result) {
        goal.used.activeMs += active
        goal.used.inputTokens += result.usage.input
        goal.used.outputTokens += result.usage.output
      }
      if (result && outcome !== 'quota' && outcome !== 'error' && job.kind !== 'verify') thread.heard[agent.id] = Math.max(thread.heard[agent.id] ?? 0, l.told)
      if (goal && job.kind !== 'reply') return finishGoal(d, goal, run, l, result, clean)
      finishReply(d, run, l, result, clean, agent)
    })
  }

  function say(d: Draft, threadId: string, agent: ServerAgent, text: string): void {
    d.add(threadId, { type: 'message', from: 'agent', agentId: agent.id, name: agent.name, text })
    const a = d.state.agents.find((x) => x.id === agent.id)
    if (a) a.updatedAt = Math.max(a.updatedAt, a.createdAt)
  }

  function finishReply(d: Draft, run: RunRecord, l: Live, result: TurnResult | null, clean: boolean, agent: ServerAgent): void {
    const { threadId } = run.job
    const thread = threadOf(threadId)!
    const state = d.thread(threadId)
    const group = thread.kind === 'group' || thread.kind === 'lobby'
    // Spoken to again while it was at this one: its next turn is still to come.
    const more = d.state.jobs.some((j) => (j.kind === 'reply' || j.kind === 'split') && j.agentId === agent.id && j.threadId === threadId)
    const { split } = run.job
    if (state.talk) {
      if (!more) state.talk.due = state.talk.due.filter((id) => id !== agent.id)
      // The next one's time starts now.
      state.talk.since = deps.now()
    }
    // Written or not, it is not tried for ever.
    if (split?.closes && result?.outcome !== 'quota') splitting.closed(d, split.closes)
    if (!thread.members.includes(agent.id)) return
    if (!clean) return leaveOut(d, threadId, agent.id, '它啟動的指令沒有辦法結束，請先在工作管理員裡處理')
    if (result?.outcome === 'quota') {
      if (owed(run.job)) return enqueue(d, { ...run.job, trigger: 'again' })
      if (group) return leaveOut(d, threadId, agent.id, '用量額度已滿')
      return enqueue(d, { ...run.job, trigger: 'again' })
    }
    if (!result || result.outcome === 'error') {
      // Told once is enough: asking again could fail the same way for ever.
      state.heard[agent.id] = Math.max(state.heard[agent.id] ?? 0, l.told)
      return leaveOut(d, threadId, agent.id, result?.error ?? '沒有開始')
    }
    if (result.outcome === 'interrupted' && l.stop === 'person') return leaveOut(d, threadId, agent.id)
    const text = result.outcome === 'done' ? result.text.trim() : ''
    const passed = group && isPass(text)
    // One begun before it was named does not answer that.
    const asked = state.named?.[agent.id]
    if (asked !== undefined && l.told >= asked) {
      delete state.named![agent.id]
      if (!text || passed) {
        if (state.talk) state.talk.answered = true
        d.add(threadId, { type: 'message', from: 'note', text: `${agent.name}被點名了，但${passed ? '回了略過' : '沒有回覆'}。` })
      }
    }
    if (text && !passed) {
      if (state.talk) state.talk.answered = true
      say(d, threadId, agent, text)
      // Asked by it with an `@`, one who was not part of this yet joins; whoever is hears it next round anyway.
      const { talk } = state
      if (group && talk?.picked) beginRound(d, threadId, talk, mentionedIn(text, thread.members.map((id) => agentOf(id)!)).map((a) => a.id).filter((id) => id !== agent.id && !talk.picked!.includes(id) && !talk.out.includes(id)))
    } else if (split && !l.handed) {
      if (state.talk) state.talk.answered = true
      d.add(threadId, { type: 'message', from: 'note', text: split.closes ? `${agent.name}沒有寫總結。` : `${agent.name}沒有交出分工，也沒有說原因。再說一次要做什麼，或用 @ 請別人分工。` })
    } else if (l.handed) {
      if (state.talk) state.talk.answered = true
    } else if (!group && result.outcome === 'done') d.add(threadId, { type: 'message', from: 'note', text: `${agent.name}這次沒有回應。` })
    // Said while it was finishing, or instead of what it was at.
    if (!group) d.state.jobs = d.state.jobs.filter((j) => j.threadId !== threadId || j.kind !== 'reply')
    if (!group && unheardAfter(threadId, agent.id, state.heard[agent.id] ?? 0)) enqueue(d, { kind: 'reply', agentId: agent.id, threadId, level: 1 })
  }

  const unheardAfter = (threadId: string, agentId: string, heard: number) => messages(threadId).some((m) => m.seq > heard && m.from !== 'note' && m.agentId !== agentId)

  function finishGoal(d: Draft, goal: Goal, run: RunRecord, l: Live, result: TurnResult | null, clean: boolean): void {
    const { kind, threadId } = run.job
    const redo = kind as 'step' | 'verify' | 'draft'
    const agent = agentOf(goal.agentId)!
    if (kind === 'step' && result) goal.used.steps += 1
    if (result?.text.trim() && kind !== 'verify') say(d, threadId, agent, result.text.trim())
    if (GOAL_OVER.includes(goal.status)) return
    if (!clean) return goalWaits(d, goal, { kind: 'error', redo, reason: '它啟動的指令沒有辦法結束。請先結束那個程序，再按繼續；在那之前繼續做可能會互相干擾' })
    const heard = d.thread(threadId).heard[goal.agentId] ?? 0
    const more = unheardAfter(threadId, goal.agentId, heard)
    delete goal.next
    if (!result || result.outcome === 'interrupted') {
      if (l.stop === 'limit') return endGoal(d, goal, 'incomplete', limitReached(goal) ?? '到了上限')
      if (l.stop === 'person') return goalWaits(d, goal, { kind: 'question', redo, reason: '你停下了它。說接下來要怎麼做，或按繼續' })
      return carryOn(d, goal, more ? undefined : CONTINUE.crashed, redo)
    }
    if (result.outcome === 'quota') {
      goal.next = CONTINUE.quota
      enqueue(d, { ...run.job, level: 2 })
      return goalWaits(d, goal, { kind: 'quota', redo, reason: '用量額度已滿，恢復後會自動繼續', ...(result.resetsAt ? { until: result.resetsAt } : {}) })
    }
    if (result.outcome === 'error') {
      goal.next = CONTINUE.error
      const twice = goal.failed === true
      goal.failed = true
      if (!twice) return carryOn(d, goal, undefined, redo)
      delete goal.failed
      return goalWaits(d, goal, { kind: 'error', redo, reason: `連續兩次執行失敗：${(result.error ?? '').slice(0, 500)}` })
    }
    delete goal.failed
    if (kind === 'draft') return finishDraft(d, goal, l, more)
    if (kind === 'verify') return finishVerify(d, goal, l.results ?? [])
    finishStep(d, goal, l.report, more)
  }

  function finishDraft(d: Draft, goal: Goal, l: Live, more: boolean): void {
    if (l.report?.kind === 'criteria') goal.criteria = numbered(l.report.items)
    if (more) return carryOn(d, goal, undefined, 'draft', 1)
    if (l.report?.kind !== 'criteria') return goalWaits(d, goal, { kind: 'question', redo: 'draft', reason: '它沒有交出完成條件。你可以自己寫，或告訴它要怎麼判斷完成' })
    setGoal(d, goal, 'draft')
    notices.push({ goalId: goal.id, title: goal.title, kind: 'waiting', reason: '完成條件寫好了，等你確認' })
  }

  function finishStep(d: Draft, goal: Goal, report: Report | undefined, more: boolean): void {
    const note = report && 'note' in report ? report.note : undefined
    if (note) goal.note = note
    d.add(goalThreadId(goal.id), { type: 'checkpoint', steps: goal.used.steps, ...(note ? { note } : {}) })
    if (report?.kind === 'return' && !more) {
      const at = splitting.partOf(d, goal)
      if (at) at.p.returned = report.text
      return endGoal(d, goal, 'stopped', `退回給分工的人：${report.text}`)
    }
    // Only the factory can say whether it is done, and it has not finished.
    const early = report?.kind === 'done' && goal.criteria.some((c) => c.kind === 'orders') && deps.waitsForFactory(goal.id)
    if (report?.kind === 'done' && !more && !early) {
      const over = limitReached(goal, true)
      return over ? endGoal(d, goal, 'incomplete', over) : carryOn(d, goal, undefined, 'verify')
    }
    if (report?.kind === 'wait' && !more) {
      goal.wakes += 1
      if (goal.wakes > LIMITS.wakes) return goalWaits(d, goal, { kind: 'question', reason: `它連續 ${LIMITS.wakes} 次要求稍後再做，沒有進展。還要繼續等嗎？（${report.text}）` })
      return goalWaits(d, goal, { kind: 'time', reason: report.text, until: report.until })
    }
    if (report?.kind === 'ask' && !more) return goalWaits(d, goal, { kind: 'question', reason: report.text })
    const over = limitReached(goal)
    if (over) return endGoal(d, goal, 'incomplete', over)
    if (deps.waitsForFactory(goal.id) && !more && report?.kind !== 'continue') return goalWaits(d, goal, { kind: 'factory', reason: '等工廠做完' })
    if (!report && !more) {
      if (goal.nudged) {
        delete goal.nudged
        return goalWaits(d, goal, { kind: 'question', reason: '它停下來了，但沒有說明狀態。看看它最後說了什麼，再告訴它怎麼做' })
      }
      goal.nudged = true
      return carryOn(d, goal, CONTINUE.nudge)
    }
    delete goal.nudged
    // Its own place in the line, so that two goals do not take turns step by step.
    carryOn(d, goal)
  }

  function finishVerify(d: Draft, goal: Goal, results: CriterionResult[]): void {
    goal.used.verifies += 1
    goal.results = results
    d.add(goalThreadId(goal.id), { type: 'verdict', round: goal.used.verifies, results })
    const passed = results.length > 0 && results.every((r) => r.pass)
    goal.firstPass ??= passed
    if (passed) return endGoal(d, goal, 'done')
    const stuck = results.find((r) => r.again)
    const failed = failedPrompt(results, goal.criteria)
    if (stuck) {
      goal.next = failed
      return goalWaits(d, goal, { kind: 'question', reason: `${stuck.id} 連續兩次因為同樣的原因沒通過：${stuck.evidence.slice(0, 500)}` })
    }
    const over = limitReached(goal, true) ?? limitReached(goal)
    if (over) return endGoal(d, goal, 'incomplete', over)
    carryOn(d, goal, failed)
  }

  // ---------------------------------------------------------------- the pump

  function held(job: Job): boolean {
    if (apart(job.agentId)) return false
    // One at a time in a room, so nobody says what another is just saying.
    if (['reply', 'split'].includes(job.kind) && isRoom(job.threadId) && store.state.runs.some((r) => r.job.threadId === job.threadId && ['reply', 'split'].includes(r.job.kind) && occupies(r) && deps.now() - r.startedAt < HOLD_MS)) return true
    const agent = agentOf(job.agentId)
    if (!agent) return true
    if (store.state.quota[agent.agentCli]) return true
    return Object.values(store.state.threads).some((t) => t.takeover?.agentId === agent.id)
  }

  function pump(): void {
    if (!open || closed) return
    deliverAnswers()
    for (;;) {
      const { jobs, runs, settings } = store.state
      const job = pickNext({ jobs, runs, now: deps.now(), maxRunning: settings.maxRunning, held })
      if (!job) break
      begin(job)
    }
    deps.changed()
  }

  /** On the host's clock: what only time brings about. */
  function tick(): void {
    if (!open || closed) return
    const now = deps.now()
    for (const run of store.state.runs) {
      if (apart(run.job.agentId) && now - run.startedAt >= (run.job.kind === 'route' ? ROUTE_MS : SPLIT_MS)) stopRun(run.id, 'limit')
      const l = live.get(run.id)
      const goal = goalOf(run.job.goalId)
      if (!l || !goal || run.job.kind === 'review' || run.waiting) continue
      if (goal.used.activeMs + now - run.startedAt - l.waited >= goal.limits.activeMs) stopRun(run.id, 'limit')
    }
    const due = store.state.goals.filter((g) => g.status === 'waiting' && g.waiting?.kind === 'time' && (g.waiting.until ?? 0) <= now)
    if (due.length) {
      commit((d) => {
        for (const { id } of due) carryOn(d, goalIn(d, id)!, CONTINUE.time)
      })
    }
    for (const [id, t] of Object.entries(store.state.threads)) if (t.talk) advance(id)
    pump()
  }

  function stopRun(runId: string, why: NonNullable<Live['stop']>): void {
    const l = live.get(runId)
    if (!l || l.stop) return
    l.stop = why
    l.abort.abort()
    l.turn?.interrupt()
    setTimeout(() => {
      const run = store.state.runs.find((r) => r.id === runId)
      if (live.get(runId) === l && run) void deps.endRun(run).catch(() => {})
    }, KILL_MS).unref?.()
  }

  // ---------------------------------------------------------------- after a restart

  async function recover(): Promise<void> {
    await Promise.all(store.state.runs.map(async (run) => {
      const clean = await deps.endRun(run).catch(() => false)
      if (closed) return
      commit((d) => {
        d.state.runs = d.state.runs.filter((r) => r.id !== run.id)
        const { job } = run
        const thread = threadOf(job.threadId)
        if (thread && apart(job.agentId)) return enqueue(d, { ...job })
        if (!thread || !agentOf(job.agentId)) return
        d.add(job.threadId, { type: 'run-ended', runId: run.id, outcome: 'interrupted', detail: 'VibeFlow 重新啟動' })
        const goal = job.goalId ? goalIn(d, job.goalId) : undefined
        if (goal && job.kind !== 'reply' && job.kind !== 'review' && job.kind !== 'route' && job.kind !== 'split') {
          if (GOAL_OVER.includes(goal.status)) return
          if (!clean) return goalWaits(d, goal, { kind: 'error', redo: job.kind, reason: 'VibeFlow 重新啟動時，它先前啟動的指令沒有辦法結束。請先結束那個程序，再按繼續' })
          // What was to be said first is still to be said.
          return carryOn(d, goal, job.kind === 'step' ? [CONTINUE.crashed, goal.next].filter(Boolean).join('\n\n') : undefined, job.kind)
        }
        if (!clean) return leaveOut(d, job.threadId, job.agentId, 'VibeFlow 重新啟動時，它先前啟動的指令沒有辦法結束')
        // Its card is there: only the sentence that goes with it was lost.
        if (job.split && !job.split.closes && d.state.assignments.some((a) => a.by === job.agentId && a.createdAt >= run.startedAt && a.threadId === job.threadId)) {
          const { talk } = d.thread(job.threadId)
          if (talk) Object.assign(talk, { due: talk.due.filter((id) => id !== job.agentId), answered: true })
          return
        }
        enqueue(d, { ...job, trigger: 'again' })
      })
    }))
  }

  return {
    threadOf, needThread, needGoal, agentOf, unheard, messages, writeLog, commit, enqueue, carryOn, setGoal, goalWaits, advance, pump, tick, live, goalIn,

    async start(): Promise<void> {
      await recover()
      if (closed) return
      open = true
      tick()
    },

    /** Leaves its runs in the state for the next host, and nothing of them running. */
    async stop(): Promise<void> {
      closed = true
      for (const l of live.values()) {
        l.abort.abort()
        l.turn?.interrupt()
      }
      await Promise.all(store.state.runs.map((run) => deps.endRun(run).catch(() => false)))
      await Promise.race([Promise.all(executing.values()), new Promise((resolve) => setTimeout(resolve, 3_000).unref?.())])
    },

    post(threadId: string, text: string, o: { rounds?: number; mode?: 'steer' | 'queue' | 'instead'; source?: Source; external?: string; level?: Job['level']; /** In a room: who it is for, when that is known. */ to?: string; /** The person wants the work handed out: nobody decides that first. */ assign?: boolean; also?(d: Draft, seq: number): void } = {}): number {
      const thread = needThread(threadId)
      if (!thread.members.length) fail('EMPTY_ROOM', '這個聊天室裡還沒有 agent')
      if (o.assign && thread.goal) fail('INVALID_REQUEST', '請在聊天室或單獨的對話裡交辦')
      if (o.assign && !deps.canReport) fail('NO_CLI', '找不到 vibeflow 指令，agent 沒有辦法回報進度，所以不能交辦工作')
      const personal = !o.source || o.source === 'person'
      const goal = thread.goal
      const group = thread.kind === 'group' || thread.kind === 'lobby'
      const level = o.level ?? (personal ? 1 : 4)
      const seq = commit((d) => {
        const message = d.add(threadId, { type: 'message', from: 'person', text, ...(personal ? {} : { source: o.source }), ...(o.external ? { external: o.external } : {}) })
        const state = d.thread(threadId)
        if (personal) state.wakes = 0
        if (group) {
          const before = state.talk
          // Asked earlier and not begun yet: they still answer.
          const due = before?.due.filter((id) => d.state.jobs.some((j) => j.kind === 'reply' && j.agentId === id && j.threadId === threadId)) ?? []
          const talk: Talk = { round: 1, rounds: Math.min(Math.max(1, o.rounds ?? 1), LIMITS.rounds), since: deps.now(), answered: false, due, out: [], picked: [...due], ...(before?.routing ? { routing: before.routing } : {}) }
          state.talk = talk
          const members = d.state.agents.filter((x) => thread.members.includes(x.id))
          // Only words of the person's own oblige anyone to answer.
          const said = personal || o.source === 'schedule' ? addressed(text, members) : null
          if (o.assign) startSplit(d, threadId, talk, message.seq)
          for (const a of o.assign ? [] : said?.named ?? []) (state.named ??= {})[a.id] = message.seq
          const who = o.to && thread.members.includes(o.to) ? [o.to] : said ? said.who.map((a) => a.id) : members.length === 1 ? [members[0].id] : null
          if (o.assign) delete talk.routing
          else if (who) beginRound(d, threadId, talk, who)
          else {
            talk.routing ??= message.seq
            enqueue(d, { kind: 'route', agentId: ROUTER, threadId, level: 1 })
          }
        } else if (goal) {
          const g = goalIn(d, goal.id)!
          if (personal) g.wakes = 0
          if (g.status === 'draft' || (g.status === 'waiting' && g.waiting?.redo === 'draft')) carryOn(d, g, undefined, 'draft', 1)
          else if (g.status === 'waiting' && ['question', 'time', 'error'].includes(g.waiting!.kind)) carryOn(d, g, undefined, 'step', personal ? 1 : 2)
          else if (GOAL_OVER.includes(g.status) || (g.status === 'waiting' && g.waiting?.kind === 'factory')) enqueue(d, { kind: 'reply', agentId: g.agentId, threadId, level })
        } else if (o.assign) startSplit(d, threadId, undefined, message.seq)
        else enqueue(d, { kind: 'reply', agentId: thread.members[0], threadId, level })
        o.also?.(d, message.seq)
        return message.seq
      })
      writeLog(threadId)
      const run = group ? undefined : runIn(thread.members[0], threadId)
      const l = run && live.get(run.id)
      if (run && l && run.job.kind !== 'verify' && run.job.kind !== 'review') {
        if (o.mode === 'instead') stopRun(run.id, 'instead')
        else if (o.mode !== 'queue' && !o.assign && personal && l.turn) {
          const id = randomUUID()
          // With what was left for later before it: being told the last means having been told all.
          const upTo = Math.max(l.told, ...l.steering.values())
          const untold = unheard(threadId, run.job.agentId).filter((m) => m.seq > upTo)
          l.steering.set(id, seq)
          // Not taken: it stays unheard, and the next turn begins with it.
          void l.turn.steer(id, untold.map((m) => m.text).join('\n\n')).then((taken) => taken || l.steering.delete(id)).catch(() => l.steering.delete(id))
        }
      }
      pump()
      return seq
    },

    /** Its answer goes in when the agent is free; the first one counts. */
    answer(requestId: string, decision: Decision): void {
      const [runId, askId] = [requestId.slice(0, requestId.indexOf('.')), requestId.slice(requestId.indexOf('.') + 1)]
      const l = live.get(runId)
      const ask = l?.asks.get(askId)
      if (!l || !ask || l.answers.has(askId)) fail('ALREADY_SETTLED', '這個請求已經處理過了')
      const goalId = store.state.runs.find((r) => r.id === runId)?.job.goalId
      if (decision === 'goal') {
        if (!goalId) fail('INVALID_REQUEST', '只有工作可以允許之後的同類動作')
        commit((d) => {
          const { key } = grantFor(ask)
          const goal = goalIn(d, goalId!)
          if (goal && !goal.grants.includes(key)) goal.grants.push(key)
        })
      }
      l.answers.set(askId, decision)
      pump()
    },

    createGoal(o: { agentId: string; text: string; title: string; criteria: { kind: CriterionKind; text: string }[]; limits: GoalLimits; priority?: boolean; trigger?: string; source?: Source; external?: string; level?: Job['level']; also?(d: Draft): void }): string {
      if (!deps.canReport) fail('NO_CLI', '找不到 vibeflow 指令，agent 沒有辦法回報進度，所以不能開始工作')
      const id = commit((d) => {
        const made = addGoal(d, o)
        o.also?.(d)
        return made
      })
      pump()
      return id
    },

    /** The person says what counts as done: starts a goal, or has one that ran be checked again by the new list. */
    setCriteria(id: string, criteria: { kind: CriterionKind; text: string }[]): void {
      const goal = needGoal(id)
      // Not the person's to leave out by accident: it is not in their list.
      const own = goal.criteria.filter((c) => c.kind === 'orders').map(({ kind, text }) => ({ kind, text }))
      criteria = [...criteria, ...own]
      if (!criteria.length) fail('INVALID_REQUEST', '至少要有一個完成條件')
      commit((d) => {
        const g = goalIn(d, id)!
        const same = JSON.stringify(g.criteria.map(({ kind, text }) => ({ kind, text }))) === JSON.stringify(criteria)
        g.criteria = numbered(criteria)
        if (!same) delete g.results
        d.state.jobs = d.state.jobs.filter((j) => j.goalId !== id || j.kind !== 'draft')
        const begun = Boolean(g.startedAt)
        if (['drafting', 'draft'].includes(goal.status) || goal.waiting?.redo === 'draft') carryOn(d, g, undefined, 'step', 3)
        else if (!same && begun && !['queued'].includes(goal.status)) {
          const next = `使用者改了完成條件，以這份為準：\n\n${g.criteria.map((c) => `- ${c.id}：${c.text}`).join('\n')}`
          if (GOAL_OVER.includes(goal.status) || goal.status === 'waiting') carryOn(d, g, next)
          else g.next = [g.next, next].filter(Boolean).join('\n\n')
        }
      })
      const run = store.state.runs.find((r) => r.job.goalId === id && ['draft', 'verify'].includes(r.job.kind))
      // A check by the old list says nothing about the new one.
      if (run) stopRun(run.id, 'instead')
      pump()
    },

    resumeGoal(id: string, limits?: Partial<GoalLimits>): void {
      const goal = needGoal(id)
      if (limits) commit((d) => { Object.assign(goalIn(d, id)!.limits, limits) })
      if (goal.status === 'done' || !(goal.status === 'waiting' || GOAL_OVER.includes(goal.status))) {
        if (limits) return
        fail('NOT_WAITING', '這個工作沒有停下來')
      }
      if (goal.waiting?.kind === 'permission') fail('NOT_WAITING', '它在等你確認權限，先回答那個請求')
      if (!goal.criteria.length && goal.waiting?.redo !== 'draft') fail('NOT_WAITING', '還沒有完成條件')
      const now = goalOf(id)!
      const over = limitReached(now) ?? (now.used.verifies >= now.limits.verifies ? limitReached(now, true) : null)
      if (over) fail('LIMIT_REACHED', `${over}，先提高上限再繼續`)
      commit((d) => {
        const g = goalIn(d, id)!
        g.wakes = 0
        carryOn(d, g, g.next ?? (GOAL_OVER.includes(goal.status) ? (g.results?.some((r) => !r.pass) ? `${CONTINUE.raised}\n\n${failedPrompt(g.results, g.criteria)}` : CONTINUE.raised) : undefined), goal.waiting?.redo ?? 'step')
      })
      pump()
    },

    stopGoal(id: string): void {
      const goal = needGoal(id)
      if (GOAL_OVER.includes(goal.status)) return
      commit((d) => endGoal(d, goalIn(d, id)!, 'stopped'))
      for (const run of store.state.runs) if (run.job.goalId === id) stopRun(run.id, 'person')
      pump()
    },

    /** Stops what it is at; what waits in line for it goes too. */
    stopAgent(agentId: string): void {
      commit((d) => {
        for (const job of d.state.jobs.filter((j) => j.agentId === agentId && (j.kind === 'reply' || (j.kind === 'split' && !owed(j))))) leaveOut(d, job.threadId, agentId)
      })
      for (const run of store.state.runs) if (run.job.agentId === agentId) stopRun(run.id, 'person')
      pump()
    },

    /** Before something is deleted: its jobs are gone and nothing of its runs is left. */
    async clear(match: (job: Job) => boolean): Promise<void> {
      commit((d) => { d.state.jobs = d.state.jobs.filter((j) => !match(j)) })
      const runs = store.state.runs.filter((r) => match(r.job))
      await Promise.all(runs.map(async (run) => {
        stopRun(run.id, 'person')
        const clean = await deps.endRun(run).catch(() => false)
        if (!clean) fail('STILL_RUNNING', '它啟動的指令沒有辦法結束，請先結束那個程序')
        await executing.get(run.id)
      }))
      commit((d) => { d.state.jobs = d.state.jobs.filter((j) => !match(j)) })
    },

    /** What `vf-agent assign` hands in. Without anything it tells how to. */
    handInSplit(run: RunRecord, value: unknown): string {
      const { job } = run
      const l = live.get(run.id)!
      const seq = job.split?.seq ?? (job.kind === 'reply' ? mayAssign(job, l.told) : undefined)
      if (seq === undefined) fail('NOT_ALLOWED', '只有使用者要開始做、而且輪到你分工時，才能交出分工')
      if (value === undefined) return [guideFor(job.threadId, job.split), '', handIn(handedIn(job.threadId)), '', '還有沒決定、又會影響做法的事，就不要交出分工，直接在回覆裡問清楚。'].join('\n')
      if ((l.refused ?? 0) >= SPLIT_TRIES) fail('TOO_MANY', '已經試了好幾次。不要再試，在回覆裡說明卡在哪裡')
      try {
        const split = splitting.read(store.state.agents, job.threadId, value)
        commit((d) => {
          l.handed = splitting.offer(d, split, { threadId: job.threadId, by: job.agentId, seq: seq!, ...(job.split?.returned ? { instead: job.split.returned } : {}), ...(l.handed ? { again: l.handed } : {}) }).id
        })
        return '分工卡已經出現在對話裡，等使用者確認。用一兩句話說你怎麼分，然後結束這一輪。'
      } catch (err) {
        l.refused = (l.refused ?? 0) + 1
        return fail('INVALID_SPLIT', `這份分工不能用，還沒有給使用者看：\n${(err as Error).message}${l.refused >= SPLIT_TRIES ? '\n\n已經試了好幾次。不要再試，在回覆裡說明卡在哪裡。' : ''}`)
      }
    },

    /** What the person does with a split, told to the rest of the engine. */
    assign<T>(change: (d: Draft, s: typeof splitting) => T): T {
      const result = commit((d) => change(d, splitting))
      stopRuns()
      pump()
      return result
    },

    leadIn,
    splitting,

    /** Ends the discussion; who is speaking may finish. */
    stopTalk(threadId: string): void {
      needThread(threadId)
      commit((d) => {
        const t = d.thread(threadId)
        d.state.jobs = d.state.jobs.filter((j) => j.threadId !== threadId || (j.kind !== 'reply' && j.kind !== 'route' && (j.kind !== 'split' || owed(j))))
        delete t.named
        if (!t.talk) return
        // Nobody joins any more, whoever the one still speaking asks.
        t.talk = { ...t.talk, rounds: t.talk.round, due: t.talk.due.filter((id) => runIn(id, threadId)), out: [...(threadOf(threadId)?.members ?? [])], answered: true }
        delete t.talk.routing
      })
      for (const who of [ROUTER, VIBEFLOW]) {
        const deciding = runIn(who, threadId)
        if (deciding && !owed(deciding.job)) stopRun(deciding.id, 'person')
      }
      advance(threadId)
      pump()
    },

    limitGone(cli: AgentCliId): void {
      commit((d) => {
        delete d.state.quota[cli]
        for (const g of d.state.goals) if (g.waiting?.kind === 'quota' && agentOf(g.agentId)?.agentCli === cli) setGoal(d, g, g.waiting.redo === 'verify' ? 'verifying' : g.waiting.redo === 'draft' ? 'drafting' : 'running')
      })
      pump()
    },

    /** The run a report's token belongs to, while it runs. */
    runOf(token: unknown): { run: RunRecord; report(r: Report): void } {
      for (const [id, l] of live) {
        const run = store.state.runs.find((r) => r.id === id)
        if (run && l.token === token && !l.stop) return { run, report: (r) => { l.report = r } }
      }
      return fail('RUN_OVER', '這一輪已經結束，不能再回報')
    },

    plan(goalId: string, text: string): void {
      commit((d) => {
        const goal = goalIn(d, goalId)
        if (!goal) return
        goal.plan = text
        d.add(goalThreadId(goalId), { type: 'plan', text })
      })
      deps.changed()
    },

    saysNow: (runId: string) => live.get(runId)?.what,
    readReport: (id: string) => readText(paths.report(needGoal(id))),
  }
}
