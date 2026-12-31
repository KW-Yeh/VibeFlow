import * as THREE from 'three'

import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'
import type { World } from '../contract'
import { LEAF, SOLID, STUFF, type Triangles } from './trace'

const at = new THREE.Vector3(), place = new THREE.Matrix4()
const linear = (v: number) => Math.pow(v, 2.2)

/** Thin things let light through: a paper screen glows into the room behind it. */
const passes = (sub: number, card: boolean) => (sub < 0.5 ? 0 : card ? 0.4 * sub : Math.sqrt(0.3 * sub))

/** Everything that stands in a world, as triangles in place. Characters, grass, glass and writing are left out. */
export function collectTriangles(theme: HabitatTheme, world: World): Triangles {
  const corners: number[] = [], stuff: number[] = []
  world.group.updateMatrixWorld(true)
  const under = new THREE.Color(theme.materials[theme.ground.material].color).lerp(new THREE.Color(theme.materials[theme.ground.material].color2 ?? theme.materials[theme.ground.material].color), 0.4)
  world.group.traverse((object) => {
    const mesh = object as THREE.InstancedMesh
    if (!mesh.isMesh) return
    const { geometry } = mesh, kind = mesh.userData.kind as string | undefined
    if (mesh.name !== 'ground' && kind !== 'solid' && kind !== 'foliage') return
    const index = geometry.index!, position = geometry.getAttribute('position')
    const a = geometry.getAttribute('hA'), b = geometry.getAttribute('hB'), fx = geometry.getAttribute('hFx')
    const { start, count } = geometry.drawRange
    const end = Math.min(index.count, start + count)
    for (let n = 0; n < (mesh.isInstancedMesh ? mesh.count : 1); n++) {
      if (mesh.isInstancedMesh) mesh.getMatrixAt(n, place); else place.identity()
      place.premultiply(mesh.matrixWorld)
      for (let i = start; i < end; i += 3) {
        for (let k = 0; k < 3; k++) corners.push(...at.fromBufferAttribute(position, index.getX(i + k)).applyMatrix4(place).toArray())
        const v = index.getX(i)
        if (!a) { stuff.push(under.r, under.g, under.b, 0, 0, SOLID); continue }
        // The two colours are mixed by the surface's picture: a little less than half of the second on the whole.
        const mix = (k: number) => Math.min(0.9, linear(a.getComponent(v, k)) * 0.6 + linear(b.getComponent(v, k)) * 0.4)
        const card = kind === 'foliage'
        stuff.push(mix(0), mix(1), mix(2), fx.getY(v), passes(fx.getX(v), card), card ? LEAF : SOLID)
      }
    }
  })
  return { count: stuff.length / STUFF, corners: new Float32Array(corners), stuff: new Float32Array(stuff) }
}
