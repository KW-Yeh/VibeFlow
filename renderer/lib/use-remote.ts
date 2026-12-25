import { useState, useSyncExternalStore } from 'react'

import { remoteApi } from '@/lib/api'
import type { RemoteAuditEntry, RemoteSettingsPatch, RemoteStatus } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { CONNECTION_EVENT } from '@/lib/web-bridge'

export interface RemoteState {
  /** null = not read yet, or it could not be. */
  status: RemoteStatus | null
  error: string | null
}

const EMPTY: RemoteState = { status: null, error: null }
let state = EMPTY
const listeners = new Set<() => void>()
let stop: (() => void) | null = null

function set(next: RemoteState) {
  state = next
  listeners.forEach((l) => l())
}

export async function refreshRemote(): Promise<void> {
  const api = remoteApi()
  if (!api) return
  try {
    set({ status: await api.status(), error: null })
  } catch (err) {
    set({ ...state, error: errorText(err) })
  }
}

// Every view's header shows the indicator, and the settings page reads the same thing.
function subscribe(listener: () => void) {
  listeners.add(listener)
  if (!stop) {
    const off = remoteApi()?.onChanged((status) => set({ status, error: null }))
    // Changes made while disconnected were pushed to nobody.
    const onConnection = (e: Event) => {
      if ((e as CustomEvent<{ connected: boolean }>).detail.connected) void refreshRemote()
    }
    window.addEventListener(CONNECTION_EVENT, onConnection)
    stop = () => {
      off?.()
      window.removeEventListener(CONNECTION_EVENT, onConnection)
    }
    void refreshRemote()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size > 0) return
    stop?.()
    stop = null
  }
}

/** 手機遠端 as core reports it, kept current from `remote:changed`. */
export function useRemote(): RemoteState {
  return useSyncExternalStore(subscribe, () => state, () => EMPTY)
}

type RemoteApi = NonNullable<ReturnType<typeof remoteApi>>

/** Run one action and show the status it answers with; rejects with the reason core gave. */
export async function remoteAction(run: (api: RemoteApi) => Promise<RemoteStatus>): Promise<void> {
  const api = remoteApi()
  if (!api) throw new Error('未連線到 VibeFlow core')
  set({ status: await run(api), error: null })
}

export async function readRemoteAudit(): Promise<RemoteAuditEntry[]> {
  return (await remoteApi()?.audit()) ?? []
}

/**
 * The relay's address and registration code as typed. Held by the settings
 * dialog, so its own「儲存設定」saves them too instead of dropping them.
 */
export function useRelayDraft() {
  const saved = useRemote().status?.url ?? ''
  /** null = untouched, so the saved address shows. */
  const [typedUrl, setUrl] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const url = typedUrl ?? saved
  const patch: RemoteSettingsPatch = {
    ...(url.trim() !== saved ? { url: url.trim() } : {}),
    ...(code.trim() ? { code: code.trim() } : {}),
  }
  const reset = () => {
    setUrl(null)
    setCode('')
    setError(null)
  }
  return {
    url,
    code,
    busy,
    error,
    dirty: Object.keys(patch).length > 0,
    setUrl,
    setCode,
    reset,
    /** Whether it was saved; the reason it was not is in `error`. */
    async save(): Promise<boolean> {
      setBusy(true)
      setError(null)
      try {
        await remoteAction((api) => api.configure(patch))
        reset()
        return true
      } catch (err) {
        setError(errorText(err))
        return false
      } finally {
        setBusy(false)
      }
    },
  }
}

export type RelayDraft = ReturnType<typeof useRelayDraft>
