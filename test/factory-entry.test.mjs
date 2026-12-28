import test from 'node:test'
import assert from 'node:assert/strict'
import { factorySent, handToFactory, setFactoryDraft, unshelve } from '../renderer/lib/factory-draft.ts'
import { factoryLinks } from '../renderer/lib/factory-links.ts'
import { factoryTextFromItem } from '../renderer/lib/github-display.ts'
import { factoryTextFromTicket } from '../renderer/lib/jira-display.ts'
import { readViewUrl, writeViewUrl } from '../renderer/lib/view-persistence.ts'

const ORIGIN = 'http://127.0.0.1:4000/home/'

/** The two parts of `window` the address helpers touch. */
function at(t, search) {
  const window = {
    location: new URL(ORIGIN + search),
    history: { state: null, replaceState: (_state, _title, url) => { window.location = new URL(url) } },
  }
  globalThis.window = window
  t.after(() => { delete globalThis.window })
  return window
}

test('the factory is what an address without a view opens', (t) => {
  const cases = [
    ['', { view: 'canvas', taskId: null }],
    ['?view=board', { view: 'board', taskId: null }],
    ['?view=queue&item=stuck:a', { view: 'canvas', taskId: null }],
    ['?view=agents&task=a', { view: 'canvas', taskId: null }],
    ['?task=a', { view: 'workspace', taskId: 'a' }],
    ['?view=canvas&task=a', { view: 'canvas', taskId: 'a' }],
    ['?view=nonsense', { view: 'canvas', taskId: null }],
  ]
  for (const [search, expected] of cases) {
    at(t, search)
    assert.deepEqual(readViewUrl(), expected, search || '(bare)')
  }
})

test('only the factory with no drawer keeps a bare address', (t) => {
  const window = at(t, '?view=board')
  const written = (view, taskId) => {
    writeViewUrl(view, taskId)
    return window.location.search
  }
  assert.equal(written('canvas', null), '')
  assert.equal(written('board', null), '?view=board')
  assert.equal(written('canvas', 'a'), '?view=canvas&task=a')
  assert.equal(written('workspace', 'a'), '?view=workspace&task=a')
  assert.equal(written('canvas', null), '')
})

test('an Issue reaches the factory with its title and link, a PR only as the link of one’s own', () => {
  const url = 'https://github.com/o/r/pull/7'
  const issue = { kind: 'issue', repo: 'o/r', number: 3, title: '修好登入', url: 'https://github.com/o/r/issues/3', author: { login: 'someone' } }
  const pr = { kind: 'pr', repo: 'o/r', number: 7, title: 'Fix', url, headRefName: 'f', baseRefName: 'main', author: { login: 'me' } }
  assert.equal(factoryTextFromItem(issue, 'me'), '修好登入\n\n參考 GitHub Issue o/r#3：https://github.com/o/r/issues/3')
  assert.equal(factoryTextFromItem(pr, 'me'), url)
  assert.equal(factoryTextFromItem(pr, 'other'), null)
  assert.equal(factoryTextFromItem({ ...pr, author: null }, undefined), null)
})

test('a Jira ticket reaches the factory with its title and reference', () => {
  const ticket = { key: 'AB-1', summary: '匯出失敗', url: 'https://x.atlassian.net/browse/AB-1' }
  assert.equal(factoryTextFromTicket(ticket), 'AB-1 匯出失敗\n\n參考 Jira AB-1：https://x.atlassian.net/browse/AB-1')
})

test('what is handed over never mixes with an unsent draft, which comes back once it is sent (factory-first AC-29)', (t) => {
  const stored = new Map()
  globalThis.window = { localStorage: { getItem: (k) => stored.get(k) ?? null, setItem: (k, v) => stored.set(k, v) } }
  t.after(() => { delete globalThis.window })
  const box = () => JSON.parse(stored.get('vibeflow:factory-draft'))
  const file = (name) => ({ name, mime: 'image/png', dataBase64: '' })

  setFactoryDraft({ text: '匯出月報', projectPath: '/a', kind: 'feature', files: [file('mine.png')] })
  handToFactory({ text: 'https://github.com/o/r/pull/7', projectPath: '' })
  assert.deepEqual([box().text, box().projectPath, box().kind], ['https://github.com/o/r/pull/7', '', ''], 'the link opens the text; the project is asked for')
  assert.deepEqual(box().shelved, [{ text: '匯出月報', projectPath: '/a', kind: 'feature', route: '' }])

  // Handed over twice is still one shelf; typed meanwhile is not what was sent.
  handToFactory({ text: 'https://github.com/o/r/pull/7', projectPath: '' })
  assert.equal(box().shelved.length, 1)
  setFactoryDraft({ text: 'https://github.com/o/r/pull/7 先看 CI' })
  factorySent({ text: 'https://github.com/o/r/pull/7', projectPath: '/b', kind: '', files: [] }, '/b')
  assert.equal(box().text, 'https://github.com/o/r/pull/7 先看 CI')
  factorySent({ text: 'https://github.com/o/r/pull/7 先看 CI', projectPath: '/b', kind: '', files: [] }, '/b')
  assert.deepEqual([box().text, box().projectPath, box().shelved], ['匯出月報', '/a', []])
  factorySent({ text: '匯出月報', projectPath: '/a', kind: 'feature', files: [] }, '/a')
  assert.deepEqual([box().text, box().projectPath], ['匯出月報', '/a'], 'its attachment was not part of what was sent, so it is still a draft')

  setFactoryDraft({ files: [] })
  factorySent({ text: '匯出月報', projectPath: '/a', kind: 'feature', files: [] }, '/a')
  assert.deepEqual([box().text, box().projectPath, box().kind], ['', '/a', ''])
  unshelve()
  assert.equal(box().text, '')
})

test('the factory has an item when it was given it, not when a text mentions it (factory-first AC-29)', () => {
  const plan = (id, background, extra = {}) => ({ id, title: background.split('\n')[0], background, ...extra })
  const issue = (n) => `https://github.com/o/r/issues/${n}`
  const links = factoryLinks({
    researches: [
      plan('a', `修好登入\n\n參考 GitHub Issue o/r#1：${issue(1)}\n\n和 ${issue(2)} 有關`),
      plan('b', `照 ${issue(3)}#issuecomment-9 處理。`, { taskIds: ['gone', 't'] }),
      plan('c', `比較 ${issue(4)} 和 ${issue(5)}`),
      plan('d', 'AB-1 匯出\n\n參考 Jira AB-1：https://x.atlassian.net/browse/AB-1'),
    ],
    tasks: [{ id: 't' }, { id: 'pr', pr: { url: 'https://github.com/o/r/pull/9' } }],
  })
  assert.deepEqual([1, 2, 3, 4, 5].map((n) => links.get(issue(n))), ['a', undefined, 't', undefined, undefined])
  assert.equal(links.get('https://x.atlassian.net/browse/ab-1'), 'd')
  assert.equal(links.get('https://github.com/o/r/pull/9'), 'pr')
})
