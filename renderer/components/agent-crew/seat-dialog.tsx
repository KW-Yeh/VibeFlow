import { ImagePlus, Loader2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { Select } from '@/components/ui/select'
import { SEAT_LIMIT_MAX, SEAT_LIMIT_MIN } from '@/lib/agent-crew'
import { createAgent, getMemberProfile, listLibrary, updateAgent, uploadSkinAsset } from '@/lib/api'
import type { AgentSeat, LibraryEntry, ResolvedSkin } from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage } from './crew-parts'
import { readImageFile } from './read-image'

const INSTRUCTIONS_WARN = 4000

/** New or edit member: what only the person sets (agent-team D4). Experience and skills live in its panel. */
export function SeatDialog({
  seat,
  seats,
  skin,
  onClose,
}: {
  /** null = a new member. */
  seat: AgentSeat | null
  seats: AgentSeat[]
  skin: ResolvedSkin
  onClose: () => void
}) {
  const editing = seat !== null
  const [name, setName] = useState(seat?.name ?? '')
  const [instructions, setInstructions] = useState('')
  const [loaded, setLoaded] = useState(!editing)
  const [library, setLibrary] = useState<LibraryEntry[]>([])
  const [librarySkills, setLibrarySkills] = useState<string[]>(seat?.librarySkills ?? [])
  const [avatar, setAvatar] = useState<string | null>(seat?.avatar ?? skin.avatars[seats.length % skin.avatars.length]?.id ?? null)
  const [maxConcurrent, setMaxConcurrent] = useState<number>(seat?.maxConcurrent ?? 1)
  const [saving, setSaving] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [uploadError, setUploadError] = useState<string | null>(null)
  const [uploaded, setUploaded] = useState<{ id: string; url: string } | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => { void listLibrary().then((list) => setLibrary(list.filter((e) => e.kind === 'skill'))) }, [])
  useEffect(() => {
    if (!seat) return
    let live = true
    void getMemberProfile(seat.id)
      .then((p) => { if (live && p) setInstructions(p.instructions) })
      .catch((e) => { if (live) setError(errorMessage(e)) })
      .finally(() => { if (live) setLoaded(true) })
    return () => { live = false }
  }, [seat])

  // The new member reaches `seats` (state:changed) before create returns, and the dialog stays mounted through its exit
  // animation; saving stays true from submit to unmount so the check never flags the member against itself.
  const nameTaken = useMemo(
    () => !saving && seats.some((s) => s.id !== seat?.id && s.name.trim().toLowerCase() === name.trim().toLowerCase()),
    [seats, seat, name, saving]
  )
  const missing = librarySkills.filter((n) => library.length > 0 && !library.some((e) => e.name === n))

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
    const input = { name: name.trim(), avatar, maxConcurrent, librarySkills, instructions }
    try {
      if (seat) await updateAgent({ ...input, agentId: seat.id })
      else await createAgent(input)
      onClose()
    } catch (e) {
      setError(errorMessage(e))
      setSaving(false)
    }
  }

  const toggleSkill = (skillName: string) =>
    setLibrarySkills((prev) => (prev.includes(skillName) ? prev.filter((n) => n !== skillName) : [...prev, skillName]))

  return (
    <DialogShell
      title={editing ? `編輯 ${seat.name}` : '新增成員'}
      showHeader
      saving={saving}
      onClose={onClose}
      contentClassName="max-w-xl"
      bodyClassName="space-y-4"
      footer={
        <div className="flex items-center justify-end gap-2">
          {error && <p role="alert" className="mr-auto text-sm text-destructive">{error}</p>}
          <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void submit()} disabled={saving || !loaded || !name.trim() || nameTaken}>
            {saving && <Loader2 className="animate-spin" />}
            {editing ? '儲存' : '新增'}
          </Button>
        </div>
      }
    >
      <label className="block space-y-1.5">
        <span className={SECTION_LABEL}>名稱</span>
        <input className={fieldClass} value={name} maxLength={24} onChange={(e) => setName(e.target.value)} autoFocus />
        {nameTaken && <span className="block text-xs text-destructive">已經有叫這個名字的成員。</span>}
      </label>

      <label className="block space-y-1.5">
        <span className={SECTION_LABEL}>指示</span>
        <textarea
          className={cn(fieldClass, 'h-auto min-h-28 py-2')}
          value={instructions}
          disabled={!loaded}
          placeholder="這個成員負責什麼、一定要遵守什麼。例：只改 packages/core，測試用 makeRepo。"
          onChange={(e) => setInstructions(e.target.value)}
        />
        <span className="block text-xs text-muted-foreground">
          只有你能改，優先於覆盤學到的經驗。每張派給它的卡片都會帶著。
          {instructions.length > INSTRUCTIONS_WARN && <span className="text-warning"> 已超過 {INSTRUCTIONS_WARN} 字，會佔掉不少上下文。</span>}
        </span>
      </label>

      <div className="space-y-1.5">
        <p className={SECTION_LABEL}>同時任務上限</p>
        <Select
          aria-label="同時任務上限"
          value={String(maxConcurrent)}
          onChange={(v) => setMaxConcurrent(Number(v))}
          options={Array.from({ length: SEAT_LIMIT_MAX - SEAT_LIMIT_MIN + 1 }, (_, i) => String(SEAT_LIMIT_MIN + i)).map((n) => ({ value: n, label: n }))}
          className="w-24"
        />
      </div>

      <div className="space-y-1.5">
        <p className={SECTION_LABEL}>Library skill</p>
        {library.length === 0 && missing.length === 0 ? (
          <p className="text-xs text-muted-foreground">Library 裡還沒有 skill。</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {[...library.map((e) => e.name), ...missing].map((skillName) => (
              <button
                key={skillName}
                type="button"
                aria-pressed={librarySkills.includes(skillName)}
                onClick={() => toggleSkill(skillName)}
                className={cn(
                  'h-7 rounded-full border px-3 text-xs outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
                  librarySkills.includes(skillName) ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
                  missing.includes(skillName) && 'line-through'
                )}
                title={missing.includes(skillName) ? '這台的 Library 沒有這個 skill，啟動時略過' : undefined}
              >
                {skillName}
              </button>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">勾選的 skill 跟著這個成員的卡片走，就算 Library 沒有對所有卡片啟用。</p>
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
