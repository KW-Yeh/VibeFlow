/*
 * 手機遠端 on this computer (docs/features/mobile-remote): the switch, pairing,
 * the phones, and what they are told. Off means no connection at all. Owned by
 * the host process, which merges `handlers` into its table.
 */
import { createHash, randomInt, randomUUID } from 'node:crypto'
import os from 'node:os'
import type { EventBus } from '../events'
import { createKeepAwake, type KeepAwake } from '../keep-awake'
import type { RemotePort } from '../service'
import { toBase64Url } from './bytes'
import { checkPublicIdentity, keyId, pairingCommitment, pairingNonce, pairingNumber, publicIdentity, type Identity, type PairingSide } from './crypto'
import { createGateway, createLedger, findTarget, type Ledger } from './gateway'
import { createNotifier, type Notice } from './notifier'
import { DEFAULT_PUSH, type ItemKey, type RemoteState } from './protocol'
import { createRelayClient, type RelayClient } from './relay-client'
import { PAIR_ALPHABET, PAIR_CODE_LENGTH, PAIR_CODE_TTL_MS, type PairingStep, type RelayToHost } from './relay-protocol'
import { createPhoneSession, type PhoneSession } from './session'
import { buildDetail, buildState, hideDetail, sessionKeyOf } from './snapshot'
import type { RemoteAuditEntry, RemotePairing, RemoteSettingsPatch, RemoteStatus } from './status'
import { createRemoteStore, type RemoteDevice } from './store'
import { encryptPush } from './web-push'

export interface RemoteOptions {
  userDataDir: string
  bus: EventBus
  port: RemotePort
  version: string
  hostName?: string
  keepAwake?: KeepAwake
  now?: () => number
}

/** At most this often do phones get a new view. */
const REFRESH_MS = 500
const UNUSED_MS = 30 * 24 * 3600_000
const DAY_MS = 24 * 3600_000
const MAX_DEVICES = 20
/** How long a push service keeps a notice for a phone that is off. */
const PUSH_TTL_S = 4 * 3600
/** Events that say nothing about a card or a task. */
const NOISE = /^(agentServer:delta|pty:data|pty:reset|chat:|subagents:|remote:|update:|github-auth:|jira-auth:)/

const COMMANDS: Record<string, string> = {
  act: '決定', message: '傳訊息', start: '開始', resume: '恢復 session', create: '新增', night: '夜班', key: '終端機按鍵', read: '閱讀規格或報告', push: '通知設定', watch: '看終端機畫面', invalid: '無法辨識的指令',
}
const FAILURES: Record<string, string> = {
  BAD_COMMAND: '指令不被接受', UNKNOWN_ITEM: '項目已經不在', STALE_PROMPT: '請求已經換了', ALREADY_SETTLED: '已經處理了', BLOCKED: '當時不能執行', NOT_RUNNING: 'agent 沒有在執行', FAILED: '執行失敗',
}

/** What a relay says is shown and logged: plain and short. */
const plain = (value: unknown) => String(value ?? '').replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').slice(0, 100)

const pairCode = () => Array.from({ length: PAIR_CODE_LENGTH }, () => PAIR_ALPHABET[randomInt(PAIR_ALPHABET.length)]).join('')

/** An https origin; http only for a relay on this computer. */
function relayOrigin(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    throw new Error('中繼網址格式不對，應該像 https://vibeflow-remote.<你的帳號>.workers.dev')
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && url.hostname === '127.0.0.1')) throw new Error('中繼網址要用 https')
  return url.origin
}

/** A name from a phone is shown on this computer: plain, short, on one line. */
const plainName = (value: unknown) => (typeof value === 'string' ? value.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, 40) : '') || '手機'

interface PairingRun {
  view: RemotePairing
  mine?: PairingSide
  phone?: RemoteDevice
  /** The person said yes: the phone leaving now is not a failure. */
  allowed?: boolean
  timer: ReturnType<typeof setTimeout>
}

