/*
 * Where one stuff ends and another begins (a shirt and trousers) the triangles of a skin are cut along the line between
 * them, so that each side keeps its own colours instead of fading into the other's. Pure.
 */

/** Makes a point on the side from `a` to `b`, `t` of the way, of what `of` is made of. */
export type Cut = (a: number, b: number, t: number, of: number) => number

/** `shares`: how much of each group every point is; `place` makes a point. Gives the triangles anew. */
export function cutter(shares: (v: number) => ArrayLike<number>, groups: number, place: Cut): (index: readonly number[]) => number[] {
  const own = new Map<number, number>(), made = new Map<string, number>()
  const groupOf = (v: number) => {
    let g = own.get(v)
    if (g === undefined) { const s = shares(v); g = 0; for (let i = 1; i < groups; i++) if (s[i] > s[g]) g = i; own.set(v, g) }
    return g
  }
  const lead = (v: number, g: number, h: number) => { const s = shares(v); return Math.log(Math.max(s[g], 1e-30) / Math.max(s[h], 1e-30)) }
  /** The same spot from whichever triangle it is asked for. */
  const spot = (a: number, b: number): number => { const g = groupOf(a), h = groupOf(b), one = lead(a, g, h), two = lead(b, h, g); return Math.min(0.98, Math.max(0.02, one / (one + two || 1))) }
  const on = (a: number, b: number, of = a): number => {
    const key = `${Math.min(a, b)},${Math.max(a, b)},${groupOf(of)}`
    let v = made.get(key)
    if (v === undefined) made.set(key, v = a < b ? place(a, b, spot(a, b), of) : place(b, a, spot(b, a), of))
    return v
  }
  return (index) => {
    const out: number[] = []
    for (let i = 0; i < index.length; i += 3) {
      const t = [index[i], index[i + 1], index[i + 2]], g = t.map(groupOf)
      if (g[0] === g[1] && g[1] === g[2]) { out.push(...t); continue }
      // Turned until the corner that differs comes first. Where all three do, the third gets what lies between.
      const first = g[1] === g[2] ? 0 : g[0] === g[2] ? 1 : g[0] === g[1] ? 2 : 0
      const [a, b, c] = [0, 1, 2].map((k) => t[(first + k) % 3])
      out.push(a, on(a, b), on(a, c))
      if (groupOf(b) === groupOf(c)) out.push(on(b, a), b, c, on(b, a), c, on(c, a))
      else out.push(on(b, a), b, on(b, c), on(c, a), on(c, b), c, on(c, a), on(a, b, c), on(c, b))
    }
    return out
  }
}
