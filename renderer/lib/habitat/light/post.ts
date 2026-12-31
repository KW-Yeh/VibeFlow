import * as THREE from 'three'

import type { Look, ThemeStyle } from '../../../../packages/core/src/habitat-theme'
import { LIT_GLSL, makeTarget, NOISE_GLSL, Screen, screenMaterial, VIEW_GLSL, type ViewUniforms } from './screen'

/** The air: thins out with height, so that beams stay near the ground and the zenith stays clear. */
const AIR_GLSL = /* glsl */`
uniform float uAir, uAirFloor;
uniform vec3 uEye;
const float AIR_FALL = 0.11;
float airAt(float y) { return uAir * exp(-max(y - uAirFloor, 0.0) * AIR_FALL); }
// What is left of the light after \`far\` metres along \`dir\`.
float clearAir(vec3 dir, float far) {
  float k = dir.y * AIR_FALL;
  float path = abs(k * far) < 1e-3 ? far : (1.0 - exp(-clamp(k * far, -20.0, 20.0))) / k;
  return exp(-airAt(uEye.y) * path);
}
`

// The drawn scene. A pixel that is not a number is dropped here, before a blur can spread it.
const SCENE_GLSL = /* glsl */`
uniform sampler2D tScene;
vec3 sceneAt(vec2 uv) {
  vec3 c = textureLod(tScene, uv, 0.0).rgb;
  return any(isnan(c)) || any(isinf(c)) ? vec3(0.0) : c;
}
`

