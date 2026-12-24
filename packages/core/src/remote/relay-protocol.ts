/*
 * What the relay itself reads. Everything between the host and a phone is
 * inside `payload`, sealed. Types and constants only, shared by all three.
 *
 * A socket starts with the relay's challenge. Control messages are JSON text;
 * payloads are binary, and on the host's socket carry the device's id in front.
 */

/** `keyId()` is always this long. */
export const ID_LENGTH = 24
/** First byte of a payload. */
export const FRAME = { start: 0, answer: 1, sealed: 2 } as const

/** Why the relay closed a socket. */
export const CLOSE = {
  replaced: 4000,
  badMessage: 4400,
  /** The signature or the registration code is wrong. */
  denied: 4401,
  /** This phone is not on the host's list (any more). */
  revoked: 4403,
  /** The code is wrong, used, or older than ten minutes. */
  badCode: 4404,
  timeout: 4408,
} as const

export const PAIR_CODE_TTL_MS = 10 * 60_000
/** No 0/O, 1/I/L: people read it off one screen and type it on another. */
export const PAIR_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'
export const PAIR_CODE_LENGTH = 8

/**
 * What both ends mix into the handshake. The version here is the sealing's own:
 * two apps of different ages must still be able to say so to each other.
 */
export const sealContext = (room: string, device: string): string => `vibeflow-remote seal 1/${room}/${device}`

export const PING = 'ping'
export const PONG = 'pong'

export type RelayToClient = { t: 'challenge'; nonce: string }

export type HostToRelay =
  /** `code` is only needed the first time this computer uses the relay. */
  | { t: 'auth'; sign: string; signature: string; code?: string }
  /** Every phone that may connect; one left out is cut off at once. */
  | { t: 'devices'; list: { id: string; sign: string }[] }
  | { t: 'pair-open'; code: string }
  | { t: 'pair-close' }
  | { t: 'pair'; data: unknown }
  | { t: 'push'; id: string; endpoint: string; body: string; topic: string; ttl: number }

export type RelayToHost =
  | { t: 'ready'; online: string[] }
  | { t: 'online'; device: string }
  | { t: 'offline'; device: string }
  /** The list is in force: only now may a new phone be told it is allowed. */
  | { t: 'devices-saved' }
  /** `ok: false` = the code is in use; try another. */
  | { t: 'pair-opened'; code: string; ok: boolean }
  | { t: 'pair-joined' }
  | { t: 'pair-left' }
  | { t: 'pair'; data: unknown }
  | { t: 'push-result'; id: string; status: number; reason: string }

export type DeviceToRelay = { t: 'auth'; signature: string }

export type RelayToDevice =
  /** `vapid` is the key a push subscription is made for. */
  | { t: 'ready'; host: boolean; vapid: string }
  | { t: 'host'; online: boolean }

/** The phone that is pairing talks to the host in the clear; the six digits are what protects it. */
export type RelayToPairing = { t: 'joined' } | { t: 'pair'; data: unknown }
export type PairingToRelay = { t: 'pair'; data: unknown }

/** Inside `pair`. See the pairing section of crypto.ts for why the order matters. */
export type PairingStep =
  | { step: 'commit'; commitment: string; host: string }
  | { step: 'phone'; sign: string; dh: string; nonce: string; name: string }
  | { step: 'open'; sign: string; dh: string; nonce: string }
  | { step: 'allowed' }
  | { step: 'refused' }
