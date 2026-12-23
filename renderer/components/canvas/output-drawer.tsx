import { X } from 'lucide-react'
import { useEffect, useState } from 'react'

import { AttentionFailureLine } from '@/components/attention-failure-line'
import { AttentionItemView } from '@/components/attention-item-view'
import { currentVersion } from '../../../packages/core/src/canvas-adjust'
import { AdjustBox, SpecVersions } from '@/components/canvas/adjust-panel'
import { CanvasPrChip, canvasTaskHasPr } from '@/components/canvas/canvas-pr'
import { History, Outputs, TAB_BUTTON } from '@/components/canvas/node-drawer'
import { RangeDiffContent } from '@/components/commit-diff'
import { IconButton } from '@/components/ui/icon-button'
import { canvasApi } from '@/lib/api'
import { useAttention } from '@/lib/attention-context'
import { tasteScoringLabel } from '@/lib/canvas-products'
import { loopLabel } from '@/lib/canvas-view'
import { TASTE_KINDS, useTasteEntries } from '@/lib/taste-attention'
import type { CanvasTask, CanvasTaskFiles } from '@/lib/types'
import { cn } from '@/lib/utils'

type Tab = 'history' | 'outputs' | 'spec' | 'diff' | 'taste'
const TABS: { id: Tab; label: string }[] = [
  { id: 'history', label: '歷程' },
  { id: 'outputs', label: '產出' },
  { id: 'spec', label: '規格版本' },
  { id: 'diff', label: 'Git diff' },
  { id: 'taste', label: '品味' },
]

const ENTRY_STATUS: Record<string, string> = {
  candidate: '候選',
  proposed: '提案中',
  approved: '已採用',
  promoted: '已升級',
  rejected: '已拒絕',
  retired: '已退役',
}

export const finishedAt = (at: number | undefined) =>
  at ? new Date(at).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—'

function TastePane({ task }: { task: CanvasTask }) {
  const taste = useTasteEntries()
  const { items, perform, settledKeys, failure } = useAttention()
  const mine = taste.filter(({ entry }) => !entry.mergedInto && entry.evidence.some((e) => e.taskId === task.id))
  const proposals = items.filter((i) => i.kind === TASTE_KINDS.proposal && i.taskId === task.id)
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p data-canvas-output-scoring={task.tasteScoring ?? 'none'} className="text-muted-foreground">{tasteScoringLabel(task)}</p>
      {proposals.map((item) => (
        <div key={item.key} className="space-y-1 rounded-md border border-warning/40 bg-warning/10 p-2">
          <AttentionItemView
            item={item}
            compact
            showDetails
            locked={settledKeys.has(item.key) && failure?.itemKey !== item.key}
            onPerform={(action, value) => perform(item, action, value)}
          />
          <AttentionFailureLine itemKey={item.key} />
        </div>
      ))}
      {mine.length === 0 ? (
        <p className="text-xs text-muted-foreground">沒有出處是這個任務的品味候選。</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {mine.map(({ entry }) => (
            <li key={entry.id} className="rounded-md border border-border px-3 py-2">
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 font-medium">{entry.statement}</span>
                <span className="shrink-0 rounded-full bg-muted px-2 py-px text-[11px] text-muted-foreground">{ENTRY_STATUS[entry.status] ?? entry.status}</span>
              </div>
              {entry.why && <p className="mt-1 text-xs text-muted-foreground">{entry.why}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** A finished task (成品): read-only history, outputs, whole diff and taste; no session. */
export function OutputDrawer({ task, open, onClose, onOpenResearch }: { task: CanvasTask | null; open: boolean; onClose: () => void; onOpenResearch: (id: string) => void }) {
  const [tab, setTab] = useState<Tab>('history')
  const [files, setFiles] = useState<CanvasTaskFiles | null>(null)

  useEffect(() => {
    setTab('history')
    setFiles(null)
  }, [task?.id])
  useEffect(() => {
    const api = canvasApi()
    if (!api || !task || !open) return
    let active = true
    void api.taskFiles(task.id).then((f) => { if (active) setFiles(f) }, () => undefined)
    return () => {
      active = false
    }
  }, [task?.id, open])

  const p = task?.placement
  return (
    <aside
      aria-label={task ? `成品：${task.title}` : '成品'}
      data-no-pan
      data-canvas-drawer="output"
      className={cn(
        'absolute inset-y-0 right-0 z-20 flex w-[min(560px,92%)] flex-col border-l border-border bg-background shadow-2xl',
        !(open && task) && 'hidden'
      )}
    >
      {task && (
        <>
          <div className="flex shrink-0 flex-col gap-2.5 border-b border-border px-4 pb-2 pt-3">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-base font-bold">{task.title}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {task.projectName}
                  {p ? ` · ${loopLabel(p.templateName)} v${p.version}` : ''}
                  {` · ${finishedAt(task.doneAt)} 收工`}
                  {task.branch ? ` · ${task.branch}` : ''}
                </div>
              </div>
              <IconButton aria-label="關閉側邊欄" onClick={onClose}><X className="size-4" /></IconButton>
            </div>
            {open && canvasTaskHasPr(task) && <CanvasPrChip key={task.id} task={task} />}
            <div role="tablist" aria-label="成品分頁" className="flex gap-1">
              {TABS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={cn(TAB_BUTTON, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', tab === t.id ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
          {open && (
            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
              {tab === 'history' && <History runs={task.runs} files={files} version={currentVersion(task)} />}
              {tab === 'spec' && <SpecVersions task={task} />}
              {tab === 'outputs' && <Outputs task={task} files={files} runs={task.runs} />}
              {tab === 'diff' && <RangeDiffContent key={task.id} taskId={task.id} prNumber={task.pr?.number} />}
              {tab === 'taste' && <TastePane task={task} />}
            </div>
          )}
          <div className="shrink-0 border-t border-border px-4 py-2.5">
            <AdjustBox task={task} onOpenResearch={onOpenResearch} />
          </div>
        </>
      )}
    </aside>
  )
}
