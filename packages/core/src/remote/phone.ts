/*
 * The phone's end of the connection: pairing, the sealed channel, reconnecting,
 * and commands that run once. WebCrypto and WebSocket only; the app
 * (packages/mobile) draws what `onView` says, and the tests run it in Node.
 */
import { checkPublicIdentity, keyId, pairingCommitment, pairingNonce, pairingNumber, publicIdentity, signChallenge, startHandshake, type Channel, type Identity, type PublicIdentity } from './crypto'
import { concat, type Bytes } from './bytes'
import { PROTOCOL, type HostMessage, type ItemKey, type PhoneMessage, type RemoteCommand, type RemoteDetail, type RemoteErrorCode, type RemoteState } from './protocol'
import { CLOSE, FRAME, PING, PONG, sealContext, type PairingStep } from './relay-protocol'

/** A computer this phone is paired with. Safe to store as it is. */
export interface PairedHost extends PublicIdentity {
  /** The host's room at the relay: its `keyId`. */
  room: string
  name: string
  /** This phone's own id there. */
  device: string
}

const socketUrl = (origin: string, path: string) => origin.replace(/^http/, 'ws') + path

// ---------------------------------------------------------------- pairing

export type PairFailure = 'BAD_CODE' | 'REFUSED' | 'TAMPERED' | 'OFFLINE' | 'TIMEOUT'

export class PairError extends Error {
  readonly code: PairFailure
  constructor(code: PairFailure) {
    super(code)
    this.code = code
  }
}

export interface PairOptions {
  /** The relay, which is also where the app was loaded from. */
  origin: string
  code: string
  identity: Identity
  /** What the computer calls this phone. */
  name: string
  /**
   * Show these six digits; resolve true once the person says the computer shows
   * the same. Both ends must say so: the relay alone could claim the computer did.
   */
  onNumber: (number: string, hostName: string) => Promise<boolean>
  signal?: AbortSignal
}

export function pairPhone(options: PairOptions): Promise<PairedHost> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(socketUrl(options.origin, `/ws/pair/${encodeURIComponent(options.code)}`))
    let commit: { commitment: string; host: string } | null = null
    let host: PairedHost | null = null
    let phone: (PublicIdentity & { nonce: string }) | null = null
    let settled = false
    let same = false
    let allowed = false
    const end = (error: PairFailure | null, value?: PairedHost) => {
      if (settled) return
      settled = true
      socket.close()
      if (error) reject(new PairError(error))
      else resolve(value!)
    }
    options.signal?.addEventListener('abort', () => end('REFUSED'))
    const step = async (s: PairingStep) => {
      if (s.step === 'refused') return end('REFUSED')
      if (s.step === 'commit' && !commit) {
        commit = { commitment: String(s.commitment), host: String(s.host).slice(0, 80) }
        phone = { ...(await publicIdentity(options.identity)), nonce: pairingNonce() }
        const mine: PairingStep = { step: 'phone', ...phone, name: options.name }
        return socket.send(JSON.stringify({ t: 'pair', data: mine }))
      }
      if (s.step === 'open' && commit && phone && !host) {
        const side = { sign: s.sign, dh: s.dh, nonce: s.nonce }
        const keys = await checkPublicIdentity(side)
        if ((await pairingCommitment(side)) !== commit.commitment) return end('TAMPERED')
        const [number, room, device] = await Promise.all([pairingNumber(side, phone), keyId(keys.sign), keyId(phone.sign)])
        const made = { ...keys, room, device, name: commit.host }
        host = made
        // Not waited for here: the computer may answer first.
        options.onNumber(number, commit.host).then((yes) => {
          if (!yes) return end('REFUSED')
          same = true
          if (allowed) end(null, made)
        }, () => end('REFUSED'))
        return
      }
      if (s.step === 'allowed' && host && !allowed) {
        allowed = true
        if (same) end(null, host)
        return
      }
      end('TAMPERED')
    }
    let turn = Promise.resolve()
    socket.onmessage = (event) => {
      turn = turn.then(async () => {
        const message = JSON.parse(String(event.data)) as { t: string; data?: PairingStep }
        if (message.t === 'pair' && message.data) await step(message.data)
      }).catch(() => end('TAMPERED'))
    }
    socket.onclose = (event) => {
      // Allowed by the computer, which then closes: only the person's yes is still missing.
      void turn.then(() => allowed ? undefined : end(event.code === CLOSE.badCode ? 'BAD_CODE' : event.code === CLOSE.timeout ? 'TIMEOUT' : event.code === 1000 ? 'REFUSED' : 'OFFLINE'))
    }
  })
}

