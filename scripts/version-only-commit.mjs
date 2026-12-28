#!/usr/bin/env node
// Prints the parent of HEAD when all HEAD does is change the version in package.json and
// package-lock.json (what `npm version` commits); exits 1 for anything else, a git error
// included. The release workflow then goes by the parent's tests, so when in doubt it is no.
import { execFileSync } from 'node:child_process'

const FILES = ['package-lock.json', 'package.json']
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
const no = (why) => {
  console.error(`Not only a version change: ${why}`)
  process.exit(1)
}

const [, parent, ...others] = git('rev-list', '--parents', '-n', '1', 'HEAD').trim().split(' ')
if (!parent || others.length) no('HEAD does not have exactly one parent')

// ":<old mode> <new mode> <old id> <new id> <status>\t<path>"
const changed = git('diff-tree', '-r', '--raw', '--no-renames', parent, 'HEAD').trim().split('\n')
const names = changed.map((line) => line.split('\t')[1])
if (names.join() !== FILES.join()) no(`it changes ${names.join(', ') || 'nothing'}`)
if (!changed.every((line) => /^:100644 100644 \S+ \S+ M\t/.test(line))) no('a file was not simply modified')

const versionsIn = {
  'package.json': (json) => [json],
  'package-lock.json': (json) => [json, json.packages['']],
}
const seen = new Set()
for (const file of FILES) {
  const [before, after] = [parent, 'HEAD'].map((commit) => git('show', `${commit}:${file}`))
  const [old, now] = [before, after].map((text) => JSON.parse(text))
  // npm writes both files this way. Text that does not come back the same could hide something, such as a key given twice.
  const written = (json) => `${JSON.stringify(json, null, 2)}\n`
  if (written(old) !== before || written(now) !== after) no(`${file} is not written the way npm writes it`)
  const was = versionsIn[file](old)
  versionsIn[file](now).forEach((holder, i) => {
    seen.add(holder.version)
    holder.version = was[i].version
  })
  if (written(now) !== before) no(`${file} changes more than its version`)
}
if (seen.size !== 1 || !/^\d+\.\d+\.\d+(-[\w.]+)?$/.test([...seen][0])) no('the files do not agree on one version')
console.log(parent)
