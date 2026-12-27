import * as THREE from 'three'

import type { HabitatTheme, ThemeMirror } from '../../../../packages/core/src/habitat-theme'
import type { Stuff } from './buffer'
import type { MaterialKit } from './materials'
import { clamp, fbm3, mix, noise3, smooth } from './noise'

/*
 * The ground is a grid whose height is `base + noise * relief`, so the noise
 * slider moves it, and everything standing on it, without building it again.
 */

/** Distance to the edge of a mirror, below 0 inside. */
export function mirrorDistance(mirror: ThemeMirror, x: number, z: number): number {
  const dx = x - mirror.at[0], dz = z - mirror.at[2]
  const hx = mirror.size[0] / 2, hz = mirror.size[1] / 2
  if (mirror.shape === 'ellipse') {
    const k = Math.hypot(dx / hx, dz / hz), g = Math.hypot(dx / (hx * hx), dz / (hz * hz))
    return g < 1e-6 ? -Math.min(hx, hz) : (k * (k - 1)) / g
  }
  const qx = Math.abs(dx) - hx, qz = Math.abs(dz) - hz
  return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0)
}

function segmentDistance(px: number, pz: number, a: readonly [number, number], b: readonly [number, number]): number {
  const dx = b[0] - a[0], dz = b[1] - a[1]
  const t = clamp(((px - a[0]) * dx + (pz - a[1]) * dz) / Math.max(1e-9, dx * dx + dz * dz), 0, 1)
  return Math.hypot(px - a[0] - dx * t, pz - a[1] - dz * t)
}

/** Paths curve through their points instead of turning at them. */
function curve(points: readonly [number, number][]): [number, number][] {
  if (points.length < 3) return [...points]
  const out: [number, number][] = []
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)]
    for (let s = 0; s < 6; s++) {
      const t = s / 6, t2 = t * t, t3 = t2 * t
      const f = (k: 0 | 1) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t3)
      out.push([f(0), f(1)])
    }
  }
  out.push(points[points.length - 1])
  return out
}

export interface Terrain {
  group: THREE.Group
  heightAt(x: number, z: number): number
  /** The two terms of the height at a place. */
  terms(x: number, z: number): [base: number, relief: number]
  /** Metres to the nearest path's edge, below 0 on it. */
  pathDistance(x: number, z: number): number
  setNoise(noise: number): void
  dispose(): void
}

/** Up to this many different path materials; the mask holds one channel for each. */
const PATH_KINDS = 4
const PATH_REACH = 1
const MASK_SIZE = 512

