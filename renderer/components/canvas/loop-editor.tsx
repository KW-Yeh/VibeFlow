import { ArrowLeft, Plus } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'

import {
  CHECK_LABELS,
  GATE_LABELS,
  NODE_CHECKS,
  NODE_KIND_LABELS,
  NODE_READS,
  NODE_TEMPLATE_KINDS,
  PLAN_GATES,
  READ_LABELS,
  SESSIONLESS,
  WRITE_LABELS,
  makeNode,
  validateTemplate,
} from '../../../packages/core/src/canvas'
import { useAgentModels, useModelEfforts } from '@/components/task-form-layout'
import { TaskEffortSelect } from '@/components/task-effort-slider'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { HoldButton } from '@/components/ui/hold-button'
import { Select } from '@/components/ui/select'
import { canvasApi } from '@/lib/api'
import { loopLabel } from '@/lib/canvas-view'
import type { AgentCliId, AgentEffort, CanvasState, LoopNode, LoopTemplate, NodeKind, PlanGate, WriteAccess } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

const KIND_DRAG_TYPE = 'application/x-vibeflow-node-kind'
const WRITES: WriteAccess[] = ['code', 'tests', 'none']
const ROW_INPUT = cn(fieldClass, 'h-8 px-2 py-1 text-sm')
const CHIP = 'rounded-full border px-2.5 py-0.5 text-xs outline-none'
const FIELD_LABEL = 'text-xs text-muted-foreground'

const list = (text: string) => text.split(/[,，\n]/).map((s) => s.trim()).filter(Boolean)

function nodeSummary(node: LoopNode): string {
  if (node.kind === 'finish') return '固定終點'
  if (node.kind === 'confirm') return '等你確認'
  return `${node.model || (node.agent === 'codex' ? 'Codex' : 'Claude')} · ${WRITE_LABELS[node.write]}${node.lock ? ' · 鎖定' : ''}`
}

