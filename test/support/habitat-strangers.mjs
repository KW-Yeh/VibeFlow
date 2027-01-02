/*
 * Characters no built-in theme has, written as a designer's agent would from GUIDE.md: what a body of rings
 * (`rings: true`) has to cope with. The materials are the farm's.
 */
const both = (part) => [part, { ...part, at: [-part.at[0], part.at[1], part.at[2]], joint: part.joint.replace(/L$/, 'R'), ...(part.turn ? { turn: [part.turn[0], -part.turn[1], -part.turn[2]] } : {}) }]
const ball = (material, size, at, extra = {}) => ({ shape: 'sphere', material, size, at, ...extra })
const pill = (material, size, at, extra = {}) => ({ shape: 'capsule', material, size, at, ...extra })
const joints = (list) => Object.fromEntries(Object.entries(list).flatMap(([name, pivot]) => (name.endsWith('L') ? [[name, { pivot }], [name.replace(/L$/, 'R'), { pivot: [-pivot[0], pivot[1], pivot[2]] }]] : [[name, { pivot }]])))
const eyes = (x, y, z, size) => [x, -x].map((v) => ({ at: [v, y, z], size, joint: 'head' }))
const character = (label, gait, height, parts, j, e) => ({ label, gait, height, rings: true, parts, joints: joints(j), eyes: e })
const coat = 'whiteCoat', dark = 'blackCoat'

