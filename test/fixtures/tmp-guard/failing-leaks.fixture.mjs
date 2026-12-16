import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

test('fails and leaves a directory behind', () => {
  fs.mkdtempSync(path.join(os.tmpdir(), 'vf-guard-failing-leak-'))
  assert.fail('on purpose')
})
