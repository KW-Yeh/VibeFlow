/*
 * The canvas keeps its own file next to the board's (`<store>/canvas-state.json`)
 * and its research and node outputs under `<store>/canvas/`: the board's store
 * never learns the canvas exists (spec D4).
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  CANVAS_STATE_VERSION,
  DEFAULT_MAX_RUNNING,
  defaultCanvasState,
  refreshBuiltins,
  type CanvasState,
} from './canvas'
import { JsonStore } from './json-store'
import { getPlatform } from './platform'

let store: JsonStore<CanvasState> | null = null
let storeDir: string | null = null

/** Built lazily, like getStore(): the host registers its data directory first. */
export function getCanvasStore(): JsonStore<CanvasState> {
  const dir = getPlatform().userDataDir()
  if (!store || storeDir !== dir) {
    keepBeforeUpgrade(path.join(dir, 'canvas-state.json'))
    store = new JsonStore<CanvasState>({ name: 'canvas-state', defaults: defaultCanvasState(Date.now()) })
    storeDir = dir
    migrateCanvas(store)
  }
  return store
}

/** An older VibeFlow drops the fields it does not know when it saves, so the file it can read is kept once. */
function keepBeforeUpgrade(file: string): void {
  const text = readText(file)
  if (text === null) return
  let version: unknown
  try {
    version = (JSON.parse(text) as { version?: unknown }).version ?? 0
  } catch {
    return
  }
  if (typeof version !== 'number' || version >= CANVAS_STATE_VERSION) return
  const backup = file.replace(/\.json$/, `.v${version}.json`)
  if (!fs.existsSync(backup)) fs.writeFileSync(backup, text, { flag: 'wx' })
}

function migrateCanvas(s: JsonStore<CanvasState>): void {
  const templates = refreshBuiltins(s.get('templates') ?? [], Date.now())
  if (templates) s.set('templates', templates)
  if (!s.get('settings')) s.set('settings', { maxRunning: DEFAULT_MAX_RUNNING })
  if ((s.get('version') ?? 0) < CANVAS_STATE_VERSION) s.set('version', CANVAS_STATE_VERSION)
}

export function readCanvas(): CanvasState {
  return getCanvasStore().store
}

/** Read-modify-write in one synchronous step. */
export function mutateCanvas(fn: (state: CanvasState) => CanvasState): CanvasState {
  const s = getCanvasStore()
  const next = fn(s.store)
  s.merge({
    researches: next.researches,
    tasks: next.tasks,
    templates: next.templates,
    settings: next.settings,
    ...(next.shift ? { shift: next.shift } : {}),
    ...(next.nightOrder ? { nightOrder: next.nightOrder } : {}),
    ...(next.nightMissed !== undefined ? { nightMissed: next.nightMissed } : {}),
  })
  return next
}

export function canvasRoot(): string {
  return path.join(getPlatform().userDataDir(), 'canvas')
}

/** The research session's working folder: where spec.md, plan.md and tasks.json land. */
export function researchDir(id: string): string {
  return path.join(canvasRoot(), 'research', id)
}

/** A task's spec and plan as confirmed, and each node run's report (runs/<seq>.md). */
export function taskDir(id: string): string {
  return path.join(canvasRoot(), 'tasks', id)
}

export function runReportPath(taskId: string, seq: number): string {
  return path.join(taskDir(taskId), 'runs', `${seq}.md`)
}

export function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}
