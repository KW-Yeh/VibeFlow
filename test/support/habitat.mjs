import { LOOK_KEYS } from '../../packages/core/src/habitat-theme.ts'

/** The smallest theme that passes the check; a fresh copy each time, no part shared, so a test may break it. */
export function miniTheme() {
  const view = { from: [0, 5, 10], to: [0, 0, 0], fov: 45 }
  const box = (more) => ({ shape: 'box', size: [1, 1, 1], at: [0, 0.5, 0], material: 'wood', ...more })
  return {
    version: 1,
    name: '小農場',
    description: '',
    residents: '動物',
    ui: { panel: 'right', roster: 'side', accent: '#aabbcc', labels: 'always' },
    camera: { start: 'orbit', orbit: view, first: view, bounds: [5, 5] },
    sky: { sunHeight: 30, sunTurn: 0, sunColor: '#ffffff', sunPower: 3, zenith: '#3366aa', horizon: '#aaccee', clouds: 0, stars: 0, ambient: 1 },
    ground: { size: [20, 20], material: 'wood' },
    materials: { wood: { color: '#885522', surface: 'wood' } },
    objects: { crate: { parts: [box()] } },
    characters: {
      dog: {
        label: '柴犬', gait: 'quadruped', height: 0.6, parts: [box(), box({ joint: 'head', material: 'accent' })],
        joints: { head: { pivot: [0, 1, 0] }, earL: { pivot: [0, 1.2, 0], parent: 'head' } },
      },
    },
    placements: [{ object: 'crate' }],
    stations: [{ at: [0, 0, 0], pose: 'stand' }],
    roam: [[0, 0, 5, 5]],
    mirrors: [], lamps: [], particles: [],
    style: {
      grade: { exposure: 1, temperature: 0, contrast: 1, saturation: 1, shadows: '#000000', highlights: '#ffffff', vignette: 0 },
      air: { color: '#ffffff', density: 0 },
    },
    look: Object.fromEntries(LOOK_KEYS.map((key) => [key, 0.5])),
  }
}
