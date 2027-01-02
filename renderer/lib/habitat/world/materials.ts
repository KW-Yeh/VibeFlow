import * as THREE from 'three'

import { VOLUME_HEAD, VOLUME_LIGHT, volumeUniforms, type Volume } from '../bake/volume'
import type { SharedUniforms } from '../contract'
import { MACRO_LAYER, STRANDS_LAYER } from './surfaces'

/*
 * Everything is a MeshStandardMaterial with parts of its shader replaced, so
 * lights, shadows, environment and fog reach it as they do any other material.
 * What a vertex is made of travels in attributes: hTex (place in the surface
 * picture, layer), hNor (normal in that space, occlusion), hA (colour,
 * roughness), hB (second colour, metalness), hFx (subsurface, glow, sway, accent).
 */

/** Written by setLook; one set for a whole world. */
export interface LookUniforms {
  uNoise: { value: number }
  uNormal: { value: number }
  uRough: { value: number }
  uSub: { value: number }
  uCaustic: { value: number }
  /** Light along the edges of characters. */
  uRim: { value: THREE.Color }
}

export interface Kind {
  skinned?: boolean
  /** 0 to 1: how far a wall that steps aside is gone. Its shadow stays. */
  cut?: { value: number }
  /** The body's own picture (world/coat.ts). */
  picture?: THREE.Texture
}

export type Uniforms = Record<string, { value: unknown }>
type Chunk = [chunk: string, code: string]

interface Recipe {
  key: string
  uniforms: Uniforms
  vertexHead?: string
  vertex?: Chunk[]
  fragmentHead?: string
  fragment?: Chunk[]
}

/** `baked`: whether, whenever it is compiled, it takes its light from a bake. */
function patch<M extends THREE.Material>(material: M, recipe: Recipe, baked: () => boolean = () => false): M {
  material.customProgramCacheKey = () => `habitat-${recipe.key}${baked() ? '-baked' : ''}`
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, recipe.uniforms)
    for (const [chunk, code] of recipe.vertex ?? []) shader.vertexShader = shader.vertexShader.replace(`#include <${chunk}>`, code)
    // The sun in a polished curve is brighter than half a float holds, and infinity spreads through every blur after it.
    shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight = min(outgoingLight, vec3(400.0));\ntotalSpecular = min(totalSpecular, vec3(400.0));\n#include <opaque_fragment>')
    for (const [chunk, code] of recipe.fragment ?? []) shader.fragmentShader = shader.fragmentShader.replace(`#include <${chunk}>`, code)
    shader.vertexShader = (recipe.vertexHead ?? '') + shader.vertexShader
    shader.fragmentShader = (baked() ? VOLUME_HEAD : '') + (recipe.fragmentHead ?? '') + shader.fragmentShader
  }
  return material
}

const LOOK_HEAD = /* glsl */ `
uniform float uNoise;
uniform float uNormal;
uniform float uRough;
uniform float uSub;
uniform float uCaustic;
uniform vec3 uRim;
uniform float uTime;
uniform vec2 uWind;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform highp sampler2DArray uMaps;
`

/** World wind turned into the space of the mesh, scaled by `amount` metres at wind 1. */
const WIND = /* glsl */ `
vec2 habGust(vec2 at) {
  float roll = sin(uTime * 1.1 - dot(at, uWind) * 0.22 + at.x * 0.11) * 0.5 + sin(uTime * 2.3 + at.y * 0.37 + at.x * 0.23) * 0.22;
  return uWind * (0.55 + roll);
}
`

const STATIC_SWAY = /* glsl */ `
#ifdef USE_INSTANCING
if (hFx.z > 0.0) {
  mat3 im = mat3(instanceMatrix);
  vec2 gust = habGust(instanceMatrix[3].xz) * hFx.z;
  vec3 push = vec3(gust.x, -0.25 * length(gust), gust.y);
  #ifdef HAB_LEAF
  float f = uTime * 5.5 + dot(position, vec3(9.1, 7.3, 8.7));
  push += vec3(sin(f), cos(f * 1.31), sin(f * 0.83)) * 0.035 * length(uWind) * min(1.0, hFx.z * 12.0);
  #endif
  transformed += (push * im) / dot(im[0], im[0]);
}
#endif
`

const SURFACE_VERTEX_HEAD = /* glsl */ `
attribute vec4 hTex;
attribute vec4 hNor;
attribute vec4 hA;
attribute vec4 hB;
attribute vec4 hFx;
uniform vec3 uAccent;
varying vec3 vT;
varying vec4 vTN;
varying vec4 vA;
varying vec4 vB;
varying vec2 vFx;
varying vec3 vW;
flat varying float vLayer;
#ifdef HAB_PICTURE
attribute vec2 hPlace;
attribute vec3 hLie;
varying vec2 vPlace;
varying vec3 vHair;
varying vec3 vEye;
varying float vLong;
#endif
${LOOK_HEAD}
${WIND}
`

const SURFACE_VERTEX = (own: string): Chunk[] => [['begin_vertex', /* glsl */ `
#include <begin_vertex>
vT = hTex.xyz;
vLayer = hTex.w;
vTN = hNor;
vA = vec4(pow(hA.rgb, vec3(2.2)), hA.a);
vB = vec4(pow(hB.rgb, vec3(2.2)), hB.a);
vA.rgb = mix(vA.rgb, uAccent, hFx.w);
vB.rgb = mix(vB.rgb, uAccent * 0.62, hFx.w);
vFx = hFx.xy;
#ifdef USE_INSTANCING
vW = (instanceMatrix * vec4(position, 1.0)).xyz;
float each = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
vec3 tone = 1.0 + (vec3(each, fract(each * 7.31), fract(each * 3.77)) - 0.5) * vec3(0.26, 0.22, 0.26) * uNoise;
vA.rgb *= tone; vB.rgb *= tone;
#else
vW = position * 2.0;
#endif
#ifdef HAB_PICTURE
vPlace = hPlace;
{
  mat3 turned = mat3(modelViewMatrix) * mat3(skinMatrix);
  vHair = turned * hLie;
  // Towards the camera, as the eye itself sees it. An eye's hFx.z is how far it is turned outwards.
  vec3 v = -transpose(turned) * (modelViewMatrix * skinMatrix * vec4(position, 1.0)).xyz;
  float c = cos(hFx.z), s = sin(hFx.z);
  vEye = vec3(c * v.x - s * v.z, v.y, s * v.x + c * v.z);
}
#endif
${own}
`]]

