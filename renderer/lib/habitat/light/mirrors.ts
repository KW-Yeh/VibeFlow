import * as THREE from 'three'

import type { ThemeMirror } from '../../../../packages/core/src/habitat-theme'
import type { SharedUniforms } from '../contract'
import { makeTarget, NOISE_GLSL } from './screen'

const RINGS = 24
const SPOKES = 72

/** A flat grid in the shape of the mirror, each point knowing how deep the ground lies under it. */
function surface(mirror: ThemeMirror, heightAt: (x: number, z: number) => number): THREE.BufferGeometry {
  const [w, d] = mirror.size
  const points: number[] = [], depths: number[] = [], index: number[] = []
  const add = (x: number, z: number) => {
    points.push(x, 0, z)
    depths.push(mirror.at[1] - heightAt(mirror.at[0] + x, mirror.at[2] + z))
  }
  const grid = (columns: number, rows: number, at: (i: number, j: number) => [number, number]) => {
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) add(...at(i, j))
    for (let j = 0; j < rows; j++) for (let i = 0; i < columns; i++) {
      const a = j * (columns + 1) + i, b = a + columns + 1
      index.push(a, b, a + 1, b, b + 1, a + 1)
    }
  }
  if (mirror.shape === 'rect') {
    grid(40, 40, (i, j) => [(i / 40 - 0.5) * w, (j / 40 - 0.5) * d])
  } else {
    grid(SPOKES, RINGS, (i, j) => {
      const a = (-i / SPOKES) * Math.PI * 2, r = Math.sqrt(j / RINGS) / 2
      return [Math.cos(a) * r * w, Math.sin(a) * r * d]
    })
  }
  // A ground that was not sunk has no shore to fade at.
  if (mirror.kind !== 'water' || Math.max(...depths) < 0.04) depths.fill(9)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(points.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
  geometry.setAttribute('aDepth', new THREE.Float32BufferAttribute(depths, 1))
  geometry.setIndex(index)
  return geometry
}

const PARS = /* glsl */`
uniform highp sampler2D tMirror;
uniform mat4 uMirrorMatrix;
uniform float uReflect, uBlur;
varying vec3 vFlat;
${NOISE_GLSL}
vec3 mirrored(vec2 shift) {
  vec4 m = uMirrorMatrix * vec4(vFlat, 1.0);
  vec2 uv = m.xy / m.w + shift;
  float lod = uBlur * 4.5;
  if (lod < 0.05) return textureLod(tMirror, uv, 0.0).rgb;
  vec2 wide = exp2(lod) / vec2(textureSize(tMirror, 0)) * 0.9;
  float a = grain(gl_FragCoord.xy) * 6.2831853;
  vec3 image = vec3(0.0);
  for (int i = 0; i < 6; i++) {
    float t = a + float(i) * 2.39996323;
    image += textureLod(tMirror, uv + vec2(cos(t), sin(t)) * sqrt((float(i) + 0.5) / 6.0) * wide, max(lod - 0.7, 0.0)).rgb;
  }
  return image / 6.0;
}
`

const RIPPLE = /* glsl */`
uniform float uTime;
uniform vec2 uDrift;
vec3 ripple(vec2 p) {
  // Slopes of three drifting layers of noise; the finest fade before they alias.
  float px = length(fwidth(p));
  vec2 s = vec2(0.0);
  float e = 0.05;
  for (int i = 0; i < 3; i++) {
    float f = i == 0 ? 1.1 : i == 1 ? 3.1 : 7.7;
    float amount = (i == 0 ? 0.03 : i == 1 ? 0.017 : 0.008) * (1.0 - smoothstep(0.15, 0.6, px * f));
    if (amount <= 0.0) continue;
    vec2 a = p * f + uDrift * f * 0.35 + uTime * vec2(0.13, 0.31) * float(i + 1);
    vec2 b = mat2(0.8, 0.6, -0.6, 0.8) * p * f * 1.13 - uDrift * f * 0.2 - uTime * vec2(0.27, 0.09) * float(i + 1);
    float n = vnoise(a) + vnoise(b);
    s += amount * vec2(vnoise(a + vec2(e, 0.0)) + vnoise(b + vec2(e, 0.0)) - n, vnoise(a + vec2(0.0, e)) + vnoise(b + vec2(0.0, e)) - n) / e;
  }
  return normalize(vec3(-s.x, 1.0, -s.y));
}
`