export function buildTerrain(theme: HabitatTheme, kit: MaterialKit, stuffOf: (name: string) => Stuff): Terrain {
  const { ground } = theme
  const [width, depth] = ground.size
  const relief = ground.relief && ground.relief.height > 0 ? ground.relief : null
  const group = new THREE.Group()
  const owned: { dispose(): void }[] = []

  const paths = (ground.paths ?? []).map((p) => {
    const line = curve(p.points)
    const xs = line.map((q) => q[0]), zs = line.map((q) => q[1])
    return { line, half: p.width / 2, material: p.material, box: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] }
  })
  const toPath = (path: (typeof paths)[number], x: number, z: number, reach: number) => {
    const r = path.half + reach
    if (x < path.box[0] - r || z < path.box[1] - r || x > path.box[2] + r || z > path.box[3] + r) return 1e3
    let d = 1e3
    for (let i = 1; i < path.line.length; i++) d = Math.min(d, segmentDistance(x, z, path.line[i - 1], path.line[i]))
    return d - path.half
  }
  const pathDistance = (x: number, z: number) => paths.reduce((d, path) => Math.min(d, toPath(path, x, z, 3)), 1e3)

  const pools = theme.mirrors.filter((m) => m.kind === 'water' && Math.abs(m.at[1]) < 0.35)
  /** Ragged so that the shore is not the outline of the mirror; always inside it. */
  const shore = (pool: ThemeMirror, x: number, z: number) => {
    const least = Math.min(...pool.size) / 2
    return mirrorDistance(pool, x, z) + Math.min(0.5, least * 0.16) * (0.75 + 0.75 * fbm3(x * 0.55, 7.3, z * 0.55, 3) + 0.25 * noise3(x * 2.7, 3.1, z * 2.7))
  }

  // Past the edge of an outdoor ground the hills go on, coarser and higher, to where the air hides them.
  const margin = relief ? Math.max(70, Math.max(width, depth) * 1.2) : 0
  const terms = (x: number, z: number): [number, number, number] => {
    let hill = 0
    if (relief) {
      const r = Math.hypot(x, z)
      const rise = smooth(relief.flat, relief.flat + relief.scale * 0.9, r)
      const out = Math.max(0, Math.abs(x) - width / 2, Math.abs(z) - depth / 2) / margin
      // The grid out there is too coarse for more than the broad shapes.
      const far = smooth(0, 0.25, out)
      const u = x / relief.scale + 11.3, v = z / relief.scale - 4.1
      const roll = (far < 1 ? fbm3(u, 2.7, v, 4) * (1 - far) : 0) * 1.35 + (far > 0 ? noise3(u * 0.45, 5.1, v * 0.45) * 0.62 * far : 0) + 0.42
      hill = rise * roll * relief.height * (1 + out * 1.8) + rise * out * relief.height * 1.4
      // Even flat land is not a table.
      hill += (noise3(x * 0.42, 9.2, z * 0.42) * 0.045 + noise3(x * 1.1, 4.4, z * 1.1) * 0.018) * Math.min(1, relief.height)
    }
    let base = 0, wet = 0
    for (const pool of pools) {
      const d = shore(pool, x, z)
      if (d > 3) continue
      const deep = Math.min(0.9, Math.min(...pool.size) * 0.16)
      // One straight slope through the water line, or the coarse grid would draw it as steps.
      const bed = pool.at[1] - Math.min(0.18, -d * 0.3) - deep * smooth(0.3, Math.min(...pool.size) * 0.35, -d)
      const bank = pool.at[1] + Math.min(0.09, d * 0.3)
      const land = smooth(0.1, 2.2, d)
      hill *= land
      base = mix(d < 0 ? bed : bank, base, land)
      wet = Math.max(wet, 1 - smooth(-0.02, 0.55, d))
    }
    return [base, hill, wet]
  }

  // Lines of the grid: even over the ground, wider and wider beyond it.
  const uneven = relief || pools.length > 0
  const across = uneven ? Math.round(clamp(width / 0.35, 24, 128)) : 1, along = uneven ? Math.round(clamp(depth / 0.35, 24, 128)) : 1
  const beyond = margin ? 14 : 0
  const lines = (size: number, inner: number) => Float64Array.from({ length: inner + beyond * 2 + 1 }, (_, i) => {
    const k = i - beyond
    if (k < 0) return -size / 2 - margin * (k / beyond) ** 2
    if (k > inner) return size / 2 + margin * ((k - inner) / beyond) ** 2
    return -size / 2 + (size * k) / inner
  })
  const xs = lines(width, across), zs = lines(depth, along)
  const nx = xs.length, nz = zs.length
  const find = (at: Float64Array, size: number, inner: number, v: number) => {
    const k = ((v + size / 2) / size) * inner
    let i = k >= 0 && k <= inner ? Math.floor(k) + beyond : k < 0 ? beyond - Math.ceil(Math.sqrt((-size / 2 - v) / (margin || 1)) * beyond) : beyond + inner + Math.floor(Math.sqrt((v - size / 2) / (margin || 1)) * beyond)
    i = clamp(i || 0, 0, at.length - 2)
    return i
  }

  const base = new Float32Array(nx * nz), high = new Float32Array(nx * nz), wet = new Float32Array(nx * nz)
  const position = new Float32Array(nx * nz * 3)
  for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {
    const t = terms(xs[i], zs[j])
    base[k] = t[0]; high[k] = t[1]; wet[k] = t[2]
    position[k * 3] = xs[i]; position[k * 3 + 2] = zs[j]
  }
  const index = new Uint32Array((nx - 1) * (nz - 1) * 6)
  for (let j = 0, k = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i
    index.set([a, a + nx, a + 1, a + 1, a + nx, a + nx + 1], k)
    k += 6
  }
  const geometry = new THREE.BufferGeometry()
  const places = new THREE.BufferAttribute(position, 3), normals = new THREE.BufferAttribute(new Float32Array(nx * nz * 3), 3)
  geometry.setAttribute('position', places)
  geometry.setAttribute('normal', normals)
  geometry.setAttribute('hWet', new THREE.BufferAttribute(wet, 1))
  geometry.setIndex(new THREE.BufferAttribute(index, 1))

  /** Exactly the triangle that is drawn there. */
  const interpolate = (of: Float32Array, x: number, z: number) => {
    const i = find(xs, width, across, x), j = find(zs, depth, along, z)
    const u = clamp((x - xs[i]) / (xs[i + 1] - xs[i]), 0, 1), v = clamp((z - zs[j]) / (zs[j + 1] - zs[j]), 0, 1)
    const a = j * nx + i, p = of[a], q = of[a + 1], r = of[a + nx], s = of[a + nx + 1]
    return u + v <= 1 ? p + (q - p) * u + (r - p) * v : s + (r - s) * (1 - u) + (q - s) * (1 - v)
  }

  // ---- paths ----
  const kinds = [...new Set(paths.map((p) => p.material))]
  const kindOf = (name: string) => Math.min(PATH_KINDS - 1, kinds.indexOf(name))
  const shown = kinds.slice(0, PATH_KINDS)
  const mask = new Uint8Array(paths.length ? MASK_SIZE * MASK_SIZE * 4 : 4)
  const area = [width + margin * 0.2, depth + margin * 0.2]
  if (paths.length) {
    const distance = new Float32Array(MASK_SIZE * MASK_SIZE * PATH_KINDS).fill(PATH_REACH)
    for (const path of paths) {
      const c = kindOf(path.material), r = path.half + PATH_REACH
      for (let s = 1; s < path.line.length; s++) {
        const a = path.line[s - 1], b = path.line[s]
        const cell = (v: number, size: number) => clamp(Math.floor((v / size + 0.5) * MASK_SIZE), 0, MASK_SIZE - 1)
        const x0 = cell(Math.min(a[0], b[0]) - r, area[0]), x1 = cell(Math.max(a[0], b[0]) + r, area[0])
        const z0 = cell(Math.min(a[1], b[1]) - r, area[1]), z1 = cell(Math.max(a[1], b[1]) + r, area[1])
        for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
          const d = segmentDistance(((i + 0.5) / MASK_SIZE - 0.5) * area[0], ((j + 0.5) / MASK_SIZE - 0.5) * area[1], a, b) - path.half
          const k = (j * MASK_SIZE + i) * PATH_KINDS + c
          if (d < distance[k]) distance[k] = d
        }
      }
    }
    for (let k = 0; k < mask.length; k++) mask[k] = clamp(0.5 - distance[k] / (2 * PATH_REACH), 0, 1) * 255
  }
  const maskTexture = new THREE.DataTexture(mask, paths.length ? MASK_SIZE : 1, paths.length ? MASK_SIZE : 1)
  maskTexture.magFilter = maskTexture.minFilter = THREE.LinearFilter
  maskTexture.needsUpdate = true
  owned.push(geometry, maskTexture)

  const wide = Math.max(width, depth) > 25 ? 1 : 0
  const treatment = (s: Stuff) => (s.surface === 'wood' ? 2 : ['grass', 'soil', 'stone', 'plaster', 'carpet'].includes(s.surface) ? wide : 0)
  // Under standing blades the soil line is in their shade.
  const shade = ground.cover && ground.cover.density > 0.2 ? 0.8 : 1
  const linear = ([r, g, b, w]: number[], k: number) => new THREE.Vector4((r / 255) ** 2.2 * k, (g / 255) ** 2.2 * k, (b / 255) ** 2.2 * k, w / 255)
  const layers = [ground.material, ...shown].map(stuffOf)
  while (layers.length < PATH_KINDS + 1) layers.push(layers[0])
  const material = kit.ground({
    uGroundA: { value: layers.map((s, i) => linear(s.a, i ? 1 : shade)) },
    uGroundB: { value: layers.map((s, i) => linear(s.b, i ? 1 : shade)) },
    uGroundC: { value: layers.map((s) => new THREE.Vector4(s.layer, 1 / s.grain, treatment(s), s.subsurface)) },
    uPaths: { value: maskTexture },
    uPathArea: { value: new THREE.Vector2(area[0], area[1]) },
    uGroundBump: { value: shade < 1 ? 0.75 : 1.25 },
    uPathCount: { value: shown.length },
  })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'ground'
  mesh.receiveShadow = true
  // Hills beyond the edge would stretch the shadow map over what nobody walks on.
  mesh.castShadow = false
  group.add(mesh)

  const heights = new Float32Array(nx * nz)
  const setNoise = (noise: number) => {
    const up = normals.array as Float32Array
    for (let k = 0; k < heights.length; k++) position[k * 3 + 1] = heights[k] = base[k] + high[k] * noise
    for (let j = 0, k = 0; j < nz; j++) for (let i = 0; i < nx; i++, k++) {
      const w = i ? 1 : 0, e = i < nx - 1 ? 1 : 0, n = j ? 1 : 0, s = j < nz - 1 ? 1 : 0
      const dx = (heights[k + e] - heights[k - w]) / (xs[i + e] - xs[i - w]), dz = (heights[k + s * nx] - heights[k - n * nx]) / (zs[j + s] - zs[j - n])
      const l = 1 / Math.sqrt(dx * dx + 1 + dz * dz)
      up[k * 3] = -dx * l; up[k * 3 + 1] = l; up[k * 3 + 2] = -dz * l
    }
    places.needsUpdate = normals.needsUpdate = true
    geometry.computeBoundingSphere()
  }

  return {
    group,
    heightAt: (x, z) => interpolate(heights, x, z),
    terms: (x, z) => [interpolate(base, x, z), interpolate(high, x, z)],
    pathDistance,
    setNoise,
    dispose() { for (const thing of owned) thing.dispose() },
  }
}
