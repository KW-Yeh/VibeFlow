import * as THREE from 'three'

import type { ThemeSkin, Vec3 } from '../../../../packages/core/src/habitat-theme'
import type { Stuff } from './buffer'
import type { Chart } from './rings'

/*
 * The close detail of a body of rings, which its points are too far apart to carry: a picture of its own laid out
 * over its charts, and hair that is combed. `combed` is pure. The picture is painted once by the graphics card, the
 * first time the body is drawn, so nothing of it is shipped.
 */

const sub = (a: ArrayLike<number>, b: ArrayLike<number>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const flip = (v: Vec3): Vec3 => [-v[0], v[1], v[2]]
const both = <T extends { at: Vec3; to?: Vec3; mirror?: boolean }>(list: T[] | undefined): T[] =>
  (list ?? []).flatMap((one) => (one.mirror ? [one, { ...one, at: flip(one.at), ...(one.to ? { to: flip(one.to) } : {}) }] : [one]))

/** Where no stroke of the comb comes near: back and down, half lying. */
const DOWN = [0, -0.8, -0.6]

/** For each point: the way its hair lies along the skin, 0 (upright) to 1 (flat) long, and how long it is beside the coat's own length. */
export function combed(coat: NonNullable<ThemeSkin['coat']>, position: ArrayLike<number>, normal: ArrayLike<number>): { lie: Float32Array; length: Float32Array } {
  const strokes = both(coat.comb).map((s) => {
    const run = sub(s.to, s.at), long = Math.hypot(...run) || 1
    return { ...s, run, way: run.map((v) => v / long), square: long * long }
  })
  const count = position.length / 3, lie = new Float32Array(count * 3), length = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const p = [position[i * 3], position[i * 3 + 1], position[i * 3 + 2]], n = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]]
    let sum = 0.004, long = sum, flat = sum * 0.9
    const way = DOWN.map((v) => v * sum)
    for (const s of strokes) {
      const off = sub(p, s.at), t = Math.min(1, Math.max(0, dot(off, s.run) / s.square))
      const d = Math.hypot(off[0] - s.run[0] * t, off[1] - s.run[1] * t, off[2] - s.run[2] * t) / s.reach
      const w = Math.exp(-2 * d * d)
      if (w < 1e-5) continue
      sum += w; long += w * (s.length ?? 1); flat += w * (s.lay ?? 0.5)
      for (let k = 0; k < 3; k++) way[k] += s.way[k] * w
    }
    const up = dot(way, n), along = way.map((v, k) => v - n[k] * up), size = Math.hypot(...along)
    // Where the hair would point straight out, or two ways meet, it stands up.
    const k = size > 1e-9 ? (flat / sum) * Math.min(1, size / sum / 0.35) / size : 0
    for (let j = 0; j < 3; j++) lie[i * 3 + j] = along[j] * k
    length[i] = long / sum
  }
  return { lie, length }
}

const PICTURE = 2048
/** Texels of a chart's edge drawn on beyond it, so that smaller copies of the picture do not take in what lies outside. */
const EDGE = 10
/** Texels a stroke takes up in the list handed to the graphics card. */
const WIDE = 5

const light = (c: number) => Math.pow(c / 255, 2.2)

/** What each stroke of paint is, for the shader: an ellipsoid of `paint` or a line of `marks`. */
function strokesOf(skin: ThemeSkin, stuff: (name: string) => Stuff): THREE.DataTexture {
  const rows: number[][] = []
  for (const s of both(skin.paint)) {
    const m = stuff(s.material)
    rows.push([...s.at, 0, ...s.size.map((v) => v / 2), 0.16, ...m.a.slice(0, 3).map(light), 1, ...m.b.slice(0, 3).map(light), 1, 1, 0, 0, 0])
  }
  for (const s of both(skin.coat?.marks)) {
    const m = stuff(s.material)
    rows.push([...s.at, s.reach, ...sub(s.to ?? s.at, s.at), s.soft ?? 0.6, ...m.a.slice(0, 3).map(light), s.strength ?? 1, ...m.b.slice(0, 3).map(light), s.ragged ?? 1, s.hair ?? 1, 0, 0, 0])
  }
  const texture = new THREE.DataTexture(Float32Array.from(rows.length ? rows.flat() : Array(WIDE * 4).fill(0)), WIDE, Math.max(1, rows.length), THREE.RGBAFormat, THREE.FloatType)
  texture.needsUpdate = true
  return texture
}

