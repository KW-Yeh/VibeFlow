import * as THREE from 'three'

import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'
import { makeTarget, NOISE_GLSL, screenMaterial, type Screen } from './screen'

/** The sky without its clouds: smooth, so it is computed per pixel instead of stored. */
const SKY_GLSL = /* glsl */`
uniform vec3 uZenith, uHorizon, uSunTint, uTowards;
uniform float uDisc, uNight, uDusk;
${NOISE_GLSL}
vec3 skyBase(vec3 d) {
  float up = max(d.y, 0.0);
  float s = max(dot(d, uTowards), 0.0);
  float low = exp(-up * 5.0);
  vec3 c = mix(uZenith, uHorizon, pow(1.0 - up, 3.2) * 0.75 + low * 0.25);
  // Around a low sun the horizon takes its colour; opposite it the air turns cool and dusky.
  float side = pow(s, 3.0);
  c = mix(c, uSunTint * (0.55 + 0.5 * dot(uHorizon, vec3(0.333))), uDusk * low * side * 0.8);
  c *= 1.0 - uDusk * 0.35 * (1.0 - s) * smoothstep(0.0, 0.5, up);
  // Forward scattering: a wide veil, then a tight aureole.
  float g = uNight > 0.5 ? 0.06 : 1.0;
  c += uSunTint * g * (0.16 * pow(s, 6.0) + 0.35 * pow(s, 48.0) + 1.3 * pow(s, 700.0));
  return c;
}
`

const CLOUD_GLSL = /* glsl */`
uniform float uClouds;
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 8; i++) { v += a * vnoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 17.3; a *= 0.5; }
  return v;
}
float billow(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 5; i++) { v += a * (1.0 - abs(vnoise(p) * 2.0 - 1.0)); p = mat2(1.6, 1.2, -1.2, 1.6) * p + 9.1; a *= 0.5; }
  return v;
}
float cumulus(vec2 p) {
  vec2 w = vec2(fbm(p * 0.7 + 3.1), fbm(p * 0.7 + 41.7)) - 0.5;
  float n = fbm(p + w * 0.9) * 0.72 + billow(p * 1.7 + w) * 0.28;
  float edge = mix(0.74, 0.36, uClouds);
  return smoothstep(edge, edge + 0.24, n);
}
// Light and cover of the clouds in this direction, premultiplied.
vec4 cloudsAt(vec3 d) {
  if (uClouds <= 0.0 || d.y < 0.005) return vec4(0.0);
  vec2 p = d.xz / (d.y + 0.14) * 1.15;
  vec2 to = uTowards.xz / (abs(uTowards.y) + 0.35);
  float thick = cumulus(p);
  float s = max(dot(d, uTowards), 0.0);
  float shade = 0.0;
  for (int i = 1; i <= 5; i++) shade += cumulus(p + to * float(i) * 0.055) * (1.0 - float(i) * 0.12);
  float through = exp(-shade * 0.62);
  float power = uNight > 0.5 ? 0.12 : 1.0;
  vec3 sun = uSunTint * power * (0.95 + 1.6 * pow(s, 10.0)) * (0.12 + 0.95 * through);
  sun += uSunTint * power * 1.4 * pow(s, 14.0) * (1.0 - thick) * thick * 4.0;
  vec3 air = mix(uZenith, uHorizon, 0.55) * mix(0.95, 0.5, thick) + 0.02 * uHorizon;
  vec3 c = air + sun * 0.75;
  float a = thick * 0.96;
  // High thin streaks behind the heaps.
  vec2 q = p * vec2(0.35, 1.3);
  q = mat2(0.8, 0.6, -0.6, 0.8) * q;
  float wisp = smoothstep(0.5, 0.95, fbm(q * 1.1 + fbm(q * 0.6) * 1.8)) * 0.45 * smoothstep(0.0, 0.35, uClouds);
  vec3 high = mix(uHorizon, uSunTint * power, 0.55) * 1.05;
  vec4 back = vec4(high * wisp, wisp);
  vec4 o = vec4(c * a, a);
  o = o + back * (1.0 - o.a);
  // Distance dissolves them into the horizon.
  return o * smoothstep(0.015, 0.2, d.y);
}
`

