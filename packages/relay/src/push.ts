// Sending a push the host already encrypted: the relay only signs it (VAPID, RFC 8292).
import { toBase64Url, utf8 } from '../../core/src/remote/bytes'

/**
 * Only push services browsers use. The endpoint comes from a phone, so anything
 * else would let a paired device make the relay request a URL of its choice.
 */
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /(^|\.)push\.apple\.com$/,
  /(^|\.)push\.services\.mozilla\.com$/,
  /(^|\.)notify\.windows\.com$/,
]

export function isPushEndpoint(endpoint: string): boolean {
  let url: URL
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  return url.protocol === 'https:' && !url.port && !url.username && !url.password && PUSH_HOSTS.some((host) => host.test(url.hostname))
}

export interface VapidKeys {
  publicKey: JsonWebKey
  privateKey: JsonWebKey
}

const SIGNING = { name: 'ECDSA', namedCurve: 'P-256' }

export async function createVapidKeys(): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey(SIGNING, true, ['sign', 'verify'])) as CryptoKeyPair
  return {
    publicKey: (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey,
    privateKey: (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey,
  }
}

/** The uncompressed point, as PushManager.subscribe({ applicationServerKey }) wants it. */
export async function vapidPublicKey(keys: VapidKeys): Promise<string> {
  const key = await crypto.subtle.importKey('jwk', keys.publicKey, SIGNING, true, ['verify'])
  return toBase64Url(new Uint8Array((await crypto.subtle.exportKey('raw', key)) as ArrayBuffer))
}

export async function vapidAuthorization(keys: VapidKeys, endpoint: string, subject: string, now = Date.now()): Promise<string> {
  const encode = (value: unknown) => toBase64Url(utf8(JSON.stringify(value)))
  const claims = { aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject }
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode(claims)}`
  const key = await crypto.subtle.importKey('jwk', keys.privateKey, SIGNING, false, ['sign'])
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(unsigned))
  return `vapid t=${unsigned}.${toBase64Url(new Uint8Array(signature))}, k=${await vapidPublicKey(keys)}`
}

/**
 * A Topic header for any name. Apple refuses one that does not decode as
 * base64url (BadWebPushTopic, seen on iOS 18.7), and 32 characters is the limit.
 */
export async function pushTopic(name: string): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(name)))
  return toBase64Url(hash.subarray(0, 24))
}

export interface PushRequest {
  endpoint: string
  body: Uint8Array<ArrayBuffer>
  /** Seconds the push service keeps it for a phone that is off. */
  ttl: number
  /** A newer push with the same topic replaces one not delivered yet. */
  topic?: string
}

export async function sendPush(keys: VapidKeys, subject: string, push: PushRequest): Promise<{ status: number; reason: string }> {
  if (!isPushEndpoint(push.endpoint)) return { status: 0, reason: 'ENDPOINT_NOT_ALLOWED' }
  const response = await fetch(push.endpoint, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      Authorization: await vapidAuthorization(keys, push.endpoint, subject),
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(push.ttl),
      Urgency: 'high',
      ...(push.topic ? { Topic: await pushTopic(push.topic) } : {}),
    },
    body: push.body,
  })
  return { status: response.status, reason: response.ok ? '' : (await response.text()).slice(0, 200) }
}
