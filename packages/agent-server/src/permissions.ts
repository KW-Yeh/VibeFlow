/*
 * 允許這個目標之後的同類動作: what counts as the same kind. Narrow on purpose:
 * one plain command by its program and subcommand, one folder for files,
 * anything else only when it is exactly the same.
 */
import path from 'node:path'
import type { PermissionAsk } from './executors/types'

/** Any of these can join a second command to an allowed one. */
const JOINS = /[|&;<>$`\n\r(){}\\!*?~#]/

export function grantFor(ask: PermissionAsk): { key: string; scope: string } {
  if (ask.command !== undefined) {
    const wrapped = /^\/bin\/(?:ba|z)?sh -lc '([^']*)'$/.exec(ask.command)
    const command = (wrapped?.[1] ?? ask.command).trim()
    const [program, sub] = command.split(/\s+/)
    if (!JOINS.test(command) && /^[\w.-]+$/.test(program) && sub && /^[a-z][\w:-]*$/.test(sub)) return { key: `command:${program} ${sub}`, scope: `以「${program} ${sub}」開頭的單一指令` }
    return { key: `exact:${command}`, scope: '完全相同的指令' }
  }
  if (ask.path && path.isAbsolute(ask.path)) {
    const dir = path.dirname(path.normalize(ask.path))
    return { key: `files:${ask.tool}:${dir}`, scope: `用 ${ask.tool} 寫入 ${dir} 這一層的檔案` }
  }
  return { key: `exact:${ask.tool}:${ask.text}`, scope: '完全相同的動作' }
}
