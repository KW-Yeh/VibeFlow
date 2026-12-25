/*
 * This computer's one connection to the relay: outgoing only, kept open, and
 * made again when it drops. It knows nothing of what is inside a payload.
 */
import { WebSocket } from 'ws'
import { concat, utf8 } from './bytes'
import { keyId, publicIdentity, signChallenge, type Identity } from './crypto'
import { CLOSE, ID_LENGTH, PING, PONG, type HostToRelay, type RelayToHost } from './relay-protocol'

export interface RelayClientOptions {
  /** The relay's origin. */
  url: string
  code: string
  identity: Identity
  onLink: (link: 'connecting' | 'online', problem?: string) => void
  onControl: (message: RelayToHost) => void
  onFrame: (device: string, frame: Uint8Array<ArrayBuffer>) => void
}

const PING_MS = 30_000
const PONG_MS = 10_000
const CONNECT_MS = 15_000
const RETRY_MS = [1000, 2000, 5000, 10_000, 30_000, 60_000]
/** The relay will say no again; still tried now and then, in case it was set up later. */
const DENIED_MS = 5 * 60_000

function controlMessage(text: string): RelayToHost | { t: 'challenge'; nonce: string } | null {
  try {
    const m = JSON.parse(text) as { t?: unknown; nonce?: unknown } | null
    if (typeof m?.t !== 'string' || (m.t === 'challenge' && typeof m.nonce !== 'string')) return null
    return m as RelayToHost | { t: 'challenge'; nonce: string }
  } catch {
    return null
  }
}

export function createRelayClient(options: RelayClientOptions) {
  let socket: WebSocket | null = null
  let ready = false
  let closed = false
  let retries = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined

  function retry(problem: string, wait = RETRY_MS[Math.min(retries++, RETRY_MS.length - 1)]) {
    clearTimeout(timer)
    clearTimeout(watchdog)
    const old = socket
    socket = null
    ready = false
    old?.removeAllListeners()
    old?.on('error', () => {})
    old?.terminate()
    if (closed) return
    // First the timer: `onLink` may close this client, and that has to stop it.
    timer = setTimeout(() => void connect().catch((err) => retry(`無法連線：${(err as Error).message}`)), wait * (0.75 + Math.random() / 2))
    options.onLink('connecting', problem)
  }

  function beat() {
    clearTimeout(watchdog)
    watchdog = setTimeout(() => {
      socket?.send(PING)
      watchdog = setTimeout(() => retry('與中繼的連線中斷，正在重新連線'), PONG_MS)
    }, PING_MS)
  }

  async function connect(): Promise<void> {
    const { sign } = await publicIdentity(options.identity)
    const room = await keyId(sign)
    if (closed) return
    const line = new WebSocket(`${options.url.replace(/^http/, 'ws')}/ws/host/${room}`, { handshakeTimeout: CONNECT_MS, maxPayload: 2_000_000 })
    line.binaryType = 'nodebuffer'
    socket = line
    watchdog = setTimeout(() => retry('中繼沒有回應，正在重試'), CONNECT_MS * 2)
    // Whatever answers at the address could say anything; nothing it says may end this process.
    const garbled = () => { if (socket === line) retry('中繼的回應看不懂，請確認網址與中繼版本', DENIED_MS) }
    line.on('message', (data: Buffer, binary) => {
      if (binary) {
        if (ready) options.onFrame(data.toString('latin1', 0, ID_LENGTH), new Uint8Array(data.subarray(ID_LENGTH)))
        return
      }
      const text = data.toString()
      if (text === PONG) return beat()
      const message = controlMessage(text)
      if (!message) return garbled()
      if (message.t === 'challenge') {
        signChallenge(options.identity, { origin: options.url, room, role: 'host', nonce: message.nonce }).then((signature) => {
          if (socket === line) line.send(JSON.stringify({ t: 'auth', sign, signature, code: options.code } satisfies HostToRelay))
        }).catch(garbled)
        return
      }
      if (message.t === 'ready') {
        ready = true
        retries = 0
        beat()
        options.onLink('online')
      }
      options.onControl(message)
    })
    line.on('error', () => {})
    line.on('close', (code) => {
      if (socket !== line) return
      if (code === CLOSE.denied) return retry('中繼不接受這台電腦，請確認註冊碼', DENIED_MS)
      if (code === CLOSE.replaced) return retry('另一個 VibeFlow 用同一個身分連上了中繼', RETRY_MS[RETRY_MS.length - 1])
      retry(ready ? '與中繼的連線中斷，正在重新連線' : '連不上中繼，請確認網址與網路')
    })
  }

  void connect().catch((err) => retry(`無法連線：${(err as Error).message}`))

  return {
    get online() { return ready },
    /** False when there is no connection: nothing is kept for later. */
    control(message: HostToRelay): boolean {
      if (!ready || !socket) return false
      socket.send(JSON.stringify(message))
      return true
    },
    frame(device: string, frame: Uint8Array): void {
      if (ready) socket?.send(concat(utf8(device), frame))
    },
    close(): void {
      closed = true
      ready = false
      clearTimeout(timer)
      clearTimeout(watchdog)
      const old = socket
      socket = null
      if (!old) return
      // Properly, so the phones hear of it at once; a relay that does not answer is not waited for.
      old.removeAllListeners()
      old.on('error', () => {})
      old.close(1000)
      setTimeout(() => old.terminate(), 2000).unref()
    },
  }
}

export type RelayClient = ReturnType<typeof createRelayClient>
