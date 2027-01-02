/*
 * What a habitat theme is (docs/features/agent-habitat). A theme is data an agent
 * writes, never code: the page that draws it holds the socket that starts agents,
 * so nothing in a theme may run or be fetched. Renderer-safe.
 *
 * Units are metres and degrees; +y is up and things face +z.
 */

import { MESHES } from './habitat-meshes'

export type Vec3 = [number, number, number]
export type Vec2 = [number, number]
/** `#rrggbb` */
export type Hex = string

export const LOOK_KEYS = [
  'noise', 'normal', 'roughness', 'ao', 'sky', 'shadow',
  'reflection', 'subsurface', 'volumetric', 'motionBlur', 'grade', 'particles',
] as const
export type LookKey = (typeof LOOK_KEYS)[number]
/** How strongly each aspect shows, 0 (off, costs nothing) to 1. */
export type Look = Record<LookKey, number>

export const LOOK_ASPECTS: Record<LookKey, { label: string; term: string; hint: string }> = {
  noise: { label: '程序噪聲', term: 'Procedural noise', hint: '地形起伏與顏色的自然不均勻' },
  normal: { label: '法線貼圖', term: 'Normal maps', hint: '表面的細部凹凸，例如樹皮與布紋' },
  roughness: { label: '粗糙度貼圖', term: 'Roughness maps', hint: '同一表面上有的地方亮、有的地方霧' },
  ao: { label: '環境光遮蔽', term: 'Ambient occlusion', hint: '角落與接觸處的暗部' },
  sky: { label: 'HDRi 天空', term: 'HDRi sky', hint: '由高動態範圍的天空照亮場景' },
  shadow: { label: '柔和陰影', term: 'Soft shadow', hint: '離物體愈遠，影子邊緣愈模糊' },
  reflection: { label: '平面反射', term: 'Planar reflection', hint: '水面與亮面地板的倒影' },
  subsurface: { label: '次表面散射', term: 'Subsurface scattering', hint: '光透過耳朵、葉片與皮膚' },
  volumetric: { label: '體積光', term: 'Volumetric light', hint: '空氣中看得見的光束與霧' },
  motionBlur: { label: '動態模糊', term: 'Motion blur', hint: '鏡頭與角色移動時的殘影' },
  grade: { label: '調色', term: 'Color grade', hint: '整體色調、對比與暗角' },
  particles: { label: '粒子', term: 'Particles', hint: '花粉、灰塵、螢火蟲與落葉' },
}

/** What a material looks like up close; picks its generated noise, normal and roughness maps. */
export const SURFACES = [
  'plain', 'grass', 'soil', 'bark', 'wood', 'leaf', 'stone', 'plaster', 'brick', 'tile', 'metal',
  'fabric', 'carpet', 'fur', 'feather', 'skin', 'paper', 'glass', 'screen', 'tatami',
] as const
export type Surface = (typeof SURFACES)[number]

export interface ThemeMaterial {
  color: Hex
  /** A second colour the noise mixes in. */
  color2?: Hex
  surface: Surface
  /** 0 mirror-like to 1 chalky. */
  roughness?: number
  /** 0 or 1 in practice. */
  metalness?: number
  /** How much light passes through: ears, leaves, skin. */
  subsurface?: number
  /** Light given off, 0 to 20; above 1 blooms. */
  glow?: number
  /** Size in metres of one repeat of the surface pattern. */
  grain?: number
}

export const SHAPES = [
  'box', 'sphere', 'capsule', 'cylinder', 'cone', 'torus', 'lathe', 'foliage',
  'tube', 'petal', 'cushion', 'drape', 'curtain', 'text', 'mesh',
] as const
export type Shape = (typeof SHAPES)[number]

/** The same part again and again; a list of these multiplies, the first one innermost. */
export interface ThemeRepeat {
  count: number
  /** From one copy to the next, in metres along the part's own axes (after its `turn`). */
  step?: Vec3
  /** Degrees each copy goes on round the object's own y axis. */
  spin?: number
  /** Every other row of this repeat starts this share of the first repeat's step further on: roof tiles, bricks. */
  stagger?: number
}

