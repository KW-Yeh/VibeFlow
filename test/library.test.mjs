import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import fsSync from 'node:fs'
import {
  annotate,
  buildCodexHome,
  buildPluginDir,
  createEntry,
  deleteEntry,
  ensureLibrary,
  hashSkillDir,
  entryPath,
  importEntry,
  libraryLaunchInfoAt,
  libraryPaths,
  listLibrary,
  readEntryContent,
  readSkillDescription,
  safeLibraryName,
  setEntryEnabled,
  skillNamesIn,
  updateEntry,
  userSkillShadows,
  withUserShadows,
} from '../packages/core/src/library.ts'
import { makeTmpDir } from './support/tmp.mjs'

async function tmpDir(prefix = 'vf-library-') {
  return makeTmpDir(prefix)
}

const SKILL_MD = `---
name: probe
description: A probe skill used in tests.
---
body
`

async function makeSkillDir(root, name = 'probe', body = SKILL_MD) {
  const dir = path.join(root, name)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(dir, 'SKILL.md'), body)
  return dir
}

// --- safeLibraryName ---

test('safeLibraryName — keeps hyphens and strips path separators', () => {
  // A mangled character class here once silently turned visual-parity into
  // visualparity, which would break every path derived from the name.
  assert.equal(safeLibraryName('visual-parity'), 'visual-parity')
  assert.equal(safeLibraryName('/abs/path/my-skill'), 'my-skill')
  assert.equal(safeLibraryName('a\\b\\win-skill'), 'win-skill')
  assert.equal(safeLibraryName('..'), 'untitled')
  assert.equal(safeLibraryName(''), 'untitled')
})

// --- readSkillDescription ---

test('readSkillDescription — reads the frontmatter field, tolerates junk', async () => {
  const dir = await tmpDir()
  const good = path.join(dir, 'SKILL.md')
  await fs.writeFile(good, SKILL_MD)
  assert.equal(readSkillDescription(good), 'A probe skill used in tests.')

  const quoted = path.join(dir, 'quoted.md')
  await fs.writeFile(quoted, '---\nname: x\ndescription: "quoted value"\n---\n')
  assert.equal(readSkillDescription(quoted), 'quoted value')

  const noFrontmatter = path.join(dir, 'plain.md')
  await fs.writeFile(noFrontmatter, 'description: not in frontmatter\n')
  assert.equal(readSkillDescription(noFrontmatter), undefined)

  assert.equal(readSkillDescription(path.join(dir, 'missing.md')), undefined)
})

// --- create / list / update / delete ---

test('createEntry — writes each kind to its own directory and lists it back', async () => {
  const root = await tmpDir()
  createEntry(root, 'skill', 'my-skill', SKILL_MD)
  createEntry(root, 'prompt', 'my-prompt.md', 'prompt body', 'a prompt')
  createEntry(root, 'script', 'run.sh', '#!/bin/sh\necho hi\n', 'a script')

  const paths = libraryPaths(root)
  assert.ok(fsSync.existsSync(path.join(paths.skills, 'my-skill', 'SKILL.md')))
  assert.ok(fsSync.existsSync(path.join(paths.prompts, 'my-prompt.md')))
  assert.ok(fsSync.existsSync(path.join(paths.scripts, 'run.sh')))

  const entries = listLibrary(root)
  assert.deepEqual(
    entries.map((e) => e.key),
    ['prompt/my-prompt.md', 'script/run.sh', 'skill/my-skill']
  )
  assert.ok(entries.every((e) => e.enabled), 'new entries default to enabled')

  const skill = entries.find((e) => e.kind === 'skill')
  assert.equal(skill.description, 'A probe skill used in tests.', 'skill description comes from frontmatter')
  const prompt = entries.find((e) => e.kind === 'prompt')
  assert.equal(prompt.description, 'a prompt', 'other kinds carry the typed description')
})

test('createEntry — a script is executable, so an agent can run it as a tool', { skip: process.platform === 'win32' && 'Windows has no POSIX execute bit' }, async () => {
  const root = await tmpDir()
  createEntry(root, 'script', 'run.sh', '#!/bin/sh\n')
  const mode = fsSync.statSync(entryPath(root, 'script', 'run.sh')).mode
  assert.ok(mode & 0o100, 'owner execute bit must be set')
})

