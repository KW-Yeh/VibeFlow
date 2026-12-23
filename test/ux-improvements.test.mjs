import test from 'node:test'
import assert from 'node:assert/strict'
import { shortcutFor } from '../renderer/lib/shortcuts.ts'
import { canLoseWork, describeUnsavedWork } from '../renderer/lib/unsaved-work.ts'

const body = { closest: () => null }
const press = (key, extra = {}) => ({
  key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
  isComposing: false, keyCode: 0, repeat: false, defaultPrevented: false, target: body, ...extra,
})

test('/ searches and n opens a new task', () => {
  assert.equal(shortcutFor(press('/'), false), 'search')
  assert.equal(shortcutFor(press('n'), false), 'newTask')
  assert.equal(shortcutFor(press('N'), false), 'newTask', 'Caps Lock')
  assert.equal(shortcutFor(press('x'), false), null)
})

test('a shortcut stays out of typing, IME composition, modifiers, repeats and open layers', () => {
  const inside = (match) => ({ closest: (selector) => (selector.includes(match) ? {} : null) })
  const blocked = [
    { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true },
    { isComposing: true }, { keyCode: 229 }, { repeat: true }, { defaultPrevented: true },
    { target: inside('input') }, { target: inside('textarea') }, { target: inside('.xterm') },
    { target: { ...body, isContentEditable: true } },
  ]
  for (const extra of blocked) {
    for (const key of ['/', 'n']) assert.equal(shortcutFor(press(key, extra), false), null, JSON.stringify(extra))
  }
  assert.equal(shortcutFor(press('n'), true), null)
})

test('unsaved work that cannot be read is said, never shown as none', () => {
  assert.deepEqual(describeUnsavedWork({ uncommitted: 0, unpushed: 0 }), { tone: 'clear', text: '沒有未 commit 的檔案，沒有未推送的 commit' })
  assert.deepEqual(describeUnsavedWork({ uncommitted: 3, unpushed: 2 }), { tone: 'lost', text: '3 個檔案還沒 commit，2 個 commit 還沒推送' })
  assert.equal(describeUnsavedWork(null).tone, 'unknown')
  const partial = describeUnsavedWork({ uncommitted: 3, unpushed: null })
  assert.equal(partial.tone, 'unknown')
  assert.match(partial.text, /3 個檔案還沒 commit，讀不到/)
})

test('a master and an in-place card have no worktree to lose', () => {
  assert.equal(canLoseWork({}), true)
  assert.equal(canLoseWork({ role: 'master' }), false)
  assert.equal(canLoseWork({ inPlace: true }), false)
})
