#!/usr/bin/env node
// Puts 手機遠端's relay and phone app into your own Cloudflare account.
//
//   npm run relay:setup     the first time: also makes the registration code
//   npm run relay:deploy    a new version of the same relay
//
// Only a hash of the code goes to Cloudflare. The code itself is saved where
// this computer's VibeFlow reads it, and shown only with --show-code, for
// typing it into VibeFlow on another computer.
import { spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { createRemoteStore } from '../packages/core/src/remote/store.ts'
import { resolveStorePath } from '../packages/cli/src/task-command.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const relay = path.join(root, 'packages', 'relay')
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { profile: { type: 'string' }, 'store-path': { type: 'string' }, 'show-code': { type: 'boolean' }, 'dry-run': { type: 'boolean' } },
})
const setup = positionals[0] === 'setup'
if (!setup && positionals[0] !== 'deploy') {
  console.error('用法：npm run relay:setup 或 npm run relay:deploy')
  process.exit(2)
}

function run(args, cwd, capture = false) {
  const done = spawnSync(process.execPath, args, { cwd, stdio: capture ? ['inherit', 'pipe', 'inherit'] : 'inherit', encoding: 'utf8' })
  if (capture) process.stdout.write(done.stdout ?? '')
  if (done.status !== 0) throw new Error(`${path.basename(args[0])} 沒有成功（${done.status ?? done.error?.message}）`)
  return done.stdout ?? ''
}
const wrangler = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js')

run([path.join(root, 'scripts', 'build-mobile.mjs')], root)

const store = createRemoteStore(resolveStorePath(values['store-path'], values.profile))
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-relay-'))
try {
  const args = [wrangler, 'deploy', ...(values['dry-run'] ? ['--dry-run'] : [])]
  let code = null
  if (setup) {
    // One saved before stays: other computers may be using it.
    code = store.code() ?? randomBytes(24).toString('base64url')
    const secrets = path.join(temp, 'secrets.json')
    fs.writeFileSync(secrets, JSON.stringify({ REGISTRATION_HASH: createHash('sha256').update(code).digest('base64url') }), { mode: 0o600 })
    args.push('--secrets-file', secrets)
  }
  const said = run(args, relay, true)
  const url = said.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i)?.[0]
  if (setup && !values['dry-run']) {
    store.saveCode(code)
    if (url) store.saveConfig({ ...store.config(), url })
    console.log(`\n中繼已部署${url ? `：${url}` : '。網址請看上面 wrangler 的輸出'}`)
    console.log('網址與註冊碼已存進這台電腦的 VibeFlow。打開設定 ›「手機遠端」，開啟後按「配對手機」。')
    if (values['show-code']) console.log(`註冊碼（給另一台電腦用，不要給別人）：${code}`)
    else console.log('要讓另一台電腦也使用同一個中繼：npm run relay:setup -- --show-code')
  }
} catch (err) {
  console.error(err.message)
  process.exitCode = 1
} finally {
  fs.rmSync(temp, { recursive: true, force: true })
}
