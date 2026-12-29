import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * The Agent Server may one day run by itself, so it takes only small parts of
 * core that know neither the board nor the factory; the host gives it the rest.
 */
const root = fileURLToPath(new URL('../packages/', import.meta.url))
const own = path.join(root, 'agent-server/src')
const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : []))
const imports = (file) => Array.from(fs.readFileSync(file, 'utf8').matchAll(/^(import type|import|export)[^'"]*?from\s+['"]([^'"]+)['"]/gms), (m) => ({ type: m[1] === 'import type', spec: m[2] }))

const FROM_CORE = ['effort', 'heartbeat', 'json-store']
const TYPES_ONLY = ['agents', 'client']

test('agent-server takes only the listed parts of core', () => {
  const wrong = files(own).flatMap((file) => imports(file).flatMap(({ type, spec }) => {
    if (spec.startsWith('node:')) return []
    const to = path.relative(root, path.resolve(path.dirname(file), spec)).replaceAll('\\', '/')
    const name = path.basename(to)
    const allowed = spec.startsWith('.') && (to.startsWith('agent-server/src') || (to.startsWith('core/src/') && (FROM_CORE.includes(name) || (type && [...FROM_CORE, ...TYPES_ONLY].includes(name)))))
    return allowed ? [] : [`${path.relative(own, file)} → ${spec}`]
  }))
  assert.deepEqual(wrong, [])
})

test('core knows nothing of agent-server', () => {
  assert.deepEqual(files(path.join(root, 'core/src')).filter((f) => imports(f).some(({ spec }) => spec.includes('agent-server'))), [])
})

test('what the page uses of agent-server has no Node in it', () => {
  for (const name of ['types.ts', 'client.ts', 'words.ts']) for (const { type, spec } of imports(path.join(own, name))) assert.ok(type || spec === './types', `${name} → ${spec}`)
})

test('agent-server is TypeScript Node can run by stripping the types', () => {
  for (const f of files(own)) assert.doesNotMatch(fs.readFileSync(f, 'utf8'), /^\s*(export )?(const )?enum |^\s*(export )?namespace |constructor\([^)]*\b(private|public|readonly) /m, f)
})
