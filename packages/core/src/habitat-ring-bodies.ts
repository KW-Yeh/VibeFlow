/*
 * Bodies of rings for the built-in themes (docs/features/habitat-rings). The shiba was made by hand; the other
 * animals on four legs are that dog drawn out to their own measures, so its edge loops, joints and muscles come
 * along. Birds and people have rings of their own. Plain data comes out, as from habitat-build.ts.
 */
import { ball, eyes, pair, pairJoints, r3, RAD, ring } from './habitat-build'
import type { ThemeCharacter, ThemeLimb, ThemePart, ThemeRing, ThemeSkin, ThemeStroke, Vec2, Vec3 } from './habitat-theme'

/**
 * The same dog with a body of rings (docs/features/habitat-rings): on trial beside the one of melted parts. Its back,
 * neck, tail and paws bend as well.
 */
export const shibaRings: ThemeCharacter = {
  label: '柴犬（環形試作）', gait: 'quadruped', height: 0.95, speed: 1.1, trial: true,
  parts: [
    ring(0.315, 0.05, [0, 0.632, 0.238], 'accent', { joint: 'neck', turn: [24, 0, 0] }),
    ball([0.05, 0.06, 0.05], [0, 0.545, 0.392], 'brass', { joint: 'neck' }),
    ball([0.064, 0.042, 0.045], [0, 0.768, 0.578], 'darkSkin', { joint: 'head', blend: 0.02 }),
    ...pair(ball([0.03, 0.03, 0.034], [0.02, 0.759, 0.577], 'darkSkin', { joint: 'head', blend: 0.02 })),
    ball([0.022, 0.03, 0.03], [0, 0.75, 0.579], 'darkSkin', { joint: 'head', blend: 0.02 }),
    ...pair(ball([0.013, 0.01, 0.008], [0.0165, 0.759, 0.5945], 'nostril', { joint: 'head', turn: [0, 20, 25] })),
    ball([0.052, 0.016, 0.08], [0, 0.694, 0.495], 'pinkSkin', { joint: 'jaw' }),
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
        { at: [0, 0.684, 0.43], size: [0.13, 0.065] },
        { at: [0, 0.682, 0.475], size: [0.105, 0.048] },
        { at: [0, 0.685, 0.52], size: [0.06, 0.032] },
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
    coat: {
      comb: [
        // Face: as short as velvet on the muzzle, longer the further back, a ruff behind the cheeks.
        { at: [0, 0.775, 0.57], to: [0, 0.81, 0.45], reach: 0.05, length: 0.18, lay: 0.85 },
        { at: [0.05, 0.735, 0.56], to: [0.115, 0.73, 0.44], reach: 0.05, length: 0.2, lay: 0.8, mirror: true },
        { at: [0, 0.68, 0.54], to: [0, 0.665, 0.42], reach: 0.05, length: 0.25, lay: 0.7 },
        { at: [0, 0.83, 0.46], to: [0, 0.945, 0.31], reach: 0.07, length: 0.35, lay: 0.75 },
        { at: [0.075, 0.855, 0.44], to: [0.11, 0.935, 0.32], reach: 0.06, length: 0.33, lay: 0.75, mirror: true },
        { at: [0.13, 0.82, 0.43], to: [0.185, 0.83, 0.28], reach: 0.06, length: 0.6, lay: 0.75, mirror: true },
        { at: [0, 0.955, 0.28], to: [0, 0.85, 0.14], reach: 0.1, length: 0.83, lay: 0.75 },
        { at: [0.11, 0.755, 0.44], to: [0.185, 0.735, 0.33], reach: 0.07, length: 0.85, lay: 0.6, mirror: true },
        { at: [0.165, 0.73, 0.35], to: [0.2, 0.67, 0.22], reach: 0.1, length: 2.3, lay: 0.55, mirror: true },
        { at: [0.108, 0.925, 0.285], to: [0.131, 1.08, 0.29], reach: 0.05, length: 0.28, lay: 0.8, mirror: true },
        // Trunk: close along the back, full on neck and breast.
        { at: [0, 0.62, 0.34], to: [0, 0.36, 0.34], reach: 0.12, length: 1.65, lay: 0.6 },
        { at: [0.11, 0.67, 0.2], to: [0.155, 0.5, 0.13], reach: 0.1, length: 1.35, lay: 0.65, mirror: true },
        { at: [0, 0.63, 0.14], to: [0, 0.6, -0.33], reach: 0.13, length: 0.93, lay: 0.85 },
        { at: [0.17, 0.48, 0.12], to: [0.17, 0.41, -0.22], reach: 0.11, length: 0.83, lay: 0.85, mirror: true },
        { at: [0.165, 0.5, 0.17], to: [0.14, 0.29, 0.13], reach: 0.08, length: 0.68, lay: 0.85, mirror: true },
        { at: [0, 0.28, 0.16], to: [0, 0.27, -0.2], reach: 0.1, length: 0.83, lay: 0.7 },
        { at: [0.13, 0.52, -0.27], to: [0.155, 0.28, -0.22], reach: 0.09, length: 0.9, lay: 0.85, mirror: true },
        { at: [0.08, 0.46, -0.4], to: [0.11, 0.25, -0.32], reach: 0.07, length: 1.58, lay: 0.55, mirror: true },
        // Legs and paws.
        { at: [0.1, 0.29, 0.14], to: [0.1, 0.075, 0.165], reach: 0.065, length: 0.3, lay: 0.85, mirror: true },
        { at: [0.107, 0.22, -0.21], to: [0.1, 0.075, -0.265], reach: 0.06, length: 0.33, lay: 0.85, mirror: true },
        { at: [0.1, 0.08, 0.18], to: [0.1, 0.035, 0.27], reach: 0.05, length: 0.22, lay: 0.8, mirror: true },
        { at: [0.1, 0.075, -0.25], to: [0.1, 0.035, -0.17], reach: 0.05, length: 0.22, lay: 0.8, mirror: true },
        // A brush that follows the curl.
        { at: [0, 0.55, -0.33], to: [0, 0.7, -0.4], reach: 0.09, length: 1.8, lay: 0.55 },
        { at: [0, 0.7, -0.4], to: [0, 0.8, -0.32], reach: 0.08, length: 2.25, lay: 0.5 },
        { at: [0, 0.8, -0.32], to: [0, 0.72, -0.2], reach: 0.08, length: 1.95, lay: 0.5 },
      ],
      marks: [
        { at: [0.07, 0.882, 0.435], to: [0.088, 0.887, 0.42], reach: 0.04, material: 'creamCoat', soft: 0.9, strength: 0.9, ragged: 0.8, mirror: true },
        // Red deepens along the back, the crown and the tips of the ears, and pales on the inside of the legs.
        { at: [0, 0.62, 0.12], to: [0, 0.6, -0.32], reach: 0.14, material: 'shibaDeep', soft: 1, strength: 0.5, ragged: 2 },
        { at: [0, 0.95, 0.3], to: [0, 0.86, 0.15], reach: 0.13, material: 'shibaDeep', soft: 1, strength: 0.35, ragged: 2 },
        { at: [0, 0.86, 0.45], to: [0, 0.95, 0.32], reach: 0.022, material: 'shibaDeep', soft: 1, strength: 0.4, ragged: 1 },
        { at: [0, 0.68, -0.44], to: [0, 0.83, -0.36], reach: 0.08, material: 'shibaDeep', soft: 1, strength: 0.5, ragged: 2 },
        { at: [0.13, 1.08, 0.28], reach: 0.09, material: 'shibaDeep', soft: 1, strength: 0.6, mirror: true },
        { at: [0.065, 0.28, 0.13], to: [0.06, 0.1, 0.16], reach: 0.045, material: 'creamCoat', soft: 0.8, mirror: true },
        { at: [0.065, 0.3, -0.2], to: [0.06, 0.1, -0.26], reach: 0.045, material: 'creamCoat', soft: 0.8, mirror: true },
        { at: [0, 0.4, -0.42], reach: 0.1, material: 'creamCoat', soft: 0.7, ragged: 1.5 },
        // Ears: bare and pink inside, pale hair at the edge.
        { at: [0.108, 0.93, 0.345], to: [0.122, 1.005, 0.33], reach: 0.05, material: 'creamCoat', soft: 0.5, ragged: 0.5, mirror: true },
        { at: [0.11, 0.945, 0.335], to: [0.12, 0.995, 0.325], reach: 0.036, material: 'earSkin', soft: 0.7, ragged: 0.4, hair: 0.3, mirror: true },
        // Dark skin round the eyes and along the lips.
        { at: [0.091, 0.816, 0.462], reach: 0.05, material: 'shibaDeep', soft: 0.6, strength: 0.7, ragged: 0.3, mirror: true },
        { at: [0.0885, 0.816, 0.455], reach: 0.038, material: 'darkSkin', soft: 0.25, ragged: 0, hair: 0, mirror: true },
        { at: [0, 0.742, 0.59], to: [0, 0.703, 0.58], reach: 0.005, material: 'darkSkin', soft: 0.7, strength: 0.9, ragged: 0, hair: 0.2 },
        { at: [0, 0.702, 0.58], to: [0.04, 0.694, 0.548], reach: 0.011, material: 'darkSkin', soft: 0.5, ragged: 0, hair: 0.2, mirror: true },
        { at: [0.04, 0.694, 0.548], to: [0.078, 0.706, 0.48], reach: 0.01, material: 'darkSkin', soft: 0.5, ragged: 0, hair: 0.2, mirror: true },
        // Whisker roots.
        ...[[0.05, 0.737, 0.555], [0.06, 0.726, 0.54], [0.063, 0.742, 0.535], [0.07, 0.729, 0.518]].map(([x, y, z]) => ({ at: [x, y, z] as Vec3, reach: 0.0045, material: 'shibaDeep', soft: 0.8, strength: 0.7, ragged: 0, mirror: true })),
        // Between the toes.
        ...[0.082, 0.118].flatMap((x) => [0.262, -0.17].map((z) => ({ at: [x, 0.065, z] as Vec3, to: [x, 0.02, z + 0.015] as Vec3, reach: 0.008, material: 'shibaDeep', soft: 1, strength: 0.6, ragged: 0, mirror: true }))),
      ],
    },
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
  eyes: eyes(0.091, 0.816, 0.451, 0.063).map((eye) => ({ ...eye, iris: 'shibaIris', lid: 'shibaCoat' })),
}


const trial = (old: ThemeCharacter): Pick<ThemeCharacter, 'label' | 'gait' | 'height' | 'speed' | 'trial'> =>
  ({ label: `${old.label}（環形試作）`, gait: old.gait, height: old.height, speed: old.speed, trial: true })
const at3 = (v: readonly number[]) => v.map(r3) as Vec3
const two = (a: number, b: number): Vec2 => [r3(a), r3(b)]
const mix = (a: number, b: number, t: number) => a + (b - a) * t
/** Patches and pale bellies of a melted body, as paint. A coat that comes back over a patch does so here too. */
function painted(old: ThemeCharacter, coats: string[]): NonNullable<ThemeSkin['paint']> {
  const spots = old.parts.filter((p) => p.shape === 'sphere' && p.blend && ['body', 'head'].includes(p.joint ?? 'body'))
  return spots.filter((p, i) => !coats.includes(p.material) || (p.joint === 'head' && spots.slice(0, i).some((q) => q.joint === 'head' && !coats.includes(q.material))))
    // The new body does not lie exactly where the old one did; pale fronts reach a little further.
    .map((p) => ({ at: p.at!, size: at3(p.size.map((v, k) => Math.max(0.03, (p.joint === 'head' && k === 2 ? 0.03 : 0) + v * (p.joint !== 'head' && p.at![0] === 0 && k ? 1.38 : p.joint === 'head' && p.at![0] === 0 && k === 1 && !coats.includes(p.material) ? 1.5 : 1.16)))), material: p.material }))
}

// ---- On four legs ----

export interface BeastMeasures {
  coat: string
  /** Where they are not the coat: the head, the lower legs, the paws, the top of the head, the muzzle. */
  face?: string
  shank?: string
  paws?: string
  top?: string
  muzzled?: string
  /** How far the jaw is lifted to close under a deep muzzle. */
  jaw?: number
  /** The inside of the mouth. */
  mouth?: string
  earTip?: string
  /** Hooves in place of paws, of this material. */
  hoof?: string
  /** Width, height, length, and the middle's height and place ahead. */
  skull: [wide: number, tall: number, long: number, y: number, z: number]
  /** Width, height, its middle's height, and how far ahead its tip is. */
  muzzle: [wide: number, tall: number, y: number, tip: number]
  /** Each measure: width, height, and the middle's height. */
  trunk: { from: number; to: number; hind: Vec3; waist: Vec3; chest: Vec3 }
  /** Front x and z, hind x and z, and how thick they are beside the shiba's. */
  legs: [number, number, number, number, number]
  /** How strongly muscles show, and brows and cheeks. */
  form?: number
  brow?: number
  /** Root to tip: height, place ahead, thickness. */
  tail?: [y: number, z: number, thick: number, material?: string][]
  sculpt?: ThemeStroke[]
}

interface Slice { z: number; y: number; w: number; h: number }
const slices = (limb: ThemeLimb): Slice[] => limb.rings.map(({ at, size }) => ({ z: at[2], y: at[1], w: size[0], h: size[1] }))
const between = (a: Slice, b: Slice, t: number): Slice => ({ z: mix(a.z, b.z, t), y: mix(a.y, b.y, t), w: mix(a.w, b.w, t), h: mix(a.h, b.h, t) })

/** Carries what lies on or near one tube over to the same place on another with as many rings. */
function carry(from: Slice[], to: Slice[]) {
  const where = (z: number) => {
    let i = 0
    while (i < from.length - 2 && z > from[i + 1].z) i++
    const t = (z - from[i].z) / (from[i + 1].z - from[i].z), k = Math.min(1, Math.max(0, t))
    const a = between(from[i], from[i + 1], k), b = between(to[i], to[i + 1], k)
    const long = (to[i + 1].z - to[i].z) / (from[i + 1].z - from[i].z)
    return { a, b, z: b.z + (z - a.z) * long, wide: b.w / a.w, tall: b.h / a.h }
  }
  const at = ([x, y, z]: Vec3): Vec3 => { const s = where(z); return at3([x * s.wide, s.b.y + (y - s.a.y) * s.tall, s.z]) }
  const scale = (p: Vec3) => { const s = where(p[2]); return [s.wide, s.tall] as const }
  return { at, scale }
}
type Carry = ReturnType<typeof carry>

const DOG = shibaRings.skin!
/** How much lower the jaw of those whose lips are not drawn hangs. */
const SLACK = 0.013
const [DOG_TRUNK, DOG_HEAD, DOG_NECK, DOG_FORE, DOG_HIND, , , DOG_JAW, DOG_EYE, DOG_MOUTH] = DOG.limbs
const moved = ({ at, scale }: Carry, rings: ThemeRing[], of = 1): ThemeRing[] => rings.map((r) => { const [w, h] = scale(r.at); return { ...r, at: at(r.at), size: two(r.size[0] * w * of, r.size[1] * h * of) } })
const stroked = ({ at, scale }: Carry, s: ThemeStroke, form: number): ThemeStroke => {
  const [w, h] = scale(s.at), k = Math.sqrt(w * h)
  return { ...s, at: at(s.at), ...(s.to ? { to: at(s.to) } : {}), reach: r3(s.reach * k), push: Math.round(s.push * k * form * 1e4) / 1e4 }
}

function trunkOf({ from, to, hind, waist, chest }: BeastMeasures['trunk']): Slice[] {
  const own = slices(DOG_TRUNK), first = own[0].z, long = own[own.length - 1].z - first
  const close = [0.46, 0.79, 1, 1, 1, 1, 1, 1, 0.97, 0.81, 0.47]
  return own.map(({ z }, i) => {
    const t = (z - first) / long
    const [a, b, k] = t < 0.45 ? [hind, waist, Math.max(0, (t - 0.15) / 0.3)] : [waist, chest, Math.min(1, (t - 0.45) / 0.3)]
    const s = k * k * (3 - 2 * k), m = a.map((v, n) => mix(v, b[n], s))
    return { z: from + (to - from) * t, y: m[2], w: m[0] * close[i], h: m[1] * close[i] }
  })
}

function headOf([w, h, long, y, z]: BeastMeasures['skull'], [mw, mh, my, tip]: BeastMeasures['muzzle']): Slice[] {
  const skull = [[-0.97, 0.47, 0.48], [-0.79, 0.75, 0.78], [-0.39, 0.95, 0.97], [0.06, 1, 1], [0.52, 0.935, 0.9], [0.83, 0.73, 0.7]]
    .map(([t, kw, kh], i) => ({ z: z + (t * long) / 2, y: y + [0.015, 0.015, 0.015, 0, -0.015, -0.05][i] * h, w: w * kw, h: h * kh }))
  const face = skull[5].z
  return [...skull, ...[[0.25, 1.16, 1.2], [0.67, 1, 1], [1, 0.68, 0.67]].map(([t, kw, kh]) => ({ z: face + (tip - face) * t, y: my, w: mw * kw, h: mh * kh }))]
}

/** The dog's leg, as long as from `root` to the ground and `thick` times as thick. */
function legOf(limb: ThemeLimb, hip: Vec2, x: number, z: number, root: number, thick: number, { shank, paws, hoof }: BeastMeasures) {
  const ankle = limb.rings.find((r) => r.at[1] < 0.1)!.at, top = limb.rings[0].at[1]
  const at = ([px, py, pz]: readonly number[]): Vec3 => {
    const low = ankle[1] * thick, up = (root - low) / (top - ankle[1])
    const y = py <= ankle[1] ? py * thick : low + (py - ankle[1]) * up
    const lean = Math.min(1.25, root / top) * (hoof ? 0.35 : 1), heel = z + (ankle[2] - hip[1]) * lean
    return at3([x + (px - hip[0]) * thick, y, py <= ankle[1] ? heel + (pz - ankle[2]) * thick : z + (pz - hip[1]) * lean])
  }
  const heel = limb.rings.length - 4
  const rings = limb.rings.map((r, i): ThemeRing => ({
    at: at(r.at), size: two(r.size[0] * thick, r.size[1] * thick),
    ...(r.material ? (paws ? { material: paws } : {}) : shank && i > (hoof ? 0 : 2) ? { material: shank } : {}),
  }))
  if (hoof) {
    const [hx, , hz] = at([ankle[0], ankle[1], ankle[2]])
    rings.splice(heel, 4, { at: at3([hx, 0.125 * thick, hz]), size: two(0.082 * thick, 0.086 * thick), ...(shank ? { material: shank } : {}) },
      ...([[0.094, 0.1, 0.006], [0.084, 0.11, 0.01], [0.02, 0.122, 0.018]] as Vec3[]).map(([y, s, ahead], i) => ({ at: at3([hx, y * thick, hz + ahead * thick]), size: two(s * thick, s * 1.08 * thick), ...(i || shank ? { material: i ? hoof : shank } : {}) })))
  }
  return { rings, at }
}

const EAR = { cone: [[0, 1, 1.06], [0.33, 0.79, 0.78], [0.72, 0.43, 0.45], [1, 0.085, 0.15]], other: [[0.06, 0.62, 0.9], [0.36, 1, 1], [0.72, 0.92, 0.9], [0.95, 0.46, 0.5]] }
/** An ear from the melted one: upright, or lying out to the side. */
function earOf(ear: ThemePart, tip?: string): ThemeRing[] {
  const flat = ear.size[0] > ear.size[1] * 1.5, long = flat ? ear.size[0] : ear.size[1], a = (ear.turn?.[2] ?? 0) * RAD, back = (ear.turn?.[0] ?? 0) * RAD
  const way = flat ? [Math.cos(a), Math.sin(a), 0] : [-Math.sin(a), Math.cos(a) * Math.cos(back), Math.sin(back)]
  return (ear.shape === 'cone' ? EAR.cone : EAR.other).map(([t, w, d], i) => ({
    at: at3(ear.at!.map((v, k) => v + way[k] * long * (t - 0.5))),
    size: flat ? two(ear.size[2] * w, ear.size[1] * d) : two(ear.size[0] * w, ear.size[2] * d),
    ...(tip && i > 1 ? { material: tip } : {}),
  }))
}

export function beastOfRings(old: ThemeCharacter, m: BeastMeasures): ThemeCharacter {
  const { coat, face = coat, form = 1, brow = 0.5, paws = coat } = m
  const trunk = trunkOf(m.trunk), head = headOf(m.skull, m.muzzle)
  const onTrunk = carry(slices(DOG_TRUNK), trunk), onHead = carry(slices(DOG_HEAD), head)
  const as = (list: Slice[]): ThemeRing[] => list.map((s) => ({ at: at3([0, s.y, s.z]), size: two(s.w, s.h) }))
  const bare = (rings: ThemeRing[]): ThemeRing[] => rings.map(({ at, size }) => ({ at, size }))

  const belly = Math.min(...trunk.slice(2, 9).map((s) => s.y - s.h / 2)), root = belly + 0.14 * trunk[5].h, [fx, fz, hx, hz, thick] = m.legs
  const fore = legOf(DOG_FORE, [0.1, 0.145], fx, fz, root, thick, { ...m, paws }), hind = legOf(DOG_HIND, [0.1, -0.215], hx, hz, root * 1.06, thick, { ...m, paws })

  // The neck runs through the collar it always wore.
  const collar = old.parts.find((p) => p.shape === 'torus' && p.material === 'accent')!, lean = (collar.turn?.[0] ?? 0) * RAD
  const round = collar.size[0] - collar.size[1] * 1.25, necks = [-0.34, 0.3].map((t, i): ThemeRing => ({
    at: at3([0, collar.at![1] + Math.cos(lean) * round * t, collar.at![2] + Math.sin(lean) * round * t]), size: two(round * (i ? 1 : 1.1), round * (i ? 0.97 : 1.08)),
  }))

  const jawAt = old.parts.find((p) => p.joint === 'jaw')!.material
  const ear = old.parts.find((p) => p.joint === 'earL')!, eye = old.eyes![0].size
  const eyeAt = onHead.at([0.091, 0.816, 0.447]).map((v, i) => r3(v + (i === 2 ? 0.014 * (m.skull[2] / 0.33) : 0))) as Vec3, k = eye / 0.05
  const tail = m.tail?.map(([y, z, s, material]): ThemeRing => ({ at: [0, y, z], size: [s, s], ...(material ? { material } : {}) }))
  const limbs: ThemeLimb[] = [
    { ...DOG_TRUNK, material: coat, rings: as(trunk) },
    { ...DOG_HEAD, material: face, rings: as(head) },
    { ...DOG_NECK, material: coat, rings: necks },
    { ...DOG_FORE, material: coat, rings: fore.rings },
    { ...DOG_HIND, material: coat, rings: hind.rings },
    { joints: ['earL'], material: ear.material, from: 1, open: [2, 1], mirror: true, rings: earOf(ear, m.earTip) },
    { ...DOG_JAW, material: jawAt, rings: moved(onHead, DOG_JAW.rings.map((r) => ({ ...r, at: at3([r.at[0], r.at[1] - SLACK, r.at[2]]) }))).map((r) => ({ ...r, at: at3([r.at[0], r.at[1] + (m.jaw ?? 0), r.at[2]]) })) },
    { ...DOG_EYE, material: face, rings: DOG_EYE.rings.map((r) => ({ at: at3([eyeAt[0] + (r.at[0] - 0.091) * k, eyeAt[1], eyeAt[2] + (r.at[2] - 0.462) * k]), size: two(r.size[0] * k, r.size[1] * k) })) },
    { ...DOG_MOUTH, material: m.muzzled ?? face, rings: bare(moved(onHead, DOG_MOUTH.rings)).map((r) => ({ ...r, material: m.mouth ?? 'darkSkin' })) },
    ...(tail ? [{ joints: ['tail', 'tail2', 'tail3'], material: coat, from: 0, open: [2, 2] as Vec2, rings: tail }] : []),
  ]
  const isFace = (s: ThemeStroke) => s.at[1] > 0.66, isLeg = (s: ThemeStroke) => s.at[1] < 0.265
  const sculpt = DOG.sculpt!.flatMap((s) => {
    if (isFace(s)) return s.at[1] > 0.95 && s.mirror ? [] : [stroked(onHead, s, s.reach < 0.02 ? 1 : brow)]
    if (!isLeg(s)) return [stroked(onTrunk, s, form)]
    if (m.hoof) return []
    const { at } = s.at[2] > 0 ? fore : hind
    return [{ ...s, at: at(s.at), ...(s.to ? { to: at(s.to) } : {}), reach: r3(s.reach * thick), push: Math.round(s.push * thick * form * 1e4) / 1e4 }]
  })
  const tailAt = (t: number): Vec3 => { const s = t * (tail!.length - 1), i = Math.min(tail!.length - 2, Math.floor(s)); return at3([0, 1, 2].map((n) => mix(tail![i].at[n], tail![i + 1].at[n], s - i))) }
  const dog = shibaRings.joints

  return {
    ...trial(old),
    parts: old.parts.flatMap((p): ThemePart[] => {
      const joint = p.joint ?? 'body'
      // What hangs on the collar goes with it; what is one with the body is rings now.
      if (joint === 'body') return p.blend ? [] : [{ ...p, joint: 'neck' }]
      if (joint === 'head') return p.material === 'cheek' || p.blend && p.shape !== 'cylinder' ? [] : [p]
      if (/^ear/.test(joint)) return p.material === ear.material || p.material === m.earTip ? [] : [p]
      return joint === 'tail' && !tail ? [p] : []
    }),
    skin: {
      limbs,
      paint: [
        ...painted(old, [coat, face]),
        ...(m.top ? [{ at: at3([0, m.skull[3] + m.skull[1] * 0.45, m.skull[4] - m.skull[2] * 0.2]), size: at3([m.skull[0] * 1.25, m.skull[1] * 1.05, m.skull[2] * 1.05]), material: m.top }] : []),
        ...(m.muzzled ? [{ at: at3([0, m.muzzle[2], m.muzzle[3] - 0.02]), size: at3([m.muzzle[0] * 1.5, m.muzzle[1] * 1.45, (m.muzzle[3] - head[5].z) * 1.9]), material: m.muzzled }] : []),
      ].slice(0, 24),
      sculpt: [...sculpt, ...(m.sculpt ?? [])],
    },
    joints: pairJoints({
      spine: { pivot: onTrunk.at(dog.spine.pivot) },
      chest: { pivot: onTrunk.at(dog.chest.pivot), parent: 'spine' },
      neck: { pivot: at3([0, collar.at![1] - Math.cos(lean) * round * 0.6, collar.at![2] - Math.sin(lean) * round * 0.6]), parent: 'chest' },
      head: { pivot: onHead.at(dog.head.pivot), parent: 'neck' },
      jaw: { pivot: onHead.at(dog.jaw.pivot), parent: 'head' },
      earL: { pivot: old.joints.earL.pivot, parent: 'head' },
      tail: { pivot: tail ? tailAt(0.05) : old.joints.tail.pivot },
      ...(tail ? { tail2: { pivot: tailAt(0.36), parent: 'tail' }, tail3: { pivot: tailAt(0.66), parent: 'tail2' } } : {}),
      legFL: { pivot: fore.at(dog.legFL.pivot), parent: 'chest' },
      shinFL: { pivot: fore.at(dog.shinFL.pivot), parent: 'legFL' },
      footFL: { pivot: fore.at(dog.footFL.pivot), parent: 'shinFL' },
      pawFL: { pivot: fore.at(dog.pawFL.pivot), parent: 'footFL' },
      legBL: { pivot: hind.at(dog.legBL.pivot) },
      shinBL: { pivot: hind.at(dog.shinBL.pivot), parent: 'legBL' },
      footBL: { pivot: hind.at(dog.footBL.pivot), parent: 'shinBL' },
      pawBL: { pivot: hind.at(dog.pawBL.pivot), parent: 'footBL' },
    }),
    eyes: eyes(eyeAt[0], eyeAt[1], eyeAt[2], eye),
  }
}

// ---- Birds ----

type Row = [y: number, z: number, wide: number, deep: number, material?: string]
const rows = (list: Row[]): ThemeRing[] => list.map(([y, z, w, h, material]) => ({ at: [0, y, z], size: [w, h], ...(material ? { material } : {}) }))
type Spot = [x: number, y: number, z: number, a: number, b: number, material?: string]
const spots = (list: Spot[]): ThemeRing[] => list.map(([x, y, z, a, b, material]) => ({ at: [x, y, z], size: [a, b], ...(material ? { material } : {}) }))

/** Beak, comb and toes stay parts of their own; everything feathered is one surface. */
const birdParts = (old: ThemeCharacter, feathers: string[]) => old.parts.filter((p) => !feathers.includes(p.material) || (p.joint === 'tail' && p.shape === 'sphere' && p.size[1] > 0.2) || (p.joint === 'head' && Math.max(...p.size) < 0.12))
  .filter((p) => !(p.shape === 'cylinder' && p.joint?.startsWith('leg')) && p.material !== 'creamCoat')

/** A bird looks over its own back: with a joint in the neck the turn is shared and the neck stays round. */
const birdJoints = (old: ThemeCharacter, neck: Vec3): ThemeCharacter['joints'] => ({ ...old.joints, neck: { pivot: neck }, head: { ...old.joints.head, parent: 'neck' } })

export function henOfRings(old: ThemeCharacter): ThemeCharacter {
  const coat = 'henFeather'
  return {
    ...trial(old), parts: birdParts(old, [coat, 'henWing', 'henTail']), joints: birdJoints(old, [0, 0.53, 0.15]), eyes: old.eyes,
    skin: {
      limbs: [
        { joints: ['body'], material: coat, rings: rows([[0.45, -0.28, 0.12, 0.14], [0.435, -0.25, 0.2, 0.22], [0.41, -0.19, 0.28, 0.31], [0.38, -0.11, 0.34, 0.36], [0.365, -0.03, 0.365, 0.375], [0.37, 0.05, 0.36, 0.375], [0.385, 0.13, 0.32, 0.345], [0.4, 0.2, 0.24, 0.27], [0.405, 0.245, 0.13, 0.15]]) },
        { joints: ['head'], material: coat, rings: rows([[0.69, 0.105, 0.09, 0.09], [0.69, 0.125, 0.145, 0.145], [0.69, 0.165, 0.19, 0.19], [0.69, 0.21, 0.198, 0.198], [0.688, 0.25, 0.17, 0.165], [0.685, 0.28, 0.115, 0.11], [0.683, 0.295, 0.06, 0.06]]) },
        { joints: ['body', 'neck', 'head'], material: coat, from: 0, to: 1, open: [4, 2], rings: rows([[0.515, 0.14, 0.235, 0.225], [0.56, 0.16, 0.2, 0.19], [0.605, 0.175, 0.175, 0.165]]) },
        { joints: ['wingL'], material: 'henWing', from: 0, open: [2, 2], mirror: true, rings: spots([[0.172, 0.41, 0.075, 0.13, 0.06], [0.187, 0.4, 0.02, 0.2, 0.062], [0.19, 0.39, -0.06, 0.2, 0.06], [0.182, 0.39, -0.14, 0.16, 0.05], [0.168, 0.4, -0.22, 0.11, 0.04, 'henTail'], [0.156, 0.41, -0.28, 0.05, 0.024, 'henTail']].map(([x, y, z, tall, thin, c]) => [x, y, z, thin, tall, c] as Spot)) },
        { joints: ['tail'], material: 'henTail', from: 0, open: [4, 1], rings: rows([[0.53, -0.24, 0.13, 0.13], [0.585, -0.28, 0.13, 0.13], [0.63, -0.31, 0.11, 0.1], [0.66, -0.325, 0.05, 0.05]]) },
        { joints: ['legL'], material: coat, from: 0, open: [2, 2], mirror: true, rings: spots([[0.088, 0.235, 0.01, 0.125, 0.14], [0.087, 0.19, 0.01, 0.1, 0.11], [0.086, 0.158, 0.01, 0.06, 0.064], [0.085, 0.145, 0.01, 0.036, 0.038, 'beak'], [0.085, 0.085, 0.01, 0.032, 0.033, 'beak'], [0.085, 0.03, 0.012, 0.038, 0.038, 'beak'], [0.085, 0.014, 0.015, 0.04, 0.04, 'beak']]) },
      ],
      paint: [{ at: [0, 0.25, 0], size: [0.3, 0.19, 0.36], material: 'creamCoat' }],
      sculpt: [
        { at: [0, 0.47, 0.245], to: [0, 0.38, 0.265], reach: 0.1, push: 0.022 },
        { at: [0.07, 0.7, 0.265], reach: 0.035, push: -0.006, mirror: true },
        { at: [0.075, 0.66, 0.24], reach: 0.045, push: 0.008, mirror: true },
        // Feathers in rows on the wing.
        ...[-0.02, -0.085, -0.15].map((z) => ({ at: [0.215, 0.47, z + 0.02] as Vec3, to: [0.215, 0.32, z - 0.025] as Vec3, reach: 0.022, push: -0.008, mirror: true })),
      ],
    },
  }
}

export function duckOfRings(old: ThemeCharacter): ThemeCharacter {
  const coat = 'duckFeather'
  return {
    ...trial(old), parts: birdParts(old, [coat]), joints: birdJoints(old, [0, 0.47, 0.175]), eyes: old.eyes,
    skin: {
      limbs: [
        { joints: ['body'], material: coat, rings: rows([[0.415, -0.4, 0.09, 0.07], [0.39, -0.355, 0.17, 0.14], [0.35, -0.27, 0.28, 0.235], [0.315, -0.17, 0.36, 0.3], [0.3, -0.07, 0.385, 0.325], [0.3, 0.03, 0.385, 0.33], [0.315, 0.12, 0.35, 0.325], [0.335, 0.2, 0.27, 0.27], [0.345, 0.25, 0.15, 0.15]]) },
        { joints: ['head'], material: coat, rings: rows([[0.69, 0.11, 0.1, 0.1], [0.692, 0.135, 0.165, 0.165], [0.695, 0.18, 0.215, 0.215], [0.695, 0.23, 0.222, 0.22], [0.692, 0.275, 0.19, 0.185], [0.688, 0.31, 0.13, 0.12], [0.686, 0.325, 0.07, 0.065]]) },
        { joints: ['body', 'neck', 'head'], material: coat, from: 0, to: 1, open: [4, 2], rings: rows([[0.44, 0.16, 0.215, 0.215], [0.495, 0.178, 0.165, 0.16], [0.55, 0.186, 0.15, 0.145], [0.6, 0.192, 0.155, 0.15]]) },
        { joints: ['wingL'], material: coat, from: 0, open: [2, 2], mirror: true, rings: spots([[0.185, 0.35, 0.09, 0.07, 0.11], [0.2, 0.345, 0.03, 0.072, 0.18], [0.205, 0.335, -0.06, 0.07, 0.19], [0.195, 0.34, -0.16, 0.058, 0.155], [0.172, 0.365, -0.25, 0.042, 0.1], [0.15, 0.39, -0.31, 0.024, 0.045]]) },
        { joints: ['tail'], material: coat, from: 0, open: [4, 1], rings: rows([[0.435, -0.37, 0.1, 0.07], [0.462, -0.42, 0.095, 0.06], [0.495, -0.465, 0.07, 0.045], [0.52, -0.485, 0.035, 0.025]]) },
        { joints: ['legL'], material: coat, from: 0, open: [2, 2], mirror: true, rings: spots([[0.09, 0.175, 0, 0.105, 0.12], [0.09, 0.145, 0, 0.075, 0.08], [0.09, 0.125, 0, 0.044, 0.046, 'beak'], [0.09, 0.08, 0, 0.038, 0.04, 'beak'], [0.09, 0.03, 0.004, 0.044, 0.046, 'beak'], [0.09, 0.016, 0.008, 0.048, 0.05, 'beak']]) },
      ],
      sculpt: [
        { at: [0, 0.4, 0.26], to: [0, 0.3, 0.27], reach: 0.11, push: 0.022 },
        { at: [0.08, 0.66, 0.26], reach: 0.05, push: 0.01, mirror: true },
        { at: [0.083, 0.725, 0.29], reach: 0.035, push: -0.005, mirror: true },
      ],
    },
  }
}

// ---- People ----

export interface PersonMeasures { tall: number; wide: number; belly: number; skin: string; top: string; sleeves: string; cuffs: string; bottom: string; shoes: string; /** Trousers that widen below the knee. */ flare?: number }

/** `extras` are the person's hair, glasses and clothes, at the size they are drawn. */
export function personOfRings(old: ThemeCharacter, m: PersonMeasures, extras: ThemePart[]): ThemeCharacter {
  const { tall, wide, belly, skin, top, bottom } = m, shoulder = 0.178 * wide, hip = 0.085 * wide
  const big = (rings: ThemeRing[]): ThemeRing[] => rings.map((r) => ({ ...r, at: at3(r.at.map((v) => v * tall)), size: two(r.size[0] * tall, r.size[1] * tall) }))
  // One column from the crotch to the crown: [height, ahead, width, depth].
  const column = ([
    [0.775, 0, 0.13 * wide, 0.12, bottom], [0.8, 0, 0.24 * wide, 0.17, bottom], [0.85, 0, 0.3 * wide, 0.212 + belly * 0.5, bottom], [0.9, 0.0, 0.305 * wide, 0.214 + belly * 0.7, bottom],
    [0.912, belly * 0.1, 0.322 * wide, 0.228 + belly * 0.85], [0.95, belly * 0.18, 0.318 * wide, 0.222 + belly], [1.03, belly * 0.22, 0.305 * wide, 0.214 + belly], [1.11, belly * 0.15, 0.32 * wide, 0.22 + belly * 0.7],
    [1.19, 0, 0.345 * wide, 0.228 + belly * 0.3], [1.265, -0.002, 0.355 * wide, 0.215], [1.33, -0.006, 0.325 * wide, 0.175], [1.375, -0.01, 0.225 * wide, 0.14], [1.402, -0.008, 0.125 + 0.01 * wide, 0.118],
    [1.408, -0.006, 0.106, 0.106, skin], [1.45, 0, 0.1, 0.104, skin], [1.472, 0.012, 0.125, 0.145, skin], [1.49, 0.02, 0.172, 0.195, skin], [1.53, 0.01, 0.216, 0.226, skin],
    [1.57, 0.008, 0.24, 0.252, skin], [1.61, 0.004, 0.248, 0.262, skin], [1.65, 0, 0.25, 0.264, skin], [1.69, -0.002, 0.23, 0.246, skin], [1.721, -0.004, 0.185, 0.2, skin], [1.732, -0.005, 0.12, 0.13, skin],
  ] as Row[]).map(([y, z, w, d, material]): ThemeRing => ({ at: [0, y, z], size: [w, d], ...(material ? { material } : {}) }))
  const arm = shoulder + 0.02
  const limbs: ThemeLimb[] = [
    { joints: ['hips', 'body', 'neck', 'head'], material: top, around: 20, rings: big(column) },
    { joints: ['armL', 'foreL'], material: m.sleeves, from: 0, open: [2, 2], mirror: true, rings: big([
      { at: [shoulder * 0.86, 1.322, -0.002], size: [0.105, 0.12] }, { at: [arm - 0.014, 1.278, 0], size: [0.112, 0.122] }, { at: [arm, 1.19, 0], size: [0.1, 0.106] }, { at: [arm, 1.125, 0], size: [0.092, 0.097] },
      { at: [arm, 1.08, 0], size: [0.089, 0.095] }, { at: [arm, 1.035, 0.002], size: [0.088, 0.093], material: m.cuffs }, { at: [arm, 0.95, 0.004], size: [0.078, 0.083], material: m.cuffs },
      { at: [arm, 0.872, 0.005], size: [0.07, 0.075], material: m.cuffs }, { at: [arm, 0.862, 0.005], size: [0.05, 0.058], material: skin }, { at: [arm, 0.825, 0.008], size: [0.047, 0.08], material: skin },
      { at: [arm - 0.002, 0.785, 0.01], size: [0.043, 0.082], material: skin }, { at: [arm - 0.008, 0.752, 0.014], size: [0.034, 0.064], material: skin },
    ]) },
    { joints: ['legL', 'shinL'], material: bottom, from: 0, open: [3, 2], mirror: true, rings: big([
      { at: [hip * 1.04, 0.79, 0], size: [0.158 * Math.sqrt(wide), 0.185] }, { at: [hip * 1.02, 0.72, 0], size: [0.154 * Math.sqrt(wide), 0.172] }, { at: [hip, 0.62, 0.002], size: [0.142, 0.156] }, { at: [hip, 0.52, 0.004], size: [0.13, 0.142] },
      { at: [hip, 0.45, 0.006], size: [0.126, 0.138] }, { at: [hip, 0.38, 0.0], size: [0.124, 0.138] }, { at: [hip, 0.28, -0.004], size: [0.122, 0.136] }, { at: [hip, 0.17, 0], size: [0.126, 0.14] },
      { at: [hip, 0.112, 0.002], size: [0.13, 0.145] }, { at: [hip, 0.1, 0.004], size: [0.098, 0.112], material: m.shoes }, { at: [hip, 0.066, 0.03], size: [0.1, 0.115], material: m.shoes },
      { at: [hip, 0.052, 0.085], size: [0.104, 0.084], material: m.shoes }, { at: [hip, 0.045, 0.14], size: [0.1, 0.07], material: m.shoes }, { at: [hip, 0.04, 0.17], size: [0.07, 0.046], material: m.shoes },
    ].map((r) => r.at[1] < 0.5 && r.at[1] > 0.1 && !('material' in r) ? { ...r, size: r.size.map((v) => v * (1 + (m.flare ?? 0) * (0.5 - r.at[1]) / 0.4)) } : r) as ThemeRing[]) },
    { joints: ['head'], material: skin, from: 0, open: [2, 2], mirror: true, rings: big([{ at: [0.05, 1.612, 0.122], size: [0.06, 0.044] }, { at: [0.05, 1.612, 0.118], size: [0.046, 0.03] }, { at: [0.05, 1.612, 0.11], size: [0.032, 0.02] }]) },
    { joints: ['head'], material: skin, from: 0, open: [1, 2], mirror: true, rings: big([{ at: [0.126, 1.593, 0], size: [0.03, 0.05] }, { at: [0.137, 1.598, -0.006], size: [0.034, 0.066] }, { at: [0.145, 1.602, -0.01], size: [0.026, 0.056] }]) },
  ]
  const sculpt: ThemeStroke[] = ([
    // Nose, its wings, brows, cheekbones, lips, chin, jaw.
    { at: [0, 1.618, 0.14], to: [0, 1.58, 0.145], reach: 0.026, push: 0.014 }, { at: [0, 1.578, 0.145], reach: 0.026, push: 0.016 }, { at: [0.014, 1.573, 0.14], reach: 0.014, push: 0.005, mirror: true },
    { at: [0.03, 1.647, 0.13], to: [0.075, 1.645, 0.112], reach: 0.022, push: 0.005, mirror: true }, { at: [0.07, 1.565, 0.105], reach: 0.05, push: 0.006, mirror: true },
    { at: [0, 1.515, 0.125], reach: 0.02, push: -0.005 }, { at: [0, 1.494, 0.115], reach: 0.032, push: 0.009 },
    // Chest, waist, shoulder blades; folds where the sleeve, the knee and the trouser leg bend.
    { at: [0.075 * wide, 1.245, 0.11], reach: 0.1, push: 0.01, mirror: true }, { at: [0, 1.26, 0.11], to: [0, 1.15, 0.115], reach: 0.035, push: -0.005 }, { at: [0, 1.28, -0.11], to: [0, 1.0, -0.1], reach: 0.04, push: -0.01 },
    { at: [0.08 * wide, 1.27, -0.1], reach: 0.08, push: 0.009, mirror: true }, { at: [0.07 * wide, 0.87, -0.1], reach: 0.09, push: 0.015, mirror: true }, { at: [0, 0.9, -0.11], to: [0, 0.8, -0.09], reach: 0.03, push: -0.012 },
    ...[1.1, 1.06].map((y) => ({ at: [arm - 0.02, y, 0.05] as Vec3, to: [arm + 0.03, y + 0.012, 0.045] as Vec3, reach: 0.016, push: -0.006, mirror: true })),
    ...[0.475, 0.43].map((y) => ({ at: [hip - 0.03, y, -0.065] as Vec3, to: [hip + 0.03, y + 0.01, -0.065] as Vec3, reach: 0.02, push: -0.007, mirror: true })),
    { at: [hip, 0.455, 0.075], reach: 0.05, push: 0.007, mirror: true }, { at: [hip, 0.33, -0.07], reach: 0.08, push: 0.009, mirror: true },
    ...[0.15, 0.185].map((y) => ({ at: [hip - 0.04, y, 0.06] as Vec3, to: [hip + 0.04, y + 0.012, 0.06] as Vec3, reach: 0.016, push: -0.006, mirror: true })),
  ] as ThemeStroke[]).map((s) => ({ ...s, at: at3(s.at.map((v) => v * tall)), ...(s.to ? { to: at3(s.to.map((v) => v * tall)) } : {}), reach: r3(s.reach * tall), push: Math.round(s.push * tall * 1e4) / 1e4 }))
  return { ...trial(old), parts: extras, skin: { limbs, sculpt }, joints: old.joints, eyes: old.eyes }
}
