/*
 * What this computer remembers for 手機遠端, all under <userData>/remote: its own
 * files, so the board's store never holds a key and removing the folder removes
 * the feature.
 */
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { renameWithRetry } from '../json-store'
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

/** What the settings page shows; the file goes back further. */
const AUDIT_SHOWN = 2000
const AUDIT_KEPT = 20_000
const AUDIT_BYTES = 8_000_000

/**
 * Only this account may read the folder. Windows ignores file modes, and a
 * folder under %APPDATA% may be readable by others: the accounts Codex runs its
 * sandbox under, for one.
 */
function ownerOnly(dir: string): void {
  if (process.platform !== 'win32') return fs.chmodSync(dir, 0o700)
  const tool = (name: string, args: string[]) => execFileSync(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name), args, { encoding: 'utf8', windowsHide: true, timeout: 15_000 })
  // By SID: names differ between languages and domains.
  const sid = /S-1-[\d-]+/.exec(tool('whoami.exe', ['/user', '/fo', 'csv', '/nh']))?.[0]
  if (!sid) throw new Error('no account id')
  tool('icacls.exe', [dir, '/inheritance:r', '/grant:r', `*${sid}:(OI)(CI)F`, '*S-1-5-18:(OI)(CI)F', '/q'])
}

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

  let ready = false
  /** Before the first write of a run: no key is ever saved where others can read it. */
  function prepare(): void {
    if (ready && fs.existsSync(dir)) return
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    try {
      ownerOnly(dir)
    } catch (err) {
      throw new Error(`沒辦法把手機遠端的資料夾設成只有你能讀取，所以沒有儲存：${dir}（${(err as Error).message.slice(0, 200)}）`)
    }
    ready = true
  }

  function write(name: string, content: string): void {
    prepare()
    const tmp = at(`${name}.${randomUUID()}.tmp`)
    try {
      fs.writeFileSync(tmp, content, { mode: 0o600, flag: 'wx' })
      renameWithRetry(tmp, at(name))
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
      if (saved) {
        prepare()
        return importIdentity(saved)
      }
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
      }).slice(-AUDIT_SHOWN).reverse()
    },
    addAudit(entry: StoredAudit): void {
      prepare()
      fs.appendFileSync(at('audit.jsonl'), `${JSON.stringify(entry)}\n`, { mode: 0o600 })
      if (fs.statSync(at('audit.jsonl')).size < AUDIT_BYTES) return
      const lines = (read('audit.jsonl') ?? '').split('\n').filter(Boolean)
      write('audit.jsonl', `${lines.slice(-AUDIT_KEPT).join('\n')}\n`)
    },
  }
}

export type RemoteStore = ReturnType<typeof createRemoteStore>
