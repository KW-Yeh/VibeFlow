import { execFile } from 'child_process'
import { promisify } from 'util'
import path from 'path'
import fs from 'fs/promises'
import { SUBAGENTS_DIR } from './subagents'
import { INBOX_DIR, PROGRESS_EVENTS_DIR } from './launch'
import { execEnv } from './env'
import { parseGithubRepo } from './github'
import { runAgentPrint } from './agent-print'
import { ATTACHMENTS_DIR } from './attachments'
import { ARTIFACTS_FALLBACK_DIR } from './artifacts'
import { planInstalls, type NpmInstall, type WorktreeDependencies } from './worktree-deps'
import type { OutcomeCommit, OutcomeFile, OutcomePr, TaskOutcome } from './store'

const pexec = promisify(execFile)

/**
 * Run a git command in `cwd` and return trimmed stdout. Uses an augmented PATH
 * (see env.ts) so git hooks that shell out — notably the Git LFS
 * post-checkout/-commit hooks — can find `git-lfs` even when the app was
 * launched from Finder with a minimal PATH.
 */
async function git(cwd: string, args: string[]): Promise<string> {
  // Names outside ASCII as they are: git quotes and escapes them, and then they match no file.
  const { stdout } = await pexec('git', ['-c', 'core.quotepath=off', ...args], {
    cwd,
    maxBuffer: 32 * 1024 * 1024,
    env: execEnv(),
  })
  return stdout.toString().trim()
}

export interface GitInfo {
  isRepo: boolean
  hasRemote: boolean
  remoteUrl: string | null
  currentBranch: string | null
  /** Candidate base branches (local + remote, de-duped). */
  branches: string[]
  /** Suggested default base branch (main/master/current). */
  defaultBase: string | null
}

const EMPTY_INFO: GitInfo = {
  isRepo: false,
  hasRemote: false,
  remoteUrl: null,
  currentBranch: null,
  branches: [],
  defaultBase: null,
}

export async function getGitInfo(projectPath: string): Promise<GitInfo> {
  if (!projectPath) return EMPTY_INFO
  try {
    await git(projectPath, ['rev-parse', '--is-inside-work-tree'])
  } catch {
    return EMPTY_INFO
  }

  let remoteUrl: string | null = null
  try {
    remoteUrl = await git(projectPath, ['remote', 'get-url', 'origin'])
  } catch {
    remoteUrl = null
  }
  const hasRemote = Boolean(remoteUrl)

  let currentBranch: string | null = null
  try {
    currentBranch = await git(projectPath, ['rev-parse', '--abbrev-ref', 'HEAD'])
  } catch {
    currentBranch = null
  }

  const localOut = await git(projectPath, [
    'branch',
    '--format=%(refname:short)',
  ]).catch(() => '')
  const local = localOut
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean)

  let remote: string[] = []
  if (hasRemote) {
    const remoteOut = await git(projectPath, [
      'branch',
      '-r',
      '--format=%(refname:short)',
    ]).catch(() => '')
    remote = remoteOut
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean)
      .filter((b) => !b.includes('->')) // skip "origin/HEAD -> origin/main"
      .map((b) => b.replace(/^origin\//, ''))
  }

  const branches = Array.from(new Set([...local, ...remote])).sort()

  let defaultBase: string | null = currentBranch
  if (branches.includes('main')) defaultBase = 'main'
  else if (branches.includes('master')) defaultBase = 'master'

  return { isRepo: true, hasRemote, remoteUrl, currentBranch, branches, defaultBase }
}

/**
 * Append `entry` (under a `# header` line) to a git ignore-style file unless it
 * — or one of `aliases` — is already present. Idempotent; preserves existing
 * content and trailing-newline conventions. Creates the parent dir when asked.
 */
async function appendLineIfMissing(
  filePath: string,
  entry: string,
  header: string,
  options: { aliases?: string[]; mkdir?: boolean } = {}
): Promise<void> {
  let content = ''
  try {
    content = await fs.readFile(filePath, 'utf8')
  } catch {
    content = ''
  }
  const present = new Set([entry, ...(options.aliases ?? [])])
  const lines = content.split('\n').map((l) => l.trim())
  if (lines.some((l) => present.has(l))) return
  const prefix = content.length > 0 && !content.endsWith('\n') ? '\n' : ''
  const addition = `${prefix}\n${header}\n${entry}\n`
  if (options.mkdir) {
    await fs.mkdir(path.dirname(filePath), { recursive: true })
  }
  await fs.writeFile(filePath, content + addition, 'utf8')
}

/**
 * Initialise `projectPath` as a git repository with an initial commit so that
 * `provisionWorktree` can create a worktree from it.  Idempotent: safe to call
 * on a folder that is already a git repo or already has commits.
 */
export async function initRepository(projectPath: string): Promise<void> {
  await fs.mkdir(projectPath, { recursive: true })

  // Detect whether the path is already inside a git work-tree.
  let alreadyRepo = false
  try {
    await git(projectPath, ['rev-parse', '--is-inside-work-tree'])
    alreadyRepo = true
  } catch {
    // not a repo yet — fall through to git init
  }

  if (!alreadyRepo) {
    // Prefer -b main (git ≥ 2.28) for a consistent default branch name.
    try {
      await git(projectPath, ['init', '-b', 'main'])
    } catch {
      await git(projectPath, ['init'])
    }
  }

  // If there is already at least one commit, we are done.
  try {
    await git(projectPath, ['rev-parse', '--verify', 'HEAD'])
    return
  } catch {
    // no commits yet — create the initial one
  }

  // An empty initial commit is enough for `worktree add` to branch from. Use
  // inline -c overrides so the commit succeeds even when the user's git identity
  // is not configured, without touching their global git config.
  await git(projectPath, [
    '-c', 'user.name=VibeFlow',
    '-c', 'user.email=vibeflow@local',
    '-c', 'commit.gpgsign=false',
    'commit',
    '--allow-empty',
    '-m', 'chore: initialize repository',
  ])
}

/**
 * Ensure the agent-maintained runtime files are excluded via the repository's
 * `.git/info/exclude`. Unlike `.gitignore` this never enters the project's
 * history, and it applies to every worktree of the clone — so these files can't
 * be committed even by a `git add -A` run inside a task worktree.
 *
 * The artifacts dir normally lives outside the worktree, so its entry only
 * applies to the cwd-relative fallback used when the workspace path is unknown.
 */
export async function ensureLocalExclude(projectPath: string): Promise<void> {
  const commonDir = await git(projectPath, ['rev-parse', '--git-common-dir'])
  const infoDir = path.resolve(projectPath, commonDir, 'info')
  // The sub-agent event log is VibeFlow runtime metadata, never to be committed.
  await appendLineIfMissing(
    path.join(infoDir, 'exclude'),
    `${SUBAGENTS_DIR}/`,
    '# VibeFlow sub-agent event log (runtime-only)',
    { mkdir: true }
  )
  // Progress hook events, consumed by the progress tracker as they arrive.
  await appendLineIfMissing(
    path.join(infoDir, 'exclude'),
    `${PROGRESS_EVENTS_DIR}/`,
    '# VibeFlow progress hook events (runtime-only)',
    { mkdir: true }
  )
  // Screenshots, recordings and scratch files the agent parks here are evidence
  // for the user, never part of the change.
  await appendLineIfMissing(
    path.join(infoDir, 'exclude'),
    `${ARTIFACTS_FALLBACK_DIR}/`,
    '# VibeFlow task artifacts (runtime-only)',
    { mkdir: true }
  )
  await appendLineIfMissing(
    path.join(infoDir, 'exclude'),
    `${ATTACHMENTS_DIR}/`,
    '# VibeFlow task attachments (runtime-only)',
    { mkdir: true }
  )
}

