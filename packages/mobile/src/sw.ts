/*
 * The service worker: opens the app without a network, and shows what the
 * computer pushes. A new version installs beside the running one and takes over
 * when the app is next opened, so a page never mixes files of two builds.
 */
import { db } from './db'
import { checkTarget, openPath, type OpenTarget } from './launch'

/** Path → SHA-256 of what must be there; null = the page itself, checked by the files it names. */
declare const __FILES__: Record<string, string | null>
declare const __ENTRY__: string[]
declare const __VERSION__: string

interface ExtendableEvent extends Event { waitUntil(work: Promise<unknown>): void }
interface FetchEvent extends ExtendableEvent { request: Request; respondWith(response: Promise<Response>): void }
interface PushEvent extends ExtendableEvent { data: { json(): unknown } | null }
interface NotificationEvent extends ExtendableEvent { notification: Notification }
interface WindowClient { focus(): Promise<WindowClient>; postMessage(message: unknown): void }
interface WorkerScope {
  registration: ServiceWorkerRegistration
  location: Location
  clients: { matchAll(options: { type: 'window'; includeUncontrolled: boolean }): Promise<WindowClient[]>; openWindow(url: string): Promise<unknown> }
  skipWaiting(): Promise<void>
  addEventListener(type: 'install' | 'activate', run: (event: ExtendableEvent) => void): void
  addEventListener(type: 'fetch', run: (event: FetchEvent) => void): void
  addEventListener(type: 'push', run: (event: PushEvent) => void): void
  addEventListener(type: 'notificationclick', run: (event: NotificationEvent) => void): void
  addEventListener(type: 'message', run: (event: MessageEvent) => void): void
}
const worker = self as unknown as WorkerScope

const CACHE = `app-${__VERSION__}`
const base64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes)))

/** Everything of this build or nothing: a deploy may be under way while it is fetched. */
async function install(): Promise<void> {
  const files = await Promise.all(Object.entries(__FILES__).map(async ([path, hash]) => {
    const response = await fetch(new Request(path, { cache: 'reload' }))
    if (!response.ok || response.redirected) throw new Error('UNAVAILABLE')
    const body = await response.clone().arrayBuffer()
    if (hash ? base64(await crypto.subtle.digest('SHA-256', body)) !== hash : !__ENTRY__.every((name) => new TextDecoder().decode(body).includes(name))) throw new Error('OTHER_BUILD')
    return [path, response] as const
  }))
  const cache = await caches.open(CACHE)
  await Promise.all(files.map(([path, response]) => cache.put(path, response)))
}

worker.addEventListener('install', (event) => event.waitUntil(install()))

worker.addEventListener('activate', (event) => event.waitUntil(
  caches.keys().then((names) => Promise.all(names.filter((name) => name !== CACHE).map((name) => caches.delete(name))))
))

worker.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== worker.location.origin || url.pathname.startsWith('/ws/')) return
  const path = request.mode === 'navigate' ? '/' : url.pathname
  if (!(path in __FILES__)) return
  event.respondWith(caches.open(CACHE).then((cache) => cache.match(path)).then((kept) => kept ?? fetch(request)))
})

/** The person asked for the new version now; the page reloads as it takes over. */
worker.addEventListener('message', (event) => { if (event.data === 'activate') void worker.skipWaiting() })

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '')

worker.addEventListener('push', (event) => {
  let data: Record<string, unknown> = {}
  try {
    data = (event.data?.json() ?? {}) as Record<string, unknown>
  } catch { /* iOS ends the subscription of an app that shows nothing, so something is shown. */ }
  // Without `renotify`, the next question of a card replaces the last one in silence.
  event.waitUntil(worker.registration.showNotification(text(data.title, 200) || 'VibeFlow', {
    body: text(data.body, 500) || (data.title ? '' : '有一件事等你'),
    icon: '/icon-192.png',
    ...(text(data.tag, 200) ? { tag: text(data.tag, 200), renotify: true } : {}),
    data: checkTarget(data.host, data.item),
  }))
})

async function open(target: OpenTarget | null): Promise<void> {
  // Kept as well: iOS may drop the message to an app it is still waking up.
  if (target) await db.set('open', { ...target, at: Date.now() }).catch(() => undefined)
  const [client] = await worker.clients.matchAll({ type: 'window', includeUncontrolled: true })
  if (!client) return void (await worker.clients.openWindow(target ? openPath(target) : '/'))
  await client.focus().catch(() => undefined)
  client.postMessage('open')
}

worker.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(open(event.notification.data as OpenTarget | null))
})