// Occlusion (alpha) and beams (rgb) share one half-size pass and its blur.
const NEAR_FAR = /* glsl */`
${VIEW_GLSL}${NOISE_GLSL}${LIT_GLSL}${AIR_GLSL}
uniform vec2 uHalf;
uniform highp sampler2D tSun;
uniform mat4 uSunMatrix;
uniform vec3 uSunDir, uSunColor, uAmbient, uAirColor;
uniform float uSunOn, uTime, uAoRadius;
#if LAMPS > 0
uniform vec4 uLampAt[LAMPS];      // w: range
uniform vec3 uLampColor[LAMPS];
uniform vec4 uLampAim[LAMPS];     // w: cosine of the cone, -2 all round
#endif
#if SHADED > 0
uniform highp sampler2D tLamp0;
uniform mat4 uLampMatrix0;
#endif
#if SHADED > 1
uniform highp sampler2D tLamp1;
uniform mat4 uLampMatrix1;
#endif

#ifdef AO
float occlusion(vec3 p, vec3 n, vec2 uv, float a, float b) {
  vec3 v = normalize(-p);
  float reach = min(uAoRadius * uLens.y / -p.z * 0.5, 0.16);
  float aspect = uLens.x / uLens.y;
  if (reach < 1.5 * uHalf.y) return 1.0;
  float seen = 0.0;
  for (int s = 0; s < 2; s++) {
    float phi = (float(s) + a) * 1.5707963;
    vec3 dir = vec3(cos(phi), sin(phi), 0.0);
    vec3 ortho = dir - dot(dir, v) * v;
    vec3 axis = normalize(cross(dir, v));
    vec3 flat3 = n - axis * dot(n, axis);
    float size = length(flat3);
    float cosN = clamp(dot(flat3, v) / size, -1.0, 1.0);
    float bend = sign(dot(ortho, flat3)) * acos(cosN);
    for (int side = 0; side < 2; side++) {
      float way = side == 0 ? 1.0 : -1.0;
      float low = cos(bend + way * 1.5707963), top = low;
      for (int i = 0; i < 5; i++) {
        float t = (float(i) + b) / 5.0;
        t = t * t + 0.02;
        vec2 at = uv + dir.xy * vec2(aspect, 1.0) * way * t * reach;
        if (any(lessThan(at, vec2(0.0))) || any(greaterThan(at, vec2(1.0)))) continue;
        vec3 d = viewAt(at, depthAt(at)) - p;
        float far = length(d);
        float weight = clamp(1.5 - 1.5 * far / uAoRadius, 0.0, 1.0);
        top = max(top, mix(low, dot(d / far, v), weight));
      }
      float h = way * acos(clamp(top, -1.0, 1.0));
      h = bend + clamp(h - bend, -1.5707963, 1.5707963);
      seen += size * (cosN + 2.0 * h * sin(bend) - cos(2.0 * h - bend)) * 0.25;
    }
  }
  return clamp(seen * 0.5, 0.0, 1.0);
}
#endif

#ifdef BEAMS
float phase(float c) {
  // Mostly forward, with a floor so that beams also show from the side.
  float g = 0.68;
  return 0.0796 * (0.55 * (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * c, 1.5) + 0.75);
}
vec3 beams(vec3 dir, float far, float jitter) {
  const int STEPS = 18;
  float end = min(far, 46.0);
  float stride = end / float(STEPS);
  float sunPhase = phase(dot(dir, uSunDir));
  vec3 sum = vec3(0.0);
  float left = 1.0;
  for (int i = 0; i < STEPS; i++) {
    vec3 p = uEye + dir * (float(i) + jitter) * stride;
    float thick = airAt(p.y);
    // Slow drifts of thicker and thinner air.
    thick *= 0.75 + 0.5 * (0.5 + 0.5 * sin(p.x * 0.55 + uTime * 0.11) * sin(p.z * 0.47 - uTime * 0.08 + 1.3 * sin(p.y * 0.6 + p.x * 0.21)));
    vec3 light = uAmbient * 0.6;
    if (uSunOn > 0.5) light += uSunColor * sunPhase * 3.2 * litAt(tSun, uSunMatrix, p);
#if LAMPS > 0
    for (int k = 0; k < LAMPS; k++) {
      vec3 to = uLampAt[k].xyz - p;
      float d2 = dot(to, to), reach = uLampAt[k].w;
      if (d2 > reach * reach) continue;
      float d = sqrt(d2);
      float window = 1.0 - pow(d / reach, 4.0);
      float power = window * window / max(d2, 0.09);
      float c = -dot(to, uLampAim[k].xyz) / d;
      float cone = uLampAim[k].w;
      if (cone > -1.5) power *= smoothstep(cone, cone + (1.0 - cone) * 0.45, c);
      if (power <= 0.0) continue;
      #if SHADED > 0
        if (k == 0) power *= litAt(tLamp0, uLampMatrix0, p);
      #endif
      #if SHADED > 1
        if (k == 1) power *= litAt(tLamp1, uLampMatrix1, p);
      #endif
      light += uLampColor[k] * power * 0.16;
    }
#endif
    float pass = exp(-thick * stride);
    sum += left * (1.0 - pass) * light;
    left *= pass;
  }
  // Past the last step the air is only as bright as the sky.
  float rest = clearAir(dir, far);
  sum += max(left - rest, 0.0) * uAmbient * 0.6;
  return sum * uAirColor;
}
#endif

void main() {
  float raw = textureLod(tDepth, vUv, 0.0).r;
  float z = toLinear(raw);
  vec3 p = viewAt(vUv, z);
  float a = grain(gl_FragCoord.xy), b = grain(gl_FragCoord.xy * 1.37 + vec2(61.7, 23.3));
  vec4 o = vec4(0.0, 0.0, 0.0, 1.0);
#ifdef AO
  if (raw < 1.0 && z < 90.0) {
    // Of the two neighbours on each axis, the one on the same surface.
    vec2 e = uHalf;
    float l = depthAt(vUv - vec2(e.x, 0.0)), r = depthAt(vUv + vec2(e.x, 0.0));
    float d = depthAt(vUv - vec2(0.0, e.y)), u = depthAt(vUv + vec2(0.0, e.y));
    vec3 dx = abs(l - z) < abs(r - z) ? p - viewAt(vUv - vec2(e.x, 0.0), l) : viewAt(vUv + vec2(e.x, 0.0), r) - p;
    vec3 dy = abs(d - z) < abs(u - z) ? p - viewAt(vUv - vec2(0.0, e.y), d) : viewAt(vUv + vec2(0.0, e.y), u) - p;
    vec3 n = normalize(cross(dx, dy));
    float seen = occlusion(p * 0.998, n, vUv, a, b);
    // Corners block the light of the sky, not the sun's: where the sun lands the dark lifts.
    vec3 wn = mat3(uCameraWorld) * n;
    float face = max(dot(wn, uSunDir), 0.0);
    if (uSunOn > 0.5 && face > 0.0) {
      vec3 world = (uCameraWorld * vec4(p, 1.0)).xyz + wn * 0.012;
      float direct = dot(uSunColor, vec3(0.333)) * face * 0.3183 * litAt(tSun, uSunMatrix, world);
      seen = mix(seen, 1.0, 0.55 * direct / (direct + dot(uAmbient, vec3(0.333)) + 0.02));
    }
    o.a = mix(seen, 1.0, smoothstep(50.0, 90.0, z));
  }
#endif
#ifdef BEAMS
  vec3 ray = mat3(uCameraWorld) * viewAt(vUv, 1.0);
  float stretch = length(ray);
  o.rgb = beams(ray / stretch, raw >= 1.0 ? 45.0 : z * stretch, a);
#endif
  gl_FragColor = o;
}`

