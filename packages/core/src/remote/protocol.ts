/*
 * What the host and the phone say to each other inside the sealed channel, and
 * to the relay outside it (docs/features/mobile-remote/plan.md). Types and
 * constants only: the host, the relay and the phone all import it.
 *
 * The host decides what a screen says and which buttons it has. The phone sends
 * back which item, which ask and which button, never a handler's name.
 */

export const PROTOCOL = 1

/** Longest message a person can send, as on the computer. */
export const MAX_TEXT = 20_000
/** One sealed frame, base64 and all; above it the socket is closed. */
export const MAX_FRAME = 1_000_000
/** Turns shown in an item's conversation. */
export const MAX_TURNS = 30
export const MAX_DONE = 20

export type ItemKind = 'card' | 'plan' | 'task' | 'goal' | 'chat'
export type ItemState = 'working' | 'waiting' | 'stopped' | 'idle' | 'done'
export type StepState = 'done' | 'now' | 'wait' | 'todo'

/** `<kind>:<id>`. */
export type ItemKey = string

/** Buttons the phone handles itself: nothing is sent. */
export type LocalAction = 'reply' | 'terminal' | 'spec' | 'seen'

export interface RemoteAction {
  id: string
  label: string
  primary?: boolean
  /** Runs only after being held down. */
  hold?: boolean
  local?: LocalAction
  input?:
    | { kind: 'text'; placeholder: string; submitLabel: string; optional?: boolean }
    | { kind: 'choice'; options: { value: string; label: string }[] }
}

export interface RemoteAsk {
  /** Names this very ask: an answer to another one is refused with STALE_PROMPT. */
  id: string
  /** Groups the 現在 tab: smaller first, then the longest-waiting. */
  order: number
  question: string
  since: number
  evidence: string[]
  body?: { kind: 'code' | 'text'; text: string }
  questions?: { question: string; suggestion: string }[]
  actions: RemoteAction[]
}

/** What the text box under an item does with what is written. */
export type ComposerMode = 'card' | 'answer' | 'adjust' | 'plan' | 'agent'

export interface RemoteComposer {
  mode: ComposerMode
  placeholder: string
  hint?: string
  /** Why nothing can be sent now. */
  off?: string
}

export interface RemoteItem {
  key: ItemKey
  kind: ItemKind
  title: string
  project: string
  state: ItemState
  line: string
  /** When the line became true; the phone says how long ago. */
  at?: number
  type?: string
  todos?: { done: number; total: number }
  steps?: StepState[]
  pr?: { number: number; url: string }
  ask?: RemoteAsk
  composer?: RemoteComposer
  canStart?: boolean
  canResume?: boolean
  canStop?: boolean
  hasScreen?: boolean
  hasSpec?: boolean
}

export interface RemoteLists {
  board: { todo: ItemKey[]; running: ItemKey[]; done: ItemKey[] }
  factory: { waiting: ItemKey[]; running: ItemKey[]; night: ItemKey[]; done: ItemKey[] }
  /** Absent: this computer has no agents, or is too old to have any. */
  agents?: { chats: ItemKey[]; goals: ItemKey[] }
}

export interface RemoteNight {
  active: boolean
  until?: string
}

export interface RemoteState {
  items: Record<ItemKey, RemoteItem>
  lists: RemoteLists
  night: RemoteNight
  projects: { id: string; name: string }[]
}

export interface RemoteTurn {
  role: 'user' | 'agent'
  text: string
}

export interface RemoteDetail {
  item: ItemKey
  description?: string
  steps?: { label: string; state: StepState }[]
  turns: RemoteTurn[]
  reports?: { seq: number; label: string }[]
}

export const SCREEN_KEYS = { enter: '\r', esc: '\x1b', up: '\x1b[A', down: '\x1b[B', 1: '1', 2: '2', 3: '3' } as const
export type ScreenKey = `${keyof typeof SCREEN_KEYS}`
/** These answer what is on the screen, so it must still be the screen that was seen. */
export const ANSWER_KEYS: readonly ScreenKey[] = ['enter', '1', '2', '3']

export interface PushPrefs {
  waiting: boolean
  done: boolean
  night: boolean
  /** Say only that something waits. */
  hideTitle: boolean
}
export const DEFAULT_PUSH: PushPrefs = { waiting: true, done: true, night: true, hideTitle: false }

export type RemoteCommand =
  | { name: 'act'; item: ItemKey; ask: string; action: string; value?: string }
  | { name: 'message'; item: ItemKey; mode: ComposerMode; text: string }
  | { name: 'start'; item: ItemKey }
  | { name: 'resume'; item: ItemKey }
  | { name: 'stop'; item: ItemKey }
  | { name: 'create'; kind: 'card'; project: string; title: string; description?: string; start: boolean }
  | { name: 'create'; kind: 'factory'; project: string; text: string; schedule: 'now' | 'night' }
  | { name: 'night'; on: boolean }
  /** `seen`: the `id` of the screen the person was looking at. */
  | { name: 'key'; item: ItemKey; key: ScreenKey; seen: string }
  | { name: 'read'; item: ItemKey; what: 'spec' | 'plan' | 'report'; seq?: number }
  | { name: 'push'; subscription: { endpoint: string; p256dh: string; auth: string } | null; prefs: PushPrefs }

export type CommandName = RemoteCommand['name']

export type RemoteErrorCode =
  | 'BAD_COMMAND' | 'UNKNOWN_ITEM' | 'STALE_PROMPT' | 'ALREADY_SETTLED' | 'BLOCKED' | 'NOT_RUNNING' | 'FAILED'

export interface RemoteFailure {
  code: RemoteErrorCode
  message: string
}

export type PhoneMessage =
  | { type: 'hello'; protocol: number; app: string }
  | { type: 'command'; id: string; command: RemoteCommand }
  /** What became of a command sent before the connection dropped; it is never run by asking. */
  | { type: 'outcome'; id: string }
  | { type: 'watch'; what: 'detail' | 'screen'; item: ItemKey }
  | { type: 'unwatch'; what: 'detail' | 'screen' }
  | { type: 'presence'; visible: boolean }
  /** Answered with the same: the relay's own ping says nothing about the other end. */
  | { type: 'beat' }

export type HostMessage =
  /** `run` is new each time the host starts: it remembers commands only while it runs. */
  | { type: 'hello'; protocol: number; host: string; version: string; run: string }
  | { type: 'snapshot'; rev: number; state: RemoteState }
  | { type: 'patch'; rev: number; set: Record<ItemKey, RemoteItem>; remove: ItemKey[]; lists?: RemoteLists; night?: RemoteNight; projects?: RemoteState['projects'] }
  | { type: 'beat' }
  /** Is anyone looking? Answered with `presence`; a phone whose screen is off says nothing. */
  | { type: 'presence' }
  | { type: 'accepted'; id: string }
  | { type: 'done'; id: string; note?: string; item?: ItemKey; text?: string }
  | { type: 'failed'; id: string; error: RemoteFailure }
  /** The answer to `outcome` for a command this host never got. */
  | { type: 'unknown'; id: string }
  | { type: 'detail'; detail: RemoteDetail }
  /** `append` adds to the last one instead of replacing it. `id` stands for all of what is shown after it. */
  | { type: 'screen'; item: ItemKey; id: string; cols: number; rows: number; data: string; append?: boolean }
  | { type: 'ended'; what: 'screen'; item: ItemKey }

export const itemKey = (kind: ItemKind, id: string): ItemKey => `${kind}:${id}`
