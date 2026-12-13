import { Check, ChevronDown, ImageIcon, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { applySkin, listSkins } from '@/lib/api'
import type { ActiveSkin, SkinListEntry } from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage } from './crew-parts'

/** 「造型：…」: switch skins, go back to the default, or open the image editor. */
export function SkinMenu({ active, onEdit, onError }: { active: ActiveSkin; onEdit: () => void; onError: (text: string) => void }) {
  const [open, setOpen] = useState(false)
  const [skins, setSkins] = useState<SkinListEntry[]>([])
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    void listSkins().then(setSkins)
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const current = active.error ? null : active.skin.name
  const pick = (name: string | null) => {
    setOpen(false)
    void applySkin(name).catch((e) => onError(errorMessage(e)))
  }

  return (
    <div ref={ref} className="relative">
      <Button variant="outline" size="sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        造型：{current ?? '預設'}
        <ChevronDown />
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-20 mt-1 w-64 space-y-0.5 rounded-lg border border-border bg-popover p-1 shadow-lg">
          <button type="button" role="menuitem" onClick={() => pick(null)} className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50">
            <Check className={cn('size-4', current ? 'invisible' : '')} />
            預設
          </button>
          {skins.map((s) => (
            <button
              key={s.name}
              type="button"
              role="menuitem"
              disabled={!s.ok}
              title={s.ok ? undefined : s.error}
              onClick={() => pick(s.name)}
              className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50"
            >
              <Check className={cn('size-4 shrink-0', current === s.name ? '' : 'invisible')} />
              <span className="min-w-0 flex-1 truncate">{s.title ?? s.name}</span>
              {!s.ok && <span className="shrink-0 text-xs text-destructive">無效</span>}
            </button>
          ))}
          <div className="my-1 border-t border-border" />
          <button type="button" role="menuitem" onClick={() => { setOpen(false); onEdit() }} className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50">
            <ImageIcon className="size-4" />
            編輯圖片…
          </button>
          {current && (
            <button type="button" role="menuitem" onClick={() => pick(null)} className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50">
              <RotateCcw className="size-4" />
              還原預設造型
            </button>
          )}
        </div>
      )}
    </div>
  )
}