const BLUR = /* glsl */`
uniform sampler2D tSource;
uniform vec2 uStep;
${VIEW_GLSL}
void main() {
  float z = depthAt(vUv);
  vec4 sum = textureLod(tSource, vUv, 0.0) * 0.2;
  float total = 0.2;
  for (int i = -4; i <= 4; i++) {
    if (i == 0) continue;
    vec2 at = vUv + uStep * float(i);
    float w = (0.2 - 0.035 * abs(float(i))) * max(0.0, 1.0 - abs(depthAt(at) - z) / (0.05 * z + 0.04));
    sum += textureLod(tSource, at, 0.0) * w;
    total += w;
  }
  gl_FragColor = sum / total;
}`

const COMPOSE = /* glsl */`
${SCENE_GLSL}
uniform sampler2D tNear;
uniform vec2 uHalf;
uniform float uAo;
${VIEW_GLSL}${AIR_GLSL}
void main() {
  vec3 c = sceneAt(vUv);
  float raw = textureLod(tDepth, vUv, 0.0).r;
  float z = toLinear(raw);
  // The four half-size texels around, those at another depth left out.
  vec2 g = vUv / uHalf - 0.5, f = fract(g);
  vec2 base = (floor(g) + 0.5) * uHalf;
  vec4 near = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 k = vec2(float(i & 1), float(i >> 1));
    vec2 at = base + k * uHalf;
    vec2 m = mix(1.0 - f, f, k);
    float w = m.x * m.y / (0.002 + abs(depthAt(at) - z) / z) + 1e-5;
    near += textureLod(tNear, at, 0.0) * w;
    total += w;
  }
  near /= total;
  // What glows is not darkened by its corners.
  float glow = smoothstep(1.5, 4.0, max(c.r, max(c.g, c.b)));
  float dark = mix(mix(1.0, near.a * near.a, uAo), 1.0, glow);
  c *= pow(vec3(dark), vec3(1.0, 1.04, 1.07));
  vec3 ray = mat3(uCameraWorld) * viewAt(vUv, 1.0);
  float stretch = length(ray);
  if (uAir > 0.0) c = c * clearAir(ray / stretch, raw >= 1.0 ? 45.0 : z * stretch) + near.rgb;
  gl_FragColor = vec4(c, 1.0);
}`

