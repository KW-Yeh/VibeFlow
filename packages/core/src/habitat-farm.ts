/*
 * The farm: the habitat's first built-in theme (docs/features/agent-habitat).
 * Data only. Agents that design a theme read the JSON this makes, so small
 * helpers may repeat a shape but the result stays plain values.
 */
import type { HabitatTheme, ThemeCharacter, ThemePart, ThemePlacement, Vec2, Vec3 } from './habitat-theme'

type Extra = Omit<ThemePart, 'shape' | 'size' | 'at' | 'material'>

const r3 = (n: number) => Math.round(n * 1000) / 1000
const RAD = Math.PI / 180

function part(shape: ThemePart['shape'], size: Vec3, at: Vec3, material: string, extra: Extra = {}): ThemePart {
  return { shape, size: size.map(r3) as Vec3, at: at.map(r3) as Vec3, material, ...extra }
}
const box = (size: Vec3, at: Vec3, material: string, extra?: Extra) => part('box', size, at, material, extra)
const ball = (size: Vec3, at: Vec3, material: string, extra?: Extra) => part('sphere', size, at, material, extra)
const pill = (size: Vec3, at: Vec3, material: string, extra?: Extra) => part('capsule', size, at, material, extra)
const rod = (size: Vec3, at: Vec3, material: string, extra?: Extra) => part('cylinder', size, at, material, extra)
const cone = (size: Vec3, at: Vec3, material: string, extra?: Extra) => part('cone', size, at, material, extra)
const leaves = (size: Vec3, at: Vec3, material: string, extra?: Extra) => part('foliage', size, at, material, extra)

/** A flat ring `across` metres wide whose tube is `thick` metres. */
const ring = (across: number, thick: number, at: Vec3, material: string, extra?: Extra) =>
  part('torus', [across, thick, across], at, material, { tube: r3(thick / (across - thick)), ...extra })

/** A left part (+x) and its mirror image on the right. */
function pair(left: ThemePart): ThemePart[] {
  const [x, y, z] = left.at ?? [0, 0, 0]
  const right: ThemePart = { ...left, at: [-x, y, z] }
  if (left.turn) right.turn = [left.turn[0], -left.turn[1], -left.turn[2]]
  if (left.joint) right.joint = left.joint.replace(/L$/, 'R')
  return [left, right]
}

function pairJoints(joints: ThemeCharacter['joints']): ThemeCharacter['joints'] {
  return Object.fromEntries(Object.entries(joints).flatMap(([name, joint]) => {
    if (!/L$/.test(name)) return [[name, joint]]
    const [x, y, z] = joint.pivot
    const parent = joint.parent?.replace(/L$/, 'R')
    return [[name, joint], [name.replace(/L$/, 'R'), { pivot: [-x, y, z] as Vec3, ...(parent ? { parent } : {}) }]]
  }))
}

const eyes = (x: number, y: number, z: number, size: number) =>
  [{ at: [x, y, z] as Vec3, size, joint: 'head' }, { at: [-x, y, z] as Vec3, size, joint: 'head' }]

// ---- Animals: feet at the origin, facing +z, their left at +x ----

const shiba: ThemeCharacter = {
  label: '柴犬', gait: 'quadruped', height: 0.95, speed: 1.1,
  parts: [
    ball([0.35, 0.37, 0.42], [0, 0.44, 0.14], 'shibaCoat', { blend: 0.08 }),
    ball([0.31, 0.32, 0.5], [0, 0.43, -0.02], 'shibaCoat', { blend: 0.08 }),
    ball([0.33, 0.34, 0.36], [0, 0.44, -0.2], 'shibaCoat', { blend: 0.08 }),
    ball([0.23, 0.2, 0.52], [0, 0.345, 0], 'creamCoat', { blend: 0.05 }),
    ball([0.23, 0.32, 0.18], [0, 0.44, 0.29], 'creamCoat', { blend: 0.05 }),
    pill([0.23, 0.38, 0.23], [0, 0.6, 0.23], 'shibaCoat', { turn: [22, 0, 0], blend: 0.07 }),
    ring(0.29, 0.05, [0, 0.635, 0.245], 'accent', { turn: [22, 0, 0] }),
    ball([0.05, 0.06, 0.05], [0, 0.565, 0.395], 'brass'),
    ball([0.37, 0.33, 0.33], [0, 0.79, 0.31], 'shibaCoat', { joint: 'head', blend: 0.05 }),
    ...pair(ball([0.18, 0.16, 0.18], [0.095, 0.725, 0.38], 'creamCoat', { joint: 'head', blend: 0.05 })),
    ball([0.15, 0.125, 0.2], [0, 0.725, 0.48], 'creamCoat', { joint: 'head', blend: 0.04 }),
    ...pair(ball([0.05, 0.035, 0.035], [0.075, 0.875, 0.43], 'creamCoat', { joint: 'head', blend: 0.015 })),
    ball([0.06, 0.045, 0.045], [0, 0.765, 0.57], 'darkSkin', { joint: 'head' }),
    ball([0.1, 0.045, 0.13], [0, 0.668, 0.47], 'creamCoat', { joint: 'jaw' }),
    ...pair(cone([0.165, 0.2, 0.08], [0.115, 0.98, 0.29], 'shibaCoat', { joint: 'earL', turn: [0, 0, -12] })),
    ...pair(cone([0.085, 0.14, 0.03], [0.114, 0.972, 0.32], 'earSkin', { joint: 'earL', turn: [0, 0, -12] })),
    pill([0.13, 0.26, 0.13], [0, 0.65, -0.37], 'shibaCoat', { joint: 'tail', turn: [-14, 0, 0], blend: 0.06 }),
    pill([0.13, 0.22, 0.13], [0, 0.76, -0.32], 'shibaCoat', { joint: 'tail', turn: [65, 0, 0], blend: 0.06 }),
    ball([0.11, 0.13, 0.12], [0, 0.725, -0.235], 'creamCoat', { joint: 'tail', blend: 0.05 }),
    ...pair(pill([0.12, 0.34, 0.13], [0.1, 0.27, 0.17], 'shibaCoat', { joint: 'legFL', blend: 0.04 })),
    ...pair(ball([0.12, 0.09, 0.16], [0.1, 0.045, 0.19], 'creamCoat', { joint: 'legFL', blend: 0.05 })),
    ...pair(ball([0.16, 0.26, 0.22], [0.105, 0.34, -0.21], 'shibaCoat', { joint: 'legBL', blend: 0.05 })),
    ...pair(pill([0.11, 0.26, 0.12], [0.105, 0.17, -0.24], 'shibaCoat', { joint: 'legBL', blend: 0.05 })),
    ...pair(ball([0.12, 0.09, 0.16], [0.105, 0.045, -0.22], 'creamCoat', { joint: 'legBL', blend: 0.05 })),
  ],
  joints: pairJoints({
    head: { pivot: [0, 0.67, 0.27] },
    jaw: { pivot: [0, 0.69, 0.41], parent: 'head' },
    earL: { pivot: [0.1, 0.9, 0.29], parent: 'head' },
    tail: { pivot: [0, 0.54, -0.34] },
    legFL: { pivot: [0.1, 0.4, 0.17] },
    legBL: { pivot: [0.105, 0.4, -0.21] },
  }),
  eyes: eyes(0.088, 0.815, 0.455, 0.048),
}

const cat: ThemeCharacter = {
  label: '貓', gait: 'quadruped', height: 0.85, speed: 0.95,
  parts: [
    ball([0.25, 0.26, 0.34], [0, 0.35, 0.12], 'greyCoat', { blend: 0.07 }),
    ball([0.23, 0.23, 0.46], [0, 0.345, -0.05], 'greyCoat', { blend: 0.07 }),
    ball([0.26, 0.27, 0.32], [0, 0.35, -0.2], 'greyCoat', { blend: 0.07 }),
    ball([0.17, 0.22, 0.14], [0, 0.36, 0.23], 'whiteCoat', { blend: 0.04 }),
    ball([0.16, 0.13, 0.4], [0, 0.275, -0.03], 'whiteCoat', { blend: 0.04 }),
    ...[-0.02, -0.12, -0.22].map((z) => ball([0.2, 0.07, 0.05], [0, 0.465, z], 'charcoalCoat', { blend: 0.02 })),
    pill([0.16, 0.28, 0.16], [0, 0.46, 0.2], 'greyCoat', { turn: [28, 0, 0], blend: 0.05 }),
    ring(0.2, 0.036, [0, 0.49, 0.215], 'accent', { turn: [28, 0, 0] }),
    ball([0.045, 0.05, 0.045], [0, 0.435, 0.315], 'brass'),
    ball([0.33, 0.27, 0.27], [0, 0.63, 0.26], 'greyCoat', { joint: 'head', blend: 0.04 }),
    ...pair(ball([0.1, 0.08, 0.1], [0.036, 0.578, 0.375], 'whiteCoat', { joint: 'head', blend: 0.025 })),
    ball([0.05, 0.13, 0.05], [0, 0.65, 0.37], 'whiteCoat', { joint: 'head', blend: 0.03 }),
    ball([0.032, 0.024, 0.024], [0, 0.607, 0.424], 'pinkSkin', { joint: 'head' }),
    ...[0.05, 0, -0.05].map((x) => ball([0.024, 0.02, 0.1], [x, 0.76, 0.27], 'charcoalCoat', { joint: 'head', blend: 0.01 })),
    ball([0.08, 0.035, 0.07], [0, 0.54, 0.36], 'whiteCoat', { joint: 'jaw' }),
    ...pair(cone([0.13, 0.17, 0.06], [0.105, 0.79, 0.24], 'greyCoat', { joint: 'earL', turn: [0, 0, -16] })),
    ...pair(cone([0.08, 0.12, 0.024], [0.104, 0.78, 0.264], 'earSkin', { joint: 'earL', turn: [0, 0, -16] })),
    pill([0.075, 0.3, 0.075], [0, 0.51, -0.4], 'greyCoat', { joint: 'tail', turn: [-25, 0, 0], blend: 0.05 }),
    pill([0.07, 0.28, 0.07], [0, 0.7, -0.44], 'charcoalCoat', { joint: 'tail', turn: [12, 0, 0], blend: 0.05 }),
    ball([0.075, 0.11, 0.075], [0, 0.83, -0.4], 'whiteCoat', { joint: 'tail', blend: 0.04 }),
    ...pair(pill([0.085, 0.3, 0.09], [0.07, 0.21, 0.15], 'greyCoat', { joint: 'legFL', blend: 0.03 })),
    ...pair(ball([0.09, 0.07, 0.12], [0.07, 0.035, 0.165], 'whiteCoat', { joint: 'legFL', blend: 0.04 })),
    ...pair(ball([0.12, 0.2, 0.18], [0.08, 0.27, -0.2], 'greyCoat', { joint: 'legBL', blend: 0.04 })),
    ...pair(pill([0.08, 0.2, 0.09], [0.08, 0.13, -0.225], 'greyCoat', { joint: 'legBL', blend: 0.04 })),
    ...pair(ball([0.09, 0.07, 0.13], [0.08, 0.035, -0.205], 'whiteCoat', { joint: 'legBL', blend: 0.04 })),
  ],
  joints: pairJoints({
    head: { pivot: [0, 0.53, 0.23] },
    jaw: { pivot: [0, 0.555, 0.33], parent: 'head' },
    earL: { pivot: [0.095, 0.72, 0.24], parent: 'head' },
    tail: { pivot: [0, 0.4, -0.34] },
    legFL: { pivot: [0.07, 0.31, 0.15] },
    legBL: { pivot: [0.08, 0.32, -0.2] },
  }),
  eyes: eyes(0.078, 0.645, 0.378, 0.05),
}

