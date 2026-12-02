import { useEffect, useRef, useState } from 'react'
import { ImagePlus, Loader2, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { clearBackground, setBackground, setBackgroundVisibility } from '@/lib/api'
import { backgroundUrl } from '@/lib/glass/background'
import { cn } from '@/lib/utils'
import type { ResolvedAppearance } from '@/lib/types'

const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp']
const MAX_BYTES = 20 * 1024 * 1024

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''))
    reader.onerror = () => reject(reader.error ?? new Error('讀取檔案失敗'))
    reader.readAsDataURL(file)
  })
}

export function AppearanceSettingsSection({
  value,
  error,
  onError,
}: {
  value: ResolvedAppearance
  error: string | null
  onError: (message: string | null) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [visibility, setVisibility] = useState(value.visibility)
  const pending = useRef<number | null>(null)

  useEffect(() => {
    if (pending.current === null) setVisibility(value.visibility)
  }, [value.visibility])

  useEffect(() => () => {
    if (pending.current !== null) window.clearTimeout(pending.current)
  }, [])

  const upload = async (file: File | undefined) => {
    if (!file) return
    onError(null)
    if (!ACCEPTED.includes(file.type)) return onError('只接受 PNG、JPEG、WebP 圖檔')
    if (file.size > MAX_BYTES) return onError('圖檔超過 20 MB')
    setBusy(true)
    try {
      await setBackground({ mime: file.type, dataBase64: await readBase64(file) })
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    onError(null)
    setBusy(true)
    try {
      await clearBackground()
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const changeVisibility = (next: number) => {
    setVisibility(next)
    document.documentElement.style.setProperty('--glass-visibility', String(next / 100))
    if (pending.current !== null) window.clearTimeout(pending.current)
    pending.current = window.setTimeout(() => {
      pending.current = null
      void setBackgroundVisibility(next).catch((err) => onError(err instanceof Error ? err.message : String(err)))
    }, 250)
  }

  const url = backgroundUrl(value)

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">這一頁的改動會立即套用，不需要按「儲存設定」。</p>

      <section className="space-y-3">
        <h3 className="text-base font-medium">背景圖</h3>
        <div
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault()
            setDragging(false)
            void upload(event.dataTransfer.files[0])
          }}
          className={cn(
            'relative flex aspect-video w-full max-w-md items-center justify-center overflow-hidden rounded-md border border-dashed border-border bg-muted/30',
            dragging && 'border-primary bg-primary/10'
          )}
        >
          {url ? (
            <img src={url} alt="目前的背景圖" className="absolute inset-0 size-full object-cover" />
          ) : (
            <div aria-hidden className="glass-default-backdrop absolute inset-0" />
          )}
          <span className="relative rounded-sm bg-background/70 px-2 py-1 text-sm text-muted-foreground backdrop-blur-sm">
            {busy ? '處理中…' : url ? '拖放新圖片即可替換' : '使用內建漸層 · 拖放圖片到這裡'}
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => inputRef.current?.click()}>
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <ImagePlus className="size-3.5" />}
            {url ? '更換圖片' : '上傳圖片'}
          </Button>
          {url && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void remove()}>
              <Trash2 className="size-3.5" />
              移除背景
            </Button>
          )}
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED.join(',')}
            className="hidden"
            onChange={(event) => {
              void upload(event.target.files?.[0])
              event.target.value = ''
            }}
          />
        </div>
        <p className="text-sm text-muted-foreground">PNG、JPEG 或 WebP，最大 20 MB。圖片存在本機的 VibeFlow 資料目錄。</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between">
          <label htmlFor="glass-visibility" className="text-base font-medium">背景可見度</label>
          <span className="text-sm tabular-nums text-muted-foreground">{visibility}</span>
        </div>
        <input
          id="glass-visibility"
          type="range"
          min={0}
          max={100}
          value={visibility}
          onChange={(event) => changeVisibility(Number(event.target.value))}
          className="w-full max-w-md accent-primary"
        />
        <p className="text-sm text-muted-foreground">越高越能透過玻璃看見背景；文字始終保有最低對比。</p>
      </section>
    </div>
  )
}
