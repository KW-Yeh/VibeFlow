import { useCallback, useEffect, useState } from 'react'

const KEY = 'vibeflow:habitat:live-light'

/** Whether a theme's light worked out beforehand is used, on this browser; off is for comparing. */
export function useBakedLight(): [on: boolean, set: (on: boolean) => void] {
  const [on, setOn] = useState(true)
  useEffect(() => {
    try {
      setOn(localStorage.getItem(KEY) !== '1')
    } catch {
      // Private browsing: it starts on every time.
    }
  }, [])
  const set = useCallback((next: boolean) => {
    setOn(next)
    try {
      if (next) localStorage.removeItem(KEY)
      else localStorage.setItem(KEY, '1')
    } catch {
      // It holds until the page closes.
    }
  }, [])
  return [on, set]
}
