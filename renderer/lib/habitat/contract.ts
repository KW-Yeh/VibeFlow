import type * as THREE from 'three'

import type { CameraMode, HabitatTheme, Look, Vec3 } from '../../../packages/core/src/habitat-theme'
import type { Models } from './assets/models'
import type { Bake } from './bake/format'

// What the parts of the habitat's drawing know of each other. The page sees
// only HabitatEngine; world, light and residents see only what is named here.
// Everything under lib/habitat is loaded with a dynamic import: three.js has no
// place in the first bundle.

/** What an agent is doing, as the scene shows it. */
export type Mood = 'asleep' | 'idle' | 'working' | 'waiting'

export interface Resident {
  id: string
  name: string
  /** A key of the theme's characters. */
  character: string
  color: string
  mood: Mood
  /** 0 to 1 each: how fast it moves, how close it keeps to others, how much it stays at its station. */
  energy: number
  warmth: number
  rigor: number
}

/** Where a resident's label goes on the canvas, in CSS pixels. */
export interface LabelSpot {
  id: string
  x: number
  y: number
  /** Metres from the camera. */
  distance: number
  /** Off screen or behind the camera. */
  hidden: boolean
  /** What it does at its station (`ThemeStation.activity`); only while it works there. */
  activity?: string
}

/** CSS pixels of the canvas covered by panels, so a followed resident stays in view. */
export interface Inset {
  left: number
  right: number
  bottom: number
}

export interface HabitatEngine {
  /** `bake`: the theme's light worked out beforehand (bake/load.ts); without it everything is lit live. `models`: the library's that it names (assets/models.ts). */
  setTheme(theme: HabitatTheme, bake?: Bake | null, models?: Models): void
  /** Other light for the theme there is, without building it again; null = lit live. The drawing goes on meanwhile. */
  setLight(bake: Bake | null): void
  setLook(look: Look): void
  setResidents(residents: Resident[]): void
  setCamera(mode: CameraMode): void
  /** Ease the camera to a resident and follow it; null, after one, goes back to the whole scene. */
  focus(id: string | null): void
  /** Nearer (below 0) or farther. */
  zoom(amount: number): void
  /** Back to the whole scene. */
  home(): void
  /** Centre the view in what the panels leave free. */
  setInset(inset: Inset): void
  /** Draws only while active. */
  setActive(active: boolean): void
  /** Fewer moving things and no motion blur (prefers-reduced-motion). */
  setReducedMotion(reduced: boolean): void
  /** Tells `onPace` how drawing goes. */
  setMeasuring(on: boolean): void
  dispose(): void
}

/** How hard the scene is to draw, over about the last second. */
export interface Pace {
  /** Milliseconds from one frame to the next; never less than the display's own beat. */
  frame: number
  /** Milliseconds the graphics card worked on each, when the browser tells. */
  gpu: number | null
  /** Width drawn, as a share of the full resolution: it goes down by itself when frames are slow. */
  scale: number
}

export interface EngineEvents {
  /** The person clicked a resident, or nothing. */
  onPick(id: string | null): void
  /** Every drawn frame, for labels placed without React. The array is reused. */
  onLabels(spots: readonly LabelSpot[]): void
  /** The camera changed mode by itself (a focus leaves first person). */
  onCamera(mode: CameraMode): void
  /** The person moved the view off the one it followed. */
  onLetGo(): void
  onError(message: string): void
  /** About once a second, while measuring. */
  onPace(pace: Pace): void
}

/** Written by the light, read by every material. One object for the engine's whole life. */
export interface SharedUniforms {
  uTime: { value: number }
  /** Towards the sun. */
  uSunDir: { value: THREE.Vector3 }
  uSunColor: { value: THREE.Color }
  /** xz direction times strength. */
  uWind: { value: THREE.Vector2 }
}

/** Ground, objects and materials of one theme (lib/habitat/world). */
export interface World {
  group: THREE.Group
  /** Ground height, sunk under water. */
  heightAt(x: number, z: number): number
  /** Circles characters walk around. */
  obstacles: readonly { x: number; z: number; radius: number }[]
  /** Noise, normal, roughness and subsurface act here. */
  setLook(look: Look): void
  /** `keep` leaves the light before it at hand, to go back to. */
  setLight(bake: Bake | null, keep?: boolean): void
  /** One character's meshes, joints as named groups under `root` (feet at the origin, facing +z). */
  buildCharacter(key: string, accent: string): CharacterRig
  /** Walls that stand between the camera and the scene step aside. */
  update(dt: number, camera: THREE.Camera): void
  dispose(): void
}

export interface CharacterRig {
  root: THREE.Group
  /** Every joint the theme names, plus `body`. A joint's rest position is its pivot. */
  joints: Record<string, THREE.Object3D>
  /** Scaled flat in y to blink. */
  eyes: THREE.Object3D[]
  /** The upper lid of each eye that has one; it turns about x to close, and such an eye is not scaled. */
  lids: (THREE.Object3D | null)[]
  dispose(): void
}

/** Sky, sun, lamps, mirrors, particles and the post passes (lib/habitat/light). */
export interface Stage {
  setTheme(theme: HabitatTheme, heightAt: (x: number, z: number) => number, baked?: boolean): void
  /** The theme's lamps and sky come from a bake from now on, or no longer. */
  setBaked(baked: boolean): void
  /** Has the shaders made that a bake calls for, once the world is set to it; nothing on screen changes. */
  prepareBaked(camera: THREE.Camera): void
  setLook(look: Look): void
  setReducedMotion(reduced: boolean): void
  resize(width: number, height: number, pixelRatio: number): void
  /** Advances the stage's own things and draws one frame to the canvas. */
  render(camera: THREE.PerspectiveCamera, dt: number): void
  dispose(): void
}

export type BuildWorld = (theme: HabitatTheme, shared: SharedUniforms, bake?: Bake | null, models?: Models) => World
export type CreateStage = (renderer: THREE.WebGLRenderer, scene: THREE.Scene, shared: SharedUniforms) => Stage
export type CreateEngine = (canvas: HTMLCanvasElement, events: EngineEvents) => HabitatEngine

export type { Vec3 }
