import type { HabitatTheme, ThemeCharacter, ThemeLimb, ThemePart, ThemeRing, Vec2, Vec3 } from '../../../../packages/core/src/habitat-theme'
import { join, partField, type PartField } from './melt'
import { melts, partMatrix } from './parts'
import { ringFrame, ringSkin, type RingSkin, type Wrap } from './rings'

/*
 * Makes a body of rings out of a character of melted parts (`rings: true`), so that whoever designs one only has to
 * put simple shapes together. Rings are measured off the melted surface limb by limb; then every point of the new skin
 * is laid onto that surface, which keeps the look, and takes its colours from there. Parts it cannot cover stay as they
 * were, and a body that does not come out well is not used at all. Pure, like rings.ts.
 */

export interface Refined { character: ThemeCharacter; skin: RingSkin; /** Metres from the melted surface to the new one where it is furthest off (95 of 100 places are nearer). */ off: number }

type V = readonly [number, number, number]
const add = (a: V, b: V, k = 1): Vec3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const sub = (a: V, b: V): Vec3 => add(a, b, -1)
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const long = (a: V) => Math.hypot(a[0], a[1], a[2])
const unit = (a: V): Vec3 => { const l = long(a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const mix = (a: V, b: V, t: number): Vec3 => add(a, sub(b, a), t)
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const smooth = (t: number) => { const k = clamp(t, 0, 1); return k * k * (3 - 2 * k) }
const size2 = (p: ThemePart) => p.size[0] * p.size[1] * p.size[2]
const right = (name: string) => name.replace(/L$/, 'R')

type Distance = (x: number, y: number, z: number) => number

/** Parts that are one surface, and how far a place is from it. */
interface Mass { parts: ThemePart[]; fields: PartField[]; at: Distance; seam: number; /** Of a limb: where it is fixed, to which mass, and how far round that the two are one surface. */ root?: { at: Vec3; host: number; near: number } }
function massOf(parts: ThemePart[], cell: number): Mass {
  // A part that stood by itself has no seam of its own yet.
  const fields = parts.map((p) => partField(p.blend ? p : { ...p, blend: Math.min(...p.size) * 0.15 }, cell))
  const at: Distance = (x, y, z) => {
    let d = 1e9, k = 0
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i]
      const own = f.distance(x, y, z)
      if (d > 1e8) { d = own; k = f.seam; continue }
      const seam = parts[i].blend ? (k + f.seam) / 2 : f.seam
      if (own < d) k = f.seam
      d = join(d, own, seam)
    }
    return d
  }
  return { parts, fields, at, seam: Math.max(0, ...fields.map((f) => f.seam)) }
}

const axesOf = (part: ThemePart): Vec3[] => { const e = partMatrix(part).elements; return [[e[0], e[1], e[2]], [e[4], e[5], e[6]], [e[8], e[9], e[10]]] }
/** The two ends of a long part, or its middle twice. */
function ends(part: ThemePart): [Vec3, Vec3] {
  const at = part.at ?? [0, 0, 0], { size } = part, axes = axesOf(part)
  // A point goes one way, however short and wide the cone is.
  if (part.shape === 'cone') return [add(at, axes[1], -size[1] / 2), add(at, axes[1], size[1] / 2)]
  const order = [0, 1, 2].sort((a, b) => size[b] - size[a]), most = order[0], next = size[order[1]]
  if (size[most] < next * 1.3) return [at, at]
  const half = size[most] / 2 - (part.shape === 'cylinder' ? 0 : next * 0.3)
  return [add(at, axes[most], -half), add(at, axes[most], half)]
}

const STEMS = { leg: ['leg', 'shin', 'foot', 'paw'], arm: ['arm', 'fore', 'hand'], tail: ['tail', 'tail2', 'tail3'], ear: ['ear'], wing: ['wing'] }
const TRUNK = ['waist', 'hips', 'body', 'spine', 'chest', 'neck']

const made = new Map<string, Refined | null>()
/** The surfaces of the materials a character is made of. */
export const surfacesOf = (theme: HabitatTheme, character: ThemeCharacter): Record<string, string> => Object.fromEntries(character.parts.map(({ material }) => [material, theme.materials[material]?.surface ?? 'plain']))
/** What a body depends on, whichever copy of the theme it comes from. */
export const keyOf = (theme: HabitatTheme, character: ThemeCharacter): string => JSON.stringify([character, surfacesOf(theme, character)])
export const known = (key: string): boolean => made.has(key)
export function keep(key: string, body: Refined | null): void {
  made.set(key, body)
  if (made.size > 48) made.delete(made.keys().next().value as string)
}

const keys = new WeakMap<ThemeCharacter, string>()
/** The character as it is drawn and as it moves: with its body of rings if it asks for one and that turned out well. */
export function refined(theme: HabitatTheme, character: ThemeCharacter): Refined | null {
  if (!character.rings || character.skin) return null
  let key = keys.get(character)
  if (!key) keys.set(character, key = keyOf(theme, character))
  if (!made.has(key)) {
    const surfaces = surfacesOf(theme, character)
    let body: Refined | null = null
    // A theme somebody wrote may hold any shape at all.
    try { body = refine(character, (name) => surfaces[name] ?? 'plain') } catch { /* It keeps its melted body. */ }
    keep(key, body)
  }
  return made.get(key)!
}

