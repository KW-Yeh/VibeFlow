import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const DIRS = ['test', 'scripts', 'e2e', 'packages']
const SKIP = new Set(['node_modules', 'fixtures', 'builtin-skills'])

function sources(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) sources(full, out)
    else if (/\.(m?js|ts)$/.test(entry.name)) out.push(full)
  }
  return out
}

test('file URLs become paths through fileURLToPath, never URL.pathname', () => {
  const offenders = []
  for (const dir of DIRS) {
    for (const file of sources(path.join(root, dir))) {
      const lines = fs.readFileSync(file, 'utf8').split('\n')
      lines.forEach((line, i) => {
        if (/import\.meta\.url\)*\.pathname/.test(line)) offenders.push(`${path.relative(root, file)}:${i + 1}`)
      })
    }
  }
  assert.deepEqual(offenders, [], 'URL.pathname keeps a leading slash before the drive letter on Windows; use fileURLToPath')
})

test('no top-level await follows a registered test', () => {
  const offenders = []
  for (const file of sources(path.join(root, 'test')).filter((f) => f.endsWith('.test.mjs'))) {
    let registered = false
    fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      if (/^(test|describe|it)\(/.test(line)) registered = true
      else if (registered && /^(?:(?:const|let|var)\s+[^=]+=\s*)?await\s/.test(line)) offenders.push(`${path.relative(root, file)}:${i + 1}`)
    })
  }
  assert.deepEqual(offenders, [], 'with --test-force-exit (Windows) the file exits before tests or hooks registered after the await exist')
})
