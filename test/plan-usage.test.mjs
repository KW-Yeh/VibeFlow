import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { planUsagePath, readPlanUsage } from '../packages/core/src/plan-usage.ts'

const NOW = 1_797_219_830_000

function tempFile(t, content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-plan-usage-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 }))
  const file = path.join(dir, 'usage-snapshot.json')
  if (content !== undefined) fs.writeFileSync(file, content)
  return file
}

test('planUsagePath points at ~/.claude/usage-snapshot.json', () => {
  assert.equal(planUsagePath('/home/u'), path.join('/home/u', '.claude', 'usage-snapshot.json'))
})

test('reads both windows and converts seconds to ms', (t) => {
  const file = tempFile(t, JSON.stringify({
    captured_at: 1_797_219_826,
    rate_limits: {
      five_hour: { used_percentage: 8, resets_at: 1_797_220_800 },
      seven_day: { used_percentage: 2, resets_at: 1_797_714_000 },
    },
  }))
  assert.deepEqual(readPlanUsage(file, NOW), {
    status: 'ok',
    path: file,
    capturedAt: 1_797_219_826_000,
    fiveHour: { usedPercent: 8, resetsAt: 1_797_220_800_000, reset: false },
    sevenDay: { usedPercent: 2, resetsAt: 1_797_714_000_000, reset: false },
  })
})

test('a window past its reset time reads as reset at 0%', (t) => {
  const file = tempFile(t, JSON.stringify({
    rate_limits: { five_hour: { used_percentage: 95, resets_at: 1_797_219_000 } },
  }))
  const snap = readPlanUsage(file, NOW)
  assert.equal(snap.status, 'ok')
  assert.deepEqual(snap.fiveHour, { usedPercent: 0, resetsAt: 1_797_219_000_000, reset: true })
  assert.equal(snap.sevenDay, null)
  assert.equal(snap.capturedAt, null)
})

test('clamps percentages to 0–100', (t) => {
  const file = tempFile(t, JSON.stringify({
    rate_limits: { five_hour: { used_percentage: 130 }, seven_day: { used_percentage: -4 } },
  }))
  const snap = readPlanUsage(file, NOW)
  assert.equal(snap.fiveHour.usedPercent, 100)
  assert.equal(snap.fiveHour.resetsAt, null)
  assert.equal(snap.sevenDay.usedPercent, 0)
})

test('a missing file is "missing"', (t) => {
  const file = tempFile(t)
  assert.deepEqual(readPlanUsage(file, NOW), { status: 'missing', path: file })
})

test('broken JSON, no rate_limits or no usable window is "invalid"', (t) => {
  for (const content of ['{not json', 'null', '{"captured_at":1}', '{"rate_limits":{"five_hour":{"used_percentage":"8"}}}']) {
    const file = tempFile(t, content)
    assert.deepEqual(readPlanUsage(file, NOW), { status: 'invalid', path: file }, content)
  }
})
