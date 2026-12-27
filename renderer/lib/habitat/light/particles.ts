import * as THREE from 'three'

import type { ParticleKind, ThemeParticles } from '../../../../packages/core/src/habitat-theme'
import { LIT_GLSL, NOISE_GLSL, VIEW_GLSL, type ViewUniforms } from './screen'

/** How each kind moves, and what it is cut out of, as the shader's defines. */
const KINDS: Record<ParticleKind, { move: 'DRIFT' | 'FALL' | 'STREAK' | 'RISE' | 'BURST'; card?: 'LEAF' | 'PETAL'; quad?: number }> = {
  pollen: { move: 'DRIFT', quad: 1.6 },
  dust: { move: 'DRIFT' },
  fireflies: { move: 'DRIFT', quad: 9 },
  leaves: { move: 'FALL', card: 'LEAF' },
  petals: { move: 'FALL', card: 'PETAL' },
  snow: { move: 'FALL' },
  rain: { move: 'STREAK' },
  steam: { move: 'RISE' },
  sparks: { move: 'BURST' },
}

const VERTEX = /* glsl */`
precision highp float;
attribute vec4 seed;
uniform vec3 uCentre, uArea, uTint, uSunDir, uSunColor, uAmbient;
uniform vec2 uDrift, uWind;
uniform float uTime, uSize, uSpeed, uPixel, uHasShadow;
uniform highp sampler2D tShadow;
uniform mat4 uShadowMatrix;
varying vec2 vAt;
varying vec4 vColor;
varying vec3 vSeed;
varying float vZ;
varying float vSoft;
${LIT_GLSL}
mat3 spin(vec3 a) {
  vec3 s = sin(a), c = cos(a);
  return mat3(c.y * c.z, c.y * s.z, -s.y, s.x * s.y * c.z - c.x * s.z, s.x * s.y * s.z + c.x * c.z, s.x * c.y, c.x * s.y * c.z + s.x * s.z, c.x * s.y * s.z - s.x * c.z, c.x * c.y);
}
void main() {
  vec3 half3 = uArea * 0.5;
  vec3 p = (seed.xyz - 0.5) * uArea;
  float t = uTime, phase = seed.w * 6.2831853;
  float size = uSize * (0.6 + 0.8 * fract(seed.w * 7.13));
  float alpha = 1.0;
  vec3 streak = vec3(0.0);
  vec3 light = vec3(0.0);
  bool facing = true;
  vec2 quad = position.xy;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

#ifdef DRIFT
  float rate = 0.25 + uSpeed;
  #ifdef FIREFLIES
    vec3 roam = vec3(1.0, 0.45, 1.0);
    p += roam * vec3(sin(t * rate * 0.7 + phase) + 0.5 * sin(t * rate * 1.7 + phase * 3.0), sin(t * rate * 0.9 + phase * 2.0), cos(t * rate * 0.6 + phase * 1.7) + 0.5 * sin(t * rate * 1.9 + phase));
  #else
    p += 0.35 * vec3(sin(t * rate * 0.5 + phase) + 0.4 * sin(t * rate * 1.3 + phase * 5.0), sin(t * rate * 0.37 + phase * 3.0), cos(t * rate * 0.43 + phase * 2.0));
    p.xz += uDrift * uSpeed * (0.25 + 0.3 * seed.y);
  #endif
  p = mod(p + half3, uArea) - half3;
#endif

#ifdef FALL
  #ifdef SNOW
    float pace = (0.35 + 1.1 * uSpeed) * (0.7 + 0.6 * seed.w);
    vec2 sway = vec2(sin(t * 0.9 + phase), cos(t * 0.7 + phase * 2.0)) * 0.28;
    float gust = 0.7;
  #else
    float pace = (0.18 + 0.75 * uSpeed) * (0.7 + 0.6 * seed.w);
    // A flat thing falls in swoops: fast on the edge, slow on the face.
    float swing = t * (0.9 + seed.w) + phase;
    vec2 sway = vec2(cos(phase), sin(phase)) * sin(swing) * 0.45;
    p.y += 0.12 * cos(swing * 2.0);
    float gust = 1.0;
  #endif
  p.y -= t * pace;
  p.xz += sway + uDrift * gust * (0.6 + 0.5 * seed.w);
  p = mod(p + half3, uArea) - half3;
#endif

#ifdef STREAK
  vec3 v = vec3(uWind.x * 1.6, -(6.0 + 5.0 * uSpeed) * (0.85 + 0.3 * seed.w), uWind.y * 1.6);
  p.y += v.y * t;
  p.xz += uDrift * 1.6;
  p = mod(p + half3, uArea) - half3;
  streak = v * 0.035;
#endif

#ifdef RISE
  float life = fract(t * (0.08 + 0.22 * uSpeed) * (0.8 + 0.4 * seed.w) + seed.w * 13.7);
  p.y = -half3.y + uArea.y * (0.02 + 0.98 * pow(life, 0.85));
  // From a spout, widening as it climbs.
  p.xz *= 0.2 + 0.8 * life;
  p.xz += 0.12 * uArea.y * life * vec2(sin(life * 5.0 + phase + t * 0.3), cos(life * 4.0 + phase * 2.0)) + uWind * life * life * uArea.y * 0.35;
  size *= 0.7 + 2.6 * life;
  alpha = smoothstep(0.0, 0.12, life) * pow(1.0 - life, 1.4) * 0.34;
#endif

#ifdef BURST
  float cycle = t * (0.35 + 0.9 * uSpeed) * (0.7 + 0.6 * seed.w) + seed.w * 31.0;
  float life = fract(cycle);
  // Another direction every time it is thrown.
  vec3 r = fract(vec3(0.7548, 0.5698, 0.3247) * floor(cycle) + seed.xyz);
  float span = 1.1;
  float a = r.x * 6.2831853;
  // Thrown just hard enough to reach the top of the box.
  float lift = (sqrt(2.0 * 9.8 * uArea.y) * (0.45 + 0.55 * r.y));
  vec3 v = vec3(cos(a) * half3.x * (0.3 + 0.9 * r.z) / span, lift, sin(a) * half3.z * (0.3 + 0.9 * r.z) / span);
  float since = life * span;
  p = vec3(p.x * 0.12, -half3.y, p.z * 0.12) + v * since - vec3(0.0, 4.9 * since * since, 0.0);
  v.y -= 9.8 * since;
  streak = v * 0.03;
  alpha = 1.0 - smoothstep(0.55, 1.0, life);
  if (p.y < -half3.y) alpha = 0.0;
  light = mix(vec3(1.0, 0.85, 0.6), uTint, smoothstep(0.0, 0.5, life)) * mix(14.0, 3.0, life);
#endif

#if defined(DRIFT) || defined(FALL) || defined(STREAK)
  // What leaves the box fades out before it comes back on the other side.
  vec3 rim = smoothstep(vec3(1.0), vec3(0.86), abs(p) / half3);
  alpha *= rim.x * rim.y * rim.z;
#endif

  vec3 world = uCentre + p;
  float sun = uHasShadow > 0.5 ? litAt(tShadow, uShadowMatrix, world) : 1.0;
  vec3 toEye = normalize(cameraPosition - world);
  float s = max(dot(-toEye, uSunDir), 0.0);

#ifdef CARD
  mat3 turn = spin(vec3(t * (1.1 + seed.x) + phase, phase * 3.0 + t * 0.5, t * (0.7 + seed.y) + phase * 2.0));
  right = turn[0]; up = turn[1];
  vec3 n = turn[2];
  float face = dot(n, uSunDir);
  bool same = face * dot(n, toEye) > 0.0;
  // Lit on the near side, or glowing through from the far one.
  light = uTint * (0.75 + 0.5 * seed.z) * (uAmbient + uSunColor * sun * abs(face) * (same ? 0.32 : 0.24));
#endif
#ifdef SNOW
  light = uTint * (uAmbient * 1.1 + uSunColor * sun * 0.25);
  alpha *= 0.95;
#endif
#ifdef STREAK
  light = uTint * (uAmbient * 0.9 + uSunColor * sun * (0.05 + 0.4 * pow(s, 8.0)));
  alpha *= 0.4;
#endif
#ifdef RISE
  light = uTint * (uAmbient * 0.9 + uSunColor * sun * (0.12 + 0.35 * pow(s, 4.0)));
#endif
#ifdef POLLEN
  float glint = 0.7 + 0.3 * sin(t * 1.7 + phase * 5.0);
  light = uTint * glint * (uAmbient * 0.7 + uSunColor * sun * (0.22 + 1.5 * pow(s, 6.0)));
  alpha *= 0.85;
#endif
#ifdef DUST
  light = uTint * (uAmbient * 0.35 + uSunColor * sun * (0.4 + 1.6 * pow(s, 4.0)));
  alpha *= 0.6;
#endif
#ifdef FIREFLIES
  float beat = pow(0.5 + 0.5 * sin(t * (0.8 + 0.9 * seed.w) + phase * 7.0), 3.0);
  light = uTint * (0.08 + beat) * 7.0;
#endif

  vec4 view = viewMatrix * vec4(world, 1.0);
  float far = max(-view.z, 0.01);
  size *= QUAD;
  // Never thinner than a pixel: it dims instead, or it would flicker.
  float thin = far * uPixel * 1.4;
#ifdef FIREFLIES
  thin *= 3.0;
#endif
  float wide = size;
#if defined(STREAK) || defined(BURST)
  wide = size * 0.5;
#endif
  float grown = max(wide, thin);
  alpha *= min(1.0, wide / grown * 1.25);
  vec3 offset;
#if defined(STREAK) || defined(BURST)
  vec3 along = streak + normalize(streak) * size;
  vec3 side = normalize(cross(along, cameraPosition - world)) * grown;
  offset = along * quad.y + side * quad.x;
#elif defined(CARD)
  offset = (right * quad.x + up * quad.y) * max(size, thin);
#else
  offset = (right * quad.x + up * quad.y) * grown;
#endif
  alpha *= smoothstep(0.15, 0.9, far);
  view = viewMatrix * vec4(world + offset, 1.0);
  vZ = -view.z;
  vAt = quad * 2.0;
  vSeed = seed.xyz;
  vSoft = max(grown * 0.5, 0.01);
  vColor = vec4(light, alpha);
  gl_Position = projectionMatrix * view;
}
`

