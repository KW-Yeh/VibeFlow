import * as THREE from 'three'

import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'
import type { Stuff } from './buffer'
import { GRASS_NEAR, type MaterialKit } from './materials'
import { clamp, noise3, seeded, smooth } from './noise'
import { mirrorDistance, type Terrain } from './terrain'

const BLADES = 5
const MAX_TUFTS = 56_000
/** Metres beyond which a blade is a single triangle. */
const PLAIN = 11
/** Tufts to a square metre at density 1. */
const THICK = 32

/** A handful of blades, 1 high, about 0.25 across. */
function tuft(): { position: Float32Array; normal: Float32Array; index: number[]; plain: number[] } {
  const random = seeded(5)
  const position: number[] = [], normal: number[] = [], index: number[] = [], plain: number[] = []
  for (let b = 0; b < BLADES; b++) {
    const a = (b / BLADES) * Math.PI * 2 + random(), r = 0.02 + random() * 0.1, turn = random() * Math.PI * 2
    const x = Math.cos(a) * r, z = Math.sin(a) * r
    const wx = Math.cos(turn), wz = Math.sin(turn), wide = 0.0075 + random() * 0.005
    const lean = 0.05 + random() * 0.13, tall = 0.6 + random() * 0.45
    const lx = Math.cos(a) * lean, lz = Math.sin(a) * lean
    const start = position.length / 3
    for (const [t, w, bend] of [[0, 1, 0], [0.55, 0.8, 0.32], [1, 0, 1]]) {
      for (const side of w ? [-1, 1] : [0]) {
        position.push(x + lx * bend + wx * wide * w * side, tall * t * (1 - 0.12 * bend), z + lz * bend + wz * wide * w * side)
        normal.push(Math.cos(a) * 0.5 + wx * side * 0.4, 0.8, Math.sin(a) * 0.5 + wz * side * 0.4)
      }
    }
    index.push(start, start + 1, start + 2, start + 1, start + 3, start + 2, start + 2, start + 3, start + 4)
    // Wider at the foot, for the same green.
    for (const side of [-1, 1]) {
      position.push(x + wx * wide * 1.35 * side, 0, z + wz * wide * 1.35 * side)
      normal.push(...normal.slice((start + (side + 1) / 2) * 3, (start + (side + 1) / 2) * 3 + 3))
    }
    plain.push(start + 5, start + 6, start + 4)
  }
  return { position: Float32Array.from(position), normal: Float32Array.from(normal), index, plain }
}

