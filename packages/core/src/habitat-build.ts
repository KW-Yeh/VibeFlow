/*
 * How the built-in themes are written (docs/features/agent-habitat): short names
 * for parts, and the pieces more than one theme uses. What comes out is plain
 * data, the same an agent writes by hand as theme.json.
 */
import { MESHES } from './habitat-meshes'
import type { ThemeCharacter, ThemePart, ThemeRepeat, Vec2, Vec3 } from './habitat-theme'

export type Extra = Omit<ThemePart, 'shape' | 'size' | 'at' | 'material'>

export const RAD = Math.PI / 180
export const r3 = (n: number) => Math.round(n * 1000) / 1000
const r3s = (v: Vec3) => v.map(r3) as Vec3

export function part(shape: ThemePart['shape'], size: Vec3, at: Vec3, material: string, extra: Extra = {}): ThemePart {
  return { shape, size: r3s(size), at: r3s(at), material, ...extra }
}
const maker = (shape: ThemePart['shape']) => (size: Vec3, at: Vec3, material: string, extra?: Extra) => part(shape, size, at, material, extra)
export const box = maker('box')
export const ball = maker('sphere')
export const pill = maker('capsule')
export const rod = maker('cylinder')
export const cone = maker('cone')
export const leaves = maker('foliage')
export const petal = maker('petal')
export const cushion = maker('cushion')
export const drape = maker('drape')
export const curtain = maker('curtain')

/** A flat ring `across` metres wide whose tube is `thick` metres. */
export const ring = (across: number, thick: number, at: Vec3, material: string, extra?: Extra) =>
  part('torus', [across, thick, across], at, material, { tube: r3(thick / (across - thick)), ...extra })

/** Turned on a wheel: `profile` is [radius, height] in metres, standing at `at`. */
export function turned(profile: Vec2[], at: Vec3, material: string, extra?: Extra): ThemePart {
  const wide = Math.max(...profile.map((p) => p[0])), tall = Math.max(...profile.map((p) => p[1]))
  return part('lathe', [wide * 2, tall, wide * 2], [at[0], at[1] + tall / 2, at[2]], material, { profile: profile.map(([r, y]) => [r3(r / wide), r3(y / tall)] as Vec2), ...extra })
}

/** Characters put together from simple parts, drawn with bodies of rings made from those (docs/features/habitat-rings). */
export const inRings = (characters: Record<string, ThemeCharacter>): Record<string, ThemeCharacter> =>
  Object.fromEntries(Object.entries(characters).map(([name, one]) => [name, { ...one, rings: true }]))

/** A wire, stalk or handle through points given in metres. */
export function wire(points: Vec3[], thick: number, material: string, extra?: Extra): ThemePart {
  const low = [0, 1, 2].map((i) => Math.min(...points.map((p) => p[i]))), high = [0, 1, 2].map((i) => Math.max(...points.map((p) => p[i])))
  const size = low.map((v, i) => Math.max(0.01, high[i] - v)) as Vec3, mid = low.map((v, i) => (v + high[i]) / 2) as Vec3
  const share = (v: number) => Math.min(0.5, Math.max(-0.5, r3(v)))
  return part('tube', size, mid, material, { thick: r3(thick), path: points.map((p) => p.map((v, i) => share((v - mid[i]) / size[i])) as Vec3), ...extra })
}

/**
 * A finer shape (scripts/habitat-meshes), its foot at `at`: `turn` is about that foot, and `scale` makes it larger.
 * Its box is what the part says; where that box's middle ends up follows from both.
 */
export function mesh(name: string, material: string, at: Vec3 = [0, 0, 0], { scale = 1, ...extra }: Extra & { scale?: number | Vec3 } = {}): ThemePart {
  const { size, middle } = MESHES[name], k = typeof scale === 'number' ? [scale, scale, scale] : scale
  const [a, b, c] = (extra.turn ?? [0, 0, 0]).map((d) => d * RAD)
  let [x, y, z] = middle.map((v, i) => v * k[i])
  // As three.js turns by Euler angles: z first, then y, then x.
  ;[x, y] = [x * Math.cos(c) - y * Math.sin(c), x * Math.sin(c) + y * Math.cos(c)]
  ;[x, z] = [x * Math.cos(b) + z * Math.sin(b), -x * Math.sin(b) + z * Math.cos(b)]
  ;[y, z] = [y * Math.cos(a) - z * Math.sin(a), y * Math.sin(a) + z * Math.cos(a)]
  return part('mesh', size.map((v, i) => v * k[i]) as Vec3, [at[0] + x, at[1] + y, at[2] + z], material, { mesh: name, ...extra })
}

export const say = (text: string, size: [number, number], at: Vec3, material: string, extra?: Extra) => part('text', [...size, 0.004], at, material, { text, ...extra })

export const times = (count: number, step: Vec3, stagger?: number): ThemeRepeat => ({ count, step: r3s(step), ...(stagger ? { stagger } : {}) })
export const round = (count: number, part = 360): ThemeRepeat => ({ count, spin: r3(part / count) })

/** A left part (+x) and its mirror image on the right. */
export function pair(left: ThemePart): ThemePart[] {
  const [x, y, z] = left.at ?? [0, 0, 0]
  const right: ThemePart = { ...left, at: [-x, y, z] }
  if (left.turn) right.turn = [left.turn[0], -left.turn[1], -left.turn[2]]
  if (left.path) right.path = left.path.map(([px, py, pz]) => [-px, py, pz] as Vec3)
  if (left.repeat) right.repeat = left.repeat.map((r) => ({ ...r, ...(r.step ? { step: [-r.step[0], r.step[1], r.step[2]] as Vec3 } : {}), ...(r.spin ? { spin: -r.spin } : {}) }))
  if (left.joint) right.joint = left.joint.replace(/L$/, 'R')
  return [left, right]
}

