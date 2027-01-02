import test from 'node:test'
import assert from 'node:assert/strict'
import { checkTheme, GAITS, JOINTS, LOOK_KEYS, PARTICLES, POSES, SHAPES, SURFACES, THEME_LIMITS } from '../packages/core/src/habitat-theme.ts'
import { FARM_THEME } from '../packages/core/src/habitat-farm.ts'
import { OFFICE_THEME } from '../packages/core/src/habitat-office.ts'
import { WASHITSU_THEME } from '../packages/core/src/habitat-washitsu.ts'
import { pair, shingles } from '../packages/core/src/habitat-build.ts'
import { expandParts } from '../renderer/lib/habitat/world/repeat.ts'
import { themeGuide } from '../packages/core/src/habitat-prompts.ts'
import { formatJson, parseThemeText } from '../packages/core/src/habitat-service.ts'
import { miniTheme } from './support/habitat.mjs'

/** The paths a change to a good theme is refused at. */
function refused(change) {
  const theme = miniTheme()
  change(theme)
  const { theme: got, problems } = checkTheme(theme)
  assert.equal(got === null, problems.length > 0)
  return problems.map((p) => p.path)
}

test('a theme that is whole passes, the built-in ones included', () => {
  assert.deepEqual(checkTheme(miniTheme()).problems, [])
  for (const theme of [FARM_THEME, OFFICE_THEME, WASHITSU_THEME]) {
    assert.deepEqual(checkTheme(theme).problems, [], theme.name)
    // A designer starts from a copy of it, written out with line breaks.
    assert.deepEqual(parseThemeText(formatJson(theme)).problems, [], theme.name)
    for (const [name, one] of Object.entries(theme.characters)) assert.ok([...one.parts, ...(one.skin?.limbs ?? [])].some((p) => p.material === 'accent'), `${theme.name}: ${name} shows its agent's colour`)
  }
})

test('cloth, wires, words and rows are checked like any other part', () => {
  const part = (more) => (t) => { t.objects.crate.parts = [{ shape: 'box', size: [1, 1, 1], material: 'wood', ...more }] }
  const at = 'objects.crate.parts'
  for (const good of [
    { shape: 'tube', path: [[-0.5, 0, 0], [0.5, 0, 0]], thick: 0.02 }, { shape: 'text', text: '日日是好日' }, { shape: 'drape', folds: 12 },
    { repeat: [{ count: 30, step: [0.1, 0, 0] }, { count: 20, step: [0, 0.1, 0], stagger: 0.5 }], vary: 0.4, tone: -0.5 },
  ]) assert.deepEqual(refused(part(good)), [], JSON.stringify(good))
  assert.deepEqual(refused(part({ shape: 'tube' })), [`${at}[0].path`])
  assert.deepEqual(refused(part({ shape: 'tube', path: [[0, 0, 0], [0, 2, 0]] })), [`${at}[0].path[1][1]`])
  assert.deepEqual(refused(part({ shape: 'text' })), [`${at}[0].text`])
  assert.deepEqual(refused(part({ shape: 'text', text: 'more than twelve' })), [`${at}[0].text`])
  assert.deepEqual(refused(part({ repeat: [{ count: 200 }, { count: 4 }] })), [at], 'more parts than a laptop draws')
  assert.notDeepEqual(refused((t) => { t.characters.dog.parts[0] = { shape: 'text', text: 'x', size: [1, 1, 1], material: 'wood' } }), [])
  const row = (count) => (t) => { t.placements = Array.from({ length: 31 }, () => ({ object: 'crate', row: { points: [[0, 0], [5, 0]], count } })) }
  assert.deepEqual(refused(row(10)), [])
  assert.deepEqual(refused(row(200)), ['placements'], 'rows count towards the copies')
  assert.deepEqual(refused((t) => { t.style.effects = { focus: 0.5, rim: { color: '#ffffff', strength: 1 }, bloom: 0, caustics: 1 } }), [])
  assert.deepEqual(refused((t) => { t.style.effects = { focus: 2, glitter: 1 } }), ['style.effects.focus', 'style.effects.glitter'])
})

const near = (got, want) => got.forEach((v, i) => assert.ok(Math.abs(v - want[i]) < 1e-3, `${got} is not ${want}`))

test('a repeated part is drawn once for each place, along its own axes', () => {
  const box = { shape: 'box', size: [1, 1, 1], material: 'wood' }
  const grid = expandParts([{ ...box, at: [1, 0, 0], turn: [0, 90, 0], repeat: [{ count: 2, step: [1, 0, 0] }, { count: 2, step: [0, 2, 0], stagger: 0.5 }] }])
  assert.equal(grid.length, 4)
  // Turned a quarter, its own x axis points at -z; the second row starts half a step on.
  ;[[1, 0, 0], [1, 0, -1], [1, 2, -0.5], [1, 2, -1.5]].forEach((want, i) => near(grid[i].at, want))
  assert.ok(grid.every((p) => p.repeat === undefined))
  const ring = expandParts([{ ...box, at: [0, 0, 1], repeat: [{ count: 4, spin: 90 }] }])
  ;[[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0]].forEach((want, i) => near(ring[i].at, want))
  const loose = { ...box, vary: 1, repeat: [{ count: 9, step: [2, 0, 0] }] }
  assert.deepEqual(expandParts([loose]), expandParts([loose]), 'the same theme looks the same each time')
  assert.ok(new Set(expandParts([loose]).map((p) => p.tone)).size > 1)
})

