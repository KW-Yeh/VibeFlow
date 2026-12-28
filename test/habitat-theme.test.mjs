import test from 'node:test'
import assert from 'node:assert/strict'
import { checkTheme, GAITS, JOINTS, LOOK_KEYS, PARTICLES, POSES, PUPILS, SHAPES, SURFACES, THEME_LIMITS } from '../packages/core/src/habitat-theme.ts'
import { FARM_THEME } from '../packages/core/src/habitat-farm.ts'
import { OFFICE_THEME } from '../packages/core/src/habitat-office.ts'
import { themeGuide } from '../packages/core/src/habitat-prompts.ts'
import { parseThemeText } from '../packages/core/src/habitat-service.ts'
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
  assert.deepEqual(checkTheme(FARM_THEME).problems, [])
  assert.deepEqual(checkTheme(OFFICE_THEME).problems, [])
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
  for (const name of [...LOOK_KEYS, ...SURFACES, ...SHAPES, ...GAITS, ...JOINTS, ...POSES, ...PUPILS, ...PARTICLES, 'cut', 'hair', 'sleek', 'iris', 'lid', 'detail']) assert.ok(guide.includes(`\`${name}\``), name)
})

test('a hollow needs a surface to be cut into, and an eye a lid that exists', () => {
  const part = (more) => ({ shape: 'sphere', size: [0.2, 0.2, 0.2], material: 'accent', joint: 'head', ...more })
  const add = (...parts) => (t) => { t.characters.dog.parts = [...parts] }
  assert.deepEqual(refused(add(part({ blend: 0.02 }), part({ blend: 0.01, cut: true }))), [])
  assert.deepEqual(refused(add(part({ blend: 0.02 }), part({ cut: true }))), ['characters.dog.parts[1].cut'])
  assert.deepEqual(refused(add(part({}), part({ blend: 0.01, cut: true }))), ['characters.dog.parts[1].cut'])
  assert.deepEqual(refused(add(part({ blend: 0.02, joint: undefined }), part({ blend: 0.01, cut: true }))), ['characters.dog.parts[1].cut'])
  const eye = (more) => (t) => { t.characters.dog.eyes = [{ at: [0, 1, 0], size: 0.05, iris: '#805020', ...more }] }
  assert.deepEqual(refused(eye({ lid: 'accent', pupil: 'slit', turn: 30 })), [])
  assert.deepEqual(refused(eye({ lid: 'gold' })), ['characters.dog.eyes[0].lid'])
  assert.deepEqual(refused(eye({ pupil: 'star' })), ['characters.dog.eyes[0].pupil'])
})
