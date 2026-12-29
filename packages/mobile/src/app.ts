/*
 * What the app knows and does: the paired computers, one PhoneLink each, and
 * every command from a tap to the computer's answer. Screens only read it, so
 * a command keeps its place when the person moves to another one.
 */
import { createIdentity, type Identity } from '../../core/src/remote/crypto'
import { pairPhone, PhoneLink, type LinkView, type PairedHost, type Screen as TerminalScreen, type SendResult } from '../../core/src/remote/phone'
import { DEFAULT_PUSH, type ItemKey, type PushPrefs, type RemoteAction, type RemoteAsk, type RemoteCommand, type RemoteDetail, type RemoteItem, type RemoteState } from '../../core/src/remote/protocol'
import { db } from './db'
import { createDraftSaver, withDraft, type Drafts } from './drafts'
import { checkTarget, readLaunch, type OpenTarget } from './launch'
import { nav } from './nav'
import { pending, STILL_THERE_MS, type Op } from './ops'
import { readDevice } from './platform'
import * as push from './push'

export const APP_VERSION = '0.1.0'

export const device = readDevice({
  userAgent: navigator.userAgent,
  maxTouchPoints: navigator.maxTouchPoints,
  standalone: matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true,
})

/** `other-key`: the browser's one subscription belongs to another computer's relay key. */
export type PushSync = 'waiting' | 'sent' | 'failed' | 'other-key'

export interface Receipt {
  text: string
  note: string
}

export interface Computer {
  host: PairedHost
  view: LinkView
  details: Record<ItemKey, RemoteDetail>
  drafts: Drafts
  /** Asks marked read on this phone. */
  seen: string[]
  ops: Record<string, Op>
  receipts: Record<ItemKey, Receipt>
  push: PushSync
}

export interface AppState {
  phase: 'loading' | 'install' | 'ready' | 'broken'
  computers: Computer[]
  active: string | null
  permission: push.PushPermission
  prefs: PushPrefs
  makeKind: 'factory' | 'card'
  toast: string | null
  /** Computers that took this phone off their list, until the person has read it. */
  removed: string[]
  /** Ask about notifications: right after pairing. */
  offerPush: boolean
  /** The code the app was opened with. */
  code: string
  /** A newer version is installed and waits for the next opening. */
  update: boolean
  canInstall: boolean
}

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>
}

let state: AppState = {
  phase: 'loading', computers: [], active: null, permission: push.permission(), prefs: DEFAULT_PUSH, makeKind: 'factory',
  toast: null, removed: [], offerPush: false, code: '', update: false, canInstall: false,
}
const listeners = new Set<() => void>()
const links = new Map<string, PhoneLink>()
const savers = new Map<string, ReturnType<typeof createDraftSaver>>()
const screens = new Set<{ room: string; onScreen: (screen: TerminalScreen) => void; onEnded: () => void }>()
let identity: Identity | null = null
let installPrompt: InstallPrompt | null = null

function set(change: Partial<AppState>): void {
  state = { ...state, ...change }
  for (const listener of listeners) listener()
}
const computer = (room: string): Computer | undefined => state.computers.find((c) => c.host.room === room)
function patch(room: string, change: Partial<Computer> | ((c: Computer) => Partial<Computer>)): void {
  set({ computers: state.computers.map((c) => (c.host.room === room ? { ...c, ...(typeof change === 'function' ? change(c) : change) } : c)) })
}
/** Storage may be full or refused; the screen works without it. */
const keep = (key: string, value: unknown) => void db.set(key, value).catch(() => undefined)

// ---------------------------------------------------------------- toast

let toastTimer: ReturnType<typeof setTimeout> | undefined
function say(text: string): void {
  clearTimeout(toastTimer)
  set({ toast: text })
  toastTimer = setTimeout(() => set({ toast: null }), 4000)
}

// ---------------------------------------------------------------- computers

const lastSaves = new Map<string, { timer: ReturnType<typeof setTimeout>; run: () => void }>()
function saveLast(room: string, last: { state: RemoteState; updatedAt: number }): void {
  clearTimeout(lastSaves.get(room)?.timer)
  const run = () => {
    lastSaves.delete(room)
    if (computer(room)) keep(`last:${room}`, last)
  }
  lastSaves.set(room, { run, timer: setTimeout(run, 1000) })
}

function onView(room: string, view: LinkView): void {
  const before = computer(room)
  if (!before) return
  if (view.phase === 'revoked') {
    const name = before.host.name
    return void forget(room).then(() => set({ removed: [...state.removed, name] }))
  }
  patch(room, { view })
  if (view.phase === 'outdated') return void db.remove(`last:${room}`).catch(() => undefined)
  if (view.state && view.updatedAt && view.updatedAt !== before.view.updatedAt) saveLast(room, { state: view.state, updatedAt: view.updatedAt })
  if (view.phase === 'online' && before.view.phase !== 'online') void syncPush()
}

