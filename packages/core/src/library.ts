import { createHash } from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { getPlatform } from './platform'

/**
 * VibeFlow's own store of reusable skills, prompt snippets and scripts, so a
 * task's instructions do not depend on how the machine lays out `~/.claude`
 * and `~/.codex` — and so both agent CLIs receive the same enabled set. Lives
 * under `<userData>/library/`.
 */
export const LIBRARY_DIR = 'library'

export type LibraryKind = 'skill' | 'prompt' | 'script'

export const LIBRARY_KINDS: LibraryKind[] = ['skill', 'prompt', 'script']

/** Directory each kind is stored in, relative to the library root. */
const KIND_DIR: Record<LibraryKind, string> = {
  skill: 'skills',
  prompt: 'prompts',
  script: 'scripts',
}

export interface LibraryEntry {
  /** `<kind>/<name>` — stable across renames of nothing, so it needs no uuid. */
  key: string
  kind: LibraryKind
  name: string
  /** Absolute path of the entry: a directory for skills, a file otherwise. */
  path: string
  /** Skills read it from SKILL.md frontmatter; others carry what the user typed. */
  description?: string
  /** Where an imported entry came from, for display and re-import. */
  sourcePath?: string
  importedAt?: number
  /** Whether this entry is delivered to agents. */
  enabled: boolean
  /** Set for skills VibeFlow ships; see syncBuiltinSkills. */
  builtin?: {
    /** The files no longer match what VibeFlow installed. */
    modified: boolean
    /** Modified, and the shipped version moved on since — "restore" would update it. */
    updateAvailable: boolean
  }
  /** A same-name skill in the user's own `~/.claude/skills`; see `userSkillShadows`. */
  shadowedBy?: UserSkillShadow
}

/** Provenance + enablement. Disk decides what exists; this only annotates it. */
export interface IndexRecord {
  sourcePath?: string
  importedAt?: number
  enabled?: boolean
  description?: string
  /** Hash of the built-in version VibeFlow last installed. Present = built-in. */
  builtinHash?: string
  /** The user deleted this built-in; sync must not bring it back. */
  builtinDeleted?: boolean
}

export interface LibraryIndex {
  version: 1
  entries: Record<string, IndexRecord>
}

const INDEX_FILE = 'index.json'
const MAX_NAME_BYTES = 100

export interface LibraryPaths {
  root: string
  skills: string
  prompts: string
  scripts: string
  /** Generated claude plugin, passed to `--plugin-dir`. */
  plugin: string
  /** Generated CODEX_HOME, whose `skills/` is codex's only discovery root. */
  codexHome: string
}

export function libraryPaths(root: string): LibraryPaths {
  return {
    root,
    skills: path.join(root, KIND_DIR.skill),
    prompts: path.join(root, KIND_DIR.prompt),
    scripts: path.join(root, KIND_DIR.script),
    plugin: path.join(root, 'plugin'),
    codexHome: path.join(root, 'codex-home'),
  }
}

/**
 * The library root for the running app. The host registers its platform (and
 * so its data directory) at startup, so this must never be captured at import time.
 */
export async function libraryRoot(): Promise<string> {
  return path.join(getPlatform().userDataDir(), LIBRARY_DIR)
}

function truncateUtf8(value: string, maxBytes: number): string {
  let result = ''
  for (const character of value) {
    if (Buffer.byteLength(result + character) > maxBytes) break
    result += character
  }
  return result
}

/**
 * A name safe to use as a single path segment; the same filter applies to
 * every kind.
 */
export function safeLibraryName(name: string): string {
  const basename = name.replace(/\\/g, '/').split('/').pop() ?? ''
  const cleaned = truncateUtf8(
    basename.replace(/[\u0000-\u001f\u007f]/g, '').trim(),
    MAX_NAME_BYTES
  )
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'untitled'
}

export function entryKey(kind: LibraryKind, name: string): string {
  return `${kind}/${name}`
}

function indexPath(root: string): string {
  return path.join(root, INDEX_FILE)
}