export interface ThemePart {
  /**
   * `foliage` fills the ellipsoid with leaf cards; `lathe` turns `profile` about y; `tube` follows `path`;
   * `petal` is one curved leaf from its foot (bottom) to its tip, leaning over by its depth; `cushion` is a
   * puffed square; `drape` is a cloth hanging over its own flat top; `curtain` hangs in folds; `text` is
   * writing cut out of the material, facing +z; `mesh` is a finer shape that ships with VibeFlow.
   */
  shape: Shape
  /** Full width, height and depth in metres, before `turn`. A capsule and a cylinder stand along y; a torus lies flat. */
  size: Vec3
  /** Centre of the part, from the object's origin (the middle of its footprint). */
  at?: Vec3
  turn?: Vec3
  /** A key of the theme's materials, or `accent`: the agent's own colour. */
  material: string
  /** box: how round the edges are, 0 to 1. */
  round?: number
  /** cylinder / box: top width over bottom width. */
  taper?: number
  /** torus: tube thickness over ring radius, default 0.3. */
  tube?: number
  /** lathe: [radius 0-1, height 0-1] from bottom to top. */
  profile?: Vec2[]
  /** Parts with a blend under one joint melt into a single smooth surface; the value is the seam width in metres. */
  blend?: number
  /** tube: points it passes through, each as a share of `size` from -0.5 to 0.5. */
  path?: Vec3[]
  /** tube: metres across; `taper` thins it towards the end. */
  thick?: number
  /** curtain, drape: how many folds. */
  folds?: number
  /** text: what it says, up to 12 characters. Written downwards when the part is taller than wide. */
  text?: string
  /** mesh: which one, by its name in habitat-meshes.ts; it is stretched to fill `size`. */
  mesh?: string
  /** Darker (-1) to lighter (1) than its material. */
  tone?: number
  repeat?: ThemeRepeat[]
  /** How unlike each other the repeated copies are, 0 to 1: place, turn and tone. */
  vary?: number
  /** Characters only: which joint moves this part; absent = `body`. */
  joint?: string
}

export interface ThemeObject {
  /** Its shape, part by part; or `asset` instead. */
  parts?: ThemePart[]
  /** A thing of the library by name (habitat-assets.ts): `sofa-01`, or `farm.barrel` from a built-in theme. Never a path. */
  asset?: string
  /** Characters walk around a circle of this radius. */
  solid?: number
  /** Bends in the wind, 0 to 1. */
  sway?: number
}

export interface ThemePlacement {
  object: string
  /** `at[1]` counts from the ground there. */
  at?: Vec3
  /** Turn about y. */
  turn?: number
  scale?: number
  /** Many copies in a line through these points [x, z], each turned along it: fences, stepping stones, lanterns. */
  row?: { points: Vec2[]; count: number }
  /**
   * A wall that steps aside: the compass direction it stands in as seen from the middle of the scene, in degrees
   * (0 = +z, 90 = +x). It fades out while the camera looks from there, and still casts its shadow.
   */
  cutaway?: number
  /** Many copies instead of one: a random spread that keeps off stations, paths, mirrors and rests. */
  scatter?: { count: number; area: [x: number, z: number, width: number, depth: number]; seed?: number; scale?: Vec2; keepOff?: number }
}

export const GAITS = ['biped', 'quadruped', 'bird', 'hover'] as const
export type Gait = (typeof GAITS)[number]

/** Joints the engine animates when a character has them; any other name simply follows its parent. */
export const JOINTS = [
  'body', 'head', 'jaw', 'earL', 'earR', 'tail', 'armL', 'armR', 'foreL', 'foreR',
  'legL', 'legR', 'shinL', 'shinR', 'legFL', 'legFR', 'legBL', 'legBR', 'wingL', 'wingR',
  // A four-legged body that bends: its back, its neck, its tail, and every leg down to the paw.
  'spine', 'chest', 'neck', 'tail2', 'tail3',
  'shinFL', 'shinFR', 'shinBL', 'shinBR', 'footFL', 'footFR', 'footBL', 'footBR', 'pawFL', 'pawFR', 'pawBL', 'pawBR',
] as const