const SMEAR = /* glsl */`
${SCENE_GLSL}
uniform sampler2D tMoved;
uniform mat4 uBeforeFromView;
uniform float uShutter, uAspect;
uniform vec2 uFull;
${VIEW_GLSL}${NOISE_GLSL}
void main() {
  vec4 mark = textureLod(tMoved, vUv, 0.0);
  bool own = mark.a > 0.5;
  vec2 v;
  if (own) v = mark.xy / mark.a;
  else {
    vec4 was = uBeforeFromView * vec4(viewAt(vUv, min(depthAt(vUv), 200.0)), 1.0);
    v = vUv - (was.xy / was.w * 0.5 + 0.5);
  }
  v *= uShutter;
  float size = length(v * vec2(uAspect, 1.0));
  vec3 here = sceneAt(vUv);
  if (size < 0.75 * uFull.y) { gl_FragColor = vec4(here, 1.0); return; }
  v *= min(1.0, 0.07 / size);
  float jitter = grain(gl_FragCoord.xy);
  // A thing that moved shows where it has been; the camera's own turn spreads both ways.
  float from = own ? 0.0 : -0.5;
  vec3 sum = here * 0.5;
  float total = 0.5;
  for (int i = 0; i < 10; i++) {
    vec2 at = vUv + v * (from + (float(i) + jitter) / 10.0);
    // A still background must not take colour from what passes in front of it.
    float w = own || textureLod(tMoved, at, 0.0).a < 0.5 ? 1.0 : 0.0;
    // Hot pixels would leave dotted trails.
    vec3 c = min(sceneAt(at), vec3(24.0));
    sum += c * w;
    total += w;
  }
  gl_FragColor = vec4(sum / total, 1.0);
}`

/** Near and far go soft: every pixel gathers from those whose blur reaches it (after Gustafsson). */
const FOCUS = /* glsl */`
${SCENE_GLSL}
uniform float uFocus, uSharp, uAspect;
${VIEW_GLSL}${NOISE_GLSL}
// Radius of the blur, as a share of the picture's height.
float soft(float z) {
  float off = (z - uSharp) / max(z, 0.1);
  return clamp((abs(off) - 0.14) * 0.034, 0.0, off < 0.0 ? 0.009 : 0.011) * uFocus;
}
void main() {
  float z = min(depthAt(vUv), 300.0);
  float own = soft(z);
  vec3 sum = sceneAt(vUv);
  float total = 1.0;
  const float MOST = 0.011;
  float turn = grain(gl_FragCoord.xy) * 6.2831853;
  float widest = MOST * uFocus;
  for (int i = 0; i < 26; i++) {
    float r = sqrt((float(i) + 0.5) / 26.0) * widest, a = turn + float(i) * 2.39996323;
    vec2 at = vUv + vec2(cos(a) / uAspect, sin(a)) * r;
    float far = min(depthAt(at), 300.0), theirs = soft(far);
    // What lies behind a sharp edge does not run over it.
    if (far > z) theirs = min(theirs, own * 2.0);
    float m = smoothstep(r - 0.0012, r + 0.0012, theirs);
    sum += mix(sum / total, min(sceneAt(at), vec3(24.0)), m);
    total += 1.0;
  }
  gl_FragColor = vec4(sum / total, 1.0);
}`

const BRIGHT = /* glsl */`
${SCENE_GLSL}
uniform vec2 uTexel;
uniform float uKnee;
vec3 tap(vec2 o) {
  vec3 c = min(sceneAt(vUv + o * uTexel), vec3(40.0));
  float l = max(c.r, max(c.g, c.b));
  float over = l - uKnee;
  // Weighed down by its own brightness, so one hot pixel does not flash.
  return c * smoothstep(-0.15, 0.6, over) * max(over + 0.15, 0.0) / max(l, 1e-3) / (1.0 + l * 0.12);
}
void main() { gl_FragColor = vec4((tap(vec2(-1, -1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1)) + tap(vec2(1, 1))) * 0.25, 1.0); }`

const SHRINK = /* glsl */`
uniform sampler2D tSource;
uniform vec2 uTexel;
vec3 tap(vec2 o) { return textureLod(tSource, vUv + o * uTexel, 0.0).rgb; }
void main() { gl_FragColor = vec4(tap(vec2(0.0)) * 0.5 + (tap(vec2(-1, -1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1)) + tap(vec2(1, 1))) * 0.125, 1.0); }`

