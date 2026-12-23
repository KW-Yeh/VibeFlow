import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { runCanvasCommand } from '../packages/cli/src/canvas-command.ts'

async function run(argv, env = {}) {
  const saved = { ...process.env }
  Object.assign(process.env, env)
  if (!('VIBEFLOW_CANVAS_KEY' in env)) delete process.env.VIBEFLOW_CANVAS_KEY
  const out = []
  const write = process.stdout.write
  process.stdout.write = (chunk) => { out.push(String(chunk)); return true }
  try {
    const code = await runCanvasCommand(argv, () => 'from stdin')
    return { code, json: JSON.parse(out.join('')) }
  } finally {
    process.stdout.write = write
    process.env = saved
  }
}

test('the canvas CLI checks its arguments before reaching the host', async () => {
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-canvas-cli-'))
  try {
    let r = await run(['node', 'done'])
    assert.equal(r.code, 1)
    assert.equal(r.json.error.code, 'MISSING_ARGUMENT')
    r = await run(['research', 'kind', 'nope'], { VIBEFLOW_CANVAS_KEY: 'canvas_r_x' })
    assert.equal(r.json.error.code, 'INVALID_ARGUMENT')
    r = await run(['research', 'kind', 'bug', '--reason', '行為有落差'], { VIBEFLOW_CANVAS_KEY: 'canvas_r_x', VIBEFLOW_STORE_DIR: store })
    assert.equal(r.json.error.code, 'HOST_NOT_RUNNING')
    r = await run(['node', 'done', '--verdict', 'maybe'], { VIBEFLOW_CANVAS_KEY: 'canvas_n_x_1' })
    assert.equal(r.json.error.code, 'INVALID_ARGUMENT')
    r = await run(['node', 'explode'], { VIBEFLOW_CANVAS_KEY: 'canvas_n_x_1' })
    assert.equal(r.json.error.code, 'UNKNOWN_COMMAND')
    r = await run(['node', 'done', '--report', '-'], { VIBEFLOW_CANVAS_KEY: 'canvas_n_x_1', VIBEFLOW_STORE_DIR: store })
    assert.equal(r.json.error.code, 'HOST_NOT_RUNNING')
  } finally {
    fs.rmSync(store, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }
})
