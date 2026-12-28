import { useEffect, useState } from 'react'

import { currentVersion } from '../../../packages/core/src/canvas-adjust'
import { LOOP_FOR_KIND, RESEARCH_KIND_LABELS, currentRun, inCloud } from '../../../packages/core/src/canvas'
import { DiffFileViewer } from '@/components/diff-file'
import { MarkdownContent } from '@/components/markdown-content'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { HoldButton } from '@/components/ui/hold-button'
import { Select } from '@/components/ui/select'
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

/** The adjusting box's field: 「追加或調整」 in the terminal tab brings the person here. */
export const ADJUST_FIELD_ID = 'canvas-adjust-text'

export function AdjustForm({ label, placeholder, hint, submitLabel, send }: { label: string; placeholder: string; hint: string; submitLabel: string; send: (text: string) => Promise<unknown> | undefined }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = () => {
    const value = text.trim()
    if (!value || busy) return
    setBusy(true)
    setError(null)
    Promise.resolve(send(value))
      .then(() => setText(''))
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false))
  }
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <label htmlFor={ADJUST_FIELD_ID} className="text-sm font-semibold">{label}</label>
      <textarea
        id={ADJUST_FIELD_ID}
        rows={3}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
            event.preventDefault()
            submit()
          }
        }}
        placeholder={placeholder}
        className={cn(fieldClass, 'text-sm')}
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="min-w-0 flex-[1_1_220px] text-xs text-muted-foreground">{hint}</span>
        <Button type="submit" size="sm" variant="outline" className="text-sm" disabled={busy || !text.trim()}>{submitLabel}</Button>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  )
}

/** 追加或調整: one box, whatever the text turns out to change. A finished task opens a new one instead. */
export function AdjustBox({ task, onOpenResearch }: { task: CanvasTask; onOpenResearch: (id: string) => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (task.status === 'done') {
    return (
      <AdjustForm
        key="based-on"
        label="以這張為基礎開新任務"
        placeholder="寫想完成什麼"
        hint="會重新規劃一張任務，規格可以參考這一張。"
        submitLabel="開新任務"
        send={async (text) => {
          const research = await canvasApi()?.basedOn({ taskId: task.id, text })
          if (research) onOpenResearch(research.id)
        }}
      />
    )
  }
  if (inCloud(task) && currentRun(task)) {
    return (
      <AdjustForm
        key="cloud"
        label="傳訊息給雲端 session"
        placeholder="寫要它補充或改正的事，或貼上它開的 PR 連結"
        hint="直接送到雲端的對話，不更新規格。要改規格，先停止再調整。"
        submitLabel="送出"
        send={(text) => canvasApi()?.adjust({ taskId: task.id, text })}
      />
    )
  }
  return (
    <div className="flex flex-col gap-2">
      {task.adjustment?.status === 'assessing' && (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
          <span className="min-w-0 flex-[1_1_220px]">
            {task.adjustment.quotaWait ? `評估調整 · ${quotaLine(task.adjustment.quotaWait)}` : '正在評估調整，目前的步驟已暫停。再送出的內容會併入這次調整。'}
          </span>
          <HoldButton
            onConfirm={() => {
              setBusy(true)
              setError(null)
              Promise.resolve(canvasApi()?.decide({ taskId: task.id, action: 'adjust_drop' }))
                .catch((err: unknown) => setError(errorText(err)))
                .finally(() => setBusy(false))
            }}
            disabled={busy}
            title="按住以放棄調整：用原本的規格從暫停的地方繼續"
            className="relative h-8 shrink-0 overflow-hidden rounded-lg border border-border px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          >
            放棄調整
          </HoldButton>
          {error && <p role="alert" className="w-full text-destructive">{error}</p>}
        </div>
      )}
      <AdjustForm
        key="adjust"
        label="追加或調整"
        placeholder="例如：匯出時也要包含訂單備註"
        hint="會先暫停目前的步驟。改到規格時，先給你看差異再繼續。"
        submitLabel="送出調整"
        send={(text) => canvasApi()?.adjust({ taskId: task.id, text })}
      />
    </div>
  )
}

/** Its versions, read again whenever one is added or a draft comes in. */
export function useSpecVersions(task: CanvasTask, open: boolean): CanvasSpecVersions | null {
  const [data, setData] = useState<CanvasSpecVersions | null>(null)
  const { id, status } = task
  const latest = currentVersion(task)
  const reported = task.adjustment?.reportedAt
  const runs = task.runs.length
  useEffect(() => {
    if (!open) return
    let active = true
    void canvasApi()?.versions(id).then((v) => { if (active) setData(v) }, () => { if (active) setData(null) })
    return () => {
      active = false
    }
  }, [id, latest, reported, open, status, runs])
  return data
}

/** The task's flow, and changing it while its branch holds nothing yet. */
export function FlowPicker({ task, blocker }: { task: CanvasTask; blocker: string | null | undefined }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loop = task.placement?.templateId ?? task.suggestedLoop
  const kind = task.kind ?? FLOWS.find((k) => LOOP_FOR_KIND[k] === loop)
  const why = task.adjustment ? '正在評估調整' : kind ? blocker : '這個流程沒有規格'
  if (why || !kind) return <p className="text-xs text-muted-foreground">不能改流程：{why}。</p>
  if (blocker === undefined) return null
  return (
    <div className="flex flex-col gap-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="shrink-0 text-muted-foreground">改用其他流程</span>
        <Select
          aria-label="改用其他流程"
          value={task.quick ? '' : kind}
          disabled={busy}
          onChange={(next) => {
            if (!next) return
            setBusy(true)
            setError(null)
            canvasApi()?.changeFlow({ taskId: task.id, kind: next as ResearchKind })
              .catch((err: unknown) => setError(errorText(err)))
              .finally(() => setBusy(false))
          }}
          className="h-8 w-32 px-2 py-1 text-sm"
          options={[...(task.quick ? [{ value: '', label: '小改動' }] : []), ...FLOWS.map((k) => ({ value: k, label: RESEARCH_KIND_LABELS[k] }))]}
        />
      </div>
      <p className="text-xs text-muted-foreground">{task.quick ? '已經 commit 的內容會保留，接著從實作做。' : '分支上還沒有任何變動，可以改。'}規格會補上新流程需要的段落，再照關卡確認。</p>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  )
}

/** Every version of the spec, what changed between them, and who let it through. */
export function SpecVersions({ task, data }: { task: CanvasTask; data: CanvasSpecVersions | null }) {
  const latest = currentVersion(task)
  const others = (task.adjustments ?? []).filter((a) => !a.version)
  const change = (title: string, before: { spec: string | null; plan: string | null }, after: { spec: string | null; plan: string | null }) =>
    (['spec', 'plan'] as const).filter((k) => before[k] !== after[k]).map((k) => (
      <DiffFileViewer key={`${title}-${k}`} file={{ path: `${k}.md`, status: 'M', additions: 0, deletions: 0, revision: title, oldValue: before[k] ?? '', newValue: after[k] ?? '', truncated: false }} />
    ))

  return (
    <div className="flex flex-col gap-2">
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
          <details key={v.version} className="rounded-md border border-border px-3 py-2">
            <summary className="cursor-pointer select-none text-sm font-medium">規格 v{v.version}{v.version === latest ? '（使用中）' : '（舊版）'}</summary>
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
