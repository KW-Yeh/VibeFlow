/* One phone's sealed connection, as the computer sees it. */
import type { SessionScreen } from '../session-backend'
import { concat, type Bytes } from './bytes'
import { answerHandshake, type Channel, type Identity } from './crypto'
import { screenId, type Ledger, type Outcome } from './gateway'
import { MAX_FRAME, PROTOCOL, type HostMessage, type ItemKey, type PhoneMessage, type RemoteCommand, type RemoteDetail, type RemoteItem, type RemoteState } from './protocol'
import { FRAME, sealContext } from './relay-protocol'

export interface PhoneSessionOptions {
  identity: Identity
  room: string
  device: { id: string; dh: string }
  host: { name: string; version: string; run: string }
  ledger: Ledger
  send: (frame: Bytes) => void
  /** Proven to be the phone, or gone. */
  onLive: (live: boolean) => void
  savePush: (command: Extract<RemoteCommand, { name: 'push' }>) => Promise<void>
  state: () => Promise<RemoteState>
  detail: (item: ItemKey) => Promise<RemoteDetail | null>
  screen: (item: ItemKey) => Promise<SessionScreen | null>
  /** It opened an item's terminal. */
  onWatch: (item: ItemKey) => void
  /** A command ended: look again now rather than at the next event. */
  refresh: () => void
}