const cow: ThemeCharacter = {
  label: '乳牛', gait: 'quadruped', height: 1.75, speed: 0.75,
  parts: [
    ball([0.78, 0.78, 1.32], [0, 0.97, -0.05], 'whiteCoat', { blend: 0.12 }),
    ball([0.68, 0.78, 0.62], [0, 0.96, 0.42], 'whiteCoat', { blend: 0.12 }),
    ball([0.72, 0.72, 0.62], [0, 1, -0.5], 'whiteCoat', { blend: 0.12 }),
    ball([0.5, 0.52, 0.58], [0.2, 1.1, -0.12], 'blackCoat', { blend: 0.02 }),
    ball([0.42, 0.44, 0.5], [-0.2, 1.1, -0.5], 'blackCoat', { blend: 0.02 }),
    ball([0.36, 0.46, 0.4], [-0.2, 1.08, 0.36], 'blackCoat', { blend: 0.02 }),
    pill([0.4, 0.74, 0.46], [0, 1.15, 0.7], 'whiteCoat', { turn: [50, 0, 0], blend: 0.12 }),
    ball([0.34, 0.24, 0.34], [0, 0.6, -0.4], 'pinkSkin', { blend: 0.05 }),
    ring(0.54, 0.07, [0, 1.17, 0.74], 'accent', { turn: [50, 0, 0] }),
    part('lathe', [0.15, 0.16, 0.15], [0, 0.89, 0.93], 'brass', { profile: [[1, 0], [0.8, 0.3], [0.68, 0.7], [0.4, 0.92], [0, 1]] }),
    ball([0.44, 0.46, 0.48], [0, 1.42, 1], 'whiteCoat', { joint: 'head', blend: 0.08 }),
    ball([0.26, 0.32, 0.36], [0.13, 1.47, 1.02], 'blackCoat', { joint: 'head', blend: 0.02 }),
    ball([0.38, 0.29, 0.32], [0, 1.28, 1.24], 'pinkSkin', { joint: 'head', blend: 0.07 }),
    ...pair(ball([0.05, 0.035, 0.03], [0.085, 1.325, 1.385], 'darkSkin', { joint: 'head' })),
    ball([0.27, 0.1, 0.26], [0, 1.135, 1.2], 'pinkSkin', { joint: 'jaw' }),
    ball([0.2, 0.12, 0.18], [0, 1.645, 1.03], 'whiteCoat', { joint: 'head', blend: 0.05 }),
    ...pair(cone([0.085, 0.2, 0.085], [0.16, 1.69, 0.95], 'eggShell', { joint: 'head', turn: [0, 0, -24] })),
    ...pair(ball([0.32, 0.09, 0.17], [0.32, 1.5, 0.93], 'blackCoat', { joint: 'earL', turn: [0, 0, -14] })),
    ...pair(ball([0.24, 0.05, 0.1], [0.33, 1.49, 0.975], 'earSkin', { joint: 'earL', turn: [0, 0, -14] })),
    pill([0.07, 0.62, 0.07], [0, 0.93, -0.87], 'whiteCoat', { joint: 'tail', turn: [7, 0, 0], blend: 0.03 }),
    ball([0.13, 0.24, 0.13], [0, 0.58, -0.91], 'blackCoat', { joint: 'tail', blend: 0.04 }),
    ...pair(pill([0.26, 0.5, 0.3], [0.2, 0.66, 0.42], 'whiteCoat', { joint: 'legFL', blend: 0.1 })),
    ...pair(pill([0.165, 0.56, 0.19], [0.21, 0.32, 0.42], 'whiteCoat', { joint: 'legFL', blend: 0.1 })),
    ...pair(rod([0.21, 0.13, 0.24], [0.21, 0.065, 0.43], 'hoof', { joint: 'legFL', taper: 0.85 })),
    ...pair(ball([0.3, 0.5, 0.42], [0.21, 0.78, -0.5], 'whiteCoat', { joint: 'legBL', blend: 0.08 })),
    ...pair(pill([0.165, 0.62, 0.19], [0.21, 0.36, -0.55], 'whiteCoat', { joint: 'legBL', blend: 0.08 })),
    ...pair(rod([0.21, 0.13, 0.24], [0.21, 0.065, -0.54], 'hoof', { joint: 'legBL', taper: 0.85 })),
  ],
  joints: pairJoints({
    head: { pivot: [0, 1.34, 0.87] },
    jaw: { pivot: [0, 1.2, 1.06], parent: 'head' },
    earL: { pivot: [0.2, 1.52, 0.94], parent: 'head' },
    tail: { pivot: [0, 1.22, -0.79] },
    legFL: { pivot: [0.21, 0.76, 0.42] },
    legBL: { pivot: [0.21, 0.82, -0.5] },
  }),
  eyes: eyes(0.165, 1.465, 1.185, 0.066),
}

const sheep: ThemeCharacter = {
  label: '綿羊', gait: 'quadruped', height: 1.1, speed: 0.8,
  parts: [
    ball([0.64, 0.58, 0.88], [0, 0.63, -0.05], 'wool', { blend: 0.07 }),
    // Lumps on the body are what make it read as wool from across the yard.
    ...([[0.2, 0.78, 0.2], [0.24, 0.76, -0.1], [0.2, 0.78, -0.36], [0.28, 0.55, 0.08], [0.27, 0.55, -0.24]] as Vec3[])
      .flatMap((at) => pair(ball([0.32, 0.32, 0.32], at, 'wool', { blend: 0.045 }))),
    ball([0.36, 0.3, 0.36], [0, 0.88, 0.06], 'wool', { blend: 0.045 }),
    ball([0.36, 0.3, 0.36], [0, 0.87, -0.24], 'wool', { blend: 0.045 }),
    ball([0.38, 0.38, 0.3], [0, 0.66, 0.33], 'wool', { blend: 0.05 }),
    ball([0.38, 0.38, 0.28], [0, 0.66, -0.46], 'wool', { blend: 0.05 }),
    pill([0.24, 0.36, 0.24], [0, 0.82, 0.4], 'wool', { turn: [35, 0, 0], blend: 0.06 }),
    ring(0.33, 0.08, [0, 0.84, 0.42], 'accent', { turn: [35, 0, 0] }),
    ball([0.26, 0.28, 0.32], [0, 0.98, 0.56], 'charcoalCoat', { joint: 'head', blend: 0.05 }),
    ball([0.17, 0.16, 0.2], [0, 0.91, 0.69], 'charcoalCoat', { joint: 'head', blend: 0.05 }),
    ball([0.055, 0.03, 0.03], [0, 0.94, 0.785], 'pinkSkin', { joint: 'head' }),
    ball([0.11, 0.04, 0.12], [0, 0.832, 0.685], 'charcoalCoat', { joint: 'jaw' }),
    ball([0.3, 0.2, 0.26], [0, 1.1, 0.5], 'wool', { joint: 'head', blend: 0.05 }),
    ...pair(ball([0.14, 0.14, 0.16], [0.1, 1.06, 0.49], 'wool', { joint: 'head', blend: 0.05 })),
    ...pair(ball([0.23, 0.07, 0.12], [0.215, 0.985, 0.49], 'charcoalCoat', { joint: 'earL', turn: [0, 0, -22] })),
    ...pair(ball([0.17, 0.04, 0.07], [0.22, 0.978, 0.523], 'earSkin', { joint: 'earL', turn: [0, 0, -22] })),
    ball([0.17, 0.22, 0.17], [0, 0.63, -0.62], 'wool', { joint: 'tail' }),
    ...pair(pill([0.105, 0.44, 0.115], [0.15, 0.25, 0.2], 'charcoalCoat', { joint: 'legFL' })),
    ...pair(rod([0.12, 0.07, 0.14], [0.15, 0.035, 0.205], 'hoof', { joint: 'legFL', taper: 0.85 })),
    ...pair(pill([0.105, 0.44, 0.115], [0.15, 0.25, -0.32], 'charcoalCoat', { joint: 'legBL' })),
    ...pair(rod([0.12, 0.07, 0.14], [0.15, 0.035, -0.315], 'hoof', { joint: 'legBL', taper: 0.85 })),
  ],
  joints: pairJoints({
    head: { pivot: [0, 0.92, 0.45] },
    jaw: { pivot: [0, 0.86, 0.6], parent: 'head' },
    earL: { pivot: [0.12, 1.02, 0.49], parent: 'head' },
    tail: { pivot: [0, 0.68, -0.54] },
    legFL: { pivot: [0.15, 0.45, 0.2] },
    legBL: { pivot: [0.15, 0.45, -0.32] },
  }),
  eyes: eyes(0.095, 1.0, 0.668, 0.045),
}

/** The fox is a stuffed toy three times life size: panels that meet in a crease, short pile, sewn-on features. */
const fox: ThemeCharacter = {
  label: '狐狸', gait: 'quadruped', height: 1, speed: 1.2, detail: 4,
  parts: [
    // Two halves each for body and head: where they meet is the seam.
    ...pair(ball([0.27, 0.29, 0.38], [0.022, 0.3, -0.03], 'foxPlush', { blend: 0.008 })),
    ball([0.21, 0.25, 0.15], [0, 0.3, 0.115], 'foxCream', { blend: 0.01 }),
    pill([0.2, 0.22, 0.2], [0, 0.43, 0.07], 'foxPlush', { blend: 0.04 }),
    // A knitted scarf with two ends and a fringe.
    part('torus', [0.33, 0.1, 0.31], [0, 0.468, 0.085], 'accent', { turn: [12, 0, 0], tube: 0.42 }),
    ball([0.085, 0.08, 0.06], [0.07, 0.447, 0.235], 'accent'),
    box([0.075, 0.17, 0.03], [0.095, 0.35, 0.235], 'accent', { turn: [4, 18, 10], round: 0.8 }),
    box([0.07, 0.13, 0.03], [0.035, 0.365, 0.243], 'accent', { turn: [2, 6, -10], round: 0.8 }),
    ...[-0.024, -0.008, 0.008, 0.024].map((x) => pill([0.012, 0.04, 0.012], [0.111 + x, 0.257 + x * 0.17, 0.228 - x * 0.3], 'accent', { turn: [4, 18, 10] })),
    ...[-0.022, -0.007, 0.007, 0.022].map((x) => pill([0.012, 0.036, 0.012], [0.022 + x, 0.294 - x * 0.17, 0.242 - x * 0.1], 'accent', { turn: [2, 6, -10] })),
    // Head: as wide as the body, cream cheeks and muzzle sewn on.
    ...pair(ball([0.42, 0.37, 0.37], [0.024, 0.675, 0.15], 'foxPlush', { joint: 'head', blend: 0.01 })),
    ...pair(ball([0.21, 0.17, 0.21], [0.098, 0.6, 0.225], 'foxCream', { joint: 'head', turn: [0, 20, 12], blend: 0.012 })),
    ball([0.16, 0.122, 0.2], [0, 0.605, 0.34], 'foxVelour', { joint: 'head', blend: 0.02 }),
    ball([0.075, 0.075, 0.2], [0, 0.662, 0.315], 'foxPlush', { joint: 'head', turn: [16, 0, 0], blend: 0.012 }),
    // The seam between the halves.
    part('torus', [0.408, 0.012, 0.408], [0, 0.675, 0.15], 'foxSeam', { joint: 'head', turn: [0, 0, 90], tube: 0.06, blend: 0.012, cut: true }),
    part('torus', [0.326, 0.012, 0.416], [0, 0.3, -0.03], 'foxSeam', { turn: [0, 0, 90], tube: 0.07, blend: 0.012, cut: true }),
    // The eyes are drawn in by their thread.
    ...pair(ball([0.09, 0.09, 0.06], [0.116, 0.672, 0.344], 'foxPlush', { joint: 'head', turn: [0, 24, 0], blend: 0.025, cut: true })),
    // Nose and mouth in satin stitch.
    ball([0.064, 0.044, 0.036], [0, 0.642, 0.426], 'noseThread', { joint: 'head', turn: [-18, 0, 0] }),
    pill([0.009, 0.042, 0.009], [0, 0.606, 0.438], 'noseThread', { joint: 'head' }),
    ...pair(pill([0.009, 0.046, 0.009], [0.0195, 0.5935, 0.4345], 'noseThread', { joint: 'head', turn: [0, 14, -62] })),
    // Ears: padded, lined with felt, dark at the tip.
    ...pair(cone([0.235, 0.26, 0.085], [0.128, 0.895, 0.135], 'foxPlush', { joint: 'earL', turn: [-4, 14, -20], blend: 0.02 })),
    ...pair(cone([0.12, 0.12, 0.066], [0.154, 0.968, 0.13], 'foxPaw', { joint: 'earL', turn: [-4, 14, -20], blend: 0.006 })),
    ...pair(cone([0.15, 0.17, 0.04], [0.133, 0.872, 0.163], 'foxFelt', { joint: 'earL', turn: [-9, 14, -20], blend: 0.004 })),
    // Tail: the longest pile, and a cream tip.
    pill([0.1, 0.18, 0.1], [0, 0.3, -0.23], 'foxPlush', { joint: 'tail', turn: [-68, 0, 0], blend: 0.03 }),
    ball([0.23, 0.23, 0.36], [0, 0.355, -0.39], 'foxShag', { joint: 'tail', turn: [24, 0, 0], blend: 0.02 }),
    ball([0.185, 0.185, 0.22], [0, 0.43, -0.53], 'foxCreamShag', { joint: 'tail', turn: [28, 0, 0], blend: 0.01 }),
    // Stubby legs in dark socks, toes marked by two stitches.
    ...pair(pill([0.135, 0.25, 0.145], [0.09, 0.185, 0.09], 'foxPlush', { joint: 'legFL', blend: 0.015 })),
    ...pair(ball([0.148, 0.125, 0.18], [0.092, 0.062, 0.112], 'foxPaw', { joint: 'legFL', blend: 0.006 })),
    ...[-0.024, 0.024].flatMap((x) => pair(pill([0.008, 0.042, 0.008], [0.092 + x, 0.074, 0.193], 'creamThread', { joint: 'legFL', turn: [-14, 0, 0] }))),
    ...pair(ball([0.165, 0.23, 0.215], [0.1, 0.205, -0.13], 'foxPlush', { joint: 'legBL', blend: 0.015 })),
    ...pair(ball([0.148, 0.12, 0.19], [0.104, 0.06, -0.11], 'foxPaw', { joint: 'legBL', blend: 0.006 })),
    ...[-0.024, 0.024].flatMap((x) => pair(pill([0.008, 0.042, 0.008], [0.104 + x, 0.072, -0.0235], 'creamThread', { joint: 'legBL', turn: [-14, 0, 0] }))),
    // The maker's label in the side seam.
    box([0.05, 0.055, 0.005], [0.175, 0.36, -0.02], 'labelCloth', { turn: [0, 8, 22], round: 0.3 }),
  ],
  joints: pairJoints({
    head: { pivot: [0, 0.5, 0.1] },
    earL: { pivot: [0.11, 0.8, 0.14], parent: 'head' },
    tail: { pivot: [0, 0.29, -0.19] },
    legFL: { pivot: [0.09, 0.25, 0.09] },
    legBL: { pivot: [0.1, 0.25, -0.13] },
  }),
  eyes: [1, -1].map((side) => ({ at: [side * 0.112, 0.672, 0.309] as Vec3, size: 0.078, joint: 'head', turn: side * 20, iris: '#6b3a16' })),
}

