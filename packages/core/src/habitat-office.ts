/*
 * The office: the habitat's second built-in theme (docs/features/agent-habitat).
 * Data only, like habitat-farm.ts: the helpers here repeat shapes, and what comes
 * out is plain values an agent can read as theme.json.
 *
 * A loft with no roof and two open sides, so the camera sees in; its tall windows
 * stand at +x, where the morning sun is.
 */
import {
  ball, box, curtain, cushion, drape, leaves, pair, part, petal, pill, r3, ring, rod, say, times, tip, turned, wire, type Extra,
} from './habitat-build'
import type { HabitatTheme, ThemeCharacter, ThemePart, ThemePlacement, ThemeStation, Vec2, Vec3 } from './habitat-theme'

// ---- People: feet at the origin, facing +z, their left at +x ----

interface Outfit {
  label: string
  /** Overall height and body width, 1 = 1.72 metres and slim. */
  tall?: number
  wide?: number
  belly?: number
  skin: string
  top: string
  /** What the upper arms and the forearms wear, when not the top. */
  sleeves?: string
  cuffs?: string
  bottom: string
  shoes: string
  speed?: number
  /** Hair, glasses and clothes, at the size of a person with tall = 1. */
  extras: ThemePart[]
}

function person({ label, tall = 1, wide = 1, belly = 0, skin, top, sleeves = top, cuffs = sleeves, bottom, shoes, speed = 1.1, extras }: Outfit): ThemeCharacter {
  const shoulder = 0.178 * wide
  const hip = 0.085 * wide
  const parts: ThemePart[] = [
    // Trunk: the shirt is one smooth surface, trousers another.
    ball([0.35 * wide, 0.42, 0.23 + belly * 0.3], [0, 1.19, 0], top, { blend: 0.07 }),
    ball([0.31 * wide, 0.38, 0.22 + belly], [0, 1.0, belly * 0.25], top, { blend: 0.07 }),
    pill([0.12, 0.34 * wide, 0.13], [0, 1.315, -0.005], top, { turn: [0, 0, 90], blend: 0.08 }),
    ball([0.23 * wide, 0.13, 0.15], [0, 1.37, -0.012], top, { blend: 0.08 }),
    rod([0.095, 0.16, 0.1], [0, 1.43, 0], skin),
    ...pair(pill([0.1, 0.33, 0.105], [shoulder + 0.02, 1.215, 0], sleeves, { joint: 'armL', blend: 0.05 })),
    ...pair(pill([0.084, 0.29, 0.09], [shoulder + 0.02, 0.97, 0], cuffs, { joint: 'foreL', blend: 0.012 })),
    ...pair(ball([0.05, 0.11, 0.085], [shoulder + 0.02, 0.8, 0.005], skin, { joint: 'foreL', blend: 0.012 })),
    ...pair(pill([0.03, 0.07, 0.03], [shoulder - 0.012, 0.81, 0.035], skin, { joint: 'foreL', turn: [-14, 0, -18], blend: 0.012 })),
    ball([0.31 * wide, 0.24, 0.225 + belly * 0.6], [0, 0.87, 0], bottom, { joint: 'hips', blend: 0.06 }),
    ...pair(pill([0.158, 0.52, 0.17], [hip, 0.655, 0], bottom, { joint: 'legL', blend: 0.06 })),
    ...pair(pill([0.126, 0.46, 0.138], [hip, 0.28, 0], bottom, { joint: 'shinL', blend: 0.06 })),
    ...pair(rod([0.135, 0.12, 0.15], [hip, 0.13, 0], bottom, { joint: 'shinL', blend: 0.04 })),
    ...pair(ball([0.108, 0.11, 0.27], [hip, 0.055, 0.045], shoes, { joint: 'shinL' })),
    ...pair(ball([0.112, 0.044, 0.276], [hip, 0.022, 0.045], 'sole', { joint: 'shinL' })),
    // Head.
    ball([0.255, 0.285, 0.265], [0, 1.605, 0.005], skin, { joint: 'head', blend: 0.03 }),
    ball([0.19, 0.16, 0.19], [0, 1.535, 0.03], skin, { joint: 'head', blend: 0.03 }),
    ball([0.034, 0.045, 0.04], [0, 1.583, 0.139], skin, { joint: 'head', blend: 0.015 }),
    ...pair(ball([0.028, 0.07, 0.048], [0.128, 1.595, 0], skin, { joint: 'head', blend: 0.012 })),
    ball([0.062, 0.013, 0.018], [0, 1.529, 0.121], 'lips', { joint: 'head' }),
    ...extras,
  ]
  const scaled = (v: Vec3): Vec3 => v.map((n) => r3(n * tall)) as Vec3
  const joints: ThemeCharacter['joints'] = {
    // Surfaces melt into those of the parent joint. `neck`, `crown` and `waist` hold no
    // parts, which keeps the collar, the hairline and the belt crisp.
    waist: { pivot: [0, 0.87, 0] },
    hips: { pivot: [0, 0.87, 0], parent: 'waist' },
    neck: { pivot: [0, 1.42, 0] },
    head: { pivot: [0, 1.47, 0], parent: 'neck' },
    crown: { pivot: [0, 1.6, 0], parent: 'head' },
    hair: { pivot: [0, 1.6, 0], parent: 'crown' },
  }
  for (const [side, x] of [['L', 1], ['R', -1]] as const) {
    joints[`arm${side}`] = { pivot: [x * shoulder, 1.325, 0] }
    joints[`fore${side}`] = { pivot: [x * (shoulder + 0.02), 1.08, 0], parent: `arm${side}` }
    joints[`leg${side}`] = { pivot: [x * hip, 0.86, 0], parent: 'hips' }
    joints[`shin${side}`] = { pivot: [x * hip, 0.45, 0], parent: `leg${side}` }
  }
  return {
    label, gait: 'biped', height: r3(1.78 * tall), speed,
    parts: parts.map((p) => ({ ...p, size: scaled(p.size), at: scaled(p.at ?? [0, 0, 0]), ...(p.blend ? { blend: r3(p.blend * tall) } : {}) })),
    joints: Object.fromEntries(Object.entries(joints).map(([name, joint]) => [name, { ...joint, pivot: scaled(joint.pivot) }])),
    eyes: [0.05, -0.05].map((x) => ({ at: scaled([x, 1.612, 0.124]), size: r3(0.039 * tall), joint: 'head' })),
  }
}

const hair = (size: Vec3, at: Vec3, material: string, extra: Extra = {}) => ball(size, at, material, { joint: 'hair', blend: 0.018, ...extra })
const brows = (material: string) => pair(box([0.05, 0.011, 0.014], [0.05, 1.65, 0.127], material, { joint: 'head', round: 1, turn: [0, 14, -5] }))
const glasses = (across: number, material: string) => [
  ...pair(ring(across, 0.009, [0.052, 1.61, 0.15], material, { joint: 'head', turn: [90, 0, 0] })),
  box([0.03, 0.008, 0.008], [0, 1.617, 0.152], material, { joint: 'head' }),
  ...pair(box([0.007, 0.009, 0.155], [0.114, 1.617, 0.075], material, { joint: 'head', turn: [0, -13, 0] })),
]
/** The wedge of shirt an open jacket shows: a flat cone standing on its point. */
const shirtFront = (material: string, long = 0.36) =>
  part('cone', [0.12 + long * 0.14, long, 0.05], [0, 1.395 - long / 2, 0.117], material, { turn: [170, 0, 0] })