const SCREEN_MS = 1000
/** Room for the seal's tag and the relay's header. */
const MAX_PLAIN = MAX_FRAME - 200
const CHUNK = 60
/** How long a phone has to say that it is being looked at. */
const LOOKING_MS = 3000
const GONE_MS = 90_000

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function createPhoneSession(options: PhoneSessionOptions) {
  let channel: Channel | null = null
  /** Answered but not proven: the handshake's first message may be a recording. */
  let candidate: Channel | null = null
  let greeted = false
  let visible = false
  let heardAt = 0
  /** Those waiting to hear whether someone is looking at the phone. */
  let asking: ((looking: boolean) => void)[] = []
  let shown: RemoteState | null = null
  let rev = 0
  let detailOf: ItemKey | null = null
  let detailShown: RemoteDetail | null = null
  let screenOf: ItemKey | null = null
  let screenShown: SessionScreen | null = null
  let screenTimer: ReturnType<typeof setTimeout> | undefined
  /** Goes up at every end: what was still being opened then must not bring the session back. */
  let life = 0
  let closed = false
  let turn: Promise<unknown> = Promise.resolve()
  let outbox: Promise<unknown> = Promise.resolve()

  function say(message: HostMessage): void {
    const to = channel
    if (!to) return
    const text = JSON.stringify(message)
    // Never cut a message silently: too large is a bug in what built it.
    if (Buffer.byteLength(text) > MAX_PLAIN) return console.error(`[remote] a ${message.type} message is too large to send`)
    const sealed = to.seal(text)
    outbox = outbox.then(async () => {
      const body = await sealed
      if (channel === to) options.send(concat(new Uint8Array([FRAME.sealed]), body))
    }).catch((err) => console.error('[remote] could not send to a phone:', (err as Error).message))
  }

  function looking(yes: boolean): void {
    const waiting = asking
    asking = []
    for (const tell of waiting) tell(yes)
  }

  function end(): void {
    life += 1
    looking(false)
    clearTimeout(screenTimer)
    const was = channel
    channel = candidate = null
    greeted = visible = false
    shown = detailShown = null
    detailOf = screenOf = null
    if (was) options.onLive(false)
  }

  function sendState(next: RemoteState): void {
    if (!greeted) return
    if (!shown) {
      rev += 1
      const keys = Object.keys(next.items)
      if (Buffer.byteLength(JSON.stringify(next)) < MAX_PLAIN) say({ type: 'snapshot', rev, state: next })
      else {
        // A very long board goes over in parts; the lists come last, so nothing is listed before it is there.
        const none = { board: { todo: [], running: [], done: [] }, factory: { waiting: [], running: [], night: [], done: [] } }
        say({ type: 'snapshot', rev, state: { ...next, items: {}, lists: none } })
        for (let i = 0; i < keys.length; i += CHUNK) {
          rev += 1
          say({ type: 'patch', rev, set: Object.fromEntries(keys.slice(i, i + CHUNK).map((k) => [k, next.items[k]])), remove: [], ...(i + CHUNK >= keys.length ? { lists: next.lists } : {}) })
        }
      }
      shown = next
      return
    }
    const before = shown
    const set: Record<ItemKey, RemoteItem> = {}
    for (const [key, item] of Object.entries(next.items)) if (!same(before.items[key], item)) set[key] = item
    const remove = Object.keys(before.items).filter((key) => !next.items[key])
    const rest = {
      ...(same(before.lists, next.lists) ? {} : { lists: next.lists }),
      ...(same(before.night, next.night) ? {} : { night: next.night }),
      ...(same(before.projects, next.projects) ? {} : { projects: next.projects }),
    }
    shown = next
    if (!Object.keys(set).length && !remove.length && !Object.keys(rest).length) return
    rev += 1
    say({ type: 'patch', rev, set, remove, ...rest })
  }

  async function sendDetail(): Promise<void> {
    const item = detailOf
    if (!item) return
    const detail = await options.detail(item)
    if (item !== detailOf || !detail || same(detail, detailShown)) return
    detailShown = detail
    say({ type: 'detail', detail })
  }

  async function sendScreen(): Promise<void> {
    clearTimeout(screenTimer)
    const item = screenOf
    if (!item) return
    const now = visible || !screenShown ? await options.screen(item).catch(() => null) : screenShown
    if (item !== screenOf) return
    if (!now) {
      screenOf = null
      return say({ type: 'ended', what: 'screen', item })
    }
    const last = screenShown
    screenShown = now
    const added = last?.total !== undefined && now.total !== undefined ? now.total - last.total : -1
    if (last && last.cols === now.cols && last.rows === now.rows && (added === 0 || (added < 0 && last.data === now.data))) {
      // Nothing new.
    } else if (last && last.cols === now.cols && last.rows === now.rows && added > 0 && added <= now.data.length) {
      say({ type: 'screen', item, id: screenId(now), cols: now.cols, rows: now.rows, data: now.data.slice(-added), append: true })
    } else {
      say({ type: 'screen', item, id: screenId(now), cols: now.cols, rows: now.rows, data: now.data })
    }
    showSoon(SCREEN_MS)
  }

  const failed = (err: unknown) => console.error('[remote] could not update a phone:', (err as Error).message)

  function showSoon(ms: number): void {
    clearTimeout(screenTimer)
    screenTimer = setTimeout(() => void sendScreen().catch(failed), ms)
  }

  const settled = (id: string, outcome: Outcome) => {
    if (outcome.state === 'done') say({ type: 'done', id, ...(outcome.note ? { note: outcome.note } : {}), ...(outcome.item ? { item: outcome.item } : {}), ...(outcome.text !== undefined ? { text: outcome.text } : {}) })
    else if (outcome.state === 'failed') say({ type: 'failed', id, error: outcome.error })
  }

  async function hear(m: PhoneMessage): Promise<void> {
    if (m.type === 'hello') {
      say({ type: 'hello', protocol: PROTOCOL, host: options.host.name, version: options.host.version, run: options.host.run })
      greeted = true
      shown = null
      return sendState(await options.state())
    }
    if (!greeted) return
    switch (m.type) {
      case 'beat':
        return say({ type: 'beat' })
      case 'command':
      case 'outcome': {
        if (typeof m.id !== 'string' || !m.id || m.id.length > 64) return
        const running = m.type === 'command' ? options.ledger.run(m.id, m.command, options.savePush) : options.ledger.settled(m.id)
        if (!running) return say({ type: 'unknown', id: m.id })
        say({ type: 'accepted', id: m.id })
        void running.then((outcome) => {
          settled(m.id, outcome)
          options.refresh()
          // The next key answers the screen this one left.
          if (screenOf) showSoon(150)
        }).catch(failed)
        return
      }
      case 'presence':
        visible = m.visible === true
        return looking(visible)
      case 'watch':
        if (typeof m.item !== 'string') return
        if (m.what === 'detail') {
          detailOf = m.item
          detailShown = null
          return sendDetail()
        }
        screenOf = m.item
        screenShown = null
        options.onWatch(m.item)
        return sendScreen()
      case 'unwatch':
        if (m.what === 'detail') detailOf = null
        else screenOf = null
    }
  }

  async function open(body: Bytes): Promise<string | null> {
    const now = life
    if (candidate) {
      const trying = candidate
      candidate = null
      try {
        const text = await trying.open(body)
        if (life !== now) return null
        if (channel) end()
        channel = trying
        outbox = Promise.resolve()
        options.onLive(true)
        return text
      } catch {
        // A recording, or a frame of the connection that is still there.
      }
    }
    if (!channel) return null
    try {
      const text = await channel.open(body)
      return life === now ? text : null
    } catch {
      if (life === now) end()
      return null
    }
  }

  return {
    get live() { return channel !== null },
    /**
     * Asked every time: when the screen goes off, iOS stops the app before it can
     * say so, and its connection looks alive for a while after.
     */
    looking(): Promise<boolean> {
      if (!channel || !visible) return Promise.resolve(false)
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), LOOKING_MS)
        asking.push((yes) => { clearTimeout(timer); resolve(yes) })
        say({ type: 'presence' })
      })
    },
    /** iOS stops an app without closing its connection. */
    expire(): void {
      if (channel && Date.now() - heardAt > GONE_MS) end()
    },
    receive(frame: Uint8Array<ArrayBuffer>): void {
      if (closed) return
      turn = turn.then(async () => {
        const now = life
        const body = frame.slice(1)
        if (frame[0] === FRAME.start) {
          const { reply, channel: made } = await answerHandshake({ local: options.identity, remote: options.device.dh, context: sealContext(options.room, options.device.id) }, body)
          if (life !== now || closed) return
          candidate = made
          return options.send(concat(new Uint8Array([FRAME.answer]), reply))
        }
        if (frame[0] !== FRAME.sealed) return
        const text = await open(body)
        if (text !== null) heardAt = Date.now()
        if (text !== null) await hear(JSON.parse(text) as PhoneMessage)
      }).catch(() => undefined)
    },
    update(state: RemoteState): void {
      if (!channel) return
      sendState(state)
      void sendDetail().catch(failed)
    },
    end,
    /** For good: this phone is off the list, or remote is off. */
    close(): void {
      closed = true
      end()
    },
  }
}

export type PhoneSession = ReturnType<typeof createPhoneSession>
