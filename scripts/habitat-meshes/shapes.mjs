// What several of the models are made of, on top of the shapes in the workshop's kit (packages/core/src/habitat-maker-kit.ts).
// Metres; +y up; things face +z.

export const TAU = Math.PI * 2
export const RAD = Math.PI / 180
export const range = (n) => Array.from({ length: n }, (_, i) => i)
export const mix = (a, b, t) => a + (b - a) * t
export const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v))
export const ease = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t) }

export function seeded(seed) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
const grain = (x, y, z) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
/** Smooth noise through space, -1 to 1. */
export function noise3(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), s = (t) => t * t * (3 - 2 * t), u = s(x - i), v = s(y - j), w = s(z - k)
  const at = (a, b, c) => grain(i + a, j + b, k + c)
  return mix(mix(mix(at(0, 0, 0), at(1, 0, 0), u), mix(at(0, 1, 0), at(1, 1, 0), u), v), mix(mix(at(0, 0, 1), at(1, 0, 1), u), mix(at(0, 1, 1), at(1, 1, 1), u), v), w) * 2 - 1
}
export const rough = (x, y, z, octaves = 3) => { let sum = 0, all = 0; for (let o = 0; o < octaves; o++) { const k = 2 ** o; sum += noise3(x * k + o * 17, y * k, z * k) / k; all += 1 / k } return sum / all }

/** One piece of a mesh. `along`: the axis its grain follows; `tone`: darker (-1) to lighter (1) than its material; `crease`: degrees past which an edge is sharp; `loose`: made of separate bits of so many triangles (all of a mesh or none). */
export const piece = (shape, { along = 'y', tone = 0, crease = 50, loose = 0 } = {}) => ({ shape, along, tone, crease, loose })

