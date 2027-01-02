/*
 * The Japanese room: the habitat's third built-in theme (docs/features/agent-habitat).
 * Data only, like habitat-farm.ts.
 *
 * A tatami room open to its garden at +x, where the afternoon sun is. The walls
 * step aside when the camera looks from behind them. Animals live here, each
 * with a scarf in its agent's colour.
 */
import {
  ball, bloom, box, cone, cushion, drape, eyes, leaves, mesh, pair, pairJoints, petal, pill, r3, RAD, ring,
  rod, say, times, tip, turned, wire,
} from './habitat-build'
import { beastOfRings, type BeastMeasures } from './habitat-ring-bodies'
import type { HabitatTheme, ThemeCharacter, ThemePart, ThemePlacement, ThemeStation, Vec3 } from './habitat-theme'

// ---- Animals: feet at the origin, facing +z, their left at +x; large heads and short legs ----

interface Coat {
  label: string
  coat: string
  /** Muzzle, chest and belly. */
  pale: string
  /** Paws; the coat when absent. */
  paws?: string
  nose?: string
  ears: 'cat' | 'dog' | 'fox' | 'round' | 'long'
  tail: 'thin' | 'curl' | 'brush' | 'puff'
  earTip?: string
  tailTip?: string
  /** Patches, masks and stripes. */
  marks?: ThemePart[]
  speed?: number
  stout?: number
}

function animal({ label, coat, pale, paws = coat, nose = 'noseDark', ears, tail, earTip, tailTip, marks = [], speed = 0.95, stout = 1 }: Coat): ThemeCharacter {
  const w = stout
  const ear: Record<Coat['ears'], ThemePart[]> = {
    cat: [
      ...pair(cone([0.15, 0.17, 0.07], [0.115, 0.79, 0.16], coat, { joint: 'earL', turn: [4, 0, -16] })),
      ...pair(cone([0.09, 0.115, 0.03], [0.113, 0.78, 0.187], 'earPink', { joint: 'earL', turn: [4, 0, -16] })),
    ],
    dog: [
      ...pair(cone([0.155, 0.15, 0.08], [0.12, 0.785, 0.16], coat, { joint: 'earL', turn: [10, 0, -14] })),
      ...pair(cone([0.09, 0.1, 0.03], [0.118, 0.775, 0.194], 'earPink', { joint: 'earL', turn: [10, 0, -14] })),
    ],
    fox: [
      ...pair(cone([0.165, 0.25, 0.08], [0.12, 0.825, 0.15], coat, { joint: 'earL', turn: [2, 0, -15] })),
      ...pair(cone([0.1, 0.17, 0.03], [0.118, 0.805, 0.183], pale, { joint: 'earL', turn: [2, 0, -15] })),
    ],
    round: [
      ...pair(ball([0.13, 0.13, 0.07], [0.135, 0.755, 0.15], earTip ?? coat, { joint: 'earL', turn: [0, 0, -20] })),
      ...pair(ball([0.075, 0.075, 0.03], [0.134, 0.752, 0.181], 'earPink', { joint: 'earL', turn: [0, 0, -20] })),
    ],
    long: [
      ...pair(pill([0.1, 0.36, 0.06], [0.085, 0.88, 0.13], coat, { joint: 'earL', turn: [-10, 0, -10] })),
      ...pair(pill([0.055, 0.28, 0.02], [0.086, 0.88, 0.163], 'earPink', { joint: 'earL', turn: [-10, 0, -10] })),
    ],
  }
  const tails: Record<Coat['tail'], ThemePart[]> = {
    thin: [
      pill([0.07, 0.24, 0.07], [0, 0.36, -0.32], coat, { joint: 'tail', turn: [-34, 0, 0], blend: 0.05 }),
      pill([0.065, 0.22, 0.065], [0, 0.52, -0.38], tailTip ?? coat, { joint: 'tail', turn: [6, 0, 0], blend: 0.05 }),
    ],
    curl: [
      pill([0.12, 0.22, 0.12], [0, 0.42, -0.27], coat, { joint: 'tail', turn: [-14, 0, 0], blend: 0.06 }),
      pill([0.12, 0.18, 0.12], [0, 0.51, -0.21], tailTip ?? coat, { joint: 'tail', turn: [70, 0, 0], blend: 0.06 }),
    ],
    brush: [
      ball([0.15, 0.17, 0.26], [0, 0.31, -0.35], coat, { joint: 'tail', turn: [22, 0, 0], blend: 0.07 }),
      ball([0.17, 0.18, 0.24], [0, 0.38, -0.49], coat, { joint: 'tail', turn: [30, 0, 0], blend: 0.07 }),
      ball([0.12, 0.12, 0.17], [0, 0.46, -0.59], tailTip ?? pale, { joint: 'tail', turn: [30, 0, 0], blend: 0.05 }),
    ],
    puff: [ball([0.14, 0.14, 0.13], [0, 0.33, -0.27], pale, { joint: 'tail', blend: 0.02 })],
  }
  return {
    label, gait: 'quadruped', height: ears === 'long' ? 1.02 : 0.84, speed,
    parts: [
      ball([0.3 * w, 0.29 * w, 0.32], [0, 0.29, 0.07], coat, { blend: 0.08 }),
      ball([0.31 * w, 0.3 * w, 0.34], [0, 0.285, -0.11], coat, { blend: 0.08 }),
      ball([0.2 * w, 0.22, 0.14], [0, 0.28, 0.185], pale, { blend: 0.04 }),
      ball([0.2 * w, 0.14, 0.36], [0, 0.2, -0.03], pale, { blend: 0.04 }),
      pill([0.18, 0.2, 0.18], [0, 0.4, 0.13], coat, { turn: [16, 0, 0], blend: 0.05 }),
      // The scarf: a roll round the neck, a knot and two ends.
      ring(0.27, 0.075, [0, 0.43, 0.135], 'accent', { turn: [16, 0, 0] }),
      ball([0.07, 0.065, 0.06], [0.05, 0.41, 0.265], 'accent'),
      petal([0.085, 0.14, 0.03], [0.075, 0.335, 0.275], 'accent', { turn: [168, 0, 14], round: 0.9 }),
      petal([0.075, 0.12, 0.03], [0.03, 0.34, 0.28], 'accent', { turn: [170, 0, -10], round: 0.9 }),
      ball([0.4, 0.33, 0.33], [0, 0.61, 0.17], coat, { joint: 'head', blend: 0.05 }),
      ...pair(ball([0.17, 0.14, 0.16], [0.085, 0.555, 0.25], pale, { joint: 'head', blend: 0.04 })),
      ball([ears === 'fox' ? 0.11 : 0.13, 0.095, ears === 'fox' ? 0.2 : ears === 'cat' || ears === 'long' ? 0.12 : 0.16], [0, 0.555, 0.325], pale, { joint: 'head', blend: 0.035 }),
      ball([0.045, 0.034, 0.034], [0, 0.59, ears === 'fox' ? 0.425 : ears === 'cat' || ears === 'long' ? 0.384 : 0.402], nose, { joint: 'head' }),
      ...pair(ball([0.055, 0.03, 0.02], [0.128, 0.555, 0.3], 'cheek', { joint: 'head', turn: [0, 38, 0] })),
      ball([0.085, 0.035, 0.09], [0, 0.508, 0.31], pale, { joint: 'jaw' }),
      ...ear[ears],
      ...tails[tail],
      ...pair(pill([0.11, 0.24, 0.115], [0.09, 0.17, 0.12], coat, { joint: 'legFL', blend: 0.04 })),
      ...pair(ball([0.115, 0.08, 0.145], [0.09, 0.04, 0.14], paws, { joint: 'legFL', blend: 0.045 })),
      ...pair(ball([0.15, 0.2, 0.19], [0.095, 0.2, -0.15], coat, { joint: 'legBL', blend: 0.05 })),
      ...pair(ball([0.115, 0.08, 0.15], [0.1, 0.04, -0.13], paws, { joint: 'legBL', blend: 0.045 })),
      ...marks,
    ],
    joints: pairJoints({
      head: { pivot: [0, 0.46, 0.15] },
      jaw: { pivot: [0, 0.52, 0.25], parent: 'head' },
      earL: { pivot: [0.1, 0.72, 0.16], parent: 'head' },
      tail: { pivot: [0, 0.31, -0.25] },
      legFL: { pivot: [0.09, 0.27, 0.12] },
      legBL: { pivot: [0.095, 0.27, -0.14] },
    }),
    eyes: eyes(0.09, 0.625, 0.318, 0.052),
  }
}

const patch = (size: Vec3, at: Vec3, material: string, joint?: string) => ball(size, at, material, { blend: 0.02, ...(joint ? { joint } : {}) })

const coats: Record<string, Coat> = {
  calico: {
    label: '三花貓', coat: 'creamFur', pale: 'whiteFur', ears: 'cat', tail: 'thin', tailTip: 'gingerFur', nose: 'nosePink',
    marks: [
      patch([0.19, 0.17, 0.2], [0.1, 0.7, 0.14], 'gingerFur', 'head'), patch([0.18, 0.16, 0.2], [-0.11, 0.7, 0.13], 'inkFur', 'head'),
      patch([0.19, 0.17, 0.2], [0.09, 0.37, -0.12], 'gingerFur'), patch([0.17, 0.15, 0.17], [-0.09, 0.37, 0], 'inkFur'),
    ],
  },
  shiba: { label: '柴犬', coat: 'gingerFur', pale: 'creamFur', paws: 'creamFur', ears: 'dog', tail: 'curl', tailTip: 'creamFur', marks: pair(patch([0.05, 0.034, 0.034], [0.085, 0.69, 0.3], 'creamFur', 'head')) },
  tanuki: {
    label: '狸貓', coat: 'tanukiFur', pale: 'oatFur', paws: 'inkFur', ears: 'round', earTip: 'inkFur', tail: 'brush', tailTip: 'inkFur', stout: 1.12, speed: 0.8,
    marks: [...pair(ball([0.14, 0.095, 0.08], [0.095, 0.61, 0.285], 'inkFur', { joint: 'head', blend: 0.025, turn: [0, 20, -22] })), ...pair(patch([0.12, 0.06, 0.06], [0.07, 0.695, 0.28], 'oatFur', 'head'))],
  },
  fox: { label: '狐狸', coat: 'foxFur', pale: 'whiteFur', paws: 'inkFur', ears: 'fox', tail: 'brush', speed: 1.05 },
  rabbit: { label: '兔子', coat: 'snowFur', pale: 'whiteFur', nose: 'nosePink', ears: 'long', tail: 'puff', speed: 1 },
  blackCat: { label: '黑貓', coat: 'inkFur', pale: 'inkFur', ears: 'cat', tail: 'thin' },
  mameshiba: { label: '黑柴', coat: 'inkFur', pale: 'creamFur', paws: 'gingerFur', ears: 'dog', tail: 'curl', tailTip: 'creamFur', marks: pair(patch([0.055, 0.038, 0.036], [0.085, 0.69, 0.3], 'gingerFur', 'head')) },
  greyCat: {
    label: '虎斑貓', coat: 'greyFur', pale: 'whiteFur', paws: 'whiteFur', ears: 'cat', tail: 'thin', tailTip: 'charcoalFur', nose: 'nosePink',
    marks: [...[0.045, 0, -0.045].map((x) => patch([0.026, 0.024, 0.13], [x, 0.765, 0.18], 'charcoalFur', 'head')), ...[0.05, -0.05, -0.15].map((z) => patch([0.25, 0.09, 0.05], [0, 0.4, z], 'charcoalFur'))],
  },
}