export const STRANGERS = {
  panda: character('熊貓', 'quadruped', 0.9, [
    ball(coat, [0.46, 0.44, 0.62], [0, 0.4, -0.05], { blend: 0.08 }), ball(dark, [0.44, 0.42, 0.24], [0, 0.42, 0.17], { blend: 0.05 }),
    pill(coat, [0.28, 0.34, 0.28], [0, 0.55, 0.24], { turn: [35, 0, 0], blend: 0.07 }),
    { shape: 'torus', material: 'accent', size: [0.34, 0.05, 0.34], at: [0, 0.56, 0.24], turn: [35, 0, 0] },
    ball(coat, [0.46, 0.4, 0.4], [0, 0.7, 0.36], { joint: 'head', blend: 0.05 }), ball(coat, [0.2, 0.15, 0.16], [0, 0.62, 0.53], { joint: 'head', blend: 0.05 }),
    ...[0.11, -0.11].map((x) => ball(dark, [0.12, 0.13, 0.08], [x, 0.7, 0.52], { joint: 'head', blend: 0.02 })), ball('darkSkin', [0.06, 0.045, 0.04], [0, 0.665, 0.61], { joint: 'head' }),
    ...both(ball(dark, [0.14, 0.14, 0.07], [0.17, 0.88, 0.33], { joint: 'earL' })),
    ...both(pill(dark, [0.16, 0.36, 0.17], [0.14, 0.24, 0.17], { joint: 'legFL', blend: 0.05 })), ...both(ball(dark, [0.17, 0.11, 0.21], [0.14, 0.055, 0.19], { joint: 'legFL', blend: 0.05 })),
    ...both(pill(dark, [0.17, 0.34, 0.18], [0.15, 0.23, -0.22], { joint: 'legBL', blend: 0.05 })), ...both(ball(dark, [0.17, 0.11, 0.21], [0.15, 0.055, -0.2], { joint: 'legBL', blend: 0.05 })),
    ball(coat, [0.12, 0.12, 0.12], [0, 0.46, -0.37], { joint: 'tail', blend: 0.03 }),
  ], { head: [0, 0.6, 0.28], earL: [0.15, 0.83, 0.33], legFL: [0.14, 0.38, 0.17], legBL: [0.15, 0.37, -0.22], tail: [0, 0.45, -0.33] }, eyes(0.1, 0.705, 0.55, 0.045)),

  giraffe: character('長頸鹿', 'quadruped', 2.4, [
    ball('shibaCoat', [0.5, 0.52, 1.0], [0, 1.15, 0], { blend: 0.1 }), ball('shibaCoat', [0.44, 0.5, 0.5], [0, 1.2, 0.3], { blend: 0.1 }),
    pill('shibaCoat', [0.24, 1.0, 0.26], [0, 1.68, 0.6], { turn: [28, 0, 0], blend: 0.1 }),
    ball('shibaCoat', [0.26, 0.25, 0.36], [0, 2.15, 0.88], { joint: 'head', blend: 0.05 }), ball('creamCoat', [0.18, 0.16, 0.24], [0, 2.1, 1.05], { joint: 'head', blend: 0.05 }),
    ...both(ball('shibaCoat', [0.2, 0.05, 0.11], [0.2, 2.2, 0.8], { joint: 'earL', turn: [0, 0, 10] })),
    ...both(pill('shibaCoat', [0.15, 1.1, 0.17], [0.15, 0.6, 0.32], { joint: 'legFL', blend: 0.06 })), ...both(pill('shibaCoat', [0.15, 1.1, 0.17], [0.15, 0.6, -0.34], { joint: 'legBL', blend: 0.06 })),
    ...['legFL', 'legBL'].flatMap((joint) => both({ shape: 'cylinder', material: 'hoof', size: [0.17, 0.1, 0.19], at: [0.15, 0.05, joint === 'legFL' ? 0.32 : -0.34], joint })),
    pill('shibaCoat', [0.06, 0.5, 0.06], [0, 1.0, -0.52], { joint: 'tail', turn: [12, 0, 0], blend: 0.03 }),
  ], { head: [0, 2.08, 0.8], earL: [0.11, 2.18, 0.8], legFL: [0.15, 1.05, 0.32], legBL: [0.15, 1.05, -0.34], tail: [0, 1.25, -0.46] }, eyes(0.115, 2.17, 0.98, 0.05)),

  penguin: character('企鵝', 'bird', 0.7, [
    ball('charcoalCoat', [0.36, 0.5, 0.34], [0, 0.31, 0], { blend: 0.06 }), ball(coat, [0.27, 0.4, 0.2], [0, 0.29, 0.09], { blend: 0.03 }),
    ball('charcoalCoat', [0.29, 0.27, 0.28], [0, 0.57, 0.02], { joint: 'head', blend: 0.05 }), ball(coat, [0.2, 0.15, 0.12], [0, 0.55, 0.11], { joint: 'head', blend: 0.03 }),
    { shape: 'cone', material: 'beak', size: [0.06, 0.09, 0.05], at: [0, 0.55, 0.2], turn: [90, 0, 0], joint: 'head' },
    ...both(ball('charcoalCoat', [0.06, 0.3, 0.15], [0.19, 0.33, 0], { joint: 'wingL', turn: [0, 0, 12], blend: 0.02 })), ...both(ball('beak', [0.12, 0.05, 0.17], [0.08, 0.025, 0.06], { joint: 'legL' })),
  ], { head: [0, 0.48, 0], wingL: [0.16, 0.45, 0], legL: [0.08, 0.1, 0.02] }, eyes(0.065, 0.6, 0.145, 0.03)),

  bear: character('站著的熊', 'biped', 1.3, [
    ball('shibaCoat', [0.5, 0.58, 0.42], [0, 0.58, 0], { blend: 0.08 }), ball('creamCoat', [0.34, 0.4, 0.2], [0, 0.55, 0.13], { blend: 0.04 }),
    { shape: 'torus', material: 'accent', size: [0.38, 0.07, 0.38], at: [0, 0.84, 0] },
    ball('shibaCoat', [0.52, 0.44, 0.42], [0, 1.04, 0.02], { joint: 'head', blend: 0.05 }), ball('creamCoat', [0.2, 0.15, 0.14], [0, 0.97, 0.2], { joint: 'head', blend: 0.04 }), ball('darkSkin', [0.06, 0.045, 0.04], [0, 1.0, 0.28], { joint: 'head' }),
    ...both(ball('shibaCoat', [0.16, 0.16, 0.08], [0.19, 1.24, 0], { joint: 'earL' })),
    ...both(pill('shibaCoat', [0.15, 0.4, 0.16], [0.27, 0.62, 0.02], { joint: 'armL', turn: [0, 0, 14], blend: 0.05 })), ...both(ball('shibaCoat', [0.16, 0.15, 0.17], [0.32, 0.44, 0.03], { joint: 'armL', blend: 0.05 })),
    ...both(pill('shibaCoat', [0.2, 0.36, 0.2], [0.12, 0.22, 0], { joint: 'legL', blend: 0.06 })), ...both(ball('shibaCoat', [0.19, 0.12, 0.27], [0.12, 0.06, 0.05], { joint: 'legL', blend: 0.05 })),
    ball('shibaCoat', [0.13, 0.13, 0.13], [0, 0.42, -0.22], { joint: 'tail', blend: 0.03 }),
  ], { head: [0, 0.86, 0], earL: [0.17, 1.18, 0], armL: [0.22, 0.78, 0], legL: [0.12, 0.36, 0], tail: [0, 0.42, -0.18] }, eyes(0.1, 1.06, 0.21, 0.045)),

  // What it was not made for: each has to end as the melted body it was, or as a sound skin.
  snake: character('蛇', 'quadruped', 0.4, [pill(coat, [0.1, 1, 0.1], [0, 0.06, 0], { turn: [90, 0, 0], blend: 0.03 }), ball(coat, [0.14, 0.1, 0.18], [0, 0.1, 0.55], { joint: 'head', blend: 0.03 })], { head: [0, 0.08, 0.48] }, eyes(0.05, 0.13, 0.6, 0.02)),
  headless: character('桶子', 'biped', 1, [{ shape: 'cylinder', material: 'hoof', size: [0.5, 0.9, 0.5], at: [0, 0.45, 0] }], { head: [0, 0.8, 0] }, []),
  scattered: character('散開的部件', 'quadruped', 1, [
    ball(coat, [0.3, 0.3, 0.3], [0.3, 0.5, 0], { blend: 0.05 }), ball(coat, [0.3, 0.3, 0.3], [-0.4, 0.9, -0.4], { blend: 0.05 }), ball(coat, [0.3, 0.3, 0.3], [0, 2, 0.5], { joint: 'head', blend: 0.05 }),
    ...both(pill(coat, [0.1, 0.3, 0.1], [0.8, 0.2, 0.5], { joint: 'legFL', blend: 0.03 })), ...both(pill(coat, [0.1, 0.3, 0.1], [0.5, 0.2, -0.8], { joint: 'legBL', blend: 0.03 })),
  ], { head: [0, 1, 0], legFL: [0.8, 0.3, 0.5], legBL: [0.5, 0.3, -0.8] }, []),
}
