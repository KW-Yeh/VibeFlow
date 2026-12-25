import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare'
import { WebSocket } from 'ws'

export const REGISTRATION_CODE = 'test-registration-code'

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.webmanifest': 'application/manifest+json', '.png': 'image/png' }

/** The built phone app (`npm run build:mobile`) under the headers it is deployed with, Cloudflare's file server aside. */
function serve(dir) {
  const rule = fs.readFileSync(path.join(dir, '_headers'), 'utf8').split(/^\/\*$/m)[1].split(/^\S/m)[0]
  const headers = Object.fromEntries(rule.split('\n').map((l) => /^ {2}([\w-]+): (.+)$/.exec(l.trimEnd())).filter(Boolean).map((m) => [m[1], m[2]]))
  return (request) => {
    const { pathname } = new URL(request.url)
    const file = path.join(dir, path.normalize(pathname === '/' ? '/index.html' : pathname))
    const found = file.startsWith(dir) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(dir, 'index.html')
    return new Response(fs.readFileSync(found), { headers: { ...headers, 'Content-Type': TYPES[path.extname(found)] ?? 'application/octet-stream' } })
  }
}

/** The real relay in workerd, on a local port. */
export async function startRelay(t, { registration = REGISTRATION_CODE, outbound, perMinute, app } = {}) {
  const { outputFiles } = await build({
    entryPoints: [fileURLToPath(new URL('../../packages/relay/src/worker.ts', import.meta.url))],
    bundle: true, format: 'esm', write: false, external: ['cloudflare:workers'], logLevel: 'error',
  })
  const mf = new Miniflare(convertV4MiniflareOptions({
    modules: true,
    script: outputFiles[0].text,
    compatibilityDate: '2026-12-01',
    host: '127.0.0.1',
    port: 0,
    durableObjects: { ROOM: { className: 'Room', useSQLite: true }, PAIRING: { className: 'Pairing', useSQLite: true } },
    bindings: registration ? { REGISTRATION_HASH: createHash('sha256').update(registration).digest('base64url') } : {},
    ...(outbound ? { outboundService: outbound } : {}),
    ...(perMinute ? { ratelimits: { CONNECTIONS: { namespace_id: '1', simple: { limit: perMinute, period: 60 } } } } : {}),
    serviceBindings: { ASSETS: app ? serve(app) : () => new Response('app') },
  }))
  t.after(() => mf.dispose())
  const url = (await mf.ready).origin
  return { url, mf }
}

/** A raw socket that keeps what it was sent, in order. */
export function dial(url, path, headers) {
  const socket = new WebSocket(url.replace('http', 'ws') + path, { headers })
  socket.binaryType = 'nodebuffer'
  const got = []
  const waiting = []
  const give = (value) => (waiting.length ? waiting.shift()(value) : got.push(value))
  socket.on('message', (data, binary) => give(binary ? data : data.toString() === 'pong' ? 'pong' : JSON.parse(data.toString())))
  socket.on('error', () => {})
  const closed = new Promise((resolve) => socket.on('close', (code) => { give({ closed: code }); resolve(code) }))
  return {
    socket, closed,
    next: () => (got.length ? Promise.resolve(got.shift()) : new Promise((resolve) => waiting.push(resolve))),
    send: (value) => socket.send(typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value)),
    pending: got,
  }
}
