/*
 * A member pack (docs/features/agent-team/spec.md D9): one JSON file with a
 * member's instruction, experience, versions and skills, to carry the member
 * to another machine. The page and `vibeflow agent export|import` read and
 * write the same file.
 */
import { randomUUID } from 'crypto'
import type { AgentSeat } from './store'
import { MAX_SEATS, seatLimitProblem } from './agent-crew'
import {
  commitVersion,
  contentProblem,
  memberDir,
  readProfile,
  readVersion,
  removeMemberFiles,
  restoreVersions,
  skillHasScripts,
  writeInstructions,
  type MemberVersion,
  type SkillFiles,
} from './agent-members'
import { guardSpecProblem, normalizeGuardSpec, writeGuards, type Guard, type GuardSpec } from './agent-guards'

export const BUNDLE_KIND = 'vibeflow-agents'
/** 2: members carry their guards (agent-team D21); a version-1 pack has none. */
export const BUNDLE_VERSION = 2
export const BUNDLE_MAX_BYTES = 5 * 1024 * 1024

export interface BundleMember {
  name: string
  instructions: string
  experience: string
  skills: Record<string, SkillFiles>
  versions: MemberVersion[]
  librarySkills: string[]
  maxConcurrent?: number
  guards: GuardSpec[]
}

export interface Bundle {
  kind: typeof BUNDLE_KIND
  schemaVersion: number
  exportedAt: number
  members: BundleMember[]
}

export interface MemberPreview {
  index: number
  name: string
  /** A free name for it here: its own, or 「名稱 (2)」 when taken. */
  suggestedName: string
  /** The member here with the same name, which an import may replace. */
  sameNameId?: string
  instructions: string
  experience: string
  skills: Array<{ name: string; files: number; hasScripts: boolean }>
  librarySkills: string[]
  guards: GuardSpec[]
  /** Library skills the pack names that this machine does not have. */
  missingLibrarySkills: string[]
  versions: number
}

export interface ImportPick {
  index: number
  name: string
  /** Replace this member's files instead of adding a new member. */
  replaceId?: string
}

function fail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code })
}

export function exportMembers(storeDir: string, seats: readonly AgentSeat[], at = Date.now()): string {
  const members: BundleMember[] = seats.map((seat) => {
    const profile = readProfile(storeDir, seat.id)
    return {
      name: seat.name,
      instructions: profile.instructions,
      experience: profile.experience,
      skills: Object.fromEntries(profile.skills.map((s) => [s.name, s.files])),
      versions: profile.versions.map((v) => readVersion(storeDir, seat.id, v.n)).filter((v): v is MemberVersion => v !== null),
      librarySkills: seat.librarySkills ?? [],
      ...(seat.maxConcurrent ? { maxConcurrent: seat.maxConcurrent } : {}),
      guards: profile.guards.map(normalizeGuardSpec),
    }
  })
  const bundle: Bundle = { kind: BUNDLE_KIND, schemaVersion: BUNDLE_VERSION, exportedAt: at, members }
  return `${JSON.stringify(bundle, null, 2)}\n`
}

function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every((x) => typeof x === 'string')
}

function checkVersion(v: unknown, where: string): MemberVersion {
  const version = v as MemberVersion
  if (!version || typeof version !== 'object' || !Number.isInteger(version.n) || version.n < 1 || typeof version.experience !== 'string'
    || !version.skills || typeof version.skills !== 'object' || !version.source || typeof version.source !== 'object'
    || typeof version.summary !== 'string' || !isStringArray(version.changedSkills)) {
    fail('INVALID_BUNDLE', `${where} 的版本格式錯誤`)
  }
  const problem = contentProblem(version.experience, version.skills)
  if (problem) fail('INVALID_BUNDLE', `${where} 的 v${version.n}：${problem}`)
  return { ...version, at: typeof version.at === 'number' ? version.at : 0 }
}

/** Read a pack and check every member in it; any problem refuses the whole file. */
export function parseBundle(text: string): Bundle {
  if (Buffer.byteLength(text) > BUNDLE_MAX_BYTES) fail('INVALID_BUNDLE', `成員包超過 ${BUNDLE_MAX_BYTES / 1024 / 1024} MB`)
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(text) as Record<string, unknown>
  } catch {
    fail('INVALID_BUNDLE', '這不是 JSON 檔')
  }
  if (!raw || raw.kind !== BUNDLE_KIND) fail('INVALID_BUNDLE', '這不是 VibeFlow 成員包')
  if (typeof raw.schemaVersion !== 'number' || raw.schemaVersion > BUNDLE_VERSION) {
    fail('BUNDLE_TOO_NEW', '成員包的格式比這版 VibeFlow 新，請先更新 VibeFlow')
  }
  if (!Array.isArray(raw.members) || raw.members.length === 0) fail('INVALID_BUNDLE', '成員包裡沒有成員')
  const members = (raw.members as unknown[]).map((m, i): BundleMember => {
    const where = `第 ${i + 1} 個成員`
    const member = m as Record<string, unknown>
    if (!member || typeof member.name !== 'string' || !member.name.trim()) fail('INVALID_BUNDLE', `${where} 沒有名稱`)
    if (typeof member.instructions !== 'string' || typeof member.experience !== 'string') fail('INVALID_BUNDLE', `${where} 的指示或經驗格式錯誤`)
    if (!member.skills || typeof member.skills !== 'object' || Array.isArray(member.skills)) fail('INVALID_BUNDLE', `${where} 的 skill 格式錯誤`)
    const skills = member.skills as Record<string, SkillFiles>
    const problem = contentProblem(member.experience, skills)
    if (problem) fail('INVALID_BUNDLE', `${where}「${member.name}」：${problem}`)
    const librarySkills = member.librarySkills ?? []
    if (!isStringArray(librarySkills)) fail('INVALID_BUNDLE', `${where} 的 Library skill 格式錯誤`)
    if (!Array.isArray(member.versions)) fail('INVALID_BUNDLE', `${where} 的版本格式錯誤`)
    const guards = member.guards ?? []
    if (!Array.isArray(guards)) fail('INVALID_BUNDLE', `${where} 的守則格式錯誤`)
    guards.forEach((g, j) => {
      const guardProblem = guardSpecProblem(g)
      if (guardProblem) fail('INVALID_BUNDLE', `${where}「${member.name}」的第 ${j + 1} 條守則：${guardProblem}`)
    })
    const limit = member.maxConcurrent
    return {
      name: member.name.trim(),
      instructions: member.instructions,
      experience: member.experience,
      skills,
      versions: member.versions.map((v) => checkVersion(v, `${where}「${member.name}」`)),
      librarySkills,
      ...(limit !== undefined && seatLimitProblem(limit) === null ? { maxConcurrent: limit as number } : {}),
      guards: (guards as GuardSpec[]).map(normalizeGuardSpec),
    }
  })
  return { kind: BUNDLE_KIND, schemaVersion: raw.schemaVersion as number, exportedAt: typeof raw.exportedAt === 'number' ? raw.exportedAt : 0, members }
}

