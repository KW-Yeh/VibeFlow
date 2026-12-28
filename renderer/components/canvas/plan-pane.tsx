import { X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import { RESEARCH_KINDS, RESEARCH_KIND_LABELS, RESEARCH_ROUTES, ROUTE_LABELS, SCOPE_LABELS, criteriaIds, scopeSize, unassignedCriteria } from '../../../packages/core/src/canvas'
import { batchViews, orderOf, type BatchState } from '../../../packages/core/src/canvas-stages'
import { ROLE_LABELS, type RoleId } from '../../../packages/core/src/canvas-roles'
import { AdjustForm } from '@/components/canvas/adjust-panel'
import { CloudSelect } from '@/components/canvas/cloud-select'
import { PlanQuestions } from '@/components/canvas/plan-questions'
import type { OpenItem } from '@/components/canvas/task-row'
import { StepList } from '@/components/canvas/task-steps'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { HoldButton } from '@/components/ui/hold-button'
import { IconButton } from '@/components/ui/icon-button'
import { Select } from '@/components/ui/select'
import { canvasApi } from '@/lib/api'
import { confirmChoices, confirmLabel, quotaLine, stepsOf, typeLabel, type StepView } from '@/lib/canvas-view'
import { usePlanDraft } from '@/lib/plan-draft'
import type { CanvasResearchFiles, CanvasState, PlanScope, Research, ResearchKind, ResearchRoute, TaskProposal } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

const ROW_INPUT = cn(fieldClass, 'h-8 px-2 py-1 text-sm')
const CHIP = 'max-w-full truncate rounded-full border px-2 py-0.5 text-[11px] outline-none'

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
      {proposals.map((p) => (
        <div key={p.key} data-canvas-proposal={p.key} className="flex flex-wrap items-center gap-2 rounded-md border border-border p-2.5">
          <input aria-label="任務標題" value={p.title} onChange={(e) => set(p.key, { title: e.target.value })} className={cn(ROW_INPUT, 'min-w-0 flex-[1_1_200px]')} />
          <input aria-label="base branch" value={p.baseBranch ?? ''} placeholder="預設 base" onChange={(e) => set(p.key, { baseBranch: e.target.value.trim() || undefined })} className={cn(ROW_INPUT, 'w-28')} />
          <div className="flex flex-wrap gap-1 empty:hidden">
            {proposals.filter((o) => o.key !== p.key).map((o) => {
              const on = p.after.includes(o.key)
              return (
                <button
                  key={o.key}
                  type="button"
                  aria-pressed={on}
                  title={on ? `取消等「${o.title}」` : `等「${o.title}」完成`}
                  onClick={() => set(p.key, { after: on ? p.after.filter((k) => k !== o.key) : [...p.after, o.key] })}
                  className={cn(CHIP, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', on ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground')}
                >
                  等「{o.title}」
                </button>
              )
            })}
          </div>
          <Select
            aria-label="流程"
            value={p.loop ?? ''}
            onChange={(loop) => set(p.key, { loop: loop || undefined })}
            className={cn(ROW_INPUT, 'w-32')}
            options={[{ value: '', label: '先不開始' }, ...state.templates.filter((t) => t.builtin !== 'pr').map((t) => ({ value: t.id, label: t.name }))]}
          />
          {(p.cloud || state.settings.cloudEnvironments?.length) && <CloudSelect value={p.cloud} environments={state.settings.cloudEnvironments} onChange={(cloud) => set(p.key, { cloud: cloud ?? undefined })} className={cn(ROW_INPUT, 'w-36')} />}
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
            className={cn(ROW_INPUT, 'h-auto w-full')}
          />
          {criteria.length > 0 && (proposals.length > 1 || p.criteria) && (
            <div role="group" aria-label={`「${p.title}」負責的驗收條件`} className="flex w-full flex-wrap items-center gap-1">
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

/** What the size was worked out from, so a person can disagree with it; what it left open is asked below it. */
function ScopeSummary({ scope, tasks }: { scope: PlanScope; tasks: number }) {
  return (
    <div data-canvas-scope className="flex flex-col gap-1 text-xs text-muted-foreground">
      <p>
        <span className="font-semibold text-foreground">範圍：{SCOPE_LABELS[scopeSize(scope, tasks)]}</span>
        {` · ${tasks} 張任務 · 預計改 ${scope.files?.length ?? '？'} 個檔案 · 動到契約：${answer(scope.contract)} · 動到留存資料：${answer(scope.data)} · 改相依套件：${answer(scope.deps)} · 一個 commit 可還原：${scope.reversible === undefined ? '沒有回答' : scope.reversible ? '可以' : '不行'}`}
      </p>
      {scope.checks && (
        <p>執行前檢查：{scope.checks.length === 0 && '沒有'}{scope.checks.map((c, i) => <span key={c}>{i > 0 && '、'}<code>{c}</code></span>)}</p>
      )}
    </div>
  )
}

const LINK = 'rounded-sm text-left text-primary outline-none hover:underline'
const BATCH_LABELS: Record<BatchState, string> = { waiting: '還沒細拆', planning: '細拆中', running: '進行中', done: '完成', cancelled: '已取消', lost: '規劃或任務已刪除' }

/** A large order's parts: where each stands, and what can be done about one that waits. */
function Batches({ plan, state, busy, act, onOpen }: { plan: Research; state: CanvasState; busy: boolean; act: (run: () => Promise<unknown> | undefined) => void; onOpen: OpenItem }) {
  const confirmed = plan.status === 'confirmed'
  return (
    <section aria-label="批次" className="flex flex-col">
      <h3 className="mb-1.5 text-sm font-semibold">批次</h3>
      {!confirmed && <p className="mb-1.5 text-xs text-muted-foreground">確認後先做第一批。其他批等前面的 PR 合併後，才照實際的程式碼細拆成任務。</p>}
      <ol className="flex flex-col">
        {batchViews(plan, state).map(({ batch, state: at, waitsFor, tasks, plan: child }, i) => {
          const held = confirmed && at === 'waiting'
          const set = (action: 'cancel' | 'start') => act(() => canvasApi()?.setBatch({ researchId: plan.id, key: batch.key, action }))
          return (
            <li key={batch.key} data-canvas-batch={batch.key} className="flex flex-col gap-1 border-t border-border py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <strong className="min-w-0 flex-[1_1_200px] break-words font-medium">第 {i + 1} 批：{batch.title}</strong>
                {confirmed && <span className={cn('text-xs', at === 'done' ? 'text-success' : at === 'running' || at === 'planning' ? 'text-primary' : 'text-muted-foreground')}>{BATCH_LABELS[at]}</span>}
                {held && <Button size="sm" variant="outline" disabled={busy} aria-label={`取消第 ${i + 1} 批`} onClick={() => set('cancel')}>取消這一批</Button>}
                {confirmed && i > 0 && (held || at === 'cancelled' || at === 'lost') && <Button size="sm" variant="outline" disabled={busy} aria-label={`直接開始第 ${i + 1} 批`} onClick={() => set('start')}>直接開始</Button>}
              </div>
              {batch.goal && <p className="text-xs text-muted-foreground">{batch.goal}</p>}
              <p className="text-xs text-muted-foreground">
                驗收條件 {batch.criteria.join('、')}
                {held && waitsFor.length > 0 && ` · 在等「${waitsFor.map((b) => b.title).join('」、「')}」${waitsFor.some((b) => b.cancelled) ? '，其中有已取消的批次，不會自動開始' : ''}`}
                {!confirmed && batch.after.length > 0 && ` · 等「${batch.after.map((k) => plan.batches!.find((b) => b.key === k)?.title ?? k).join('」、「')}」完成`}
              </p>
              {(child || tasks.length > 0) && (
                <p className="flex flex-wrap gap-x-3 gap-y-1">
                  {child && <button type="button" onClick={() => onOpen(child.id)} className={cn(LINK, 'focus-visible:ring-[3px] focus-visible:ring-ring/50')}>這一批的規劃</button>}
                  {tasks.map((t) => <button key={t.id} type="button" onClick={() => onOpen(t.id)} className={cn(LINK, 'focus-visible:ring-[3px] focus-visible:ring-ring/50')}>{t.title}</button>)}
                </p>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

/** 概覽 of a plan: its type, what it wrote, the tasks it proposes, and confirming them. */
export function PlanPane({ plan, state, now, open, onOpen, onClose }: { plan: Research; state: CanvasState; now: number; open: boolean; onOpen: OpenItem; onClose: () => void }) {
  const [files, setFiles] = useState<CanvasResearchFiles | null>(null)
  const [convertTo, setConvertTo] = useState<ResearchKind>('feature')
  const [redo, setRedo] = useState<RoleId>('pm')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const draft = usePlanDraft(plan)
  const { proposals } = draft

  const { id, status } = plan
  const reportedAt = plan.reportedAt ?? 0
  const stage = plan.stages?.length ?? 1
  useEffect(() => {
    const api = canvasApi()
    if (!api || !open) return
    let active = true
    void api.researchFiles(id).then((f) => { if (active) setFiles(f) }, () => { if (active) setFiles(null) })
    return () => {
      active = false
    }
  }, [id, open, reportedAt, stage, status])

  const act = (run: () => Promise<unknown> | undefined) => {
    setBusy(true)
    setError(null)
    Promise.resolve(run())
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false))
  }

  // The other batches' criteria are not for these tasks.
  const criteria = useMemo(() => plan.batches?.[0].criteria ?? criteriaIds(files?.spec ?? null), [files?.spec, plan.batches])
  const order = plan.parentId ? orderOf(id, state.researches) : undefined
  const last = plan.kindHistory?.at(-1)
  const sized = plan.routeHistory?.at(-1)
  const startable = proposals.filter((p) => p.loop).length
  const investigation = plan.kind === 'investigation'
  const docs = investigation
    ? [{ title: '結論', body: files?.conclusion }]
    : [{ title: 'spec.md', body: files?.spec }, ...(plan.route === 'quick' ? [] : [{ title: 'plan.md', body: files?.plan }]), { title: '驗收條件', body: files?.criteria }]
  const docsOf = (step: StepView) => {
    if (step.role === 'intake') return plan.roles ? [] : docs
    if (step.role === 'po') return [{ title: 'plan.md', body: files?.plan }, { title: '驗收條件', body: files?.criteria }]
    return [step.role === 'analyst' ? { title: 'brief.md', body: files?.brief } : step.role === 'ux' ? { title: 'ux.md', body: files?.ux } : step.role === 'architect' ? { title: 'architecture.md', body: files?.architecture } : { title: 'spec.md', body: files?.spec }]
  }
  const tasks = plan.taskIds?.flatMap((tid) => state.tasks.find((t) => t.id === tid) ?? []) ?? []

  return (
    <div className="flex flex-col gap-6">
      <section aria-label="流程" className="flex flex-col gap-2 rounded-lg bg-card px-4 py-3 text-sm">
        <div className="flex flex-wrap items-center gap-3">
          <strong className="text-base">{typeLabel({ kind: 'plan', id, title: plan.title, projectName: plan.projectName, projectPath: plan.projectPath, plan }, state.templates)}</strong>
          {plan.scope && <span className="text-muted-foreground">{plan.batches && '第一批'}範圍{SCOPE_LABELS[scopeSize(plan.scope, proposals.length)]}</span>}
          <span className="flex-1" />
          {status !== 'confirmed' && status !== 'concluded' && !investigation && !plan.parentId && (
            <Select
              aria-label="改規模"
              value={plan.route ?? ''}
              disabled={busy}
              onChange={(route) => route && route !== plan.route && act(() => canvasApi()?.setResearchRoute({ researchId: id, route: route as ResearchRoute }))}
              className={cn(ROW_INPUT, 'w-28')}
              options={[...(plan.route ? [] : [{ value: '', label: '規模未定' }]), ...RESEARCH_ROUTES.map((r) => ({ value: r, label: ROUTE_LABELS[r] }))]}
            />
          )}
          {status !== 'confirmed' && !plan.parentId && (
            <Select
              aria-label="改用其他流程"
              value={plan.kind ?? ''}
              disabled={busy}
              onChange={(kind) => kind && kind !== plan.kind && act(() => canvasApi()?.setResearchKind({ researchId: id, kind: kind as ResearchKind }))}
              className={cn(ROW_INPUT, 'w-32')}
              options={[...(plan.kind ? [] : [{ value: '', label: '判斷中' }]), ...RESEARCH_KINDS.map((k) => ({ value: k, label: RESEARCH_KIND_LABELS[k] }))]}
            />
          )}
        </div>
        {sized && !investigation && (sized.reason || sized.by === 'user') && <p><span className="text-muted-foreground">為什麼是「{ROUTE_LABELS[sized.route]}」：</span>{sized.by === 'user' ? '你選的。' : sized.reason}</p>}
        {plan.rolesReason && plan.rolesReason !== sized?.reason && <p><span className="text-muted-foreground">參與的角色：</span>{plan.rolesReason}</p>}
        {plan.kind && (last?.reason || plan.kindByUser) && <p data-canvas-kind-reason><span className="text-muted-foreground">為什麼選這個：</span>{plan.kindByUser ? '你選的。' : last?.reason}</p>}
        {order && <p><span className="text-muted-foreground">屬於大型訂單：</span><button type="button" onClick={() => onOpen(order.id)} className={cn(LINK, 'focus-visible:ring-[3px] focus-visible:ring-ring/50')}>{order.title}</button></p>}
        <p className="text-xs text-muted-foreground">{plan.parentId ? '類型與規模跟著訂單。' : status === 'confirmed' ? '規格已經確認，規模與類型不能再改。' : '還沒動到程式碼，可以改規模或類型。'}</p>
      </section>

      {plan.quotaWait && <p className="text-sm text-warning">{quotaLine(plan.quotaWait)}，恢復後會自動繼續。</p>}
      {status === 'researching' && (
        <section aria-label="規劃狀態" className="flex flex-wrap items-center gap-3 text-sm">
          <div className="flex min-w-0 flex-[1_1_260px] flex-col gap-1">
            <p className="text-muted-foreground">{plan.reopenedAt ? '正在處理你補充的內容。這一回合結束後會自動重新檢查，通過就能確認。' : '還在規劃。寫完規格並通過檢查後，這裡才能確認。'}</p>
            {plan.problems?.length ? <p className="text-warning">上次檢查還缺：{plan.problems.join('、')}</p> : null}
          </div>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(() => canvasApi()?.recheckResearch(id))}>重新檢查</Button>
        </section>
      )}
      {status === 'awaiting_confirm' && (
        <section aria-label="確認規格" className="flex flex-col gap-3 rounded-lg border border-warning/50 px-4 py-3">
          <h3 className="text-sm font-semibold">規格等你確認</h3>
          {plan.scope && <ScopeSummary scope={plan.scope} tasks={proposals.length} />}
          {draft.questions.length > 0 && (
            <div className="flex flex-col gap-2">
              <p className="text-xs text-warning">待確認事項：沒有改就照建議執行，改了會先更新規格。</p>
              <PlanQuestions draft={draft} />
            </div>
          )}
          {proposals.length > 0
            ? <ProposalEditor proposals={proposals} criteria={criteria} state={state} onChange={draft.setProposals} />
            : <p className="text-sm text-warning">沒有列出要拆的任務。在「追加或調整」請它補上。</p>}
          {draft.blocker && <p role="status" className="text-xs text-warning">{draft.blocker}</p>}
          <div className="flex flex-wrap gap-2">
            {draft.changed ? (
              <>
                <Button size="sm" className="text-sm" disabled={busy} onClick={() => act(() => canvasApi()?.continueResearch({ researchId: id, text: draft.text }))}>送出答案，更新規格</Button>
                <Button size="sm" variant="outline" className="text-sm" disabled={busy} onClick={draft.resetAnswers}>還原成建議</Button>
              </>
            ) : [...confirmChoices(plan, startable)].reverse().map((schedule, i) => (
              <Button
                key={schedule}
                size="sm"
                variant={i === 0 ? 'default' : 'outline'}
                className="text-sm"
                disabled={busy || !proposals.length || Boolean(draft.blocker)}
                onClick={() => act(() => canvasApi()?.confirmResearch({ researchId: id, proposals, start: true, schedule }))}
              >
                {confirmLabel(schedule, startable, proposals.length)}
              </Button>
            ))}
          </div>
        </section>
      )}
      {plan.batches && <Batches plan={plan} state={state} busy={busy} act={act} onOpen={onOpen} />}
      {status === 'concluded' && (
        <section aria-label="轉成任務" className="flex flex-wrap items-center gap-3 text-sm">
          <span className="min-w-0 flex-[1_1_240px] text-muted-foreground">{investigation ? '調查以結論收尾。' : '這件事已經結案。'}需要改東西時，轉成任務，會接著補齊規格。</span>
          <Select
            aria-label="轉成的類型"
            value={convertTo}
            onChange={(k) => setConvertTo(k as ResearchKind)}
            className={cn(ROW_INPUT, 'w-32')}
            options={RESEARCH_KINDS.filter((k) => k !== 'investigation').map((k) => ({ value: k, label: RESEARCH_KIND_LABELS[k] }))}
          />
          <Button size="sm" disabled={busy} onClick={() => act(() => canvasApi()?.setResearchKind({ researchId: id, kind: convertTo }))}>轉成任務</Button>
        </section>
      )}
      {status === 'confirmed' ? (
        <section aria-label="產出的任務" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">產出的任務：</span>
          {tasks.length === 0 && <span className="text-muted-foreground">都已刪除</span>}
          {tasks.map((t) => (
            <button key={t.id} type="button" onClick={() => onOpen(t.id)} className={cn(LINK, 'focus-visible:ring-[3px] focus-visible:ring-ring/50')}>{t.title}</button>
          ))}
          <span className="flex-1" />
          <Button size="sm" variant="outline" disabled={busy} onClick={() => act(async () => { await canvasApi()?.continueResearch({ researchId: id }); onOpen(id, 'terminal') })}>追問</Button>
        </section>
      ) : (
        <>
        {status === 'awaiting_confirm' && plan.roles && (
          <label className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">由誰處理下面的調整</span>
            <Select aria-label="由誰處理" value={redo} onChange={(role) => setRedo(role as RoleId)} className={cn(ROW_INPUT, 'w-36')} options={plan.roles.map((role) => ({ value: role, label: ROLE_LABELS[role] }))} />
            <span className="text-xs text-muted-foreground">後面的角色會接著重新檢查。</span>
          </label>
        )}
        <AdjustForm
          key={id}
          label="追加或調整"
          placeholder="例如：匯出時也要包含訂單備註"
          hint="會送進規劃的對話，更新規格後再請你確認。"
          submitLabel="送出調整"
          send={(text) => canvasApi()?.continueResearch({ researchId: id, text, ...(status === 'awaiting_confirm' && plan.roles ? { role: plan.roles.includes(redo) ? redo : 'pm' } : {}) })}
        />
        </>
      )}
      <StepList now={now} steps={stepsOf({ kind: 'plan', id, title: plan.title, projectName: plan.projectName, projectPath: plan.projectPath, plan }, state.templates, state).filter((s) => !s.id.startsWith('batch:'))} plan={plan} planDocs={plan.stages || plan.roles ? docsOf : docs} />
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
        <span className="min-w-0 flex-1 text-xs text-muted-foreground">{[plan.agent === 'codex' ? 'Codex' : 'Claude', plan.model, plan.effort].filter(Boolean).join(' · ')}</span>
        <HoldButton
          onConfirm={() => act(async () => { await canvasApi()?.deleteResearch(id); onClose() })}
          disabled={busy}
          title={status === 'confirmed' ? '按住以刪除規劃的對話與檔案；產出的任務會保留，但不能再回來追問，還沒開始的批次也不會再開始' : '按住以刪除這份規劃與它的檔案'}
          className="relative h-8 overflow-hidden rounded-lg border border-destructive/50 px-3 text-sm text-destructive outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
        >
          刪除規劃
        </HoldButton>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  )
}