export function refine(old: ThemeCharacter, surfaceOf: (material: string) => string): Refined | null {
  const left = new Set<ThemePart>(), loose = new Set<string>(['wingL'])
  // What the new skin does not reach is left out of it, and measured again without.
  for (let round = 0; round < 4; round++) {
    const next = attempt(old, surfaceOf, left, loose, true)
    if (typeof next === 'string') return null
    if (!next.missed.length) break
    // A limb that does not grow out of the body well is a piece of its own; only then is a part given up.
    const apart = next.stems.filter(({ root, parts }) => !loose.has(root) && next.missed.some((p) => parts.includes(p)))
    if (apart.length) apart.forEach(({ root }) => loose.add(root))
    // Both thumbs, or neither.
    else for (const p of next.missed) for (const q of old.parts) if (q === p || (q.material === p.material && q.shape === p.shape && right((q.joint ?? 'body').replace(/R$/, 'L')) === right((p.joint ?? 'body').replace(/R$/, 'L')) && q.size.every((v, k) => Math.abs(v - p.size[k]) < 1e-6) && Math.abs(Math.abs(q.at?.[0] ?? 0) - Math.abs(p.at?.[0] ?? 0)) < 1e-6 && (q.at?.[1] ?? 0) === (p.at?.[1] ?? 0) && (q.at?.[2] ?? 0) === (p.at?.[2] ?? 0))) left.add(q)
  }
  const last = attempt(old, surfaceOf, left, loose)
  return typeof last !== 'string' && last.good ? last : null
}

/** Why a character gets no rings, for tests and tools. */
export const refusal = (old: ThemeCharacter, surfaceOf: (material: string) => string): string => { const r = attempt(old, surfaceOf, new Set(), new Set()); return typeof r === 'string' ? r : r.why }