/** The same animal with a body of rings, on trial beside the melted one (docs/features/habitat-rings). */
function animalOfRings(c: Coat): ThemeCharacter {
  const w = c.stout ?? 1, short = c.ears === 'cat' || c.ears === 'long', tip = c.tailTip ?? c.coat
  const tails: Record<Coat['tail'], BeastMeasures['tail']> = {
    thin: [[0.31, -0.25, 0.085], [0.37, -0.33, 0.075], [0.46, -0.385, 0.07, tip], [0.55, -0.385, 0.068, tip], [0.62, -0.37, 0.046, tip]],
    curl: [[0.35, -0.25, 0.1], [0.41, -0.29, 0.115], [0.48, -0.295, 0.125], [0.535, -0.255, 0.125, tip], [0.53, -0.195, 0.115, tip], [0.5, -0.165, 0.07, tip]],
    brush: [[0.3, -0.25, 0.09], [0.305, -0.32, 0.14], [0.335, -0.41, 0.175], [0.385, -0.49, 0.18], [0.44, -0.555, 0.14, c.tailTip ?? c.pale], [0.49, -0.605, 0.07, c.tailTip ?? c.pale]],
    puff: undefined,
  }
  return beastOfRings(animal(c), {
    coat: c.coat, paws: c.paws, mouth: 'noseDark', muzzled: c.pale, skull: [0.4, 0.335, 0.33, 0.61, 0.165], muzzle: [c.ears === 'fox' ? 0.145 : 0.19, 0.115, 0.56, c.ears === 'fox' ? 0.402 : short ? 0.36 : 0.378],
    trunk: { from: -0.285, to: 0.235, hind: [0.31 * w, 0.3 * w, 0.285], waist: [0.3 * w, 0.29 * w, 0.285], chest: [0.3 * w, 0.29 * w, 0.29] },
    legs: [0.09, 0.12, 0.095, -0.14, 0.98], form: 0.5, brow: 0.3, earTip: c.ears === 'round' ? undefined : c.earTip, tail: tails[c.tail],
  })
}

const characters: HabitatTheme['characters'] = {
  ...Object.fromEntries(Object.entries(coats).map(([name, c]) => [name, animal(c)])),
  ...Object.fromEntries(Object.entries(coats).map(([name, c]) => [`${name}Rings`, animalOfRings(c)])),
}

// ---- The room: 9 by 7 metres round the origin; walls 2.8 high ----

const HIGH = 2.8, DOOR = 2.1

/** A sliding door of wood and paper, 1.12 wide, facing +z. */
const shoji: ThemePart[] = [
  ...pair(box([0.045, DOOR, 0.045], [0.54, DOOR / 2, 0], 'hinoki')),
  box([1.12, 0.05, 0.045], [0, DOOR - 0.025, 0], 'hinoki'),
  box([1.12, 0.06, 0.045], [0, 0.03, 0], 'hinoki'),
  box([1.04, 0.36, 0.022], [0, 0.24, 0], 'cedar'),
  box([1.04, 0.05, 0.045], [0, 0.44, 0], 'hinoki'),
  box([1.04, 1.6, 0.006], [0, 1.255, 0], 'shojiPaper'),
  box([0.018, 1.6, 0.03], [-0.26, 1.255, 0], 'hinoki', { repeat: [times(3, [0.26, 0, 0])] }),
  box([1.04, 0.018, 0.026], [0, 0.7, 0], 'hinoki', { repeat: [times(6, [0, 0.225, 0])] }),
  rod([0.07, 0.012, 0.07], [0.45, 1, 0.024], 'darkCedar', { turn: [90, 0, 0] }),
]

/** The beam over sliding doors, and the plaster above it. */
const header = (long: number): ThemePart[] => [
  box([long, 0.12, 0.13], [0, DOOR + 0.06, 0], 'hinoki', { round: 0.12 }),
  box([long, HIGH - DOOR - 0.2, 0.07], [0, (HIGH + DOOR) / 2 + 0.04, 0], 'plaster'),
  box([long + 0.14, 0.14, 0.16], [0, HIGH, 0], 'hinoki', { round: 0.12 }),
  box([long, 0.035, 0.14], [0, 0.01, 0], 'hinoki'),
]
const wall = (long: number): ThemePart[] => [
  box([long, HIGH, 0.09], [0, HIGH / 2, 0], 'plaster'),
  box([long, 0.14, 0.16], [0, HIGH, 0], 'hinoki'),
  box([long, 0.07, 0.025], [0, 0.05, 0.055], 'hinoki'),
  box([long, 0.05, 0.03], [0, DOOR + 0.06, 0.055], 'hinoki'),
]

/** Blossom on a branch: `n` flowers along the points. */
const sprays = (points: Vec3[], n: number, across: number, colour: string): ThemePart[] => Array.from({ length: n }, (_, i) => {
  const k = ((i + 0.5) / n) * (points.length - 1), j = Math.floor(k), t = k - j
  const at = points[j].map((v, a) => v + (points[Math.min(j + 1, points.length - 1)][a] - v) * t + ((i * (a + 3) * 0.37) % 1 - 0.5) * across * 0.7) as Vec3
  return bloom(at, across * (0.8 + ((i * 0.618) % 1) * 0.4), 5, colour, 'pollen', { lift: 20 + (i % 3) * 14 })
}).flat()

const teacup = (at: Vec3, glaze: string): ThemePart[] => [
  turned([[0.024, 0], [0.027, 0.006], [0.036, 0.03], [0.038, 0.062], [0.034, 0.062], [0.032, 0.02], [0, 0.016]], at, glaze),
  rod([0.066, 0.004, 0.066], [at[0], at[1] + 0.05, at[2]], 'matcha'),
]

const spines = ['bookIndigo', 'bookRust', 'bookMoss', 'linen', 'bookSand']
const books = (from: number, to: number, y: number, z: number, seed: number): ThemePart[] => {
  const out: ThemePart[] = []
  for (let x = from, i = seed; x < to - 0.03; i++) {
    const wide = 0.025 + ((i * 0.618) % 1) * 0.03, tall = 0.2 + ((i * 0.377) % 1) * 0.07
    out.push(box([r3(wide - 0.002), tall, 0.17], [x + wide / 2, y + tall / 2, z], spines[(i * 3) % 5], { round: 0.12, tone: r3(((i * 0.91) % 1) * 0.4 - 0.2) }))
    x += wide
  }
  return out
}

const pot = (across: number, tall: number, glaze: string): ThemePart[] => [
  turned([[across * 0.36, 0], [across * 0.44, tall * 0.35], [across * 0.5, tall * 0.92], [across * 0.5, tall], [across * 0.43, tall], [across * 0.4, tall * 0.8], [0, tall * 0.8]], [0, 0, 0], glaze),
  rod([across * 0.8, 0.02, across * 0.8], [0, tall * 0.82, 0], 'moss'),
]

const zabuton = (cover: string): ThemePart[] => [mesh('zabuton', cover, [0, 0.055, 0]), mesh('zabuton-thread', 'linen', [0, 0.055, 0])]

const futon = (quilt: string): ThemePart[] => [
  cushion([0.98, 0.16, 1.9], [0, 0.1, 0], 'linen', { round: 0.3, folds: 5 }),
  mesh('bed-pillow', 'buckwheat', [0, 0.23, -0.72], { scale: [0.8, 0.95, 0.8] }),
  drape([1.16, 0.2, 1.05], [0, 0.17, 0.5], quilt, { taper: 0.84, folds: 9, round: 0.16 }),
  box([1, 0.03, 0.2], [0, 0.272, 0.06], 'linen', { round: 1 }),
]

const pine = (across: number, tall: number, y: number): ThemePart[] => [
  leaves([across, tall, across * 0.86], [0, y, 0], 'pineLeaf'),
  leaves([across * 0.62, tall * 0.8, across * 0.6], [across * 0.2, y + tall * 0.34, across * 0.06], 'pineLeaf'),
]

/** The pond's surface, from the ground beside it. */
const WATER = -0.04

function koi(x: number, z: number, turn: number, patch: string): ThemePart[] {
  const on = (ahead: number, up: number): Vec3 => [r3(x + Math.sin(turn * RAD) * ahead), WATER + up, r3(z + Math.cos(turn * RAD) * ahead)]
  return [
    ball([0.12, 0.07, 0.46], on(0, 0), 'koiWhite', { turn: [0, turn, 0] }),
    ball([0.105, 0.06, 0.15], on(0.08, 0.012), patch, { turn: [0, turn, 0] }), ball([0.08, 0.05, 0.1], on(-0.1, 0.012), patch, { turn: [0, turn, 0] }),
    petal([0.15, 0.2, 0.02], on(-0.3, 0.004), patch, { turn: tip((turn + 180) % 360, 90) }),
    ...[-1, 1].map((side) => petal([0.07, 0.12, 0.015], [r3(on(0.09, 0)[0] + Math.cos(turn * RAD) * side * 0.09), WATER + 0.002, r3(on(0.09, 0)[2] - Math.sin(turn * RAD) * side * 0.09)], 'koiWhite', { turn: tip((turn + 180 - side * 60 + 360) % 360, 90) })),
  ]
}