test('createEntry — refuses to clobber an existing entry', async () => {
  const root = await tmpDir()
  createEntry(root, 'prompt', 'dup.md', 'first')
  assert.throws(() => createEntry(root, 'prompt', 'dup.md', 'second'), /已存在/)
  assert.equal(readEntryContent(root, 'prompt', 'dup.md'), 'first')
})

test('updateEntry / readEntryContent — round-trip both shapes', async () => {
  const root = await tmpDir()
  createEntry(root, 'skill', 'my-skill', SKILL_MD)
  createEntry(root, 'prompt', 'p.md', 'v1')

  updateEntry(root, 'skill', 'my-skill', '---\nname: x\ndescription: updated\n---\n')
  updateEntry(root, 'prompt', 'p.md', 'v2')

  assert.match(readEntryContent(root, 'skill', 'my-skill'), /description: updated/)
  assert.equal(readEntryContent(root, 'prompt', 'p.md'), 'v2')
  assert.equal(listLibrary(root).find((e) => e.kind === 'skill').description, 'updated')

  assert.throws(() => updateEntry(root, 'prompt', 'nope.md', 'x'), /找不到/)
})

test('deleteEntry — removes the files and the index record', async () => {
  const root = await tmpDir()
  createEntry(root, 'skill', 'gone', SKILL_MD)
  deleteEntry(root, 'skill', 'gone')
  assert.equal(listLibrary(root).length, 0)
  assert.ok(!fsSync.existsSync(entryPath(root, 'skill', 'gone')))
})

// --- enablement ---

test('setEntryEnabled — survives a re-read and only affects the named entry', async () => {
  const root = await tmpDir()
  createEntry(root, 'skill', 'on', SKILL_MD)
  createEntry(root, 'skill', 'off', SKILL_MD)
  setEntryEnabled(root, 'skill', 'off', false)

  const byName = Object.fromEntries(listLibrary(root).map((e) => [e.name, e.enabled]))
  assert.deepEqual(byName, { on: true, off: false })
})

// --- import (snapshot semantics) ---

test('importEntry — copies a skill directory and records provenance', async () => {
  const root = await tmpDir()
  const src = await tmpDir('vf-src-')
  const sourceDir = await makeSkillDir(src, 'imported')

  const entry = importEntry(root, 'skill', sourceDir)
  assert.equal(entry.name, 'imported')
  assert.equal(entry.sourcePath, sourceDir)
  assert.ok(entry.importedAt > 0)
  assert.equal(entry.description, 'A probe skill used in tests.')
})

test('importEntry — is a snapshot: later edits to the source do not propagate', async () => {
  const root = await tmpDir()
  const src = await tmpDir('vf-src-')
  const sourceDir = await makeSkillDir(src, 'snap')
  importEntry(root, 'skill', sourceDir)

  await fs.writeFile(path.join(sourceDir, 'SKILL.md'), '---\nname: snap\ndescription: CHANGED\n---\n')

  assert.equal(
    listLibrary(root).find((e) => e.name === 'snap').description,
    'A probe skill used in tests.',
    'the library keeps the copy taken at import time'
  )
})

test('importEntry — rejects a skill without SKILL.md and a directory given as a file', async () => {
  const root = await tmpDir()
  const src = await tmpDir('vf-src-')
  const bare = path.join(src, 'bare')
  await fs.mkdir(bare, { recursive: true })

  assert.throws(() => importEntry(root, 'skill', bare), /SKILL\.md/)
  assert.throws(() => importEntry(root, 'prompt', bare), /單一檔案/)

  const file = path.join(src, 'note.md')
  await fs.writeFile(file, 'x')
  assert.throws(() => importEntry(root, 'skill', file), /目錄/)
})

test('importEntry — re-import replaces the snapshot in place', async () => {
  const root = await tmpDir()
  const src = await tmpDir('vf-src-')
  const sourceDir = await makeSkillDir(src, 'again')
  importEntry(root, 'skill', sourceDir)

  await fs.writeFile(path.join(sourceDir, 'SKILL.md'), '---\nname: again\ndescription: v2\n---\n')
  importEntry(root, 'skill', sourceDir)

  const entries = listLibrary(root).filter((e) => e.name === 'again')
  assert.equal(entries.length, 1, 're-import must not create a duplicate')
  assert.equal(entries[0].description, 'v2')
})

