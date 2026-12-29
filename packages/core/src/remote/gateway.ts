/*
 * The only way in for a phone (spec.md, S3 and S6 to S8). A command names an
 * item, the ask it answers and a button. The gateway works out what that item
 * asks right now and runs the button only if it is still there, so nothing a
 * phone sends is ever a handler's name, a path or a command line.
 */
import { createHash } from 'node:crypto'
import { findItem, type DecideAction, type FactoryItem, type PlanAction } from '../factory-view'
import type { SessionScreen } from '../session-backend'
import type { Task } from '../store'
import { ANSWER_KEYS, itemKey, MAX_TEXT, SCREEN_KEYS, type ItemKey, type RemoteCommand, type RemoteDetail, type RemoteErrorCode, type RemoteFailure, type RemoteItem, type ScreenKey } from './protocol'
import { buildState, createHider, cutText, projectId, sessionKeyOf, type AgentItems, type AgentTarget, type SnapshotSource } from './snapshot'

/** The Agent Server, handed over by the host: core does not know it (docs/features/agent-server). */
export interface AgentsPort {
  /** Null: it is not running. */
  view(): Promise<AgentItems | null>
  detail(item: AgentTarget): RemoteDetail | null
  /** Refuses with STALE_PROMPT when `ask` is no longer what the item asks. */
  act(item: AgentTarget, ask: string, action: string, note: string): void
  message(item: AgentTarget, text: string): string
  stop(item: AgentTarget): void
  report(goalId: string): string | null
}

/** What the gateway may do on this computer, handed over by core one by one. */
export interface GatewayPort {
  agents?: AgentsPort
  source(): Promise<SnapshotSource>
  isAlive(sessionKey: string): Promise<boolean>
  screen(sessionKey: string): Promise<SessionScreen | null>
  /** Keys a person pressed. */
  keys(sessionKey: string, data: string): void
  /** Through the mailbox; `queued` = the agent reads it at its next step. `still` is asked again right before it goes out. */
  message(cardId: string, text: string, still?: () => boolean): Promise<{ via: 'typed' | 'queued' | 'hook' }>
  startCard(cardId: string): Promise<void>
  resumeCard(cardId: string): Promise<void>
  verifyAgain(cardId: string): Promise<void>
  acceptVerify(cardId: string): Promise<void>
  createCard(input: { projectPath: string; title: string; description?: string }): Promise<{ id: string }>
  submitFactory(input: { projectPath: string; text: string; schedule: 'now' | 'night' }): Promise<{ id: string; kind: 'plan' | 'task' }>
  decide(taskId: string, action: DecideAction, opts: { note?: string; nodeId?: string; requestId?: string }): Promise<void>
  adjust(taskId: string, text: string): Promise<void>
  place(taskId: string, templateId: string): Promise<void>
  /** A stopped task goes on from where it was. */
  continueTask(taskId: string): Promise<void>
  continuePlan(researchId: string, text?: string): Promise<void>
  /** The answer to a plan that stopped. */
  decidePlan(researchId: string, action: PlanAction, opts: { note?: string; requestId?: string }): Promise<void>
  confirmPlan(researchId: string, schedule: 'now' | 'night'): Promise<void>
  night(on: boolean): Promise<void>
  readItem(item: { kind: 'plan' | 'task'; id: string }, what: 'spec' | 'plan' | 'report', seq?: number): Promise<string | null>
}

export interface AuditEntry {
  at: number
  device: string
  command: string
  target?: string
  action?: string
  /** The title it had. */
  title?: string
  result: 'done' | RemoteErrorCode
}

export type Outcome =
  | { state: 'running' }
  | { state: 'done'; note?: string; item?: ItemKey; text?: string }
  | { state: 'failed'; error: RemoteFailure }

export class RemoteError extends Error {
  readonly code: RemoteErrorCode
  constructor(code: RemoteErrorCode, message: string) {
    super(message)
    this.code = code
  }
}
const refuse = (code: RemoteErrorCode, message: string): never => { throw new RemoteError(code, message) }