const lily = (x: number, z: number, across: number): ThemePart[] => [
  ...bloom([x, WATER + 0.02, z], across, 8, 'plumPetal', 'pollen', { lift: 22, round: 0.35 }), ...bloom([x, WATER + 0.035, z], across * 0.7, 6, 'ricePaper', 'pollen', { lift: 50, round: 0.35 }),
]

const objects: HabitatTheme['objects'] = {
  // Two mats and their cloth edges.
  mats: {
    parts: [
      ...pair(box([0.878, 0.024, 1.768], [0.4435, 0.01, 0], 'rush', { round: 0.2 })),
      ...[-0.872, -0.016, 0.016, 0.872].map((x) => box([0.03, 0.005, 1.768], [x, 0.0225, 0], 'matEdge')),
    ],
  },
  foundation: { parts: [box([9.3, 0.02, 7.3], [0, -0.002, 0], 'darkCedar')] },
  engawa: {
    parts: [
      box([0.17, 0.05, 7.3], [-0.68, 0.005, 0], 'cedar', { round: 0.25, vary: 0.35, repeat: [times(9, [0.176, 0, 0])] }),
      box([0.1, 0.13, 7.34], [0.86, 0, 0], 'darkCedar', { round: 0.3 }),
    ],
  },
  shoji: { parts: shoji },
  // Two doors pushed together at each end of the open side.
  shojiPair: { parts: [...shoji, ...shoji.map((p) => ({ ...p, at: [r3(p.at![0] + 0.14), p.at![1], r3(p.at![2] + 0.055)] as Vec3 }))] },
  header: { parts: header(9.1) },
  headerSide: { parts: header(7.1) },
  // The open side keeps its header light: slats instead of plaster.
  ranma: {
    parts: [
      box([7.1, 0.11, 0.13], [0, DOOR + 0.06, 0], 'hinoki', { round: 0.12 }),
      box([7.24, 0.14, 0.16], [0, HIGH, 0], 'hinoki', { round: 0.12 }),
      box([0.02, HIGH - DOOR - 0.2, 0.03], [-3.45, (HIGH + DOOR) / 2 + 0.03, 0], 'cedar', { repeat: [times(70, [0.1, 0, 0])] }),
      ...[-1.75, 0, 1.75].map((x) => box([0.06, HIGH - DOOR - 0.2, 0.08], [x, (HIGH + DOOR) / 2 + 0.03, 0], 'hinoki')),
    ],
  },
  post: { parts: [box([0.14, HIGH + 0.06, 0.14], [0, HIGH / 2, 0], 'hinoki', { round: 0.14 })], solid: 0.12 },
  wall: { parts: wall(9) },
  wallSide: { parts: wall(2) },
  wallShort: { parts: wall(0.5) },

  // The alcove: a raised board, one crooked post, a scroll and one vase.
  tokonoma: {
    parts: [
      box([2.1, 0.14, 0.86], [0, 0.07, 0.4], 'darkCedar', { round: 0.1 }),
      box([2.02, 0.016, 0.78], [0, 0.148, 0.4], 'cedar', { round: 0.4 }),
      box([2.1, 2.6, 0.02], [0, 1.44, 0.01], 'clayWall'),
      box([2.2, 0.12, 0.1], [0, 2.72, 0.82], 'hinoki', { round: 0.2 }),
      wire([[1.12, 0, 0.8], [1.1, 0.7, 0.83], [1.15, 1.4, 0.79], [1.11, 2.1, 0.82], [1.13, 2.75, 0.81]], 0.15, 'barkPost'),
      // The scroll.
      box([0.6, 1.55, 0.008], [-0.1, 1.2, 0.03], 'brocade'),
      box([0.44, 1.02, 0.01], [-0.1, 1.18, 0.032], 'ricePaper'),
      say('日日是好日', [0.3, 0.92], [-0.1, 1.18, 0.0395], 'sumi'),
      box([0.05, 0.05, 0.004], [0.07, 0.75, 0.038], 'vermilion'),
      rod([0.04, 0.72, 0.04], [-0.1, 0.42, 0.045], 'darkCedar', { turn: [0, 0, 90] }),
      rod([0.026, 0.68, 0.026], [-0.1, 1.98, 0.04], 'darkCedar', { turn: [0, 0, 90] }),
      wire([[-0.4, 1.99, 0.04], [-0.1, 2.1, 0.035], [0.2, 1.99, 0.04]], 0.01, 'vermilion'),
    ],
  },
  ikebana: {
    parts: [
      box([0.42, 0.03, 0.3], [0, 0.015, 0], 'darkCedar', { round: 0.6 }),
      mesh('vase', 'celadon', [0, 0.03, 0]),
      wire([[0, 0.28, 0], [0.05, 0.5, 0.03], [0.22, 0.72, 0.05], [0.28, 0.98, 0.04]], 0.018, 'barkPost', { taper: 0.4 }),
      wire([[0.05, 0.5, 0.03], [-0.1, 0.66, 0.05], [-0.24, 0.74, 0.1]], 0.012, 'barkPost', { taper: 0.4 }),
      wire([[0.21, 0.72, 0.05], [0.38, 0.78, 0.1], [0.5, 0.76, 0.14]], 0.01, 'barkPost', { taper: 0.4 }),
      ...sprays([[0.12, 0.62, 0.05], [0.24, 0.78, 0.06], [0.28, 1, 0.05]], 7, 0.085, 'plumPetal'),
      ...sprays([[-0.06, 0.62, 0.05], [-0.24, 0.75, 0.1]], 4, 0.085, 'plumPetal'),
      ...sprays([[0.34, 0.77, 0.1], [0.5, 0.77, 0.14]], 4, 0.08, 'plumPetal'),
      ...[0, 1, 2, 3, 4].map((i) => petal([0.05, 0.3, 0.1], [Math.sin(i * 2.4) * 0.06, 0.42, Math.cos(i * 2.4) * 0.06 + 0.02], 'youngLeaf', { turn: tip(i * 137, 28), round: 0.1 })),
    ],
  },

  // Staggered shelves beside the alcove.
  chigaidana: {
    parts: [
      box([1.75, 0.55, 0.5], [0, 0.275, 0.27], 'cedar', { round: 0.05 }),
      box([0.83, 0.47, 0.02], [-0.43, 0.275, 0.525], 'goldLeaf', { repeat: [times(2, [0.86, 0, 0])] }),
      rod([0.06, 0.012, 0.06], [-0.12, 0.29, 0.538], 'iron', { turn: [90, 0, 0], repeat: [times(2, [0.24, 0, 0])] }),
      box([1.05, 0.035, 0.34], [-0.35, 1.05, 0.19], 'hinoki', { round: 0.2 }),
      box([1.05, 0.035, 0.34], [0.35, 1.4, 0.19], 'hinoki', { round: 0.2 }),
      box([0.035, 0.32, 0.03], [0.16, 1.225, 0.33], 'hinoki'),
      // A lucky cat, a tea caddy, bowls and a small stack of books.
      ball([0.16, 0.17, 0.14], [-0.6, 0.64, 0.3], 'porcelain', { blend: 0.03 }),
      ball([0.16, 0.13, 0.14], [-0.6, 0.76, 0.31], 'porcelain', { blend: 0.03 }),
      ...pair(cone([0.045, 0.05, 0.03], [0.045, 0.83, 0.31], 'porcelain')).map((p) => ({ ...p, at: [r3(p.at![0] - 0.6), p.at![1], p.at![2]] as Vec3 })),
      pill([0.045, 0.14, 0.045], [-0.51, 0.77, 0.33], 'porcelain', { blend: 0.02 }),
      ring(0.13, 0.02, [-0.6, 0.705, 0.315], 'vermilion'),
      ball([0.03, 0.03, 0.03], [-0.6, 0.69, 0.378], 'brass'),
      ...[-0.628, -0.572].map((x) => ball([0.014, 0.02, 0.01], [x, 0.77, 0.378], 'sumi')),
      rod([0.11, 0.14, 0.11], [-0.7, 1.137, 0.2], 'bookIndigo'), rod([0.114, 0.04, 0.114], [-0.7, 1.195, 0.2], 'darkCedar'),
      turned([[0.04, 0], [0.09, 0.04], [0.1, 0.09], [0.092, 0.09], [0, 0.03]], [-0.42, 1.068, 0.2], 'raku'),
      turned([[0.04, 0], [0.085, 0.035], [0.095, 0.08], [0.087, 0.08], [0, 0.03]], [-0.15, 1.068, 0.2], 'celadon'),
      ...books(0.25, 0.68, 1.418, 0.19, 3),
      turned([[0.05, 0], [0.085, 0.06], [0.06, 0.14], [0.03, 0.17], [0.036, 0.19], [0, 0.17]], [0.02, 1.418, 0.2], 'indigoGlaze'),
      ...[0, 1, 2].map((i) => box([0.3, 0.035, 0.21], [0.5, 0.57 + i * 0.036, 0.3], spines[i], { round: 0.15, turn: [0, i * 9 - 8, 0] })),
    ],
    solid: 0.55,
  },

  // A round window with its lattice; the paper lets the garden's light in.
  moonWindow: {
    parts: [
      pane([1.42, 1.42, 0.02], [0, 1.4, 0.05], 'shojiPaper'),
      ring(1.5, 0.07, [0, 1.4, 0.06], 'darkCedar', { turn: [90, 0, 0] }),
      ...[-0.42, -0.14, 0.14, 0.42].map((x) => box([0.022, 2 * Math.sqrt(0.5 - x * x), 0.025], [x, 1.4, 0.075], 'darkCedar')),
      ...[-0.42, -0.14, 0.14, 0.42].map((y) => box([2 * Math.sqrt(0.5 - y * y), 0.022, 0.025], [0, 1.4 + y, 0.075], 'darkCedar')),
      // The shadow of bamboo on it.
      ...[0, 1, 2, 3, 4, 5].map((i) => petal([0.045, 0.3, 0.004], [-0.28 + i * 0.1, 1.18 + (i % 3) * 0.17, 0.064], 'paperShade', { turn: [0, 0, 130 + (i % 3) * 26], round: 0.1 })),
    ],
  },
  tansu: {
    parts: [
      box([1.3, 1, 0.48], [0, 0.52, 0.25], 'darkCedar', { round: 0.06 }),
      box([0.6, 0.27, 0.02], [-0.315, 0.2, 0.495], 'cedar', { round: 0.3, vary: 0.2, repeat: [times(2, [0.63, 0, 0]), times(3, [0, 0.305, 0])] }),
      wire([[-0.38, 0.22, 0.51], [-0.36, 0.19, 0.54], [-0.27, 0.19, 0.54], [-0.25, 0.22, 0.51]], 0.012, 'iron', { repeat: [times(2, [0.63, 0, 0]), times(3, [0, 0.305, 0])] }),
      ...pair(box([0.05, 1.01, 0.012], [0.63, 0.52, 0.492], 'iron')),
      // A gramophone's quieter cousin: the radio, and a potted fern beside it.
      box([0.36, 0.22, 0.17], [-0.3, 1.13, 0.24], 'cedar', { round: 0.3 }),
      box([0.2, 0.15, 0.01], [-0.36, 1.13, 0.328], 'linen', { round: 0.2 }),
      ...[1.165, 1.09].map((y) => rod([0.045, 0.02, 0.045], [-0.18, y, 0.33], 'brass', { turn: [90, 0, 0] })),
    ],
    solid: 0.6,
  },
  fern: {
    parts: [
      ...pot(0.2, 0.17, 'indigoGlaze'),
      ...Array.from({ length: 16 }, (_, i) => petal([0.07, 0.3 + (i % 3) * 0.05, 0.14], [Math.sin(i * 2.4) * 0.1, 0.25, Math.cos(i * 2.4) * 0.1], 'youngLeaf', { turn: tip(i * 137.5, 24 + (i % 4) * 14), round: 0.15 })),
    ],
  },

  // The left wall: painted sliding doors, hills and a red sun over gold.
  fusuma: {
    parts: [
      box([4.5, DOOR - 0.04, 0.03], [0, DOOR / 2, 0], 'goldPaper'),
      ...[-2.25, -1.125, 0, 1.125, 2.25].map((x) => box([0.045, DOOR, 0.05], [x, DOOR / 2, 0.004], 'sumiFrame')),
      box([4.5, 0.045, 0.05], [0, DOOR - 0.02, 0.004], 'sumiFrame'), box([4.5, 0.045, 0.05], [0, 0.03, 0.004], 'sumiFrame'),
      rod([0.56, 0.004, 0.56], [1.2, 1.45, 0.018], 'vermilion', { turn: [90, 0, 0] }),
      ...([[-1.35, 1.9, 0.98, 'hillFar'], [0.2, 1.5, 0.8, 'hillFar'], [1.65, 1.15, 0.7, 'hillFar'], [-0.55, 1.7, 0.66, 'hillNear'], [0.95, 2.1, 0.52, 'hillNear'], [-1.75, 0.95, 0.5, 'hillNear']] as [number, number, number, string][])
        .map(([x, wide, tall, colour], i) => box([wide, tall, 0.003], [x, 0.05 + tall / 2, r3(0.019 + i * 0.0012)], colour, { taper: 0.12 })),
      ...[-0.9, 0.35, 1.7].map((x, i) => pill([0.8, 0.05, 0.003], [x, 1.02 + (i % 2) * 0.24, 0.028], 'ricePaper')),
      rod([0.08, 0.01, 0.08], [-1.23, 0.98, 0.025], 'iron', { turn: [90, 0, 0] }), rod([0.08, 0.01, 0.08], [1.02, 0.98, 0.03], 'iron', { turn: [90, 0, 0] }),
    ],
  },

  // The warm table: a quilt over it, a board on the quilt.
  kotatsu: {
    parts: [
      cushion([2.15, 0.05, 2.15], [0, 0.03, 0], 'quiltUnder', { round: 0.25, folds: 6 }),
      drape([1.92, 0.34, 1.92], [0, 0.19, 0], 'quilt', { taper: 0.64, folds: 13, round: 0.14 }),
      box([1.24, 0.045, 1.24], [0, 0.385, 0], 'cedar', { round: 0.5 }),
      box([1.1, 0.006, 1.1], [0, 0.4085, 0], 'hinoki'),
      // Oranges in a bowl, tea, crackers.
      turned([[0.06, 0], [0.07, 0.015], [0.15, 0.05], [0.17, 0.09], [0.16, 0.09], [0.13, 0.055], [0, 0.03]], [0, 0.41, 0], 'raku'),
      ...([[-0.055, 0.075, 0.03], [0.06, 0.075, 0.035], [0, 0.075, -0.06], [0.005, 0.135, 0]] as Vec3[]).flatMap(([x, y, z]) => [
        mesh('mikan', 'mikan', [x, 0.367 + y, z], { turn: [x * 180, x * 2000, z * 180] }), petal([0.02, 0.035, 0.01], [x + 0.01, 0.41 + y + 0.05, z], 'youngLeaf', { turn: [60, 40, 0] }),
      ]),
      mesh('teapot', 'indigoGlaze', [0.36, 0.41, -0.34]),
      wire([[0.3, 0.53, -0.34], [0.3, 0.6, -0.34], [0.36, 0.635, -0.34], [0.42, 0.6, -0.34], [0.42, 0.53, -0.34]], 0.012, 'cedar'),
      ...teacup([0.4, 0.41, 0.3], 'porcelain'), ...teacup([-0.42, 0.41, -0.3], 'raku'), ...teacup([-0.3, 0.41, 0.44], 'porcelain'),
    ],
    solid: 0.9,
  },
  zabutonRed: { parts: zabuton('azuki') },
  zabutonBlue: { parts: zabuton('indigoCloth') },
  zabutonGreen: { parts: zabuton('mossCloth') },
  futonBlue: { parts: futon('indigoCloth') },
  futonRose: { parts: futon('quilt') },
  futonStack: { parts: [mesh('futon-fold', 'linen'), mesh('futon-fold', 'indigoCloth', [0, 0.235, 0], { turn: [0, 180, 0], scale: [0.97, 0.94, 0.97] }), mesh('bed-pillow', 'azuki', [0.05, 0.5, 0], { scale: [0.9, 1, 0.9], turn: [0, 7, 0] })], solid: 0.5 },

  lowDesk: {
    parts: [
      box([1.1, 0.04, 0.5], [0, 0.3, 0], 'cedar', { round: 0.4 }),
      ...pair(box([0.04, 0.28, 0.42], [0.48, 0.14, 0], 'cedar', { round: 0.2 })),
      box([0.92, 0.05, 0.03], [0, 0.22, -0.18], 'cedar'),
    ],
    solid: 0.4,
  },
  laptop: {
    parts: [
      box([0.34, 0.014, 0.23], [0, 0.008, 0], 'silver', { round: 0.8 }), box([0.29, 0.002, 0.1], [0, 0.0155, 0.02], 'sumi'),
      box([0.34, 0.22, 0.01], [0, 0.118, 0.145], 'silver', { turn: [14, 0, 0], round: 0.8 }), box([0.31, 0.19, 0.002], [0, 0.12, 0.139], 'screen', { turn: [14, 0, 0] }),
    ],
  },
  // Paper under a weight, an inkstone and brushes on their rest.
  calligraphy: {
    parts: [
      box([0.42, 0.006, 0.34], [0, 0.003, 0], 'mossCloth'), box([0.26, 0.004, 0.32], [0, 0.008, 0], 'ricePaper'),
      say('和', [0.2, 0.2], [0, 0.0115, 0.02], 'sumi', { turn: [90, 0, 180] }),
      box([0.26, 0.014, 0.025], [0, 0.017, 0.14], 'iron'),
      box([0.11, 0.03, 0.17], [-0.34, 0.015, 0], 'inkstone', { round: 0.3 }), box([0.08, 0.004, 0.09], [-0.34, 0.03, 0.02], 'sumi'),
      rod([0.014, 0.2, 0.014], [0.3, 0.03, 0.02], 'bamboo', { turn: [84, 12, 0] }), rod([0.014, 0.2, 0.014], [0.35, 0.03, 0.02], 'cedar', { turn: [84, -4, 0] }),
      box([0.12, 0.02, 0.02], [0.32, 0.012, -0.03], 'porcelain', { round: 1 }),
    ],
  },
  scrolls: {
    parts: [
      turned([[0.1, 0], [0.13, 0.1], [0.14, 0.32], [0.13, 0.32], [0.1, 0.05], [0, 0.04]], [0, 0, 0], 'raku'),
      ...[0, 1, 2, 3, 4].map((i) => rod([0.045, 0.5 + (i % 3) * 0.06, 0.045], [Math.sin(i * 1.3) * 0.06, 0.38, Math.cos(i * 1.3) * 0.06], i % 2 ? 'ricePaper' : 'brocade', { turn: tip(i * 74, 9) })),
    ],
  },

  // The hearth for tea: kettle over embers in a sunk frame.
  hearth: {
    parts: [
      box([0.62, 0.05, 0.62], [0, 0.015, 0], 'sumiFrame', { round: 0.3 }), box([0.5, 0.012, 0.5], [0, 0.036, 0], 'ash'),
      ...[0, 1, 2, 3, 4].map((i) => ball([0.07, 0.05, 0.06], [Math.sin(i * 1.26) * 0.08, 0.055, Math.cos(i * 1.26) * 0.08], i % 2 ? 'ember' : 'inkstone')),
      ...[0, 120, 240].map((a) => rod([0.014, 0.11, 0.014], [Math.sin(a * RAD) * 0.12, 0.09, Math.cos(a * RAD) * 0.12], 'iron')),
      mesh('kettle', 'iron', [0, 0.13, 0]), ball([0.026, 0.024, 0.026], [0, 0.375, 0], 'brass'),
    ],
    solid: 0.4,
  },
  teaTray: {
    parts: [
      box([0.42, 0.02, 0.3], [0, 0.01, 0], 'darkCedar', { round: 0.6 }), ...pair(box([0.02, 0.035, 0.3], [0.2, 0.025, 0], 'darkCedar', { round: 0.5 })),
      mesh('tea-bowl', 'raku', [-0.09, 0.02, 0.03]), rod([0.108, 0.004, 0.108], [-0.09, 0.075, 0.03], 'matcha'),
      // The whisk.
      rod([0.024, 0.05, 0.024], [0.03, 0.045, -0.05], 'bamboo'), rod([0.05, 0.05, 0.05], [0.03, 0.09, -0.05], 'bamboo', { taper: 1.5 }),
      ...[0, 1, 2].map((i) => ball([0.045, 0.036, 0.045], [0.11 + (i % 2) * 0.03, 0.036 + (i === 2 ? 0.028 : 0), 0.02 + i * 0.026], ['plumPetal', 'ricePaper', 'youngLeaf'][i])),
    ],
  },
  flowerTray: {
    parts: [
      box([0.5, 0.012, 0.36], [0, 0.006, 0], 'linen'),
      ...[0, 1, 2, 3].flatMap((i) => [
        wire([[-0.2 + i * 0.03, 0.02, -0.12 + i * 0.07], [0, 0.03, -0.1 + i * 0.07], [0.2, 0.025, -0.13 + i * 0.075]], 0.009, 'youngLeaf'),
        ...bloom([0.2, 0.03, -0.13 + i * 0.075], 0.08, 6, i % 2 ? 'plumPetal' : 'camellia', 'pollen', { lift: 35 }),
      ]),
      turned([[0.08, 0], [0.13, 0.03], [0.14, 0.07], [0.13, 0.07], [0, 0.02]], [-0.36, 0, 0], 'celadon'),
    ],
  },

  // Paper lanterns: a floor lamp in its frame, and the ribbed globe from the ceiling.
  andon: {
    parts: [
      box([0.24, 0.5, 0.24], [0, 0.36, 0], 'lampPaper', { round: 0.1 }),
      ...[45, 135, 225, 315].map((a) => box([0.022, 0.72, 0.022], [Math.sin(a * RAD) * 0.185, 0.36, Math.cos(a * RAD) * 0.185], 'darkCedar')),
      ...[0.1, 0.36, 0.62].flatMap((y) => [0, 90].flatMap((a) => pair(box([0.016, 0.016, 0.25], [0.131, y, 0], 'darkCedar')).map((p) => ({ ...p, at: a ? [0, y, p.at![0]] as Vec3 : p.at, turn: [0, a, 0] as Vec3 })))),
      rod([0.34, 0.03, 0.34], [0, 0.02, 0], 'darkCedar'),
    ],
    solid: 0.2,
  },
  paperMoon: {
    parts: [
      ...Array.from({ length: 11 }, (_, i) => {
        const y = (i - 5) * 0.052, r = Math.sqrt(1 - (y / 0.33) ** 2) * 0.36
        return ring(r * 2, 0.056, [0, 1.98 + y, 0], 'lampPaper', { tube: r3(0.056 / (r * 2 - 0.056)) })
      }),
      ball([0.6, 0.5, 0.6], [0, 1.98, 0], 'lampPaper'),
      rod([0.012, 0.62, 0.012], [0, 2.56, 0], 'sumi'), ring(0.24, 0.02, [0, 2.29, 0], 'darkCedar'), ring(0.24, 0.02, [0, 1.67, 0], 'darkCedar'),
    ],
  },
  windBell: {
    parts: [
      wire([[0, 0.42, 0], [0, 0.32, 0]], 0.006, 'sumi'), turned([[0, 0.1], [0.04, 0.095], [0.062, 0.06], [0.06, 0.0], [0.052, 0], [0.054, 0.055], [0, 0.085]], [0, 0.22, 0], 'bellGlass'),
      ball([0.018, 0.018, 0.018], [0, 0.23, 0], 'vermilion'), box([0.05, 0.17, 0.002], [0, 0.08, 0], 'ricePaper'), wire([[0, 0.24, 0], [0, 0.16, 0]], 0.003, 'sumi'),
    ],
    sway: 0.2,
  },
  blind: {
    parts: [
      box([1.6, 0.012, 0.012], [0, 2.1, 0], 'bamboo', { vary: 0.3, repeat: [times(44, [0, -0.021, 0])] }),
      ...[-0.6, 0, 0.6].map((x) => box([0.03, 0.94, 0.004], [x, 1.65, 0.01], 'mossCloth')),
      rod([0.05, 1.62, 0.05], [0, 1.17, 0], 'bamboo', { turn: [0, 0, 90] }),
    ],
  },
  basket: {
    parts: [
      ...Array.from({ length: 7 }, (_, i) => ring(0.34 + Math.sin((i / 6) * Math.PI) * 0.07, 0.035, [0, 0.03 + i * 0.03, 0], 'bamboo', { tone: i % 2 ? 0.15 : -0.12 })),
      rod([0.32, 0.02, 0.32], [0, 0.02, 0], 'bamboo'),
      ball([0.16, 0.15, 0.16], [-0.06, 0.2, 0.03], 'azuki'), ball([0.14, 0.14, 0.14], [0.08, 0.2, -0.04], 'mossCloth'), ball([0.12, 0.12, 0.12], [0.03, 0.28, 0.06], 'linen'),
      ...pair(rod([0.012, 0.36, 0.012], [0.04, 0.33, 0], 'cedar', { turn: [12, 0, 24] })),
    ],
  },

  // ---- The garden ----
  gravel: {
    // Raked lines, and rings round where the stones stand.
    parts: [box([0.045, 0.02, 7.2], [-1.5, 0.012, 0], 'sand', { round: 1, repeat: [times(38, [0.08, 0, 0])] })],
  },
  gravelRings: { parts: [0, 1, 2, 3, 4].map((i) => ring(1.0 + i * 0.17, 0.05, [0, 0.022, 0], 'sand')) },
  mossIsle: {
    parts: [
      ball([1.35, 0.26, 1.05], [0, 0.02, 0], 'moss', { blend: 0.12 }), ball([0.8, 0.24, 0.8], [0.32, 0.04, 0.24], 'moss', { blend: 0.12 }),
    ],
  },
  rockTall: { parts: [mesh('boulder-tall', 'rock', [0, 0.36, 0], { turn: [0, 20, 8] }), mesh('boulder', 'rock', [0.36, 0.14, 0.14], { scale: [0.72, 1.05, 0.82], turn: [0, 70, 0] })], solid: 0.45 },
  rockLow: { parts: [mesh('boulder', 'rock', [0, 0.12, 0])], solid: 0.4 },
  stepStone: { parts: [mesh('boulder-flat', 'stepRock', [0, 0.02, 0])] },
  stoneLantern: {
    parts: [
      mesh('stone-lantern', 'lanternStone'), box([0.25, 0.23, 0.25], [0, 0.93, 0], 'lampPaper'),
    ],
    solid: 0.35,
  },
  // Water runs through bamboo into a stone basin.
  basin: {
    parts: [
      mesh('basin', 'lanternStone'), rod([0.49, 0.03, 0.45], [0, 0.428, 0], 'basinWater'),
      rod([0.07, 0.85, 0.07], [-0.5, 0.42, 0], 'bamboo'), rod([0.055, 0.62, 0.055], [-0.24, 0.8, 0], 'bamboo', { turn: [0, 0, 76] }), ring(0.075, 0.016, [-0.5, 0.55, 0], 'bamboo', { tone: -0.4 }),
      wire([[0.03, 0.73, 0], [0.06, 0.62, 0], [0.07, 0.48, 0]], 0.016, 'basinWater'),
      wire([[0.3, 0.5, 0.05], [0.05, 0.52, 0.14], [-0.3, 0.53, 0.24]], 0.016, 'bamboo'), rod([0.08, 0.07, 0.08], [0.3, 0.52, 0.05], 'bamboo', { tone: 0.2 }),
      ...pine(0.5, 0.3, 0.12).map((p) => ({ ...p, at: [r3(p.at![0] + 0.55), p.at![1], r3(p.at![2] - 0.35)] as Vec3, material: 'fernLeaf' })),
    ],
    solid: 0.55,
  },
  bambooFence: {
    parts: [
      rod([0.05, 1.5, 0.05], [-0.96, 0.75, 0], 'bamboo', { vary: 0.6, repeat: [times(34, [0.058, 0, 0])] }),
      ...[0.35, 0.8, 1.25].flatMap((y) => [0.035, -0.035].map((z) => rod([0.045, 2, 0.045], [0, y, z], 'bamboo', { turn: [0, 0, 90], tone: -0.25 }))),
      ...[0.35, 0.8, 1.25].map((y) => box([0.025, 0.06, 0.13], [-0.7, y, 0], 'sumi', { round: 0.8, repeat: [times(4, [0.47, 0, 0])] })),
    ],
  },
  bambooGrove: {
    parts: [
      ...([[0, 0, 5.2], [0.34, 0.2, 4.6], [-0.3, 0.26, 4.9], [0.12, -0.34, 5.5], [-0.42, -0.2, 4.3]] as Vec3[]).flatMap(([x, z, tall], i) => [
        rod([0.085, tall, 0.085], [x, tall / 2, z], 'bambooGreen', { taper: 0.6, tone: r3((i % 3) * 0.16 - 0.16) }),
        ring(0.1, 0.018, [x, 0.45, z], 'bambooGreen', { tone: 0.35, repeat: [times(8, [0, 0.42, 0])] }),
        ...[0.62, 0.76, 0.9].map((k, j) => leaves([1.1 - j * 0.16, 0.6, 1.0 - j * 0.16], [x + Math.sin(i * 2 + j * 2) * 0.34, tall * k, z + Math.cos(i * 2 + j * 2) * 0.34], 'bambooLeaf')),
      ]),
    ],
    solid: 0.6, sway: 0.16,
  },
  maple: {
    parts: [
      wire([[0, -0.1, 0], [0.08, 0.7, 0.04], [-0.12, 1.4, 0.1], [0.1, 2.1, 0]], 0.2, 'barkPost', { taper: 0.55 }),
      wire([[-0.08, 1.3, 0.08], [-0.6, 1.8, 0.2], [-1.1, 2.1, 0.15]], 0.09, 'barkPost', { taper: 0.4 }), wire([[0, 1.6, 0.06], [0.55, 2, -0.2], [1.05, 2.3, -0.3]], 0.09, 'barkPost', { taper: 0.4 }), wire([[-0.05, 1.5, 0.05], [0.1, 2, 0.6], [0.05, 2.3, 1]], 0.08, 'barkPost', { taper: 0.4 }),
      ...([[0, 2.75, 0, 1.7, 0.8], [-1.05, 2.3, 0.15, 1.35, 0.55], [1.05, 2.45, -0.3, 1.4, 0.55], [0.05, 2.45, 0.95, 1.3, 0.5], [-0.25, 2.5, -0.85, 1.3, 0.55]] as number[][]).map(([x, y, z, wide, tall], i) => leaves([wide, tall, wide], [x, y, z], i % 2 ? 'mapleRed' : 'mapleOrange')),
    ],
    solid: 0.35, sway: 0.12,
  },
  gardenPine: {
    parts: [
      wire([[0, -0.1, 0], [0.25, 0.5, 0.1], [-0.1, 1.05, 0], [0.3, 1.6, -0.1], [0.12, 2.1, 0]], 0.19, 'barkPost', { taper: 0.5 }),
      wire([[0.1, 0.75, 0.05], [0.6, 0.95, 0.2], [1, 1.0, 0.3]], 0.08, 'barkPost', { taper: 0.5 }), wire([[0, 1.1, 0], [-0.5, 1.4, -0.1], [-0.9, 1.45, -0.1]], 0.08, 'barkPost', { taper: 0.5 }),
      ...([[1, 1.1, 0.3, 1.05], [-0.95, 1.56, -0.1, 1.15], [0.15, 2.25, 0, 1.3], [0.5, 1.72, -0.35, 0.8]] as number[][]).flatMap(([x, y, z, wide]) => pine(wide, wide * 0.36, y).map((p) => ({ ...p, at: [r3(p.at![0] + x), p.at![1], r3(p.at![2] + z)] as Vec3 }))),
    ],
    solid: 0.4,
  },
  azalea: {
    parts: [
      leaves([1, 0.62, 0.9], [0, 0.27, 0], 'hedgeLeaf'), leaves([0.94, 0.5, 0.84], [0, 0.37, 0], 'azaleaBloom'),
    ],
    solid: 0.4,
  },
  shrub: { parts: [leaves([1.05, 0.7, 0.95], [0, 0.28, 0], 'hedgeLeaf')], solid: 0.4 },
  iris: {
    parts: [0, 1, 2].flatMap((k) => {
      const x = Math.sin(k * 2.1) * 0.13, z = Math.cos(k * 2.1) * 0.13
      return [
        ...[0, 1, 2, 3].map((i) => petal([0.045, 0.5 + (i % 2) * 0.12, 0.08], [x + Math.sin(i * 1.6) * 0.05, 0.27, z + Math.cos(i * 1.6) * 0.05], 'youngLeaf', { turn: tip(i * 92 + k * 30, 12), round: 0 })),
        wire([[x, 0, z], [x * 1.1, 0.3, z], [x * 1.2, 0.58, z * 1.1]], 0.014, 'youngLeaf'),
        ...bloom([r3(x * 1.2), 0.58, r3(z * 1.1)], 0.17, 6, 'irisPetal', 'pollen', { lift: 28, round: 0.6 }),
      ]
    }),
    sway: 0.3,
  },
  // Stands on the bank and reaches over the water: a height counts from the ground, which is sunk under a pond.
  pondLife: {
    parts: [
      ...koi(1.55, -0.45, 50, 'koiRed'), ...koi(2.35, 0.55, 205, 'koiRed'), ...koi(2.75, -0.4, 115, 'koiWhite'), ...koi(1.4, 0.55, 290, 'koiRed'), ...koi(2.25, -0.02, 150, 'mikan'),
      ...lily(3.15, 0.35, 0.26), ...lily(2.75, 0.85, 0.2), ...lily(1.1, -0.75, 0.2),
      ...([[3.45, 0.62, 0.4], [3.0, 0.72, 0.3], [2.9, 0.15, 0.34], [1.3, -0.95, 0.32], [0.95, -0.5, 0.26]] as Vec3[]).map(([x, z, wide]) => rod([wide, 0.014, wide], [x, WATER + 0.008, z], 'hedgeLeaf')),
    ],
  },
  pondStone: { parts: [mesh('boulder', 'rock', [0, 0.03, 0], { scale: [0.7, 0.85, 0.8], turn: [0, 140, 0] })], solid: 0.2 },
  rake: {
    parts: [
      rod([0.032, 1.25, 0.032], [0, 0.62, 0.16], 'bamboo', { turn: [14, 0, 0] }), box([0.42, 0.04, 0.05], [0, 0.07, 0.02], 'cedar'), box([0.02, 0.09, 0.02], [-0.18, 0.045, 0.02], 'cedar', { repeat: [times(7, [0.06, 0, 0])] }),
    ],
  },
  feedBowl: { parts: [mesh('tea-bowl', 'raku', [0, 0, 0], { scale: [1.6, 1, 1.6] }), rod([0.172, 0.01, 0.172], [0, 0.056, 0], 'cedar')] },
}