const characters: HabitatTheme['characters'] = {
  engineer: person({
    label: '工程師', skin: 'skinLight', top: 'accent', bottom: 'denim', shoes: 'whiteLeather',
    extras: [
      ...brows('blackHair'),
      hair([0.29, 0.28, 0.29], [0, 1.7, -0.025], 'blackHair'),
      hair([0.27, 0.24, 0.16], [0, 1.625, -0.075], 'blackHair'),
      ...([[0.07, 1.785, 0.05], [-0.06, 1.79, 0.03], [0.01, 1.795, -0.05], [0.1, 1.76, -0.04], [-0.1, 1.755, -0.03]] as Vec3[])
        .map((at) => hair([0.12, 0.11, 0.13], at, 'blackHair', { blend: 0.012 })),
      hair([0.13, 0.07, 0.07], [0.045, 1.725, 0.105], 'blackHair', { turn: [0, 0, -14] }),
      hair([0.11, 0.065, 0.07], [-0.06, 1.722, 0.1], 'blackHair', { turn: [0, 0, 16] }),
      // Hood lying on the back, pocket, and headphones round the neck.
      ball([0.27, 0.16, 0.14], [0, 1.375, -0.105], 'accent', { blend: 0.05 }),
      ring(0.21, 0.055, [0, 1.41, 0.005], 'accent', { turn: [12, 0, 0] }),
      box([0.23, 0.13, 0.05], [0, 1.0, 0.1], 'accent', { round: 0.6 }),
      ring(0.245, 0.024, [0, 1.435, 0.012], 'blackPlastic', { turn: [18, 0, 0] }),
      ...pair(rod([0.075, 0.035, 0.075], [0.1, 1.405, 0.085], 'blackPlastic', { turn: [70, 0, -30] })),
    ],
  }),
  designer: person({
    label: '設計師', tall: 0.97, wide: 0.92, skin: 'skinFair', top: 'charcoalKnit', bottom: 'creamTrousers', shoes: 'blackPlastic',
    extras: [
      ...brows('redHair'),
      hair([0.3, 0.24, 0.3], [0, 1.69, -0.02], 'redHair'),
      hair([0.31, 0.34, 0.2], [0, 1.6, -0.065], 'redHair'),
      ...pair(hair([0.075, 0.27, 0.17], [0.128, 1.585, 0.015], 'redHair', { turn: [0, 0, 5] })),
      hair([0.25, 0.075, 0.075], [0, 1.705, 0.102], 'redHair'),
      ...glasses(0.084, 'blackPlastic'),
      // Scarf.
      ring(0.24, 0.085, [0, 1.405, 0.01], 'accent', { turn: [10, 0, 0] }),
      box([0.085, 0.32, 0.035], [0.055, 1.24, 0.135], 'accent', { turn: [-4, 0, 6], round: 0.7 }),
      // Wide trouser legs.
      ...pair(rod([0.185, 0.36, 0.195], [0.078, 0.27, 0], 'creamTrousers', { joint: 'shinL', taper: 0.85, blend: 0.05 })),
    ],
  }),
  manager: person({
    label: '專案經理', tall: 1.04, wide: 1.08, skin: 'skinTan', top: 'navyWool', bottom: 'greyWool', shoes: 'brownLeather',
    extras: [
      ...brows('greyHair'),
      hair([0.285, 0.2, 0.29], [0, 1.7, -0.02], 'greyHair'),
      hair([0.275, 0.25, 0.17], [0, 1.625, -0.065], 'greyHair'),
      hair([0.17, 0.085, 0.13], [0.045, 1.75, 0.075], 'greyHair', { turn: [0, 0, -16] }),
      // Short beard, on the hair's own surface.
      hair([0.2, 0.12, 0.17], [0, 1.496, 0.046], 'greyHair', { blend: 0.02 }),
      ...pair(hair([0.024, 0.12, 0.045], [0.117, 1.55, 0.045], 'greyHair', { blend: 0.02 })),
      ball([0.07, 0.018, 0.03], [0, 1.531, 0.128], 'lips', { joint: 'head' }),
      shirtFront('whiteCotton'),
      ...pair(box([0.075, 0.03, 0.05], [0.04, 1.385, 0.055], 'whiteCotton', { turn: [30, 24, -28], round: 0.4 })),
      box([0.045, 0.3, 0.02], [0, 1.215, 0.148], 'accent', { round: 0.4, turn: [-7, 0, 0] }),
      box([0.05, 0.045, 0.03], [0, 1.365, 0.112], 'accent', { round: 0.6 }),
    ],
  }),
  analyst: person({
    label: '分析師', tall: 0.95, wide: 0.93, skin: 'skinBrown', top: 'accent', bottom: 'charcoalKnit', shoes: 'brownLeather',
    extras: [
      ...brows('blackHair'),
      hair([0.285, 0.23, 0.29], [0, 1.69, -0.02], 'blackHair'),
      hair([0.27, 0.25, 0.17], [0, 1.62, -0.065], 'blackHair'),
      hair([0.15, 0.14, 0.15], [0, 1.845, -0.045], 'blackHair', { blend: 0.02 }),
      ring(0.1, 0.03, [0, 1.79, -0.04], 'brass', { joint: 'hair' }),
      ...pair(ball([0.018, 0.03, 0.018], [0.132, 1.545, 0.006], 'brass', { joint: 'head' })),
      shirtFront('whiteCotton'),
      ...[1.13, 1.05, 0.97].map((y) => ball([0.018, 0.018, 0.012], [0.078, y, 0.112], 'brass')),
    ],
  }),
  senior: person({
    label: '資深顧問', tall: 0.98, wide: 1.06, belly: 0.09, skin: 'skinFair', top: 'accent', sleeves: 'whiteCotton', bottom: 'brownTrousers', shoes: 'brownLeather', speed: 0.85,
    extras: [
      ...brows('whiteHair'),
      hair([0.285, 0.12, 0.19], [0, 1.61, -0.06], 'whiteHair'),
      ...pair(hair([0.055, 0.12, 0.13], [0.12, 1.625, -0.02], 'whiteHair')),
      ...pair(hair([0.07, 0.032, 0.035], [0.028, 1.553, 0.135], 'whiteHair', { turn: [0, 0, -14], blend: 0.012 })),
      ...glasses(0.074, 'brass'),
      ...pair(box([0.08, 0.032, 0.055], [0.042, 1.39, 0.055], 'whiteCotton', { turn: [30, 24, -28], round: 0.4 })),
      ...pair(box([0.05, 0.035, 0.03], [0.028, 1.363, 0.108], 'charcoalKnit', { turn: [0, 0, 18], round: 0.5 })),
    ],
  }),
  ops: person({
    label: '維運', tall: 1.02, wide: 1.2, belly: 0.05, skin: 'skinLight', top: 'plaidFlannel', bottom: 'denim', shoes: 'brownLeather',
    extras: [
      ...brows('brownHair'),
      hair([0.27, 0.17, 0.2], [0, 1.58, -0.05], 'brownHair'),
      hair([0.23, 0.18, 0.19], [0, 1.49, 0.05], 'brownHair', { blend: 0.03 }),
      ...pair(hair([0.04, 0.14, 0.09], [0.118, 1.55, 0.025], 'brownHair')),
      ball([0.075, 0.02, 0.03], [0, 1.531, 0.138], 'lips', { joint: 'head' }),
      // Beanie on a joint of its own, clear of the beard.
      ball([0.3, 0.25, 0.305], [0, 1.72, -0.012], 'accent', { joint: 'hat', blend: 0.03 }),
      part('torus', [0.31, 0.07, 0.315], [0, 1.685, -0.008], 'accent', { joint: 'hat', tube: 0.26, turn: [-5, 0, 0], blend: 0.015 }),
    ],
  }),
  intern: person({
    label: '實習生', tall: 1.05, wide: 0.92, skin: 'skinDeep', top: 'accent', bottom: 'denim', shoes: 'redCanvas', speed: 1.3,
    extras: [
      ...brows('blackHair'),
      hair([0.36, 0.32, 0.36], [0, 1.735, -0.03], 'curlyHair', { blend: 0.025 }),
      ...pair(hair([0.17, 0.2, 0.22], [0.115, 1.665, -0.05], 'curlyHair', { blend: 0.025 })),
      ...([[0.1, 1.85, 0.02], [-0.1, 1.85, 0.03], [0, 1.875, -0.07], [0.06, 1.77, 0.11], [-0.06, 1.775, 0.11]] as Vec3[])
        .map((at) => hair([0.13, 0.12, 0.13], at, 'curlyHair')),
      // An open jacket over a white tee, and a lanyard.
      shirtFront('whiteCotton', 0.44),
      ring(0.17, 0.05, [0, 1.385, 0], 'accent', { turn: [10, 0, 0] }),
      box([0.062, 0.085, 0.008], [0, 1.09, 0.158], 'paper', { round: 0.2 }),
      ...pair(rod([0.008, 0.22, 0.008], [0.024, 1.235, 0.148], 'blackPlastic', { turn: [-8, 0, -12] })),
    ],
  }),
  support: person({
    label: '客服', tall: 0.96, wide: 0.95, skin: 'skinTan', top: 'accent', cuffs: 'skinTan', bottom: 'greyWool', shoes: 'whiteLeather',
    extras: [
      ...brows('blondeHair'),
      hair([0.285, 0.23, 0.29], [0, 1.69, -0.02], 'blondeHair'),
      hair([0.265, 0.22, 0.16], [0, 1.63, -0.065], 'blondeHair'),
      hair([0.2, 0.06, 0.05], [0.015, 1.712, 0.1], 'blondeHair', { turn: [0, 0, -8] }),
      hair([0.09, 0.09, 0.09], [0, 1.7, -0.17], 'blondeHair', { blend: 0.02 }),
      hair([0.11, 0.34, 0.1], [0, 1.545, -0.215], 'blondeHair', { turn: [10, 0, 0], blend: 0.04 }),
      // Headset with a microphone.
      ...pair(rod([0.075, 0.03, 0.075], [0.145, 1.6, 0], 'blackPlastic', { joint: 'head', turn: [0, 0, 90] })),
      pill([0.013, 0.155, 0.013], [0.112, 1.56, 0.078], 'blackPlastic', { joint: 'head', turn: [117.6, 0, 33.2] }),
      ball([0.024, 0.024, 0.024], [0.068, 1.531, 0.138], 'blackPlastic', { joint: 'head' }),
      ...pair(box([0.075, 0.03, 0.05], [0.04, 1.385, 0.055], 'whiteCotton', { turn: [30, 24, -28], round: 0.4 })),
    ],
  }),
}
characters.ops.joints.hat = { ...characters.ops.joints.hair }

// ---- Things ----

const books = (from: number, to: number, y: number, seed: number): ThemePart[] => {
  const colours = ['redCanvas', 'navyWool', 'mustard', 'paper', 'sage', 'greyWool']
  const out: ThemePart[] = []
  for (let x = from, i = seed; ; i++) {
    const width = 0.035 + ((i * 7) % 5) * 0.009
    if (x + width > to) break
    const height = 0.2 + ((i * 5) % 7) * 0.013
    out.push(box([width - 0.003, height, 0.17], [x + width / 2, y + height / 2, 0.02], colours[(i * 3 + (i >> 2)) % colours.length], { round: 0.15 }))
    x += width
  }
  return out
}

const potPlant = (foliage: ThemePart[]): ThemePart[] => [
  part('lathe', [0.42, 0.4, 0.42], [0, 0.2, 0], 'ceramic', { profile: [[0, 0], [0.72, 0], [0.9, 0.25], [1, 0.9], [1, 1], [0.9, 1], [0.88, 0.86], [0, 0.86]] }),
  rod([0.36, 0.02, 0.36], [0, 0.345, 0], 'pottingSoil'),
  ...foliage,
]

/** Castors under a five-pointed foot. */
const chairFoot = [0, 72, 144, 216, 288].flatMap((angle) => {
  const [x, z] = [Math.sin((angle * Math.PI) / 180), Math.cos((angle * Math.PI) / 180)]
  return [
    box([0.045, 0.035, 0.27], [x * 0.145, 0.085, z * 0.145], 'steel', { turn: [0, angle, 0], round: 0.4 }),
    ball([0.05, 0.06, 0.06], [x * 0.27, 0.03, z * 0.27], 'blackPlastic'),
  ]
})