const pig: ThemeCharacter = {
  label: '小豬', gait: 'quadruped', height: 0.95, speed: 0.85,
  parts: [
    ball([0.54, 0.52, 0.8], [0, 0.48, -0.06], 'pigSkin', { blend: 0.1 }),
    ball([0.5, 0.5, 0.42], [0, 0.49, 0.2], 'pigSkin', { blend: 0.1 }),
    ball([0.26, 0.24, 0.3], [0.17, 0.6, -0.22], 'pigPatch', { blend: 0.02 }),
    ball([0.36, 0.36, 0.34], [0, 0.6, 0.35], 'pigSkin', { blend: 0.08 }),
    ring(0.43, 0.06, [0, 0.61, 0.36], 'accent', { turn: [68, 0, 0] }),
    // Bandana corner on the chest.
    cone([0.24, 0.19, 0.05], [0, 0.4, 0.475], 'accent', { turn: [172, 0, 0] }),
    ball([0.42, 0.4, 0.36], [0, 0.71, 0.5], 'pigSkin', { joint: 'head', blend: 0.06 }),
    ...pair(ball([0.17, 0.16, 0.16], [0.12, 0.64, 0.57], 'pigSkin', { joint: 'head', blend: 0.06 })),
    rod([0.18, 0.13, 0.15], [0, 0.69, 0.695], 'pinkSkin', { joint: 'head', turn: [90, 0, 0], blend: 0.02 }),
    ...pair(ball([0.032, 0.046, 0.02], [0.038, 0.69, 0.761], 'darkSkin', { joint: 'head' })),
    ball([0.16, 0.06, 0.13], [0, 0.575, 0.61], 'pinkSkin', { joint: 'jaw' }),
    ...pair(cone([0.17, 0.2, 0.05], [0.15, 0.905, 0.52], 'earSkin', { joint: 'earL', turn: [32, 0, -24] })),
    ring(0.12, 0.035, [0, 0.6, -0.49], 'pinkSkin', { joint: 'tail', turn: [0, 0, 78] }),
    ball([0.045, 0.045, 0.06], [0, 0.545, -0.445], 'pinkSkin', { joint: 'tail' }),
    ...pair(pill([0.145, 0.34, 0.155], [0.14, 0.23, 0.2], 'pigSkin', { joint: 'legFL' })),
    ...pair(rod([0.14, 0.08, 0.155], [0.14, 0.04, 0.205], 'hoof', { joint: 'legFL', taper: 0.9 })),
    ...pair(pill([0.145, 0.34, 0.155], [0.14, 0.23, -0.28], 'pigSkin', { joint: 'legBL' })),
    ...pair(rod([0.14, 0.08, 0.155], [0.14, 0.04, -0.275], 'hoof', { joint: 'legBL', taper: 0.9 })),
  ],
  joints: pairJoints({
    head: { pivot: [0, 0.65, 0.38] },
    jaw: { pivot: [0, 0.6, 0.53], parent: 'head' },
    earL: { pivot: [0.13, 0.85, 0.5], parent: 'head' },
    tail: { pivot: [0, 0.54, -0.43] },
    legFL: { pivot: [0.14, 0.38, 0.2] },
    legBL: { pivot: [0.14, 0.38, -0.28] },
  }),
  eyes: eyes(0.115, 0.765, 0.65, 0.045),
}

const hen: ThemeCharacter = {
  label: '母雞', gait: 'bird', height: 0.8, speed: 0.75,
  parts: [
    ball([0.36, 0.36, 0.46], [0, 0.36, 0], 'henFeather', { blend: 0.08 }),
    ball([0.3, 0.32, 0.26], [0, 0.4, 0.13], 'henFeather', { blend: 0.08 }),
    ball([0.24, 0.26, 0.26], [0, 0.45, -0.18], 'henFeather', { blend: 0.08 }),
    ball([0.26, 0.2, 0.32], [0, 0.265, -0.02], 'creamCoat', { blend: 0.05 }),
    pill([0.18, 0.3, 0.18], [0, 0.54, 0.16], 'henFeather', { turn: [12, 0, 0], blend: 0.07 }),
    ring(0.23, 0.05, [0, 0.545, 0.165], 'accent', { turn: [12, 0, 0] }),
    ball([0.2, 0.2, 0.2], [0, 0.69, 0.2], 'henFeather', { joint: 'head' }),
    cone([0.06, 0.1, 0.055], [0, 0.69, 0.335], 'beak', { joint: 'head', turn: [96, 0, 0] }),
    ball([0.036, 0.018, 0.06], [0, 0.655, 0.31], 'beak', { joint: 'jaw' }),
    ...([[0.795, 0.245, 0.07], [0.815, 0.195, 0.085], [0.79, 0.145, 0.07]] as Vec3[])
      .map(([y, z, d]) => ball([0.035, d, d], [0, y, z], 'comb', { joint: 'head', blend: 0.02 })),
    ...pair(ball([0.028, 0.075, 0.04], [0.022, 0.625, 0.285], 'comb', { joint: 'head' })),
    ...pair(ball([0.07, 0.23, 0.32], [0.175, 0.385, -0.03], 'henWing', { joint: 'wingL', turn: [-18, 0, 6], blend: 0.03 })),
    ...pair(ball([0.05, 0.12, 0.2], [0.17, 0.4, -0.18], 'henTail', { joint: 'wingL', turn: [-25, 0, 6], blend: 0.03 })),
    ...([[0, 0.63, -0.31, -30], [0.05, 0.59, -0.33, -42], [-0.05, 0.59, -0.33, -42]] as [number, number, number, number][])
      .map(([x, y, z, lean]) => ball([0.06, 0.3, 0.1], [x, y, z], 'henTail', { joint: 'tail', turn: [lean, 0, -x * 260], blend: 0.03 })),
    ...pair(ball([0.12, 0.14, 0.14], [0.085, 0.22, 0.01], 'henFeather', { joint: 'legL' })),
    ...pair(rod([0.034, 0.18, 0.034], [0.085, 0.1, 0.01], 'beak', { joint: 'legL' })),
    ...pair(ball([0.036, 0.024, 0.14], [0.085, 0.013, 0.05], 'beak', { joint: 'legL' })),
    ...pair(ball([0.03, 0.024, 0.11], [0.115, 0.013, 0.04], 'beak', { joint: 'legL', turn: [0, 38, 0] })),
    ...pair(ball([0.03, 0.024, 0.11], [0.055, 0.013, 0.04], 'beak', { joint: 'legL', turn: [0, -38, 0] })),
  ],
  joints: pairJoints({
    head: { pivot: [0, 0.62, 0.18] },
    jaw: { pivot: [0, 0.662, 0.28], parent: 'head' },
    tail: { pivot: [0, 0.5, -0.24] },
    wingL: { pivot: [0.15, 0.47, 0.06] },
    legL: { pivot: [0.085, 0.25, 0.01] },
  }),
  eyes: eyes(0.076, 0.71, 0.258, 0.034),
}

const duck: ThemeCharacter = {
  label: '鴨子', gait: 'bird', height: 0.8, speed: 0.6,
  parts: [
    ball([0.38, 0.32, 0.56], [0, 0.3, -0.03], 'duckFeather', { blend: 0.08 }),
    ball([0.32, 0.3, 0.28], [0, 0.33, 0.15], 'duckFeather', { blend: 0.08 }),
    cone([0.24, 0.26, 0.16], [0, 0.37, -0.33], 'duckFeather', { turn: [-68, 0, 0], blend: 0.07 }),
    pill([0.15, 0.36, 0.15], [0, 0.5, 0.18], 'duckFeather', { turn: [6, 0, 0], blend: 0.07 }),
    ring(0.195, 0.045, [0, 0.5, 0.18], 'accent', { turn: [6, 0, 0] }),
    ball([0.22, 0.22, 0.24], [0, 0.69, 0.22], 'duckFeather', { joint: 'head' }),
    ball([0.13, 0.042, 0.18], [0, 0.675, 0.37], 'beak', { joint: 'head', blend: 0.03 }),
    ball([0.09, 0.06, 0.09], [0, 0.7, 0.315], 'beak', { joint: 'head', blend: 0.03 }),
    ball([0.1, 0.026, 0.14], [0, 0.645, 0.355], 'beak', { joint: 'jaw' }),
    ...[-0.03, 0.03].map((x) => ball([0.03, 0.03, 0.1], [x, 0.805, 0.185], 'duckFeather', { joint: 'head', turn: [28, x * 500, 0] })),
    ...pair(ball([0.075, 0.2, 0.38], [0.185, 0.33, -0.06], 'duckFeather', { joint: 'wingL', turn: [-10, 0, 6], blend: 0.03 })),
    ...pair(ball([0.05, 0.09, 0.18], [0.18, 0.36, -0.24], 'duckFeather', { joint: 'wingL', turn: [-20, 0, 6], blend: 0.03 })),
    ball([0.09, 0.05, 0.12], [0, 0.47, -0.43], 'duckFeather', { joint: 'tail', turn: [40, 0, 0] }),
    ...pair(rod([0.04, 0.18, 0.04], [0.09, 0.11, 0], 'beak', { joint: 'legL' })),
    ...pair(ball([0.13, 0.026, 0.18], [0.09, 0.013, 0.05], 'beak', { joint: 'legL', turn: [0, 8, 0] })),
  ],
  joints: pairJoints({
    head: { pivot: [0, 0.61, 0.195] },
    jaw: { pivot: [0, 0.655, 0.29], parent: 'head' },
    tail: { pivot: [0, 0.43, -0.38] },
    wingL: { pivot: [0.16, 0.4, 0.08] },
    legL: { pivot: [0.09, 0.2, 0] },
  }),
  eyes: eyes(0.083, 0.725, 0.287, 0.036),
}

