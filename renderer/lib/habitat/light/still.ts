import * as THREE from 'three'

/** Chosen by drawLevels (world/levels.ts): how plainly a mesh is drawn for a camera. */
type Picks = { still?: boolean; level?: (camera: THREE.Camera) => number }

const last = new THREE.Matrix4()

/**
 * The sun's shadow map in two layers: what never moves is drawn once and kept,
 * and every frame starts from a copy of it, onto which only what moves is drawn.
 */
export class StillShadow {
  private kept: THREE.WebGLRenderTarget | null = null
  private readonly seen = new THREE.Matrix4()
  private levels = -1
  private stale = true
  private readonly nowhere = new THREE.WebGLRenderTarget(1, 1)
  /** Stands where the view's camera does and sees nothing: with it, only shadow maps are drawn. */
  private readonly blind = new THREE.PerspectiveCamera()
  private readonly renderer: THREE.WebGLRenderer
  private readonly light: THREE.DirectionalLight

  constructor(renderer: THREE.WebGLRenderer, light: THREE.DirectionalLight) {
    this.renderer = renderer
    this.light = light
    this.blind.matrixWorldAutoUpdate = false
  }

  /** Something that does not move is new, gone or elsewhere. */
  forget(): void { this.stale = true }

  draw(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    const { renderer, light, blind } = this
    const still: THREE.Object3D[] = [], moving: THREE.Object3D[] = []
    let levels = 0
    scene.traverseVisible((object) => {
      if (!object.castShadow || !(object as THREE.Mesh).isMesh) return
      const { still: stays, level } = object.userData as Picks
      if (!stays) { moving.push(object); return }
      still.push(object)
      levels = (Math.imul(levels, 31) + (level?.(camera) ?? 0) + 1) | 0
    })

    blind.matrixWorld.copy(camera.matrixWorld)
    blind.matrixWorldInverse.copy(camera.matrixWorldInverse)
    blind.projectionMatrix.makePerspective(-1e-6, 1e-6, 1e-6, -1e-6, 1e-5, 2e-5)
    blind.projectionMatrix.elements[5] = camera.projectionMatrix.elements[5]
    blind.projectionMatrixInverse.copy(blind.projectionMatrix).invert()

    const { shadow } = light
    last.copy(light.matrixWorld)
    // The last row is free in a matrix that only places: the rest of what decides the picture goes there.
    last.elements[3] = shadow.camera.right
    last.elements[7] = shadow.camera.far
    last.elements[11] = light.target.matrixWorld.elements[12]
    last.elements[15] = light.target.matrixWorld.elements[14]
    if (this.stale || !shadow.map || levels !== this.levels || !last.equals(this.seen)) {
      this.pass(scene, moving)
      this.keep(shadow.map as THREE.WebGLRenderTarget)
      this.seen.copy(last)
      this.levels = levels
      this.stale = false
    }

    const map = shadow.map as THREE.WebGLRenderTarget, kept = this.kept!, clear = renderer.clear
    renderer.clear = (...what) => {
      if (renderer.getRenderTarget() !== map) return clear.apply(renderer, what)
      renderer.copyTextureToTexture(kept.depthTexture!, map.depthTexture!)
      renderer.setRenderTarget(map)
    }
    try {
      this.pass(scene, still)
    } finally {
      renderer.clear = clear
    }
  }

  /** Draws the shadow map without the things in `without`. */
  private pass(scene: THREE.Scene, without: readonly THREE.Object3D[]): void {
    const { renderer } = this
    for (const object of without) object.castShadow = false
    try {
      renderer.shadowMap.needsUpdate = true
      renderer.setRenderTarget(this.nowhere)
      renderer.render(scene, this.blind)
    } finally {
      for (const object of without) object.castShadow = true
    }
  }

  private keep(map: THREE.WebGLRenderTarget): void {
    const { renderer } = this
    if (!this.kept || this.kept.width !== map.width || this.kept.height !== map.height) {
      this.kept?.dispose()
      const depthTexture = new THREE.DepthTexture(map.width, map.height, THREE.UnsignedIntType)
      this.kept = new THREE.WebGLRenderTarget(map.width, map.height, { depthTexture })
      renderer.initRenderTarget(this.kept)
    }
    renderer.copyTextureToTexture(map.depthTexture!, this.kept.depthTexture!)
  }

  dispose(): void {
    this.kept?.dispose()
    this.kept = null
    this.nowhere.dispose()
  }
}