// ---------------------------------------------------------------- the connection

export type LinkPhase =
  /** The first time, or again after a drop: `state` still holds what was last seen. */
  | 'connecting'
  | 'online'
  /** The relay is reachable; the computer is not. */
  | 'host-offline'
  /** The computer's VibeFlow is too old for this app. */
  | 'outdated'
  /** The computer took this phone off its list: delete what is stored and pair again. Final. */
  | 'revoked'
  /** The app is open in another window; `wake()` takes it back. */
  | 'replaced'

export interface LinkView {
  phase: LinkPhase
  state: RemoteState | null
  /** When `state` last came from the computer. */
  updatedAt: number | null
  hostVersion: string | null
  /** The relay's push key, once known. */
  vapid: string | null
}

/** `sent`: on its way. `accepted`: the computer runs it. `checking`: the connection dropped, and the result is being asked for. */
export type SendStage = 'sent' | 'accepted' | 'checking'
export type SendResult =
  | { ok: true; note?: string; item?: ItemKey; text?: string }
  /** `NOT_RECEIVED`: it never reached the computer, so sending again is safe. */
  /** `UNCERTAIN`: VibeFlow restarted on the computer meanwhile, so it may have run. */
  | { ok: false; code: RemoteErrorCode | 'OFFLINE' | 'NOT_RECEIVED' | 'UNCERTAIN'; message: string }

export interface Screen {
  item: ItemKey
  /** Send it with every key as `seen`. */
  id: string
  cols: number
  rows: number
  /** What to write; `reset` first when it is a whole new screen. */
  data: string
  reset: boolean
}

export interface LinkOptions {
  origin: string
  identity: Identity
  host: PairedHost
  /** This app's version, for the computer's log. */
  app: string
  /** The last state kept on the phone, shown until a new one arrives. */
  last?: { state: RemoteState; updatedAt: number } | null
  onView: (view: LinkView) => void
  onDetail: (detail: RemoteDetail) => void
  onScreen: (screen: Screen) => void
  onScreenEnded: (item: ItemKey) => void
}

/** Works with every host back to this one. */
const OLDEST_HOST = 1
const PING_MS = 25_000
const PONG_MS = 8_000
const HANDSHAKE_MS = 10_000
const ASLEEP_MS = 15_000
const RETRY_MS = [500, 1000, 2000, 4000, 8000, 15_000]

interface Pending {
  /** The host's `run` when it was sent. */
  run: string
  onStage?: (stage: SendStage) => void
  settle: (result: SendResult) => void
}

export class PhoneLink {
  private readonly options: LinkOptions
  private view: LinkView
  private socket: WebSocket | null = null
  private channel: Channel | null = null
  private outbox: Promise<unknown> = Promise.resolve()
  private rev = -1
  private run = ''
  private retries = 0
  private retryTimer: ReturnType<typeof setTimeout> | undefined
  private pingTimer: ReturnType<typeof setTimeout> | undefined
  private deadline: ReturnType<typeof setTimeout> | undefined
  private closed = false
  private readonly pending = new Map<string, Pending>()
  private readonly watching = new Map<'detail' | 'screen', ItemKey>()
  private visible = true

  constructor(options: LinkOptions) {
    this.options = options
    this.view = { phase: 'connecting', state: options.last?.state ?? null, updatedAt: options.last?.updatedAt ?? null, hostVersion: null, vapid: null }
    this.connect()
  }

  get current(): LinkView {
    return this.view
  }

  /** Runs once on the computer, or not at all. Never queued: offline, it fails at once. */
  send(command: RemoteCommand, onStage?: (stage: SendStage) => void): Promise<SendResult> {
    if (this.view.phase !== 'online') return Promise.resolve({ ok: false, code: 'OFFLINE', message: '沒有連上電腦，沒有送出' })
    const id = crypto.randomUUID()
    return new Promise((settle) => {
      this.pending.set(id, { run: this.run, onStage, settle })
      onStage?.('sent')
      this.say({ type: 'command', id, command })
    })
  }

  /** One item's conversation, or its terminal. A second call replaces the first; both survive reconnecting. */
  watch(what: 'detail' | 'screen', item: ItemKey): void {
    this.watching.set(what, item)
    if (this.view.phase === 'online') this.say({ type: 'watch', what, item })
  }

