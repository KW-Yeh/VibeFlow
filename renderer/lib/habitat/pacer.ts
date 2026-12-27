/*
 * Picks the pixel ratio from how long frames really take. A display's refresh
 * rate hides how much time was left over, so a higher ratio can only be tried:
 * each try that fails makes the next one wait twice as long.
 */

export interface Pacer {
  readonly ratio: number
  /** Milliseconds since the frame before; true when `ratio` changed. */
  sample(ms: number): boolean
  /** The largest ratio allowed changed (another screen, page zoom). */
  setMax(max: number): void
}

const WINDOW = 40
/** Frames after a change that measure the change itself. */
const SETTLE = 12
const SLOW_MS = 25
const FAST_MS = 19
const FIRST_WAIT = 6
const LONGEST_WAIT = 96

export function createPacer(max: number, floor = 0.6): Pacer {
  let top = max
  let ratio = max
  let frames = 0
  let total = 0
  let skip = SETTLE
  let good = 0
  let wait = FIRST_WAIT
  let raised = false
  const low = () => Math.min(floor, top)

  const change = (next: number) => {
    const to = Math.min(top, Math.max(low(), next))
    if (Math.abs(to - ratio) < 0.02) return false
    ratio = to
    skip = SETTLE
    good = 0
    return true
  }

  return {
    get ratio() { return ratio },
    setMax(next) {
      if (next === top) return
      const full = ratio >= top - 0.02
      top = next
      ratio = full ? top : Math.min(top, Math.max(low(), ratio))
      skip = SETTLE
      frames = total = 0
    },
    sample(ms) {
      // A paused tab or a theme being built says nothing about drawing.
      if (ms > 400) return false
      if (skip > 0) { skip--; return false }
      frames++
      total += ms
      if (frames < WINDOW && total < 1500) return false
      const mean = total / frames
      frames = total = 0
      if (mean > SLOW_MS) {
        if (raised) wait = Math.min(LONGEST_WAIT, wait * 2)
        raised = false
        return change(ratio * Math.max(0.6, Math.sqrt(SLOW_MS / mean) * 0.95))
      }
      if (mean > FAST_MS) { good = 0; return false }
      good++
      if (raised && good >= FIRST_WAIT) { raised = false; wait = FIRST_WAIT }
      if (good < wait) return false
      raised = change(ratio * 1.15)
      return raised
    },
  }
}
