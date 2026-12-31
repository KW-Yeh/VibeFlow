import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { HabitatThemeLight } from '../../packages/core/src/habitat'
import { bakeInBackground } from '@/lib/habitat/bake/background'
import { fingerprintOf } from '@/lib/habitat/bake/format'
import { lightFor } from '@/lib/habitat/bake/load'
import { errorText } from '@/lib/use-canvas'
import { habitat, type DrawnTheme } from '@/lib/use-habitat'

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

/** How long a theme must have stayed as it is before its light is worked out: a designer saves many times. */
const QUIET_MS = 10_000

export type LightWork =
  | { state: 'none' }
  /** The theme is still being changed, or another window is at it. */
  | { state: 'waiting' }
  /** `done` 0 to 1; `left` in milliseconds, once it can be told. */
  | { state: 'working'; done: number; left: number | null }
  | { state: 'failed'; reason: string }

const NOTHING: LightWork = { state: 'none' }

/**
 * Works out the light of the person's own theme on screen while nobody waits for it: a rough version
 * first, then the finished one. Core keeps each, and says so to every window. A changed theme starts over.
 */
export function useBackgroundBake({ drawn, light, wanted, changing }: {
  drawn: DrawnTheme | null
  light: HabitatThemeLight | null
  wanted: boolean
  /** Its designer is at work on it. */
  changing: boolean
}): LightWork {
  const [work, setWork] = useState<LightWork>(NOTHING)
  const lit = useMemo(() => (drawn ? lightFor(drawn.theme, drawn.models, drawn.id, light) : null), [drawn, light])
  const fingerprint = useMemo(() => (drawn ? fingerprintOf(drawn.theme, drawn.models) : ''), [drawn])
  const needed = wanted && drawn !== null && (!lit || lit.rough)
  const now = useRef({ drawn, finish: false })
  now.current = { drawn, finish: lit?.rough ?? false }
  const id = drawn?.id
  useEffect(() => {
    if (!needed || !id) return setWork(NOTHING)
    setWork({ state: 'waiting' })
    if (changing) return
    let stop = () => {}
    const quiet = setTimeout(() => {
      const { drawn: shown, finish } = now.current
      if (!shown) return
      let since: { at: number; done: number } | null = null
      stop = bakeInBackground({ theme: shown.theme, models: shown.models, fingerprint, finish }, (news) => {
        if (news.kind === 'failed') return setWork({ state: 'failed', reason: news.reason })
        if (news.kind === 'progress') {
          const { done } = news, at = performance.now()
          since ??= { at, done }
          setWork({ state: 'working', done, left: done - since.done > 0.03 ? ((at - since.at) / (done - since.done)) * (1 - done) : null })
          return
        }
        void Promise.resolve().then(() => habitat().saveLight(id, news.dataBase64)).catch((err: unknown) => {
          stop()
          setWork({ state: 'failed', reason: errorText(err) })
        })
      })
    }, QUIET_MS)
    return () => { clearTimeout(quiet); stop() }
  }, [id, fingerprint, needed, changing])
  return needed ? work : NOTHING
}