async function add(host: PairedHost): Promise<void> {
  const { room } = host
  const [last, seen, drafts] = await Promise.all([
    db.get<{ state: RemoteState; updatedAt: number }>(`last:${room}`),
    db.get<string[]>(`seen:${room}`),
    db.get<Drafts>(`drafts:${room}`),
  ])
  savers.set(room, createDraftSaver(db, `drafts:${room}`))
  const entry: Computer = {
    host, details: {}, drafts: drafts ?? {}, seen: seen ?? [], ops: {}, receipts: {}, push: 'waiting',
    view: { phase: 'connecting', state: last?.state ?? null, updatedAt: last?.updatedAt ?? null, hostVersion: null, vapid: null },
  }
  set({ computers: [...state.computers.filter((c) => c.host.room !== room), entry] })
  const link = new PhoneLink({
    origin: location.origin, identity: identity!, host, app: APP_VERSION, last: last ?? null,
    onView: (view) => onView(room, view),
    onDetail: (detail) => patch(room, (c) => ({ details: { ...c.details, [detail.item]: detail } })),
    onScreen: (screen) => { for (const s of screens) if (s.room === room) s.onScreen(screen) },
    onScreenEnded: () => { for (const s of screens) if (s.room === room) s.onEnded() },
  })
  links.set(room, link)
  if (document.hidden) link.setVisible(false)
}

/** Everything this phone keeps about a computer; the keys too when it was the last one. */
async function forget(room: string): Promise<void> {
  links.get(room)?.close()
  links.delete(room)
  clearTimeout(lastSaves.get(room)?.timer)
  lastSaves.delete(room)
  const computers = state.computers.filter((c) => c.host.room !== room)
  const active = state.active === room ? computers[0]?.host.room ?? null : state.active
  set({ computers, active })
  await nav.home(active)
  await (computers.length ? db.set('hosts', computers.map((c) => c.host)) : db.remove('hosts'))
  await Promise.all([savers.get(room)?.clear(), ...['last', 'seen', 'sent', 'drafts'].map((name) => db.remove(`${name}:${room}`)), active ? db.set('active', active) : db.remove('active')])
  savers.delete(room)
  if (computers.length) return
  identity = null
  await Promise.all(['identity', 'open', 'prefs', 'pushKey'].map((key) => db.remove(key)))
  set({ prefs: DEFAULT_PUSH })
  await push.unsubscribe().catch(() => undefined)
}

// ---------------------------------------------------------------- commands

type Finished = (result: SendResult) => void

/** One command per name at a time. Its stages, its answer and its refusal all show where `name` is drawn. */
function run(room: string, name: string, label: string, command: RemoteCommand, finished?: Finished): void {
  const link = links.get(room)
  if (!link || pending(computer(room)?.ops[name])) return
  const mark = (change: Partial<Op> | null) => patch(room, (c) => {
    const { [name]: op, ...rest } = c.ops
    return { ops: change ? { ...rest, [name]: { ...(op ?? { command, label, stage: 'sent' }), ...change } } : rest }
  })
  mark({ command, label, stage: 'sent', code: undefined, message: undefined })
  void link.send(command, (stage) => mark({ stage })).then((result) => {
    if (!computer(room)) return
    if (result.ok) mark({ stage: 'done' })
    else mark({ stage: 'failed', code: result.code, message: result.message })
    finished?.(result)
    if (!result.ok) return
    if (command.name !== 'act') return mark(null)
    setTimeout(() => {
      const now = computer(room)
      if (now?.ops[name]?.command !== command) return
      mark(now.view.state?.items[command.item]?.ask?.id === command.ask ? { stage: 'unchanged' } : null)
    }, STILL_THERE_MS)
  })
}

// ---------------------------------------------------------------- push

let syncing: Promise<unknown> = Promise.resolve()

