/* The two layers of memory: every change kept as a version, and no secrets in any. */
import fs from 'node:fs'
import path from 'node:path'
import { readText, type Paths } from './files'
import { writeDurable } from './store'
import { LIMITS, type MemoryVersion, type ServerAgent } from './types'

export const NEW_MEMORY = '# 記憶\n\n（還沒有內容）\n'
/** The person's own preferences; ids of agents never look like this. */
export const USER = 'user'

const SECRETS: readonly RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk|pk|rk)[-_](?:ant|proj|live|test)?[-_]?[A-Za-z0-9_-]{20,}/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}|\bgithub_pat_[A-Za-z0-9_]{30,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{35}/,
  /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
  /(?:password|passwd|secret|api[_-]?key|token|密碼|金鑰)\s*(?:是|為|[:=：])\s*["'`]?(?=[^\s"'`]*\d)[^\s"'`，。]{8,}/i,
]

export const holdsSecret = (text: string): boolean => SECRETS.some((re) => re.test(text))

export function createMemory(paths: Paths, now: () => number) {
  const fileOf = (owner: ServerAgent | typeof USER) => (owner === USER ? paths.user : paths.memory(owner))
  const folderOf = (owner: ServerAgent | typeof USER) => paths.history(owner === USER ? USER : owner.id)

  function versions(owner: ServerAgent | typeof USER): MemoryVersion[] {
    const dir = folderOf(owner)
    return (fs.existsSync(dir) ? fs.readdirSync(dir) : []).flatMap((name): MemoryVersion[] => {
      const m = /^(\d+)-(\d+)-(person|agent|proposal|start)\.md$/.exec(name)
      return m ? [{ version: Number(m[1]), at: Number(m[2]), by: m[3] as MemoryVersion['by'] }] : []
    }).sort((a, b) => b.version - a.version)
  }

  const nameOf = (v: MemoryVersion) => `${v.version}-${v.at}-${v.by}.md`

  function readVersion(owner: ServerAgent | typeof USER, version: number): string {
    const v = versions(owner).find((x) => x.version === version)
    if (!v) throw Object.assign(new Error('找不到這個版本'), { code: 'INVALID_REQUEST' })
    return fs.readFileSync(path.join(folderOf(owner), nameOf(v)), 'utf8')
  }

  /** Keeps the file as it is as a version, when it is not the last one already. */
  function keep(owner: ServerAgent | typeof USER, by: MemoryVersion['by']): number {
    const all = versions(owner)
    const text = readText(fileOf(owner))
    if (all[0] ? readVersion(owner, all[0].version) === text : !text) return all[0]?.version ?? 0
    const made = { version: (all[0]?.version ?? 0) + 1, at: now(), by }
    writeDurable(path.join(folderOf(owner), nameOf(made)), text)
    for (const old of all.slice(LIMITS.versions - 1)) fs.rmSync(path.join(folderOf(owner), nameOf(old)), { force: true })
    return made.version
  }

  function write(owner: ServerAgent | typeof USER, text: string, by: MemoryVersion['by']): void {
    if (text.length > LIMITS.memory) throw Object.assign(new Error(`記憶最多 ${LIMITS.memory} 字`), { code: 'INVALID_REQUEST' })
    if (holdsSecret(text)) throw Object.assign(new Error('內容看起來有密碼或金鑰，記憶不能存這些'), { code: 'SECRET' })
    // What an agent changed since is a version too, before it is written over.
    keep(owner, 'agent')
    writeDurable(fileOf(owner), text)
    keep(owner, by)
  }

  return {
    versions, readVersion, write, keep,
    read: (owner: ServerAgent | typeof USER) => readText(fileOf(owner)),
    latest: (owner: ServerAgent | typeof USER) => versions(owner)[0]?.version ?? 0,
    append(owner: ServerAgent | typeof USER, line: string): void {
      const text = readText(fileOf(owner)).replace('（還沒有內容）\n', '')
      write(owner, `${text.trimEnd() || (owner === USER ? '# 使用者的偏好' : '# 記憶')}\n\n- ${line.replace(/\s*\n\s*/g, '\n  ')}\n`, 'proposal')
    },
    /** After an agent ran: its changes become a version, or are taken back. Answers why. */
    settle(owner: ServerAgent): string | null {
      const text = readText(fileOf(owner))
      const last = versions(owner)[0]
      const before = last ? readVersion(owner, last.version) : ''
      if (text === before) return null
      const why = holdsSecret(text) && !holdsSecret(before) ? '內容看起來有密碼或金鑰' : text.length > LIMITS.memory ? `超過 ${LIMITS.memory} 字` : null
      if (why) writeDurable(fileOf(owner), before || NEW_MEMORY)
      else keep(owner, 'agent')
      return why
    },
    forget: (id: string) => fs.rmSync(paths.history(id), { recursive: true, force: true }),
  }
}
export type Memory = ReturnType<typeof createMemory>