// ---- Things ----

/** The roof's underside above `x`: the ridge stands at 6.32 and falls 33 degrees to walls 3.4 high. */
const barnRoof = (x: number) => 6.32 - 0.649 * Math.abs(x)

function barnParts(): ThemePart[] {
  const front = Array.from({ length: 20 }, (_, i) => {
    const x = -4.275 + i * 0.45
    const bottom = Math.abs(x) < 1.35 ? 2.9 : 0
    const top = barnRoof(x) + 0.1
    // Every other board stands out a little, as board and batten does.
    return box([0.45, top - bottom, 0.1], [x, (top + bottom) / 2, i % 2 ? 3.45 : 3.43], i % 3 ? 'barnRed' : 'barnRedOld')
  })
  const back = Array.from({ length: 10 }, (_, i) => {
    const x = -4.05 + i * 0.9
    return box([0.9, barnRoof(x), 0.1], [x, barnRoof(x) / 2, -3.45], 'barnRed')
  })
  const crossed = pair(box([1.35, 2.85, 0.08], [2.23, 1.45, 3.58], 'barnRedOld'))
    .concat(pair(box([0.12, 2.98, 0.05], [2.23, 1.45, 3.64], 'whitePaint', { turn: [0, 0, 24.5] })))
    .concat(pair(box([1.35, 0.14, 0.06], [2.23, 2.8, 3.645], 'whitePaint')))
    .concat(pair(box([1.35, 0.14, 0.06], [2.23, 0.1, 3.645], 'whitePaint')))
    .concat(pair(box([0.12, 2.85, 0.06], [1.62, 1.45, 3.645], 'whitePaint')))
    .concat(pair(box([0.12, 2.85, 0.06], [2.84, 1.45, 3.645], 'whitePaint')))
  return [
    ...front, ...back,
    ...pair(box([0.1, 3.42, 6.9], [4.45, 1.71, 0], 'barnRed')),
    ...pair(box([0.18, 3.42, 0.18], [4.47, 1.71, 3.47], 'whitePaint')),
    ...pair(box([0.18, 3.42, 0.18], [4.47, 1.71, -3.47], 'whitePaint')),
    ...pair(box([6, 0.24, 7.9], [2.565, 4.8, 0], 'shingle', { turn: [0, 0, -33] })),
    box([0.42, 0.14, 7.96], [0, 6.56, 0], 'darkMetal', { round: 0.3 }),
    ...pair(box([5.95, 0.32, 0.08], [2.42, 4.575, 3.57], 'whitePaint', { turn: [0, 0, -33] })),
    ...pair(box([5.95, 0.32, 0.08], [2.42, 4.575, -3.55], 'whitePaint', { turn: [0, 0, -33] })),
    ...pair(box([0.14, 2.95, 0.12], [1.42, 1.475, 3.54], 'whitePaint')),
    box([2.98, 0.16, 0.12], [0, 2.99, 3.54], 'whitePaint'),
    box([6.2, 0.08, 0.1], [0, 3.13, 3.57], 'darkMetal'),
    // Packed earth and straw underfoot instead of the meadow.
    box([8.8, 0.1, 6.8], [0, 0, 0], 'soil'),
    box([5.4, 0.02, 4.6], [0, 0.05, -0.6], 'hay', { round: 0.9 }),
    ...crossed,
    // Hayloft hatch over the door.
    box([1.24, 1.24, 0.1], [0, 4.25, 3.51], 'whitePaint'),
    box([1, 1, 0.1], [0, 4.25, 3.53], 'barnRedOld'),
    box([0.09, 1.36, 0.05], [0, 4.25, 3.58], 'whitePaint', { turn: [0, 0, 45] }),
    // Side windows that catch the lamp inside.
    ...[-1.7, 1.7].flatMap((z) => [
      box([0.12, 1.1, 1.1], [4.5, 1.9, z], 'whitePaint'),
      box([0.12, 0.92, 0.92], [4.515, 1.9, z], 'warmGlass'),
      box([0.13, 0.05, 0.92], [4.525, 1.9, z], 'whitePaint'),
      box([0.13, 0.92, 0.05], [4.525, 1.9, z], 'whitePaint'),
    ]),
  ]
}

function pumpkin(x: number, y: number, z: number, size: number): ThemePart[] {
  return [
    ball([size, size * 0.74, size], [x, y + size * 0.36, z], 'pumpkin'),
    rod([size * 0.14, size * 0.26, size * 0.14], [x, y + size * 0.8, z], 'reed', { turn: [0, 0, 14], taper: 0.6 }),
  ]
}

/** A framed bed 2.2 by 1, with whatever grows in it. */
const gardenBed = (crop: ThemePart[]): ThemePart[] => [
  box([2.2, 0.24, 0.08], [0, 0.12, 0.46], 'greyWood', { round: 0.2 }),
  box([2.2, 0.24, 0.08], [0, 0.12, -0.46], 'greyWood', { round: 0.2 }),
  ...pair(box([0.08, 0.24, 0.84], [1.06, 0.12, 0], 'greyWood', { round: 0.2 })),
  box([2.05, 0.2, 0.86], [0, 0.1, 0], 'soil', { round: 0.2 }),
  ...crop,
]

const flower = (x: number, z: number, height: number, petals: string): ThemePart[] => [
  rod([0.014, height, 0.014], [x, height / 2, z], 'reed'),
  ball([0.11, 0.035, 0.11], [x, height, z], petals, { turn: [16, 0, 10] }),
  ball([0.04, 0.035, 0.04], [x + 0.003, height + 0.014, z + 0.004], 'corn'),
]

const appleTree = (apples: Vec3[]): ThemePart[] => [
  rod([0.34, 1.5, 0.34], [0, 0.72, 0], 'bark', { taper: 0.68, blend: 0.1 }),
  pill([0.17, 1.3, 0.17], [0.34, 1.8, 0.05], 'bark', { turn: [6, 0, -38], blend: 0.1 }),
  pill([0.16, 1.2, 0.16], [-0.3, 1.8, 0.1], 'bark', { turn: [14, 0, 34], blend: 0.1 }),
  pill([0.15, 1.1, 0.15], [0.02, 1.85, -0.26], 'bark', { turn: [-30, 0, 0], blend: 0.1 }),
  leaves([1.9, 1.5, 1.9], [0.6, 2.5, 0.15], 'appleLeaf'),
  leaves([1.8, 1.4, 1.8], [-0.62, 2.45, 0.25], 'appleLeaf'),
  leaves([1.8, 1.4, 1.7], [0.02, 2.5, -0.62], 'appleLeaf'),
  leaves([1.7, 1.3, 1.7], [0, 3.1, 0.05], 'appleLeaf'),
  ...apples.map((at) => ball([0.13, 0.125, 0.13], at, 'apple')),
]

const cartWheel = (x: number, z: number): ThemePart[] => [
  ring(0.9, 0.09, [x, 0.45, z], 'greyWood', { turn: [0, 0, 90] }),
  rod([0.16, 0.16, 0.16], [x, 0.45, z], 'darkMetal', { turn: [0, 0, 90] }),
  ...[0, 60, 120].map((angle) => box([0.045, 0.8, 0.05], [x, 0.45, z], 'greyWood', { turn: [angle, 0, 0] })),
]

