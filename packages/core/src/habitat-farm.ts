/*
 * The farm: the habitat's first built-in theme (docs/features/agent-habitat).
 * Data only. Agents that design a theme read the JSON this makes, so small
 * helpers may repeat a shape but the result stays plain values.
 */
import {
  ball, bloom, box, cone, curtain, cushion, drape, eyes, face, leaves, mesh, pair, pairJoints, part, petal,
  pill, r3, RAD, ring, rod, say, shingles, tip, turned, wire,
} from './habitat-build'
import type { HabitatTheme, ThemeCharacter, ThemePart, ThemePlacement, Vec2, Vec3 } from './habitat-theme'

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

/**
 * The same dog with a body of rings (docs/features/habitat-rings): on trial beside the one of melted parts. Its back,
 * neck, tail and paws bend as well.
 */
const shibaRings: ThemeCharacter = {
  label: '柴犬（環形試作）', gait: 'quadruped', height: 0.95, speed: 1.1, trial: true,
  parts: [
    ring(0.315, 0.05, [0, 0.632, 0.238], 'accent', { joint: 'neck', turn: [24, 0, 0] }),
    ball([0.05, 0.06, 0.05], [0, 0.545, 0.392], 'brass', { joint: 'neck' }),
    ball([0.062, 0.046, 0.045], [0, 0.765, 0.578], 'darkSkin', { joint: 'head' }),
    ball([0.052, 0.016, 0.08], [0, 0.694, 0.495], 'pinkSkin', { joint: 'jaw' }),
    ...pair(cone([0.085, 0.14, 0.04], [0.117, 0.983, 0.321], 'earSkin', { joint: 'earL', turn: [0, 0, -9] })),
  ],
  skin: {
    limbs: [
      { joints: ['body', 'spine', 'chest'], material: 'shibaCoat', rings: [
        { at: [0, 0.45, -0.38], size: [0.15, 0.16] },
        { at: [0, 0.445, -0.345], size: [0.26, 0.265] },
        { at: [0, 0.44, -0.275], size: [0.33, 0.34] },
        { at: [0, 0.44, -0.19], size: [0.34, 0.35] },
        { at: [0, 0.445, -0.105], size: [0.315, 0.325] },
        { at: [0, 0.445, -0.025], size: [0.31, 0.325] },
        { at: [0, 0.44, 0.055], size: [0.33, 0.35] },
        { at: [0, 0.44, 0.135], size: [0.35, 0.37] },
        { at: [0, 0.445, 0.215], size: [0.34, 0.365] },
        { at: [0, 0.455, 0.295], size: [0.28, 0.31] },
        { at: [0, 0.465, 0.345], size: [0.16, 0.18] },
      ] },
      { joints: ['head'], material: 'shibaCoat', rings: [
        { at: [0, 0.795, 0.15], size: [0.18, 0.16] },
        { at: [0, 0.795, 0.18], size: [0.29, 0.26] },
        { at: [0, 0.795, 0.245], size: [0.365, 0.325] },
        { at: [0, 0.79, 0.32], size: [0.385, 0.335] },
        { at: [0, 0.785, 0.395], size: [0.36, 0.3] },
        { at: [0, 0.772, 0.447], size: [0.28, 0.235] },
        { at: [0, 0.738, 0.478], size: [0.18, 0.145] },
        { at: [0, 0.732, 0.53], size: [0.155, 0.12] },
        { at: [0, 0.735, 0.57], size: [0.105, 0.08] },
      ] },
      { joints: ['neck', 'head'], material: 'shibaCoat', from: 0, to: 1, open: [4, 3], rings: [
        { at: [0, 0.575, 0.222], size: [0.275, 0.25] },
        { at: [0, 0.622, 0.247], size: [0.25, 0.215] },
      ] },
      { joints: ['legFL', 'shinFL', 'footFL', 'pawFL'], material: 'shibaCoat', from: 0, open: [2, 2], mirror: true, rings: [
        { at: [0.11, 0.315, 0.145], size: [0.13, 0.17] },
        { at: [0.105, 0.265, 0.128], size: [0.115, 0.14] },
        { at: [0.101, 0.22, 0.13], size: [0.1, 0.115] },
        { at: [0.1, 0.165, 0.147], size: [0.09, 0.1] },
        { at: [0.1, 0.12, 0.161], size: [0.085, 0.09] },
        { at: [0.1, 0.085, 0.167], size: [0.088, 0.088], material: 'creamCoat' },
        { at: [0.1, 0.05, 0.187], size: [0.105, 0.09], material: 'creamCoat' },
        { at: [0.1, 0.04, 0.228], size: [0.108, 0.078], material: 'creamCoat' },
        { at: [0.1, 0.034, 0.256], size: [0.075, 0.052], material: 'creamCoat' },
      ] },
      { joints: ['legBL', 'shinBL', 'footBL', 'pawBL'], material: 'shibaCoat', from: 0, open: [2, 3], mirror: true, rings: [
        { at: [0.116, 0.345, -0.21], size: [0.128, 0.2] },
        { at: [0.114, 0.285, -0.185], size: [0.12, 0.18] },
        { at: [0.113, 0.235, -0.188], size: [0.112, 0.155] },
        { at: [0.107, 0.185, -0.226], size: [0.092, 0.112] },
        { at: [0.103, 0.14, -0.26], size: [0.078, 0.088] },
        { at: [0.1, 0.095, -0.268], size: [0.08, 0.082] },
        { at: [0.1, 0.053, -0.246], size: [0.1, 0.088], material: 'creamCoat' },
        { at: [0.1, 0.04, -0.205], size: [0.105, 0.078], material: 'creamCoat' },
        { at: [0.1, 0.034, -0.177], size: [0.074, 0.052], material: 'creamCoat' },
      ] },
      { joints: ['tail', 'tail2', 'tail3'], material: 'shibaCoat', from: 0, open: [2, 2], rings: [
        { at: [0, 0.575, -0.335], size: [0.12, 0.125] },
        { at: [0, 0.63, -0.378], size: [0.135, 0.14] },
        { at: [0, 0.7, -0.395], size: [0.148, 0.15] },
        { at: [0, 0.765, -0.365], size: [0.15, 0.15] },
        { at: [0, 0.795, -0.3], size: [0.145, 0.14] },
        { at: [0, 0.775, -0.24], size: [0.125, 0.12], material: 'creamCoat' },
        { at: [0, 0.73, -0.212], size: [0.08, 0.075], material: 'creamCoat' },
      ] },
      { joints: ['earL'], material: 'shibaCoat', from: 1, open: [2, 1], mirror: true, rings: [
        { at: [0.108, 0.925, 0.285], size: [0.165, 0.085] },
        { at: [0.118, 0.985, 0.287], size: [0.13, 0.062] },
        { at: [0.127, 1.045, 0.289], size: [0.07, 0.036] },
        { at: [0.131, 1.08, 0.29], size: [0.014, 0.012] },
      ] },
      { joints: ['jaw'], material: 'creamCoat', from: 1, open: [2, 1], rings: [
        { at: [0, 0.672, 0.43], size: [0.13, 0.065] },
        { at: [0, 0.668, 0.475], size: [0.105, 0.048] },
        { at: [0, 0.672, 0.52], size: [0.06, 0.032] },
      ] },
      // Lids: two rings round the eye and skin behind it, which shows while it is shut.
      { joints: ['head'], material: 'shibaCoat', from: 1, open: [2, 2], mirror: true, rings: [
        { at: [0.094, 0.816, 0.462], size: [0.078, 0.066] },
        { at: [0.091, 0.816, 0.457], size: [0.054, 0.043] },
        { at: [0.0885, 0.816, 0.45], size: [0.036, 0.028] },
      ] },
      // Lips and the inside of the mouth; the jaw closes it from below.
      { joints: ['head'], material: 'creamCoat', from: 1, open: [4, 2], rings: [
        { at: [0, 0.682, 0.528], size: [0.1, 0.075], material: 'darkSkin' },
        { at: [0, 0.694, 0.526], size: [0.08, 0.058], material: 'darkSkin' },
        { at: [0, 0.708, 0.522], size: [0.055, 0.04], material: 'darkSkin' },
      ] },
    ],
    paint: [
      { at: [0, 0.29, 0.02], size: [0.24, 0.17, 0.62], material: 'creamCoat' },
      { at: [0, 0.43, 0.37], size: [0.27, 0.34, 0.24], material: 'creamCoat' },
      { at: [0.11, 0.71, 0.41], size: [0.21, 0.17, 0.24], material: 'creamCoat', mirror: true },
      { at: [0, 0.71, 0.51], size: [0.24, 0.15, 0.22], material: 'creamCoat' },
      { at: [0.078, 0.882, 0.42], size: [0.1, 0.07, 0.12], material: 'creamCoat', mirror: true },
    ],
    sculpt: [
      // Face: the stop between the eyes, brows, sockets, cheeks, the fold beside the muzzle, lips.
      { at: [0, 0.835, 0.46], reach: 0.055, push: -0.014 },
      { at: [0, 0.95, 0.33], to: [0, 0.87, 0.43], reach: 0.03, push: -0.008 },
      { at: [0.045, 0.868, 0.435], to: [0.12, 0.862, 0.4], reach: 0.045, push: 0.017, mirror: true },
      { at: [0.09, 0.812, 0.455], reach: 0.055, push: -0.009, mirror: true },
      { at: [0.165, 0.745, 0.345], reach: 0.1, push: 0.026, mirror: true },
      { at: [0.07, 0.79, 0.485], to: [0.125, 0.7, 0.435], reach: 0.05, push: -0.008, mirror: true },
      { at: [0.045, 0.718, 0.55], reach: 0.045, push: 0.011, mirror: true },
      { at: [0, 0.745, 0.585], to: [0, 0.69, 0.57], reach: 0.016, push: -0.008 },
      { at: [0.118, 0.985, 0.315], to: [0.114, 0.935, 0.33], reach: 0.045, push: -0.014, mirror: true },
      // Trunk: shoulder blade, the hollow behind it, ribs, flank, thigh, back, breast.
      { at: [0.13, 0.53, 0.14], to: [0.165, 0.4, 0.19], reach: 0.12, push: 0.013, mirror: true },
      { at: [0.14, 0.56, 0.055], to: [0.155, 0.36, 0.05], reach: 0.11, push: -0.011, mirror: true },
      { at: [0.16, 0.42, -0.02], reach: 0.12, push: 0.006, mirror: true },
      { at: [0.15, 0.47, -0.115], to: [0.145, 0.38, -0.1], reach: 0.12, push: -0.013, mirror: true },
      { at: [0.17, 0.4, -0.23], to: [0.17, 0.34, -0.2], reach: 0.13, push: 0.01, mirror: true },
      { at: [0, 0.62, 0.05], to: [0, 0.61, -0.26], reach: 0.035, push: -0.008 },
      { at: [0, 0.5, 0.35], to: [0, 0.4, 0.34], reach: 0.085, push: 0.022 },
      { at: [0.1, 0.5, 0.3], to: [0.085, 0.36, 0.27], reach: 0.08, push: -0.009, mirror: true },
      // Legs: elbow, forearm, wrist, knee, hock and the hollow before its tendon.
      { at: [0.1, 0.25, 0.06], reach: 0.045, push: 0.016, mirror: true },
      { at: [0.145, 0.225, 0.14], reach: 0.05, push: 0.008, mirror: true },
      { at: [0.1, 0.115, 0.21], reach: 0.035, push: 0.006, mirror: true },
      { at: [0.125, 0.225, -0.125], reach: 0.042, push: 0.009, mirror: true },
      { at: [0.1, 0.15, -0.31], reach: 0.035, push: 0.014, mirror: true },
      { at: [0.15, 0.215, -0.245], to: [0.14, 0.165, -0.275], reach: 0.028, push: -0.01, mirror: true },
      { at: [0.06, 0.215, -0.245], to: [0.065, 0.165, -0.275], reach: 0.028, push: -0.01, mirror: true },
      // Toes.
      ...[0.082, 0.118].flatMap((x) => [
        { at: [x, 0.085, 0.235] as Vec3, to: [x, 0.02, 0.28] as Vec3, reach: 0.018, push: -0.013, mirror: true },
        { at: [x, 0.085, -0.195] as Vec3, to: [x, 0.02, -0.155] as Vec3, reach: 0.018, push: -0.013, mirror: true },
      ]),
    ],
  },
  joints: pairJoints({
    spine: { pivot: [0, 0.47, -0.09] },
    chest: { pivot: [0, 0.47, 0.05], parent: 'spine' },
    neck: { pivot: [0, 0.54, 0.19], parent: 'chest' },
    head: { pivot: [0, 0.7, 0.26], parent: 'neck' },
    jaw: { pivot: [0, 0.69, 0.41], parent: 'head' },
    earL: { pivot: [0.1, 0.915, 0.285], parent: 'head' },
    tail: { pivot: [0, 0.54, -0.32] },
    tail2: { pivot: [0, 0.68, -0.395], parent: 'tail' },
    tail3: { pivot: [0, 0.785, -0.34], parent: 'tail2' },
    legFL: { pivot: [0.1, 0.4, 0.145], parent: 'chest' },
    shinFL: { pivot: [0.102, 0.245, 0.12], parent: 'legFL' },
    footFL: { pivot: [0.1, 0.1, 0.165], parent: 'shinFL' },
    pawFL: { pivot: [0.1, 0.05, 0.178], parent: 'footFL' },
    legBL: { pivot: [0.105, 0.4, -0.215] },
    shinBL: { pivot: [0.115, 0.265, -0.15], parent: 'legBL' },
    footBL: { pivot: [0.102, 0.135, -0.265], parent: 'shinBL' },
    pawBL: { pivot: [0.1, 0.05, -0.25], parent: 'footBL' },
  }),
  eyes: eyes(0.091, 0.816, 0.462, 0.05),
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

const fox: ThemeCharacter = {
  label: '狐狸', gait: 'quadruped', height: 0.95, speed: 1.3,
  parts: [
    ball([0.26, 0.29, 0.38], [0, 0.45, 0.15], 'foxCoat', { blend: 0.07 }),
    ball([0.23, 0.24, 0.52], [0, 0.445, -0.05], 'foxCoat', { blend: 0.07 }),
    ball([0.25, 0.27, 0.32], [0, 0.45, -0.24], 'foxCoat', { blend: 0.07 }),
    ball([0.2, 0.3, 0.18], [0, 0.45, 0.27], 'whiteCoat', { blend: 0.05 }),
    ball([0.15, 0.13, 0.46], [0, 0.36, -0.02], 'whiteCoat', { blend: 0.04 }),
    pill([0.18, 0.34, 0.18], [0, 0.58, 0.24], 'foxCoat', { turn: [24, 0, 0], blend: 0.06 }),
    ring(0.25, 0.06, [0, 0.605, 0.25], 'accent', { turn: [24, 0, 0] }),
    // The loose end of the scarf.
    box([0.07, 0.17, 0.025], [0.105, 0.5, 0.325], 'accent', { turn: [-8, 34, 10], round: 0.5 }),
    ball([0.31, 0.27, 0.29], [0, 0.76, 0.31], 'foxCoat', { joint: 'head', blend: 0.05 }),
    ...pair(ball([0.16, 0.12, 0.16], [0.09, 0.705, 0.36], 'whiteCoat', { joint: 'head', blend: 0.04 })),
    ball([0.12, 0.1, 0.24], [0, 0.71, 0.47], 'whiteCoat', { joint: 'head', blend: 0.04 }),
    ball([0.085, 0.07, 0.22], [0, 0.745, 0.47], 'foxCoat', { joint: 'head', blend: 0.03 }),
    ball([0.045, 0.036, 0.036], [0, 0.738, 0.588], 'darkSkin', { joint: 'head' }),
    ball([0.07, 0.03, 0.14], [0, 0.66, 0.46], 'whiteCoat', { joint: 'jaw' }),
    ...pair(cone([0.14, 0.24, 0.07], [0.1, 0.96, 0.28], 'foxCoat', { joint: 'earL', turn: [0, 0, -14] })),
    ...pair(cone([0.08, 0.17, 0.028], [0.099, 0.945, 0.308], 'whiteCoat', { joint: 'earL', turn: [0, 0, -14] })),
    ...pair(cone([0.055, 0.085, 0.045], [0.12, 1.04, 0.28], 'charcoalCoat', { joint: 'earL', turn: [0, 0, -14] })),
    pill([0.12, 0.26, 0.12], [0, 0.45, -0.45], 'foxCoat', { joint: 'tail', turn: [-112, 0, 0], blend: 0.08 }),
    ball([0.22, 0.23, 0.42], [0, 0.4, -0.66], 'foxCoat', { joint: 'tail', turn: [-12, 0, 0], blend: 0.08 }),
    ball([0.16, 0.16, 0.24], [0, 0.39, -0.86], 'whiteCoat', { joint: 'tail', blend: 0.05 }),
    ...pair(pill([0.095, 0.26, 0.1], [0.075, 0.33, 0.17], 'foxCoat', { joint: 'legFL', blend: 0.03 })),
    ...pair(pill([0.08, 0.24, 0.085], [0.075, 0.14, 0.17], 'charcoalCoat', { joint: 'legFL', blend: 0.03 })),
    ...pair(ball([0.09, 0.07, 0.13], [0.075, 0.035, 0.19], 'charcoalCoat', { joint: 'legFL', blend: 0.03 })),
    ...pair(ball([0.13, 0.24, 0.19], [0.085, 0.36, -0.24], 'foxCoat', { joint: 'legBL', blend: 0.04 })),
    ...pair(pill([0.08, 0.26, 0.085], [0.085, 0.15, -0.265], 'charcoalCoat', { joint: 'legBL', blend: 0.03 })),
    ...pair(ball([0.09, 0.07, 0.13], [0.085, 0.035, -0.245], 'charcoalCoat', { joint: 'legBL', blend: 0.03 })),
  ],
  joints: pairJoints({
    head: { pivot: [0, 0.65, 0.27] },
    jaw: { pivot: [0, 0.675, 0.39], parent: 'head' },
    earL: { pivot: [0.09, 0.86, 0.28], parent: 'head' },
    tail: { pivot: [0, 0.5, -0.35] },
    legFL: { pivot: [0.075, 0.42, 0.17] },
    legBL: { pivot: [0.085, 0.42, -0.24] },
  }),
  eyes: eyes(0.075, 0.785, 0.437, 0.042),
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
    ...pair(box([5.9, 0.16, 7.8], [2.52, 4.76, 0], 'darkWood', { turn: [0, 0, -33] })),
    ...([1, -1] as const).map((side) => shingles('x', side, [side * 0.05, 6.5, 0], { angle: 33, slope: 6, wide: 7.9, tile: [0.42, 0.62], material: 'shingle' })),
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
    // Bunting across the front.
    ...bunting([-4.1, 3.62, 3.72], [0, 3.3, 3.78], 6), ...bunting([0, 3.3, 3.78], [4.1, 3.62, 3.72], 6),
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

/** `y` is the ground under it; no two lie alike. */
function pumpkin(x: number, y: number, z: number, size: number): ThemePart[] {
  const at: Vec3 = [x, y + size * 0.31, z], place = { scale: size, turn: [0, r3((x * 517 + z * 211) % 360), 0] as Vec3 }
  return [mesh('pumpkin', 'pumpkin', at, place), mesh('pumpkin-stem', 'reed', at, place)]
}

/** A pressed bale 1.05 long, its middle at `at`. */
const bale = (at: Vec3, place: { scale?: number | Vec3; turn?: Vec3; tone?: number } = {}): ThemePart[] =>
  [mesh('hay-bale', 'hay', at, place), mesh('hay-bale-straw', 'straw', at, place), mesh('hay-bale-twine', 'rope', at, { ...place, tone: 0 })]

/** A framed bed 2.2 by 1, with whatever grows in it. */
const gardenBed = (crop: ThemePart[]): ThemePart[] => [
  box([2.2, 0.24, 0.08], [0, 0.12, 0.46], 'greyWood', { round: 0.2 }),
  box([2.2, 0.24, 0.08], [0, 0.12, -0.46], 'greyWood', { round: 0.2 }),
  ...pair(box([0.08, 0.24, 0.84], [1.06, 0.12, 0], 'greyWood', { round: 0.2 })),
  box([2.05, 0.2, 0.86], [0, 0.1, 0], 'soil', { round: 0.2 }),
  ...crop,
]

const daisy = (x: number, z: number, height: number): ThemePart[] => [
  wire([[x * 0.7, 0, z * 0.7], [x * 0.85, height * 0.5, z * 0.9], [x, height, z]], 0.014, 'reed'),
  ...bloom([x, height, z], 0.15, 7, 'whitePetal', 'corn', { lift: 14 + height * 40, round: 0.7 }),
]
const poppy = (x: number, z: number, height: number): ThemePart[] => [
  wire([[x * 0.7, 0, z * 0.7], [x * 0.9, height * 0.5, z * 0.8], [x, height, z]], 0.014, 'reed'),
  ...bloom([x, height, z], 0.17, 5, 'redPetal', 'darkWood', { lift: 42, round: 1 }),
]
const tulip = (x: number, z: number, height: number, petals: string): ThemePart[] => [
  rod([0.018, height, 0.018], [x, height / 2, z], 'reed'),
  ...[0, 1, 2, 3].map((i) => petal([0.085, 0.13, 0.035], [r3(x + Math.sin(i * 1.571) * 0.026), height + 0.05, r3(z + Math.cos(i * 1.571) * 0.026)], petals, { turn: tip(i * 90, 6), round: 0.8 })),
  ...[30, 200].map((a) => petal([0.05, 0.24, 0.08], [r3(x + Math.sin(a * RAD) * 0.05), 0.12, r3(z + Math.cos(a * RAD) * 0.05)], 'cabbageLeaf', { turn: tip(a, 20), round: 0.15 })),
]

/** Pennants on a slack line between two points. */
function bunting(from: Vec3, to: Vec3, flags: number, sag = 0.28): ThemePart[] {
  const on = (t: number): Vec3 => [r3(from[0] + (to[0] - from[0]) * t), r3(from[1] + (to[1] - from[1]) * t - sag * 4 * t * (1 - t)), r3(from[2] + (to[2] - from[2]) * t)]
  const colours = ['redPetal', 'corn', 'whitePaint', 'wagonBlue']
  const turn = r3(Math.atan2(-(to[2] - from[2]), to[0] - from[0]) / RAD)
  return [
    wire([0, 0.25, 0.5, 0.75, 1].map(on), 0.018, 'rope'),
    ...Array.from({ length: flags }, (_, i) => {
      const [x, y, z] = on((i + 0.5) / flags)
      return petal([0.24, 0.3, 0.04], [x, y - 0.15, z], colours[i % 4], { turn: [180, -turn, 0], round: 0 })
    }),
  ]
}

const appleTree = (apples: Vec3[]): ThemePart[] => [
  rod([0.34, 1.5, 0.34], [0, 0.72, 0], 'bark', { taper: 0.68, blend: 0.1 }),
  pill([0.17, 1.3, 0.17], [0.34, 1.8, 0.05], 'bark', { turn: [6, 0, -38], blend: 0.1 }),
  pill([0.16, 1.2, 0.16], [-0.3, 1.8, 0.1], 'bark', { turn: [14, 0, 34], blend: 0.1 }),
  pill([0.15, 1.1, 0.15], [0.02, 1.85, -0.26], 'bark', { turn: [-30, 0, 0], blend: 0.1 }),
  leaves([1.9, 1.55, 1.9], [0.6, 2.5, 0.15], 'appleLeaf'),
  leaves([1.8, 1.4, 1.8], [-0.62, 2.45, 0.25], 'appleLeaf'),
  leaves([1.8, 1.4, 1.7], [0.02, 2.5, -0.62], 'appleLeaf'),
  leaves([1.7, 1.3, 1.7], [0, 3.1, 0.05], 'appleLeaf'),
  ...apples.map((at) => ball([0.13, 0.125, 0.13], at, 'apple')),
]

const cartWheel = (x: number, z: number): ThemePart[] => [mesh('cart-wheel', 'greyWood', [x, 0.45, z]), mesh('cart-wheel-iron', 'darkMetal', [x, 0.45, z])]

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
  hayBale: { parts: bale([0, 0.25, 0]), solid: 0.6 },
  roundBale: { parts: [mesh('round-bale', 'hay', [0, 0.64, 0]), mesh('round-bale-straw', 'straw', [0, 0.64, 0])], solid: 0.85 },
  hayPile: {
    parts: [
      mesh('hay-pile', 'hay'), mesh('hay-pile-straw', 'straw'),
      // A pitchfork left standing in it.
      rod([0.04, 1.45, 0.04], [0.32, 0.95, -0.1], 'paleWood', { turn: [-10, 0, -12] }),
    ],
  },
  // A nest: rolled straw round a blanket.
  strawBed: {
    parts: [
      ball([1.4, 0.16, 1.26], [0, 0, 0], 'hay'),
      mesh('nest', 'hay'), mesh('nest-straw', 'straw'),
      cushion([0.76, 0.12, 0.7], [0, 0.12, 0], 'blanket', { round: 0.75, folds: 4 }),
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
      ...[-0.24, 0.24].map((z) => wire([[-1.6, 3.5, 0.42 + z * 0.8], [-1.64, 2, 0.42 + z * 0.95], [-1.62, 0.52, 0.42 + z]], 0.028, 'rope')),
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
  tuft: {
    parts: Array.from({ length: 9 }, (_, i) => petal([0.055, 0.34 + (i % 4) * 0.07, 0.12], [r3(Math.sin(i * 2.4) * 0.05), 0.17, r3(Math.cos(i * 2.4) * 0.05)], 'tallGrass', { turn: tip((i * 137.5) % 360, 10 + (i % 5) * 9), round: 0 })),
    sway: 0.8,
  },
  daisies: { parts: [...daisy(0, 0, 0.32), ...daisy(0.17, 0.09, 0.25), ...daisy(-0.13, 0.15, 0.29), ...daisy(0.05, -0.18, 0.22)], sway: 0.6 },
  poppies: { parts: [...poppy(0, 0, 0.38), ...poppy(0.17, -0.11, 0.31), ...poppy(-0.15, -0.06, 0.27)], sway: 0.6 },
  tulips: { parts: [...tulip(0, 0, 0.36, 'pinkPetal'), ...tulip(0.18, 0.06, 0.3, 'corn'), ...tulip(-0.16, 0.08, 0.32, 'redPetal'), ...tulip(0.04, -0.17, 0.28, 'pinkPetal')], sway: 0.4 },
  sunflower: {
    parts: [
      wire([[0, 0, 0], [0.04, 0.6, 0.02], [0, 1.25, -0.03], [0, 1.5, 0.02]], 0.05, 'reed'),
      ...face([0, 1.52, 0.07], 0.58, 15, 'corn', 'darkWood', 0.4),
      ...[[60, 0.45], [235, 0.65], [120, 0.88], [300, 1.05]].map(([a, y]) => petal([0.22, 0.34, 0.09], [r3(Math.sin(a * RAD) * 0.17), y, r3(Math.cos(a * RAD) * 0.17)], 'cabbageLeaf', { turn: tip(a, 68), round: 0.3 })),
    ],
    sway: 0.35,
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
        ...bloom([1.75, -0.07, 0.35], 0.3, 8, 'pinkPetal', 'corn', { lift: 24, round: 0.4 }), ...bloom([1.75, -0.05, 0.35], 0.2, 6, 'whitePetal', 'corn', { lift: 52, round: 0.4 }),
        ...bloom([2.18, -0.07, 0.03], 0.26, 8, 'whitePetal', 'corn', { lift: 34, round: 0.4 }),
      ]),
  },
  well: {
    parts: [
      mesh('well-stones', 'stone'),
      // The wall behind their joints, and the dark below.
      turned([[0.64, 0], [0.64, 0.7], [0.52, 0.7], [0.52, 0.2], [0, 0.2]], [0, 0, 0], 'stone', { tone: -0.75 }),
      ...pair(box([0.13, 1.75, 0.13], [0.68, 1.45, 0], 'greyWood', { round: 0.2 })),
      rod([0.14, 1.24, 0.14], [0, 1.75, 0], 'paleWood', { turn: [0, 0, 90] }),
      rod([0.05, 1.7, 0.05], [0, 1.75, 0], 'darkMetal', { turn: [0, 0, 90] }),
      box([0.05, 0.3, 0.05], [0.85, 1.62, 0], 'darkMetal'),
      rod([0.03, 0.4, 0.03], [0.1, 1.55, 0], 'rope'), wire([[-0.04, 1.12, 0], [0, 1.28, 0], [0.1, 1.36, 0], [0.2, 1.28, 0], [0.24, 1.12, 0]], 0.02, 'darkMetal'),
      ...[-0.05, 0, 0.05, 0.1, 0.15].map((x) => ring(0.19, 0.045, [x + 0.05, 1.75, 0], 'rope', { turn: [0, 0, 90] })),
      rod([0.26, 0.26, 0.26], [0.1, 1, 0], 'paleWood', { taper: 1.2 }),
      ring(0.31, 0.03, [0.1, 1.05, 0], 'darkMetal'),
      ...([1, -1] as const).flatMap((side) => [
        box([1.8, 0.04, 0.9], [0, 2.36, side * 0.38], 'darkWood', { turn: [side * 36, 0, 0] }),
        shingles('z', side, [0, 2.65, side * 0.02], { angle: 36, slope: 0.98, wide: 1.9, tile: [0.21, 0.28], material: 'shingle' }),
      ]),
      rod([0.09, 1.96, 0.09], [0, 2.67, 0], 'greyWood', { turn: [0, 0, 90] }),
      // Vines and flowers up one post.
      ...[0.95, 1.25, 1.55, 1.85].flatMap((y, i) => bloom([0.68 + (i % 2 ? 0.07 : -0.06), y, 0.09], 0.15, 5, 'pinkPetal', 'corn', { lift: 30 })),
      leaves([0.34, 1.2, 0.34], [0.68, 1.4, 0], 'bushLeaf'),
    ],
    solid: 0.95,
  },
  bedCabbage: {
    parts: gardenBed([-0.78, -0.26, 0.26, 0.78].flatMap((x, i) => [-0.2, 0.2].map((z, j) =>
      mesh('cabbage', 'cabbageLeaf', [x, 0.18, z], { scale: 0.68 + ((i * 3 + j * 5) % 4) * 0.05, turn: [0, (i * 77 + j * 140) % 360, 0], tone: ((i + j) % 3) * 0.12 - 0.12 })))),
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
      rod([0.05, 1.42, 0.05], [0, 1.27, 0], 'paleWood', { turn: [0, 0, 90] }),
      mesh('scarecrow-shirt', 'plaidShirt', [0, 0.78, 0]), mesh('scarecrow-belt', 'rope', [0, 0.78, 0]), mesh('scarecrow-straw', 'straw', [0, 0.78, 0]),
      mesh('scarecrow-head', 'page', [0, 0.78, 0]), mesh('scarecrow-hat', 'hay', [0, 0.78, 0]),
      ...pair(ball([0.035, 0.035, 0.02], [0.055, 1.61, 0.148], 'darkSkin')), wire([[-0.05, 1.535, 0.15], [0, 1.52, 0.157], [0.05, 1.535, 0.15]], 0.008, 'darkSkin'),
      ring(0.33, 0.03, [0, 1.74, 0], 'redPetal', { turn: [-6, 0, 5] }),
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
      // Bales, two layers of them, under a tied cloth at one end.
      ...[[-0.29, 1.0, -0.72], [0.29, 1.0, -0.7], [-0.29, 1.0, 0.33], [0.3, 1.0, 0.35], [0, 1.44, -0.3]].flatMap(([x, y, z], i) =>
        bale([x, y, z], { scale: [0.95, 0.9, 0.98], turn: [0, 90 + i * 3 - 5, 0], tone: (i % 3) * 0.1 - 0.1 })),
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
      ...([1, -1] as const).flatMap((side) => [
        box([1.8, 0.04, 0.92], [0, 1.74, side * 0.37], 'darkWood', { turn: [side * 34, 0, 0] }),
        shingles('z', side, [0, 2.02, side * 0.02], { angle: 34, slope: 1, wide: 1.92, tile: [0.21, 0.28], material: 'roofRed' }),
      ]),
      rod([0.08, 1.96, 0.08], [0, 2.04, 0], 'whitePaint', { turn: [0, 0, 90] }),
      say('雞舍', [0.42, 0.18], [-0.35, 1.38, 0.5745], 'darkWood'),
      box([0.56, 0.14, 0.16], [0.36, 0.86, 0.63], 'paleWood', { round: 0.2 }), leaves([0.52, 0.2, 0.2], [0.36, 0.98, 0.63], 'bushLeaf'),
      ...[-0.16, 0, 0.16].flatMap((x) => bloom([0.36 + x, 1.05, 0.68], 0.12, 5, 'redPetal', 'corn', { lift: 30 })),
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
      ring(0.55, 0.045, [0, 0.3, 0], 'wicker'), wire([[-0.25, 0.3, 0], [-0.21, 0.5, 0], [0, 0.6, 0], [0.21, 0.5, 0], [0.25, 0.3, 0]], 0.03, 'wicker'),
      ...([[0.1, 0.05], [-0.1, 0.08], [0, -0.11], [0.12, -0.08], [-0.13, -0.05]] as Vec2[]).map(([x, z]) => mesh('apple', 'apple', [x, 0.19, z], { turn: [x * 200, x * 900, z * 200] })),
      mesh('apple', 'apple', [0.01, 0.29, 0.01], { turn: [8, 40, -12] }),
    ],
  },
  eggNest: {
    parts: [
      mesh('nest', 'hay', [0, 0, 0], { scale: 0.37 }), mesh('nest-straw', 'straw', [0, 0, 0], { scale: 0.37 }),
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
      ...[-0.17, 0, 0.17].flatMap((x) => [-0.09, 0.09].map((z) => mesh('apple', 'apple', [x, 0.11, z], { turn: [z * 100, x * 800 + z * 300, x * 60] }))),
    ],
  },
  milkCan: { parts: [mesh('milk-can', 'siloMetal'), mesh('milk-can-handles', 'darkMetal')], solid: 0.25 },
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
      say('池塘 →', [0.8, 0.17], [0.14, 1.32, 0.115], 'whitePaint', { turn: [0, 0, 3] }), say('← 菜園', [0.64, 0.15], [-0.1, 1, 0.115], 'whitePaint', { turn: [0, 0, -4] }),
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
  picnic: {
    parts: [
      drape([1.9, 0.045, 1.5], [0, 0.045, 0], 'gingham', { taper: 0.96, folds: 7, round: 0.05 }),
      cushion([0.42, 0.13, 0.42], [-0.6, 0.13, 0.36], 'blanket', { turn: [0, 24, 0] }), cushion([0.4, 0.13, 0.4], [0.62, 0.13, -0.36], 'wagonBlue', { turn: [0, -18, 0] }),
      part('lathe', [0.46, 0.26, 0.34], [0.42, 0.2, 0.32], 'wicker', { profile: [[0, 0], [0.86, 0], [1, 1], [0.92, 1], [0.8, 0.2], [0, 0.2]] }),
      wire([[0.2, 0.32, 0.32], [0.28, 0.5, 0.32], [0.42, 0.56, 0.32], [0.56, 0.5, 0.32], [0.64, 0.32, 0.32]], 0.03, 'wicker'),
      pill([0.09, 0.36, 0.09], [0.4, 0.34, 0.34], 'paleWood', { turn: [0, 0, 58] }), ball([0.15, 0.14, 0.15], [0.52, 0.32, 0.26], 'apple'),
      rod([0.3, 0.02, 0.3], [-0.12, 0.08, -0.12], 'page'), ball([0.13, 0.12, 0.13], [-0.16, 0.14, -0.14], 'apple'), ball([0.12, 0.11, 0.12], [-0.05, 0.14, -0.06], 'pumpkin'),
      rod([0.09, 0.11, 0.09], [0.12, 0.12, 0.1], 'siloMetal'), rod([0.09, 0.11, 0.09], [-0.4, 0.12, 0.05], 'siloMetal'),
    ],
  },
  // Sheets drying in the wind.
  washing: {
    parts: [
      ...pair(rod([0.09, 1.9, 0.09], [1.75, 0.95, 0], 'greyWood')), ...pair(rod([0.06, 0.7, 0.06], [1.75, 1.78, 0], 'greyWood', { turn: [90, 0, 0] })),
      ...[-0.3, 0.3].map((z) => wire([[-1.75, 1.8, z], [0, 1.68, z], [1.75, 1.8, z]], 0.014, 'rope')),
      curtain([1.1, 1.05, 0.1], [-0.8, 1.19, 0.3], 'whiteCloth', { folds: 3 }), curtain([0.8, 0.8, 0.09], [0.42, 1.3, 0.3], 'gingham', { folds: 2 }), curtain([0.45, 0.5, 0.05], [1.2, 1.48, 0.3], 'coopYellow', { folds: 2 }),
      curtain([1.2, 0.95, 0.1], [0.75, 1.23, -0.3], 'blanket', { folds: 3 }), curtain([0.7, 0.6, 0.06], [-0.7, 1.4, -0.3], 'whiteCloth', { folds: 2 }),
    ],
    solid: 1.2, sway: 0.12,
  },
  pebble: { parts: [ball([0.34, 0.13, 0.27], [0, 0.015, 0], 'stone'), ball([0.19, 0.09, 0.17], [0.27, 0.01, 0.09], 'stone', { tone: 0.3 })] },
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
  description: '早晨的小農場：陽光穿過果園與水氣，動物們在穀倉、池塘與菜園之間過日子。',
  residents: '動物',
  ui: { panel: 'right', roster: 'side', accent: '#e0a24a', labels: 'always' },
  camera: {
    start: 'orbit',
    orbit: { from: [11.6, 6.4, 14.4], to: [-0.7, 0.7, -0.9], fov: 36 },
    first: { from: [2.4, 1.6, 12.6], to: [-3.4, 1.5, -5], fov: 62 },
    bounds: [14, 13.5],
  },
  sky: {
    sunHeight: 31, sunTurn: -112, sunColor: '#ffdcae', sunPower: 4.7,
    zenith: '#6ba4d8', horizon: '#fbe6c8', clouds: 0.4, stars: 0, ambient: 1.1,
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
    meadow: { color: '#7fa348', color2: '#aeb257', surface: 'grass', roughness: 0.95, grain: 1.6 },
    grassBlade: { color: '#8db24a', color2: '#bdc062', surface: 'leaf', roughness: 0.75, subsurface: 0.7 },
    tallGrass: { color: '#8fb14c', color2: '#c0c465', surface: 'leaf', roughness: 0.75, subsurface: 0.75, grain: 0.3 },
    dirt: { color: '#cfa978', color2: '#b18a5c', surface: 'soil', roughness: 0.97, grain: 0.7 },
    soil: { color: '#5e4431', color2: '#3f2d20', surface: 'soil', roughness: 1, grain: 0.6 },
    bark: { color: '#6f5642', color2: '#4a392c', surface: 'bark', roughness: 0.95, grain: 0.6 },
    appleLeaf: { color: '#6a9f3c', color2: '#a2c250', surface: 'leaf', roughness: 0.6, subsurface: 0.85, grain: 0.3 },
    oakLeaf: { color: '#5a8f3b', color2: '#97b349', surface: 'leaf', roughness: 0.65, subsurface: 0.8, grain: 0.35 },
    poplarLeaf: { color: '#86a946', color2: '#c3b84d', surface: 'leaf', roughness: 0.65, subsurface: 0.8, grain: 0.3 },
    bushLeaf: { color: '#669147', color2: '#90ae56', surface: 'leaf', roughness: 0.7, subsurface: 0.7, grain: 0.25 },
    cabbageLeaf: { color: '#7fae58', color2: '#4f8a4b', surface: 'leaf', roughness: 0.55, subsurface: 0.8, grain: 0.2 },
    cornLeaf: { color: '#86ab46', color2: '#b7b35a', surface: 'leaf', roughness: 0.6, subsurface: 0.8, grain: 0.25 },
    lilyPad: { color: '#4f8d4a', color2: '#7aa858', surface: 'leaf', roughness: 0.4, subsurface: 0.5, grain: 0.3 },
    reed: { color: '#8a9a4c', color2: '#b6a75c', surface: 'leaf', roughness: 0.7, subsurface: 0.4 },
    whitePetal: { color: '#fbf6ea', surface: 'plain', roughness: 0.6, subsurface: 0.8, grain: 0.1 },
    redPetal: { color: '#d9422f', color2: '#b32a24', surface: 'plain', roughness: 0.55, subsurface: 0.8, grain: 0.1 },
    pinkPetal: { color: '#f0a3b8', color2: '#f8d2da', surface: 'plain', roughness: 0.5, subsurface: 0.8, grain: 0.1 },
    lavender: { color: '#8f78c4', color2: '#b6a2dd', surface: 'fabric', roughness: 0.9, subsurface: 0.4, grain: 0.06 },
    apple: { color: '#c93a2b', color2: '#e0a13c', surface: 'skin', roughness: 0.3, subsurface: 0.25, grain: 0.15 },
    pumpkin: { color: '#e08a2c', color2: '#c26a1e', surface: 'skin', roughness: 0.45, subsurface: 0.2, grain: 0.3 },
    corn: { color: '#f0c545', surface: 'tile', roughness: 0.45, subsurface: 0.3, grain: 0.05 },
    eggShell: { color: '#f3e3cc', color2: '#e4c8a6', surface: 'plaster', roughness: 0.55, subsurface: 0.4, grain: 0.1 },
    barnRed: { color: '#b04432', color2: '#923327', surface: 'wood', roughness: 0.82, grain: 0.9 },
    barnRedOld: { color: '#9e3b2d', color2: '#b85f47', surface: 'wood', roughness: 0.88, grain: 0.8 },
    whitePaint: { color: '#efe8da', color2: '#d5cab6', surface: 'wood', roughness: 0.7, grain: 0.8 },
    redPaint: { color: '#b63a2e', surface: 'metal', roughness: 0.42, grain: 0.5 },
    coopYellow: { color: '#e2b45a', color2: '#c99746', surface: 'wood', roughness: 0.78, grain: 0.7 },
    wagonBlue: { color: '#4d7f93', color2: '#3b6474', surface: 'wood', roughness: 0.7, grain: 0.7 },
    greyWood: { color: '#a8917a', color2: '#856f5b', surface: 'wood', roughness: 0.9, grain: 0.7 },
    paleWood: { color: '#c19a66', color2: '#a47d4c', surface: 'wood', roughness: 0.75, grain: 0.6 },
    darkWood: { color: '#33261d', surface: 'wood', roughness: 0.95, grain: 0.6 },
    roofRed: { color: '#b9553c', color2: '#9c4231', surface: 'wood', roughness: 0.8, grain: 0.4 },
    blanket: { color: '#c97a5a', color2: '#dfa27c', surface: 'fabric', roughness: 0.95, subsurface: 0.2, grain: 0.12 },
    gingham: { color: '#d65b4b', color2: '#f3e3d0', surface: 'fabric', roughness: 0.92, subsurface: 0.2, grain: 0.3 },
    whiteCloth: { color: '#fbf6ea', color2: '#eee4d2', surface: 'fabric', roughness: 0.93, subsurface: 0.6, grain: 0.1 },
    shingle: { color: '#7d7469', color2: '#665d54', surface: 'wood', roughness: 0.85, grain: 0.5 },
    siloMetal: { color: '#c3c7c8', color2: '#a7a9a6', surface: 'metal', roughness: 0.42, metalness: 0.6, grain: 1.2 },
    darkMetal: { color: '#4e5357', color2: '#6a5b4d', surface: 'metal', roughness: 0.5, metalness: 1, grain: 0.7 },
    brass: { color: '#d9a441', surface: 'metal', roughness: 0.25, metalness: 1, grain: 0.3 },
    stone: { color: '#b9b1a3', color2: '#8f897c', surface: 'stone', roughness: 0.88, grain: 0.7 },
    hay: { color: '#e8c26c', color2: '#cda04a', surface: 'fur', roughness: 0.95, subsurface: 0.35, grain: 0.35 },
    straw: { color: '#e2bf6e', color2: '#b88f45', surface: 'grass', roughness: 0.9, subsurface: 0.5, grain: 0.3 },
    rope: { color: '#b8976a', surface: 'fabric', roughness: 0.95, grain: 0.06 },
    wicker: { color: '#b98a4f', color2: '#8c6233', surface: 'fabric', roughness: 0.85, grain: 0.12 },
    plaidShirt: { color: '#3f6d8c', color2: '#7ba3b8', surface: 'fabric', roughness: 0.9, grain: 0.16 },
    page: { color: '#f6efe0', surface: 'paper', roughness: 0.85, subsurface: 0.3, grain: 0.3 },
    warmGlass: { color: '#ffcf87', surface: 'glass', roughness: 0.12, glow: 0.7, grain: 1 },
    lampGlow: { color: '#ffc36b', surface: 'plain', roughness: 0.4, glow: 4 },
    shibaCoat: { color: '#d58a45', color2: '#b9692c', surface: 'fur', roughness: 0.88, subsurface: 0.3, grain: 0.14 },
    creamCoat: { color: '#f7ead2', color2: '#ecd6b2', surface: 'fur', roughness: 0.9, subsurface: 0.35, grain: 0.14 },
    foxCoat: { color: '#d4602a', color2: '#b1431b', surface: 'fur', roughness: 0.86, subsurface: 0.3, grain: 0.14 },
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
  characters: { shiba, cat, cow, sheep, fox, pig, hen, duck, shibaRings },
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
    { object: 'picnic', at: [4.7, 0, -0.7], turn: 24 },
    { object: 'washing', at: [-7.3, 0, -3.9], turn: 14 },
    { object: 'sunflower', row: { points: [[-8, 10.4], [-2.6, 10.4]], count: 9 }, turn: 160, scale: 1.05 },
    { object: 'sunflower', at: [-10.75, 0, -7.9], turn: 30, scale: 1.2 }, { object: 'sunflower', at: [-11.15, 0, -7.7], turn: 10 }, { object: 'sunflower', at: [-1.15, 0, -8.1], turn: 30, scale: 1.1 },
    { object: 'tulips', row: { points: [[-8, 5.95], [-2.9, 5.95]], count: 11 } },
    { object: 'tulips', scatter: { count: 16, area: [1.9, 1.2, 3.6, 3.6], seed: 31, scale: [0.8, 1.15], keepOff: 0.5 } },
    { object: 'pebble', row: { points: [[-1.15, 5.9], [-2.95, 2.4], [-3.35, 0.2], [-5.3, -4.4]], count: 11 } },
    { object: 'pebble', row: { points: [[-0.2, 4.0], [-1.2, 1.6], [0.6, -1.3], [4.6, -2.6]], count: 9 }, turn: 90 },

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
    grade: { exposure: 1.14, temperature: 0.06, contrast: 1.03, saturation: 1.08, shadows: '#4d6a80', highlights: '#ffe9c2', vignette: 0.16 },
    air: { color: '#ffe6c0', density: 0.13 },
    effects: { focus: 0.45, rim: { color: '#ffe3b0', strength: 0.5 }, bloom: 0.36 },
  },
  look: {
    noise: 0.7, normal: 0.85, roughness: 0.8, ao: 0.65, sky: 0.85, shadow: 0.3,
    reflection: 0.85, subsurface: 0.7, volumetric: 0.35, motionBlur: 0.2, grade: 0.75, particles: 0.65,
  },
}
