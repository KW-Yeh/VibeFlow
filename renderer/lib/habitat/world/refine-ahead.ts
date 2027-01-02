import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'
import { keep, keyOf, known, surfacesOf } from './refine'
import type { RefineNews, RefineOrder } from './refine-worker'

/** Has the bodies of rings of a theme ready before it is built. What fails here is made on the page, when it is needed. */
export function refineAhead(theme: HabitatTheme): Promise<void> {
  const orders = new Map<string, RefineOrder>()
  for (const character of Object.values(theme.characters)) {
    // One on trial is only made for who picks it.
    if (!character.rings || character.skin || character.trial) continue
    const key = keyOf(theme, character)
    if (!known(key)) orders.set(key, { key, character, surfaces: surfacesOf(theme, character) })
  }
  const waiting = [...orders.values()], crew: Worker[] = []
  if (!waiting.length) return Promise.resolve()
  return new Promise<void>((resolve) => {
    const count = Math.max(1, Math.min(waiting.length, 4, Math.floor((navigator.hardwareConcurrency || 4) / 2)))
    let open = count
    const done = (worker?: Worker) => { worker?.terminate(); if (--open <= 0) resolve() }
    for (let i = 0; i < count; i++) {
      try {
        const worker = new Worker(new URL('./refine-worker.ts', import.meta.url), { type: 'module' })
        crew.push(worker)
        const next = () => { const order = waiting.shift(); if (order) worker.postMessage(order); else done(worker) }
        worker.onmessage = ({ data }: MessageEvent<RefineNews>) => { keep(data.key, data.made); next() }
        worker.onerror = () => done(worker)
        next()
      } catch { done() }
    }
  })
}