const objects: HabitatTheme['objects'] = {
  // The ground is the oak floor; paving and lawn lie on it outside the walls.
  outside: {
    parts: [
      box([36, 0.3, 90], [27.2, -0.12, 0], 'lawn'),
      box([54.2, 0.3, 38.2], [-17.9, -0.12, -25.9], 'lawn'),
      box([35.8, 0.3, 51.8], [-27.1, -0.12, 19.1], 'paving'),
      box([18.4, 0.3, 38.3], [0, -0.12, 25.85], 'paving'),
      // Steel edge where the floor ends on the open sides.
      box([0.1, 0.09, 13.4], [-9.15, 0.005, 0], 'blackSteel'),
      box([18.4, 0.09, 0.1], [0, 0.005, 6.65], 'blackSteel'),
    ],
  },
  brickWall: { parts: [box([3, 4.2, 0.24], [0, 2.1, 0], 'brick')] },
  plasterWall: { parts: [box([3.2, 4.2, 0.24], [0, 2.1, 0], 'plaster')] },
  skirting: { parts: [box([18, 0.12, 0.03], [0, 0.06, 0], 'blackSteel')] },
  // One bay of the window wall, 2.6 wide, its inside towards +z.
  windowBay: {
    parts: [
      box([2.6, 0.45, 0.24], [0, 0.225, 0], 'plaster'),
      box([2.6, 0.05, 0.4], [0, 0.475, 0.08], 'oak', { round: 0.2 }),
      box([2.6, 0.45, 0.24], [0, 3.975, 0], 'plaster'),
      box([0.24, 3.3, 0.24], [-1.18, 2.1, 0], 'plaster'),
      box([0.24, 3.3, 0.24], [1.18, 2.1, 0], 'plaster'),
      ...pair(box([0.06, 3.26, 0.08], [1.03, 2.12, 0], 'blackSteel')),
      box([2.1, 0.06, 0.08], [0, 0.53, 0], 'blackSteel'),
      box([2.1, 0.06, 0.08], [0, 3.72, 0], 'blackSteel'),
      box([2, 0.045, 0.06], [0, 2.75, 0], 'blackSteel'),
      ...[-0.34, 0.34].map((x) => box([0.045, 3.2, 0.06], [x, 2.12, 0], 'blackSteel')),
    ],
  },
  curtain: {
    parts: [
      curtain([0.62, 3.35, 0.13], [0, 2.02, 0.03], 'sheer', { folds: 5 }),
      rod([0.03, 0.8, 0.03], [0, 3.72, 0.03], 'brass', { turn: [0, 0, 90] }), ...pair(ball([0.06, 0.06, 0.06], [0.4, 3.72, 0.03], 'brass')),
    ],
    sway: 0.04,
  },
  // Bulbs on a slack line from beam to beam.
  stringLights: {
    parts: [
      wire([[-0.05, 3.96, -2.87], [0, 3.62, -1.5], [0, 3.5, 0], [0, 3.62, 1.5], [0.05, 3.96, 2.87]], 0.016, 'blackPlastic'),
      ...[-2.4, -1.8, -1.2, -0.6, 0, 0.6, 1.2, 1.8, 2.4].flatMap((z) => {
        const y = r3(3.5 + 0.055 * z * z)
        return [rod([0.035, 0.07, 0.035], [0, y - 0.05, z], 'blackPlastic'), ball([0.085, 0.1, 0.085], [0, y - 0.12, z], 'bulb')]
      }),
    ],
  },
  // Reaches in from the window wall, held by a brace, so nothing crosses the open sides.
  beam: {
    parts: [
      box([6.6, 0.2, 0.13], [-3.3, 4.02, 0], 'darkOak', { round: 0.1 }),
      box([0.1, 1.25, 0.1], [-0.46, 3.55, 0], 'darkOak', { turn: [0, 0, 45] }),
    ],
  },
  planter: {
    parts: [
      box([1.9, 0.46, 0.42], [0, 0.23, 0], 'darkOak', { round: 0.06 }),
      box([1.8, 0.02, 0.34], [0, 0.46, 0], 'pottingSoil'),
      leaves([0.7, 0.6, 0.5], [-0.58, 0.68, 0], 'plantLeaf'),
      leaves([0.75, 0.5, 0.5], [0.05, 0.62, 0.02], 'gardenLeaf'),
      leaves([0.65, 0.66, 0.5], [0.62, 0.7, 0], 'plantLeaf'),
    ],
    solid: 0.8,
  },
  pendant: {
    parts: [
      wire([[0, 4, 0], [0.012, 3.4, 0.006], [0, 2.6, 0]], 0.014, 'blackPlastic'),
      turned([[0.3, 0], [0.285, 0.05], [0.2, 0.15], [0.07, 0.21], [0.035, 0.26], [0, 0.26]], [0, 2.32, 0], 'enamel'), ring(0.6, 0.016, [0, 2.325, 0], 'brass'),
      ball([0.14, 0.14, 0.14], [0, 2.37, 0], 'bulb'),
    ],
  },
  door: {
    parts: [
      box([1.24, 2.3, 0.08], [0, 1.15, 0.02], 'blackSteel'),
      box([1.06, 2.18, 0.08], [0, 1.1, 0.04], 'oak', { round: 0.06 }),
      box([0.34, 1.1, 0.03], [0.18, 1.45, 0.075], 'frosted'),
      pill([0.03, 0.4, 0.03], [-0.42, 1.1, 0.12], 'brass'),
      ...[0.95, 1.25].map((y) => rod([0.02, 0.05, 0.02], [-0.42, y, 0.1], 'brass', { turn: [90, 0, 0] })),
    ],
  },

  desk: {
    parts: [
      box([1.5, 0.04, 0.75], [0, 0.7, 0], 'oak', { round: 0.25 }),
      ...pair(box([0.05, 0.68, 0.05], [0.69, 0.34, 0.31], 'enamel')),
      ...pair(box([0.05, 0.68, 0.05], [0.69, 0.34, -0.31], 'enamel')),
      ...pair(box([0.05, 0.05, 0.6], [0.69, 0.655, 0], 'enamel')),
      box([1.33, 0.05, 0.05], [0, 0.655, 0.31], 'enamel'),
      // Drawers on the sitter's left.
      box([0.36, 0.5, 0.5], [0.47, 0.3, 0.06], 'enamel', { round: 0.08 }),
      ...[0.15, 0.31, 0.47].map((y) => box([0.33, 0.145, 0.02], [0.47, y, -0.195], 'enamel', { round: 0.15 })),
      ...[0.2, 0.36, 0.52].map((y) => box([0.12, 0.012, 0.02], [0.47, y, -0.212], 'steel')),
    ],
    solid: 0.75,
  },
  standingDesk: {
    parts: [
      box([1.6, 0.045, 0.75], [0, 1.04, 0], 'darkOak', { round: 0.25 }),
      ...pair(box([0.09, 1, 0.07], [0.6, 0.52, 0], 'blackSteel')),
      ...pair(box([0.09, 0.04, 0.66], [0.6, 0.02, 0], 'blackSteel', { round: 0.3 })),
      box([1.15, 0.07, 0.05], [0, 0.96, 0], 'blackSteel'),
    ],
    solid: 0.75,
  },
  divider: { parts: [box([3.05, 0.42, 0.04], [0, 0.89, 0], 'feltGreen', { round: 0.3 })] },
  officeChair: {
    parts: [
      ...chairFoot,
      rod([0.05, 0.3, 0.05], [0, 0.24, 0], 'steel'),
      cushion([0.49, 0.12, 0.48], [0, 0.395, 0], 'chairFabric', { round: 0.55 }),
      box([0.44, 0.56, 0.06], [0, 0.79, -0.245], 'chairFabric', { round: 0.8, turn: [-7, 0, 0] }),
      box([0.05, 0.3, 0.03], [0, 0.5, -0.255], 'steel', { turn: [-4, 0, 0] }),
      box([0.05, 0.03, 0.2], [0, 0.365, -0.17], 'steel'),
      ...pair(box([0.05, 0.03, 0.26], [0.27, 0.63, -0.04], 'blackPlastic', { round: 0.7 })),
      ...pair(box([0.03, 0.24, 0.04], [0.27, 0.51, -0.06], 'blackPlastic')),
      ...pair(box([0.07, 0.03, 0.04], [0.245, 0.395, -0.06], 'blackPlastic')),
    ],
  },
  woodChair: {
    parts: [
      box([0.44, 0.045, 0.43], [0, 0.415, 0], 'oak', { round: 0.7 }),
      ...pair(rod([0.035, 0.41, 0.035], [0.17, 0.2, 0.16], 'oak', { turn: [-5, 0, 5] })),
      ...pair(rod([0.035, 0.41, 0.035], [0.17, 0.2, -0.16], 'oak', { turn: [5, 0, 5] })),
      ...pair(rod([0.03, 0.42, 0.03], [0.18, 0.62, -0.21], 'oak', { turn: [-8, 0, 0] })),
      box([0.43, 0.15, 0.03], [0, 0.775, -0.235], 'oak', { round: 0.7, turn: [-8, 0, 0] }),
    ],
  },
  // Screens look towards -z, at whoever faces +z in front of them.
  monitor: {
    parts: [
      box([0.24, 0.015, 0.18], [0, 0.008, 0.03], 'steel', { round: 0.4 }),
      box([0.05, 0.22, 0.02], [0, 0.12, 0.05], 'steel', { turn: [-6, 0, 0] }),
      box([0.62, 0.37, 0.025], [0, 0.3, 0.02], 'blackPlastic', { round: 0.3 }),
      box([0.595, 0.34, 0.006], [0, 0.302, 0.005], 'screenCode'),
    ],
  },
  wideMonitor: {
    parts: [
      box([0.3, 0.015, 0.2], [0, 0.008, 0.03], 'steel', { round: 0.4 }),
      box([0.05, 0.24, 0.02], [0, 0.13, 0.05], 'steel', { turn: [-6, 0, 0] }),
      box([0.94, 0.41, 0.025], [0, 0.33, 0.02], 'blackPlastic', { round: 0.3 }),
      box([0.915, 0.38, 0.006], [0, 0.332, 0.005], 'screenDesign'),
    ],
  },
  keyboard: {
    parts: [
      box([0.38, 0.018, 0.13], [0, 0.009, 0], 'whitePlastic', { round: 0.4 }),
      box([0.023, 0.01, 0.023], [-0.168, 0.021, -0.04], 'enamel', { round: 0.4, repeat: [times(13, [0.028, 0, 0]), times(3, [0, 0, 0.028])] }),
      box([0.16, 0.01, 0.022], [0, 0.021, 0.046], 'mustard', { round: 0.4 }), ...pair(box([0.05, 0.01, 0.022], [0.14, 0.021, 0.046], 'enamel', { round: 0.4 })),
      ball([0.062, 0.034, 0.1], [-0.28, 0.012, 0.005], 'whitePlastic'),
    ],
  },
  laptop: {
    parts: [
      box([0.33, 0.016, 0.23], [0, 0.008, 0], 'aluminium', { round: 0.4 }),
      box([0.29, 0.004, 0.1], [0, 0.017, 0.035], 'blackPlastic', { round: 0.3 }),
      box([0.33, 0.215, 0.01], [0, 0.118, 0.145], 'aluminium', { round: 0.4, turn: [16, 0, 0] }),
      box([0.305, 0.19, 0.004], [0, 0.119, 0.138], 'screenCode', { turn: [16, 0, 0] }),
    ],
  },
  mug: {
    parts: [
      part('lathe', [0.085, 0.095, 0.085], [0, 0.048, 0], 'mustard', { profile: [[0, 0], [0.9, 0], [1, 0.1], [1, 1], [0.88, 1], [0.86, 0.75], [0, 0.75]] }),
      ring(0.06, 0.012, [0.05, 0.05, 0], 'mustard', { turn: [90, 0, 0] }),
      rod([0.072, 0.004, 0.072], [0, 0.074, 0], 'blackPlastic'),
    ],
  },
  deskLamp: {
    parts: [
      rod([0.17, 0.02, 0.17], [0, 0.01, 0], 'brass'),
      rod([0.015, 0.36, 0.015], [0, 0.19, 0.03], 'brass', { turn: [10, 0, 0] }),
      rod([0.015, 0.24, 0.015], [0, 0.41, -0.035], 'brass', { turn: [-55, 0, 0] }),
      part('lathe', [0.17, 0.12, 0.17], [0, 0.44, -0.14], 'feltGreen', { profile: [[1, 0], [0.92, 0.4], [0.5, 0.9], [0, 1]] }),
      ball([0.06, 0.06, 0.06], [0, 0.415, -0.14], 'bulb'),
    ],
  },
  bookStack: {
    parts: [
      box([0.22, 0.035, 0.16], [0, 0.018, 0], 'navyWool', { round: 0.15 }),
      box([0.2, 0.03, 0.15], [0.01, 0.05, 0], 'mustard', { round: 0.15, turn: [0, 14, 0] }),
      box([0.18, 0.025, 0.13], [-0.005, 0.078, 0.005], 'paper', { round: 0.15, turn: [0, -9, 0] }),
    ],
  },
  papers: {
    parts: [
      box([0.21, 0.006, 0.29], [0, 0.003, 0], 'paper', { turn: [0, 8, 0] }),
      box([0.21, 0.004, 0.29], [0.02, 0.008, 0.01], 'paper', { turn: [0, -6, 0] }),
      pill([0.009, 0.14, 0.009], [0.05, 0.015, 0.02], 'redCanvas', { turn: [90, 0, 0] }),
    ],
  },
  succulent: {
    parts: [
      part('lathe', [0.1, 0.09, 0.1], [0, 0.045, 0], 'ceramic', { profile: [[0, 0], [0.75, 0], [1, 1], [0.86, 1], [0.8, 0.8], [0, 0.8]] }),
      ...Array.from({ length: 11 }, (_, i) => petal([0.04, 0.075, 0.02], [r3(Math.sin(i * 2.4) * 0.022), 0.105 + (i > 6 ? 0.012 : 0), r3(Math.cos(i * 2.4) * 0.022)], 'plantLeaf', { turn: tip(r3((i * 137.5) % 360), i > 6 ? 18 : 56), round: 0.5 })),
    ],
  },
  tablet: {
    parts: [
      box([0.42, 0.018, 0.29], [0, 0.04, 0], 'blackPlastic', { round: 0.4, turn: [-10, 0, 0] }),
      box([0.36, 0.004, 0.23], [0, 0.051, 0], 'screenDesign', { turn: [-10, 0, 0] }),
      box([0.4, 0.05, 0.03], [0, 0.026, 0.12], 'steel'),
    ],
  },

  bookcase: {
    parts: [
      ...pair(box([0.04, 2.4, 0.34], [0.58, 1.2, 0], 'darkOak')),
      ...[0.05, 0.5, 0.95, 1.4, 1.85, 2.38].map((y) => box([1.14, 0.04, 0.34], [0, y, 0], 'darkOak')),
      box([1.14, 2.36, 0.02], [0, 1.2, -0.16], 'darkOak'),
      ...books(-0.54, 0.2, 0.07, 1), ...books(-0.2, 0.54, 0.52, 6), ...books(-0.54, 0.05, 0.97, 11), ...books(-0.54, 0.3, 1.42, 17),
      box([0.24, 0.2, 0.22], [0.4, 0.17, 0.02], 'oak', { round: 0.3 }),
      part('lathe', [0.17, 0.26, 0.17], [-0.38, 0.65, 0.02], 'ceramic', { profile: [[0, 0], [0.6, 0], [1, 0.35], [0.8, 0.7], [0.36, 0.85], [0.45, 1], [0, 1]] }),
      box([0.24, 0.2, 0.02], [0.36, 1.07, 0], 'brass', { turn: [-8, 0, 0] }),
      box([0.2, 0.16, 0.02], [0.36, 1.07, 0.006], 'paper', { turn: [-8, 0, 0] }),
      rod([0.14, 0.12, 0.14], [0.44, 1.48, 0.02], 'ceramic'),
      leaves([0.3, 0.26, 0.26], [0.44, 1.63, 0.04], 'plantLeaf'),
      // A plant that hangs over the edge of the upper shelf.
      rod([0.18, 0.15, 0.18], [-0.3, 1.945, 0.03], 'ceramic'),
      leaves([0.38, 0.26, 0.32], [-0.3, 2.08, 0.06], 'plantLeaf'),
      leaves([0.2, 0.55, 0.14], [-0.38, 1.85, 0.2], 'plantLeaf'),
      ...[0, 0.08].map((y) => box([0.34, 0.075, 0.24], [0.24, 1.908 + y, 0.01], y ? 'sage' : 'greyWool', { round: 0.1 })),
    ],
    solid: 0.6,
  },
  whiteboard: {
    parts: [
      box([2.1, 1.25, 0.05], [0, 1.55, 0], 'aluminium', { round: 0.1 }),
      box([2.02, 1.17, 0.02], [0, 1.55, 0.022], 'whitePlastic'),
      box([1.5, 0.03, 0.09], [0, 0.93, 0.06], 'aluminium'),
      say('本週計畫', [0.5, 0.13], [-0.68, 2.06, 0.0345], 'navyWool'),
      ...['想法', '開發', '上線'].map((word, i) => say(word, [0.24, 0.12], [-0.7 + i * 0.6, 1.855, 0.0385], i === 1 ? 'redCanvas' : 'navyWool')),
      // Yesterday's plan: boxes, arrows and notes.
      ...([[-0.7, 1.86, 'navyWool'], [-0.1, 1.86, 'redCanvas'], [0.5, 1.86, 'navyWool']] as [number, number, string][]).flatMap(([x, y, ink]) => [
        ...[0.11, -0.11].map((dy) => box([0.36, 0.014, 0.006], [x, y + dy, 0.034], ink)),
        ...[0.173, -0.173].map((dx) => box([0.014, 0.22, 0.006], [x + dx, y, 0.034], ink)),
      ]),
      ...[-0.4, 0.2].map((x) => box([0.2, 0.014, 0.006], [x, 1.86, 0.034], 'navyWool')),
      ...([[-0.75, 'mustard'], [-0.55, 'sage'], [-0.35, 'noteRose'], [-0.15, 'mustard'], [0.15, 'noteRose'], [0.35, 'mustard']] as [number, string][])
        .map(([x, colour], i) => box([0.15, 0.15, 0.006], [x, 1.44 + (i % 2) * 0.03, 0.035], colour, { turn: [0, 0, (i % 3) * 4 - 4] })),
      ...[0, 1, 2].map((i) => box([0.5 - i * 0.12, 0.014, 0.006], [0.62 - i * 0.06, 1.5 - i * 0.09, 0.034], 'redCanvas')),
      ...['navyWool', 'redCanvas'].map((ink, i) => pill([0.02, 0.13, 0.02], [-0.3 + i * 0.2, 0.955, 0.07], ink, { turn: [0, 0, 90] })),
    ],
  },
  poster: {
    parts: [
      box([0.9, 1.2, 0.04], [0, 1.75, 0], 'blackSteel', { round: 0.1 }),
      box([0.82, 1.12, 0.02], [0, 1.75, 0.014], 'paper'),
      ball([0.42, 0.42, 0.012], [0.08, 1.95, 0.024], 'noteRose'),
      box([0.82, 0.3, 0.012], [0, 1.4, 0.022], 'navyWool'),
      ball([0.7, 0.36, 0.014], [-0.08, 1.52, 0.024], 'sage'),
    ],
  },
  clock: {
    parts: [
      ring(0.56, 0.05, [0, 2.9, 0.03], 'blackSteel', { turn: [90, 0, 0] }),
      rod([0.52, 0.03, 0.52], [0, 2.9, 0.015], 'whitePlastic', { turn: [90, 0, 0] }),
      box([0.02, 0.15, 0.01], [0.045, 2.95, 0.037], 'blackPlastic', { turn: [0, 0, -42] }),
      box([0.014, 0.21, 0.01], [-0.05, 2.99, 0.042], 'blackPlastic', { turn: [0, 0, 30] }),
      rod([0.03, 0.02, 0.03], [0, 2.9, 0.042], 'brass', { turn: [90, 0, 0] }),
    ],
  },
  sideboard: {
    parts: [
      box([1.8, 0.56, 0.44], [0, 0.42, 0], 'oak', { round: 0.08 }),
      ...pair(box([0.05, 0.14, 0.36], [0.75, 0.07, 0], 'blackSteel')),
      ...[-0.59, 0, 0.59].map((x) => box([0.56, 0.48, 0.02], [x, 0.42, 0.222], 'darkOak', { round: 0.1 })),
      ...[-0.59, 0, 0.59].map((x) => box([0.12, 0.014, 0.02], [x, 0.6, 0.238], 'brass')),
      // Printer.
      box([0.5, 0.26, 0.38], [-0.5, 0.83, 0], 'whitePlastic', { round: 0.25 }),
      box([0.36, 0.02, 0.16], [-0.5, 0.78, 0.24], 'steel'),
      box([0.22, 0.008, 0.2], [-0.5, 0.794, 0.24], 'paper'),
      box([0.1, 0.05, 0.01], [-0.36, 0.91, 0.19], 'screenDesign'),
    ],
    solid: 0.9,
  },
  kitchen: {
    parts: [
      box([3, 0.86, 0.6], [0, 0.45, 0], 'sage', { round: 0.03 }),
      box([3, 0.06, 0.55], [0, 0.03, -0.01], 'blackSteel'),
      box([3.06, 0.05, 0.66], [0, 0.905, 0.01], 'counterStone', { round: 0.15 }),
      ...[-1.12, -0.375, 0.375, 1.12].map((x) => box([0.71, 0.74, 0.02], [x, 0.48, 0.302], 'sage', { round: 0.12 })),
      ...[-1.12, -0.375, 0.375, 1.12].map((x) => rod([0.016, 0.18, 0.016], [x, 0.76, 0.322], 'brass', { turn: [0, 0, 90] })),
      box([3, 0.6, 0.02], [0, 1.23, -0.29], 'whiteTile'),
      // Coffee machine and grinder.
      box([0.42, 0.4, 0.38], [-0.2, 1.13, -0.05], 'aluminium', { round: 0.2 }),
      box([0.36, 0.12, 0.1], [-0.2, 1.24, 0.18], 'aluminium', { round: 0.3 }),
      rod([0.07, 0.05, 0.07], [-0.2, 1.16, 0.18], 'blackPlastic'),
      pill([0.025, 0.16, 0.025], [-0.2, 1.155, 0.28], 'blackPlastic', { turn: [90, 0, 0] }),
      box([0.38, 0.03, 0.14], [-0.2, 0.945, 0.2], 'steel'),
      ...[-0.32, -0.2, -0.08].map((x) => rod([0.075, 0.07, 0.075], [x, 1.365, -0.05], 'ceramic', { taper: 1.15 })),
      box([0.16, 0.26, 0.2], [0.25, 1.06, -0.05], 'blackPlastic', { round: 0.3 }),
      rod([0.13, 0.16, 0.13], [0.25, 1.27, -0.05], 'frosted', { taper: 1.4 }),
      // Sink tap, a shelf of cups, and fruit.
      rod([0.03, 0.26, 0.03], [1.05, 1.06, -0.16], 'steel'),
      rod([0.025, 0.2, 0.025], [1.05, 1.185, -0.07], 'steel', { turn: [90, 0, 0] }),
      box([0.5, 0.012, 0.34], [1.05, 0.93, 0.04], 'steel', { round: 0.3 }),
      box([2.4, 0.04, 0.24], [0, 1.85, -0.18], 'oak', { round: 0.2 }),
      ...pair(box([0.03, 0.14, 0.2], [0.9, 1.77, -0.19], 'blackSteel')),
      ...[-1, -0.84, -0.68, -0.2, -0.04].map((x, i) => rod([0.09, 0.1, 0.09], [x, 1.92, -0.17], i % 2 ? 'mustard' : 'ceramic', { taper: 1.1 })),
      ...[0.4, 0.56, 0.72].map((x) => rod([0.12, 0.2, 0.12], [x, 1.97, -0.17], 'frosted')),
      rod([0.12, 0.12, 0.12], [1.02, 1.93, -0.17], 'ceramic'),
      leaves([0.36, 0.34, 0.3], [1.02, 2.08, -0.12], 'plantLeaf'),
      part('lathe', [0.3, 0.1, 0.3], [-1.05, 0.98, 0], 'oak', { profile: [[0, 0], [0.5, 0], [1, 1], [0.9, 1], [0.5, 0.2], [0, 0.2]] }),
      ...([[-1.11, 0.03], [-1, 0.04], [-1.05, -0.06]] as Vec2[]).map(([x, z]) => ball([0.09, 0.088, 0.09], [x, 1.02, z], 'orange')),
    ],
    solid: 1.35,
  },

  sofa: {
    parts: [
      box([2.1, 0.2, 0.86], [0, 0.2, 0], 'sofaFabric', { round: 0.4 }),
      ...pair(cushion([0.87, 0.22, 0.76], [0.42, 0.35, 0.07], 'sofaFabric', { round: 0.4 })),
      ...pair(cushion([0.86, 0.26, 0.5], [0.42, 0.64, -0.26], 'sofaFabric', { round: 0.5, turn: [76, 0, 0] })),
      ...pair(box([0.22, 0.52, 0.88], [0.96, 0.35, 0], 'sofaFabric', { round: 0.8 })),
      box([1.9, 0.6, 0.16], [0, 0.44, -0.39], 'sofaFabric', { round: 0.8 }),
      ...pair(rod([0.04, 0.11, 0.04], [0.92, 0.055, 0.34], 'darkOak')), ...pair(rod([0.04, 0.11, 0.04], [0.92, 0.055, -0.34], 'darkOak')),
      cushion([0.46, 0.17, 0.46], [0.6, 0.66, -0.06], 'mustard', { turn: [66, -14, 8] }), cushion([0.36, 0.15, 0.36], [0.3, 0.6, 0.02], 'noteRose', { turn: [62, 12, -6] }),
      // A throw over the arm.
      drape([0.38, 0.4, 0.62], [0.96, 0.43, 0.04], 'throwWool', { taper: 0.72, folds: 7, round: 0.5 }),
    ],
    solid: 0.95,
  },
  armchair: {
    parts: [
      cushion([0.66, 0.2, 0.68], [0, 0.345, 0.03], 'leatherCognac', { round: 0.45, folds: 3 }),
      cushion([0.64, 0.2, 0.68], [0, 0.69, -0.28], 'leatherCognac', { round: 0.45, folds: 3, turn: [74, 0, 0] }),
      ...pair(wire([[0.36, 0, 0.34], [0.36, 0.52, 0.3], [0.36, 0.57, 0], [0.36, 0.56, -0.3], [0.36, 0, -0.36]], 0.055, 'darkOak')),
      box([0.72, 0.05, 0.05], [0, 0.25, 0.32], 'darkOak'), box([0.72, 0.05, 0.05], [0, 0.25, -0.33], 'darkOak'),
    ],
  },
  coffeeTable: {
    parts: [
      part('lathe', [1.05, 0.04, 1.05], [0, 0.38, 0], 'oak', { profile: [[0, 0], [0.96, 0], [1, 0.4], [1, 0.8], [0.98, 1], [0, 1]] }),
      ...[45, 165, 285].map((angle) => rod([0.035, 0.38, 0.035], [Math.sin((angle * Math.PI) / 180) * 0.33, 0.18, Math.cos((angle * Math.PI) / 180) * 0.33], 'blackSteel')),
      box([0.28, 0.02, 0.21], [-0.18, 0.41, 0.12], 'noteRose', { round: 0.2, turn: [0, 24, 0] }),
      box([0.26, 0.016, 0.2], [-0.17, 0.428, 0.12], 'paper', { round: 0.2, turn: [0, 8, 0] }),
      part('lathe', [0.13, 0.2, 0.13], [0.2, 0.5, -0.12], 'ceramic', { profile: [[0, 0], [0.7, 0], [1, 0.3], [0.7, 0.75], [0.5, 0.88], [0.62, 1], [0, 1]] }),
      leaves([0.3, 0.3, 0.3], [0.2, 0.72, -0.12], 'snakeLeaf'),
    ],
    solid: 0.6,
  },
  // A small table that reaches over the lap of whoever sits on the sofa.
  lapTable: {
    parts: [
      box([0.5, 0.025, 0.34], [0, 0.7, 0], 'oak', { round: 0.4 }),
      box([0.04, 0.68, 0.04], [0.27, 0.35, 0.12], 'blackSteel'),
      box([0.3, 0.03, 0.04], [0.14, 0.675, 0.12], 'blackSteel'),
      box([0.04, 0.03, 0.42], [0.27, 0.015, 0.2], 'blackSteel'),
      box([0.4, 0.03, 0.04], [0.08, 0.015, 0.39], 'blackSteel'),
    ],
  },
  rug: {
    parts: [
      box([3.6, 0.04, 2.7], [0, 0.02, 0], 'rugWool', { round: 0.5 }),
      ...[-1.05, 1.05].map((z) => box([3.4, 0.004, 0.12], [0, 0.041, z], 'rugStripe')),
      ...[-0.8, 0.8].map((z) => box([3.4, 0.004, 0.05], [0, 0.041, z], 'rugStripe')),
      // Fringes.
      ...pair(pill([0.022, 0.14, 0.014], [1.86, 0.012, -1.3], 'rugWool', { turn: [0, 0, 90], vary: 0.8, repeat: [times(38, [0, 0, 0.07])] })),
    ],
  },
  // Braided rounds for the open floor.
  roundRug: {
    parts: [
      rod([0.4, 0.03, 0.4], [0, 0.016, 0], 'rugWool'),
      ...Array.from({ length: 9 }, (_, i) => ring(0.62 + i * 0.27, 0.15, [0, 0.0, 0], ['throwWool', 'rugWool', 'rugStripe', 'rugWool', 'mustard', 'rugWool', 'throwWool', 'rugWool', 'rugStripe'][i])).map((p) => ({ ...p, size: [p.size[0], 0.06, p.size[2]] as Vec3 })),
    ],
  },
  pouf: { parts: [cushion([0.66, 0.42, 0.66], [0, 0.22, 0], 'mustard', { round: 0.9, folds: 3 }), ball([0.06, 0.03, 0.06], [0, 0.415, 0], 'leatherCognac')], solid: 0.36 },
  poufGreen: { parts: [cushion([0.7, 0.4, 0.7], [0, 0.21, 0], 'sofaFabric', { round: 0.9, folds: 3 }), ball([0.06, 0.03, 0.06], [0, 0.4, 0], 'leatherCognac')], solid: 0.36 },
  // Low table with a board game left half played.
  gameTable: {
    parts: [
      turned([[0.42, 0], [0.45, 0.015], [0.45, 0.035], [0.43, 0.045], [0, 0.045]], [0, 0.32, 0], 'oak'),
      ...[45, 165, 285].map((angle) => rod([0.04, 0.33, 0.04], [r3(Math.sin((angle * Math.PI) / 180) * 0.28), 0.17, r3(Math.cos((angle * Math.PI) / 180) * 0.28)], 'darkOak')),
      box([0.4, 0.02, 0.4], [0, 0.377, 0], 'darkOak', { round: 0.2 }),
      box([0.044, 0.004, 0.044], [-0.161, 0.388, -0.161], 'paper', { repeat: [times(4, [0.092, 0, 0]), times(8, [0, 0, 0.046], 0.5)] }),
      ...([[-0.11, -0.07, 0], [0.03, -0.11, 1], [0.12, 0.02, 0], [-0.02, 0.07, 1], [-0.15, 0.12, 1], [0.08, 0.15, 0]] as Vec3[]).map(([x, z, side]) => turned([[0.017, 0], [0.018, 0.008], [0.008, 0.02], [0.01, 0.035], [0.013, 0.045], [0, 0.055]], [x, 0.39, z], side ? 'redCanvas' : 'enamel')),
      turned([[0.036, 0], [0.042, 0.01], [0.042, 0.095], [0.036, 0.095], [0.035, 0.07], [0, 0.07]], [0.31, 0.365, 0.16], 'sage'),
    ],
    solid: 0.48,
  },
  // Words in light, on a wall.
  neon: {
    parts: [
      say('VIBE FLOW', [2.3, 0.52], [0, 3.32, 0.05], 'neon'),
      ...pair(rod([0.02, 0.05, 0.02], [1, 3.32, 0.02], 'steel', { turn: [90, 0, 0] })),
      wire([[-1.15, 3.02, 0.05], [0, 2.97, 0.055], [1.15, 3.02, 0.05]], 0.026, 'neon'),
    ],
  },
  floorLamp: {
    parts: [
      rod([0.32, 0.025, 0.32], [0, 0.013, 0], 'blackSteel'),
      rod([0.024, 1.5, 0.024], [0, 0.76, 0], 'brass'),
      rod([0.42, 0.28, 0.42], [0, 1.58, 0], 'lampShade', { taper: 0.72 }),
    ],
    solid: 0.2,
  },
  sideTable: {
    parts: [
      rod([0.42, 0.025, 0.42], [0, 0.5, 0], 'counterStone'),
      rod([0.03, 0.48, 0.03], [0, 0.25, 0], 'blackSteel'),
      rod([0.28, 0.02, 0.28], [0, 0.01, 0], 'blackSteel'),
    ],
    solid: 0.25,
  },
  roundTable: {
    parts: [
      part('lathe', [2, 0.045, 2], [0, 0.6975, 0], 'oak', { profile: [[0, 0], [0.96, 0], [1, 0.5], [1, 0.85], [0.99, 1], [0, 1]] }),
      part('lathe', [0.7, 0.68, 0.7], [0, 0.34, 0], 'blackSteel', { profile: [[0, 0], [1, 0], [0.95, 0.05], [0.25, 0.14], [0.16, 0.5], [0.24, 0.9], [0.6, 1], [0, 1]] }),
      part('lathe', [0.2, 0.09, 0.2], [0.05, 0.765, 0], 'ceramic', { profile: [[0, 0], [0.7, 0], [1, 1], [0.88, 1], [0.6, 0.25], [0, 0.25]] }),
      leaves([0.26, 0.2, 0.26], [0.05, 0.86, 0], 'plantLeaf'),
    ],
    solid: 1.02,
  },
  windowBench: {
    parts: [
      box([2.5, 0.36, 0.44], [0, 0.18, 0], 'oak', { round: 0.06 }),
      cushion([2.46, 0.13, 0.44], [0, 0.385, 0], 'chairFabric', { round: 0.3, folds: 8 }),
      cushion([0.42, 0.15, 0.4], [-0.9, 0.475, 0], 'mustard'),
      cushion([0.4, 0.16, 0.4], [1.02, 0.6, -0.1], 'noteRose', { turn: [72, -8, 0] }),
    ],
    solid: 0.6,
  },
  daybed: {
    parts: [
      box([0.92, 0.1, 2.05], [0, 0.23, 0], 'oak', { round: 0.2 }),
      ...pair(box([0.06, 0.2, 0.06], [0.4, 0.1, 0.92], 'darkOak')),
      ...pair(box([0.06, 0.2, 0.06], [0.4, 0.1, -0.92], 'darkOak')),
      cushion([0.9, 0.19, 2.0], [0, 0.335, 0], 'whiteCotton', { round: 0.25, folds: 5 }),
      cushion([0.64, 0.17, 0.4], [0, 0.46, -0.74], 'whiteCotton'), cushion([0.36, 0.14, 0.3], [0.05, 0.52, -0.6], 'noteRose', { turn: [28, 12, 0] }),
      // The blanket, folded back over the feet.
      drape([1.06, 0.26, 0.74], [0, 0.325, 0.6], 'throwWool', { taper: 0.84, folds: 9, round: 0.12 }),
    ],
    solid: 0.75,
  },
  figTree: {
    parts: potPlant([
      pill([0.035, 1.1, 0.035], [0, 0.85, 0], 'bark', { turn: [0, 0, 3] }),
      pill([0.025, 0.6, 0.025], [0.1, 1.2, 0.04], 'bark', { turn: [8, 0, -24] }),
      leaves([0.75, 0.7, 0.75], [-0.05, 1.5, 0], 'plantLeaf'),
      leaves([0.6, 0.55, 0.6], [0.2, 1.45, 0.08], 'plantLeaf'),
      leaves([0.5, 0.45, 0.5], [0, 1.85, -0.03], 'plantLeaf'),
    ]),
    solid: 0.3, sway: 0.05,
  },
  snakePlant: {
    parts: potPlant(Array.from({ length: 11 }, (_, i) => {
      const height = 0.46 + ((i * 0.618) % 1) * 0.44, a = i * 137.5
      return petal([0.095, height, 0.05], [r3(Math.sin((a * Math.PI) / 180) * 0.075), r3(0.32 + height / 2), r3(Math.cos((a * Math.PI) / 180) * 0.075)], 'snakeLeaf', { turn: tip(a % 360, 5 + (i % 3) * 4), round: 0.1 })
    })),
    solid: 0.25,
  },
  // Broad leaves on arching stalks.
  floorPlant: {
    parts: potPlant(Array.from({ length: 13 }, (_, i) => {
      const a = i * 137.5, c = Math.cos((a * Math.PI) / 180), n = Math.sin((a * Math.PI) / 180), up = 0.62 + (i / 13) * 0.62, out = 0.36 - (i / 13) * 0.2
      return [
        wire([[0, 0.34, 0], [r3(n * out * 0.35), r3(0.34 + (up - 0.34) * 0.7), r3(c * out * 0.35)], [r3(n * out), up, r3(c * out)]], 0.018, 'plantLeaf', { tone: 0.3 }),
        petal([0.3, 0.38, 0.11], [r3(n * (out + 0.15)), r3(up - 0.02), r3(c * (out + 0.15))], 'plantLeaf', { turn: tip(r3(a % 360), 78 - (i / 13) * 40), round: 0.55, tone: r3((i % 4) * 0.12 - 0.15) }),
      ]
    }).flat()),
    solid: 0.3, sway: 0.05,
  },
  bin: { parts: [rod([0.24, 0.32, 0.24], [0, 0.16, 0], 'blackSteel', { taper: 1.18 }), ball([0.2, 0.09, 0.2], [0, 0.31, 0], 'paper')] },

  gardenTree: {
    parts: [
      rod([0.24, 2.2, 0.24], [0, 1, 0], 'bark', { taper: 0.7, blend: 0.06 }),
      pill([0.12, 1.3, 0.12], [0.3, 2.3, 0], 'bark', { turn: [0, 0, -34], blend: 0.06 }),
      pill([0.12, 1.3, 0.12], [-0.28, 2.3, 0.05], 'bark', { turn: [6, 0, 32], blend: 0.06 }),
      leaves([2.2, 1.7, 2.2], [0.5, 3.1, 0.1], 'gardenLeaf'),
      leaves([2, 1.6, 2], [-0.6, 3, 0.1], 'gardenLeaf'),
      leaves([1.8, 1.4, 1.8], [0, 3.8, -0.1], 'gardenLeaf'),
    ],
    sway: 0.25,
  },
  hedge: { parts: [leaves([1.7, 1, 0.9], [0, 0.42, 0], 'gardenLeaf'), leaves([1.5, 0.9, 0.8], [0.3, 0.5, 0.1], 'gardenLeaf')], sway: 0.1 },
}

