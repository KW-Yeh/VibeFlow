/*
 * The server's state and its threads' records. A change is written with the
 * events that go with it: the state file first, holding both, then the events
 * into their thread's file. A host that ends in between finds them in `outbox`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { renameWithRetry } from '../../core/src/json-store'
import { DEFAULT_SETTINGS, type EventBody, type ServerState, type ThreadEvent, type ThreadState } from './types'

export const emptyState = (): ServerState => ({
  version: 1, agents: [], rooms: [], threads: {}, goals: [], jobs: [], runs: [], effects: [], assignments: [], schedules: [], hooks: [],
  proposals: [], rejected: [], quota: {}, settings: DEFAULT_SETTINGS, outbox: [],
})

/** Whole or not at all, on the disk before it returns, and never through a link left in its place. */
export function writeDurable(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600)
    try {
      fs.writeFileSync(fd, text)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    renameWithRetry(tmp, file)
  } catch (err) {
    fs.rmSync(tmp, { force: true })
    throw err
  }
}

/** Becomes part of a path, and may come from a hand-edited file. */
export const isId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][\w-]{0,63}$/.test(value)

export interface Draft {
  state: ServerState
  thread(id: string): ThreadState
  add(threadId: string, body: EventBody, at?: number): ThreadEvent
}

export interface Store {
  dir: string
  readonly state: ServerState
  /** Changes a copy; the change and its events are kept together or not at all. Throwing inside changes nothing. */
  commit<T>(change: (draft: Draft) => T): T
  /** An event that changes nothing else and is not worth a whole state file (what a run does). */
  log(threadId: string, body: EventBody): void
  events(threadId: string, after?: number, limit?: number): ThreadEvent[]
  /** Seq of the last event, and of the last message. */
  last(threadId: string): { seq: number; message: number; broken?: string }
  removeThread(threadId: string): void
  /** Drops what a run did, older than `before`; messages, checkpoints, verdicts and the like stay. */
  prune(before: number): void
}

const DETAIL = new Set<ThreadEvent['type']>(['said', 'tool', 'tool-result', 'run-started', 'run-ended'])

interface Record_ {
  events: ThreadEvent[]
  next: number
  message: number
  broken?: string
}

export function createStore(dir: string, options: { now(): number; onEvent(threadId: string, event: ThreadEvent): void }): Store {
  const stateFile = path.join(dir, 'state.json')
  const records = new Map<string, Record_>()

  function load(): ServerState {
    let text: string
    try {
      text = fs.readFileSync(stateFile, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return emptyState()
      throw err
    }
    const kept = JSON.parse(text) as ServerState
    if (kept.version !== 1) throw new Error(`agent-server state is version ${String(kept.version)}, this VibeFlow reads 1`)
    return { ...emptyState(), ...kept, settings: { ...DEFAULT_SETTINGS, ...kept.settings, limits: { ...DEFAULT_SETTINGS.limits, ...kept.settings?.limits } } }
  }

  const fileOf = (id: string): string => {
    if (!isId(id)) throw new Error(`not a thread id: ${String(id)}`)
    return path.join(dir, 'events', `${id}.jsonl`)
  }

  function record(id: string): Record_ {
    const known = records.get(id)
    if (known) return known
    const made: Record_ = { events: [], next: 1, message: 0 }
    let text = ''
    try {
      text = fs.readFileSync(fileOf(id), 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    const lines = text.split('\n')
    const tail = lines.pop()
    // Cut off mid-write: that event is still in the outbox, or was only a detail.
    if (tail) fs.truncateSync(fileOf(id), Buffer.byteLength(text) - Buffer.byteLength(tail))
    for (const [i, line] of lines.entries()) {
      try {
        const event = JSON.parse(line) as ThreadEvent
        if (!Number.isInteger(event.seq) || event.seq < made.next) throw new Error('out of order')
        made.events.push(event)
        made.next = event.seq + 1
        if (event.type === 'message') made.message = event.seq
      } catch (err) {
        made.broken = `第 ${i + 1} 行讀不出來：${(err as Error).message}`
        break
      }
    }
    records.set(id, made)
    return made
  }

  function append(id: string, events: readonly ThreadEvent[]): void {
    const r = record(id)
    const fresh = events.filter((e) => e.seq >= r.next)
    if (!fresh.length || r.broken) return
    fs.mkdirSync(path.join(dir, 'events'), { recursive: true, mode: 0o700 })
    fs.appendFileSync(fileOf(id), fresh.map((e) => `${JSON.stringify(e)}\n`).join(''), { mode: 0o600 })
    for (const e of fresh) {
      r.events.push(e)
      r.next = e.seq + 1
      if (e.type === 'message') r.message = e.seq
      options.onEvent(id, e)
    }
  }

  let state = load()

  function flush(): void {
    const byThread = new Map<string, ThreadEvent[]>()
    for (const { threadId, event } of state.outbox) byThread.set(threadId, [...(byThread.get(threadId) ?? []), event])
    for (const [id, events] of byThread) append(id, events)
  }
  flush()

  return {
    dir,
    get state() {
      return state
    },
    commit(change) {
      const next = structuredClone({ ...state, outbox: [] }) as ServerState
      const seqs = new Map<string, number>()
      const result = change({
        state: next,
        thread: (id) => (next.threads[id] ??= { sessions: {}, heard: {} }),
        add(threadId, body, at = options.now()) {
          const r = record(threadId)
          if (r.broken) throw Object.assign(new Error(`這個對話的記錄損壞，不能再新增內容：${r.broken}`), { code: 'BROKEN_THREAD' })
          const seq = seqs.get(threadId) ?? r.next
          seqs.set(threadId, seq + 1)
          const event = { seq, at, ...body } as ThreadEvent
          next.outbox.push({ threadId, event })
          return event
        },
      })
      writeDurable(stateFile, JSON.stringify(next))
      state = next
      flush()
      return result
    },
    log(threadId, body) {
      const r = record(threadId)
      append(threadId, [{ seq: r.next, at: options.now(), ...body } as ThreadEvent])
    },
    events(threadId, after = 0, limit = Infinity) {
      const { events } = record(threadId)
      const from = events.findIndex((e) => e.seq > after)
      return from < 0 ? [] : events.slice(from, from + limit)
    },
    last: (threadId) => {
      const { next, message, broken } = record(threadId)
      return { seq: next - 1, message, ...(broken ? { broken } : {}) }
    },
    removeThread(threadId) {
      records.delete(threadId)
      fs.rmSync(fileOf(threadId), { force: true })
      fs.rmSync(path.join(dir, 'outputs', threadId), { recursive: true, force: true })
    },
    prune(before) {
      const folder = path.join(dir, 'events')
      for (const name of fs.existsSync(folder) ? fs.readdirSync(folder) : []) {
        const id = name.replace(/\.jsonl$/, '')
        if (!name.endsWith('.jsonl') || !isId(id)) continue
        const r = record(id)
        // The last one stays whatever it is: the next seq is read from it.
        const kept = r.events.filter((e, i) => i === r.events.length - 1 || e.at >= before || !DETAIL.has(e.type))
        if (r.broken || kept.length === r.events.length) continue
        writeDurable(fileOf(id), kept.map((e) => `${JSON.stringify(e)}\n`).join(''))
        r.events = kept
        const outputs = path.join(dir, 'outputs', id)
        const named = new Set(kept.flatMap((e) => (e.type === 'tool-result' && e.full ? [e.full] : [])))
        for (const file of fs.existsSync(outputs) ? fs.readdirSync(outputs) : []) if (!named.has(file)) fs.rmSync(path.join(outputs, file), { force: true })
      }
    },
  }
}