const PAINT_VERTEX = /* glsl */ `
in vec3 position; in vec3 normal; in vec2 uv; in vec3 lie; in vec3 toneA; in vec3 toneB; in float open;
out vec3 vP; out vec3 vN; out vec3 vLie; out vec3 vA; out vec3 vB; out float vOpen;
void main() {
  vP = position; vN = normal; vLie = lie; vOpen = open;
  vA = pow(toneA, vec3(2.2)); vB = pow(toneB, vec3(2.2));
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`

// Kept as the square root of light, which eight bits hold evenly. Alpha is how much of its hair a spot keeps.
const PAINT_FRAGMENT = /* glsl */ `
precision highp float;
precision highp sampler2D;
in vec3 vP; in vec3 vN; in vec3 vLie; in vec3 vA; in vec3 vB; in float vOpen;
uniform sampler2D uStrokes;
uniform int uCount;
out vec4 colour;
float hash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
void main() {
  vec3 n = normalize(vN), way = vLie - n * dot(vLie, n);
  float flat_ = length(way);
  way = flat_ > 1e-4 ? way / flat_ : vec3(0.0);
  // Noise drawn out along the hair: single hairs, and the locks they lie in.
  float hair = 0.0, lock = 0.0;
  for (int i = 0; i < 11; i++) {
    float t = float(i) / 10.0 - 0.5;
    hair += noise((vP + way * t * 0.02 + 7.0) / 0.0019);
    lock += noise((vP + way * t * 0.05 + 3.0) / 0.0075);
  }
  hair = clamp((hair / 11.0 - 0.5) * 3.4 + 0.5, 0.0, 1.0);
  lock = clamp((lock / 11.0 - 0.5) * 3.0 + 0.5, 0.0, 1.0);
  vec3 a = vA, b = vB;
  float keep = 1.0;
  for (int i = 0; i < uCount; i++) {
    vec4 s0 = texelFetch(uStrokes, ivec2(0, i), 0), s1 = texelFetch(uStrokes, ivec2(1, i), 0), s2 = texelFetch(uStrokes, ivec2(2, i), 0), s3 = texelFetch(uStrokes, ivec2(3, i), 0);
    // A hair keeps the colour of its root, so an edge is as ragged as the hairs that cross it are long.
    vec3 p = vP - way * (hair * 0.012 + lock * 0.02 - 0.012) * s3.w - s0.xyz;
    float d, soft = s1.w;
    if (s0.w == 0.0) { d = length(p / s1.xyz); soft = 0.3; d -= 0.1; }
    else { float t = clamp(dot(p, s1.xyz) / max(1e-9, dot(s1.xyz, s1.xyz)), 0.0, 1.0); d = length(p - s1.xyz * t) / s0.w; }
    float k = (1.0 - smoothstep(1.0 - soft, 1.0, d)) * s2.w;
    if (k <= 0.0) continue;
    a = mix(a, s2.rgb, k); b = mix(b, s3.rgb, k);
    keep = mix(keep, texelFetch(uStrokes, ivec2(4, i), 0).x, k);
  }
  vec3 c = mix(a, b, clamp(0.45 + (hair - 0.5) * 0.7 + (lock - 0.5) * 0.8, 0.0, 1.0));
  c *= (0.88 + 0.24 * hair) * (0.94 + 0.12 * lock) * (0.5 + 0.5 * vOpen);
  colour = vec4(sqrt(clamp(c, 0.0, 1.0)), keep);
}`

export interface Picture {
  texture: THREE.Texture
  /** Paints it, the first time only. */
  paint(renderer: THREE.WebGLRenderer): void
  dispose(): void
}