// --- disk is authoritative ---

test('listLibrary — ignores index records whose files are gone, and stray shapes', async () => {
  const root = await tmpDir()
  createEntry(root, 'skill', 'real', SKILL_MD)
  createEntry(root, 'prompt', 'real.md', 'x')
  const paths = ensureLibrary(root)

  // Hand-deleted entry: the index still names it, the listing must not.
  await fs.rm(path.join(paths.prompts, 'real.md'))
  // A skill directory with no SKILL.md is not a skill.
  await fs.mkdir(path.join(paths.skills, 'not-a-skill'), { recursive: true })
  // A loose file in skills/, and a directory in prompts/ — both wrong shape.
  await fs.writeFile(path.join(paths.skills, 'loose.md'), 'x')
  await fs.mkdir(path.join(paths.prompts, 'a-dir'), { recursive: true })

  assert.deepEqual(listLibrary(root).map((e) => e.key), ['skill/real'])
})

test('listLibrary — an absent or corrupt index still lists what is on disk', async () => {
  const root = await tmpDir()
  createEntry(root, 'skill', 'kept', SKILL_MD)
  await fs.writeFile(path.join(root, 'index.json'), '{ not json')

  const entries = listLibrary(root)
  assert.deepEqual(entries.map((e) => e.key), ['skill/kept'])
  assert.equal(entries[0].enabled, true, 'unknown enablement defaults to enabled')
})

// --- skill discovery helpers used by the delivery layer ---

test('skillNamesIn — lists only directories holding a SKILL.md', async () => {
  const dir = await tmpDir('vf-skills-')
  await makeSkillDir(dir, 'beta')
  await makeSkillDir(dir, 'alpha')
  await fs.mkdir(path.join(dir, 'no-manifest'), { recursive: true })
  await fs.writeFile(path.join(dir, 'loose.md'), 'x')
  await fs.mkdir(path.join(dir, '.hidden'), { recursive: true })

  assert.deepEqual(skillNamesIn(dir), ['alpha', 'beta'])
  assert.deepEqual(skillNamesIn(path.join(dir, 'missing')), [], 'absent dir is empty, not an error')
})

// --- built-in status ---

test('hashSkillDir — stable, content-sensitive, ignores __pycache__', async () => {
  const root = await tmpDir()
  const dir = await makeSkillDir(root)
  const first = hashSkillDir(dir)
  assert.equal(hashSkillDir(dir), first)

  await fs.mkdir(path.join(dir, 'scripts', '__pycache__'), { recursive: true })
  await fs.writeFile(path.join(dir, 'scripts', '__pycache__', 'x.pyc'), 'bytecode')
  assert.equal(hashSkillDir(dir), first, '__pycache__ must not count as a modification')

  await fs.writeFile(path.join(dir, 'scripts', 'run.py'), 'print(1)')
  assert.notEqual(hashSkillDir(dir), first)
})

test('listLibrary — reports modified / updateAvailable only for built-in skills', async () => {
  const root = await tmpDir()
  const shippedRoot = await tmpDir('vf-builtin-')
  const shipped = await makeSkillDir(shippedRoot)
  const lib = ensureLibrary(root)
  await fs.cp(shipped, path.join(lib.skills, 'probe'), { recursive: true })
  annotate(root, 'skill/probe', { builtinHash: hashSkillDir(shipped), enabled: true })
  await makeSkillDir(lib.skills, 'mine')

  let [mine, probe] = listLibrary(root, shippedRoot)
  assert.equal(mine.builtin, undefined)
  assert.deepEqual(probe.builtin, { modified: false, updateAvailable: false })

  await fs.appendFile(path.join(lib.skills, 'probe', 'SKILL.md'), 'user edit\n')
  ;[, probe] = listLibrary(root, shippedRoot)
  assert.deepEqual(probe.builtin, { modified: true, updateAvailable: false })

  await fs.appendFile(path.join(shipped, 'SKILL.md'), 'new release\n')
  ;[, probe] = listLibrary(root, shippedRoot)
  assert.deepEqual(probe.builtin, { modified: true, updateAvailable: true })

  ;[, probe] = listLibrary(root, null)
  assert.deepEqual(probe.builtin, { modified: true, updateAvailable: false }, 'no shipped dir, no update')
})

