import test from 'node:test'
import assert from 'node:assert/strict'

import {
  applyDeferred,
  collectAttention,
  itemsFor,
  pinWaiting,
  prPollTargets,
  registerAttentionSource,
  waitingTaskIds,
} from '../renderer/lib/attention.ts'

const NOW = 10_000_000

const card = (id, extra = {}) => ({ id, title: `Card ${id}`, projectName: 'app', worktreePath: `/wt/${id}`, ...extra })
const stopped = (at) => ({ activity: { state: 'waiting', at }, lastReply: 'All done\nsecond line' })
const working = { activity: { state: 'working', at: NOW } }
const permission = { activity: { state: 'waiting', waitingFor: 'permission', at: NOW - 1000 } }
const comment = (author, createdAt, summary = 'please rename') => ({ kind: 'conversation', author, url: '', createdAt, summary })
const pr = (number, comments, state = 'open') => ({ repo: 'me/app', number, url: '', title: 't', state, baseRefName: 'main', headRefName: 'b', merge: 'clean', checks: [], comments })

function snap(over = {}) {
  return {
    board: { backlog: [], in_progress: [], done: [] },
    progress: {},
    seenStops: {},
    seenPrs: {},
    prs: {},
    viewingTaskId: null,
    now: NOW,
    ...over,
  }
}

test('stuck, then stopped-unread, then PR comments; the number is the item count', () => {
  const items = collectAttention(
    snap({
      board: { backlog: [], in_progress: [card('a'), card('b'), card('c')], done: [] },
      progress: { a: stopped(NOW - 5000), b: permission, c: working },
      prs: { c: pr(7, [comment('sam', '2026-12-16T01:00:00Z')]) },
    })
  )
  assert.deepEqual(items.map((i) => i.key), ['stuck:b', 'stopped:a', 'pr_comments:c'])
})

test('older waits come first within a kind', () => {
  const items = collectAttention(
    snap({
      board: { backlog: [], in_progress: [card('a'), card('b')], done: [] },
      progress: { a: stopped(NOW - 1000), b: stopped(NOW - 9000) },
    })
  )
  assert.deepEqual(items.map((i) => i.taskId), ['b', 'a'])
})

test('stuck gives its reason for a launch error, a permission wait and a stuck status', () => {
  const items = collectAttention(
    snap({
      board: {
        backlog: [],
        in_progress: [card('a', { launchError: 'no worktree' }), card('b'), card('c', { tags: ['status:stuck'], statusNote: { reason: 'blocked on CI' } })],
        done: [],
      },
      progress: { b: permission },
    })
  )
  const byId = Object.fromEntries(items.map((i) => [i.taskId, i.evidence[0]]))
  assert.match(byId.a, /no worktree/)
  assert.match(byId.b, /權限/)
  assert.match(byId.c, /blocked on CI/)
})

test('a stop counts only while unread and when the card is not on screen', () => {
  const board = { backlog: [], in_progress: [card('a')], done: [] }
  const progress = { a: stopped(NOW - 1000) }
  assert.equal(collectAttention(snap({ board, progress })).length, 1)
  assert.equal(collectAttention(snap({ board, progress, seenStops: { a: NOW - 1000 } })).length, 0)
  assert.equal(collectAttention(snap({ board, progress, viewingTaskId: 'a' })).length, 0)
})

test('working, background, quota and Backlog or Done cards never wait as stops', () => {
  const items = collectAttention(
    snap({
      board: { backlog: [card('x')], in_progress: [card('a'), card('b')], done: [card('d')] },
      progress: {
        a: working,
        b: { activity: { state: 'waiting', background: 2, at: NOW } },
        x: stopped(NOW),
        d: stopped(NOW),
      },
    })
  )
  assert.equal(items.length, 0)
})

test('master cards wait as stopped like any other card', () => {
  const items = collectAttention(
    snap({ board: { backlog: [], in_progress: [card('m', { role: 'master' })], done: [] }, progress: { m: stopped(NOW - 1000) } })
  )
  assert.deepEqual(items.map((i) => i.key), ['stopped:m'])
})

test('stopped evidence is the last reply line, the age and the project, at most three', () => {
  const [item] = collectAttention(snap({ board: { backlog: [], in_progress: [card('a')], done: [] }, progress: { a: stopped(NOW - 3 * 60_000) } }))
  assert.deepEqual(item.evidence, ['All done', '3 分鐘前', 'app'])
  assert.deepEqual(item.actions.map((a) => a.id), ['open-terminal', 'mark-read'])
})

test('PR comments: unread count, newest author and line, gone once read, done cards with an open PR count', () => {
  const comments = [comment('sam', '2026-12-16T02:00:00Z', 'newer'), comment('lee', '2026-12-16T01:00:00Z')]
  const board = { backlog: [], in_progress: [], done: [card('d')] }
  const [item] = collectAttention(snap({ board, prs: { d: pr(9, comments) } }))
  assert.deepEqual(item.evidence, ['sam：newer', '2 則未讀', 'PR #9'])
  assert.equal(item.since, Date.parse('2026-12-16T01:00:00Z'))
  assert.equal(collectAttention(snap({ board, prs: { d: pr(9, comments) }, seenPrs: { d: { pr: 9, at: '2026-12-16T02:00:00Z' } } })).length, 0)
  assert.equal(collectAttention(snap({ board, prs: { d: pr(9, comments, 'merged') } })).length, 0)
  assert.equal(collectAttention(snap({ board, prs: { d: pr(10, comments) }, seenPrs: { d: { pr: 9, at: '2026-12-16T02:00:00Z' } } })).length, 1)
})

