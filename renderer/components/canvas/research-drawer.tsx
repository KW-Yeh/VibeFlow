import { X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { RESEARCH_KINDS, RESEARCH_KIND_LABELS, SCOPE_LABELS, criteriaIds, researchSessionKey, scopeSize, unassignedCriteria } from '../../../packages/core/src/canvas'
import { CanvasTerminals, type PoolEntry } from '@/components/canvas/canvas-terminals'
import { MarkdownContent } from '@/components/markdown-content'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { HoldButton } from '@/components/ui/hold-button'
import { IconButton } from '@/components/ui/icon-button'
import { Select } from '@/components/ui/select'
import { canvasApi } from '@/lib/api'
import { loopLabel, quotaLine } from '@/lib/canvas-view'
import type { CanvasResearchFiles, CanvasState, Research, PlanScope, ResearchKind, TaskProposal } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

const STATUS_LABELS: Record<Research['status'], string> = {
  researching: '研究中',
  awaiting_confirm: '等你確認',
  waiting: '停下等你',
  concluded: '調查完成',
  confirmed: '已確認',
}

type DocTab = 'spec' | 'plan' | 'criteria' | 'conclusion'

const ROW_INPUT = cn(fieldClass, 'h-8 px-2 py-1 text-sm')
const CHIP = 'max-w-full truncate rounded-full border px-2 py-0.5 text-[11px] outline-none'
const TAB_BUTTON = 'rounded-sm px-2 py-1 text-sm outline-none'

function ProposalEditor({
  proposals,
  criteria,
  state,
  onChange,
}: {
  proposals: TaskProposal[]
  /** Ids of the spec's acceptance criteria. */
  criteria: string[]
  state: CanvasState
  onChange: (next: TaskProposal[]) => void
}) {
  const set = (key: string, patch: Partial<TaskProposal>) => onChange(proposals.map((p) => (p.key === key ? { ...p, ...patch } : p)))
  const unassigned = unassignedCriteria(criteria, proposals)
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-[minmax(0,2fr)_96px_minmax(0,1.3fr)_minmax(0,1fr)_auto] gap-2 text-xs text-muted-foreground">
        <span>任務</span><span>base</span><span>相依</span><span>研究的建議</span><span />
      </div>
      {proposals.map((p) => (
        <div key={p.key} data-canvas-proposal={p.key} className="grid grid-cols-[minmax(0,2fr)_96px_minmax(0,1.3fr)_minmax(0,1fr)_auto] items-start gap-2">
          <input aria-label="任務標題" value={p.title} onChange={(e) => set(p.key, { title: e.target.value })} className={ROW_INPUT} />
          <input aria-label="base branch" value={p.baseBranch ?? ''} placeholder="預設" onChange={(e) => set(p.key, { baseBranch: e.target.value.trim() || undefined })} className={ROW_INPUT} />
          <div className="flex flex-wrap gap-1 pt-1">
            {proposals.filter((o) => o.key !== p.key).map((o) => {
              const on = p.after.includes(o.key)
              return (
                <button
                  key={o.key}
                  type="button"
                  aria-pressed={on}
                  title={on ? `取消等「${o.title}」` : `等「${o.title}」收工`}
                  onClick={() => set(p.key, { after: on ? p.after.filter((k) => k !== o.key) : [...p.after, o.key] })}
                  className={cn(CHIP, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', on ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground')}
                >
                  等「{o.title}」
                </button>
              )
            })}
            {proposals.length === 1 && <span className="text-xs text-muted-foreground">—</span>}
          </div>
          <Select
            aria-label="建議的閉環"
            value={p.loop ?? ''}
            onChange={(loop) => set(p.key, { loop: loop || undefined })}
            className={ROW_INPUT}
            options={[{ value: '', label: '不指定' }, ...state.templates.map((t) => ({ value: t.id, label: loopLabel(t.name) }))]}
          />
          <IconButton
            aria-label={`刪掉「${p.title}」`}
            disabled={proposals.length === 1}
            onClick={() => onChange(proposals.filter((o) => o.key !== p.key).map((o) => ({ ...o, after: o.after.filter((k) => k !== p.key) })))}
          >
            <X className="size-4" />
          </IconButton>
          <textarea
            aria-label={`「${p.title}」的範圍`}
            rows={2}
            maxLength={2000}
            value={p.note ?? ''}
            placeholder="這張任務負責哪些部分（會交給執行與驗收的 agent）"
            onChange={(e) => set(p.key, { note: e.target.value || undefined })}
            className={cn(ROW_INPUT, 'col-span-full h-auto')}
          />
          {criteria.length > 0 && (proposals.length > 1 || p.criteria) && (
            <div role="group" aria-label={`「${p.title}」負責的驗收條件`} className="col-span-full flex flex-wrap items-center gap-1">
              <span className="text-xs text-muted-foreground">負責的驗收條件</span>
              {criteria.map((id) => {
                const on = p.criteria?.includes(id) ?? false
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      const next = criteria.filter((c) => (c === id ? !on : p.criteria?.includes(c)))
                      set(p.key, { criteria: next.length ? next : undefined })
                    }}
                    className={cn(CHIP, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', on ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground')}
                  >
                    {id}
                  </button>
                )
              })}
              {!p.criteria && <span className="text-xs text-warning">沒有指定，驗收時會要求回報全部</span>}
            </div>
          )}
        </div>
      ))}
      {unassigned.length > 0 && <p className="text-xs text-warning">沒有任務負責：{unassigned.join('、')}。確認後不會有人驗收這幾條。</p>}
    </div>
  )
}

