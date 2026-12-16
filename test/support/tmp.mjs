import { after } from 'node:test'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

const made = new Set()

after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10 })
})

/** A temp directory under `os.tmpdir()` that is removed when the test file ends. */
export function makeTmpDirSync(prefix = 'vf-tmp-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  made.add(dir)
  return dir
}

export async function makeTmpDir(prefix) {
  return makeTmpDirSync(prefix)
}