test('deleteEntry — a built-in skill leaves a tombstone, a user entry leaves nothing', async () => {
  const root = await tmpDir()
  const lib = ensureLibrary(root)
  await makeSkillDir(lib.skills, 'probe')
  await makeSkillDir(lib.skills, 'mine')
  annotate(root, 'skill/probe', { builtinHash: 'abc', enabled: true })
  annotate(root, 'skill/mine', { enabled: true })

  deleteEntry(root, 'skill', 'probe')
  deleteEntry(root, 'skill', 'mine')

  const index = JSON.parse(await fs.readFile(path.join(root, 'index.json'), 'utf8'))
  assert.deepEqual(index.entries['skill/probe'], { builtinDeleted: true })
  assert.equal(index.entries['skill/mine'], undefined)
  assert.equal(fsSync.existsSync(path.join(lib.skills, 'probe')), false)
})

test('listLibrary — launch callers skip built-in hashing; a broken built-in degrades, never throws', async () => {
  const root = await tmpDir()
  const lib = ensureLibrary(root)
  const skill = await makeSkillDir(lib.skills, 'probe')
  annotate(root, 'skill/probe', { builtinHash: hashSkillDir(skill), enabled: true })
  const gone = await tmpDir('vf-gone-')
  await fs.symlink(gone, path.join(skill, 'shared'), 'junction')
  await fs.rm(gone, { recursive: true, maxRetries: 10, retryDelay: 100 })

  const [launch] = listLibrary(root)
  assert.equal(launch.name, 'probe')
  assert.equal(launch.builtin, undefined, 'no builtinDir argument = no hashing')

  const [panel] = listLibrary(root, null)
  assert.deepEqual(panel.builtin, { modified: true, updateAvailable: false })
})

// --- delivery layer ---

test('buildPluginDir — carries only enabled library skills, with a manifest', async () => {
  const root = await tmpDir()
  createEntry(root, 'skill', 'on-a', SKILL_MD)
  createEntry(root, 'skill', 'on-b', SKILL_MD)
  createEntry(root, 'skill', 'off', SKILL_MD)
  setEntryEnabled(root, 'skill', 'off', false)

  const { pluginDir, skills } = buildPluginDir(root)
  assert.deepEqual(skills, ['on-a', 'on-b'])

  const manifest = JSON.parse(
    fsSync.readFileSync(path.join(pluginDir, '.claude-plugin', 'plugin.json'), 'utf8')
  )
  assert.equal(manifest.name, 'vibeflow-library')
  assert.ok(fsSync.existsSync(path.join(pluginDir, 'skills', 'on-a', 'SKILL.md')))
  assert.ok(!fsSync.existsSync(path.join(pluginDir, 'skills', 'off')))
})

test('buildPluginDir — a disabled skill disappears on the next rebuild', async () => {
  const root = await tmpDir()
  createEntry(root, 'skill', 'temp', SKILL_MD)
  buildPluginDir(root)
  setEntryEnabled(root, 'skill', 'temp', false)
  const { pluginDir, skills } = buildPluginDir(root)
  assert.deepEqual(skills, [])
  assert.ok(!fsSync.existsSync(path.join(pluginDir, 'skills', 'temp')))
})

const WORK_MODE_PLAYBOOKS = ['bug-fix', 'feature', 'refactor', 'investigation', 'babysit-pr']

async function makeUserWorkMode(userDir, playbooks = WORK_MODE_PLAYBOOKS) {
  const dir = await makeSkillDir(userDir, 'work-mode')
  await fs.mkdir(path.join(dir, 'playbooks'))
  for (const name of playbooks) await fs.writeFile(path.join(dir, 'playbooks', `${name}.md`), name)
  return dir
}