export function freeName(name: string, taken: readonly string[]): string {
  const lower = new Set(taken.map((n) => n.trim().toLowerCase()))
  if (!lower.has(name.toLowerCase())) return name
  for (let i = 2; ; i++) {
    const candidate = `${name} (${i})`
    if (!lower.has(candidate.toLowerCase())) return candidate
  }
}

export function previewBundle(bundle: Bundle, seats: readonly AgentSeat[], librarySkillNames: readonly string[]): MemberPreview[] {
  const library = new Set(librarySkillNames)
  return bundle.members.map((m, index) => {
    const same = seats.find((s) => s.name.trim().toLowerCase() === m.name.toLowerCase())
    return {
      index,
      name: m.name,
      suggestedName: freeName(m.name, seats.map((s) => s.name)),
      ...(same ? { sameNameId: same.id } : {}),
      instructions: m.instructions,
      experience: m.experience,
      skills: Object.entries(m.skills).map(([name, files]) => ({ name, files: Object.keys(files).length, hasScripts: skillHasScripts(files) })),
      librarySkills: m.librarySkills,
      guards: m.guards,
      missingLibrarySkills: m.librarySkills.filter((n) => !library.has(n)),
      versions: m.versions.length,
    }
  })
}

/**
 * Write the picked members of a pack and return the member list to store.
 * `nameProblem` is the page's own name rule, so imports obey the same one.
 */
export function importMembers(
  storeDir: string,
  seats: readonly AgentSeat[],
  bundle: Bundle,
  picks: readonly ImportPick[],
  nameProblem: (name: string, seats: readonly AgentSeat[], exceptId?: string) => string | null,
  at = Date.now()
): { seats: AgentSeat[]; imported: AgentSeat[] } {
  let next = [...seats]
  const imported: AgentSeat[] = []
  const added = picks.filter((p) => !p.replaceId).length
  if (next.length + added > MAX_SEATS) fail('SEATS_FULL', `最多 ${MAX_SEATS} 個成員：目前 ${next.length} 個，最多再匯入 ${MAX_SEATS - next.length} 個`)
  for (const pick of picks) {
    const member = bundle.members[pick.index]
    if (!member) fail('INVALID_REQUEST', `成員包裡沒有第 ${pick.index + 1} 個成員`)
    const replacing = pick.replaceId ? next.find((s) => s.id === pick.replaceId) : undefined
    if (pick.replaceId && !replacing) fail('UNKNOWN_AGENT', `找不到要覆蓋的成員：${pick.replaceId}`)
    const problem = nameProblem(pick.name, next, replacing?.id)
    if (problem) fail('INVALID_NAME', problem)
    const seat: AgentSeat = replacing
      ? { ...replacing, name: pick.name.trim() }
      : { id: `agent_${randomUUID().slice(0, 8)}`, name: pick.name.trim(), createdAt: at }
    if (member.maxConcurrent) seat.maxConcurrent = member.maxConcurrent
    if (member.librarySkills.length) seat.librarySkills = member.librarySkills
    else delete seat.librarySkills
    delete seat.retro
    delete seat.seenVersion
    delete seat.pendingProposals
    removeMemberFiles(storeDir, seat.id)
    writeInstructions(storeDir, seat.id, member.instructions)
    if (member.guards.length) {
      writeGuards(memberDir(storeDir, seat.id), member.guards.map((g): Guard => ({ ...g, id: randomUUID().slice(0, 8), source: { kind: 'user' }, at })))
    }
    restoreVersions(storeDir, seat.id, member.versions)
    const { n } = commitVersion(storeDir, seat.id, { experience: member.experience, skills: member.skills, source: { kind: 'import' }, summary: '從成員包匯入', at })
    seat.version = n
    seat.seenVersion = n
    next = replacing ? next.map((s) => (s.id === seat.id ? seat : s)) : [...next, seat]
    imported.push(seat)
  }
  return { seats: next, imported }
}
