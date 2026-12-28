import { ArrowLeft, Plus, X } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'

import {
  BUILTIN_REVISION,
  CHECK_LABELS,
  GATE_LABELS,
  MAX_PRINCIPLES,
  MAX_SIGNALS,
  NODE_CHECKS,
  NODE_KIND_LABELS,
  NODE_READS,
  NODE_TEMPLATE_KINDS,
  PLAN_GATES,
  READ_LABELS,
  SESSIONLESS,
  WRITE_LABELS,
  builtinNodes,
  makeNode,
  signalsOf,
  validateTemplate,
} from '../../../packages/core/src/canvas'
import { ROLE_IDS, ROLE_LABELS } from '../../../packages/core/src/canvas-roles'
import { resolveNightSettings } from '../../../packages/core/src/canvas-night'
import { CLOUD_SETTINGS_ID, CloudSettings } from '@/components/canvas/cloud-settings'
import { NightSettingsForm } from '@/components/canvas/night-section'
import { RoleSettingsPanel } from '@/components/canvas/role-settings'
import { useAgentModels, useModelEfforts } from '@/components/task-form-layout'
import { TaskEffortSelect } from '@/components/task-effort-slider'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { HoldButton } from '@/components/ui/hold-button'
import { IconButton } from '@/components/ui/icon-button'
import { Select } from '@/components/ui/select'
import { canvasApi } from '@/lib/api'
import type { AgentCliId, AgentEffort, CanvasState, LoopNode, LoopTemplate, NodeKind, PlanGate, PlanningAgent, RoleId, WriteAccess } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

const WRITES: WriteAccess[] = ['code', 'tests', 'none']
const ROW_INPUT = cn(fieldClass, 'h-8 px-2 py-1 text-sm')
const CHIP = 'rounded-full border px-2.5 py-0.5 text-xs outline-none'
const FIELD_LABEL = 'text-xs text-muted-foreground'
const MAX_SECTIONS = 10

const GATE_HINTS: Record<PlanGate, string> = {
  always: '每份規格都等你按確認。',
  small: '只有範圍是「小」、而且沒有待確認事項的規格會直接開始。',
  auto: '採用 agent 建議的選項直接開始，並列在 PR 裡。',
}

const list = (text: string) => text.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean)
const filled = (items: readonly string[]) => items.map((s) => s.trim()).filter(Boolean)

/** What a save sends: blank principles and sections are never stored. */
function cleaned(nodes: readonly LoopNode[]): LoopNode[] {
  return nodes.map((n) => {
    const { principles, deliverable, ...rest } = n
    const kept = filled(principles ?? [])
    const sections = filled(deliverable?.sections ?? [])
    const name = deliverable?.name.trim() ?? ''
    return {
      ...rest,
      ...(kept.length ? { principles: kept } : {}),
      ...(deliverable && (name || sections.length) ? { deliverable: { name: name || '報告', sections } } : {}),
    }
  })
}