const WATER = /* glsl */`
#include <lights_fragment_end>
{
  float fresnel = 0.05 + 0.95 * pow(1.0 - saturate(dot(normal, geometryViewDir)), 3.6);
  if (uReflect > 0.0) {
    vec2 shift = (mat3(viewMatrix) * vec3(ripples.x, 0.0, ripples.z)).xy * vec2(-0.35, 0.8) * min(1.0, 6.0 / length(vViewPosition));
    reflectedLight.indirectSpecular = mix(reflectedLight.indirectSpecular, mirrored(shift) * fresnel, uReflect);
    reflectedLight.indirectDiffuse *= 1.0 - fresnel * uReflect;
    reflectedLight.directDiffuse *= 1.0 - fresnel * uReflect;
  }
  float body = 1.0 - exp(-max(vDepth, 0.0) * 5.0);
  diffuseColor.a = smoothstep(0.0, 0.05, vDepth) * mix(0.35 + 0.6 * body, 1.0, fresnel);
}
`

// A polished floor is only its reflection, laid over whatever the ground is made of.
const FLOOR = /* glsl */`
precision highp float;
uniform vec3 uTint;
${PARS}
void main() {
  float facing = clamp(normalize(cameraPosition - vFlat).y, 0.0, 1.0);
  float a = (0.09 + 0.7 * pow(1.0 - facing, 4.0)) * uReflect;
  gl_FragColor = vec4(mirrored(vec2(0.0)) * uTint * a, a);
}
`

// Ground after rain: a film over all of it, still water where it lies lower.
const WET = /* glsl */`
precision highp float;
uniform vec3 uTint;
${PARS}
void main() {
  vec2 p = vFlat.xz;
  float low = vnoise(p * 0.55 + 7.3) * 0.6 + vnoise(p * 1.4 + 1.7) * 0.28 + vnoise(p * 4.1) * 0.12;
  float pool = smoothstep(0.52, 0.6, low);
  float facing = clamp(normalize(cameraPosition - vFlat).y, 0.0, 1.0);
  float shine = (0.06 + 0.94 * pow(1.0 - facing, 3.0)) * uReflect;
  float a = shine * mix(0.45, 1.0, pool) + pool * 0.22 * uReflect;
  vec2 rough = (vec2(vnoise(p * 23.0), vnoise(p * 23.0 + 9.1)) - 0.5) * 0.035 * (1.0 - pool);
  // Wet ground swallows light: what is not mirrored gets darker.
  float dark = mix(0.28, 0.5, pool);
  gl_FragColor = vec4(mirrored(rough) * uTint * a, 1.0 - (1.0 - dark) * (1.0 - a));
}
`

interface Glass {
  theme: ThemeMirror
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial | THREE.ShaderMaterial>
  sphere: THREE.Sphere
  plane: THREE.Plane
  target: THREE.WebGLRenderTarget | null
  uniforms: { tMirror: { value: THREE.Texture | null }; uMirrorMatrix: { value: THREE.Matrix4 }; uReflect: { value: number }; uBlur: { value: number } }
}

const frustum = new THREE.Frustum()
const matrix = new THREE.Matrix4()
const eye = new THREE.Vector3()
const point = new THREE.Vector3()
const clip = new THREE.Vector4()
const q = new THREE.Vector4()
const plane = new THREE.Plane()
const flip = new THREE.Matrix4()
const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)

/** Water and polished floors: each one drawn once more from under its plane, only while it is seen. */
export class Mirrors {
  readonly group = new THREE.Group()
  private readonly glasses: Glass[] = []
  private readonly shared: SharedUniforms
  private readonly drift: { value: THREE.Vector2 }
  private readonly type: THREE.TextureDataType
  private readonly camera = new THREE.PerspectiveCamera()
  private strength = 0
  private width = 1
  private height = 1

