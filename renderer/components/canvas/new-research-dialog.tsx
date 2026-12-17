import { useEffect, useState } from 'react'

import { ProjectFolderPicker } from '@/components/project-folder-picker'
import { useAgentModels, useModelEfforts } from '@/components/task-form-layout'
import { DEFAULT_TASK_EFFORT, TaskEffortSelect } from '@/components/task-effort-slider'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { Select } from '@/components/ui/select'
import { canvasApi, detectAgents, getGithubInbox, listRecentProjects, pickFolder } from '@/lib/api'
import type { AgentCli, AgentCliId, AgentEffort, GithubPr, RecentProjectEntry, Research } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

type Tab = 'research' | 'pr'

const LABEL = 'flex flex-col gap-1.5 text-sm'
const TAB_BUTTON = 'rounded-md px-3 py-1.5 text-sm outline-none'

export function NewResearchDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [tab, setTab] = useState<Tab>('research')
  const [title, setTitle] = useState('')
  const [background, setBackground] = useState('')
  const [projectPath, setProjectPath] = useState<string | null>(null)
  const [recent, setRecent] = useState<RecentProjectEntry[]>([])
  const [agents, setAgents] = useState<AgentCli[] | null>(null)
  const [agent, setAgent] = useState<AgentCliId>('claude')
  const [model, setModel] = useState('')
  const [effort, setEffort] = useState<AgentEffort>(DEFAULT_TASK_EFFORT)
  const models = useAgentModels(agent)
  const efforts = useModelEfforts(models, agent, model, effort, setEffort)
  const [prs, setPrs] = useState<{ pr: GithubPr; projectPath: string | null }[] | null>(null)
  const [prNumber, setPrNumber] = useState('')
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

  useEffect(() => {
    if (tab !== 'pr' || prs !== null) return
    void getGithubInbox().then((inbox) => setPrs(inbox?.repos.flatMap((r) => r.prs.map((pr) => ({ pr, projectPath: r.projectPath }))) ?? []))
  }, [tab, prs])

  const projectPrs = (prs ?? []).filter((entry) => entry.projectPath === projectPath).map((entry) => entry.pr)

  const submit = () => {
    const api = canvasApi()
    if (!api || !projectPath) return
    setBusy(true)
    setError(null)
    const run: Promise<Research | { id: string }> = tab === 'research'
      ? api.createResearch({ title: title.trim(), background: background.trim() || undefined, projectPath, agent, model: model || undefined, effort })
      : api.adoptPr({ projectPath, pr: Number(prNumber) })
    run.then(
      (made) => {
        onCreated(made.id)
        onClose()
      },
      (err: unknown) => {
        setError(errorText(err))
        setBusy(false)
      }
    )
  }

  const ready = Boolean(projectPath) && (tab === 'research' ? title.trim().length > 0 : /^\d+$/.test(prNumber))

  return (
    <DialogShell
      title={tab === 'research' ? '新增研究' : '接手既有 PR'}
      onClose={onClose}
      saving={busy}
      contentClassName="max-w-xl"
      bodyClassName="flex flex-col gap-4 overflow-auto px-5 py-4"
      footer={
        <div className="flex w-full items-center justify-end gap-2">
          {error && <span role="alert" className="mr-auto text-xs text-destructive">{error}</span>}
          <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>取消</Button>
          <Button size="sm" onClick={submit} disabled={!ready || busy}>{tab === 'research' ? '開始研究' : '產生任務'}</Button>
        </div>
      }
    >
      <div role="tablist" aria-label="新增方式" className="flex gap-1 rounded-lg bg-muted p-1">
        {([['research', '新增研究'], ['pr', '接手既有 PR']] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(TAB_BUTTON, 'flex-1 focus-visible:ring-[3px] focus-visible:ring-ring/50', tab === id ? 'bg-background font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground')}
          >
            {label}
          </button>
        ))}
      </div>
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
      {tab === 'research' ? (
        <>
          <label className={LABEL}>
            <span className="text-muted-foreground">想做什麼</span>
            <input name="canvas-research-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：搜尋結果超過 200 筆時卡住" className={fieldClass} autoFocus />
          </label>
          <label className={LABEL}>
            <span className="text-muted-foreground">背景與限制</span>
            <textarea name="canvas-research-background" rows={4} value={background} onChange={(e) => setBackground(e.target.value)} placeholder="已知的狀況、不能動的地方、相關連結" className={fieldClass} />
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
          <p className="text-xs text-muted-foreground">研究會先判斷類型（新功能、Bug 修正、重構、調查），只讀專案資料夾，不建 branch，也不會出現在看板。</p>
        </>
      ) : (
        <>
          <div className={LABEL}>
            <span className="text-muted-foreground">你開著的 PR</span>
            {prs === null ? (
              <span className="text-xs text-muted-foreground">讀取中…</span>
            ) : projectPrs.length === 0 ? (
              <span className="text-xs text-muted-foreground">這個專案沒有找到你參與的 PR；可以直接輸入 PR 編號。</span>
            ) : (
              <div className="flex flex-col gap-1">
                {projectPrs.map((pr) => (
                  <button
                    key={pr.number}
                    type="button"
                    aria-pressed={prNumber === String(pr.number)}
                    onClick={() => setPrNumber(String(pr.number))}
                    className={cn(
                      'rounded-md border px-3 py-2 text-left text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                      prNumber === String(pr.number) ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent'
                    )}
                  >
                    #{pr.number} · {pr.title}
                    <span className="ml-1 text-xs text-muted-foreground">· {pr.headRefName}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
          <label className={LABEL}>
            <span className="text-muted-foreground">PR 編號</span>
            <input name="canvas-pr-number" inputMode="numeric" value={prNumber} onChange={(e) => setPrNumber(e.target.value.replace(/[^\d]/g, ''))} placeholder="例如 139" className={fieldClass} />
          </label>
          <p className="text-xs text-muted-foreground">不做研究，直接在規劃區產生一張綁定這個 PR branch 的已確認任務，建議拖到 PR 照護閉環。</p>
        </>
      )}
    </DialogShell>
  )
}
