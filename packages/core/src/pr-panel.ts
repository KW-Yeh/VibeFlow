import type { GhRunner, GithubPrState } from './github'
import { isRepolessTask, type Task } from './store'

export type PrCheckBucket = 'fail' | 'pending' | 'cancel' | 'pass' | 'skip'

export interface PrCheck {
  name: string
  bucket: PrCheckBucket
  url: string
}

export type PrCommentKind = 'conversation' | 'review' | 'inline'

export interface PrComment {
  kind: PrCommentKind
  author: string
  url: string
  createdAt: string
  /** First non-empty line of the body; empty for a review that only carries a verdict. */
  summary: string
  /** APPROVED, CHANGES_REQUESTED, COMMENTED or DISMISSED, reviews only. */
  reviewState?: string
  /** File of an inline comment. */
  path?: string
}

export type PrMergeState = 'ok' | 'conflict' | 'behind' | 'unknown'

export interface PrPanel {
  repo: string
  number: number
  url: string
  title: string
  state: GithubPrState
  baseRefName: string
  headRefName: string
  merge: PrMergeState
  /** Sorted fail, pending, cancel, pass, skip, then by name. */
  checks: PrCheck[]
  /** Everyone's but the viewer's, newest first. */
  comments: PrComment[]
}

export type PrPanelResult =
  /** No PR for now: master, no branch, not started, or no github.com remote found (which may change). */
  | { status: 'not-applicable' }
  | { status: 'gh-missing' }
  | { status: 'unauthenticated' }
  | { status: 'no-pr'; fetchedAt: number }
  | { status: 'ok'; fetchedAt: number; pr: PrPanel }
  | { status: 'error'; fetchedAt: number; error: string }

/** Cards whose branch can carry a PR. */
export function canHavePr(task: Task): boolean {
  if (isRepolessTask(task) || task.noBranch || task.inPlace) return false
  if (task.github?.kind === 'pr') return true
  return Boolean(task.branch && task.provisionedAt)
}

const PR_FIELDS = `
  number title url state isDraft headRefName baseRefName mergeable mergeStateStatus
  reviews(last:50){nodes{author{login} state body url createdAt submittedAt}}
  comments(last:100){nodes{author{login} body url createdAt}}
  reviewThreads(last:100){nodes{comments(last:50){nodes{author{login} body path url createdAt}}}}
  commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){nodes{
    __typename
    ... on CheckRun{name status conclusion detailsUrl}
    ... on StatusContext{context state targetUrl}
  }}}}}}`

const BY_NUMBER_QUERY = `query($owner:String!,$name:String!,$number:Int!){
  viewer{login}
  repository(owner:$owner,name:$name){ pullRequest(number:$number){${PR_FIELDS}} }
}`

const BY_BRANCH_QUERY = `query($owner:String!,$name:String!,$branch:String!){
  viewer{login}
  repository(owner:$owner,name:$name){
    pullRequests(headRefName:$branch,first:1,orderBy:{field:CREATED_AT,direction:DESC}){nodes{${PR_FIELDS}}}
  }
}`

export type PrTarget = { number: number } | { branch: string }

type Raw = Record<string, unknown>

const obj = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {})

const nodes = (conn: unknown): Raw[] => {
  const list = obj(conn).nodes
  return Array.isArray(list) ? list.map(obj) : []
}

/** One `gh api graphql` call: the viewer and the PR by number, or the newest PR whose head is the branch. */
export async function fetchPrPanel(run: GhRunner, repo: string, target: PrTarget): Promise<PrPanel | null> {
  const [owner, name] = repo.split('/')
  const args = ['api', 'graphql', '-f', `owner=${owner}`, '-f', `name=${name}`]
  if ('number' in target) args.push('-F', `number=${target.number}`, '-f', `query=${BY_NUMBER_QUERY}`)
  else args.push('-f', `branch=${target.branch}`, '-f', `query=${BY_BRANCH_QUERY}`)
  const data = obj(obj(JSON.parse((await run(args)) || '{}')).data)
  const repository = obj(data.repository)
  const raw = 'number' in target ? repository.pullRequest : nodes(repository.pullRequests)[0]
  if (!raw || typeof raw !== 'object') return null
  const login = obj(data.viewer).login
  return toPrPanel(raw as Raw, repo, typeof login === 'string' ? login : null)
}

