import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createAutostart, runValue } from '../packages/cli/src/autostart.ts'
import { makeTmpDirSync } from './support/tmp.mjs'

test('on macOS it is a LaunchAgent that starts this CLI without a browser, and goes when turned off', () => {
  const home = makeTmpDirSync('vf-auto-')
  const a = createAutostart({ cliEntry: '/opt/A & B/vibeflow.mjs', userDataDir: '/data', platform: 'darwin', home, node: '/bin/node', path: '/opt/homebrew/bin:/usr/bin' })
  assert.deepEqual(a.status(), { supported: true, enabled: false })
  assert.deepEqual(a.set(true), { supported: true, enabled: true })
  const file = path.join(home, 'Library/LaunchAgents/com.vibeflow.host.plist')
  const text = fs.readFileSync(file, 'utf8')
  assert.deepEqual([...text.matchAll(/^ {4}<string>(.*)<\/string>$/gm)].map((m) => m[1]), ['/bin/node', '/opt/A &amp; B/vibeflow.mjs', '--no-open', '--store-path', '/data'])
  assert.match(text, /\/opt\/homebrew\/bin:\/usr\/bin/)
  assert.equal(a.set(false).enabled, false)
  assert.equal(fs.existsSync(file), false)
  a.set(false)
})

test('on Windows it is a Run key; off again only removes one that is there', () => {
  let value = null
  const calls = []
  const reg = (args) => {
    calls.push(args[0])
    if (args[0] === 'add') value = args[args.indexOf('/d') + 1]
    if (args[0] === 'delete') value = null
    return args[0] === 'query' ? value !== null : true
  }
  const a = createAutostart({ cliEntry: 'C:\\npm\\vibeflow.mjs', userDataDir: 'C:\\My Data', platform: 'win32', node: 'C:\\Program Files\\node.exe', reg })
  assert.equal(a.set(false).enabled, false)
  assert.ok(!calls.includes('delete'))
  assert.equal(a.set(true).enabled, true)
  assert.equal(value, 'cmd.exe /d /c start "VibeFlow" /min "C:\\Program Files\\node.exe" "C:\\npm\\vibeflow.mjs" --no-open --store-path "C:\\My Data"')
  assert.equal(value, runValue(['C:\\Program Files\\node.exe', 'C:\\npm\\vibeflow.mjs', '--no-open', '--store-path', 'C:\\My Data']))
  assert.equal(a.set(false).enabled, false)
})

test('a source checkout, npx and Linux are told it is not supported', () => {
  for (const more of [{ cliEntry: null }, { cliEntry: '/home/me/.npm/_npx/1/vibeflow.mjs' }, { platform: 'linux' }]) {
    const a = createAutostart({ cliEntry: '/x/vibeflow.mjs', userDataDir: '/data', platform: 'darwin', home: '/nowhere', ...more })
    assert.deepEqual(a.status(), { supported: false, enabled: false })
    assert.throws(() => a.set(true), /macOS 或 Windows/)
  }
})