function attempt(old: ThemeCharacter, surfaceOf: (material: string) => string, left: ReadonlySet<ThemePart>, loose: ReadonlySet<string>, draft = false): string | (Refined & { missed: ThemePart[]; stems: { root: string; parts: ThemePart[] }[]; good: boolean; why: string }) {
  const tall = old.height, cell = 0.005 * tall, { gait } = old
  if (gait === 'hover') return 'hovers'
  const soft = (p: ThemePart) => ['fur', 'feather', 'skin'].includes(surfaceOf(p.material))
  const jointOf = (p: ThemePart) => p.joint ?? 'body'
  /** One with the body: what melts, and a whole limb of skin or fur that stood by itself. */
  const usable = old.parts.filter((p) => !left.has(p) && !p.repeat && !p.mesh && (melts(p) ? surfaceOf(p.material) !== 'glass' : soft(p) && ['sphere', 'capsule', 'cone', 'cylinder'].includes(p.shape) && Math.min(...p.size) > 0.042 * tall))
  const on = (joints: string[]) => usable.filter((p) => joints.includes(jointOf(p)))
  const chain = (kind: keyof typeof STEMS, side: string) => STEMS[kind].map((n) => n + side).filter((n) => old.joints[n])

  const four = gait === 'quadruped', up = gait === 'biped'
  const trunkParts = on(TRUNK), headParts = on(['head'])
  if (!trunkParts.length || !headParts.length || !old.joints.head) return 'no trunk or head'
  const biggest = (list: ThemePart[]) => list.reduce((a, b) => (size2(b) > size2(a) ? b : a))
  const main = biggest(trunkParts), skull = biggest(headParts)
  const neckPart = up ? undefined : trunkParts.find((p) => (p.shape === 'capsule' || p.shape === 'cylinder') && p.at![1] > main.at![1] + main.size[1] * 0.2)
  const trunk = massOf(trunkParts, cell), low = massOf(trunkParts.filter((p) => p !== neckPart), cell), head = massOf(headParts, cell)
  const both: Distance = (x, y, z) => join(trunk.at(x, y, z), head.at(x, y, z), (up ? 0.006 : 0.02) * tall)

  // ---- Measuring ----

  /** From inside out to the surface. */
  const reach = (f: Distance, from: V, way: V, most: number): number => {
    let t = 0
    // Inside a long part the distance is an overestimate, hence the short steps.
    for (let i = 0; i < 120 && t < most; i++) { const d = -f(from[0] + way[0] * t, from[1] + way[1] * t, from[2] + way[2] * t); if (d < 0.0004 * tall) break; t += clamp(d * 0.9, 0.001 * tall, 0.01 * tall) }
    return Math.min(t, most)
  }
  interface Cut { at: Vec3; w: number; h: number }
  /** A level cut across the axis `run` at `s`, along the other one: where it is inside nearest to `near`, or longest. */
  const cut = (f: Distance, run: 1 | 2, s: number, x: number, near?: number): Cut | null => {
    const step = 0.008 * tall, p: Vec3 = [x, 0, 0], other = run === 1 ? 2 : 1
    p[run] = s
    const spans: [number, number][] = []
    let from: number | null = null
    for (let t = -1.2 * tall; t < 1.3 * tall; t += step) {
      p[other] = t
      const inside = f(p[0], p[1], p[2]) < 0
      if (inside && from === null) from = t - step / 2
      if (!inside && from !== null) { spans.push([from, t - step / 2]); from = null }
    }
    if (!spans.length) return null
    const gap = ([a, b]: [number, number]) => (near === undefined ? a - b : Math.max(a - near, near - b, 0))
    const [a, b] = spans.reduce((m, one) => (gap(one) < gap(m) ? one : m))
    let wide = 0
    for (const t of [0.25, 0.4, 0.5, 0.6, 0.75]) { p[other] = a + (b - a) * t; wide = Math.max(wide, reach(f, p, [1, 0, 0], tall) + reach(f, p, [-1, 0, 0], tall)) }
    p[other] = (a + b) / 2
    return { at: p, w: wide, h: b - a }
  }
  const span = (f: Distance, run: 1 | 2, x: number): [number, number] | null => {
    let a: number | null = null, b = 0
    for (let s = run === 1 ? -0.05 * tall : -1.2 * tall; s < 1.3 * tall; s += 0.01 * tall) if (cut(f, run, s, x)) { a ??= s; b = s }
    return a === null ? null : [a, b]
  }
  const ring = (c: Cut): ThemeRing => ({ at: c.at, size: [Math.max(c.w, 0.012 * tall), Math.max(c.h, 0.012 * tall)] })
  /** Rings by level cuts from one end to the other. */
  const cuts = (f: Distance, run: 1 | 2, [a, b]: [number, number], at: number[], x: number, follow: number | undefined): ThemeRing[] => at.flatMap((t) => {
    let c: Cut | null = null
    // The very ends may be too thin to be seen; a little further in there is something.
    for (let k = 0; k < 8 && !c; k++) { c = cut(f, run, a + (b - a) * t, x, follow); t += (0.5 - t) * 0.04 }
    if (!c) return []
    if (follow !== undefined) follow = c.at[run === 1 ? 2 : 1]
    return [ring(c)]
  })

  // ---- Trunk, head, neck ----

  const materialAt = (m: Mass, p: V) => m.parts[m.fields.reduce((best, f, i) => (f.distance(...p as Vec3) < m.fields[best].distance(...p as Vec3) ? i : best), 0)].material
  const limbs: ThemeLimb[] = [], joints: ThemeCharacter['joints'] = structuredClone(old.joints)
  /** Which parts a joint of the new body moves. */
  const massFor = new Map<string, number>(), masses: Mass[] = [trunk, head]
  for (const name of TRUNK) massFor.set(name, 0)
  massFor.set('head', 1)
  let hostOfHead = 0
  let trunkRings: ThemeRing[], neckLine: [Vec3, Vec3] | null = null
  if (up) {
    const range = span(both, 1, 0)
    if (!range) return 'no column'
    const n = 25
    trunkRings = cuts(both, 1, range, Array.from({ length: n }, (_, i) => { const t = i / (n - 1); return 0.012 + 0.976 * (t + 0.018 * Math.sin(t * Math.PI * 2) * -1) }), 0, main.at![2])
    const order = [...TRUNK, 'head'].filter((name) => name === 'body' || (name !== 'waist' && joints[name]))
    limbs.push({ joints: order, material: main.material, around: 20, rings: trunkRings })
  } else {
    const range = span(low.at, 2, 0), face = span(head.at, 2, 0)
    if (!range || !face) return 'no trunk or head'
    trunkRings = cuts(low.at, 2, range, [0.015, 0.065, 0.155, 0.27, 0.385, 0.5, 0.615, 0.73, 0.845, 0.935, 0.985], 0, main.at![1]).map((r) => {
      // What rises to the neck is the neck's.
      const most = r.size[0] * 1.2, over = r.size[1] - most
      return over > 0 ? { at: [0, r.at[1] - over / 2, r.at[2]], size: [r.size[0], most] } : r
    })
    const headRings = cuts(head.at, 2, face, [0.025, 0.1, 0.22, 0.36, 0.5, 0.64, 0.78, 0.9, 0.975], 0, skull.at![1])
    limbs.push({ joints: four ? ['body', 'spine', 'chest'] : ['body'], material: main.material, rings: trunkRings })
    limbs.push({ joints: ['head'], material: skull.material, rings: headRings })
    hostOfHead = 1

    const middle = trunkRings[5].at, front = trunkRings[10].at, pivot = old.joints.head.pivot, top = skull.at!
    const root: Vec3 = neckPart ? ends(neckPart).sort((a, b) => a[1] - b[1])[0] : [0, middle[1], clamp(pivot[2] - 0.25 * (pivot[1] - middle[1]), middle[2], front[2] - 0.15 * (front[2] - middle[2]))]
    root[0] = 0
    const path = sub([0, top[1], top[2]], root), step = 60
    let a = 0, b = 1
    for (let i = 0; i <= step; i++) if (low.at(...add(root, path, i / step)) < 0) a = i / step
    for (let i = step; i >= 0; i--) if (head.at(...add(root, path, i / step)) < 0) b = i / step
    const least = (0.05 * tall) / (long(path) || 1)
    if (b - a < least) { const m = (a + b) / 2; a = m - least / 2; b = m + least / 2 }
    neckLine = [add(root, path, a), add(root, path, b)]
    const count = clamp(Math.round(((b - a) * long(path)) / (0.06 * tall)), 2, 5)
    const most = 0.85 * Math.min(Math.max(...trunkRings.map((r) => r.size[0])), Math.max(...headRings.map((r) => r.size[0])))
    const thick = neckPart ? Math.min(Math.max(neckPart.size[0], neckPart.size[2]), most) : most * 0.85
    const open: Vec2 = four ? [4, 3] : [4, 2]
    joints.neck ??= { pivot: neckLine[0], ...(four ? { parent: 'chest' } : {}) }
    if ((joints.head.parent ?? 'body') === 'body') joints.head.parent = 'neck'
    limbs.push({
      joints: [...(four ? [] : ['body']), 'neck', 'head'], material: (neckPart ?? main).material, from: 0, to: 1, open,
      rings: Array.from({ length: count }, (_, i) => ({ at: mix(neckLine![0], neckLine![1], 0.15 + (0.7 * i) / (count - 1)), size: [thick, thick * 0.94] })),
    })
  }

  // ---- What grows out of them ----

  const host: Distance = (x, y, z) => trunk.at(x, y, z)
  const stems: { root: string; parts: ThemePart[] }[] = []
  const grow = (chained: string[], parts: ThemePart[], limb: Omit<ThemeLimb, 'joints' | 'material'>) => {
    const ends = limb.rings.map((r) => r.at), far = Math.max(...ends.map((p) => long(sub(p, ends[0]))))
    const alone = loose.has(chained[0])
    stems.push({ root: chained[0], parts })
    const both = limb.mirror ? [chained, chained.map(right)] : [chained]
    for (const names of both) {
      const own = names === chained ? parts : on(names.filter((n) => old.joints[n]))
      const mass = massOf(own, cell)
      if (!alone) mass.root = { at: old.joints[names[0]].pivot, host: limb.from === hostOfHead && !up ? 1 : 0, near: Math.max(mass.seam * 2, far * 0.25) }
      masses.push(mass)
      for (const name of names) massFor.set(name, masses.length - 1)
    }
    limbs.push({ joints: chained, material: biggest(parts).material, rings: limb.rings, mirror: limb.mirror, ...(alone ? { around: 12 } : { from: limb.from, open: limb.open }) })
  }
  /** A limb along the middle line of its parts, from where it leaves the body to its tip. */
  const along = (names: string[], parts: ThemePart[], body: Distance, count: number): ThemeRing[] => {
    const alone = loose.has(names[0]), mass = massOf(parts, cell), rest = new Set(parts.filter((p) => size2(p) > 0.03 * size2(biggest(parts))))
    const line: Vec3[] = []
    let here: Vec3 = old.joints[names[0]].pivot
    while (rest.size) {
      let best: { p: ThemePart; way: [Vec3, Vec3]; d: number } | null = null
      for (const p of rest) { const [a, b] = ends(p); for (const way of [[a, b], [b, a]] as [Vec3, Vec3][]) { const d = long(sub(way[0], here)); if (!best || d < best.d) best = { p, way, d } } }
      rest.delete(best!.p)
      for (const q of best!.way) {
        const n = line.length, gone = n ? sub(q, line[n - 1]) : null
        if (gone && long(gone) < 0.035 * tall) continue
        if (gone && n > 1 && dot(unit(gone), unit(sub(line[n - 1], line[n - 2]))) < -0.7) continue
        line.push(q)
      }
      here = line[line.length - 1]
    }
    if (line.length < 2) { const way = unit(sub(line[0], old.joints[names[0]].pivot)), far = names[0] === 'tail' && Math.abs(way[1]) > 0.8 ? [0, 0.2, -0.98] as Vec3 : way; line.unshift(add(line[0], far, -reach(mass.at, line[0], far.map((v) => -v) as Vec3, tall) * 0.6)); line.push(add(line[1], far, 0.01 * tall)) }
    // On to its very tip, then evenly from where it comes out.
    const first = unit(sub(line[0], line[1]))
    line[0] = add(line[0], first, reach(mass.at, line[0], first, tall) * (alone ? 0.97 : 0.6))
    const n = line.length, last = unit(sub(line[n - 1], line[n - 2]))
    line.push(add(line[n - 1], last, reach(mass.at, line[n - 1], last, tall) + 1e-4))
    const pace = [0]
    for (let i = 1; i < line.length; i++) pace.push(pace[i - 1] + long(sub(line[i], line[i - 1])))
    const all = pace[pace.length - 1], spot = (s: number): Vec3 => { let i = 1; while (i < line.length - 1 && pace[i] < s) i++; return mix(line[i - 1], line[i], (s - pace[i - 1]) / (pace[i] - pace[i - 1] || 1)) }
    let start = 0
    while (!alone && start < all * 0.6 && body(...spot(start)) < -0.012 * tall) start += all * 0.02
    let points = Array.from({ length: count }, (_, i) => spot(start + (all - start) * (i / (count - 1)) * 0.965))
    // Rounding off would blunt a point: it starts out longer, and is laid back onto its tip.
    const pointed = biggest(parts).shape === 'cone'
    for (let k = 0; k < 2; k++) points = points.map((p, i) => (i && i < count - 1 ? mix(p, mix(points[i - 1], points[i + 1], 0.5), 0.5) : p))
    const rings = points.map((p, i): ThemeRing => {
      const way = unit(sub(points[Math.min(count - 1, i + 1)], points[Math.max(0, i - 1)])), [side, rise] = ringFrame(way)
      let at = p, w = 0, h = 0
      // No further than the part itself: a tail that curls up lies close to its own root.
      const part = parts[mass.fields.reduce((best, f, k) => (f.distance(...p) < mass.fields[best].distance(...p) ? k : best), 0)], most = 0.56 * [...part.size].sort((a, b) => b - a)[1]
      for (let k = 0; k < 2; k++) {
        const [a, b, c, d] = [side, side.map((v) => -v) as Vec3, rise, rise.map((v) => -v) as Vec3].map((r) => reach(mass.at, at, r, most))
        w = a + b; h = c + d
        at = add(add(at, side, (a - b) / 2), rise, (c - d) / 2)
      }
      return { at, size: [Math.max(w, 0.014 * tall), Math.max(h, 0.014 * tall)] }
    })
    if (pointed) { const end = rings[count - 1]; end.at = add(end.at, last, 0.2 * long(sub(end.at, rings[0].at))) }
    // One that hangs down beside the body still begins facing it.
    const e = 0.01 * tall, [x, y, z] = rings[0].at, out = unit([body(x + e, y, z) - body(x - e, y, z), body(x, y + e, z) - body(x, y - e, z), body(x, y, z + e) - body(x, y, z - e)])
    const aside = 1 - clamp(dot(out, unit(sub(rings[1].at, rings[0].at))), 0, 1)
    if (!alone) rings[0].at = add(rings[0].at, out, -0.35 * aside * Math.min(...rings[0].size))
    return rings
  }
  /** Small parts that stand out of a hand get rings of their own, stacked the way they stand out. */
  const thumbs = (parts: ThemePart[], from: number, arm: ThemeRing[]) => {
    for (const p of parts) {
      const rest = massOf(parts.filter((q) => q !== p), cell), at = p.at ?? [0, 0, 0]
      if (size2(p) > 0.25 * size2(biggest(parts)) || Math.max(...shell(p).map((q) => rest.at(...q))) < 0.005 * tall) continue
      const near = arm.reduce((a, b) => (long(sub(b.at, at)) < long(sub(a.at, at)) ? b : a)), way = unit([at[0] - near.at[0], 0, at[2] - near.at[2]]), axes = axesOf(p)
      const across = (d: V) => Math.hypot(...axes.map((axis, k) => dot(axis, d) * p.size[k]))
      const [side, rise] = ringFrame(way), w = across(side), h = across(rise), deep = across(way) / 2
      const ring = (t: number, k: number): ThemeRing => ({ at: add(at, way, deep * t), size: [w * k, h * k] })
      limbs.push({ joints: [jointOf(p)], material: p.material, from, open: [2, 1], mirror: true, rings: [ring(-0.2, 1), ring(0.3, 0.95), ring(0.75, 0.65)] })
    }
  }
  const pairs = (kind: keyof typeof STEMS, end = 'L') => { const names = chain(kind, end), parts = on(names); return names.length && old.joints[right(names[0])] && parts.length ? { names, parts } : null }

  const leg = (end: string, open: Vec2) => {
    const found = pairs('leg', end)
    if (!found) return false
    const { names, parts } = found, mass = massOf(parts, cell), hip = old.joints[names[0]].pivot, x = hip[0], range = span(mass.at, 1, x)
    if (!range) return false
    const under = up ? trunkRings[0].at[1] + 0.012 * tall : (() => { const r = trunkRings.reduce((a, b) => (Math.abs(b.at[2] - hip[2]) < Math.abs(a.at[2] - hip[2]) ? b : a)); return r.at[1] - r.size[1] / 2 + 0.1 * r.size[1] })()
    const [floor] = range, root = Math.min(under, range[1]), deep = root - floor
    if (deep < 0.05 * tall) return false
    const foot = parts.filter((p) => p.at![1] - p.size[1] / 2 < floor + 0.02 * tall && p.size[1] < deep * 0.6 && p.size[2] >= p.size[1]).sort((a, b) => size2(b) - size2(a))[0]
    const ankle = foot ? foot.size[1] * 1.02 : 0.035 * tall
    const column = cuts(mass.at, 1, [root, floor + ankle], foot ? [0, 0.2, 0.4, 0.6, 0.8, 1] : [0, 0.18, 0.36, 0.55, 0.78, 1], x, hip[2])
    if (column.length < 5) return false
    if (foot) {
      const [w, h, l] = foot.size, [fx, , fz] = foot.at!
      column.push({ at: [fx, floor + h * 0.62, fz - l * 0.08], size: [w * 0.94, h * 1.02] }, { at: [fx, floor + h * 0.52, fz + l * 0.2], size: [w * 0.94, h * 0.92] }, { at: [fx, floor + h * 0.48, fz + l * 0.42], size: [w * 0.55, h * 0.5] })
    } else column.push({ at: add(column[5].at, [0, -ankle * 0.9, 0]), size: [column[5].size[0] * 0.9, column[5].size[1] * 0.9] })
    let all = names
    if (four) {
      all = STEMS.leg.map((n) => n + end)
      if (names.length < 4) {
        // Knees that bend forward and heels that bend back, lying inside a leg that may be quite straight.
        const fore = end.startsWith('F'), k = hip[1] / 0.4, height = (t: number) => hip[1] * t, zAt = (y: number) => column.reduce((a, b) => (Math.abs(b.at[1] - y) < Math.abs(a.at[1] - y) ? b : a)).at
        const places = (fore ? [[0.56, -0.022], [0.27, 0.004], [0.125, 0.012]] : [[0.64, 0.038], [0.35, -0.03], [0.125, -0.008]]).map(([t, ahead]): Vec3 => { const y = Math.max(height(t), floor + 0.01 * tall), c = zAt(y); return [c[0], y, (foot && t < 0.2 ? foot.at![2] - foot.size[2] * 0.15 : c[2]) + ahead * k] })
        for (const s of ['L', 'R']) all.slice(1).forEach((name, i) => { const on = s === 'L' ? name : right(name), p = places[i]; joints[on] = { pivot: [s === 'L' ? p[0] : -p[0], p[1], p[2]], parent: s === 'L' ? all[i] : right(all[i]) } })
      }
    }
    grow(all, parts, { from: 0, open, mirror: true, rings: column })
    if (up) for (const { root } of masses.slice(-2)) if (root) root.near *= 0.9
    return true
  }

  if (four) {
    const [a, b] = [trunkRings[0].at, trunkRings[10].at], back = (t: number): Vec3 => { const r = trunkRings[Math.round(t * 10)]; return [0, r.at[1] + r.size[1] * 0.12, a[2] + (b[2] - a[2]) * t] }
    joints.spine ??= { pivot: back(0.4) }
    joints.chest ??= { pivot: back(0.62), parent: 'spine' }
    if (!leg('FL', [2, 2]) || !leg('BL', [2, 3])) return 'no legs'
    if ((joints.legFL.parent ?? 'body') === 'body') joints.legFL.parent = joints.legFR.parent = 'chest'
  } else if (up) { if (!leg('L', [3, 2])) return 'no legs' } else {
    const thigh = pairs('leg')
    if (thigh) grow(thigh.names, thigh.parts, { from: 0, open: [2, 2], mirror: true, rings: along(thigh.names, thigh.parts, host, 4) })
  }
  const arm = pairs('arm'), wing = pairs('wing'), ear = pairs('ear'), tail = { names: chain('tail', ''), parts: on(chain('tail', '')) }
  if (arm) {
    const rings = along(arm.names, arm.parts, host, 11)
    // An arm that hangs leaves the body slantwise through a tall opening: armpit low, shoulder high.
    const hangs = up && !loose.has(arm.names[0]) && unit(sub(rings[3].at, rings[1].at))[1] < -0.8
    if (hangs) {
      // First outwards, then over the shoulder and down: a ring that lay level would meet the opening upside down.
      const [, top, z] = rings[0].at, [w, h] = rings[1].size, x = reach(host, [0, top - w * 0.35, z], [1, 0, 0], tall), rest = rings.filter((r) => r.at[1] < top - w * 0.9), down = rest[0].at[0]
      rings.splice(0, rings.length, { at: [Math.min(x, down - w * 0.2), top - w * 0.35, z], size: [w * 1.25, h * 0.92] }, { at: [down + w * 0.12, top - w * 0.38, z], size: [w * 1.3, h] }, ...rest)
    }
    grow(arm.names, arm.parts, { from: 0, open: hangs ? [2, 3] : [2, 2], mirror: true, rings })
    // One with the body as far down as the armpit, no further.
    if (hangs) for (const { root } of masses.slice(-2)) root!.near = 0.6 * Math.min(...rings[2].size)
    if (up) thumbs(arm.parts, limbs.length - 1, rings)
  }
  if (wing) grow(wing.names, wing.parts, { from: 0, open: [2, 2], mirror: true, rings: along(wing.names, wing.parts, host, 7) })
  // Ears left to the body would be torn off the head, now that they are one skin with it.
  if (ear) for (const name of [ear.names[0], right(ear.names[0])]) if ((joints[name].parent ?? 'body') === 'body') joints[name].parent = 'head'
  if (ear) grow(ear.names, ear.parts, { from: hostOfHead, open: [2, 1], mirror: true, rings: along(ear.names, ear.parts, head.at, 5) })
  if (tail.names.length && tail.parts.length) {
    const rings = along(tail.names, tail.parts, host, 7), run = rings.slice(1).reduce((s, r, i) => s + long(sub(r.at, rings[i].at)), 0)
    let names = tail.names
    if (four && names.length === 1 && run > 0.18 * tall) {
      names = STEMS.tail
      joints.tail2 = { pivot: rings[2].at, parent: 'tail' }
      joints.tail3 = { pivot: rings[4].at, parent: 'tail2' }
    }
    grow(names, tail.parts, { from: 0, open: [2, 2], rings })
  }

  // ---- Laying the skin on ----

  const materials = [...new Set(masses.flatMap((m) => m.parts.map((p) => p.material)))]
  const sharpness = new Map(materials.map((m) => [m, surfaceOf(m)]))
  const wrap = wrapOnto(masses, massFor, materials, (a, b) => ['fur', 'feather', 'skin'].includes(a) && a === b, sharpness, tall, up)
  wrap.draft = draft
  const skinned = { limbs }
  const skin = ringSkin(skinned, Object.fromEntries(Object.entries(joints).map(([name, j]) => [name, j.pivot])), wrap)

  // ---- How well it came out ----

  const used = new Set(masses.flatMap((m) => m.parts)), near = nearest(skin, (draft ? 0.05 : 0.03) * tall), fits = new Map<ThemePart, number>(), offs: number[] = []
  masses.forEach((m, k) => m.parts.forEach((p, i) => {
    const gaps = shell(p).filter((q) => !masses.some((o, n) => (n === k ? o.fields.some((f, j) => j !== i && f.distance(...q) < 0) : o.at(...q) < 0))).map((q) => {
      // Where a limb is fixed the melted seam stands a little out of both.
      const d = near(q), { root } = m
      return root && long(sub(q, root.at)) < root.near * 1.4 ? Math.max(0, d - 0.02 * tall) : d
    })
    offs.push(...gaps)
    gaps.sort((a, b) => a - b)
    fits.set(p, gaps.length ? gaps[Math.floor(gaps.length * 0.9)] : 0)
  }))
  offs.sort((a, b) => a - b)
  const off = offs[Math.floor(offs.length * 0.95)] ?? 0
  // A large part that is missed is a body that went wrong, not a tuft to keep.
  const missed = [...fits].filter(([p, d]) => d > Math.min(0.014 * tall, Math.max(0.004 * tall, Math.min(...p.size) * 0.4)) * (draft ? 1.4 : 1)).map(([p]) => p)
  const folded = folds(skin), stretched = stretch(skin) / tall
  const why = off > 0.012 * tall ? `off by ${(off * 1000).toFixed(0)} mm` : folded > 0.006 ? `${(folded * 100).toFixed(1)}% folded` : stretched > 0.16 ? `stretched ${stretched.toFixed(2)}` : missed.includes(main) || missed.includes(skull) ? 'trunk or head missed' : ''

  /** The joint that moves what is left of the parts: new joints took over some of what the old ones did. */
  const carrier = (p: ThemePart): string | undefined => {
    const limb = limbs.find((l) => l.from !== undefined && l.to === undefined && [l.joints[0], right(l.joints[0])].includes(jointOf(p)))
    if (limb && limb.joints.length > 1 && /^leg/.test(jointOf(p))) {
      const names = jointOf(p) === limb.joints[0] ? limb.joints : limb.joints.map(right)
      return names.filter((n) => !old.joints[n] && joints[n].pivot[1] > p.at![1] + p.size[1] * 0.1).pop() ?? p.joint
    }
    if (!four || jointOf(p) !== 'body' || !neckLine) return p.joint
    const at = p.at ?? [0, 0, 0], run = sub(neckLine[1], neckLine[0]), t = clamp(dot(sub(at, neckLine[0]), run) / (dot(run, run) || 1), 0, 1)
    return long(sub(at, add(neckLine[0], run, t))) < limbs[2].rings[0].size[0] * 0.95 ? 'neck' : at[2] > joints.chest.pivot[2] ? 'chest' : p.joint
  }
  /** What is laid flat on the face keeps its edge above the skin, which lies closer to the true surface than a melted one. */
  const raised = (p: ThemePart): ThemePart => {
    const at = p.at ?? [0, 0, 0], e = 0.003 * tall
    if (jointOf(p) !== 'head' || Math.min(...p.size) > 0.02 * tall || Math.abs(head.at(...at)) > 0.015 * tall) return p
    const way = unit([0, 1, 2].map((k) => { const d: Vec3 = [0, 0, 0]; d[k] = e; return head.at(...add(at, d)) - head.at(...sub(at, d)) }) as Vec3)
    return { ...p, at: add(at, way, 0.0012 * tall) }
  }
  const eyes = old.eyes?.map((eye) => {
    const m = head.parts.length && (eye.joint ?? 'body') === 'head' ? materialAt(head, eye.at) : null
    return m && !eye.lid ? { ...eye, lid: m } : eye
  })
  return {
    character: { ...old, parts: old.parts.filter((p) => !used.has(p)).map((p) => ({ ...raised(p), joint: carrier(p) })), skin: skinned, joints, ...(eyes ? { eyes } : {}) },
    skin, off, missed, stems, good: !why, why,
  }
}

