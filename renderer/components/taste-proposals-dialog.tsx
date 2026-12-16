import { AttentionFailureLine } from '@/components/attention-failure-line'
import { AttentionItemView } from '@/components/attention-item-view'
import { DialogShell } from '@/components/ui/dialog-shell'
import { useAttention } from '@/lib/attention-context'
import { TASTE_KINDS } from '@/lib/taste-attention'

export const cardlessProposals = <T extends { kind: string; taskId: string | null }>(items: readonly T[]) =>
  items.filter((i) => i.kind === TASTE_KINDS.proposal && !i.taskId)

/** 更多 › 品味提案: proposals with no running or done card to be decided on. */
export function TasteProposalsDialog({ onClose }: { onClose: () => void }) {
  const { items, perform, settledKeys, failure } = useAttention()
  const proposals = cardlessProposals(items)
  return (
    <DialogShell title="品味提案" onClose={onClose} showHeader contentClassName="max-w-xl" bodyClassName="max-h-[70vh] space-y-3 overflow-y-auto">
      {proposals.length === 0 ? (
        <p className="text-sm text-muted-foreground">沒有待決定的提案。</p>
      ) : (
        proposals.map((item) => (
          <div key={item.key} className="space-y-1 rounded-md border border-border p-3">
            <AttentionItemView
              item={item}
              compact
              showDetails
              locked={settledKeys.has(item.key) && failure?.itemKey !== item.key}
              onPerform={(action, value) => perform(item, action, value)}
            />
            <AttentionFailureLine itemKey={item.key} />
          </div>
        ))
      )}
    </DialogShell>
  )
}