/** A round pane facing +z. */
function pane([wide, tall, thick]: Vec3, at: Vec3, material: string): ThemePart {
  return rod([wide, thick, tall], at, material, { turn: [90, 0, 0] })
}

// ---- Where things stand ----

const FRONT = 0, RIGHT = 90, BACK = 180, LEFT = 270
const HALF_X = 4.5, HALF_Z = 3.5

const walls: ThemePlacement[] = [
  // Front: eight paper doors.
  ...Array.from({ length: 8 }, (_, i) => ({ object: 'shoji', at: [r3(-3.94 + i * 1.125), 0, HALF_Z + (i % 2 ? 0.03 : -0.03)] as Vec3, turn: 180, cutaway: FRONT })),
  { object: 'header', at: [0, 0, HALF_Z], cutaway: FRONT },
  // Right: open to the garden, doors pushed to its ends.
  { object: 'shojiPair', at: [HALF_X, 0, -2.86], turn: -90, cutaway: RIGHT },
  { object: 'shojiPair', at: [HALF_X, 0, 2.72], turn: -90, cutaway: RIGHT },
  { object: 'ranma', at: [HALF_X, 0, 0], turn: -90, cutaway: RIGHT },
  { object: 'blind', at: [HALF_X + 0.12, 0, -1.1], turn: 90, cutaway: RIGHT },
  { object: 'windBell', at: [HALF_X + 0.25, 1.66, 1.2], cutaway: RIGHT },
  // Back: plaster with the alcove, the shelves, the round window and the chest.
  { object: 'wall', at: [0, 0, -HALF_Z], cutaway: BACK },
  { object: 'tokonoma', at: [-3.3, 0, -3.43], cutaway: BACK },
  { object: 'ikebana', at: [-3.95, 0.155, -2.98], cutaway: BACK },
  { object: 'chigaidana', at: [-1.15, 0, -3.43], cutaway: BACK },
  { object: 'moonWindow', at: [1.35, 0, -3.44], cutaway: BACK },
  { object: 'tansu', at: [3.35, 0, -3.43], cutaway: BACK },
  { object: 'fern', at: [3.75, 1.02, -3.17], cutaway: BACK },
  // Left: painted doors, then wall.
  { object: 'fusuma', at: [-HALF_X, 0, 0.75], turn: 90, cutaway: LEFT },
  { object: 'wallSide', at: [-HALF_X, 0, -2.5], turn: 90, cutaway: LEFT },
  { object: 'wallShort', at: [-HALF_X, 0, 3.25], turn: 90, cutaway: LEFT },
  { object: 'headerSide', at: [r3(-HALF_X - 0.005), 0, 0], turn: 90, cutaway: LEFT },
]

