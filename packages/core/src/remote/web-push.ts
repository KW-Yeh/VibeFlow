// Web Push payload encryption (RFC 8291, aes128gcm). The host encrypts, so the
// relay that forwards the push never sees what it says.
import { concat, fromBase64Url, utf8, type Bytes } from './bytes'

/** What PushSubscription.toJSON() gives, checked. */
export interface PushTarget {
  endpoint: string
  p256dh: string
  auth: string
}

const RECORD_SIZE = 4096
/** Push services accept 4096 bytes in all: 86 of header, 16 of tag, 1 delimiter. */
export const MAX_PUSH_PLAINTEXT = RECORD_SIZE - 86 - 16 - 1

const CURVE = { name: 'ECDH', namedCurve: 'P-256' }

async function hkdf(secret: Bytes, salt: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8))
}

/** `fixed` is for the RFC's test vector only: a real message needs its own key pair and salt. */
export async function encryptPush(
  target: Pick<PushTarget, 'p256dh' | 'auth'>,
  plaintext: string,
  fixed?: { keys: CryptoKeyPair; salt: Bytes }
): Promise<Bytes> {
  const body = utf8(plaintext)
  if (body.length > MAX_PUSH_PLAINTEXT) throw new Error('PUSH_TOO_LARGE')
  const receiver = fromBase64Url(target.p256dh)
  const keys = fixed?.keys ?? ((await crypto.subtle.generateKey(CURVE, false, ['deriveBits'])) as CryptoKeyPair)
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const sender = new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey))
  const receiverKey = await crypto.subtle.importKey('raw', receiver, CURVE, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: receiverKey }, keys.privateKey, 256))

  const ikm = await hkdf(shared, fromBase64Url(target.auth), concat(utf8('WebPush: info\0'), receiver, sender), 32)
  const contentKey = await hkdf(ikm, salt, utf8('Content-Encoding: aes128gcm\0'), 16)
  const nonce = await hkdf(ikm, salt, utf8('Content-Encoding: nonce\0'), 12)
  const aes = await crypto.subtle.importKey('raw', contentKey, 'AES-GCM', false, ['encrypt'])
  // 0x02 marks the last (here the only) record.
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aes, concat(body, new Uint8Array([2])))

  const header = new Uint8Array(21)
  header.set(salt)
  new DataView(header.buffer).setUint32(16, RECORD_SIZE)
  header[20] = sender.length
  return concat(header, sender, new Uint8Array(sealed))
}

