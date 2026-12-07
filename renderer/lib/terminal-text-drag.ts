import type { Terminal as XTerm } from '@xterm/xterm'

export const TERMINAL_TEXT_MIME = 'application/x-vibeflow-terminal-text'

export const MAX_DRAGGED_TEXT = 100_000

/** The terminal a text drag started in; a drop on the same one is ignored. */
export const textDrag: { from: string | null } = { from: null }

export interface CellPosition {
  x: number
  y: number
}

export interface SelectionRange {
  start: CellPosition
  end: CellPosition
}

export interface ScreenGeometry {
  left: number
  top: number
  width: number
  height: number
  cols: number
  rows: number
  /** The buffer row shown at the top of the screen (0-based). */
  viewportY: number
}

/** The 0-based buffer cell under a viewport point, or null outside the screen. */
export function cellAtPoint(geometry: ScreenGeometry, clientX: number, clientY: number): CellPosition | null {
  const dx = clientX - geometry.left
  const dy = clientY - geometry.top
  if (dx < 0 || dy < 0 || dx >= geometry.width || dy >= geometry.height) return null
  const x = Math.floor((dx / geometry.width) * geometry.cols)
  const y = Math.floor((dy / geometry.height) * geometry.rows) + geometry.viewportY
  return { x, y }
}

/** Whether a cell lies inside a normal (reading-order) selection; xterm's range is 0-based and its end is exclusive. */
export function selectionContains(range: SelectionRange, cell: CellPosition): boolean {
  const before = (a: CellPosition, b: CellPosition) => a.y < b.y || (a.y === b.y && a.x < b.x)
  const [first, last] = before(range.end, range.start) ? [range.end, range.start] : [range.start, range.end]
  return !before(cell, first) && before(cell, last)
}

/** Drop text that came from another terminal or a text selection; null when there is nothing to paste. */
export function droppedText(text: string): string | null {
  const trimmed = text.replace(/\r\n?/g, '\n')
  if (!trimmed.trim()) return null
  return trimmed.length > MAX_DRAGGED_TEXT ? trimmed.slice(0, MAX_DRAGGED_TEXT) : trimmed
}

/** Whether a drag carries text a terminal other than its source can take. */
export function acceptsTextDrop(data: DataTransfer, sessionKey: string): boolean {
  return data.types.includes('text/plain') && textDrag.from !== sessionKey
}

/**
 * Lets a selection be dragged to another terminal. A press inside the
 * selection would normally start a new one, so it is taken over here and the
 * host becomes natively draggable for that one gesture; a plain click in the
 * selection still clears it. Double and triple clicks stay xterm's own.
 */
export function enableSelectionDrag(term: XTerm, host: HTMLElement, sessionKey: string): () => void {
  let pending = false
  const onMouseDown = (event: MouseEvent) => {
    if (event.button !== 0 || event.detail > 1 || !term.hasSelection()) return
    const range = term.getSelectionPosition()
    const screen = host.querySelector('.xterm-screen')
    if (!range || !screen) return
    const rect = screen.getBoundingClientRect()
    const cell = cellAtPoint(
      { left: rect.left, top: rect.top, width: rect.width, height: rect.height, cols: term.cols, rows: term.rows, viewportY: term.buffer.active.viewportY },
      event.clientX,
      event.clientY
    )
    if (!cell || !selectionContains(range, cell)) return
    event.stopPropagation()
    pending = true
    host.draggable = true
  }
  const onMouseUp = () => {
    if (!pending) return
    pending = false
    host.draggable = false
    term.clearSelection()
  }
  const onDragStart = (event: DragEvent) => {
    const text = droppedText(term.getSelection())
    if (!pending || !event.dataTransfer || text === null) {
      event.preventDefault()
      return
    }
    pending = false
    textDrag.from = sessionKey
    event.dataTransfer.effectAllowed = 'copy'
    event.dataTransfer.setData('text/plain', text)
    event.dataTransfer.setData(TERMINAL_TEXT_MIME, sessionKey)
    const chip = document.createElement('div')
    chip.textContent = text.length > 60 ? `${text.slice(0, 60)}…` : text
    chip.style.cssText = 'position:fixed;top:-100px;padding:4px 8px;font:12px monospace;max-width:320px;white-space:pre;overflow:hidden;background:#222;color:#eee;border-radius:6px'
    document.body.appendChild(chip)
    event.dataTransfer.setDragImage(chip, 0, 0)
    setTimeout(() => chip.remove(), 0)
  }
  const onDragEnd = () => {
    host.draggable = false
    textDrag.from = null
  }
  host.addEventListener('mousedown', onMouseDown, true)
  window.addEventListener('mouseup', onMouseUp)
  host.addEventListener('dragstart', onDragStart)
  host.addEventListener('dragend', onDragEnd)
  return () => {
    host.removeEventListener('mousedown', onMouseDown, true)
    window.removeEventListener('mouseup', onMouseUp)
    host.removeEventListener('dragstart', onDragStart)
    host.removeEventListener('dragend', onDragEnd)
    host.draggable = false
  }
}
