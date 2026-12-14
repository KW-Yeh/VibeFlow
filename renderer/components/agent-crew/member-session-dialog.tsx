import { Loader2, SquareTerminal } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { Select } from '@/components/ui/select'
import { ProjectFolderPicker, isProjectMissing } from '@/components/project-folder-picker'
import { useAgentModels } from '@/components/task-form-layout'
import { detectAgents, openMemberSession, pickFolder } from '@/lib/api'
import type { AgentCli, AgentCliId, AgentSeat, RecentProjectEntry, StandaloneTerminalEntry } from '@/lib/types'
import { errorMessage } from './crew-parts'

/** A member's session: a link to the open one, or the way to open one (agent-team D14). */
export function MemberSessionButton({
  seat,
  session,
  onOpen,
  onShow,
  size = 'sm',
}: {
  seat: AgentSeat
  session: StandaloneTerminalEntry | undefined
  onOpen: () => void
  onShow: (sessionKey: string) => void
  size?: 'sm' | 'default'
}) {
  if (session) {
    return (
      <Button variant="outline" size={size} className="min-w-0 max-w-full" aria-label={`前往 ${seat.name} 的 session：${session.title}`} title={session.title} onClick={() => onShow(session.sessionKey)}>
        <SquareTerminal /><span className="truncate">{session.title}</span>
      </Button>
    )
  }
  return (
    <Button variant="outline" size={size} aria-label={`開啟 ${seat.name} 的 session`} onClick={onOpen}>
      <SquareTerminal />開啟 session
    </Button>
  )
}

/** Opens a member's own session on the 終端機 page (agent-team D13–D16). */
export function MemberSessionDialog({
  seat,
  recentProjects,
  onOpened,
  onClose,
}: {
  seat: AgentSeat
  recentProjects: RecentProjectEntry[]
  onOpened: (sessionKey: string) => void
  onClose: () => void
}) {
  const defaults = seat.sessionDefaults
  const [projectPath, setProjectPath] = useState<string | null>(defaults?.projectPath ?? null)
  const [agents, setAgents] = useState<AgentCli[] | null>(null)
  const [agentCli, setAgentCli] = useState<AgentCliId>(defaults?.agentCli ?? 'claude')
  const [model, setModel] = useState(defaults?.model ?? '')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const models = useAgentModels(agentCli)

  useEffect(() => {
    let live = true
    void detectAgents().then((found) => {
      if (!live) return
      setAgents(found)
      if (found.length && !found.some((a) => a.id === agentCli)) setAgentCli(found[0].id)
    }).catch(() => { if (live) setAgents([]) })
    return () => { live = false }
  }, [])

  const listed = models ?? []
  const modelOptions = model && !listed.some((m) => m.id === model) ? [{ id: model, label: model }, ...listed] : listed
  const missing = isProjectMissing(recentProjects, projectPath)

  const submit = async () => {
    if (!projectPath) return
    setSaving(true)
    setError(null)
    try {
      const opened = await openMemberSession({ agentId: seat.id, projectPath, agentCli, ...(model ? { model } : {}) })
      if (opened) onOpened(opened.sessionKey)
      onClose()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <DialogShell
      title={`開啟「${seat.name}」的 session`}
      description="在終端機頁開一個帶著這個成員指示、經驗與 skill 的 agent。它直接在選的資料夾執行，不建 branch，也不會覆盤。"
      showHeader
      saving={saving}
      onClose={onClose}
      contentClassName="max-w-lg"
      bodyClassName="space-y-4"
      footer={
        <div className="flex items-center justify-end gap-2">
          {error && <p role="alert" className="mr-auto text-sm text-destructive">{error}</p>}
          <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void submit()} disabled={saving || !projectPath || missing || !agents?.length}>
            {saving && <Loader2 className="animate-spin" />}
            開始
          </Button>
        </div>
      }
    >
      <div className="space-y-1.5">
        <p className="text-sm font-medium">專案資料夾</p>
        <ProjectFolderPicker
          projectPath={projectPath}
          recentProjects={recentProjects}
          disabled={saving}
          onSelect={setProjectPath}
          onBrowse={() => { void pickFolder('選擇專案資料夾').then((path) => { if (path) setProjectPath(path) }) }}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1.5">
          <span className="block text-sm font-medium">CLI</span>
          {agents === null ? (
            <span className="flex items-center gap-1.5 text-sm text-muted-foreground"><Loader2 className="size-3 animate-spin" />偵測中…</span>
          ) : agents.length === 0 ? (
            <span className="block text-sm text-destructive">未偵測到 claude 或 codex。</span>
          ) : (
            <Select
              aria-label="CLI"
              value={agentCli}
              disabled={saving}
              onChange={(next) => { setAgentCli(next); setModel('') }}
              options={agents.map((a) => ({ value: a.id, label: a.name }))}
            />
          )}
        </label>
        <label className="space-y-1.5">
          <span className="block text-sm font-medium">模型</span>
          <Select
            aria-label="模型"
            value={model}
            disabled={saving}
            onChange={setModel}
            options={[{ value: '', label: 'CLI 預設' }, ...modelOptions.map((m) => ({ value: m.id, label: m.label }))]}
          />
        </label>
      </div>
    </DialogShell>
  )
}
