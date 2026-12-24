/*
 * 手機遠端 as this computer's own settings page shows it (channels `remote:*`).
 * Types only: the renderer imports them.
 */

export interface RemoteDeviceInfo {
  id: string
  name: string
  pairedAt: number
  lastSeenAt: number | null
  online: boolean
  /** It has a push subscription. */
  notifies: boolean
}

export type RemotePairing =
  /** The code is on screen; `url` opens the phone's app with it filled in. */
  | { stage: 'code'; code: string; url: string; expiresAt: number }
  /** A phone used the code: both screens show `number`, and only this one can allow it. */
  | { stage: 'compare'; number: string; name: string; expiresAt: number }
  /** It ended without a phone; shown until another one starts. */
  | { stage: 'failed'; reason: string }
  | { stage: 'done'; name: string }

export interface RemoteStatus {
  enabled: boolean
  /** The relay's https origin, or ''. */
  url: string
  /** A registration code is saved. The code itself never comes back. */
  hasCode: boolean
  /** Keep this computer from sleeping while remote is on. */
  keepAwake: boolean
  link: 'off' | 'connecting' | 'online'
  /** Why it is not online, for people. */
  problem?: string
  devices: RemoteDeviceInfo[]
  pairing: RemotePairing | null
}

export interface RemoteSettingsPatch {
  enabled?: boolean
  url?: string
  code?: string
  keepAwake?: boolean
}

export interface RemoteAuditEntry {
  at: number
  /** The phone's name; a revoked one keeps the name it had. */
  device: string
  /** What it did, for people: 「允許一次」. */
  what: string
  target?: string
  /** Absent = it worked. */
  failed?: string
}
