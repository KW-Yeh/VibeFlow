/*
 * The canvas keeps its own file next to the board's (`<store>/canvas-state.json`)
 * and its research and node outputs under `<store>/canvas/`: the board's store
 * never learns the canvas exists (spec D4).
 */
import fs from 'node:fs'
import path from 'node:path'
import {
  BUILTIN_LOOP_IDS,
  CANVAS_STATE_VERSION,
  DEFAULT_MAX_RUNNING,
  builtinTemplate,
  builtinTemplateId,
  defaultCanvasState,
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
    store = new JsonStore<CanvasState>({ name: 'canvas-state', defaults: defaultCanvasState(Date.now()) })
    storeDir = dir
    migrateCanvas(store)
  }
  return store
}

function migrateCanvas(s: JsonStore<CanvasState>): void {
  const templates = s.get('templates') ?? []
  // A built-in loop can be changed but never deleted; one missing from the file comes back.
  const missing = BUILTIN_LOOP_IDS.filter((id) => !templates.some((t) => t.id === builtinTemplateId(id)))
  if (missing.length) s.set('templates', [...missing.map((id) => builtinTemplate(id, Date.now())), ...templates])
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
  s.merge({ researches: next.researches, tasks: next.tasks, templates: next.templates, settings: next.settings })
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