  constructor(shared: SharedUniforms, drift: { value: THREE.Vector2 }, type: THREE.TextureDataType) {
    this.shared = shared
    this.drift = drift
    this.type = type
    this.camera.matrixAutoUpdate = false
    this.camera.matrixWorldAutoUpdate = false
  }

  setTheme(mirrors: readonly ThemeMirror[], heightAt: (x: number, z: number) => number): void {
    this.clear()
    for (const theme of mirrors) {
      const water = theme.kind === 'water'
      const uniforms: Glass['uniforms'] = {
        tMirror: { value: null }, uMirrorMatrix: { value: new THREE.Matrix4() }, uReflect: { value: 0 }, uBlur: { value: theme.blur ?? (water ? 0.05 : 0.25) },
      }
      const material = water ? this.water(theme, uniforms) : this.floor(theme, uniforms)
      const mesh = new THREE.Mesh(surface(theme, heightAt), material)
      // A few real millimetres over the ground, so that a thin rug still lies on top of it.
      mesh.position.set(theme.at[0], theme.at[1] + (water ? 0 : 0.004), theme.at[2])
      mesh.receiveShadow = water
      mesh.renderOrder = -1
      mesh.updateMatrixWorld()
      this.group.add(mesh)
      this.glasses.push({
        theme, mesh, uniforms, target: null,
        sphere: new THREE.Sphere(mesh.position.clone(), Math.hypot(...theme.size) / 2),
        plane: new THREE.Plane(new THREE.Vector3(0, 1, 0), -mesh.position.y),
      })
    }
    this.setStrength(this.strength)
  }

