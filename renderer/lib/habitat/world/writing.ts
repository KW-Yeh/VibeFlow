import * as THREE from 'three'

import type { HabitatTheme, ThemePart } from '../../../../packages/core/src/habitat-theme'

/* Everything written in a theme, on one picture: signs and scrolls are cut out of their material by it. */

const FONT = '"Klee One", "Kaiti TC", "BiauKai", "DFKai-SB", "Hiragino Mincho ProN", "Yu Mincho", "Noto Serif CJK TC", "Songti TC", "PMingLiU", serif'
const SIZE = 1024

export interface Writing {
  texture: THREE.Texture | null
  /** Where a part's words are: left, bottom, width and height in the picture, and their own width over height. */
  find(part: ThemePart): { x: number; y: number; w: number; h: number; shape: number } | null
  dispose(): void
}

const downwards = (part: ThemePart) => part.size[1] > part.size[0] * 1.2
const keyOf = (part: ThemePart) => `${downwards(part) ? 'v' : 'h'}${part.text}`

export function buildWriting(theme: HabitatTheme): Writing {
  const wanted = new Map<string, { letters: string[]; down: boolean }>()
  for (const object of Object.values(theme.objects)) for (const part of object.parts ?? []) {
    if (part.shape === 'text' && part.text) wanted.set(keyOf(part), { letters: [...part.text], down: downwards(part) })
  }
  const spots = new Map<string, { x: number; y: number; w: number; h: number; shape: number }>()
  // Where light is worked out (bake/worker.ts) nothing is written, as nobody reads it.
  if (!wanted.size || typeof document === 'undefined') return { texture: null, find: () => null, dispose() {} }

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const pen = canvas.getContext('2d')!
  // As large as lets everything fit, shelf by shelf.
  let size = 160
  const layout = (draw: boolean): boolean => {
    let x = 4, y = 4, shelf = 0
    for (const [key, { letters, down }] of wanted) {
      pen.font = `600 ${size}px ${FONT}`
      const step = size * 1.06
      const wide = down ? size * 1.1 : Math.max(size * 0.5, pen.measureText(letters.join('')).width + size * 0.1), tall = down ? step * letters.length + size * 0.08 : size * 1.2
      if (x + wide > SIZE - 4) { x = 4; y += shelf + 6; shelf = 0 }
      if (x + wide > SIZE - 4 || y + tall > SIZE - 4) return false
      if (draw) {
        if (down) letters.forEach((letter, i) => pen.fillText(letter, x + wide / 2, y + step * (i + 0.54)))
        else pen.fillText(letters.join(''), x + wide / 2, y + tall / 2)
        spots.set(key, { x: x / SIZE, y: 1 - (y + tall) / SIZE, w: wide / SIZE, h: tall / SIZE, shape: wide / tall })
      }
      x += wide + 6
      shelf = Math.max(shelf, tall)
    }
    return true
  }
  while (size > 12 && !layout(false)) size *= 0.85
  pen.fillStyle = '#fff'
  pen.textAlign = 'center'
  pen.textBaseline = 'middle'
  layout(true)
  const texture = new THREE.CanvasTexture(canvas)
  texture.anisotropy = 4
  return { texture, find: (part) => spots.get(keyOf(part)) ?? null, dispose: () => texture.dispose() }
}
