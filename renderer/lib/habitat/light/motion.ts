import * as THREE from 'three'

import { VIEW_GLSL, type ViewUniforms } from './screen'

const VERTEX = /* glsl */`
#include <skinning_pars_vertex>
#ifdef USE_SKINNING
uniform highp sampler2D tBefore;
mat4 boneBefore(float i) {
  int size = textureSize(tBefore, 0).x, j = int(i) * 4;
  ivec2 p = ivec2(j % size, j / size);
  return mat4(texelFetch(tBefore, p, 0), texelFetch(tBefore, p + ivec2(1, 0), 0), texelFetch(tBefore, p + ivec2(2, 0), 0), texelFetch(tBefore, p + ivec2(3, 0), 0));
}
#endif
// How long a character's hair stands off its skin; 0 where a mesh has none.
attribute vec2 hFur;
uniform mat4 uBefore;
uniform mat4 uViewBefore;
uniform float uShutter;
varying vec4 vNow;
varying vec4 vThen;
varying float vZ;
void main() {
  vec4 at0 = vec4(position + normal * hFur.x, 1.0);
#ifdef USE_SKINNING
  // Bones hold world matrices, so the skinned point is already in the world.
  #include <skinbase_vertex>
  vec4 rest = bindMatrix * at0;
  mat4 bend = boneMatX * skinWeight.x + boneMatY * skinWeight.y + boneMatZ * skinWeight.z + boneMatW * skinWeight.w;
  vec4 now = bend * rest;
  vec4 then = (boneBefore(skinIndex.x) * skinWeight.x + boneBefore(skinIndex.y) * skinWeight.y + boneBefore(skinIndex.z) * skinWeight.z + boneBefore(skinIndex.w) * skinWeight.w) * rest;
  vec3 n = mat3(bend) * mat3(bindMatrix) * normal;
#else
  vec4 now = modelMatrix * at0;
  vec4 then = uBefore * at0;
  vec3 n = mat3(modelMatrix) * normal;
#endif
  vec3 went = now.xyz - then.xyz;
  vNow = projectionMatrix * viewMatrix * now;
  vThen = uViewBefore * then;
  // The far side of the shape stays where it was, so the mark covers all the ground the shape passed over.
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
const boneNow = new THREE.Matrix4()
const boneThen = new THREE.Matrix4()

/** Metres of body a bone is taken to swing about, when judging whether its turn shows. */
const LIMB = 0.3
/** A jump this far in one frame is a new place, not a movement. */
const JUMP = 1.5

/** Where one skeleton stood on the last frame. */
interface Pose {
  bones: Float32Array
  texture: THREE.DataTexture
  frame: number
}

const turned = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let most = 0
  for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) most = Math.max(most, Math.abs(a[i] - b[i]))
  return most
}

/**
 * How far everything that moved went on screen: rigid meshes by their world
 * matrix, characters by their bones. The world's wind moves vertices and is left out.
 */
export class Motion {
  private readonly last = new WeakMap<THREE.Object3D, { matrix: THREE.Matrix4; frame: number }>()
  private readonly poses = new Map<THREE.Skeleton, Pose>()
  private readonly scene = new THREE.Scene()
  private readonly rigid: { mesh: THREE.Mesh; was: THREE.Matrix4 }[] = []
  private readonly skinned: { mesh: THREE.SkinnedMesh; was: THREE.Texture | null }[] = []
  private readonly rigidMaterial: THREE.ShaderMaterial
  private readonly skinnedMaterial: THREE.ShaderMaterial
  private readonly shared = { uViewBefore: { value: new THREE.Matrix4() }, uShutter: { value: 1 }, uScreen: { value: new THREE.Vector2() } }
  private frame = 0
  private rigidUsed = 0
  private skinnedUsed = 0

  constructor(view: ViewUniforms) {
    this.scene.matrixWorldAutoUpdate = false
    const material = (own: Record<string, THREE.IUniform>) =>
      new THREE.ShaderMaterial({ uniforms: { ...view, ...this.shared, ...own }, vertexShader: VERTEX, fragmentShader: FRAGMENT, side: THREE.DoubleSide })
    this.rigidMaterial = material({ uBefore: { value: new THREE.Matrix4() } })
    this.skinnedMaterial = material({ tBefore: { value: null } })
  }

  /** Nothing that happened before counts as movement. */
  forget(): void {
    this.frame += 2
  }

  /** The characters are gone: a skeleton kept here would keep the whole world it stood in. */
  clear(): void {
    for (const pose of this.poses.values()) pose.texture.dispose()
    this.poses.clear()
  }

  /** Records where everything is; returns whether anything moved enough to show. */
  collect(scene: THREE.Scene, camera: THREE.PerspectiveCamera, skip: THREE.Object3D, shutter: number, height: number): boolean {
    this.frame++
    this.rigidUsed = this.skinnedUsed = 0
    eye.setFromMatrixPosition(camera.matrixWorld)
    // Movement in metres, one metre away, to pixels.
    const scale = (camera.projectionMatrix.elements[5] * height * shutter) / 2
    const visit = (object: THREE.Object3D) => {
      if (!object.visible || object === skip) return
      const mesh = object as THREE.Mesh
      // Instanced things stand still; a character's coat is covered by its skin, drawn as thick as the hair.
      if (mesh.isMesh && !(object as THREE.InstancedMesh).isInstancedMesh && !(mesh.geometry as THREE.InstancedBufferGeometry).isInstancedBufferGeometry) {
        if ((object as THREE.SkinnedMesh).isSkinnedMesh) this.visitSkinned(object as THREE.SkinnedMesh, scale)
        else this.visitRigid(mesh, scale)
      }
      for (const child of object.children) visit(child)
    }
    visit(scene)
    this.rigid.forEach(({ mesh }, i) => { mesh.visible = i < this.rigidUsed })
    this.skinned.forEach(({ mesh }, i) => { mesh.visible = i < this.skinnedUsed })
    // Characters that left take their textures with them.
    for (const [skeleton, pose] of this.poses) if (pose.frame < this.frame - 120) { pose.texture.dispose(); this.poses.delete(skeleton) }
    return this.rigidUsed + this.skinnedUsed > 0
  }

  private visitRigid(mesh: THREE.Mesh, scale: number): void {
    const known = this.last.get(mesh)
    if (!known) { this.last.set(mesh, { matrix: mesh.matrixWorld.clone(), frame: this.frame }); return }
    if (known.frame === this.frame - 1 && !known.matrix.equals(mesh.matrixWorld)) {
      const geometry = mesh.geometry
      if (!geometry.boundingSphere) geometry.computeBoundingSphere()
      const sphere = geometry.boundingSphere!
      const went = centre.copy(sphere.center).applyMatrix4(mesh.matrixWorld).distanceTo(before.copy(sphere.center).applyMatrix4(known.matrix))
        + turned(known.matrix.elements, mesh.matrixWorld.elements) * sphere.radius
      if (went < JUMP && this.shows(went, scale)) {
        let twin = this.rigid[this.rigidUsed]
        if (!twin) {
          const own = twin = { mesh: new THREE.Mesh(undefined, this.rigidMaterial), was: new THREE.Matrix4() }
          this.enlist(own.mesh, () => { this.rigidMaterial.uniforms.uBefore.value = own.was; this.rigidMaterial.uniformsNeedUpdate = true })
          this.rigid.push(twin)
        }
        this.rigidUsed++
        twin.mesh.geometry = geometry
        twin.mesh.matrixWorld.copy(mesh.matrixWorld)
        twin.was.copy(known.matrix)
      }
    }
    known.matrix.copy(mesh.matrixWorld)
    known.frame = this.frame
  }

  private visitSkinned(mesh: THREE.SkinnedMesh, scale: number): void {
    const { skeleton } = mesh
    let pose = this.poses.get(skeleton)
    // Skin, leaves and glass share one skeleton: its pose is compared once a frame.
    if (!pose || pose.frame !== this.frame) {
      // Off screen three leaves the bones as they were.
      skeleton.update()
      const bones = skeleton.boneMatrices!
      if (pose && pose.bones.length !== bones.length) { pose.texture.dispose(); pose = undefined }
      if (!pose) {
        const size = Math.max(4, Math.ceil(Math.sqrt(skeleton.bones.length * 4) / 4) * 4)
        const texture = new THREE.DataTexture(new Float32Array(size * size * 4), size, size, THREE.RGBAFormat, THREE.FloatType)
        pose = { bones: bones.slice(), texture, frame: -9 }
        this.poses.set(skeleton, pose)
      }
      const moved = pose.frame === this.frame - 1 && this.bent(skeleton, pose.bones, scale)
          pose.texture.userData = { moved }
      if (moved) {
        ;(pose.texture.image.data as Float32Array).set(pose.bones)
        pose.texture.needsUpdate = true
      }
      pose.bones.set(bones)
      pose.frame = this.frame
    }
    if (!pose.texture.userData.moved) return
    let twin = this.skinned[this.skinnedUsed]
    if (!twin) {
      const own = twin = { mesh: new THREE.SkinnedMesh(undefined, this.skinnedMaterial), was: null as THREE.Texture | null }
      this.enlist(own.mesh, () => { this.skinnedMaterial.uniforms.tBefore.value = own.was; this.skinnedMaterial.uniformsNeedUpdate = true })
      this.skinned.push(twin)
    }
    this.skinnedUsed++
    twin.mesh.geometry = mesh.geometry
    twin.mesh.skeleton = skeleton
    twin.mesh.bindMatrix.copy(mesh.bindMatrix)
    twin.was = pose.texture
  }

  private bent(skeleton: THREE.Skeleton, then: Float32Array, scale: number): boolean {
    let shows = false
    for (let i = 0; i < skeleton.bones.length; i++) {
      boneNow.fromArray(skeleton.boneMatrices!, i * 16)
      boneThen.fromArray(then, i * 16)
      const pivot = skeleton.boneInverses[i].elements
      const went = centre.set(-pivot[12], -pivot[13], -pivot[14]).applyMatrix4(boneNow).distanceTo(before.set(-pivot[12], -pivot[13], -pivot[14]).applyMatrix4(boneThen))
        + turned(boneNow.elements, boneThen.elements) * LIMB
      if (went >= JUMP) return false
      shows ||= this.shows(went, scale)
    }
    return shows
  }

  /** Whether a movement ending at `centre` covers most of a pixel. */
  private shows(went: number, scale: number): boolean {
    return (went * scale) / Math.max(centre.distanceTo(eye), 0.1) > 0.7
  }

  private enlist(mesh: THREE.Mesh, before: () => void): void {
    mesh.matrixAutoUpdate = false
    mesh.frustumCulled = false
    mesh.onBeforeRender = before
    this.scene.add(mesh)
  }

  draw(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, viewBefore: THREE.Matrix4, shutter: number, target: THREE.WebGLRenderTarget): void {
    const { shared } = this
    shared.uViewBefore.value.copy(viewBefore)
    shared.uShutter.value = shutter
    shared.uScreen.value.set(1 / target.width, 1 / target.height)
    renderer.setRenderTarget(target)
    const alpha = renderer.getClearAlpha()
    renderer.setClearAlpha(0)
    renderer.render(this.scene, camera)
    renderer.setClearAlpha(alpha)
  }

  dispose(): void {
    this.rigidMaterial.dispose()
    this.skinnedMaterial.dispose()
    this.clear()
    // The geometries and skeletons belong to the world.
    this.scene.clear()
  }
}
