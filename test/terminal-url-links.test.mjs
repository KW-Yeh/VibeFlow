import test from 'node:test'
import assert from 'node:assert/strict'

import { registerTerminalUrls } from '../renderer/lib/terminal-links.ts'
import { findTerminalUrls, hyperlinkUrl } from '../renderer/lib/terminal-url-links.ts'

const PR = 'https://github.com/o/r/pull/161/files#diff-0123456789abcdef0123456789abcdef'
const urls = (...lines) => findTerminalUrls(lines.map((l) => (typeof l === 'string' ? { text: l, full: false } : l))).map((m) => m.url)
const full = (text) => ({ text, full: true })

test('a URL ends where the prose glued to it starts', () => {
  for (const [text, url] of [
    [`看 ${PR}，請看。`, PR],
    [`看${PR}這裡`, PR],
    [`（${PR}）`, PR],
    [`「${PR}」`, PR],
    [`${PR}。`, PR],
    [`│ ${PR}│`, PR],
    [`see ${PR}, then`, PR],
    ['http://localhost:3000/home/?token=a-b_c：打開', 'http://localhost:3000/home/?token=a-b_c'],
  ]) assert.deepEqual(urls(text), [url], text)
  assert.deepEqual(urls('https:// and http://，沒有網址'), [])
})

test('a URL broken at the last column is read whole, wherever the break falls', () => {
  for (const cut of [4, 6, 7, 8, 14, 19, 31, PR.length - 1]) {
    assert.deepEqual(urls(full(`  說明${PR.slice(0, cut)}`), `  ${PR.slice(cut)}，後面`), [PR], `cut at ${cut}`)
  }
  assert.deepEqual(urls(full(`  ▎ 引用${PR.slice(0, 30)}`), full(`  ▎ ${PR.slice(30, 50)}`), `  ▎ ${PR.slice(50)}。`), [PR], 'quoted, over three rows')
})

test('lines that only follow each other are not joined', () => {
  assert.deepEqual(urls('  https://example.com/a', '  and more'), ['https://example.com/a'], 'the row had room left')
  assert.deepEqual(urls(full('  https://example.com/a'), '  https://example.com/b'), ['https://example.com/a', 'https://example.com/b'])
  assert.deepEqual(urls(full('- https://example.com/a'), '- next'), ['https://example.com/a'])
  assert.deepEqual(urls(full('  https://example.com/a'), '', 'next'), ['https://example.com/a'])
  assert.deepEqual(urls(full('  https://example.com/a，'), '  next'), ['https://example.com/a'])
})

test('a hyperlink loses the prose its program put in it', () => {
  assert.equal(hyperlinkUrl('https://example.com/a，請看。'), 'https://example.com/a')
  assert.equal(hyperlinkUrl('https://example.com/a),請看'), 'https://example.com/a')
  assert.equal(hyperlinkUrl('https://en.wikipedia.org/wiki/Foo_(bar)'), 'https://en.wikipedia.org/wiki/Foo_(bar)')
  assert.equal(hyperlinkUrl('file:///tmp/報告.md'), 'file:///tmp/報告.md')
})

/** The part of an xterm Terminal the link providers read, showing `rows`. */
function fakeTerminal(rows, cols) {
  const wide = (c) => /[\u2e80-\u9fff\uff00-\uff60\u3000-\u303f]/.test(c)
  const lines = rows.map(({ text, isWrapped = false }) => {
    const cells = [...text].flatMap((c) => (wide(c) ? [[c, 2], ['', 0]] : [[c, 1]]))
    while (cells.length < cols) cells.push(['', 1])
    assert.equal(cells.length, cols, `"${text}" fits`)
    return { isWrapped, length: cols, getCell: (x) => ({ getChars: () => cells[x][0], getWidth: () => cells[x][1] }) }
  })
  let provider
  return {
    cols,
    buffer: { active: { length: lines.length, getLine: (y) => lines[y] } },
    registerLinkProvider: (p) => { provider = p; return { dispose() {} } },
    links: (row) => new Promise((resolve) => provider.provideLinks(row, resolve)),
  }
}

test("Claude Code's own rows: either half of a broken URL links to all of it, cell for cell", async () => {
  // As the CLI printed them in an 80-column terminal.
  const url = 'https://github.com/KW-Yeh/VibeFlow/pull/161/files#diff-0123456789abcdef0123456789abcdef'
  const term = fakeTerminal([
    { text: '  這是一段很長的中文說明文字用來把網址推到這一行的結尾所以會被切開https://github' },
    { text: '  .com/KW-Yeh/VibeFlow/pull/161/files#diff-0123456789abcdef0123456789abcdef，後' },
    { text: '  面還有字。' },
  ], 80)
  registerTerminalUrls(term)
  for (const row of [1, 2]) {
    const [link, ...others] = await term.links(row)
    assert.equal(link.text, url)
    assert.deepEqual(link.range, { start: { x: 67, y: 1 }, end: { x: 75, y: 2 } })
    assert.equal(others.length, 0)
  }
  assert.deepEqual(await term.links(3), [])
})

test("rows xterm wrapped itself are one line, full or not", async () => {
  const term = fakeTerminal([{ text: '看https://a.io/12345' }, { text: '6789，好', isWrapped: true }], 20)
  registerTerminalUrls(term)
  const [link] = await term.links(2)
  assert.equal(link.text, 'https://a.io/123456789')
  assert.deepEqual(link.range, { start: { x: 3, y: 1 }, end: { x: 4, y: 2 } })
})
