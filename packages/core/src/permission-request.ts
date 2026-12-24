/*
 * The permission dialog an agent has open: what it asks to run, exactly as its
 * PermissionRequest hook gave it. A dialog VibeFlow cannot name for certain has
 * no request, and is answered in the terminal only.
 */
import { createHash } from 'node:crypto'

export interface PermissionRequest {
  /** Changes with every dialog, so an answer meant for one never reaches the next. */
  id: string
  tool: string
  /** Everything the tool would run with; cut only past MAX_REQUEST_TEXT. */
  text: string
  /** The agent's own word on why, when it gave one. */
  note?: string
  /** `text` is not all of it: nobody can judge it from here. */
  truncated?: boolean
}

export const MAX_REQUEST_TEXT = 20_000

/** Their dialogs are questions: Enter picks the first option instead of allowing something. */
const CHOICE_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode'])

const MAX_NOTE = 500

/** Bash says why in `description`. Anywhere else, or too long to show, it is part of what would run. */
const noteOf = (tool: string, { description }: Record<string, unknown>): string | null =>
  tool === 'Bash' && typeof description === 'string' && description.length <= MAX_NOTE ? description.trim() : null

function requestText(tool: string, input: Record<string, unknown>): string {
  const { description, ...others } = input
  const rest = description === undefined || noteOf(tool, input) !== null ? others : input
  const only = Object.keys(rest)
  if (typeof rest.command === 'string' && only.length === 1) return rest.command
  return only
    .map((key) => {
      const value = rest[key]
      const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
      return text.includes('\n') ? `${key}:\n${text}` : `${key}: ${text}`
    })
    .join('\n')
}

/** The request in a PermissionRequest hook event; null when it is a question, or not such an event. */
export function permissionRequest(event: Record<string, unknown>, at: number): PermissionRequest | null {
  if (event.hook_event_name !== 'PermissionRequest' || typeof event.tool_name !== 'string' || CHOICE_TOOLS.has(event.tool_name)) return null
  const input = event.tool_input
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const text = requestText(event.tool_name, input as Record<string, unknown>)
  const note = noteOf(event.tool_name, input as Record<string, unknown>)
  return {
    id: createHash('sha256').update(JSON.stringify([at, event.tool_name, input])).digest('base64url').slice(0, 16),
    tool: event.tool_name,
    text: text.slice(0, MAX_REQUEST_TEXT),
    ...(note ? { note } : {}),
    ...(text.length > MAX_REQUEST_TEXT ? { truncated: true } : {}),
  }
}

// What a terminal sends by itself: replies to queries, focus changes, mouse reports.
const NOT_KEYS = /\x1b[\]P^_X][\s\S]*?(\x07|\x1b\\|$)|\x1b\[(?:[IO]|\?[\d;]*[a-zA-Z$]+|>[\d;]*c|[\d;]+R|<[\d;]+[Mm]|M[\s\S]{3})/g

/** What input sent to an open dialog did: `answered` closes it, `touched` leaves it in a state nobody here knows. */
export function dialogInput(data: string): 'none' | 'touched' | 'answered' {
  const keys = data.replace(NOT_KEYS, '')
  if (!keys) return 'none'
  return keys === '\x1b' || keys === '\x03' || /^[\r\n1-9yn]$/.test(keys) ? 'answered' : 'touched'
}

/**
 * The dialogs a session has open. Hooks say when one opens, never when it
 * closes, and several can queue behind the one on screen (parallel tool calls),
 * so a request is only named while exactly one dialog can be there.
 */
export interface Dialogs {
  open: number
  /** The one dialog's request. */
  request: PermissionRequest | null
  /** More may be open than counted here, until the turn ends. */
  unsure: boolean
}

export const NO_DIALOGS: Dialogs = { open: 0, request: null, unsure: false }

/** What a hook event does to the dialogs; the same object when nothing. */
export function dialogsAfterEvent(state: Dialogs, event: Record<string, unknown>, at: number): Dialogs {
  switch (event.hook_event_name) {
    case 'Stop':
    case 'UserPromptSubmit':
    case 'SessionStart':
      return NO_DIALOGS
    case 'PermissionRequest': {
      // A sub-agent's request may be refused without ever showing a dialog.
      if (event.agent_id !== undefined) return { ...state, request: null, unsure: true }
      const request = permissionRequest(event, at)
      const alone = state.open === 0 && !state.unsure
      return { open: state.open + 1, request: alone ? request : null, unsure: state.unsure || (!alone && !request) }
    }
    default:
      return state
  }
}

/** What keys sent to the session do to the dialogs. `closed` = the one named dialog is gone. */
export function dialogsAfterInput(state: Dialogs, data: string): { state: Dialogs; closed: boolean } {
  const did = dialogInput(data)
  if (did === 'none' || (state.open === 0 && !state.request)) return { state, closed: false }
  if (did === 'touched') return { state: { ...state, request: null }, closed: false }
  return { state: { ...state, open: Math.max(0, state.open - 1), request: null }, closed: state.request !== null }
}