export function pairJoints(joints: ThemeCharacter['joints']): ThemeCharacter['joints'] {
  return Object.fromEntries(Object.entries(joints).flatMap(([name, joint]) => {
    if (!/L$/.test(name)) return [[name, joint]]
    const [x, y, z] = joint.pivot
    const parent = joint.parent?.replace(/L$/, 'R')
    return [[name, joint], [name.replace(/L$/, 'R'), { pivot: [-x, y, z] as Vec3, ...(parent ? { parent } : {}) }]]
  }))
}

export const eyes = (x: number, y: number, z: number, size: number) =>
  [{ at: [x, y, z] as Vec3, size, joint: 'head' }, { at: [-x, y, z] as Vec3, size, joint: 'head' }]

/** A flower open to the sky: petals round a middle, `across` metres wide. */
export function bloom(at: Vec3, across: number, petals: number, colour: string, middle: string, { lift = 25, round: soft = 0.8 } = {}): ThemePart[] {
  const long = across * 0.5, out = Math.cos(lift * RAD) * long * 0.5, up = Math.sin(lift * RAD) * long * 0.5
  // Petals go round the object's own axis, so a flower off that axis turns them one by one.
  return [
    ...Array.from({ length: petals }, (_, i) => {
      const a = (i / petals) * Math.PI * 2
      return petal([long * 0.85, long, long * 0.16], [at[0] + Math.sin(a) * out, at[1] + up, at[2] + Math.cos(a) * out], colour, { turn: [0, r3(a / RAD), 0], round: soft })
    }).map((p) => ({ ...p, turn: tip(p.turn![1], 90 - lift) })),
    ball([across * 0.24, across * 0.16, across * 0.24], [at[0], at[1] + across * 0.03, at[2]], middle),
  ]
}

/** Leaned over by `lean` degrees towards the side that `turn` degrees about y faces, as angles about x, y and z. */
export function tip(turn: number, lean: number): Vec3 {
  // R = Ry(turn) Rx(lean), read back in the order x, y, z.
  const cy = Math.cos(turn * RAD), sy = Math.sin(turn * RAD), cx = Math.cos(lean * RAD), sx = Math.sin(lean * RAD)
  const m02 = sy * cx, m12 = -sx, m22 = cy * cx, m00 = cy, m01 = sy * sx
  const y = Math.asin(Math.max(-1, Math.min(1, m02)))
  if (Math.abs(m02) > 0.99999) return [0, r3(y / RAD), 0]
  return [r3(Math.atan2(-m12, m22) / RAD), r3(y / RAD), r3(Math.atan2(-m01, m00) / RAD)]
}

/**
 * Rows of shingles over one slope of a roof, each lying on the row below it.
 * `ridge` is the middle of the roof's top edge; the slope falls towards `side`
 * along x or z.
 */
export function shingles(towards: 'x' | 'z', side: 1 | -1, ridge: Vec3, { angle, slope, wide, tile, material }: { angle: number; slope: number; wide: number; tile: Vec2; material: string }): ThemePart {
  const lap = 0.8, tilt = 3.5
  const rows = Math.max(1, Math.round((slope - tile[1]) / (tile[1] * lap)) + 1), across = Math.max(1, Math.round(wide / tile[0]))
  const step = rows > 1 ? (slope - tile[1]) / (rows - 1) : 0, w = wide / across, thick = 0.035
  const c = Math.cos(angle * RAD), s = Math.sin(angle * RAD)
  const along = side * (c * tile[1] / 2 + s * thick), y = ridge[1] - s * tile[1] / 2 + c * thick, first = -(wide - w) / 2 - w / 4
  const down = step * Math.cos(tilt * RAD) * side, sink = -step * Math.sin(tilt * RAD), lean = angle - tilt
  return towards === 'x'
    ? box([tile[1], thick, w * 0.96], [ridge[0] + along, y, ridge[2] + first], material, { turn: [0, 0, r3(-side * lean)], round: 0.4, vary: 0.45, repeat: [times(across, [0, 0, w]), times(rows, [down, sink, 0], 0.5)] })
    : box([w * 0.96, thick, tile[1]], [ridge[0] + first, y, ridge[2] + along], material, { turn: [r3(side * lean), 0, 0], round: 0.4, vary: 0.45, repeat: [times(across, [w, 0, 0]), times(rows, [0, sink, down], 0.5)] })
}

/** A flower facing +z, `across` metres wide: a sunflower, or any flower on a wall. */
export function face(at: Vec3, across: number, petals: number, colour: string, middle: string, core = 0.42): ThemePart[] {
  const long = across * (1 - core) * 0.62, out = (across - long) / 2
  return [
    ...Array.from({ length: petals }, (_, i) => {
      const a = (i / petals) * 360
      return petal([long * 0.62, long, long * 0.2], [at[0] + Math.sin(a * RAD) * out, at[1] + Math.cos(a * RAD) * out, at[2] + (i % 2) * across * 0.012], colour, { turn: [0, 0, r3(-a)], round: 0.35 })
    }),
    ball([across * core, across * core, across * core * 0.4], [at[0], at[1], at[2] + across * 0.03], middle),
  ]
}