/** The index as stored; `null` when the file exists but cannot be understood. */
function readIndexFile(root: string): LibraryIndex | null {
  let raw: string
  try {
    raw = fs.readFileSync(indexPath(root), 'utf8')
  } catch {
    return { version: 1, entries: {} }
  }
  try {
    const parsed = JSON.parse(raw) as unknown
    if (parsed && typeof parsed === 'object' && 'entries' in parsed) {
      const entries = (parsed as LibraryIndex).entries
      if (entries && typeof entries === 'object') return { version: 1, entries }
    }
  } catch {
    // Falls through to null.
  }
  return null
}

/** A corrupt index is read as empty, so the library still lists from disk. */
export function readIndex(root: string): LibraryIndex {
  return readIndexFile(root) ?? { version: 1, entries: {} }
}

/** True when an index file exists but cannot be parsed. */
export function indexIsCorrupt(root: string): boolean {
  return readIndexFile(root) === null
}

/**
 * Atomic (temp file + rename), so a crash mid-write cannot corrupt it. A
 * corrupt index is moved aside first rather than overwritten: it may hold
 * the user's disabled flags, and it is the only copy.
 */
export function writeIndex(root: string, index: LibraryIndex): void {
  fs.mkdirSync(root, { recursive: true })
  const file = indexPath(root)
  if (indexIsCorrupt(root)) fs.renameSync(file, `${file}.corrupt-${Date.now()}`)
  const tmp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(tmp, `${JSON.stringify(index, null, 2)}\n`)
  fs.renameSync(tmp, file)
}

/** Ensure the three kind directories exist so the UI has somewhere to write. */
export function ensureLibrary(root: string): LibraryPaths {
  const paths = libraryPaths(root)
  for (const kind of LIBRARY_KINDS) {
    fs.mkdirSync(path.join(root, KIND_DIR[kind]), { recursive: true })
  }
  return paths
}

/**
 * `description` from a SKILL.md's YAML frontmatter. Deliberately a line scan
 * rather than a YAML parse: the field is a single line in every skill both CLIs
 * accept, and a malformed file must degrade to "no description", never throw.
 */
