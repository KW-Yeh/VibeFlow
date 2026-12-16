import test from 'node:test'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

test('leaves a file behind', () => {
  fs.writeFileSync(path.join(os.tmpdir(), 'vf-guard-leak.log'), 'x')
})
