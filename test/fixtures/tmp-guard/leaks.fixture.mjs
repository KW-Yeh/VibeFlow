import test from 'node:test'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

test('leaves a directory behind', () => {
  fs.mkdtempSync(path.join(os.tmpdir(), 'vf-guard-leak-'))
})
