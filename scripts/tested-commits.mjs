#!/usr/bin/env node
// For the release workflow: whose tests a commit may go by. When in doubt it is nobody's.
//   tested-commits.mjs            Prints HEAD and the commits before it that differ from it only in the version
//                                 (raised by HEAD itself, what `npm version` commits) and in documents.
//   tested-commits.mjs --version  The same for a pull request, without HEAD; exits 1 when it does not raise the version and nothing else.
//   tested-commits.mjs <a> <b>    Exits 1 when the two differ in more than documents.
import { execFileSync } from 'node:child_process'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const no = (why) => {
  console.error(why)
  process.exit(1)
}

/** What no test reads and no package holds. Other .md files are part of the product: skills, roles. */
const isDocument = (name) => /^docs\/.+\.md$/.test(name) || ['AGENTS.md', 'CLAUDE.md', 'test/README.md'].includes(name)
const documentsOnly = (a, b) => git('diff', '--name-only', '--no-renames', '-z', a, b).split('\0').filter(Boolean).every(isDocument)

/** The one before it on its own branch: for a merge, what it was merged into. */
const before = (commit) => git('rev-list', '--parents', '-n', '1', commit).trim().split(' ')[1]

const versionsIn = {
  'package-lock.json': (json) => [json, json.packages['']],
  'package.json': (json) => [json],
}

/** Null when all that changes is the version in package.json and package-lock.json, else what else does. */
function besidesVersion(parent, commit) {
  // ":<old mode> <new mode> <old id> <new id> <status>\t<path>"
  const changed = git('diff-tree', '-r', '--raw', '--no-renames', parent, commit).trim().split('\n')
  const names = changed.map((line) => line.split('\t')[1])
  if (names.join() !== Object.keys(versionsIn).join()) return `it changes ${names.join(', ') || 'nothing'}`
  if (!changed.every((line) => /^:100644 100644 \S+ \S+ M\t/.test(line))) return 'a file was not simply modified'
  const seen = new Set()
  for (const [file, holders] of Object.entries(versionsIn)) {
    const [was, is] = [parent, commit].map((at) => git('show', `${at}:${file}`))
    let old, now
    try { [old, now] = [was, is].map((text) => JSON.parse(text)) } catch { return `${file} is not JSON` }
    // npm writes both files this way. Text that does not come back the same could hide something, such as a key given twice.
    const written = (json) => `${JSON.stringify(json, null, 2)}\n`
    if (written(old) !== was || written(now) !== is) return `${file} is not written the way npm writes it`
    const versions = holders(old).map((holder) => holder.version)
    holders(now).forEach((holder, i) => {
      seen.add(holder.version)
      holder.version = versions[i]
    })
    if (written(now) !== was) return `${file} changes more than its version`
  }
  return seen.size === 1 && /^\d+\.\d+\.\d+(-[\w.]+)?$/.test([...seen][0]) ? null : 'the files do not agree on one version'
}

const args = process.argv.slice(2)
if (args.length === 2) {
  if (!documentsOnly(...args)) no(`${args.join(' and ')} differ in more than documents`)
} else {
  const release = args[0] === '--version', head = git('rev-parse', 'HEAD').trim(), parent = before(head)
  const besides = parent ? besidesVersion(parent, head) : 'there is no commit before it'
  if (release && besides) no(`Not only a version change: ${besides}`)
  const found = release ? [] : [head]
  if (!besides) found.push(parent)
  for (let at = found.at(-1), next; (next = before(at)) && documentsOnly(next, at); at = next) found.push(next)
  console.log(found.join('\n'))
}
