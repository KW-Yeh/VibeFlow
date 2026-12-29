/* How the server has an agent CLI take one turn: one process each time, gone when the turn is over. */
import type { AgentEffort } from '../../../core/src/effort'
import type { Decision } from '../types'

export interface TurnOptions {
  cwd: string
  prompt: string
  systemPrompt: string
  /** The conversation to go on with; absent = a new one. */
  sessionId?: string
  model?: string
  effort?: AgentEffort
  readDirs: string[]
  writeDirs: string[]
  /** Single files outside of those it may write. */
  writeFiles: string[]
  /** Never written, whatever else is allowed. */
  denyDirs: string[]
  /** Settings › Auto Mode: act without asking. */
  autoMode: boolean
  /** Reads and answers only, by `schema` when there is one. */
  readOnly?: boolean
  schema?: Record<string, unknown>
  env: Record<string, string>
  library?: { pluginDir: string; libraryDir: string; codexHome: string; promptText: string }
}

export interface PermissionAsk {
  id: string
  tool: string
  text: string
  /** What a standing permission would be keyed on; see permissions.ts. */
  command?: string
  path?: string
}

export type TurnEvent =
  | { type: 'process'; pid: number }
  | { type: 'session'; id: string }
  | { type: 'delta'; text: string }
  | { type: 'said'; text: string }
  | { type: 'tool'; name: string; text: string }
  | { type: 'tool-result'; text: string; failed: boolean }
  | { type: 'permission'; ask: PermissionAsk }
  | { type: 'permission-gone'; id: string }
  /** A message given meanwhile was read. */
  | { type: 'steered'; id: string }

export interface TurnResult {
  outcome: 'done' | 'interrupted' | 'quota' | 'error'
  /** The last thing it said. */
  text: string
  structured?: unknown
  usage: { input: number; output: number }
  error?: string
  /** quota: epoch ms, when it said. */
  resetsAt?: number
  /** The conversation it was to go on with is not there. */
  lostSession?: boolean
}

export interface Turn {
  done: Promise<TurnResult>
  /** Hands it a message while it works; false = it can take none, so say it on the next turn. */
  steer(id: string, text: string): Promise<boolean>
  answer(id: string, decision: Decision): boolean
  interrupt(): void
}

export interface Executor {
  start(options: TurnOptions, on: (event: TurnEvent) => void): Turn
}