const FROM_UV = /* glsl */`
vec3 fromPano(vec2 uv) {
  float lat = (uv.y - 0.5) * 3.14159265, lon = (uv.x - 0.5) * 6.2831853;
  return vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon));
}
`

const PANO = /* glsl */`
uniform vec3 uFloor;
${SKY_GLSL}${CLOUD_GLSL}${FROM_UV}
void main() {
  vec3 d = fromPano(vUv);
  vec3 c = skyBase(d);
  vec4 cloud = cloudsAt(d);
  c = c * (1.0 - cloud.a) + cloud.rgb;
  float s = dot(d, uTowards);
  c += uSunTint * (uNight > 0.5 ? 1.5 : 30.0) * smoothstep(cos(0.034), cos(0.026), s) * (1.0 - cloud.a);
  c = mix(uFloor, c, smoothstep(-0.04, 0.02, d.y));
  gl_FragColor = vec4(c, 1.0);
}`

// Only the upper half is stored, denser towards the horizon where clouds crowd.
const CLOUDS = /* glsl */`
${SKY_GLSL}${CLOUD_GLSL}
void main() {
  float lat = vUv.y * vUv.y * 1.5707963, lon = (vUv.x - 0.5) * 6.2831853;
  gl_FragColor = cloudsAt(vec3(cos(lat) * cos(lon), sin(lat), cos(lat) * sin(lon)));
}`

const DOME = /* glsl */`
uniform sampler2D tClouds;
uniform vec3 uFlat;
uniform float uAmount, uStars, uTime;
varying vec3 vDir;
${SKY_GLSL}
float hash31(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
vec3 stars(vec3 d) {
  vec3 sum = vec3(0.0);
  for (int k = 0; k < 2; k++) {
    float cells = k == 0 ? 90.0 : 190.0;
    vec3 p = d * cells, i = floor(p);
    float h = hash31(i + float(k) * 71.0);
    float keep = 1.0 - uStars * (k == 0 ? 0.025 : 0.05);
    if (h < keep) continue;
    vec3 at = i + 0.25 + 0.5 * vec3(hash31(i + 11.0), hash31(i + 23.0), hash31(i + 37.0));
    float m = (h - keep) / (1.0 - keep);
    float r = length(cross(normalize(at), d)) * cells;
    float beat = 0.8 + 0.2 * sin(uTime * (1.0 + 3.0 * m) + h * 900.0);
    vec3 tint = mix(vec3(1.0, 0.82, 0.62), vec3(0.7, 0.82, 1.0), hash31(i + 53.0));
    sum += tint * beat * (0.25 + 3.0 * m * m * m) * smoothstep(0.17, 0.0, r) * (k == 0 ? 1.6 : 0.7);
  }
  // A faint band of them across the sky.
  float band = exp(-pow(dot(d, normalize(vec3(0.5, 0.55, -0.65))) * 4.0, 2.0));
  float dust = vnoise(d.xz * 5.0 + d.y * 3.0) * 0.6 + vnoise(d.zx * 13.0 - d.y * 7.0) * 0.4;
  return sum + vec3(0.55, 0.62, 0.85) * band * dust * dust * 0.06 * uStars;
}
void main() {
  if (uAmount <= 0.0) { gl_FragColor = vec4(uFlat, 1.0); return; }
  vec3 d = normalize(vDir);
  vec3 c = skyBase(d);
  float up = max(d.y, 0.0);
  if (uStars > 0.0 && d.y > 0.0) c += stars(d) * smoothstep(0.02, 0.3, d.y) * smoothstep(0.35, 0.02, dot(c, vec3(0.333)));
  float s = dot(d, uTowards);
  if (uNight > 0.5) {
    // The moon: a disc with a few seas.
    float r = acos(clamp(s, -1.0, 1.0)) / 0.03;
    float seas = vnoise(d.xy * 70.0 + d.z * 40.0) * 0.6 + vnoise(d.yz * 150.0) * 0.4;
    c = mix(c, vec3(1.0, 0.95, 0.86) * (1.9 - 1.1 * smoothstep(0.35, 0.75, seas)), smoothstep(1.0, 0.94, r));
  } else c += uSunTint * uDisc * smoothstep(cos(0.024), cos(0.017), s);
  float lat = asin(clamp(up, 0.0, 1.0));
  vec4 cloud = textureLod(tClouds, vec2(atan(d.z, d.x) / 6.2831853 + 0.5, sqrt(lat / 1.5707963)), 0.0);
  c = c * (1.0 - cloud.a) + cloud.rgb;
  gl_FragColor = vec4(mix(uFlat, c, uAmount), 1.0);
}`

