/*
 * The Agent Server (docs/features/agent-server): what the frontends can ask of
 * it, and what comes in on the clock. It runs inside the VibeFlow host, which
 * gives it everything of the outside as `AgentServerDeps`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { AgentCliId } from '../../core/src/agents'
import { assignmentView } from './assignments'
import { createHeartbeat, type HeartbeatClock } from '../../core/src/heartbeat'
import { createEngine, type EngineDeps, type Report } from './engine'
import { createPaths, listFiles, readText, removeFolder } from './files'
import { moveHabitat } from './from-habitat'
import { action, criteria, fail, invalid, limits, line, profile, record, text, when, whole } from './input'
import { createMemory, NEW_MEMORY, USER } from './memory'
import { REVIEW_SCHEMA, REVIEW_SYSTEM, recordText, reviewPrompt } from './prompts'
import { gist, proposalsFrom } from './review'
import { addShared, deleteShared, listShared, readBase64, readShared } from './shared'
import { isWithin, projectFor } from './scope'
import { createStore, isId, writeDurable, type Draft } from './store'
import { nextCron } from './triggers'
import {
  directThreadId, GOAL_OVER, goalThreadId, LIMITS, LOBBY, takeoverKey,
  type AgentView, type Effect, type FactoryOrder, type Goal, type MemoryStat, type NoticePayload, type OrderView, type Schedule, type ServerAgent, type ServerSnapshot, type ThreadEvent, type ThreadView, type TriggerAction,
} from './types'

/** Later than this and the time was missed: the computer slept or VibeFlow was not running. */
const LATE_MS = 5 * 60_000
const KEEP_DETAIL_MS = 30 * 24 * 3600_000
const QUOTA_MS = 15 * 60_000
const DELTA_MS = 80
const CHANGED_MS = 60

export interface FactoryPort {
  /** `origin` is the order's own number: the same one never makes a second order. */
  submit(order: { origin: string; text: string; projectPath: string }): Promise<{ id: string }>
  /** Where an order stands; null = not there, or not any more. */
  find(origin: string): FactoryOrder | null
  /** What came of one that is over, in words. */
  result(origin: string): string
}

export interface TerminalPort {
  /** Opens the agent's own conversation in a terminal session of that key. */
  open(key: string, agent: ServerAgent, sessionId: string, cwd: string, dirs: { read: string[]; write: string[] }, ended: () => void): Promise<void>
  /** One a host before this one opened is still there, and is followed again. */
  resume(key: string, cwd: string, ended: () => void): Promise<boolean>
  alive(key: string): Promise<boolean>
  close(key: string): Promise<void>
}

export interface AgentServerDeps extends Pick<EngineDeps, 'executors' | 'autoMode' | 'env' | 'library' | 'startedAt' | 'endRun'> {
  dir: string
  now(): number
  clock?: HeartbeatClock
  emit(channel: string, payload: unknown): void
  /** How the agents' own command is run, or null when there is no CLI to call. */
  cli: { node: string; args: string[] } | null
  probe(cli: AgentCliId): Promise<boolean>
  factory?: FactoryPort
  terminal?: TerminalPort
  /** The store whose habitat agents are taken over at the first start, and how one still running is ended. */
  habitat?: { storeDir: string; endSession(key: string): Promise<void> }
  keepAwake?(on: boolean): void
  /** How work is split among agents, as shipped (builtin-roles). */
  assigning?(): string
  saveSkill?(name: string, description: string, body: string): void
}

const hash = (secret: string) => createHash('sha256').update(secret).digest('hex')

/** `vf-agent`, first on the PATH of every run. */
export function writeWrappers(bin: string, { node, args }: { node: string; args: string[] }): void {
  const quote = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
  const sh = `#!/bin/sh\nexec ${[node, ...args].map(quote).join(' ')} agent "$@"\n`
  const cmd = `@echo off\r\n${[node, ...args].map((s) => `"${s.replace(/%/g, '%%')}"`).join(' ')} agent %*\r\n`
  for (const [name, body] of [['vf-agent', sh], ['vf-agent.cmd', cmd]]) {
    const file = path.join(bin, name)
    if (readText(file) !== body) writeDurable(file, body)
    fs.chmodSync(file, 0o755)
  }
}

export type AgentServer = ReturnType<typeof createAgentServer>

