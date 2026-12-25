import { build } from 'esbuild'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { convertV4MiniflareOptions, Miniflare, Response } from 'miniflare'
import { WebSocket } from 'ws'

export const REGISTRATION_CODE = 'test-registration-code'

/** The real relay in workerd, on a local port. */
export async function startRelay(t, { registration = REGISTRATION_CODE, outbound, perMinute } = {}) {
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
    serviceBindings: { ASSETS: () => new Response('app') },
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
