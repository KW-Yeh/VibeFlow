import * as THREE from 'three'

/** One index holds a shape several times over, each time in fewer triangles; a mesh draws the stretch that suits its size on screen. */
export interface Level { start: number; count: number }

const eye = new THREE.Vector3(), place = new THREE.Vector3()

/** Height on screen, 2 being all of it, of something `tall` metres whose nearest point is `reach` before `centre`. */
export function apparent(camera: THREE.Camera, centre: THREE.Vector3, reach: number, tall: number): number {
  const away = eye.setFromMatrixPosition(camera.matrixWorld).distanceTo(centre) - reach
  return (tall / Math.max(0.2, away)) * camera.projectionMatrix.elements[5]
}

export const centreOf = (object: THREE.Object3D): THREE.Vector3 => place.setFromMatrixPosition(object.matrixWorld)

/** Shadows take the level the surface itself is drawn in, or it would shade itself in patches. */
export function drawLevels(mesh: THREE.Mesh, levels: readonly Level[], pick: (camera: THREE.Camera) => number): void {
  const { geometry } = mesh
  const whole = () => geometry.setDrawRange(levels[0].start, levels[0].count)
  whole()
  if (levels.length < 2) return
  const choose = (camera: THREE.Camera) => { const { start, count } = levels[pick(camera)]; geometry.setDrawRange(start, count) }
  mesh.userData.level = pick
  mesh.onBeforeRender = (_renderer, _scene, camera) => choose(camera)
  mesh.onBeforeShadow = (_renderer, _object, camera) => choose(camera)
  // The geometry is shared, also with those who know nothing of levels.
  mesh.onAfterRender = mesh.onAfterShadow = whole
}
