import test from 'node:test'
import assert from 'node:assert/strict'
import { ago, moment } from '../packages/mobile/src/time.ts'
import { reveal, revealed } from '../packages/mobile/src/reveal.ts'
import { cleanCode, formatCode, isCode, misread, openPath, readLaunch } from '../packages/mobile/src/launch.ts'
import { readDevice } from '../packages/mobile/src/platform.ts'

const NOW = new Date(2026, 11, 25, 14, 30).getTime()
const MIN = 60_000

test('ago: how long ago, on the phone\'s clock', () => {
  assert.equal(ago(NOW - 20_000, NOW), '剛剛')
  assert.equal(ago(NOW + 5 * MIN, NOW), '剛剛', 'a computer whose clock runs ahead')
  assert.equal(ago(NOW - 59 * MIN, NOW), '59 分鐘前')
  assert.equal(ago(NOW - 60 * MIN, NOW), '1 小時前')
  assert.equal(ago(NOW - 24 * 60 * MIN, NOW), '昨天 14:30')
})

test('moment: the day is named once it is not today', () => {
  assert.equal(moment(new Date(2026, 11, 25, 0, 0).getTime(), NOW), '00:00')
  assert.equal(moment(new Date(2026, 11, 24, 23, 59).getTime(), NOW), '昨天 23:59')
  assert.equal(moment(new Date(2026, 11, 2, 9, 5).getTime(), NOW), '12月2日 09:05')
})

const shown = (text) => reveal(text).map((p) => (p.mark ? `<${p.text}>` : p.text)).join('')

test('reveal: an ordinary command is untouched', () => {
  const command = 'git commit -m "修正 匯出"\n  && npm test'
  assert.deepEqual(reveal(command), [{ text: command }])
  assert.equal(shown('a\r\nb'), 'a\nb')
})

test('reveal: characters that hide or reorder a command show as marks', () => {
  assert.equal(shown('rm \u202egnp.exe'), 'rm <[方向控制 U+202E]>gnp.exe')
  assert.equal(shown('a\u200bb'), 'a<[零寬空白 U+200B]>b')
  assert.equal(shown('a\u3000b'), 'a<[全形空白 U+3000]>b')
  assert.equal(shown('safe\rrm'), 'safe<[␍ U+000D]>rm')
  for (const hidden of ['\u2066', '\ufeff', '\u00ad', '\u0000', '\u001b', '\u3164', '\u2800', '\ufe0f', '\u2028', '\u{e0041}', '\u{e0100}']) {
    assert.ok(reveal(`a${hidden}b`).some((p) => p.mark), hidden.codePointAt(0).toString(16))
  }
})

test('reveal: padding that pushes the rest out of sight is counted', () => {
  assert.equal(shown(`ls${' '.repeat(200)}; rm -rf ~`), 'ls<[空白 ×200]>; rm -rf ~')
  assert.equal(shown(`ls${'\n'.repeat(40)}rm`), 'ls<[空行 ×39]>\nrm')
})

test('reveal: a request, a line of evidence and a sentence all show what hides or reorders', () => {
  const marks = { '\u202e': 'U+202E', '\u200b': 'U+200B', '\u2066': 'U+2066', '\x1b': 'U+001B' }
  for (const [hidden, name] of Object.entries(marks)) {
    for (const prose of [false, true]) {
      const pieces = reveal(`指令：rm${hidden}x`, prose)
      assert.ok(pieces.some((p) => p.mark && p.text.includes(name)), `${name} prose=${prose}`)
      assert.ok(!pieces.some((p) => p.text.includes(hidden)), `${name} is not passed on`)
    }
    assert.ok(revealed(`標題${hidden}`).includes(name))
  }
})

test('reveal: sentences keep their ordinary spaces and emoji', () => {
  const plain = '完成\u3000⚠\ufe0f 注意 👩\u200d💻 1\ufe0f\u20e3\t欄位'
  assert.deepEqual(reveal(plain, true), [{ text: plain }])
  assert.ok(reveal(plain).some((p) => p.mark), 'a command shows them')
  assert.ok(reveal('pay\u200dpal', true).some((p) => p.mark), 'a joiner outside an emoji')
  assert.ok(reveal('a\ufe0f', true).some((p) => p.mark))
})

test('a pairing code is read however it was typed', () => {
  assert.equal(cleanCode(' k7qm - 4xtd '), 'K7QM4XTD')
  assert.equal(formatCode('K7QM4XTD'), 'K7QM-4XTD')
  assert.equal(formatCode('K7QM'), 'K7QM')
  assert.ok(isCode('K7QM4XTD'))
  assert.ok(!isCode('K7QM4XT'))
  assert.ok(misread('K7QM0'), 'a code never has a zero')
})

test('readLaunch: only a whole code or a known shape of target', () => {
  const room = 'A'.repeat(24)
  assert.deepEqual(readLaunch('#pair=k7qm-4xtd'), { pair: 'K7QM4XTD' })
  assert.equal(readLaunch('#pair=K7QM'), null)
  assert.equal(readLaunch('#pair=%E0%A4%A'), null)
  assert.deepEqual(readLaunch(`#open=${room}/card:abc`), { open: { room, item: 'card:abc' } })
  assert.deepEqual(readLaunch(`#open=${room}/../../x`), { open: { room, item: null } })
  assert.equal(readLaunch('#open=short/card:abc'), null)
  assert.equal(readLaunch(''), null)
  assert.deepEqual(readLaunch(openPath({ room, item: 'task:n1' }).slice(1)), { open: { room, item: 'task:n1' } })
})

test('readDevice: only iPhone and iPad outside the home screen have to install first', () => {
  const at = (userAgent, standalone = false, maxTouchPoints = 5) => readDevice({ userAgent, standalone, maxTouchPoints })
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) Safari/604.1'
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15'
  assert.equal(at(iphone).mustInstall, true)
  assert.equal(at(iphone, true).mustInstall, false)
  assert.deepEqual([at(mac).name, at(mac).mustInstall], ['iPad', true], 'an iPad says it is a Mac')
  assert.equal(at(mac, false, 0).mustInstall, false)
  assert.equal(at('Mozilla/5.0 (Linux; Android 15) Chrome/140 Mobile').mustInstall, false)
})
