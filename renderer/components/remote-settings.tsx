import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { AnimatePresence } from 'motion/react'
import { Bell, BellOff, ExternalLink, Loader2, Moon, RefreshCw, Smartphone } from 'lucide-react'

import { RemotePairingDialog } from '@/components/remote-pairing-dialog'
import { AutoModeSwitch } from '@/components/task-auto-mode-toggle'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { openExternal } from '@/lib/api'
import { ago } from '@/lib/card-state'
import type { RemoteAuditEntry, RemoteDeviceInfo, RemoteStatus } from '@/lib/types'
import { errorText, useMinuteClock } from '@/lib/use-canvas'
import { readRemoteAudit, refreshRemote, remoteAction, useRemote, type RelayDraft } from '@/lib/use-remote'
import { cn } from '@/lib/utils'

const SETUP_URL = 'https://github.com/KW-Yeh/VibeFlow/blob/main/docs/features/mobile-remote/setup.md'
const AUDIT_PAGE = 20

const dateTime = (at: number) =>
  new Date(at).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

function linkLine(status: RemoteStatus): { dot: string; text: string } {
  if (!status.enabled) return { dot: 'bg-muted-foreground/50', text: '已關閉，沒有任何對外連線' }
  if (status.link === 'online') return { dot: 'bg-success', text: '已連線到中繼' }
  if (status.link === 'connecting') return { dot: 'bg-warning', text: '正在連線到中繼…' }
  return { dot: 'bg-destructive', text: '沒有連上中繼' }
}

/** Settings → 手機遠端. Everything here takes effect at once except the relay's address and code. */
export function RemoteSettingsSection({ relay }: { relay: RelayDraft }) {
  const { status, error } = useRemote()
  if (!status) {
    return error ? (
      <div className="space-y-3">
        <p role="alert" className="text-sm text-destructive">無法讀取手機遠端的狀態：{error}</p>
        <Button size="sm" variant="outline" onClick={() => void refreshRemote()}><RefreshCw />重試</Button>
      </div>
    ) : (
      <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />讀取中…</p>
    )
  }
  return <Loaded status={status} relay={relay} />
}

