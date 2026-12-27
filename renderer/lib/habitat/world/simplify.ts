/**
 * Fewer triangles over the same vertices: points are dropped where the surface is
 * flattest, and the triangles round them drawn to a neighbour instead. The surface
 * must be closed, with one vertex to a point.
 *
 * `traits` holds `width` numbers a vertex (colour, bone weight, …; a step of 1 is plain to see) that
 * should not smear: an edge across which they change is dear.
 * Returns one index for each share of the triangles asked for, largest first.
 */
export function simplify(position: ArrayLike<number>, index: ArrayLike<number>, traits: ArrayLike<number>, width: number, shares: readonly number[]): number[][] {
  const count = position.length / 3
  let tris = Uint32Array.from(index)
  // Sums of squared distances to the planes met so far: xx xy xz xw yy yz yw zz zw ww.
  const planes = new Float64Array(count * 10)
  const cross = (a: number, b: number, c: number, out: number[]) => {
    const ux = position[b * 3] - position[a * 3], uy = position[b * 3 + 1] - position[a * 3 + 1], uz = position[b * 3 + 2] - position[a * 3 + 2]
    const vx = position[c * 3] - position[a * 3], vy = position[c * 3 + 1] - position[a * 3 + 1], vz = position[c * 3 + 2] - position[a * 3 + 2]
    out[0] = uy * vz - uz * vy; out[1] = uz * vx - ux * vz; out[2] = ux * vy - uy * vx
    return Math.hypot(out[0], out[1], out[2])
  }
  const n = [0, 0, 0], m = [0, 0, 0]
  for (let t = 0; t < tris.length; t += 3) {
    const l = cross(tris[t], tris[t + 1], tris[t + 2], n)
    if (!l) continue
    const x = n[0] / l, y = n[1] / l, z = n[2] / l, a = tris[t] * 3
    const w = -(x * position[a] + y * position[a + 1] + z * position[a + 2])
    const own = [x * x, x * y, x * z, x * w, y * y, y * z, y * w, z * z, z * w, w * w]
    for (let k = 0; k < 3; k++) for (let i = 0; i < 10; i++) planes[tris[t + k] * 10 + i] += own[i]
  }
  const price = (from: number, to: number): number => {
    const x = position[to * 3], y = position[to * 3 + 1], z = position[to * 3 + 2], q = from * 10
    const off = planes[q] * x * x + planes[q + 4] * y * y + planes[q + 7] * z * z + planes[q + 9] + 2 * (planes[q + 1] * x * y + planes[q + 2] * x * z + planes[q + 3] * x + planes[q + 5] * y * z + planes[q + 6] * y + planes[q + 8] * z)
    let change = 0.004
    for (let i = 0; i < width; i++) change += (traits[from * width + i] - traits[to * width + i]) ** 2 * 0.5
    return Math.max(0, off) + change * ((position[from * 3] - x) ** 2 + (position[from * 3 + 1] - y) ** 2 + (position[from * 3 + 2] - z) ** 2)
  }

  const first = new Uint32Array(count + 1), goal = new Uint32Array(count), cost = new Float64Array(count), mark = new Uint32Array(count), touched = new Uint8Array(count)
  let stamp = 0
  const out: number[][] = []
  for (const share of shares) {
    const target = Math.round(index.length / 3 * share) * 3
    for (let pass = 0; pass < 40 && tris.length > target; pass++) {
      // Triangles round each vertex.
      first.fill(0)
      for (const v of tris) first[v + 1]++
      for (let v = 0; v < count; v++) first[v + 1] += first[v]
      const round = new Uint32Array(tris.length), fill = first.slice(0, count)
      for (let i = 0; i < tris.length; i++) round[fill[tris[i]]++] = i - (i % 3)

      cost.fill(Infinity)
      for (let t = 0; t < tris.length; t += 3) for (let k = 0; k < 3; k++) {
        const a = tris[t + k], b = tris[t + ((k + 1) % 3)]
        const go = price(a, b)
        if (go < cost[a]) { cost[a] = go; goal[a] = b }
      }
      const order: number[] = []
      for (let v = 0; v < count; v++) if (cost[v] < Infinity) order.push(v)
      order.sort((a, b) => cost[a] - cost[b])
      // The cheapest part of them now; the rest are priced again once their surroundings are known.
      const limit = cost[order[Math.floor(order.length * 0.4)]]
      touched.fill(0)
      let left = (tris.length - target) / 6, done = 0
      for (const a of order) {
        if (left <= 0 || cost[a] > limit) break
        const b = goal[a]
        if (touched[a] || touched[b]) continue
        // Two sheets must not be sewn together: only the two triangles at the edge may be shared.
        stamp++
        for (let i = first[a]; i < first[a + 1]; i++) for (let k = 0; k < 3; k++) mark[tris[round[i] + k]] = stamp
        let shared = 0, folds = false
        const seen = ++stamp
        for (let i = first[b]; i < first[b + 1]; i++) for (let k = 0; k < 3; k++) {
          const v = tris[round[i] + k]
          if (v !== a && v !== b && mark[v] === seen - 1) { shared++; mark[v] = seen }
        }
        if (shared !== 2) continue
        for (let i = first[a]; i < first[a + 1] && !folds; i++) {
          const t = round[i], p = tris[t], q = tris[t + 1], r = tris[t + 2]
          if (p === b || q === b || r === b) continue
          const before = cross(p, q, r, n), after = cross(p === a ? b : p, q === a ? b : q, r === a ? b : r, m)
          folds = n[0] * m[0] + n[1] * m[1] + n[2] * m[2] < 0.3 * before * after || after === 0
        }
        if (folds) continue
        for (let i = first[a]; i < first[a + 1]; i++) for (let k = 0; k < 3; k++) touched[tris[round[i] + k]] = 1
        for (let i = first[a]; i < first[a + 1]; i++) for (let k = 0; k < 3; k++) if (tris[round[i] + k] === a) tris[round[i] + k] = b
        for (let i = 0; i < 10; i++) planes[b * 10 + i] += planes[a * 10 + i]
        left--; done++
      }
      if (!done) break
      let kept = 0
      for (let t = 0; t < tris.length; t += 3) {
        const p = tris[t], q = tris[t + 1], r = tris[t + 2]
        if (p === q || q === r || r === p) continue
        tris[kept++] = p; tris[kept++] = q; tris[kept++] = r
      }
      tris = tris.slice(0, kept)
    }
    out.push(Array.from(tris))
  }
  return out
}