const stations: ThemeStation[] = [
  { at: [-0.7, 0.02, 1.75], turn: 180, seat: 0.1, pose: 'type', activity: '重構模組', props: [{ object: 'zabutonRed' }, { object: 'laptop', at: [0, 0.4, 0.72] }] },
  { at: [-0.7, 0.02, -1.15], turn: 0, seat: 0.1, pose: 'type', activity: '追查問題', props: [{ object: 'zabutonBlue' }, { object: 'laptop', at: [0, 0.4, 0.72] }] },
  { at: [0.75, 0.02, 0.3], turn: -90, seat: 0.1, pose: 'type', activity: '審查程式碼', props: [{ object: 'zabutonGreen' }, { object: 'laptop', at: [0.1, 0.4, 0.72], turn: 6 }] },
  { at: [-2.15, 0.02, 0.3], turn: 90, seat: 0.1, pose: 'sit', activity: '剝橘子', props: [{ object: 'zabutonRed' }] },
  { at: [2.7, 0.02, 2.2], turn: 0, seat: 0.1, pose: 'type', activity: '寫書法', props: [{ object: 'zabutonBlue' }, { object: 'lowDesk', at: [0, 0, 0.62] }, { object: 'calligraphy', at: [0, 0.32, 0.6] }, { object: 'scrolls', at: [0.8, 0, 0.62] }] },
  { at: [2.55, 0.02, -1.25], turn: 215, seat: 0.1, pose: 'type', activity: '沏茶', props: [{ object: 'zabutonGreen' }, { object: 'hearth', at: [0, 0, 0.75] }, { object: 'teaTray', at: [0.62, 0, 0.42], turn: 20 }] },
  { at: [-2.55, 0.02, -2.05], turn: 220, seat: 0.1, pose: 'type', activity: '插花', props: [{ object: 'zabutonRed' }, { object: 'flowerTray', at: [0.1, 0, 0.62] }] },
  { at: [5.2, 0.03, 0.9], turn: 90, pose: 'sit', activity: '看庭院發想', props: [{ object: 'teaTray', at: [0.55, 0, 0.05], turn: 90 }] },
  { at: [0.55, 0.02, -2.6], turn: 180, pose: 'stand', activity: '查找資料' },
  { at: [7.35, 0, -2.35], turn: 60, pose: 'stand', activity: '耙砂', props: [{ object: 'rake', at: [0.05, 0, 0.45] }] },
  { at: [7.1, 0, 2.05], turn: 80, pose: 'sit', activity: '餵錦鯉', props: [{ object: 'feedBowl', at: [0.36, 0, 0.1] }] },
  { at: [5.2, 0.03, -2.2], turn: 90, pose: 'sit', activity: '聽風鈴', props: [{ object: 'zabutonBlue', at: [0, 0, 0] }] },
]