/** Places spread over a part. */
function shell(part: ThemePart): Vec3[] {
  const axes = axesOf(part), at = part.at ?? [0, 0, 0], f = partField(part, 1e-4), out: Vec3[] = []
  for (let i = 0; i < 40; i++) {
    const y = 1 - (2 * (i + 0.5)) / 40, r = Math.sqrt(1 - y * y), a = i * 2.39996, way = [Math.cos(a) * r, y, Math.sin(a) * r]
    const to = axes.reduce<Vec3>((p, axis, k) => add(p, axis, way[k] * part.size[k] * 0.5), [0, 0, 0])
    let lo = 0, hi = 1.8
    for (let k = 0; k < 12; k++) { const m = (lo + hi) / 2; if (f.distance(...add(at, to, m)) < 0) lo = m; else hi = m }
    out.push(add(at, to, lo))
  }
  return out
}

/** How far a place stands out of the skin. One that lies in it is covered. */
function nearest({ position, normal }: RingSkin, cell: number): (p: V) => number {
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`, cells = new Map<string, number[]>(), of = (v: number) => Math.floor(v / cell)
  for (let i = 0; i < position.length; i += 3) { const k = key(of(position[i]), of(position[i + 1]), of(position[i + 2])); const list = cells.get(k); if (list) list.push(i); else cells.set(k, [i]) }
  return ([x, y, z]) => {
    let best = cell * 2, at = -1
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) for (const i of cells.get(key(of(x) + a, of(y) + b, of(z) + c)) ?? []) { const d = Math.hypot(position[i] - x, position[i + 1] - y, position[i + 2] - z); if (d < best) { best = d; at = i } }
    if (at < 0) return best
    const out = (x - position[at]) * normal[at] + (y - position[at + 1]) * normal[at + 1] + (z - position[at + 2]) * normal[at + 2]
    // Beside the point there is skin as well, as far as the next one.
    return Math.max(0, out, Math.sqrt(Math.max(0, best * best - out * out)) - cell * 0.6)
  }
}

const corner = (skin: RingSkin, i: number): Vec3 => [skin.position[i * 3], skin.position[i * 3 + 1], skin.position[i * 3 + 2]]
/** The part of the triangles that face into the body. */
function folds(skin: RingSkin): number {
  const index = skin.levels[0]
  let bad = 0
  for (let i = 0; i < index.length; i += 3) {
    const a = corner(skin, index[i]), u = sub(corner(skin, index[i + 1]), a), w = sub(corner(skin, index[i + 2]), a), n = index[i] * 3
    if ((u[1] * w[2] - u[2] * w[1]) * skin.normal[n] + (u[2] * w[0] - u[0] * w[2]) * skin.normal[n + 1] + (u[0] * w[1] - u[1] * w[0]) * skin.normal[n + 2] < 0) bad++
  }
  return bad / (index.length / 3)
}
/** The longest side of any triangle. */
function stretch(skin: RingSkin): number {
  const index = skin.levels[0]
  let most = 0
  for (let i = 0; i < index.length; i += 3) most = Math.max(most, long(sub(corner(skin, index[i]), corner(skin, index[i + 1]))))
  return most
}

function wrapOnto(masses: Mass[], massFor: Map<string, number>, materials: string[], run: (a: string, b: string) => boolean, surfaces: Map<string, string>, tall: number, column: boolean): Wrap {
  // `column`: somebody upright has a neck that ends where the chin begins.
  const few: number[] = [], lift: number[] = []
  /** Each point keeps to the limbs that move it: an arm does not stick to the side it hangs against. */
  const choose = (weights: ArrayLike<number>, joints: string[], p: V) => {
    const sums = masses.map(() => 0)
    joints.forEach((name, j) => { sums[massFor.get(name) ?? 0] += weights[j] })
    few.length = lift.length = 0
    let most = 0
    sums.forEach((w, m) => { if (w > sums[most]) most = m })
    sums.forEach((w, m) => {
      // Round its root a limb and what it grows from are one.
      const { root } = masses[m], own = masses[most].root, fixed = root?.host === most ? root : own?.host === m ? own : null
      const apart = fixed ? smooth((long(sub(p, fixed.at)) - fixed.near) / (fixed.near * 0.9)) : 1, off = Math.min(1 - smooth(w / 0.03), apart)
      if (w > 1e-4 || off < 0.999) { few.push(m); lift.push(off * 0.15 * tall) }
    })
  }
  const far: Distance = (x, y, z) => {
    let d = 1e9
    for (let i = 0; i < few.length; i++) {
      const own = masses[few[i]].at(x, y, z) + lift[i]
      d = d > 1e8 ? own : join(d, own, column && few[0] === 0 && few[i] === 1 ? 0.006 * tall : Math.min(0.05 * tall, Math.max(0.02 * tall, masses[few[i]].seam)))
    }
    return d
  }
  const e = 0.003 * tall
  const slope = (x: number, y: number, z: number) => {
    const a = far(x + e, y - e, z - e), b = far(x - e, y - e, z + e), c = far(x - e, y + e, z - e), d = far(x + e, y + e, z + e)
    const g: Vec3 = [a - b - c + d, c + d - a - b, b + d - a - c], l = long(g) || 1
    return { n: [g[0] / l, g[1] / l, g[2] / l] as Vec3, d: (((a + b + c + d) / 4) * 4 * e) / l }
  }
  return {
    materials,
    settle(at, near, weights, joints, rounds) {
      for (let round = 0; round < rounds; round++) {
        const from = at.map((p) => p)
        for (let i = 0; i < at.length; i++) {
          choose(weights(i), joints, from[i])
          let p = from[i]
          // Evened out along the surface, never off it.
          if (round && round < rounds - 1) {
            const m: Vec3 = [0, 0, 0]
            for (const j of near[i]) for (let k = 0; k < 3; k++) m[k] += from[j][k] / near[i].length
            const { n } = slope(...p), pull = sub(m, p)
            p = add(p, add(pull, n, -dot(pull, n)), 0.5)
          }
          for (let k = 0; k < (round ? 1 : 2); k++) { const { n, d } = slope(...p); p = add(p, n, -clamp(d, -0.04 * tall, 0.04 * tall)) }
          at[i] = p
        }
      }
    },
    shares(p, weights, joints) {
      choose(weights, joints, p)
      const out = materials.map(() => 0), all: { m: number; d: number; seam: number; surface: string }[] = []
      few.forEach((k, i) => masses[k].fields.forEach((f, j) => { const { material } = masses[k].parts[j]; all.push({ m: materials.indexOf(material), d: f.distance(...p as Vec3) + lift[i], seam: f.seam, surface: surfaces.get(material)! }) }))
      const first = all.reduce((a, b) => (b.d < a.d ? b : a))
      // Fur fades into fur; a shirt ends where the trousers begin, which is where `cutter` cuts.
      for (const one of all) out[one.m] += Math.exp((-9 * (one.d - first.d)) / Math.max(one.seam, 0.006 * tall)) ** (one.m === first.m || run(one.surface, first.surface) ? 1 : 2)
      const sum = out.reduce((a, b) => a + b, 0)
      return out.map((v) => v / sum)
    },
  }
}
