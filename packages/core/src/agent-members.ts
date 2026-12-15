/*
 * A team member's own files (docs/features/agent-team/spec.md):
 *
 *   <storeDir>/agents/<id>/instructions.md   the person's instruction
 *   <storeDir>/agents/<id>/experience.md     what the member learned
 *   <storeDir>/agents/<id>/skills/<name>/    its own skills
 *   <storeDir>/agents/<id>/versions/<n>.json one snapshot per experience change
 *
 * The store only lists members; everything long or versioned lives here, so
 * exporting a member is reading this folder.
 */
import fs from 'fs'
import path from 'path'
import { readGuards, readProposals, type Guard, type Proposal } from './agent-guards'

/** Experience is folded into every launch's system prompt, so it stays short. */
export const EXPERIENCE_MAX = 4000
/** What a retro or tidy may leave behind (D20); EXPERIENCE_MAX still bounds what a person saves. */
export const RETRO_EXPERIENCE_MAX = 1500
/** Versions a member keeps on disk; older ones are deleted (agent-team D30). */
export const VERSIONS_KEPT = 5
export const SKILL_COUNT_MAX = 10
/** Past this an instruction still saves, the page just warns. */
export const INSTRUCTIONS_WARN = 4000
export const SKILL_FILE_MAX = 256 * 1024

export type MemberVersionSource =
  | { kind: 'retro'; taskId: string; title: string }
  | { kind: 'user' }
  | { kind: 'rollback'; from: number }
  | { kind: 'import' }
  | { kind: 'tidy' }

/** A skill as files: relative path → text. `SKILL.md` is always there. */
export type SkillFiles = Record<string, string>

export interface MemberVersion {
  n: number
  at: number
  source: MemberVersionSource
  summary: string
  experience: string
  skills: Record<string, SkillFiles>
  /** Skills this version added, changed or removed. */
  changedSkills: string[]
  /** A retro's or tidy's changes, each with its reason; absent before D18. */
  changes?: RetroChangeRecord[]
  /** Proposals the retro made that did not fit in the pending list. */
  droppedProposals?: number
}

/** One change a retro made, as the growth log shows it (a skill's content is in the version itself). */
export type RetroChangeRecord =
  | { op: 'addEntry'; text: string; reason: string }
  | { op: 'editEntry'; from: string; text: string; reason: string }
  | { op: 'removeEntry'; from: string; reason: string }
  | { op: 'saveSkill'; name: string; reason: string }
  | { op: 'removeSkill'; name: string; reason: string }
  | { op: 'mergeIntoSkill'; name: string; entries: string[]; skills: string[]; reason: string }

export type MemberVersionMeta = Omit<MemberVersion, 'experience' | 'skills'>

export interface MemberSkill {
  name: string
  files: SkillFiles
  /** What last changed it; absent = it predates every version. */
  by?: MemberVersionSource['kind']
}

export interface MemberProfile {
  instructions: string
  experience: string
  /** Newest version number; 0 = none yet. */
  version: number
  skills: MemberSkill[]
  versions: MemberVersionMeta[]
  guards: Guard[]
  /** Proposals waiting for the person (D22). */
  proposals: Proposal[]
  /** False while a Codex card only reads the guards in its prompt (D27). */
  codexEnforced: boolean
}

export function memberDir(storeDir: string, memberId: string): string {
  if (!/^agent_[A-Za-z0-9-]+$/.test(memberId)) throw new Error(`invalid member id: ${memberId}`)
  return path.join(storeDir, 'agents', memberId)
}

function readText(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return ''
  }
}

function writeText(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, file)
}

export function textLength(text: string): number {
  return [...text].length
}

export function memberSkillNameProblem(name: unknown): string | null {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) {
    return 'skill 名稱只能用小寫英文、數字和連字號，最多 64 字'
  }
  return null
}

/** Why a skill's files cannot be kept, or null. */
export function skillFilesProblem(files: unknown): string | null {
  if (!files || typeof files !== 'object' || Array.isArray(files)) return 'skill 內容格式錯誤'
  const entries = Object.entries(files as Record<string, unknown>)
  if (!entries.some(([rel]) => rel === 'SKILL.md')) return 'skill 缺少 SKILL.md'
  for (const [rel, text] of entries) {
    if (typeof text !== 'string') return `${rel} 不是文字檔`
    const parts = rel.split('/')
    if (!rel || rel.startsWith('/') || rel.includes('\\') || parts.some((p) => !p || p === '.' || p === '..')) {
      return `不允許的檔案路徑：${rel}`
    }
    if (Buffer.byteLength(text) > SKILL_FILE_MAX) return `${rel} 超過 ${SKILL_FILE_MAX / 1024} KB`
  }
  const head = /^---\n([\s\S]*?)\n---/.exec((files as SkillFiles)['SKILL.md'].replace(/\r\n/g, '\n'))
  if (!head || !/^name:\s*\S/m.test(head[1]) || !/^description:\s*\S/m.test(head[1])) {
    return 'SKILL.md 開頭要有含 name 與 description 的 frontmatter'
  }
  return null
}