const LIGHT_HEAD = /* glsl */ `
float habSub = 0.0;
float habSun = 0.0;
vec3 habTint = vec3(1.0);
`

/** Light that enters and leaves elsewhere: a softer terminator from every light, and the sun seen through thin parts. */
const LIGHT: Chunk[] = [
  ['lights_fragment_maps', VOLUME_LIGHT],
  ['lights_physical_pars_fragment', /* glsl */ `
#include <lights_physical_pars_fragment>
// The net of light under moving water: where two drifting waves both focus.
float habNet(vec2 p) {
  float sum = 0.0;
  for (int i = 0; i < 2; i++) {
    vec2 q = p * (i == 0 ? 1.0 : 1.37) + (i == 0 ? vec2(0.0) : vec2(3.1, 1.7));
    float t = uTime * (i == 0 ? 0.5 : -0.42);
    q += 0.55 * sin(q.yx * 1.9 + t) + 0.3 * sin(q.yx * 3.7 - t * 1.3 + 1.1);
    float a = abs(sin(q.x * 2.1 + t)) , b = abs(sin(q.y * 2.3 - t * 0.8));
    sum += pow(1.0 - min(a, b), 5.0);
  }
  return sum * 0.75;
}
void RE_Direct_Habitat(const in IncidentLight light, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  IncidentLight directLight = light;
  if (uCaustic > 0.0 && dot(directLight.direction, normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz)) > 0.999) {
    vec3 at = transpose(mat3(viewMatrix)) * geometryPosition + cameraPosition;
    directLight.color *= mix(1.0, 0.35 + 2.4 * habNet(at.xz - uSunDir.xz * at.y / max(uSunDir.y, 0.2)), uCaustic);
  }
  #ifdef HAB_COMBED
  {
    // Hair shines in bands across it: once off its surface, once tinted from within.
    vec3 h = normalize(directLight.direction + geometryViewDir), t = normalize(vHair + geometryNormal * (0.25 + 0.5 * (habDetail.x - 0.5)) + 1e-5), u = normalize(vHair + geometryNormal * (-0.05 + 0.5 * (habDetail.x - 0.5)) + 1e-5);
    float a = dot(t, h), b = dot(u, h);
    float one = pow(max(0.0, 1.0 - a * a), 70.0), two = pow(max(0.0, 1.0 - b * b), 18.0);
    float lit = saturate(dot(geometryNormal, directLight.direction) * 0.8 + 0.2) * length(vHair);
    reflectedLight.directDiffuse += directLight.color * lit * (vec3(0.035) * one + material.diffuseColor * two * 0.1);
  }
  #endif
  RE_Direct_Physical(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  if (habSub > 0.002) {
    float nl = dot(geometryNormal, directLight.direction);
    float wrap = saturate((nl + 0.55) / 1.55);
    reflectedLight.directDiffuse += directLight.color * habTint * max(0.0, wrap * wrap - saturate(nl)) * habSub * 0.75;
    if (dot(directLight.direction, normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz)) > 0.999) habSun = max(habSun, saturate(dot(directLight.color, vec3(1.0)) / max(0.001, dot(uSunColor, vec3(1.0)))));
  }
}
#undef RE_Direct
#define RE_Direct RE_Direct_Habitat
`],
  ['lights_fragment_end', /* glsl */ `
#include <lights_fragment_end>
if (habSub > 0.002) {
  vec3 sun = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
  float through = pow(saturate(dot(geometryViewDir, -normalize(sun + normal * 0.35))), 4.0) * 1.6 + saturate(-dot(normal, sun)) * 0.45;
  reflectedLight.directDiffuse += uSunColor * habTint * through * habSub * (0.18 + 0.82 * habSun) * HAB_OPEN;
}
#ifdef HAB_RIM
{
  float edge = pow(1.0 - saturate(dot(normal, geometryViewDir)), 2.6);
  vec3 up = (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz;
  reflectedLight.directDiffuse += uRim * edge * (0.45 + 0.55 * saturate(dot(normal, up) + 0.4)) * (0.35 + 0.65 * diffuseColor.rgb);
}
#endif
`],
]

/** habTint: diffuse colour as light takes it on inside: leaves turn yellow-green, everything else reddens. */
const SUB = (strength: string) => /* glsl */ `
habSub = ${strength} * uSub;
{
  // Multisampling reads varyings a little outside the triangle, where a dark colour can fall below zero.
  vec3 c = diffuseColor.rgb = max(diffuseColor.rgb, 0.0);
  float green = smoothstep(0.0, 0.12, c.g - c.r);
  habTint = (c * 0.8 + 0.12 * sqrt(c)) * mix(vec3(1.25, 0.62, 0.42), vec3(1.15, 1.25, 0.35), green) * RECIPROCAL_PI * 1.4;
}
`