const GROW = /* glsl */`
uniform sampler2D tSource;
uniform vec2 uTexel;
vec3 tap(vec2 o) { return textureLod(tSource, vUv + o * uTexel, 0.0).rgb; }
void main() {
  gl_FragColor = vec4(((tap(vec2(-1, 0)) + tap(vec2(1, 0)) + tap(vec2(0, -1)) + tap(vec2(0, 1))) * 2.0
    + tap(vec2(-1, -1)) + tap(vec2(1, -1)) + tap(vec2(-1, 1)) + tap(vec2(1, 1))) / 12.0, 1.0);
}`

const FINISH = /* glsl */`
${SCENE_GLSL}
uniform sampler2D tBloom;
uniform vec3 uBalance, uShadowTint, uLightTint;
uniform float uExposure, uContrast, uSaturation, uVignette, uAspect, uBloom;
uniform vec2 uFull;
${NOISE_GLSL}
// Filmic curve fitted by Stephen Hill to the ACES reference transforms.
vec3 film(vec3 c) {
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  return clamp(mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c, 0.0, 1.0);
}
void main() {
  vec3 c = sceneAt(vUv);
  // A little sharpening gives back what the resolve and the enlarging took.
  vec3 round4 = sceneAt(vUv + vec2(uFull.x, 0.0)) + sceneAt(vUv - vec2(uFull.x, 0.0))
    + sceneAt(vUv + vec2(0.0, uFull.y)) + sceneAt(vUv - vec2(0.0, uFull.y));
  vec3 crisp = c - round4 * 0.25;
  c = max(c + clamp(crisp * 0.35, -0.06 * c - 0.002, 0.06 * c + 0.002), 0.0);
  c += textureLod(tBloom, vUv, 0.0).rgb * uBloom;
  c *= uBalance * uExposure;

  const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
  float l = dot(c, LUMA);
  c = max(mix(vec3(l), c, uSaturation), 0.0);
  // Contrast turns about middle grey, in stops.
  c = 0.18 * pow(c / 0.18 + 1e-5, vec3(uContrast));
  float tone = smoothstep(0.02, 0.9, dot(c, LUMA) / (dot(c, LUMA) + 0.25));
  c *= mix(uShadowTint, uLightTint, tone);
  vec2 q = (vUv - 0.5) * vec2(mix(1.0, uAspect, 0.35), 1.0);
  c *= mix(1.0, smoothstep(1.0, 0.25, length(q) * 1.05), uVignette);

  c = film(c * 1.35);
  c = mix(c * 12.92, 1.055 * pow(max(c, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  float n = hash21(gl_FragCoord.xy) + hash21(gl_FragCoord.xy + 71.3) - 1.0;
  gl_FragColor = vec4(c + n / 255.0, 1.0);
}`

export interface PostLights {
  sunMap: THREE.Texture | null
  sunMatrix: THREE.Matrix4
  sunDir: THREE.Vector3
  sunColor: THREE.Color
  ambient: THREE.Color
  time: number
}

const LEVELS = 5
const spot = new THREE.Vector3()
const NEUTRAL = new THREE.Color(1, 1, 1)
const luma = (c: THREE.Color) => c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722
/** The hue of a tint without its brightness. */
const tint = (hex: string, strength: number, out: THREE.Color): THREE.Color => {
  out.set(hex)
  return out.multiplyScalar(1 / Math.max(luma(out), 0.02)).lerp(NEUTRAL, 1 - strength)
}