test('buildPluginDir — leaves out a skill the user already has', async () => {
  const root = await tmpDir()
  const userDir = await tmpDir('vf-userskills-')
  createEntry(root, 'skill', 'pr', SKILL_MD)
  createEntry(root, 'skill', 'side-chat', SKILL_MD)
  await makeSkillDir(userDir, 'pr')

  const { pluginDir, skills, shadowed } = buildPluginDir(root, userDir)
  assert.deepEqual(skills, ['side-chat'])
  assert.deepEqual(shadowed, ['pr'])
  assert.ok(!fsSync.existsSync(path.join(pluginDir, 'skills', 'pr')))
})

test('buildPluginDir — a user work-mode missing a playbook does not replace the library one', async () => {
  const root = await tmpDir()
  const userDir = await tmpDir('vf-userskills-')
  createEntry(root, 'skill', 'work-mode', SKILL_MD)
  await makeUserWorkMode(userDir, ['bug-fix', 'feature'])

  const { skills, shadowed } = buildPluginDir(root, userDir)
  assert.deepEqual(skills, ['work-mode'])
  assert.deepEqual(shadowed, [])
  const shadow = userSkillShadows(['work-mode'], userDir).get('work-mode')
  assert.deepEqual(shadow.missing, [
    'playbooks/refactor.md',
    'playbooks/investigation.md',
    'playbooks/babysit-pr.md',
  ])
})

test('buildPluginDir — a complete user work-mode replaces the library one, through a symlink too', async () => {
  const root = await tmpDir()
  const harness = await tmpDir('vf-harness-')
  const userDir = await tmpDir('vf-userskills-')
  createEntry(root, 'skill', 'work-mode', SKILL_MD)
  const real = await makeUserWorkMode(harness)
  await fs.symlink(real, path.join(userDir, 'work-mode'), 'junction')

  const { skills, shadowed } = buildPluginDir(root, userDir)
  assert.deepEqual(skills, [])
  assert.deepEqual(shadowed, ['work-mode'])
})

test('withUserShadows — marks shadowed skills only; listLibrary itself is unchanged', async () => {
  const root = await tmpDir()
  const userDir = await tmpDir('vf-userskills-')
  createEntry(root, 'skill', 'pr', SKILL_MD)
  createEntry(root, 'skill', 'mine', SKILL_MD)
  const prompt = createEntry(root, 'prompt', 'pr', 'text')
  assert.equal(prompt.kind, 'prompt')
  const userPr = await makeSkillDir(userDir, 'pr')

  const listed = withUserShadows(listLibrary(root), userDir)
  const byKey = Object.fromEntries(listed.map((e) => [e.key, e]))
  assert.deepEqual(byKey['skill/pr'].shadowedBy, { path: userPr, missing: [] })
  assert.equal(byKey['skill/mine'].shadowedBy, undefined)
  assert.equal(byKey['prompt/pr'].shadowedBy, undefined)
  assert.ok(listLibrary(root).every((e) => e.shadowedBy === undefined))
})

async function makeFakeCodexHome() {
  const home = await tmpDir('vf-codexhome-')
  await fs.writeFile(path.join(home, 'auth.json'), '{"token":"x"}')
  await fs.writeFile(path.join(home, 'config.toml'), '[mcp_servers.x]\n')
  await fs.mkdir(path.join(home, 'skills'), { recursive: true })
  await fs.mkdir(path.join(home, 'sessions'), { recursive: true })
  return home
}

test('buildCodexHome — unions project, user and library skills', async () => {
  const root = await tmpDir()
  const userHome = await makeFakeCodexHome()
  await makeSkillDir(path.join(userHome, 'skills'), 'user-only')

  const worktree = await tmpDir('vf-worktree-')
  await makeSkillDir(path.join(worktree, '.claude', 'skills'), 'project-only')

  createEntry(root, 'skill', 'library-only', SKILL_MD)

  const res = buildCodexHome(root, worktree, userHome)
  assert.deepEqual(res.project, ['project-only'])
  assert.deepEqual(res.user, ['user-only'])
  assert.deepEqual(res.library, ['library-only'])

  const skillsDir = path.join(res.codexHome, 'skills')
  for (const name of ['project-only', 'user-only', 'library-only']) {
    assert.ok(
      fsSync.existsSync(path.join(skillsDir, name, 'SKILL.md')),
      `${name} must be discoverable by codex`
    )
  }
})