export function createRemote(options: RemoteOptions) {
  const { bus, port } = options
  const now = options.now ?? Date.now
  const store = createRemoteStore(options.userDataDir)
  const keepAwake = options.keepAwake ?? createKeepAwake()
  const gateway = createGateway(port)
  const host = { name: options.hostName ?? os.hostname(), version: options.version, run: randomUUID() }

  let identity: Identity | null = null
  let room = ''
  let client: RelayClient | null = null
  let link: RemoteStatus['link'] = 'off'
  let problem: string | undefined
  let pairing: PairingRun | null = null
  let notifier = createNotifier(now())
  let stopped = false
  const sessions = new Map<string, PhoneSession>()
  /** Kept while the host runs, so a phone that comes back can ask what became of a command. */
  const ledgers = new Map<string, Ledger>()
  /** Waiting for the relay's word that the phone list is in force. */
  let whenSaved: (() => void)[] = []
  const pushes = new Map<string, string>()
  let codeOpened: (code: string, ok: boolean) => void = () => {}

  // -------------------------------------------------------------- status

  function status(): RemoteStatus {
    const config = store.config()
    return {
      enabled: config.enabled,
      url: config.url,
      hasCode: store.code() !== null,
      keepAwake: config.keepAwake,
      link,
      ...(problem ? { problem } : {}),
      devices: store.devices().map((d) => ({ id: d.id, name: d.name, pairedAt: d.pairedAt, lastSeenAt: d.lastSeenAt, online: sessions.get(d.id)?.live ?? false, notifies: Boolean(d.push) })),
      pairing: pairing?.view ?? null,
    }
  }
  const changed = (): RemoteStatus => {
    const s = status()
    bus.emit('remote:changed', s)
    return s
  }

  /** Runs what a socket or a timer started: an error there (a locked file, a full disk) must not end the host. */
  function safely(job: () => unknown): void {
    const failed = (err: unknown) => console.error('[remote]', (err as Error).message)
    try {
      Promise.resolve(job()).catch(failed)
    } catch (err) {
      failed(err)
    }
  }

  function editDevice(id: string, change: Partial<RemoteDevice>): void {
    const devices = store.devices()
    const found = devices.find((d) => d.id === id)
    if (!found) return
    Object.assign(found, change)
    store.saveDevices(devices)
  }

  function sendDevices(): void {
    client?.control({ t: 'devices', list: store.devices().map(({ id, sign }) => ({ id, sign })) })
  }

  function removeDevices(gone: (d: RemoteDevice) => boolean): void {
    const devices = store.devices()
    const kept = devices.filter((d) => !gone(d))
    if (kept.length === devices.length) return
    store.saveDevices(kept)
    for (const d of devices) {
      if (kept.includes(d)) continue
      sessions.get(d.id)?.close()
      sessions.delete(d.id)
      ledgers.delete(d.id)
    }
    sendDevices()
  }

  // -------------------------------------------------------------- the view

  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let lookTimer: ReturnType<typeof setTimeout> | undefined
  let lastRefresh = 0

  const currentState = async (): Promise<RemoteState> => buildState(await port.source())

  function refreshSoon(): void {
    if (stopped || refreshTimer || link !== 'online') return
    if (!store.devices().some((d) => d.push || sessions.get(d.id)?.live)) return
    refreshTimer = setTimeout(() => {
      refreshTimer = undefined
      lastRefresh = Date.now()
      void refresh().catch((err) => console.error('[remote] could not update the phones:', (err as Error).message))
    }, Math.max(0, REFRESH_MS - (Date.now() - lastRefresh)))
  }

  async function refresh(): Promise<void> {
    const state = await currentState()
    if (stopped || link !== 'online') return
    for (const s of sessions.values()) s.update(state)
    const { notices, next } = notifier.look(state, now())
    clearTimeout(lookTimer)
    if (next !== null) lookTimer = setTimeout(() => safely(refreshSoon), Math.max(0, next - now()) + 50)
    await Promise.all(store.devices().map(async (device) => { for (const notice of notices) await notify(device, notice) }))
  }

  async function notify(device: RemoteDevice, notice: Notice): Promise<void> {
    const prefs = device.prefs ?? DEFAULT_PUSH
    if (!device.push || !prefs[notice.kind] || await sessions.get(device.id)?.looking()) return
    const shown = prefs.hideTitle ? { title: 'VibeFlow', body: notice.kind === 'waiting' ? '有一件事等你' : '有新的結果' } : { title: notice.title.slice(0, 120), body: notice.body.slice(0, 240) }
    try {
      const body = await encryptPush(device.push, JSON.stringify({ v: 1, kind: notice.kind, host: room, item: notice.item, tag: notice.tag, ...shown }))
      const id = randomUUID()
      pushes.set(id, device.id)
      client?.control({ t: 'push', id, endpoint: device.push.endpoint, body: toBase64Url(body), topic: createHash('sha256').update(`${host.run}/${notice.tag}`).digest('base64url'), ttl: PUSH_TTL_S })
    } catch (err) {
      console.error('[remote] could not prepare a notice:', (err as Error).message)
    }
  }

  // -------------------------------------------------------------- phones

  /** Still switched on, and still the phone that was paired then. */
  function mayAct(device: RemoteDevice): boolean {
    return !stopped && client !== null && store.devices().some((d) => d.id === device.id && d.pairedAt === device.pairedAt)
  }

  function sessionFor(id: string): PhoneSession | null {
    const known = sessions.get(id)
    if (known) return known
    const device = store.devices().find((d) => d.id === id)
    if (!device || !identity) return null
    const ledger = ledgers.get(id) ?? createLedger(gateway, id, (entry) => { store.addAudit({ ...entry, name: device.name }); changed() }, now, () => mayAct(device))
    ledgers.set(id, ledger)
    const target = async (item: ItemKey) => {
      const source = await port.source()
      const found = findTarget(source, item)
      return found ? { source, found, key: sessionKeyOf(found) } : null
    }
    const session = createPhoneSession({
      identity, room, device, host, ledger,
      send: (frame) => client?.frame(id, frame),
      onLive: () => safely(() => {
        editDevice(id, { lastSeenAt: now() })
        changed()
      }),
      onWatch: (item) => safely(async () => {
        const source = await port.source()
        const found = findTarget(source, item)
        if (found) ledger.watched(item, found.title)
      }),
      savePush: async ({ subscription, prefs }) => {
        editDevice(id, { push: subscription ?? undefined, prefs })
        changed()
      },
      state: currentState,
      detail: async (item) => {
        const t = await target(item)
        if (t?.found.kind === 'goal' || t?.found.kind === 'chat') {
          const detail = port.agents?.detail(t.found)
          return detail ? hideDetail(t.source, detail) : null
        }
        return t ? buildDetail(t.source, t.found, t.key ? port.conversation(t.key) : []) : null
      },
      screen: async (item) => {
        const key = (await target(item))?.key
        return key ? port.screen(key) : null
      },
      refresh: refreshSoon,
    })
    sessions.set(id, session)
    return session
  }

  // -------------------------------------------------------------- pairing

  function setPairing(view: RemotePairing | null, extra: Partial<PairingRun> = {}): void {
    if (!view) {
      clearTimeout(pairing?.timer)
      pairing = null
    } else pairing = { ...(pairing as PairingRun), ...extra, view }
    changed()
  }

  function failPairing(reason: string): void {
    if (!pairing || pairing.view.stage === 'failed' || pairing.view.stage === 'done') return
    clearTimeout(pairing.timer)
    client?.control({ t: 'pair', data: { step: 'refused' } satisfies PairingStep })
    client?.control({ t: 'pair-close' })
    setPairing({ stage: 'failed', reason })
  }

  async function startPairing(): Promise<RemoteStatus> {
    if (link !== 'online' || !client) throw new Error(problem ?? '還沒連上中繼，不能配對')
    if (store.devices().length >= MAX_DEVICES) throw new Error(`最多配對 ${MAX_DEVICES} 支手機，請先撤銷不用的`)
    if (pairing) setPairing(null)
    // Shown only once the relay has it, or a quick phone would be told it is wrong.
    let code = ''
    for (let tries = 0; !code; tries += 1) {
      const made = pairCode()
      const answered = new Promise<boolean>((resolve) => { codeOpened = (c, ok) => { if (c === made) resolve(ok) } })
      client.control({ t: 'pair-open', code: made })
      const ok = await Promise.race([answered, new Promise<null>((resolve) => setTimeout(resolve, 10_000, null))])
      if (ok) code = made
      else if (ok === null || tries === 2) throw new Error('中繼沒有回應，請再試一次')
    }
    const expiresAt = now() + PAIR_CODE_TTL_MS
    const { url } = store.config()
    pairing = {
      view: { stage: 'code', code, url: `${url}/#pair=${code}`, expiresAt },
      timer: setTimeout(() => safely(() => failPairing('配對碼已經過期')), PAIR_CODE_TTL_MS),
    }
    return changed()
  }

  async function onPhoneStep(run: PairingRun, step: Extract<PairingStep, { step: 'phone' }>): Promise<void> {
    if (run.view.stage !== 'code' || !run.mine || run.phone) return failPairing('手機的回應不符合配對步驟')
    const mine = run.mine
    const theirs = { sign: String(step.sign), dh: String(step.dh), nonce: String(step.nonce) }
    if (theirs.nonce.length !== mine.nonce.length) return failPairing('手機的回應不符合配對步驟')
    const name = plainName(step.name)
    const { expiresAt } = run.view
    run.phone = { id: '', name, sign: theirs.sign, dh: theirs.dh, pairedAt: 0, lastSeenAt: null }
    await checkPublicIdentity(theirs)
    run.phone.id = await keyId(theirs.sign)
    const number = await pairingNumber(mine, theirs)
    if (pairing !== run) return
    // Only now, with the phone's keys fixed: this is what the commitment was for.
    client?.control({ t: 'pair', data: { step: 'open', ...mine } satisfies PairingStep })
    setPairing({ stage: 'compare', number, name, expiresAt })
  }

  async function answerPairing(allow: boolean, number: string): Promise<RemoteStatus> {
    const run = pairing
    if (run?.view.stage !== 'compare' || !run.phone || run.view.number !== number) throw new Error('這次配對已經結束，請重新產生配對碼')
    if (!allow) {
      failPairing('數字不相符，這次配對已經取消，手機上也請按「不相同」。兩邊數字不同代表中間有人替換了內容，請先確認中繼是你自己的，再重新配對。')
      return status()
    }
    run.allowed = true
    const device: RemoteDevice = { ...run.phone, pairedAt: now() }
    sessions.get(device.id)?.close()
    sessions.delete(device.id)
    ledgers.delete(device.id)
    store.saveDevices([...store.devices().filter((d) => d.id !== device.id), device])
    // Told only after the relay lets it in, or its first connection would be turned away as revoked.
    const saved = new Promise<void>((resolve) => { whenSaved.push(resolve) })
    sendDevices()
    await Promise.race([saved, new Promise((resolve) => setTimeout(resolve, 10_000))])
    client?.control({ t: 'pair', data: { step: 'allowed' } satisfies PairingStep })
    client?.control({ t: 'pair-close' })
    if (pairing?.phone === run.phone) {
      clearTimeout(run.timer)
      setPairing({ stage: 'done', name: device.name })
    }
    return changed()
  }

  // -------------------------------------------------------------- the relay

  async function onControl(m: RelayToHost): Promise<void> {
    switch (m.t) {
      case 'ready':
        sendDevices()
        refreshSoon()
        return
      case 'devices-saved':
        for (const resolve of whenSaved.splice(0)) resolve()
        return
      case 'offline':
        return sessions.get(m.device)?.end()
      case 'pair-opened':
        return codeOpened(m.code, m.ok)
      case 'pair-joined': {
        const run = pairing
        if (run?.view.stage !== 'code' || run.mine || !identity) return
        run.mine = { ...(await publicIdentity(identity)), nonce: pairingNonce() }
        const commitment = await pairingCommitment(run.mine)
        if (pairing === run) client?.control({ t: 'pair', data: { step: 'commit', commitment, host: host.name } satisfies PairingStep })
        return
      }
      case 'pair': {
        const step = m.data as PairingStep | null
        if (pairing && step?.step === 'phone') await onPhoneStep(pairing, step).catch(() => failPairing('手機送來的金鑰無效'))
        return
      }
      case 'pair-left':
        // Leaving after 「相符，允許」 is how it ends.
        if (pairing?.mine && !pairing.allowed) failPairing('手機離開了配對畫面')
        return
      case 'push-result': {
        const device = pushes.get(m.id)
        pushes.delete(m.id)
        // The phone dropped the subscription, or the app was removed.
        if (device && (m.status === 404 || m.status === 410)) {
          editDevice(device, { push: undefined })
          changed()
        } else if (m.status >= 400 || m.status === 0) console.error(`[remote] a push service refused a notice: ${Number(m.status)} ${plain(m.reason)}`)
      }
    }
  }

  async function connect(): Promise<void> {
    disconnect()
    const { url, enabled } = store.config()
    const code = store.code()
    if (!enabled || !url || !code || stopped) return
    identity ??= await store.identity()
    room = await keyId((await publicIdentity(identity)).sign)
    if (client || stopped || !store.config().enabled) return
    removeDevices((d) => now() - Math.max(d.pairedAt, d.lastSeenAt ?? 0) > UNUSED_MS)
    link = 'connecting'
    notifier = createNotifier(now())
    keepAwake.set(store.config().keepAwake)
    client = createRelayClient({
      url, code, identity,
      onLink: (next, why) => safely(() => {
        link = next
        problem = why
        if (next !== 'online') {
          for (const s of sessions.values()) s.end()
          failPairing('與中繼的連線中斷')
          // Starts its helper again if something ended it.
        } else if (client) keepAwake.set(store.config().keepAwake)
        changed()
      }),
      onControl: (m) => safely(() => onControl(m)),
      onFrame: (device, frame) => safely(() => sessionFor(device)?.receive(frame)),
    })
  }

  function disconnect(): void {
    clearTimeout(refreshTimer)
    clearTimeout(lookTimer)
    refreshTimer = undefined
    const old = client
    client = null
    if (pairing) {
      clearTimeout(pairing.timer)
      pairing = null
    }
    for (const s of sessions.values()) s.close()
    sessions.clear()
    old?.close()
    link = 'off'
    problem = undefined
    keepAwake.set(false)
  }

  const unlisten = bus.on((channel) => { if (!NOISE.test(channel)) safely(refreshSoon) })
  const daily = setInterval(() => safely(() => removeDevices((d) => !sessions.get(d.id)?.live && now() - Math.max(d.pairedAt, d.lastSeenAt ?? 0) > UNUSED_MS)), DAY_MS)
  daily.unref()
  const quiet = setInterval(() => { for (const s of sessions.values()) s.expire() }, 30_000)
  quiet.unref()

  // -------------------------------------------------------------- the settings page

  async function configure(patch: RemoteSettingsPatch): Promise<RemoteStatus> {
    const before = store.config()
    const next = { ...before }
    if (patch.url !== undefined) next.url = patch.url.trim() ? relayOrigin(patch.url) : ''
    if (patch.keepAwake !== undefined) next.keepAwake = patch.keepAwake
    if (patch.enabled !== undefined) next.enabled = patch.enabled
    if (patch.code !== undefined) {
      const code = patch.code.trim()
      if (!/^[\x21-\x7e]{16,200}$/.test(code)) throw new Error('註冊碼格式不對')
      store.saveCode(code)
    }
    if (next.enabled && (!next.url || !store.code())) throw new Error('先填好中繼網址與註冊碼，才能開啟')
    store.saveConfig(next)
    if (next.enabled !== before.enabled || next.url !== before.url || patch.code !== undefined) await connect()
    else if (link !== 'off') keepAwake.set(next.keepAwake)
    return changed()
  }

  function audit(): RemoteAuditEntry[] {
    return store.audit().map((e) => ({
      at: e.at,
      device: e.name,
      what: e.action ? `${COMMANDS[e.command] ?? e.command}：${e.action}` : COMMANDS[e.command] ?? e.command,
      ...(e.title ? { target: e.title } : {}),
      ...(e.result === 'done' ? {} : { failed: FAILURES[e.result] ?? e.result }),
    }))
  }

  const fields = (value: unknown): Record<string, unknown> => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('payload must be an object')
    return value as Record<string, unknown>
  }

  return {
    /** Connects if it was left on. */
    start: () => connect().then(() => undefined),
    stop(): void {
      stopped = true
      unlisten()
      clearInterval(daily)
      clearInterval(quiet)
      disconnect()
    },
    handlers: {
      'remote:status': () => status(),
      'remote:configure': (payload: unknown) => {
        const f = fields(payload)
        const patch: RemoteSettingsPatch = {}
        for (const k of ['enabled', 'keepAwake'] as const) if (f[k] !== undefined) {
          if (typeof f[k] !== 'boolean') throw new Error(`${k} must be a boolean`)
          patch[k] = f[k] as boolean
        }
        for (const k of ['url', 'code'] as const) if (f[k] !== undefined) {
          if (typeof f[k] !== 'string' || (f[k] as string).length > 500) throw new Error(`${k} must be a string`)
          patch[k] = f[k] as string
        }
        return configure(patch)
      },
      'remote:pair:start': () => startPairing(),
      'remote:pair:answer': (payload: unknown) => {
        const f = fields(payload)
        if (typeof f.allow !== 'boolean' || typeof f.number !== 'string') throw new Error('allow and number are required')
        return answerPairing(f.allow, f.number)
      },
      'remote:pair:cancel': () => {
        failPairing('在電腦上取消了')
        if (pairing) setPairing(null)
        return status()
      },
      'remote:revoke': (deviceId: unknown) => {
        if (typeof deviceId !== 'string') throw new Error('deviceId is required')
        removeDevices((d) => d.id === deviceId)
        return changed()
      },
      'remote:audit': () => audit(),
    },
  }
}

export type Remote = ReturnType<typeof createRemote>