// ---------------------------------------------------------------- reading a command

type Fields = Record<string, unknown>
const bad = (what: string): never => refuse('BAD_COMMAND', `指令格式不對：${what}`)
const text = (f: Fields, name: string, max: number, min = 1): string => {
  const value = f[name]
  if (typeof value !== 'string' || value.trim().length < min || value.length > max) return bad(name)
  return value
}
const oneOf = <T extends string>(f: Fields, name: string, allowed: readonly T[]): T =>
  allowed.includes(f[name] as T) ? (f[name] as T) : bad(name)
const flag = (f: Fields, name: string): boolean => (typeof f[name] === 'boolean' ? (f[name] as boolean) : bad(name))
const key = (f: Fields): ItemKey => (typeof f.item === 'string' && /^(card|plan|task|goal|chat):[A-Za-z0-9_-]{1,64}$/.test(f.item) ? f.item : bad('item'))

/** Only the known commands, each rebuilt from the fields it has. */
export function parseCommand(value: unknown): RemoteCommand {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return bad('command')
  const f = value as Fields
  switch (f.name) {
    case 'act':
      return { name: 'act', item: key(f), ask: text(f, 'ask', 64), action: text(f, 'action', 40), ...(f.value === undefined ? {} : { value: text(f, 'value', MAX_TEXT, 0) }) }
    case 'message':
      return { name: 'message', item: key(f), mode: oneOf(f, 'mode', ['card', 'answer', 'adjust', 'plan', 'agent']), text: text(f, 'text', MAX_TEXT) }
    case 'start':
    case 'resume':
    case 'stop':
      return { name: f.name, item: key(f) }
    case 'create':
      return oneOf(f, 'kind', ['card', 'factory']) === 'card'
        ? { name: 'create', kind: 'card', project: text(f, 'project', 64), title: text(f, 'title', 200), ...(f.description === undefined ? {} : { description: text(f, 'description', MAX_TEXT, 0) }), start: flag(f, 'start') }
        : { name: 'create', kind: 'factory', project: text(f, 'project', 64), text: text(f, 'text', MAX_TEXT), schedule: oneOf(f, 'schedule', ['now', 'night']) }
    case 'night':
      return { name: 'night', on: flag(f, 'on') }
    case 'key':
      return { name: 'key', item: key(f), key: oneOf(f, 'key', Object.keys(SCREEN_KEYS) as ScreenKey[]), seen: text(f, 'seen', 64) }
    case 'read': {
      const what = oneOf(f, 'what', ['spec', 'plan', 'report'])
      if (what !== 'report') return { name: 'read', item: key(f), what }
      return Number.isInteger(f.seq) ? { name: 'read', item: key(f), what, seq: f.seq as number } : bad('seq')
    }
    case 'push': {
      const p = f.prefs as Fields | null
      if (!p || typeof p !== 'object') return bad('prefs')
      const s = f.subscription as Fields | null
      if (s !== null && typeof s !== 'object') return bad('subscription')
      return {
        name: 'push',
        subscription: s && { endpoint: text(s, 'endpoint', 2000), p256dh: text(s, 'p256dh', 200), auth: text(s, 'auth', 100) },
        prefs: { waiting: flag(p, 'waiting'), done: flag(p, 'done'), night: flag(p, 'night'), hideTitle: flag(p, 'hideTitle') },
      }
    }
    default:
      return bad('name')
  }
}

// ---------------------------------------------------------------- running it

export type Target = { kind: 'card'; id: string; title: string; card: Task; column: 'backlog' | 'in_progress' | 'done' } | FactoryItem | AgentTarget

