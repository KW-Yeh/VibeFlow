import { useEffect, useRef, useState } from 'react'
import { Loader2, Smartphone } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { errorText } from '@/lib/use-canvas'
import { remoteAction, useRemote } from '@/lib/use-remote'
import { cn } from '@/lib/utils'

/** In the header only while a phone is connected; it opens to the phones' names and a way to cut them off. */
export function RemoteIndicator({ onOpenSettings }: { onOpenSettings?: () => void }) {
  const online = useRemote().status?.devices.filter((d) => d.online) ?? []
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const connected = online.length > 0

  useEffect(() => {
    if (connected) return
    setOpen(false)
    setError(null)
  }, [connected])

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    return () => document.removeEventListener('pointerdown', onPointer)
  }, [open])

  if (!connected) return null

  const disconnect = async () => {
    setBusy(true)
    setError(null)
    try {
      await remoteAction((api) => api.configure({ enabled: false }))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      ref={rootRef}
      className="relative"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          setOpen(false)
          buttonRef.current?.focus()
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={`${online.length} 支手機連線中`}
        title={`${online.length} 支手機連線中`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'inline-flex h-8 items-center gap-1 rounded-full bg-success/15 px-2.5 text-xs font-medium tabular-nums text-success outline-none transition-colors hover:bg-success/25 focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none',
          open && 'bg-success/25'
        )}
      >
        <Smartphone aria-hidden="true" className="size-4" />
        {online.length}
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="連線中的手機"
          className="absolute right-0 top-full z-50 mt-1 w-72 max-w-[calc(100vw-1rem)] space-y-3 rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-xl"
        >
          <h4 className="text-sm font-semibold">連線中的手機</h4>
          <ul className="space-y-1.5">
            {online.map((d) => (
              <li key={d.id} className="flex items-center gap-2 text-sm">
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-success" />
                <span className="min-w-0 break-words">{d.name}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">中斷會關閉手機遠端。配對會保留，之後可以在設定重新開啟。</p>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          <div className="flex items-center justify-between gap-2">
            {onOpenSettings ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setOpen(false)
                  onOpenSettings()
                }}
              >
                手機遠端設定
              </Button>
            ) : <span />}
            <Button size="sm" variant="destructive" disabled={busy} onClick={() => void disconnect()}>
              {busy && <Loader2 className="animate-spin" />}
              立刻中斷
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