/** One ring of points round a limb, square to the way the limb runs. */
export interface ThemeRing {
  at: Vec3
  /** Metres across (along x), and through: height for a limb that lies, depth for one that hangs. */
  size: Vec2
  /** Another than the limb's own. */
  material?: string
}

/** One stroke on a finished body: presses it out (a cheek, a muscle) or in (a crease), along `to` if it has one. */
export interface ThemeStroke {
  at: Vec3
  to?: Vec3
  /** Metres from there to where it has faded out. */
  reach: number
  /** Metres outwards; below 0 inwards. */
  push: number
  mirror?: boolean
}

/** A tube of rings. It grows out of another limb, or stands by itself (the trunk, the head). */
export interface ThemeLimb {
  /** The joints along it, from its root to its tip; each takes over from the one before around its pivot. */
  joints: string[]
  material: string
  rings: ThemeRing[]
  /** Place in the list of the limb it grows out of; one further up, and not a mirrored one. */
  from?: number
  /** Place in the list of the limb its other end grows into: a neck into a head. */
  to?: number
  /** How many squares of the other limb make room for it, round that limb and along it. Its own rings have as many points as that hole. */
  open?: Vec2
  /** Points in each ring, for a limb by itself; even. Default 16. */
  around?: number
  /** Also made on the other side; its joints end in `L` and get an `R` there. */
  mirror?: boolean
}

/**
 * A body as one surface of rings, made by limbs: the other way to build a character, beside melted parts. Rings run
 * round every joint, which lets it bend without losing its thickness. `paint` colours what lies in an ellipsoid,
 * `sculpt` gives it the forms that rings are too coarse for.
 */
export interface ThemeSkin {
  limbs: ThemeLimb[]
  paint?: { at: Vec3; size: Vec3; material: string; mirror?: boolean }[]
  sculpt?: ThemeStroke[]
  /**
   * Gives the body a picture of its own and combs its hair. `comb`: hair near the line lies from `at` to `to`, `length`
   * times as long as its material makes it, `lay` from upright (0) to flat (1). `marks`: thin lines and small spots of
   * colour; `ragged` 0 is a clean edge, `hair` how much of its hair the skin keeps there.
   */
  coat?: {
    comb?: { at: Vec3; to: Vec3; reach: number; length?: number; lay?: number; mirror?: boolean }[]
    marks?: { at: Vec3; to?: Vec3; reach: number; material: string; soft?: number; strength?: number; ragged?: number; hair?: number; mirror?: boolean }[]
  }
}

export interface ThemeCharacter {
  /** Shown in the character picker: 「柴犬」、「資深工程師」. */
  label: string
  gait: Gait
  /** Metres, for the name label. */
  height: number
  /** With a `skin`, only what is not one with the body: a collar, a nose. */
  parts: ThemePart[]
  skin?: ThemeSkin
  /** Draws the melted body as one skin of rings, which bends better and has eyes that close. Left as it is where that does not come out well. */
  rings?: boolean
  /** Where each joint turns, from the character's origin at its feet. `body` needs no entry; a parent defaults to `body`. */
  joints: Record<string, { pivot: Vec3; parent?: string }>
  /** Eyes: small dark glossy spheres that blink. With the material of its `iris` an eye has an iris and a pupil; with that of its `lid`, lids that close. */
  eyes?: { at: Vec3; size: number; joint?: string; iris?: string; lid?: string }[]
  /** Metres a second at a walk. */
  speed?: number
  /** Only for who picks it: no agent is given it by itself. */
  trial?: boolean
}

export const POSES = ['stand', 'sit', 'type', 'graze', 'perch'] as const
export type Pose = (typeof POSES)[number]

/** Where one agent works. Agents beyond the last station share them, standing beside. */
export interface ThemeStation {
  at: Vec3
  /** Turn about y; 0 looks along +z. */
  turn?: number
  /** What working looks like. A seated pose puts the character's hips at `seat`. */
  pose: Pose
  seat?: number
  /** Shown on the agent's label while it works: 「整理乾草」. */
  activity?: string
  /** Objects standing at this station; positions are from the station. */
  props?: ThemePlacement[]
}