export function findTarget(source: SnapshotSource, item: ItemKey): Target | null {
  const [kind, id] = item.split(':')
  if (kind === 'goal' || kind === 'chat') {
    const found = source.agents?.items.find((i) => i.key === item)
    return found ? { kind, id, title: found.title } : null
  }
  if (kind !== 'card') {
    const found = findItem(source.canvas, id)
    return found?.kind === kind ? found : null
  }
  for (const column of ['backlog', 'in_progress', 'done'] as const) {
    const card = source.board[column].find((t) => t.id === id)
    if (card) return { kind: 'card', id, title: card.title, card, column }
  }
  return null
}

const MAX_READ = 200_000
const clip = (text: string) => cutText(text, MAX_READ, '\n\n…（後面略過，完整內容在電腦上）')

/** What a terminal shows, as one short name. A title that changes by itself (OSC) is not on the screen. */
export function screenId({ cols, rows, data }: SessionScreen): string {
  const shown = data.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, '').slice(-16_000)
  return createHash('sha256').update(`${cols}x${rows}\n${shown}`).digest('base64url').slice(0, 22)
}

type Done = Omit<Extract<Outcome, { state: 'done' }>, 'state'>
type DeviceCommand = Exclude<RemoteCommand, { name: 'push' }>
/** Whether the phone may still act; asked again after every wait. */
type Allowed = () => boolean
const isAgents = (target: Target): target is AgentTarget => target.kind === 'goal' || target.kind === 'chat'
const GONE = '這支手機已經不能操作這台電腦，沒有執行'

