/*
 * This phone's one push subscription. Browsers bind it to one relay key, and
 * every paired computer is sent the same subscription and the same choices.
 */
import { fromBase64Url, toBase64Url } from '../../core/src/remote/bytes'
import type { PushPrefs, RemoteCommand } from '../../core/src/remote/protocol'

export type PushPermission = 'unsupported' | 'default' | 'denied' | 'granted'
export type Subscription = NonNullable<Extract<RemoteCommand, { name: 'push' }>['subscription']>

export function permission(): PushPermission {
  if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) return 'unsupported'
  return Notification.permission
}

/** Only from a tap: iPhone does not ask otherwise. */
export async function askPermission(): Promise<PushPermission> {
  if (permission() === 'default') await Notification.requestPermission()
  return permission()
}

const keyOf = (s: PushSubscription): string | null => (s.options.applicationServerKey ? toBase64Url(new Uint8Array(s.options.applicationServerKey)) : null)

function plain(s: PushSubscription): Subscription | null {
  const { endpoint, keys } = s.toJSON()
  return endpoint && keys?.p256dh && keys.auth ? { endpoint, p256dh: keys.p256dh, auth: keys.auth } : null
}

export async function currentSubscription(): Promise<{ subscription: Subscription; vapid: string | null } | null> {
  const registration = await navigator.serviceWorker.getRegistration('/')
  const found = await registration?.pushManager.getSubscription()
  const subscription = found && plain(found)
  return subscription ? { subscription, vapid: keyOf(found!) } : null
}

/** A subscription for `vapid`, made anew when there is none or it is for another key. */
export async function subscribe(vapid: string): Promise<Subscription | null> {
  const registration = await navigator.serviceWorker.ready
  const old = await registration.pushManager.getSubscription()
  if (old && keyOf(old) === vapid) return plain(old)
  await old?.unsubscribe()
  return plain(await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(vapid) }))
}

export async function unsubscribe(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration('/')
  await (await registration?.pushManager.getSubscription())?.unsubscribe()
}

/** What a computer was last sent, to know when it has to be sent again. */
export const signature = (subscription: Subscription | null, prefs: PushPrefs): string =>
  JSON.stringify([subscription && [subscription.endpoint, subscription.p256dh, subscription.auth], prefs.waiting, prefs.done, prefs.night, prefs.hideTitle])

export interface SentRecord {
  signature: string
  at: number
}

const AGAIN_MS = 24 * 3600_000

/** Sent again each day too: the computer drops a subscription the push service refused. */
export const mustSend = (sent: SentRecord | undefined, wanted: string, now: number): boolean =>
  !sent || sent.signature !== wanted || now - sent.at > AGAIN_MS