const answer = (value: boolean | undefined) => (value === undefined ? '沒有回答' : value ? '會' : '不會')

/** What the size was worked out from, so a person can disagree with it. */
function ScopeSummary({ scope, tasks }: { scope: PlanScope; tasks: number }) {
  return (
    <div data-canvas-scope className="flex flex-col gap-1 text-xs text-muted-foreground">
      <p>
        <span className="font-semibold text-foreground">範圍：{SCOPE_LABELS[scopeSize(scope, tasks)]}</span>
        {` · ${tasks} 張任務 · 預計改 ${scope.files?.length ?? '？'} 個檔案 · 動到契約：${answer(scope.contract)} · 動到留存資料：${answer(scope.data)} · 改相依套件：${answer(scope.deps)} · 一個 commit 可還原：${scope.reversible === undefined ? '沒有回答' : scope.reversible ? '可以' : '不行'}`}
      </p>
      {scope.checks && (
        <p>執行前檢查：{scope.checks.map((c, i) => <span key={c}>{i > 0 && '、'}<code>{c}</code></span>)}</p>
      )}
      {scope.questions.length > 0 && (
        <div>
          <p className="text-warning">待確認事項（確認後就照建議執行；要改的話按「繼續研究」）</p>
          <ul className="list-disc pl-5">
            {scope.questions.map((q) => <li key={q.question}>{q.question} → {q.suggestion}</li>)}
          </ul>
        </div>
      )}
    </div>
  )
}

