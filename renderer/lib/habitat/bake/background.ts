import type { LeadNews, LeadOrder } from './worker'

/** Held by the window that works light out, so that a second one waits instead of doing the same. */
const LOCK = 'vibeflow:habitat-light'

/** Workers that follow light: under half of the computer, and one that leads and mostly waits. */
export const helpersFor = (cores: number): number => Math.max(1, Math.min(4, Math.floor(cores / 2) - 1))

/** Starts when no other window is at it. The returned function ends it at any time. */
export function bakeInBackground(order: Omit<LeadOrder, 'helpers'>, on: (news: LeadNews) => void): () => void {
  const ended = new AbortController()
  const work = () => new Promise<void>((resolve) => {
    if (ended.signal.aborted) return resolve()
    const spawn = () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    const crew: Worker[] = []
    const stop = () => { for (const worker of crew) worker.terminate(); resolve() }
    ended.signal.addEventListener('abort', stop)
    const fail = (reason: string) => { on({ kind: 'failed', reason }); stop() }
    try {
      const ports = Array.from({ length: helpersFor(navigator.hardwareConcurrency || 4) }, () => {
        const { port1, port2 } = new MessageChannel(), worker = spawn()
        crew.push(worker)
        worker.onerror = (event) => fail(event.message || '背景程式無法啟動')
        worker.postMessage({ help: port2 }, [port2])
        return port1
      })
      const lead = spawn()
      crew.push(lead)
      lead.onerror = (event) => fail(event.message || '背景程式無法啟動')
      lead.onmessage = ({ data }: MessageEvent<LeadNews>) => {
        if (ended.signal.aborted) return
        on(data)
        if (data.kind === 'failed' || (data.kind === 'light' && !data.rough)) stop()
      }
      lead.postMessage({ lead: { ...order, helpers: ports } }, ports)
    } catch (err) {
      fail(err instanceof Error ? err.message : String(err))
    }
  })
  // Not there in every browser or on a plain address: then two windows may both do it.
  if (navigator.locks) void navigator.locks.request(LOCK, { signal: ended.signal }, work).catch(() => undefined)
  else void work()
  return () => ended.abort()
}