export interface ThemeMirror {
  shape: 'rect' | 'ellipse'
  at: Vec3
  size: Vec2
  color: Hex
  /** `water` ripples and sinks the ground under it; `floor` lies flush and dry; `wet` is ground after rain, with puddles. */
  kind: 'water' | 'floor' | 'wet'
  /** 0 clear to 1 blurred. */
  blur?: number
}

export interface ThemeLamp {
  at: Vec3
  color: Hex
  /** Candela-ish; a desk lamp is about 5, a ceiling light 20. */
  power: number
  range: number
  /** Aimed at this point; absent = shines all round. */
  to?: Vec3
  /** Cone in degrees when aimed. */
  angle?: number
}

export const PARTICLES = ['pollen', 'dust', 'fireflies', 'leaves', 'petals', 'snow', 'rain', 'steam', 'sparks'] as const
export type ParticleKind = (typeof PARTICLES)[number]

export interface ThemeParticles {
  kind: ParticleKind
  color: Hex
  count: number
  /** Metres across one particle. */
  size: number
  /** Centre and full size of the box they fill. */
  at: Vec3
  area: Vec3
  /** 0 to 1. */
  speed?: number
}

export interface ThemeEffects {
  /** How soft things nearer or farther than the middle of the scene are, 0 to 1: a miniature. */
  focus?: number
  /** Light along the edges of characters. */
  rim?: { color: Hex; strength: number }
  /** The net of light that waves throw on what lies under them, 0 to 1. */
  caustics?: number
  /** Glow round bright things, 0 to 1; absent = 0.3. */
  bloom?: number
}

export interface ThemeStyle {
  grade: {
    exposure: number
    /** -1 cold to 1 warm. */
    temperature: number
    /** 1 = unchanged. */
    contrast: number
    saturation: number
    /** Tint of the dark and the bright parts. */
    shadows: Hex
    highlights: Hex
    vignette: number
  }
  /** Colour and thickness (0 to 1) of the air the beams show in. */
  air: { color: Hex; density: number }
  /** Extras, each absent = off. */
  effects?: ThemeEffects
}

export type CameraMode = 'orbit' | 'first'

export interface HabitatTheme {
  version: 1
  name: string
  description: string
  /** What the agents are here: 「動物」、「同事」. */
  residents: string
  /** The page around the scene. */
  ui: { panel: 'left' | 'right'; roster: 'side' | 'bottom'; accent: Hex; labels: 'always' | 'hover' }
  camera: {
    start: CameraMode
    orbit: { from: Vec3; to: Vec3; fov: number }
    first: { from: Vec3; to: Vec3; fov: number }
    /** Half-width and half-depth the first-person walk stays in. */
    bounds: Vec2
  }
  sky: {
    /** Degrees above the horizon; below 0 is night. */
    sunHeight: number
    /** Degrees about y; 0 stands at +z. */
    sunTurn: number
    sunColor: Hex
    sunPower: number
    zenith: Hex
    horizon: Hex
    /** 0 to 1. */
    clouds: number
    stars: number
    /** Light from the sky on everything, about 1 outdoors. */
    ambient: number
  }
  ground: {
    size: Vec2
    material: string
    /** Hills: how high, how wide, and the radius about the origin that stays flat. */
    relief?: { height: number; scale: number; flat: number }
    /** Blades standing on the ground, thinned near paths and stations. */
    cover?: { material: string; density: number; height: number }
    paths?: { points: Vec2[]; width: number; material: string }[]
  }
  materials: Record<string, ThemeMaterial>
  objects: Record<string, ThemeObject>
  characters: Record<string, ThemeCharacter>
  placements: ThemePlacement[]
  stations: ThemeStation[]
  /** Where agents stroll when idle: centre x, z and full width, depth. */
  roam: [x: number, z: number, width: number, depth: number][]
  /** Where agents that are not running sleep; their station when absent. */
  rests?: { at: Vec3; turn?: number }[]
  mirrors: ThemeMirror[]
  lamps: ThemeLamp[]
  particles: ThemeParticles[]
  style: ThemeStyle
  look: Look
}

