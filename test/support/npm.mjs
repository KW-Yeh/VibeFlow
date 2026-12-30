import test from 'node:test'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { git, makeRepo, writeFile } from './repo.mjs'

// npm keeps Node's compile cache in the temp folder, where a test run may leave nothing.
process.env.NODE_DISABLE_COMPILE_CACHE = '1'

const pexec = promisify(execFile)
const npm = (cwd, ...args) => pexec('npm', [...args, '--offline', '--no-audit', '--no-fund'], { cwd, shell: process.platform === 'win32', env: { ...process.env, NODE_OPTIONS: '' } })

async function commitLock(projectPath, version) {
  await writeFile(projectPath, 'dep-src/package.json', JSON.stringify({ name: 'dep', version }))
  await npm(path.join(projectPath, 'dep-src'), 'pack', '--pack-destination', projectPath)
  await fs.rm(path.join(projectPath, 'dep-src'), { recursive: true })
  await writeFile(projectPath, 'package.json', JSON.stringify({ name: 'app', version: '1.0.0', dependencies: { dep: `file:dep-${version}.tgz` } }))
  await npm(projectPath, 'install', '--package-lock-only', '--ignore-scripts')
  await git(projectPath, 'add', '-A')
  await git(projectPath, 'commit', '-m', `dep ${version}`)
}

let template

async function makeTemplate() {
  const repo = await makeRepo({ withRemote: false })
  await writeFile(repo.projectPath, '.gitignore', 'node_modules/\n')
  await commitLock(repo.projectPath, '1.0.0')
  await npm(repo.projectPath, 'ci')
  await commitLock(repo.projectPath, '2.0.0')
  return repo
}

test.after(async () => (await template)?.cleanup())

/**
 * A repo whose lockfile asks for dep 2.0.0 while its `node_modules` still
 * holds 1.0.0: pulled, and not installed since. Nothing comes from a registry.
 * `slow` makes the project's own install take a minute.
 */
export async function makeNpmRepo({ installed = true, slow = false } = {}) {
  template ??= makeTemplate()
  const source = (await template).projectPath
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'vf-npm-'))
  const projectPath = path.join(root, 'project')
  await fs.cp(source, projectPath, { recursive: true })
  if (!installed) await fs.rm(path.join(projectPath, 'node_modules'), { recursive: true })
  if (slow) {
    const file = path.join(projectPath, 'package.json')
    const pkg = JSON.parse(await fs.readFile(file, 'utf8'))
    await fs.writeFile(file, JSON.stringify({ ...pkg, scripts: { preinstall: 'node -e "setTimeout(() => {}, 60000)"' } }))
    await git(projectPath, 'commit', '-am', 'slow install')
  }
  return { root, projectPath, cleanup: () => fs.rm(root, { recursive: true, force: true, maxRetries: 10 }) }
}
