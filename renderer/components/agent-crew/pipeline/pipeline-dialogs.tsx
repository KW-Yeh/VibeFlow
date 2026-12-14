import { AlertTriangle, Loader2, Search } from 'lucide-react'
import { useMemo, useState } from 'react'

import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { Select } from '@/components/ui/select'
import { dispatchProblem } from '@/lib/agent-crew'
import { savePipelineSettings, startPipeline } from '@/lib/api'
import {
  clampRounds,
  DEFAULT_MAX_ROUNDS,
  MAX_ROUNDS,
  MIN_ROUNDS,
  normalizeStages,
  pipelineConfigProblem,
  PIPELINE_STAGES,
  sameVerifier,
  stageMemberId,
  STAGE_LABELS,
  type PipelineSettings,
  type PipelineStageId,
  type PipelineStagesConfig,
} from '@/lib/pipeline'
import type { AgentSeat, BoardState, SeatStatus, Task } from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage } from '../crew-parts'
import { StageConfigTable } from './stage-config-table'

const ROUND_OPTIONS = Array.from({ length: MAX_ROUNDS - MIN_ROUNDS + 1 }, (_, i) => String(MIN_ROUNDS + i))

function cardMeta(task: Task): string {
  const cli = task.agentCli === 'codex' ? 'Codex' : 'Claude'
  return [task.projectName, cli, task.model, task.effort].filter(Boolean).join(' · ')
}

/** Why a Backlog card cannot go through the pipeline, or null. */
function pipelineCardProblem(board: BoardState, task: Task): string | null {
  if (task.noBranch || task.inPlace) return '階段流程需要卡片有自己的 git branch'
  return dispatchProblem(board, task.id)
}

