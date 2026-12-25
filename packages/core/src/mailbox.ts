import type { Activity } from './progress'
import { pendingMessages, postMessage, takeMessages } from './inbox'

/**
 * Text a program hands an agent on someone else's behalf (a card's message, a
 * host note). It must never answer a dialog, split into several messages, or
 * be sent along with what a person has typed but not sent. Where the agent
 * reads an inbox through its hooks, the message waits there and is typed only
 * to wake an idle agent whose input box is empty; elsewhere it is typed once
 * the person's input box is empty and they have stopped typing.
 */

const PASTE_START = '\x1b[200~'
const PASTE_END = '\x1b[201~'
const PASTE_GAP_MS = 200
const DEFAULT_QUIET_MS = 3000
const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_RETRY_MS = 5000

export interface MailboxOptions {
  write(key: string, data: string): void
  /** The agent's latest reading in that session; null = unknown. */
  activity(key: string): Activity | null
  /** The inbox the session's agent reads through its hooks; null = it reads none. */
  inbox?(key: string): string | null
  /** Someone types into the session without going through userInput (a direct tmux attach). */
  typedElsewhere?(key: string): Promise<boolean>
  /** How long a person must have stopped typing first. Default: VIBEFLOW_QUIET_MS, else 3 s. */
  quietMs?: number
  /** Give up waiting for quiet after this long. */
  timeoutMs?: number
  /** How often to try again to wake an agent whose inbox still holds a message. */
  retryMs?: number
  /** The host typed these inbox messages into the session itself. */
  onTyped?(key: string, names: string[]): void
}

export interface DeliverOptions {
  /** Type even into a permission dialog (the text may answer it). Only where there is no inbox. */
  force?: boolean
  /** Asked while it waits its turn, and again right before it goes out: false = its sender may no longer send, or no longer wants to. */
  still?: () => boolean
}

/** typed = into the terminal; queued = waiting in the inbox for the agent's next hook; hook = a hook already took it. */
export type DeliveryVia = 'typed' | 'queued' | 'hook'

/** The agent is on a dialog, still working, has a person's unsent text in its input box, or is open in another terminal. */
export type Unready = 'dialog' | 'working' | 'draft' | 'elsewhere'

export interface Mailbox {
  /** A person's keys: written now, or held while a delivery is mid-way. */
  userInput(key: string, data: string): void
  deliver(key: string, text: string, opts?: DeliverOptions): Promise<{ queuedMs: number; via: DeliveryVia; inboxName?: string }>
  /**
   * Type what waits for the session now instead of waiting for the agent to be
   * idle or the person to stop typing; inbox messages up to `upTo` only. Still
   * refused over a permission dialog or text the person has not sent.
   */
  sendNow(key: string, upTo?: string): Promise<{ via: 'typed' | 'queued' | 'none' }>
  /** Why a message handed over now would not be read at once; null = it would be. */
  unready(key: string): Promise<Unready | null>
  /** The agent's state changed: an inbox message may now be typed to wake it. */
  poke(key: string): void
  /** The session is gone: drop what was kept for it. */
  forget(key: string): void
}

function coded(code: string, message: string): Error {
  return Object.assign(new Error(message), { code })
}

function stillWanted(opts: DeliverOptions): void {
  if (opts.still?.() === false) throw coded('NOT_ALLOWED', 'the sender may no longer send')
}

export function isBlocked(activity: Activity | null): boolean {
  return activity?.state === 'waiting' && activity.waitingFor === 'permission'
}

/**
 * One paste. Control characters other than a line break and a tab are taken
 * out, ESC with them, so no text can hold or rebuild the marker that ends the
 * paste early and turns the rest of it into keys.
 */
export function bracketedPaste(text: string): string {
  return PASTE_START + text.replace(/\x1b\[20[01]~/g, '').replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '') + PASTE_END
}

/**
 * Wrap a message so the receiving agent can tell who sent it. `from` null =
 * VibeFlow itself. A sender cannot forge the tag from inside its text.
 */
