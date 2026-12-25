/* A command on its way, as the screen shows it, and which buttons may be pressed. */
import type { SendResult, SendStage } from '../../core/src/remote/phone'
import { ANSWER_KEYS, type RemoteAction, type RemoteAsk, type RemoteCommand, type ScreenKey } from '../../core/src/remote/protocol'

export interface Op {
  command: RemoteCommand
  label: string
  /** `done`: the computer answered yes. `unchanged`: it did, and the same ask is still there. */
  stage: SendStage | 'done' | 'unchanged' | 'failed'
  code?: Extract<SendResult, { ok: false }>['code']
  message?: string
}

export const STILL_THERE_MS = 5000

const STAGES: Record<SendStage, string> = { sent: '送出中…', accepted: '電腦執行中…', checking: '確認中…' }

export const pending = (op: Op | undefined): boolean => Boolean(op && op.stage in STAGES)
export const stageText = (op: Op | undefined): string | null => (op && op.stage in STAGES ? STAGES[op.stage as SendStage] : null)

/** The same command can work the second time. In the other cases what it answered is gone, or it may have run already. */
export const canRetry = (op: Op): boolean => op.stage === 'failed' && !['STALE_PROMPT', 'ALREADY_SETTLED', 'UNKNOWN_ITEM', 'BAD_COMMAND', 'UNCERTAIN'].includes(op.code ?? '')

/** A button that lets a command run, whatever the computer calls it, waits until its end was on screen. */
export const needsWholeText = (ask: RemoteAsk, action: RemoteAction): boolean =>
  ask.body?.kind === 'code' && !action.local && !action.hold && !action.input

export function answers(op: Op | undefined, ask: RemoteAsk): boolean {
  return op?.command.name === 'act' && op.command.ask === ask.id
}

/** With an odd number of buttons in two columns, the main one takes a whole row. */
export const wideAction = (actions: readonly RemoteAction[]): string | null =>
  actions.length % 2 === 0 ? null : (actions.find((a) => a.primary) ?? actions[actions.length - 1])?.id ?? null

export const NEW_SCREEN_MS = 400

/** `aimed`: the screen under the finger as it came down. A press meant for one screen must not answer the next. */
export const keyCounts = (key: ScreenKey, drawn: { id: string; since: number }, aimed: string | null, now: number): boolean =>
  !ANSWER_KEYS.includes(key) || ((aimed === null || aimed === drawn.id) && now - drawn.since >= NEW_SCREEN_MS)