/** Pairs of mats, every other one turned: no four corners meet in a line of edges. */
const mats: ThemePlacement[] = [-2, -1, 0, 1, 2].flatMap((c) => [-1.5, -0.5, 0.5, 1.5].map((r, i) => ({ object: 'mats', at: [r3(c * 1.778), 0.01, r3(r * 1.76)] as Vec3, turn: (c + i + 2) % 2 ? 90 : 0 })))

export const WASHITSU_THEME: HabitatTheme = {
  version: 1,
  name: '和室庭園',
  description: '午後的和室：陽光穿過楓樹照進榻榻米，暖桌上有橘子與熱茶，動物們在這裡寫程式、沏茶、寫書法。',
  residents: '房客',
  ui: { panel: 'left', roster: 'bottom', accent: '#b5533c', labels: 'always' },
  camera: {
    start: 'orbit',
    orbit: { from: [9.2, 10.6, 11.4], to: [2.5, 0.3, -0.1], fov: 35 },
    first: { from: [3.4, 1.1, 2.6], to: [-2.4, 0.7, -1.6], fov: 62 },
    bounds: [9, 4.4],
  },
  sky: {
    sunHeight: 34, sunTurn: 62, sunColor: '#ffdcae', sunPower: 4.6,
    zenith: '#8db4d4', horizon: '#f6e6d2', clouds: 0.35, stars: 0, ambient: 1.05,
  },
  ground: {
    size: [70, 70], material: 'mossGround',
    cover: { material: 'mossGrass', density: 0.3, height: 0.05 },
  },
  materials: {
    mossGround: { color: '#7d9455', color2: '#a3ad68', surface: 'grass', roughness: 0.95, grain: 1.2 },
    mossGrass: { color: '#7f9c50', color2: '#a9b964', surface: 'grass', subsurface: 0.6 },
    hinoki: { color: '#d3b083', color2: '#b98f60', surface: 'wood', roughness: 0.5, grain: 0.7 },
    cedar: { color: '#a9754a', color2: '#8a5a37', surface: 'wood', roughness: 0.48, grain: 0.6 },
    darkCedar: { color: '#5d402c', color2: '#472f20', surface: 'wood', roughness: 0.5, grain: 0.6 },
    barkPost: { color: '#77604c', color2: '#574436', surface: 'bark', roughness: 0.85, grain: 0.35 },
    sumiFrame: { color: '#2d2622', color2: '#3d332d', surface: 'wood', roughness: 0.32, grain: 0.6 },
    plaster: { color: '#efe6d5', color2: '#e6dbc7', surface: 'plaster', roughness: 0.95, grain: 0.3 },
    clayWall: { color: '#b8a987', color2: '#a2936f', surface: 'plaster', roughness: 0.95, grain: 0.25 },
    shojiPaper: { color: '#fff6e4', color2: '#f6e9d2', surface: 'paper', roughness: 0.9, subsurface: 1, glow: 0.22, grain: 0.35 },
    paperShade: { color: '#d3c6a8', surface: 'paper', roughness: 0.95, subsurface: 0.6 },
    ricePaper: { color: '#f7f0e0', color2: '#ece2cc', surface: 'paper', roughness: 0.92, grain: 0.25 },
    lampPaper: { color: '#ffe2b0', color2: '#ffd596', surface: 'paper', roughness: 0.9, subsurface: 0.8, glow: 1.25, grain: 0.2 },
    goldPaper: { color: '#dcc188', color2: '#cda968', surface: 'paper', roughness: 0.55, metalness: 0.15, grain: 0.6 },
    goldLeaf: { color: '#d2ac5e', color2: '#b98d42', surface: 'paper', roughness: 0.42, metalness: 0.45, grain: 0.3 },
    hillFar: { color: '#a9b48f', color2: '#c0bf94', surface: 'paper', roughness: 0.8, grain: 0.4 },
    hillNear: { color: '#6f8a72', color2: '#88a07f', surface: 'paper', roughness: 0.8, grain: 0.4 },
    rush: { color: '#cdc692', color2: '#b0ab76', surface: 'tatami', roughness: 0.82, grain: 0.42 },
    matEdge: { color: '#4d5a45', color2: '#5d6a50', surface: 'fabric', roughness: 0.9, grain: 0.05 },
    linen: { color: '#f3ebdb', color2: '#e3d8c2', surface: 'fabric', roughness: 0.93, subsurface: 0.2, grain: 0.09 },
    buckwheat: { color: '#e9dfc9', color2: '#d8cbb0', surface: 'fabric', roughness: 0.95, grain: 0.08 },
    quilt: { color: '#c96f5c', color2: '#b65b4c', surface: 'fabric', roughness: 0.95, grain: 0.11 },
    quiltUnder: { color: '#e6d3b4', color2: '#d9c29e', surface: 'fabric', roughness: 0.95, grain: 0.11 },
    azuki: { color: '#a4534c', color2: '#8c433e', surface: 'fabric', roughness: 0.93, grain: 0.09 },
    indigoCloth: { color: '#47628c', color2: '#395377', surface: 'fabric', roughness: 0.93, grain: 0.09 },
    mossCloth: { color: '#7d8c5c', color2: '#69794b', surface: 'fabric', roughness: 0.93, grain: 0.09 },
    brocade: { color: '#8b9a86', color2: '#b7a873', surface: 'fabric', roughness: 0.75, grain: 0.06 },
    sumi: { color: '#201c1a', surface: 'plain', roughness: 0.75 },
    vermilion: { color: '#c8432e', surface: 'plain', roughness: 0.6 },
    iron: { color: '#2f2e2d', color2: '#403d3a', surface: 'metal', roughness: 0.55, metalness: 0.7, grain: 0.3 },
    brass: { color: '#cda250', surface: 'metal', roughness: 0.3, metalness: 1, grain: 0.3 },
    silver: { color: '#d3d3cf', surface: 'metal', roughness: 0.35, metalness: 1, grain: 0.4 },
    screen: { color: '#8fd0e6', color2: '#20303a', surface: 'screen', roughness: 0.2, glow: 1.2, grain: 0.3 },
    porcelain: { color: '#f7f4ec', surface: 'plain', roughness: 0.22 },
    celadon: { color: '#a9c4ae', color2: '#93b09c', surface: 'plain', roughness: 0.2, subsurface: 0.2 },
    raku: { color: '#6a4a3a', color2: '#33241f', surface: 'stone', roughness: 0.35, grain: 0.14 },
    indigoGlaze: { color: '#3d5a80', color2: '#7b98b4', surface: 'plain', roughness: 0.22, grain: 0.2 },
    matcha: { color: '#93a94a', surface: 'plain', roughness: 0.5 },
    mikan: { color: '#ef9331', color2: '#e47f22', surface: 'skin', roughness: 0.45, subsurface: 0.35, grain: 0.06 },
    inkstone: { color: '#34363a', surface: 'stone', roughness: 0.4, grain: 0.2 },
    ash: { color: '#c9c3b8', color2: '#aaa398', surface: 'soil', roughness: 1, grain: 0.2 },
    ember: { color: '#ff7a33', surface: 'stone', glow: 3.2, grain: 0.1 },
    bellGlass: { color: '#c4e2ea', surface: 'glass', roughness: 0.08 },
    bookIndigo: { color: '#4b6184', surface: 'fabric', roughness: 0.8, grain: 0.07 },
    bookRust: { color: '#a75d43', surface: 'fabric', roughness: 0.8, grain: 0.07 },
    bookMoss: { color: '#6f8058', surface: 'fabric', roughness: 0.8, grain: 0.07 },
    bookSand: { color: '#c8ac7a', surface: 'fabric', roughness: 0.8, grain: 0.07 },
    bamboo: { color: '#cdb473', color2: '#b19452', surface: 'wood', roughness: 0.42, grain: 0.35 },
    bambooGreen: { color: '#84a157', color2: '#6b8a45', surface: 'plain', roughness: 0.4, subsurface: 0.2, grain: 0.4 },
    bambooLeaf: { color: '#86a94e', color2: '#b1c768', surface: 'leaf', roughness: 0.55, subsurface: 0.9 },
    youngLeaf: { color: '#86a653', color2: '#a7c06a', surface: 'leaf', roughness: 0.5, subsurface: 0.7, grain: 0.3 },
    fernLeaf: { color: '#6f9648', color2: '#95b45b', surface: 'leaf', roughness: 0.6, subsurface: 0.8 },
    hedgeLeaf: { color: '#5f8447', color2: '#86a456', surface: 'leaf', roughness: 0.6, subsurface: 0.7 },
    pineLeaf: { color: '#4d7550', color2: '#74985c', surface: 'leaf', roughness: 0.65, subsurface: 0.5 },
    mapleRed: { color: '#d4553a', color2: '#ef8a45', surface: 'leaf', roughness: 0.55, subsurface: 0.95 },
    mapleOrange: { color: '#e27b3a', color2: '#f3ab4f', surface: 'leaf', roughness: 0.55, subsurface: 0.95 },
    azaleaBloom: { color: '#e0708d', color2: '#f0a0b0', surface: 'plain', roughness: 0.6, subsurface: 0.8 },
    plumPetal: { color: '#f3bcc6', color2: '#e99cae', surface: 'plain', roughness: 0.6, subsurface: 0.8 },
    camellia: { color: '#cf4450', color2: '#b93541', surface: 'plain', roughness: 0.55, subsurface: 0.6 },
    irisPetal: { color: '#7a6fc0', color2: '#a79be0', surface: 'plain', roughness: 0.55, subsurface: 0.8 },
    pollen: { color: '#f0c74e', surface: 'plain', roughness: 0.8 },
    moss: { color: '#6f8f43', color2: '#97ab55', surface: 'grass', roughness: 0.98, grain: 0.35 },
    sand: { color: '#e7dfcf', color2: '#d3c9b6', surface: 'soil', roughness: 0.98, grain: 0.5 },
    rock: { color: '#8b8a86', color2: '#6d6d69', surface: 'stone', roughness: 0.88, grain: 0.8 },
    stepRock: { color: '#a9a69e', color2: '#8c8a83', surface: 'stone', roughness: 0.9, grain: 0.7 },
    lanternStone: { color: '#b3aea3', color2: '#8f8c83', surface: 'stone', roughness: 0.92, grain: 0.5 },
    basinWater: { color: '#a9ccd0', surface: 'plain', roughness: 0.06, subsurface: 0.3 },
    koiWhite: { color: '#fbf1e4', surface: 'plain', roughness: 0.35 },
    koiRed: { color: '#ee5b2b', surface: 'plain', roughness: 0.35 },
    creamFur: { color: '#f3e4cb', color2: '#e6d0ae', surface: 'fur', subsurface: 0.35 },
    whiteFur: { color: '#fcf7ee', color2: '#efe4d3', surface: 'fur', subsurface: 0.35 },
    snowFur: { color: '#f2ede6', color2: '#ded5ca', surface: 'fur', subsurface: 0.35 },
    gingerFur: { color: '#d98f4c', color2: '#c47736', surface: 'fur', subsurface: 0.25 },
    foxFur: { color: '#dd6f33', color2: '#c25822', surface: 'fur', subsurface: 0.25 },
    tanukiFur: { color: '#99765a', color2: '#7a5b44', surface: 'fur', subsurface: 0.2 },
    oatFur: { color: '#e3cfae', color2: '#d1b88f', surface: 'fur', subsurface: 0.3 },
    greyFur: { color: '#a6a5a2', color2: '#8a8986', surface: 'fur', subsurface: 0.25 },
    charcoalFur: { color: '#55524f', color2: '#413e3c', surface: 'fur', subsurface: 0.1 },
    inkFur: { color: '#39332f', color2: '#4d4540', surface: 'fur', subsurface: 0.1 },
    earPink: { color: '#eeb3a4', surface: 'skin', subsurface: 0.9 },
    nosePink: { color: '#dd8d86', surface: 'skin', roughness: 0.4 },
    noseDark: { color: '#2c2422', surface: 'skin', roughness: 0.35 },
    cheek: { color: '#f2a798', surface: 'skin', subsurface: 0.6 },
  },
  objects,
  characters,
  placements: [
    { object: 'foundation' },
    ...mats,
    ...walls,
    ...[[-HALF_X, -HALF_Z, 225], [HALF_X, -HALF_Z, 135], [-HALF_X, HALF_Z, 315], [HALF_X, HALF_Z, 45]].map(([x, z, side]) => ({ object: 'post', at: [x, 0, z] as Vec3, cutaway: side })),
    { object: 'engawa', at: [5.24, 0, 0] },

    // In the room.
    { object: 'kotatsu', at: [-0.7, 0.02, 0.3] },
    { object: 'paperMoon', at: [-0.7, 0, 0] },
    { object: 'futonBlue', at: [-3.6, 0.02, -0.7], turn: 90 },
    { object: 'futonRose', at: [-3.6, 0.02, 0.7], turn: 90 },
    { object: 'futonStack', at: [-3.85, 0.02, 2.75], turn: 90 },
    { object: 'basket', at: [-2.95, 0.02, 2.75], turn: 30 },
    { object: 'andon', at: [-2.0, 0.02, -2.95] },
    { object: 'andon', at: [3.95, 0.02, 1.3] },

    // The garden: raked sand and stones, moss, a pond; a fence behind it.
    { object: 'gravel', at: [8.05, 0, -2.4], scale: 0.62 },
    { object: 'gravel', at: [9.9, 0, -2.4], scale: 0.62 },
    { object: 'mossIsle', at: [8.7, 0, -3.1] },
    { object: 'gravelRings', at: [8.7, 0, -3.1], scale: 1.05 },
    { object: 'rockTall', at: [8.65, 0.08, -3.2], turn: 30 },
    { object: 'rockLow', at: [10.2, 0, -1.6], turn: 70 },
    { object: 'gravelRings', at: [10.2, 0, -1.6], scale: 0.8 },
    { object: 'stoneLantern', at: [6.75, 0, -4.35] },
    { object: 'basin', at: [6.7, 0, 3.75], turn: 200 },
    { object: 'stepStone', row: { points: [[6.45, 0], [7, 0.1], [7.7, -0.25], [8.6, -0.2], [9.6, 0.1]], count: 6 } },
    ...[[7.35, 3.2, 20], [8.1, 3.75, 80], [9.2, 3.95, 150], [10.3, 3.6, 210], [10.95, 2.8, 260], [10.9, 1.7, 310], [10.1, 0.85, 340], [8.9, 0.75, 20], [7.75, 1.05, 60]]
      .map(([x, z, turn], i) => ({ object: 'pondStone', at: [x, 0, z] as Vec3, turn, scale: 0.75 + ((i * 0.37) % 1) * 0.6 })),
    { object: 'pondLife', at: [7.05, 0, 2.35] },
    { object: 'iris', at: [7.5, 0, 3.85], scale: 1.1 }, { object: 'iris', at: [11.3, 0, 2.2], turn: 60 }, { object: 'iris', at: [10.6, 0, 4.1], turn: 200, scale: 1.15 }, { object: 'iris', at: [7.3, 0, 0.95], turn: 90, scale: 0.8 },
    { object: 'maple', at: [11.9, 0, -0.4], scale: 1.15 },
    { object: 'maple', at: [8.8, 0, 5.7], turn: 130, scale: 0.95, cutaway: 20 },
    { object: 'gardenPine', at: [11.2, 0, -4], turn: 30, scale: 1.1 },
    { object: 'azalea', at: [7.7, 0, -5], scale: 1.05 }, { object: 'azalea', at: [9.5, 0, -5.1], turn: 80, scale: 1.2 }, { object: 'azalea', at: [12.4, 0, 2.4], turn: 40, scale: 1.15 }, { object: 'azalea', at: [6.8, 0, 5.1], turn: 200 },
    { object: 'shrub', at: [8.6, 0, -5.4], scale: 1.1 }, { object: 'shrub', at: [12.5, 0, 1.3], scale: 1.1 }, { object: 'shrub', at: [12.3, 0, 3.6], scale: 1.2 }, { object: 'shrub', at: [10.4, 0, 5.2], scale: 1.1 },
    { object: 'bambooFence', row: { points: [[6.4, -6.2], [13.4, -6.2]], count: 5 }, scale: 0.9 },
    { object: 'bambooFence', row: { points: [[13.9, -5.4], [13.9, 6]], count: 7 }, scale: 0.98 },
    ...[[7.2, -7.3], [9.4, -7.6], [11.8, -7.2], [15, -3.2], [15.2, 1.4], [15, 5], [-6.2, -5.4], [-3, -5.6], [0.8, -5.5], [3.6, -5.3]].map(([x, z], i) => ({ object: 'bambooGrove', at: [x, 0, z] as Vec3, turn: (i * 71) % 360, scale: 0.9 + (i % 3) * 0.12, ...(z < -5 && x < 5 ? { cutaway: BACK } : {}) })),
    { object: 'azalea', scatter: { count: 9, area: [-6.3, 0.5, 2.4, 9], seed: 5, scale: [0.9, 1.4] } },
    { object: 'shrub', scatter: { count: 12, area: [-7.6, 0, 4, 13], seed: 6, scale: [1, 1.7] } },
    { object: 'shrub', scatter: { count: 10, area: [0, 6.6, 12, 3], seed: 7, scale: [0.9, 1.5] } },
    { object: 'azalea', scatter: { count: 6, area: [0, 5.7, 11, 2], seed: 8, scale: [0.8, 1.2] } },
    { object: 'maple', scatter: { count: 16, area: [-14, 0, 9, 34], seed: 9, scale: [1.2, 1.9] } },
    { object: 'maple', scatter: { count: 16, area: [0, -14, 40, 9], seed: 10, scale: [1.2, 1.9] } },
    { object: 'gardenPine', scatter: { count: 9, area: [20, 0, 9, 30], seed: 11, scale: [1.4, 2.2] } },
    { object: 'gardenPine', scatter: { count: 8, area: [0, 13, 30, 8], seed: 12, scale: [1.3, 1.9] } },
  ],
  stations,
  roam: [
    [1.9, 0.6, 1.2, 2.2],
    [5.25, 0, 0.8, 5.6],
    [7.1, -0.9, 0.9, 1.6],
    [-1, 2.75, 3, 0.8],
  ],
  rests: [
    { at: [-3.5, 0.2, -0.7], turn: 90 }, { at: [-3.5, 0.2, 0.7], turn: 90 },
    { at: [1.75, 0.02, 1.35], turn: -40 }, { at: [5.2, 0.03, 2.5], turn: 200 }, { at: [1.3, 0.02, -0.9], turn: 30 },
  ],
  mirrors: [{ shape: 'ellipse', at: [9.25, -0.04, 2.35], size: [3.5, 2.9], color: '#5f8a80', kind: 'water', blur: 0.05 }],
  lamps: [
    { at: [-0.7, 1.95, 0], color: '#ffd29a', power: 5, range: 5 },
    { at: [-2.0, 0.5, -2.75], color: '#ffc583', power: 2.6, range: 3 },
    { at: [3.8, 0.5, 1.3], color: '#ffc583', power: 2.2, range: 3 },
    { at: [2.12, 0.2, -1.86], color: '#ff8a45', power: 0.9, range: 1.6 },
  ],
  particles: [
    { kind: 'petals', color: '#e8713e', count: 70, size: 0.07, at: [9, 1.8, 0], area: [9, 3.6, 11], speed: 0.35 },
    { kind: 'dust', color: '#fff0cf', count: 420, size: 0.013, at: [1.4, 1.3, 0], area: [6.5, 2.4, 6.4], speed: 0.1 },
    { kind: 'steam', color: '#ffffff', count: 16, size: 0.1, at: [2.12, 0.62, -1.86], area: [0.1, 0.4, 0.1], speed: 0.3 },
  ],
  style: {
    grade: { exposure: 1.16, temperature: 0.05, contrast: 1.03, saturation: 1.06, shadows: '#5a5a66', highlights: '#ffe9c8', vignette: 0.18 },
    air: { color: '#ffe9c9', density: 0.16 },
    effects: { focus: 0.5, rim: { color: '#ffe7bd', strength: 0.5 }, bloom: 0.38 },
  },
  look: {
    noise: 0.55, normal: 0.75, roughness: 0.7, ao: 0.75, sky: 0.8, shadow: 0.3,
    reflection: 0.8, subsurface: 0.8, volumetric: 0.35, motionBlur: 0.1, grade: 0.75, particles: 0.7,
  },
}