test('a roof\'s shingles go down both slopes, and a mirrored part mirrors its row', () => {
  const roof = { angle: 40, slope: 2, wide: 2, tile: [0.25, 0.4], material: 'wood' }
  for (const side of [1, -1]) for (const [towards, axis] of [['x', 0], ['z', 2]]) {
    const tiles = expandParts([{ ...shingles(towards, side, [0, 3, 0], roof), vary: 0 }]), last = tiles.at(-1).at
    assert.ok(side * last[axis] > 1, `${towards} ${side}`)
    // On the slope: as far down as the angle says, give or take the tile's own thickness.
    assert.ok(Math.abs(3 - Math.abs(last[axis]) * Math.tan((40 * Math.PI) / 180) - last[1]) < 0.12, `${towards} ${side}: ${last}`)
  }
  const [left, right] = pair({ shape: 'box', size: [1, 1, 1], at: [1, 0, 0], turn: [0, 0, -30], material: 'wood', repeat: [{ count: 3, step: [1, 0, 0] }] }).map((p) => expandParts([p]).at(-1).at)
  near([-right[0], right[1], right[2]], left)
})

test('missing, unknown and wrong fields are named by where they are', () => {
  assert.deepEqual(refused((t) => { delete t.sky.clouds }), ['sky.clouds'])
  assert.deepEqual(refused((t) => { t.script = 'alert(1)' }), ['script'])
  assert.deepEqual(refused((t) => { t.objects.crate.parts[0].url = 'https://x' }), ['objects.crate.parts[0].url'])
  assert.deepEqual(refused((t) => { t.version = 2 }), ['version'])
  assert.deepEqual(refused((t) => { t.sky.zenith = 'red' }), ['sky.zenith'])
  assert.deepEqual(refused((t) => { t.sky.ambient = '1' }), ['sky.ambient'])
  assert.deepEqual(refused((t) => { t.sky.ambient = NaN }), ['sky.ambient'])
  assert.deepEqual(refused((t) => { t.stations = [] }), ['stations'])
  for (const value of [null, [], 'x', 3, undefined]) assert.equal(checkTheme(value).theme, null)
})

test('what an ordinary laptop cannot draw is refused', () => {
  const scatter = (count) => ({ object: 'crate', scatter: { count, area: [0, 0, 5, 5] } })
  assert.deepEqual(refused((t) => { t.placements = [scatter(3001)] }), ['placements[0].scatter.count'])
  assert.deepEqual(refused((t) => { t.placements = [scatter(3000), scatter(3000), scatter(1)] }), ['placements'])
  assert.deepEqual(refused((t) => { t.lamps = Array.from({ length: THEME_LIMITS.lamps + 1 }, () => ({})) }), ['lamps'])
  assert.deepEqual(refused((t) => { t.ground.size = [THEME_LIMITS.ground + 1, 5] }), ['ground.size[0]'])
  assert.equal(parseThemeText(' '.repeat(THEME_LIMITS.bytes + 1)).theme, null)
  assert.match(parseThemeText('{ "version": 1,').problems[0].message, /not JSON/)
})

test('names must lead somewhere', () => {
  assert.deepEqual(refused((t) => { t.ground.material = 'gold' }), ['ground.material'])
  assert.deepEqual(refused((t) => { t.placements[0].object = 'tree' }), ['placements[0].object'])
  assert.deepEqual(refused((t) => { t.stations[0].props = [{ object: 'desk' }] }), ['stations[0].props[0].object'])
  assert.deepEqual(refused((t) => { t.characters.dog.parts[1].joint = 'neck' }), ['characters.dog.parts[1].joint'])
  assert.deepEqual(refused((t) => { t.objects.crate.parts[0].shape = 'lathe' }), ['objects.crate.parts[0].profile'])
  // A name every object answers to is still not one the theme defines.
  assert.deepEqual(refused((t) => { t.ground.material = 'toString' }), ['ground.material'])
  assert.deepEqual(refused((t) => { t.placements[0].object = '__proto__' }), ['placements[0].object'])
})

test('joints that go round in a circle are refused', () => {
  assert.deepEqual(refused((t) => { t.characters.dog.joints.head.parent = 'earL' }), ['characters.dog.joints.earL.parent', 'characters.dog.joints.head.parent'].sort().reverse())
  assert.deepEqual(refused((t) => { t.characters.dog.joints.head.parent = 'head' }).includes('characters.dog.joints.head.parent'), true)
})

test('names that would reach an object\'s prototype are refused', () => {
  for (const name of ['__proto__', 'constructor', '1st', 'a b']) {
    const source = JSON.stringify(miniTheme()).replace('"wood":{', `${JSON.stringify(name)}:{"color":"#ffffff","surface":"wood"},"wood":{`)
    const { theme, problems } = parseThemeText(source)
    assert.equal(theme, null, name)
    assert.deepEqual(problems.map((p) => p.path), [`materials.${name}`])
  }
  assert.equal(parseThemeText(JSON.stringify(miniTheme()).replace('{', '{"__proto__":{"x":1},')).problems[0].path, '__proto__')
})

test('the designer\'s guide names every choice the format has', () => {
  const guide = themeGuide()
  for (const name of [...LOOK_KEYS, ...SURFACES, ...SHAPES, ...GAITS, ...JOINTS, ...POSES, ...PARTICLES,
    'path', 'thick', 'folds', 'tone', 'repeat', 'stagger', 'spin', 'vary', 'row', 'cutaway', 'effects', 'focus', 'rim', 'bloom', 'caustics', 'wet']) assert.ok(guide.includes(`\`${name}\``), name)
})