const FRAGMENT = /* glsl */`
precision highp float;
varying vec2 vAt;
varying vec4 vColor;
varying vec3 vSeed;
varying float vZ;
varying float vSoft;
uniform vec2 uScreen;
uniform float uTime;
${VIEW_GLSL}${NOISE_GLSL}
void main() {
  float clear = clamp((depthAt(gl_FragCoord.xy * uScreen) - vZ) / vSoft, 0.0, 1.0);
  float r = length(vAt);
  vec3 c = vColor.rgb;
  float a = 0.0, solid = 1.0;
#if defined(LEAF)
  // A pointed blade with a stalk and a rib.
  float y = vAt.y * 0.5 + 0.5;
  float w = 0.52 * sin(pow(clamp(y * 1.12 - 0.1, 0.0, 1.0), 0.75) * 3.14159) + 0.035;
  float edge = max(fwidth(vAt.x), 0.02);
  a = smoothstep(w, w - edge, abs(vAt.x)) * step(abs(vAt.y), 0.98);
  c *= 1.0 - 0.35 * smoothstep(0.05, 0.0, abs(vAt.x)) - 0.12 * smoothstep(0.3, 0.0, abs(fract((y - abs(vAt.x) * 0.5) * 7.0) - 0.5));
  c = mix(c, c * vec3(1.25, 0.72, 0.45), vSeed.x * 0.8);
#elif defined(PETAL)
  float notch = 0.16 * smoothstep(0.35, 0.0, abs(vAt.x)) * step(0.0, vAt.y);
  float e = length(vec2(vAt.x * (1.45 - 0.35 * vAt.y), vAt.y)) + notch;
  a = smoothstep(0.95, 0.95 - max(fwidth(e), 0.03), e);
  c *= mix(vec3(1.0, 0.72, 0.8), vec3(1.06), smoothstep(-1.0, 0.4, vAt.y));
#elif defined(FIREFLIES)
  float core = smoothstep(0.16, 0.04, r);
  a = core + 0.09 * pow(max(1.0 - r, 0.0), 3.0);
  c = mix(c, c * 0.5 + dot(c, vec3(0.5)), core * 0.7);
  solid = 0.0;
#elif defined(POLLEN)
  a = 0.75 * smoothstep(0.65, 0.2, r) + 0.25 * max(1.0 - r, 0.0);
  solid = 0.35;
#elif defined(RISE)
  float n = vnoise(vAt * 1.6 + vSeed.xy * 40.0 + vec2(0.0, -uTime * 0.35)) * 0.6 + vnoise(vAt * 3.7 + vSeed.yz * 60.0 - vec2(0.0, uTime * 0.6)) * 0.4;
  a = smoothstep(1.0, 0.1, r + (n - 0.5) * 0.9) * smoothstep(1.0, 0.75, r);
#elif defined(STREAK) || defined(BURST)
  a = smoothstep(1.0, 0.2, abs(vAt.x)) * smoothstep(1.0, 0.4, abs(vAt.y));
  #ifdef BURST
    a *= 0.35 + 0.65 * smoothstep(-1.0, 0.8, vAt.y);
    solid = 0.0;
  #else
    solid = 0.5;
  #endif
#else
  a = smoothstep(1.0, 0.25, r);
  #ifdef DUST
    solid = 0.15;
  #endif
#endif
  a *= vColor.a * clear;
  if (a < 0.003) discard;
  gl_FragColor = vec4(c * a, a * solid);
}
`