/** What keeps a theme drawable on an ordinary laptop. */
export const THEME_LIMITS = {
  bytes: 512_000, materials: 96, repeats: 600, objects: 80, partsPerObject: 120, characters: 24, placements: 400, copies: 6000,
  stations: 24, mirrors: 3, lamps: 8, particleSets: 6, particles: 4000, ground: 200,
} as const

export interface ThemeProblem {
  /** Where: `objects.oak.parts[2].size`. */
  path: string
  message: string
}

export const FLAT_LOOK = Object.fromEntries(LOOK_KEYS.map((key) => [key, 0])) as Look

export function resolveLook(theme: Pick<HabitatTheme, 'look'>, own?: Partial<Look> | null): Look {
  return Object.fromEntries(LOOK_KEYS.map((key) => [key, own?.[key] ?? theme.look[key]])) as Look
}

type Check = (value: unknown, path: string, out: ThemeProblem[]) => void
type Fields = Record<string, Check>

const say = (out: ThemeProblem[], path: string, message: string) => { out.push({ path: path || '(root)', message }) }
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

const num = (min: number, max: number): Check => (value, path, out) => {
  if (typeof value !== 'number' || !Number.isFinite(value)) say(out, path, 'must be a number')
  else if (value < min || value > max) say(out, path, `must be between ${min} and ${max}, is ${value}`)
}
const whole = (min: number, max: number): Check => (value, path, out) => {
  num(min, max)(value, path, out)
  if (typeof value === 'number' && Number.isFinite(value) && !Number.isInteger(value)) say(out, path, 'must be a whole number')
}
const text = (max: number, min = 0): Check => (value, path, out) => {
  if (typeof value !== 'string') say(out, path, 'must be text')
  else if (value.trim().length < min || value.length > max) say(out, path, `must be ${min} to ${max} characters`)
}
const hex: Check = (value, path, out) => {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) say(out, path, 'must be a colour like #a1b2c3')
}
const oneOf = (allowed: readonly string[]): Check => (value, path, out) => {
  if (typeof value !== 'string' || !allowed.includes(value)) say(out, path, `must be one of ${allowed.join(', ')}`)
}
const tuple = (...items: Check[]): Check => (value, path, out) => {
  if (!Array.isArray(value) || value.length !== items.length) say(out, path, `must be a list of ${items.length}`)
  else items.forEach((item, i) => item(value[i], `${path}[${i}]`, out))
}
const list = (item: Check, max: number, min = 0): Check => (value, path, out) => {
  if (!Array.isArray(value)) say(out, path, 'must be a list')
  else if (value.length < min || value.length > max) say(out, path, `must have ${min} to ${max} entries, has ${value.length}`)
  else value.forEach((entry, i) => item(entry, `${path}[${i}]`, out))
}
const named = (item: Check, max: number, min = 0): Check => (value, path, out) => {
  if (!isRecord(value)) return say(out, path, 'must be an object')
  const names = Object.keys(value)
  if (names.length < min || names.length > max) say(out, path, `must have ${min} to ${max} entries, has ${names.length}`)
  else for (const name of names) {
    if (!/^[A-Za-z][\w-]{0,39}$/.test(name) || name === 'constructor') say(out, `${path}.${name.slice(0, 40)}`, 'must be named with letters, digits, - or _')
    else item(value[name], `${path}.${name}`, out)
  }
}
const shape = (required: Fields, optional: Fields = {}): Check => (value, path, out) => {
  if (!isRecord(value)) return say(out, path, 'must be an object')
  const at = (key: string) => (path ? `${path}.${key}` : key)
  for (const [key, check] of Object.entries(required)) {
    if (value[key] === undefined) say(out, at(key), 'is missing')
    else check(value[key], at(key), out)
  }
  for (const [key, check] of Object.entries(optional)) if (value[key] !== undefined) check(value[key], at(key), out)
  for (const key of Object.keys(value)) {
    if (!Object.hasOwn(required, key) && !Object.hasOwn(optional, key)) say(out, at(key.slice(0, 40)), 'is not a known field')
  }
}

