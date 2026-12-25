/*
 * A command as it really is. Characters that print nothing, or change the order
 * others print in, would let one command look like another, so each shows as a mark.
 */

export interface Piece {
  text: string
  /** Set when `text` stands for something that would not show. */
  mark?: true
}

const NAMES: Record<string, string> = {
  '\t': '⇥',
  '\r': '␍',
  '\u00a0': '不換行空白',
  '\u3000': '全形空白',
  '\u200b': '零寬空白',
  '\u200e': '方向控制',
  '\u200f': '方向控制',
  '\u202a': '方向控制',
  '\u202b': '方向控制',
  '\u202c': '方向控制',
  '\u202d': '方向控制',
  '\u202e': '方向控制',
  '\u2066': '方向控制',
  '\u2067': '方向控制',
  '\u2068': '方向控制',
  '\u2069': '方向控制',
}

// Controls, format characters, private use, odd spaces, and letters or marks drawn as nothing.
const HIDDEN = /[^\S \n]|[\p{Cc}\p{Cf}\p{Co}\p{Cs}\u034f\u115f\u1160\u17b4\u17b5\u180b-\u180f\u2800\u3164\uffa0\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/u
const RUN = / {12,}|\n{6,}/
const SPLIT = new RegExp(`${RUN.source}|(?!\\n)(?:${HIDDEN.source})`, 'gu')

const code = (c: string) => `U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`

function mark(found: string): string {
  if (found.startsWith('  ')) return `[空白 ×${found.length}]`
  if (found.startsWith('\n')) return `[空行 ×${found.length - 1}]`
  if (found === '\t') return NAMES[found]
  const name = NAMES[found]
  return name ? `[${name} ${code(found)}]` : `[${code(found)}]`
}

/** Ordinary in sentences: tabs, East Asian and no-break spaces, wide gaps, and what joins or colours an emoji. */
const ORDINARY = /^(?:[\t\u00a0\u3000]| {2,}|\n+)$/
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}0-9#*\ufe0f]$/u

function ordinary(plain: string, found: string, at: number): boolean {
  if (ORDINARY.test(found)) return true
  if (found !== '\ufe0f' && found !== '\u200d') return false
  const before = plain.slice(Math.max(0, at - 2), at)
  if (!EMOJI.test(before)) return false
  return found === '\ufe0f' || /^\p{Extended_Pictographic}/u.test(plain.slice(at + 1))
}

/** `prose`: sentences rather than a command. What hides or reorders text still shows. */
export function reveal(text: string, prose = false): Piece[] {
  const pieces: Piece[] = []
  let at = 0
  // Windows line ends are ordinary; a lone \r is not.
  const plain = text.replace(/\r\n/g, '\n')
  for (const m of plain.matchAll(SPLIT)) {
    if (prose && ordinary(plain, m[0], m.index)) continue
    if (m.index > at) pieces.push({ text: plain.slice(at, m.index) })
    pieces.push({ text: mark(m[0]), mark: true })
    if (m[0].startsWith('\n')) pieces.push({ text: '\n' })
    at = m.index + m[0].length
  }
  if (at < plain.length) pieces.push({ text: plain.slice(at) })
  return pieces
}

/** The same for a place that holds only plain text: a title, a button. */
export const revealed = (text: string): string => reveal(text, true).map((p) => p.text).join('')