export function readSkillDescription(skillMdPath: string): string | undefined {
  let content: string
  try {
    content = fs.readFileSync(skillMdPath, 'utf8')
  } catch {
    return undefined
  }
  const lines = content.split(/\r?\n/)
  if (lines[0]?.trim() !== '---') return undefined
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (line.trim() === '---') break
    const match = /^description:\s*(.+)$/.exec(line)
    if (match) return match[1].trim().replace(/^["']|["']$/g, '')
  }
  return undefined
}

/** Path of an entry on disk: a directory for skills, a file for the rest. */
export function entryPath(root: string, kind: LibraryKind, name: string): string {
  return path.join(root, KIND_DIR[kind], name)
}

/** Files a runtime drops into a skill that say nothing about its content. */
const HASH_IGNORED = new Set(['__pycache__', '.DS_Store'])

/**
 * Content hash of a skill directory: every file's relative path and bytes, in
 * path order. Line endings are not normalized — both sides of a comparison
 * are always on the same machine.
 */
export function hashSkillDir(dir: string): string {
  const files: string[] = []
  const walk = (rel: string) => {
    for (const dirent of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (HASH_IGNORED.has(dirent.name)) continue
      const child = rel ? `${rel}/${dirent.name}` : dirent.name
      if (fs.statSync(path.join(dir, child)).isDirectory()) walk(child)
      else files.push(child)
    }
  }
  walk('')
  const hash = createHash('sha256')
  for (const rel of files.sort()) {
    hash.update(rel).update('\0').update(fs.readFileSync(path.join(dir, rel))).update('\0')
  }
  return hash.digest('hex')
}

function builtinStatus(
  full: string,
  name: string,
  recorded: string,
  builtinDir: string | null
): NonNullable<LibraryEntry['builtin']> {
  try {
    const modified = hashSkillDir(full) !== recorded
    let updateAvailable = false
    if (modified && builtinDir) {
      const shipped = path.join(builtinDir, name)
      if (fs.existsSync(path.join(shipped, 'SKILL.md'))) {
        updateAvailable = hashSkillDir(shipped) !== recorded
      }
    }
    return { modified, updateAvailable }
  } catch {
    // An unreadable file or a dangling link the user added: it is no longer
    // what VibeFlow installed, and must not take the listing down with it.
    return { modified: true, updateAvailable: false }
  }
}

/**
 * Every entry present on disk, annotated from the index. Disk is authoritative:
 * an index record whose files are gone is ignored, so deleting a directory by
 * hand cannot leave a phantom entry in the UI.
 *
 * Built-in status is computed only when `builtinDir` is passed (null = this
 * install ships nothing), since it hashes every built-in.
 */
export function listLibrary(root: string, builtinDir?: string | null): LibraryEntry[] {
  const index = readIndex(root)
  const entries: LibraryEntry[] = []

  for (const kind of LIBRARY_KINDS) {
    const dir = path.join(root, KIND_DIR[kind])
    let dirents: fs.Dirent[]
    try {
      dirents = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const dirent of dirents) {
      if (dirent.name.startsWith('.')) continue
      const wantsDirectory = kind === 'skill'
      // A skill is a directory holding SKILL.md; prompts and scripts are files.
      // Symlinks resolve, so an imported-by-reference entry still lists.
      let stat: fs.Stats
      try {
        stat = fs.statSync(path.join(dir, dirent.name))
      } catch {
        continue
      }
      if (stat.isDirectory() !== wantsDirectory) continue

      const name = dirent.name
      const full = path.join(dir, name)
      if (wantsDirectory && !fs.existsSync(path.join(full, 'SKILL.md'))) continue

      const key = entryKey(kind, name)
      const record = index.entries[key] ?? {}
      entries.push({
        key,
        kind,
        name,
        path: full,
        description: wantsDirectory
          ? readSkillDescription(path.join(full, 'SKILL.md'))
          : record.description,
        sourcePath: record.sourcePath,
        importedAt: record.importedAt,
        enabled: record.enabled !== false,
        builtin:
          wantsDirectory && record.builtinHash && builtinDir !== undefined
            ? builtinStatus(full, name, record.builtinHash, builtinDir)
            : undefined,
      })
    }
  }

  return entries.sort((a, b) => a.key.localeCompare(b.key))
}

export function annotate(root: string, key: string, patch: Partial<IndexRecord>): void {
  const index = readIndex(root)
  index.entries[key] = { ...index.entries[key], ...patch }
  writeIndex(root, index)
}

/**
 * Copy an entry into the library. Import is a **snapshot**: later edits to the
 * source on disk do not propagate, which is what makes a task reproducible on
 * a machine laid out differently. `sourcePath` is kept only so the UI can offer
 * a re-import.
 */
export function importEntry(
  root: string,
  kind: LibraryKind,
  sourcePath: string
): LibraryEntry {
  ensureLibrary(root)
  const resolved = path.resolve(sourcePath)
  const stat = fs.statSync(resolved)

  if (kind === 'skill') {
    if (!stat.isDirectory()) throw new Error('skill 必須是含 SKILL.md 的目錄')
    if (!fs.existsSync(path.join(resolved, 'SKILL.md'))) {
      throw new Error('目錄內找不到 SKILL.md')
    }
  } else if (!stat.isFile()) {
    throw new Error(`${kind} 必須是單一檔案`)
  }

  const name = safeLibraryName(path.basename(resolved))
  const target = entryPath(root, kind, name)
  fs.rmSync(target, { recursive: true, force: true })
  fs.cpSync(resolved, target, { recursive: kind === 'skill', dereference: true })
  if (kind === 'script') fs.chmodSync(target, 0o755)

  // Imported files are the user's own: a built-in of the same name stops
  // being tracked, so sync never updates over the import.
  const key = entryKey(kind, name)
  const index = readIndex(root)
  const { builtinHash: _hash, builtinDeleted: _deleted, ...kept } = index.entries[key] ?? {}
  index.entries[key] = { ...kept, sourcePath: resolved, importedAt: Date.now(), enabled: true }
  writeIndex(root, index)
  return requireEntry(root, kind, name)
}

/** Create an entry from text typed in the UI rather than imported from disk. */
export function createEntry(
  root: string,
  kind: LibraryKind,
  rawName: string,
  content: string,
  description?: string
): LibraryEntry {
  ensureLibrary(root)
  const name = safeLibraryName(rawName)
  const target = entryPath(root, kind, name)
  if (fs.existsSync(target)) throw new Error(`已存在同名項目：${name}`)

  if (kind === 'skill') {
    fs.mkdirSync(target, { recursive: true })
    fs.writeFileSync(path.join(target, 'SKILL.md'), content)
  } else {
    fs.writeFileSync(target, content)
    if (kind === 'script') fs.chmodSync(target, 0o755)
  }
  annotate(root, entryKey(kind, name), {
    importedAt: Date.now(),
    enabled: true,
    description,
  })
  return requireEntry(root, kind, name)
}

export function setEntryDescription(
  root: string,
  kind: LibraryKind,
  name: string,
  description: string
): void {
  annotate(root, entryKey(kind, name), { description })
}

/** Overwrite an entry's text. Skills write SKILL.md; other kinds the file. */
export function updateEntry(
  root: string,
  kind: LibraryKind,
  name: string,
  content: string
): LibraryEntry {
  const target = entryPath(root, kind, name)
  if (!fs.existsSync(target)) throw new Error(`找不到項目：${name}`)
  fs.writeFileSync(kind === 'skill' ? path.join(target, 'SKILL.md') : target, content)
  return requireEntry(root, kind, name)
}

export function readEntryContent(
  root: string,
  kind: LibraryKind,
  name: string
): string {
  const target = entryPath(root, kind, name)
  return fs.readFileSync(kind === 'skill' ? path.join(target, 'SKILL.md') : target, 'utf8')
}

/** Forget a built-in's provenance but remember the user removed it. */
export function markBuiltinDeleted(root: string, key: string): void {
  const index = readIndex(root)
  index.entries[key] = { builtinDeleted: true }
  writeIndex(root, index)
}

export function deleteEntry(root: string, kind: LibraryKind, name: string): void {
  fs.rmSync(entryPath(root, kind, name), { recursive: true, force: true })
  const key = entryKey(kind, name)
  const record = readIndex(root).entries[key]
  if (record?.builtinHash || record?.builtinDeleted) {
    markBuiltinDeleted(root, key)
    return
  }
  const index = readIndex(root)
  delete index.entries[key]
  writeIndex(root, index)
}

export function setEntryEnabled(
  root: string,
  kind: LibraryKind,
  name: string,
  enabled: boolean
): void {
  annotate(root, entryKey(kind, name), { enabled })
}

function requireEntry(root: string, kind: LibraryKind, name: string): LibraryEntry {
  const found = listLibrary(root).find((e) => e.key === entryKey(kind, name))
  if (!found) throw new Error(`項目寫入後讀不回來：${kind}/${name}`)
  return found
}

/** Directory names holding a SKILL.md, or [] when the directory is absent. */
export function skillNamesIn(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => !d.name.startsWith('.'))
      .map((d) => d.name)
      .filter((name) => fs.existsSync(path.join(dir, name, 'SKILL.md')))
      .sort()
  } catch {
    return []
  }
}