const L = THEME_LIMITS
const unit = num(0, 1)
const place = num(-L.ground, L.ground)
const at3 = tuple(place, place, place)
const turn = num(-360, 360)
const turn3 = tuple(turn, turn, turn)
const key = text(40, 1)
const rect = tuple(place, place, num(0.1, L.ground), num(0.1, L.ground))

const half = num(-0.5, 0.5)

/** The name of a thing in the library: its folder there, so nothing that could lead out of it. */
export const ASSET_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const asset: Check = (value, path, out) => {
  if (typeof value !== 'string' || !(ASSET_NAME.test(value) || /^[a-z]{1,20}\.[A-Za-z]{1,40}$/.test(value))) say(out, path, 'must be the name of a model listed in ASSETS.md')
}

const part = shape(
  { shape: oneOf(SHAPES), size: tuple(num(0.002, L.ground), num(0.002, L.ground), num(0.002, L.ground)), material: key },
  { at: at3, turn: turn3, round: unit, taper: num(0, 3), tube: num(0.02, 1), profile: list(tuple(unit, unit), 32, 2), blend: num(0, 1), joint: key,
    path: list(tuple(half, half, half), 16, 2), thick: num(0.002, 10), folds: whole(1, 40), text: text(12, 1), mesh: key, tone: num(-1, 1), vary: unit,
    repeat: list(shape({ count: whole(1, 200) }, { step: at3, spin: turn, stagger: num(-1, 1) }), 3, 1) }
)
const yes: Check = (value, path, out) => { if (typeof value !== 'boolean') say(out, path, 'must be true or false') }
const skin = shape({
  limbs: list(shape({
    joints: list(key, 8, 1), material: key,
    rings: list(shape({ at: at3, size: tuple(num(0.002, 10), num(0.002, 10)) }, { material: key }), 24, 2),
  }, { from: whole(0, 23), to: whole(0, 23), open: tuple(whole(1, 8), whole(1, 8)), around: whole(6, 32), mirror: yes }), 24, 1),
}, { paint: list(shape({ at: at3, size: tuple(num(0.002, 10), num(0.002, 10), num(0.002, 10)), material: key }, { mirror: yes }), 24),
  sculpt: list(shape({ at: at3, reach: num(0.002, 2), push: num(-0.5, 0.5) }, { to: at3, mirror: yes }), 80),
  coat: shape({}, {
    comb: list(shape({ at: at3, to: at3, reach: num(0.002, 2) }, { length: num(0, 4), lay: unit, mirror: yes }), 60),
    marks: list(shape({ at: at3, reach: num(0.001, 2), material: key }, { to: at3, soft: num(0.01, 1), strength: unit, ragged: num(0, 2), hair: unit, mirror: yes }), 60),
  }) })
const placement = shape({ object: key }, {
  at: at3, turn, scale: num(0.05, 20), cutaway: turn,
  row: shape({ points: list(tuple(place, place), 16, 2), count: whole(2, 200) }),
  scatter: shape({ count: whole(1, 3000), area: rect }, { seed: whole(0, 1e9), scale: tuple(num(0.05, 20), num(0.05, 20)), keepOff: num(0, 50) }),
})
const view = shape({ from: at3, to: at3, fov: num(15, 100) })

