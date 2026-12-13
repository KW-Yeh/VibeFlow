import { Loader2, Paperclip, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { IconButton } from '@/components/ui/icon-button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { Select } from '@/components/ui/select'
import { listSkins, restyleAgents } from '@/lib/api'
import { filesToAttachmentInputs } from '@/lib/file-attachments'
import type { AgentSeat, AttachmentInput, SkinListEntry } from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage } from './crew-parts'

const NEW = '__new__'

/**
 * 「調整風格」(D8): a skin card for an Agent to edit a skin folder and apply it.
 * The executor is a worker with a free slot, or a temporary Agent that belongs
 * to no seat (D11).
 */
export function RestyleDialog({
  activeSkin,
  freeWorkers,
  onCreated,
  onClose,
}: {
  activeSkin: string | null
  freeWorkers: AgentSeat[]
  onCreated: (taskId: string) => void
  onClose: () => void
}) {
  const [description, setDescription] = useState('')
  const [skins, setSkins] = useState<SkinListEntry[]>([])
  const [target, setTarget] = useState<string>(activeSkin ?? NEW)
  const [newName, setNewName] = useState('my-style')
  const [executor, setExecutor] = useState<string>('')
  const [attachments, setAttachments] = useState<AttachmentInput[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => { void listSkins().then(setSkins) }, [])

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
      const result = await restyleAgents({
        description: description.trim(),
        skin: target === NEW ? { new: newName.trim() } : target,
        agentId: executor || null,
        attachments: attachments.length ? attachments : undefined,
      })
      if (result?.task) onCreated(result.task.id)
      onClose()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setSaving(false)
    }
  }

  const skinOptions = [
    ...skins.map((s) => ({ value: s.name, label: s.ok ? (s.title ? `${s.title}（${s.name}）` : s.name) : `${s.name}（無效）` })),
    { value: NEW, label: '新造型…' },
  ]
  const nameOk = /^[a-z0-9-]{1,32}$/.test(newName.trim())

  return (
    <DialogShell
      title="請 Agent 調整風格"
      description="會開一張「造型卡」，由 Agent 在造型資料夾裡修改並套用；完成後頁面會自動換上。"
      showHeader
      saving={saving}
      onClose={onClose}
      contentClassName="max-w-xl"
      bodyClassName="space-y-4"
      footer={
        <div className="flex items-center justify-end gap-2">
          {error && <p role="alert" className="mr-auto text-sm text-destructive">{error}</p>}
          <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void submit()} disabled={saving || !description.trim() || (target === NEW && !nameOk)}>
            {saving && <Loader2 className="animate-spin" />}
            開始
          </Button>
        </div>
      }
    >
      <label className="block space-y-1.5">
        <span className={SECTION_LABEL}>想要的風格</span>
        <textarea
          className={cn(fieldClass, 'min-h-28 resize-y')}
          value={description}
          placeholder="例如：一群在草地上的綿羊，工作中時低頭吃草，等你時抬頭咩咩叫"
          onChange={(e) => setDescription(e.target.value)}
          onPaste={(e) => {
            if (e.clipboardData.files.length) {
              e.preventDefault()
              void addFiles(e.clipboardData.files)
            }
          }}
          autoFocus
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <p className={SECTION_LABEL}>修改哪一份造型</p>
          <Select aria-label="造型" value={target} onChange={setTarget} options={skinOptions} />
          {target === NEW && (
            <>
              <input className={fieldClass} value={newName} aria-label="新造型名稱" onChange={(e) => setNewName(e.target.value)} />
              {!nameOk && <p className="text-xs text-destructive">只能用小寫英數字與 -，最多 32 字。</p>}
            </>
          )}
        </div>
        <div className="space-y-1.5">
          <p className={SECTION_LABEL}>交給誰做</p>
          <Select
            aria-label="執行者"
            value={executor}
            onChange={setExecutor}
            options={[{ value: '', label: '臨時 Agent（不佔席位）' }, ...freeWorkers.map((s) => ({ value: s.id, label: s.name }))]}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <div className="flex items-center gap-2">
          <p className={SECTION_LABEL}>參考圖片</p>
          <Button variant="ghost" size="sm" onClick={() => fileRef.current?.click()}>
            <Paperclip />
            加入圖片
          </Button>
        </div>
        <input
          ref={fileRef}
          type="file"
          multiple
          accept="image/*"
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
