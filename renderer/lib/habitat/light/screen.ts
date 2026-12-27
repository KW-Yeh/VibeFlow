import * as THREE from 'three'

/** Draws one shader over a whole target. */
export class Screen {
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private readonly mesh: THREE.Mesh
  private readonly renderer: THREE.WebGLRenderer

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer
    const triangle = new THREE.BufferGeometry()
    triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3))
    this.mesh = new THREE.Mesh(triangle)
    this.mesh.frustumCulled = false
  }

  draw(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null, keep = false): void {
    const { renderer } = this
    const autoClear = renderer.autoClear
    renderer.autoClear = !keep
    this.mesh.material = material
    renderer.setRenderTarget(target)
    renderer.render(this.mesh, this.camera)
    renderer.autoClear = autoClear
  }

  dispose(): void {
    this.mesh.geometry.dispose()
  }
}

export function screenMaterial(
  fragmentShader: string,
  uniforms: Record<string, THREE.IUniform>,
  extra: Partial<THREE.ShaderMaterialParameters> = {}
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `precision highp float; varying vec2 vUv;\n${fragmentShader}`,
    depthTest: false,
    depthWrite: false,
    ...extra,
  })
}

export function makeTarget(type: THREE.TextureDataType, options: THREE.RenderTargetOptions = {}): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false, generateMipmaps: false, ...options })
}

/** Uniforms every pass that turns depth back into positions reads. One object, shared by reference. */
export interface ViewUniforms {
  [name: string]: THREE.IUniform
  tDepth: { value: THREE.Texture | null }
  /** near, far */
  uClip: { value: THREE.Vector2 }
  /** projection [0], [5], [8], [9]: enough to undo any perspective camera. */
  uLens: { value: THREE.Vector4 }
  uCameraWorld: { value: THREE.Matrix4 }
}

export const VIEW_GLSL = /* glsl */`
uniform highp sampler2D tDepth;
uniform vec2 uClip;
uniform vec4 uLens;
uniform mat4 uCameraWorld;
// Metres in front of the camera.
float toLinear(float d) { return uClip.x * uClip.y / (uClip.y - d * (uClip.y - uClip.x)); }
float depthAt(vec2 uv) { return toLinear(textureLod(tDepth, uv, 0.0).r); }
vec3 viewAt(vec2 uv, float z) { return vec3((uv * 2.0 - 1.0 + uLens.zw) / uLens.xy, -1.0) * z; }
`

export const NOISE_GLSL = /* glsl */`
float grain(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
float hash21(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash21(i), hash21(i + vec2(1, 0)), f.x), mix(hash21(i + vec2(0, 1)), hash21(i + vec2(1, 1)), f.x), f.y);
}
`

/** One tap into a light's shadow map: is this world position lit? */
export const LIT_GLSL = /* glsl */`
float litAt(highp sampler2D map, mat4 toShadow, vec3 world) {
  vec4 c = toShadow * vec4(world, 1.0);
  c.xyz /= c.w;
  if (any(lessThan(c.xyz, vec3(0.0))) || any(greaterThan(c.xyz, vec3(1.0)))) return 1.0;
  return step(c.z - 0.0003, textureLod(map, c.xy, 0.0).r);
}
`