/** Brings every connected computer up to date with the browser's subscription. */
function syncPush(): Promise<void> {
  const next = syncing.then(async () => {
    const permission = push.permission()
    if (permission !== state.permission) set({ permission })
    if (permission === 'unsupported' || permission === 'default') return
    const online = state.computers.filter((c) => c.view.phase === 'online' && c.view.vapid)
    if (!online.length) return
    let current = permission === 'granted' ? await push.currentSubscription() : null
    // Not every browser says which key a subscription is for.
    if (current && !current.vapid) current = { ...current, vapid: (await db.get<string>('pushKey')) ?? null }
    if (permission === 'granted') {
      // Made for a key no paired computer has any more, or never made.
      const wanted = state.computers.some((c) => c.view.vapid === current?.vapid) || (current && state.computers.some((c) => !c.view.vapid))
      if (!current || !wanted) {
        const vapid = online[0].view.vapid!
        const subscription = await push.subscribe(vapid)
        current = subscription && { subscription, vapid }
        await db.set('pushKey', vapid)
      }
      if (!current) return
    }
    await Promise.all(online.map(async (c) => {
      const { room } = c.host
      if (current && current.vapid !== c.view.vapid) return patch(room, { push: 'other-key' })
      const wanted = push.signature(current?.subscription ?? null, state.prefs)
      const sent = await db.get<push.SentRecord>(`sent:${room}`)
      if (!push.mustSend(sent, wanted, Date.now())) return patch(room, { push: 'sent' })
      patch(room, { push: 'waiting' })
      const result = await links.get(room)?.send({ name: 'push', subscription: current?.subscription ?? null, prefs: state.prefs })
      if (!computer(room)) return
      if (result?.ok) await db.set(`sent:${room}`, { signature: wanted, at: Date.now() })
      patch(room, { push: result?.ok ? 'sent' : 'failed' })
    }))
  }).catch(() => {
    set({ computers: state.computers.map((c) => (c.view.phase === 'online' ? { ...c, push: 'failed' } : c)) })
  })
  syncing = next
  return next
}

// ---------------------------------------------------------------- opening

function openTarget(target: OpenTarget): void {
  if (!computer(target.room)) return
  void (async () => {
    if (state.active !== target.room) {
      await nav.home(target.room)
      activate(target.room)
    }
    if (!target.item) return void nav.home()
    const top = nav.get().stack.at(-1)
    if (top?.name === 'detail' && top.item === target.item) return
    nav.push({ name: 'detail', item: target.item })
  })()
}

/** A tapped notification, as the service worker left it. */
async function openPending(): Promise<void> {
  const kept = await db.get<OpenTarget & { at: number }>('open').catch(() => undefined)
  if (!kept) return
  await db.remove('open')
  const target = checkTarget(kept.room, kept.item)
  if (target && Date.now() - kept.at < 60_000) openTarget(target)
}

function activate(room: string): void {
  set({ active: room })
  keep('active', room)
}

function readHash(hash = location.hash): void {
  const launch = readLaunch(hash)
  if (!hash) return
  history.replaceState(history.state, '', '/')
  if (!launch) return
  if ('pair' in launch) {
    set({ code: launch.pair })
    if (state.computers.length && nav.get().stack.at(-1)?.name !== 'pair') nav.push({ name: 'pair' })
  } else {
    void db.remove('open').catch(() => undefined)
    openTarget(launch.open)
  }
}

// ---------------------------------------------------------------- service worker

function scriptUrl(path: '/sw.js'): string {
  const { trustedTypes } = window as { trustedTypes?: { createPolicy(name: string, rules: { createScriptURL(url: string): string }): { createScriptURL(url: string): string } } }
  return trustedTypes ? trustedTypes.createPolicy('vibeflow-sw', { createScriptURL: () => '/sw.js' }).createScriptURL(path) : path
}

let registration: ServiceWorkerRegistration | null = null
let updateAsked = false

async function startWorker(): Promise<void> {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.addEventListener('message', (event) => { if (event.data === 'open') void openPending() })
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (updateAsked) location.reload() })
  registration = await navigator.serviceWorker.register(scriptUrl('/sw.js'), { scope: '/', updateViaCache: 'none' })
  const look = () => set({ update: Boolean(registration?.waiting && navigator.serviceWorker.controller) })
  look()
  registration.addEventListener('updatefound', () => registration?.installing?.addEventListener('statechange', look))
}

let checkedAt = Date.now()
function checkUpdate(): void {
  if (Date.now() - checkedAt < 3600_000) return
  checkedAt = Date.now()
  void registration?.update().catch(() => undefined)
}

// ---------------------------------------------------------------- start

