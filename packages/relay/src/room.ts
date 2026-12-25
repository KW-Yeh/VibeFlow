/*
 * One computer's meeting point: its socket, its phones' sockets, and the list
 * of phones it lets in. It checks who connects and passes payloads on; it has
 * no key that opens one. Sockets hibernate, so everything a socket needs is in
 * its attachment.
 */
import { DurableObject } from 'cloudflare:workers'
import { concat, fromBase64Url, toBase64Url, utf8 } from '../../core/src/remote/bytes'
import { keyId, verifyChallenge } from '../../core/src/remote/crypto'
import { MAX_FRAME } from '../../core/src/remote/protocol'
import { CLOSE, ID_LENGTH, PAIR_ALPHABET, PAIR_CODE_LENGTH, PING, PONG, type HostToRelay, type RelayToDevice, type RelayToHost, type RelayToPairing } from '../../core/src/remote/relay-protocol'
import type { Pairing } from './pairing'
import { createVapidKeys, sendPush, vapidPublicKey, type VapidKeys } from './push'

export interface Env {
  ROOM: DurableObjectNamespace<Room>
  PAIRING: DurableObjectNamespace<Pairing>
  ASSETS: Fetcher
  /** Connections per address: strangers must not use up the day's free requests to the rooms. */
  CONNECTIONS?: RateLimit
  /** SHA-256 of the registration code, base64url. Unset = no new computer can register. */
  REGISTRATION_HASH?: string
}

type Role = 'host' | 'device' | 'pairing'
interface Attachment {
  role: Role
  origin: string
  room: string
  /** The device's id. */
  id: string
  nonce: string
  /** When an unproven socket is closed; absent = proven. */
  until?: number
  provenAt?: number
}

const AUTH_MS = 15_000
const MAX_DEVICES = 20
const MAX_UNPROVEN = 50
const MAX_CONTROL = 16_000
/** The computer pings every 30 seconds; one that fell asleep never says goodbye. */
const HOST_SILENT_MS = 80_000
const PAIRING_MS = 5 * 60_000

const sha256 = async (text: string) => toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(text))))
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length > 0 && value.length <= max