/** 流程派工 (D1–D6): pick a Backlog card, then which stages run and who runs them. */
export function PipelineDispatchDialog({
  board,
  seats,
  statuses,
  settings,
  onStarted,
  onClose,
}: {
  board: BoardState
  seats: AgentSeat[]
  statuses: Map<string, SeatStatus>
  settings: PipelineSettings | undefined
  onStarted: (task: Task) => void
  onClose: () => void
}) {
  const [step, setStep] = useState<1 | 2>(1)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [stages, setStages] = useState<PipelineStageId[]>([...PIPELINE_STAGES])
  const [config, setConfig] = useState<PipelineStagesConfig>(settings?.stages ?? {})
  const [confirmPlan, setConfirmPlan] = useState(true)
  const [maxRounds, setMaxRounds] = useState(clampRounds(settings?.maxRounds ?? DEFAULT_MAX_ROUNDS))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return board.backlog
      .filter((t) => !q || t.title.toLowerCase().includes(q) || (t.projectName ?? '').toLowerCase().includes(q))
      .map((task) => ({ task, problem: pipelineCardProblem(board, task) }))
      .sort((a, b) => Number(a.problem !== null) - Number(b.problem !== null))
  }, [board, query])
  const pickedTask = rows.find((r) => r.task.id === picked && r.problem === null)?.task

  const active = normalizeStages(stages)
  const problem = pipelineConfigProblem(active, config, seats)
  const firstMember = stageMemberId({ config }, active[0])
  const firstStatus = firstMember ? statuses.get(firstMember) : undefined
  const firstFull = firstStatus && !firstStatus.hasSlot

  const toggle = (stage: PipelineStageId, on: boolean) => {
    setStages((prev) => normalizeStages(on ? [...prev, stage] : prev.filter((s) => s !== stage && !(stage === 'pr' && s === 'feedback'))))
  }

  const submit = async () => {
    if (!pickedTask || problem) return
    setSaving(true)
    setError(null)
    try {
      const result = await startPipeline({ taskId: pickedTask.id, stages: active, config, confirmPlan: active.includes('plan') && confirmPlan, maxRounds })
      if (result?.task) onStarted(result.task)
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <DialogShell
      title="流程派工"
      description={step === 1 ? '1 選卡片 · 2 安排階段' : '2 安排階段：每個階段由誰接手、用什麼模型'}
      showHeader
      saving={saving}
      onClose={onClose}
      contentClassName="max-w-3xl"
      bodyClassName="space-y-3"
      footer={
        <div className="flex w-full items-center gap-2">
          {step === 2 && <Button variant="ghost" onClick={() => setStep(1)} disabled={saving}>上一步</Button>}
          {error && <p role="alert" className="min-w-0 flex-1 text-sm text-destructive">{error}</p>}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
          {step === 1 ? (
            <Button onClick={() => setStep(2)} disabled={!pickedTask}>下一步</Button>
          ) : (
            <Button onClick={() => void submit()} disabled={saving || !pickedTask || Boolean(problem)} title={problem ?? undefined}>
              {saving && <Loader2 className="animate-spin" />}
              開始流程
            </Button>
          )}
        </div>
      }
    >
      {step === 1 ? (
        <>
          <label className="relative block">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <input className={cn(fieldClass, 'pl-8')} placeholder="搜尋待辦卡片" aria-label="搜尋待辦卡片" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus />
          </label>
          {board.backlog.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">待辦沒有卡片。先在看板新增一張，再回來派工。</p>
          ) : (
            <ul role="radiogroup" aria-label="待辦卡片" className="max-h-80 space-y-1.5 overflow-y-auto">
              {rows.map(({ task, problem: cardProblem }) => (
                <li key={task.id}>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={picked === task.id}
                    disabled={cardProblem !== null}
                    onClick={() => setPicked(task.id)}
                    onDoubleClick={() => { if (!cardProblem) { setPicked(task.id); setStep(2) } }}
                    className={cn(
                      'w-full rounded-md border px-3 py-2 text-left outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-55',
                      picked === task.id ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent'
                    )}
                  >
                    <span className="block truncate text-sm">{task.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">{cardProblem ?? cardMeta(task)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <>
          {pickedTask && (
            <div className="flex items-center gap-3 rounded-md border border-border/70 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{pickedTask.title}</p>
                <p className="truncate text-xs text-muted-foreground">{cardMeta(pickedTask)}</p>
              </div>
              <Button variant="ghost" size="sm" onClick={() => setStep(1)} disabled={saving}>換一張</Button>
            </div>
          )}
          <StageConfigTable config={config} onChange={setConfig} seats={seats} enabled={active} onToggle={toggle} disabled={saving} />
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <label className={cn('flex items-center gap-2', !active.includes('plan') && 'opacity-55')}>
              <input
                type="checkbox"
                className="size-3.5 accent-[var(--primary)]"
                checked={active.includes('plan') && confirmPlan}
                disabled={saving || !active.includes('plan')}
                onChange={(e) => setConfirmPlan(e.target.checked)}
              />
              規劃後等我確認{!active.includes('plan') && <span className="text-xs text-muted-foreground">（規劃已跳過）</span>}
            </label>
            <label className="flex items-center gap-2">
              驗收沒過最多重來
              <Select aria-label="輪數上限" value={String(maxRounds)} disabled={saving} onChange={(v) => setMaxRounds(Number(v))} options={ROUND_OPTIONS.map((v) => ({ value: v, label: `${v} 輪` }))} className="w-24" />
            </label>
          </div>
          {!active.includes('plan') && <p className="text-xs text-muted-foreground">沒有規劃階段：卡片描述就是需求。</p>}
          {!active.includes('tests') && active.includes('implement') && <p className="text-xs text-muted-foreground">沒有驗收測試階段：不鎖定任何測試檔。</p>}
          {sameVerifier(config) && (
            <p className="flex items-start gap-1.5 text-xs text-warning"><AlertTriangle className="mt-px size-3.5 shrink-0" />驗收與實作是同一個成員，會失去獨立檢查。</p>
          )}
          {problem && <p className="text-xs text-destructive">{problem}</p>}
          {!problem && firstFull && firstStatus && (
            <p className="text-xs text-muted-foreground">
              「{seats.find((s) => s.id === firstMember)?.name}」目前 {firstStatus.running}/{firstStatus.limit} 執行中。開始後卡片會留在待辦「等成員空位」，空出來就自動接手{STAGE_LABELS[active[0]]}。
            </p>
          )}
        </>
      )}
    </DialogShell>
  )
}

/** 流程設定: the defaults a pipeline dispatch starts from. */
export function PipelineSettingsDialog({
  seats,
  settings,
  onClose,
}: {
  seats: AgentSeat[]
  settings: PipelineSettings | undefined
  onClose: () => void
}) {
  const [config, setConfig] = useState<PipelineStagesConfig>(settings?.stages ?? {})
  const [maxRounds, setMaxRounds] = useState(clampRounds(settings?.maxRounds ?? DEFAULT_MAX_ROUNDS))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async () => {
    setSaving(true)
    setError(null)
    try {
      await savePipelineSettings({ stages: config, maxRounds })
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <DialogShell
      title="流程設定"
      description="流程派工時的預設值。CLI、模型、effort 留空就沿用卡片自己的設定。"
      showHeader
      saving={saving}
      onClose={onClose}
      contentClassName="max-w-3xl"
      bodyClassName="space-y-4"
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          {error && <p role="alert" className="mr-auto text-sm text-destructive">{error}</p>}
          <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving && <Loader2 className="animate-spin" />}
            儲存
          </Button>
        </div>
      }
    >
      <StageConfigTable config={config} onChange={setConfig} seats={seats} disabled={saving} />
      <label className="flex items-center gap-2 text-sm">
        驗收沒過時最多重來
        <Select aria-label="輪數上限" value={String(maxRounds)} disabled={saving} onChange={(v) => setMaxRounds(Number(v))} options={ROUND_OPTIONS.map((v) => ({ value: v, label: `${v} 輪` }))} className="w-24" />
        <span className="text-xs text-muted-foreground">超過就停下等你決定</span>
      </label>
      {sameVerifier(config) ? (
        <p className="flex items-start gap-1.5 text-xs text-warning"><AlertTriangle className="mt-px size-3.5 shrink-0" />驗收與實作是同一個成員，會失去獨立檢查。</p>
      ) : (
        <p className="text-xs text-muted-foreground">驗收和實作最好由不同成員負責。</p>
      )}
    </DialogShell>
  )
}
