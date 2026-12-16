import { after } from 'node:test'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'

const made = new Set()

after(() => removeSync(...made))

/**
 * Removes directories synchronously: on Windows the runner force-exits a test file,
 * which can cut an async `fs.rm` short and leave the directory behind.
 */
export function removeSync(...dirs) {
  const failed = []
  for (const dir of dirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
      if (process.env.CI) traceRemoval(dir)
    } catch (err) {
      console.error(`CLEANUP-FAILED ${dir} ${err.code} ${err.message}`)
      failed.push(err)
    }
  }
  if (failed.length) throw failed[0]
}

/** A temp directory under `os.tmpdir()` that is removed when the test file ends. */
export function makeTmpDirSync(prefix = 'vf-tmp-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  made.add(dir)
  return dir
}

export async function makeTmpDir(prefix) {
  return makeTmpDirSync(prefix)
}

function traceRemoval(dir) {
  console.error(`CLEANUP-TRACE removed=${!fs.existsSync(dir)} ${dir}`)
  process.once('exit', () => {
    if (!fs.existsSync(dir)) return
    console.error(`CLEANUP-TRACE recreated ${dir}: ${fs.readdirSync(dir, { recursive: true }).join(', ')}`)
  })
}