async function start(): Promise<void> {
  // Before the first history entry replaces the address.
  const { hash } = location
  if (device.mustInstall) {
    const launch = readLaunch(hash)
    return set({ phase: 'install', code: launch && 'pair' in launch ? launch.pair : '' })
  }
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    installPrompt = event as InstallPrompt
    set({ canInstall: true })
  })
  void startWorker().catch(() => undefined)
  try {
    const [hosts, active, prefs, makeKind] = await Promise.all([
      db.get<PairedHost[]>('hosts'), db.get<string>('active'), db.get<PushPrefs>('prefs'), db.get<AppState['makeKind']>('makeKind'),
    ])
    identity = (await db.get<Identity>('identity')) ?? null
    const known = identity ? hosts ?? [] : []
    const room = known.some((h) => h.room === active) ? active! : known[0]?.room ?? null
    set({ active: room, prefs: { ...DEFAULT_PUSH, ...prefs }, makeKind: makeKind ?? 'factory' })
    await Promise.all(known.map(add))
    // Promise.all may finish in any order; the list keeps the order of pairing.
    set({ computers: known.map((h) => computer(h.room)!).filter(Boolean) })
    nav.start(room)
    set({ phase: 'ready' })
  } catch {
    return set({ phase: 'broken' })
  }
  readHash(hash)
  void openPending()
  addEventListener('hashchange', () => readHash())

  document.addEventListener('visibilitychange', () => {
    // `replaced` is left alone: two open windows would take the connection from each other.
    for (const link of links.values()) if (link.current.phase !== 'replaced') link.setVisible(!document.hidden)
    if (document.hidden) return actions.saveNow()
    void openPending()
    void syncPush()
    checkUpdate()
  })
  const wake = () => { for (const link of links.values()) if (link.current.phase !== 'replaced') link.wake() }
  addEventListener('online', wake)
  addEventListener('pageshow', (event) => { if (event.persisted) wake() })
  addEventListener('pagehide', () => actions.saveNow())
}

// ---------------------------------------------------------------- what screens call

