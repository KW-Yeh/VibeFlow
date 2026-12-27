import * as THREE from 'three'

import { VIEW_GLSL, type ViewUniforms } from './screen'

const VERTEX = /* glsl */`
uniform mat4 uBefore;
uniform mat4 uViewBefore;
uniform float uShutter;
varying vec4 vNow;
varying vec4 vThen;
varying float vZ;
void main() {
  vec4 now = modelMatrix * vec4(position, 1.0);
  vec4 then = uBefore * vec4(position, 1.0);
  vec3 went = now.xyz - then.xyz;
  vNow = projectionMatrix * viewMatrix * now;
  vThen = uViewBefore * then;
  // The far side of the shape stays where it was, so the mark covers all the ground the shape passed over.
  vec3 n = mat3(modelMatrix) * normal;
  vec4 at = dot(n, went) >= 0.0 ? now : vec4(now.xyz - went * uShutter, 1.0);
  vec4 view = viewMatrix * at;
  vZ = -view.z;
  gl_Position = projectionMatrix * view;
}`

const FRAGMENT = /* glsl */`
precision highp float;
varying vec4 vNow;
varying vec4 vThen;
varying float vZ;
uniform vec2 uScreen;
${VIEW_GLSL}
void main() {
  if (vZ > depthAt(gl_FragCoord.xy * uScreen) * 1.01 + 0.03) discard;
  gl_FragColor = vec4((vNow.xy / vNow.w - vThen.xy / vThen.w) * 0.5, 0.0, 1.0);
}`

const centre = new THREE.Vector3()
const before = new THREE.Vector3()
const eye = new THREE.Vector3()

/**
 * How far everything that moved went on screen. Characters are rigid pieces, so
 * comparing world matrices finds them; the world's wind moves vertices and is left out.
 */
export class Motion {
  private readonly last = new WeakMap<THREE.Object3D, { matrix: THREE.Matrix4; frame: number }>()
  private readonly scene = new THREE.Scene()
  private readonly pool: THREE.Mesh[] = []
  private readonly was: THREE.Matrix4[] = []
  private readonly material: THREE.ShaderMaterial
  private frame = 0

  constructor(view: ViewUniforms) {
    this.scene.matrixWorldAutoUpdate = false
    this.material = new THREE.ShaderMaterial({
      uniforms: { ...view, uBefore: { value: new THREE.Matrix4() }, uViewBefore: { value: new THREE.Matrix4() }, uShutter: { value: 1 }, uScreen: { value: new THREE.Vector2() } },
      vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide,
    })
  }

  /** Nothing that happened before counts as movement. */
  forget(): void {
    this.frame += 2
  }

  /** Records where everything is; returns whether anything moved enough to show. */
  collect(scene: THREE.Scene, camera: THREE.PerspectiveCamera, skip: THREE.Object3D, shutter: number, height: number): boolean {
    this.frame++
    let used = 0
    eye.setFromMatrixPosition(camera.matrixWorld)
    const scale = (camera.projectionMatrix.elements[5] * height * shutter) / 2
    const visit = (object: THREE.Object3D) => {
      if (!object.visible || object === skip) return
      const mesh = object as THREE.Mesh
      if (mesh.isMesh && !(object as THREE.InstancedMesh).isInstancedMesh) {
        const known = this.last.get(object)
        if (!known) this.last.set(object, { matrix: object.matrixWorld.clone(), frame: this.frame })
        else {
          if (known.frame === this.frame - 1 && !known.matrix.equals(object.matrixWorld)) {
            const geometry = mesh.geometry
            if (!geometry.boundingSphere) geometry.computeBoundingSphere()
            const sphere = geometry.boundingSphere!
            const a = known.matrix.elements, b = object.matrixWorld.elements
            let bend = 0
            for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) bend = Math.max(bend, Math.abs(a[i] - b[i]))
            const went = centre.copy(sphere.center).applyMatrix4(object.matrixWorld).distanceTo(before.copy(sphere.center).applyMatrix4(known.matrix)) + bend * sphere.radius
            // A jump across the scene is a new place, not a movement.
            if (went < 1.5 && (went * scale) / Math.max(centre.distanceTo(eye), 0.1) > 0.7) this.mark(used++, mesh, known.matrix)
          }
          known.matrix.copy(object.matrixWorld)
          known.frame = this.frame
        }
      }
      for (const child of object.children) visit(child)
    }
    visit(scene)
    for (let i = used; i < this.pool.length; i++) this.pool[i].visible = false
    return used > 0
  }

  private mark(at: number, mesh: THREE.Mesh, was: THREE.Matrix4): void {
    let twin = this.pool[at]
    if (!twin) {
      twin = new THREE.Mesh(undefined, this.material)
      twin.matrixAutoUpdate = false
      const matrix = new THREE.Matrix4()
      twin.onBeforeRender = () => {
        this.material.uniforms.uBefore.value = matrix
        this.material.uniformsNeedUpdate = true
      }
      this.was.push(matrix)
      this.pool.push(twin)
      this.scene.add(twin)
    }
    twin.visible = true
    twin.geometry = mesh.geometry
    twin.matrixWorld.copy(mesh.matrixWorld)
    this.was[at].copy(was)
  }

  draw(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, viewBefore: THREE.Matrix4, shutter: number, target: THREE.WebGLRenderTarget): void {
    const u = this.material.uniforms
    u.uViewBefore.value.copy(viewBefore)
    u.uShutter.value = shutter
    u.uScreen.value.set(1 / target.width, 1 / target.height)
    renderer.setRenderTarget(target)
    const alpha = renderer.getClearAlpha()
    renderer.setClearAlpha(0)
    renderer.render(this.scene, camera)
    renderer.setClearAlpha(alpha)
  }

  dispose(): void {
    this.material.dispose()
    // The geometries belong to the world.
    this.pool.length = 0
    this.scene.clear()
  }
}
