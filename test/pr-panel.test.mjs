import test from 'node:test'
import assert from 'node:assert/strict'
import { createGithubService, PR_PANEL_TTL_MS } from '../packages/core/src/github.ts'
import { canHavePr, fetchPrPanel, toPrPanel } from '../packages/core/src/pr-panel.ts'

const rawPr = (extra = {}) => ({
  number: 7,
  title: 'Add panel',
  url: 'https://github.com/acme/demo/pull/7',
  state: 'OPEN',
  isDraft: true,
  headRefName: 'vf-a',
  baseRefName: 'main',
  mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN',
  reviews: { nodes: [] },
  comments: { nodes: [] },
  reviewThreads: { nodes: [] },
  commits: { nodes: [] },
  ...extra,
})

const answer = (pr, viewer = 'me') =>
  JSON.stringify({ data: { viewer: { login: viewer }, repository: { pullRequests: { nodes: pr ? [pr] : [] } } } })

const task = (id, extra = {}) => ({ id, title: id, branch: `vf-${id}`, projectPath: '/p/demo', provisionedAt: 1, ...extra })
const authed = async () => ({ installed: true, authenticated: true, login: 'me' })

test('canHavePr: only started branch cards, or cards converted from a PR', () => {
  assert.equal(canHavePr(task('a')), true)
  assert.equal(canHavePr(task('a', { provisionedAt: undefined })), false)
  assert.equal(canHavePr(task('a', { role: 'master' })), false)
  assert.equal(canHavePr(task('a', { noBranch: true, branch: '' })), false)
  assert.equal(canHavePr(task('a', { inPlace: true })), false)
  const github = { kind: 'pr', repo: 'acme/demo', number: 3, url: 'https://github.com/acme/demo/pull/3' }
  assert.equal(canHavePr(task('a', { provisionedAt: undefined, github })), true)
})

test('toPrPanel sorts checks by outcome and maps both check kinds', () => {
  const contexts = [
    { __typename: 'CheckRun', name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'u1' },
    { __typename: 'CheckRun', name: 'e2e', status: 'IN_PROGRESS', conclusion: null, detailsUrl: 'u2' },
    { __typename: 'CheckRun', name: 'docs', status: 'COMPLETED', conclusion: 'SKIPPED', detailsUrl: 'u3' },
    { __typename: 'CheckRun', name: 'build', status: 'COMPLETED', conclusion: 'TIMED_OUT', detailsUrl: 'u4' },
    { __typename: 'StatusContext', context: 'ci/legacy', state: 'ERROR', targetUrl: 'u5' },
    { __typename: 'CheckRun', name: 'deploy', status: 'COMPLETED', conclusion: 'CANCELLED', detailsUrl: 'u6' },
  ]
  const panel = toPrPanel(rawPr({ commits: { nodes: [{ commit: { statusCheckRollup: { contexts: { nodes: contexts } } } }] } }), 'acme/demo', 'me')
  assert.deepEqual(
    panel.checks.map((c) => `${c.bucket}:${c.name}`),
    ['fail:build', 'fail:ci/legacy', 'pending:e2e', 'cancel:deploy', 'pass:lint', 'skip:docs']
  )
  assert.equal(panel.checks[1].url, 'u5')
  assert.equal(panel.state, 'draft')
})

test('toPrPanel merges the three comment kinds, newest first, without the viewer or empty COMMENTED reviews', () => {
  const panel = toPrPanel(
    rawPr({
      comments: { nodes: [
        { author: { login: 'amy' }, body: '\n  First line\nsecond', url: 'c1', createdAt: '2026-12-01T00:00:00Z' },
        { author: { login: 'me' }, body: 'mine', url: 'c2', createdAt: '2026-12-04T00:00:00Z' },
      ] },
      reviews: { nodes: [
        { author: { login: 'ben' }, state: 'APPROVED', body: '', url: 'r1', submittedAt: '2026-12-03T00:00:00Z' },
        { author: { login: 'ben' }, state: 'COMMENTED', body: '', url: 'r2', submittedAt: '2026-12-02T00:00:00Z' },
        { author: { login: 'ben' }, state: 'PENDING', body: 'draft', url: 'r3', submittedAt: null },
      ] },
      reviewThreads: { nodes: [{ comments: { nodes: [
        { author: { login: 'ben' }, body: 'nit', path: 'a.ts', url: 'i1', createdAt: '2026-12-02T00:00:00Z' },
      ] } }] },
    }),
    'acme/demo',
    'me'
  )
  assert.deepEqual(
    panel.comments.map((c) => [c.kind, c.url, c.summary]),
    [['review', 'r1', ''], ['inline', 'i1', 'nit'], ['conversation', 'c1', 'First line']]
  )
  assert.equal(panel.comments[0].reviewState, 'APPROVED')
  assert.equal(panel.comments[1].path, 'a.ts')
})