const BUMP = /* glsl */ `
// Gentle through the middle of the range, steep towards its end.
float habRelief() { return uNormal * (1.0 + 0.9 * uNormal * uNormal * uNormal); }
// Averaged over many texels a relief flattens out; this gives back what the eye would still make of it.
float habFar(vec2 dx, vec2 dy) { return 1.0 + 0.35 * clamp(log2(512.0 * max(1e-6, max(length(dx), length(dy)))), 0.0, 3.0); }
// The broad unevenness that is left to see where the fine is lost: none within a few metres.
float habBroad(vec3 at) { return smoothstep(0.004, 0.016, length(fwidth(at))); }
vec3 habBump(vec3 at, vec3 n, vec2 dH, float strength) {
  vec3 px = dFdx(at), py = dFdy(at);
  vec3 r1 = cross(py, n), r2 = cross(n, px);
  float det = dot(px, r1);
  vec3 bent = abs(det) * n - strength * sign(det) * (dH.x * r1 + dH.y * r2);
  float l = dot(bent, bent);
  return l > 0.0 ? bent * inversesqrt(l) : n;
}
vec2 habSlope(vec4 s) {
  vec2 n = s.xy * 2.0 - 1.0;
  return -n / sqrt(max(0.04, 1.0 - dot(n, n)));
}
`

const SURFACE_FRAGMENT_HEAD = /* glsl */ `
varying vec3 vT;
varying vec4 vTN;
varying vec4 vA;
varying vec4 vB;
varying vec2 vFx;
varying vec3 vW;
flat varying float vLayer;
uniform float uScreen;
#ifdef HAB_PICTURE
uniform sampler2D uPicture;
varying vec2 vPlace;
varying vec3 vHair;
varying vec3 vEye;
varying float vLong;
#endif
#define HAB_OPEN vTN.w
${LOOK_HEAD}
${LIGHT_HEAD}
vec2 habDH;
vec4 habDetail;
${BUMP}
// Projected along up to three axes; a flat side costs one lookup.
void habSurface(vec3 t, vec3 n, float layer, vec3 at) {
  vec3 dx = dFdx(t), dy = dFdy(t);
  vec3 w = n * n; w *= w; w *= w;
  w /= max(1e-5, w.x + w.y + w.z);
  w = max(w - 0.03, 0.0);
  w /= w.x + w.y + w.z;
  vec3 g = vec3(0.0);
  vec2 rest = vec2(0.0);
  if (w.x > 0.0) { vec4 s = textureGrad(uMaps, vec3(t.zy, layer), dx.zy, dy.zy); vec2 k = habSlope(s); g += w.x * vec3(0.0, k.y, k.x); rest += w.x * s.zw; }
  if (w.y > 0.0) { vec4 s = textureGrad(uMaps, vec3(t.xz, layer), dx.xz, dy.xz); vec2 k = habSlope(s); g += w.y * vec3(k.x, 0.0, k.y); rest += w.y * s.zw; }
  if (w.z > 0.0) { vec4 s = textureGrad(uMaps, vec3(t.xy, layer), dx.xy, dy.xy); vec2 k = habSlope(s); g += w.z * vec3(k.x, k.y, 0.0); rest += w.z * s.zw; }
  vec3 px = dFdx(at), py = dFdy(at);
  float metres = sqrt((dot(px, px) + dot(py, py)) / max(1e-12, dot(dx, dx) + dot(dy, dy)));
  vec2 fx = w.y > 0.5 ? dx.xz : w.x > 0.5 ? dx.zy : dx.xy, fy = w.y > 0.5 ? dy.xz : w.x > 0.5 ? dy.zy : dy.xy;
  habDH = vec2(dot(g, dx), dot(g, dy)) * metres * habFar(fx, fy);
  habDetail = vec4(rest, 0.0, 0.0);
}
float habAmount() { return 1.0 - (1.0 - uNoise) * (1.0 - uNoise); }
`