test('buildCodexHome — a member home holds the member\'s skills first and leaves the shared home alone', async () => {
  const root = await tmpDir()
  const userHome = await makeFakeCodexHome()
  const worktree = await tmpDir('vf-worktree-')
  await makeSkillDir(path.join(worktree, '.claude', 'skills'), 'shared-name')
  const memberSkills = await tmpDir('vf-member-skills-')
  await makeSkillDir(memberSkills, 'shared-name')
  await fs.writeFile(path.join(memberSkills, 'shared-name', 'MEMBER'), 'mine')
  createEntry(root, 'skill', 'library-only', SKILL_MD)
  const memberHome = await tmpDir('vf-member-home-')

  const res = buildCodexHome(root, worktree, userHome, undefined, {
    codexHome: memberHome,
    skills: [{ name: 'shared-name', dir: path.join(memberSkills, 'shared-name') }],
  })
  assert.equal(res.codexHome, memberHome)
  assert.ok(fsSync.existsSync(path.join(memberHome, 'skills', 'shared-name', 'MEMBER')), 'the member wins its name')
  assert.ok(fsSync.existsSync(path.join(memberHome, 'skills', 'library-only', 'SKILL.md')))
  assert.ok(fsSync.existsSync(path.join(memberHome, 'auth.json')), 'still logged in')
  assert.equal(fsSync.existsSync(path.join(root, 'codex-home', 'skills')), false)
})

test('buildCodexHome — links auth and config back, since dropping either breaks codex', async () => {
  const root = await tmpDir()
  const userHome = await makeFakeCodexHome()
  const res = buildCodexHome(root, undefined, userHome)

  // A symlink (macOS/Linux) or a hard link (Windows without Developer Mode):
  // either way a write to the real file must show through the link.
  for (const file of ['auth.json', 'config.toml']) {
    const link = path.join(res.codexHome, file)
    await fs.appendFile(path.join(userHome, file), '\n# refreshed')
    assert.equal(
      await fs.readFile(link, 'utf8'),
      await fs.readFile(path.join(userHome, file), 'utf8'),
      `${file} must track the real codex home`
    )
  }
})

test('buildCodexHome — relinking over an existing home still reaches the real files', async () => {
  const root = await tmpDir()
  const userHome = await makeFakeCodexHome()
  buildCodexHome(root, undefined, userHome)
  const res = buildCodexHome(root, undefined, userHome)

  assert.equal(
    await fs.readFile(path.join(res.codexHome, 'auth.json'), 'utf8'),
    '{"token":"x"}'
  )
})

test('buildCodexHome — closer source wins and the shadowed one is reported', async () => {
  const root = await tmpDir()
  const userHome = await makeFakeCodexHome()
  const worktree = await tmpDir('vf-worktree-')

  // Same name in all three sources, each with a distinguishable description.
  await makeSkillDir(
    path.join(worktree, '.claude', 'skills'),
    'clash',
    '---\nname: clash\ndescription: from-project\n---\n'
  )
  await makeSkillDir(
    path.join(userHome, 'skills'),
    'clash',
    '---\nname: clash\ndescription: from-user\n---\n'
  )
  createEntry(root, 'skill', 'clash', '---\nname: clash\ndescription: from-library\n---\n')

  const res = buildCodexHome(root, worktree, userHome)
  assert.deepEqual(res.project, ['clash'])
  assert.deepEqual(res.user, [])
  assert.deepEqual(res.library, [])
  assert.equal(
    readSkillDescription(path.join(res.codexHome, 'skills', 'clash', 'SKILL.md')),
    'from-project'
  )
  assert.deepEqual(
    res.shadowed.map((s) => `${s.dropped}<${s.keptFrom}`).sort(),
    ['library<project', 'user<project']
  )
})

test('buildCodexHome — a skill in ~/.agents/skills drops the library copy without being linked', async () => {
  const root = await tmpDir()
  const userHome = await makeFakeCodexHome()
  const agentsDir = await tmpDir('vf-agentsskills-')
  createEntry(root, 'skill', 'pr', SKILL_MD)
  createEntry(root, 'skill', 'side-chat', SKILL_MD)
  await makeSkillDir(agentsDir, 'pr')

  const res = buildCodexHome(root, undefined, userHome, agentsDir)
  assert.deepEqual(res.library, ['side-chat'])
  assert.deepEqual(res.user, [])
  assert.deepEqual(
    res.shadowed.map((s) => `${s.name}:${s.dropped}<${s.keptFrom}`),
    ['pr:library<agents']
  )
  assert.ok(
    !fsSync.existsSync(path.join(res.codexHome, 'skills', 'pr')),
    'codex reads ~/.agents/skills itself; a link here would be a second copy'
  )
})

