import * as THREE from 'three'

import type { HabitatTheme, Surface, ThemeMaterial } from '../../../../packages/core/src/habitat-theme'
import { SURFACE_DEFAULTS, type SurfaceMaps } from './surfaces'

/** A theme's material with everything it left out filled in. */
export interface Stuff {
  surface: Surface
  layer: number
  /** sRGB 0-255, roughness. */
  a: [number, number, number, number]
  /** sRGB 0-255, metalness. */
  b: [number, number, number, number]
  grain: number
  subsurface: number
  glow: number
  accent: number
}

const bytes = (hex: string): [number, number, number] => {
  const n = parseInt(hex.slice(1), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}

const ACCENT: ThemeMaterial = { color: '#ffffff', surface: 'fabric', roughness: 0.8 }

export function resolveStuff(theme: HabitatTheme, name: string, maps: SurfaceMaps): Stuff {
  const m = name === 'accent' ? ACCENT : theme.materials[name]
  const d = SURFACE_DEFAULTS[m.surface]
  const a = bytes(m.color)
  // Darkened in light, not in sRGB, so "half" means the same for every colour.
  const b = m.color2 ? bytes(m.color2) : (a.map((c) => Math.min(255, c * Math.pow(d.second, 1 / 2.2))) as [number, number, number])
  return {
    surface: m.surface,
    layer: maps.layer(m.surface),
    a: [...a, Math.round((m.roughness ?? d.roughness) * 255)],
    b: [...b, Math.round((m.metalness ?? d.metalness) * 255)],
    grain: m.grain ?? d.grain,
    subsurface: m.subsurface ?? d.subsurface,
    glow: m.glow ?? (m.surface === 'screen' ? 1.2 : 0),
    accent: name === 'accent' ? 1 : 0,
  }
}

/** A mesh under construction, grown as parts are added. */
export class MeshBuffer {
  position: number[] = []
  normal: number[] = []
  tex: number[] = []
  texNormal: number[] = []
  a: number[] = []
  b: number[] = []
  fx: number[] = []
  index: number[] = []
  /** Characters only. */
  bones: number[] = []
  weights: number[] = []
  fur: number[] = []
  /** Only for a body with a picture of its own: the place on it (an eye has -2, all else -1) and the way the hair lies. */
  place: number[] = []
  lie: number[] = []

  get count(): number { return this.position.length / 3 }

  vertex(p: ArrayLike<number>, n: ArrayLike<number>, t: ArrayLike<number>, tn: ArrayLike<number>, stuff: Stuff, occlusion = 1, sway = 0): void {
    this.position.push(p[0], p[1], p[2])
    this.normal.push(n[0], n[1], n[2])
    this.tex.push(t[0], t[1], t[2], stuff.layer)
    this.texNormal.push(tn[0], tn[1], tn[2], occlusion)
    this.a.push(stuff.a[0], stuff.a[1], stuff.a[2], stuff.a[3])
    this.b.push(stuff.b[0], stuff.b[1], stuff.b[2], stuff.b[3])
    this.fx.push(stuff.subsurface, stuff.glow, sway, stuff.accent)
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.position), 3))
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.normal), 3))
    g.setAttribute('hTex', new THREE.BufferAttribute(new Float32Array(this.tex), 4))
    g.setAttribute('hNor', new THREE.BufferAttribute(Int8Array.from(this.texNormal, (v) => Math.round(v * 127)), 4, true))
    g.setAttribute('hA', new THREE.BufferAttribute(new Uint8Array(this.a), 4, true))
    g.setAttribute('hB', new THREE.BufferAttribute(new Uint8Array(this.b), 4, true))
    g.setAttribute('hFx', new THREE.BufferAttribute(new Float32Array(this.fx), 4))
    if (this.bones.length) {
      g.setAttribute('skinIndex', new THREE.BufferAttribute(new Uint8Array(this.bones), 4))
      g.setAttribute('skinWeight', new THREE.BufferAttribute(new Float32Array(this.weights), 4))
      g.setAttribute('hFur', new THREE.BufferAttribute(new Float32Array(this.fur), 1))
    }
    if (this.place.length) {
      g.setAttribute('hPlace', new THREE.BufferAttribute(new Float32Array(this.place), 2))
      g.setAttribute('hLie', new THREE.BufferAttribute(new Float32Array(this.lie), 3))
    }
    g.setIndex(this.count > 65535 ? new THREE.BufferAttribute(new Uint32Array(this.index), 1) : new THREE.BufferAttribute(new Uint16Array(this.index), 1))
    return g
  }
}