function Loaded({ status, relay }: { status: RemoteStatus; relay: RelayDraft }) {
  const [busy, setBusy] = useState<'enabled' | 'keepAwake' | 'pair' | null>(null)
  const [error, setError] = useState<{ at: 'enabled' | 'keepAwake' | 'pair'; text: string } | null>(null)
  /** The pairing was closed here and core has not answered yet. */
  const [closing, setClosing] = useState(false)
  // A dialog put back while it is still leaving stays invisible but clickable, so each opening is a new one.
  const [opening, setOpening] = useState(0)
  const ready = Boolean(status.url) && status.hasCode
  const link = linkLine(status)
  const pairing = status.pairing

  useEffect(() => {
    if (pairing) return
    setClosing(false)
    setOpening((n) => n + 1)
  }, [pairing])

  const act = async (at: 'enabled' | 'keepAwake' | 'pair', run: Parameters<typeof remoteAction>[0]) => {
    setBusy(at)
    setError(null)
    try {
      await remoteAction(run)
    } catch (err) {
      setError({ at, text: errorText(err) })
    } finally {
      setBusy(null)
    }
  }
  const failure = (at: 'enabled' | 'keepAwake' | 'pair') =>
    error?.at === at && <p role="alert" className="text-sm text-destructive">{error.text}</p>

  const closePairing = () => {
    setClosing(true)
    setOpening((n) => n + 1)
    void act('pair', (api) => api.pairCancel()).finally(() => setClosing(false))
  }

  return (
    <div className="space-y-6">
      <section className="space-y-2.5 rounded-lg border border-border/50 p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-base font-medium">
            <Smartphone className="size-4 text-muted-foreground" />
            手機遠端
          </span>
          <AutoModeSwitch
            label="手機遠端"
            value={status.enabled}
            disabled={busy === 'enabled' || (!ready && !status.enabled)}
            onChange={(enabled) => void act('enabled', (api) => api.configure({ enabled }))}
          />
        </div>
        <p className="text-sm text-muted-foreground">
          用手機查看看板與工廠、處理等你決定的事、傳訊息和新增工作。內容在電腦與手機之間加密，中繼看不到。
        </p>
        <div role="status" className="space-y-1 text-sm">
          <p className="flex items-center gap-2">
            <span aria-hidden className={cn('size-2 shrink-0 rounded-full', link.dot)} />
            {link.text}
          </p>
          {status.problem && <p className="text-destructive">{status.problem}</p>}
          {!ready && !status.enabled && <p className="text-muted-foreground">先儲存下面的中繼網址與註冊碼，才能開啟。</p>}
        </div>
        {failure('enabled')}
      </section>

      <RelayForm status={status} relay={relay} />

      <section className="space-y-2.5 rounded-lg border border-border/50 p-4">
        <div className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-1.5 text-base font-medium">
            <Moon className="size-4 text-muted-foreground" />
            不要睡眠
          </span>
          <AutoModeSwitch
            label="不要睡眠"
            value={status.keepAwake}
            disabled={busy === 'keepAwake'}
            onChange={(keepAwake) => void act('keepAwake', (api) => api.configure({ keepAwake }))}
          />
        </div>
        <p className="text-sm text-muted-foreground">
          手機遠端開啟時，電腦閒置也不會自動睡眠，螢幕仍會關閉。支援 Windows 與 macOS。闔上筆電或使用電池時，電腦仍可能睡眠。
        </p>
        {failure('keepAwake')}
      </section>

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-medium">已配對的手機</h3>
          <Button
            size="sm"
            variant="outline"
            disabled={status.link !== 'online' || busy === 'pair'}
            onClick={() => void act('pair', (api) => api.pairStart())}
          >
            {busy === 'pair' ? <Loader2 className="animate-spin" /> : <Smartphone />}
            配對手機
          </Button>
        </div>
        {status.link !== 'online' && <p className="text-sm text-muted-foreground">連上中繼後才能配對新的手機。</p>}
        {!pairing && failure('pair')}
        {status.devices.length > 0 ? (
          <ul className="grid gap-2">
            {status.devices.map((d) => <DeviceRow key={d.id} device={d} />)}
          </ul>
        ) : (
          <p className="rounded-md border border-dashed border-border/60 px-3 py-4 text-center text-sm text-muted-foreground">還沒有配對的手機</p>
        )}
      </section>

      <AuditLog status={status} />

      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {pairing && !closing && (
            <RemotePairingDialog key={opening} pairing={pairing} keepAwake={status.keepAwake} onClose={closePairing} />
          )}
        </AnimatePresence>,
        document.body
      )}
    </div>
  )
}

function RelayForm({ status, relay }: { status: RemoteStatus; relay: RelayDraft }) {
  return (
    <form
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (relay.dirty && !relay.busy) void relay.save()
      }}
    >
      <div>
        <h3 className="text-base font-medium">中繼</h3>
        <p className="text-sm text-muted-foreground">
          中繼部署在你自己的 Cloudflare 帳號，免費方案即可。在這台電腦部署時，網址與註冊碼會自動填入。註冊碼只儲存在這台電腦，不會再顯示。
        </p>
      </div>
      <label className="block space-y-1.5 text-sm">
        <span className="font-medium">中繼網址</span>
        <input
          type="url"
          name="remote-relay-url"
          autoComplete="off"
          spellCheck={false}
          value={relay.url}
          onChange={(event) => relay.setUrl(event.target.value)}
          placeholder="https://vibeflow-relay.example.workers.dev"
          className={cn(fieldClass, 'font-mono text-sm')}
        />
      </label>
      <label className="block space-y-1.5 text-sm">
        <span className="font-medium">註冊碼</span>
        <input
          type="password"
          name="remote-registration-code"
          autoComplete="new-password"
          spellCheck={false}
          value={relay.code}
          onChange={(event) => relay.setCode(event.target.value)}
          placeholder={status.hasCode ? '已儲存，輸入新的註冊碼可以取代' : '輸入部署中繼時產生的註冊碼'}
          className={cn(fieldClass, 'font-mono text-sm')}
        />
      </label>
      {relay.error && <p role="alert" className="text-sm text-destructive">{relay.error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!relay.dirty || relay.busy}>
          {relay.busy ? '儲存中…' : '儲存中繼'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void openExternal(SETUP_URL)}>
          <ExternalLink />設定說明
        </Button>
      </div>
    </form>
  )
}