export function createAgentServer(deps: AgentServerDeps) {
  const paths = createPaths(deps.dir)
  const store = createStore(deps.dir, { now: deps.now, onEvent: (threadId, event) => deps.emit('agentServer:event', { threadId, event }) })
  const memory = createMemory(paths, deps.now)
  let closed = false

  // ---------------------------------------------------------------- telling the frontends

  let changing: ReturnType<typeof setTimeout> | null = null
  let sent = ''
  function changed(): void {
    if (closed || changing) return
    changing = setTimeout(() => {
      changing = null
      if (closed) return
      const next = snapshot()
      const json = JSON.stringify(next)
      if (json === sent) return
      sent = json
      deps.keepAwake?.(next.running > 0)
      deps.emit('agentServer:changed', next)
    }, CHANGED_MS)
    changing.unref?.()
  }

  const deltas = new Map<string, { threadId: string; agentId: string; text: string }>()
  let sending: ReturnType<typeof setTimeout> | null = null
  function delta(threadId: string, agentId: string, said: string): void {
    const key = `${threadId} ${agentId}`
    deltas.set(key, { threadId, agentId, text: (deltas.get(key)?.text ?? '') + said })
    sending ??= setTimeout(() => {
      sending = null
      for (const d of deltas.values()) deps.emit('agentServer:delta', d)
      deltas.clear()
    }, DELTA_MS)
  }

  // ---------------------------------------------------------------- the engine

  const engine = createEngine({
    store, paths, now: deps.now, executors: deps.executors, autoMode: deps.autoMode, library: deps.library, startedAt: deps.startedAt, endRun: deps.endRun,
    canReport: Boolean(deps.cli),
    env() {
      const env = deps.env()
      if (!deps.cli) return env
      writeWrappers(paths.bin, deps.cli)
      const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH'
      return { ...env, [key]: [paths.bin, env[key]].filter(Boolean).join(path.delimiter) }
    },
    delta,
    notice: (payload: NoticePayload) => deps.emit('agentServer:notify', payload),
    quota: () => heartbeat.sync(),
    changed,
    wrote(agentId) {
      const agent = store.state.agents.find((a) => a.id === agentId)
      const why = agent && memory.settle(agent)
      if (why) engine.commit((d) => d.add(directThreadId(agentId), { type: 'message', from: 'note', text: `${agent.name}寫進記憶的內容${why}，已經還原成上一個版本。` }))
    },
    versions: (agentId) => ({ agent: memory.latest(store.state.agents.find((a) => a.id === agentId)!), user: memory.latest(USER) }),
    waitsForFactory: (goalId) => store.state.effects.some((e) => e.goalId === goalId && e.status !== 'settled'),
    orders: ordersOf,
    method: () => deps.assigning?.() ?? '',
    review: {
      async options(job) {
        const goal = store.state.goals.find((g) => g.id === job.goalId)
        const agent = store.state.agents.find((a) => a.id === job.agentId)
        if (!goal || !agent) return null
        const prompt = reviewPrompt({ goal, record: recordText(store.events(goalThreadId(goal.id))), memory: memory.read(agent), user: memory.read(USER), rejected: store.state.rejected.slice(-30) })
        return { prompt, systemPrompt: REVIEW_SYSTEM, schema: REVIEW_SCHEMA }
      },
      done(job, result) {
        const goal = store.state.goals.find((g) => g.id === job.goalId)
        if (!goal) return
        const { rejected, proposals } = store.state
        const made = proposalsFrom({ structured: result.structured, goal, events: store.events(goalThreadId(goal.id)), rejected, open: proposals, now: deps.now() })
        if (made.length) engine.commit((d) => d.state.proposals.push(...made))
      },
    },
  })

  const heartbeat = createHeartbeat({
    ...(deps.clock ? { clock: deps.clock } : {}),
    waiting: () => (Object.entries(store.state.quota) as [AgentCliId, { since: number; resetsAt?: number; nextProbeAt?: number }][]).map(([agent, q]) => ({ taskId: agent, wait: { agent, phase: 'run' as const, ...q } })),
    probe: deps.probe,
    resume: async (cli) => {
      engine.limitGone(cli as AgentCliId)
      return 'done'
    },
    reschedule: (cli, nextProbeAt) => engine.commit((d) => { Object.assign(d.state.quota[cli as AgentCliId] ?? {}, { nextProbeAt }) }),
    intervalMs: () => QUOTA_MS,
  })

  // ---------------------------------------------------------------- lookups

  const needAgent = (id: unknown) => store.state.agents.find((a) => a.id === id) ?? fail('UNKNOWN_AGENT', '找不到這個 agent')
  const needThread = (id: unknown) => engine.needThread(typeof id === 'string' ? id : '')
  const needGoal = (id: unknown) => engine.needGoal(typeof id === 'string' ? id : '')
  const needRoom = (id: unknown) => store.state.rooms.find((r) => r.id === id) ?? fail('UNKNOWN_ROOM', '只能更改或刪除自己建立的聊天室')
  const needSchedule = (id: unknown) => store.state.schedules.find((s) => s.id === id) ?? fail('UNKNOWN_SCHEDULE', '找不到這個排程')
  const needHook = (id: unknown) => store.state.hooks.find((h) => h.id === id) ?? fail('UNKNOWN_HOOK', '找不到這個 webhook')
  const needProposal = (id: unknown) => store.state.proposals.find((p) => p.id === id) ?? fail('ALREADY_SETTLED', '這個提案已經處理過了')
  const owner = (id: unknown) => (id === USER ? USER : needAgent(id))
  const known = { agent: (id: unknown) => needAgent(id).id, thread: (id: unknown) => needThread(id).id }
  const titleOf = (said: string) => {
    const first = said.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
    return first.length > 60 ? `${first.slice(0, 60)}…` : first
  }
  const fullLimits = (given: ReturnType<typeof limits>) => {
    const merged = { ...store.state.settings.limits, ...given }
    if (!merged.outputTokens) delete merged.outputTokens
    return merged
  }

  // ---------------------------------------------------------------- what a frontend sees

  function agentView(agent: ServerAgent): AgentView {
    const { state } = store
    const taken = Object.entries(state.threads).find(([, t]) => t.takeover?.agentId === agent.id)
    const runs = state.runs.filter((r) => r.job.agentId === agent.id)
    const working = runs.find((r) => !r.waiting)
    const asks = runs.find((r) => r.waiting)
    const goal = state.goals.find((g) => g.agentId === agent.id && ((g.status === 'waiting' && ['question', 'permission', 'error'].includes(g.waiting!.kind)) || g.status === 'draft'))
    const what = working && engine.saysNow(working.id)
    const say = (said: string | undefined) => (said ? { line: said.replace(/\s+/g, ' ').slice(0, 160) } : {})
    return {
      ...agent,
      canTakeOver: Boolean(deps.terminal) && agent.agentCli === 'claude' && Boolean(state.threads[directThreadId(agent.id)]?.sessions[agent.id]),
      ...(taken ? { status: 'terminal', line: '對話在終端機裡', threadId: taken[0] }
        : working ? { status: 'working', ...say(what), threadId: working.job.threadId }
        : asks ? { status: 'waiting', ...say(`要你確認 ${asks.waiting!.tool}：${asks.waiting!.text}`), threadId: asks.job.threadId }
        : goal ? { status: 'waiting', ...say(goal.waiting?.reason ?? '完成條件寫好了，等你確認'), threadId: goalThreadId(goal.id) }
        : { status: 'idle', ...(state.quota[agent.agentCli] ? { line: '用量額度已滿，恢復後自動繼續' } : {}) }),
    }
  }

  function leadView(id: string, kind: ThreadView['kind']): Pick<ThreadView, 'lead'> {
    const agentId = kind === 'group' || kind === 'lobby' ? engine.leadIn(id) : null
    if (!agentId) return {}
    return { lead: { agentId, set: agentId === (id === LOBBY ? store.state.settings.lead : store.state.rooms.find((r) => r.id === id)?.lead) } }
  }

  function threadView(id: string): ThreadView {
    const t = engine.threadOf(id)!
    const kept = store.state.threads[id]
    const { message, broken } = store.last(id)
    const waiting = store.state.runs.flatMap((r) => (r.job.threadId === id && r.waiting ? [{ agentId: r.job.agentId, request: r.waiting }] : []))
    const busy = new Set([...store.state.runs.map((r) => r.job), ...store.state.jobs].filter((j) => j.threadId === id && j.kind !== 'review').map((j) => j.agentId))
    const splitting = [...store.state.runs.map((r) => r.job), ...store.state.jobs].find((j) => j.threadId === id && j.kind === 'split')
    return {
      id, name: t.name, kind: t.kind, members: t.members, revision: message, talking: t.members.filter((m) => busy.has(m)),
      ...(kept?.talk ? { talk: { round: kept.talk.round, rounds: kept.talk.rounds, ...(kept.talk.routing ? { routing: true as const } : {}) } } : {}),
      ...(kept?.takeover ? { takeover: kept.takeover } : {}),
      ...(broken ? { broken: `這個對話的記錄損壞，不能再新增內容（${broken}）` } : {}),
      ...(waiting.length ? { waiting } : {}),
      ...leadView(id, t.kind),
      ...(splitting ? { splitting: splitting.agentId } : {}),
    }
  }

  /** How a goal's orders came out. One that failed is made up for only by one that says it replaces it. */
  function ordersOf(goalId: string): { pass: boolean; evidence: string; lines: string[] } {
    const mine = orderViews().filter((o) => o.goalId === goalId).reverse().map((o) => ({ ...o, status: store.state.effects.find((e) => e.id === o.id)?.last?.outcome ?? o.status }))
    const replaced = new Set(store.state.effects.flatMap((e) => (e.goalId === goalId && e.replaces ? [e.replaces] : [])))
    const word = { sending: '還沒送到', going: '還在進行', waiting: '等使用者處理', done: '完成', stopped: '沒有完成，被停止，或 PR 沒有合併', gone: '已從工廠刪除' }
    const lines = mine.map((o) => `${o.title}：${word[o.status]}${replaced.has(o.id) ? '（已重送）' : ''}${o.items.flatMap((i) => (i.pr ? [`，${i.pr.url}`] : [])).join('')}`)
    const counted = mine.filter((o) => !replaced.has(o.id))
    return { pass: counted.length > 0 && counted.every((o) => o.status === 'done'), evidence: lines.length ? lines.join('\n') : '還沒有送出任何工廠訂單', lines }
  }

  /** Who sent it. Before that was kept, only the record of its run tells. */
  function senderOf(e: Effect): string | undefined {
    if (e.agentId) return e.agentId
    const started = store.events(e.threadId).find((x) => x.type === 'run-started' && x.runId === e.runId)
    return started?.type === 'run-started' ? started.agentId : store.state.goals.find((g) => g.id === e.goalId)?.agentId
  }

  function orderViews(): OrderView[] {
    return store.state.effects.slice(-LIMITS.ordersShown).reverse().flatMap((e): OrderView[] => {
      const agentId = senderOf(e)
      if (!agentId || !store.state.agents.some((a) => a.id === agentId)) return []
      const now = e.status === 'started' ? null : deps.factory?.find(e.id) ?? null
      const order = now ?? e.last
      // What it ended as is kept: a task deleted later changes nothing about it.
      const outcome = e.last?.outcome ?? now?.outcome
      return [{
        id: e.id, agentId, threadId: e.threadId, ...(e.goalId ? { goalId: e.goalId } : {}), title: order?.title ?? titleOf(e.text), projectPath: e.projectPath, at: e.at,
        status: e.status === 'started' ? 'sending' : !now ? 'gone' : outcome ?? (now.items.some((i) => i.waits) ? 'waiting' : 'going'),
        items: order?.items ?? [],
      }]
    })
  }

  function snapshot(): ServerSnapshot {
    const { state } = store
    const judged = state.goals.filter((g) => g.firstPass !== undefined)
    return {
      agents: state.agents.map(agentView),
      threads: [LOBBY, ...state.rooms.map((r) => r.id), ...state.agents.map((a) => directThreadId(a.id)), ...state.goals.map((g) => goalThreadId(g.id))].map(threadView),
      goals: state.goals, orders: orderViews(), assignments: state.assignments.map((a) => assignmentView(a, (id) => state.goals.find((g) => g.id === id))).reverse(), schedules: state.schedules, hooks: state.hooks.map(({ secretHash: _secret, ...h }) => h), proposals: state.proposals,
      settings: state.settings, quota: state.quota, running: state.runs.length, queued: state.jobs.length,
      firstPass: { passed: judged.filter((g) => g.firstPass).length, judged: judged.length },
    }
  }

  // ---------------------------------------------------------------- triggers

  /** Does it in the same write as `also`, so it is neither lost nor done twice. Answers why not. */
  function fire(what: TriggerAction, trigger: string, source: 'schedule' | 'webhook', note: string, external: string | undefined, also: (d: Draft, seq?: number) => void): string | null {
    const said = note ? `${what.text}\n\n（${note}）` : what.text
    const given = external === undefined ? {} : { external }
    if (what.kind === 'goal') {
      if (!store.state.agents.some((a) => a.id === what.agentId)) return '負責的 agent 已經刪除'
      if (store.state.goals.some((g) => g.trigger === trigger && !GOAL_OVER.includes(g.status))) return '上一次的工作還沒做完，這次略過'
      if (store.state.goals.length >= LIMITS.goals) return `工作已經有 ${LIMITS.goals} 個，請先刪除不需要的`
      engine.createGoal({ agentId: what.agentId, text: said, title: titleOf(what.text), criteria: what.criteria, limits: fullLimits({}), trigger, source, ...given, level: 4, also })
      return null
    }
    const thread = engine.threadOf(what.threadId)
    if (!thread?.members.length) return '對話已經刪除，或裡面沒有 agent'
    engine.post(what.threadId, said, { source, ...given, ...(what.rounds ? { rounds: what.rounds } : {}), also: (d, seq) => also(d, seq) })
    return null
  }

  function stillAnswering(s: Schedule): boolean {
    if (s.action.kind !== 'say' || !s.lastSeq) return false
    const thread = engine.threadOf(s.action.threadId)
    const kept = store.state.threads[s.action.threadId]
    if (!thread) return false
    return thread.kind === 'direct' || thread.kind === 'goal' ? thread.members.some((m) => (kept?.heard[m] ?? 0) < s.lastSeq!) : Boolean(kept?.talk)
  }

  function runSchedule(s: Schedule, now: number): void {
    const late = now - (s.nextAt ?? now) > LATE_MS
    const nextAt = s.when.kind === 'cron' ? nextCron(s.when.cron, s.when.timezone, now) ?? undefined : undefined
    const settle = (lastNote: string | undefined, d: Draft, seq?: number) => {
      // What an agent planned is over once it was said; the person's own stays to be seen.
      if (s.when.kind === 'once' && s.by === 'agent' && !lastNote) {
        d.state.schedules = d.state.schedules.filter((x) => x.id !== s.id)
        return
      }
      const mine = d.state.schedules.find((x) => x.id === s.id)
      if (!mine) return
      Object.assign(mine, { nextAt, lastAt: now, lastNote, enabled: nextAt !== undefined && mine.enabled, ...(seq ? { lastSeq: seq } : {}) })
    }
    const why = late && s.missed === 'skip' ? '錯過了時間，依設定略過'
      : stillAnswering(s) ? '上一次還沒回應完，這次略過'
      : fire(s.action, `schedule:${s.id}`, 'schedule', late ? `原本的時間是 ${new Date(s.nextAt!).toLocaleString('zh-TW', { ...(s.when.kind === 'cron' ? { timeZone: s.when.timezone } : {}) })}，當時 VibeFlow 沒有在執行` : '', undefined, (d, seq) => settle(undefined, d, seq))
    if (why) engine.commit((d) => settle(why, d))
  }

  const calls = new Map<string, number[]>()
  /** What a program on this computer sent to a webhook's address. */
  function hook(id: string, secret: string, body: string): { status: number; text: string } {
    const found = isId(id) ? store.state.hooks.find((h) => h.id === id) : undefined
    const right = found && secret && timingSafeEqual(Buffer.from(hash(secret)), Buffer.from(found.secretHash))
    // One answer for both, so ids cannot be tried out.
    if (!found || !right) return { status: 401, text: 'Unknown webhook or wrong secret' }
    if (!found.enabled) return { status: 403, text: 'This webhook is turned off' }
    if (Buffer.byteLength(body) > LIMITS.hookBytes) return { status: 413, text: 'Too large' }
    const now = deps.now()
    const recent = (calls.get(id) ?? []).filter((at) => now - at < 60_000)
    if (recent.length >= LIMITS.hookPerMinute) return { status: 429, text: 'Too many requests' }
    calls.set(id, [...recent, now])
    try {
      const mark = (d: Draft, lastNote?: string) => Object.assign(d.state.hooks.find((h) => h.id === id) ?? {}, { lastAt: now, lastNote })
      const why = fire(found.action, `hook:${id}`, 'webhook', '', body, (d) => mark(d))
      if (!why) return { status: 202, text: 'Accepted' }
      engine.commit((d) => mark(d, why))
      return { status: 409, text: why }
    } catch (err) {
      return { status: 500, text: (err as Error).message }
    }
  }

  // ---------------------------------------------------------------- the factory

  /** Told to the thread that sent it, and the agent goes on. */
  function settleOrder(e: Effect, factoryId: string, said: string, last?: FactoryOrder): void {
    const also = (d: Draft) => {
      const mine = d.state.effects.find((x) => x.id === e.id)
      if (mine) Object.assign(mine, { status: 'settled', factoryId, ...(last ? { last } : {}) })
      if (engine.threadOf(e.threadId)) d.add(e.threadId, { type: 'effect', effectId: e.id, what: '工廠', status: 'done', detail: said.slice(0, 2_000), link: { kind: 'factory', id: factoryId } })
    }
    const goal = store.state.goals.find((g) => g.id === e.goalId)
    if (!engine.threadOf(e.threadId) || (goal && GOAL_OVER.includes(goal.status))) return engine.commit(also)
    // In a room it is for the one who sent it.
    const to = senderOf(e)
    const again = goal?.criteria.some((c) => c.kind === 'orders') && last?.outcome !== 'done' ? `這張沒有做完，所以這一項還不算完成。要重做就再送一張，並加上 \`--replaces ${factoryId || e.id}\`；不該重做就用 ask 問使用者。` : ''
    engine.post(e.threadId, `你交給工廠的工作結束了（專案：${path.basename(e.projectPath)}）。${again}`, {
      ...(to ? { to } : {}),
      source: 'factory', external: said, level: 2,
      also(d) {
        also(d)
        const g = goal && d.state.goals.find((x) => x.id === goal.id)
        if (g?.status === 'waiting' && g.waiting?.kind === 'factory') engine.carryOn(d, g)
        // `post` answered it as talk; the goal itself goes on instead.
        if (g) d.state.jobs = d.state.jobs.filter((j) => j.threadId !== e.threadId || j.kind !== 'reply')
      },
    })
  }

  const submitting = new Set<string>()
  async function sendOrder(e: Effect): Promise<string> {
    const { factory } = deps
    if (!factory) fail('NO_FACTORY', '這個 VibeFlow 沒有工廠可以交付')
    if (submitting.has(e.id)) return ''
    submitting.add(e.id)
    try {
      const id = factory!.find(e.id)?.id ?? (await factory!.submit({ origin: e.id, text: e.text, projectPath: e.projectPath })).id
      engine.commit((d) => {
        const mine = d.state.effects.find((x) => x.id === e.id)
        if (!mine || mine.status !== 'started') return
        Object.assign(mine, { status: 'submitted', factoryId: id })
        if (engine.threadOf(e.threadId)) d.add(e.threadId, { type: 'effect', effectId: e.id, what: '工廠', status: 'started', detail: e.text.slice(0, 2_000), link: { kind: 'factory', id } })
      })
      return id
    } catch (err) {
      // Refused: there is nothing to look for later.
      engine.commit((d) => { d.state.effects = d.state.effects.filter((x) => x.id !== e.id) })
      throw err
    } finally {
      submitting.delete(e.id)
    }
  }

  function checkOrders(): void {
    const open = store.state.effects.some((e) => e.status !== 'settled')
    for (const e of store.state.effects) {
      if (e.status === 'started') void sendOrder(e).catch((err: Error) => settleOrder(e, '', `工廠沒有收下工作單：${err.message}`))
      if (e.status !== 'submitted' || !deps.factory) continue
      const found = deps.factory.find(e.id)
      if (!found) settleOrder(e, e.factoryId ?? '', '這張工作單已經從工廠刪除，沒有結果。')
      else if (found.outcome) settleOrder(e, found.id, deps.factory.result(e.id), found)
      // Planning renames it; the name is all that is left of one deleted there.
      else if (found.title !== e.last?.title) engine.commit((d) => { const mine = d.state.effects.find((x) => x.id === e.id); if (mine) mine.last = { ...found, items: [] } })
    }
    if (open) changed()
  }

  // ---------------------------------------------------------------- in a terminal

  function released(agentId: string): void {
    if (closed) return
    engine.commit((d) => {
      for (const [id, t] of Object.entries(d.state.threads)) {
        if (t.takeover?.agentId !== agentId) continue
        delete t.takeover
        d.add(id, { type: 'message', from: 'note', text: '終端機關閉了，對話從這裡接著進行。在終端機裡說的話不會出現在這裡，但它記得。' })
      }
    })
    engine.pump()
  }

  /** Its session's client went away: with the session, or only the client. */
  const ended = (key: string, agentId: string) => () => {
    void deps.terminal!.alive(key).then((alive) => alive || released(agentId)).catch(() => {})
  }

  async function resumeTerminals(): Promise<void> {
    for (const { takeover: t } of Object.values(store.state.threads)) {
      const agent = t && store.state.agents.find((a) => a.id === t.agentId)
      if (t && !(agent && (await deps.terminal?.resume(t.key, paths.agent(agent), ended(t.key, agent.id))))) released(t.agentId)
    }
  }

  async function checkTerminals(): Promise<void> {
    for (const t of Object.values(store.state.threads)) if (t.takeover && !(await deps.terminal?.alive(t.takeover.key))) released(t.takeover.agentId)
  }

  // ---------------------------------------------------------------- what an agent reports

  /** Only for the run whose token it is, and only what its kind of work may say. */
  async function report(payload: unknown): Promise<Record<string, unknown>> {
    const p = record(payload)
    const { run, report: keep } = engine.runOf(p.token)
    const { job } = run
    const only = (...kinds: string[]) => { if (!kinds.includes(job.kind)) fail('NOT_ALLOWED', '這一輪不能用這個指令') }
    const note = () => text(p.note ?? '', 'note', 4_000)
    const said = (max = 4_000) => text(p.text, 'text', max, 1)
    const end = '已記下。這一輪到這裡結束，不要再做其他事。'
    const kept = (r: Report) => {
      keep(r)
      return { note: end }
    }
    switch (p.kind) {
      case 'continue':
      case 'done':
        only('step')
        return kept({ kind: p.kind, note: note() })
      case 'ask':
        only('step')
        return kept({ kind: 'ask', text: said() })
      case 'wait':
        only('step')
        return kept({ kind: 'wait', text: said(1_000), until: deps.now() + whole(p.minutes, 'minutes', 1, 30 * 24 * 60) * 60_000 })
      case 'criteria': {
        only('draft')
        const items = criteria(p.criteria)
        if (!items.length) invalid('至少要有一個完成條件')
        return kept({ kind: 'criteria', items })
      }
      case 'return': {
        only('step')
        const goal = needGoal(job.goalId)
        if (!goal.assignment) fail('NOT_ALLOWED', '這個工作不是分工來的，沒有人可以退回。需要使用者決定就用 ask')
        if (store.state.effects.some((e) => e.goalId === goal.id && e.status !== 'settled')) fail('NOT_ALLOWED', '你送出的訂單還在工廠進行，不能退回')
        return kept({ kind: 'return', text: said(1_000) })
      }
      case 'assign':
        only('reply', 'split')
        return { note: engine.handInSplit(run, p.split) }
      case 'plan':
        only('step')
        engine.plan(job.goalId!, said(20_000))
        if (p.say !== undefined) engine.assign((d, s) => { const goal = engine.goalIn(d, job.goalId!); if (goal) s.took(d, goal, text(p.say, 'say', 300, 1)) })
        return { note: '計畫已更新，接著做。' }
      case 'later': {
        only('reply')
        const minutes = whole(p.minutes, 'minutes', 1, 30 * 24 * 60)
        const what = said(4_000)
        if ((store.state.threads[job.threadId]?.wakes ?? 0) >= LIMITS.wakes) fail('TOO_MANY', `使用者沒有參與的情況下，最多連續約 ${LIMITS.wakes} 次。先回報使用者`)
        if (store.state.schedules.length >= LIMITS.schedules) fail('TOO_MANY', '排程已經滿了，請使用者刪掉一些')
        const at = deps.now() + minutes * 60_000
        engine.commit((d) => {
          const t = d.thread(job.threadId)
          t.wakes = (t.wakes ?? 0) + 1
          d.state.schedules.push({ id: randomUUID().slice(0, 8), name: titleOf(what), when: { kind: 'once', at }, action: { kind: 'say', threadId: job.threadId, text: `這是${needAgent(job.agentId).name}之前約定的事：${what}` }, missed: 'once', enabled: true, by: 'agent', nextAt: at, createdAt: deps.now() })
        })
        return { at: new Date(at).toISOString() }
      }
      case 'handoff': {
        only('step', 'reply')
        const agent = needAgent(job.agentId)
        if (!agent.projectPath) fail('NO_PROJECT', '你沒有可以使用的資料夾，請使用者先在設定裡選一個')
        const order = said(LIMITS.text)
        const projectPath = projectFor(agent.projectPath!, p.project === undefined ? undefined : text(p.project, 'project', 4096, 1))
        const replaces = p.replaces === undefined ? undefined : store.state.effects.find((e) => e.goalId && e.goalId === job.goalId && e.status === 'settled' && [e.id, e.factoryId].includes(p.replaces as string))
        if (p.replaces !== undefined && !replaces) fail('UNKNOWN_ORDER', '--replaces 要是這個工作裡已經結束的訂單')
        // The same order for the same goal is the one already sent: a step that is done again asks again.
        const before = store.state.effects.find((e) => e.threadId === job.threadId && e.text === order && e.projectPath === projectPath && (e.goalId || e.status !== 'settled') && e.id !== replaces?.id && e.replaces === replaces?.id)
        const effect: Effect = before ?? { id: randomUUID(), runId: run.id, agentId: agent.id, threadId: job.threadId, ...(job.goalId ? { goalId: job.goalId } : {}), kind: 'factory', status: 'started', text: order, projectPath, ...(replaces ? { replaces: replaces.id } : {}), at: deps.now() }
        if (!before) engine.commit((d) => d.state.effects.push(effect))
        const id = before?.factoryId ?? await sendOrder(effect)
        return { factoryId: id, note: before ? `這張工作單之前已經送出${before.status === 'settled' ? '，而且已經結束' : ''}，沒有重送。真的要再做一次，就寫明和上次有什麼不同。` : `已交給工廠（專案 ${projectPath}）。還有其他專案要改就接著送，否則結束這一輪，做完會再叫你。` }
      }
      default:
        return invalid('unknown report')
    }
  }

  // ---------------------------------------------------------------- handlers

  const removeGoals = async (match: (g: Goal) => boolean) => {
    const ids = new Set(store.state.goals.filter(match).map((g) => g.id))
    await engine.clear((j) => ids.has(j.goalId ?? '') || [...ids].some((id) => j.threadId === goalThreadId(id)))
    engine.commit((d) => {
      d.state.goals = d.state.goals.filter((g) => !ids.has(g.id))
      d.state.effects = d.state.effects.filter((e) => !ids.has(e.goalId ?? ''))
      d.state.proposals = d.state.proposals.filter((p) => !ids.has(p.goalId))
      for (const id of ids) delete d.state.threads[goalThreadId(id)]
    })
    for (const id of ids) {
      store.removeThread(goalThreadId(id))
      removeFolder(paths.goal({ id }))
    }
  }
  const removeThread = (id: string) => {
    engine.commit((d) => {
      delete d.state.threads[id]
      d.state.schedules = d.state.schedules.filter((s) => s.action.kind !== 'say' || s.action.threadId !== id)
    })
    store.removeThread(id)
    removeFolder(paths.shared(id))
  }
  /** What is wrong with a split is a plain sentence, not a failure of VibeFlow's. */
  function split<T>(act: () => T): T {
    try {
      return act()
    } catch (err) {
      return (err as { code?: string }).code ? fail((err as { code: string }).code, (err as Error).message) : invalid((err as Error).message)
    }
  }
  const goalFile = (id: unknown, name: unknown) => {
    const work = paths.work(needGoal(id))
    if (typeof name !== 'string' || !listFiles(work, 10_000).includes(name)) fail('NO_FILE', '找不到這個檔案')
    return path.join(work, name as string)
  }

  /** The habitat's agents, at the first start. A page that asks meanwhile must not be told there are none. */
  let moving: Promise<void> | null = null
  async function takeOver(): Promise<void> {
    try {
      if (!deps.habitat || !(await moveHabitat({ store, paths, now: deps.now, ...deps.habitat }))) return
      for (const a of store.state.agents) memory.keep(a, 'start')
      for (const id of [LOBBY, ...store.state.rooms.map((r) => r.id), ...store.state.agents.map((a) => directThreadId(a.id))]) if (store.last(id).message) engine.writeLog(id)
      changed()
    } catch (err) {
      // Nothing was taken over; the next start tries again.
      console.error('[agent-server] the habitat could not be moved:', err)
    }
  }

  const handlers = {
    'agentServer:state': () => (moving ? moving.then(snapshot) : snapshot()),
    /** What came after `after`, oldest first. The page asks again from the last one it has. */
    'agentServer:events': (payload: unknown) => {
      const p = record(payload)
      const { id } = needThread(p.threadId)
      const all = store.events(id, p.after === undefined ? 0 : whole(p.after, 'after', 0, Number.MAX_SAFE_INTEGER))
      const limit = p.limit === undefined ? 1000 : whole(p.limit, 'limit', 1, 5000)
      // From the start only the end is worth having; from somewhere on there must be no gap.
      return { events: p.after ? all.slice(0, limit) : all.slice(-limit), last: store.last(id).seq } satisfies { events: ThreadEvent[]; last: number }
    },
    'agentServer:output': (payload: unknown) => {
      const p = record(payload)
      const { id } = needThread(p.threadId)
      if (!store.events(id).some((e) => e.type === 'tool-result' && e.full === p.file)) fail('NO_FILE', '找不到這份輸出')
      return readText(path.join(paths.outputs(id), p.file as string)).slice(0, 2_000_000)
    },
    'agentServer:report': (payload: unknown) => report(payload),

    'agentServer:agent:save': (payload: unknown) => {
      const p = record(payload)
      const input = profile(p)
      // Everything in that folder is read-only to it, and its own files must not be.
      if (input.projectPath && isWithin(input.projectPath, paths.dir)) invalid('這個資料夾包含 VibeFlow 自己的資料，請選範圍小一點的資料夾')
      const now = deps.now()
      if (p.id !== undefined) {
        const old = needAgent(p.id)
        engine.commit((d) => {
          const i = d.state.agents.findIndex((a) => a.id === old.id)
          d.state.agents[i] = { id: old.id, ...input, createdAt: old.createdAt, updatedAt: now, ...(old.role ? { role: old.role } : {}), ...(old.dir ? { dir: old.dir } : {}) }
        })
        return { id: old.id }
      }
      if (store.state.agents.length >= LIMITS.agents) fail('TOO_MANY', `最多 ${LIMITS.agents} 個 agent`)
      const agent: ServerAgent = { id: randomUUID().slice(0, 8), ...input, createdAt: now, updatedAt: now }
      writeDurable(paths.memory(agent), NEW_MEMORY)
      memory.keep(agent, 'start')
      engine.commit((d) => d.state.agents.push(agent))
      return { id: agent.id }
    },
    'agentServer:agent:delete': async (id: unknown) => {
      const agent = needAgent(id)
      if (deps.terminal) await deps.terminal.close(takeoverKey(agent.id)).catch(() => {})
      await removeGoals((g) => g.agentId === agent.id)
      await engine.clear((j) => j.agentId === agent.id)
      engine.commit((d) => {
        d.state.agents = d.state.agents.filter((a) => a.id !== agent.id)
        d.state.proposals = d.state.proposals.filter((p) => p.agentId !== agent.id)
        engine.splitting.left(d, agent.id)
        d.state.schedules = d.state.schedules.filter((s) => s.action.kind !== 'goal' || s.action.agentId !== agent.id)
        d.state.hooks = d.state.hooks.filter((h) => (h.action.kind === 'goal' ? h.action.agentId !== agent.id : h.action.threadId !== directThreadId(agent.id)))
        for (const r of d.state.rooms) r.members = r.members.filter((m) => m !== agent.id)
        for (const t of Object.values(d.state.threads)) {
          delete t.sessions[agent.id]
          if (t.takeover?.agentId === agent.id) delete t.takeover
          if (t.talk) t.talk.due = t.talk.due.filter((m) => m !== agent.id)
        }
      })
      removeThread(directThreadId(agent.id))
      memory.forget(agent.id)
      removeFolder(paths.agent(agent))
    },
    'agentServer:agent:stop': (id: unknown) => engine.stopAgent(needAgent(id).id),

    'agentServer:room:save': (payload: unknown) => {
      const p = record(payload)
      const name = line(p.name, 'name', LIMITS.name, 1)
      if (!Array.isArray(p.members) || p.members.length > LIMITS.agents) invalid('members must be a list of agents')
      const members = [...new Set((p.members as unknown[]).map((id) => needAgent(id).id))]
      if (p.id === undefined && store.state.rooms.length >= LIMITS.rooms) fail('TOO_MANY', `最多 ${LIMITS.rooms} 個聊天室`)
      const id = p.id === undefined ? randomUUID().slice(0, 8) : needRoom(p.id).id
      engine.commit((d) => {
        const room = d.state.rooms.find((r) => r.id === id)
        if (!room) return void d.state.rooms.push({ id, name, members, createdAt: deps.now() })
        Object.assign(room, { name, members })
        if (room.lead && !members.includes(room.lead)) delete room.lead
        for (const a of d.state.assignments) if (a.threadId === id) for (const part of a.parts) if (part.agentId && !part.goalId && !members.includes(part.agentId)) delete part.agentId
        d.state.jobs = d.state.jobs.filter((j) => j.threadId !== id || j.kind === 'route' || members.includes(j.agentId))
        const { talk, named } = d.thread(id)
        for (const m of Object.keys(named ?? {})) if (!members.includes(m)) delete named![m]
        if (talk) talk.due = talk.due.filter((m) => members.includes(m))
      })
      engine.advance(id)
      return { id }
    },
    'agentServer:room:delete': async (value: unknown) => {
      const { id } = needRoom(value)
      await engine.clear((j) => j.threadId === id)
      engine.commit((d) => {
        d.state.rooms = d.state.rooms.filter((r) => r.id !== id)
        // What is going on is finished all the same; only nobody sums it up.
        d.state.assignments = d.state.assignments.filter((a) => a.threadId !== id || a.status === 'running')
      })
      removeThread(id)
    },

    /** Who splits the work in a room; null = its product owner, else VibeFlow. */
    'agentServer:room:lead': (payload: unknown) => {
      const p = record(payload)
      const thread = needThread(p.threadId)
      if (thread.kind !== 'group' && thread.kind !== 'lobby') invalid('只有聊天室可以選負責分工的人')
      const lead = p.agentId === null ? undefined : needAgent(p.agentId).id
      if (lead && !thread.members.includes(lead)) invalid('他不在這個聊天室')
      engine.commit((d) => { Object.assign(thread.id === LOBBY ? d.state.settings : d.state.rooms.find((r) => r.id === thread.id)!, { lead }) })
    },

    /** The person wants what was agreed handed out: never decided by anyone, unlike words that may mean it. */
    'agentServer:assignment:request': (payload: unknown) => {
      const p = record(payload)
      const said = p.text === undefined ? '' : text(p.text, 'text', LIMITS.text)
      return { seq: engine.post(needThread(p.threadId).id, said || '就照剛剛談好的，把工作分配下去。', { assign: true }) }
    },
    'agentServer:assignment:update': (payload: unknown) => {
      const p = record(payload)
      const revision = whole(p.revision, 'revision', 1, 1e9)
      const id = text(p.id, 'id', 64, 1)
      return { revision: engine.assign((d, s) => split(() => s.update(d, id, revision, { summary: p.summary, parts: p.parts }))) }
    },
    'agentServer:assignment:confirm': (payload: unknown) => {
      const p = record(payload)
      const revision = whole(p.revision, 'revision', 1, 1e9)
      const id = text(p.id, 'id', 64, 1)
      if (!deps.cli) fail('NO_CLI', '找不到 vibeflow 指令，agent 沒有辦法回報進度，所以不能開始工作')
      engine.assign((d, s) => split(() => s.confirm(d, id, revision)))
    },
    'agentServer:assignment:stop': (id: unknown) => engine.assign((d, s) => s.stop(d, text(id, 'id', 64, 1), (goalId) => orderViews().filter((o) => o.goalId === goalId && ['sending', 'going', 'waiting'].includes(o.status)).map((o) => o.title))),
    'agentServer:assignment:part': (payload: unknown) => {
      const p = record(payload)
      if (p.do !== 'start' && p.do !== 'cancel' && p.do !== 'give') invalid('do must be start, cancel or give')
      const act = p.do === 'give' ? { do: 'give' as const, agentId: needAgent(p.agentId).id } : { do: p.do as 'start' | 'cancel' }
      engine.assign((d, s) => split(() => s.change(d, text(p.id, 'id', 64, 1), text(p.part, 'part', 20, 1), act)))
    },

    'agentServer:post': (payload: unknown) => {
      const p = record(payload)
      const { id } = needThread(p.threadId)
      if (p.mode !== undefined && !['steer', 'queue', 'instead'].includes(p.mode as string)) invalid('mode must be steer, queue or instead')
      const rounds = p.rounds === undefined ? 1 : whole(p.rounds, 'rounds', 1, LIMITS.rounds)
      return { seq: engine.post(id, text(p.text, 'text', LIMITS.text, 1), { rounds, ...(p.mode ? { mode: p.mode as 'steer' } : {}) }) }
    },
    'agentServer:talk:stop': (id: unknown) => engine.stopTalk(needThread(id).id),
    'agentServer:answer': (payload: unknown) => {
      const p = record(payload)
      if (p.decision !== 'once' && p.decision !== 'goal' && p.decision !== 'deny') invalid('decision must be once, goal or deny')
      engine.answer(text(p.requestId, 'requestId', 200, 1), p.decision as 'once')
    },

    'agentServer:files': (id: unknown) => {
      const dir = paths.shared(needThread(id).id)
      return { dir, files: listShared(dir) }
    },
    'agentServer:file:read': (payload: unknown) => {
      const p = record(payload)
      return readShared(paths.shared(needThread(p.threadId).id), p.name)
    },
    'agentServer:file:add': (payload: unknown) => {
      const p = record(payload)
      if (typeof p.dataBase64 !== 'string') invalid('dataBase64 must be a string')
      return addShared(paths.shared(needThread(p.threadId).id), p.name, Buffer.from(p.dataBase64 as string, 'base64'))
    },
    'agentServer:file:delete': (payload: unknown) => {
      const p = record(payload)
      deleteShared(paths.shared(needThread(p.threadId).id), p.name)
    },

    'agentServer:goal:create': (payload: unknown) => {
      const p = record(payload)
      const agent = needAgent(p.agentId)
      const said = text(p.text, 'text', LIMITS.text, 1)
      if (store.state.goals.length >= LIMITS.goals) fail('TOO_MANY', `工作已經有 ${LIMITS.goals} 個，請先刪除不需要的`)
      const title = p.title === undefined || p.title === '' ? titleOf(said) : line(p.title, 'title', 100, 1)
      return { id: engine.createGoal({ agentId: agent.id, text: said, title, criteria: criteria(p.criteria), limits: fullLimits(limits(p.limits)), ...(p.priority === true ? { priority: true } : {}) }) }
    },
    'agentServer:goal:criteria': (payload: unknown) => {
      const p = record(payload)
      engine.setCriteria(needGoal(p.id).id, criteria(p.criteria))
    },
    'agentServer:goal:resume': (payload: unknown) => {
      const p = record(payload)
      engine.resumeGoal(needGoal(p.id).id, limits(p.limits))
    },
    'agentServer:goal:priority': (payload: unknown) => {
      const p = record(payload)
      const { id } = needGoal(p.id)
      engine.commit((d) => {
        for (const item of [engine.goalIn(d, id)!, ...d.state.jobs.filter((j) => j.goalId === id)]) item.priority = p.priority === true
      })
    },
    'agentServer:goal:stop': (id: unknown) => engine.stopGoal(needGoal(id).id),
    'agentServer:goal:delete': async (value: unknown) => {
      const { id } = needGoal(value)
      await removeGoals((g) => g.id === id)
    },
    'agentServer:goal:report': (id: unknown) => engine.readReport(needGoal(id).id),
    'agentServer:goal:files': (id: unknown) => {
      const dir = paths.work(needGoal(id))
      return { dir, files: listFiles(dir) }
    },
    'agentServer:goal:file': (payload: unknown) => {
      const p = record(payload)
      const file = goalFile(p.id, p.name)
      return readBase64(file, fs.statSync(file).size)
    },

    'agentServer:memory:read': (id: unknown) => memory.read(owner(id)),
    'agentServer:memory:write': (payload: unknown) => {
      const p = record(payload)
      if (typeof p.text !== 'string') invalid('text must be a string')
      memory.write(owner(p.id), p.text as string, 'person')
      changed()
    },
    'agentServer:memory:versions': (id: unknown) => {
      const who = owner(id)
      if (who !== USER) memory.keep(who, 'agent')
      const goals = store.state.goals.filter((g) => g.firstPass !== undefined && g.memory && (who === USER || g.agentId === who.id))
      const stats = new Map<number, MemoryStat>()
      for (const g of goals) {
        const version = who === USER ? g.memory!.user : g.memory!.agent
        const s = stats.get(version) ?? { version, judged: 0, passed: 0 }
        stats.set(version, { version, judged: s.judged + 1, passed: s.passed + (g.firstPass ? 1 : 0) })
      }
      return { versions: memory.versions(who), stats: [...stats.values()] }
    },
    'agentServer:memory:version': (payload: unknown) => {
      const p = record(payload)
      return memory.readVersion(owner(p.id), whole(p.version, 'version', 1, 1e9))
    },
    'agentServer:proposal:accept': (payload: unknown) => {
      const p = record(payload)
      const proposal = needProposal(p.id)
      // As the person changed it, if they did.
      const body = p.text === undefined ? proposal.text : text(p.text, 'text', LIMITS.text, 1)
      if (proposal.layer === 'skill') {
        if (!deps.saveSkill) fail('NO_LIBRARY', '這個 VibeFlow 沒有 Library')
        deps.saveSkill!(proposal.title, proposal.why, body)
      } else memory.append(proposal.layer === 'user' ? USER : needAgent(proposal.agentId), body)
      engine.commit((d) => { d.state.proposals = d.state.proposals.filter((x) => x.id !== proposal.id) })
    },
    'agentServer:proposal:reject': (id: unknown) => {
      const proposal = needProposal(id)
      engine.commit((d) => {
        d.state.proposals = d.state.proposals.filter((x) => x.id !== proposal.id && gist(x.text) !== gist(proposal.text))
        d.state.rejected = [...d.state.rejected, proposal.text].slice(-500)
      })
    },

    'agentServer:schedule:save': (payload: unknown) => {
      const p = record(payload)
      const old = p.id === undefined ? undefined : needSchedule(p.id)
      if (!old && store.state.schedules.length >= LIMITS.schedules) fail('TOO_MANY', `最多 ${LIMITS.schedules} 個排程`)
      const at = when(p.when, deps.now())
      if (p.missed !== undefined && p.missed !== 'once' && p.missed !== 'skip') invalid('missed must be once or skip')
      const next: Schedule = {
        id: old?.id ?? randomUUID().slice(0, 8), name: line(p.name, 'name', 100, 1), when: at, action: action(p.action, known), missed: (p.missed as 'once') ?? 'once',
        enabled: p.enabled !== false, by: old?.by ?? 'person', createdAt: old?.createdAt ?? deps.now(), nextAt: at.kind === 'once' ? at.at : nextCron(at.cron, at.timezone, deps.now()) ?? undefined,
        ...(old?.lastAt ? { lastAt: old.lastAt } : {}), ...(old?.lastNote ? { lastNote: old.lastNote } : {}), ...(old?.lastSeq ? { lastSeq: old.lastSeq } : {}),
      }
      engine.commit((d) => { d.state.schedules = old ? d.state.schedules.map((s) => (s.id === old.id ? next : s)) : [...d.state.schedules, next] })
      return { id: next.id }
    },
    'agentServer:schedule:enable': (payload: unknown) => {
      const p = record(payload)
      const s = needSchedule(p.id)
      const enabled = p.enabled === true
      if (enabled && s.when.kind === 'once' && s.when.at <= deps.now()) fail('INVALID_REQUEST', '時間已經過了，請改成之後的時間')
      const nextAt = s.when.kind === 'once' ? s.when.at : nextCron(s.when.cron, s.when.timezone, deps.now()) ?? undefined
      engine.commit((d) => { Object.assign(d.state.schedules.find((x) => x.id === s.id)!, { enabled, ...(enabled ? { nextAt } : {}) }) })
    },
    'agentServer:schedule:delete': (value: unknown) => {
      const { id } = needSchedule(value)
      engine.commit((d) => { d.state.schedules = d.state.schedules.filter((s) => s.id !== id) })
    },

    /** Its secret is shown this once. */
    'agentServer:hook:create': (payload: unknown) => {
      const p = record(payload)
      if (store.state.hooks.length >= LIMITS.hooks) fail('TOO_MANY', `最多 ${LIMITS.hooks} 個 webhook`)
      const secret = randomBytes(24).toString('base64url')
      const id = randomUUID().slice(0, 8)
      const made = { id, name: line(p.name, 'name', 100, 1), secretHash: hash(secret), action: action(p.action, known), enabled: true, createdAt: deps.now() }
      engine.commit((d) => d.state.hooks.push(made))
      return { id, secret, path: `/hooks/${id}` }
    },
    'agentServer:hook:enable': (payload: unknown) => {
      const p = record(payload)
      const { id } = needHook(p.id)
      engine.commit((d) => { d.state.hooks.find((h) => h.id === id)!.enabled = p.enabled === true })
    },
    'agentServer:hook:delete': (value: unknown) => {
      const { id } = needHook(value)
      engine.commit((d) => { d.state.hooks = d.state.hooks.filter((h) => h.id !== id) })
    },

    'agentServer:settings': (payload: unknown) => {
      const p = record(payload)
      const given = {
        ...(p.maxRunning === undefined ? {} : { maxRunning: whole(p.maxRunning, 'maxRunning', 1, 8) }),
        ...(p.review === undefined ? {} : { review: p.review === true }),
      }
      const merged = fullLimits(limits(p.limits))
      engine.commit((d) => { d.state.settings = { ...d.state.settings, ...given, limits: merged } })
      engine.pump()
    },

    'agentServer:terminal:open': async (id: unknown) => {
      const agent = needAgent(id)
      const threadId = directThreadId(agent.id)
      const kept = store.state.threads[threadId]
      if (kept?.takeover) return { key: kept.takeover.key }
      if (!deps.terminal || agent.agentCli !== 'claude') fail('NOT_SUPPORTED', '只有 Claude 的對話可以在終端機接手')
      const sessionId = kept?.sessions[agent.id]?.id
      if (!sessionId) fail('NO_SESSION', '還沒有對話可以接手，先跟它說一句話')
      if (store.state.runs.some((r) => r.job.agentId === agent.id)) fail('BUSY', '它正在做事，停下後才能接手')
      const key = takeoverKey(agent.id)
      // First, so that nothing starts in it meanwhile.
      engine.commit((d) => { d.thread(threadId).takeover = { agentId: agent.id, key } })
      try {
        await deps.terminal!.open(key, agent, sessionId!, paths.agent(agent), { read: [...(agent.projectPath ? [agent.projectPath] : []), paths.dir], write: [paths.shared(threadId)] }, ended(key, agent.id))
      } catch (err) {
        released(agent.id)
        throw err
      }
      return { key }
    },
    'agentServer:terminal:close': async (id: unknown) => {
      const agent = needAgent(id)
      await deps.terminal?.close(takeoverKey(agent.id))
      released(agent.id)
    },
  }

  let pruned = 0
  return {
    handlers,
    store,
    paths,
    engine,
    memory,
    hook,
    snapshot,
    heartbeat,

    async start(): Promise<void> {
      moving = takeOver()
      await moving
      moving = null
      await resumeTerminals()
      await engine.start()
      if (closed) return
      heartbeat.sync()
      this.tick()
    },

    /** On the host's clock, every few seconds. */
    tick(): void {
      if (closed) return
      const now = deps.now()
      for (const s of store.state.schedules) {
        if (!s.enabled || !s.nextAt || s.nextAt > now) continue
        try {
          runSchedule(s, now)
        } catch (err) {
          console.error('[agent-server] schedule', err)
        }
      }
      checkOrders()
      engine.tick()
      void checkTerminals().catch(() => {})
      if (now - pruned > 24 * 3600_000) {
        pruned = now
        store.prune(now - KEEP_DETAIL_MS)
      }
    },

    async stop(): Promise<void> {
      closed = true
      heartbeat.stop()
      for (const timer of [changing, sending]) if (timer) clearTimeout(timer)
      await engine.stop()
      deps.keepAwake?.(false)
    },
  }
}
