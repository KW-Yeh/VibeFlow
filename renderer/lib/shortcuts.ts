import { useEffect, useRef } from 'react'

export type Shortcut = 'search' | 'newTask'

type ShortcutKey = Pick<
  KeyboardEvent,
  'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'isComposing' | 'keyCode' | 'repeat' | 'defaultPrevented' | 'target'
>

const TYPING = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), .xterm'
const OPEN_LAYER = '[role="dialog"], [role="menu"], [role="listbox"]'

function isTyping(target: EventTarget | null): boolean {
  const element = target as Partial<HTMLElement> | null
  return Boolean(element?.isContentEditable || element?.closest?.(TYPING))
}

/** The shortcut a key press asks for, or null when it belongs to whatever the person is doing. */
export function shortcutFor(event: ShortcutKey, layerOpen: boolean): Shortcut | null {
  if (layerOpen || event.defaultPrevented || event.repeat) return null
  // 229 is what browsers report for a key the IME took (https://www.w3.org/TR/uievents/#determine-keydown-keyup-keyCode).
  if (event.isComposing || event.keyCode === 229) return null
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return null
  if (isTyping(event.target)) return null
  if (event.key === '/') return 'search'
  if (event.key.toLowerCase() === 'n') return 'newTask'
  return null
}

export function useShortcuts(actions: Record<Shortcut, () => void>): void {
  const actionsRef = useRef(actions)
  actionsRef.current = actions
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const shortcut = shortcutFor(event, document.querySelector(OPEN_LAYER) !== null)
      if (!shortcut) return
      event.preventDefault()
      actionsRef.current[shortcut]()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
