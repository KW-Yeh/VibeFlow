import * as THREE from 'three'

import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'
import type { World } from '../contract'
import { LEAF, SOLID, STUFF, type Triangles } from './trace'

const at = new THREE.Vector3(), place = new THREE.Matrix4()
const linear = (v: number) => Math.pow(v, 2.2)

/** Thin things let light through: a paper screen glows into the room behind it. */
const passes = (sub: number, card: boolean) => (sub < 0.5 ? 0 : card ? 0.4 * sub : Math.sqrt(0.3 * sub))

/** A picture's colour on the whole; white when it cannot be read. */
function average({ image }: THREE.Texture): THREE.Color {
  const pen = new OffscreenCanvas(8, 8).getContext('2d')
  if (!pen || !image) return new THREE.Color(1, 1, 1)
  pen.drawImage(image as ImageBitmap, 0, 0, 8, 8)
  const { data } = pen.getImageData(0, 0, 8, 8), sum = [0, 0, 0], each = new THREE.Color()
  let seen = 0
  for (let i = 0; i < data.length; i += 4) {
    const alpha = data[i + 3] / 255
    each.setRGB(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255, THREE.SRGBColorSpace)
    sum[0] += each.r * alpha; sum[1] += each.g * alpha; sum[2] += each.b * alpha; seen += alpha
  }
  return seen ? new THREE.Color(sum[0] / seen, sum[1] / seen, sum[2] / seen) : new THREE.Color(1, 1, 1)
}

/** What light meets in a model of the library: one colour for all of a material. Null for clear ones, which let it pass. */
function modelStuff({ color, map, emissive, emissiveIntensity, emissiveMap, transparent, alphaTest }: THREE.MeshStandardMaterial): number[] | null {
  if (transparent) return null
  const c = color.clone(), own = emissive.clone().multiplyScalar(emissiveIntensity)
  if (map) c.multiply(average(map))
  if (emissiveMap) own.multiply(average(emissiveMap))
  const most = Math.max(c.r, c.g, c.b), glow = Math.max(own.r, own.g, own.b)
  // Light given off is kept as a share of the colour: what shines more than it reflects has the colour of its light.
  if (glow > most) c.copy(own).multiplyScalar(0.9 / glow)
  return [Math.min(0.9, c.r), Math.min(0.9, c.g), Math.min(0.9, c.b), glow / Math.max(0.01, Math.max(c.r, c.g, c.b)), 0, alphaTest > 0 ? LEAF : SOLID]
}

/** Everything that stands in a world, as triangles in place. Characters, grass, glass and writing are left out. Null when it is more than `most` triangles. */
export function collectTriangles(theme: HabitatTheme, world: World, most = Infinity): Triangles | null {
  const found: { mesh: THREE.InstancedMesh; copies: number; own: number[] | null }[] = []
  let count = 0
  world.group.updateMatrixWorld(true)
  const ground = theme.materials[theme.ground.material]
  const under = new THREE.Color(ground.color).lerp(new THREE.Color(ground.color2 ?? ground.color), 0.4)
  world.group.traverse((object) => {
    const mesh = object as THREE.InstancedMesh
    if (!mesh.isMesh) return
    const kind = mesh.userData.kind as string | undefined
    if (mesh.name !== 'ground' && kind !== 'solid' && kind !== 'foliage' && kind !== 'model') return
    const own = kind === 'model' ? modelStuff(mesh.material as THREE.MeshStandardMaterial) : null
    if (kind === 'model' && !own) return
    const copies = mesh.isInstancedMesh ? mesh.count : 1
    found.push({ mesh, copies, own })
    count += copies * (trianglesOf(mesh).end - trianglesOf(mesh).start) / 3
  })
  if (count > most) return null
  const corners = new Float32Array(count * 9), stuff = new Float32Array(count * STUFF)
  let t = 0
  for (const { mesh, copies, own } of found) {
    const { geometry } = mesh, card = mesh.userData.kind === 'foliage'
    const index = geometry.index!, position = geometry.getAttribute('position')
    const a = geometry.getAttribute('hA'), b = geometry.getAttribute('hB'), fx = geometry.getAttribute('hFx')
    const { start, end } = trianglesOf(mesh)
    for (let n = 0; n < copies; n++) {
      if (mesh.isInstancedMesh) mesh.getMatrixAt(n, place); else place.identity()
      place.premultiply(mesh.matrixWorld)
      for (let i = start; i < end; i += 3, t++) {
        for (let k = 0; k < 3; k++) at.fromBufferAttribute(position, index.getX(i + k)).applyMatrix4(place).toArray(corners, t * 9 + k * 3)
        const v = index.getX(i)
        if (own) { stuff.set(own, t * STUFF); continue }
        if (!a) { stuff.set([under.r, under.g, under.b, 0, 0, SOLID], t * STUFF); continue }
        // The two colours are mixed by the surface's picture: a little less than half of the second on the whole.
        const mix = (k: number) => Math.min(0.9, linear(a.getComponent(v, k)) * 0.6 + linear(b.getComponent(v, k)) * 0.4)
        stuff.set([mix(0), mix(1), mix(2), fx.getY(v), passes(fx.getX(v), card), card ? LEAF : SOLID], t * STUFF)
      }
    }
  }
  return { count, corners, stuff }
}

/** The stretch of its index a mesh is drawn from at its finest. */
function trianglesOf({ geometry }: THREE.Mesh): { start: number; end: number } {
  const { start, count } = geometry.drawRange
  return { start, end: Math.min(geometry.index!.count, start + count) }
}