export function makeShapes(kit) {
  const { box, put, bend, tube, lathe, join } = kit

  /** Blades standing off a surface: straws of hay. `lie`: 0 straight out, 1 flat along it. */
  function straws(shape, count, { long = [0.06, 0.14], thick = 0.004, lie = 0.8, seed = 1, way = null, keep = () => true }) {
    const random = seeded(seed), { points, faces } = shape, ends = []
    let total = 0
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
    const unit = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l) }
    for (const [a, b, c] of faces) { total += Math.hypot(...cross(sub(points[b], points[a]), sub(points[c], points[a]))); ends.push(total) }
    const out = [[], [], []].map(() => ({ points: [], uvs: [], faces: [] }))
    for (let n = 0, tries = 0; n < count && tries < count * 6; tries++) {
      const goal = random() * total
      let lo = 0, hi = ends.length - 1
      while (lo < hi) { const m = (lo + hi) >> 1; if (ends[m] < goal) lo = m + 1; else hi = m }
      const [a, b, c] = faces[lo].map((i) => points[i])
      let u = random(), v = random()
      if (u + v > 1) { u = 1 - u; v = 1 - v }
      const foot = a.map((p, k) => p + (b[k] - p) * u + (c[k] - p) * v), face = unit(cross(sub(b, a), sub(c, a)))
      if (!keep(foot, face)) continue
      const random3 = [random() - 0.5, random() - 0.5, random() - 0.5], lead = way ? way(foot).map((w, k) => w * (random() < 0.5 ? -1 : 1) + random3[k] * 0.7) : random3
      const flat = unit(cross(face, unit(cross(lead, face)))), dir = unit(flat.map((f, k) => f * lie + face[k] * (1 - lie) * (0.4 + random())))
      const reach = mix(long[0], long[1], random()), side = unit(cross(dir, face)), top = cross(side, dir), s = out[n % 3], at = s.points.length
      const root = foot.map((p, k) => p - face[k] * thick)
      for (const [x, y] of [[-1, -0.6], [1, -0.6], [0, 1]]) { s.points.push(root.map((p, k) => p + (side[k] * x + top[k] * y) * thick)); s.uvs.push([0, 0]) }
      s.points.push(root.map((p, k) => p + dir[k] * reach + face[k] * thick)); s.uvs.push([0, reach])
      s.faces.push([at + 1, at, at + 3], [at + 2, at + 1, at + 3], [at, at + 2, at + 3])
      n++
    }
    return out.map((s, i) => piece(s, { tone: [-0.35, 0, 0.35][i], crease: 80, loose: 3 }))
  }

  /** Points pushed along the surface's own direction by `by(point)`. */
  function swell(shape, by) {
    const sums = new Map(), key = (p) => p.map((v) => Math.round(v * 1e5)).join()
    for (const [a, b, c] of shape.faces) {
      const [p, q, r] = [a, b, c].map((i) => shape.points[i]), u = q.map((v, k) => v - p[k]), w = r.map((v, k) => v - p[k]), n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
      for (const v of [p, q, r]) { const k = key(v), s = sums.get(k) ?? [0, 0, 0]; sums.set(k, s.map((x, i) => x + n[i])) }
    }
    return { ...shape, points: shape.points.map((p) => { const n = sums.get(key(p)) ?? [0, 0, 0], l = Math.hypot(...n) || 1, d = by(p); return p.map((v, k) => v + (n[k] / l) * d) }) }
  }

  /** The outline of a rounded rectangle, `r` metres at the corners, bowed out by `bow`. */
  function outline(w, d, r, bow = 0, each = 4, edge = 5) {
    const out = [], hw = w / 2 - r, hd = d / 2 - r
    const curve = ([x, z]) => [x * (1 + bow * (1 - (z / (d / 2)) ** 2)), z * (1 + bow * (1 - (x / (w / 2)) ** 2))]
    for (const [cx, cz, from] of [[hw, hd, 0], [-hw, hd, 1], [-hw, -hd, 2], [hw, -hd, 3]]) {
      for (let i = 0; i <= each; i++) { const a = (from + i / each) * (Math.PI / 2); out.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]) }
      // Along the side that follows, so that it can bow.
      const [ex, ez] = out.at(-1), side = from % 2 ? [0, -Math.sign(cz) * hd * 2] : [-Math.sign(cx) * hw * 2, 0]
      for (let i = 1; i < edge; i++) out.push([ex + (side[0] * i) / edge, ez + (side[1] * i) / edge])
    }
    return out.map(curve)
  }

  /**
   * An upholstered cushion with straight sides: crowned above, a little below, corded along its edges.
   * `tufts`: [x, z] places pulled in by a button.
   */
  function boxCushion(w, h, d, { round = 0.045, crown = 0.03, under = 0.3, cord = 0.007, tufts = [], pull = 0.035, reach = 0.09, creases = 0.004, seed = 1, parts = 11, bow = 0.015 } = {}) {
    const shape = bend(box(w, h, d, round, 3, parts), ([x, y, z]) => {
      const u = x / (w / 2), v = z / (d / 2), full = (1 - u ** 4) * (1 - v ** 4), up = y / (h / 2)
      const bx = x * (1 + bow * (1 - v * v)), bz = z * (1 + bow * (1 - u * u))
      let lift = crown * full * (up > 0 ? up : up * under)
      // Cloth gathers a little where it is sewn, and runs in soft waves over the middle.
      lift += creases * up * (noise3(x * 9 + seed * 7, seed, z * 9) * full + noise3(x * 34 + seed, 3, z * 34) * 0.7 * (1 - full) * ease(0.2, 0.9, Math.max(Math.abs(u), Math.abs(v))))
      if (up > 0) for (const [tx, tz] of tufts) {
        const q = Math.hypot(x - tx, z - tz)
        lift -= pull * up * Math.exp(-((q / reach) ** 1.2) * 2.2)
        // Folds run from button to button.
        const a = Math.atan2(z - tz, x - tx)
        lift -= pull * 0.25 * up * Math.exp(-((q / (reach * 1.7)) ** 2)) * Math.abs(Math.cos(2 * a)) ** 14
      }
      return [bx, y + lift, bz]
    })
    const corded = cord > 0 ? [1, -1].map((side) => piece(tube(outline(w + cord, d + cord, round * 0.8, bow).map(([x, z]) => [x, side * (h / 2 - round * 0.55), z]), cord, { around: 6, steps: 1, closed: true }), { tone: -0.18 })) : []
    return [piece(shape, { crease: 70 }), ...corded]
  }

  /** Two squares of cloth sewn at the edge and filled: `bite` draws the sides in so the corners stand out. */
  function pillow(w, h, d, { bite = 0.07, full = 0.45, cord = 0, pull = 0, folds = 0.006, flat = 1, n = 22, seed = 1 } = {}) {
    const place = (u, v) => [(w / 2) * u * (1 - bite * (1 - v * v)), (d / 2) * v * (1 - bite * (1 - u * u))]
    const half = (side) => {
      const s = { points: [], uvs: [], faces: [] }
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
        // Closer together near the seam, where the cloth turns.
        const u = Math.sin((i / n - 0.5) * Math.PI), v = Math.sin((j / n - 0.5) * Math.PI), [x, z] = place(u, v)
        const puff = ((1 - u * u) * (1 - v * v)) ** full, q = Math.hypot(u, v), a = Math.atan2(v, u)
        let y = (h / 2) * puff * (side < 0 ? flat : 1)
        y -= folds * puff * (0.5 + 0.5 * Math.cos(a * 11 + seed + noise3(u * 2, v * 2, seed) * 3)) * ease(0.35, 1, q) * 1.6
        y += folds * puff * noise3(u * 3.1 + seed, v * 3.1, seed * 3)
        if (pull) y -= pull * Math.exp(-((q * 4.2) ** 1.3)) + pull * 0.22 * Math.exp(-((q * 1.7) ** 2)) * Math.abs(Math.cos(2 * a)) ** 10
        s.points.push([x, side * y, z]); s.uvs.push([x, z])
      }
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const a = i * (n + 1) + j, b = a + n + 1; s.faces.push(...(side > 0 ? [[a, a + 1, b], [b, a + 1, b + 1]] : [[a, b, a + 1], [b, b + 1, a + 1]])) }
      return s
    }
    const round = [...range(8).map((i) => [mix(-1, 1, i / 8), -1]), ...range(8).map((i) => [1, mix(-1, 1, i / 8)]), ...range(8).map((i) => [mix(1, -1, i / 8), 1]), ...range(8).map((i) => [-1, mix(1, -1, i / 8)])]
    return [piece(join(half(1), half(-1)), { crease: 75 }), ...(cord ? [piece(tube(round.map(([u, v]) => { const [x, z] = place(u, v); return [x, 0, z] }), cord, { around: 6, steps: 2, closed: true }), { tone: -0.2 })] : [])]
  }

  /** A lump of stone: a ball broken off along `cuts` planes, then weathered. */
  function boulder(w, h, d, { seed = 1, cuts = 14, n = 13, wear = 0.05 } = {}) {
    const random = seeded(seed)
    const planes = range(cuts).map(() => { const y = random() * 2 - 1, a = random() * TAU, r = Math.sqrt(1 - y * y); return [Math.cos(a) * r, y, Math.sin(a) * r, 0.68 + random() * 0.24] })
    const shape = bend(box(2, 2, 2, 0, 1, n), (p) => {
      // A cube blown up evenly into a ball.
      const [x, y, z] = p, q = [x * Math.sqrt(1 - (y * y) / 2 - (z * z) / 2 + (y * y * z * z) / 3), y * Math.sqrt(1 - (z * z) / 2 - (x * x) / 2 + (z * z * x * x) / 3), z * Math.sqrt(1 - (x * x) / 2 - (y * y) / 2 + (x * x * y * y) / 3)]
      for (const [a, b, c, off] of planes) { const over = q[0] * a + q[1] * b + q[2] * c - off; if (over > 0) { q[0] -= a * over * 0.92; q[1] -= b * over * 0.92; q[2] -= c * over * 0.92 } }
      const k = 1 + wear * rough(q[0] * 1.6 + seed, q[1] * 1.6, q[2] * 1.6, 4) + wear * 0.35 * rough(q[0] * 7, q[1] * 7 + seed, q[2] * 7, 2)
      return [q[0] * k * w / 2, q[1] * k * h / 2, q[2] * k * d / 2]
    })
    return piece(shape, { crease: 34 })
  }

  /** A turned body whose outline is smoothed between its points. */
  function turned(points, around = 40, fine = 4) {
    const out = [], at = (i) => points[clamp(i, 0, points.length - 1)]
    for (let i = 0; i + 1 < points.length; i++) {
      // A repeated point keeps a corner sharp.
      const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
      if (Math.hypot(b[0] - c[0], b[1] - c[1]) < 1e-9) continue
      for (let j = 0; j < fine; j++) { const t = j / fine; out.push([0, 1].map((k) => { const v = 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3); return k ? v : Math.max(0, v) })) }
    }
    out.push(points.at(-1))
    return lathe(out, around)
  }

  return { straws, swell, outline, boxCushion, pillow, boulder, turned, at: (shape, x, y, z, turn = [0, 0, 0]) => put(shape, { at: [x, y, z], turn }) }
}
