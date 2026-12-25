/*
 * The computer's terminal, drawn and nothing else: no typing, no links, no
 * clipboard, and never a size of its own. Loaded only when it is opened.
 */
import { Terminal } from '@xterm/xterm'
import type { Screen } from '../../core/src/remote/phone'

export interface TerminalView {
  show(screen: Screen, drawn: () => void): void
  /** The lines as plain text, for a screen reader. */
  text(): string
  /** The last row with something on it, counted from 1. */
  lastRow(): number
  close(): void
}

export function openTerminal(box: HTMLElement): TerminalView {
  const term = new Terminal({
    disableStdin: true,
    scrollback: 0,
    fontSize: 13,
    lineHeight: 1.2,
    fontFamily: getComputedStyle(box).fontFamily,
    cursorBlink: false,
    cursorInactiveStyle: 'outline',
    screenReaderMode: false,
    theme: { background: '#101010', foreground: '#d0d0d0', cursor: '#a1a1a1' },
    // What the terminal says is the agent's: a link in it must not open anything.
    linkHandler: { activate: () => {} },
  })
  for (const osc of [8, 52]) term.parser.registerOscHandler(osc, () => true)
  term.open(box)
  const lines = () => Array.from({ length: term.rows }, (_, i) => term.buffer.active.getLine(term.buffer.active.viewportY + i)?.translateToString(true) ?? '')
  return {
    show({ cols, rows, data, reset }, drawn) {
      if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows)
      // Cleared in the same write, so an update does not flash an empty screen.
      // The write is read first and painted in the next frame.
      term.write(reset ? `\x1bc${data}` : data, () => requestAnimationFrame(drawn))
    },
    text: () => lines().join('\n').trimEnd(),
    lastRow: () => lines().map((line) => line.trim() !== '').lastIndexOf(true) + 1,
    close: () => term.dispose(),
  }
}
