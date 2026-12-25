import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import type { RemotePairing } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { remoteAction } from '@/lib/use-remote'

/** Counts down on this computer's own clock, the one core set `expiresAt` with. */
function useRemaining(expiresAt: number): string {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const s = Math.max(0, Math.ceil((expiresAt - now) / 1000))
  return s === 0 ? '已過期' : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** One character at a time, for a screen reader. */
const spelled = (text: string) => text.split('').join(' ')

function QrCode({ url }: { url: string }) {
  const [src, setSrc] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let active = true
    setSrc('')
    setFailed(false)
    import('qrcode')
      .then(({ default: QRCode }) => QRCode.toDataURL(url, { width: 400, margin: 2 }))
      .then((data) => { if (active) setSrc(data) })
      .catch(() => { if (active) setFailed(true) })
    return () => { active = false }
  }, [url])
  if (src) return <img src={src} alt="配對用的 QR code" width={200} height={200} className="shrink-0 rounded-md" />
  return (
    <div className="flex size-[200px] shrink-0 items-center justify-center rounded-md bg-muted p-4 text-center text-sm text-muted-foreground">
      {failed ? '無法產生 QR code，請在手機輸入網址' : '產生中…'}
    </div>
  )
}

function CodeStage({ pairing }: { pairing: Extract<RemotePairing, { stage: 'code' }> }) {
  const remaining = useRemaining(pairing.expiresAt)
  const groups = pairing.code.match(/.{1,4}/g) ?? []
  return (
    <div className="space-y-5">
      <div className="flex flex-col items-center gap-5 sm:flex-row">
        <QrCode url={pairing.url} />
        <div className="min-w-0 space-y-3 text-center sm:text-left">
          <div>
            <p className="text-sm text-muted-foreground">配對碼</p>
            <p className="flex justify-center gap-3 font-mono text-2xl font-bold tracking-widest sm:justify-start">
              {groups.map((g, i) => <span key={i} aria-hidden>{g}</span>)}
              <span className="sr-only">{spelled(pairing.code)}</span>
            </p>
          </div>
          <p className="text-sm text-muted-foreground">
            有效時間 <span className="tabular-nums text-foreground">{remaining}</span>，只能用一次
          </p>
          <p className="break-all text-sm text-muted-foreground">
            不能掃描時，在手機打開 <span className="font-mono text-foreground">{new URL(pairing.url).origin}</span>
          </p>
        </div>
      </div>
      <div className="space-y-3 border-t border-border/50 pt-4 text-sm">
        <div className="space-y-1.5">
          <h3 className="font-medium">iPhone</h3>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
            <li>用相機掃描 QR code，在 Safari 打開連結。</li>
            <li>按「分享」→「加入主畫面」。</li>
            <li>從主畫面打開 VibeFlow，輸入上面的配對碼。</li>
          </ol>
        </div>
        <div className="space-y-1.5">
          <h3 className="font-medium">Android</h3>
          <p className="text-muted-foreground">用相機掃描 QR code，在 Chrome 打開連結，再依畫面配對。</p>
        </div>
      </div>
    </div>
  )
}

function CompareStage({ pairing }: { pairing: Extract<RemotePairing, { stage: 'compare' }> }) {
  const remaining = useRemaining(pairing.expiresAt)
  return (
    <div className="space-y-4 text-center">
      <p className="text-base">
        「<span className="break-words font-medium">{pairing.name}</span>」想要配對。手機上顯示的是同一組數字嗎？
      </p>
      <p className="font-mono text-5xl font-bold tracking-widest tabular-nums">
        <span aria-hidden>{pairing.number.slice(0, 3)} {pairing.number.slice(3)}</span>
        <span className="sr-only">{spelled(pairing.number)}</span>
      </p>
      <p className="text-sm">手機上也要按「數字相同」，配對才會完成。</p>
      <p className="text-sm text-muted-foreground">
        允許後，這支手機可以查看看板與工廠、替你回答 agent、傳訊息和新增工作。數字不同，或不是你的手機，請按「不相符」。
      </p>
      <p className="text-sm text-muted-foreground">
        有效時間 <span className="tabular-nums text-foreground">{remaining}</span>
      </p>
    </div>
  )
}