const objects: HabitatTheme['objects'] = {
  barn: { parts: barnParts(), solid: 4.2 },
  silo: {
    parts: [
      rod([2.6, 6.2, 2.6], [0, 3.1, 0], 'siloMetal'),
      ball([2.6, 1.8, 2.6], [0, 6.2, 0], 'darkMetal'),
      ...[0.3, 1.8, 3.3, 4.8, 6.1].map((y) => ring(2.68, 0.08, [0, y, 0], 'darkMetal')),
      ...pair(rod([0.05, 6, 0.05], [0.2, 3.05, 1.42], 'darkMetal')),
      ...Array.from({ length: 14 }, (_, i) => box([0.4, 0.035, 0.035], [0, 0.4 + i * 0.42, 1.42], 'darkMetal')),
    ],
    solid: 1.6,
  },
  hayBale: {
    parts: [
      box([1.05, 0.5, 0.56], [0, 0.25, 0], 'hay', { round: 0.22 }),
      ...pair(box([0.03, 0.515, 0.575], [0.28, 0.25, 0], 'rope', { round: 0.22 })),
    ],
    solid: 0.6,
  },
  roundBale: {
    parts: [
      rod([1.3, 1.15, 1.3], [0, 0.63, 0], 'hay', { turn: [0, 0, 90] }),
      ...[-0.3, 0, 0.3].map((x) => ring(1.33, 0.03, [x, 0.63, 0], 'rope', { turn: [0, 0, 90] })),
    ],
    solid: 0.85,
  },
  hayPile: {
    parts: [
      ball([1.5, 0.7, 1.1], [0, 0.08, 0], 'hay', { blend: 0.16 }),
      ball([0.9, 0.7, 0.8], [0.15, 0.24, -0.05], 'hay', { blend: 0.16 }),
      ball([0.7, 0.4, 0.7], [-0.5, 0.1, 0.15], 'hay', { blend: 0.16 }),
      leaves([1.3, 0.6, 1], [0, 0.26, 0], 'straw'),
      // A pitchfork left standing in it.
      rod([0.04, 1.45, 0.04], [0.32, 0.95, -0.1], 'paleWood', { turn: [-10, 0, -12] }),
    ],
  },
  strawBed: {
    parts: [
      ball([1.6, 0.16, 1.4], [0, 0.01, 0], 'hay'),
      // Loose stalks round the rim; the middle stays clear for whoever lies there.
      ...[10, 58, 101, 152, 205, 248, 300].map((angle, i) =>
        leaves([0.62, 0.2 + (i % 3) * 0.04, 0.42], [Math.sin(angle * RAD) * 0.66, 0.07, Math.cos(angle * RAD) * 0.58], 'straw', { turn: [0, angle, 0] })),
    ],
  },
  fence: {
    parts: [
      box([0.15, 1.2, 0.15], [-1, 0.6, 0], 'greyWood', { round: 0.25 }),
      box([2.04, 0.13, 0.05], [0, 0.94, 0.08], 'greyWood', { round: 0.3, turn: [0, 0, 1] }),
      box([2.04, 0.13, 0.05], [0, 0.52, 0.08], 'greyWood', { round: 0.3, turn: [0, 0, -1.2] }),
    ],
    solid: 0.95,
  },
  post: { parts: [box([0.15, 1.2, 0.15], [0, 0.6, 0], 'greyWood', { round: 0.25 })], solid: 0.15 },
  appleTree: {
    parts: appleTree([[1.3, 2.2, 0.7], [0.6, 1.9, 0.95], [-0.4, 1.95, 1.05], [-1.35, 2.2, 0.6], [0.9, 2.9, 0.75], [-0.75, 2.85, 0.95],
      [1.4, 2.3, -0.3], [0.5, 2.2, -1.35], [-0.7, 2.1, -1.15], [-1.4, 2.6, -0.1], [0.2, 2.55, 1.1], [0.1, 3.3, 0.85]]),
    solid: 0.45, sway: 0.25,
  },
  oak: {
    parts: [
      rod([0.9, 2.6, 0.9], [0, 1.25, 0], 'bark', { taper: 0.66, blend: 0.2 }),
      ball([1.5, 0.5, 1.4], [0, 0.05, 0], 'bark', { blend: 0.25 }),
      pill([0.36, 2.6, 0.36], [-1.05, 3.1, 0.3], 'bark', { turn: [12, 0, 52], blend: 0.2 }),
      pill([0.34, 2.4, 0.34], [0.75, 3.35, -0.35], 'bark', { turn: [-16, 0, -40], blend: 0.2 }),
      pill([0.36, 2.4, 0.36], [0, 3.6, 0.2], 'bark', { turn: [10, 0, 0], blend: 0.2 }),
      leaves([3.6, 2.4, 3.4], [-1.7, 4.3, 0.5], 'oakLeaf'),
      leaves([3.4, 2.4, 3.4], [1.6, 4.5, -0.5], 'oakLeaf'),
      leaves([3.2, 2.2, 3], [0.2, 4.6, 1.5], 'oakLeaf'),
      leaves([3, 2.2, 2.8], [-0.2, 4.7, -1.4], 'oakLeaf'),
      leaves([3.6, 2.4, 3.4], [0, 5.7, 0.1], 'oakLeaf'),
      // A swing on the long branch.
      ...[-0.24, 0.24].map((z) => rod([0.025, 3.02, 0.025], [-1.62, 2.02, 0.42 + z], 'rope')),
      box([0.26, 0.05, 0.62], [-1.62, 0.52, 0.42], 'paleWood', { round: 0.3 }),
    ],
    solid: 0.75, sway: 0.18,
  },
  // Trunks reach below the ground because far trees stand on slopes.
  farOak: {
    parts: [
      rod([0.4, 2.4, 0.4], [0, 0.8, 0], 'bark', { taper: 0.7 }),
      leaves([3, 2.4, 3], [0.2, 2.7, 0], 'oakLeaf'),
      leaves([2.4, 2, 2.4], [-0.5, 3.5, 0.3], 'oakLeaf'),
    ],
    sway: 0.15,
  },
  farPoplar: {
    parts: [
      rod([0.3, 2.4, 0.3], [0, 0.8, 0], 'bark', { taper: 0.7 }),
      leaves([1.5, 4.4, 1.5], [0, 3.3, 0], 'poplarLeaf'),
    ],
    sway: 0.3,
  },
  bush: {
    parts: [
      leaves([1.3, 0.9, 1.1], [0, 0.4, 0], 'bushLeaf'),
      leaves([0.8, 0.7, 0.8], [0.5, 0.3, 0.2], 'bushLeaf'),
    ],
    sway: 0.2,
  },
  tuft: { parts: [leaves([0.5, 0.45, 0.5], [0, 0.14, 0], 'tallGrass')], sway: 0.8 },
  daisies: {
    parts: [...flower(0, 0, 0.3, 'whitePetal'), ...flower(0.16, 0.08, 0.24, 'whitePetal'), ...flower(-0.12, 0.14, 0.27, 'whitePetal'), ...flower(0.05, -0.17, 0.22, 'whitePetal')],
    sway: 0.6,
  },
  poppies: {
    parts: [...flower(0, 0, 0.36, 'redPetal'), ...flower(0.15, -0.1, 0.3, 'redPetal'), ...flower(-0.14, -0.06, 0.27, 'redPetal')],
    sway: 0.6,
  },
  lavender: {
    parts: [
      leaves([0.7, 0.4, 0.6], [0, 0.16, 0], 'bushLeaf'),
      ...([[0, 0], [0.16, 0.08], [-0.16, 0.06], [0.08, -0.14], [-0.1, -0.13], [0.22, -0.06], [-0.24, -0.04], [0.02, 0.18]] as Vec2[]).flatMap(([x, z]) => [
        rod([0.012, 0.42, 0.012], [x, 0.21, z], 'reed'),
        pill([0.045, 0.2, 0.045], [x, 0.48, z], 'lavender'),
      ]),
    ],
    sway: 0.5,
  },
  rock: {
    parts: [
      ball([0.6, 0.42, 0.5], [0, 0.1, 0], 'stone', { turn: [0, 20, 8], blend: 0.05 }),
      ball([0.36, 0.3, 0.34], [0.2, 0.06, 0.1], 'stone', { blend: 0.05 }),
    ],
  },
  reeds: {
    parts: ([[0, 0, 1.25], [0.14, 0.1, 1.05], [-0.13, 0.08, 1.15], [0.06, -0.15, 0.95], [-0.16, -0.1, 0.85]] as Vec3[]).flatMap(([x, z, height]) => [
      rod([0.022, height, 0.022], [x, height / 2, z], 'reed', { turn: [z * 30, 0, -x * 30] }),
      pill([0.055, 0.2, 0.055], [x * 1.4, height - 0.02, z * 1.4], 'bark'),
    ]).concat([leaves([0.6, 0.9, 0.6], [0, 0.36, 0], 'tallGrass')]),
    sway: 0.55,
  },
  // Stands on the bank and reaches over the water, whose bed lies lower than the ground here.
  dock: {
    parts: [
      ...Array.from({ length: 9 }, (_, i) => box([0.27, 0.06, 1.3], [0.05 + i * 0.29, 0.2, 0], i % 4 === 2 ? 'paleWood' : 'greyWood', { round: 0.2 })),
      ...[-0.5, 0.5].map((z) => box([2.7, 0.1, 0.1], [1.2, 0.12, z], 'greyWood')),
      ...[-0.55, 0.55].flatMap((z) => [0, 1.2, 2.4].map((x) => rod([0.14, 1.5, 0.14], [x, -0.2, z], 'greyWood'))),
      rod([0.16, 1.5, 0.16], [2.5, 0.1, 0.72], 'greyWood'),
      ring(0.24, 0.05, [2.5, 0.62, 0.72], 'rope'),
      ring(0.23, 0.05, [2.5, 0.57, 0.72], 'rope'),
    ],
  },
  // Likewise anchored on the bank; the pads float at the height of the water.
  lilies: {
    parts: ([[1.35, 0, 0.44], [1.75, 0.35, 0.36], [1.7, -0.42, 0.3], [2.15, 0.02, 0.4], [1.3, 0.55, 0.26]] as Vec3[])
      .map(([x, z, width]) => rod([width, 0.018, width], [x, -0.085, z], 'lilyPad'))
      .concat([
        ball([0.2, 0.1, 0.2], [1.75, -0.045, 0.35], 'pinkPetal'),
        ball([0.11, 0.13, 0.11], [1.75, -0.02, 0.35], 'whitePetal'),
        ball([0.18, 0.09, 0.18], [2.18, -0.045, 0.03], 'whitePetal'),
        ball([0.05, 0.05, 0.05], [2.18, 0.002, 0.03], 'corn'),
      ]),
  },
  well: {
    parts: [
      part('lathe', [1.5, 0.8, 1.5], [0, 0.4, 0], 'stone', { profile: [[0.98, 0], [1, 0.1], [0.95, 0.85], [1, 0.9], [1, 1], [0.76, 1], [0.74, 0.3], [0, 0.3]] }),
      ...pair(box([0.13, 1.75, 0.13], [0.68, 1.45, 0], 'greyWood', { round: 0.2 })),
      rod([0.14, 1.24, 0.14], [0, 1.75, 0], 'paleWood', { turn: [0, 0, 90] }),
      rod([0.05, 1.7, 0.05], [0, 1.75, 0], 'darkMetal', { turn: [0, 0, 90] }),
      box([0.05, 0.3, 0.05], [0.85, 1.62, 0], 'darkMetal'),
      rod([0.03, 0.62, 0.03], [0.1, 1.43, 0], 'rope'),
      rod([0.26, 0.26, 0.26], [0.1, 1, 0], 'paleWood', { taper: 1.2 }),
      ring(0.31, 0.03, [0.1, 1.05, 0], 'darkMetal'),
      ...[1, -1].map((side) => box([1.9, 0.08, 0.95], [0, 2.4, side * 0.38], 'shingle', { turn: [side * 36, 0, 0] })),
    ],
    solid: 0.95,
  },
  bedCabbage: {
    parts: gardenBed([-0.78, -0.26, 0.26, 0.78].flatMap((x) => [-0.2, 0.2].flatMap((z) => [
      ball([0.26, 0.24, 0.26], [x, 0.3, z], 'cabbageLeaf'),
      leaves([0.42, 0.24, 0.42], [x, 0.25, z], 'cabbageLeaf'),
    ]))),
    solid: 1.05,
  },
  bedPumpkin: {
    parts: gardenBed([
      ...pumpkin(-0.7, 0.19, 0.12, 0.46), ...pumpkin(-0.12, 0.19, -0.14, 0.36), ...pumpkin(0.42, 0.19, 0.14, 0.5), ...pumpkin(0.86, 0.19, -0.18, 0.28),
      leaves([0.7, 0.3, 0.6], [-0.35, 0.24, 0.2], 'cabbageLeaf'), leaves([0.6, 0.28, 0.5], [0.45, 0.24, -0.24], 'cabbageLeaf'),
    ]),
    solid: 1.05,
  },
  bedCorn: {
    parts: gardenBed([-0.8, -0.27, 0.27, 0.8].flatMap((x) => [-0.22, 0.22].flatMap((z) => [
      rod([0.04, 1.4, 0.04], [x, 0.85, z], 'reed'),
      leaves([0.42, 1.2, 0.42], [x, 0.85, z], 'cornLeaf'),
      pill([0.075, 0.24, 0.075], [x + 0.05, 0.95, z + 0.05], 'corn', { turn: [10, 0, -18] }),
    ]))),
    solid: 1.05, sway: 0.25,
  },
  scarecrow: {
    parts: [
      rod([0.07, 1.8, 0.07], [0, 0.9, 0], 'paleWood'),
      rod([0.06, 1.5, 0.06], [0, 1.3, 0], 'paleWood', { turn: [0, 0, 90] }),
      ball([0.44, 0.62, 0.32], [0, 1.12, 0], 'plaidShirt', { blend: 0.08 }),
      ...pair(pill([0.17, 0.62, 0.17], [0.36, 1.3, 0], 'plaidShirt', { turn: [0, 0, 90], blend: 0.08 })),
      ...pair(ball([0.2, 0.13, 0.13], [0.72, 1.28, 0], 'hay')),
      ball([0.3, 0.33, 0.29], [0, 1.68, 0], 'page'),
      ...pair(ball([0.04, 0.04, 0.03], [0.06, 1.71, 0.137], 'darkSkin')),
      rod([0.62, 0.03, 0.62], [0, 1.8, 0], 'hay', { turn: [-6, 0, 5] }),
      rod([0.3, 0.2, 0.3], [0, 1.9, 0], 'hay', { turn: [-6, 0, 5], taper: 0.75 }),
      ring(0.32, 0.035, [0, 1.84, 0], 'redPetal', { turn: [-6, 0, 5] }),
    ],
    solid: 0.4, sway: 0.08,
  },
  wagon: {
    parts: [
      box([1.3, 0.1, 2.2], [0, 0.72, 0], 'paleWood'),
      ...pair(box([0.07, 0.36, 2.2], [0.62, 0.93, 0], 'wagonBlue', { round: 0.2 })),
      box([1.2, 0.36, 0.07], [0, 0.93, -1.07], 'wagonBlue', { round: 0.2 }),
      box([1.2, 0.36, 0.07], [0, 0.93, 1.07], 'wagonBlue', { round: 0.2 }),
      rod([0.08, 1.6, 0.08], [0, 0.45, 0.72], 'darkMetal', { turn: [0, 0, 90] }),
      rod([0.08, 1.6, 0.08], [0, 0.45, -0.72], 'darkMetal', { turn: [0, 0, 90] }),
      ...[0.72, -0.72].map((z) => box([1.1, 0.24, 0.14], [0, 0.57, z], 'greyWood')),
      ...[0.78, -0.78].flatMap((x) => [0.72, -0.72].flatMap((z) => cartWheel(x, z))),
      ball([1.12, 0.8, 1.2], [0, 1.02, -0.4], 'hay', { blend: 0.12 }),
      ball([1.1, 0.66, 1.1], [0.02, 0.98, 0.45], 'hay', { blend: 0.12 }),
      // The shaft rests on the grass.
      box([0.09, 0.09, 1.55], [0, 0.35, 1.78], 'greyWood', { turn: [23, 0, 0] }),
    ],
    solid: 1.3,
  },
  coop: {
    parts: [
      ...pair(box([0.12, 0.6, 0.12], [0.75, 0.3, 0.5], 'greyWood')),
      ...pair(box([0.12, 0.6, 0.12], [0.75, 0.3, -0.5], 'greyWood')),
      box([1.7, 0.08, 1.24], [0, 0.6, 0], 'greyWood'),
      box([1.6, 0.95, 1.14], [0, 1.1, 0], 'coopYellow'),
      ...[1, -1].map((side) => box([1.9, 0.07, 0.98], [0, 1.77, side * 0.37], 'shingle', { turn: [side * 34, 0, 0] })),
      ...pair(box([0.08, 0.46, 0.7], [0.74, 1.6, 0], 'coopYellow')),
      box([0.46, 0.56, 0.04], [-0.35, 0.95, 0.57], 'whitePaint'),
      box([0.36, 0.48, 0.05], [-0.35, 0.93, 0.575], 'darkWood'),
      box([0.5, 0.4, 0.04], [0.36, 1.15, 0.57], 'whitePaint'),
      box([0.4, 0.3, 0.05], [0.36, 1.15, 0.575], 'warmGlass'),
      box([0.4, 0.04, 1.1], [-0.35, 0.33, 1.06], 'paleWood', { turn: [33, 0, 0] }),
      ...[0.28, 0.02, -0.24].map((step) => box([0.38, 0.03, 0.04], [-0.35, 0.355 - step * 0.65, 1.07 + step], 'greyWood', { turn: [33, 0, 0] })),
    ],
    solid: 1.1,
  },
  beehive: {
    parts: [
      ...pair(box([0.08, 0.24, 0.5], [0.2, 0.12, 0], 'greyWood')),
      box([0.58, 0.3, 0.52], [0, 0.39, 0], 'whitePaint', { round: 0.08 }),
      box([0.56, 0.26, 0.5], [0, 0.67, 0], 'coopYellow', { round: 0.08 }),
      box([0.56, 0.22, 0.5], [0, 0.91, 0], 'whitePaint', { round: 0.08 }),
      box([0.66, 0.07, 0.6], [0, 1.05, 0], 'siloMetal', { round: 0.2 }),
      box([0.3, 0.03, 0.02], [0, 0.27, 0.262], 'darkWood'),
      box([0.12, 0.03, 0.02], [0, 0.72, 0.256], 'darkWood'),
    ],
    solid: 0.45,
  },
  basket: {
    parts: [
      part('lathe', [0.52, 0.3, 0.52], [0, 0.15, 0], 'wicker', { profile: [[0, 0], [0.76, 0], [1, 1], [0.92, 1], [0.7, 0.2], [0, 0.2]] }),
      ring(0.55, 0.045, [0, 0.3, 0], 'wicker'),
      ...([[0.1, 0.05], [-0.1, 0.08], [0, -0.11], [0.12, -0.08], [-0.13, -0.05]] as Vec2[]).map(([x, z]) => ball([0.15, 0.145, 0.15], [x, 0.26, z], 'apple')),
      ball([0.15, 0.145, 0.15], [0.01, 0.35, 0.01], 'apple'),
    ],
  },
  eggNest: {
    parts: [
      ring(0.56, 0.15, [0, 0.07, 0], 'hay'),
      rod([0.42, 0.06, 0.42], [0, 0.035, 0], 'hay'),
      ...([[0.07, 0.04], [-0.07, 0.05], [0, -0.08]] as Vec2[]).map(([x, z]) => ball([0.1, 0.13, 0.1], [x, 0.11, z], 'eggShell', { turn: [20, 0, x * 300] })),
    ],
  },
  crate: {
    parts: [
      ...[0.055, 0.195].flatMap((y) => [
        box([0.6, 0.11, 0.03], [0, y, 0.2], 'paleWood'), box([0.6, 0.11, 0.03], [0, y, -0.2], 'paleWood'),
        ...pair(box([0.03, 0.11, 0.38], [0.285, y, 0], 'paleWood')),
      ]),
      box([0.56, 0.03, 0.38], [0, 0.016, 0], 'paleWood'),
      ...[-0.17, 0, 0.17].flatMap((x) => [-0.09, 0.09].map((z) => ball([0.16, 0.155, 0.16], [x, 0.18, z], 'apple'))),
    ],
  },
  milkCan: {
    parts: [
      part('lathe', [0.36, 0.7, 0.36], [0, 0.35, 0], 'siloMetal', { profile: [[0, 0], [0.96, 0], [1, 0.04], [1, 0.6], [0.6, 0.78], [0.56, 0.9], [0.72, 0.93], [0.72, 1], [0, 1]] }),
      ...pair(ring(0.12, 0.025, [0.17, 0.52, 0], 'darkMetal', { turn: [90, 0, 0] })),
    ],
    solid: 0.25,
  },
  lantern: {
    parts: [
      box([0.12, 2, 0.12], [0, 1, 0], 'greyWood', { round: 0.2 }),
      box([0.5, 0.08, 0.08], [0.2, 1.9, 0], 'greyWood', { round: 0.2 }),
      rod([0.02, 0.16, 0.02], [0.38, 1.79, 0], 'darkMetal'),
      cone([0.24, 0.1, 0.24], [0.38, 1.69, 0], 'darkMetal'),
      rod([0.15, 0.22, 0.15], [0.38, 1.54, 0], 'lampGlow'),
      rod([0.2, 0.04, 0.2], [0.38, 1.41, 0], 'darkMetal'),
    ],
    solid: 0.2,
  },
  signpost: {
    parts: [
      box([0.12, 1.5, 0.12], [0, 0.75, 0], 'greyWood', { round: 0.2 }),
      box([1, 0.26, 0.06], [0.14, 1.32, 0.08], 'paleWood', { round: 0.2, turn: [0, 0, 3] }),
      box([0.8, 0.22, 0.06], [-0.1, 1, 0.08], 'paleWood', { round: 0.2, turn: [0, 0, -4] }),
      // Painted arrows.
      box([0.44, 0.035, 0.012], [0.12, 1.32, 0.111], 'whitePaint', { turn: [0, 0, 3] }),
      ...[40, -40].map((tilt) => box([0.13, 0.035, 0.012], [0.31, 1.33 - Math.sign(tilt) * -0.034, 0.112], 'whitePaint', { turn: [0, 0, 3 - tilt] })),
      box([0.34, 0.035, 0.012], [-0.08, 1, 0.111], 'whitePaint', { turn: [0, 0, -4] }),
      ...[40, -40].map((tilt) => box([0.13, 0.035, 0.012], [-0.215, 1.01 + Math.sign(tilt) * 0.034, 0.112], 'whitePaint', { turn: [0, 0, tilt - 4] })),
    ],
    solid: 0.2,
  },
  toolbox: {
    parts: [
      box([0.6, 0.24, 0.3], [0, 0.12, 0], 'redPaint', { round: 0.12 }),
      box([0.62, 0.05, 0.32], [0, 0.25, 0], 'darkMetal', { round: 0.3 }),
      ...pair(box([0.03, 0.12, 0.03], [0.17, 0.32, 0], 'darkMetal')),
      rod([0.03, 0.4, 0.03], [0, 0.375, 0], 'paleWood', { turn: [0, 0, 90] }),
      // A hammer beside it.
      rod([0.035, 0.36, 0.035], [0.02, 0.02, 0.32], 'paleWood', { turn: [0, 0, 84] }),
      box([0.06, 0.06, 0.17], [-0.17, 0.035, 0.32], 'darkMetal', { round: 0.3 }),
    ],
  },
  bookStump: {
    parts: [
      rod([0.62, 0.42, 0.62], [0, 0.21, 0], 'bark', { taper: 0.92 }),
      rod([0.55, 0.02, 0.55], [0, 0.425, 0], 'paleWood'),
      ...pair(box([0.2, 0.035, 0.28], [0.1, 0.462, 0], 'page', { turn: [0, 0, 7], round: 0.2 })),
      box([0.44, 0.02, 0.31], [0, 0.443, 0], 'redPaint'),
    ],
    solid: 0.35,
  },
  easel: {
    parts: [
      ...pair(box([0.045, 1.45, 0.045], [0.24, 0.71, 0.05], 'paleWood', { turn: [-8, 0, 9] })),
      box([0.045, 1.4, 0.045], [0, 0.68, -0.33], 'paleWood', { turn: [17, 0, 0] }),
      box([0.75, 0.05, 0.1], [0, 0.56, 0.1], 'paleWood'),
      box([0.74, 0.56, 0.035], [0, 0.87, 0.04], 'page', { turn: [-8, 0, 0] }),
      // The painting so far: hills, pond and sun.
      box([0.68, 0.17, 0.01], [0, 0.75, 0.077], 'bushLeaf', { turn: [-8, 0, 0] }),
      ball([0.4, 0.1, 0.01], [0.05, 0.74, 0.085], 'wagonBlue', { turn: [-8, 0, 0] }),
      ball([0.11, 0.11, 0.01], [0.2, 1.02, 0.04], 'pumpkin', { turn: [-8, 0, 0] }),
    ],
    solid: 0.4,
  },
  ladder: {
    parts: [
      ...pair(box([0.06, 2.5, 0.06], [0.22, 1.22, 0], 'paleWood', { turn: [-16, 0, 0], round: 0.3 })),
      ...Array.from({ length: 7 }, (_, i) => {
        const along = -1 + i * 0.33
        return rod([0.04, 0.44, 0.04], [0, 1.22 + along * Math.cos(16 * RAD), -along * Math.sin(16 * RAD)], 'paleWood', { turn: [0, 0, 90] })
      }),
    ],
  },
  rodStand: {
    parts: [
      // Two forked sticks hold a fishing rod out over the water.
      rod([0.035, 0.5, 0.035], [0, 0.25, 0], 'bark'),
      rod([0.035, 0.36, 0.035], [0, 0.18, -0.42], 'bark'),
      rod([0.028, 2.3, 0.028], [0, 0.72, 0.52], 'paleWood', { turn: [68, 0, 0], taper: 0.4 }),
      rod([0.006, 1.14, 0.006], [0, 0.6, 1.57], 'page'),
      ball([0.07, 0.09, 0.07], [0, 0.0, 1.57], 'redPaint'),
    ],
  },
}