export interface ParticleLight {
  [name: string]: THREE.IUniform
  uAmbient: { value: THREE.Color }
  tShadow: { value: THREE.Texture | null }
  uShadowMatrix: { value: THREE.Matrix4 }
  uHasShadow: { value: number }
  /** Metres one pixel covers one metre away. */
  uPixel: { value: number }
  uScreen: { value: THREE.Vector2 }
}

/** Every set is one instanced draw, moved entirely on the GPU; it is drawn over the finished picture. */
export class Particles {
  readonly scene = new THREE.Scene()
  private readonly sets: { mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>; count: number }[] = []
  private readonly uniforms: Record<string, THREE.IUniform>
  private amount = 0

  constructor(shared: Record<string, THREE.IUniform>, view: ViewUniforms, light: ParticleLight) {
    this.uniforms = { ...shared, ...view, ...light }
    this.scene.matrixWorldAutoUpdate = false
  }

  get empty(): boolean {
    return this.amount === 0 || this.sets.length === 0
  }

  setTheme(sets: readonly ThemeParticles[]): void {
    this.clear()
    sets.forEach((set, number) => {
      if (set.count === 0) return
      const kind = KINDS[set.kind]
      const geometry = new THREE.InstancedBufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3))
      geometry.setIndex([0, 1, 2, 0, 2, 3])
      const seeds = new Float32Array(set.count * 4)
      let state = 7919 * (number + 1)
      for (let i = 0; i < seeds.length; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        seeds[i] = state / 4294967296
      }
      geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4))
      const defines: Record<string, string> = { [kind.move]: '', [set.kind.toUpperCase()]: '', QUAD: (kind.quad ?? 1).toFixed(2) }
      if (kind.card) Object.assign(defines, { CARD: '', [kind.card]: '' })
      const material = new THREE.ShaderMaterial({
        defines, vertexShader: VERTEX, fragmentShader: FRAGMENT,
        uniforms: {
          ...this.uniforms,
          uCentre: { value: new THREE.Vector3(...set.at) }, uArea: { value: new THREE.Vector3(...set.area).max(new THREE.Vector3(0.01, 0.01, 0.01)) },
          uTint: { value: new THREE.Color(set.color) }, uSize: { value: set.size }, uSpeed: { value: set.speed ?? 0.4 },
        },
        transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide,
        blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      })
      const mesh = new THREE.Mesh(geometry, material)
      mesh.frustumCulled = false
      this.scene.add(mesh)
      this.sets.push({ mesh, count: set.count })
    })
    this.setAmount(this.amount)
  }

  setAmount(amount: number): void {
    this.amount = amount
    for (const { mesh, count } of this.sets) mesh.geometry.instanceCount = Math.ceil(count * amount)
  }

  clear(): void {
    for (const { mesh } of this.sets) {
      mesh.geometry.dispose()
      mesh.material.dispose()
      this.scene.remove(mesh)
    }
    this.sets.length = 0
  }
}
