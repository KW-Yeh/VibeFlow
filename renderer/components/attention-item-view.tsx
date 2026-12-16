import { Button } from '@/components/ui/button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { KIND_LABELS, type AttentionAction, type AttentionItem } from '@/lib/attention'
import { cn } from '@/lib/utils'

/** One waiting item: the same element on the 等你 page and in the decision bar above a terminal. */
export function AttentionItemView({
  item,
  compact = false,
  hideActions = [],
  locked = false,
  onPerform,
  onDefer,
  className,
}: {
  item: AttentionItem
  compact?: boolean
  /** Action ids the place already offers by being where it is (the terminal is open beside the bar). */
  hideActions?: readonly string[]
  /** Held while a settling action is being sent. */
  locked?: boolean
  onPerform: (action: AttentionAction) => void
  onDefer?: () => void
  className?: string
}) {
  const actions = item.actions.filter((a) => !hideActions.includes(a.id))
  const kind = KIND_LABELS[item.kind] ?? item.kind
  return (
    <section aria-label={`${kind}：${item.title}`} className={cn(compact ? 'space-y-1' : 'space-y-4', className)}>
      <div className={cn('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1', compact && 'gap-y-0.5')}>
        <span className="shrink-0 rounded-xs bg-warning/15 px-1.5 py-0.5 text-xs font-semibold text-warning">{kind}</span>
        <h2 className={cn('min-w-0 truncate font-semibold tracking-tight', compact ? 'text-sm' : 'text-xl')}>{item.title}</h2>
      </div>
      {item.evidence.length > 0 && (
        <ul className={cn('space-y-0.5 text-muted-foreground', compact ? 'text-xs' : 'text-sm')}>
          {item.evidence.map((line, i) => (
            <li key={i} className="truncate" title={line}>{line}</li>
          ))}
        </ul>
      )}
      {!compact && item.details && item.details.length > 0 && (
        <details className="rounded-md border border-border/60 px-3 py-2 text-sm">
          <summary className={cn(SECTION_LABEL, 'cursor-pointer select-none')}>依據</summary>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {item.details.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        </details>
      )}
      {(actions.length > 0 || onDefer) && (
        <div className={cn('flex flex-wrap items-center gap-2', compact && 'pt-0.5')}>
          {actions.map((action) => (
            <Button
              key={action.id}
              size="sm"
              variant={action.primary ? 'default' : 'outline'}
              disabled={locked}
              onClick={() => onPerform(action)}
            >
              {action.label}
            </Button>
          ))}
          {onDefer && (
            <Button size="sm" variant="ghost" disabled={locked} onClick={onDefer}>稍後</Button>
          )}
        </div>
      )}
    </section>
  )
}