const SURFACE_FRAGMENT: Chunk[] = [
  ['map_fragment', /* glsl */ `
bool isScreen = abs(vLayer - uScreen) < 0.5;
vec4 shown = vec4(0.0);
if (isScreen) { shown = texture(uMaps, vec3(vTN.z < 0.0 ? 1.0 - vT.x : vT.x, vT.y, vLayer)) * step(0.7, abs(vTN.z)); habDetail = vec4(0.5, 0.0, 0.0, 0.0); habDH = vec2(0.0); }
else habSurface(vT, normalize(vTN.xyz + 1e-5), vLayer, -vViewPosition);
{
  float amount = habAmount();
  vec4 broad = texture(uMaps, vec3(vW.xz * 0.13 + vW.y * vec2(0.09, 0.07), ${MACRO_LAYER}.0));
  diffuseColor.rgb = mix(vA.rgb, vB.rgb, saturate(habDetail.y + (broad.r - 0.5) * 0.5) * amount);
  diffuseColor.rgb *= 1.0 + (broad.g - 0.5) * 0.45 * amount;
}
#ifdef HAB_PICTURE
bool isEye = vPlace.x < -1.5;
if (vPlace.x >= 0.0) { vec3 own = texture2D(uPicture, vPlace).rgb; diffuseColor.rgb = own * own; }
else if (isEye) {
  // The iris lies behind a bulging cornea: the look is bent on its way in, so it turns with the eye.
  vec3 p = normalize(vT), into = refract(-normalize(vEye), p, 0.75);
  vec2 q = p.xy + into.xy * ((0.66 - p.z) / min(into.z, -0.15));
  float r = length(q) / 0.93, turn = atan(q.y, q.x);
  float threads = sin(turn * 37.0 + sin(turn * 11.0) * 2.0) * 0.5 + sin(turn * 83.0) * 0.3;
  // Light falls in from above and gathers in the lower half.
  vec3 iris = vA.rgb * (0.55 + 1.5 * smoothstep(0.25, -0.75, q.y)) * (1.0 + 0.2 * threads * smoothstep(0.45, 0.7, r));
  iris = mix(iris, vB.rgb, smoothstep(0.72, 1.0, r));
  iris = mix(vB.rgb, iris, smoothstep(0.52, 0.64, r));
  diffuseColor.rgb = mix(iris, vec3(0.035, 0.022, 0.018), smoothstep(1.06, 1.16, r));
  // The upper lid's shadow.
  diffuseColor.rgb *= mix(1.0, 0.35, smoothstep(0.1, 0.62, p.y));
  habDH = vec2(0.0);
}
#endif
${SUB('vFx.x')}
`],
  ['roughnessmap_fragment', 'float roughnessFactor = clamp(vA.a + (habDetail.x - 0.5) * 1.1 * uRough * smoothstep(0.0, 0.25, vA.a + 0.1), 0.03, 1.0);'],
  ['metalnessmap_fragment', 'float metalnessFactor = vB.a;'],
  ['normal_fragment_maps', /* glsl */ `
#ifdef USE_INSTANCING
if (!isScreen) {
  float uneven = texture(uMaps, vec3(vW.xz * 0.7 + vW.y * vec2(0.43, 0.55), ${MACRO_LAYER}.0)).b * 0.022 * habBroad(vW) * smoothstep(0.45, 0.9, vA.a);
  habDH += vec2(dFdx(uneven), dFdy(uneven));
}
#endif
normal = habBump(-vViewPosition, normal, habDH, habRelief());
`],
  ['emissivemap_fragment', /* glsl */ `
if (isScreen) totalEmissiveRadiance = (vA.rgb * 0.35 + mix(vB.rgb, shown.rgb * shown.rgb, 0.75) * shown.a) * vFx.y;
else totalEmissiveRadiance = diffuseColor.rgb * vFx.y;
#ifdef HAB_PICTURE
if (isEye) {
  // A window and its echo, where they are in every portrait.
  vec2 at = normal.xy;
  float glint = 1.0 - smoothstep(0.8, 1.0, length((at - vec2(-0.27, 0.36)) / vec2(0.2, 0.22)));
  float echo = 1.0 - smoothstep(0.5, 1.0, length((at - vec2(0.3, -0.34)) / vec2(0.12, 0.11)));
  totalEmissiveRadiance = vec3(1.1, 1.08, 1.04) * max(glint, echo * 0.55) * step(0.0, normal.z);
}
#endif
`],
  ['aomap_fragment', 'reflectedLight.indirectDiffuse *= vTN.w; reflectedLight.indirectSpecular *= vTN.w;'],
  ...LIGHT,
]

export interface MaterialKit {
  solid(accent: THREE.Color, kind?: Kind): THREE.MeshStandardMaterial
  foliage(accent: THREE.Color, kind?: Kind): THREE.MeshStandardMaterial
  glass(accent: THREE.Color, kind?: Kind): THREE.MeshStandardMaterial
  /** Words cut out by `writing` (world/writing.ts). */
  text(accent: THREE.Color, writing: THREE.Texture | null, kind?: Kind): THREE.MeshStandardMaterial
  fur(accent: THREE.Color, picture?: THREE.Texture): THREE.MeshStandardMaterial
  /** A model of the library: its own pictures, under the scene's light. */
  model(own: THREE.MeshStandardMaterialParameters, kind?: Kind): THREE.MeshStandardMaterial
  ground(own: Uniforms): THREE.MeshStandardMaterial
  grass(own: Uniforms): THREE.MeshStandardMaterial
  /** Shadows of what bends in the wind or has holes. */
  swayDepth(): THREE.MeshDepthMaterial
  leafDepth(skinned?: boolean): THREE.MeshDepthMaterial
  /** Everything made, and everything made from now on, takes its light from here; null = lit live. Another volume needs no new shaders, going to or from null does. */
  setVolume(volume: Volume | null): void
  dispose(): void
}

export const FUR_SHELLS = 16
/** Of a combed coat, whose hairs are finer. */
export const FINE_SHELLS = 32
/** Metres within which every blade of grass is drawn. */
export const GRASS_NEAR = 6