export function frameMessage(from: { id: string; title: string } | 'person' | null, text: string): string {
  const sender = from === 'person' ? from : from ? `${from.id} ${from.title}`.replace(/["\r\n]/g, ' ') : 'vibeflow'
  const body = text.replace(/<(\/?)vibeflow/gi, '‹$1vibeflow')
  return `<vibeflow from="${sender}">\n${body}\n</vibeflow>`
}

function quietFromEnv(): number {
  const n = Number(process.env.VIBEFLOW_QUIET_MS)
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_QUIET_MS
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const PASTED = /\x1b\[200~[\s\S]*?(\x1b\[201~|$)/g
// The terminal answering a query (tmux asks xterm.js for its colours and version
// on every attach) arrives as input too: OSC and DCS replies are not keys.
const TERMINAL_REPLIES = /\x1b[\]P^_X][\s\S]*?(\x07|\x1b\\|$)/g
const ESCAPES = /\x1b(\[[0-9;?<=>]*[ -\/]*[@-~]|O.|.)?/g
const CLEARS_INPUT = /[\r\n\x03\x15]/

/**
 * Whether a person's input box still holds text after these keys. Enter,
 * Ctrl+C and Ctrl+U empty it; any visible character or paste fills it.
 * Deleting it by hand still counts as text until one of those, so an unsure
 * reading never sends a message on top of someone's words.
 */
export function draftAfter(before: boolean, data: string): boolean {
  const keys = data.replace(PASTED, 'x').replace(TERMINAL_REPLIES, '').replace(ESCAPES, '')
  let draft = before
  for (const ch of keys) {
    if (CLEARS_INPUT.test(ch)) draft = false
    else if (ch >= ' ' && ch !== '\x7f') draft = true
  }
  return draft
}

// An agent stopped by a usage limit sits at its prompt like one that ended its turn.
const isIdle = (a: Activity | null) => !a || a.state === 'unknown' || (a.state === 'waiting' && (a.waitingFor === 'input' || a.waitingFor === 'quota'))

export function createMailbox(options: MailboxOptions): Mailbox {
  const lastInput = new Map<string, number>()
  const drafts = new Set<string>()
  const held = new Map<string, string[]>()
  const turns = new Map<string, Promise<unknown>>()
  const retries = new Map<string, ReturnType<typeof setTimeout>>()
  const hurried = new Set<string>()
  const hurry = (key: string) => hurried.has(key) && !drafts.has(key)

  /** Whether this input emptied a box that held a draft. */
  function noteInput(key: string, data: string): boolean {
    lastInput.set(key, Date.now())
    const had = drafts.has(key)
    if (draftAfter(had, data)) drafts.add(key)
    else drafts.delete(key)
    return had && !drafts.has(key)
  }

  /**
   * An idle agent reports nothing more, so a message left in its inbox would
   * wait until someone typed; keep trying while one is there.
   */
  function retryLater(key: string): void {
    if (retries.has(key)) return
    const timer = setTimeout(() => {
      retries.delete(key)
      poke(key)
    }, options.retryMs ?? DEFAULT_RETRY_MS)
    timer.unref?.()
    retries.set(key, timer)
  }

  function poke(key: string): void {
    const dir = options.inbox?.(key)
    if (!dir || !pendingMessages(dir) || turns.has(key)) return
    void enqueue(key, () => wake(key, dir)).catch(() => {})
  }

  async function waitForQuiet(key: string, started: number, opts: DeliverOptions): Promise<void> {
    const quiet = options.quietMs ?? quietFromEnv()
    const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    for (;;) {
      stillWanted(opts)
      if (hurry(key)) return
      const left = drafts.has(key) ? 250 : (lastInput.get(key) ?? 0) + quiet - Date.now()
      if (left <= 0) return
      if (Date.now() - started > timeout) {
        throw coded('TIMEOUT', drafts.has(key) ? 'the input box still holds unsent text' : 'the terminal never went quiet')
      }
      await sleep(Math.min(left, 250))
    }
  }

  function enqueue<T>(key: string, job: () => Promise<T>): Promise<T> {
    const run = (turns.get(key) ?? Promise.resolve()).catch(() => {}).then(job)
    turns.set(key, run)
    void run.finally(() => {
      if (turns.get(key) !== run) return
      turns.delete(key)
      hurried.delete(key)
    }).catch(() => {})
    return run
  }

  async function unready(key: string): Promise<Unready | null> {
    const activity = options.activity(key)
    if (isBlocked(activity)) return 'dialog'
    if (!isIdle(activity)) return 'working'
    if (drafts.has(key)) return 'draft'
    return (await options.typedElsewhere?.(key)) ? 'elsewhere' : null
  }

  /** Type what waits in the inbox only if the agent would otherwise not see it until someone types. */
  async function wake(key: string, dir: string): Promise<DeliveryVia> {
    const quiet = options.quietMs ?? quietFromEnv()
    for (;;) {
      if (await unready(key)) {
        retryLater(key)
        return 'queued'
      }
      const left = hurry(key) ? 0 : (lastInput.get(key) ?? 0) + quiet - Date.now()
      if (left <= 0) break
      await sleep(Math.min(left, 250))
    }
    return (await typeInbox(key, dir)) ? 'typed' : 'hook'
  }

  async function typeInbox(key: string, dir: string, upTo?: string): Promise<boolean> {
    const taken = takeMessages(dir, upTo)
    if (!taken.length) return false
    await write(key, taken.map((m) => m.text).join('\n\n'))
    options.onTyped?.(key, taken.map((m) => m.name))
    return true
  }

  function refuseNow(key: string): void {
    if (drafts.has(key)) throw coded('DRAFT_PENDING', 'the input box still holds unsent text')
    if (isBlocked(options.activity(key))) {
      throw coded('TARGET_BLOCKED', 'the agent is on a permission dialog; typing could answer it')
    }
  }

  async function type(key: string, text: string, opts: DeliverOptions, started: number) {
    await waitForQuiet(key, started, opts)
    stillWanted(opts)
    if (!opts.force && isBlocked(options.activity(key))) {
      throw coded('TARGET_BLOCKED', 'the agent is on a permission dialog; typing could answer it')
    }
    await write(key, text)
    return { queuedMs: Date.now() - started, via: 'typed' as const }
  }

  async function write(key: string, text: string): Promise<void> {
    held.set(key, [])
    try {
      options.write(key, bracketedPaste(text))
      await sleep(PASTE_GAP_MS)
      options.write(key, '\r')
    } finally {
      const keys = held.get(key) ?? []
      held.delete(key)
      if (keys.length) options.write(key, keys.join(''))
    }
  }

  return {
    userInput(key, data) {
      if (noteInput(key, data)) queueMicrotask(() => poke(key))
      const buffer = held.get(key)
      if (buffer) {
        buffer.push(data)
        return
      }
      options.write(key, data)
    },

    deliver(key, text, opts = {}) {
      const started = Date.now()
      return enqueue(key, async () => {
        stillWanted(opts)
        const dir = options.inbox?.(key)
        if (!dir) return type(key, text, opts, started)
        const inboxName = postMessage(dir, text)
        const via = await wake(key, dir)
        return { queuedMs: Date.now() - started, via, inboxName }
      })
    },

    async sendNow(key, upTo) {
      refuseNow(key)
      const dir = options.inbox?.(key)
      if (!dir) {
        if (!turns.has(key)) return { via: 'none' }
        hurried.add(key)
        return { via: 'queued' }
      }
      return enqueue(key, async () => {
        refuseNow(key)
        return { via: (await typeInbox(key, dir, upTo)) ? 'typed' : 'none' }
      })
    },

    unready,

    poke,

    forget(key) {
      clearTimeout(retries.get(key))
      retries.delete(key)
      lastInput.delete(key)
      drafts.delete(key)
      held.delete(key)
    },
  }
}
