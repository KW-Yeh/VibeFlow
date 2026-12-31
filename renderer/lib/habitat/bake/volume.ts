import * as THREE from 'three'

import type { Bake } from './format'

/** Metres over which the grid's light gives way to the plain sky's at its sides. */
const FADE = 1.2

export interface Volume {
  /** By the name of its uniform. */
  values: Record<string, unknown>
  dispose(): void
}

export function createVolume({ grid, colour, lean }: Bake): Volume {
  const texture = (data: Uint32Array | Uint8Array) => {
    const t = new THREE.Data3DTexture(data as Uint8Array<ArrayBuffer>, ...grid.count)
    t.minFilter = t.magFilter = THREE.LinearFilter
    t.generateMipmaps = false
    t.needsUpdate = true
    return t
  }
  const light = texture(colour), way = texture(lean)
  light.format = THREE.RGBFormat
  light.type = THREE.UnsignedInt5999Type
  const size = new THREE.Vector3(...grid.count).multiplyScalar(grid.cell)
  return {
    values: { uBakeLight: light, uBakeLean: way, uBakeFrom: new THREE.Vector3(...grid.from), uBakeSize: size, uBakeCell: grid.cell },
    dispose() { light.dispose(); way.dispose() },
  }
}

/** One set for a whole world, whatever volume is in it. */
export const volumeUniforms = (volume: Volume | null): Record<string, { value: unknown }> =>
  Object.fromEntries(['uBakeLight', 'uBakeLean', 'uBakeFrom', 'uBakeSize', 'uBakeCell'].map((key) => [key, { value: volume?.values[key] ?? null }]))

export const VOLUME_HEAD = /* glsl */ `
#define HAB_BAKED
uniform highp sampler3D uBakeLight;
uniform highp sampler3D uBakeLean;
uniform vec3 uBakeFrom;
uniform vec3 uBakeSize;
uniform float uBakeCell;
`

/** After three has summed the light of the open sky: what the grid knows takes its place. */
export const VOLUME_LIGHT = /* glsl */ `
#include <lights_fragment_maps>
#ifdef HAB_BAKED
{
  mat3 habBack = transpose(mat3(viewMatrix));
  vec3 bakeN = habBack * geometryNormal, bakeFace = habBack * nonPerturbedNormal;
  vec3 bakeAt = habBack * geometryPosition + cameraPosition - uBakeFrom;
  vec3 bakeEdge = min(bakeAt, uBakeSize - bakeAt);
  float bakeIn = smoothstep(0.0, ${FADE.toFixed(1)}, min(bakeEdge.x, bakeEdge.z)) * smoothstep(-0.4, 0.0, bakeEdge.y);
  if (bakeIn > 0.0) {
    // Off the surface, or a cell on its far side would lend its light.
    vec3 bakeUv = clamp((bakeAt + bakeFace * uBakeCell * 0.75) / uBakeSize, 0.0, 1.0);
    vec3 bakeSum = texture(uBakeLight, bakeUv).rgb;
    vec4 bakeLean = texture(uBakeLean, bakeUv);
    vec3 bakeWay = (bakeLean.xyz * 255.0 - 128.0) / 127.0;
    float bakeLong = min(length(bakeWay), 0.95);
    // Light by direction from its average and its lean, without the dark side going below nothing.
    float bakeQ = 0.5 + 0.5 * dot(bakeN, bakeWay) / max(bakeLong, 1e-4);
    float bakeP = 1.0 + 2.0 * bakeLong, bakeA = (1.0 - bakeLong) / (1.0 + bakeLong);
    vec3 bakeE = PI * bakeSum * (bakeA + (1.0 - bakeA) * (bakeP + 1.0) * pow(saturate(bakeQ), bakeP));
    irradiance = mix(irradiance, bakeE, bakeIn);
    radiance *= mix(1.0, bakeLean.a, bakeIn);
  }
}
#endif
`