function NodeForm({ node, nodes, onChange, onRemove }: { node: LoopNode; nodes: LoopNode[]; onChange: (patch: Partial<LoopNode>) => void; onRemove: () => void }) {
  const models = useAgentModels(node.agent)
  const efforts = useModelEfforts(models, node.agent, node.model ?? '', (node.effort ?? 'auto') as AgentEffort, (effort) => onChange({ effort }))
  const index = nodes.indexOf(node)
  const earlier = nodes.slice(0, index).filter((n) => n.kind !== 'finish')
  const sessionless = SESSIONLESS.includes(node.kind)
  const toggle = <T,>(items: readonly T[], item: T) => (items.includes(item) ? items.filter((i) => i !== item) : [...items, item])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <span className="text-base font-bold">節點 {index + 1} · {node.name}</span>
        <span className="flex-1" />
        {node.kind !== 'finish' && (
          <Button size="sm" variant="outline" onClick={onRemove}>移除節點</Button>
        )}
      </div>
      {node.kind === 'finish' ? (
        <p className="text-sm text-muted-foreground">收工是系統節點：結束 session、移除 worktree、保留 branch 與 PR，並把整個任務交給品味評分。不能移除或移動。</p>
      ) : (
        <>
          <label className="flex flex-col gap-1">
            <span className={FIELD_LABEL}>名稱</span>
            <input aria-label="節點名稱" value={node.name} onChange={(e) => onChange({ name: e.target.value })} className={ROW_INPUT} />
          </label>
          {!sessionless && (
            <>
              <div className="grid grid-cols-3 gap-2">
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
                <span className={FIELD_LABEL}>基本限制（短 prompt）</span>
                <textarea aria-label="基本限制" rows={3} value={node.prompt} onChange={(e) => onChange({ prompt: e.target.value })} className={cn(fieldClass, 'text-sm')} />
              </label>
              <div className="flex flex-col gap-1.5">
                <span className={FIELD_LABEL}>寫入權限 · 換手時用 diff 檢查</span>
                <div className="flex gap-1.5">
                  {WRITES.map((w) => (
                    <button key={w} type="button" aria-pressed={node.write === w} onClick={() => onChange({ write: w, lock: w === 'none' ? undefined : node.lock })} className={cn(CHIP, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', node.write === w ? 'border-primary bg-primary/15 text-primary' : 'border-border text-muted-foreground')}>
                      {WRITE_LABELS[w]}
                    </button>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-xs text-muted-foreground">
                  <input type="checkbox" checked={Boolean(node.lock)} disabled={node.write === 'none'} onChange={(e) => onChange({ lock: e.target.checked || undefined })} />
                  鎖定：這個節點 commit 的檔案，之後的節點不能改（唯讀節點不適用）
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
              <div className="grid grid-cols-2 gap-2">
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

export function LoopEditor({ template, state, onBack }: { template: LoopTemplate; state: CanvasState; onBack: () => void }) {
  const [nodes, setNodes] = useState<LoopNode[]>(template.nodes)
  const [name, setName] = useState(template.name)
  const [selected, setSelected] = useState(0)
  const [insertAt, setInsertAt] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<number | null>(null)

  useEffect(() => {
    setNodes(template.nodes)
    setName(template.name)
    setSelected((i) => Math.min(i, template.nodes.length - 1))
  }, [template.id, template.version])

  const problems = useMemo(() => validateTemplate(nodes), [nodes])
  const dirty = JSON.stringify(nodes) !== JSON.stringify(template.nodes) || name !== template.name
  const running = state.tasks.filter((t) => t.placement?.templateId === template.id && t.status !== 'done' && t.status !== 'confirmed')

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
  const maxRunning = state.settings.maxRunning

  return (
    <div data-no-pan data-canvas-editor={template.id} className="absolute inset-0 z-30 flex bg-background">
      <section className="flex min-w-0 flex-1 flex-col overflow-auto">
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-2.5">
          <Button size="sm" variant="ghost" onClick={onBack}><ArrowLeft className="size-4" />工廠</Button>
          <span className="text-muted-foreground">/</span>
          {template.builtin ? (
            <span className="font-semibold">{loopLabel(template.name)}</span>
          ) : (
            <input aria-label="樣板名稱" value={name} onChange={(e) => setName(e.target.value)} className={cn(ROW_INPUT, 'w-44')} />
          )}
          <span className="rounded-full bg-muted px-2 py-px text-[11px] text-muted-foreground">
            {template.builtin ? `內建${template.modified ? ' · 已修改' : ''}` : '自訂'} · v{template.version}{dirty ? ` · 編輯 v${template.version + 1} 草稿` : ''}
          </span>
          <span className="flex-1" />
          {running.length > 0 && <span className="text-xs text-muted-foreground">跑中的 {running.length} 個任務繼續用它們開始時的版本</span>}
          {saved !== null && !dirty && <span role="status" className="text-xs text-success">已存成 v{saved}</span>}
          {template.builtin && (
            <HoldButton
              onConfirm={() => act(() => canvasApi()?.restoreTemplate(template.id))}
              disabled={busy}
              title="按住以恢復內建：存成新版本，不影響跑中的任務"
              className="relative h-8 overflow-hidden rounded-lg border border-border px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
            >
              恢復內建
            </HoldButton>
          )}
          <Button
            size="sm"
            disabled={busy || !dirty || problems.errors.length > 0}
            onClick={() => act(async () => {
              const next = await canvasApi()?.saveTemplate({ templateId: template.id, name: template.builtin ? undefined : name.trim(), nodes })
              if (next) setSaved(next.version)
            })}
          >
            儲存為 v{template.version + 1}
          </Button>
        </div>
        {(error || problems.errors.length > 0 || problems.warnings.length > 0) && (
          <div className="flex flex-col gap-0.5 border-b border-border px-5 py-2 text-xs">
            {error && <p role="alert" className="text-destructive">{error}</p>}
            {problems.errors.map((p) => <p key={p} className="text-destructive">{p}</p>)}
            {problems.warnings.map((p) => <p key={p} className="text-warning">{p}</p>)}
          </div>
        )}
        <div className="flex flex-col gap-6 px-5 py-5">
          <ol aria-label="節點" className="flex items-center overflow-x-auto pb-2">
            {nodes.map((n, i) => (
              <li key={n.id} className="flex shrink-0 items-center">
                {i > 0 && (
                    <button
                      type="button"
                      aria-label={`在${nodes[i - 1].name}和${n.name}之間插入節點`}
                      aria-pressed={insertAt === i}
                      onClick={() => setInsertAt(insertAt === i ? null : i)}
                      onDragOver={(e) => { if (e.dataTransfer.types.includes(KIND_DRAG_TYPE)) e.preventDefault() }}
                      onDrop={(e) => {
                        const kind = e.dataTransfer.getData(KIND_DRAG_TYPE) as NodeKind
                        if (kind) { e.preventDefault(); insert(i, kind) }
                      }}
                      className={cn('mx-1.5 flex size-6 items-center justify-center rounded-full border outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', insertAt === i ? 'border-primary bg-primary/15 text-primary' : 'border-dashed border-border text-muted-foreground hover:text-foreground')}
                    >
                      <Plus className="size-3.5" />
                    </button>
                )}
                <button
                  type="button"
                  aria-pressed={selected === i}
                  onClick={() => setSelected(i)}
                  className={cn('flex w-32 shrink-0 flex-col gap-0.5 rounded-lg border px-3 py-2 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', selected === i ? 'border-primary bg-accent' : 'border-border bg-card hover:bg-accent')}
                >
                  <span className="truncate text-sm font-semibold"><span className="mr-1 text-xs text-muted-foreground">{i + 1}</span>{n.name}</span>
                  <span className="truncate text-[11px] text-muted-foreground">{nodeSummary(n)}</span>
                  {n.sendBack && (
                    <span className="truncate text-[11px] text-warning">
                      沒過 → {nodes.find((x) => x.id === n.sendBack!.to)?.name ?? '?'} · {n.sendBack.max} 次
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ol>
          <div className="flex flex-col gap-2">
            <span className="text-sm text-muted-foreground">
              {insertAt === null ? '節點範本（拖到 ＋ 的位置；直接點會加在收工前面）' : `選一個範本插入第 ${insertAt + 1} 個位置`}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {NODE_TEMPLATE_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  draggable
                  onDragStart={(e) => { e.dataTransfer.setData(KIND_DRAG_TYPE, kind); e.dataTransfer.effectAllowed = 'copy' }}
                  onClick={() => insert(insertAt ?? nodes.length - 1, kind)}
                  className={cn(CHIP, 'focus-visible:ring-[3px] focus-visible:ring-ring/50', 'cursor-grab border-border bg-card hover:bg-accent', insertAt !== null && 'border-primary text-primary')}
                >
                  {NODE_KIND_LABELS[kind]}
                </button>
              ))}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              節點只能一對一往下接，收工固定在最後。會下判定的節點才能設「沒通過時退回」，只能往前退。存檔會存成新版本：跑中的任務繼續用它們開始時的版本，新放進起點的任務用最新版本。
            </p>
          </div>
          {template.builtin !== 'pr' && (
            <div className="flex items-center gap-3 rounded-lg border border-border px-4 py-3">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="text-sm font-semibold">規格確認</span>
                <span className="text-xs text-muted-foreground">「小任務自動通過」只放行範圍是「小」、而且沒有待確認事項的規格；「全自動」會採用 agent 建議的選項，並列在 PR 裡。從下一份規格開始生效</span>
              </div>
              <Select
                aria-label="規格確認"
                value={template.gate ?? 'always'}
                disabled={busy}
                onChange={(gate) => act(() => canvasApi()?.setGate({ templateId: template.id, gate: gate as PlanGate }))}
                className={cn(ROW_INPUT, 'w-36')}
                options={PLAN_GATES.map((gate) => ({ value: gate, label: GATE_LABELS[gate] }))}
              />
            </div>
          )}
          <div className="flex items-center gap-3 rounded-lg border border-border px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm font-semibold">工廠設定 · 同時執行上限</span>
              <span className="text-xs text-muted-foreground">所有閉環共用；等你、等額度與等 PR 的任務不占名額；達到上限時，新的任務排隊「等空位」</span>
            </div>
            <Select
              aria-label="同時執行上限"
              value={maxRunning === null ? 'none' : String(maxRunning)}
              disabled={busy}
              onChange={(v) => act(() => canvasApi()?.saveSettings({ maxRunning: v === 'none' ? null : Number(v) }))}
              className={cn(ROW_INPUT, 'w-32')}
              options={[...[1, 2, 3, 4, 5, 6, 8, 10].map((n) => ({ value: String(n), label: n === 5 ? '5（預設）' : String(n) })), { value: 'none', label: '不限' }]}
            />
          </div>
        </div>
      </section>
      <aside aria-label="節點設定" className="w-[400px] shrink-0 overflow-auto border-l border-border px-5 py-4">
        {node && (
          <NodeForm
            key={node.id}
            node={node}
            nodes={nodes}
            onChange={(patch) => setNodes((prev) => prev.map((n) => (n.id === node.id ? { ...n, ...patch } : n)))}
            onRemove={() => {
              setNodes((prev) => prev.filter((n) => n.id !== node.id).map((n) => (n.sendBack?.to === node.id ? { ...n, sendBack: undefined } : n)))
              setSelected((i) => Math.max(0, i - 1))
            }}
          />
        )}
      </aside>
    </div>
  )
}