test('buildCodexHome — an incomplete user work-mode gives the name to the library copy', async () => {
  const root = await tmpDir()
  const userHome = await makeFakeCodexHome()
  const agentsDir = await tmpDir('vf-agentsskills-')
  createEntry(root, 'skill', 'work-mode', '---\nname: work-mode\ndescription: from-library\n---\n')
  await makeUserWorkMode(path.join(userHome, 'skills'), ['feature'])

  const res = buildCodexHome(root, undefined, userHome, agentsDir)
  assert.deepEqual(res.user, [])
  assert.deepEqual(res.library, ['work-mode'])
  assert.deepEqual(
    res.shadowed.map((s) => `${s.dropped}<${s.keptFrom}`),
    ['user<library']
  )
  assert.equal(
    readSkillDescription(path.join(res.codexHome, 'skills', 'work-mode', 'SKILL.md')),
    'from-library'
  )
})

test('buildCodexHome — a complete user work-mode in either place replaces the library one', async () => {
  for (const place of ['codex', 'agents']) {
    const root = await tmpDir()
    const userHome = await makeFakeCodexHome()
    const agentsDir = await tmpDir('vf-agentsskills-')
    createEntry(root, 'skill', 'work-mode', SKILL_MD)
    await makeUserWorkMode(place === 'codex' ? path.join(userHome, 'skills') : agentsDir)

    const res = buildCodexHome(root, undefined, userHome, agentsDir)
    assert.deepEqual(res.library, [], place)
    assert.deepEqual(res.user, place === 'codex' ? ['work-mode'] : [], place)
  }
})

test('buildCodexHome — rebuilding skills does not wipe what codex writes there', async () => {
  const root = await tmpDir()
  const userHome = await makeFakeCodexHome()
  const first = buildCodexHome(root, undefined, userHome)
  const marker = path.join(first.codexHome, 'sessions', 'keep.jsonl')
  await fs.mkdir(path.dirname(marker), { recursive: true })
  await fs.writeFile(marker, 'prior session')

  buildCodexHome(root, undefined, userHome)
  assert.ok(fsSync.existsSync(marker), 'codex resume must still find prior sessions')
})

test('libraryLaunchInfoAt — null when nothing is enabled, so callers add no flags', async () => {
  const root = await tmpDir()
  assert.equal(libraryLaunchInfoAt(root), null)

  createEntry(root, 'skill', 'only', SKILL_MD)
  setEntryEnabled(root, 'skill', 'only', false)
  assert.equal(libraryLaunchInfoAt(root), null, 'all-disabled counts as nothing enabled')
})

test('libraryLaunchInfoAt — folds prompts and scripts into promptText', async () => {
  const root = await tmpDir()
  const userHome = await makeFakeCodexHome()
  createEntry(root, 'prompt', 'house-rules.md', '一律用繁體中文回報。', 'house rules')
  createEntry(root, 'script', 'check.sh', '#!/bin/sh\n', 'runs the checks')

  const info = libraryLaunchInfoAt(root, undefined, userHome)
  assert.ok(info)
  assert.match(info.promptText, /一律用繁體中文回報。/)
  assert.match(info.promptText, /可用的工具腳本/)
  assert.match(info.promptText, /check\.sh — runs the checks/)
  assert.deepEqual(info.scripts.map((s) => s.name), ['check.sh'])
  assert.equal(info.libraryDir, root)
})

test('libraryLaunchInfoAt — omits the script section when there are no scripts', async () => {
  const root = await tmpDir()
  const userHome = await makeFakeCodexHome()
  createEntry(root, 'prompt', 'p.md', 'just a prompt')
  const info = libraryLaunchInfoAt(root, undefined, userHome)
  assert.ok(!info.promptText.includes('可用的工具腳本'))
})