export const actions = {
  say,
  saveNow(): void {
    for (const saver of savers.values()) void saver.flush().catch(() => undefined)
    for (const { timer, run: save } of [...lastSaves.values()]) { clearTimeout(timer); save() }
  },
  draft(room: string, name: string, text: string): void {
    const c = computer(room)
    if (!c) return
    const drafts = withDraft(c.drafts, name, text)
    patch(room, { drafts })
    savers.get(room)?.save(drafts)
  },
  /** Drops the answer shown at `name`, so the person starts over. */
  clearOp(room: string, name: string): void {
    patch(room, ({ ops: { [name]: op, ...rest }, ops }) => ({ ops: pending(op) ? ops : rest }))
  },
  retry(room: string, name: string, finished?: Finished): void {
    const op = computer(room)?.ops[name]
    if (op?.stage === 'failed') run(room, name, op.label, op.command, finished)
  },
  act(room: string, item: RemoteItem, ask: RemoteAsk, action: RemoteAction, value?: string): void {
    const draft = `act:${item.key}:${action.id}`
    run(room, `act:${item.key}`, action.label, { name: 'act', item: item.key, ask: ask.id, action: action.id, ...(value === undefined ? {} : { value }) }, (result) => {
      if (result.ok) {
        actions.draft(room, draft, '')
        say(result.note ?? `電腦已執行「${action.label}」`)
      } else if (result.code === 'ALREADY_SETTLED' || result.code === 'UNKNOWN_ITEM') {
        // The place it would be shown at is about to go.
        say(result.message)
      } else if (result.code === 'STALE_PROMPT') {
        // Shown on the request that took its place, not on some later one.
        const op = computer(room)?.ops[`act:${item.key}`]
        setTimeout(() => { if (computer(room)?.ops[`act:${item.key}`] === op) actions.clearOp(room, `act:${item.key}`) }, 30_000)
      }
    })
  },
  seen(room: string, ask: RemoteAsk): void {
    patch(room, (c) => ({ seen: [...c.seen.filter((id) => id !== ask.id), ask.id].slice(-500) }))
    keep(`seen:${room}`, computer(room)?.seen)
  },
  message(room: string, item: RemoteItem, text: string): void {
    if (!item.composer) return
    run(room, `message:${item.key}`, '送出', { name: 'message', item: item.key, mode: item.composer.mode, text }, (result) => {
      if (!result.ok) return
      const note = result.note ?? '電腦已收到'
      if (computer(room)?.drafts[`message:${item.key}`]?.trim() === text) actions.draft(room, `message:${item.key}`, '')
      patch(room, (c) => ({ receipts: { ...c.receipts, [item.key]: { text, note } } }))
      // Its own screen says so under the message.
      const top = nav.get().stack.at(-1)
      if (top?.name !== 'detail' || top.item !== item.key) say(note)
    })
  },
  start: (room: string, item: ItemKey): void => run(room, `start:${item}`, '開始執行', { name: 'start', item }, (r) => { if (r.ok) say(r.note ?? '電腦已開始執行') }),
  resume: (room: string, item: ItemKey): void => run(room, `resume:${item}`, '恢復 session', { name: 'resume', item }, (r) => { if (r.ok) say(r.note ?? 'session 已恢復') }),
  stop: (room: string, item: ItemKey): void => run(room, `stop:${item}`, '停止', { name: 'stop', item }, (r) => { if (r.ok) say('已停止') }),
  night: (room: string, on: boolean): void => run(room, 'night', on ? '現在開始夜班' : '結束夜班', { name: 'night', on }, (r) => { if (r.ok) say(r.note ?? (on ? '夜班開始了' : '夜班已結束')) }),
  create(room: string, command: Extract<RemoteCommand, { name: 'create' }>): void {
    run(room, 'create', '建立', command, (result) => {
      if (!result.ok) return
      for (const name of ['create:text', 'create:title', 'create:description']) actions.draft(room, name, '')
      const { stack, room: shown } = nav.get()
      const open = shown === room && stack.at(-1)?.name === 'create'
      if (open && result.item) nav.replace({ name: 'detail', item: result.item })
      say(result.note ?? (command.kind === 'factory' ? '已交給工廠' : '卡片建好了'))
    })
  },
  key: (room: string, item: ItemKey, key: Extract<RemoteCommand, { name: 'key' }>['key'], seen: string, onStage: (stage: Op['stage']) => void): Promise<SendResult> | undefined =>
    links.get(room)?.send({ name: 'key', item, key, seen }, onStage),
  read: (room: string, item: ItemKey, what: 'spec' | 'plan' | 'report', seq?: number): Promise<SendResult> | undefined =>
    links.get(room)?.send({ name: 'read', item, what, ...(seq === undefined ? {} : { seq }) }),
  watchDetail(room: string, item: ItemKey): () => void {
    const link = links.get(room)
    link?.watch('detail', item)
    return () => link?.unwatch('detail')
  },
  watchScreen(room: string, item: ItemKey, onScreen: (screen: TerminalScreen) => void, onEnded: () => void): () => void {
    const link = links.get(room)
    const entry = { room, onScreen, onEnded }
    screens.add(entry)
    link?.watch('screen', item)
    return () => {
      screens.delete(entry)
      link?.unwatch('screen')
    }
  },
  /** `replaced`: takes the connection back from the other window. */
  takeBack: (room: string): void => links.get(room)?.setVisible(true),
  async choose(room: string): Promise<void> {
    await nav.home(room)
    activate(room)
  },
  setKind(makeKind: AppState['makeKind']): void {
    set({ makeKind })
    keep('makeKind', makeKind)
  },

  async pair(code: string, onNumber: (number: string, host: string) => Promise<boolean>, signal: AbortSignal): Promise<void> {
    if (!identity) {
      const made = await createIdentity(false)
      await db.set('identity', made)
      identity = made
    }
    const host = await pairPhone({ origin: location.origin, code, identity, name: device.name, onNumber, signal })
    void navigator.storage?.persist?.()
    // Paired again with a computer it knew: what it kept is from before.
    if (computer(host.room)) {
      links.get(host.room)?.close()
      await db.remove(`sent:${host.room}`)
    }
    const hosts = [...state.computers.map((c) => c.host).filter((h) => h.room !== host.room), host]
    await db.set('hosts', hosts)
    await add(host)
    await nav.home(host.room)
    activate(host.room)
    const permission = push.permission()
    set({ code: '', permission, offerPush: permission === 'default' })
    say(`已連到${host.name}`)
  },
  forget: async (room: string): Promise<void> => {
    // So it stops pushing here. Only the computer can take the phone off its own list.
    if (computer(room)?.view.phase === 'online') await Promise.race([links.get(room)?.send({ name: 'push', subscription: null, prefs: state.prefs }), new Promise((r) => setTimeout(r, 2000))])
    await forget(room)
  },
  readRemoved: (): void => set({ removed: [] }),

  async enablePush(): Promise<void> {
    const permission = await push.askPermission()
    set({ permission, offerPush: false })
    await syncPush()
  },
  skipPush: (): void => set({ offerPush: false }),
  setPref(name: keyof PushPrefs, on: boolean): void {
    const prefs = { ...state.prefs, [name]: on }
    set({ prefs, computers: state.computers.map((c) => ({ ...c, push: 'waiting' })) })
    keep('prefs', prefs)
    void syncPush()
  },
  async install(): Promise<void> {
    await installPrompt?.prompt()
    installPrompt = null
    set({ canInstall: false })
  },
  update(): void {
    updateAsked = true
    actions.saveNow()
    registration?.waiting?.postMessage('activate')
  },
}

export const app = {
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  get: (): AppState => state,
  start,
}