export async function markPrReady(run: GhRunner, repo: string, number: number): Promise<void> {
  await run(['pr', 'ready', String(number), '-R', repo])
}

const BUCKET_ORDER: PrCheckBucket[] = ['fail', 'pending', 'cancel', 'pass', 'skip']

function checkRunBucket(status: unknown, conclusion: unknown): PrCheckBucket {
  if (status !== 'COMPLETED') return 'pending'
  switch (conclusion) {
    case 'SUCCESS':
      return 'pass'
    case 'CANCELLED':
      return 'cancel'
    case 'NEUTRAL':
    case 'SKIPPED':
    case 'STALE':
      return 'skip'
    default:
      return 'fail'
  }
}

function statusBucket(state: unknown): PrCheckBucket {
  if (state === 'SUCCESS') return 'pass'
  if (state === 'PENDING' || state === 'EXPECTED') return 'pending'
  return 'fail'
}

function prState(raw: Raw): GithubPrState {
  if (raw.state === 'MERGED') return 'merged'
  if (raw.state === 'CLOSED') return 'closed'
  return raw.isDraft ? 'draft' : 'open'
}

function mergeState(raw: Raw): PrMergeState {
  if (raw.state !== 'OPEN') return 'ok'
  if (raw.mergeable === 'CONFLICTING') return 'conflict'
  if (raw.mergeStateStatus === 'BEHIND') return 'behind'
  if (raw.mergeable === 'UNKNOWN') return 'unknown'
  return 'ok'
}

function firstLine(body: unknown): string {
  const line = String(body ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? ''
  return line.length > 200 ? `${line.slice(0, 199)}…` : line
}

export function toPrPanel(raw: Raw, repo: string, viewer: string | null): PrPanel {
  const commit = obj(nodes(raw.commits)[0]?.commit)
  const checks: PrCheck[] = nodes(obj(commit.statusCheckRollup).contexts).map((c) =>
    c.__typename === 'StatusContext'
      ? { name: String(c.context ?? ''), bucket: statusBucket(c.state), url: String(c.targetUrl ?? '') }
      : { name: String(c.name ?? ''), bucket: checkRunBucket(c.status, c.conclusion), url: String(c.detailsUrl ?? '') }
  )
  checks.sort(
    (a, b) => BUCKET_ORDER.indexOf(a.bucket) - BUCKET_ORDER.indexOf(b.bucket) || a.name.localeCompare(b.name)
  )

  const author = (c: Raw): string => {
    const login = obj(c.author).login
    return typeof login === 'string' ? login : 'ghost'
  }
  const comments: PrComment[] = []
  for (const c of nodes(raw.comments)) {
    comments.push({ kind: 'conversation', author: author(c), url: String(c.url ?? ''), createdAt: String(c.createdAt ?? ''), summary: firstLine(c.body) })
  }
  for (const r of nodes(raw.reviews)) {
    if (r.state === 'PENDING') continue
    const summary = firstLine(r.body)
    // A COMMENTED review with no body only wraps its inline comments, which are listed on their own.
    if (!summary && r.state === 'COMMENTED') continue
    comments.push({
      kind: 'review',
      author: author(r),
      url: String(r.url ?? ''),
      createdAt: String(r.submittedAt ?? r.createdAt ?? ''),
      summary,
      reviewState: String(r.state ?? ''),
    })
  }
  for (const thread of nodes(raw.reviewThreads)) {
    for (const c of nodes(thread.comments)) {
      comments.push({
        kind: 'inline',
        author: author(c),
        url: String(c.url ?? ''),
        createdAt: String(c.createdAt ?? ''),
        summary: firstLine(c.body),
        ...(c.path ? { path: String(c.path) } : {}),
      })
    }
  }

  return {
    repo,
    number: Number(raw.number),
    url: String(raw.url ?? ''),
    title: String(raw.title ?? ''),
    state: prState(raw),
    baseRefName: String(raw.baseRefName ?? ''),
    headRefName: String(raw.headRefName ?? ''),
    merge: mergeState(raw),
    checks,
    comments: comments
      .filter((c) => !viewer || c.author !== viewer)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
  }
}
