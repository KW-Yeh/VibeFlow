import { AttentionItemView } from '@/components/attention-item-view'
import { itemsFor } from '@/lib/attention'
import { useAttention } from '@/lib/attention-context'

/** The card's first waiting item above its terminal; settling it anywhere makes the bar go away. */
export function DecisionBar({ taskId }: { taskId: string }) {
  const { items, perform, settledKeys, openQueue } = useAttention()
  const mine = itemsFor(items, taskId)
  if (!mine) return null
  const { first, rest } = mine
  return (
    <section aria-label="等你" className="flex shrink-0 items-start gap-3 border-b border-warning/40 bg-warning/10 px-4 py-2">
      <AttentionItemView
        item={first}
        compact
        hideActions={['open-terminal']}
        locked={settledKeys.has(first.key)}
        onPerform={(action, value) => perform(first, action, value)}
        className="min-w-0 flex-1"
      />
      {rest > 0 && (
        <button
          type="button"
          onClick={() => openQueue(first.key)}
          className="shrink-0 rounded-sm px-1 py-0.5 text-xs text-warning underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          還有 {rest} 件
        </button>
      )}
    </section>
  )
}
