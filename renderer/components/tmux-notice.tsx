import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { getTmuxSetup, openTmuxInstallTerminal, setSettings } from '@/lib/api'
import type { TmuxSetup } from '@/lib/types'

const RESTART = (
  <>先結束執行中的卡片，再執行 <code>vibeflow shutdown</code> 和 <code>vibeflow</code> 重新啟動，VibeFlow 就會改用 tmux。</>
)

/** Suggests tmux while the host runs on node-pty. Spec: docs/features/tmux-prompt-and-update-sudo/. */
export function TmuxNotice({ dismissed, onDismissed }: { dismissed: boolean; onDismissed: () => void }) {
  const [setup, setSetup] = useState<TmuxSetup | null>(null)
  const [closed, setClosed] = useState(false)
  const [opening, setOpening] = useState(false)
  const [opened, setOpened] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void getTmuxSetup().then((next) => { if (active) setSetup(next) }).catch(() => {})
    return () => { active = false }
  }, [])

  if (dismissed || closed || !setup || (!setup.needed && !setup.restartToUse)) return null

  const install = () => {
    setOpening(true)
    setError(null)
    void openTmuxInstallTerminal()
      .then(() => setOpened(true))
      .catch((err) => setError(err instanceof Error ? err.message : '無法開啟終端機'))
      .finally(() => setOpening(false))
  }

  const dismiss = () => {
    void setSettings({ tmuxPromptDismissed: true }).then(onDismissed).catch(() => setClosed(true))
  }

  return (
    <div role="status" className="flex items-center gap-3 border-b border-border bg-primary/10 px-4 py-2 text-sm">
      <span className="min-w-0 flex-1">
        {setup.restartToUse ? (
          <>tmux 已安裝，但這次的 VibeFlow 啟動時還沒有它。{RESTART}</>
        ) : opened ? (
          <>已開啟終端機安裝 tmux。安裝完成後，{RESTART}</>
        ) : (
          <>
            沒有偵測到 tmux：關掉 vibeflow 時，執行中的 agent 會一起結束，新版裝好後 host 也可能無法自動重新啟動。
            {!setup.canInstall && setup.installHint && <> 請執行 <code>{setup.installHint}</code> 安裝。</>}
          </>
        )}
        {error && (
          <span role="alert" className="block text-destructive">
            {error}{setup.installHint && <> 也可以自己執行 <code>{setup.installHint}</code>。</>}
          </span>
        )}
      </span>
      {setup.canInstall && !opened && (
        <button type="button" disabled={opening} onClick={install} className="shrink-0 rounded-sm border border-border bg-background px-3 py-1 hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50">
          {opening ? '開啟中…' : '安裝 tmux'}
        </button>
      )}
      <button type="button" onClick={dismiss} className="shrink-0 rounded-sm border border-border bg-background px-3 py-1 hover:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50">不再提示</button>
      <button type="button" aria-label="關閉 tmux 提示" onClick={() => setClosed(true)}
        className="rounded-sm p-1 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
        <X className="size-4" />
      </button>
    </div>
  )
}