export interface SkyLight {
  /** Average light from above and from below, before `sky.ambient`. */
  above: THREE.Color
  below: THREE.Color
}

/** The panorama, the dome that shows it, and the light it gives. */
export class Sky {
  readonly dome: THREE.Mesh
  readonly hemisphere = new THREE.HemisphereLight()
  /** Towards the sun, or at night towards the moon. */
  readonly towards = new THREE.Vector3(0, 1, 0)
  readonly sunTint = new THREE.Color()
  sunPower = 0
  readonly light: SkyLight = { above: new THREE.Color(), below: new THREE.Color() }

  private readonly renderer: THREE.WebGLRenderer
  private readonly screen: Screen
  private readonly scene: THREE.Scene
  private readonly uniforms: Record<string, THREE.IUniform>
  private readonly pano: THREE.ShaderMaterial
  private readonly cloudMaterial: THREE.ShaderMaterial
  private readonly clouds: THREE.WebGLRenderTarget
  private environment: THREE.WebGLRenderTarget | null = null
  private readonly hdr: boolean
  private ambient = 1
  private baked = false

  constructor(renderer: THREE.WebGLRenderer, screen: Screen, scene: THREE.Scene, hdr: boolean, time: { value: number }) {
    this.renderer = renderer
    this.screen = screen
    this.scene = scene
    this.hdr = hdr
    this.uniforms = {
      uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() }, uSunTint: { value: this.sunTint },
      uTowards: { value: this.towards }, uDisc: { value: 60 }, uNight: { value: 0 }, uDusk: { value: 0 }, uClouds: { value: 0 },
      uFloor: { value: new THREE.Color() }, uFlat: { value: new THREE.Color() }, uAmount: { value: 0 }, uStars: { value: 0 },
      uTime: time, tClouds: { value: null },
    }
    this.pano = screenMaterial(PANO, this.uniforms)
    this.cloudMaterial = screenMaterial(CLOUDS, this.uniforms)
    this.clouds = makeTarget(hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, { wrapS: THREE.RepeatWrapping })
    this.uniforms.tClouds.value = this.clouds.texture
    this.dome = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1, 2),
      new THREE.ShaderMaterial({
        uniforms: this.uniforms,
        vertexShader: `varying vec3 vDir; void main() {
          vDir = position;
          vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
          gl_Position = p.xyww;
        }`,
        fragmentShader: `precision highp float;\n${DOME}`,
        side: THREE.BackSide,
        depthWrite: false,
      })
    )
    this.dome.frustumCulled = false
    // After everything solid, so that only the sky that shows is computed.
    this.dome.renderOrder = 1e6
  }

  setTheme(theme: HabitatTheme): void {
    const { sky } = theme
    const u = this.uniforms
    const night = sky.sunHeight < 0
    const height = THREE.MathUtils.degToRad(night ? THREE.MathUtils.clamp(-sky.sunHeight, 24, 60) : Math.max(sky.sunHeight, 2.5))
    const turn = THREE.MathUtils.degToRad(sky.sunTurn)
    this.towards.set(Math.sin(turn) * Math.cos(height), Math.sin(height), Math.cos(turn) * Math.cos(height))
    this.sunTint.set(sky.sunColor)
    // By night the same lamp is the moon: cooler and far weaker than the sun the theme names.
    if (night) this.sunTint.lerp(new THREE.Color('#9db8ff'), 0.7)
    this.sunPower = night ? Math.min(sky.sunPower * 0.5, 1.6) : sky.sunPower
    this.ambient = sky.ambient
    u.uZenith.value.set(sky.zenith)
    u.uHorizon.value.set(sky.horizon)
    u.uNight.value = night ? 1 : 0
    u.uDusk.value = night ? 0 : 1 - THREE.MathUtils.smoothstep(sky.sunHeight, 4, 30)
    u.uDisc.value = Math.min(60, 8 + sky.sunPower * 12)
    u.uClouds.value = sky.clouds
    u.uStars.value = sky.stars
    const middle = u.uZenith.value.clone().lerp(u.uHorizon.value, 0.5)
    const sun = this.sunTint.clone().multiplyScalar((this.sunPower * Math.sin(height)) / Math.PI)
    u.uFloor.value.set(theme.materials[theme.ground.material].color).multiply(sun.add(middle))
    this.measure()
    this.baked = false
  }

  /** The panorama read back, longitude across and latitude from straight down up; four numbers a pixel, without the disc of the sun, which is the directional light's part. */
  read(w: number, h: number): Float32Array {
    const target = makeTarget(this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType)
    target.setSize(w, h)
    this.screen.draw(this.pano, target)
    const data = this.hdr ? new Uint16Array(w * h * 4) : new Uint8Array(w * h * 4)
    this.renderer.readRenderTargetPixels(target, 0, 0, w, h, data)
    target.dispose()
    return Float32Array.from(data, (v) => Math.min(this.hdr ? THREE.DataUtils.fromHalfFloat(v) : v / 255, 4))
  }

  /** From a tiny copy of the panorama, so that the plain sky gives the same light as the full one. */
  private measure(): void {
    const w = 32, h = 16
    const data = this.read(w, h)
    const { above, below } = this.light
    const side = [above.setRGB(0, 0, 0), below.setRGB(0, 0, 0)]
    const total = [0, 0]
    for (let y = 0; y < h; y++) {
      const lat = ((y + 0.5) / h - 0.5) * Math.PI
      const which = lat > 0 ? 0 : 1
      const weight = Math.abs(Math.sin(lat)) * Math.cos(lat)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4
        side[which].r += data[i] * weight
        side[which].g += data[i + 1] * weight
        side[which].b += data[i + 2] * weight
        total[which] += weight
      }
    }
    side.forEach((color, i) => color.multiplyScalar(1 / total[i]))
    this.uniforms.uFlat.value.copy(this.uniforms.uZenith.value).lerp(this.uniforms.uHorizon.value, 0.5).lerp(above, 0.5)
  }

  private bake(): void {
    this.clouds.setSize(4096, 1024)
    this.screen.draw(this.cloudMaterial, this.clouds)
    if (this.hdr) {
      const pano = makeTarget(THREE.HalfFloatType, { wrapS: THREE.RepeatWrapping })
      pano.setSize(1024, 512)
      pano.texture.mapping = THREE.EquirectangularReflectionMapping
      this.screen.draw(this.pano, pano)
      const pmrem = new THREE.PMREMGenerator(this.renderer)
      this.environment?.dispose()
      this.environment = pmrem.fromEquirectangular(pano.texture)
      pmrem.dispose()
      pano.dispose()
    }
    this.baked = true
  }

  /** `amount` is how much of the high-range sky shows; the rest is one flat colour and an even light. */
  apply(amount: number): void {
    if (amount > 0 && !this.baked) this.bake()
    const image = this.environment !== null && amount > 0
    this.uniforms.uAmount.value = amount
    this.scene.environment = image ? this.environment!.texture : null
    this.scene.environmentIntensity = this.ambient * amount
    const { hemisphere, light } = this
    hemisphere.color.copy(light.above)
    hemisphere.groundColor.copy(light.below)
    hemisphere.intensity = Math.PI * this.ambient * (image ? 1 - amount : 1)
  }

  dispose(): void {
    this.scene.environment = null
    this.environment?.dispose()
    this.clouds.dispose()
    this.pano.dispose()
    this.cloudMaterial.dispose()
    this.dome.geometry.dispose()
    ;(this.dome.material as THREE.Material).dispose()
  }
}
