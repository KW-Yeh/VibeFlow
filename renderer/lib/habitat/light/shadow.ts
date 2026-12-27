import * as THREE from 'three'

// Contact-hardening shadows for every built-in material: three's BasicShadowMap
// keeps a readable depth map, and its lookup is replaced here. The width of the
// light travels in `shadow.radius`, which the basic lookup does not use:
//   0   a sharp edge
//   > 0 directional: penumbra (in map widths) per unit of map depth
//   < 0 spot: the same per (receiver / blocker - 1)

/** Spot shadow cameras keep near / far constant so the shader can undo the perspective. */
export const SPOT_NEAR = 1 / 40

const SOFT = /* glsl */`
const float SPOT_K = ${(1 - SPOT_NEAR).toFixed(4)};
// How far this surface lies behind what the map holds at an offset, measured at the
// texel's own centre: a sloping surface would otherwise shade itself in dots.
float habitatGap(sampler2D map, vec2 size, vec3 c, vec2 slope, vec2 o) {
  ivec2 i = ivec2(clamp(c.xy + o, vec2(0.0), vec2(0.99999)) * size);
  return c.z + dot(slope, (vec2(i) + 0.5) / size - c.xy) - texelFetch(map, i, 0).r;
}
// Sharp, yet smoother than one texel: a 3x3 box sliding between texels.
float habitatEdge(sampler2D map, vec2 size, vec3 c, vec2 slope) {
  vec2 p = c.xy * size - 0.5, f = fract(p);
  ivec2 i = ivec2(floor(p));
  float lit = 0.0;
  for (int y = -1; y <= 2; y ++) {
    float wy = y == -1 ? 1.0 - f.y : y == 2 ? f.y : 1.0;
    for (int x = -1; x <= 2; x ++) {
      float wx = x == -1 ? 1.0 - f.x : x == 2 ? f.x : 1.0;
      lit += wx * wy * step(c.z + dot(slope, (vec2(x, y) - f) / size), texelFetch(map, clamp(i + ivec2(x, y), ivec2(0), ivec2(size) - 1), 0).r);
    }
  }
  return lit / 9.0;
}
vec2 habitatDisk(int i, float count, float phi) {
  float a = float(i) * 2.39996323 + phi;
  return vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / count);
}
float getShadow(sampler2D shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord) {
  vec3 c = shadowCoord.xyz / shadowCoord.w;
  vec3 dx = dFdx(c), dy = dFdy(c);
  c.z += shadowBias;
  if (shadowCoord.w <= 0.0 || c.z > 1.0 || any(lessThan(c, vec3(0.0))) || any(greaterThan(c.xy, vec2(1.0)))) return 1.0;
  float lit = 1.0;
  float texel = 1.0 / shadowMapSize.x;
  // The receiver's own slope in the map, so a wide kernel does not shade the surface with itself.
  vec2 slope = vec2(0.0);
  float det = dx.x * dy.y - dx.y * dy.x;
  if (abs(det) > 1e-13) slope = clamp(vec2(dy.y * dx.z - dx.y * dy.z, dx.x * dy.z - dy.x * dx.z) / det, -12.0, 12.0);
  if (shadowRadius == 0.0) {
    lit = habitatEdge(shadowMap, shadowMapSize, c, slope);
  } else {
    bool spot = shadowRadius < 0.0;
    float size = abs(shadowRadius);
    float phi = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 6.2831853;
    float reach = spot ? size : clamp(size * c.z, texel, 0.028);
    float sum = 0.0, hits = 0.0;
    for (int i = 0; i < 12; i ++) {
      // Crowded towards the middle, the first exactly there: a blocker close by is a small thing in a wide search.
      float t = float(i) / 11.0, a = float(i) * 2.39996323 + phi;
      vec2 o = vec2(cos(a), sin(a)) * t * t * reach;
      float gap = habitatGap(shadowMap, shadowMapSize, c, slope, o);
      // Only what stands inside the cone towards the light can shade this point.
      if (gap > 0.0 && (spot || length(o) < gap * size + texel * 2.0)) { sum += gap; hits += 1.0; }
    }
    if (hits > 0.0) {
      float blocker = c.z - sum / hits;
      float wide = spot ? size * ((1.0 - blocker * SPOT_K) / max(1.0 - c.z * SPOT_K, 1e-4) - 1.0) : size * (c.z - blocker);
      wide = min(wide, reach);
      if (wide < texel * 1.2) lit = habitatEdge(shadowMap, shadowMapSize, c, slope);
      else {
        lit = 0.0;
        for (int i = 0; i < 16; i ++) {
          vec2 o = habitatDisk(i, 16.0, phi) * wide;
          lit += step(habitatGap(shadowMap, shadowMapSize, c, slope, o), 0.0);
        }
        lit /= 16.0;
      }
    }
  }
  vec2 edge = min(c.xy, 1.0 - c.xy);
  if (!(shadowRadius < 0.0)) lit = mix(1.0, lit, smoothstep(0.0, 0.03, min(edge.x, edge.y)));
  return mix(1.0, lit, shadowIntensity);
}
`

const LOOKUP = 'float getShadow('

// The last chunk of every built-in material. One sample that is not a number would
// spread through the resolve, the mirrors' smaller copies and the bloom as a black
// patch, so it is dropped here, before any of them, rather than after.
const SANE = /* glsl */`
if (any(isnan(gl_FragColor)) || any(isinf(gl_FragColor))) gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
gl_FragColor.rgb = min(gl_FragColor.rgb, 500.0);
`