test('toPrPanel reads the merge state and the final states', () => {
  const merge = (extra) => toPrPanel(rawPr(extra), 'acme/demo', null).merge
  assert.equal(merge({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }), 'conflict')
  assert.equal(merge({ mergeStateStatus: 'BEHIND' }), 'behind')
  assert.equal(merge({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }), 'unknown')
  assert.equal(merge({}), 'ok')
  assert.equal(merge({ state: 'MERGED', mergeable: 'UNKNOWN' }), 'ok')
  assert.equal(toPrPanel(rawPr({ state: 'MERGED' }), 'acme/demo', null).state, 'merged')
  assert.equal(toPrPanel(rawPr({ state: 'CLOSED' }), 'acme/demo', null).state, 'closed')
  assert.equal(toPrPanel(rawPr({ isDraft: false }), 'acme/demo', null).state, 'open')
})

test('fetchPrPanel asks by branch or by number in one graphql call', async () => {
  const calls = []
  const run = async (args) => {
    calls.push(args)
    return args.some((a) => a.startsWith('number='))
      ? JSON.stringify({ data: { viewer: { login: 'me' }, repository: { pullRequest: rawPr() } } })
      : answer(null)
  }
  assert.equal(await fetchPrPanel(run, 'acme/demo', { branch: 'vf-a' }), null)
  assert.equal((await fetchPrPanel(run, 'acme/demo', { number: 7 })).number, 7)
  assert.deepEqual(calls[0].slice(0, 6), ['api', 'graphql', '-f', 'owner=acme', '-f', 'name=demo'])
  assert.ok(calls[0].includes('branch=vf-a'))
  assert.ok(calls[1].includes('number=7'))
})

test('prPanel: not applicable cards never reach gh; others are cached, forced, and shared while in flight', async () => {
  let clock = 1000
  const calls = []
  let release
  const run = async (args) => {
    calls.push(args)
    if (release) await new Promise((r) => { const prev = release; release = () => { prev(); r() } })
    return answer(rawPr())
  }
  const svc = createGithubService({ run, authStatus: authed, repoOf: async () => 'acme/demo', now: () => clock })

  assert.equal((await svc.prPanel(task('m', { role: 'master' }))).status, 'not-applicable')
  assert.equal((await svc.prPanel(task('n', { provisionedAt: undefined }))).status, 'not-applicable')
  assert.equal(calls.length, 0)

  const first = await svc.prPanel(task('a'))
  assert.equal(first.status, 'ok')
  assert.equal(first.pr.number, 7)
  await svc.prPanel(task('a'))
  assert.equal(calls.length, 1)

  clock += PR_PANEL_TTL_MS
  await svc.prPanel(task('a'))
  assert.equal(calls.length, 2)

  await svc.prPanel(task('a'), { force: true })
  assert.equal(calls.length, 3)

  release = () => {}
  const a = svc.prPanel(task('a'), { force: true })
  const b = svc.prPanel(task('a'), { force: true })
  assert.equal(a, b)
  const done = release
  release = null
  done()
  await a
  assert.equal(calls.length, 4)
})

test('prPanelFor: a source that is not a card reads its PR by number or branch and marks it ready', async () => {
  const calls = []
  const run = async (args) => {
    calls.push(args)
    if (args[0] === 'pr') return ''
    return args.some((a) => a.startsWith('number='))
      ? JSON.stringify({ data: { viewer: { login: 'me' }, repository: { pullRequest: rawPr() } } })
      : answer(rawPr())
  }
  const svc = createGithubService({ run, authStatus: authed, repoOf: async (p) => (p === '/proj' ? 'acme/demo' : null) })
  const byNumber = await svc.prPanelFor({ key: 'canvas:a', projectPath: '/proj', number: 7 })
  assert.equal(byNumber.status, 'ok')
  assert.ok(calls[0].includes('number=7'))
  const byBranch = await svc.prPanelFor({ key: 'canvas:b', projectPath: '/proj', branch: async () => 'vf-b' })
  assert.equal(byBranch.status, 'ok')
  assert.ok(calls[1].includes('branch=vf-b'))
  assert.equal((await svc.prPanelFor({ key: 'canvas:c', projectPath: '/proj', branch: async () => null })).status, 'not-applicable')
  assert.equal((await svc.prPanelFor({ key: 'canvas:d', projectPath: '/elsewhere', number: 7 })).status, 'not-applicable')

  await svc.markPrReadyFor({ key: 'canvas:a', projectPath: '/proj', number: 7 })
  assert.deepEqual(calls.at(-1), ['pr', 'ready', '7', '-R', 'acme/demo'])
  await assert.rejects(svc.markPrReadyFor({ key: 'canvas:d', projectPath: '/elsewhere', number: 7 }), /沒有可用的 PR/)
})

