import * as THREE from 'three'

import type { ThemeEye } from '../../../../packages/core/src/habitat-theme'
import type { MeshBuffer, Stuff } from './buffer'

/*
 * An eye with an iris: rings about the way it looks, so that the pupil and the
 * iris have clean edges however few triangles there are. The lid is half a shell
 * round the ball that a bone of its own turns shut.
 */

const ROUND = 28
/** Radians: how far back an open lid leans, and how far it turns from there to shut. */
const LID_OPEN = 2.08
export const LID_SHUT = 1.4

const rgb = (hex: string, k: number) => new THREE.Color(hex).multiplyScalar(k).convertLinearToSRGB().toArray().map((c) => Math.round(Math.min(1, c) * 255)) as [number, number, number]

type Rgb = [number, number, number]
/** Angle from the line of sight at each azimuth, and the colours on both sides of it. */
interface Ring { reach(azimuth: number): number; in: Rgb; out: Rgb }

/** `lean` turns the pole about the eye's own left-right axis. */
function dome(buffer: MeshBuffer, eye: ThemeEye, radius: number, lean: number, rings: Ring[], stuff: Stuff, paint: boolean, each: () => void): void {
  const turn = new THREE.Matrix4().makeRotationY(((eye.turn ?? 0) * Math.PI) / 180).multiply(new THREE.Matrix4().makeRotationX(lean))
  const n = new THREE.Vector3()
  let before = -1
  for (const ring of rings) for (const colour of [ring.in, ring.out]) {
    const start = buffer.count
    const own: Stuff = paint ? { ...stuff, a: [...colour, stuff.a[3]], b: [...colour, stuff.b[3]] } : stuff
    for (let i = 0; i <= ROUND; i++) {
      const a = (i / ROUND) * Math.PI * 2, b = ring.reach(a)
      n.set(Math.sin(a) * Math.sin(b), Math.cos(a) * Math.sin(b), Math.cos(b)).applyMatrix4(turn)
      const p = [eye.at[0] + n.x * radius, eye.at[1] + n.y * radius, eye.at[2] + n.z * radius]
      buffer.vertex(p, [n.x, n.y, n.z], p.map((c) => c / stuff.grain), [n.x, n.y, n.z], own)
      each()
    }
    if (before >= 0 && colour === ring.in) for (let i = 0; i < ROUND; i++) {
      const p = before + i, q = start + i
      buffer.index.push(p, q + 1, q, p, p + 1, q + 1)
    }
    before = start
  }
}

export function addEye(buffer: MeshBuffer, eye: ThemeEye, stuff: Stuff, each: () => void): void {
  const iris = eye.iris!
  const black: Rgb = [9, 7, 7], rim = rgb(iris, 0.1), edge = rgb(iris, 0.45), bright = rgb(iris, 1.3), dark: Rgb = [26, 18, 16]
  // Without a lid it is a toy's eye, a bead sewn on: dark to its edge.
  const white: Rgb = eye.lid ? [150, 136, 124] : dark
  const pupil = (a: number) => (eye.pupil === 'slit' ? 1 / Math.hypot(Math.sin(a) / 0.2, Math.cos(a) / 0.66) : 0.5)
  const at = (b: number) => () => b
  dome(buffer, eye, eye.size / 2, 0, [
    { reach: at(0), in: black, out: black },
    { reach: pupil, in: black, out: edge },
    { reach: (a) => pupil(a) + (0.95 - pupil(a)) * 0.45, in: bright, out: bright },
    { reach: at(0.95), in: edge, out: edge },
    { reach: at(1.08), in: rim, out: rim },
    { reach: at(1.14), in: rim, out: white },
    { reach: at(1.42), in: white, out: dark },
    { reach: at(1.8), in: dark, out: dark },
    { reach: at(2.4), in: dark, out: dark },
    { reach: at(Math.PI), in: dark, out: dark },
  ], stuff, true, each)
}

/** Drawn open; its edge then crosses the top of the iris. */
export function addLid(buffer: MeshBuffer, eye: ThemeEye, stuff: Stuff, each: () => void): void {
  const none: Rgb = [0, 0, 0]
  const at = (b: number): Ring => ({ reach: () => b, in: none, out: none })
  // The last ring turns in, which gives the edge some thickness.
  dome(buffer, eye, eye.size * 0.545, -LID_OPEN, [0, 0.3, 0.6, 0.9, 1.2, 1.45, 1.6].map(at), stuff, false, each)
}