/** Must run before the first material compiles; doing it again changes nothing. */
export function installChunks(): void {
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment
  if (chunk.includes('habitatEdge')) return
  THREE.ShaderChunk.dithering_fragment += SANE
  // The basic lookup is the last of the three that three defines, one per map type.
  const at = chunk.lastIndexOf(LOOKUP)
  if (at < 0) return
  THREE.ShaderChunk.shadowmap_pars_fragment = `${chunk.slice(0, at)}${SOFT.trim()}\nfloat getBasicShadow(${chunk.slice(at + LOOKUP.length)}`
}

const corner = new THREE.Vector3()
const toLight = new THREE.Matrix4()
const focus = new THREE.Vector3()
const forward = new THREE.Vector3()
const lightBox = new THREE.Box3()

/** The sun's light and its shadow camera, kept as tight as the view allows. */
export class Sun {
  readonly light = new THREE.DirectionalLight()
  private readonly box = new THREE.Box3()
  private measured = false
  private half = 0

  constructor() {
    this.light.castShadow = true
    this.light.shadow.mapSize.set(2048, 2048)
  }

  /** The scene changed: measure it again at the next frame. */
  forget(): void {
    this.measured = false
    this.half = 0
  }

  private measure(scene: THREE.Scene, ground: readonly [number, number]): void {
    this.box.makeEmpty()
    const own = new THREE.Box3()
    scene.traverseVisible((object) => {
      const mesh = object as THREE.Mesh
      if (!mesh.isMesh || !mesh.castShadow) return
      const instanced = object as THREE.InstancedMesh
      if (instanced.isInstancedMesh) {
        if (!instanced.boundingBox) instanced.computeBoundingBox()
        own.copy(instanced.boundingBox!)
      } else {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
        own.copy(mesh.geometry.boundingBox!)
      }
      this.box.union(own.applyMatrix4(mesh.matrixWorld))
    })
    if (this.box.isEmpty()) this.box.set(new THREE.Vector3(-5, 0, -5), new THREE.Vector3(5, 4, 5))
    const [w, d] = ground
    this.box.min.x = Math.max(this.box.min.x, -w / 2); this.box.max.x = Math.min(this.box.max.x, w / 2)
    this.box.min.z = Math.max(this.box.min.z, -d / 2); this.box.max.z = Math.min(this.box.max.z, d / 2)
    // Room for what walks about later.
    this.box.max.y = Math.max(this.box.max.y, this.box.min.y + 2.5)
    this.box.expandByScalar(0.5)
    this.measured = true
  }

  /** `width` is the tangent of the light's half angle, 0 for a sharp edge. */
  fit(scene: THREE.Scene, camera: THREE.Camera, towards: THREE.Vector3, ground: readonly [number, number], width: number): void {
    if (!this.measured) this.measure(scene, ground)
    const { light, box } = this
    const shadow = light.shadow
    const whole = Math.hypot(box.max.x - box.min.x, box.max.z - box.min.z) / 2
    box.getCenter(focus)
    if (whole > 20) {
      // Too much for one map: follow what the camera looks at.
      camera.getWorldDirection(forward)
      const eye = corner.setFromMatrixPosition(camera.matrixWorld)
      const down = forward.y < -0.05 ? (eye.y - box.min.y) / -forward.y : 1e9
      const want = THREE.MathUtils.clamp(Math.min(down, 30) * 0.7, 9, whole)
      // Steps, so that zooming does not make every edge crawl.
      this.half = Math.min(whole, 9 * Math.pow(1.25, Math.ceil(Math.log(want / 9) / Math.log(1.25) - 0.01)))
      // Looking down: around the point looked at. Looking out: from the feet forwards.
      const ahead = THREE.MathUtils.lerp(Math.min(down, 45), this.half * 0.85, THREE.MathUtils.smoothstep(down, 25, 45))
      focus.set(
        THREE.MathUtils.clamp(eye.x + forward.x * ahead, box.min.x, box.max.x),
        focus.y,
        THREE.MathUtils.clamp(eye.z + forward.z * ahead, box.min.z, box.max.z)
      )
    } else this.half = 0

    light.position.copy(towards)
    light.target.position.set(0, 0, 0)
    light.updateMatrixWorld()
    light.target.updateMatrixWorld()
    toLight.lookAt(towards, light.target.position, light.up).setPosition(0, 0, 0).invert()
    lightBox.makeEmpty()
    for (let i = 0; i < 8; i++) {
      corner.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
      lightBox.expandByPoint(corner.applyMatrix4(toLight))
    }
    focus.applyMatrix4(toLight)
    let half = this.half
    if (half === 0) {
      half = Math.max(lightBox.max.x - lightBox.min.x, lightBox.max.y - lightBox.min.y) / 2
      focus.x = (lightBox.max.x + lightBox.min.x) / 2
      focus.y = (lightBox.max.y + lightBox.min.y) / 2
    }
    const texel = (half * 2) / shadow.mapSize.x
    focus.x = Math.round(focus.x / texel) * texel
    focus.y = Math.round(focus.y / texel) * texel
    const depth = lightBox.max.z - lightBox.min.z + 2
    const camera2 = shadow.camera
    corner.set(focus.x, focus.y, lightBox.max.z + 1).applyMatrix4(toLight.invert())
    light.position.copy(corner)
    light.target.position.copy(corner).sub(towards)
    light.updateMatrixWorld()
    light.target.updateMatrixWorld()
    if (camera2.right !== half || camera2.far !== depth) {
      camera2.left = camera2.bottom = -half
      camera2.right = camera2.top = half
      camera2.near = 0
      camera2.far = depth
      camera2.updateProjectionMatrix()
    }
    shadow.radius = width === 0 ? 0 : (width * depth) / (half * 2)
    shadow.bias = -Math.max(0.002, texel * 0.15) / depth
    shadow.normalBias = texel * 0.3
  }
}