test('one card with several waits gives one item each; itemsFor returns the first and the count of the rest', () => {
  const items = collectAttention(
    snap({
      board: { backlog: [], in_progress: [card('a')], done: [] },
      progress: { a: permission },
      prs: { a: pr(3, [comment('sam', '2026-12-16T01:00:00Z')]) },
    })
  )
  assert.equal(items.length, 2)
  const mine = itemsFor(items, 'a')
  assert.equal(mine.first.kind, 'stuck')
  assert.equal(mine.rest, 1)
  assert.equal(itemsFor(items, 'zzz'), null)
})

test('actions run against the page: open the terminal, mark a stop read', () => {
  const calls = []
  const actions = {
    openTerminal: (id) => calls.push(['terminal', id]),
    openComments: (id) => calls.push(['comments', id]),
    markStopSeen: (id, at) => calls.push(['stop', id, at]),
    markPrSeen: (id, p) => calls.push(['pr', id, p.number]),
  }
  const [item] = collectAttention(snap({ board: { backlog: [], in_progress: [card('a')], done: [] }, progress: { a: stopped(NOW - 1000) } }))
  item.actions[0].run(actions)
  item.actions[1].run(actions)
  assert.deepEqual(calls, [['terminal', 'a'], ['stop', 'a', NOW - 1000]])
})

test('applyDeferred moves pushed-back items last without reordering the others', () => {
  const mk = (key) => ({ key, kind: 'x', taskId: key, title: key, evidence: [], since: 0, actions: [] })
  const items = ['a', 'b', 'c', 'd'].map(mk)
  assert.deepEqual(applyDeferred(items, ['b', 'a']).map((i) => i.key), ['c', 'd', 'b', 'a'])
  assert.deepEqual(applyDeferred(items, ['gone']).map((i) => i.key), ['a', 'b', 'c', 'd'])
})

test('a registered source joins in kind order and a throwing source is skipped', (t) => {
  const taste = {
    kind: 'taste_proposal',
    order: 5,
    collect: () => [{ key: 'taste_proposal:e1', kind: 'taste_proposal', taskId: null, title: 'rule', evidence: [], since: 1, actions: [] }],
  }
  const verify = {
    kind: 'verify',
    order: 2,
    collect: () => [{ key: 'verify:a', kind: 'verify', taskId: 'a', title: 'a', evidence: [], since: 1, actions: [] }],
  }
  const broken = { kind: 'broken', order: 1, collect: () => { throw new Error('boom') } }
  t.after(registerAttentionSource(taste))
  t.after(registerAttentionSource(verify))
  t.after(registerAttentionSource(broken))
  const items = collectAttention(
    snap({
      board: { backlog: [], in_progress: [card('s')], done: [] },
      progress: { s: permission },
      prs: { s: pr(2, [comment('sam', '2026-12-16T01:00:00Z')]) },
    })
  )
  assert.deepEqual(items.map((i) => i.kind), ['stuck', 'verify', 'pr_comments', 'taste_proposal'])
})

test('pinWaiting shows waiting cards first in queue order and leaves the rest as they were', () => {
  const tasks = ['a', 'b', 'c', 'd'].map((id) => ({ id }))
  assert.deepEqual(pinWaiting(tasks, ['c', 'a']).map((t) => t.id), ['c', 'a', 'b', 'd'])
  assert.deepEqual(tasks.map((t) => t.id), ['a', 'b', 'c', 'd'])
  assert.deepEqual(pinWaiting(tasks, ['zzz']).map((t) => t.id), ['a', 'b', 'c', 'd'])
})

test('waitingTaskIds lists each card once in queue order and skips items without a card', () => {
  const mk = (key, taskId) => ({ key, kind: 'x', taskId, title: key, evidence: [], since: 0, actions: [] })
  assert.deepEqual(waitingTaskIds([mk('1', 'b'), mk('2', null), mk('3', 'b'), mk('4', 'a')]), ['b', 'a'])
})

test('prPollTargets: running cards with a branch, Done cards with an open PR; no-pr waits five minutes', () => {
  const board = {
    in_progress: [card('a'), card('b'), card('m', { role: 'master' }), card('n', { noBranch: true }), card('u', { worktreePath: undefined })],
    done: [card('d1', { outcome: { pr: { state: 'OPEN' } } }), card('d2', { outcome: { pr: { state: 'MERGED' } } }), card('d3')],
  }
  assert.deepEqual(prPollTargets(board, {}, NOW), ['a', 'b', 'd1'])
  const seen = {
    a: { at: NOW - 30_000, result: 'pr' },
    b: { at: NOW - 61_000, result: 'pr' },
    d1: { at: NOW - 4 * 60_000, result: 'no-pr' },
  }
  assert.deepEqual(prPollTargets(board, seen, NOW), ['b'])
  assert.deepEqual(prPollTargets(board, { ...seen, d1: { at: NOW - 6 * 60_000, result: 'no-pr' } }, NOW), ['b', 'd1'])
  assert.deepEqual(prPollTargets(board, { a: { at: 1, result: 'closed' } }, NOW), ['b', 'd1'])
})
