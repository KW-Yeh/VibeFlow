import { Loader2, Paperclip, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { ProjectFolderPicker } from '@/components/project-folder-picker'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { IconButton } from '@/components/ui/icon-button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { Select } from '@/components/ui/select'
import { dispatchToAgent, getGitInfo, listAgentModels } from '@/lib/api'
import { filesToAttachmentInputs } from '@/lib/file-attachments'
import type { AgentEffort, AgentModel, AgentSeat, AttachmentInput, RecentProjectEntry } from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage } from './crew-parts'

const EFFORTS: AgentEffort[] = ['auto', 'low', 'medium', 'high', 'xhigh', 'max']

export function DispatchDialog({
  seat,
  recentProjects,
  pickFolder,
  onDispatched,
  onClose,
}: {
  seat: AgentSeat
  recentProjects: RecentProjectEntry[]
  pickFolder: () => Promise<string | null>
  onDispatched: (taskId: string | undefined) => void
  onClose: () => void
}) {
  const captain = seat.kind === 'captain'
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [projectPath, setProjectPath] = useState<string | null>(seat.projectPath ?? null)
  const [branches, setBranches] = useState<string[]>([])
  const [baseBranch, setBaseBranch] = useState('')
  const [model, setModel] = useState(seat.model ?? '')
  const [effort, setEffort] = useState<string>(seat.effort ?? '')
  const [models, setModels] = useState<AgentModel[]>([])
  const [attachments, setAttachments] = useState<AttachmentInput[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (captain) return
    let live = true
    void listAgentModels(seat.agentCli).then((list) => { if (live) setModels(list?.models ?? []) })
    return () => { live = false }
  }, [captain, seat.agentCli])

  useEffect(() => {
    if (captain || !projectPath) { setBranches([]); return }
    let live = true
    void getGitInfo(projectPath).then((info) => {
      if (!live || !info) return
      setBranches(info.branches)
      setBaseBranch(info.defaultBase ?? '')
    })
    return () => { live = false }
  }, [captain, projectPath])

  async function addFiles(files: FileList | File[]) {
    try {
      const inputs = await filesToAttachmentInputs(files)
      setAttachments((prev) => [...prev, ...inputs])
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  async function submit() {
    setError(null)
    setSaving(true)
    try {
      const result = await dispatchToAgent({
        agentId: seat.id,
        title: title.trim(),
        description: description.trim() || undefined,
        ...(captain ? {} : {
          projectPath: projectPath ?? undefined,
          baseBranch: baseBranch || null,
          model: model || undefined,
          effort: (effort || undefined) as AgentEffort | undefined,
        }),
        attachments: attachments.length ? attachments : undefined,
      })
      onDispatched(result?.task?.id)
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const modelOptions = [{ value: '', label: '席位預設' }, ...models.map((m) => ({ value: m.id, label: m.label }))]
  if (model && !models.some((m) => m.id === model)) modelOptions.push({ value: model, label: model })
  const canSubmit = title.trim() && (captain || projectPath)

  return (
    <DialogShell
      title={captain ? `派工給隊長「${seat.name}」` : `派工給「${seat.name}」`}
      description={captain ? '任務會直接交給隊長，由它拆成 slave 卡片並啟動。' : '送出後會建立一張卡片並立即啟動。'}
      showHeader
      saving={saving}
      onClose={onClose}
      contentClassName="max-w-xl"
      bodyClassName="space-y-4"
      footer={
        <div className="flex items-center justify-end gap-2">
          {error && <p role="alert" className="mr-auto text-sm text-destructive">{error}</p>}
          <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void submit()} disabled={saving || !canSubmit}>
            {saving && <Loader2 className="animate-spin" />}
            派工
          </Button>
        </div>
      }
    >
      <label className="block space-y-1.5">
        <span className={SECTION_LABEL}>標題</span>
        <input className={fieldClass} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
      </label>
      <label className="block space-y-1.5">
        <span className={SECTION_LABEL}>描述</span>
        <textarea
          className={cn(fieldClass, 'min-h-28 resize-y')}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onPaste={(e) => {
            if (e.clipboardData.files.length) {
              e.preventDefault()
              void addFiles(e.clipboardData.files)
            }
          }}
        />
      </label>
      {!captain && (
        <>
          <div className="space-y-1.5">
            <p className={SECTION_LABEL}>專案</p>
            <ProjectFolderPicker
              projectPath={projectPath}
              recentProjects={recentProjects}
              disabled={saving}
              onSelect={setProjectPath}
              onBrowse={() => void pickFolder().then((p) => { if (p) setProjectPath(p) })}
            />
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="space-y-1.5">
              <p className={SECTION_LABEL}>Base branch</p>
              <Select
                aria-label="Base branch"
                value={baseBranch}
                onChange={setBaseBranch}
                options={[{ value: '', label: '預設' }, ...branches.map((b) => ({ value: b, label: b }))]}
              />
            </div>
            <div className="space-y-1.5">
              <p className={SECTION_LABEL}>模型</p>
              <Select aria-label="模型" value={model} onChange={setModel} options={modelOptions} />
            </div>
            <div className="space-y-1.5">
              <p className={SECTION_LABEL}>Effort</p>
              <Select
                aria-label="Effort"
                value={effort}
                onChange={setEffort}
                options={[{ value: '', label: '席位預設' }, ...EFFORTS.map((e) => ({ value: e, label: e }))]}
              />
            </div>
          </div>
        </>
      )}
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <p className={SECTION_LABEL}>附件</p>
          <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
            <Paperclip />
            加入檔案
          </Button>
        </div>
        <input
          ref={fileRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files?.length) void addFiles(e.target.files)
            e.target.value = ''
          }}
        />
        {attachments.length > 0 && (
          <ul className="space-y-1">
            {attachments.map((a, i) => (
              <li key={`${a.name}-${i}`} className="flex items-center gap-2 rounded-md bg-muted/40 px-2 py-1 text-sm">
                <span className="min-w-0 flex-1 truncate">{a.name}</span>
                <IconButton aria-label={`移除 ${a.name}`} onClick={() => setAttachments((prev) => prev.filter((_, j) => j !== i))}>
                  <X className="size-3.5" />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>
    </DialogShell>
  )
}
