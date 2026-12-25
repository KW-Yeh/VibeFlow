/*
 * What a node must satisfy before the hand-off: its completion checks, its
 * write access and the locks of earlier nodes (AC-8, AC-16). A change counts
 * against a node only when it is the node's own, which is told by what each
 * file holds and not by its name: see `theirs` and `left` on the placement.
 */
import { FILES_KEPT, writeViolations, type CanvasPlacement, type LoopNode, type WorktreeMark } from './canvas'
import { collectWorkingEntries, contentIds, runGit, type PrStatus } from './git'
import { lockedDrift, stageGitFacts, type StageGitFacts } from './pipeline-checks'

/** Among `theirs`: more was uncommitted than can be named, so nothing uncommitted is held against anybody. */
const THE_REST = '*'

/** Where a task stands with the files of its worktree. */
export type Grounds = Pick<CanvasPlacement, 'locks' | 'handoffSha' | 'theirs'>

export interface NodeCheckInput {
  worktree: string
  node: LoopNode
  startSha?: string
  grounds: Grounds
  hasReport: boolean
  pr: () => Promise<PrStatus | null>
}

export interface NodeCheckResult {
  /** Each check that failed, in words. */
  problems: string[]
  files: string[]
  /** Locked files this node changed: a failure that may send the node back to itself. */
  lockedChanged: string[]
  /** Everything missing is something the agent can still do: it only left its own work unfinished. */
  unfinished: boolean
  /** What the node may write and somebody did write while it was at work, the person included: a lock covers these. */
  written: string[]
  facts: StageGitFacts
  pr: PrStatus | null
}

/** Files whose change belongs to a node: not left by the person or an earlier step, or changed again since. */
async function ownChanges(worktree: string, files: readonly string[], uncommitted: readonly string[], theirs: Record<string, string> = {}): Promise<string[]> {
  const dirty = new Set(uncommitted)
  const now = await contentIds(worktree, files.filter((f) => f in theirs))
  return files.filter((f) => (f in theirs ? now[f] !== theirs[f] : !(THE_REST in theirs && dirty.has(f))))
}

/** Locked files that hold something else than what an agent was given to work on. */
export async function brokenLocks(worktree: string, node: Pick<LoopNode, 'id'>, { locks, handoffSha, theirs = {} }: Grounds): Promise<string[]> {
  const out = new Set<string>()
  for (const lock of locks) {
    if (lock.nodeId === node.id) continue
    const drift = await lockedDrift(worktree, handoffSha ?? lock.sha, lock.files)
    const now = await contentIds(worktree, lock.files.filter((f) => f in theirs))
    for (const f of lock.files) if (f in theirs ? now[f] !== theirs[f] : drift.includes(f)) out.add(f)
  }
  return [...out].sort()
}

export async function checkNode(input: NodeCheckInput): Promise<NodeCheckResult> {
  const { node, worktree, grounds } = input
  const facts = await stageGitFacts(worktree, input.startSha)
  const problems: string[] = []
  const files = new Set<string>()
  const own = await ownChanges(worktree, [...new Set([...facts.changed, ...facts.dirty])].sort(), facts.dirty, grounds.theirs)
  const violations = writeViolations(node, own)
  if (violations.length) {
    problems.push(node.write === 'none' ? '唯讀步驟改了檔案' : '只改測試的步驟改了測試以外的檔案')
    violations.forEach((f) => files.add(f))
  }
  const lockedChanged = await brokenLocks(worktree, node, grounds)
  if (lockedChanged.length) {
    problems.push('改到了鎖定的檔案')
    lockedChanged.forEach((f) => files.add(f))
  }
  if (node.checks.includes('commit') && facts.commits === 0) problems.push('這個步驟沒有 commit')
  const loose = facts.dirty.filter((f) => own.includes(f))
  if (node.checks.includes('clean') && loose.length) {
    problems.push('worktree 還有沒 commit 的變更')
    loose.forEach((f) => files.add(f))
  }
  if (node.checks.includes('report') && !input.hasReport) problems.push('沒有交報告（--report）')
  if (node.checks.includes('pushed') && facts.unpushed !== 0) {
    problems.push(facts.unpushed === null ? 'branch 還沒 push' : `還有 ${facts.unpushed} 個 commit 沒 push`)
  }
  let pr: PrStatus | null = null
  if (node.checks.includes('pr_open')) {
    pr = await input.pr().catch(() => null)
    if (!pr || pr.state !== 'OPEN') problems.push('這個 branch 沒有開著的 PR')
  }
  const unfinished = problems.length > 0 && !violations.length && !lockedChanged.length
  const refused = new Set(writeViolations(node, facts.changed))
  return { problems, files: [...files].sort(), lockedChanged, unfinished, written: facts.changed.filter((f) => !refused.has(f)), facts, pr }
}

/** The worktree as it is now; null when git cannot say. */
export async function worktreeMark(worktree: string): Promise<WorktreeMark | null> {
  try {
    const sha = (await runGit(worktree, ['rev-parse', 'HEAD'])).trim()
    const dirty = (await collectWorkingEntries(worktree)).map((e) => e.path).sort()
    const files = await contentIds(worktree, dirty.slice(0, FILES_KEPT))
    return sha ? { sha, files: dirty.length > FILES_KEPT ? { ...files, [THE_REST]: '' } : files } : null
  } catch {
    return null
  }
}

/**
 * What differs from an earlier look at the worktree, with what it holds now.
 * Files committed in between count when they are locked, and the others only
 * with `committed`: a run that starts after them is not judged on them anyway.
 */
export async function changesSince(worktree: string, then: WorktreeMark, now: WorktreeMark, locked: ReadonlySet<string>, committed: boolean): Promise<Record<string, string>> {
  const names = !then.sha || then.sha === now.sha ? [] : (await runGit(worktree, ['diff', '--name-only', '--no-renames', '-z', then.sha, now.sha!])).split('\0').filter(Boolean)
  const settled = names.filter((f) => !(f in now.files))
  // Uncommitted then and not any more: committed, or put back as it was.
  const cleaned = Object.keys(then.files).filter((f) => f !== THE_REST && !(f in now.files))
  const kept = [...new Set([...settled.filter((f) => locked.has(f)), ...cleaned, ...(committed ? settled : [])])].slice(0, FILES_KEPT)
  const dirty = Object.entries(now.files).filter(([f, holds]) => then.files[f] !== holds)
  return { ...(await contentIds(worktree, kept)), ...Object.fromEntries(dirty) }
}

/** What a session that starts now finds uncommitted: the files to keep its hands off, and what an earlier session of the task did not finish. */
export async function foundFiles(worktree: string, theirs: Record<string, string> | undefined): Promise<{ others: string[]; unfinished: string[] }> {
  const dirty = await workingFiles(worktree)
  const own = new Set(await ownChanges(worktree, dirty, dirty, theirs))
  return { others: dirty.filter((f) => !own.has(f)), unfinished: dirty.filter((f) => own.has(f)) }
}

/** Project files changed since the research began, leaving out those already dirty then. */
export async function researchChanges(projectPath: string, baseline: readonly string[]): Promise<string[]> {
  const now = await collectWorkingEntries(projectPath).catch(() => [])
  const before = new Set(baseline)
  return now.map((e) => e.path).filter((p) => !before.has(p)).sort()
}

export async function workingFiles(projectPath: string): Promise<string[]> {
  return (await collectWorkingEntries(projectPath).catch(() => [])).map((e) => e.path).sort()
}
