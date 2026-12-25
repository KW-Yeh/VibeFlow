/* What the address the app was opened with asks for. It is in the fragment, which is never sent to a server. */
import type { ItemKey } from '../../core/src/remote/protocol'
import { ID_LENGTH, PAIR_ALPHABET, PAIR_CODE_LENGTH } from '../../core/src/remote/relay-protocol'

/** What was typed or scanned, without the spaces, hyphens and case. */
export const cleanCode = (typed: string): string => typed.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, PAIR_CODE_LENGTH)
export const formatCode = (code: string): string => (code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code)
/** Characters a code never has: the person misread one. */
export const misread = (code: string): boolean => [...code].some((c) => !PAIR_ALPHABET.includes(c))
export const isCode = (code: string): boolean => code.length === PAIR_CODE_LENGTH && !misread(code)

export interface OpenTarget {
  room: string
  item: ItemKey | null
}

const ITEM = /^(card|plan|task):[A-Za-z0-9_-]{1,64}$/
const ROOM = new RegExp(`^[A-Za-z0-9_-]{${ID_LENGTH}}$`)

export function checkTarget(room: unknown, item: unknown): OpenTarget | null {
  if (typeof room !== 'string' || !ROOM.test(room)) return null
  return { room, item: typeof item === 'string' && ITEM.test(item) ? item : null }
}

export function readLaunch(hash: string): { pair: string } | { open: OpenTarget } | null {
  let text: string
  try {
    text = decodeURIComponent(hash.replace(/^#/, ''))
  } catch {
    return null
  }
  if (text.startsWith('pair=')) {
    const code = cleanCode(text.slice(5))
    return isCode(code) ? { pair: code } : null
  }
  if (!text.startsWith('open=')) return null
  const [room, item] = text.slice(5).split('/')
  const open = checkTarget(room, item)
  return open && { open }
}

export const openPath = (target: OpenTarget): string => `/#open=${target.room}/${target.item ?? ''}`
