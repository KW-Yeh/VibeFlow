import { useAttention } from '@/lib/attention-context'

/** A settling action on this item failed: the reason, 重試 and 關閉, right where the person acted. */
export function AttentionFailureLine({ itemKey }: { itemKey: string }) {
  const { failure, dismissFailure } = useAttention()
  if (failure?.itemKey !== itemKey) return null
  return (
    <div role="alert" className="flex items-center gap-2 text-xs text-destructive">
      <span className="min-w-0 flex-1">{failure.message}</span>
      <button type="button" onClick={failure.retry} className="shrink-0 rounded-sm border border-border bg-background px-2 py-0.5 text-foreground outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">重試</button>
      <button type="button" onClick={dismissFailure} className="shrink-0 rounded-sm px-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">關閉</button>
    </div>
  )
}
