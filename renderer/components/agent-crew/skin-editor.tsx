import { ImagePlus, Loader2, Plus, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { IconButton } from '@/components/ui/icon-button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { clearSkinSlot, getSkinSlots, onSkinsChanged, removeSkinAvatar, uploadSkinAsset } from '@/lib/api'
import type { ResolvedSkin, SkinEditResult, SkinSlots, SkinState } from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage } from './crew-parts'
import { readImageFile } from './read-image'

const STATES: SkinState[] = ['idle', 'working', 'waiting', 'stopped', 'error']

/**
 * Upload images into the active skin (D7): one cell per avatar × state, plus
 * the scene background. The first edit of the built-in default copies it into
 * 「我的造型」 and applies that copy (D10). Words, colours and layout are not
 * edited here: those stay with skin.json and the Agent (spec「本次不包含」).
 */
export function SkinEditor({ skin, onClose }: { skin: ResolvedSkin; onClose: () => void }) {
  const [slots, setSlots] = useState<SkinSlots | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [forked, setForked] = useState<string | null>(null)
  const [target, setTarget] = useState<string | null>(skin.name)
  const pending = useRef<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  const reload = useCallback(() => {
    void getSkinSlots(target).then(setSlots).catch(() => setSlots(null))
  }, [target])
  useEffect(() => { reload() }, [reload])
  useEffect(() => onSkinsChanged(reload), [reload])

  const after = (slot: string, result: SkinEditResult | null) => {
    setErrors((prev) => { const next = { ...prev }; delete next[slot]; return next })
    if (result?.forked) setForked(result.skin)
    if (result) setTarget(result.skin)
  }

  async function upload(slot: string, file: File) {
    setBusy(slot)
    try {
      const { dataBase64 } = await readImageFile(file)
      after(slot, await uploadSkinAsset({ skin: target ?? undefined, slot, fileName: file.name, dataBase64 }))
    } catch (e) {
      setErrors((prev) => ({ ...prev, [slot]: errorMessage(e) }))
    } finally {
      setBusy(null)
    }
  }

  async function clear(slot: string) {
    setBusy(slot)
    try {
      after(slot, await clearSkinSlot({ skin: target ?? undefined, slot }))
    } catch (e) {
      setErrors((prev) => ({ ...prev, [slot]: errorMessage(e) }))
    } finally {
      setBusy(null)
    }
  }

  async function removeAvatar(avatarId: string) {
    const slot = `avatar:${avatarId}`
    setBusy(slot)
    try {
      after(slot, await removeSkinAvatar({ skin: target ?? undefined, avatarId }))
    } catch (e) {
      setErrors((prev) => ({ ...prev, [slot]: errorMessage(e) }))
    } finally {
      setBusy(null)
    }
  }

  const pick = (slot: string) => {
    pending.current = slot
    fileRef.current?.click()
  }

  // The default has no folder: show its resolved images until the first edit copies it.
  const avatars = slots?.avatars ?? skin.avatars.map((a) => ({ id: a.id, label: a.label, sprites: a.sprites as Partial<Record<SkinState, string>> }))
  const background = slots ? slots.background : skin.scene.background

  return (
    <DialogShell
      title="編輯造型圖片"
      description={target ? `造型：${target}` : '目前是內建預設造型；第一次上傳會先複製成「我的造型」。'}
      showHeader
      motionVariant="drawer"
      onClose={onClose}
      contentClassName="max-w-3xl"
      bodyClassName="space-y-5"
      footer={<div className="flex justify-end"><Button variant="ghost" onClick={onClose}>完成</Button></div>}
    >
      {forked && (
        <p role="status" className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
          已建立「我的造型」（{forked}）並套用；預設造型保持不變。
        </p>
      )}
      <input
        ref={fileRef}
        type="file"
        accept="image/png,image/webp,image/gif,image/svg+xml"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          const slot = pending.current
          e.target.value = ''
          if (file && slot) void upload(slot, file)
        }}
      />
      <div className="space-y-2">
        <div className="grid grid-cols-[8rem_repeat(5,minmax(0,1fr))_2rem] items-end gap-2">
          <span />
          {STATES.map((s) => (
            <span key={s} className={cn(SECTION_LABEL, 'text-center normal-case')}>{skin.states[s].label}</span>
          ))}
          <span />
        </div>
        {avatars.map((a) => (
          <div key={a.id} className="space-y-1">
            <div className="grid grid-cols-[8rem_repeat(5,minmax(0,1fr))_2rem] items-center gap-2">
              <span className="truncate text-sm" title={a.label}>{a.label}</span>
              {STATES.map((s) => {
                const slot = `avatar:${a.id}:${s}`
                return (
                  <SlotCell
                    key={s}
                    label={`${a.label}・${skin.states[s].label}`}
                    image={a.sprites[s]}
                    fallback={s !== 'idle' ? a.sprites.idle : undefined}
                    busy={busy === slot}
                    error={errors[slot]}
                    onPick={() => pick(slot)}
                    onFile={(file) => void upload(slot, file)}
                    onClear={s !== 'idle' && a.sprites[s] ? () => void clear(slot) : undefined}
                  />
                )
              })}
              <IconButton
                aria-label={`移除形象 ${a.label}`}
                tone="danger"
                disabled={avatars.length <= 1 || busy !== null}
                onClick={() => void removeAvatar(a.id)}
              >
                <Trash2 className="size-4" />
              </IconButton>
            </div>
            {errors[`avatar:${a.id}`] && <p role="alert" className="text-xs text-destructive">{errors[`avatar:${a.id}`]}</p>}
            {STATES.some((s) => errors[`avatar:${a.id}:${s}`]) && (
              <ul className="space-y-0.5">
                {STATES.filter((s) => errors[`avatar:${a.id}:${s}`]).map((s) => (
                  <li key={s} role="alert" className="text-xs text-destructive">{skin.states[s].label}：{errors[`avatar:${a.id}:${s}`]}</li>
                ))}
              </ul>
            )}
          </div>
        ))}
        <Button variant="outline" size="sm" disabled={busy !== null || avatars.length >= 12} onClick={() => pick('avatar:new:idle')}>
          {busy === 'avatar:new:idle' ? <Loader2 className="animate-spin" /> : <Plus />}
          新增形象（上傳閒置圖）
        </Button>
        {errors['avatar:new:idle'] && <p role="alert" className="text-xs text-destructive">{errors['avatar:new:idle']}</p>}
      </div>

      <div className="space-y-2">
        <p className={SECTION_LABEL}>場景背景</p>
        <div className="w-64">
          <SlotCell
            label="場景背景"
            image={background}
            wide
            busy={busy === 'background'}
            error={errors.background}
            onPick={() => pick('background')}
            onFile={(file) => void upload('background', file)}
            onClear={background ? () => void clear('background') : undefined}
          />
        </div>
        {errors.background && <p role="alert" className="text-xs text-destructive">{errors.background}</p>}
      </div>
      <p className="text-xs text-muted-foreground">
        點格子選檔、把圖拖進格子，或選取格子後貼上。PNG、WebP、GIF、SVG，單檔 512 KB 以內，整份造型 5 MB 以內；圖片原樣使用，不裁切。
      </p>
    </DialogShell>
  )
}