  unwatch(what: 'detail' | 'screen'): void {
    if (!this.watching.delete(what)) return
    if (this.view.phase === 'online') this.say({ type: 'unwatch', what })
  }

  /** Call on every visibility change: a visible app gets no push, and one that comes back checks its connection. */
  setVisible(visible: boolean): void {
    this.visible = visible
    if (this.view.phase === 'online') this.say({ type: 'presence', visible })
    if (visible) this.wake()
  }

  /** The network or the app came back: do not wait for a timer. */
  wake(): void {
    if (this.closed || this.view.phase === 'revoked') return
    if (this.socket?.readyState === WebSocket.OPEN) return this.ping(3000)
    if (this.socket?.readyState === WebSocket.CONNECTING) return
    this.retries = 0
    this.connect()
  }

  close(): void {
    this.closed = true
    this.drop()
    for (const p of this.pending.values()) p.settle({ ok: false, code: 'OFFLINE', message: '連線已關閉，請重新確認結果' })
    this.pending.clear()
  }

  // -------------------------------------------------------------- inside

  private show(change: Partial<LinkView>): void {
    this.view = { ...this.view, ...change }
    this.options.onView(this.view)
  }

  private drop(): void {
    clearTimeout(this.retryTimer)
    clearTimeout(this.pingTimer)
    clearTimeout(this.deadline)
    const socket = this.socket
    this.socket = null
    this.channel = null
    if (!socket) return
    socket.onmessage = socket.onclose = socket.onerror = null
    socket.close()
  }

  private retry(quietly = false): void {
    this.drop()
    if (this.closed) return
    if (!quietly && this.view.phase !== 'connecting') this.show({ phase: 'connecting' })
    for (const p of this.pending.values()) p.onStage?.('checking')
    const wait = RETRY_MS[Math.min(this.retries++, RETRY_MS.length - 1)]
    this.retryTimer = setTimeout(() => this.connect(), wait * (0.75 + Math.random() / 2))
  }

  private connect(): void {
    this.drop()
    const { origin, host } = this.options
    const socket = new WebSocket(socketUrl(origin, `/ws/device/${host.room}/${host.device}`))
    socket.binaryType = 'arraybuffer'
    this.socket = socket
    if (this.view.phase !== 'connecting') this.show({ phase: 'connecting' })
    let finish: ((reply: Bytes) => Promise<Channel>) | null = null
    this.deadline = setTimeout(() => this.retry(), HANDSHAKE_MS)

    const greet = async () => {
      this.channel = null
      const hello = await startHandshake({ local: this.options.identity, remote: host.dh, context: sealContext(host.room, host.device) })
      if (this.socket !== socket) return
      finish = hello.finish
      clearTimeout(this.deadline)
      // The relay still counts a computer that fell asleep a moment ago as there.
      this.deadline = setTimeout(() => {
        away()
        this.deadline = setTimeout(() => this.retry(), ASLEEP_MS)
      }, HANDSHAKE_MS)
      socket.send(concat(new Uint8Array([FRAME.start]), hello.message))
    }
    const away = () => {
      finish = null
      this.channel = null
      clearTimeout(this.deadline)
      for (const p of this.pending.values()) p.onStage?.('checking')
      this.show({ phase: 'host-offline' })
    }
    const control = async (m: { t: string; nonce?: string; host?: boolean; vapid?: string; online?: boolean }) => {
      if (m.t === 'challenge') {
        const signature = await signChallenge(this.options.identity, { origin, room: host.room, role: 'device', nonce: String(m.nonce) })
        socket.send(JSON.stringify({ t: 'auth', signature }))
      } else if (m.t === 'ready') {
        this.retries = 0
        this.show({ vapid: m.vapid ?? null })
        this.ping(PONG_MS, PING_MS)
        await (m.host ? greet() : away())
      } else if (m.t === 'host') await (m.online ? greet() : away())
    }
    const payload = async (data: Uint8Array) => {
      const body = data.slice(1)
      if (data[0] === FRAME.answer && finish) {
        this.channel = await finish(body)
        finish = null
        this.outbox = Promise.resolve()
        this.say({ type: 'hello', protocol: PROTOCOL, app: this.options.app })
        this.say({ type: 'presence', visible: this.visible })
      } else if (data[0] === FRAME.sealed && this.channel) {
        this.hear(JSON.parse(await this.channel.open(body)) as HostMessage)
      }
      // A late frame of the channel before this one: nothing to do with it.
    }
    let turn: Promise<unknown> = Promise.resolve()
    socket.onmessage = (event) => {
      if (event.data === PONG) return this.ping(PONG_MS, PING_MS)
      turn = turn
        .then(() => (this.socket !== socket ? undefined : typeof event.data === 'string' ? control(JSON.parse(event.data)) : payload(new Uint8Array(event.data as ArrayBuffer))))
        .catch(() => { if (this.socket === socket) this.retry() })
    }
    socket.onclose = (event) => {
      if (this.socket !== socket) return
      if (event.code === CLOSE.revoked || event.code === CLOSE.replaced) {
        this.drop()
        this.show({ phase: event.code === CLOSE.replaced ? 'replaced' : 'revoked' })
        return
      }
      // A relay set up again does not know this phone until the computer has been there.
      if (event.code === CLOSE.denied) this.show({ phase: 'host-offline' })
      this.retry(event.code === CLOSE.denied)
    }
  }