const themeCheck = shape({
  version: (value, path, out) => { if (value !== 1) say(out, path, 'must be 1') },
  name: text(40, 1),
  description: text(400),
  residents: text(20, 1),
  ui: shape({ panel: oneOf(['left', 'right']), roster: oneOf(['side', 'bottom']), accent: hex, labels: oneOf(['always', 'hover']) }),
  camera: shape({ start: oneOf(['orbit', 'first']), orbit: view, first: view, bounds: tuple(num(0.5, L.ground), num(0.5, L.ground)) }),
  sky: shape({ sunHeight: num(-90, 90), sunTurn: turn, sunColor: hex, sunPower: num(0, 20), zenith: hex, horizon: hex, clouds: unit, stars: unit, ambient: num(0, 4) }),
  ground: shape({ size: tuple(num(2, L.ground), num(2, L.ground)), material: key }, {
    relief: shape({ height: num(0, 30), scale: num(1, L.ground), flat: num(0, L.ground) }),
    cover: shape({ material: key, density: unit, height: num(0.01, 2) }),
    paths: list(shape({ points: list(tuple(place, place), 32, 2), width: num(0.1, 20), material: key }), 12),
  }),
  materials: named(shape({ color: hex, surface: oneOf(SURFACES) }, {
    color2: hex, roughness: unit, metalness: unit, subsurface: unit, glow: num(0, 20), grain: num(0.01, 20),
  }), L.materials, 1),
  objects: named(shape({}, { parts: list(part, L.partsPerObject, 1), asset, solid: num(0, 50), sway: unit }), L.objects),
  characters: named(shape({
    label: text(20, 1), gait: oneOf(GAITS), height: num(0.1, 10), parts: list(part, L.partsPerObject, 1),
    joints: named(shape({ pivot: at3 }, { parent: key }), 32),
  }, { eyes: list(shape({ at: at3, size: num(0.002, 1) }, { joint: key, iris: key, lid: key }), 8), speed: num(0.05, 5), skin, rings: yes, trial: yes }), L.characters, 1),
  placements: list(placement, L.placements),
  stations: list(shape({ at: at3, pose: oneOf(POSES) }, { turn, seat: num(0, 5), activity: text(20), props: list(placement, 24) }), L.stations, 1),
  roam: list(rect, 12, 1),
  mirrors: list(shape({ shape: oneOf(['rect', 'ellipse']), at: at3, size: tuple(num(0.1, L.ground), num(0.1, L.ground)), color: hex, kind: oneOf(['water', 'floor', 'wet']) }, { blur: unit }), L.mirrors),
  lamps: list(shape({ at: at3, color: hex, power: num(0, 500), range: num(0.1, L.ground) }, { to: at3, angle: num(1, 170) }), L.lamps),
  particles: list(shape({ kind: oneOf(PARTICLES), color: hex, count: whole(0, L.particles), size: num(0.001, 2), at: at3, area: at3 }, { speed: unit }), L.particleSets),
  style: shape({
    grade: shape({ exposure: num(0.05, 8), temperature: num(-1, 1), contrast: num(0.2, 3), saturation: num(0, 3), shadows: hex, highlights: hex, vignette: unit }),
    air: shape({ color: hex, density: unit }),
  }, { effects: shape({}, { focus: unit, rim: shape({ color: hex, strength: unit }), caustics: unit, bloom: unit }) }),
  look: shape(Object.fromEntries(LOOK_KEYS.map((k) => [k, unit]))),
}, { rests: list(shape({ at: at3 }, { turn }), L.stations) })