function SlotCell({
  label,
  image,
  fallback,
  wide,
  busy,
  error,
  onPick,
  onFile,
  onClear,
}: {
  label: string
  image?: string
  fallback?: string
  wide?: boolean
  busy: boolean
  error?: string
  onPick: () => void
  onFile: (file: File) => void
  onClear?: () => void
}) {
  const [over, setOver] = useState(false)
  const shown = image ?? fallback
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`上傳：${label}`}
        title={error ?? label}
        onClick={onPick}
        onDragOver={(e) => { e.preventDefault(); setOver(true) }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          const file = e.dataTransfer.files[0]
          if (file) onFile(file)
        }}
        onPaste={(e) => {
          const file = e.clipboardData.files[0]
          if (file) { e.preventDefault(); onFile(file) }
        }}
        className={cn(
          'flex w-full items-center justify-center overflow-hidden rounded-md border bg-muted/30 outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50',
          wide ? 'aspect-video' : 'aspect-square',
          over ? 'border-primary bg-primary/10' : error ? 'border-destructive' : 'border-border hover:bg-accent'
        )}
      >
        {busy ? (
          <Loader2 className="size-4 animate-spin text-muted-foreground" />
        ) : shown ? (
          <img src={shown} alt="" draggable={false} className={cn('size-full object-contain p-1', !image && 'opacity-35')} />
        ) : (
          <ImagePlus className="size-4 text-muted-foreground" />
        )}
      </button>
      {onClear && !busy && (
        <IconButton aria-label={`清除：${label}`} onClick={onClear} className="absolute -right-1.5 -top-1.5 bg-background p-0.5">
          <X className="size-3" />
        </IconButton>
      )}
    </div>
  )
}
