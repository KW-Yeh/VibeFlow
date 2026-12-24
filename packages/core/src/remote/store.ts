/*
 * What this computer remembers for 手機遠端, all under <userData>/remote: its own
 * files, so the board's store never holds a key and removing the folder removes
 * the feature.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createIdentity, exportIdentity, importIdentity, type Identity, type StoredIdentity } from './crypto'
import type { AuditEntry } from './gateway'
import type { PushPrefs } from './protocol'

export interface RemoteDevice {
  id: string
  name: string
  sign: string
  dh: string
  pairedAt: number
  lastSeenAt: number | null
  push?: { endpoint: string; p256dh: string; auth: string }
  prefs?: PushPrefs
}

/** The phone's name goes in with it: a revoked one is no longer on the list. */
export type StoredAudit = AuditEntry & { name: string }

export interface RemoteConfig {
  enabled: boolean
  url: string
  keepAwake: boolean
}

const AUDIT_KEPT = 2000

export function createRemoteStore(userDataDir: string) {
  const dir = path.join(userDataDir, 'remote')
  const at = (name: string) => path.join(dir, name)

  function read(name: string): string | null {
    try {
      return fs.readFileSync(at(name), 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw err
    }
  }

  function write(name: string, content: string): void {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const tmp = at(`${name}.${randomUUID()}.tmp`)
    try {
      fs.writeFileSync(tmp, content, { mode: 0o600, flag: 'wx' })
      fs.renameSync(tmp, at(name))
    } finally {
      fs.rmSync(tmp, { force: true })
    }
  }

  const json = <T>(name: string): T | null => {
    const found = read(name)
    return found === null ? null : (JSON.parse(found) as T)
  }

  return {
    async identity(): Promise<Identity> {
      const saved = json<StoredIdentity>('identity.json')
      if (saved) return importIdentity(saved)
      const made = await createIdentity(true)
      write('identity.json', JSON.stringify(await exportIdentity(made)))
      return made
    },
    config: (): RemoteConfig => ({ enabled: false, url: '', keepAwake: false, ...json<Partial<RemoteConfig>>('config.json') }),
    saveConfig: (config: RemoteConfig) => write('config.json', JSON.stringify(config)),
    code: (): string | null => read('registration-code')?.trim() || null,
    saveCode: (code: string) => write('registration-code', code),
    devices: (): RemoteDevice[] => json<RemoteDevice[]>('devices.json') ?? [],
    saveDevices: (devices: RemoteDevice[]) => write('devices.json', JSON.stringify(devices)),

    /** Newest first. A line cut short by a crash is skipped. */
    audit(): StoredAudit[] {
      return (read('audit.jsonl') ?? '').split('\n').flatMap((line) => {
        try {
          return line ? [JSON.parse(line) as StoredAudit] : []
        } catch {
          return []
        }
      }).slice(-AUDIT_KEPT).reverse()
    },
    addAudit(entry: StoredAudit): void {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
      fs.appendFileSync(at('audit.jsonl'), `${JSON.stringify(entry)}\n`, { mode: 0o600 })
      const lines = (read('audit.jsonl') ?? '').split('\n').filter(Boolean)
      if (lines.length > AUDIT_KEPT * 1.25) write('audit.jsonl', `${lines.slice(-AUDIT_KEPT).join('\n')}\n`)
    },
  }
}

export type RemoteStore = ReturnType<typeof createRemoteStore>