export function ResearchDrawer({
  research,
  state,
  open,
  onClose,
  onOpenTask,
}: {
  research: Research | null
  state: CanvasState
  open: boolean
  onClose: () => void
  onOpenTask: (taskId: string) => void
}) {
  const [files, setFiles] = useState<CanvasResearchFiles | null>(null)
  const [doc, setDoc] = useState<DocTab>('spec')
  const [proposals, setProposals] = useState<TaskProposal[]>([])
  const [convertTo, setConvertTo] = useState<ResearchKind>('feature')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const id = research?.id ?? ''
  const reportedAt = research?.reportedAt ?? 0
  const status = research?.status
  const closed = research?.sessionClosed === true
  useEffect(() => {
    setError(null)
    setDoc(research?.kind === 'investigation' ? 'conclusion' : 'spec')
  }, [id])
  useEffect(() => {
    setProposals(research?.proposals ?? [])
  }, [id, reportedAt])
  useEffect(() => {
    const api = canvasApi()
    if (!api || !id || !open) return
    let active = true
    void api.researchFiles(id).then((f) => { if (active) setFiles(f) }, () => { if (active) setFiles(null) })
    return () => {
      active = false
    }
  }, [id, open, reportedAt, status])

  const live = useMemo(() => new Set(state.researches.filter((r) => !r.sessionClosed).map((r) => researchSessionKey(r.id))), [state.researches])
  const current = useMemo<PoolEntry | null>(() => (id && !closed ? { key: researchSessionKey(id), ownerId: id } : null), [id, closed])

  const act = (run: () => Promise<unknown> | undefined) => {
    setBusy(true)
    setError(null)
    Promise.resolve(run())
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false))
  }

  const criteria = useMemo(() => criteriaIds(files?.spec ?? null), [files?.spec])
  const kindReason = research?.kindHistory?.at(-1)?.reason
  const startable = proposals.filter((p) => p.loop).length
  const investigation = research?.kind === 'investigation'
  const docs: { id: DocTab; label: string; body: string | null | undefined }[] = investigation
    ? [{ id: 'conclusion', label: '結論', body: files?.conclusion }]
    : [
        { id: 'spec', label: 'spec.md', body: files?.spec },
        { id: 'plan', label: 'plan.md', body: files?.plan },
        { id: 'criteria', label: `驗收條件`, body: files?.criteria || null },
      ]
  const shown = docs.find((d) => d.id === doc) ?? docs[0]
  const tasks = research?.taskIds?.map((tid) => state.tasks.find((t) => t.id === tid)).filter((t) => t !== undefined) ?? []

  return (
    <aside
      aria-label={research ? `研究：${research.title}` : '研究'}
      data-no-pan
      data-canvas-drawer="research"
      className={cn(
        'absolute inset-y-0 right-0 z-20 flex w-[min(1000px,94%)] flex-col border-l border-border bg-background shadow-2xl',
        !(open && research) && 'hidden'
      )}
    >
      {research && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-2.5">
          <span className="min-w-0 truncate text-base font-bold">{research.title}</span>
          <span className={cn('text-xs font-semibold', research.status === 'awaiting_confirm' || research.status === 'waiting' ? 'text-warning' : research.status === 'researching' ? 'text-primary' : 'text-muted-foreground')}>
            {STATUS_LABELS[research.status]}
          </span>
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            類型
            <Select
              aria-label="研究類型"
              value={research.kind ?? ''}
              disabled={busy || research.status === 'confirmed'}
              onChange={(kind) => kind && act(() => canvasApi()?.setResearchKind({ researchId: research.id, kind: kind as ResearchKind }))}
              className={cn(ROW_INPUT, 'w-28')}
              options={[...(research.kind ? [] : [{ value: '', label: '判斷中' }]), ...RESEARCH_KINDS.map((k) => ({ value: k, label: RESEARCH_KIND_LABELS[k] }))]}
            />
          </label>
          <span className="text-xs text-muted-foreground">{research.kindByUser ? '你選的' : '研究判斷，可以改'}</span>
          <span className="flex-1" />
          <span className="text-xs text-muted-foreground">{[research.projectName, research.agent === 'codex' ? 'Codex' : 'Claude', research.model, research.effort].filter(Boolean).join(' · ')}</span>
          <HoldButton
            onConfirm={() => act(async () => { await canvasApi()?.deleteResearch(research.id); onClose() })}
            title={research.status === 'confirmed' ? '按住以刪除這個研究、對話與檔案；產出的任務會保留，但不能再回來追問' : '按住以刪除這個研究與它的檔案'}
            className="relative overflow-hidden rounded-sm px-1 text-xs text-destructive outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            刪除
          </HoldButton>
          <IconButton aria-label="關閉研究" onClick={onClose}><X className="size-4" /></IconButton>
          {kindReason && <p data-canvas-kind-reason className="w-full text-xs text-muted-foreground">判斷為「{RESEARCH_KIND_LABELS[research.kind!]}」的理由：{kindReason}</p>}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-[1.1] flex-col border-r border-border">
          <div className="shrink-0 px-3 py-1.5 text-xs text-muted-foreground">研究對話（可互動 · 唯讀研究）</div>
          <CanvasTerminals current={current} live={live} visible={open} empty="研究確認後，對話已關閉。按「追問」接回原本的對話。" />
        </div>
        {research && (
          <div className="flex min-w-0 flex-1 flex-col">
            <div role="tablist" aria-label="研究產出" className="flex shrink-0 gap-1 border-b border-border px-3 py-1.5">
              {docs.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  role="tab"
                  aria-selected={shown.id === d.id}
                  onClick={() => setDoc(d.id)}
                  className={cn(TAB_BUTTON, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', shown.id === d.id ? 'bg-accent font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}
                >
                  {d.label}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-auto p-3">
              {shown.body ? <MarkdownContent source={shown.body} /> : <p className="text-sm text-muted-foreground">研究還沒寫這份產出。</p>}
            </div>
          </div>
        )}
      </div>
      {research && (
        <div className="max-h-[45%] shrink-0 overflow-auto border-t border-border px-4 py-3">
          {research.quotaWait && <p className="mb-2 text-sm text-warning">{quotaLine(research.quotaWait)}，恢復後會自動繼續。</p>}
          {research.status === 'researching' && (
            <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p>
                  {research.reopenedAt
                    ? '你又在對話裡補充了；agent 這一回合結束後會自動重新檢查，通過就能確認。'
                    : '研究還在進行；寫完產出並通過檢查後，這裡才能確認。'}
                </p>
                {research.problems?.length ? <p className="text-warning">上次檢查還缺：{research.problems.join('、')}</p> : null}
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => canvasApi()?.recheckResearch(research.id))}>重新檢查</Button>
            </div>
          )}
          {research.status === 'waiting' && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 text-warning">
                {research.waiting?.reason}
                {research.waiting?.files?.length ? `：${research.waiting.files.join('、')}` : ''}
              </span>
              <Button size="sm" disabled={busy} onClick={() => act(() => canvasApi()?.continueResearch({ researchId: research.id }))}>繼續研究</Button>
            </div>
          )}
          {research.status === 'awaiting_confirm' && (
            <div className="flex flex-col gap-3">
              <div className="flex items-baseline gap-2">
                <span className="text-sm font-semibold">確認後產出的任務</span>
                <span className="text-xs text-muted-foreground">有指定閉環的會直接開始；不指定的留在規劃區，之後再拖到閉環</span>
              </div>
              {research.scope && <ScopeSummary scope={research.scope} tasks={proposals.length} />}
              {proposals.length > 0 ? (
                <ProposalEditor proposals={proposals} criteria={criteria} state={state} onChange={setProposals} />
              ) : (
                <p className="text-sm text-warning">研究沒有列出要拆的任務。按「繼續研究」請它補上。</p>
              )}
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => canvasApi()?.continueResearch({ researchId: research.id }))}>繼續研究</Button>
                {(startable === 0 ? ['now' as const] : research.schedule === 'night' ? ['now' as const, 'night' as const] : ['night' as const, 'now' as const]).map((schedule, i, all) => (
                  <Button
                    key={schedule}
                    size="sm"
                    variant={i === all.length - 1 ? 'default' : 'outline'}
                    disabled={busy || proposals.length === 0 || proposals.some((p) => !p.title.trim())}
                    onClick={() => act(() => canvasApi()?.confirmResearch({ researchId: research.id, proposals, start: true, schedule }))}
                  >
                    {startable === 0 ? `確認，產出 ${proposals.length} 張任務` : schedule === 'night' ? `確認並排進夜班 ${startable} 張` : `確認並開始 ${startable} 張任務`}
                  </Button>
                ))}
              </div>
            </div>
          )}
          {research.status === 'concluded' && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 text-muted-foreground">調查以結論收尾，不進閉環。結論需要改東西時，轉成任務，研究會補齊那個類型的產出。</span>
              <Select
                aria-label="轉成的類型"
                value={convertTo}
                onChange={(k) => setConvertTo(k as ResearchKind)}
                className={cn(ROW_INPUT, 'w-28')}
                options={RESEARCH_KINDS.filter((k) => k !== 'investigation').map((k) => ({ value: k, label: RESEARCH_KIND_LABELS[k] }))}
              />
              <Button size="sm" disabled={busy} onClick={() => act(() => canvasApi()?.setResearchKind({ researchId: research.id, kind: convertTo }))}>轉成任務</Button>
            </div>
          )}
          {research.status === 'confirmed' && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted-foreground">產出的任務：</span>
              {tasks.map((t) => (
                <button key={t.id} type="button" onClick={() => onOpenTask(t.id)} className="rounded-sm text-primary outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">
                  {t.title}
                </button>
              ))}
              <span className="flex-1" />
              <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => canvasApi()?.continueResearch({ researchId: research.id }))}>追問</Button>
            </div>
          )}
          {error && <p role="alert" className="mt-2 text-xs text-destructive">{error}</p>}
        </div>
      )}
    </aside>
  )
}