const DENY_ON_PHONE = '手機上也請按「不相同」。'

/** Said once per stage; a live region around the stage itself would read the countdown every second. */
function announcement(pairing: RemotePairing, denied: boolean): string {
  if (pairing.stage === 'code') return '等待手機輸入配對碼'
  if (pairing.stage === 'compare') return `${pairing.name} 想要配對，請比對數字 ${spelled(pairing.number)}`
  if (pairing.stage === 'failed') return `配對沒有完成。${pairing.reason}${denied ? DENY_ON_PHONE : ''}`
  return `已配對 ${pairing.name}`
}

/** Shows whatever `status.pairing` says; leaving it before the end cancels the pairing. */
export function RemotePairingDialog({
  pairing,
  keepAwake,
  onClose,
}: {
  pairing: RemotePairing
  keepAwake: boolean
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** This pairing ended because the person said the numbers differ. */
  const [denied, setDenied] = useState(false)
  const stageRef = useRef<HTMLDivElement>(null)
  const firstStage = useRef(true)

  // The button that had the focus is gone with its stage. The text takes it, never「允許」.
  useEffect(() => {
    if (pairing.stage === 'code') setDenied(false)
    if (firstStage.current) {
      firstStage.current = false
      return
    }
    setError(null)
    stageRef.current?.focus()
  }, [pairing.stage])

  const act = async (run: Parameters<typeof remoteAction>[0]) => {
    setBusy(true)
    setError(null)
    try {
      await remoteAction(run)
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const footers: Record<RemotePairing['stage'], React.ReactNode> = {
    code: <Button key="cancel" size="sm" variant="ghost" onClick={onClose}>取消</Button>,
    compare: pairing.stage === 'compare' && (
      <>
        <Button key="deny" size="sm" variant="outline" disabled={busy} onClick={() => {
          setDenied(true)
          void act((api) => api.pairAnswer({ allow: false, number: pairing.number }))
        }}>
          不相符
        </Button>
        <Button key="allow" size="sm" disabled={busy} onClick={() => {
          setDenied(false)
          void act((api) => api.pairAnswer({ allow: true, number: pairing.number }))
        }}>
          {busy && <Loader2 className="animate-spin" />}
          相符，允許
        </Button>
      </>
    ),
    failed: (
      <>
        <Button key="close" size="sm" variant="ghost" onClick={onClose}>關閉</Button>
        <Button key="again" size="sm" disabled={busy} onClick={() => void act((api) => api.pairStart())}>
          {busy && <Loader2 className="animate-spin" />}
          重新產生配對碼
        </Button>
      </>
    ),
    done: (
      <>
        <span />
        <Button key="done" size="sm" onClick={onClose}>完成</Button>
      </>
    ),
  }

  return (
    <DialogShell title="配對手機" onClose={onClose} showHeader contentClassName="max-w-lg" footer={footers[pairing.stage]}>
      <p role="status" className="sr-only">{announcement(pairing, denied)}</p>
      <div ref={stageRef} tabIndex={-1} role="group" aria-label="配對進度" className="rounded-md outline-none">
        {pairing.stage === 'code' && <CodeStage pairing={pairing} />}
        {pairing.stage === 'compare' && <CompareStage pairing={pairing} />}
        {pairing.stage === 'failed' && (
          <div className="space-y-1">
            <p className="text-base font-medium">配對沒有完成</p>
            <p className="text-sm text-muted-foreground">{pairing.reason}</p>
            {denied && <p className="text-sm">{DENY_ON_PHONE}</p>}
          </div>
        )}
        {pairing.stage === 'done' && (
          <div className="flex items-start gap-3">
            <CheckCircle2 aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-success" />
            <div className="min-w-0 space-y-1">
              <p className="break-words text-base font-medium">已配對「{pairing.name}」</p>
              <p className="text-sm text-muted-foreground">
                接下來在手機上選擇要不要開啟通知。
                {!keepAwake && '電腦睡眠時手機連不上，需要的話可以在這一頁開啟「不要睡眠」。'}
              </p>
            </div>
          </div>
        )}
      </div>
      {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
    </DialogShell>
  )
}
