import { useEffect, useState } from 'react'

import { MAX_ROLE_EXTRA, OPTIONAL_ROLES, ROLE_DUTIES, ROLE_IDS, ROLE_LABELS } from '../../../packages/core/src/canvas-roles'
import { MarkdownContent } from '@/components/markdown-content'
import { useAgentModels, useModelEfforts } from '@/components/task-form-layout'
import { TaskEffortSelect } from '@/components/task-effort-slider'
import { fieldClass } from '@/components/ui/field'
import { Select } from '@/components/ui/select'
import { canvasApi } from '@/lib/api'
import type { AgentCliId, AgentEffort, CanvasState, RoleId, RoleSettings } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

const INPUT = cn(fieldClass, 'h-8 px-2 py-1 text-sm')
const STEP_ROLES: readonly RoleId[] = ['dev', 'reviewer']

function RoleRow({ id, set, text, onSave }: { id: RoleId; set: RoleSettings; text: string; onSave: (next: RoleSettings) => void }) {
  const agent = set.agent ?? 'claude'
  const models = useAgentModels(agent)
  const efforts = useModelEfforts(models, agent, set.model ?? '', (set.effort ?? 'auto') as AgentEffort, (effort) => set.agent && onSave({ ...set, effort }))
  const [extra, setExtra] = useState(set.extra ?? '')
  useEffect(() => setExtra(set.extra ?? ''), [set.extra])
  const label = ROLE_LABELS[id]
  return (
    <section aria-label={label} className="flex flex-col gap-3 border-t border-border py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-[1_1_240px] flex-col">
          <h3 className="text-sm font-semibold">{label}</h3>
          <span className="text-xs text-muted-foreground">{ROLE_DUTIES[id]}</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select
            aria-label={`${label}用的 CLI`}
            value={set.agent ?? ''}
            onChange={(v) => onSave({ ...set, agent: (v || undefined) as AgentCliId | undefined, model: undefined, effort: undefined })}
            className={cn(INPUT, 'w-44')}
            options={[{ value: '', label: STEP_ROLES.includes(id) ? '照步驟的設定' : '照規劃用的 agent' }, { value: 'claude', label: 'Claude' }, { value: 'codex', label: 'Codex' }]}
          />
          {set.agent && (
            <>
              <Select aria-label={`${label}用的模型`} value={set.model ?? ''} onChange={(model) => onSave({ ...set, model: model || undefined })} className={cn(INPUT, 'w-40')} options={[{ value: '', label: 'CLI 預設模型' }, ...(set.model && !(models ?? []).some((m) => m.id === set.model) ? [{ value: set.model, label: set.model }] : []), ...(models ?? []).map((m) => ({ value: m.id, label: m.label }))]} />
              <TaskEffortSelect value={(set.effort ?? 'auto') as AgentEffort} onChange={(effort) => onSave({ ...set, effort })} levels={efforts} className="h-8 w-28 px-2 py-1 text-sm" />
            </>
          )}
        </div>
      </div>
      {OPTIONAL_ROLES.includes(id) && (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!set.off} onChange={(e) => onSave({ ...set, off: e.target.checked ? undefined : true })} />
          大型訂單需要時加入這個角色
        </label>
      )}
      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">補充的約束 · 附在內建內容後面，離開欄位時儲存</span>
        <textarea
          aria-label={`${label}的補充約束`}
          rows={2}
          maxLength={MAX_ROLE_EXTRA}
          value={extra}
          onChange={(e) => setExtra(e.target.value)}
          onBlur={() => extra.trim() !== (set.extra ?? '') && onSave({ ...set, extra: extra.trim() || undefined })}
          className={cn(fieldClass, 'text-sm')}
        />
      </label>
      {text && (
        <details className="text-sm">
          <summary className="cursor-pointer rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">看內建的職責與方法</summary>
          <div className="mt-2 rounded-md border border-border bg-card px-4 py-3"><MarkdownContent source={text} className="bg-transparent p-0" /></div>
        </details>
      )}
    </section>
  )
}

/** 角色: who does what in the factory, with which CLI, and what the person adds to it. */
export function RoleSettingsPanel({ state }: { state: CanvasState }) {
  const [docs, setDocs] = useState<Awaited<ReturnType<NonNullable<ReturnType<typeof canvasApi>>['roles']>> | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    canvasApi()?.roles().then((d) => live && setDocs(d), (err: unknown) => live && setError(errorText(err)))
    return () => {
      live = false
    }
  }, [])
  const roles = state.settings.roles ?? {}
  const save = (id: RoleId, next: RoleSettings) => {
    setError(null)
    canvasApi()?.saveSettings({ roles: { ...roles, [id]: next } })?.catch((err: unknown) => setError(errorText(err)))
  }
  return (
    <section aria-label="角色設定" className="flex flex-col">
      <h2 className="text-xl font-semibold">角色</h2>
      <p className="mb-3 mt-1 text-sm text-muted-foreground">
        大型與先釐清的訂單由前五個角色接力規劃；小改動與一般訂單在同一個規劃 session 完成，使用「共用設定」裡規劃用的 agent。
        流程步驟的角色在各流程裡設定，步驟自己選了模型、Effort 或 Codex 時以步驟為準。CLI 從下一個任務開始生效，補充的約束從下一個 session 開始生效。
      </p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {ROLE_IDS.map((id) => <RoleRow key={id} id={id} set={roles[id] ?? {}} text={docs?.roles.find((r) => r.id === id)?.text ?? ''} onSave={(next) => save(id, next)} />)}
      <p className="border-t border-border py-3 text-xs text-muted-foreground">內建的方法改編自 BMad Method（MIT 授權），與 BMad Code, LLC 無關，也未經其背書。</p>
    </section>
  )
}