// ---- Laying it out ----

/** What stands on and at a desk, from the chair: its edge is 0.28 ahead, its top 0.72 high. */
const deskProps = (...things: ThemePlacement[]): ThemePlacement[] => [
  { object: 'desk', at: [0, 0, 0.655] },
  { object: 'officeChair', at: [0, 0, -0.02] },
  { object: 'keyboard', at: [0, 0.72, 0.47] },
  ...things,
]
/** Hips above a cushion whose top is at 0.44. */
const SEAT = 0.52

/** Which way a wall looks out: it steps aside when the camera is on that side. */
const RIGHT = 90, BACK = 180

/** Four desks back to back. */
const CLUSTER = { x: 4.1, z: -1.6 }
const clusterSeat = (x: number, facing: 1 | -1, activity: string, ...things: ThemePlacement[]): ThemeStation => ({
  at: [r3(CLUSTER.x + x), 0, r3(CLUSTER.z - facing * 1.035)], turn: facing === 1 ? 0 : 180, pose: 'type', seat: SEAT, activity, props: deskProps(...things),
})

export const OFFICE_THEME: HabitatTheme = {
  version: 1,
  name: '晨光辦公室',
  description: '清晨的閣樓辦公室：陽光從整面大窗斜射進來，落在打亮的橡木地板上，同事們在自己的位子忙。',
  residents: '同事',
  ui: { panel: 'left', roster: 'bottom', accent: '#5fa58a', labels: 'always' },
  camera: {
    start: 'orbit',
    orbit: { from: [-10.8, 7.6, 12.8], to: [-0.5, 0.5, -0.5], fov: 37 },
    first: { from: [-3.2, 1.6, 5.2], to: [4.4, 1.15, -2.4], fov: 64 },
    bounds: [8.5, 6.1],
  },
  sky: {
    sunHeight: 27, sunTurn: 96, sunColor: '#ffe4c0', sunPower: 4.9,
    zenith: '#6f9fd0', horizon: '#f3dfc6', clouds: 0.3, stars: 0, ambient: 1.15,
  },
  ground: { size: [90, 90], material: 'oakFloor' },
  materials: {
    oakFloor: { color: '#d0a474', color2: '#b98a5b', surface: 'wood', roughness: 0.4, grain: 1.4 },
    oak: { color: '#c69a68', color2: '#a87c4d', surface: 'wood', roughness: 0.5, grain: 0.7 },
    darkOak: { color: '#6b4a32', color2: '#4f3524', surface: 'wood', roughness: 0.55, grain: 0.7 },
    bark: { color: '#75604c', color2: '#544335', surface: 'bark', roughness: 0.95, grain: 0.4 },
    plaster: { color: '#ece4d8', color2: '#dcd2c3', surface: 'plaster', roughness: 0.92, grain: 0.4 },
    brick: { color: '#c98a72', color2: '#b0705b', surface: 'brick', roughness: 0.9, grain: 1 },
    whiteTile: { color: '#eef0ec', color2: '#dfe5e0', surface: 'tile', roughness: 0.18, grain: 0.4 },
    counterStone: { color: '#d8d3ca', color2: '#a9a49b', surface: 'stone', roughness: 0.3, grain: 0.6 },
    paving: { color: '#c4bdb0', color2: '#a9a296', surface: 'tile', roughness: 0.85, grain: 2.4 },
    lawn: { color: '#7d9a4f', color2: '#a3a75c', surface: 'grass', roughness: 0.95, grain: 1.6 },
    gardenLeaf: { color: '#68913f', color2: '#9bb150', surface: 'leaf', roughness: 0.62, subsurface: 0.85, grain: 0.3 },
    plantLeaf: { color: '#5a9a50', color2: '#8abb60', surface: 'leaf', roughness: 0.42, subsurface: 0.75, grain: 0.2 },
    snakeLeaf: { color: '#5a8a50', color2: '#c0c46a', surface: 'leaf', roughness: 0.45, subsurface: 0.5, grain: 0.15 },
    pottingSoil: { color: '#46362a', surface: 'soil', roughness: 1, grain: 0.2 },
    ceramic: { color: '#e9e2d6', color2: '#d3c8b8', surface: 'tile', roughness: 0.35, grain: 4 },
    enamel: { color: '#f2efe8', surface: 'plain', roughness: 0.3, grain: 0.8 },
    blackSteel: { color: '#2c2e30', color2: '#393b3d', surface: 'metal', roughness: 0.5, metalness: 0.6, grain: 0.8 },
    steel: { color: '#aeb2b5', surface: 'metal', roughness: 0.3, metalness: 1, grain: 0.5 },
    aluminium: { color: '#cfd2d4', surface: 'metal', roughness: 0.32, metalness: 1, grain: 0.6 },
    brass: { color: '#c79a4b', surface: 'metal', roughness: 0.28, metalness: 1, grain: 0.4 },
    blackPlastic: { color: '#232527', color2: '#2b2d2f', surface: 'plain', roughness: 0.45, grain: 0.2 },
    whitePlastic: { color: '#eeeeea', surface: 'plain', roughness: 0.4, grain: 0.2 },
    screenCode: { color: '#7fc4e8', color2: '#1c2836', surface: 'screen', roughness: 0.2, glow: 1.1, grain: 0.3 },
    screenDesign: { color: '#f2a65e', color2: '#5a4fb0', surface: 'screen', roughness: 0.2, glow: 1.1, grain: 0.3 },
    bulb: { color: '#ffd39a', surface: 'plain', roughness: 0.4, glow: 6 },
    lampShade: { color: '#ffe3b8', surface: 'fabric', roughness: 0.9, subsurface: 0.8, glow: 0.9, grain: 0.15 },
    frosted: { color: '#dfe9e8', surface: 'glass', roughness: 0.3, grain: 1 },
    paper: { color: '#f5f1e8', surface: 'paper', roughness: 0.85, subsurface: 0.3, grain: 0.3 },
    noteRose: { color: '#eb9d8a', surface: 'fabric', roughness: 0.88, grain: 0.09 },
    mustard: { color: '#d9a441', color2: '#c48d30', surface: 'fabric', roughness: 0.8, grain: 0.12 },
    sage: { color: '#7f9a86', color2: '#6f8a77', surface: 'plaster', roughness: 0.6, grain: 0.8 },
    feltGreen: { color: '#4f7f6b', surface: 'fabric', roughness: 0.95, grain: 0.14 },
    orange: { color: '#e88a2e', surface: 'skin', roughness: 0.45, subsurface: 0.3, grain: 0.08 },
    sheer: { color: '#f8f1e4', surface: 'fabric', roughness: 0.95, subsurface: 1, grain: 0.1 },
    chairFabric: { color: '#5c6a72', color2: '#4c5860', surface: 'fabric', roughness: 0.92, grain: 0.1 },
    neon: { color: '#ffb28a', surface: 'plain', roughness: 0.4, glow: 3 },
    throwWool: { color: '#d98f6c', color2: '#efd9bd', surface: 'fabric', roughness: 0.96, subsurface: 0.2, grain: 0.2 },
    sofaFabric: { color: '#6f9a8b', color2: '#5c8577', surface: 'fabric', roughness: 0.95, grain: 0.16 },
    leatherCognac: { color: '#a8653a', color2: '#8a4f2c', surface: 'skin', roughness: 0.42, grain: 0.25 },
    rugWool: { color: '#e2d3ba', color2: '#d0bd9f', surface: 'carpet', roughness: 1, grain: 0.3 },
    rugStripe: { color: '#a65f48', surface: 'carpet', roughness: 1, grain: 0.3 },
    skinFair: { color: '#f0c8ae', color2: '#e8b29a', surface: 'skin', roughness: 0.55, subsurface: 0.7, grain: 0.2 },
    skinLight: { color: '#e6b48f', color2: '#d99f7c', surface: 'skin', roughness: 0.55, subsurface: 0.65, grain: 0.2 },
    skinTan: { color: '#cf9468', color2: '#bd8056', surface: 'skin', roughness: 0.55, subsurface: 0.6, grain: 0.2 },
    skinBrown: { color: '#a06a45', color2: '#8c5938', surface: 'skin', roughness: 0.52, subsurface: 0.5, grain: 0.2 },
    skinDeep: { color: '#71462f', color2: '#5f3825', surface: 'skin', roughness: 0.48, subsurface: 0.4, grain: 0.2 },
    lips: { color: '#b0605a', surface: 'skin', roughness: 0.4, subsurface: 0.5, grain: 0.05 },
    blackHair: { color: '#251f1e', color2: '#38302c', surface: 'fur', roughness: 0.5, grain: 0.09 },
    curlyHair: { color: '#2a201c', color2: '#43342b', surface: 'fur', roughness: 0.8, grain: 0.05 },
    brownHair: { color: '#6a4329', color2: '#83583a', surface: 'fur', roughness: 0.6, subsurface: 0.15, grain: 0.09 },
    redHair: { color: '#a4472a', color2: '#c0643a', surface: 'fur', roughness: 0.5, subsurface: 0.2, grain: 0.09 },
    blondeHair: { color: '#d9ad66', color2: '#c1924a', surface: 'fur', roughness: 0.5, subsurface: 0.25, grain: 0.09 },
    greyHair: { color: '#8b8a88', color2: '#6f6d6b', surface: 'fur', roughness: 0.55, grain: 0.09 },
    whiteHair: { color: '#ece8e1', color2: '#d8d2c8', surface: 'fur', roughness: 0.6, subsurface: 0.2, grain: 0.09 },
    whiteCotton: { color: '#f4f1ea', color2: '#e6e1d6', surface: 'fabric', roughness: 0.9, subsurface: 0.2, grain: 0.08 },
    creamTrousers: { color: '#d9c7a6', surface: 'fabric', roughness: 0.92, grain: 0.09 },
    charcoalKnit: { color: '#3c3f43', color2: '#4c5054', surface: 'fabric', roughness: 0.95, grain: 0.09 },
    greyWool: { color: '#7c8085', color2: '#6b6f74', surface: 'fabric', roughness: 0.94, grain: 0.08 },
    navyWool: { color: '#33456a', color2: '#2a3957', surface: 'fabric', roughness: 0.92, grain: 0.08 },
    brownTrousers: { color: '#7a5f47', surface: 'fabric', roughness: 0.93, grain: 0.09 },
    denim: { color: '#48688f', color2: '#3a5678', surface: 'fabric', roughness: 0.9, grain: 0.08 },
    plaidFlannel: { color: '#a8433a', color2: '#3c3a44', surface: 'fabric', roughness: 0.93, grain: 0.14 },
    redCanvas: { color: '#c24a3c', surface: 'fabric', roughness: 0.85, grain: 0.09 },
    whiteLeather: { color: '#f0eee8', surface: 'skin', roughness: 0.5, grain: 0.2 },
    brownLeather: { color: '#6b4630', color2: '#553524', surface: 'skin', roughness: 0.4, grain: 0.2 },
    sole: { color: '#e2ded4', surface: 'plain', roughness: 0.8 },
  },
  objects,
  characters,
  placements: [
    { object: 'outside' },

    // Back wall: plaster by the kitchen, brick for the rest; the windows stand on the right.
    { object: 'plasterWall', at: [-7.4, 0, -6.62], cutaway: BACK },
    ...[-4.3, -1.3, 1.7, 4.7, 7.7].map((x) => ({ object: 'brickWall', at: [x, 0, -6.62] as Vec3, cutaway: BACK })),
    { object: 'skirting', at: [0, 0, -6.485], cutaway: BACK },
    ...[-5.2, -2.6, 0, 2.6, 5.2].map((z) => ({ object: 'windowBay', at: [9.12, 0, z] as Vec3, turn: -90, cutaway: RIGHT })),
    ...[-6.1, -3.9, -1.3, 1.3, 3.9, 6.15].map((z) => ({ object: 'curtain', at: [8.86, 0, z] as Vec3, turn: 90, cutaway: RIGHT })),
    ...[-1.75, 4].map((z) => ({ object: 'beam', at: [9, 0, z] as Vec3, cutaway: RIGHT })),
    ...[2.75, 5.7].map((x) => ({ object: 'stringLights', at: [x, 0, 1.125] as Vec3, cutaway: RIGHT })),
    { object: 'pendant', at: [3.3, 0, -1.75], cutaway: RIGHT },
    { object: 'pendant', at: [4.9, 0, -1.75], cutaway: RIGHT },
    { object: 'pendant', at: [5, 0, 4], cutaway: RIGHT },

    // Along the back wall.
    { object: 'kitchen', at: [-7.35, 0, -6.18] },
    { object: 'door', at: [-4.85, 0, -6.47], cutaway: BACK },
    { object: 'bookcase', at: [-3.4, 0, -6.3] },
    { object: 'bookcase', at: [-2.2, 0, -6.3] },
    { object: 'figTree', at: [-1.15, 0, -6.05], turn: 40, scale: 1.1 },
    { object: 'poster', at: [-0.3, 0, -6.47], cutaway: BACK },
    { object: 'neon', at: [-2.35, 0, -6.49], cutaway: BACK },
    { object: 'whiteboard', at: [2.1, 0, -6.46], cutaway: BACK },
    { object: 'sideboard', at: [5.2, 0, -6.22] },
    { object: 'clock', at: [5.2, 0, -6.49], cutaway: BACK },
    { object: 'poster', at: [7.4, 0, -6.47], cutaway: BACK },
    { object: 'snakePlant', at: [5.85, 0.7, -6.22], scale: 0.7 },
    { object: 'floorPlant', at: [7.9, 0, -5.7], scale: 1.2 },

    // Desks.
    { object: 'divider', at: [CLUSTER.x, 0, CLUSTER.z] },
    { object: 'bin', at: [2.25, 0, -2.4] },
    { object: 'windowBench', at: [8.55, 0, 0], turn: -90 },
    { object: 'figTree', at: [8.2, 0, 2.3], turn: 160, scale: 1.15 },
    { object: 'snakePlant', at: [8.3, 0, -2.2], scale: 1.1 },

    // Lounge.
    { object: 'rug', at: [-5.7, 0, 1.7] },
    { object: 'sofa', at: [-5.7, 0, 0.25] },
    { object: 'coffeeTable', at: [-5.5, 0.04, 2.1] },
    { object: 'floorLamp', at: [-7.2, 0, 0.1] },
    { object: 'floorPlant', at: [-4.1, 0, -0.1] },
    { object: 'daybed', at: [-8.35, 0, -2.5] },
    { object: 'snakePlant', at: [-8.45, 0, -0.9], scale: 1.15 },

    // The open floor: a round of poufs about a game.
    { object: 'roundRug', at: [-0.4, 0, 2.3] },
    { object: 'gameTable', at: [-0.4, 0.03, 2.3] },
    { object: 'pouf', at: [0.55, 0.03, 2.65] },
    { object: 'poufGreen', at: [-0.7, 0.03, 3.3] },

    // Meeting corner.
    { object: 'roundTable', at: [5, 0, 4] },
    { object: 'woodChair', at: [5, 0, 5.3], turn: 180 },
    { object: 'woodChair', at: [6.3, 0, 4], turn: -90 },
    { object: 'floorPlant', at: [8.1, 0, 5.7], scale: 1.25 },
    { object: 'papers', at: [5.35, 0.72, 4.45], turn: 200 },
    { object: 'mug', at: [4.65, 0.72, 4.5], turn: 60 },

    // Green along the open front.
    { object: 'planter', at: [-0.4, 0, 6.25] },
    { object: 'planter', at: [2, 0, 6.25], turn: 180 },
    { object: 'planter', at: [-8.65, 0, 5], turn: 90 },

    // Garden behind the glass; gaps between the trees let the sun through.
    { object: 'gardenTree', at: [13.5, 0.03, -5.6], turn: 40, cutaway: RIGHT },
    { object: 'gardenTree', at: [15.5, 0.03, 4.9], turn: 170, scale: 1.1, cutaway: RIGHT },
    { object: 'gardenTree', at: [1, 0.03, -11], turn: 80, scale: 1.3, cutaway: BACK },
    { object: 'gardenTree', at: [-6.5, 0.03, -12], turn: 200, scale: 1.4, cutaway: BACK },
    ...Array.from({ length: 13 }, (_, i) => ({ object: 'hedge', at: [11.6, 0.03, r3(-9 + i * 1.5)] as Vec3, turn: 90 + (i % 2) * 180 })),
    { object: 'gardenTree', scatter: { count: 20, area: [31, 0, 12, 70], seed: 31, scale: [1.2, 1.9] } },
    { object: 'gardenTree', scatter: { count: 26, area: [-4, -28, 60, 14], seed: 32, scale: [1.3, 2.1] } },
    { object: 'gardenTree', scatter: { count: 10, area: [-33, 0, 10, 56], seed: 33, scale: [1.2, 1.8] } },
    { object: 'gardenTree', scatter: { count: 10, area: [6, 34, 60, 8], seed: 34, scale: [1.2, 1.8] } },
  ],
  stations: [
    clusterSeat(-0.78, 1, '重構模組', { object: 'monitor', at: [0, 0.72, 0.83] }, { object: 'mug', at: [0.46, 0.72, 0.52], turn: 20 }, { object: 'succulent', at: [-0.56, 0.72, 0.84] }),
    clusterSeat(0.78, 1, '追查問題', { object: 'monitor', at: [-0.28, 0.72, 0.84], turn: -12 }, { object: 'monitor', at: [0.36, 0.72, 0.83], turn: 14 }, { object: 'papers', at: [-0.52, 0.72, 0.5], turn: -10 }),
    clusterSeat(0.78, -1, '撰寫文件', { object: 'monitor', at: [0, 0.72, 0.83] }, { object: 'bookStack', at: [0.55, 0.72, 0.62], turn: 15 }, { object: 'mug', at: [-0.5, 0.72, 0.55], turn: 200 }),
    clusterSeat(-0.78, -1, '審查程式碼', { object: 'wideMonitor', at: [0, 0.72, 0.84] }, { object: 'succulent', at: [0.6, 0.72, 0.8] }),
    {
      at: [-1.5, 0, -3], turn: 0, pose: 'type', seat: SEAT, activity: '設計介面',
      props: [
        { object: 'desk', at: [0, 0, 0.655] },
        { object: 'officeChair', at: [0, 0, -0.02] },
        { object: 'wideMonitor', at: [0.1, 0.72, 0.85], turn: 4 },
        { object: 'tablet', at: [0, 0.72, 0.46] },
        { object: 'deskLamp', at: [-0.6, 0.72, 0.8], turn: -30 },
        { object: 'bookStack', at: [0.6, 0.72, 0.5], turn: -20 },
      ],
    },
    {
      at: [3.7, 0, 4], turn: 90, pose: 'type', seat: SEAT, activity: '準備簡報',
      props: [{ object: 'woodChair', at: [0, 0.02, -0.02] }, { object: 'laptop', at: [0, 0.72, 0.52] }, { object: 'mug', at: [0.35, 0.72, 0.62] }],
    },
    {
      at: [-6.12, 0, 0.3], turn: 0, pose: 'type', seat: SEAT, activity: '回覆訊息',
      props: [{ object: 'lapTable', at: [0, 0, 0.52] }, { object: 'laptop', at: [0, 0.7125, 0.5] }],
    },
    {
      at: [5, 0, 2.7], turn: 0, pose: 'sit', seat: SEAT, activity: '討論需求',
      props: [{ object: 'woodChair', at: [0, 0.02, -0.02] }, { object: 'papers', at: [0.1, 0.72, 0.55] }],
    },
    {
      at: [-8, 0, 2], turn: 80, pose: 'sit', seat: SEAT, activity: '研讀資料',
      props: [{ object: 'armchair', at: [0, 0, -0.02] }, { object: 'sideTable', at: [0.72, 0, 0] }, { object: 'bookStack', at: [0.72, 0.5125, 0], turn: 30 }],
    },
    {
      at: [-4.2, 0, -3.5], turn: 20, pose: 'stand', activity: '監看服務',
      props: [
        { object: 'standingDesk', at: [0, 0, 0.72] },
        { object: 'monitor', at: [-0.34, 1.0625, 0.88], turn: -10 },
        { object: 'monitor', at: [0.34, 1.0625, 0.88], turn: 10 },
        { object: 'keyboard', at: [0, 1.0625, 0.52] },
      ],
    },
    { at: [-1.1, 0.03, 1.55], turn: 43, pose: 'sit', seat: 0.5, activity: '腦力激盪', props: [{ object: 'pouf' }] },
    { at: [2.1, 0, -5.55], turn: 180, pose: 'stand', activity: '規劃里程碑' },
    { at: [-7.5, 0, -5.3], turn: 180, pose: 'stand', activity: '沖煮咖啡' },
    { at: [-2.8, 0, -5.45], turn: 180, pose: 'stand', activity: '查找參考書' },
  ],
  roam: [
    [-0.9, 2.9, 5.2, 5.4],
    [0.6, -4.5, 6.4, 1],
    [-5.6, 4.6, 5, 2.4],
  ],
  // Couches for a nap; whoever finds them taken sleeps over the desk.
  rests: [{ at: [-8.35, 0.42, -2.5] }, { at: [8.55, 0.435, 0] }],
  mirrors: [{ shape: 'rect', at: [0, 0, 0], size: [18, 13], color: '#a97b4e', kind: 'floor', blur: 0.3 }],
  lamps: [
    { at: [3.3, 2.3, -1.75], to: [3.3, 0, -1.7], angle: 110, color: '#ffd5a3', power: 9, range: 5 },
    { at: [4.9, 2.3, -1.75], to: [4.9, 0, -1.7], angle: 110, color: '#ffd5a3', power: 9, range: 5 },
    { at: [5, 2.3, 4], to: [5, 0, 4.05], angle: 115, color: '#ffd5a3', power: 9, range: 5 },
    { at: [-7.2, 1.6, 0.1], color: '#ffc98a', power: 5, range: 4.5 },
    { at: [-2.05, 1.13, -2.28], to: [-1.8, 0.72, -2.45], angle: 100, color: '#ffcb8c', power: 3, range: 2.5 },
  ],
  particles: [
    { kind: 'dust', color: '#ffeccb', count: 900, size: 0.017, at: [1.5, 2, 0], area: [15, 3.8, 12.4], speed: 0.12 },
    { kind: 'steam', color: '#ffffff', count: 14, size: 0.12, at: [-7.55, 1.3, -5.96], area: [0.2, 0.4, 0.1], speed: 0.3 },
  ],
  style: {
    grade: { exposure: 1.18, temperature: 0.03, contrast: 1.02, saturation: 1.06, shadows: '#56666e', highlights: '#ffecd0', vignette: 0.14 },
    air: { color: '#ffeedb', density: 0.15 },
    effects: { focus: 0.45, rim: { color: '#ffe8c6', strength: 0.4 }, bloom: 0.38 },
  },
  look: {
    noise: 0.55, normal: 0.8, roughness: 0.75, ao: 0.7, sky: 0.75, shadow: 0.22,
    reflection: 0.75, subsurface: 0.6, volumetric: 0.4, motionBlur: 0.15, grade: 0.75, particles: 0.6,
  },
}