export interface ProvisionResult {
  branch: string
  /** Absolute path of the created worktree. */
  worktreePath: string
  pushed: boolean
  baseBranch: string
  /** Set when npm dependencies are still to be installed, which is the caller's to do. */
  dependencies?: WorktreeDependencies
}

/** Worktree directory name for a branch — `/` flattened so the directory
 *  sits directly under the workspace folder (e.g. feature/WR-4832 → feature-WR-4832). */
function worktreeDirName(branch: string): string {
  return branch.replace(/\//g, '-')
}

/** Whether `branch` exists as a local ref (an already-checked-out task owns it). */
async function localBranchExists(
  projectPath: string,
  branch: string
): Promise<boolean> {
  try {
    await git(projectPath, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
    return true
  } catch {
    return false
  }
}

/**
 * Whether origin publishes `branch`. Asks the remote directly so a branch
 * pushed by someone else — never fetched into this clone — is still found;
 * falls back to the local remote-tracking cache when the network is down.
 */
export async function remoteBranchExists(
  projectPath: string,
  branch: string
): Promise<boolean> {
  try {
    const out = await git(projectPath, ['ls-remote', '--heads', 'origin', branch])
    return out.trim().length > 0
  } catch {
    try {
      await git(projectPath, [
        'rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`,
      ])
      return true
    } catch {
      return false
    }
  }
}

/**
 * Legacy branch name used when no meaningful name can be derived from a card.
 * Shared so worktree provisioning and later cleanup/delete resolve the same
 * branch for a task that fell back to this naming.
 */
export function fallbackBranchName(taskId: string): string {
  return `vf-${taskId}`
}

/**
 * Vet a branch name the user typed themselves, before it reaches
 * `provisionWorktree`. The generated-name path is deliberately forgiving —
 * invalid falls back to `vf-<id>`, taken gets a `-<id>` suffix — but a name
 * someone chose by hand must be created verbatim or not at all, so the two
 * failure modes are surfaced as errors instead of quietly renaming the branch.
 */
export async function assertBranchAvailable(
  projectPath: string,
  workspacePath: string,
  branch: string
): Promise<void> {
  try {
    await git(projectPath, ['check-ref-format', '--branch', branch])
  } catch {
    throw Object.assign(
      new Error(`分支名稱不合法：${branch}`),
      { code: 'INVALID_BRANCH_NAME' }
    )
  }

  // Only a LOCAL collision is fatal: a branch that exists just on origin is
  // adopted by provisionWorktree (fetched and checked out) rather than recreated.
  if (await localBranchExists(projectPath, branch)) {
    throw Object.assign(
      new Error(`本地已有同名分支：${branch}`),
      { code: 'BRANCH_ALREADY_EXISTS' }
    )
  }

  const dirTaken = await fs
    .access(path.join(workspacePath, worktreeDirName(branch)))
    .then(() => true)
    .catch(() => false)
  if (dirTaken) {
    throw Object.assign(
      new Error(`工作區資料夾已存在：${worktreeDirName(branch)}`),
      { code: 'WORKTREE_DIR_EXISTS' }
    )
  }
}

/**
 * Resolve the branch to create for a task. Prefers the meaningful name from
 * branch-name.ts (validated via `git check-ref-format`); appends `-<taskId>`
 * when the name (or its worktree dir) is already taken; joins it with `-` when
 * a branch holds its prefix (`feature` blocks `feature/x`); falls back to the
 * legacy `vf-<taskId>` when no preferred name was derived or it's invalid.
 */
async function resolveBranchName(
  projectPath: string,
  workspacePath: string,
  taskId: string,
  preferredBranch: string | null | undefined
): Promise<string> {
  const fallback = fallbackBranchName(taskId)
  if (!preferredBranch) return fallback
  try {
    await git(projectPath, ['check-ref-format', '--branch', preferredBranch])
  } catch {
    return fallback
  }
  const taken = await takenBranches(projectPath)
  const parents = preferredBranch.split('/').slice(0, -1).map((_, i, parts) => parts.slice(0, i + 1).join('/').toLowerCase())
  const branch = parents.some((p) => taken.has(p)) ? worktreeDirName(preferredBranch) : preferredBranch
  const dirTaken = await fs
    .access(path.join(workspacePath, worktreeDirName(branch)))
    .then(() => true)
    .catch(() => false)
  const name = branch.toLowerCase()
  const clash = dirTaken || [...taken].some((b) => b === name || b.startsWith(`${name}/`))
  return clash ? `${branch}-${taskId}` : branch
}

/**
 * Every branch name in use, lowercased: names that differ only in case are one
 * file on macOS and Windows. The remote is asked directly, for branches others
 * pushed since the last fetch; offline, the cached ones count.
 */
async function takenBranches(projectPath: string): Promise<Set<string>> {
  const [known, remote] = await Promise.all([
    git(projectPath, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes/origin']).catch(() => ''),
    git(projectPath, ['ls-remote', '--heads', 'origin']).catch(() => ''),
  ])
  const names = [...known.split('\n'), ...remote.split('\n').map((l) => l.split('\t')[1] ?? '')]
    .map((ref) => ref.trim().replace(/^refs\/(?:heads|remotes\/origin)\//, '').toLowerCase())
  return new Set(names.filter(Boolean))
}

/**
 * Runtime-only VibeFlow artifacts that must never be carried over from the
 * source project into a new worktree — each task starts these fresh. They
 * live in `.git/info/exclude` (see `ensureLocalExclude`), so `git ls-files
 * --ignored` would otherwise happily include them.
 */
const RUNTIME_ARTIFACT_DENYLIST = new Set([SUBAGENTS_DIR, PROGRESS_EVENTS_DIR, INBOX_DIR])
const MAX_IGNORED_COPY_BYTES = 10 * 1024 * 1024
const MAX_IGNORED_COPY_FILES = 200

const HEAVY_IGNORED_DIR_NAMES = new Set([
  '.cache',
  '.gradle',
  '.next',
  '.nuxt',
  '.parcel-cache',
  '.svelte-kit',
  '.turbo',
  '.venv',
  'app',
  'build',
  'coverage',
  'dist',
  'node_modules',
  'out',
  'target',
  'vendor',
])

const BACKGROUND_DEPENDENCY_DIR_NAMES = new Set([
  '.venv',
  'node_modules',
  'vendor',
])

function ignoredEntryHasPart(entry: string, names: Set<string>): boolean {
  return entry
    .split(/[\\/]+/)
    .some((part) => names.has(part))
}

function shouldSkipForegroundIgnoredEntry(entry: string): boolean {
  return ignoredEntryHasPart(entry, HEAVY_IGNORED_DIR_NAMES)
}

function shouldCopyIgnoredEntryInBackground(entry: string): boolean {
  return ignoredEntryHasPart(entry, BACKGROUND_DEPENDENCY_DIR_NAMES)
}

async function ignoredEntryFitsCopyBudget(src: string): Promise<boolean> {
  let bytes = 0
  let files = 0
  const stack = [src]

  while (stack.length > 0) {
    const current = stack.pop()!
    const stat = await fs.lstat(current)
    if (stat.isSymbolicLink()) continue
    if (stat.isDirectory()) {
      const children = await fs.readdir(current, { withFileTypes: true })
      files += children.length
      if (files > MAX_IGNORED_COPY_FILES) return false
      for (const child of children) stack.push(path.join(current, child.name))
      continue
    }
    files += 1
    bytes += stat.size
    if (bytes > MAX_IGNORED_COPY_BYTES || files > MAX_IGNORED_COPY_FILES) {
      return false
    }
  }

  return true
}

/**
 * Best-effort list of git-ignored/untracked paths that might be copied into a
 * freshly created worktree. Shared by the foreground small-file copy and the
 * background dependency copy.
 */
async function listIgnoredCopyEntries(projectPath: string): Promise<string[]> {
  let listing: string
  try {
    listing = await git(projectPath, [
      'ls-files',
      '--others',
      '--ignored',
      '--exclude-standard',
      '--directory',
    ])
  } catch (err) {
    console.error('Failed to list ignored files for worktree copy:', err)
    return []
  }

  return dropCoveredEntries(
    listing
      .split('\n')
      .map((line) => line.replace(/\/$/, '').trim())
      .filter((entry) => entry && !entry.startsWith('.git') && !RUNTIME_ARTIFACT_DENYLIST.has(entry))
      .filter((entry, index, all) => all.indexOf(entry) === index)
  )
}

/**
 * Drop entries whose ancestor directory is already in the list.
 *
 * `git ls-files --directory` can report a fully-ignored directory *and* the
 * files inside it. Copying both schedules two writers over the same
 * destination tree, and they race inside `fs.cp`: the recursive copy replaces a
 * file while the single-file copy is chmod'ing it, which surfaces as a
 * spurious `ENOENT: chmod` failure even though the copy succeeded. The
 * ancestor already covers its descendants, so one writer per tree is enough.
 *
 * Matching is per path segment — `cert` must not swallow `certificates/key`.
 */
export function dropCoveredEntries(entries: string[]): string[] {
  const all = new Set(entries)
  return entries.filter((entry) => {
    const parts = entry.split('/')
    for (let i = 1; i < parts.length; i++) {
      if (all.has(parts.slice(0, i).join('/'))) return false
    }
    return true
  })
}

/**
 * Copy an ignored path into the worktree. Links are recreated by
 * `copyIgnoredLink` instead of `fs.cp`, which makes them with an untyped
 * `symlink()` — Windows refuses that without Developer Mode (EPERM), and the
 * rejection aborts the whole copy, leaving a half-populated `node_modules`.
 */
export async function copyIgnoredEntry(
  projectPath: string,
  worktreePath: string,
  entry: string
): Promise<void> {
  const src = path.join(projectPath, entry)
  const dest = path.join(worktreePath, entry)
  await fs.mkdir(path.dirname(dest), { recursive: true })
  await fs.cp(src, dest, {
    recursive: true,
    filter: async (from, to) => {
      if (!(await fs.lstat(from)).isSymbolicLink()) return true
      await copyIgnoredLink(projectPath, worktreePath, from, to)
      return false
    },
  })
}

/**
 * Recreate one link. A target inside the source project is re-pointed at the
 * same path in the worktree, so an npm workspace link (`node_modules/@scope/pkg`
 * → `packages/pkg`) resolves to the worktree's own package. On Windows a
 * directory becomes a junction and a file falls back to a copy, neither of
 * which needs privilege. A dangling link is dropped.
 */
async function copyIgnoredLink(
  projectPath: string,
  worktreePath: string,
  from: string,
  to: string
): Promise<void> {
  const raw = (await fs.readlink(from)).replace(/^\\\\\?\\/, '')
  const resolved = path.resolve(path.dirname(from), raw)
  const inProject = path.relative(projectPath, resolved)
  const insideProject =
    inProject !== '' && !inProject.startsWith('..') && !path.isAbsolute(inProject)
  const target = insideProject ? path.join(worktreePath, inProject) : resolved

  let isDirectory: boolean
  try {
    isDirectory = (await fs.stat(resolved)).isDirectory()
  } catch {
    return
  }
  await fs.mkdir(path.dirname(to), { recursive: true })

  if (process.platform !== 'win32') {
    // Keep a relative link relative: it already resolves inside the copy.
    await fs.symlink(path.isAbsolute(raw) ? target : raw, to)
    return
  }
  if (isDirectory) {
    await fs.symlink(target, to, 'junction')
    return
  }
  try {
    await fs.symlink(target, to, 'file')
  } catch {
    await fs.copyFile(resolved, to)
  }
}

/**
 * Best-effort copy of small git-ignored/untracked files (for example `.env`)
 * from the source project into a freshly created worktree. Heavy dependency
 * folders and build caches are intentionally skipped: copying `node_modules`,
 * `.next`, `dist`, `.venv`, etc. can dominate task creation time and make the
 * app look stuck while the actual git worktree is already ready. Dependency
 * folders can be copied later by `copyIgnoredDependenciesInBackground`.
 *
 * Best-effort throughout: a missing git command, an unreadable path, or a
 * skipped large entry never fails provisioning — it just means the worktree may
 * need its own install/build step before those generated files exist.
 */
async function copySmallIgnoredFiles(
  projectPath: string,
  worktreePath: string
): Promise<string[]> {
  const entries = await listIgnoredCopyEntries(projectPath)

  await Promise.all(
    entries.map(async (entry) => {
      const src = path.join(projectPath, entry)
      try {
        if (shouldSkipForegroundIgnoredEntry(entry)) return
        if (!(await ignoredEntryFitsCopyBudget(src))) return
        await copyIgnoredEntry(projectPath, worktreePath, entry)
      } catch (err) {
        console.error(`Failed to copy ignored path "${entry}" into worktree:`, err)
      }
    })
  )
  return entries
}

/**
 * Copy dependency directories in the background after task creation has already
 * returned to the UI. This preserves the convenience of pre-warmed worktrees
 * without making users wait on large filesystem copies during creation.
 */
function copyIgnoredDependenciesInBackground(
  projectPath: string,
  worktreePath: string,
  entries: string[]
): void {
  void (async () => {
    const dependencyEntries = entries.filter(shouldCopyIgnoredEntryInBackground)

    for (const entry of dependencyEntries) {
      try {
        await copyIgnoredEntry(projectPath, worktreePath, entry)
      } catch (err) {
        console.error(`Failed to background-copy ignored path "${entry}" into worktree:`, err)
      }
    }
  })()
}

/** What git does not bring into a new worktree. npm's folders are left out: they are installed from the worktree's lockfile. */
async function fillWorktree(projectPath: string, worktreePath: string): Promise<Pick<ProvisionResult, 'dependencies'>> {
  const entries = await copySmallIgnoredFiles(projectPath, worktreePath)
  const installs = await planInstalls(worktreePath, entries)
  const npm = new Set(installs.flatMap((i) => i.modules))
  copyIgnoredDependenciesInBackground(projectPath, worktreePath, entries.filter((entry) => !npm.has(entry)))
  return installs.length ? { dependencies: { status: 'pending' } } : {}
}

export async function npmInstallsFor(projectPath: string, worktreePath: string): Promise<NpmInstall[]> {
  return planInstalls(worktreePath, await listIgnoredCopyEntries(projectPath))
}

/** Whether a folder holds anything; an empty one is as good as none. */
const occupied = (dir: string) => fs.readdir(dir).then((names) => names.length > 0, () => fs.access(dir).then(() => true, () => false))

/**
 * `git worktree add`, taking back what it made when it fails: that can happen
 * after the folder and the branch exist (a failing post-checkout hook). Only
 * what this call made is taken back. A folder that was there before is
 * somebody's worktree, with work in it that may never have been committed, and
 * so is a branch.
 */
async function addWorktree(projectPath: string, worktreePath: string, args: string[], newBranch?: string): Promise<void> {
  if (await occupied(worktreePath)) {
    throw Object.assign(new Error(`工作區資料夾已存在：${worktreePath}`), { code: 'WORKTREE_DIR_EXISTS' })
  }
  // One whose folder was deleted by hand still counts as there until it is pruned.
  await git(projectPath, ['worktree', 'prune']).catch(() => {})
  const mine = newBranch !== undefined && !(await localBranchExists(projectPath, newBranch))
  try {
    await git(projectPath, ['worktree', 'add', ...args])
  } catch (err) {
    await removeWorktree(projectPath, worktreePath)
    if (mine) await deleteBranch(projectPath, newBranch)
    throw err
  }
}

/**
 * Check an existing origin branch out into the task's worktree as a local
 * tracking branch. Used when the card names a branch that is already published
 * — the work continues on it, so nothing is branched off the base and nothing
 * is pushed (the upstream already holds these commits).
 */
async function adoptRemoteBranch(
  projectPath: string,
  worktreePath: string,
  branch: string,
  base: string
): Promise<ProvisionResult> {
  try {
    await git(projectPath, ['fetch', 'origin', branch])
  } catch {
    // offline — fall back to whatever origin/<branch> this clone already cached
  }

  await addWorktree(projectPath, worktreePath, ['--track', '-b', branch, worktreePath, `origin/${branch}`], branch)

  const rest = await fillWorktree(projectPath, worktreePath)

  return { branch, worktreePath, pushed: true, baseBranch: base, ...rest }
}

/**
 * Create an isolated worktree for a task under `<workspacePath>/<branch-dir>` on
 * a new, local-only branch. Publishing it is left to whoever opens the PR, so a
 * card that never needs one leaves nothing on the remote. The branch
 * is named from `preferredBranch` (e.g. feature/WR-4832, fix/WCL260522-0002,
 * feature/<title-slug>) when given, otherwise the legacy `vf-<taskId>`. The
 * worktree lives outside the project tree, so the project's .gitignore is left
 * untouched.
 */
/**
 * Where a card's work starts: origin/<base> when the remote has it, after
 * bringing the base up to date, so the card starts from the latest base.
 */
async function freshStartPoint(projectPath: string, base: string, hasRemote: boolean): Promise<string> {
  if (!hasRemote) return base
  try {
    // `<base>:<base>` fast-forwards the local branch too; fails safely if it's
    // currently checked out or has diverged — plain fetch covers that case.
    await git(projectPath, ['fetch', 'origin', `${base}:${base}`])
  } catch {
    try {
      await git(projectPath, ['fetch', 'origin', base])
    } catch {
      // offline — fall back to local cache
    }
  }
  try {
    await git(projectPath, ['rev-parse', '--verify', `origin/${base}`])
    return `origin/${base}`
  } catch {
    return base
  }
}

/**
 * A card that opted out of a branch still gets an isolated worktree, cut from
 * the latest base like any other, but on a detached HEAD: no branch is created
 * and nothing is pushed.
 */
export async function provisionDetachedWorktree(
  projectPath: string,
  workspacePath: string,
  taskId: string,
  baseBranch: string | null
): Promise<Omit<ProvisionResult, 'branch'>> {
  await ensureLocalExclude(projectPath)
  const worktreePath = path.join(workspacePath, fallbackBranchName(taskId))
  const info = await getGitInfo(projectPath)
  const base = baseBranch || info.defaultBase || info.currentBranch || 'HEAD'
  const startPoint = await freshStartPoint(projectPath, base, info.hasRemote)
  await addWorktree(projectPath, worktreePath, ['--detach', worktreePath, startPoint])
  const rest = await fillWorktree(projectPath, worktreePath)
  return { worktreePath, pushed: false, baseBranch: base, ...rest }
}

/** What a new task branch would start from now. */
export async function taskStartPoint(projectPath: string, baseBranch?: string): Promise<string> {
  const info = await getGitInfo(projectPath)
  return freshStartPoint(projectPath, baseBranch || info.defaultBase || info.currentBranch || 'HEAD', info.hasRemote)
}

export async function provisionWorktree(
  projectPath: string,
  workspacePath: string,
  taskId: string,
  baseBranch: string | null,
  preferredBranch?: string | null,
  opts: { explicitBranch?: boolean } = {}
): Promise<ProvisionResult> {
  await ensureLocalExclude(projectPath)

  // A user-typed name is used verbatim — assertBranchAvailable has already
  // vetted it, and silently suffixing it would defeat the point of typing one.
  const branch =
    opts.explicitBranch && preferredBranch
      ? preferredBranch
      : await resolveBranchName(projectPath, workspacePath, taskId, preferredBranch)
  const worktreePath = path.join(workspacePath, worktreeDirName(branch))

  const info = await getGitInfo(projectPath)
  const base = baseBranch || info.defaultBase || info.currentBranch || 'HEAD'

  // Naming an existing remote branch means "continue that work", so check it
  // out as a tracking branch instead of starting an unrelated one from base.
  if (opts.explicitBranch && info.hasRemote && (await remoteBranchExists(projectPath, branch))) {
    return adoptRemoteBranch(projectPath, worktreePath, branch, base)
  }

  const startPoint = await freshStartPoint(projectPath, base, info.hasRemote)

  await addWorktree(projectPath, worktreePath, ['--no-track', '-b', branch, worktreePath, startPoint], branch)

  const rest = await fillWorktree(projectPath, worktreePath)

  return { branch, worktreePath, pushed: false, baseBranch: base, ...rest }
}

/**
 * A worktree on a branch that already exists: a PR taken over by the factory,
 * or a task whose worktree somebody deleted. A local branch is checked out as
 * it is; otherwise the remote one is tracked.
 */
export async function provisionExistingBranch(
  projectPath: string,
  workspacePath: string,
  branch: string,
  base: string
): Promise<ProvisionResult> {
  await ensureLocalExclude(projectPath)
  const worktreePath = path.join(workspacePath, worktreeDirName(branch))
  const local = await git(projectPath, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).then(() => true, () => false)
  if (!local) return adoptRemoteBranch(projectPath, worktreePath, branch, base)
  await addWorktree(projectPath, worktreePath, [worktreePath, branch])
  const rest = await fillWorktree(projectPath, worktreePath)
  return { branch, worktreePath, pushed: false, baseBranch: base, ...rest }
}

/**
 * Remove a task's worktree directory and prune stale worktree metadata.
 * `worktreePath` is the absolute path recorded on the task (now a sibling
 * workspace folder; legacy tasks pass their old `.vibeflow/<dir>` path).
 */
export async function removeWorktree(
  projectPath: string,
  worktreePath: string
): Promise<void> {
  try {
    await git(projectPath, ['worktree', 'remove', '--force', worktreePath])
  } catch {
    // ignore — may already be gone
  }
  try {
    await git(projectPath, ['worktree', 'prune'])
  } catch {
    // ignore
  }
}

/**
 * Delete a task's local branch (best-effort). The branch must not be checked
 * out in any worktree — call this AFTER removeWorktree. The remote branch
 * (if pushed) is intentionally left intact for any open PR / merge.
 */
export async function deleteBranch(
  projectPath: string,
  branch: string
): Promise<void> {
  try {
    await git(projectPath, ['branch', '-D', branch])
  } catch {
    // ignore — branch may not exist (e.g. never created / already gone)
  }
}

/** When a local branch was created (ms), from its oldest reflog entry; null when there is no reflog. */
export async function branchCreatedAt(projectPath: string, branch: string): Promise<number | null> {
  try {
    const out = await git(projectPath, ['reflog', 'show', '--date=unix', '--format=%gd', `refs/heads/${branch}`])
    const match = out.split('\n').filter(Boolean).pop()?.match(/@\{(\d+)\}$/)
    return match ? Number(match[1]) * 1000 : null
  } catch {
    return null
  }
}

/**
 * Delete a branch an agent made in a card's worktree after it was provisioned
 * (best-effort). A branch that existed before `since` belongs to someone else
 * and is kept, as is one whose creation time is unknown.
 */
export async function deleteBranchCreatedSince(projectPath: string, branch: string, since: number): Promise<boolean> {
  const created = await branchCreatedAt(projectPath, branch)
  // Reflog times are whole seconds: a branch made in the same second as `since` is kept, not guessed at.
  if (created === null || created <= Math.floor(since / 1000) * 1000) return false
  await deleteBranch(projectPath, branch)
  return true
}

export interface SyncResult {
  baseBranch: string
  /** Whether the main working tree is now on `baseBranch`. */
  switched: boolean
  /** Whether a fast-forward pull succeeded. */
  pulled: boolean
}

/**
 * Bring the main working tree back to `baseBranch` and fast-forward it to the
 * remote. Best-effort: a dirty tree, missing upstream, or absent remote leaves
 * the result flags false rather than throwing (used during task finalize).
 */
export async function syncBaseBranch(
  projectPath: string,
  baseBranch: string
): Promise<SyncResult> {
  let switched = false
  try {
    await git(projectPath, ['checkout', baseBranch])
    switched = true
  } catch {
    switched = false
  }
  let pulled = false
  try {
    await git(projectPath, ['pull', '--ff-only'])
    pulled = true
  } catch {
    pulled = false
  }
  return { baseBranch, switched, pulled }
}

export interface RefreshResult {
  fetched: boolean
  rebased: boolean
  /** True when rebase produced conflicts and was aborted — requires manual resolution. */
  conflicts: boolean
}

/**
 * Fetch the latest remote base branch and rebase the worktree's feature branch
 * on top of it. Call this to synchronise a long-running task with upstream changes.
 * On conflict the rebase is aborted and `conflicts` is set so the caller can surface
 * an actionable error to the user.
 */
export async function refreshWorktreeBase(
  worktreePath: string,
  baseBranch: string
): Promise<RefreshResult> {
  let fetched = false
  try {
    await git(worktreePath, ['fetch', 'origin', baseBranch])
    fetched = true
  } catch {
    fetched = false
  }

  let rebased = false
  let conflicts = false
  try {
    await git(worktreePath, ['rebase', `origin/${baseBranch}`])
    rebased = true
  } catch {
    conflicts = true
    try {
      await git(worktreePath, ['rebase', '--abort'])
    } catch {
      // ignore — rebase may not have started
    }
  }

  return { fetched, rebased, conflicts }
}

/**
 * Throw away every change the task made on its branch — commits, edits and
 * untracked files — so the next run starts from the base as if freshly
 * provisioned. Git-ignored files (copied .env, node_modules, the runtime dirs
 * the app keeps inside the worktree) survive, because a new worktree would have
 * them too. The branch on origin is left alone.
 */
export async function resetWorktreeToBase(
  worktreePath: string,
  baseBranch: string
): Promise<void> {
  await fetchBase(worktreePath, baseBranch)
  const baseRef = await resolveBaseRef(worktreePath, baseBranch)
  await git(worktreePath, ['reset', '--hard', baseRef])
  await git(worktreePath, ['clean', '-fd'])
  await fs.rm(path.join(worktreePath, ARTIFACTS_FALLBACK_DIR), {
    recursive: true,
    force: true,
  })
}

// --- Review & finalize (Phase 4) ---

/**
 * One changed file, without content — enough to render a file list. Cheap to
 * compute (no blobs are read), so it is safe to poll.
 */
export interface DiffEntry {
  path: string
  /** Single-letter git status: A(dded) M(odified) D(eleted) R(enamed) ?(untracked) */
  status: string
  /**
   * Changed line counts from `git diff --numstat <base>` — base → working tree,
   * matching what the diff viewer renders. Both are 0 for binary files and for
   * untracked files (git reports no numstat for either).
   */
  additions: number
  deletions: number
  /**
   * Cheap working-tree fingerprint used by the renderer to tell real file
   * edits from identical polling snapshots. Unlike numstat, this also changes
   * for untracked, binary, and same-line-count edits.
   */
  revision: string
}

export interface DiffFile extends DiffEntry {
  oldValue: string
  newValue: string
  /** True if content was truncated for display. */
  truncated: boolean
}

const MAX_BYTES = 1024 * 1024 // per-side content cap for the diff viewer
/** Cap on files reported per diff. Exported so the UI can flag truncation. */
export const MAX_DIFF_FILES = 80

export function clip(content: string): { value: string; truncated: boolean } {
  if (content.length > MAX_BYTES) {
    return { value: content.slice(0, MAX_BYTES) + '\n… (truncated)', truncated: true }
  }
  return { value: content, truncated: false }
}

/** Resolve the comparison ref for a worktree's base branch (prefer origin/<base>). */
export async function resolveBaseRef(
  worktreePath: string,
  baseBranch: string
): Promise<string> {
  try {
    await git(worktreePath, ['rev-parse', '--verify', `origin/${baseBranch}`])
    return `origin/${baseBranch}`
  } catch {
    /* fall through */
  }
  try {
    await git(worktreePath, ['rev-parse', '--verify', baseBranch])
    return baseBranch
  } catch {
    return 'HEAD'
  }
}

/**
 * Where a card's own changes start: the merge base of its base branch and HEAD,
 * so work that landed on the base since is not read as removed by the card.
 * Unrelated or shallow history has no merge base; the base's tip stands in.
 */
async function resolveDiffBase(worktreePath: string, baseRef: string): Promise<string> {
  return git(worktreePath, ['merge-base', baseRef, 'HEAD']).catch(() => baseRef)
}

/** `git fetch origin <base>` so the diff is against the latest remote. */
export async function fetchBase(worktreePath: string, baseBranch: string): Promise<void> {
  try {
    await git(worktreePath, ['fetch', 'origin', baseBranch])
  } catch {
    // fetch failure (e.g. offline) is non-fatal — use local cache
  }
}

/**
 * How to list one set of changed files. `nameStatus` runs in order, later runs
 * overriding earlier ones for the same path; `numstat` fills line counts for
 * the paths found.
 */
interface EntryQuery {
  nameStatus: string[][]
  numstat: string[]
  untracked: boolean
  /** Fixed revision label for every entry; absent = fingerprint the working tree. */
  revision?: string
}

function isMetadataFile(file: string): boolean {
  return [SUBAGENTS_DIR, PROGRESS_EVENTS_DIR, INBOX_DIR].some((dir) => file === dir || file.startsWith(`${dir}/`))
}

async function buildDiffEntries(cwd: string, query: EntryQuery): Promise<DiffEntry[]> {
  const entryMap = new Map<string, DiffEntry>()

  function parseNameStatus(output: string): void {
    for (const line of output.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const parts = line.split('\t')
      const code = parts[0]?.[0] ?? 'M'
      // For renames (R100\told\tnew) use the new path.
      const filePath = parts[parts.length - 1]
      entryMap.set(filePath, {
        path: filePath,
        status: code,
        additions: 0,
        deletions: 0,
        revision: '',
      })
    }
  }

  /** `-\t-\tpath` marks a binary file — leave those at 0 changed lines. */
  function parseNumstat(output: string): void {
    for (const line of output.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const parts = line.split('\t')
      if (parts.length < 3) continue
      const entry = entryMap.get(parts[parts.length - 1])
      if (!entry) continue
      entry.additions = Number.parseInt(parts[0], 10) || 0
      entry.deletions = Number.parseInt(parts[1], 10) || 0
    }
  }

  for (const args of query.nameStatus) {
    parseNameStatus(await git(cwd, args).catch(() => ''))
  }
  parseNumstat(await git(cwd, query.numstat).catch(() => ''))

  if (query.untracked) {
    // git reports no numstat for untracked files.
    const untracked = await git(cwd, ['ls-files', '--others', '--exclude-standard']).catch(() => '')
    for (const p of untracked.split('\n').map((l) => l.trim()).filter(Boolean)) {
      if (!entryMap.has(p)) {
        entryMap.set(p, { path: p, status: '?', additions: 0, deletions: 0, revision: '' })
      }
    }
  }

  // The sub-agent event log is VibeFlow metadata, not a change to review.
  const entries = Array.from(entryMap.values()).filter((e) => !isMetadataFile(e.path))

  if (query.revision !== undefined) {
    for (const entry of entries) entry.revision = `${query.revision}:${entry.path}`
    return entries
  }

  await Promise.all(
    entries.map(async (entry) => {
      try {
        const stat = await fs.stat(path.join(cwd, entry.path))
        entry.revision = `${stat.mtimeMs}:${stat.size}`
      } catch {
        // Deleted files have no working-tree stat. Their git metadata above is
        // enough to keep a stable identity until they leave the diff.
        entry.revision = `${entry.status}:${entry.additions}:${entry.deletions}`
      }
    })
  )

  return entries
}

/**
 * Changed files in a worktree vs `diffBase`, without reading any blob content.
 * Committed changes first, then working-tree changes (which override, so the
 * newest state wins), then untracked files. `diffBase` comes from
 * `resolveDiffBase`, never the base's tip: the file list, the line counts and
 * the old side the diff viewer renders must all start from the same commit.
 */
function collectDiffEntries(worktreePath: string, diffBase: string): Promise<DiffEntry[]> {
  return buildDiffEntries(worktreePath, {
    nameStatus: [
      ['diff', '--name-status', `${diffBase}...HEAD`],
      ['diff', '--name-status', 'HEAD'],
    ],
    numstat: ['diff', '--numstat', diffBase],
    untracked: true,
  })
}

/** Changes not committed yet: working tree (staged + unstaged) vs HEAD, plus untracked files. */
export function collectWorkingEntries(worktreePath: string): Promise<DiffEntry[]> {
  return buildDiffEntries(worktreePath, {
    nameStatus: [['diff', '--name-status', 'HEAD']],
    numstat: ['diff', '--numstat', 'HEAD'],
    untracked: true,
  })
}

const HASHED_AT_ONCE = 100

/**
 * What each file in a worktree holds now, as the id git would store it under,
 * so line endings do not count; '' = not there. Anything that is not a file
 * gets one name for all of its kind.
 */
export async function contentIds(worktreePath: string, files: readonly string[]): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  const readable: string[] = []
  await Promise.all(files.map(async (file) => {
    const stat = await fs.stat(path.join(worktreePath, file)).catch(() => null)
    if (stat?.isFile()) readable.push(file)
    else out[file] = stat ? 'folder' : ''
  }))
  const parts = Array.from({ length: Math.ceil(readable.length / HASHED_AT_ONCE) }, (_, i) => readable.slice(i * HASHED_AT_ONCE, (i + 1) * HASHED_AT_ONCE))
  await Promise.all(parts.map(async (part) => {
    const ids = (await git(worktreePath, ['hash-object', '--', ...part])).split('\n')
    part.forEach((file, i) => { out[file] = ids[i].trim() })
  }))
  return out
}

/** What a worktree holds against the commit it started from: its own commits, changes not committed yet and new files. */
export function collectWorktreeEntries(worktreePath: string, from: string): Promise<DiffEntry[]> {
  return buildDiffEntries(worktreePath, {
    nameStatus: [['diff', '--name-status', from]],
    numstat: ['diff', '--numstat', from],
    untracked: true,
  })
}

/** A commit's first parent; a root commit has none, and its files all read as added. */
export async function firstParent(cwd: string, sha: string): Promise<string> {
  return git(cwd, ['rev-parse', '--verify', '--quiet', `${sha}^1`]).catch(() => `${sha}^1`)
}

/** What removing a worktree and its local branch would lose; null = that count could not be read. */
export interface UnsavedWork {
  uncommitted: number | null
  unpushed: number | null
}

/**
 * Unlike `collectWorkingEntries`, a failed git command is reported as null and
 * never as zero. "Unpushed" is counted against every remote branch and the
 * local base, because a card's branch has no upstream until someone pushes it.
 */
export async function readUnsavedWork(worktreePath: string, baseBranch: string | undefined): Promise<UnsavedWork> {
  try {
    // A folder that lost its .git would answer for the repository around it.
    if (await git(worktreePath, ['rev-parse', '--show-prefix'])) return { uncommitted: null, unpushed: null }
  } catch {
    return { uncommitted: null, unpushed: null }
  }
  const [uncommitted, unpushed] = await Promise.all([
    countUncommitted(worktreePath).catch(() => null),
    countUnpushed(worktreePath, baseBranch).catch(() => null),
  ])
  return { uncommitted, unpushed }
}

async function countUncommitted(cwd: string): Promise<number> {
  const [changed, untracked] = await Promise.all([
    git(cwd, ['diff', '--name-only', 'HEAD']),
    git(cwd, ['ls-files', '--others', '--exclude-standard']),
  ])
  const files = new Set(`${changed}\n${untracked}`.split('\n').map((l) => l.trim()).filter(Boolean))
  return [...files].filter((file) => !isMetadataFile(file)).length
}

async function countUnpushed(cwd: string, baseBranch: string | undefined): Promise<number | null> {
  const remote = await git(cwd, ['for-each-ref', '--count=1', '--format=%(refname)', 'refs/remotes'])
  const localBase = baseBranch ? `refs/heads/${baseBranch}` : null
  const base = localBase
    ? await git(cwd, ['rev-parse', '--verify', '--quiet', localBase]).then(() => localBase, () => null)
    : null
  if (!remote && !base) return null
  const count = await git(cwd, ['rev-list', '--count', 'HEAD', '--not', '--remotes', ...(base ? [base] : [])])
  const parsed = Number.parseInt(count, 10)
  return Number.isNaN(parsed) ? null : parsed
}

/** What one commit changed against its first parent (a merge reads as what it brought in). */
export function collectCommitEntries(cwd: string, sha: string): Promise<DiffEntry[]> {
  const show = ['show', '--format=', '--diff-merges=first-parent']
  return buildDiffEntries(cwd, {
    nameStatus: [[...show, '--name-status', sha]],
    numstat: [...show, '--numstat', sha],
    untracked: false,
    revision: sha,
  })
}

/** What `to` changed against `from` (two-dot), committed changes only. */
export function collectRangeEntries(cwd: string, from: string, to: string): Promise<DiffEntry[]> {
  return buildDiffEntries(cwd, {
    nameStatus: [['diff', '--name-status', `${from}..${to}`]],
    numstat: ['diff', '--numstat', `${from}..${to}`],
    untracked: false,
    revision: to,
  })
}

/**
 * Old/new content for one entry, clipped to MAX_BYTES per side. `newRef` null
 * reads the working tree, falling back to HEAD for files absent on disk.
 */
export async function readEntryFile(
  cwd: string,
  oldRef: string,
  newRef: string | null,
  entry: DiffEntry
): Promise<DiffFile> {
  let oldValue = ''
  if (entry.status !== 'A' && entry.status !== '?') {
    oldValue = await git(cwd, ['show', `${oldRef}:${entry.path}`]).catch(() => '')
  }
  let newValue = ''
  if (entry.status !== 'D') {
    if (newRef) {
      newValue = await git(cwd, ['show', `${newRef}:${entry.path}`]).catch(() => '')
    } else {
      try {
        newValue = await fs.readFile(path.join(cwd, entry.path), 'utf8')
      } catch {
        newValue = await git(cwd, ['show', `HEAD:${entry.path}`]).catch(() => '')
      }
    }
  }
  const oldClip = clip(oldValue)
  const newClip = clip(newValue)
  return {
    ...entry,
    oldValue: oldClip.value,
    newValue: newClip.value,
    truncated: oldClip.truncated || newClip.truncated,
  }
}

function readDiffFile(worktreePath: string, diffBase: string, entry: DiffEntry): Promise<DiffFile> {
  return readEntryFile(worktreePath, diffBase, null, entry)
}

/**
 * Changed-file list for a worktree — metadata only, no blob content, so this is
 * cheap enough to poll. `opts.fetch` defaults to true (matching
 * getWorktreeDiff); pass false to stay entirely local and skip the network.
 */
export async function getWorktreeDiffEntries(
  worktreePath: string,
  baseBranch: string,
  opts?: { fetch?: boolean }
): Promise<DiffEntry[]> {
  if (opts?.fetch !== false) await fetchBase(worktreePath, baseBranch)
  const diffBase = await resolveDiffBase(worktreePath, await resolveBaseRef(worktreePath, baseBranch))
  return (await collectDiffEntries(worktreePath, diffBase)).slice(0, MAX_DIFF_FILES)
}

/**
 * Old/new content for a single changed file. Never fetches — the entry list owns
 * that. Returns null when `filePath` is not part of the current diff, so a stale
 * renderer request cannot read arbitrary files out of the worktree.
 */
export async function getWorktreeDiffFile(
  worktreePath: string,
  baseBranch: string,
  filePath: string
): Promise<DiffFile | null> {
  const diffBase = await resolveDiffBase(worktreePath, await resolveBaseRef(worktreePath, baseBranch))
  const entry = (await collectDiffEntries(worktreePath, diffBase)).find(
    (e) => e.path === filePath
  )
  return entry ? readDiffFile(worktreePath, diffBase, entry) : null
}

/**
 * Compute the set of changed files in a worktree relative to its base branch,
 * returning full old/new file contents suitable for a side-by-side diff viewer.
 * Backs the full-screen diff view; the sidebar file list uses
 * getWorktreeDiffEntries + getWorktreeDiffFile instead, so it never pays for
 * content it is not showing.
 */
export async function getWorktreeDiff(
  worktreePath: string,
  baseBranch: string
): Promise<DiffFile[]> {
  await fetchBase(worktreePath, baseBranch)
  const diffBase = await resolveDiffBase(worktreePath, await resolveBaseRef(worktreePath, baseBranch))
  const limited = (await collectDiffEntries(worktreePath, diffBase)).slice(
    0,
    MAX_DIFF_FILES
  )
  const files: DiffFile[] = []
  for (const entry of limited) {
    files.push(await readDiffFile(worktreePath, diffBase, entry))
  }
  return files
}

export interface FinalizeResult {
  committed: boolean
  pushed: boolean
  message: string
}

/** Stage everything, commit, and push the worktree's branch upstream. */
export async function commitAndPush(
  worktreePath: string,
  message: string
): Promise<FinalizeResult> {
  // Runtime-only files are kept out by `.git/info/exclude`.
  await git(worktreePath, ['add', '-A'])

  let committed = false
  try {
    await git(worktreePath, ['commit', '-m', message])
    committed = true
  } catch {
    // nothing to commit (working tree clean) — not an error
    committed = false
  }

  let pushed = false
  try {
    await git(worktreePath, ['push', '-u', 'origin', 'HEAD'])
    pushed = true
  } catch {
    pushed = false
  }

  return { committed, pushed, message }
}

/**
 * Cap on commits recorded in a task outcome. A branch with more than this is
 * one whose story the subject lines were never going to tell anyway.
 */
export const MAX_OUTCOME_COMMITS = 50

/** NUL-separated `git log` fields, so a subject containing the separator cannot split a record. */
const OUTCOME_LOG_FORMAT = '%h%x00%s'

/**
 * The branch's PR, shaped for storing on the card. Returns `{ pr }` so the
 * caller can spread it, or null when there is no PR, no `gh`, or no network —
 * none of which is an error worth failing a teardown over, and all of which
 * simply leave the card showing its commits and diff alone.
 *
 * Unlike getPrStatus this also pulls title and body, because the body is the
 * point: it is where the reasoning behind the change was written down, and it
 * becomes unreachable once the worktree gh needs is deleted.
 */
async function getOutcomePr(
  worktreePath: string
): Promise<{ pr: OutcomePr } | null> {
  try {
    const { stdout } = await pexec(
      'gh',
      ['pr', 'view', '--json', 'url,number,state,title,body'],
      { cwd: worktreePath, env: execEnv() }
    )
    const parsed = JSON.parse(stdout.toString().trim()) as OutcomePr
    if (!parsed?.url) return null
    return {
      pr: {
        number: parsed.number,
        state: parsed.state,
        url: parsed.url,
        title: parsed.title,
        ...(parsed.body?.trim() ? { body: parsed.body } : {}),
      },
    }
  } catch {
    return null
  }
}

/**
 * Snapshot what a task's branch changed, for keeping after the worktree is
 * gone. Deliberately offline: this runs while a task is being torn down, so it
 * must not block teardown on the network, and it compares against whatever base
 * ref is already local.
 *
 * Returns null when the branch changed nothing — a task that was completed
 * without ever diverging from its base has no outcome worth storing, and the
 * caller uses null to leave any earlier snapshot alone.
 */
export async function captureTaskOutcome(
  worktreePath: string,
  baseBranch: string
): Promise<TaskOutcome | null> {
  const baseRef = await resolveBaseRef(worktreePath, baseBranch)

  let commits: OutcomeCommit[] = []
  try {
    const log = await git(worktreePath, [
      'log',
      `--format=${OUTCOME_LOG_FORMAT}`,
      `--max-count=${MAX_OUTCOME_COMMITS}`,
      `${baseRef}..HEAD`,
    ])
    commits = log
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [sha, ...rest] = line.split('\0')
        return { sha, subject: rest.join('\0') }
      })
  } catch {
    // A base ref that cannot be resolved into a range leaves the commit list
    // empty; the file list below is still worth having.
  }

  let entries: DiffEntry[] = []
  try {
    entries = await collectDiffEntries(worktreePath, await resolveDiffBase(worktreePath, baseRef))
  } catch {
    // no diff readable — fall through and decide on commits alone
  }

  const files: OutcomeFile[] = entries.slice(0, MAX_DIFF_FILES).map((e) => ({
    path: e.path,
    status: e.status,
    additions: e.additions,
    deletions: e.deletions,
  }))

  if (commits.length === 0 && files.length === 0) return null

  return {
    commits,
    files,
    ...((await getOutcomePr(worktreePath)) ?? {}),
    // Totals cover every changed file, including those past the display cap.
    additions: entries.reduce((sum, e) => sum + e.additions, 0),
    deletions: entries.reduce((sum, e) => sum + e.deletions, 0),
    ...(entries.length > MAX_DIFF_FILES ? { truncated: true } : {}),
    capturedAt: Date.now(),
  }
}

/** The branch a worktree has checked out, or null when it is detached or unreadable. */
export async function checkedOutBranch(worktreePath: string): Promise<string | null> {
  try {
    const branch = await git(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD'])
    return branch && branch !== 'HEAD' ? branch : null
  } catch {
    return null
  }
}

export interface PrStatus {
  url: string
  number: number
  state: string
}

/**
 * Check whether a PR already exists for the current branch using the `gh` CLI.
 * Returns null when there is no PR or `gh` is not available.
 */
export async function getPrStatus(worktreePath: string, timeoutMs?: number): Promise<PrStatus | null> {
  try {
    const { stdout } = await pexec(
      'gh',
      ['pr', 'view', '--json', 'url,number,state'],
      // A lookup that outlives its caller must not keep the worktree open as a process's cwd.
      { cwd: worktreePath, env: execEnv(), ...(timeoutMs ? { timeout: timeoutMs } : {}) }
    )
    const parsed = JSON.parse(stdout.toString().trim()) as PrStatus
    if (parsed.url) return parsed
    return null
  } catch {
    return null
  }
}

/**
 * Build the GitHub compare URL for creating a new PR from this branch.
 * Parses the remote URL to derive the GitHub base URL, then appends
 * `/compare/<base>...<branch>?expand=1`.
 */
export async function getGithubCompareUrl(
  worktreePath: string,
  baseBranch: string
): Promise<string | null> {
  try {
    const remoteUrl = await git(worktreePath, ['remote', 'get-url', 'origin'])
    const branch = await git(worktreePath, ['rev-parse', '--abbrev-ref', 'HEAD'])

    const repo = parseGithubRepo(remoteUrl)
    if (!repo) return null
    return `https://github.com/${repo}/compare/${baseBranch}...${branch}?expand=1`
  } catch {
    return null
  }
}

/**
 * Commit message guidelines embedded from the internal engineering standard.
 * Format: [What] one-liner → [Why] motivation → [How] implementation list.
 */
const COMMIT_MESSAGE_GUIDELINES = `
Commit message format:

[What] <imperative, capitalized, concise title — e.g. "Fix project item RWD issue">

[Why] <one sentence explaining why this change was needed>

[How]
- <implementation detail 1>
- <implementation detail 2>

Rules:
- Use imperative tone in the title (Fix, Add, Refactor, Update), never past tense.
- Never skip [What], [Why], or [How].
- No vague reasons like "for update" or "just fixing stuff".
- Keep the [What] title concise and specific.
`.trim()

/**
 * Use the specified agent CLI to generate a commit message for the changes on
 * the feature branch compared to the base. Falls back gracefully when the CLI
 * is unavailable or non-zero exits.
 */
export async function generateCommitMessage(
  worktreePath: string,
  baseBranch: string,
  agentCli: string = 'claude'
): Promise<string> {
  const baseRef = await resolveBaseRef(worktreePath, baseBranch)

  const [diffStat, commits] = await Promise.all([
    git(worktreePath, ['diff', '--stat', `${baseRef}...HEAD`]).catch(() => ''),
    git(worktreePath, ['log', '--oneline', `${baseRef}...HEAD`]).catch(() => ''),
  ])

  if (!diffStat.trim() && !commits.trim()) {
    throw new Error('目前沒有相對於 base branch 的提交變更，無法產生 commit message。')
  }

  const prompt = [
    `You are a senior engineer. Generate a commit message following these guidelines:\n\n${COMMIT_MESSAGE_GUIDELINES}`,
    '',
    `Changed files summary:\n${diffStat || '(no stat)'}`,
    '',
    `Commits on this branch:\n${commits || '(none)'}`,
    '',
    'Output ONLY the commit message text, nothing else. Start directly with [What].',
  ].join('\n')

  // The model only sees the diff stat and commit titles, so the cheapest model
  // is enough. Codex's `-p` is `--profile` (it needs a value), not print mode,
  // so Codex runs `exec` with the prompt on stdin, as the Jev scout does.
  const cliArgs: Record<string, string[]> = {
    claude: ['-p', '--model', 'haiku'],
    codex: ['exec', '--model', 'gpt-5.6-luna', '--sandbox', 'read-only', '-'],
  }

  const flags = cliArgs[agentCli] ?? ['-p']
  const bin = agentCli

  const stdout = await runAgentPrint(bin, flags, prompt, { cwd: worktreePath })

  const result = stdout.trim()
  if (!result) throw new Error(`${agentCli} 回傳空的 commit message`)
  return result
}

export { git as runGit }
