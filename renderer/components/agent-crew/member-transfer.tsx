import { FileUp, Loader2 } from 'lucide-react'
import { useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { exportMembers, importMembers, previewMemberImport } from '@/lib/api'
import type { AgentSeat, MemberPreview } from '@/lib/types'
import { cn } from '@/lib/utils'

import { errorMessage } from './crew-parts'

/** Save a member pack (agent-team D9) through the browser's download. */
export async function downloadMembers(input: { agentIds: string[] } | { all: true }, label: string): Promise<void> {
  const result = await exportMembers(input)
  if (!result) return
  const url = URL.createObjectURL(new Blob([result.text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${label.replace(/[\\/:*?"<>|]+/g, '-')}.vibeflow-agents.json`
  a.click()
  URL.revokeObjectURL(url)
}

interface Pick {
  include: boolean
  name: string
  replace: boolean
}

/** 匯入成員: read a pack, show everything in it, and add only what the person confirms (AC-10). */
export function MemberImportDialog({
  seats,
  maxSeats,
  onImported,
  onClose,
}: {
  seats: AgentSeat[]
  maxSeats: number
  onImported: (names: string[]) => void
  onClose: () => void
}) {
  const [text, setText] = useState<string | null>(null)
  const [fileName, setFileName] = useState('')
  const [previews, setPreviews] = useState<MemberPreview[] | null>(null)
  const [picks, setPicks] = useState<Pick[]>([])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)

  async function read(file: File) {
    setError(null)
    setPreviews(null)
    setFileName(file.name)
    try {
      const content = await file.text()
      const list = await previewMemberImport(content)
      if (!list) return
      setText(content)
      setPreviews(list)
      setPicks(list.map((p) => ({ include: true, name: p.suggestedName, replace: false })))
    } catch (e) {
      setText(null)
      setError(errorMessage(e))
    }
  }

  const added = picks.filter((p) => p.include && !p.replace).length
  const tooMany = !saving && seats.length + added > maxSeats
  const chosen = picks.filter((p) => p.include).length

  async function submit() {
    if (!text || !previews) return
    setError(null)
    setSaving(true)
    try {
      const result = await importMembers({
        text,
        picks: previews.flatMap((p, i) => {
          const pick = picks[i]
          if (!pick.include) return []
          return [{ index: p.index, name: pick.replace && p.sameNameId ? p.name : pick.name.trim(), ...(pick.replace && p.sameNameId ? { replaceId: p.sameNameId } : {}) }]
        }),
      })
      if (result) onImported(picks.filter((p) => p.include).map((p) => p.name))
      onClose()
    } catch (e) {
      setError(errorMessage(e))
      setSaving(false)
    }
  }

  const update = (i: number, patch: Partial<Pick>) => setPicks((prev) => prev.map((p, j) => (j === i ? { ...p, ...patch } : p)))

  return (
    <DialogShell
      title="匯入成員"
      description="讀取成員包，先看清楚內容再決定要不要加入。"
      showHeader
      saving={saving}
      onClose={onClose}
      contentClassName="max-w-xl"
      bodyClassName="space-y-4"
      footer={
        <div className="flex items-center justify-end gap-2">
          {error && <p role="alert" className="mr-auto text-sm text-destructive">{error}</p>}
          <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void submit()} disabled={saving || !previews || chosen === 0 || tooMany}>
            {saving && <Loader2 className="animate-spin" />}
            確認匯入{chosen ? ` ${chosen} 個` : ''}
          </Button>
        </div>
      }
    >
      <div className="flex items-center gap-2">
        <Button variant="outline" onClick={() => fileRef.current?.click()}><FileUp />選擇成員包</Button>
        <span className="min-w-0 truncate text-sm text-muted-foreground">{fileName || '.vibeflow-agents.json'}</span>
        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          className="hidden"
          aria-label="成員包檔案"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) void read(file)
          }}
        />
      </div>

      {previews && (
        <>
          <p role="note" className="rounded-md bg-warning/15 px-3 py-2 text-sm text-warning">
            匯入的指示與經驗會成為這些成員每張卡片的系統 prompt，skill 也會跟著卡片執行。只匯入你信任的來源。
          </p>
          <ul className="space-y-3">
            {previews.map((p, i) => {
              const pick = picks[i]
              const nameTaken = !saving && !pick.replace && seats.some((s) => s.name.trim().toLowerCase() === pick.name.trim().toLowerCase())
              return (
                <li key={p.index} className={cn('space-y-2 rounded-lg border border-border p-3', !pick.include && 'opacity-60')}>
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" checked={pick.include} onChange={(e) => update(i, { include: e.target.checked })} />
                    {p.name}
                    <span className="text-xs font-normal text-muted-foreground">· {p.versions} 個版本</span>
                  </label>
                  {pick.include && (
                    <>
                      {p.sameNameId && (
                        <div role="radiogroup" aria-label={`${p.name} 的匯入方式`} className="flex flex-wrap gap-3 text-xs">
                          <label className="flex items-center gap-1.5">
                            <input type="radio" checked={!pick.replace} onChange={() => update(i, { replace: false })} />
                            另外加入
                          </label>
                          <label className="flex items-center gap-1.5">
                            <input type="radio" checked={pick.replace} onChange={() => update(i, { replace: true })} />
                            覆蓋這裡的「{p.name}」
                          </label>
                        </div>
                      )}
                      {!pick.replace && (
                        <label className="block space-y-1">
                          <span className={SECTION_LABEL}>加入後的名稱</span>
                          <input className={fieldClass} value={pick.name} maxLength={24} onChange={(e) => update(i, { name: e.target.value })} />
                          {nameTaken && <span className="block text-xs text-destructive">已經有叫這個名字的成員。</span>}
                        </label>
                      )}
                      <Preview label="指示" text={p.instructions} />
                      <Preview label="經驗" text={p.experience} />
                      {p.skills.length > 0 && (
                        <p className="text-xs">
                          <span className="text-muted-foreground">skill：</span>
                          {p.skills.map((s, k) => (
                            <span key={s.name}>
                              {k > 0 && '、'}
                              {s.name}
                              {s.hasScripts && <span className="text-warning">（含腳本）</span>}
                            </span>
                          ))}
                        </p>
                      )}
                      {p.guards.length > 0 && (
                        <div className="space-y-0.5 text-xs">
                          <span className="text-muted-foreground">守則（{p.guards.length}）：</span>
                          <ul className="list-disc space-y-0.5 pl-4">
                            {p.guards.map((g, k) => (
                              <li key={k}>{g.type === 'command' ? `指令含「${g.match}」` : `skill ${g.match}`}<span className="text-muted-foreground">：{g.reason}</span></li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {p.missingLibrarySkills.length > 0 && (
                        <p className="text-xs text-muted-foreground">這台的 Library 沒有：{p.missingLibrarySkills.join('、')}（啟動時略過）</p>
                      )}
                    </>
                  )}
                </li>
              )
            })}
          </ul>
          {tooMany && <p role="alert" className="text-sm text-destructive">最多 {maxSeats} 個成員：目前 {seats.length} 個，最多再加入 {Math.max(0, maxSeats - seats.length)} 個。</p>}
        </>
      )}
    </DialogShell>
  )
}

function Preview({ label, text }: { label: string; text: string }) {
  return (
    <div className="space-y-0.5">
      <p className={SECTION_LABEL}>{label}</p>
      <p className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted/40 px-2.5 py-1.5 text-xs">{text.trim() || '（無）'}</p>
    </div>
  )
}