function DeviceRow({ device }: { device: RemoteDeviceInfo }) {
  const now = useMinuteClock()
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const keepRef = useRef<HTMLButtonElement>(null)
  const revokeRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (confirming) keepRef.current?.focus()
  }, [confirming])

  const revoke = async () => {
    setBusy(true)
    setError(null)
    try {
      await remoteAction((api) => api.revoke(device.id))
    } catch (err) {
      setError(errorText(err))
      setBusy(false)
    }
  }
  const NotifyIcon = device.notifies ? Bell : BellOff

  return (
    <li className="space-y-2 rounded-md border border-border/60 px-3 py-2.5">
      <div className="flex items-center gap-3">
        <span aria-hidden className={cn('size-2 shrink-0 rounded-full', device.online ? 'bg-success' : 'bg-muted-foreground/50')} />
        <div className="min-w-0 flex-1">
          <p className="break-words text-base font-medium">{device.name}</p>
          <p className="text-sm text-muted-foreground">
            {device.online ? '連線中' : device.lastSeenAt ? `上次連線 ${ago(device.lastSeenAt, now)}` : '還沒有連線過'}
            {' · '}配對於 {dateTime(device.pairedAt)}
          </p>
          <p className="flex items-center gap-1 text-sm text-muted-foreground">
            <NotifyIcon aria-hidden="true" className="size-3.5" />
            {device.notifies ? '通知已開啟' : '通知未開啟'}
          </p>
        </div>
        {!confirming && (
          <Button ref={revokeRef} size="sm" variant="ghost" aria-label={`撤銷 ${device.name}`} onClick={() => setConfirming(true)}>
            撤銷
          </Button>
        )}
      </div>
      {confirming && (
        <div role="group" aria-label={`撤銷 ${device.name}`} className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2">
          <p className="text-sm">這支手機會立刻斷線，要重新配對才能再使用。</p>
          <div className="ml-auto flex gap-2">
            <Button
              ref={keepRef}
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setConfirming(false)
                setError(null)
                requestAnimationFrame(() => revokeRef.current?.focus())
              }}
            >
              取消
            </Button>
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => void revoke()}>
              {busy && <Loader2 className="animate-spin" />}
              確定撤銷
            </Button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </li>
  )
}

function AuditLog({ status }: { status: RemoteStatus }) {
  const [entries, setEntries] = useState<RemoteAuditEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [shown, setShown] = useState(AUDIT_PAGE)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let active = true
    readRemoteAudit().then(
      (next) => {
        if (!active) return
        setEntries(next)
        setError(null)
      },
      (err) => { if (active) setError(errorText(err)) }
    )
    return () => { active = false }
  }, [status, nonce])

  return (
    <section className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-medium">操作紀錄</h3>
          <p className="text-sm text-muted-foreground">手機送出的每個操作。不記錄訊息全文。</p>
        </div>
        <Button size="sm" variant="ghost" className="h-8 w-8 p-0" aria-label="重新整理操作紀錄" title="重新整理操作紀錄" onClick={() => setNonce((n) => n + 1)}>
          <RefreshCw className="size-4" />
        </Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">無法讀取操作紀錄：{error}</p>}
      {entries && entries.length === 0 && !error && (
        <p className="rounded-md border border-dashed border-border/60 px-3 py-4 text-center text-sm text-muted-foreground">還沒有任何操作</p>
      )}
      {entries && entries.length > 0 && (
        <>
          <div className="overflow-x-auto rounded-md border border-border/60">
            <table className="w-full min-w-[34rem] text-left text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border/60">
                  {['時間', '手機', '操作', '對象', '結果'].map((label) => (
                    <th key={label} scope="col" className="px-3 py-2 font-medium">{label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {entries.slice(0, shown).map((e, i) => (
                  <tr key={`${e.at}-${i}`} className="border-b border-border/40 align-top last:border-b-0">
                    <td className="whitespace-nowrap px-3 py-2 tabular-nums text-muted-foreground">{dateTime(e.at)}</td>
                    <td className="max-w-32 break-words px-3 py-2">{e.device}</td>
                    <td className="px-3 py-2">{e.what}</td>
                    <td className="max-w-48 break-words px-3 py-2">{e.target ?? '—'}</td>
                    <td className={cn('px-3 py-2', e.failed ? 'text-destructive' : 'text-muted-foreground')}>{e.failed ? `失敗：${e.failed}` : '完成'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {entries.length > shown && (
            <Button size="sm" variant="ghost" onClick={() => setShown((n) => n + AUDIT_PAGE)}>
              顯示更多（還有 {entries.length - shown} 筆）
            </Button>
          )}
        </>
      )}
    </section>
  )
}
