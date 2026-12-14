import { Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { readArtifact, sendPipelineReplies } from '@/lib/api'
import { parseFeedback, PIPELINE_FILES, TRIAGE_LABELS, type FeedbackItem, type PersonChoice } from '@/lib/pipeline'
import type { Task } from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage } from '../crew-parts'

interface Draft {
  body: string
  send: boolean
}

const CHOICES: { value: PersonChoice; label: string }[] = [
  { value: 'fix', label: '這次要改' },
  { value: 'reply', label: '不改，回覆說明' },
  { value: 'card', label: '另開卡片' },
]

/** 確認 PR 回覆 (AC-18): edit or untick each reply; items the triage left to the person need a choice first. */
export function RepliesReview({ task, gateAt, onDone }: { task: Task; gateAt: number; onDone: () => void }) {
  const p = task.pipeline!
  const [items, setItems] = useState<FeedbackItem[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [choices, setChoices] = useState<Record<number, PersonChoice>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void readArtifact(task.id, PIPELINE_FILES.feedback(p.feedback)).then((doc) => {
      if (!live) return
      const parsed = doc?.text === undefined ? { error: '讀不到分流報告' } : parseFeedback(doc.text)
      if ('error' in parsed) { setLoadError(parsed.error); return }
      setItems(parsed.items)
      setDrafts(Object.fromEntries(parsed.items.map((i) => [i.id, { body: i.reply ?? '', send: Boolean(i.reply?.trim()) }])))
    }).catch((e) => { if (live) setLoadError(errorMessage(e)) })
    return () => { live = false }
  }, [task.id, p.feedback, gateAt])

  if (loadError) return <p role="alert" className="px-5 py-4 text-sm text-destructive">{loadError}</p>
  if (!items) return <p className="flex items-center gap-2 px-5 py-4 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin" />讀取中…</p>

  const asks = items.filter((i) => i.decision === 'ask')
  const undecided = asks.filter((i) => !choices[i.id])
  const toFix = asks.filter((i) => choices[i.id] === 'fix')
  const replyable = (i: FeedbackItem) => i.decision !== 'ask' || choices[i.id] === 'reply'
  const sending = items.filter((i) => replyable(i) && drafts[i.id]?.send && drafts[i.id].body.trim())
  const fixed = items.filter((i) => i.decision === 'fix' && i.commit)

  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await sendPipelineReplies({
        taskId: task.id,
        gateAt,
        replies: items.filter(replyable).map((i) => ({ id: i.id, body: drafts[i.id]?.body ?? '', send: Boolean(drafts[i.id]?.send) })),
        decisions: choices,
      })
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const skipAll = async () => {
    setBusy(true)
    setError(null)
    try {
      await sendPipelineReplies({ taskId: task.id, gateAt, replies: items.filter(replyable).map((i) => ({ id: i.id, body: drafts[i.id]?.body ?? '', send: false })), decisions: choices })
      onDone()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <p className="shrink-0 border-b border-border/70 px-5 py-2.5 text-sm text-muted-foreground">
        {items.length} 則 comment{fixed.length ? ` · 已修正 ${fixed.length} 則（${fixed.map((i) => i.commit!.slice(0, 7)).join('、')}）` : ''}
        {p.pr ? ` · PR #${p.pr.number}` : ''}
      </p>
      <ul className="min-h-0 flex-1 space-y-3 overflow-y-auto px-5 py-4">
        {items.map((item) => {
          const draft = drafts[item.id] ?? { body: '', send: false }
          const canReply = replyable(item)
          return (
            <li key={item.id} className={cn('space-y-2 rounded-lg border px-3 py-3', item.decision === 'ask' && !choices[item.id] ? 'border-warning/60' : 'border-border/70')}>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <span className={cn('rounded-xs px-1.5 py-px font-medium', item.decision === 'ask' ? 'bg-warning/15 text-warning' : item.decision === 'fix' ? 'bg-[var(--crew-working)]/15 text-[var(--crew-working)]' : 'bg-muted text-foreground')}>
                  {item.decision === 'fix' && item.commit ? '已修正' : TRIAGE_LABELS[item.decision]}
                </span>
                {item.author && <span>{item.author}</span>}
                {item.path && <span className="font-mono">{item.path}{item.line ? `:${item.line}` : ''}</span>}
              </div>
              <p className="whitespace-pre-wrap text-sm">{item.body}</p>
              {item.reason && <p className="text-xs text-muted-foreground">分流理由：{item.reason}</p>}
              {item.decision === 'ask' && (
                <div role="radiogroup" aria-label="你的決定" className="flex flex-wrap gap-1.5">
                  {CHOICES.map((c) => (
                    <button
                      key={c.value}
                      type="button"
                      role="radio"
                      aria-checked={choices[item.id] === c.value}
                      disabled={busy}
                      onClick={() => setChoices((prev) => ({ ...prev, [item.id]: c.value }))}
                      className={cn(
                        'h-7 rounded-full border px-3 text-xs outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                        choices[item.id] === c.value ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground'
                      )}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              )}
              {canReply && (
                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 text-xs">
                    <input
                      type="checkbox"
                      className="size-3.5 accent-[var(--primary)]"
                      checked={draft.send}
                      disabled={busy}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, [item.id]: { ...draft, send: e.target.checked } }))}
                    />
                    送出這則回覆
                  </label>
                  <textarea
                    aria-label={`回覆 comment ${item.id}`}
                    className={cn(fieldClass, 'min-h-20 resize-y text-sm', !draft.send && 'opacity-60')}
                    value={draft.body}
                    disabled={busy}
                    onChange={(e) => setDrafts((prev) => ({ ...prev, [item.id]: { ...draft, body: e.target.value } }))}
                  />
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border/70 px-5 py-3">
        {error && <p role="alert" className="basis-full text-sm text-destructive">{error}</p>}
        <Button onClick={() => void submit()} disabled={busy || undecided.length > 0}>
          {busy && <Loader2 className="animate-spin" />}
          {toFix.length ? `先修正 ${toFix.length} 則再回覆` : `送出 ${sending.length} 則回覆`}
        </Button>
        <Button variant="outline" onClick={() => void skipAll()} disabled={busy || undecided.length > 0}>全部不回覆，繼續監聽</Button>
        <p className="basis-full text-xs text-muted-foreground">
          {undecided.length
            ? `還有 ${undecided.length} 則需要你決定。選「這次要改」會先再跑一次修正與驗收。`
            : toFix.length
              ? '會先交給實作成員修正並重新驗收，之後回到這裡確認回覆。'
              : '勾選的回覆會以你編輯後的文字送到 PR，送出後回到監聽。'}
        </p>
      </div>
    </div>
  )
}

