/*
 * What keeps the relay blind (docs/features/mobile-remote/spec.md, S2 and S5).
 * Shared by the host and the phone, so WebCrypto only.
 *
 * The connection is Noise_KK_P256_AESGCM_SHA256: the published KK pattern, with
 * P-256 because WebCrypto can keep that private key unexportable on the phone.
 * https://noiseprotocol.org/noise.html
 */
import { concat, fromBase64Url, toBase64Url, utf8, type Bytes } from './bytes'

const ECDH = { name: 'ECDH', namedCurve: 'P-256' }
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' }
const SIGN = { name: 'ECDSA', hash: 'SHA-256' }
const POINT = 65
const TAG = 16

const sha256 = async (data: Bytes): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest('SHA-256', data))

/** Every part with its length in front, so no two lists of parts read the same. */
function frame(...parts: Uint8Array[]): Bytes {
  return concat(...parts.flatMap((part) => {
    const size = new Uint8Array(4)
    new DataView(size.buffer).setUint32(0, part.length)
    return [size, part]
  }))
}

// ---------------------------------------------------------------- identities

/** One side's long-lived keys: `sign` proves who it is to the relay, `dh` opens the sealed connection. */
export interface Identity {
  sign: CryptoKeyPair
  dh: CryptoKeyPair
}

/** Raw public keys, base64url. */
export interface PublicIdentity {
  sign: string
  dh: string
}

export type StoredIdentity = { sign: JsonWebKey; dh: JsonWebKey }

/** The phone keeps its keys unexportable; the host needs them in a file. */
export async function createIdentity(extractable: boolean): Promise<Identity> {
  const [sign, dh] = await Promise.all([
    crypto.subtle.generateKey(ECDSA, extractable, ['sign', 'verify']),
    crypto.subtle.generateKey(ECDH, extractable, ['deriveBits']),
  ])
  return { sign: sign as CryptoKeyPair, dh: dh as CryptoKeyPair }
}

const rawPublic = async (key: CryptoKey): Promise<Bytes> => new Uint8Array((await crypto.subtle.exportKey('raw', key)) as ArrayBuffer)

export async function publicIdentity(identity: Identity): Promise<PublicIdentity> {
  const [sign, dh] = await Promise.all([rawPublic(identity.sign.publicKey), rawPublic(identity.dh.publicKey)])
  return { sign: toBase64Url(sign), dh: toBase64Url(dh) }
}

export async function exportIdentity(identity: Identity): Promise<StoredIdentity> {
  const [sign, dh] = await Promise.all([crypto.subtle.exportKey('jwk', identity.sign.privateKey), crypto.subtle.exportKey('jwk', identity.dh.privateKey)])
  return { sign: sign as JsonWebKey, dh: dh as JsonWebKey }
}

type Use = 'sign' | 'verify' | 'deriveBits'

export async function importIdentity(stored: StoredIdentity): Promise<Identity> {
  const pair = async (jwk: JsonWebKey, algorithm: typeof ECDH, uses: Use[], publicUses: Use[]): Promise<CryptoKeyPair> => {
    const { d: _private, key_ops: _ops, ...open } = jwk
    const [privateKey, publicKey] = await Promise.all([
      crypto.subtle.importKey('jwk', { ...open, d: jwk.d }, algorithm, true, uses),
      crypto.subtle.importKey('jwk', open, algorithm, true, publicUses),
    ])
    return { privateKey, publicKey }
  }
  const [sign, dh] = await Promise.all([pair(stored.sign, ECDSA, ['sign'], ['verify']), pair(stored.dh, ECDH, ['deriveBits'], [])])
  return { sign, dh }
}

/** Throws unless both are points on the curve. */
export async function checkPublicIdentity(value: PublicIdentity): Promise<PublicIdentity> {
  await Promise.all([
    crypto.subtle.importKey('raw', fromBase64Url(value.sign), ECDSA, false, ['verify']),
    crypto.subtle.importKey('raw', fromBase64Url(value.dh), ECDH, false, []),
  ])
  return { sign: value.sign, dh: value.dh }
}

/** A short name for a signing key: the host's names its room, a phone's names the device. */
export async function keyId(sign: string): Promise<string> {
  return toBase64Url((await sha256(frame(utf8('vibeflow key id'), fromBase64Url(sign)))).subarray(0, 18))
}

// ---------------------------------------------------------------- the relay's challenge

