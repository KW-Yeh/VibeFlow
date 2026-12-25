/*
 * The relay (docs/features/mobile-remote): serves the phone's app and joins a
 * computer with its phones. Runs in the user's own Cloudflare account.
 */
import { CLOSE, ID_LENGTH, PAIR_ALPHABET, PAIR_CODE_LENGTH } from '../../core/src/remote/relay-protocol'
import type { Env } from './room'

export { Pairing } from './pairing'
export { Room } from './room'

const ID = `[A-Za-z0-9_-]{${ID_LENGTH}}`
const HOST = new RegExp(`^/ws/host/(${ID})$`)
const DEVICE = new RegExp(`^/ws/device/(${ID})/(${ID})$`)
const PAIR = new RegExp(`^/ws/pair/([${PAIR_ALPHABET}]{${PAIR_CODE_LENGTH}})$`)

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url)
    if (!url.pathname.startsWith('/ws/')) return env.ASSETS.fetch(request)
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 })
    // A page of another site must not use a phone's connection. A host sends no Origin.
    const from = request.headers.get('Origin')
    if (from && from !== url.origin) return new Response('Forbidden', { status: 403 })

    const address = request.headers.get('CF-Connecting-IP') ?? ''
    if (env.CONNECTIONS && !(await env.CONNECTIONS.limit({ key: address })).success) return new Response('Too many connections', { status: 429 })

    const join = (role: string, room: string, id = '') => {
      const to = new URL(url.origin)
      to.search = new URLSearchParams({ role, room, id }).toString()
      return env.ROOM.get(env.ROOM.idFromName(room)).fetch(new Request(to, request))
    }
    const host = HOST.exec(url.pathname)
    if (host) return join('host', host[1])
    const device = DEVICE.exec(url.pathname)
    if (device) return join('device', device[1], device[2])
    const pair = PAIR.exec(url.pathname)
    if (pair) {
      const room = await env.PAIRING.get(env.PAIRING.idFromName(pair[1])).claim()
      // Joined either way, so the phone can be told why in a close code.
      return room ? join('pairing', room, pair[1]) : refused()
    }
    return new Response('Not found', { status: 404 })
  },
}

function refused(): Response {
  const pair = new WebSocketPair()
  pair[1].accept()
  pair[1].close(CLOSE.badCode, 'no such code')
  return new Response(null, { status: 101, webSocket: pair[0] })
}