test('prPanel: a project whose remote was not found is looked up again, not cached as not-applicable', async () => {
  let clock = 1000
  const remotes = [null, 'acme/demo']
  let lookups = 0
  const svc = createGithubService({
    run: async () => answer(rawPr()),
    authStatus: authed,
    repoOf: async () => remotes[Math.min(lookups++, remotes.length - 1)],
    now: () => clock,
  })
  assert.equal((await svc.prPanel(task('a'))).status, 'not-applicable')
  clock += PR_PANEL_TTL_MS
  const again = await svc.prPanel(task('a'))
  assert.equal(again.status, 'ok')
  assert.equal(lookups, 2)

  clock += PR_PANEL_TTL_MS
  await svc.prPanel(task('a'))
  assert.equal(lookups, 2, 'a found repo stays cached')
})

test('prPanel: no PR, a repo off github.com, and a failing gh', async () => {
  const none = createGithubService({ run: async () => answer(null), authStatus: authed, repoOf: async () => 'acme/demo' })
  assert.equal((await none.prPanel(task('a'))).status, 'no-pr')

  const offGithub = createGithubService({ run: async () => answer(rawPr()), authStatus: authed, repoOf: async () => null })
  assert.equal((await offGithub.prPanel(task('a'))).status, 'not-applicable')

  const boom = async () => { throw Object.assign(new Error('x'), { stderr: 'API rate limit exceeded' }) }
  const failing = createGithubService({ run: boom, authStatus: authed, repoOf: async () => 'acme/demo' })
  const result = await failing.prPanel(task('a'))
  assert.equal(result.status, 'error')
  assert.equal(result.error, 'API rate limit exceeded')

  const signedOut = createGithubService({ run: boom, authStatus: async () => ({ installed: true, authenticated: false }), repoOf: async () => 'acme/demo' })
  assert.equal((await signedOut.prPanel(task('a'))).status, 'unauthenticated')
  const missing = createGithubService({ run: boom, authStatus: async () => ({ installed: false, authenticated: false }), repoOf: async () => 'acme/demo' })
  assert.equal((await missing.prPanel(task('a'))).status, 'gh-missing')
})

test('prPanel: asks by the branch the worktree has checked out, else the card branch', async () => {
  const calls = []
  const run = async (args) => {
    calls.push(args)
    return answer(rawPr())
  }
  const live = { a: 'fix/follow-up', b: null }
  const svc = createGithubService({
    run,
    authStatus: authed,
    repoOf: async () => 'acme/demo',
    branchOf: async (t) => {
      if (t.id === 'c') throw new Error('git failed')
      return live[t.id]
    },
  })
  await svc.prPanel(task('a'))
  await svc.prPanel(task('b'))
  await svc.prPanel(task('c'))
  assert.ok(calls[0].includes('branch=fix/follow-up'))
  assert.ok(calls[1].includes('branch=vf-b'))
  assert.ok(calls[2].includes('branch=vf-c'))
})

test('markPrReady runs gh pr ready on the card PR and drops the cached answer', async () => {
  const calls = []
  const run = async (args) => {
    calls.push(args)
    return args[0] === 'pr' ? '' : answer(rawPr())
  }
  const svc = createGithubService({ run, authStatus: authed, repoOf: async () => 'acme/demo' })
  await svc.markPrReady(task('a'))
  assert.deepEqual(calls[1], ['pr', 'ready', '7', '-R', 'acme/demo'])
  await svc.prPanel(task('a'))
  assert.equal(calls.length, 3)

  const none = createGithubService({ run: async () => answer(null), authStatus: authed, repoOf: async () => 'acme/demo' })
  await assert.rejects(none.markPrReady(task('a')))
})