// ---- Laying it out ----

/** Fence sections of 2 metres from one corner towards another, and the last post. */
function fence(from: Vec2, towards: Vec2, sections: number): ThemePlacement[] {
  const [dx, dz] = [towards[0] - from[0], towards[1] - from[1]]
  const length = Math.hypot(dx, dz)
  const step = [(dx / length) * 2, (dz / length) * 2]
  const turn = r3(Math.atan2(-dz, dx) / RAD)
  const at = (n: number): Vec3 => [r3(from[0] + step[0] * n), 0, r3(from[1] + step[1] * n)]
  return [
    ...Array.from({ length: sections }, (_, i) => ({ object: 'fence', at: at(i + 0.5), turn })),
    { object: 'post', at: at(sections), turn },
  ]
}

const POND = { x: 7.5, z: 4.5, width: 8, depth: 5.6 }
/** Around the pond's edge: 1 is the waterline. The object's +x points at the middle. */
function onBank(object: string, degrees: number, out: number, scale = 1): ThemePlacement {
  const x = Math.cos(degrees * RAD) * (POND.width / 2) * out
  const z = Math.sin(degrees * RAD) * (POND.depth / 2) * out
  return { object, at: [r3(POND.x + x), 0, r3(POND.z + z)], turn: r3(Math.atan2(z, -x) / RAD), scale }
}

