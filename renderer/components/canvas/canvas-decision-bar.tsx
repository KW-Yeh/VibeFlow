import { useState } from 'react'

import { AttentionItemView } from '@/components/attention-item-view'
import type { AttentionAction, AttentionActions, AttentionItem } from '@/lib/attention'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

const NO_PAGE_ACTIONS: AttentionActions = {
  openTerminal: () => undefined,
  openComments: () => undefined,
  markStopSeen: () => undefined,
  markPrSeen: () => undefined,
  openDiff: () => undefined,
}

/**
 * The decision bar of a waiting canvas task: the card's bar (#142) fed from the
 * canvas. A task waits on one thing at a time, so there is no 下一件 here.
 */
export function CanvasDecisionBar({ item, message, request, card = false, onOpenTerminal }: { item: AttentionItem; message?: string; request?: string; card?: boolean; onOpenTerminal: () => void }) {
  const [sending, setSending] = useState<string | null>(null)
  const [failure, setFailure] = useState<{ key: string; message: string; retry: () => void } | null>(null)

  const perform = (action: AttentionAction, value?: string) => {
    if (action.id === 'open-terminal') {
      onOpenTerminal()
      return
    }
    const run = () => {
      setFailure(null)
      setSending(item.key)
      Promise.resolve(action.run(NO_PAGE_ACTIONS, value))
        .catch((err: unknown) => setFailure({ key: item.key, message: `沒能送出：${errorText(err)}`, retry: run }))
        .finally(() => setSending(null))
    }
    run()
  }

  return (
    <section aria-label="等你" className={cn('flex shrink-0 flex-col gap-1', !card && 'max-h-[50%] overflow-y-auto border-b border-warning/40 bg-warning/10 px-4 py-2')}>
      <AttentionItemView
        item={item}
        compact={!card}
        wrap
        locked={sending === item.key}
        onPerform={perform}
        className="min-w-0"
        body={request ? (
          <pre role="region" aria-label="請求的完整內容" tabIndex={0} className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/60 px-3 py-2 font-mono text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">{request}</pre>
        ) : message ? (
          <div role="region" aria-label="agent 最後的回覆" className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/60 px-3 py-2 text-sm">{message}</div>
        ) : undefined}
      />
      {failure?.key === item.key && (
        <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
          <span className="min-w-0 flex-1">{failure.message}</span>
          <button type="button" onClick={failure.retry} className="shrink-0 rounded-sm border border-border bg-background px-2 py-0.5 text-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">重試</button>
          <button type="button" onClick={() => setFailure(null)} className="shrink-0 rounded-sm px-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">關閉</button>
        </div>
      )}
    </section>
  )
}
