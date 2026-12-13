import { ImagePlus, Loader2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { ProjectFolderPicker } from '@/components/project-folder-picker'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { Select } from '@/components/ui/select'
import { createAgent, detectAgents, listAgentModels, updateAgent, uploadSkinAsset } from '@/lib/api'
import type { AgentCli, AgentCliId, AgentEffort, AgentModel, AgentSeat, RecentProjectEntry, ResolvedSkin } from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage } from './crew-parts'
import { readImageFile } from './read-image'

const EFFORTS: AgentEffort[] = ['auto', 'low', 'medium', 'high', 'xhigh', 'max']

export function SeatDialog({
  seat,
  seats,
  skin,
  recentProjects,
  pickFolder,
  onClose,
}: {
  /** null = a new seat. */
  seat: AgentSeat | null
  seats: AgentSeat[]
  skin: ResolvedSkin
  recentProjects: RecentProjectEntry[]
  pickFolder: () => Promise<string | null>
  onClose: () => void
}) {
  const editing = seat !== null
  const [kind, setKind] = useState<'worker' | 'captain'>(seat?.kind ?? 'worker')
  const [name, setName] = useState(seat?.name ?? '')
  const [agentCli, setAgentCli] = useState<AgentCliId>(seat?.agentCli ?? 'claude')
  const [model, setModel] = useState(seat?.model ?? '')
  const [effort, setEffort] = useState<string>(seat?.effort ?? '')
  const [projectPath, setProjectPath] = useState<string | null>(seat?.projectPath ?? null)
  const [avatar, setAvatar] = useState<string | null>(seat?.avatar ?? skin.avatars[seats.length % skin.avatars.length]?.id ?? null)
  const [maxConcurrent, setMaxConcurrent] = useState<number>(seat?.maxConcurrent ?? (kind === 'captain' ? 3 : 1))
  const [clis, setClis] = useState<AgentCli[]>([])
  const [models, setModels] = useState<AgentModel[]>([])
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploaded, setUploaded] = useState<{ id: string; url: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => { void detectAgents().then(setClis) }, [])
  useEffect(() => {
    let live = true
    void listAgentModels(agentCli).then((list) => { if (live) setModels(list?.models ?? []) })
    return () => { live = false }
  }, [agentCli])
  useEffect(() => {
    if (!editing) setMaxConcurrent(kind === 'captain' ? 3 : 1)
  }, [kind, editing])

  const nameTaken = useMemo(
    () => seats.some((s) => s.id !== seat?.id && s.name.trim() === name.trim()),
    [seats, seat, name]
  )

  async function upload(file: File) {
    setUploadError(null)
    setUploading(true)
    try {
      const { dataBase64, url } = await readImageFile(file)
      const result = await uploadSkinAsset({ slot: 'avatar:new:idle', fileName: file.name, dataBase64, label: name.trim() || undefined })
      if (result?.avatarId) {
        setAvatar(result.avatarId)
        setUploaded({ id: result.avatarId, url })
      }
    } catch (e) {
      setUploadError(errorMessage(e))
    } finally {
      setUploading(false)
    }
  }

  async function submit() {
    setError(null)
    setSaving(true)
    const input = {
      name: name.trim(),
      agentCli,
      model: model || null,
      effort: (effort || null) as AgentEffort | null,
      projectPath,
      avatar,
      maxConcurrent,
    }
    try {
      if (seat) await updateAgent({ ...input, agentId: seat.id })
      else await createAgent({ ...input, kind })
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const cliOptions = (clis.length ? clis : [{ id: 'claude', name: 'Claude Code' } as AgentCli]).map((c) => ({ value: c.id, label: c.name }))
  const modelOptions = [{ value: '', label: '預設（交給 Jev／CLI）' }, ...models.map((m) => ({ value: m.id, label: m.label }))]
  if (model && !models.some((m) => m.id === model)) modelOptions.push({ value: model, label: model })

  return (
    <DialogShell
      title={editing ? `編輯 ${seat.name}` : '新增 Agent'}
      showHeader
      saving={saving}
      onClose={onClose}
      contentClassName="max-w-xl"
      bodyClassName="space-y-4"
      footer={
        <div className="flex items-center justify-end gap-2">
          {error && <p role="alert" className="mr-auto text-sm text-destructive">{error}</p>}
          <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void submit()} disabled={saving || !name.trim() || nameTaken}>
            {saving && <Loader2 className="animate-spin" />}
            {editing ? '儲存' : '新增'}
          </Button>
        </div>
      }
    >
      {!editing && (
        <div className="space-y-1.5">
          <p className={SECTION_LABEL}>類型</p>
          <div role="radiogroup" aria-label="類型" className="grid grid-cols-2 gap-2">
            {(['worker', 'captain'] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="radio"
                aria-checked={kind === k}
                onClick={() => setKind(k)}
                className={cn(
                  'rounded-lg border p-3 text-left text-sm outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  kind === k ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent'
                )}
              >
                <span className="block font-medium">{k === 'worker' ? '工作者' : '隊長'}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {k === 'worker' ? '派一個任務就開一張卡，自己做完。' : '常駐的 master，替你拆任務、開 slave 卡並追進度。'}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <label className="block space-y-1.5">
        <span className={SECTION_LABEL}>名稱</span>
        <input className={fieldClass} value={name} maxLength={24} onChange={(e) => setName(e.target.value)} autoFocus />
        {nameTaken && <span className="block text-xs text-destructive">已經有叫這個名字的 Agent。</span>}
      </label>

      <div className="grid grid-cols-3 gap-3">
        <div className="space-y-1.5">
          <p className={SECTION_LABEL}>Agent CLI</p>
          <Select aria-label="Agent CLI" value={agentCli} onChange={(v) => { setAgentCli(v as AgentCliId); setModel('') }} options={cliOptions} />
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
            options={[{ value: '', label: '預設' }, ...EFFORTS.map((e) => ({ value: e, label: e }))]}
          />
        </div>
      </div>

      <div className="space-y-1.5">
        <p className={SECTION_LABEL}>預設專案（可留空，派工時再選）</p>
        <ProjectFolderPicker
          projectPath={projectPath}
          recentProjects={recentProjects}
          disabled={saving}
          onSelect={setProjectPath}
          onBrowse={() => void pickFolder().then((p) => { if (p) setProjectPath(p) })}
        />
        {projectPath && (
          <Button variant="link" size="sm" className="h-auto px-0" onClick={() => setProjectPath(null)}>清除預設專案</Button>
        )}
      </div>

      <div className="space-y-1.5">
        <p className={SECTION_LABEL}>同時任務上限{kind === 'captain' ? '（旗下 slave 同時在進行中的數量）' : ''}</p>
        <Select
          aria-label="同時任務上限"
          value={String(maxConcurrent)}
          onChange={(v) => setMaxConcurrent(Number(v))}
          options={[1, 2, 3, 4].map((n) => ({ value: String(n), label: String(n) }))}
          className="w-24"
        />
      </div>

      <div className="space-y-1.5">
        <p className={SECTION_LABEL}>形象</p>
        <div className="grid grid-cols-6 gap-2">
          {skin.avatars.map((a) => (
            <button
              key={a.id}
              type="button"
              title={a.label}
              aria-label={a.label}
              aria-pressed={avatar === a.id}
              onClick={() => setAvatar(a.id)}
              className={cn(
                'flex aspect-square items-center justify-center rounded-lg border p-1 outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                avatar === a.id ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent'
              )}
            >
              <img src={a.sprites.idle} alt="" className="size-full object-contain" draggable={false} />
            </button>
          ))}
          {uploaded && !skin.avatars.some((a) => a.id === uploaded.id) && (
            <button
              type="button"
              aria-pressed={avatar === uploaded.id}
              aria-label="剛上傳的圖片"
              onClick={() => setAvatar(uploaded.id)}
              className={cn(
                'flex aspect-square items-center justify-center rounded-lg border p-1 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                avatar === uploaded.id ? 'border-primary bg-primary/10' : 'border-border'
              )}
            >
              <img src={uploaded.url} alt="" className="size-full object-contain" draggable={false} />
            </button>
          )}
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            className="flex aspect-square flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-border text-xs text-muted-foreground outline-none transition-colors motion-reduce:transition-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
          >
            {uploading ? <Loader2 className="size-4 animate-spin" /> : <ImagePlus className="size-4" />}
            上傳圖片
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/webp,image/gif,image/svg+xml"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void upload(file)
          }}
        />
        {uploadError && <p role="alert" className="text-xs text-destructive">{uploadError}</p>}
        <p className="text-xs text-muted-foreground">PNG、WebP、GIF 或 SVG，單檔 512 KB 以內。上傳的圖會加進目前的造型（預設造型會先複製成「我的造型」）。</p>
      </div>
    </DialogShell>
  )
}