/** True when a skill carries anything besides Markdown: scripts the agent could run. */
export function skillHasScripts(files: SkillFiles): boolean {
  return Object.keys(files).some((rel) => !rel.toLowerCase().endsWith('.md'))
}

function listFilesUnder(root: string, rel = ''): string[] {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true })
  } catch {
    return []
  }
  return entries.flatMap((e) => {
    const child = rel ? `${rel}/${e.name}` : e.name
    if (e.isDirectory()) return listFilesUnder(root, child)
    return e.isFile() ? [child] : []
  })
}

export function readSkills(storeDir: string, memberId: string): Record<string, SkillFiles> {
  const root = path.join(memberDir(storeDir, memberId), 'skills')
  const out: Record<string, SkillFiles> = {}
  let names: string[]
  try {
    names = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort()
  } catch {
    return out
  }
  for (const name of names) {
    const files: SkillFiles = {}
    for (const rel of listFilesUnder(path.join(root, name)).sort()) files[rel] = readText(path.join(root, name, rel))
    out[name] = files
  }
  return out
}

function writeSkills(storeDir: string, memberId: string, skills: Record<string, SkillFiles>): void {
  const root = path.join(memberDir(storeDir, memberId), 'skills')
  const tmp = `${root}.${process.pid}.${Date.now()}.tmp`
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.mkdirSync(tmp, { recursive: true })
  for (const [name, files] of Object.entries(skills)) {
    for (const [rel, text] of Object.entries(files)) {
      const file = path.join(tmp, name, ...rel.split('/'))
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, text)
    }
  }
  fs.rmSync(root, { recursive: true, force: true })
  fs.renameSync(tmp, root)
}

export function readInstructions(storeDir: string, memberId: string): string {
  return readText(path.join(memberDir(storeDir, memberId), 'instructions.md'))
}

export function writeInstructions(storeDir: string, memberId: string, text: string): void {
  writeText(path.join(memberDir(storeDir, memberId), 'instructions.md'), text)
}

export function readExperience(storeDir: string, memberId: string): string {
  return readText(path.join(memberDir(storeDir, memberId), 'experience.md'))
}

function versionsDir(storeDir: string, memberId: string): string {
  return path.join(memberDir(storeDir, memberId), 'versions')
}

export function listVersions(storeDir: string, memberId: string): MemberVersionMeta[] {
  let files: string[]
  try {
    files = fs.readdirSync(versionsDir(storeDir, memberId)).filter((f) => /^\d+\.json$/.test(f))
  } catch {
    return []
  }
  return files
    .map((f) => readVersion(storeDir, memberId, Number(f.slice(0, -5))))
    .filter((v): v is MemberVersion => v !== null)
    .sort((a, b) => a.n - b.n)
    .map(({ experience: _e, skills: _s, ...meta }) => meta)
}

export function readVersion(storeDir: string, memberId: string, n: number): MemberVersion | null {
  if (!Number.isInteger(n) || n < 1) return null
  try {
    return JSON.parse(fs.readFileSync(path.join(versionsDir(storeDir, memberId), `${n}.json`), 'utf8')) as MemberVersion
  } catch {
    return null
  }
}

export function currentVersion(storeDir: string, memberId: string): number {
  const versions = listVersions(storeDir, memberId)
  return versions.length ? versions[versions.length - 1].n : 0
}

/** Skill names whose files differ between two sets. */
export function changedSkillNames(before: Record<string, SkillFiles>, after: Record<string, SkillFiles>): string[] {
  const names = new Set([...Object.keys(before), ...Object.keys(after)])
  return [...names].filter((n) => JSON.stringify(before[n] ?? null) !== JSON.stringify(after[n] ?? null)).sort()
}

export interface CommitInput {
  experience: string
  skills: Record<string, SkillFiles>
  source: MemberVersionSource
  summary: string
  at?: number
  changes?: RetroChangeRecord[]
  droppedProposals?: number
}

/** Experience entries: one per non-empty line. */
export function experienceEntries(experience: string): string[] {
  return experience.split('\n').map((line) => line.trim()).filter(Boolean)
}

/** An entry without its list marker, for comparing what a retro quotes with what is there. */
export function entryKey(entry: string): string {
  return entry.trim().replace(/^[-*]\s+/, '').trim()
}

/** Why an experience/skills pair cannot be written, or null. */
export function contentProblem(experience: string, skills: Record<string, SkillFiles>): string | null {
  if (textLength(experience) > EXPERIENCE_MAX) return `經驗超過 ${EXPERIENCE_MAX} 字`
  for (const [name, files] of Object.entries(skills)) {
    const problem = memberSkillNameProblem(name) ?? skillFilesProblem(files)
    if (problem) return `skill ${name}：${problem}`
  }
  return null
}

/**
 * Make `experience` and `skills` the member's current ones and record them as
 * a new version. Callers serialize commits for one member.
 */
