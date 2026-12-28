/*
 * The habitat keeps its own file next to the board's (`<store>/habitat-state.json`)
 * and its folders under `<store>/habitat/` (docs/features/agent-habitat, D5).
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import type { HabitatState } from './habitat'
import { JsonStore, renameWithRetry } from './json-store'
import { getPlatform } from './platform'

let store: JsonStore<HabitatState> | null = null
let storeDir: string | null = null

/** Built lazily, like getStore(): the host registers its data directory first. */
export function getHabitatStore(): JsonStore<HabitatState> {
  const dir = getPlatform().userDataDir()
  if (!store || storeDir !== dir) {
    store = new JsonStore<HabitatState>({ name: 'habitat-state', defaults: { version: 1, agents: [], themes: [], rooms: [], activeTheme: 'farm', looks: {} } })
    storeDir = dir
  }
  return store
}

/** Nobody has opened the habitat yet: a host that starts must not make its file. */
export function habitatExists(): boolean {
  return fs.existsSync(path.join(getPlatform().userDataDir(), 'habitat-state.json'))
}

export function readHabitat(): HabitatState {
  return getHabitatStore().store
}

/** Read-modify-write in one synchronous step. */
export function mutateHabitat(fn: (state: HabitatState) => Partial<HabitatState>): void {
  const s = getHabitatStore()
  s.merge(fn(s.store))
}

export const isHabitatId = (id: string): boolean => /^[A-Za-z0-9-]+$/.test(id)

function inHabitat(kind: 'agents' | 'themes' | 'kept' | 'rooms' | 'shared', name: string): string {
  // Every id is looked up before it gets here; this holds even if one was not.
  if (!isHabitatId(name)) throw new Error('invalid habitat id')
  return path.join(getPlatform().userDataDir(), 'habitat', kind, name)
}

/** An agent's working folder, its MEMORY.md included. */
export const agentDir = (id: string): string => inHabitat('agents', id)

/** A theme's working folder: theme.json, and what its designer reads. */
export const themeDir = (id: string): string => inHabitat('themes', id)

/** The last version of a theme that passed the check, out of its designer's folder. */
export const keptThemePath = (id: string): string => `${inHabitat('kept', id)}.json`

/** What was said in a room. */
export const roomPath = (id: string): string => `${inHabitat('rooms', id)}.json`

/** Every room's shared folder is in here: an agent is let into all of it at once, as it may join a room while it runs. */
export const sharedRoot = (): string => path.join(getPlatform().userDataDir(), 'habitat', 'shared')

export const sharedDir = (id: string): string => inHabitat('shared', id)

export function removeFolder(dir: string): void {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

/** Whole or not at all, and never through a link an agent left in its place. */
export function writeWhole(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.${randomUUID().slice(0, 8)}.tmp`
  fs.writeFileSync(tmp, text)
  try {
    renameWithRetry(tmp, file)
  } catch (err) {
    fs.rmSync(tmp, { force: true })
    throw err
  }
}
