import { useEffect, useState } from 'react'

import { currentVersion } from '../../../packages/core/src/canvas-adjust'
import { LOOP_FOR_KIND, RESEARCH_KIND_LABELS } from '../../../packages/core/src/canvas'
import { DiffFileViewer } from '@/components/diff-file'
import { MarkdownContent } from '@/components/markdown-content'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { HoldButton } from '@/components/ui/hold-button'
import { canvasApi } from '@/lib/api'
import { quotaLine } from '@/lib/canvas-view'
import type { AdjustmentRecord, CanvasSpecVersions, CanvasTask, ResearchKind } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

const EFFECT_LABELS: Record<AdjustmentRecord['effect'], string> = {
  none: '沒有改到規格',
  spec: '更新規格',
  separate: '另開任務',
  flow: '改流程',
}

const FLOWS = (Object.keys(LOOP_FOR_KIND) as ResearchKind[]).filter((kind) => LOOP_FOR_KIND[kind])

/** 追加或調整: one box, whatever the text turns out to change. A finished task opens a new one instead. */
export function AdjustBox({ task, onOpenResearch }: { task: CanvasTask; onOpenResearch: (id: string) => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setText('')
    setError(null)
  }, [task.id])

  const done = task.status === 'done'
  const assessing = task.adjustment?.status === 'assessing'
  const label = done ? '以這張為基礎開新任務' : '追加或調整'

  const act = (run: () => Promise<unknown> | undefined) => {
    setBusy(true)
    setError(null)
    Promise.resolve(run())
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false))
  }
  const send = () => {
    const value = text.trim()
    if (!value || busy) return
    act(async () => {
      if (done) {
        const research = await canvasApi()?.basedOn({ taskId: task.id, text: value })
        if (research) onOpenResearch(research.id)
      } else await canvasApi()?.adjust({ taskId: task.id, text: value })
      setText('')
    })
  }

  return (
    <div className="flex flex-col gap-2">
      {assessing && (
        <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">
            {task.adjustment?.quotaWait ? `評估調整 · ${quotaLine(task.adjustment.quotaWait)}` : '正在評估調整，目前的步驟已暫停。再送出的內容會併入這次調整。'}
          </span>
          <HoldButton
            onConfirm={() => act(() => canvasApi()?.decide({ taskId: task.id, action: 'adjust_drop' }))}
            disabled={busy}
            title="按住以放棄調整：用原本的規格從暫停的地方繼續"
            className="relative h-8 shrink-0 overflow-hidden rounded-lg border border-border px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          >
            放棄調整
          </HoldButton>
        </div>
      )}
      <form
        className="flex items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          send()
        }}
      >
        <textarea
          aria-label={label}
          rows={2}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault()
              send()
            }
          }}
          placeholder={done ? '以這張為基礎開新任務：寫想完成什麼' : '追加或調整：寫想改什麼，會不會影響規格由 agent 判斷'}
          className={cn(fieldClass, 'min-w-0 flex-1 text-sm')}
        />
        <Button type="submit" size="sm" disabled={busy || !text.trim()}>{done ? '開新任務' : '送出'}</Button>
      </form>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