function LineList({ items, label, max, maxLength, addLabel, onChange }: { items: string[]; label: string; max: number; maxLength: number; addLabel: string; onChange: (items: string[]) => void }) {
  const full = items.length >= max
  const blank = items.some((s) => !s.trim())
  return (
    <>
      {items.map((text, i) => (
        <div key={i} className="flex items-start gap-1.5">
          <textarea
            aria-label={`${label} ${i + 1}`}
            rows={1}
            maxLength={maxLength}
            value={text}
            onChange={(e) => onChange(items.map((s, j) => (j === i ? e.target.value.replace(/\n/g, ' ') : s)))}
            className={cn(fieldClass, 'field-sizing-content min-h-8 min-w-0 flex-1 px-2 py-1 text-sm')}
          />
          <IconButton aria-label={`刪除${label} ${i + 1}`} title="刪除" onClick={() => onChange(items.filter((_, j) => j !== i))}><X className="size-4" /></IconButton>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" className="text-sm" disabled={full || blank} onClick={() => onChange([...items, ''])}>{addLabel}</Button>
        {(full || blank) && <span className="text-xs text-muted-foreground">{full ? `最多 ${max} 條，先刪掉一條才能新增。` : '先填完空白的那一條。'}</span>}
      </div>
    </>
  )
}

function PrinciplesField({ node, shipped, onChange }: { node: LoopNode; shipped?: LoopNode; onChange: (patch: Partial<LoopNode>) => void }) {
  const items = node.principles ?? []
  const changed = shipped && JSON.stringify(items) !== JSON.stringify(shipped.principles ?? [])
  return (
    <div role="group" aria-label="判斷準則" className="flex flex-col gap-1.5 rounded-md border border-border p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold">判斷準則</span>
        <span className="text-xs text-muted-foreground">{items.length}／{MAX_PRINCIPLES} 條</span>
        <span className="flex-1" />
        {changed && <Button size="sm" variant="ghost" className="text-sm" onClick={() => onChange({ principles: shipped.principles })}>恢復內建準則</Button>}
      </div>
      <p className="text-xs text-muted-foreground">{items.length ? '流程沒寫到時，agent 照這些取捨。' : '這一步沒有準則，agent 只照流程內容做。'}</p>
      <LineList items={items} label="準則" max={MAX_PRINCIPLES} maxLength={300} addLabel="新增準則" onChange={(principles) => onChange({ principles })} />
    </div>
  )
}

function DeliverableField({ node, onChange }: { node: LoopNode; onChange: (patch: Partial<LoopNode>) => void }) {
  const doc = node.deliverable
  return (
    <div role="group" aria-label="交付物" className="flex flex-col gap-1.5 rounded-md border border-border p-3">
      <span className="text-sm font-semibold">交付物</span>
      {!doc ? (
        <>
          <p className="text-xs text-muted-foreground">這一步不檢查報告的段落。</p>
          <Button size="sm" variant="outline" className="self-start text-sm" onClick={() => onChange({ deliverable: { name: '報告', sections: [''] } })}>加上交付物</Button>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">缺少這些段落時，agent 會被要求補齊才能交接。</p>
          <input aria-label="交付物名稱" maxLength={60} value={doc.name} onChange={(e) => onChange({ deliverable: { ...doc, name: e.target.value } })} className={ROW_INPUT} />
          <LineList items={doc.sections} label="段落" max={MAX_SECTIONS} maxLength={60} addLabel="新增段落" onChange={(sections) => onChange({ deliverable: { ...doc, sections } })} />
          <Button size="sm" variant="ghost" className="self-start text-sm" onClick={() => onChange({ deliverable: undefined })}>不檢查交付物</Button>
        </>
      )}
    </div>
  )
}

function NodeForm({ node, nodes, shipped, onChange, onRemove }: { node: LoopNode; nodes: LoopNode[]; shipped?: LoopNode; onChange: (patch: Partial<LoopNode>) => void; onRemove: () => void }) {
  const models = useAgentModels(node.agent)
  const efforts = useModelEfforts(models, node.agent, node.model ?? '', (node.effort ?? 'auto') as AgentEffort, (effort) => onChange({ effort }))
  const index = nodes.indexOf(node)
  const earlier = nodes.slice(0, index).filter((n) => n.kind !== 'finish')
  const sessionless = SESSIONLESS.includes(node.kind)
  const toggle = <T,>(items: readonly T[], item: T) => (items.includes(item) ? items.filter((i) => i !== item) : [...items, item])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h3 className="text-base font-semibold">步驟 {index + 1} · {node.name}</h3>
        <span className="flex-1" />
        {node.kind !== 'finish' && (
          <Button size="sm" variant="outline" className="text-sm" onClick={onRemove}>移除步驟</Button>
        )}
      </div>
      {node.kind === 'finish' ? (
        <p className="text-sm text-muted-foreground">收工由 VibeFlow 處理：結束 session、移除 worktree、保留 branch 與 PR，並把整個任務交給品味評分。不能移除或移動。</p>
      ) : (
        <>
          <label className="flex flex-col gap-1">
            <span className={FIELD_LABEL}>名稱</span>
            <input aria-label="步驟名稱" value={node.name} onChange={(e) => onChange({ name: e.target.value })} className={ROW_INPUT} />
          </label>
          {!sessionless && (
            <>
              <label className="flex flex-col gap-1">
                <span className={FIELD_LABEL}>角色 · 決定這一步附上哪些職責與方法，內容在「角色」</span>
                <Select aria-label="角色" value={node.role ?? ''} onChange={(role) => onChange({ role: (role || undefined) as RoleId | undefined })} className={ROW_INPUT} options={[{ value: '', label: '不套用角色' }, ...ROLE_IDS.map((id) => ({ value: id, label: ROLE_LABELS[id] }))]} />
              </label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                <label className="flex flex-col gap-1">
                  <span className={FIELD_LABEL}>CLI</span>
                  <Select aria-label="CLI" value={node.agent} onChange={(agent) => onChange({ agent: agent as AgentCliId, model: undefined })} className={ROW_INPUT} options={[{ value: 'claude', label: 'Claude' }, { value: 'codex', label: 'Codex' }]} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className={FIELD_LABEL}>模型</span>
                  <Select aria-label="模型" value={node.model ?? ''} onChange={(model) => onChange({ model: model || undefined })} className={ROW_INPUT} options={[{ value: '', label: 'CLI 預設' }, ...(node.model && !(models ?? []).some((m) => m.id === node.model) ? [{ value: node.model, label: node.model }] : []), ...(models ?? []).map((m) => ({ value: m.id, label: m.label }))]} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className={FIELD_LABEL}>Effort</span>
                  <TaskEffortSelect value={(node.effort ?? 'auto') as AgentEffort} onChange={(effort) => onChange({ effort })} levels={efforts} className="h-8 px-2 py-1 text-sm" />
                </label>
              </div>
              <label className="flex flex-col gap-1">
                <span className={FIELD_LABEL}>要做的事</span>
                <textarea aria-label="要做的事" rows={3} value={node.prompt} onChange={(e) => onChange({ prompt: e.target.value })} className={cn(fieldClass, 'text-sm')} />
              </label>
              <PrinciplesField node={node} shipped={shipped} onChange={onChange} />
              <DeliverableField node={node} onChange={onChange} />
              <div className="flex flex-col gap-1.5">
                <span className={FIELD_LABEL}>寫入權限 · 換手時用 diff 檢查</span>
                <div className="flex flex-wrap gap-1.5">
                  {WRITES.map((w) => (
                    <button key={w} type="button" aria-pressed={node.write === w} onClick={() => onChange({ write: w, lock: w === 'none' ? undefined : node.lock })} className={cn(CHIP, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', node.write === w ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground')}>
                      {WRITE_LABELS[w]}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={Boolean(node.lock)} disabled={node.write === 'none'} onChange={(e) => onChange({ lock: e.target.checked || undefined })} />
                  鎖定：這一步 commit 的檔案，之後的步驟不能改（唯讀步驟不適用）
                </label>
                {node.write === 'tests' && (
                  <label className="flex flex-col gap-1">
                    <span className={FIELD_LABEL}>算是測試的路徑（逗號分隔）</span>
                    <input aria-label="測試路徑樣式" value={(node.testPatterns ?? []).join(', ')} onChange={(e) => onChange({ testPatterns: list(e.target.value) })} className={ROW_INPUT} />
                  </label>
                )}
              </div>
            </>
          )}
          <div className="flex flex-col gap-1.5">
            <span className={FIELD_LABEL}>讀取（只把這些放進第一則訊息）</span>
            <div className="flex flex-wrap gap-1.5">
              {NODE_READS.map((r) => (
                <button key={r} type="button" aria-pressed={node.reads.includes(r)} onClick={() => onChange({ reads: toggle(node.reads, r) })} className={cn(CHIP, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', node.reads.includes(r) ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground')}>
                  {READ_LABELS[r]}
                </button>
              ))}
            </div>
          </div>
          {!sessionless && (
            <>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className={FIELD_LABEL}>Skill（逗號分隔）</span>
                  <input aria-label="Skill" value={(node.skills ?? []).join(', ')} onChange={(e) => onChange({ skills: list(e.target.value) })} className={ROW_INPUT} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className={FIELD_LABEL}>工具（空白 = CLI 預設）</span>
                  <input aria-label="工具" value={(node.tools ?? []).join(', ')} onChange={(e) => onChange({ tools: list(e.target.value) })} className={ROW_INPUT} />
                </label>
              </div>
              <span className="text-[11px] text-muted-foreground">Claude 會真的限制工具；Codex 只靠 prompt 與換手時的 diff 檢查。</span>
              <div className="flex flex-col gap-1.5">
                <span className={FIELD_LABEL}>完成檢查</span>
                <div className="flex flex-wrap gap-1.5">
                  {NODE_CHECKS.map((c) => (
                    <button key={c} type="button" aria-pressed={node.checks.includes(c)} onClick={() => onChange({ checks: toggle(node.checks, c) })} className={cn(CHIP, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', node.checks.includes(c) ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground')}>
                      {CHECK_LABELS[c]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-2 rounded-md border border-border p-3">
                <span className="text-sm font-semibold">完成與退回</span>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={Boolean(node.judge)} onChange={(e) => onChange({ judge: e.target.checked || undefined, sendBack: e.target.checked ? node.sendBack : undefined })} />
                  會下判定（pass／fail）
                </label>
                {node.judge && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>沒通過時退回到</span>
                    <Select
                      aria-label="退回到"
                      value={node.sendBack?.to ?? ''}
                      onChange={(to) => onChange({ sendBack: to ? { to, max: node.sendBack?.max ?? 3 } : undefined })}
                      className={cn(ROW_INPUT, 'w-36')}
                      options={[{ value: '', label: '不退回，停下等我' }, ...earlier.map((n) => ({ value: n.id, label: `${nodes.indexOf(n) + 1} · ${n.name}` }))]}
                    />
                    {node.sendBack && (
                      <>
                        <span>最多</span>
                        <Select
                          aria-label="最多退回幾次"
                          value={String(node.sendBack.max)}
                          onChange={(max) => onChange({ sendBack: { to: node.sendBack!.to, max: Number(max) } })}
                          className={cn(ROW_INPUT, 'w-16')}
                          options={[1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) }))}
                        />
                        <span>次，超過就停下等我</span>
                      </>
                    )}
                  </div>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

function FlowEditor({ template, state, hidden, onDeleted }: { template: LoopTemplate; state: CanvasState; hidden: boolean; onDeleted: () => void }) {
  const [nodes, setNodes] = useState<LoopNode[]>(template.nodes)
  const [name, setName] = useState(template.name)
  const [signals, setSignals] = useState(signalsOf(template))
  const [selected, setSelected] = useState(0)
  const [insertAt, setInsertAt] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<number | null>(null)

  useEffect(() => {
    setNodes(template.nodes)
    setName(template.name)
    setSignals(signalsOf(template))
    setSelected((i) => Math.min(i, template.nodes.length - 1))
  }, [template.id, template.version])

  const next = useMemo(() => cleaned(nodes), [nodes])
  const problems = useMemo(() => validateTemplate(next), [next])
  const signalsChanged = signals.trim() !== signalsOf(template).trim()
  const dirty = JSON.stringify(next) !== JSON.stringify(cleaned(template.nodes)) || name !== template.name || signalsChanged
  const running = state.tasks.filter((t) => t.placement?.templateId === template.id && t.status !== 'done' && t.status !== 'confirmed')
  const shipped = useMemo(() => (template.builtin ? builtinNodes(template.builtin) : []), [template.builtin])
  const outdated = Boolean(template.builtin && template.modified && (template.builtinRevision ?? 0) < BUILTIN_REVISION)

  const insert = (at: number, kind: NodeKind) => {
    const id = `${template.id.replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || 'n'}-${Date.now().toString(36)}`
    const node = makeNode(kind, id, nodes[0]?.agent ?? 'claude')
    setNodes((prev) => [...prev.slice(0, at), node, ...prev.slice(at)])
    setSelected(at)
    setInsertAt(null)
  }

  const act = (run: () => Promise<unknown> | undefined, after?: () => void) => {
    setBusy(true)
    setError(null)
    Promise.resolve(run())
      .then(() => after?.())
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false))
  }

  const node = nodes[selected] ?? nodes[0]

  return (
    <section aria-label={`「${template.name}」的設定`} data-canvas-editor={template.id} className={cn('flex min-w-0 flex-col gap-6', hidden && 'hidden')}>
      <div className="flex flex-wrap items-center gap-3">
        {template.builtin ? (
          <h2 className="text-xl font-semibold">{template.name}</h2>
        ) : (
          <input aria-label="流程名稱" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} className={cn(ROW_INPUT, 'w-52')} />
        )}
        <span className="rounded-full bg-muted px-2 py-px text-[11px] text-muted-foreground">
          {template.builtin ? `內建${template.modified ? ' · 已修改' : ''}` : '自訂'} · v{template.version}{dirty ? ' · 有未儲存的修改' : ''}
        </span>
        <span className="flex-1" />
        {saved !== null && !dirty && <span role="status" className="text-xs text-success">已存成 v{saved}</span>}
        {template.builtin ? (
          <HoldButton
            onConfirm={() => act(() => canvasApi()?.restoreTemplate(template.id))}
            disabled={busy}
            title="按住以恢復內建：步驟與判斷訊號存成新版本，不影響執行中的任務"
            className="relative h-8 overflow-hidden rounded-lg border border-border px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          >
            恢復內建
          </HoldButton>
        ) : (
          <HoldButton
            onConfirm={() => act(() => canvasApi()?.deleteTemplate(template.id), onDeleted)}
            disabled={busy}
            title="按住以刪除這個流程"
            className="relative h-8 overflow-hidden rounded-lg border border-destructive/50 px-3 text-sm text-destructive outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          >
            刪除流程
          </HoldButton>
        )}
        <Button
          size="sm"
          className="text-sm"
          disabled={busy || !dirty || problems.errors.length > 0 || !name.trim()}
          onClick={() => act(async () => {
            const result = await canvasApi()?.saveTemplate({
              templateId: template.id,
              name: template.builtin ? undefined : name.trim(),
              nodes: next,
              ...(signalsChanged ? { signals: signals.trim() } : {}),
            })
            if (result) setSaved(result.version)
          })}
        >
          儲存為 v{template.version + 1}
        </Button>
      </div>
      {running.length > 0 && <p className="text-xs text-muted-foreground">執行中的 {running.length} 個任務繼續用它們開始時的版本。</p>}
      {outdated && <p className="rounded-md border border-warning/50 px-3 py-2 text-sm">VibeFlow 更新了這個流程的內建內容。你改過它，所以沒有自動套用；要改用新的內容，按住「恢復內建」。</p>}
      {(error || problems.errors.length > 0 || problems.warnings.length > 0) && (
        <div className="flex flex-col gap-0.5 text-sm">
          {error && <p role="alert" className="text-destructive">{error}</p>}
          {problems.errors.map((p) => <p key={p} className="text-destructive">{p}</p>)}
          {problems.warnings.map((p) => <p key={p} className="text-warning">{p}</p>)}
        </div>
      )}

      {template.builtin === 'pr' ? (
        <p className="text-sm text-muted-foreground">貼上自己開的 PR 連結時，VibeFlow 會直接用這個流程，不寫規格，也不需要確認。</p>
      ) : (
        <>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-semibold">什麼時候選這個流程</span>
            <textarea aria-label="判斷訊號" rows={2} maxLength={MAX_SIGNALS} value={signals} onChange={(e) => setSignals(e.target.value)} placeholder="例如：只改文案或翻譯檔" className={cn(fieldClass, 'text-sm')} />
            <span className="text-xs text-muted-foreground">
              {signals.trim() ? '規劃的 agent 依這段文字判斷。' : template.builtin ? '留空時，agent 只看得到流程名稱。' : '沒寫的話，agent 不會選到它，只能在確認規格時手動改用。'}
            </span>
          </label>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold">規格完成後要不要等你確認</legend>
            {PLAN_GATES.map((gate) => (
              <label key={gate} className="flex cursor-pointer items-start gap-2.5 text-sm">
                <input
                  type="radio"
                  name={`gate-${template.id}`}
                  value={gate}
                  className="mt-1"
                  checked={(template.gate ?? 'always') === gate}
                  disabled={busy}
                  onChange={() => act(() => canvasApi()?.setGate({ templateId: template.id, gate }))}
                />
                <span><span className="font-medium">{GATE_LABELS[gate]}</span> <span className="text-muted-foreground">{GATE_HINTS[gate]}</span></span>
              </label>
            ))}
            <p className="text-xs text-muted-foreground">選了就生效，中途調整後的新版規格也照這個設定。不管選哪個，遇到規格衝突、退回次數用完、要對外送出內容時都會停下。</p>
          </fieldset>
        </>
      )}

      <div className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold">步驟</h3>
        <ol aria-label="步驟" className="flex flex-wrap items-center gap-y-2">
          {nodes.map((n, i) => (
            <li key={n.id} className="flex items-center">
              {i > 0 && (
                <button
                  type="button"
                  aria-label={`在${nodes[i - 1].name}和${n.name}之間插入步驟`}
                  aria-pressed={insertAt === i}
                  onClick={() => setInsertAt(insertAt === i ? null : i)}
                  className={cn('mx-1 flex size-6 items-center justify-center rounded-full border outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', insertAt === i ? 'border-primary bg-primary/15 text-primary' : 'border-dashed border-border text-muted-foreground hover:text-foreground')}
                >
                  <Plus className="size-3.5" />
                </button>
              )}
              <button
                type="button"
                aria-pressed={selected === i}
                onClick={() => setSelected(i)}
                className={cn('rounded-full border px-3 py-1 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', selected === i ? 'border-primary bg-primary/15 text-primary' : 'border-border hover:bg-accent')}
              >
                {n.name}
              </button>
            </li>
          ))}
        </ol>
        {insertAt !== null && (
          <div role="group" aria-label="選要插入的步驟" className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm text-muted-foreground">插入到第 {insertAt + 1} 步：</span>
            {NODE_TEMPLATE_KINDS.map((kind) => (
              <button key={kind} type="button" onClick={() => insert(insertAt, kind)} className={cn(CHIP, 'border-border bg-card hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50')}>
                {NODE_KIND_LABELS[kind]}
              </button>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">按 ＋ 插入步驟。步驟一個接一個執行，收工固定在最後。會下判定的步驟才能設「沒通過時退回」。</p>
      </div>
      {node && (
        <div className="rounded-xl border border-border bg-card p-4">
          <NodeForm
            key={node.id}
            node={node}
            nodes={nodes}
            shipped={shipped.find((n) => n.id === node.id)}
            onChange={(patch) => setNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, ...patch } : n)))}
            onRemove={() => {
              setNodes((prev) => prev.filter((n) => n.id !== node.id).map((n) => (n.sendBack?.to === node.id ? { ...n, sendBack: undefined } : n)))
              setSelected((i) => Math.max(0, i - 1))
              setInsertAt(null)
            }}
          />
        </div>
      )}
    </section>
  )
}

function SettingRow({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border py-3">
      <div className="flex min-w-0 flex-[1_1_240px] flex-col">
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </div>
      {children}
    </div>
  )
}

/** Settings every flow shares: who plans, how many run at once, the cloud environments, and the night. */
function GeneralSettings({ state }: { state: CanvasState }) {
  const [error, setError] = useState<string | null>(null)
  const run = (work: () => Promise<unknown> | undefined) => {
    setError(null)
    Promise.resolve(work()).catch((err: unknown) => setError(errorText(err)))
  }
  const planning: PlanningAgent = state.settings.planning ?? { agent: 'claude' }
  const savePlanning = (patch: Partial<PlanningAgent>) => run(() => canvasApi()?.saveSettings({ planning: { ...planning, ...patch } }))
  const models = useAgentModels(planning.agent)
  const efforts = useModelEfforts(models, planning.agent, planning.model ?? '', (planning.effort ?? 'auto') as AgentEffort, (effort) => savePlanning({ effort }))
  const maxRunning = state.settings.maxRunning
  return (
    <section aria-label="共用設定" className="flex flex-col">
      <h2 className="mb-2 text-xl font-semibold">共用設定</h2>
      <SettingRow title="規劃用的 agent" hint="判斷類型、寫規格與評估調整。從下一個任務開始生效。">
        <div className="flex flex-wrap gap-2">
          <Select aria-label="規劃用的 CLI" value={planning.agent} onChange={(agent) => savePlanning({ agent: agent as AgentCliId, model: undefined, effort: undefined })} className={cn(ROW_INPUT, 'w-28')} options={[{ value: 'claude', label: 'Claude' }, { value: 'codex', label: 'Codex' }]} />
          <Select aria-label="規劃用的模型" value={planning.model ?? ''} onChange={(model) => savePlanning({ model: model || undefined })} className={cn(ROW_INPUT, 'w-40')} options={[{ value: '', label: 'CLI 預設模型' }, ...(planning.model && !(models ?? []).some((m) => m.id === planning.model) ? [{ value: planning.model, label: planning.model }] : []), ...(models ?? []).map((m) => ({ value: m.id, label: m.label }))]} />
          <TaskEffortSelect value={(planning.effort ?? 'auto') as AgentEffort} onChange={(effort) => savePlanning({ effort })} levels={efforts} className="h-8 w-28 px-2 py-1 text-sm" />
        </div>
      </SettingRow>
      <SettingRow title="同時執行上限" hint="等你、等額度與等 PR 的任務不占名額。達到上限時，新的任務排隊等空位。">
        <Select
          aria-label="同時執行上限"
          value={maxRunning === null ? 'none' : String(maxRunning)}
          onChange={(v) => run(() => canvasApi()?.saveSettings({ maxRunning: v === 'none' ? null : Number(v) }))}
          className={cn(ROW_INPUT, 'w-32')}
          options={[...[1, 2, 3, 4, 5, 6, 8, 10].map((n) => ({ value: String(n), label: n === 5 ? '5（預設）' : String(n) })), { value: 'none', label: '不限' }]}
        />
      </SettingRow>
      <CloudSettings environments={state.settings.cloudEnvironments} />
      <div className="flex flex-col gap-2 border-t border-border py-3">
        <span className="text-sm font-semibold">夜班</span>
        <NightSettingsForm night={resolveNightSettings(state.settings)} run={run} />
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  )
}

const GENERAL = 'general'
const ROLES = 'roles'

/** 流程設定: the flows on the left, the picked one on the right. An opened flow keeps its unsaved edits. */
export function FlowSettings({ state, connected, toCloud = 0, onBack }: { state: CanvasState; connected: boolean; toCloud?: number; onBack: () => void }) {
  const first = state.templates[0]?.id ?? GENERAL
  const [picked, setPicked] = useState(first)
  const [opened, setOpened] = useState<string[]>([first])
  const [error, setError] = useState<string | null>(null)
  const pick = (id: string) => {
    setPicked(id)
    setOpened((prev) => (prev.includes(id) ? prev : [...prev, id]))
  }
  useEffect(() => {
    if (toCloud) setPicked(GENERAL)
  }, [toCloud])
  // Once it is on screen.
  useEffect(() => {
    if (toCloud && picked === GENERAL) document.getElementById(CLOUD_SETTINGS_ID)?.scrollIntoView({ block: 'nearest' })
  }, [toCloud, picked])
  const current = picked === GENERAL || picked === ROLES || state.templates.some((t) => t.id === picked) ? picked : first
  const create = () => {
    setError(null)
    canvasApi()?.createTemplate({ name: '新的流程' }).then((t) => pick(t.id), (err: unknown) => setError(errorText(err)))
  }
  const row = 'flex w-full flex-col gap-0.5 rounded-md px-3 py-2 text-left outline-none'
  return (
    <main aria-label="流程設定" className="h-full overflow-y-auto">
      <fieldset disabled={!connected} className="mx-auto flex min-w-0 max-w-[1160px] flex-col gap-6 px-4 py-6 sm:px-6">
        <div className="flex items-center gap-3">
          <Button size="sm" variant="ghost" className="text-sm" onClick={onBack}><ArrowLeft className="size-4" />回到工廠</Button>
          <h1 className="text-base font-semibold">流程設定</h1>
        </div>
        <div className="flex flex-col gap-8 lg:flex-row">
          <nav aria-label="流程" className="flex shrink-0 flex-col gap-1 lg:w-64">
            {state.templates.map((t) => (
              <button key={t.id} type="button" aria-current={current === t.id ? 'page' : undefined} onClick={() => pick(t.id)} className={cn(row, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', current === t.id ? 'bg-accent' : 'hover:bg-accent/60')}>
                <span className="break-words text-sm font-semibold">{t.name}</span>
                <span className="break-words text-xs text-muted-foreground">{signalsOf(t) || '沒寫判斷訊號，只能手動選'}</span>
              </button>
            ))}
            <p className="px-3 py-2 text-xs text-muted-foreground">兩類都像時，依序選：調查、Bug 修正、重構、新功能。調查只寫結論，沒有後續步驟。</p>
            <Button size="sm" variant="outline" className="mx-3 self-start text-sm" onClick={create}><Plus className="size-4" />新增流程</Button>
            {error && <p role="alert" className="px-3 text-xs text-destructive">{error}</p>}
            <button type="button" aria-current={current === ROLES ? 'page' : undefined} onClick={() => pick(ROLES)} className={cn(row, 'mt-3 focus-visible:ring-[3px] focus-visible:ring-ring/50', current === ROLES ? 'bg-accent' : 'hover:bg-accent/60')}>
              <span className="text-sm font-semibold">角色</span>
              <span className="text-xs text-muted-foreground">每個角色的職責、方法與使用的 CLI</span>
            </button>
            <button type="button" aria-current={current === GENERAL ? 'page' : undefined} onClick={() => pick(GENERAL)} className={cn(row, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', current === GENERAL ? 'bg-accent' : 'hover:bg-accent/60')}>
              <span className="text-sm font-semibold">共用設定</span>
              <span className="text-xs text-muted-foreground">規劃用的 agent、同時執行上限、雲端環境、夜班</span>
            </button>
          </nav>
          <div className="min-w-0 flex-1">
            {state.templates.filter((t) => opened.includes(t.id) || t.id === current).map((t) => (
              <FlowEditor key={t.id} template={t} state={state} hidden={t.id !== current} onDeleted={() => pick(first)} />
            ))}
            {current === ROLES && <RoleSettingsPanel state={state} />}
            {current === GENERAL && <GeneralSettings state={state} />}
          </div>
        </div>
      </fieldset>
    </main>
  )
}
