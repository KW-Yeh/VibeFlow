import { useState } from 'react'

import { AttentionFailureLine } from '@/components/attention-failure-line'
import { AgentMessage, AttentionItemView } from '@/components/attention-item-view'
import { BUILTIN_KINDS } from '@/lib/attention'
import { useAttention } from '@/lib/attention-context'
import { cn } from '@/lib/utils'

/** The card's waiting items, one at a time, above its terminal or in its sheet; settling one anywhere makes it go away. */
export function DecisionBar({
  taskId,
  inSheet = false,
  onLeave,
}: {
  taskId: string
  /** In the card's sheet the terminal is not open yet, so 打開終端機 is offered. */
  inSheet?: boolean
  /** Called after an action that takes the person somewhere else (the terminal, the diff). */
  onLeave?: () => void
}) {
  const { items, perform, settledKeys, failure } = useAttention()
  const [step, setStep] = useState(0)
  const mine = items.filter((i) => i.taskId === taskId)
  if (mine.length === 0) return null
  const index = step % mine.length
  const current = mine[index]
  const failed = failure?.itemKey === current.key
  // Beside the terminal the words are already on screen.
  const message = inSheet ? current.message : undefined
  return (
    <section aria-label="等你" className={cn('flex shrink-0 flex-col gap-1 border-warning/40 bg-warning/10', inSheet ? 'rounded-md border px-3 py-2' : 'border-b px-4 py-2')}>
      <div className="flex items-start gap-3">
        <AttentionItemView
          key={current.key}
          item={message ? { ...current, evidence: current.evidence.slice(1) } : current}
          compact
          wrap={inSheet}
          hideActions={inSheet ? [] : ['open-terminal']}
          locked={settledKeys.has(current.key) && !failed}
          onPerform={(action, value) => {
            const sent = perform(current, action, value)
            if (!action.settles) onLeave?.()
            else if (action.id === 'reply' && mine.length === 1) void sent.then((ok) => ok && onLeave?.())
          }}
          className="min-w-0 flex-1"
          body={message && <AgentMessage fromEnd={current.kind === BUILTIN_KINDS.stopped} className="max-h-[40vh]">{message}</AgentMessage>}
        />
        {mine.length > 1 && (
          <button
            type="button"
            onClick={() => setStep(index + 1)}
            className="shrink-0 rounded-sm px-1 py-0.5 text-xs text-warning underline-offset-2 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            下一件（{index + 1}/{mine.length}）
          </button>
        )}
      </div>
      <AttentionFailureLine itemKey={current.key} />
    </section>
  )
}