export function commitVersion(storeDir: string, memberId: string, input: CommitInput): MemberVersion {
  const problem = contentProblem(input.experience, input.skills)
  if (problem) throw new Error(problem)
  const before = readSkills(storeDir, memberId)
  const version: MemberVersion = {
    n: currentVersion(storeDir, memberId) + 1,
    at: input.at ?? Date.now(),
    source: input.source,
    summary: input.summary,
    experience: input.experience,
    skills: input.skills,
    changedSkills: changedSkillNames(before, input.skills),
    ...(input.changes ? { changes: input.changes } : {}),
    ...(input.droppedProposals ? { droppedProposals: input.droppedProposals } : {}),
  }
  writeText(path.join(versionsDir(storeDir, memberId), `${version.n}.json`), `${JSON.stringify(version, null, 2)}\n`)
  writeText(path.join(memberDir(storeDir, memberId), 'experience.md'), input.experience)
  writeSkills(storeDir, memberId, input.skills)
  pruneVersions(storeDir, memberId)
  return version
}

/** Delete all but the newest `VERSIONS_KEPT` versions; numbers are never reused. */
export function pruneVersions(storeDir: string, memberId: string): void {
  let files: string[]
  try {
    files = fs.readdirSync(versionsDir(storeDir, memberId)).filter((f) => /^\d+\.json$/.test(f))
  } catch {
    return
  }
  const numbers = files.map((f) => Number(f.slice(0, -5))).sort((a, b) => b - a)
  for (const n of numbers.slice(VERSIONS_KEPT)) fs.rmSync(path.join(versionsDir(storeDir, memberId), `${n}.json`), { force: true })
}

/** Write a member's past versions as they were, numbered 1… in their order. */
export function restoreVersions(storeDir: string, memberId: string, versions: readonly MemberVersion[]): void {
  fs.rmSync(versionsDir(storeDir, memberId), { recursive: true, force: true })
  ;[...versions].sort((a, b) => a.n - b.n).forEach((v, i) => {
    writeText(path.join(versionsDir(storeDir, memberId), `${i + 1}.json`), `${JSON.stringify({ ...v, n: i + 1 }, null, 2)}\n`)
  })
}

export function readProfile(storeDir: string, memberId: string): MemberProfile {
  const versions = listVersions(storeDir, memberId)
  const skills = readSkills(storeDir, memberId)
  const lastBy = (name: string) => [...versions].reverse().find((v) => v.changedSkills.includes(name))?.source.kind
  return {
    instructions: readInstructions(storeDir, memberId),
    experience: readExperience(storeDir, memberId),
    version: versions.length ? versions[versions.length - 1].n : 0,
    skills: Object.entries(skills).map(([name, files]) => {
      const by = lastBy(name)
      return { name, files, ...(by ? { by } : {}) }
    }),
    versions,
    guards: readGuards(memberDir(storeDir, memberId)),
    proposals: readProposals(memberDir(storeDir, memberId)).pending,
    codexEnforced: false,
  }
}

export function removeMemberFiles(storeDir: string, memberId: string): void {
  fs.rmSync(memberDir(storeDir, memberId), { recursive: true, force: true })
}

export interface DeliveredSkill {
  name: string
  dir: string
}

/** The member's own skills, as folders to deliver. */
export function memberSkillDirs(storeDir: string, memberId: string): DeliveredSkill[] {
  return Object.keys(readSkills(storeDir, memberId)).map((name) => ({
    name,
    dir: path.join(memberDir(storeDir, memberId), 'skills', name),
  }))
}

/**
 * The session-only claude plugin that carries a member's skills, next to the
 * library's shared one. Rebuilt only when its skills changed, so two of the
 * member's cards starting together do not pull it from under each other.
 */
export function buildMemberPlugin(storeDir: string, memberId: string, skills: DeliveredSkill[], extraFiles: Record<string, string> = {}): string {
  const dir = path.join(memberDir(storeDir, memberId), 'plugin')
  const signature = JSON.stringify([
    skills.map((s) => [s.name, listFilesUnder(s.dir).sort().map((rel) => [rel, readText(path.join(s.dir, rel))])]),
    Object.entries(extraFiles).sort(([a], [b]) => a.localeCompare(b)),
  ])
  if (readText(path.join(dir, '.signature')) === signature) return dir
  const tmp = `${dir}.${process.pid}.${Date.now()}.tmp`
  fs.rmSync(tmp, { recursive: true, force: true })
  fs.mkdirSync(path.join(tmp, '.claude-plugin'), { recursive: true })
  fs.mkdirSync(path.join(tmp, 'skills'), { recursive: true })
  fs.writeFileSync(path.join(tmp, '.claude-plugin', 'plugin.json'), `${JSON.stringify({
    name: `vibeflow-member-${memberId.replace(/^agent_/, '').toLowerCase()}`,
    version: '1.0.0',
    description: 'Skills of the VibeFlow team member this card belongs to.',
  }, null, 2)}\n`)
  for (const skill of skills) fs.cpSync(skill.dir, path.join(tmp, 'skills', skill.name), { recursive: true, dereference: true })
  for (const [rel, text] of Object.entries(extraFiles)) {
    const file = path.join(tmp, ...rel.split('/'))
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  fs.writeFileSync(path.join(tmp, '.signature'), signature)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.renameSync(tmp, dir)
  return dir
}