/** Skills the user's own codex install discovers, so codex can be given parity. */
export function userCodexSkillsDir(home = os.homedir()): string {
  return path.join(home, '.codex', 'skills')
}

/** Skills committed to the project, discovered by claude and mirrored to codex. */
export function projectSkillsDir(worktreePath: string): string {
  return path.join(worktreePath, '.claude', 'skills')
}

/** Skills codex discovers by itself, whatever CODEX_HOME says. */
export function userAgentsSkillsDir(home = os.homedir()): string {
  return path.join(home, '.agents', 'skills')
}

/** Skills claude discovers from the user's own setup, e.g. a harness linked in. */
export function userClaudeSkillsDir(home = os.homedir()): string {
  return path.join(home, '.claude', 'skills')
}

/**
 * Files VibeFlow's own prompts rely on in a skill. A user's same-name skill
 * replaces the library's only when it has all of them.
 */
export const SKILL_CONTRACTS: Readonly<Record<string, readonly string[]>> = {
  // The night-shift brief tells the agent to follow work-mode's playbook for the task's kind.
  'work-mode': [
    'playbooks/bug-fix.md',
    'playbooks/feature.md',
    'playbooks/refactor.md',
    'playbooks/investigation.md',
    'playbooks/babysit-pr.md',
  ],
}