const RESTS: Vec3[] = [
  [-9.7, 0, -6.8], [-3.3, 0, -6.9], [-13.2, 0, -1.2], [-9.4, 0, -4.5], [-13, 0, 3.4], [-9.3, 0, 3.8], [-9.2, 0, -1.2], [13.4, 0, -3.4],
]

export const FARM_THEME: HabitatTheme = {
  version: 1,
  name: '晨光農場',
  description: '清晨的小農場：低低的太陽穿過果園與薄霧，動物們在穀倉、池塘與菜園之間過日子。',
  residents: '動物',
  ui: { panel: 'right', roster: 'side', accent: '#e0a24a', labels: 'always' },
  camera: {
    start: 'orbit',
    orbit: { from: [11.6, 6.4, 14.4], to: [-0.7, 0.7, -0.9], fov: 36 },
    first: { from: [2.4, 1.6, 12.6], to: [-3.4, 1.5, -5], fov: 62 },
    bounds: [14, 13.5],
  },
  sky: {
    sunHeight: 17, sunTurn: -108, sunColor: '#ffd29a', sunPower: 4.6,
    zenith: '#5b8fc9', horizon: '#f6d9b4', clouds: 0.38, stars: 0, ambient: 0.95,
  },
  ground: {
    size: [120, 120],
    material: 'meadow',
    relief: { height: 9, scale: 34, flat: 27 },
    cover: { material: 'grassBlade', density: 0.26, height: 0.2 },
    paths: [
      { points: [[4.2, 24], [3, 14], [1.4, 9], [-0.9, 5], [-2.2, 1], [-4.4, -4], [-6, -8.6]], width: 1.9, material: 'dirt' },
      { points: [[-0.9, 5], [0.8, 4.3], [2.3, 4.4]], width: 1.2, material: 'dirt' },
      { points: [[-2.2, 1], [0.6, -2.2], [5, -3.6], [10.8, -3.8]], width: 1.3, material: 'dirt' },
      { points: [[0.2, 7], [-2.4, 6], [-5, 5.6]], width: 1.1, material: 'dirt' },
    ],
  },
  materials: {
    meadow: { color: '#6f8f3e', color2: '#a29a4c', surface: 'grass', roughness: 0.95, grain: 1.6 },
    grassBlade: { color: '#86a845', color2: '#bdb25a', surface: 'leaf', roughness: 0.75, subsurface: 0.7 },
    tallGrass: { color: '#93ac4e', color2: '#c9b866', surface: 'grass', roughness: 0.75, subsurface: 0.75, grain: 0.3 },
    dirt: { color: '#a98358', color2: '#7f5f3e', surface: 'soil', roughness: 0.95, grain: 1.2 },
    soil: { color: '#5e4431', color2: '#3f2d20', surface: 'soil', roughness: 1, grain: 0.6 },
    bark: { color: '#6f5642', color2: '#4a392c', surface: 'bark', roughness: 0.95, grain: 0.6 },
    appleLeaf: { color: '#5d8f35', color2: '#8fb045', surface: 'leaf', roughness: 0.6, subsurface: 0.85, grain: 0.3 },
    oakLeaf: { color: '#4f7f34', color2: '#87a03f', surface: 'leaf', roughness: 0.65, subsurface: 0.8, grain: 0.35 },
    poplarLeaf: { color: '#7a9a40', color2: '#b8a944', surface: 'leaf', roughness: 0.65, subsurface: 0.8, grain: 0.3 },
    bushLeaf: { color: '#5b8140', color2: '#7f9c4d', surface: 'leaf', roughness: 0.7, subsurface: 0.7, grain: 0.25 },
    cabbageLeaf: { color: '#7fae58', color2: '#4f8a4b', surface: 'leaf', roughness: 0.55, subsurface: 0.8, grain: 0.2 },
    cornLeaf: { color: '#86ab46', color2: '#b7b35a', surface: 'leaf', roughness: 0.6, subsurface: 0.8, grain: 0.25 },
    lilyPad: { color: '#4f8d4a', color2: '#7aa858', surface: 'leaf', roughness: 0.4, subsurface: 0.5, grain: 0.3 },
    reed: { color: '#8a9a4c', color2: '#b6a75c', surface: 'leaf', roughness: 0.7, subsurface: 0.4 },
    whitePetal: { color: '#fbf6ea', surface: 'leaf', roughness: 0.6, subsurface: 0.8, grain: 0.1 },
    redPetal: { color: '#d9422f', color2: '#b32a24', surface: 'leaf', roughness: 0.55, subsurface: 0.8, grain: 0.1 },
    pinkPetal: { color: '#f0a3b8', color2: '#f8d2da', surface: 'leaf', roughness: 0.5, subsurface: 0.8, grain: 0.1 },
    lavender: { color: '#8f78c4', color2: '#b6a2dd', surface: 'fabric', roughness: 0.9, subsurface: 0.4, grain: 0.06 },
    apple: { color: '#c93a2b', color2: '#e0a13c', surface: 'skin', roughness: 0.3, subsurface: 0.25, grain: 0.15 },
    pumpkin: { color: '#e08a2c', color2: '#c26a1e', surface: 'skin', roughness: 0.45, subsurface: 0.2, grain: 0.3 },
    corn: { color: '#f0c545', surface: 'tile', roughness: 0.45, subsurface: 0.3, grain: 0.05 },
    eggShell: { color: '#f3e3cc', color2: '#e4c8a6', surface: 'plaster', roughness: 0.55, subsurface: 0.4, grain: 0.1 },
    barnRed: { color: '#9d3a2c', color2: '#7c2b22', surface: 'wood', roughness: 0.82, grain: 0.9 },
    barnRedOld: { color: '#8a3227', color2: '#a5543f', surface: 'wood', roughness: 0.88, grain: 0.8 },
    whitePaint: { color: '#efe8da', color2: '#d5cab6', surface: 'wood', roughness: 0.7, grain: 0.8 },
    redPaint: { color: '#b63a2e', surface: 'metal', roughness: 0.42, grain: 0.5 },
    coopYellow: { color: '#e2b45a', color2: '#c99746', surface: 'wood', roughness: 0.78, grain: 0.7 },
    wagonBlue: { color: '#4d7f93', color2: '#3b6474', surface: 'wood', roughness: 0.7, grain: 0.7 },
    greyWood: { color: '#927f6a', color2: '#6d5d4c', surface: 'wood', roughness: 0.9, grain: 0.7 },
    paleWood: { color: '#c19a66', color2: '#a47d4c', surface: 'wood', roughness: 0.75, grain: 0.6 },
    darkWood: { color: '#33261d', surface: 'wood', roughness: 0.95, grain: 0.6 },
    shingle: { color: '#5e5852', color2: '#7b7064', surface: 'wood', roughness: 0.85, grain: 0.5 },
    siloMetal: { color: '#c3c7c8', color2: '#a7a9a6', surface: 'metal', roughness: 0.42, metalness: 0.6, grain: 1.2 },
    darkMetal: { color: '#4e5357', color2: '#6a5b4d', surface: 'metal', roughness: 0.5, metalness: 1, grain: 0.7 },
    brass: { color: '#d9a441', surface: 'metal', roughness: 0.25, metalness: 1, grain: 0.3 },
    stone: { color: '#9b968c', color2: '#6f6c62', surface: 'stone', roughness: 0.88, grain: 0.7 },
    hay: { color: '#dcb35c', color2: '#b88a3a', surface: 'fur', roughness: 0.95, subsurface: 0.35, grain: 0.35 },
    straw: { color: '#e2bf6e', color2: '#b88f45', surface: 'grass', roughness: 0.9, subsurface: 0.5, grain: 0.3 },
    rope: { color: '#b8976a', surface: 'fabric', roughness: 0.95, grain: 0.06 },
    wicker: { color: '#b98a4f', color2: '#8c6233', surface: 'fabric', roughness: 0.85, grain: 0.12 },
    plaidShirt: { color: '#3f6d8c', color2: '#7ba3b8', surface: 'fabric', roughness: 0.9, grain: 0.16 },
    page: { color: '#f6efe0', surface: 'paper', roughness: 0.85, subsurface: 0.3, grain: 0.3 },
    warmGlass: { color: '#ffcf87', surface: 'glass', roughness: 0.12, glow: 0.7, grain: 1 },
    lampGlow: { color: '#ffc36b', surface: 'plain', roughness: 0.4, glow: 4 },
    shibaCoat: { color: '#d58a45', color2: '#b9692c', surface: 'fur', roughness: 0.88, subsurface: 0.3, grain: 0.14 },
    creamCoat: { color: '#f7ead2', color2: '#ecd6b2', surface: 'fur', roughness: 0.9, subsurface: 0.35, grain: 0.14 },
    foxPlush: { color: '#d8733a', color2: '#c25f2b', surface: 'fur', roughness: 0.95, subsurface: 0.2, grain: 0.085, hair: 0.012, sleek: 0.25 },
    foxCream: { color: '#f6ecdc', color2: '#eadcc6', surface: 'fur', roughness: 0.95, subsurface: 0.3, grain: 0.085, hair: 0.012, sleek: 0.25 },
    foxVelour: { color: '#f6ecdc', color2: '#eee1cd', surface: 'fur', roughness: 0.95, subsurface: 0.3, grain: 0.06, hair: 0.004, sleek: 0.3 },
    foxShag: { color: '#d8733a', color2: '#b95a29', surface: 'fur', roughness: 0.95, subsurface: 0.25, grain: 0.13, hair: 0.028, sleek: 0.4 },
    foxCreamShag: { color: '#f6ecdc', color2: '#e6d7bf', surface: 'fur', roughness: 0.95, subsurface: 0.35, grain: 0.13, hair: 0.028, sleek: 0.4 },
    foxPaw: { color: '#54392f', color2: '#463028', surface: 'fur', roughness: 0.95, subsurface: 0.1, grain: 0.07, hair: 0.006, sleek: 0.3 },
    foxSeam: { color: '#b85a28', color2: '#a04a1f', surface: 'fur', roughness: 1, grain: 0.085, hair: 0.012, sleek: 0.1 },
    foxFelt: { color: '#f5e0cd', color2: '#ecd0ba', surface: 'fur', roughness: 1, subsurface: 0.4, grain: 0.06, hair: 0.004, sleek: 0.3 },
    noseThread: { color: '#33221d', color2: '#47312a', surface: 'fabric', roughness: 0.55, grain: 0.03 },
    creamThread: { color: '#e9d8c0', surface: 'fabric', roughness: 0.6, grain: 0.03 },
    labelCloth: { color: '#fbf8f1', color2: '#e8e2d6', surface: 'fabric', roughness: 0.8, grain: 0.04 },
    greyCoat: { color: '#8f949c', color2: '#747982', surface: 'fur', roughness: 0.86, subsurface: 0.25, grain: 0.12 },
    charcoalCoat: { color: '#3d3a3b', color2: '#524b48', surface: 'fur', roughness: 0.85, subsurface: 0.15, grain: 0.12 },
    whiteCoat: { color: '#f6f1e7', color2: '#e6dccb', surface: 'fur', roughness: 0.88, subsurface: 0.35, grain: 0.14 },
    blackCoat: { color: '#2b2726', color2: '#3f3936', surface: 'fur', roughness: 0.75, subsurface: 0.1, grain: 0.14 },
    wool: { color: '#f4ead7', color2: '#dccfb6', surface: 'fur', roughness: 1, subsurface: 0.4, grain: 0.22 },
    pigSkin: { color: '#efb0a4', color2: '#e29a90', surface: 'skin', roughness: 0.62, subsurface: 0.6, grain: 0.25 },
    pigPatch: { color: '#7d5b55', color2: '#96706a', surface: 'skin', roughness: 0.65, subsurface: 0.3, grain: 0.25 },
    pinkSkin: { color: '#eea9a0', color2: '#db8e88', surface: 'skin', roughness: 0.5, subsurface: 0.7, grain: 0.2 },
    earSkin: { color: '#f0a79a', surface: 'skin', roughness: 0.6, subsurface: 1, grain: 0.15 },
    darkSkin: { color: '#241d1c', surface: 'skin', roughness: 0.28, grain: 0.06 },
    hoof: { color: '#4a3d35', surface: 'stone', roughness: 0.6, grain: 0.2 },
    henFeather: { color: '#a8562c', color2: '#c67a3d', surface: 'feather', roughness: 0.8, subsurface: 0.3, grain: 0.13 },
    henWing: { color: '#8a4122', color2: '#b0622f', surface: 'feather', roughness: 0.75, subsurface: 0.25, grain: 0.13 },
    henTail: { color: '#3a2a2a', color2: '#4b4a3a', surface: 'feather', roughness: 0.6, subsurface: 0.2, grain: 0.13 },
    duckFeather: { color: '#f8f4ea', color2: '#ebe2cf', surface: 'feather', roughness: 0.8, subsurface: 0.4, grain: 0.13 },
    beak: { color: '#ea9a35', surface: 'skin', roughness: 0.45, subsurface: 0.4, grain: 0.1 },
    comb: { color: '#d2362f', surface: 'skin', roughness: 0.5, subsurface: 0.9, grain: 0.08 },
  },
  objects,
  characters: { shiba, cat, cow, sheep, fox, pig, hen, duck },
  placements: [
    ...RESTS.map((at) => ({ object: 'strawBed', at })),
    { object: 'barn', at: [-6, 0, -12] },
    { object: 'silo', at: [-12.9, 0, -12.6] },
    ...fence([-15, -8.8], [-15, 13.2], 11),
    ...fence([-1.1, -9], [14.9, -9], 8),
    ...fence([15, -9], [15, 13], 5),
    ...fence([-15, 13.4], [-1, 13.4], 6),

    // Hay in and around the barn.
    { object: 'hayBale', at: [-7.6, 0, -13.9] },
    { object: 'hayBale', at: [-6.4, 0, -13.9] },
    { object: 'hayBale', at: [-5.2, 0, -13.9] },
    { object: 'hayBale', at: [-7, 0.5, -13.9], turn: 2 },
    { object: 'hayBale', at: [-5.8, 0.5, -13.9], turn: -3 },
    { object: 'roundBale', at: [1.6, 0, -7.6], turn: 12 },
    { object: 'roundBale', at: [3.1, 0, -7.7], turn: -4 },
    { object: 'roundBale', at: [0.3, 0, -11.4], turn: 35 },
    { object: 'milkCan', at: [-4.05, 0, -7.95] },
    { object: 'milkCan', at: [-7.95, 0, -7.95], turn: 40 },

    // Orchard.
    { object: 'appleTree', at: [-11.6, 0, -3.4], turn: 20 },
    { object: 'appleTree', at: [-12.4, 0, 1.2], turn: 140, scale: 1.1 },
    { object: 'appleTree', at: [-11.2, 0, 5.4], turn: 260 },
    { object: 'appleTree', at: [-7.6, 0, 11.3], turn: 75, scale: 0.92 },
    { object: 'ladder', at: [-11.5, 0, 1.25], turn: 90 },
    { object: 'basket', at: [-11.2, 0, 2.3], turn: 30 },

    { object: 'well', at: [1.9, 0, 1.2], turn: 18 },
    { object: 'wagon', at: [7, 0, -6.6], turn: 78 },
    { object: 'coop', at: [11.6, 0, -6.4], turn: -8 },
    { object: 'oak', at: [13, 0, -0.4], turn: 130 },
    { object: 'lantern', at: [2, 0, 6.5], turn: 180 },
    { object: 'signpost', at: [-0.9, 0, 9.9], turn: 24 },

    // Vegetable garden.
    { object: 'bedCorn', at: [-6.4, 0, 9.5] },
    { object: 'bedCorn', at: [-3.9, 0, 9.5] },
    { object: 'bedPumpkin', at: [-6.4, 0, 8.1] },
    { object: 'bedCabbage', at: [-3.9, 0, 8.1] },
    { object: 'bedCabbage', at: [-6.4, 0, 6.9] },
    { object: 'bedPumpkin', at: [-3.9, 0, 6.9] },
    { object: 'scarecrow', at: [-2.1, 0, 8.9], turn: 25 },

    // Pond.
    { object: 'dock', at: [r3(POND.x - POND.width / 2 - 0.1), 0, 4.9] },
    onBank('lilies', 40, 1.12), onBank('lilies', -75, 1.15), onBank('lilies', 112, 1.2, 0.9),
    ...[-100, -88, -40, -28, 8, 20, 64, 128].map((angle, i) => onBank('reeds', angle, 1.09, 0.85 + (i % 3) * 0.14)),
    ...[-122, -108, -64, -52, -14, -4, 32, 50, 78, 94, 108, 140, 152].map((angle, i) => onBank('rock', angle, 1.08, 0.6 + (i % 4) * 0.2)),

    // Loose growth, in patches that stay clear of buildings.
    { object: 'daisies', scatter: { count: 46, area: [-9.5, 1, 9, 9], seed: 3, scale: [0.8, 1.3], keepOff: 0.7 } },
    { object: 'daisies', scatter: { count: 40, area: [4, 10.5, 18, 5], seed: 4, scale: [0.8, 1.3], keepOff: 0.7 } },
    { object: 'poppies', scatter: { count: 44, area: [8, 11, 13, 5], seed: 5, scale: [0.8, 1.3], keepOff: 0.7 } },
    { object: 'poppies', scatter: { count: 30, area: [-1.5, -3, 9, 4], seed: 6, scale: [0.7, 1.1], keepOff: 0.8 } },
    { object: 'lavender', scatter: { count: 12, area: [-13.4, 9.6, 2.6, 6.4], seed: 7, scale: [0.9, 1.4], keepOff: 0.9 } },
    { object: 'tuft', scatter: { count: 90, area: [-13.6, 2, 2.2, 21], seed: 8, scale: [0.6, 1.3], keepOff: 0.8 } },
    { object: 'tuft', scatter: { count: 90, area: [7, -10.6, 18, 2.4], seed: 9, scale: [0.7, 1.5], keepOff: 0.6 } },
    { object: 'tuft', scatter: { count: 70, area: [7, 3.5, 13, 9], seed: 10, scale: [0.5, 1], keepOff: 0.5 } },
    { object: 'bush', scatter: { count: 12, area: [9.2, -13, 17, 4.5], seed: 11, scale: [0.9, 1.7] } },
    { object: 'bush', scatter: { count: 14, area: [-18.5, 0, 4, 28], seed: 12, scale: [0.9, 1.7] } },
    { object: 'rock', scatter: { count: 16, area: [20, 0, 7, 30], seed: 13, scale: [0.7, 1.8] } },

    // Trees over the hills on every side.
    { object: 'farOak', scatter: { count: 44, area: [0, -40, 112, 32], seed: 21, scale: [1.3, 2.4] } },
    { object: 'farPoplar', scatter: { count: 26, area: [6, -33, 100, 24], seed: 22, scale: [1.3, 2.2] } },
    { object: 'farOak', scatter: { count: 22, area: [-42, 6, 32, 56], seed: 23, scale: [1.2, 2.2] } },
    { object: 'farOak', scatter: { count: 18, area: [44, 6, 30, 56], seed: 24, scale: [1.2, 2.2] } },
    { object: 'farPoplar', scatter: { count: 14, area: [0, 52, 100, 20], seed: 25, scale: [1.2, 2] } },
  ],
  stations: [
    { at: [-0.6, 0, -5.6], turn: 150, pose: 'graze', activity: '整理乾草', props: [{ object: 'hayPile', at: [0, 0, 1.45] }] },
    { at: [-5.1, 0, 4.9], turn: 0, pose: 'stand', activity: '巡視菜園' },
    { at: [2.7, 0, 3.3], turn: 78, pose: 'stand', activity: '看著浮標', props: [{ object: 'rodStand', at: [0.45, 0, 0.75] }] },
    { at: [11.2, 0, -3.7], turn: 175, pose: 'stand', activity: '清點雞蛋', props: [{ object: 'eggNest', at: [0.45, 0, 1.15] }] },
    { at: [-9.9, 0, 1.5], turn: -95, pose: 'stand', activity: '採收蘋果', props: [{ object: 'crate', at: [-1, 0, 0.7], turn: 15 }] },
    { at: [-0.2, 0, 0.9], turn: 85, pose: 'stand', activity: '檢查水井', props: [{ object: 'milkCan', at: [0.95, 0, 0.6] }] },
    { at: [4.4, 0, -5.9], turn: 190, pose: 'stand', activity: '修理圍籬', props: [{ object: 'toolbox', at: [0.75, 0, 0.9], turn: -20 }] },
    { at: [10.6, 0, -0.7], turn: 35, pose: 'sit', seat: 0, activity: '樹下讀書', props: [{ object: 'bookStump', at: [0, 0, 1.15] }] },
    { at: [7.6, 0, 9.6], turn: 195, pose: 'stand', activity: '畫池塘', props: [{ object: 'easel', at: [0.2, 0, 1.2], turn: 180 }] },
    { at: [-11.6, 0, 8.9], turn: -80, pose: 'stand', activity: '照顧蜂箱', props: [{ object: 'beehive', at: [-0.42, 0, 1.6], turn: 180 }, { object: 'beehive', at: [0.42, 0, 1.7], turn: 172 }] },
    { at: [7.3, 0, -4.1], turn: 175, pose: 'graze', activity: '裝載貨車' },
    { at: [0.3, 0, 8.9], turn: 30, pose: 'stand', activity: '迎接訪客' },
  ],
  roam: [
    [-5, 1, 6, 6.4],
    [2.4, -3.4, 7.6, 2.8],
    [1.8, 8.6, 5, 4],
  ],
  rests: RESTS.map((at, i) => ({ at: [at[0], 0.1, at[2]] as Vec3, turn: [30, -20, 80, 60, 100, 40, 70, -40][i] })),
  mirrors: [
    { shape: 'ellipse', at: [POND.x, -0.1, POND.z], size: [POND.width, POND.depth], color: '#4f7f7c', kind: 'water', blur: 0.05 },
  ],
  lamps: [
    { at: [-6, 2.9, -11.4], color: '#ffb45e', power: 12, range: 9 },
    { at: [1.62, 1.54, 6.5], color: '#ffb866', power: 5, range: 6 },
  ],
  particles: [
    { kind: 'pollen', color: '#ffe9b8', count: 700, size: 0.035, at: [0, 2.2, 1], area: [32, 4.4, 26], speed: 0.25 },
    { kind: 'leaves', color: '#c9a441', count: 50, size: 0.11, at: [-8, 2.6, 2], area: [16, 5, 18], speed: 0.35 },
    { kind: 'steam', color: '#f4e6d2', count: 16, size: 1, at: [7.5, 0.35, 4.5], area: [7, 0.5, 4.8], speed: 0.12 },
  ],
  style: {
    grade: { exposure: 1.05, temperature: 0.08, contrast: 1.08, saturation: 1.08, shadows: '#3d5a78', highlights: '#ffe3b5', vignette: 0.28 },
    air: { color: '#ffdfb0', density: 0.15 },
  },
  look: {
    noise: 0.7, normal: 0.85, roughness: 0.8, ao: 0.65, sky: 0.85, shadow: 0.35,
    reflection: 0.85, subsurface: 0.7, volumetric: 0.35, motionBlur: 0.2, grade: 0.75, particles: 0.65,
  },
}