export function createMaterials(shared: SharedUniforms, look: LookUniforms, maps: THREE.Texture, leaves: THREE.Texture, screenLayer: number, first: Volume | null = null): MaterialKit {
  const made = new Set<THREE.Material>()
  let baked = first !== null
  const light = volumeUniforms(first)
  const common: Uniforms = {
    uTime: shared.uTime, uSunDir: shared.uSunDir, uSunColor: shared.uSunColor, uWind: shared.uWind,
    ...look, uMaps: { value: maps }, uScreen: { value: screenLayer },
    ...light,
  }
  const lit = <M extends THREE.Material>(material: M, recipe: Recipe): M => patch(material, recipe, () => baked)
  const keep = <M extends THREE.Material>(material: M): M => {
    made.add(material)
    material.addEventListener('dispose', () => made.delete(material))
    return material
  }
  const surface = (accent: THREE.Color, kind?: Kind) => ({ ...common, uAccent: { value: accent }, uCut: kind?.cut ?? { value: 0 } })
  const name = (kind?: Kind) => `${!!kind?.skinned}-${!!kind?.cut}`
  const sway = (kind?: Kind) => (kind?.skinned ? '' : STATIC_SWAY)
  const head = (kind?: Kind) => `${kind?.skinned ? '#define HAB_RIM\n' : ''}${SURFACE_FRAGMENT_HEAD}\nuniform float uCut;\n`
  /** Thinned out by an even grain until nothing is left of it. */
  const cut = (kind: Kind | undefined, chunks: Chunk[]): Chunk[] => (kind?.cut
    ? [['clipping_planes_fragment', '#include <clipping_planes_fragment>\nif (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) < uCut) discard;'], ...chunks]
    : chunks)

  const depth = (leaf: boolean) => patch(new THREE.MeshDepthMaterial({ side: leaf ? THREE.DoubleSide : THREE.FrontSide }), {
    key: `depth-${leaf}`,
    uniforms: { ...common, uLeaves: { value: leaves } },
    vertexHead: `${leaf ? '#define HAB_LEAF\n' : ''}attribute vec4 hTex;\nattribute vec4 hFx;\nvarying vec2 vCard;\n${LOOK_HEAD}${WIND}`,
    vertex: [['begin_vertex', `#include <begin_vertex>\nvCard = hTex.xy;\n${STATIC_SWAY}`]],
    fragmentHead: 'uniform sampler2D uLeaves;\nvarying vec2 vCard;\n',
    fragment: leaf ? [['map_fragment', 'if (texture2D(uLeaves, vCard).a < 0.5) discard;']] : [],
  })

  return {
    solid: (accent, kind) => keep(lit(new THREE.MeshStandardMaterial(), {
      key: `solid-${name(kind)}${kind?.picture ? '-picture' : ''}`,
      uniforms: { ...surface(accent, kind), ...(kind?.picture ? { uPicture: { value: kind.picture } } : {}) },
      vertexHead: `${kind?.picture ? '#define HAB_PICTURE\n' : ''}${SURFACE_VERTEX_HEAD}`,
      vertex: SURFACE_VERTEX(sway(kind)),
      fragmentHead: `${kind?.picture ? '#define HAB_PICTURE\n' : ''}${head(kind)}`,
      fragment: cut(kind, SURFACE_FRAGMENT),
    })),

    glass: (accent, kind) => keep(lit(new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, premultipliedAlpha: true }), {
      key: `glass-${name(kind)}`,
      uniforms: surface(accent, kind),
      vertexHead: SURFACE_VERTEX_HEAD,
      vertex: SURFACE_VERTEX(sway(kind)),
      fragmentHead: head(kind),
      fragment: cut(kind, [
        ...SURFACE_FRAGMENT,
        // Reflections stay at full strength however clear the pane is.
        ['opaque_fragment', /* glsl */ `
float pane = mix(0.1, 0.6, pow(1.0 - saturate(dot(normal, normalize(vViewPosition))), 4.0));
gl_FragColor = vec4((totalDiffuse + totalEmissiveRadiance) * pane + totalSpecular, pane);
`],
        ['premultiplied_alpha_fragment', ''],
      ]),
    })),

    foliage: (accent, kind) => keep(lit(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), {
      key: `foliage-${name(kind)}`,
      uniforms: { ...surface(accent, kind), uLeaves: { value: leaves } },
      vertexHead: `#define HAB_LEAF\n${SURFACE_VERTEX_HEAD}`,
      vertex: SURFACE_VERTEX(sway(kind)),
      fragmentHead: `${head(kind)}\nuniform sampler2D uLeaves;\n`,
      fragment: cut(kind, [
        ['map_fragment', /* glsl */ `
vec4 card = texture2D(uLeaves, vT.xy);
{
  // A card seen from its edge is a streak, not a sprig.
  float facing = abs(dot(normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition))), normalize(vViewPosition)));
  if (card.a < mix(1.01, 0.5, smoothstep(0.04, 0.3, facing))) discard;
}
{
  float amount = habAmount();
  vec4 broad = texture(uMaps, vec3(vW.xz * 0.21 + vW.y * vec2(0.17, 0.13), ${MACRO_LAYER}.0));
  // vT.z: a tone per card, so neighbouring sprigs part from each other.
  float t = saturate((0.62 - card.b) * 1.5 + (vT.z - 0.5) * 0.8 + (broad.r - 0.5) * 0.9);
  diffuseColor.rgb = mix(vA.rgb, vB.rgb, t * amount);
  diffuseColor.rgb *= mix(1.0, 0.62 + card.b * 0.95, 0.35 + 0.65 * amount) * mix(0.35, 1.0, vTN.w);
}
${SUB('vFx.x')}
`],
        ['roughnessmap_fragment', 'float roughnessFactor = clamp(vA.a + (card.b - 0.5) * uRough, 0.1, 1.0);'],
        ['metalnessmap_fragment', 'float metalnessFactor = 0.0;'],
        // The crown's own rounding lights it, whichever side of a card shows.
        ['normal_fragment_maps', /* glsl */ `
normal *= faceDirection;
nonPerturbedNormal = normal;
{
  vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
  vec2 ux = dFdx(vT.xy), uy = dFdy(vT.xy);
  vec3 tu = px * uy.y - py * ux.y, tv = py * ux.x - px * uy.x;
  vec2 lean = card.xy * 2.0 - 1.0;
  normal = normalize(normal + (normalize(tu + 1e-9) * lean.x + normalize(tv + 1e-9) * lean.y) * habRelief() * 0.7 * (ux.x * uy.y - ux.y * uy.x < 0.0 ? -1.0 : 1.0));
}
`],
        ['emissivemap_fragment', 'totalEmissiveRadiance = diffuseColor.rgb * vFx.y;'],
        ['aomap_fragment', 'reflectedLight.indirectDiffuse *= vTN.w; reflectedLight.indirectSpecular *= vTN.w * vTN.w; reflectedLight.directSpecular *= 0.6;'],
        ...LIGHT,
      ]),
    })),

    text: (accent, writing, kind) => keep(lit(new THREE.MeshStandardMaterial({ alphaTest: 0.5, alphaToCoverage: true, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 }), {
      key: `text-${name(kind)}`,
      uniforms: { ...surface(accent, kind), uWriting: { value: writing } },
      vertexHead: SURFACE_VERTEX_HEAD,
      vertex: SURFACE_VERTEX(sway(kind)),
      fragmentHead: `${head(kind)}\nuniform sampler2D uWriting;\n`,
      fragment: cut(kind, [
        ['map_fragment', `diffuseColor = vec4(vA.rgb, texture2D(uWriting, vT.xy).a);\n${SUB('vFx.x')}`],
        ['roughnessmap_fragment', 'float roughnessFactor = vA.a;'],
        ['metalnessmap_fragment', 'float metalnessFactor = vB.a;'],
        ['emissivemap_fragment', 'totalEmissiveRadiance = diffuseColor.rgb * vFx.y;'],
        ...LIGHT,
      ]),
    })),

    model: (own, kind) => keep(lit(new THREE.MeshStandardMaterial(own), {
      key: `model-${name(kind)}`,
      uniforms: { ...common, uCut: kind?.cut ?? { value: 0 } },
      fragmentHead: `#define HAB_OPEN 1.0\n${LOOK_HEAD}\n${LIGHT_HEAD}\nuniform float uCut;\n`,
      fragment: cut(kind, LIGHT),
    })),

    // Hairs cut out of FUR_SHELLS copies of the skin, each further out. The order of
    // the copies spreads evenly for any count, so distance can drop the last ones.
    fur: (accent, picture) => keep(lit(new THREE.MeshStandardMaterial(), {
      key: `fur${picture ? '-picture' : ''}`,
      uniforms: { ...surface(accent), ...(picture ? { uPicture: { value: picture } } : {}) },
      vertexHead: `${picture ? '#define HAB_PICTURE\n' : ''}${SURFACE_VERTEX_HEAD}
attribute float hFur;
varying float vShell;
`,
      vertex: SURFACE_VERTEX(/* glsl */ `
int s = gl_InstanceID;
#ifdef HAB_PICTURE
vShell = (float((s & 1) * 16 + (s & 2) * 4 + (s & 4) + ((s & 8) >> 2) + ((s & 16) >> 4)) + 1.0) / ${FINE_SHELLS}.0;
if (hFur < 0.0005) vShell = 0.0;
float lay = length(hLie);
vLong = smoothstep(0.003, 0.014, hFur);
// The flatter a hair lies the less it stands off; it bends over from root to tip.
transformed += (normal * vShell * mix(1.0, 0.42, lay) + hLie * (0.35 * vShell + 0.85 * vShell * vShell)) * hFur;
#else
vShell = (float((s & 1) * 8 + (s & 2) * 2 + ((s & 4) >> 1) + ((s & 8) >> 3)) + 1.0) / ${FUR_SHELLS}.0;
if (hFur < 0.0005) vShell = 0.0;
// Hair lies back and down, more so towards its tip.
vec3 lie = vec3(0.0, -0.75, -0.55);
lie -= normal * min(0.0, dot(lie, normal));
transformed += (normal * vShell + lie * vShell * vShell * 0.75) * hFur;
#endif
`),
      fragmentHead: `${picture ? '#define HAB_PICTURE\n#define HAB_COMBED\n' : ''}${head({ skinned: true })}\nvarying float vShell;\n`,
      fragment: [
        ['map_fragment', /* glsl */ `
if (vShell <= 0.0) discard;
{
  // One projection only: the seam between two hides among the hairs.
  vec3 q = abs(vTN.xyz);
  vec3 dx = dFdx(vT), dy = dFdy(vT);
  vec2 uv = q.z >= q.x && q.z >= q.y ? vT.xy : q.x >= q.y ? vT.zy : vT.xz;
  vec2 ux = q.z >= q.x && q.z >= q.y ? dx.xy : q.x >= q.y ? dx.zy : dx.xz;
  vec2 uy = q.z >= q.x && q.z >= q.y ? dy.xy : q.x >= q.y ? dy.zy : dy.xz;
  #ifdef HAB_PICTURE
  const float FINER = 1.25;
  uv *= FINER; ux *= FINER; uy *= FINER;
  // Hairs gather in locks that end in points.
  float tuft = textureGrad(uMaps, vec3(uv * 0.3 + 0.37, ${STRANDS_LAYER}.0), ux * 0.3, uy * 0.3).r;
  #endif
  vec4 hair = textureGrad(uMaps, vec3(uv, ${STRANDS_LAYER}.0), ux, uy);
  // Far away a hair is less than a pixel; the coat closes up instead of shimmering.
  float fine = smoothstep(0.09, 0.03, length(ux) + length(uy));
  float grown = mix(0.8, hair.g, fine);
  #ifdef HAB_PICTURE
  vec4 own = texture2D(uPicture, vPlace);
  grown *= own.a * mix(1.0, 0.5 + 0.75 * tuft, vLong);
  if (grown < 0.06) discard;
  #endif
  float cut = vShell / max(0.05, grown);
  if (mix(0.55, hair.r * 1.35, fine) < cut * 0.95) discard;
  float amount = habAmount();
  float broad = texture(uMaps, vec3(vW.xz * 0.6 + vW.y * vec2(0.43, 0.31), ${MACRO_LAYER}.0)).r;
  diffuseColor.rgb = mix(vA.rgb, vB.rgb, saturate(hair.b * 0.5 + (hair.a - 0.5) + (broad - 0.5) * 0.8 + 0.1) * amount);
  #ifdef HAB_PICTURE
  diffuseColor.rgb = own.rgb * own.rgb * (1.0 + 0.28 * (tuft - 0.5) * fine * vLong);
  #endif
  // Light goes on bouncing between pale hairs; dark ones swallow it.
  float root = mix(0.42, 0.8, smoothstep(0.05, 0.7, dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1))));
  #ifdef HAB_PICTURE
  root = mix(0.94, root, vLong);
  #endif
  diffuseColor.rgb *= mix(mix(0.85, root, fine), mix(1.06, 1.16, fine), vShell) * (1.0 + 0.24 * (hair.b - 0.5) * fine);
  habDetail = vec4(hair.b, 0.0, fine, 0.0);
}
${SUB('(vFx.x + 0.15) * (0.4 + vShell)')}
`],
        ['roughnessmap_fragment', 'float roughnessFactor = clamp(vA.a + (habDetail.x - 0.5) * 0.5 * uRough, 0.2, 1.0);'],
        ['metalnessmap_fragment', 'float metalnessFactor = 0.0;'],
        ['aomap_fragment', 'reflectedLight.indirectDiffuse *= mix(0.55, 1.0, vShell); reflectedLight.indirectSpecular *= vShell * 0.7; reflectedLight.directSpecular *= vShell * habDetail.z;'],
        ...LIGHT,
      ],
    })),

    ground: (own) => keep(lit(new THREE.MeshStandardMaterial(), {
      key: 'ground',
      uniforms: { ...common, ...own },
      vertexHead: 'attribute float hWet;\nvarying vec3 vW;\nvarying float vWet;\n',
      vertex: [['begin_vertex', '#include <begin_vertex>\nvW = position;\nvWet = hWet;']],
      fragmentHead: /* glsl */ `
varying vec3 vW;
varying float vWet;
uniform vec4 uGroundA[5];
uniform vec4 uGroundB[5];
uniform vec4 uGroundC[5];
uniform sampler2D uPaths;
uniform vec2 uPathArea;
uniform int uPathCount;
uniform float uGroundBump;
#define HAB_OPEN 1.0
${LOOK_HEAD}
${LIGHT_HEAD}
${BUMP}
vec4 habPlane(vec2 at, int m, float blend) {
  vec2 uv = at * uGroundC[m].y;
  if (uGroundC[m].z > 1.5) {
    // Floorboards: each its own stretch of the wood, a groove round it.
    vec2 size = vec2(0.16, 1.7);
    float row = floor(at.x / size.x);
    float along = at.y / size.y + fract(row * 0.6180);
    vec2 board = vec2(fract(at.x / size.x), fract(along)) * size;
    float own = fract(sin(row * 12.99 + floor(along) * 78.23) * 43758.5);
    vec4 a = textureGrad(uMaps, vec3(uv + vec2(own, own * 7.3), uGroundC[m].x), dFdx(uv), dFdy(uv));
    vec2 edge = min(board, size - board);
    float wide = max(0.0022, fwidth(at.x) * 0.7);
    float groove = (1.0 - smoothstep(0.0, wide, min(edge.x, edge.y))) * min(1.0, 0.0035 / wide);
    a.w = clamp(a.w * 0.75 + own * 0.35 + groove, 0.0, 1.0);
    a.z = clamp(a.z + (own - 0.5) * 0.25 + groove * 0.5, 0.0, 1.0);
    // Sanded flat: the grain hardly stands out, the joints do.
    a.xy = mix(vec2(0.5), a.xy, 0.22) + (1.0 - smoothstep(0.0, 0.004, edge)) * sign(board - size * 0.5) * 0.2 * min(1.0, 0.004 / wide);
    // No two boards lie quite level: that still shows when the grooves no longer do.
    a.xy += (vec2(own, fract(own * 7.3)) - 0.5) * 0.05;
    return a;
  }
  vec4 a = texture(uMaps, vec3(uv, uGroundC[m].x));
  // Where the ground is wide the same picture, turned and larger, hides the repeat.
  if (uGroundC[m].z > 0.5) a = mix(a, texture(uMaps, vec3(mat2(0.8, 0.6, -0.6, 0.8) * uv * 0.79 + 0.31, uGroundC[m].x)), blend);
  return a;
}
`,
      fragment: [
        ['map_fragment', /* glsl */ `
vec4 broad = texture(uMaps, vec3(vW.xz * 0.021, ${MACRO_LAYER}.0));
vec4 near = texture(uMaps, vec3(vW.xz * 0.16, ${MACRO_LAYER}.0));
float amount = 1.0 - (1.0 - uNoise) * (1.0 - uNoise);
vec4 gs = habPlane(vW.xz, 0, smoothstep(0.3, 0.7, near.b));
float outdoors = abs(uGroundC[0].z - 1.0) < 0.5 ? 1.0 : 0.0;
vec4 gA = uGroundA[0], gB = uGroundB[0];
float gSub = uGroundC[0].w;
vec2 gRest = gs.zw;
vec2 gSlope = habSlope(gs);
if (uPathCount > 0) {
  vec4 far = (texture2D(uPaths, vW.xz / uPathArea + 0.5) - 0.5) * 2.0;
  float ragged = ((near.a - 0.5) * 0.5 + (near.r - 0.5) * 0.7 + (gs.w - 0.5) * 0.16) * amount;
  for (int i = 0; i < 4; i++) {
    if (i >= uPathCount || far[i] < -0.7) continue;
    float w = smoothstep(-0.05 - 0.05 * amount, 0.05 + 0.05 * amount, far[i] + ragged * 0.55);
    if (w <= 0.0) continue;
    vec4 ps = habPlane(vW.xz, i + 1, smoothstep(0.3, 0.7, near.b));
    gA = mix(gA, uGroundA[i + 1], w); gB = mix(gB, uGroundB[i + 1], w);
    gSub = mix(gSub, uGroundC[i + 1].w, w);
    gRest = mix(gRest, ps.zw, w); gSlope = mix(gSlope, habSlope(ps), w);
  }
}
diffuseColor.rgb = mix(gA.rgb, gB.rgb, saturate(gRest.y + ((broad.r - 0.5) * 0.9 + (near.g - 0.5) * 0.55) * outdoors) * amount);
diffuseColor.rgb *= 1.0 + ((broad.g - 0.5) * 0.6 * outdoors + (near.r - 0.5) * 0.3 * (0.3 + 0.7 * outdoors)) * amount;
diffuseColor.rgb *= mix(vec3(1.0), vec3(0.42, 0.37, 0.3), vWet);
${SUB('gSub * 0.2')}
`],
        ['roughnessmap_fragment', 'float roughnessFactor = clamp(gA.a + (gRest.x - 0.5) * 1.1 * uRough * smoothstep(0.0, 0.25, gA.a + 0.1) - vWet * 0.45, 0.04, 1.0);'],
        ['metalnessmap_fragment', 'float metalnessFactor = gB.a;'],
        ['normal_fragment_maps', /* glsl */ `
float clods = (near.a * 0.028 + near.b * 0.05) * outdoors * habBroad(vW);
normal = habBump(-vViewPosition, normal, vec2(dot(gSlope, dFdx(vW.xz)), dot(gSlope, dFdy(vW.xz))) * habFar(dFdx(vW.xz) * uGroundC[0].y, dFdy(vW.xz) * uGroundC[0].y) + vec2(dFdx(clods), dFdy(clods)), habRelief() * uGroundBump);
`],
        ...LIGHT,
      ],
    })),

    grass: (own) => keep(lit(new THREE.MeshStandardMaterial({ side: THREE.DoubleSide }), {
      key: 'grass',
      uniforms: { ...common, ...own },
      vertexHead: /* glsl */ `
attribute vec4 hSpot;
attribute vec4 hBlade;
uniform float uTall;
#define HAB_NEAR ${GRASS_NEAR}.0
varying vec4 vG;
varying vec3 vW;
${LOOK_HEAD}
${WIND}
`,
      vertex: [
        ['beginnormal_vertex', /* glsl */ `
float gc = cos(hBlade.x), gs = sin(hBlade.x);
mat2 gr = mat2(gc, gs, -gs, gc);
vec3 objectNormal = normalize(vec3(gr * normal.xz * 0.55, 1.0).xzy);
`],
        ['begin_vertex', /* glsl */ `
vec3 spot = vec3(hSpot.x, hSpot.z + hSpot.w * uNoise, hSpot.y);
float away = distance(cameraPosition, spot);
// Fewer and broader blades with distance; each one shrinks away before it is left out.
float left = pow(clamp(HAB_NEAR / max(1.0, away), 0.0, 1.0), 1.7);
float grown = smoothstep(0.0, 0.18, left * 1.18 - hBlade.z);
vec3 blade = position * vec3(1.0 + away * 0.075, 1.0, 1.0 + away * 0.075);
blade.xz = gr * blade.xz;
float tall = uTall * hBlade.y * grown;
vec2 gust = habGust(spot.xz + blade.xz) * position.y * position.y * 0.42;
vec3 transformed = spot + vec3(blade.x * grown + gust.x * tall, blade.y * tall * (1.0 - 0.3 * min(1.0, dot(gust, gust) * 4.0)), blade.z * grown + gust.y * tall);
vG = vec4(position.y, hBlade.w, clamp(away / 40.0, 0.0, 1.0), hBlade.y);
vW = spot;
`],
      ],
      fragmentHead: /* glsl */ `
varying vec4 vG;
varying vec3 vW;
uniform vec4 uGrassA;
uniform vec4 uGrassB;
uniform float uGrassSub;
#define HAB_OPEN (0.3 + 0.7 * vG.x)
${LOOK_HEAD}
${LIGHT_HEAD}
`,
      fragment: [
        ['map_fragment', /* glsl */ `
{
  vec4 broad = texture(uMaps, vec3(vW.xz * 0.021, ${MACRO_LAYER}.0));
  vec4 near = texture(uMaps, vec3(vW.xz * 0.16, ${MACRO_LAYER}.0));
  float amount = 1.0 - (1.0 - uNoise) * (1.0 - uNoise);
  diffuseColor.rgb = mix(uGrassA.rgb, uGrassB.rgb, saturate(0.35 + (vG.y - 0.5) * 0.9 + (broad.r - 0.5) * 0.9 + (near.g - 0.5) * 0.55) * amount);
  diffuseColor.rgb *= 1.0 + ((broad.g - 0.5) * 0.6 + (near.r - 0.5) * 0.3) * amount;
  diffuseColor.rgb *= mix(mix(0.32, 1.25, vG.x), 0.92, vG.z);
}
${SUB('uGrassSub * (0.25 + 0.75 * vG.x)')}
`],
        ['roughnessmap_fragment', 'float roughnessFactor = clamp(uGrassA.a + (vG.y - 0.5) * 0.5 * uRough, 0.25, 1.0);'],
        ['normal_fragment_maps', 'normal *= faceDirection;\nnonPerturbedNormal = normal;'],
        ['aomap_fragment', 'reflectedLight.indirectDiffuse *= mix(0.45, 1.0, vG.x); reflectedLight.indirectSpecular *= vG.x * 0.6; reflectedLight.directSpecular *= vG.x * 0.7;'],
        ...LIGHT,
      ],
    })),

    swayDepth: () => keep(depth(false)),
    leafDepth: () => keep(depth(true)),
    setVolume(volume) {
      if (volume) for (const key of Object.keys(light)) light[key].value = volume.values[key]
      if (baked === (volume !== null)) return
      baked = volume !== null
      for (const material of made) material.needsUpdate = true
    },

    dispose() { for (const material of [...made]) material.dispose() },
  }
}