export interface UserSkillShadow {
  /** The user's skill directory that holds the same name. */
  path: string
  /** Contract files it lacks; empty = it replaces the library's copy. */
  missing: string[]
}

/** Library skill names that the user's own skills directory also holds. */
export function userSkillShadows(
  names: string[],
  userSkillsDir: string
): Map<string, UserSkillShadow> {
  const shadows = new Map<string, UserSkillShadow>()
  for (const name of names) {
    const dir = path.join(userSkillsDir, name)
    if (!fs.existsSync(path.join(dir, 'SKILL.md'))) continue
    const missing = (SKILL_CONTRACTS[name] ?? []).filter(
      (file) => !fs.existsSync(path.join(dir, file))
    )
    shadows.set(name, { path: dir, missing })
  }
  return shadows
}

/** `entries` with `shadowedBy` set on the skills the user's own directory also holds. */
export function withUserShadows(
  entries: LibraryEntry[],
  userSkillsDir = userClaudeSkillsDir()
): LibraryEntry[] {
  const shadows = userSkillShadows(
    entries.filter((e) => e.kind === 'skill').map((e) => e.name),
    userSkillsDir
  )
  return entries.map((e) => {
    const shadow = e.kind === 'skill' ? shadows.get(e.name) : undefined
    return shadow ? { ...e, shadowedBy: shadow } : e
  })
}


/** Rebuilt from `skills/` on every launch, so it is never hand-edited. */
const PLUGIN_MANIFEST_DIR = '.claude-plugin'

/**
 * Regenerate the claude plugin that `--plugin-dir` loads. Only the plugin's own
 * `skills/` tree is replaced: claude discovers the project's and the user's
 * skills by itself, so the plugin carries the library and nothing else — minus
 * the skills the user's own `~/.claude/skills` already provides (see
 * `SKILL_CONTRACTS`). Only the user's directory counts, not the project's: this
 * plugin directory is shared by every card, so it must not vary by project.
 */
export function buildPluginDir(
  root: string,
  userSkillsDir = userClaudeSkillsDir()
): { pluginDir: string; skills: string[]; shadowed: string[] } {
  const paths = libraryPaths(root)
  const candidates = listLibrary(root).filter((e) => e.kind === 'skill' && e.enabled)
  const shadows = userSkillShadows(
    candidates.map((e) => e.name),
    userSkillsDir
  )
  const replaced = (name: string) => shadows.get(name)?.missing.length === 0
  const enabled = candidates.filter((e) => !replaced(e.name))

  fs.rmSync(path.join(paths.plugin, 'skills'), { recursive: true, force: true })
  fs.mkdirSync(path.join(paths.plugin, PLUGIN_MANIFEST_DIR), { recursive: true })
  fs.mkdirSync(path.join(paths.plugin, 'skills'), { recursive: true })
  fs.writeFileSync(
    path.join(paths.plugin, PLUGIN_MANIFEST_DIR, 'plugin.json'),
    `${JSON.stringify(
      {
        name: 'vibeflow-library',
        version: '1.0.0',
        description: 'Skills delivered by VibeFlow for this task.',
      },
      null,
      2
    )}\n`
  )
  for (const entry of enabled) {
    fs.cpSync(entry.path, path.join(paths.plugin, 'skills', entry.name), {
      recursive: true,
      dereference: true,
    })
  }
  return {
    pluginDir: paths.plugin,
    skills: enabled.map((e) => e.name),
    shadowed: candidates.filter((e) => replaced(e.name)).map((e) => e.name),
  }
}

