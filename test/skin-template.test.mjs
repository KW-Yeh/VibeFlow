import test from 'node:test'
import assert from 'node:assert/strict'
import {
  BUILTIN_CARD_TEMPLATE,
  FRAME_CSP,
  TEMPLATE_BINDINGS,
  frameDocument,
  inlineTemplateAssets,
  templateAssetRefs,
  templateProblems,
} from '../packages/core/src/skin-template.ts'
import { SKIN_GUIDE } from '../packages/core/src/launch.ts'
import { SKIN_LAYOUTS } from '../packages/core/src/skins.ts'

const card = (extra = '') => `<div data-bind="name"></div><div data-bind='status'></div>${extra}`

test('the built-in card template passes its own check', () => {
  assert.deepEqual(templateProblems(BUILTIN_CARD_TEMPLATE, 'card'), [])
})

test('scripts, handlers, foreign tags and outside resources are reported', () => {
  const bad = [
    '<script>alert(1)</script>',
    '<SCRIPT src=x></SCRIPT>',
    '<img onerror="x()">',
    '<svg/onload=alert(1)>',
    '<iframe></iframe>',
    '<link rel="preconnect" href="x">',
    '<meta http-equiv="refresh" content="0;url=x">',
    '<form></form>',
    '<img src="https://example.com/a.png">',
    '<img src=//example.com/a.png>',
    '<div style="background:url(\'http://example.com/a.png\')"></div>',
    '<style>@import "x.css";</style>',
    '<a href="javascript:alert(1)">x</a>',
  ]
  for (const html of bad) assert.notDeepEqual(templateProblems(card(html), 'card'), [], html)
  // Things that only look like the above.
  assert.deepEqual(templateProblems(card('<article></article><svg xmlns="http://www.w3.org/2000/svg"><metadata/></svg><p>on = off</p>'), 'card'), [])
})

test('a card template shows who and what; bindings must be known', () => {
  assert.match(templateProblems('<div data-bind="name"></div>', 'card').join(), /data-bind="status"/)
  assert.match(templateProblems('<style>[data-bind="status"]{}</style><div data-bind="name"></div>', 'card').join(), /data-bind="status"/)
  assert.match(templateProblems(card('<i data-bind="secret"></i>'), 'card').join(), /secret/)
  assert.match(templateProblems(card('<i data-if=secret></i>'), 'card').join(), /secret/)
  assert.deepEqual(templateProblems('<h1 data-bind="title"></h1>', 'scene'), [])
  assert.match(templateProblems('<i data-bind="name"></i>', 'scene').join(), /name/)
})

test('asset references are listed once and replaced', () => {
  const html = '<img src="asset:img/a.png"><div style="background:url(asset:img/a.png)"></div><img src="asset:img/b.svg">'
  assert.deepEqual(templateAssetRefs(html), ['img/a.png', 'img/b.svg'])
  assert.equal(inlineTemplateAssets('url(asset:img/a.png)', (ref) => `data:${ref}`), 'url(data:img/a.png)')
})

test('the frame document puts the CSP before anything of the skin', () => {
  const doc = frameDocument('<p>SKIN</p>')
  assert.match(FRAME_CSP, /default-src 'none'/)
  assert.doesNotMatch(FRAME_CSP, /script-src|http/)
  assert.ok(doc.indexOf('Content-Security-Policy') < doc.indexOf('<style>'))
  assert.ok(doc.indexOf(FRAME_CSP) < doc.indexOf('SKIN'))
})

test('skin schema tells an agent every binding and the card layout', () => {
  for (const key of [...TEMPLATE_BINDINGS.card, ...TEMPLATE_BINDINGS.scene]) assert.match(SKIN_GUIDE, new RegExp(`(^|[^a-z])${key}([^a-z]|$)`), key)
  for (const layout of SKIN_LAYOUTS) assert.ok(SKIN_GUIDE.includes(layout), layout)
})