export interface PictureSource { chart: Chart; position: Float32Array; normal: Float32Array; lie: Float32Array; toneA: Float32Array; toneB: Float32Array; open: Float32Array }

/** Everything in `source` is for the points of the chart. */
export function pictureOf(skin: ThemeSkin, source: PictureSource, stuff: (name: string) => Stuff): Picture {
  const target = new THREE.WebGLRenderTarget(PICTURE, PICTURE, { depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 4 })
  let done = false
  return {
    texture: target.texture,
    paint(renderer) {
      if (done) return
      done = true
      const { uv, levels } = source.chart, index = [...levels[0]], own: Record<string, [Float32Array, number]> = {
        position: [source.position, 3], normal: [source.normal, 3], lie: [source.lie, 3], toneA: [source.toneA, 3], toneB: [source.toneB, 3], open: [source.open, 1],
      }
      // A chart ends where a side belongs to one triangle only; there its edge is drawn on outwards.
      const sides = new Map<number, [number, number]>(), n = uv.length / 2
      for (let i = 0; i < index.length; i += 3) for (let k = 0; k < 3; k++) {
        const a = index[i + k], b = index[i + ((k + 1) % 3)], key = Math.min(a, b) * n + Math.max(a, b)
        if (!sides.delete(key)) sides.set(key, [a, b])
      }
      const from: number[] = [], places: number[] = []
      for (const [a, b] of sides.values()) {
        const du = uv[b * 2] - uv[a * 2], dv = uv[b * 2 + 1] - uv[a * 2 + 1], k = EDGE / PICTURE / (Math.hypot(du, dv) || 1)
        // Charts are laid out either way round, so it is drawn on to both sides; under the chart itself it is drawn first.
        for (const way of [1, -1]) {
          const at = n + from.length
          from.push(a, b); places.push(uv[a * 2] + dv * k * way, uv[a * 2 + 1] - du * k * way, uv[b * 2] + dv * k * way, uv[b * 2 + 1] - du * k * way)
          index.unshift(a, b, at + 1, a, at + 1, at)
        }
      }
      const geometry = new THREE.BufferGeometry()
      for (const [name, [data, wide]] of Object.entries(own)) {
        const all = new Float32Array((n + from.length) * wide)
        all.set(data)
        from.forEach((v, i) => all.set(data.subarray(v * wide, (v + 1) * wide), (n + i) * wide))
        geometry.setAttribute(name, new THREE.BufferAttribute(all, wide))
      }
      geometry.setAttribute('uv', new THREE.BufferAttribute(Float32Array.from([...uv, ...places]), 2))
      geometry.setIndex(index)
      const strokes = strokesOf(skin, stuff)
      const material = new THREE.RawShaderMaterial({
        glslVersion: THREE.GLSL3, vertexShader: PAINT_VERTEX, fragmentShader: PAINT_FRAGMENT, side: THREE.DoubleSide, depthTest: false, depthWrite: false,
        uniforms: { uStrokes: { value: strokes }, uCount: { value: both(skin.paint).length + both(skin.coat?.marks).length } },
      })
      const scene = new THREE.Scene(), mesh = new THREE.Mesh(geometry, material)
      mesh.frustumCulled = false
      scene.add(mesh)
      const before = renderer.getRenderTarget(), face = renderer.getActiveCubeFace(), level = renderer.getActiveMipmapLevel(), shadows = renderer.shadowMap.autoUpdate, pending = renderer.shadowMap.needsUpdate, clears = renderer.autoClear, scissor = renderer.getScissorTest()
      renderer.shadowMap.autoUpdate = false
      renderer.shadowMap.needsUpdate = false
      renderer.autoClear = true
      renderer.setRenderTarget(target)
      renderer.render(scene, new THREE.Camera())
      renderer.setRenderTarget(before, face, level)
      renderer.shadowMap.autoUpdate = shadows
      renderer.shadowMap.needsUpdate = pending
      renderer.autoClear = clears
      renderer.setScissorTest(scissor)
      geometry.dispose(); material.dispose(); strokes.dispose()
    },
    dispose: () => target.dispose(),
  }
}