export class Room extends DurableObject<Env> {
  /** The computer's messages run one after another: each may wait on storage or another object. */
  private turn: Promise<unknown> = Promise.resolve()
  private keys: Promise<VapidKeys> | null = null

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG))
  }

  /** The worker has checked the path; `role` and `id` come from it. */
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const role = url.searchParams.get('role') as Role
    const room = url.searchParams.get('room')!
    const id = url.searchParams.get('id') ?? ''
    const pair = new WebSocketPair()
    const [client, server] = [pair[0], pair[1]]
    const nonce = toBase64Url(crypto.getRandomValues(new Uint8Array(32)))
    if (role === 'pairing') {
      // The code's own object let it through; the room has the last word.
      const code = await this.ctx.storage.get<string>('pairing')
      if (code) await this.ctx.storage.delete('pairing')
      if (!code || code !== id || !this.host() || this.sockets('pairing').length) {
        this.ctx.acceptWebSocket(server, ['refused'])
        server.close(CLOSE.badCode, 'no pairing')
        return new Response(null, { status: 101, webSocket: client })
      }
      this.accept(server, { role, origin: url.origin, room, id, nonce, until: Date.now() + PAIRING_MS })
      this.send<RelayToPairing>(server, { t: 'joined' })
      this.toHost({ t: 'pair-joined' })
    } else {
      this.makeRoom()
      this.accept(server, { role, origin: url.origin, room, id, nonce, until: Date.now() + AUTH_MS })
      server.send(JSON.stringify({ t: 'challenge', nonce }))
    }
    await this.wakeAt((server.deserializeAttachment() as Attachment).until!)
    return new Response(null, { status: 101, webSocket: client })
  }

  /** Anyone may ask to come in; the one who asked longest ago without proof makes room. */
  private makeRoom(): void {
    const waiting = this.ctx.getWebSockets('member').filter((s) => s.readyState === WebSocket.OPEN && (s.deserializeAttachment() as Attachment).until)
    if (waiting.length < MAX_UNPROVEN) return
    const until = (s: WebSocket) => (s.deserializeAttachment() as Attachment).until!
    waiting.reduce((a, b) => (until(b) < until(a) ? b : a)).close(CLOSE.timeout, 'too many')
  }

  private accept(socket: WebSocket, attachment: Attachment): void {
    // A tag cannot change later, so `sockets` tells a proven member by its attachment.
    this.ctx.acceptWebSocket(socket, [attachment.role === 'pairing' ? 'pairing' : 'member'])
    socket.serializeAttachment(attachment)
  }

  private sockets(role: Role, id?: string): WebSocket[] {
    return this.ctx.getWebSockets(role === 'pairing' ? 'pairing' : 'member').filter((s) => {
      const a = s.deserializeAttachment() as Attachment
      return s.readyState === WebSocket.OPEN && a.role === role && (role === 'pairing' || !a.until) && (id === undefined || a.id === id)
    })
  }

  private host(): WebSocket | undefined {
    return this.sockets('host')[0]
  }

  private send<T>(socket: WebSocket | undefined, message: T): void {
    socket?.send(JSON.stringify(message))
  }

  private toHost(message: RelayToHost): void {
    this.send(this.host(), message)
  }

  private async wakeAt(at: number): Promise<void> {
    const set = await this.ctx.storage.getAlarm()
    if (set === null || set > at) await this.ctx.storage.setAlarm(at)
  }

  async alarm(): Promise<void> {
    let next = Infinity
    for (const socket of this.ctx.getWebSockets()) {
      const until = (socket.deserializeAttachment() as Attachment | null)?.until
      if (!until || socket.readyState !== WebSocket.OPEN) continue
      if (until <= Date.now()) socket.close(CLOSE.timeout, 'timeout')
      else next = Math.min(next, until)
    }
    if (next < Infinity) await this.ctx.storage.setAlarm(next)
  }

  async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    const a = socket.deserializeAttachment() as Attachment
    try {
      if (typeof data !== 'string') return this.forward(socket, a, data)
      if (data.length > (a.role === 'host' ? MAX_FRAME : MAX_CONTROL)) return socket.close(CLOSE.badMessage, 'too large')
      const message = JSON.parse(data) as Record<string, unknown>
      if (a.role === 'pairing') {
        if (message.t === 'pair') this.toHost({ t: 'pair', data: message.data })
        return
      }
      if (a.until) return await (a.role === 'host' ? this.proveHost(socket, a, message) : this.proveDevice(socket, a, message))
      if (a.role !== 'host') return
      const run = this.turn.then(() => this.fromHost(a, message as unknown as HostToRelay))
      this.turn = run.catch(() => undefined)
      await run
    } catch {
      socket.close(CLOSE.badMessage, 'bad message')
    }
  }

  private forward(socket: WebSocket, a: Attachment, data: ArrayBuffer): void {
    if (a.until || a.role === 'pairing' || data.byteLength > MAX_FRAME) return socket.close(CLOSE.badMessage, 'bad message')
    if (a.role === 'device') {
      this.host()?.send(concat(utf8(a.id), new Uint8Array(data)))
      return
    }
    const id = new TextDecoder().decode(data.slice(0, ID_LENGTH))
    this.sockets('device', id)[0]?.send(data.slice(ID_LENGTH))
  }

  private async proveHost(socket: WebSocket, a: Attachment, m: Record<string, unknown>): Promise<void> {
    const deny = (why: string) => socket.close(CLOSE.denied, why)
    if (m.t !== 'auth' || !isText(m.sign, 200) || !isText(m.signature, 200)) return deny('auth')
    if ((await keyId(m.sign)) !== a.room) return deny('key')
    if (!(await verifyChallenge(m.sign, { origin: a.origin, room: a.room, role: 'host', nonce: a.nonce }, m.signature))) return deny('signature')
    if (!(await this.ctx.storage.get('registered'))) {
      // Hashes are compared, so how long it takes says nothing about the code.
      if (!this.env.REGISTRATION_HASH || !isText(m.code, 200) || (await sha256(m.code)) !== this.env.REGISTRATION_HASH) return deny('code')
      await this.ctx.storage.put('registered', true)
    }
    for (const old of this.sockets('host')) old.close(CLOSE.replaced, 'replaced')
    this.proven(socket, a)
    const devices = this.sockets('device')
    this.send<RelayToHost>(socket, { t: 'ready', online: devices.map((d) => (d.deserializeAttachment() as Attachment).id) })
    for (const device of devices) this.send<RelayToDevice>(device, { t: 'host', online: true })
  }

  private async proveDevice(socket: WebSocket, a: Attachment, m: Record<string, unknown>): Promise<void> {
    const sign = await this.ctx.storage.get<string>(`device:${a.id}`)
    // Without a list from the computer nobody was taken off it: a relay set up again starts empty.
    if (!sign) return (await this.ctx.storage.get('listed')) ? socket.close(CLOSE.revoked, 'revoked') : socket.close(CLOSE.denied, 'no list yet')
    if (m.t !== 'auth' || !isText(m.signature, 200) || !(await verifyChallenge(sign, { origin: a.origin, room: a.room, role: 'device', nonce: a.nonce }, m.signature))) {
      return socket.close(CLOSE.denied, 'signature')
    }
    // The list may have changed while the signature was checked.
    if (!(await this.ctx.storage.get(`device:${a.id}`))) return socket.close(CLOSE.revoked, 'revoked')
    this.dropSilentHost()
    const vapid = await vapidPublicKey(await this.vapid())
    for (const old of this.sockets('device', a.id)) old.close(CLOSE.replaced, 'replaced')
    this.proven(socket, a)
    this.send<RelayToDevice>(socket, { t: 'ready', host: Boolean(this.host()), vapid })
    this.toHost({ t: 'online', device: a.id })
  }

  private dropSilentHost(): void {
    const host = this.host()
    if (!host) return
    const { provenAt } = host.deserializeAttachment() as Attachment
    const heard = this.ctx.getWebSocketAutoResponseTimestamp(host)?.getTime() ?? 0
    if (Date.now() - Math.max(heard, provenAt ?? 0) > HOST_SILENT_MS) host.close(CLOSE.timeout, 'silent')
  }

  private proven(socket: WebSocket, a: Attachment): void {
    const { until: _until, ...rest } = a
    socket.serializeAttachment({ ...rest, provenAt: Date.now() })
  }

  private async fromHost(a: Attachment, m: HostToRelay): Promise<void> {
    switch (m.t) {
      case 'devices':
        await this.setDevices(m.list)
        return this.toHost({ t: 'devices-saved' })
      case 'pair-open': {
        if (typeof m.code !== 'string' || m.code.length !== PAIR_CODE_LENGTH || [...m.code].some((c) => !PAIR_ALPHABET.includes(c))) throw new Error('code')
        await this.closePairing()
        await this.ctx.storage.put('pairing', m.code)
        const ok = await this.env.PAIRING.get(this.env.PAIRING.idFromName(m.code)).open(a.room)
        if (!ok) await this.ctx.storage.delete('pairing')
        return this.toHost({ t: 'pair-opened', code: m.code, ok })
      }
      case 'pair-close':
        return this.closePairing()
      case 'pair':
        return this.send<RelayToPairing>(this.sockets('pairing')[0], { t: 'pair', data: m.data })
      case 'push': {
        if (!isText(m.id, 64) || !isText(m.endpoint, 2000) || !isText(m.body, 6000) || !isText(m.topic, 200) || !Number.isInteger(m.ttl) || m.ttl < 0 || m.ttl > 86_400) throw new Error('push')
        // Not waited for: a slow push service must not hold up the rest.
        this.ctx.waitUntil(this.push(a.origin, m))
      }
    }
  }

  private async push(origin: string, m: Extract<HostToRelay, { t: 'push' }>): Promise<void> {
    let result: { status: number; reason: string }
    try {
      result = await sendPush(await this.vapid(), origin, { endpoint: m.endpoint, body: fromBase64Url(m.body), ttl: m.ttl, topic: m.topic })
    } catch {
      result = { status: 0, reason: 'UNREACHABLE' }
    }
    this.toHost({ t: 'push-result', id: m.id, ...result })
  }

  private async setDevices(list: { id: string; sign: string }[]): Promise<void> {
    if (!Array.isArray(list) || list.length > MAX_DEVICES) throw new Error('devices')
    const wanted = new Map<string, string>()
    for (const d of list) {
      if (!isText(d?.sign, 200) || (await keyId(d.sign)) !== d.id) throw new Error('device')
      wanted.set(`device:${d.id}`, d.sign)
    }
    const saved = await this.ctx.storage.list<string>({ prefix: 'device:' })
    const gone = [...saved.keys()].filter((k) => !wanted.has(k))
    if (gone.length) await this.ctx.storage.delete(gone)
    await this.ctx.storage.put({ ...Object.fromEntries(wanted), listed: true })
    for (const socket of this.sockets('device')) {
      if (!wanted.has(`device:${(socket.deserializeAttachment() as Attachment).id}`)) socket.close(CLOSE.revoked, 'revoked')
    }
  }

  private async closePairing(): Promise<void> {
    const code = await this.ctx.storage.get<string>('pairing')
    if (code) {
      await this.ctx.storage.delete('pairing')
      await this.env.PAIRING.get(this.env.PAIRING.idFromName(code)).close()
    }
    for (const socket of this.sockets('pairing')) socket.close(1000, 'closed')
  }

  /** One key for the whole relay: a phone's browser holds a single push subscription, made for one key, whichever computers it is paired with. */
  private vapid(): Promise<VapidKeys> {
    this.keys ??= this.env.ROOM.get(this.env.ROOM.idFromName('vapid')).relayKeys().catch((err) => {
      this.keys = null
      throw err
    })
    return this.keys
  }

  /** Only of the room that keeps the key; its name is too short for a computer's. */
  async relayKeys(): Promise<VapidKeys> {
    const saved = await this.ctx.storage.get<VapidKeys>('vapid')
    if (saved) return saved
    const keys = await createVapidKeys()
    // Two phones may ask at once: whoever wrote first decides.
    const first = await this.ctx.storage.get<VapidKeys>('vapid')
    if (first) return first
    await this.ctx.storage.put('vapid', keys)
    return keys
  }

  async webSocketClose(socket: WebSocket): Promise<void> {
    // Without an answer the other end waits for a timeout before it knows.
    try {
      socket.close(1000)
    } catch {
      // Already closed.
    }
    const a = socket.deserializeAttachment() as Attachment | null
    if (!a) return
    if (a.role === 'pairing') return this.toHost({ t: 'pair-left' })
    if (a.until) return
    // Replaced by a newer one: the other side never lost it.
    if (this.sockets(a.role, a.role === 'device' ? a.id : undefined).some((s) => s !== socket)) return
    if (a.role === 'device') return this.toHost({ t: 'offline', device: a.id })
    for (const device of this.sockets('device')) this.send<RelayToDevice>(device, { t: 'host', online: false })
    for (const pairing of this.sockets('pairing')) pairing.close(1001, 'computer left')
  }

  async webSocketError(socket: WebSocket): Promise<void> {
    await this.webSocketClose(socket)
  }
}
