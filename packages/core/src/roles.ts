/*
 * The shipped texts of the factory's roles, out of `builtin-roles/`. An
 * install without the folder has none: a session then gets its task alone.
 */
import fs from 'node:fs'
import path from 'node:path'
import { ROLE_IDS, ROLE_LABELS, ROLE_METHODS, type MethodId, type RoleId } from './canvas-roles'
import { getPlatform } from './platform'

function read(dir: string | null, name: string): string {
  if (!dir) return ''
  try {
    return fs.readFileSync(path.join(dir, name), 'utf8').trim()
  } catch {
    return ''
  }
}

const rolesDir = () => getPlatform().builtinRolesDir?.() ?? null

/** What a session is told about its role: the duty, how the work is done, and what the person added. */
export function roleText(role: RoleId, methods: readonly MethodId[] = [], extra?: string, dir: string | null = rolesDir()): string {
  const duty = read(dir, `${role}.md`)
  const parts = [duty, ...methods.map((m) => read(dir, path.join('methods', `${m}.md`))), extra?.trim() ? `## 使用者對這個角色的補充\n\n${extra.trim()}` : ''].filter(Boolean)
  return parts.length ? [`## 你的角色：${ROLE_LABELS[role]}`, ...parts].join('\n\n') : ''
}

/** How the habitat's agents split what was agreed in a room; no role of the factory uses it. */
export const assigningMethod = (dir: string | null = rolesDir()): string => read(dir, path.join('methods', 'assigning.md'))

export interface RoleDoc {
  id: RoleId
  text: string
}

/** Everything shipped for each role, for the person to read. */
export function roleDocs(dir: string | null = rolesDir()): { roles: RoleDoc[]; sources: string } {
  return {
    roles: ROLE_IDS.map((id) => ({ id, text: [read(dir, `${id}.md`), ...ROLE_METHODS[id].map((m) => read(dir, path.join('methods', `${m}.md`)))].filter(Boolean).join('\n\n') })),
    sources: read(dir, 'SOURCES.md'),
  }
}