  private ping(within: number, after = 0): void {
    clearTimeout(this.pingTimer)
    this.pingTimer = setTimeout(() => {
      if (this.socket?.readyState !== WebSocket.OPEN) return
      if (this.view.phase === 'online') this.say({ type: 'beat' })
      else this.socket.send(PING)
      this.pingTimer = setTimeout(() => this.retry(), within)
    }, after)
  }

  private say(message: PhoneMessage): void {
    const { channel, socket } = this
    if (!channel || !socket) return
    const sealed = channel.seal(JSON.stringify(message))
    this.outbox = this.outbox.then(async () => {
      const bytes = concat(new Uint8Array([FRAME.sealed]), await sealed)
      if (this.channel === channel && socket.readyState === WebSocket.OPEN) socket.send(bytes)
    })
  }

  private finished(id: string, result: SendResult): void {
    const p = this.pending.get(id)
    this.pending.delete(id)
    p?.settle(result)
  }

  private hear(m: HostMessage): void {
    switch (m.type) {
      case 'hello':
        clearTimeout(this.deadline)
        if (m.protocol < OLDEST_HOST) return this.show({ phase: 'outdated', hostVersion: m.version })
        this.run = m.run
        this.view = { ...this.view, hostVersion: m.version }
        return
      case 'snapshot':
        this.rev = m.rev
        this.show({ phase: 'online', state: m.state, updatedAt: Date.now() })
        // Everything asked before the drop: what became of it, never a second time.
        for (const id of this.pending.keys()) this.say({ type: 'outcome', id })
        for (const [what, item] of this.watching) this.say({ type: 'watch', what, item })
        return
      case 'patch': {
        const { state } = this.view
        if (!state || m.rev !== this.rev + 1) return this.retry()
        this.rev = m.rev
        const items = { ...state.items, ...m.set }
        for (const key of m.remove) delete items[key]
        return this.show({
          updatedAt: Date.now(),
          state: { ...state, items, ...(m.lists ? { lists: m.lists } : {}), ...(m.night ? { night: m.night } : {}), ...(m.projects ? { projects: m.projects } : {}) },
        })
      }
      case 'beat':
        return this.ping(PONG_MS, PING_MS)
      case 'presence':
        return this.say({ type: 'presence', visible: this.visible })
      case 'accepted':
        return this.pending.get(m.id)?.onStage?.('accepted')
      case 'done':
        return this.finished(m.id, { ok: true, ...(m.note ? { note: m.note } : {}), ...(m.item ? { item: m.item } : {}), ...(m.text !== undefined ? { text: m.text } : {}) })
      case 'failed':
        return this.finished(m.id, { ok: false, code: m.error.code, message: m.error.message })
      case 'unknown':
        return this.finished(m.id, this.pending.get(m.id)?.run === this.run
          ? { ok: false, code: 'NOT_RECEIVED', message: '電腦沒有收到，可以再送一次' }
          : { ok: false, code: 'UNCERTAIN', message: '電腦上的 VibeFlow 重新啟動過，無法確認有沒有執行。請先看目前的狀態，再決定要不要重送。' })
      case 'detail':
        if (this.watching.get('detail') === m.detail.item) this.options.onDetail(m.detail)
        return
      case 'screen':
        if (this.watching.get('screen') === m.item) this.options.onScreen({ item: m.item, id: m.id, cols: m.cols, rows: m.rows, data: m.data, reset: !m.append })
        return
      case 'ended':
        if (this.watching.get('screen') === m.item) this.options.onScreenEnded(m.item)
    }
  }
}
