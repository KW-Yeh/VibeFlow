// The shapes of the built-in themes' finer things. Each model is a group of meshes that stand together, so that each
// shades the others; a mesh is a list of pieces in one material. Run scripts/make-habitat-meshes.mjs after a change.
import { clamp, ease, makeShapes, mix, noise3, piece, RAD, range, rough, seeded, TAU } from './shapes.mjs'

export function models(kit) {
  const { box, ball, lathe, cylinder, tube, sheet, extrude, put, bend, join } = kit
  const { straws, swell, outline, boxCushion, pillow, boulder, turned, at } = makeShapes(kit)
  const move = (pieces, place) => pieces.map((p) => ({ ...p, shape: put(p.shape, place) }))

  // ================================================================ hay

  const hayBale = () => {
    // Pressed in flakes across its length, pulled in where the twine runs.
    const shape = swell(box(1.05, 0.5, 0.56, 0.07, 3, 16), ([x, y, z]) => 0.012 * rough(x * 26, y * 5, z * 5, 2) + 0.012 * rough(x * 6, y * 9, z * 9) - 0.022 * Math.exp(-(((Math.abs(x) - 0.26) / 0.035) ** 2)))
    const loop = (x) => tube(outline(0.5, 0.56, 0.06, 0, 3, 1).map(([y, z]) => [x, y, z]), 0.006, { around: 5, steps: 1, closed: true })
    return {
      'hay-bale': [piece(shape, { along: 'z', crease: 60 })],
      'hay-bale-straw': straws(shape, 760, { long: [0.05, 0.15], seed: 3, lie: 0.86, thick: 0.0032 }),
      'hay-bale-twine': [-0.26, 0.26].map((x) => piece(loop(x))),
    }
  }

  const roundBale = () => {
    const r = 0.65, half = 0.575, rings = 9
    const profile = [...range(14).map((i) => [(i / 14) * r * 0.95, -half]), [r * 0.985, -half + 0.02], ...range(13).map((i) => [r, mix(-half + 0.06, half - 0.06, i / 12)]), [r * 0.985, half - 0.02], ...range(14).map((i) => [((13 - i) / 14) * r * 0.95, half])]
    const roll = bend(lathe(profile, 56), ([x, y, z]) => {
      const q = Math.hypot(x, z), a = Math.atan2(x, z), end = Math.abs(y) > half - 0.03
      // The ends show how it was rolled up; the round is wavy with a soft net pressed in.
      const wound = Math.sin((q / r) * rings * TAU + a)
      const k = end ? 1 : 1 + 0.016 * rough(a * 3 + 9, y * 7, 1) + 0.01 * noise3(Math.sin(a) * 9, y * 3, Math.cos(a) * 9) - 0.014 * Math.max(0, Math.cos(y * 26)) ** 6
      return [x * k, end ? y + Math.sign(y) * (0.02 * wound * ease(0.04, 0.2, q) + 0.012 * noise3(x * 9, y, z * 9) - 0.02) : y, z * k]
    })
    const lying = put(roll, { turn: [0, 0, 90] })
    return {
      'round-bale': [piece(lying, { along: 'z', crease: 60 })],
      'round-bale-straw': straws(lying, 900, { long: [0.06, 0.17], seed: 8, lie: 0.88, thick: 0.0036, way: ([x, y, z]) => (Math.abs(x) > 0.55 ? [0, -z, y] : [0, -z, y]) }),
    }
  }

  const hayPile = () => {
    const dome = sheet((u, v) => {
      const a = u * TAU, q = 1 - v, wide = 0.66 + 0.09 * noise3(Math.cos(a) * 1.3 + 4, Math.sin(a) * 1.3, 2), lump = 1 + 0.12 * rough(Math.cos(a) * q * 3, Math.sin(a) * q * 3, 5)
      const h = 0.58 * (1 - q ** 1.9) * lump + 0.1 * Math.exp(-((Math.cos(a) * q - 0.5) ** 2 + (Math.sin(a) * q) ** 2) * 9)
      return [Math.sin(a) * q * wide * 1.25, h, Math.cos(a) * q * wide]
    }, 52, 20)
    return { 'hay-pile': [piece(dome, { crease: 80 })], 'hay-pile-straw': straws(dome, 1500, { long: [0.08, 0.26], seed: 5, lie: 0.78, thick: 0.0042, way: ([x, , z]) => [x, 0.25 - Math.hypot(x, z), z] }) }
  }

  /** A nest 1.5 metres across, its straw wound round and round. */
  const nest = () => {
    const ring = sheet((u, v) => {
      const a = u * TAU, b = v * TAU, twist = Math.sin(b * 5 + a * 13) * 0.35 + Math.sin(b * 3 - a * 7) * 0.4
      const r = 0.13 * (1 + 0.14 * twist + 0.1 * noise3(Math.cos(a) * 3, b, Math.sin(a) * 3)), out = 0.62 + Math.cos(b) * r * 1.15
      return [Math.sin(a) * out, 0.115 + Math.sin(b) * r + 0.012 * Math.sin(a * 5), Math.cos(a) * out * 0.92]
    }, 60, 14)
    return { 'nest': [piece(ring, { crease: 80 })], 'nest-straw': straws(ring, 520, { long: [0.1, 0.28], seed: 12, lie: 0.86, thick: 0.0042, way: ([x, , z]) => [z, 0, -x], keep: ([, y]) => y > 0.05 }) }
  }

  // ================================================================ the farm

  const well = () => {
    const random = seeded(21), stones = [], courses = 6, tall = 0.68 / courses
    for (let c = 0; c < courses; c++) {
      const n = 13 + (c % 2), start = random() * 0.4 + (c % 2) * 0.24
      let from = 0
      const wide = range(n).map(() => 0.72 + random() * 0.56), all = wide.reduce((x, y) => x + y)
      for (const share of wide) {
        const span = (share / all) * TAU, mid = start + from + span / 2, out = 0.735 + random() * 0.03, seed = random() * 90, h = tall * 0.97
        from += span
        const stone = bend(box(span * out - 0.012, h, 0.2, 0.03, 1, 3), ([x, y, z]) => {
          const bump = 0.012 * rough(x * 9 + seed, y * 9, z * 9, 2), a = mid + x / out, r = out - 0.1 + z + (z > 0 ? bump + 0.018 * (1 - (x / (span * out / 2)) ** 2) * (1 - (y / (h / 2)) ** 2) : 0)
          return [Math.sin(a) * r, (c + 0.5) * tall + y + bump * 0.3, Math.cos(a) * r]
        })
        stones.push(piece(stone, { tone: random() * 0.7 - 0.4, crease: 45 }))
      }
    }
    // Broad flat stones on top.
    for (const i of range(9)) {
      const mid = (i / 9) * TAU + 0.1, seed = i * 13
      stones.push(piece(bend(box((TAU / 9) * 0.68 - 0.014, 0.1, 0.29, 0.025, 1, 4), ([x, y, z]) => { const a = mid + x / 0.68, r = 0.655 + z + 0.012 * noise3(seed + x * 8, y * 8, z * 8); return [Math.sin(a) * r, 0.732 + y + 0.008 * rough(seed + x * 7, y * 7, z * 7), Math.cos(a) * r] }), { tone: random() * 0.4, crease: 45 }))
    }
    return { 'well-stones': stones }
  }

  const cartWheel = () => {
    const flat = (shape) => put(shape, { turn: [0, 0, 90] })
    const rim = lathe([[0.36, -0.03], [0.36, -0.035], [0.43, -0.035], [0.43, 0.035], [0.36, 0.035], [0.355, 0.03], [0.355, -0.03]], 48)
    const spoke = turned([[0, 0.07], [0.02, 0.07], [0.027, 0.16], [0.018, 0.25], [0.017, 0.37], [0, 0.37]], 8, 2)
    return {
      'cart-wheel': [piece(flat(rim), { crease: 40 }), ...range(10).map((i) => piece(put(spoke, { turn: [i * 36 + 9, 0, 0] }), { tone: (i % 3) * 0.12 - 0.12 })), piece(flat(turned([[0, -0.085], [0.05, -0.085], [0.065, -0.06], [0.082, 0], [0.065, 0.06], [0.05, 0.085], [0, 0.085]], 20, 3)))],
      'cart-wheel-iron': [piece(flat(lathe([[0.429, -0.031], [0.45, -0.031], [0.45, 0.031], [0.429, 0.031], [0.429, -0.031]], 48)), { crease: 40 }), ...[-0.066, 0.066].map((y) => piece(flat(at(lathe([[0.05, -0.011], [0.071, -0.011], [0.071, 0.011], [0.05, 0.011]], 20), 0, y, 0)), { crease: 40 })), piece(flat(cylinder(0.026, 0.026, 0.2, 12, 0.006)), {}), ...range(10).map((i) => piece(put(ball(0.016, 0.01, 0.016, 6), { at: [0, Math.cos((i * 36 + 27) * RAD) * 0.45, Math.sin((i * 36 + 27) * RAD) * 0.45] })))],
    }
  }

  const pumpkin = () => {
    const ribs = 11
    const body = bend(ball(1, 0.74, 1, 66), ([x, y, z]) => {
      const a = Math.atan2(x, z), q = Math.hypot(x, z), top = y / 0.37, groove = Math.abs(Math.cos((a * ribs) / 2)) ** 7 * ease(0, 0.16, q)
      const k = 1 - 0.13 * groove + 0.02 * noise3(Math.cos(a) * 2, y * 3, Math.sin(a) * 2)
      return [x * k, y - Math.sign(top) * 0.1 * Math.exp(-((q / 0.17) ** 2)) - 0.012 * groove, z * k]
    })
    const stem = bend(lathe([[0.1, 0], [0.062, 0.05], [0.045, 0.12], [0.046, 0.21], [0.058, 0.235], [0, 0.23]], 15), ([x, y, z]) => { const a = Math.atan2(x, z), k = 1 + 0.2 * Math.cos(a * 5 + y * 9), t = y / 0.23; return [x * k + 0.11 * t * t, y * (1 - 0.12 * t), z * k + 0.03 * t] })
    return { 'pumpkin': [piece(body, { crease: 80 })], 'pumpkin-stem': [piece(at(stem, 0, 0.25, 0), { crease: 60 })] }
  }

  const cabbage = () => {
    const random = seeded(4), leaf = (turn, lean, size, cup, tone, seed) => {
      const blade = sheet((u, v) => {
        const x = u * 2 - 1, w = Math.sin(Math.min(1, 0.12 + v * 1.02) * Math.PI * 0.86) ** 0.7, edge = Math.max(Math.abs(x) ** 3, v ** 5)
        // Cupped round the heart, its edge ruffled.
        return [x * 0.5 * w * size, v * size * 0.85, -cup * size * (x * x * w * 0.55 - (v - 0.35) ** 2 * 0.9) + edge * 0.035 * Math.sin(v * 17 + x * 8 + seed) + 0.012 * Math.exp(-((x * 9) ** 2))]
      }, 6, 5, 0.004)
      return piece(put(put(blade, { turn: [lean, 0, 0] }), { turn: [0, turn, 0], at: [Math.sin(turn * RAD) * 0.045, 0.015, Math.cos(turn * RAD) * 0.045] }), { tone, crease: 80 })
    }
    return { 'cabbage': [
      piece(at(bend(ball(0.2, 0.19, 0.2, 16), ([x, y, z]) => { const k = 1 + 0.06 * noise3(x * 14, y * 14, z * 14); return [x * k, y * k, z * k] }), 0, 0.13, 0), { tone: 0.45 }),
      ...range(4).map((i) => leaf(i * 90 + 20, 14, 0.24, 0.7, 0.25, i)), ...range(6).map((i) => leaf(i * 60 + random() * 18, 40 + random() * 8, 0.28, 0.5, 0, i + 5)), ...range(6).map((i) => leaf(i * 60 + 30 + random() * 14, 66 + random() * 9, 0.3, 0.32, -0.22, i + 13)),
    ] }
  }

  const scarecrow = () => {
    const cloth = (p, k = 0.012) => k * rough(p[0] * 7, p[1] * 5, p[2] * 7, 3)
    const body = swell(bend(lathe([[0.19, 0.0], [0.235, 0.0], [0.225, 0.08], [0.19, 0.2], [0.185, 0.3], [0.205, 0.44], [0.17, 0.56], [0.075, 0.61], [0.06, 0.63]].flatMap((p, i, l) => (i + 1 < l.length ? [p, [(p[0] + l[i + 1][0]) / 2, (p[1] + l[i + 1][1]) / 2]] : [p])), 40), ([x, y, z]) => {
      // Tied in at the waist, hanging loose below in folds.
      const a = Math.atan2(x, z), k = 1 + 0.07 * Math.sin(a * 9 + 1) * ease(0.22, 0, y)
      return [x * k * 1.12, y + 0.02 * Math.sin(a * 5) * ease(0.1, 0, y), z * k * 0.78]
    }), (p) => cloth(p))
    const sleeve = (side) => swell(tube([[side * 0.1, 0.52, 0], [side * 0.26, 0.525, 0], [side * 0.44, 0.49, 0.01], [side * 0.63, 0.47, 0]], (t) => mix(0.098, 0.082, t) + 0.012 * Math.sin(t * 34) * ease(0.2, 1, t) * 0.8 + (t > 0.96 ? 0.014 : 0), { around: 18, steps: 7 }), (p) => cloth(p, 0.014))
    const belt = tube(range(18).map((i) => { const a = -(i / 18) * TAU; return [Math.sin(a) * 0.222, 0.215 + 0.006 * Math.sin(i * 2), Math.cos(a) * 0.16] }), 0.013, { around: 6, steps: 2, closed: true })
    const sack = swell(turned([[0.055, 0], [0.06, 0.02], [0.12, 0.06], [0.155, 0.16], [0.145, 0.27], [0.08, 0.335], [0, 0.345]], 30, 4), ([x, y, z]) => 0.012 * rough(x * 9, y * 9, z * 9) + 0.01 * Math.sin(Math.atan2(x, z) * 12) * ease(0.09, 0.0, y))
    const hat = bend(turned([[0.33, 0.0], [0.33, 0.012], [0.33, 0.012], [0.24, 0.016], [0.165, 0.03], [0.158, 0.05], [0.158, 0.05], [0.142, 0.15], [0.12, 0.205], [0.06, 0.2], [0, 0.185]], 44, 3), ([x, y, z]) => { const a = Math.atan2(x, z), q = Math.hypot(x, z), out = ease(0.17, 0.33, q); return [x * (1 + 0.05 * out * noise3(a * 3, 1, 2)), y + out * (0.035 * Math.sin(a * 2 + 0.6) + 0.018 * Math.sin(a * 5) - 0.025) + 0.012 * noise3(x * 11, y * 6, z * 11), z] })
    const tuft = (x, y, z, dir, n, seed) => { const random = seeded(seed); return range(n).map((i) => piece(tube([[x, y, z], [0, 1, 2].map((k) => [x, y, z][k] + dir[k] * 0.12 * (0.7 + random() * 0.6) + (random() - 0.5) * 0.1)], (t) => 0.006 * (1 - t * 0.8), { around: 3, steps: 1 }), { tone: (i % 3) * 0.3 - 0.3 })) }
    return {
      'scarecrow-shirt': [piece(body, { crease: 80 }), piece(sleeve(1), { along: 'x', crease: 80 }), piece(sleeve(-1), { along: 'x', crease: 80 })],
      'scarecrow-belt': [piece(belt), piece(at(ball(0.05, 0.04, 0.035, 10), 0.02, 0.215, 0.17)), piece(tube([[0.02, 0.21, 0.172], [0.05, 0.14, 0.2], [0.045, 0.07, 0.2]], 0.009, { around: 5, steps: 3 })), piece(at(tube(range(10).map((i) => { const a = -(i / 10) * TAU; return [Math.sin(a) * 0.066, 0, Math.cos(a) * 0.066] }), 0.011, { around: 6, steps: 2, closed: true }), 0, 0.66, 0))],
      'scarecrow-head': [piece(at(sack, 0, 0.65, 0), { crease: 80 })],
      'scarecrow-hat': [piece(put(hat, { at: [0, 0.895, 0], turn: [-6, 0, 5] }), { crease: 60 })],
      'scarecrow-straw': [...tuft(0.6, 0.47, 0, [1, -0.1, 0], 26, 2), ...tuft(-0.6, 0.47, 0, [-1, -0.1, 0], 26, 3), ...range(14).flatMap((i) => tuft(Math.sin(i * 0.449) * 0.2, 0.03, Math.cos(i * 0.449) * 0.14, [0.1 * Math.sin(i), -1, 0.1 * Math.cos(i)], 3, i + 20)), ...range(9).flatMap((i) => tuft(Math.sin(i * 0.7) * 0.05, 0.63, Math.cos(i * 0.7) * 0.05, [Math.sin(i * 0.7), -0.1, Math.cos(i * 0.7)], 2, i + 50))],
    }
  }

  const milkCan = () => ({
    'milk-can': [
      piece(turned([[0, 0.012], [0.15, 0.012], [0.15, 0], [0.15, 0], [0.172, 0], [0.18, 0.012], [0.18, 0.035], [0.172, 0.045], [0.172, 0.045], [0.174, 0.2], [0.174, 0.4], [0.174, 0.4], [0.18, 0.41], [0.174, 0.42], [0.174, 0.42], [0.16, 0.48], [0.115, 0.545], [0.1, 0.585], [0.1, 0.63], [0.1, 0.63]], 44, 3), { crease: 38 }),
      // The lid sits over the neck and is pressed in at the top.
      piece(turned([[0.1, 0.615], [0.125, 0.615], [0.13, 0.622], [0.13, 0.64], [0.124, 0.648], [0.124, 0.648], [0.118, 0.69], [0.112, 0.7], [0.1, 0.7], [0.092, 0.688], [0.092, 0.688], [0, 0.68]], 44, 3), { crease: 38, tone: 0.2 }),
    ],
    'milk-can-handles': [1, -1].map((s) => piece(tube([[s * 0.165, 0.46, 0], [s * 0.215, 0.475, 0], [s * 0.225, 0.54, 0], [s * 0.17, 0.585, 0], [s * 0.098, 0.6, 0]], 0.0095, { around: 8, steps: 5 }))),
  })

  const apple = () => ({ 'apple': [piece(bend(turned([[0, 0.022], [0.012, 0.008], [0.03, 0.002], [0.056, 0.028], [0.074, 0.075], [0.068, 0.12], [0.04, 0.142], [0.014, 0.134], [0, 0.12]], 22, 3), ([x, y, z]) => { const a = Math.atan2(x, z), k = 1 + 0.03 * Math.cos(a * 5) * ease(0.09, 0, y); return [x * k + 0.004 * y, y, z * k] }), { crease: 80 })] })

  const rocks = () => ({ 'boulder': [boulder(0.72, 0.42, 0.52, { seed: 5 })] })
  const rocksTall = () => ({ 'boulder-tall': [{ ...boulder(0.56, 0.98, 0.46, { seed: 11, cuts: 17, wear: 0.045 }) }] })
  const rocksFlat = () => ({ 'boulder-flat': [{ ...boulder(0.64, 0.13, 0.52, { seed: 23, cuts: 9, wear: 0.05, n: 11 }) }] })

  // ================================================================ the office

  const sofa = () => {
    const seat = (x) => move(boxCushion(0.865, 0.19, 0.74, { crown: 0.045, seed: x > 0 ? 1 : 2, tufts: [], creases: 0.007 }), { at: [x, 0.365, 0.07] })
    const back = (x) => move(boxCushion(0.86, 0.17, 0.46, { crown: 0.06, seed: x > 0 ? 3 : 4, creases: 0.01, round: 0.055 }), { at: [x, 0.655, -0.235], turn: [76, 0, 0] })
    const arm = (s) => {
      const body = bend(box(0.2, 0.5, 0.86, 0.085, 5, 8), ([x, y, z]) => { const up = (y + 0.25) / 0.5; return [x * (0.9 + 0.16 * ease(0.45, 0.95, up)) + s * 0.012 * up + 0.004 * noise3(x * 9, y * 9, z * 9), y + 0.012 * (1 - (z / 0.43) ** 2) * up, z] })
      // A cord round the front panel.
      const front = tube(outline(0.17, 0.44, 0.07, 0, 5, 1).map(([x, y]) => { const up = (y + 0.25) / 0.5; return [x * (0.94 + 0.16 * ease(0.45, 0.95, up)) + s * 0.012 * up, y, 0.418] }), 0.0065, { around: 6, steps: 1, closed: true })
      return move([piece(body, { crease: 75 }), piece(front, { tone: -0.18 })], { at: [s * 0.955, 0.36, 0] })
    }
    const shell = bend(box(1.76, 0.62, 0.15, 0.06, 4, 10), ([x, y, z]) => [x, y + 0.012 * (1 - (x / 0.88) ** 2) * (y > 0 ? 1 : 0), z - 0.02 * ease(-0.1, 0.31, y)])
    return {
      'sofa-frame': [piece(at(box(1.8, 0.17, 0.82, 0.035, 3, 6), 0, 0.195, 0), { crease: 70 }), piece(at(shell, 0, 0.45, -0.365), { crease: 75 }), piece(at(tube([[-0.86, 0.755, -0.365], [0, 0.77, -0.37], [0.86, 0.755, -0.365]], 0.006, { around: 6, steps: 5 }), 0, 0.006, -0.035), { tone: -0.18 })],
      'sofa-arms': [1, -1].flatMap(arm),
      'sofa-cushions': [...seat(0.434), ...seat(-0.434), ...back(0.434), ...back(-0.434)],
      'sofa-feet': [[0.9, 0.33], [-0.9, 0.33], [0.9, -0.33], [-0.9, -0.33]].map(([x, z]) => piece(put(turned([[0, 0], [0.013, 0], [0.016, 0.008], [0.026, 0.115], [0, 0.115]], 14, 2), { at: [x, 0, z], turn: [z > 0 ? -8 : 8, 0, x > 0 ? 8 : -8] }))),
    }
  }

  const throwPillow = () => ({ 'throw-pillow': pillow(0.46, 0.17, 0.46, { cord: 0.005, bite: 0.075, folds: 0.009, seed: 3 }) })
  const bedPillow = () => ({ 'bed-pillow': pillow(0.64, 0.17, 0.4, { bite: 0.045, folds: 0.012, seed: 6, flat: 0.7 }) })

  const armchair = () => {
    const grid = (rows) => rows.flatMap((z, j) => (j % 2 ? [-0.1, 0.1] : [-0.2, 0, 0.2]).map((x) => [x, z]))
    const seat = grid([-0.18, 0, 0.18]), back = grid([-0.22, -0.08, 0.06, 0.2])
    const buttons = (spots, y) => spots.map(([x, z]) => piece(at(ball(0.026, 0.014, 0.026, 10), x, y, z), { tone: -0.25 }))
    const seatParts = [...boxCushion(0.63, 0.14, 0.66, { crown: 0.045, tufts: seat, pull: 0.045, reach: 0.085, parts: 18, cord: 0.006, creases: 0.003 }), ...buttons(seat, 0.078)]
    const backParts = [...boxCushion(0.61, 0.13, 0.7, { crown: 0.045, tufts: back, pull: 0.045, reach: 0.085, parts: 18, cord: 0.006, creases: 0.003, seed: 4 }), ...buttons(back, 0.073)]
    const side = (s) => piece(tube([[s * 0.36, 0, 0.33], [s * 0.36, 0.3, 0.335], [s * 0.36, 0.5, 0.31], [s * 0.36, 0.565, 0.18], [s * 0.36, 0.565, -0.14], [s * 0.36, 0.52, -0.3], [s * 0.355, 0.27, -0.33], [s * 0.35, 0, -0.39]], (t) => 0.022 + 0.007 * Math.exp(-(((t - 0.45) / 0.2) ** 2)), { around: 12, steps: 6 }), { along: 'z' })
    return {
      'armchair-leather': [...move(seatParts, { at: [0, 0.34, 0.03], turn: [-4, 0, 0] }), ...move(backParts, { at: [0, 0.69, -0.3], turn: [74, 0, 0] })],
      'armchair-frame': [side(1), side(-1), ...[[0.3, 0.315], [0.25, -0.3]].map(([y, z]) => piece(tube([[-0.36, y, z], [0.36, y, z]], 0.018, { around: 10, steps: 1 }), { along: 'x' })), ...[[0.46, -0.355], [0.9, -0.44]].map(([y, z]) => piece(tube([[-0.29, y, z], [0, y, z - 0.03], [0.29, y, z]], 0.014, { around: 8, steps: 4 }), { along: 'x' })), ...[1, -1].map((s) => piece(tube([[s * 0.27, 0.24, -0.29], [s * 0.27, 0.6, -0.36], [s * 0.27, 0.95, -0.455]], 0.014, { around: 8, steps: 4 })))],
    }
  }

  const pouf = () => {
    const gores = 14
    const body = bend(turned([[0, 0], [0.2, 0.002], [0.27, 0.012], [0.325, 0.09], [0.336, 0.19], [0.325, 0.29], [0.27, 0.375], [0.15, 0.4], [0, 0.392]], 84, 5), ([x, y, z]) => {
      const a = Math.atan2(x, z), q = Math.hypot(x, z), seam = Math.abs(Math.cos((a * gores) / 2)) ** 12
      const wave = 0.006 * noise3(Math.sin(a) * 6, y * 9, Math.cos(a) * 6), k = 1 - (0.055 * seam * ease(0.03, 0.2, q)) + wave
      return [x * k, y - (y > 0.3 ? 0.014 * seam * ease(0.04, 0.12, q) + 0.035 * Math.exp(-((q / 0.055) ** 2)) : 0), z * k]
    })
    const cord = (y, r) => tube(range(28).map((i) => { const a = -(i / 28) * TAU; return [Math.sin(a) * r, y, Math.cos(a) * r] }), 0.006, { around: 6, steps: 2, closed: true })
    return { 'pouf': [piece(body, { crease: 70 }), piece(cord(0.362, 0.287), { tone: -0.2 }), piece(cord(0.028, 0.287), { tone: -0.2 })], 'pouf-button': [piece(at(ball(0.055, 0.026, 0.055, 16), 0, 0.366, 0))] }
  }

  const officeChair = () => {
    const seat = swell(bend(box(0.5, 0.075, 0.48, 0.034, 4, 12), ([x, y, z]) => {
      const v = z / 0.24, u = x / 0.25
      // Dished, with the front edge rolling down.
      return [x * (1 - 0.05 * v), y + 0.016 * u * u - 0.012 - 0.035 * ease(0.45, 1, v) + 0.01 * ease(-0.6, -1, v), z]
    }), (p) => 0.0025 * rough(p[0] * 12, p[1] * 12, p[2] * 12))
    const spine = (y) => -0.255 + 0.045 * Math.sin((y - 0.12) * 4.6) - 0.11 * Math.max(0, y - 0.28)
    const back = bend(box(0.45, 0.56, 0.05, 0.024, 4, 12), ([x, y, z]) => { const h = y + 0.28, taper = 1 - 0.14 * ease(0.3, 0.56, h) - 0.12 * ease(0.2, 0, h); return [x * taper, y, z + spine(h) + 0.09 * (x / 0.225) ** 2 * 0.55] })
    const leg = (i) => { const a = i * 72; return put(bend(box(0.052, 0.03, 0.27, 0.011, 3, 4), ([x, y, z]) => [x * mix(1, 0.62, (z + 0.135) / 0.27), y - 0.022 * ((z + 0.135) / 0.27) + 0.012, z]), { turn: [0, a, 0], at: [Math.sin(a * RAD) * 0.155, 0.088, Math.cos(a * RAD) * 0.155] }) }
    const castor = (i) => { const a = i * 72, x = Math.sin(a * RAD) * 0.27, z = Math.cos(a * RAD) * 0.27, wheel = put(cylinder(0.026, 0.026, 0.017, 16, 0.005), { turn: [0, 0, 90] }); return [...[0.004, 0.025].map((o) => piece(put(put(wheel, { at: [o, 0, 0] }), { turn: [0, a + 40, 0], at: [x, 0.027, z] }))), piece(put(ball(0.05, 0.036, 0.05, 12), { at: [x, 0.046, z] }))] }
    const arm = (s) => [piece(at(bend(box(0.062, 0.026, 0.25, 0.012, 3, 5), ([x, y, z]) => [x + s * 0.02 * (z / 0.125) ** 2, y - 0.006 * (z / 0.125) ** 2, z]), s * 0.285, 0.64, -0.03)), piece(tube([[s * 0.18, 0.352, -0.05], [s * 0.265, 0.358, -0.05], [s * 0.292, 0.42, -0.05], [s * 0.288, 0.625, -0.05]], 0.014, { around: 8, steps: 5 }))]
    return {
      'chair-cloth': [piece(at(seat, 0, 0.405, 0.005), { crease: 75 }), piece(at(back, 0, 0.8, 0), { crease: 75 })],
      'chair-steel': [...range(5).map((i) => piece(leg(i), { along: 'z' })), piece(at(turned([[0, 0], [0.036, 0], [0.036, 0.012], [0.03, 0.03], [0.03, 0.03], [0.024, 0.045], [0.024, 0.15], [0.024, 0.15], [0.014, 0.152], [0.014, 0.28], [0, 0.28]], 18, 2), 0, 0.08, 0), { crease: 40 })],
      'chair-plastic': [...range(5).flatMap(castor), ...[1, -1].flatMap(arm), piece(at(box(0.2, 0.035, 0.22, 0.014, 2, 1), 0, 0.352, -0.02)), piece(tube([[0, 0.345, -0.08], [0, 0.35, -0.25], [0, 0.44, -0.315], [0, 0.62, -0.3], [0, 0.8, -0.285]], (t) => 0.021 - 0.006 * t, { around: 10, steps: 6 }))],
    }
  }

  const woodChair = () => {
    const seat = bend(box(0.46, 0.036, 0.43, 0.014, 3, 14), ([x, y, z]) => {
      const u = x / 0.23, v = z / 0.215, r = Math.hypot(u, v)
      // Hollowed for whoever sits on it, with a low ridge at the front.
      const dish = y > 0 ? 0.013 * Math.max(0, 1 - ((u * u) / 0.62 + ((v + 0.12) ** 2) / 0.62)) - 0.004 * Math.exp(-((u * 6) ** 2)) * ease(0.1, 0.9, v) : 0
      const round = 1 - 0.09 * ease(0.95, 1.4, r)
      return [x * round * (1 - 0.06 * -v * 0.5), y - dish, z * round]
    })
    const leg = (x, z, topY = 0.41) => { const tilt = [x * 1.32, z * 1.34]; return tube([[tilt[0], 0, tilt[1]], [mix(tilt[0], x, 0.45), topY * 0.45, mix(tilt[1], z, 0.45)], [x, topY, z]], (t) => 0.0125 + 0.0075 * Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.72), { around: 12, steps: 5 }) }
    const rail = (t) => { const a = mix(-1, 1, t); return [a * 0.215, 0.79 - 0.02 * a * a, -0.262 + 0.075 * a * a] }
    const crest = bend(box(1, 0.085, 0.022, 0.0105, 3, 16), ([x, y, z]) => { const [px, py, pz] = rail(x + 0.5), k = 1 - 0.35 * (x * 2) ** 4; return [px, py + y * k + 0.008 * (1 - (2 * x) ** 2), pz + z] })
    return { 'wood-chair': [
      piece(at(seat, 0, 0.42, 0), { along: 'x', crease: 60 }), ...[[0.15, 0.14], [-0.15, 0.14], [0.14, -0.14], [-0.14, -0.14]].map(([x, z], i) => piece(leg(x, z), { tone: (i % 2) * 0.12 })),
      piece(crest, { along: 'x', crease: 60, tone: 0.1 }),
      ...range(6).map((i) => { const t = mix(0.09, 0.91, i / 5), [x, y, z] = rail(t); return piece(tube([[x * 0.86, 0.425, -0.165 - 0.02 * (1 - (2 * t - 1) ** 2)], [x * 0.94, 0.6, (z - 0.175) / 2 - 0.004], [x, y - 0.025, z]], (s) => (i % 5 ? 0.0062 : 0.0098) + 0.0018 * Math.sin(s * Math.PI), { around: 8, steps: 5 }), { tone: (i % 3) * 0.08 - 0.08 }) }),
      ...[1, -1].map((s) => piece(tube([[s * 0.172, 0.18, 0.163], [s * 0.168, 0.18, -0.163]], (t) => 0.007 + 0.0035 * Math.sin(t * Math.PI), { around: 8, steps: 5 }), { along: 'z' })), piece(tube([[-0.17, 0.18, 0], [0.17, 0.18, 0]], (t) => 0.007 + 0.0035 * Math.sin(t * Math.PI), { around: 8, steps: 5 }), { along: 'x' }),
    ] }
  }

  const monitor = () => ({
    'monitor-shell': [piece(box(0.62, 0.37, 0.016, 0.007, 3, 1)), piece(at(bend(box(0.46, 0.24, 0.034, 0.016, 3, 8), ([x, y, z]) => [x, y, z * (1 - 0.35 * (x / 0.23) ** 2)]), 0, -0.02, 0.018)), ...range(9).map((i) => piece(at(box(0.012, 0.03, 0.002, 0, 1, 1), (i - 4) * 0.022, 0.07, 0.0348), { tone: -0.5 })), piece(at(box(0.3, 0.004, 0.004, 0.0015, 1, 1), 0, -0.186, -0.005), { tone: -0.4 })],
    'monitor-stand': [piece(at(bend(box(0.25, 0.012, 0.18, 0.005, 2, 8), ([x, y, z]) => [x * (1 - 0.12 * (z / 0.09) ** 2), y, z]), 0, -0.294, 0.02), { crease: 40 }), piece(bend(box(0.062, 0.27, 0.016, 0.006, 2, 8), ([x, y, z]) => [x * (1 - 0.18 * (y / 0.135)), y - 0.155, z + 0.05 - 0.02 * ((y + 0.02) / 0.135) ** 2]), { crease: 50 }), piece(put(cylinder(0.03, 0.03, 0.014, 24, 0.004), { at: [0, -0.035, 0.034], turn: [90, 0, 0] }), { crease: 40 })],
  })

  const mug = () => ({ 'mug': [
    piece(turned([[0, 0.004], [0.028, 0.004], [0.029, 0], [0.034, 0], [0.039, 0.006], [0.0425, 0.02], [0.0425, 0.086], [0.0418, 0.094], [0.0395, 0.0955], [0.0372, 0.093], [0.0365, 0.085], [0.036, 0.02], [0.031, 0.011], [0, 0.009]], 40, 3), { crease: 70 }),
    piece(put(tube([[0.039, 0.024, 0], [0.056, 0.022, 0], [0.069, 0.036, 0], [0.071, 0.055, 0], [0.06, 0.072, 0], [0.039, 0.074, 0]], 0.0052, { around: 10, steps: 6 }), { scale: [1, 1, 1.5] }), { crease: 80 }),
  ] })

  const deskLamp = () => ({
    'lamp-shade': [piece(turned([[0.018, 0.094], [0.042, 0.084], [0.067, 0.048], [0.08, 0.008], [0.0825, 0], [0.085, 0], [0.083, 0.008], [0.07, 0.05], [0.045, 0.088], [0.026, 0.1], [0.022, 0.118]], 40, 4), { crease: 75 }), piece(turned([[0, 0.1], [0.024, 0.104], [0.022, 0.12], [0.012, 0.128], [0, 0.128]], 24, 2), { crease: 60, tone: -0.2 })],
    'lamp-arm': [piece(turned([[0, 0], [0.083, 0], [0.086, 0.004], [0.086, 0.011], [0.08, 0.016], [0.02, 0.02], [0.012, 0.028], [0.012, 0.034], [0, 0.036]], 44, 2), { crease: 50 }), piece(tube([[0, 0.02, 0], [0, 0.35, 0.06]], 0.0062, { around: 10, steps: 1 })), piece(tube([[0, 0.35, 0.06], [0, 0.535, -0.125]], 0.0062, { around: 10, steps: 1 })), ...[[0.35, 0.06], [0.535, -0.125]].map(([y, z]) => piece(put(cylinder(0.014, 0.014, 0.03, 16, 0.003), { at: [0.015, y, z], turn: [0, 0, 90] }), { crease: 50 }))],
  })

  const clock = () => {
    const up = (shape) => put(shape, { turn: [90, 0, 0] })
    return {
      'clock-rim': [piece(up(turned([[0.255, 0], [0.275, 0], [0.281, 0.008], [0.281, 0.04], [0.274, 0.05], [0.264, 0.05], [0.256, 0.04], [0.256, 0.04], [0.254, 0.022]], 72, 3)), { crease: 50 })],
      'clock-marks': [...range(12).map((i) => { const a = i * 30, big = i % 3 === 0; return piece(put(box(big ? 0.013 : 0.007, big ? 0.05 : 0.032, 0.003, 0.0012, 1, 1), { at: [Math.sin(a * RAD) * (big ? 0.205 : 0.214), Math.cos(a * RAD) * (big ? 0.205 : 0.214), 0.0275], turn: [0, 0, -a] })) }),
        piece(put(bend(box(0.017, 0.16, 0.004, 0.0015, 1, 2), ([x, y, z]) => [x * (1 - 0.45 * (y / 0.08)), y, z]), { at: [0.046, 0.05, 0.034], turn: [0, 0, -42] })), piece(put(bend(box(0.013, 0.24, 0.004, 0.0015, 1, 2), ([x, y, z]) => [x * (1 - 0.45 * (y / 0.12)), y, z]), { at: [-0.048, 0.083, 0.04], turn: [0, 0, 30] }))],
    }
  }

  const pot = () => ({ 'plant-pot': [piece(bend(turned([[0, 0.012], [0.13, 0.012], [0.135, 0], [0.135, 0], [0.152, 0], [0.16, 0.012], [0.187, 0.12], [0.203, 0.27], [0.205, 0.33], [0.205, 0.33], [0.212, 0.337], [0.213, 0.39], [0.207, 0.4], [0.192, 0.4], [0.186, 0.39], [0.184, 0.33], [0, 0.33]], 52, 3), ([x, y, z]) => { const k = 1 + 0.006 * Math.sin(y * 95) * ease(0.02, 0.06, y) * ease(0.33, 0.29, y) + 0.004 * noise3(x * 9, y * 9, z * 9); return [x * k, y, z * k] }), { crease: 50 })] })

  const pendant = () => ({ 'pendant-shade': [piece(turned([[0, 0.198], [0.106, 0.178], [0.194, 0.122], [0.258, 0.058], [0.29, 0.01], [0.295, 0], [0.3, 0], [0.297, 0.01], [0.265, 0.062], [0.2, 0.13], [0.11, 0.188], [0.05, 0.208], [0.036, 0.225], [0.036, 0.26]], 64, 4), { crease: 70 }), piece(at(turned([[0.036, 0.25], [0.036, 0.262], [0.03, 0.285], [0.012, 0.31], [0, 0.31]], 28, 2), 0, 0, 0), { crease: 60, tone: -0.35 })] })

  // ================================================================ the Japanese room

  const zabuton = () => {
    const tassel = (x, z) => { const a = Math.atan2(x, z); return range(7).map((i) => piece(tube([[x, 0, z], [x + Math.sin(a + (i - 3) * 0.13) * 0.055, -0.03 - (i % 2) * 0.006, z + Math.cos(a + (i - 3) * 0.13) * 0.055]], 0.0028, { around: 4, steps: 1 }), { tone: (i % 2) * 0.2 })) }
    const mid = range(4).map((i) => { const a = i * 90 * RAD + 0.5; return piece(tube([[0, 0.036, 0], [Math.sin(a) * 0.03, 0.043, Math.cos(a) * 0.03], [Math.sin(a) * 0.055, 0.04, Math.cos(a) * 0.055]], 0.003, { around: 5, steps: 3 })) })
    return { 'zabuton': pillow(0.66, 0.14, 0.66, { bite: 0.035, full: 0.36, pull: 0.05, folds: 0.006, flat: 0.75, n: 28, seed: 2 }), 'zabuton-thread': [...[[0.325, 0.325], [-0.325, 0.325], [0.325, -0.325], [-0.325, -0.325]].flatMap(([x, z]) => tassel(x, z)), ...mid, piece(at(ball(0.022, 0.014, 0.022, 10), 0, 0.036, 0))] }
  }

  const futonFold = () => {
    // One long futon laid back and forth in three.
    const turnAt = (side, y) => range(5).map((i) => { const a = (i / 4) * Math.PI - Math.PI / 2; return [side * (0.3 + Math.cos(a) * 0.038), y + Math.sin(a) * 0.038] })
    const way = [[-0.34, 0.03], [-0.15, 0.028], [0.15, 0.03], ...turnAt(1, 0.068), [0.15, 0.107], [-0.15, 0.106], ...turnAt(-1, 0.144), [-0.15, 0.182], [0.15, 0.185], [0.34, 0.18]]
    const path = (u) => { const f = u * (way.length - 1), i = Math.min(way.length - 2, Math.floor(f)), t = f - i; return [mix(way[i][0], way[i + 1][0], t), mix(way[i][1], way[i + 1][1], t)] }
    const cloth = sheet((u, v) => { const [z, y] = path(u), x = (v - 0.5) * 0.98, edge = ease(0.4, 0.49, Math.abs(x)); return [x, y + 0.036 - 0.014 * edge + 0.009 * rough(x * 5, u * 26, 3) + 0.006 * Math.cos(x * 26) * (1 - edge), z + 0.012 * noise3(x * 4, u * 9, 1)] }, 64, 18, 0.07)
    return { 'futon-fold': [piece(cloth, { crease: 75 })] }
  }

  const kettle = () => {
    const nubs = range(4).flatMap((row) => { const t = row / 3, y = mix(0.085, 0.145, t), r = mix(0.1505, 0.139, t * t); return range(26).map((i) => { const a = ((i + (row % 2) / 2) / 26) * TAU; return at(ball(0.011, 0.011, 0.011, 6), Math.sin(a) * r, y, Math.cos(a) * r) }) })
    return { 'kettle': [
      piece(turned([[0, 0], [0.085, 0], [0.12, 0.018], [0.145, 0.055], [0.147, 0.064], [0.158, 0.067], [0.158, 0.073], [0.149, 0.077], [0.15, 0.1], [0.138, 0.147], [0.105, 0.175], [0.085, 0.182], [0.083, 0.193], [0.076, 0.193], [0.076, 0.193], [0.07, 0.2], [0.03, 0.21], [0.012, 0.212], [0.01, 0.22], [0.016, 0.229], [0.012, 0.239], [0, 0.241]], 44, 3), { crease: 50 }), piece(join(...nubs)),
      piece(tube([[0.125, 0.1, 0], [0.165, 0.12, 0], [0.188, 0.155, 0], [0.212, 0.182, 0]], (t) => mix(0.026, 0.012, t), { around: 12, steps: 6 })),
      ...[1, -1].map((s) => piece(at(tube(range(10).map((i) => { const a = (i / 10) * TAU; return [0, Math.sin(a) * 0.014, Math.cos(a) * 0.014] }), 0.0045, { around: 6, steps: 2, closed: true }), 0, 0.182, s * 0.102))),
      piece(tube([[0, 0.182, -0.108], [0, 0.26, -0.112], [0, 0.325, -0.075], [0, 0.345, 0], [0, 0.325, 0.075], [0, 0.26, 0.112], [0, 0.182, 0.108]], (t) => 0.0055 + 0.0025 * Math.sin(t * Math.PI), { around: 8, steps: 5 })),
    ] }
  }

  const teaBowl = () => ({ 'tea-bowl': [piece(swell(bend(turned([[0, 0.006], [0.02, 0.006], [0.024, 0], [0.024, 0], [0.03, 0], [0.031, 0.008], [0.031, 0.008], [0.048, 0.016], [0.061, 0.034], [0.064, 0.056], [0.0625, 0.078], [0.061, 0.083], [0.0575, 0.082], [0.057, 0.06], [0.053, 0.036], [0.036, 0.021], [0, 0.017]], 44, 3), ([x, y, z]) => { const a = Math.atan2(x, z); return [x * (1 + 0.03 * Math.cos(a * 2 + 1)), y + 0.0045 * Math.sin(a * 3) * ease(0.03, 0.08, y), z] }), ([x, y, z]) => 0.0016 * rough(x * 60, y * 60, z * 60)), { crease: 60 })] })

  const vase = () => ({ 'vase': [piece(turned([[0, 0.006], [0.055, 0.006], [0.058, 0], [0.058, 0], [0.07, 0], [0.074, 0.008], [0.105, 0.045], [0.129, 0.1], [0.127, 0.15], [0.1, 0.2], [0.062, 0.235], [0.049, 0.258], [0.052, 0.283], [0.062, 0.298], [0.06, 0.302], [0.052, 0.296], [0.042, 0.26], [0, 0.24]], 52, 4), { crease: 60 })] })

  const teapot = () => ({ 'teapot': [
    piece(turned([[0, 0.004], [0.042, 0.004], [0.046, 0], [0.052, 0], [0.056, 0.006], [0.079, 0.026], [0.09, 0.056], [0.084, 0.086], [0.06, 0.112], [0.042, 0.119], [0.042, 0.119], [0.044, 0.125], [0.034, 0.133], [0.012, 0.138], [0.006, 0.143], [0.011, 0.152], [0.008, 0.16], [0, 0.161]], 44, 3), { crease: 50 }),
    piece(tube([[0.074, 0.04, 0], [0.106, 0.052, 0], [0.122, 0.08, 0], [0.142, 0.104, 0]], (t) => mix(0.0185, 0.0085, t), { around: 14, steps: 6 })), ...[1, -1].map((s) => piece(at(ball(0.018, 0.026, 0.012, 10), s * 0.06, 0.115, 0))),
  ] })

  const mikan = () => ({ 'mikan': [piece(swell(turned([[0, 0.006], [0.018, 0.001], [0.037, 0.012], [0.05, 0.042], [0.043, 0.07], [0.022, 0.083], [0.008, 0.082], [0, 0.0775]], 26, 3), ([x, y, z]) => 0.0009 * noise3(x * 260, y * 260, z * 260)), { crease: 80 })] })

  /** Prisms with six sides, their edges eased. `profile`: [half width, height]. */
  const six = (profile, turn = 0, crease = 38) => piece(put(bend(lathe(profile, 36), ([x, y, z]) => { const a = Math.atan2(x, z), q = Math.hypot(x, z), off = ((a / TAU) * 6) % 1, d = ((off + 1.5) % 1 - 0.5) * (TAU / 6), k = Math.cos(Math.PI / 6) / Math.cos(d); return [x * mix(k, 1, 0.06), y, z * mix(k, 1, 0.06)] }), { turn: [0, turn, 0] }), { crease })
  const stoneLantern = () => {
    const cap = bend(lathe([[0, 0.02], [0.2, 0.012], [0.36, 0.0], [0.415, 0.006], [0.42, 0.028], [0.395, 0.05], [0.31, 0.078], [0.22, 0.122], [0.14, 0.18], [0.1, 0.214], [0.095, 0.226], [0, 0.23]], 72), ([x, y, z]) => {
      const a = Math.atan2(x, z), q = Math.hypot(x, z), d = ((((a / TAU) * 6 + 0.5) % 1 + 1) % 1 - 0.5) * (TAU / 6), k = Math.cos(Math.PI / 6) / Math.cos(TAU / 12 - Math.abs(d)), corner = ease(0.32, 0, Math.abs(d))
      // Each ridge runs down to a corner that curls up.
      return [x * mix(1, k * 1.12, 0.8), y + corner * (0.062 * ease(0.2, 0.42, q) + 0.014 * ease(0.08, 0.2, q)), z * mix(1, k * 1.12, 0.8)]
    })
    const worn = (p) => ({ ...p, shape: swell(p.shape, ([x, y, z]) => 0.005 * rough(x * 8, y * 8, z * 8, 4)) })
    return { 'stone-lantern': [
      six([[0, 0], [0.27, 0], [0.275, 0.01], [0.27, 0.07], [0.255, 0.08], [0.255, 0.08], [0.235, 0.09], [0.2, 0.125], [0.13, 0.145], [0, 0.145]]),
      piece(at(turned([[0, 0], [0.105, 0], [0.098, 0.02], [0.09, 0.1], [0.086, 0.24], [0.086, 0.24], [0.105, 0.25], [0.112, 0.27], [0.105, 0.29], [0.086, 0.3], [0.086, 0.3], [0.088, 0.44], [0.098, 0.54], [0.105, 0.56], [0, 0.56]], 32, 2), 0, 0.14, 0), { crease: 40 }),
      six([[0, 0.69], [0.11, 0.69], [0.15, 0.705], [0.215, 0.75], [0.24, 0.755], [0.245, 0.765], [0.245, 0.8], [0.235, 0.81], [0, 0.81]]),
      ...range(6).map((i) => { const a = (i * 60 + 30) * RAD; return piece(put(box(0.046, 0.25, 0.046, 0.008, 2, 2), { at: [Math.sin(a) * 0.178, 0.93, Math.cos(a) * 0.178], turn: [0, i * 60 + 30, 0] })) }),
      six([[0.12, 0.8], [0.19, 0.8], [0.19, 0.838], [0.12, 0.838]]), six([[0.12, 1.022], [0.19, 1.022], [0.19, 1.06], [0.12, 1.06]]),
      piece(at(cap, 0, 1.05, 0), { crease: 42 }),
      piece(at(turned([[0, 0], [0.085, 0], [0.09, 0.012], [0.07, 0.03], [0.045, 0.04], [0.045, 0.04], [0.058, 0.055], [0.066, 0.085], [0.05, 0.12], [0.016, 0.148], [0, 0.165]], 28, 3), 0, 1.272, 0), { crease: 50 }),
    ].map(worn) }
  }

  const basin = () => {
    const stone = bend(turned([[0, -0.1], [0.3, -0.1], [0.38, 0.06], [0.4, 0.22], [0.365, 0.38], [0.33, 0.45], [0.31, 0.468], [0.275, 0.47], [0.25, 0.462], [0.235, 0.43], [0.2, 0.36], [0, 0.335]], 56, 4), ([x, y, z]) => {
      const a = Math.atan2(x, z), q = Math.hypot(x, z), outside = q > 0.27 || y < 0.3 ? 1 : 0.15, c = Math.cos(a), s = Math.sin(a)
      const k = 1 + outside * (0.1 * noise3(s * 1.3 + 5, y * 2.4, c * 1.3) + 0.045 * rough(s * 4, y * 8, c * 4, 3))
      return [x * k, y + 0.012 * outside * noise3(s * 2, 9, c * 2), z * k * 0.92]
    })
    return { 'basin': [piece(stone, { crease: 45 })] }
  }

  void extrude; void clamp
  return [hayBale, roundBale, hayPile, nest, well, cartWheel, pumpkin, cabbage, scarecrow, milkCan, apple, rocks, rocksTall, rocksFlat, sofa, throwPillow, bedPillow, armchair, pouf, officeChair, woodChair, monitor, mug, deskLamp, clock, pot, pendant, zabuton, futonFold, kettle, teaBowl, vase, teapot, mikan, stoneLantern, basin]
}