export function createGateway(port: GatewayPort) {
  /** One at a time per item: a second tap sees what the first one did. */
  const turns = new Map<string, Promise<unknown>>()

  function inTurn<T>(name: string, job: () => Promise<T>): Promise<T> {
    const run = (turns.get(name) ?? Promise.resolve()).catch(() => undefined).then(job)
    turns.set(name, run)
    const clear = () => { if (turns.get(name) === run) turns.delete(name) }
    run.then(clear, clear)
    return run
  }

  async function look(item: ItemKey): Promise<{ target: Target; shown: RemoteItem; source: SnapshotSource }> {
    const source = await port.source()
    const target = findTarget(source, item) ?? refuse('UNKNOWN_ITEM', '這一項已經不在了')
    const shown = buildState(source).items[item] ?? refuse('UNKNOWN_ITEM', '手機上看不到這一項')
    return { target, shown, source }
  }

  const agents = () => port.agents ?? refuse('NOT_RUNNING', '電腦上的 agent 沒有在執行')

  async function act(c: Extract<DeviceCommand, { name: 'act' }>, allowed: Allowed): Promise<Done> {
    const { target, shown, source } = await look(c.item)
    if (!shown.ask) return refuse('ALREADY_SETTLED', '已經處理了')
    if (shown.ask.id !== c.ask) return refuse('STALE_PROMPT', '請求已經換了，請看新的內容')
    const offered = shown.ask.actions.find((a) => a.id === c.action && !a.local) ?? refuse('BAD_COMMAND', '這個請求沒有這個選項')
    const value = c.value?.trim() ?? ''
    if (offered.input?.kind === 'text' && !offered.input.optional && !value) return refuse('BAD_COMMAND', '要先寫內容')
    if (offered.input?.kind === 'choice' && !offered.input.options.some((o) => o.value === value)) return refuse('BAD_COMMAND', '沒有這個選項')

    if (isAgents(target)) {
      if (!allowed()) return refuse('BLOCKED', GONE)
      agents().act(target, c.ask, c.action, value)
      return {}
    }
    if (target.kind === 'card') {
      if (c.action === 'verify_again' || c.action === 'verify_accept') {
        await (c.action === 'verify_again' ? port.verifyAgain(target.id) : port.acceptVerify(target.id))
        return {}
      }
      const asked = source.progress(target.id)?.activity.request
      // Read again right before the key goes out: nothing may wait between the two.
      const now = (await port.source()).progress(target.id)?.activity.request
      if (!asked || now?.id !== asked.id) return refuse('STALE_PROMPT', '請求已經換了，請看新的內容')
      if (!allowed()) return refuse('BLOCKED', GONE)
      port.keys(target.id, c.action === 'allow' ? SCREEN_KEYS.enter : SCREEN_KEYS.esc)
      if (c.action === 'deny' && value) await port.message(target.id, value, allowed)
      return {}
    }
    if (target.kind === 'plan') {
      const request = target.plan.waiting?.request?.id
      if (c.action === 'confirm_night' || c.action === 'confirm_now') await port.confirmPlan(target.id, c.action === 'confirm_night' ? 'night' : 'now')
      else await port.decidePlan(target.id, c.action as PlanAction, { ...(value ? { note: value } : {}), ...(request ? { requestId: request } : {}) })
      return {}
    }
    const requestId = target.task.waiting?.request?.id
    await port.decide(target.id, c.action as DecideAction, {
      ...(offered.input?.kind === 'choice' ? { nodeId: value } : value ? { note: value } : {}),
      ...(requestId ? { requestId } : {}),
    })
    return {}
  }

  async function message(c: Extract<DeviceCommand, { name: 'message' }>, allowed: Allowed): Promise<Done> {
    const { target, shown } = await look(c.item)
    const composer = shown.composer ?? refuse('BLOCKED', '這一項不能傳訊息')
    if (composer.off) return refuse(shown.canResume ? 'NOT_RUNNING' : 'BLOCKED', composer.off)
    // What sending does changed since the person read it: a step may have ended meanwhile.
    if (composer.mode !== c.mode) return refuse('STALE_PROMPT', '狀態已經變了，請看過目前的狀態再送出')
    const said = c.text.trim()
    if (isAgents(target)) {
      if (!allowed()) return refuse('BLOCKED', GONE)
      return { note: agents().message(target, said) }
    }
    if (target.kind === 'plan') {
      await port.continuePlan(target.id, said)
      return { note: '已交給規劃' }
    }
    if (target.kind === 'task') {
      if (c.mode === 'answer') await port.decide(target.id, 'reply', { note: said })
      else await port.adjust(target.id, said)
      return { note: c.mode === 'answer' ? 'agent 已收到' : '開始評估調整' }
    }
    const { via } = await port.message(target.id, said, allowed)
    return { note: via === 'queued' ? 'agent 忙碌中，下一步會讀到' : 'agent 已收到' }
  }

  async function project(id: string): Promise<string> {
    const found = (await port.source()).projects.find((p) => projectId(p.path) === id)
    return (found ?? refuse('BAD_COMMAND', '電腦上找不到這個專案')).path
  }

  async function execute(c: DeviceCommand, allowed: Allowed): Promise<Done> {
    if (!allowed()) return refuse('BLOCKED', GONE)
    switch (c.name) {
      case 'act':
        return act(c, allowed)
      case 'message':
        return message(c, allowed)
      case 'start': {
        const { target, shown } = await look(c.item)
        if (!shown.canStart) return refuse('ALREADY_SETTLED', '已經開始了')
        if (target.kind === 'card') await port.startCard(target.id)
        else if (target.kind === 'task') await (target.task.parked ? port.continueTask(target.id) : port.place(target.id, target.task.suggestedLoop!))
        return {}
      }
      case 'resume': {
        const { target, shown } = await look(c.item)
        if (target.kind !== 'card' || !shown.canResume) return refuse('ALREADY_SETTLED', 'agent 已經在執行')
        await port.resumeCard(target.id)
        return {}
      }
      case 'stop': {
        const { target, shown } = await look(c.item)
        if (!isAgents(target) || !shown.canStop) return refuse('ALREADY_SETTLED', '已經停下了')
        if (!allowed()) return refuse('BLOCKED', GONE)
        agents().stop(target)
        return {}
      }
      case 'key': {
        const { target } = await look(c.item)
        const session = sessionKeyOf(target)
        if (!session || !(await port.isAlive(session))) return refuse('NOT_RUNNING', '終端機已經結束')
        if (ANSWER_KEYS.includes(c.key)) {
          const screen = await port.screen(session)
          if (!screen || screenId(screen) !== c.seen) return refuse('STALE_PROMPT', '畫面剛剛變了，請看過再按一次')
        }
        if (!allowed()) return refuse('BLOCKED', GONE)
        port.keys(session, SCREEN_KEYS[c.key])
        return {}
      }
      case 'read': {
        const { target, source } = await look(c.item)
        if (target.kind === 'card') return refuse('BAD_COMMAND', '看板卡片沒有規格')
        if (isAgents(target)) {
          if (target.kind !== 'goal' || c.what !== 'report') return refuse('BAD_COMMAND', '這一項沒有規格')
          return { text: createHider(source)(clip(agents().report(target.id) ?? '')) }
        }
        const found = await port.readItem({ kind: target.kind, id: target.id }, c.what, c.seq)
        return { text: found === null ? '' : createHider(source)(clip(found), target.kind === 'task' ? target.task.worktreePath : undefined) }
      }
      case 'create': {
        const projectPath = await project(c.project)
        if (c.kind === 'factory') {
          const made = await port.submitFactory({ projectPath, text: c.text.trim(), schedule: c.schedule })
          return { item: itemKey(made.kind, made.id) }
        }
        const made = await port.createCard({ projectPath, title: c.title.trim(), ...(c.description?.trim() ? { description: c.description.trim() } : {}) })
        const item = itemKey('card', made.id)
        if (!c.start) return { item }
        try {
          await port.startCard(made.id)
        } catch (err) {
          // The card is there: a failure here would invite a second one.
          return { item, note: `卡片建好了，但沒能開始：${createHider(await port.source())((err as Error).message)}`.slice(0, 500) }
        }
        return { item }
      }
      case 'night':
        await port.night(c.on)
        return {}
    }
  }

  return {
    /** Runs a parsed command; every way it can fail comes back as a RemoteFailure. */
    async run(c: DeviceCommand, allowed: Allowed = () => true): Promise<{ outcome: Outcome; target?: string; title?: string; action?: string }> {
      const name = 'item' in c ? c.item : c.name
      // As the person saw it, for the log: running it changes both.
      const seen = 'item' in c ? buildState(await port.source()).items[c.item] : undefined
      const label = c.name === 'act' ? seen?.ask?.actions.find((a) => a.id === c.action)?.label ?? c.action : c.name === 'key' ? c.key : undefined
      const log = { target: name, ...(seen ? { title: seen.title } : {}), ...(label ? { action: label } : {}) }
      try {
        // A message may wait for the person at the computer to stop typing; an answer must not wait behind it.
        const turn = c.name === 'message' ? `${name} message` : name
        return { outcome: { state: 'done', ...(await inTurn(turn, () => execute(c, allowed))) }, ...log }
      } catch (err) {
        const hide = createHider(await port.source())
        const coded = err as Error & { code?: string }
        const code: RemoteErrorCode = err instanceof RemoteError ? err.code
          : coded.code === 'STALE_PROMPT' ? 'STALE_PROMPT'
          : coded.code === 'NOT_WAITING' ? 'ALREADY_SETTLED'
          : coded.code === 'TARGET_BLOCKED' || coded.code === 'TIMEOUT' || coded.code === 'NOT_ALLOWED' ? 'BLOCKED'
          : 'FAILED'
        const said = coded.code === 'TARGET_BLOCKED' ? 'agent 正在等你處理請求，訊息沒有送出'
          : coded.code === 'TIMEOUT' ? '電腦的輸入框裡有還沒送出的文字，訊息沒有送出'
          : coded.code === 'NOT_ALLOWED' ? GONE
          : coded.message
        return { outcome: { state: 'failed', error: { code, message: hide(said).slice(0, 500) } }, ...log }
      }
    },
  }
}