/**
 * Point `linkPath` at `target`: a symlink where the OS allows one, else the
 * closest thing that works. Windows refuses symlinks without Developer Mode
 * (EPERM), and skipping them there would leave codex logged out and without
 * the project's and user's skills. Neither fallback needs privilege: a
 * directory becomes a junction (the `'junction'` type is ignored off Windows),
 * a file a hard link on the same volume. The last resort is a copy — a
 * snapshot, which is enough since every launch rebuilds this home.
 */
function linkOrSkip(target: string, linkPath: string): boolean {
  if (!fs.existsSync(target)) return false
  const source = path.resolve(target) // junctions only take absolute targets
  const attempts = fs.statSync(source).isDirectory()
    ? [
        () => fs.symlinkSync(source, linkPath, 'junction'),
        () => fs.cpSync(source, linkPath, { recursive: true, dereference: true }),
      ]
    : [
        () => fs.symlinkSync(source, linkPath),
        () => fs.linkSync(source, linkPath),
        () => fs.copyFileSync(source, linkPath),
      ]
  for (const attempt of attempts) {
    try {
      fs.rmSync(linkPath, { recursive: true, force: true })
      attempt()
      return true
    } catch {
      // fall through to the next, less faithful, way of linking
    }
  }
  return false
}

/** A member's own CODEX_HOME: the library's home plus the member's skills (agent-team). */
export interface MemberCodexHome {
  codexHome: string
  skills: Array<{ name: string; dir: string }>
}

export interface CodexHomeResult {
  codexHome: string
  /** Skill names actually exposed, by the source that won. */
  project: string[]
  user: string[]
  library: string[]
  /** Names dropped because another source serves them. */
  shadowed: {
    name: string
    keptFrom: 'project' | 'user' | 'agents' | 'library'
    dropped: 'user' | 'library'
  }[]
}

/**
 * Regenerate the CODEX_HOME whose `skills/` is codex's only discovery root, so
 * codex ends up with the same skills claude discovers on its own: the project's
 * `.claude/skills`, the user's `~/.codex/skills`, and the library.
 *
 * Only `skills/` is rebuilt. `auth.json` and `config.toml` are linked back to
 * the real codex home — the first keeps the user logged in, the second keeps
 * their MCP servers, and dropping either silently degrades every codex task.
 * Everything else codex writes here (sessions, history) is left alone so
 * `codex resume` still finds prior work.
 *
 * On a name collision the closer source wins: project over user over library.
 * Codex reads `~/.agents/skills` on its own, so those are never linked here, but
 * they too replace a library skill. A user copy replaces a library skill only
 * when it meets `SKILL_CONTRACTS`; otherwise the library's copy takes the name.
 */
