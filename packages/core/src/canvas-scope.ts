/*
 * What a task really changed against what its plan said it would, checked
 * before the PR opens (docs/features/factory-autopilot/spec.md: 範圍複查).
 */
import { isTestFile, matchesPattern, type CanvasTask } from './canvas'

type Git = (cwd: string, args: string[]) => Promise<string>

const LOCK_FILES = new Set([
  'package-lock.json', 'npm-shrinkwrap.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb',
  'cargo.lock', 'gemfile.lock', 'poetry.lock', 'uv.lock', 'pipfile.lock', 'composer.lock', 'go.sum',
  'podfile.lock', 'package.resolved', 'packages.lock.json', 'pubspec.lock', 'mix.lock',
])

export function isLockFile(file: string): boolean {
  return LOCK_FILES.has((file.split('/').pop() ?? file).toLowerCase())
}

export function isMigrationFile(file: string): boolean {
  return /(^|\/)(migrations?|migrate|alembic\/versions)\//i.test(file)
}

/** The task's own files: a base merged in along the way is not its doing. */
export async function taskChanges(git: Git, worktree: string, baseSha: string, baseBranch = 'main'): Promise<string[]> {
  const run = (...args: string[]) => git(worktree, args).then((out) => out.trim())
  let from = baseSha
  for (const ref of [`origin/${baseBranch}`, baseBranch]) {
    const merged = await run('merge-base', ref, 'HEAD').catch(() => '')
    if (!merged) continue
    const older = await run('merge-base', '--is-ancestor', merged, baseSha).then(() => true, () => false)
    if (!older) from = merged
    break
  }
  const out = await git(worktree, ['diff', '--name-only', '-z', `${from}..HEAD`])
  return out.split('\0').filter(Boolean).sort()
}

/** Changes the plan did not allow for; empty = the PR may open. */
export function scopeViolations(task: Pick<CanvasTask, 'scope' | 'approval' | 'scopeAccepted' | 'quick'>, changed: readonly string[]): { reasons: string[]; files: string[] } {
  const { scope, approval } = task
  if (!scope) return { reasons: [], files: [] }
  const accepted = new Set(task.scopeAccepted ?? [])
  const open = changed.filter((f) => !accepted.has(f))
  const planned = (file: string) => (scope.files ?? []).some((p) => matchesPattern(file, p))
  const reasons: string[] = []
  const files = new Set<string>()
  const code = changed.filter((f) => !isTestFile(f))
  const passed = approval?.by === 'auto' && approval.size === 'small'
  if ((passed || task.quick) && code.length > 1 && code.some((f) => !accepted.has(f))) {
    reasons.push(`${task.quick ? '這張是「小改動」' : '規格以範圍「小」自動通過'}，但實際改了 ${code.length} 個非測試檔案`)
    code.forEach((f) => files.add(f))
  }
  const locks = open.filter((f) => isLockFile(f) && scope.deps !== true && !planned(f))
  if (locks.length) reasons.push('改到規格沒寫的 lock 檔')
  const migrations = open.filter((f) => isMigrationFile(f) && scope.data !== true && !planned(f))
  if (migrations.length) reasons.push('改到規格沒寫的 migration')
  for (const f of [...locks, ...migrations]) files.add(f)
  return { reasons, files: [...files].sort() }
}
