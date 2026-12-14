import fs from 'node:fs'
import path from 'node:path'
import { collectWorkingEntries, runGit } from './git'
import { PIPELINE_FILES } from './pipeline'

export async function headSha(worktree: string): Promise<string | undefined> {
  try {
    return (await runGit(worktree, ['rev-parse', 'HEAD'])).trim() || undefined
  } catch {
    return undefined
  }
}

export interface StageGitFacts {
  /** Commits made since the stage began. */
  commits: number
  /** Files the stage changed: its commits plus tracked edits not committed yet. */
  changed: string[]
  /** Uncommitted changes, untracked files included. */
  dirty: string[]
  /** Commits not on the upstream yet; null = no upstream. */
  unpushed: number | null
}

function lines(text: string): string[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean)
}

export async function stageGitFacts(worktree: string, since: string | undefined): Promise<StageGitFacts> {
  const base = since ?? 'HEAD'
  const [count, committed, tracked, working, unpushed] = await Promise.all([
    runGit(worktree, ['rev-list', '--count', `${base}..HEAD`]).then((n) => Number.parseInt(n, 10) || 0, () => 0),
    runGit(worktree, ['diff', '--name-only', `${base}..HEAD`]).then(lines, () => [] as string[]),
    runGit(worktree, ['diff', '--name-only', 'HEAD']).then(lines, () => [] as string[]),
    collectWorkingEntries(worktree).catch(() => []),
    runGit(worktree, ['rev-list', '--count', '@{u}..HEAD']).then((n) => Number.parseInt(n, 10) || 0, () => null),
  ])
  return {
    commits: count,
    changed: [...new Set([...committed, ...tracked])].sort(),
    dirty: working.map((e) => e.path).sort(),
    unpushed,
  }
}

/** Locked files that differ from the lock now: committed or not, a restore counts as untouched. */
export async function lockedDrift(worktree: string, lockedSha: string | undefined, locked: readonly string[] | undefined): Promise<string[]> {
  if (!lockedSha || !locked?.length) return []
  const tracked = await runGit(worktree, ['diff', '--name-only', lockedSha, '--', ...locked]).then(lines, () => [] as string[])
  return [...new Set(tracked)].sort()
}

/** A spec counts as having acceptance criteria when it names one (`AC-1`) or lists items under 驗收條件. */
export function specHasCriteria(text: string): boolean {
  if (/\bAC-\d+/.test(text)) return true
  const at = text.search(/^#{1,6}\s*驗收條件/m)
  if (at === -1) return false
  const section = text.slice(at).split('\n').slice(1)
  for (const line of section) {
    if (/^#{1,6}\s/.test(line)) break
    if (/^\s*([-*]|\d+\.)\s+\S/.test(line)) return true
  }
  return false
}

export function readArtifactText(dir: string | undefined, name: string): string | null {
  if (!dir) return null
  try {
    return fs.readFileSync(path.join(dir, name), 'utf8')
  } catch {
    return null
  }
}

/** Why the plan stage is not done, or null. */
export function planProblem(dir: string | undefined): string | null {
  const missing = [PIPELINE_FILES.spec, PIPELINE_FILES.plan, PIPELINE_FILES.tests].filter((name) => readArtifactText(dir, name) === null)
  if (missing.length) return `Artifacts 缺少 ${missing.join('、')}`
  if (!specHasCriteria(readArtifactText(dir, PIPELINE_FILES.spec) ?? '')) return 'spec.md 沒有任何驗收條件（AC-1 或「驗收條件」下的條列）'
  return null
}
