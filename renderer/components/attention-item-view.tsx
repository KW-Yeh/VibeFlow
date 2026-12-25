import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

import { Button } from '@/components/ui/button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { KIND_LABELS, type AttentionAction, type AttentionItem } from '@/lib/attention'
import { cn } from '@/lib/utils'

/** What an agent said, in its own words and line breaks. `fromEnd` opens a long one at its last lines, where a question usually is. */
export function AgentMessage({ children, fromEnd = false, className }: { children: string; fromEnd?: boolean; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (fromEnd && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [fromEnd, children])
  return (
    <div ref={box} role="region" aria-label="agent 最後的回覆" className={cn('overflow-auto whitespace-pre-wrap break-words rounded-md border border-border/60 bg-background/60 px-3 py-2 text-sm', className)}>
      {children}
    </div>
  )
}

/** One waiting item: the same element in the decision bar, a done card's 品味 row and the 品味提案 dialog. */
export function AttentionItemView({
  item,
  compact = false,
  showDetails = !compact,
  hideActions = [],
  locked = false,
  wrap = false,
  focusOpen = true,
  onPerform,
  className,
  body,
}: {
  item: AttentionItem
  compact?: boolean
  showDetails?: boolean
  /** Action ids the place already offers by being where it is (the terminal is open beside the bar). */
  hideActions?: readonly string[]
  /** Held while a settling action is being sent. */
  locked?: boolean
  /** Show the title and evidence in full instead of one line each. */
  wrap?: boolean
  /** Put the cursor in a field that is open from the start; off where several items show at once. */
  focusOpen?: boolean
  onPerform: (action: AttentionAction, value?: string) => void
  className?: string
  /** Shown between the evidence and the actions, always open. */
  body?: ReactNode
}) {
  const actions = item.actions.filter((a) => !hideActions.includes(a.id))
  const [asking, setAsking] = useState<{ itemKey: string; actionId: string } | null>(null)
  const [text, setText] = useState('')
  const isOpen = (a: AttentionAction) => a.input?.kind === 'text' && Boolean(a.input.open)
  const alwaysOpen = actions.find(isOpen)
  const open = (asking?.itemKey === item.key ? actions.find((a) => a.id === asking.actionId) : undefined) ?? alwaysOpen
  const ready = Boolean(text.trim()) || (open?.input?.kind === 'text' && open.input.optional === true)
  const submit = (action: AttentionAction, value: string) => {
    setAsking(null)
    // An open field goes away with its item once sent; until then the words stay in case it fails.
    if (!isOpen(action)) setText('')
    onPerform(action, value)
  }
  const kind = KIND_LABELS[item.kind] ?? item.kind
  return (
    <section aria-label={`${kind}：${item.title}`} className={cn(compact ? 'space-y-1' : 'space-y-4', className)}>
      <div className={cn('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1', compact && 'gap-y-0.5')}>
        <span className="shrink-0 rounded-xs bg-warning/15 px-1.5 py-0.5 text-xs font-semibold text-warning">{kind}</span>
        <h2 className={cn('min-w-0 font-semibold tracking-tight', wrap ? 'break-words' : 'truncate', compact ? 'text-sm' : 'text-xl')}>{item.title}</h2>
      </div>
      {item.evidence.length > 0 && (
        <ul className={cn('space-y-0.5 text-muted-foreground', compact ? 'text-xs' : 'text-sm')}>
          {item.evidence.map((line, i) => (
            <li key={i} className={wrap ? 'whitespace-pre-wrap break-words' : 'truncate'} title={wrap ? undefined : line}>{line}</li>
          ))}
        </ul>
      )}
      {body}
      {showDetails && item.details && item.details.length > 0 && (
        <details className="rounded-md border border-border/60 px-3 py-2 text-sm">
          <summary className={cn(SECTION_LABEL, 'cursor-pointer select-none')}>依據</summary>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {item.details.map((line, i) => <li key={i}>{line}</li>)}
          </ul>
        </details>
      )}
      {open?.input?.kind === 'text' && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready && !locked) submit(open, text.trim())
          }}
        >
          {open.input.multiline ? (
            <textarea
              rows={1}
              autoFocus={focusOpen || open !== alwaysOpen}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }}
              placeholder={open.input.placeholder}
              aria-label={open.input.placeholder}
              className="field-sizing-content max-h-40 min-h-8 min-w-48 flex-1 resize-none rounded-md border border-input bg-transparent px-2 py-1.5 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          ) : (
            <input
              autoFocus={focusOpen || open !== alwaysOpen}
              data-autofocus={open === alwaysOpen || undefined}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // Enter picks an IME candidate; Safari would submit the form with it.
                if (e.key === 'Enter' && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault()
              }}
              placeholder={open.input.placeholder}
              aria-label={open.input.placeholder}
              className="h-8 min-w-48 flex-1 rounded-md border border-input bg-transparent px-2 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            />
          )}
          <Button type="submit" size="sm" disabled={locked || !ready}>{open.input.submitLabel}</Button>
          {open !== alwaysOpen && <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(null)}>取消</Button>}
        </form>
      )}
      {open?.input?.kind === 'choice' && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={open.label}>
          {open.input.options.map((o) => (
            <Button key={o.value} size="sm" variant="outline" disabled={locked} onClick={() => submit(open, o.value)}>{o.label}</Button>
          ))}
          <Button type="button" size="sm" variant="ghost" onClick={() => setAsking(null)}>取消</Button>
        </div>
      )}
      {actions.length > 0 && (
        <div className={cn('flex flex-wrap items-center gap-2', compact && 'pt-0.5')}>
          {actions.filter((a) => a !== alwaysOpen).map((action) => (
            <Button
              key={action.id}
              size="sm"
              variant={action.primary ? 'default' : action.quiet ? 'ghost' : 'outline'}
              disabled={locked}
              onClick={() => {
                if (!action.input) return onPerform(action)
                setText('')
                setAsking({ itemKey: item.key, actionId: action.id })
              }}
            >
              {action.label}
            </Button>
          ))}
        </div>
      )}
    </section>
  )
}