  private water(theme: ThemeMirror, uniforms: Glass['uniforms']): THREE.MeshStandardMaterial {
    const material = new THREE.MeshStandardMaterial({ color: theme.color, transparent: true, depthWrite: true })
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms, { uTime: this.shared.uTime, uDrift: this.drift })
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aDepth; varying vec3 vFlat; varying float vDepth;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFlat = (modelMatrix * vec4(position, 1.0)).xyz; vDepth = aDepth;')
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\nvarying float vDepth;\n${PARS}${RIPPLE}`)
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nvec3 ripples = ripple(vFlat.xz);\nnormal = normalize(mat3(viewMatrix) * ripples);')
        .replace('#include <lights_fragment_end>', WATER)
    }
    material.customProgramCacheKey = () => 'habitat-water'
    return material
  }

  private floor(theme: ThemeMirror, uniforms: Glass['uniforms']): THREE.ShaderMaterial {
    const tint = new THREE.Color(theme.color)
    tint.multiplyScalar(1 / Math.max(tint.r, tint.g, tint.b, 0.02)).lerp(new THREE.Color(1, 1, 1), 0.5)
    return new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uTint: { value: tint } },
      vertexShader: 'varying vec3 vFlat; void main() { vec4 p = modelMatrix * vec4(position, 1.0); vFlat = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
      fragmentShader: theme.kind === 'wet' ? WET : FLOOR,
      transparent: true, depthWrite: false, premultipliedAlpha: true,
      // It lies on ground that may be one huge quad, whose rounded depth is off by more than the 4 mm between them.
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    })
  }

  setStrength(strength: number): void {
    this.strength = strength
    for (const glass of this.glasses) {
      const { material } = glass.mesh
      // Without a mirror image water is an ordinary satin surface, or the sky would still stand in it.
      if (material instanceof THREE.MeshStandardMaterial) material.roughness = THREE.MathUtils.lerp(0.75, 0.07, Math.min(1, strength * 3))
      else glass.mesh.visible = strength > 0
      if (strength > 0) continue
      glass.target?.dispose()
      glass.target = null
      glass.uniforms.tMirror.value = null
      glass.uniforms.uReflect.value = 0
    }
  }

  resize(width: number, height: number): void {
    this.width = width
    this.height = height
  }

  /** Call before the main picture is drawn, with every world matrix up to date. */
  update(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    if (this.strength === 0 || this.glasses.length === 0) return
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    eye.setFromMatrixPosition(camera.matrixWorld)
    // No mirror shows inside another one: there it is a plain surface.
    for (const glass of this.glasses) glass.uniforms.uReflect.value = 0
    const seen = this.glasses.filter((glass) => eye.y > glass.mesh.position.y + 0.02 && frustum.intersectsSphere(glass.sphere))
    for (const glass of seen) this.draw(glass, renderer, scene, camera)
    for (const glass of seen) glass.uniforms.uReflect.value = this.strength
  }

  private draw(glass: Glass, renderer: THREE.WebGLRenderer, scene: THREE.Scene, main: THREE.PerspectiveCamera): void {
    const blur = glass.uniforms.uBlur.value
    glass.target ??= makeTarget(this.type, { depthBuffer: true, samples: 2, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter })
    const target = glass.target
    const scale = blur > 0.4 ? 0.35 : 0.5
    const w = Math.max(64, Math.round(this.width * scale)), h = Math.max(64, Math.round(this.height * scale))
    if (target.width !== w || target.height !== h) target.setSize(w, h)

    const { camera } = this
    const y = glass.mesh.position.y
    // Mirror the camera in the plane, then flip its x so that triangles keep their winding.
    flip.set(1, 0, 0, 0, 0, -1, 0, 2 * y, 0, 0, 1, 0, 0, 0, 0, 1)
    camera.matrixWorld.multiplyMatrices(flip, main.matrixWorld).scale(point.set(-1, 1, 1))
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert()
    camera.near = main.near
    camera.far = main.far
    camera.layers.mask = main.layers.mask
    const p = camera.projectionMatrix.copy(main.projectionMatrix).elements
    p[8] *= -1
    p[12] *= -1
    const toMirror = matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    glass.uniforms.uMirrorMatrix.value.multiplyMatrices(BIAS, toMirror)
    this.crop(glass, target, toMirror)

    // Everything under the plane is cut away by leaning the near plane onto it (Lengyel).
    plane.copy(glass.plane).applyMatrix4(camera.matrixWorldInverse)
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
    q.set((Math.sign(clip.x) + p[8]) / p[0], (Math.sign(clip.y) + p[9]) / p[5], -1, (1 + p[10]) / p[14])
    clip.multiplyScalar(2 / clip.dot(q))
    p[2] = clip.x
    p[6] = clip.y
    p[10] = clip.z + 1 - 0.0005
    p[14] = clip.w
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()

    glass.mesh.visible = false
    renderer.setRenderTarget(target)
    renderer.render(scene, camera)
    glass.mesh.visible = true
    glass.uniforms.tMirror.value = target.texture
  }

  /** Only the part of the image that the mirror covers is drawn. */
  private crop(glass: Glass, target: THREE.WebGLRenderTarget, toMirror: THREE.Matrix4): void {
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0
    const { theme, mesh } = glass
    for (let i = 0; i < 4; i++) {
      clip.set(mesh.position.x + (i & 1 ? 0.5 : -0.5) * theme.size[0], mesh.position.y, mesh.position.z + (i & 2 ? 0.5 : -0.5) * theme.size[1], 1).applyMatrix4(toMirror)
      if (clip.w < 0.05) { x0 = y0 = 0; x1 = y1 = 1; break }
      const x = clip.x / clip.w / 2 + 0.5, y = clip.y / clip.w / 2 + 0.5
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y)
    }
    // Room for ripples and blur to reach past the edge.
    x0 = Math.max(0, x0 - 0.08); y0 = Math.max(0, y0 - 0.08); x1 = Math.min(1, x1 + 0.08); y1 = Math.min(1, y1 + 0.08)
    target.scissorTest = true
    target.scissor.set(Math.floor(x0 * target.width), Math.floor(y0 * target.height), Math.ceil(Math.max(0, x1 - x0) * target.width), Math.ceil(Math.max(0, y1 - y0) * target.height))
  }

  clear(): void {
    for (const glass of this.glasses) {
      glass.target?.dispose()
      glass.mesh.geometry.dispose()
      glass.mesh.material.dispose()
      this.group.remove(glass.mesh)
    }
    this.glasses.length = 0
  }
}
