import type { TerminalTextPosition } from './terminal-file-links'

export interface TerminalUrlMatch {
  url: string
  start: TerminalTextPosition
  /** Exclusive. */
  end: TerminalTextPosition
}

/** One logical line; `full` = its text reaches the terminal's last column. */
export interface TerminalUrlLine {
  text: string
  full: boolean
}

// A URL is ASCII (RFC 3986): the first full-width character after it is prose, with or without a space.
const URL_PATTERN = /https?:\/\/[^\s"'!*(){}|\\^<>`\u0080-\uffff]*[^\s"':,.!?{}|\\^~[\]`()<>\u0080-\uffff]/gi
const PROSE_END = /["':,.!?{}|\\^~[\]`()<>]+$/
/** Indentation, and Claude's quote bar, that an agent repeats on every row it breaks a line into. */
const ROW_PREFIX = /^[\s▎]*/
const NEW_START = /^(?:https?:\/\/|-\s)/i

/**
 * Web links in a run of lines. An agent's renderer breaks a long word with a
 * real newline, which xterm doesn't mark as wrapped, but only once the row is
 * full to the last column: that is the only break a URL is followed across.
 */
export function findTerminalUrls(lines: TerminalUrlLine[]): TerminalUrlMatch[] {
  let text = ''
  const at: TerminalTextPosition[] = []
  lines.forEach((line, i) => {
    const prefix = i > 0 && lines[i - 1].full ? line.text.match(ROW_PREFIX)![0].length : 0
    const joined = i > 0 && lines[i - 1].full && !NEW_START.test(line.text.slice(prefix))
    if (i > 0 && !joined) {
      text += '\n'
      at.push({ line: i, offset: 0 })
    }
    for (let offset = prefix; offset < line.text.length; offset++) {
      text += line.text[offset]
      at.push({ line: i, offset })
    }
  })
  return [...text.matchAll(URL_PATTERN)].filter((m) => URL.canParse(m[0])).map((m) => {
    const last = at[m.index + m[0].length - 1]
    return { url: m[0], start: at[m.index], end: { line: last.line, offset: last.offset + 1 } }
  })
}

/** The address of a hyperlink a program set itself (OSC 8). Agents put the prose glued to a URL in it as well. */
export function hyperlinkUrl(uri: string): string {
  if (!/^https?:/i.test(uri)) return uri
  const prose = uri.search(/[^\x21-\x7e]/)
  return prose < 0 ? uri : uri.slice(0, prose).replace(PROSE_END, '')
}
