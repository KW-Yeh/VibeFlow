import { useAgentModels } from '@/components/task-form-layout'
import { Select } from '@/components/ui/select'
import { AGENT_EFFORTS } from '@/lib/effort'
import type { AgentCliId, AgentEffort } from '@/lib/types'
import { PIPELINE_STAGES, STAGE_LABELS, type PipelineStageConfig, type PipelineStageId, type PipelineStagesConfig } from '@/lib/pipeline'
import type { AgentSeat } from '@/lib/types'
import { cn } from '@/lib/utils'

const GRID = 'grid grid-cols-[minmax(110px,0.9fr)_minmax(120px,1fr)_minmax(120px,1fr)_minmax(140px,1.2fr)_minmax(110px,0.8fr)] items-center gap-x-2'

/**
 * One row per stage: who runs it and with what (D3). Blank CLI, model or effort =
 * the card's own. With `enabled`, a checkbox per stage (implement is always on, D4).
 */
export function StageConfigTable({
  config,
  onChange,
  seats,
  enabled,
  onToggle,
  disabled,
  stages = PIPELINE_STAGES,
  label = '階段設定',
}: {
  config: PipelineStagesConfig
  onChange: (next: PipelineStagesConfig) => void
  seats: AgentSeat[]
  stages?: readonly PipelineStageId[]
  label?: string
  enabled?: readonly PipelineStageId[]
  onToggle?: (stage: PipelineStageId, on: boolean) => void
  disabled?: boolean
}) {
  const set = (stage: PipelineStageId, patch: Partial<PipelineStageConfig>) => {
    const merged = { ...config[stage], ...patch }
    const clean = Object.fromEntries(Object.entries(merged).filter(([, v]) => v !== undefined && v !== '')) as PipelineStageConfig
    onChange({ ...config, [stage]: clean })
  }
  return (
    <div className="space-y-1.5" role="table" aria-label={label}>
      <div role="row" className={cn(GRID, 'px-1 text-[11px] text-muted-foreground')}>
        <span role="columnheader">階段</span>
        <span role="columnheader">成員</span>
        <span role="columnheader">CLI</span>
        <span role="columnheader">模型</span>
        <span role="columnheader">effort</span>
      </div>
      {stages.map((stage) => {
        const on = !enabled || enabled.includes(stage)
        const toggleable = Boolean(onToggle) && stage !== 'implement' && !(stage === 'feedback' && !enabled?.includes('pr'))
        return (
          <StageRow
            key={stage}
            stage={stage}
            value={config[stage] ?? {}}
            seats={seats}
            on={on}
            toggleable={toggleable}
            showToggle={Boolean(onToggle)}
            disabled={disabled}
            onToggle={(next) => onToggle?.(stage, next)}
            onSet={(patch) => set(stage, patch)}
          />
        )
      })}
      {stages.includes('feedback') && <p className="px-1 text-xs text-muted-foreground">PR 回饋：分流用這一列的成員（留空 = 驗收成員），修正與跟上 base 用「實作」的設定。</p>}
    </div>
  )
}

function StageRow({
  stage,
  value,
  seats,
  on,
  toggleable,
  showToggle,
  disabled,
  onToggle,
  onSet,
}: {
  stage: PipelineStageId
  value: PipelineStageConfig
  seats: AgentSeat[]
  on: boolean
  toggleable: boolean
  showToggle: boolean
  disabled?: boolean
  onToggle: (on: boolean) => void
  onSet: (patch: Partial<PipelineStageConfig>) => void
}) {
  const models = useAgentModels(value.agentCli ?? 'claude')
  const listed = value.agentCli ? models ?? [] : []
  const modelOptions = value.model && !listed.some((m) => m.id === value.model) ? [{ id: value.model, label: value.model }, ...listed] : listed
  const off = !on || disabled
  return (
    <div role="row" className={cn(GRID, 'rounded-md border border-border/60 px-1 py-1.5', !on && 'opacity-55')}>
      <label className="flex min-w-0 items-center gap-2 text-sm">
        {showToggle && (
          <input
            type="checkbox"
            className="size-3.5 accent-[var(--primary)]"
            aria-label={`啟用${STAGE_LABELS[stage]}`}
            checked={on}
            disabled={disabled || !toggleable}
            onChange={(e) => onToggle(e.target.checked)}
          />
        )}
        <span className={cn('truncate', !on && 'line-through')}>{STAGE_LABELS[stage]}</span>
      </label>
      <Select
        aria-label={`${STAGE_LABELS[stage]}的成員`}
        value={value.memberId ?? ''}
        disabled={off}
        onChange={(memberId) => onSet({ memberId: memberId || undefined })}
        options={[{ value: '', label: stage === 'feedback' ? '同驗收成員' : '選擇成員' }, ...seats.map((s) => ({ value: s.id, label: s.name }))]}
      />
      <Select
        aria-label={`${STAGE_LABELS[stage]}的 CLI`}
        value={value.agentCli ?? ''}
        disabled={off}
        onChange={(cli) => onSet({ agentCli: (cli || undefined) as AgentCliId | undefined, model: undefined, effort: undefined })}
        options={[{ value: '', label: '沿用卡片' }, { value: 'claude', label: 'Claude' }, { value: 'codex', label: 'Codex' }]}
      />
      <Select
        aria-label={`${STAGE_LABELS[stage]}的模型`}
        value={value.model ?? ''}
        disabled={off || !value.agentCli}
        title={!value.agentCli ? '先選 CLI 才能指定模型' : undefined}
        onChange={(model) => onSet({ model: model || undefined })}
        options={[{ value: '', label: value.agentCli ? 'CLI 預設' : '沿用卡片' }, ...modelOptions.map((m) => ({ value: m.id, label: m.label }))]}
      />
      <Select
        aria-label={`${STAGE_LABELS[stage]}的 effort`}
        value={value.effort ?? ''}
        disabled={off}
        onChange={(effort) => onSet({ effort: (effort || undefined) as AgentEffort | undefined })}
        options={[{ value: '', label: '沿用卡片' }, ...AGENT_EFFORTS.map((e) => ({ value: e, label: e }))]}
      />
    </div>
  )
}