function FlowPicker({ task }: { task: CanvasTask }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loop = task.placement?.templateId ?? task.suggestedLoop
  const kind = task.kind ?? FLOWS.find((k) => LOOP_FOR_KIND[k] === loop)
  if (!kind || task.status === 'done') return null
  return (
    <div className="flex flex-col gap-1 text-sm">
      <label className="flex items-center gap-2">
        <span className="shrink-0 text-muted-foreground">流程</span>
        <select
          aria-label="改流程"
          value={kind}
          disabled={busy || Boolean(task.adjustment)}
          onChange={(event) => {
            setBusy(true)
            setError(null)
            canvasApi()?.changeFlow({ taskId: task.id, kind: event.target.value as ResearchKind })
              .catch((err: unknown) => setError(errorText(err)))
              .finally(() => setBusy(false))
          }}
          className={cn(fieldClass, 'h-8 w-auto px-2 py-1 text-sm')}
        >
          {FLOWS.map((k) => <option key={k} value={k}>{RESEARCH_KIND_LABELS[k]}</option>)}
        </select>
      </label>
      <p className="text-xs text-muted-foreground">分支上還沒有任何變動時才能改。規格會補上新流程需要的段落，再照關卡確認。</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

/** Every version of the spec, what changed between them, and who let it through. */
export function SpecVersions({ task }: { task: CanvasTask }) {
  const [data, setData] = useState<CanvasSpecVersions | null>(null)
  const latest = currentVersion(task)
  const reported = task.adjustment?.reportedAt
  useEffect(() => {
    let active = true
    void canvasApi()?.versions(task.id).then((v) => { if (active) setData(v) }, () => { if (active) setData(null) })
    return () => {
      active = false
    }
  }, [task.id, latest, reported])

  const others = (task.adjustments ?? []).filter((a) => !a.version)
  const change = (title: string, before: { spec: string | null; plan: string | null }, after: { spec: string | null; plan: string | null }) =>
    (['spec', 'plan'] as const).filter((k) => before[k] !== after[k]).map((k) => (
      <DiffFileViewer key={`${title}-${k}`} file={{ path: `${k}.md`, status: 'M', additions: 0, deletions: 0, revision: title, oldValue: before[k] ?? '', newValue: after[k] ?? '', truncated: false }} />
    ))

  return (
    <div className="flex flex-col gap-3">
      <FlowPicker task={task} />
      {data?.draft && (
        <section aria-label="新版草稿" className="flex flex-col gap-2 rounded-md border border-warning/40 px-3 py-2">
          <div className="text-sm font-medium">新版草稿（還沒生效）</div>
          {change('draft', data.versions[data.versions.length - 1], data.draft)}
        </section>
      )}
      {[...(data?.versions ?? [])].reverse().map((v) => {
        const before = data!.versions.find((x) => x.version === v.version - 1)
        const r = v.record
        return (
          <details key={v.version} open={v.version === latest} className="rounded-md border border-border px-3 py-2">
            <summary className="cursor-pointer select-none text-sm font-medium">規格 v{v.version}{v.version === latest ? '（目前）' : '（舊版）'}</summary>
            <div className="mt-2 flex flex-col gap-2 text-sm">
              {r && (
                <>
                  <p className="text-xs text-muted-foreground">{new Date(r.at).toLocaleString('zh-TW')} · {r.by === 'auto' ? `自動通過${r.reason ? `（${r.reason}）` : ''}` : '你確認'}</p>
                  {r.texts.map((text, i) => <p key={i} className="whitespace-pre-wrap border-l-2 border-border pl-2">{text}</p>)}
                  {Boolean(r.changes?.length) && <ul className="list-disc pl-5">{r.changes!.map((x) => <li key={x}>{x}</li>)}</ul>}
                </>
              )}
              {before && change(`v${v.version}`, before, v)}
              <details>
                <summary className="cursor-pointer select-none text-xs text-primary">看完整內容</summary>
                {v.spec && <MarkdownContent source={v.spec} compact className="mt-2" />}
                {v.plan && <MarkdownContent source={v.plan} compact className="mt-2" />}
              </details>
            </div>
          </details>
        )
      })}
      {others.length > 0 && (
        <section aria-label="其他補充" className="flex flex-col gap-2 text-sm">
          <div className="text-xs text-muted-foreground">沒有產生新版的補充</div>
          {[...others].reverse().map((r) => (
            <div key={r.at} className="border-l-2 border-border pl-2">
              <div className="text-xs text-muted-foreground">{new Date(r.at).toLocaleString('zh-TW')} · {EFFECT_LABELS[r.effect]}{r.reason ? ` · ${r.reason}` : ''}</div>
              <p className="whitespace-pre-wrap">{r.texts.join('\n\n')}</p>
            </div>
          ))}
        </section>
      )}
    </div>
  )
}