export type Gateway = ReturnType<typeof createGateway>

const KEPT = 200
/** More than anyone's thumbs do. */
const MAX_RUNNING = 20
const BURST = 40
const PER_SECOND = 2
/** The same line again within this time says nothing new. */
const REPEAT_MS = 60_000
/** Successes worth one line each; reading and settings are not. */
const QUIET = new Set(['read', 'push', 'invalid'])

/**
 * One device's commands by id (S6). An id runs once: sending it again, on this
 * connection or a later one, only brings back what became of it.
 */
export function createLedger(gateway: Gateway, device: string, audit: (entry: AuditEntry) => void, now: () => number = Date.now, allowed: Allowed = () => true) {
  const seen = new Map<string, { outcome: Outcome; settled: Promise<Outcome> }>()
  let running = 0
  let tokens = BURST
  let filled = now()
  let last = { line: '', at: 0 }

  function limit(): void {
    const at = now()
    tokens = Math.min(BURST, tokens + (Math.max(0, at - filled) / 1000) * PER_SECOND)
    filled = at
    if (tokens < 1 || running >= MAX_RUNNING) refuse('BLOCKED', '手機送出太多動作，這一個沒有執行，請稍後再試')
    tokens -= 1
  }

  /** Repeats are left out, so nobody can push the earlier lines out of the log. */
  function log(entry: Omit<AuditEntry, 'at' | 'device'>): void {
    const line = JSON.stringify(entry)
    const again = line === last.line && now() - last.at < REPEAT_MS
    if (again && (entry.result !== 'done' || QUIET.has(entry.command))) return
    last = { line, at: now() }
    try {
      audit({ at: now(), device, ...entry })
    } catch (err) {
      console.error('[remote] could not write the log:', (err as Error).message)
    }
  }

  return {
    outcome: (id: string): Outcome | null => seen.get(id)?.outcome ?? null,
    settled: (id: string): Promise<Outcome> | null => seen.get(id)?.settled ?? null,
    /** Looking at a terminal changes nothing, but the log says it happened. */
    watched: (target: string, title: string) => log({ command: 'watch', target, title, result: 'done' }),
    run(id: string, raw: unknown, push: (c: Extract<RemoteCommand, { name: 'push' }>) => Promise<void>): Promise<Outcome> {
      const before = seen.get(id)
      if (before) return before.settled
      const entry: { outcome: Outcome; settled: Promise<Outcome> } = { outcome: { state: 'running' }, settled: Promise.resolve({ state: 'running' }) }
      seen.set(id, entry)
      for (const old of seen.keys()) {
        if (seen.size <= KEPT) break
        if (seen.get(old)!.outcome.state !== 'running') seen.delete(old)
      }
      entry.settled = (async () => {
        let command: RemoteCommand | null = null
        let about: { target?: string; title?: string; action?: string } = {}
        let counted = false
        try {
          limit()
          running += 1
          counted = true
          command = parseCommand(raw)
          if (command.name === 'push') {
            await push(command)
            entry.outcome = { state: 'done' }
          } else {
            const { outcome, ...rest } = await gateway.run(command, allowed)
            entry.outcome = outcome
            about = rest
          }
        } catch (err) {
          entry.outcome = { state: 'failed', error: { code: err instanceof RemoteError ? err.code : 'FAILED', message: err instanceof RemoteError ? err.message.slice(0, 500) : '電腦上執行失敗' } }
          if (!(err instanceof RemoteError)) console.error('[remote] a command failed:', (err as Error).message)
        } finally {
          if (counted) running -= 1
        }
        log({
          command: command?.name ?? 'invalid',
          ...about,
          result: entry.outcome.state === 'failed' ? entry.outcome.error.code : 'done',
        })
        return entry.outcome
      })()
      return entry.settled
    },
  }
}

export type Ledger = ReturnType<typeof createLedger>