/** Every name one part of a theme uses must be defined in another. */
function checkNames(theme: HabitatTheme, out: ThemeProblem[]): void {
  const material = (name: string, path: string) => {
    if (name !== 'accent' && !Object.hasOwn(theme.materials, name)) say(out, path, `no material is named ${name}`)
  }
  const placed = (items: ThemePlacement[], path: string) => items.forEach((item, i) => {
    if (!Object.hasOwn(theme.objects, item.object)) say(out, `${path}[${i}].object`, `no object is named ${item.object}`)
  })
  const parts = (items: ThemePart[], path: string) => {
    items.forEach((item, i) => check(item, `${path}[${i}]`))
    const drawn = items.reduce((sum, item) => sum + (item.repeat ?? []).reduce((n, r) => n * r.count, 1), 0)
    if (drawn > L.repeats) say(out, path, `make ${drawn} parts with their repeats; at most ${L.repeats}`)
  }
  const check = (item: ThemePart, at: string) => {
    material(item.material, `${at}.material`)
    if (item.shape === 'lathe' && !item.profile) say(out, `${at}.profile`, 'is missing (a lathe needs one)')
    if (item.shape === 'tube' && !item.path) say(out, `${at}.path`, 'is missing (a tube needs one)')
    if (item.shape === 'text' && !item.text) say(out, `${at}.text`, 'is missing')
    if (item.shape === 'mesh' && !(item.mesh && Object.hasOwn(MESHES, item.mesh))) say(out, `${at}.mesh`, 'must be the name of a shape VibeFlow has')
  }
  material(theme.ground.material, 'ground.material')
  if (theme.ground.cover) material(theme.ground.cover.material, 'ground.cover.material')
  theme.ground.paths?.forEach((item, i) => material(item.material, `ground.paths[${i}].material`))
  for (const [name, item] of Object.entries(theme.objects)) {
    if (item.parts ? item.asset : !item.asset) say(out, `objects.${name}`, 'must have either parts or asset')
    else if (item.parts) parts(item.parts, `objects.${name}.parts`)
  }
  for (const [name, item] of Object.entries(theme.characters)) {
    const at = `characters.${name}`
    parts(item.parts, `${at}.parts`)
    const joint = (used: string | undefined, path: string) => {
      if (used && used !== 'body' && !Object.hasOwn(item.joints, used)) say(out, path, `no joint is named ${used}`)
    }
    item.parts.forEach((p, i) => {
      joint(p.joint, `${at}.parts[${i}].joint`)
      if (p.shape === 'text') say(out, `${at}.parts[${i}].shape`, 'text belongs on objects, not on characters')
    })
    item.skin?.limbs.forEach((limb, i, limbs) => {
      const path = `${at}.skin.limbs[${i}]`
      material(limb.material, `${path}.material`)
      limb.rings.forEach((ring, j) => {
        if (ring.material) material(ring.material, `${path}.rings[${j}].material`)
        if (j && ring.at.every((v, k) => v === limb.rings[j - 1].at[k])) say(out, `${path}.rings[${j}].at`, 'is where the ring before it is')
      })
      limb.joints.forEach((name, j) => {
        joint(name, `${path}.joints[${j}]`)
        if (limb.mirror && name.endsWith('L')) joint(name.replace(/L$/, 'R'), `${path}.joints[${j}]`)
      })
      for (const end of ['from', 'to'] as const) {
        const host = limb[end]
        if (host === undefined) continue
        if (host >= i || limbs[host].mirror) say(out, `${path}.${end}`, 'must be a limb further up that is not mirrored')
      }
      if ((limb.from === undefined) !== (limb.open === undefined)) say(out, `${path}.open`, 'belongs with from: both or neither')
      if (limb.to !== undefined && limb.from === undefined) say(out, `${path}.to`, 'needs from as well')
      if (limb.around && limb.around % 2) say(out, `${path}.around`, 'must be even')
    })
    item.skin?.paint?.forEach((spot, i) => material(spot.material, `${at}.skin.paint[${i}].material`))
    item.skin?.coat?.marks?.forEach((mark, i) => material(mark.material, `${at}.skin.coat.marks[${i}].material`))
    item.eyes?.forEach((eye, i) => {
      joint(eye.joint, `${at}.eyes[${i}].joint`)
      for (const part of ['iris', 'lid'] as const) if (eye[part]) material(eye[part], `${at}.eyes[${i}].${part}`)
    })
    for (const [own, value] of Object.entries(item.joints)) {
      joint(value.parent, `${at}.joints.${own}.parent`)
      const seen = new Set([own])
      for (let up = value.parent; up && up !== 'body'; up = item.joints[up]?.parent) {
        if (seen.has(up)) { say(out, `${at}.joints.${own}.parent`, 'goes round in a circle'); break }
        seen.add(up)
      }
    }
  }
  placed(theme.placements, 'placements')
  theme.stations.forEach((station, i) => placed(station.props ?? [], `stations[${i}].props`))
  const copies = [...theme.placements, ...theme.stations.flatMap((s) => s.props ?? [])].reduce((n, p) => n + (p.scatter?.count ?? p.row?.count ?? 1), 0)
  if (copies > L.copies) say(out, 'placements', `place ${copies} copies in total; at most ${L.copies}`)
}

/** A theme as an agent wrote it: usable only when `problems` is empty. */
export function checkTheme(value: unknown): { theme: HabitatTheme | null; problems: ThemeProblem[] } {
  const problems: ThemeProblem[] = []
  themeCheck(value, '', problems)
  // Names are looked up only in a theme whose fields are the right kind.
  if (problems.length === 0) checkNames(value as HabitatTheme, problems)
  return { theme: problems.length === 0 ? (value as HabitatTheme) : null, problems: problems.slice(0, 40) }
}