/** What a side signs to connect. The origin and room keep an answer from working anywhere else. */
export interface Challenge {
  origin: string
  room: string
  role: 'host' | 'device'
  nonce: string
}

const challengeBytes = (c: Challenge) => frame(utf8('vibeflow relay challenge 1'), utf8(c.origin), utf8(c.room), utf8(c.role), utf8(c.nonce))

export async function signChallenge(identity: Identity, challenge: Challenge): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.sign(SIGN, identity.sign.privateKey, challengeBytes(challenge))))
}

export async function verifyChallenge(sign: string, challenge: Challenge, signature: string): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey('raw', fromBase64Url(sign), ECDSA, false, ['verify'])
    return await crypto.subtle.verify(SIGN, key, fromBase64Url(signature), challengeBytes(challenge))
  } catch {
    return false
  }
}

// ---------------------------------------------------------------- pairing

/*
 * Numeric comparison, as Bluetooth pairing does it: the host commits to its keys
 * and a nonce, the phone answers with its own, and only then does the host open
 * the commitment. A relay that swaps keys has to choose before it knows the
 * number, so it matches one time in a million.
 */
export const pairingNonce = (): string => toBase64Url(crypto.getRandomValues(new Uint8Array(32)))

export interface PairingSide extends PublicIdentity {
  nonce: string
}

const sideBytes = (side: PairingSide) => frame(fromBase64Url(side.sign), fromBase64Url(side.dh), fromBase64Url(side.nonce))

export async function pairingCommitment(host: PairingSide): Promise<string> {
  return toBase64Url(await sha256(frame(utf8('vibeflow pairing commitment 1'), sideBytes(host))))
}

/** The six digits both screens show. */
export async function pairingNumber(host: PairingSide, phone: PairingSide): Promise<string> {
  const hash = await sha256(frame(utf8('vibeflow pairing number 1'), sideBytes(host), sideBytes(phone)))
  return String(new DataView(hash.buffer).getBigUint64(0) % 1_000_000n).padStart(6, '0')
}

// ---------------------------------------------------------------- Noise

async function hmac(key: Bytes, data: Bytes): Promise<Bytes> {
  const imported = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', imported, data))
}

async function hkdf2(chainingKey: Bytes, input: Bytes): Promise<[Bytes, Bytes]> {
  const temp = await hmac(chainingKey, input)
  const first = await hmac(temp, new Uint8Array([1]))
  return [first, await hmac(temp, concat(first, new Uint8Array([2])))]
}

const aesKey = (raw: Bytes) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])

function nonceBytes(counter: number): Bytes {
  const nonce = new Uint8Array(12)
  new DataView(nonce.buffer).setBigUint64(4, BigInt(counter))
  return nonce
}

const seal = async (key: CryptoKey, counter: number, ad: Bytes, plain: Bytes): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonceBytes(counter), additionalData: ad }, key, plain))
const unseal = async (key: CryptoKey, counter: number, ad: Bytes, sealed: Bytes): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonceBytes(counter), additionalData: ad }, key, sealed))

const NAME = utf8('Noise_KK_P256_AESGCM_SHA256')
const EMPTY: Bytes = new Uint8Array(0)

/** Noise's SymmetricState; each `mixKey` starts a new key, used once. */
class Transcript {
  private ck: Bytes
  private h: Bytes
  private k: CryptoKey | null = null

  constructor() {
    this.ck = concat(NAME, new Uint8Array(32 - NAME.length))
    this.h = this.ck
  }

  async mixHash(data: Bytes): Promise<void> {
    this.h = await sha256(concat(this.h, data))
  }

  async mixKey(privateKey: CryptoKey, publicRaw: Bytes): Promise<void> {
    const point = await crypto.subtle.importKey('raw', publicRaw, ECDH, false, [])
    // `never`: the relay's type definitions misspell `public`, and this file is checked with both.
    const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: point } as never, privateKey, 256))
    const [ck, key] = await hkdf2(this.ck, shared)
    this.ck = ck
    this.k = await aesKey(key)
  }

  /** The empty payload's tag: proves the sender holds the keys mixed so far. */
  async prove(): Promise<Bytes> {
    const tag = await seal(this.k!, 0, this.h, EMPTY)
    await this.mixHash(tag)
    return tag
  }

  async check(tag: Bytes): Promise<void> {
    await unseal(this.k!, 0, this.h, tag)
    await this.mixHash(tag)
  }

  async split(): Promise<[CryptoKey, CryptoKey]> {
    const [a, b] = await hkdf2(this.ck, EMPTY)
    return Promise.all([aesKey(a), aesKey(b)])
  }
}

