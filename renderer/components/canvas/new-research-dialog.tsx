import { useEffect, useState } from 'react'

import { ProjectFolderPicker } from '@/components/project-folder-picker'
import { useAgentModels, useModelEfforts } from '@/components/task-form-layout'
import { DEFAULT_TASK_EFFORT, TaskEffortSelect } from '@/components/task-effort-slider'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { Select } from '@/components/ui/select'
import { canvasApi, detectAgents, listRecentProjects, pickFolder } from '@/lib/api'
import { readSchedule, writeSchedule } from '@/lib/canvas-view'
import type { AgentCli, AgentCliId, AgentEffort, PlanSchedule, RecentProjectEntry } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'

const LABEL = 'flex flex-col gap-1.5 text-sm'

export function NewResearchDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [text, setText] = useState('')
  const [projectPath, setProjectPath] = useState<string | null>(null)
  const [recent, setRecent] = useState<RecentProjectEntry[]>([])
  const [agents, setAgents] = useState<AgentCli[] | null>(null)
  const [agent, setAgent] = useState<AgentCliId>('claude')
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState<AgentEffort>(DEFAULT_TASK_EFFORT)
  const models = useAgentModels(agent)
  const efforts = useModelEfforts(models, agent, model, effort, setEffort)
  const [schedule, setSchedule] = useState<PlanSchedule>(readSchedule)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void listRecentProjects().then((list) => {
      setRecent(list)
      setProjectPath((current) => current ?? list[0]?.path ?? null)
    })
    void detectAgents().then((found) => {
      setAgents(found)
      if (found.length && !found.some((a) => a.id === 'claude')) setAgent(found[0].id)
    })
  }, [])

  const submit = () => {
    const api = canvasApi()
    if (!api || !projectPath) return
    setBusy(true)
    setError(null)
    api.submit({ text: text.trim(), projectPath, agent, model: model || undefined, effort, schedule }).then(
      (made) => {
        writeSchedule(schedule)
        onCreated(made.id)
        onClose()
      },
      (err: unknown) => {
        setError(errorText(err))
        setBusy(false)
      }
    )
  }

  const ready = Boolean(projectPath) && text.trim().length > 0

  return (
    <DialogShell
      title="交給工廠"
      showHeader
      onClose={onClose}
      saving={busy}
      contentClassName="max-w-xl"
      bodyClassName="flex flex-col gap-4 overflow-auto px-5 py-4"
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          {error && <span role="alert" className="mr-auto text-xs text-destructive">{error}</span>}
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>取消</Button>
          <Button size="sm" onClick={submit} disabled={!ready || busy}>開始</Button>
        </div>
      }
    >
      <div className={LABEL}>
        <span className="text-muted-foreground">專案資料夾</span>
        <ProjectFolderPicker
          projectPath={projectPath}
          recentProjects={recent}
          disabled={busy}
          onSelect={setProjectPath}
          onBrowse={() => void pickFolder('選擇專案資料夾').then((p) => p && setProjectPath(p))}
        />
      </div>
      <label className={LABEL}>
        <span className="text-muted-foreground">想完成什麼</span>
        <textarea
          name="canvas-submit-text"
          rows={6}
          maxLength={20000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={'例如：搜尋結果超過 200 筆時卡住，不能改 API 格式\n也可以貼上你自己的 PR 連結'}
          className={fieldClass}
          autoFocus
        />
      </label>
      <div className="grid grid-cols-3 gap-3">
        <label className={LABEL}>
          <span className="text-muted-foreground">CLI</span>
          <Select
            aria-label="CLI"
            value={agent}
            disabled={busy || !agents?.length}
            onChange={(next) => { setAgent(next as AgentCliId); setModel('') }}
            options={(agents ?? []).map((a) => ({ value: a.id, label: a.name }))}
            placeholder={agents === null ? '偵測中…' : '沒有 Agent CLI'}
          />
        </label>
        <label className={LABEL}>
          <span className="text-muted-foreground">模型</span>
          <Select
            aria-label="模型"
            value={model}
            disabled={busy}
            onChange={setModel}
            options={[{ value: '', label: 'CLI 預設' }, ...(models ?? []).map((m) => ({ value: m.id, label: m.label }))]}
          />
        </label>
        <label className={LABEL}>
          <span className="text-muted-foreground">Effort</span>
          <TaskEffortSelect value={effort} onChange={setEffort} levels={efforts} disabled={busy} />
        </label>
      </div>
      <label className={LABEL}>
        <span className="text-muted-foreground">規格通過後</span>
        <Select
          aria-label="規格通過後"
          value={schedule}
          disabled={busy}
          onChange={(next) => setSchedule(next as PlanSchedule)}
          options={[{ value: 'now', label: '現在開始' }, { value: 'night', label: '排進夜班' }]}
        />
      </label>
      <p className="text-xs text-muted-foreground">會自動判斷類型並選擇流程，先寫好規格再開始。貼上你自己的 PR 連結時，直接進入 PR 照護。</p>
    </DialogShell>
  )
}
