import * as THREE from 'three'

import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'
import type { Models } from '../assets/models'
import { Screen } from '../light/screen'
import { Sky } from '../light/sky'
import { buildWorld } from '../world'
import { collectTriangles } from './collect'
import type { TraceScene } from './trace'

const WIDTH = 256, HEIGHT = 128

/**
 * A theme as light meets it: its triangles, its sky and its lamps. Built anew, as the page builds it,
 * and dropped again. `canvas` is only for reading the sky. Null when it has more than `most` triangles.
 */
export function surveyTheme(theme: HabitatTheme, models: Models, canvas?: OffscreenCanvas, most?: number): TraceScene | null {
  const renderer = new THREE.WebGLRenderer(canvas ? { canvas } : {})
  try {
    if (!renderer.extensions.has('EXT_color_buffer_float')) throw new Error('This browser cannot draw the sky in high range')
    const shared = { uTime: { value: 0 }, uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunColor: { value: new THREE.Color() }, uWind: { value: new THREE.Vector2() } }
    const world = buildWorld(theme, shared, null, models)
    const triangles = collectTriangles(theme, world, most)
    world.dispose()
    if (!triangles) return null
    const sky = new Sky(renderer, new Screen(renderer), new THREE.Scene(), true, { value: 0 })
    sky.setTheme(theme)
    const pixels = sky.read(WIDTH, HEIGHT), data = new Float32Array(WIDTH * HEIGHT * 3)
    for (let i = 0; i < WIDTH * HEIGHT; i++) for (let k = 0; k < 3; k++) data[i * 3 + k] = pixels[i * 4 + k] * theme.sky.ambient
    const strong = (c: THREE.Color, power: number): [number, number, number] => [c.r * power, c.g * power, c.b * power]
    return {
      triangles, sky: { width: WIDTH, height: HEIGHT, data },
      sun: { towards: sky.towards.toArray(), color: strong(sky.sunTint, sky.sunPower) },
      lamps: theme.lamps.map((lamp) => ({ at: [...lamp.at], color: strong(new THREE.Color(lamp.color), lamp.power), range: lamp.range })),
    }
  } finally {
    renderer.dispose()
    renderer.forceContextLoss()
  }
}

/** What a surface facing any way would mirror under the open sky, to say how much of it is left at a cell. */
export function openSky({ width, height, data }: TraceScene['sky']): number {
  let open = 0, weight = 0
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const w = Math.cos(((y + 0.5) / height - 0.5) * Math.PI), i = (y * width + x) * 3
    open += w * (data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722)
    weight += w
  }
  return open / weight
}