/** Every pass between the drawn scene and the canvas. A pass at strength 0 is not run. */
export class Post {
  /** What the world is drawn into: multisampled colour with a depth the passes can read. */
  readonly scene: THREE.WebGLRenderTarget
  readonly moved: THREE.WebGLRenderTarget
  readonly view: ViewUniforms = {
    tDepth: { value: null }, uClip: { value: new THREE.Vector2(0.1, 100) },
    uLens: { value: new THREE.Vector4() }, uCameraWorld: { value: new THREE.Matrix4() },
  }
  private readonly screen: Screen
  private readonly renderer: THREE.WebGLRenderer
  private readonly half: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]
  private readonly full: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]
  private readonly bloom: THREE.WebGLRenderTarget[] = []
  private readonly uHalf = { value: new THREE.Vector2() }
  private readonly uFull = { value: new THREE.Vector2() }
  private readonly uAspect = { value: 1 }
  private readonly air = { uAir: { value: 0 }, uAirFloor: { value: 0 }, uEye: { value: new THREE.Vector3() } }
  private readonly near: THREE.ShaderMaterial
  private readonly blur: THREE.ShaderMaterial
  private readonly compose: THREE.ShaderMaterial
  private readonly smear: THREE.ShaderMaterial
  private readonly focus: THREE.ShaderMaterial
  private readonly bright: THREE.ShaderMaterial
  private readonly shrink: THREE.ShaderMaterial
  private readonly grow: THREE.ShaderMaterial
  private readonly finish: THREE.ShaderMaterial
  private ao = 0
  /** The middle of the scene, which stays sharp. */
  private readonly middle = new THREE.Vector3()

  constructor(renderer: THREE.WebGLRenderer, screen: Screen, hdr: boolean) {
    this.renderer = renderer
    this.screen = screen
    const type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType
    const depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType)
    this.scene = makeTarget(type, { depthBuffer: true, depthTexture, samples: Math.min(4, renderer.capabilities.maxSamples) })
    this.view.tDepth.value = depthTexture
    this.half = [makeTarget(type), makeTarget(type)]
    this.full = [makeTarget(type), makeTarget(type)]
    this.moved = makeTarget(type, { depthBuffer: true })
    for (let i = 0; i < LEVELS; i++) this.bloom.push(makeTarget(type))

    const { view, uHalf, uFull, uAspect, air } = this
    this.near = screenMaterial(NEAR_FAR, {
      ...view, ...air, uHalf, tSun: { value: null }, uSunMatrix: { value: new THREE.Matrix4() }, uSunDir: { value: new THREE.Vector3() },
      uSunColor: { value: new THREE.Color() }, uAmbient: { value: new THREE.Color() }, uAirColor: { value: new THREE.Color() },
      uSunOn: { value: 0 }, uTime: { value: 0 }, uAoRadius: { value: 1.1 },
      uLampAt: { value: [] }, uLampColor: { value: [] }, uLampAim: { value: [] },
      tLamp0: { value: null }, uLampMatrix0: { value: new THREE.Matrix4() }, tLamp1: { value: null }, uLampMatrix1: { value: new THREE.Matrix4() },
    }, { defines: { LAMPS: 0, SHADED: 0 } })
    this.blur = screenMaterial(BLUR, { ...view, tSource: { value: null }, uStep: { value: new THREE.Vector2() } })
    this.compose = screenMaterial(COMPOSE, { ...view, ...air, uHalf, tScene: { value: this.scene.texture }, tNear: { value: this.half[0].texture }, uAo: { value: 0 } })
    this.smear = screenMaterial(SMEAR, { ...view, uFull, uAspect, tScene: { value: null }, tMoved: { value: this.moved.texture }, uBeforeFromView: { value: new THREE.Matrix4() }, uShutter: { value: 1 } })
    this.focus = screenMaterial(FOCUS, { ...view, uAspect, tScene: { value: null }, uFocus: { value: 0 }, uSharp: { value: 10 } })
    const texel = () => ({ tSource: { value: null as THREE.Texture | null }, uTexel: { value: new THREE.Vector2() } })
    this.bright = screenMaterial(BRIGHT, { tScene: { value: null }, uTexel: { value: new THREE.Vector2() }, uKnee: { value: hdr ? 1.15 : 0.9 } })
    this.shrink = screenMaterial(SHRINK, texel())
    this.grow = screenMaterial(GROW, texel(), { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true })
    this.finish = screenMaterial(FINISH, {
      uFull, uAspect, tScene: { value: null }, tBloom: { value: this.bloom[0].texture }, uBloom: { value: 0.16 },
      uBalance: { value: new THREE.Color() }, uShadowTint: { value: new THREE.Color() }, uLightTint: { value: new THREE.Color() },
      uExposure: { value: 1 }, uContrast: { value: 1 }, uSaturation: { value: 1 }, uVignette: { value: 0 },
    })
  }

  resize(width: number, height: number): void {
    this.scene.setSize(width, height)
    for (const target of this.full) target.setSize(width, height)
    const w = Math.ceil(width / 2), h = Math.ceil(height / 2)
    for (const target of this.half) target.setSize(w, h)
    this.moved.setSize(w, h)
    this.bloom.forEach((target, i) => target.setSize(Math.max(1, width >> (i + 2)), Math.max(1, height >> (i + 2))))
    this.uHalf.value.set(1 / w, 1 / h)
    this.uFull.value.set(1 / width, 1 / height)
    this.uAspect.value = width / height
  }

  setLook(look: Look, style: ThemeStyle): void {
    this.ao = look.ao
    const { density } = style.air
    // Squared: thin air is where most scenes live.
    this.air.uAir.value = look.volumetric * (0.005 + 0.07 * density * density) * Math.min(1, density * 8)
    this.near.uniforms.uAirColor.value.set(style.air.color)
    this.focus.uniforms.uFocus.value = style.effects?.focus ?? 0
    const u = this.finish.uniforms
    u.uBloom.value = (style.effects?.bloom ?? 0.3) * 0.533
    const { grade } = style
    const g = look.grade
    u.uExposure.value = Math.pow(grade.exposure, g)
    const t = grade.temperature * g
    u.uBalance.value.setRGB(1 + 0.28 * t, 1 + 0.03 * t, 1 - 0.3 * t)
    u.uBalance.value.multiplyScalar(1 / luma(u.uBalance.value))
    u.uContrast.value = THREE.MathUtils.lerp(1, grade.contrast, g)
    u.uSaturation.value = THREE.MathUtils.lerp(1, grade.saturation, g)
    u.uVignette.value = grade.vignette * g
    tint(grade.shadows, 0.35 * g, u.uShadowTint.value)
    tint(grade.highlights, 0.35 * g, u.uLightTint.value)
  }

  setMiddle(at: readonly [number, number, number]): void { this.middle.set(...at) }

  /** The first `shaded` lamps cast shadows. */
  setLamps(lamps: readonly (THREE.PointLight | THREE.SpotLight)[], shaded: number): void {
    const u = this.near.uniforms
    u.uLampAt.value = lamps.map((lamp) => new THREE.Vector4(lamp.position.x, lamp.position.y, lamp.position.z, lamp.distance))
    u.uLampColor.value = lamps.map((lamp) => lamp.color.clone().multiplyScalar(lamp.intensity))
    u.uLampAim.value = lamps.map((lamp) => {
      if (!(lamp instanceof THREE.SpotLight)) return new THREE.Vector4(0, -1, 0, -2)
      const aim = lamp.target.position.clone().sub(lamp.position).normalize()
      return new THREE.Vector4(aim.x, aim.y, aim.z, Math.cos(lamp.angle))
    })
    this.near.defines.LAMPS = lamps.length
    this.near.defines.SHADED = shaded
    this.near.needsUpdate = true
  }

  setFloor(floor: number): void { this.air.uAirFloor.value = floor }

  setCamera(camera: THREE.PerspectiveCamera): void {
    const p = camera.projectionMatrix.elements
    this.view.uClip.value.set(camera.near, camera.far)
    this.view.uLens.value.set(p[0], p[5], p[8], p[9])
    this.view.uCameraWorld.value.copy(camera.matrixWorld)
    this.air.uEye.value.setFromMatrixPosition(camera.matrixWorld)
    this.focus.uniforms.uSharp.value = Math.max(0.5, -spot.copy(this.middle).applyMatrix4(camera.matrixWorldInverse).z)
  }

  /** `before` takes a point in view space to where it stood on the last frame's screen; null leaves motion out. */
  run(lights: PostLights, lampShadows: readonly THREE.LightShadow[], particles: THREE.Scene | null, camera: THREE.Camera, before: THREE.Matrix4 | null, shutter: number): void {
    const { renderer, screen, full, half } = this
    const ao = this.ao > 0, beams = this.air.uAir.value > 0
    let image = this.scene
    if (ao || beams) {
      const { near, blur } = this
      const defines = near.defines
      if (('AO' in defines) !== ao || ('BEAMS' in defines) !== beams) {
        if (ao) defines.AO = ''; else delete defines.AO
        if (beams) defines.BEAMS = ''; else delete defines.BEAMS
        near.needsUpdate = true
      }
      const u = near.uniforms
      u.tSun.value = lights.sunMap
      u.uSunOn.value = lights.sunMap ? 1 : 0
      u.uSunMatrix.value.copy(lights.sunMatrix)
      u.uSunDir.value.copy(lights.sunDir)
      u.uSunColor.value.copy(lights.sunColor)
      u.uAmbient.value.copy(lights.ambient)
      u.uTime.value = lights.time
      lampShadows.forEach((shadow, i) => {
        u[`tLamp${i}`].value = shadow.map?.depthTexture ?? null
        u[`uLampMatrix${i}`].value.copy(shadow.matrix)
      })
      screen.draw(near, half[0])
      blur.uniforms.tSource.value = half[0].texture
      blur.uniforms.uStep.value.set(this.uHalf.value.x, 0)
      screen.draw(blur, half[1])
      blur.uniforms.tSource.value = half[1].texture
      blur.uniforms.uStep.value.set(0, this.uHalf.value.y)
      screen.draw(blur, half[0])
    }
    if (ao || beams || particles) {
      this.compose.uniforms.uAo.value = this.ao
      // With neither, the pass only copies: the scene's own target cannot be drawn on while its depth is read.
      if (!ao && !beams) this.clearHalf()
      screen.draw(this.compose, full[0])
      image = full[0]
    }
    if (particles) {
      const autoClear = renderer.autoClear
      renderer.autoClear = false
      renderer.setRenderTarget(full[0])
      renderer.render(particles, camera)
      renderer.autoClear = autoClear
    }
    if (before) {
      const next = image === full[0] ? full[1] : full[0]
      const u = this.smear.uniforms
      u.tScene.value = image.texture
      u.uBeforeFromView.value.copy(before)
      u.uShutter.value = shutter
      screen.draw(this.smear, next)
      image = next
    }
    if (this.focus.uniforms.uFocus.value > 0) {
      const next = image === full[0] ? full[1] : full[0]
      this.focus.uniforms.tScene.value = image.texture
      screen.draw(this.focus, next)
      image = next
    }
    this.drawBloom(image.texture)
    this.finish.uniforms.tScene.value = image.texture
    screen.draw(this.finish, null)
  }

  private clearHalf(): void {
    const { renderer } = this
    const color = renderer.getClearColor(new THREE.Color()), alpha = renderer.getClearAlpha()
    renderer.setRenderTarget(this.half[0])
    renderer.setClearColor(0, 1)
    renderer.clear()
    renderer.setClearColor(color, alpha)
  }

  private drawBloom(source: THREE.Texture): void {
    const { screen, bloom, bright, shrink, grow } = this
    bright.uniforms.tScene.value = source
    bright.uniforms.uTexel.value.copy(this.uFull.value)
    screen.draw(bright, bloom[0])
    for (let i = 1; i < LEVELS; i++) {
      shrink.uniforms.tSource.value = bloom[i - 1].texture
      shrink.uniforms.uTexel.value.set(1 / bloom[i - 1].width, 1 / bloom[i - 1].height)
      screen.draw(shrink, bloom[i])
    }
    for (let i = LEVELS - 1; i > 0; i--) {
      grow.uniforms.tSource.value = bloom[i].texture
      grow.uniforms.uTexel.value.set(1 / bloom[i].width, 1 / bloom[i].height)
      screen.draw(grow, bloom[i - 1], true)
    }
  }

  dispose(): void {
    this.scene.depthTexture?.dispose()
    for (const target of [this.scene, this.moved, ...this.half, ...this.full, ...this.bloom]) target.dispose()
    for (const material of [this.near, this.blur, this.compose, this.smear, this.focus, this.bright, this.shrink, this.grow, this.finish]) material.dispose()
  }
}
