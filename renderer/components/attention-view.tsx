import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'

import { AppHeaderActions } from '@/components/app-header-actions'
import { AttentionItemView } from '@/components/attention-item-view'
import { IconButton } from '@/components/ui/icon-button'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { tasteMetrics } from '@/lib/api'
import { KIND_LABELS } from '@/lib/attention'
import { useAttention } from '@/lib/attention-context'
import { cn } from '@/lib/utils'

/** 等你: everything that needs the person, one item at a time. */
export function AttentionView({
  view,
  onViewChange,
  onNewTask,
  itemKey,
  onItemKeyChange,
}: {
  view: BoardView
  onViewChange: (next: BoardView) => void
  onNewTask: () => void
  /** The item named by the address; null = the first. */
  itemKey: string | null
  onItemKeyChange: (key: string | null) => void
}) {
  const { items, defer, perform, settledKeys, failure, dismissFailure } = useAttention()
  const index = Math.max(0, items.findIndex((i) => i.key === itemKey))
  const current = items[index] ?? null
  const [notice, setNotice] = useState<string | null>(null)
  const shown = useRef<string | null>(null)
  const [tasteLine, setTasteLine] = useState<string | null>(null)

  useEffect(() => {
    const previous = shown.current
    shown.current = current?.key ?? null
    if (previous && previous !== current?.key && !items.some((i) => i.key === previous) && !settledKeys.has(previous)) {
      setNotice('這件已在別處處理')
    }
  }, [items, current?.key, settledKeys])

  const empty = items.length === 0
  useEffect(() => {
    if (!empty) {
      setTasteLine(null)
      return
    }
    let active = true
    void tasteMetrics().then((r) => {
      if (active) setTasteLine(r?.line ?? null)
    }, () => undefined)
    return () => {
      active = false
    }
  }, [empty])

  const go = (offset: number) => {
    if (items.length === 0) return
    onItemKeyChange(items[(index + offset + items.length) % items.length].key)
    setNotice(null)
  }
  const failed = failure && failure.itemKey === current?.key ? failure : null

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-5">
        <ViewTabs value={view} onChange={onViewChange} />
        <AppHeaderActions onNewTask={onNewTask} />
      </div>
      {(notice || failure) && (
        <div role={failure ? 'alert' : 'status'} className="flex items-center gap-3 border-b border-border bg-warning/10 px-5 py-2 text-sm">
          <span className="min-w-0 flex-1">{failure ? failure.message : notice}</span>
          {failure && <button type="button" onClick={failure.retry} className="rounded-sm border border-border bg-background px-3 py-1 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50">重試</button>}
          <button type="button" onClick={() => { dismissFailure(); setNotice(null) }} className="rounded-sm px-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">關閉</button>
        </div>
      )}
      {empty || !current ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-6 text-center">
          <h2 className="text-lg font-semibold">沒有等你的事</h2>
          <p className="text-sm text-muted-foreground">卡住、已停下或有新留言的卡片會出現在這裡。</p>
          {tasteLine && <p className="pt-2 text-sm text-muted-foreground">{tasteLine}</p>}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1">
          <nav aria-label="等你清單" className="w-72 shrink-0 overflow-y-auto border-r border-border p-2">
            <ol className="space-y-1">
              {items.map((item) => (
                <li key={item.key}>
                  <button
                    type="button"
                    aria-current={item.key === current.key}
                    onClick={() => { onItemKeyChange(item.key); setNotice(null) }}
                    className={cn(
                      'w-full rounded-md px-3 py-2 text-left outline-none transition-colors motion-reduce:transition-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      item.key === current.key && 'bg-accent'
                    )}
                  >
                    <div className="truncate text-sm font-medium">{item.title}</div>
                    <div className="truncate text-xs text-muted-foreground">{KIND_LABELS[item.kind] ?? item.kind}{item.evidence[0] ? ` · ${item.evidence[0]}` : ''}</div>
                  </button>
                </li>
              ))}
            </ol>
          </nav>
          <div className="flex min-w-0 flex-1 flex-col p-6">
            <div className="mb-4 flex items-center gap-1 text-xs text-muted-foreground">
              <IconButton aria-label="上一件" className="size-7" disabled={items.length < 2} onClick={() => go(-1)}><ChevronLeft className="size-4" /></IconButton>
              <span className="tabular-nums">{index + 1} / {items.length}</span>
              <IconButton aria-label="下一件" className="size-7" disabled={items.length < 2} onClick={() => go(1)}><ChevronRight className="size-4" /></IconButton>
            </div>
            <AttentionItemView
              key={current.key}
              item={current}
              locked={settledKeys.has(current.key) && !failed}
              onPerform={(action, value) => perform(current, action, value)}
              onDefer={() => { defer(current.key); onItemKeyChange(null); setNotice(null) }}
            />
          </div>
        </div>
      )}
    </div>
  )
}