export function buildCodexHome(
  root: string,
  worktreePath?: string,
  userCodexHome = path.join(os.homedir(), '.codex'),
  userAgentsSkills = userAgentsSkillsDir(),
  member?: MemberCodexHome
): CodexHomeResult {
  const paths = libraryPaths(root)
  const codexHome = member?.codexHome ?? paths.codexHome
  const skillsDir = path.join(codexHome, 'skills')
  fs.rmSync(skillsDir, { recursive: true, force: true })
  fs.mkdirSync(skillsDir, { recursive: true })

  for (const file of ['auth.json', 'config.toml']) {
    linkOrSkip(path.join(userCodexHome, file), path.join(codexHome, file))
  }

  const result: CodexHomeResult = {
    codexHome,
    project: [],
    user: [],
    library: [],
    shadowed: [],
  }
  const claimed = new Map<string, 'project' | 'user'>()

  // A member's skills are what makes it that member, so they take their names first.
  for (const skill of member?.skills ?? []) {
    fs.cpSync(skill.dir, path.join(skillsDir, skill.name), { recursive: true, dereference: true })
    claimed.set(skill.name, 'project')
  }

  const projectDir = worktreePath ? projectSkillsDir(worktreePath) : undefined
  if (projectDir) {
    for (const name of skillNamesIn(projectDir)) {
      if (claimed.has(name)) continue
      if (linkOrSkip(path.join(projectDir, name), path.join(skillsDir, name))) {
        result.project.push(name)
        claimed.set(name, 'project')
      }
    }
  }

  const userDir = path.join(userCodexHome, 'skills')
  const library = listLibrary(root).filter((e) => e.kind === 'skill' && e.enabled)
  const libraryNames = library.map((e) => e.name)
  const userShadows = userSkillShadows(libraryNames, userDir)
  const agentsShadows = userSkillShadows(libraryNames, userAgentsSkills)
  const complete = (shadow: UserSkillShadow | undefined) => shadow?.missing.length === 0
  const libraryKeeps = new Set(
    libraryNames.filter(
      (name) =>
        !claimed.has(name) &&
        !complete(userShadows.get(name)) &&
        !complete(agentsShadows.get(name))
    )
  )

  for (const name of skillNamesIn(userDir)) {
    const owner = claimed.get(name)
    if (owner) {
      result.shadowed.push({ name, keptFrom: owner, dropped: 'user' })
      continue
    }
    if (libraryKeeps.has(name)) {
      result.shadowed.push({ name, keptFrom: 'library', dropped: 'user' })
      continue
    }
    if (linkOrSkip(path.join(userDir, name), path.join(skillsDir, name))) {
      result.user.push(name)
      claimed.set(name, 'user')
    }
  }

  for (const entry of library) {
    const owner =
      claimed.get(entry.name) ??
      (complete(agentsShadows.get(entry.name)) ? ('agents' as const) : undefined)
    if (owner) {
      result.shadowed.push({ name: entry.name, keptFrom: owner, dropped: 'library' })
      continue
    }
    fs.cpSync(entry.path, path.join(skillsDir, entry.name), {
      recursive: true,
      dereference: true,
    })
    result.library.push(entry.name)
  }

  return result
}

export interface LibraryScript {
  name: string
  path: string
  description?: string
}

export interface LibraryLaunchInfo {
  /** Passed to claude's `--plugin-dir`. */
  pluginDir: string
  /** Exported as CODEX_HOME for codex launches. */
  codexHome: string
  /** Granted to claude via `--add-dir` so scripts here are readable/runnable. */
  libraryDir: string
  scripts: LibraryScript[]
  /** Enabled prompt bodies, joined — folded into the launch's system prompt. */
  promptText: string
}

/**
 * Everything a launch needs from the library, with both delivery trees rebuilt
 * so an entry enabled a moment ago is present. Returns null when nothing is
 * enabled, letting callers skip every library flag entirely.
 */
export function libraryLaunchInfoAt(
  root: string,
  worktreePath?: string,
  userCodexHome?: string,
  userClaudeSkills?: string,
  userAgentsSkills?: string
): LibraryLaunchInfo | null {
  const entries = listLibrary(root).filter((e) => e.enabled)
  if (entries.length === 0) return null

  const { pluginDir } = buildPluginDir(root, userClaudeSkills)
  const { codexHome } = buildCodexHome(root, worktreePath, userCodexHome, userAgentsSkills)

  const scripts = entries
    .filter((e) => e.kind === 'script')
    .map((e) => ({ name: e.name, path: e.path, description: e.description }))

  const promptBodies = entries
    .filter((e) => e.kind === 'prompt')
    .map((e) => readEntryContent(root, 'prompt', e.name).trim())
    .filter(Boolean)

  const lines = [...promptBodies]
  if (scripts.length > 0) {
    lines.push(
      '可用的工具腳本（需要時自行執行，不需要就別跑）：',
      ...scripts.map((s) => `- ${s.path}${s.description ? ` — ${s.description}` : ''}`)
    )
  }

  return {
    pluginDir,
    codexHome,
    libraryDir: root,
    scripts,
    promptText: lines.join('\n\n'),
  }
}

/** `libraryLaunchInfoAt` against the running app's library root. */
export async function libraryLaunchInfo(
  worktreePath?: string
): Promise<LibraryLaunchInfo | null> {
  return libraryLaunchInfoAt(await libraryRoot(), worktreePath)
}
