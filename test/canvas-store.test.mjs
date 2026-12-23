import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { getCanvasStore, readCanvas } from '../packages/core/src/canvas-store.ts'
import { CANVAS_STATE_VERSION, defaultCanvasState } from '../packages/core/src/canvas.ts'
import { createNodePlatform, setPlatform } from '../packages/core/src/platform.ts'

function storeWith(t, state) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-canvas-store-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  if (state !== undefined) fs.writeFileSync(path.join(dir, 'canvas-state.json'), typeof state === 'string' ? state : JSON.stringify(state))
  setPlatform(createNodePlatform({ userDataDir: dir }))
  return dir
}

test('upgrading keeps the old file, the tasks and the edited loops as they were (factory-autopilot AC-11)', (t) => {
  const old = defaultCanvasState(1)
  old.version = 1
  for (const template of old.templates) delete template.builtinRevision
  old.templates[1] = { ...old.templates[1], modified: true, version: 4, nodes: old.templates[1].nodes.slice(1) }
  old.tasks = [
    { id: 'ready', title: 'ready', projectPath: '/p', projectName: 'p', after: [], status: 'confirmed', suggestedLoop: 'builtin:feature', createdAt: 1, runs: [] },
    { id: 'busy', title: 'busy', projectPath: '/p', projectName: 'p', after: [], status: 'running', createdAt: 1, runs: [], placement: { templateId: 'builtin:bug', templateName: 'x', version: 1, nodes: old.templates[1].nodes, index: 0, placedAt: 1, rounds: {}, locks: [] } },
  ]
  const text = JSON.stringify(old)
  const dir = storeWith(t, text)
  getCanvasStore()
  const next = readCanvas()
  assert.equal(next.version, CANVAS_STATE_VERSION)
  assert.deepEqual(next.tasks, old.tasks)
  const [feature, edited] = next.templates
  assert.deepEqual(edited, old.templates[1], 'an edited loop stays as it was')
  assert.equal(feature.version, 2)
  assert.ok(feature.nodes[0].deliverable.sections.length, 'an untouched one takes the new content')
  assert.ok(next.templates.every((x) => x.gate === undefined))
  assert.equal(fs.readFileSync(path.join(dir, 'canvas-state.v1.json'), 'utf8'), text)
})

test('a backup already there is never written over, and a new store makes none', (t) => {
  const dir = storeWith(t, { ...defaultCanvasState(1), version: 1 })
  fs.writeFileSync(path.join(dir, 'canvas-state.v1.json'), 'first')
  getCanvasStore()
  assert.equal(fs.readFileSync(path.join(dir, 'canvas-state.v1.json'), 'utf8'), 'first')

  const fresh = storeWith(t)
  getCanvasStore()
  assert.deepEqual(fs.readdirSync(fresh).filter((f) => f.startsWith('canvas-state.v')), [])
})