export function buildGrass(theme: HabitatTheme, kit: MaterialKit, stuff: Stuff, terrain: Terrain, solids: readonly { x: number; z: number; radius: number }[]): { group: THREE.Group; dispose(): void } {
  const cover = theme.ground.cover!
  const [width, depth] = theme.ground.size
  const group = new THREE.Group()
  const random = seeded(9)
  const chunkSize = Math.max(5, Math.max(width, depth) / 9)
  const cols = Math.ceil(width / chunkSize), rows = Math.ceil(depth / chunkSize)
  const chunks = Array.from({ length: cols * rows }, () => ({ spots: [] as number[], blades: [] as number[] }))

  // Thick around the middle, where people look, and thinner towards the edges.
  const thickness = (x: number, z: number) => 1 - 0.82 * smooth(7, 42, Math.hypot(x, z))
  let mean = 0
  for (let i = 0; i < 256; i++) mean += thickness((((i % 16) + 0.5) / 16 - 0.5) * width, ((Math.floor(i / 16) + 0.5) / 16 - 0.5) * depth) / 256
  const wanted = cover.density * THICK * width * depth
  const tries = Math.round(Math.min(wanted, MAX_TUFTS / mean))

  const waters = theme.mirrors.filter((m) => Math.abs(m.at[1]) < 0.35)
  const worn = [...theme.stations.map((s) => [s.at[0], s.at[2], 1.1]), ...(theme.rests ?? []).map((r) => [r.at[0], r.at[2], 0.7])]
  for (let i = 0; i < tries; i++) {
    const x = (random() - 0.5) * width, z = (random() - 0.5) * depth, chance = random()
    if (chance > thickness(x, z)) continue
    let keep = 1
    const path = terrain.pathDistance(x, z)
    if (path < 0.9) keep *= smooth(-0.12, 0.55, path + noise3(x * 1.7, 5, z * 1.7) * 0.25)
    for (const [wx, wz, r] of worn) keep *= 0.18 + 0.82 * smooth(r * 0.3, r * 1.5, Math.hypot(x - wx, z - wz))
    for (const m of waters) keep *= smooth(-0.35, 0.25, mirrorDistance(m, x, z) + noise3(x * 1.3, 1, z * 1.3) * 0.25)
    if (keep < 0.03 || random() > keep) continue
    if (solids.some((s) => (x - s.x) ** 2 + (z - s.z) ** 2 < s.radius ** 2 * 0.5)) continue
    const [base, relief] = terrain.terms(x, z)
    if (waters.some((m) => m.kind === 'water' && base < m.at[1] + 0.02 && mirrorDistance(m, x, z) < 0)) continue
    const patch = noise3(x * 0.33, 8, z * 0.33) * 0.35 + noise3(x * 1.1, 2, z * 1.1) * 0.2
    const chunk = chunks[clamp(Math.floor((x + width / 2) / chunkSize), 0, cols - 1) + cols * clamp(Math.floor((z + depth / 2) / chunkSize), 0, rows - 1)]
    chunk.spots.push(x, z, base, relief)
    chunk.blades.push(random() * Math.PI * 2, clamp((0.72 + random() * 0.4 + patch) * (0.45 + 0.55 * keep), 0.25, 1.5), 0, random())
  }

  const linear = ([r, g, b, w]: number[]) => new THREE.Vector4((r / 255) ** 2.2, (g / 255) ** 2.2, (b / 255) ** 2.2, w / 255)
  const material = kit.grass({ uTall: { value: cover.height }, uGrassA: { value: linear(stuff.a) }, uGrassB: { value: linear(stuff.b) }, uGrassSub: { value: Math.max(0.3, stuff.subsurface) } })
  const shape = tuft()
  const position = new THREE.BufferAttribute(shape.position, 3), normal = new THREE.BufferAttribute(shape.normal, 3), index = new THREE.BufferAttribute(new Uint16Array([...shape.index, ...shape.plain]), 1)
  const geometries: THREE.InstancedBufferGeometry[] = []
  const eye = new THREE.Vector3()
  chunks.forEach(({ spots, blades }, c) => {
    const count = spots.length / 4
    if (!count) return
    // Rank decides who is left out first with distance.
    for (let i = 0; i < count; i++) blades[i * 4 + 2] = i / count
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.setAttribute('position', position)
    geometry.setAttribute('normal', normal)
    geometry.setIndex(index)
    geometry.setAttribute('hSpot', new THREE.InstancedBufferAttribute(new Float32Array(spots), 4))
    geometry.setAttribute('hBlade', new THREE.InstancedBufferAttribute(new Float32Array(blades), 4))
    geometry.instanceCount = count
    let low = Infinity, high = -Infinity
    for (let i = 0; i < count; i++) { low = Math.min(low, spots[i * 4 + 2]); high = Math.max(high, spots[i * 4 + 2] + Math.max(0, spots[i * 4 + 3])) }
    const middle = new THREE.Vector3(((c % cols) + 0.5) * chunkSize - width / 2, (low + high) / 2, (Math.floor(c / cols) + 0.5) * chunkSize - depth / 2)
    const radius = Math.hypot(chunkSize * 0.72, (high - low) / 2 + cover.height)
    geometry.boundingSphere = new THREE.Sphere(middle, radius)
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = 'grass'
    mesh.receiveShadow = true
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      const nearest = Math.max(1, eye.setFromMatrixPosition(camera.matrixWorld).distanceTo(middle) - radius)
      if (nearest > PLAIN) geometry.setDrawRange(shape.index.length, shape.plain.length); else geometry.setDrawRange(0, shape.index.length)
      geometry.instanceCount = Math.ceil(count * clamp(Math.min(1, GRASS_NEAR / nearest) ** 1.7 * 1.18, 0, 1))
    }
    group.add(mesh)
    geometries.push(geometry)
  })
  return { group, dispose() { for (const geometry of geometries) geometry.dispose() } }
}