/**
 * One connection's sealed messages. Each carries the next number in its nonce,
 * so one that was changed, dropped, repeated or reordered does not open, and
 * after that nothing does.
 */
export class Channel {
  private readonly sendKey: CryptoKey
  private readonly receiveKey: CryptoKey
  private sent = 0
  private received = 0
  private broken = false
  private reading: Promise<unknown> = Promise.resolve()

  constructor(sendKey: CryptoKey, receiveKey: CryptoKey) {
    this.sendKey = sendKey
    this.receiveKey = receiveKey
  }

  /** Send in the order `seal` was called, or the other side stops. */
  seal(text: string): Promise<Bytes> {
    return seal(this.sendKey, this.sent++, EMPTY, utf8(text))
  }

  open(sealed: Bytes): Promise<string> {
    const next = this.reading.then(async () => {
      if (this.broken) throw new Error('CHANNEL_BROKEN')
      try {
        const plain = await unseal(this.receiveKey, this.received, EMPTY, sealed)
        this.received += 1
        return new TextDecoder().decode(plain)
      } catch {
        this.broken = true
        throw new Error('CHANNEL_BROKEN')
      }
    })
    this.reading = next.catch(() => undefined)
    return next
  }
}

export interface HandshakeOptions {
  local: Identity
  /** The other side's `dh` key, known from pairing. */
  remote: string
  /** What both must agree on: protocol version, room, device. */
  context: string
  /** For the test's fixed vector only. */
  ephemeral?: CryptoKeyPair
}

const newEphemeral = async () => (await crypto.subtle.generateKey(ECDH, false, ['deriveBits'])) as CryptoKeyPair

async function begin(options: HandshakeOptions, initiatorStatic: Bytes, responderStatic: Bytes): Promise<Transcript> {
  const transcript = new Transcript()
  await transcript.mixHash(utf8(options.context))
  await transcript.mixHash(initiatorStatic)
  await transcript.mixHash(responderStatic)
  return transcript
}

/** The phone's side: send `message`, then `finish` with the host's reply. */
export async function startHandshake(options: HandshakeOptions): Promise<{ message: Bytes; finish: (reply: Bytes) => Promise<Channel> }> {
  const remote = fromBase64Url(options.remote)
  const transcript = await begin(options, await rawPublic(options.local.dh.publicKey), remote)
  const e = options.ephemeral ?? (await newEphemeral())
  const ePublic = await rawPublic(e.publicKey)
  await transcript.mixHash(ePublic)
  await transcript.mixKey(e.privateKey, remote)
  await transcript.mixKey(options.local.dh.privateKey, remote)
  const message = concat(ePublic, await transcript.prove())
  return {
    message,
    finish: async (reply) => {
      if (reply.length !== POINT + TAG) throw new Error('BAD_HANDSHAKE')
      const re = reply.slice(0, POINT)
      await transcript.mixHash(re)
      await transcript.mixKey(e.privateKey, re)
      await transcript.mixKey(options.local.dh.privateKey, re)
      await transcript.check(reply.slice(POINT))
      const [toHost, toPhone] = await transcript.split()
      return new Channel(toHost, toPhone)
    },
  }
}

/**
 * The host's side. A first message can be a recording: only whoever sent it can
 * use the channel, so nothing may be shown or replaced before a message opens.
 */
export async function answerHandshake(options: HandshakeOptions, message: Bytes): Promise<{ reply: Bytes; channel: Channel }> {
  if (message.length !== POINT + TAG) throw new Error('BAD_HANDSHAKE')
  const remote = fromBase64Url(options.remote)
  const transcript = await begin(options, remote, await rawPublic(options.local.dh.publicKey))
  const re = message.slice(0, POINT)
  await transcript.mixHash(re)
  await transcript.mixKey(options.local.dh.privateKey, re)
  await transcript.mixKey(options.local.dh.privateKey, remote)
  await transcript.check(message.slice(POINT))
  const e = options.ephemeral ?? (await newEphemeral())
  const ePublic = await rawPublic(e.publicKey)
  await transcript.mixHash(ePublic)
  await transcript.mixKey(e.privateKey, re)
  await transcript.mixKey(e.privateKey, remote)
  const reply = concat(ePublic, await transcript.prove())
  const [toHost, toPhone] = await transcript.split()
  return { reply, channel: new Channel(toPhone, toHost) }
}
