import { X } from 'lucide-react'
import { useEffect, useState, type KeyboardEvent } from 'react'

import { LIMITS } from '../../../packages/agent-server/src/types'
import type { HabitatTheme } from '../../../packages/core/src/habitat-theme'
import { ProjectSelect } from '@/components/canvas/project-select'
import { DANGER, Field, FIELD, Problem, RunFields, Slider } from '@/components/habitat/parts'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/ui/hold-button'
import { Select } from '@/components/ui/select'
import { listRecentProjects } from '@/lib/api'
import { addStrengths, AGENT_COLORS, sameDraft, type AgentDraft } from '@/lib/habitat-view'
import type { RecentProjectEntry } from '@/lib/types'
import { agentServer } from '@/lib/use-agents'
import { habitat, useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

const TRAITS = [
  { key: 'energy', label: '活力', ends: ['慢條斯理', '停不下來'] },
  { key: 'warmth', label: '親和', ends: ['喜歡獨處', '黏著同伴'] },
  { key: 'rigor', label: '嚴謹', ends: ['隨性', '一絲不苟'] },
] as const satisfies readonly { key: string; label: string; ends: [string, string] }[]

function StrengthsField({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
  const [typed, setTyped] = useState('')
  const full = value.length >= LIMITS.strengths
  const add = () => {
    if (!typed.trim()) return
    onChange(addStrengths(value, typed, LIMITS))
    setTyped('')
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Enter' || event.key === ',' || event.key === '、' || event.key === '，') {
      event.preventDefault()
      add()
    } else if (event.key === 'Backspace' && !typed && value.length) onChange(value.slice(0, -1))
  }
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">專長</span>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((word) => (
            <li key={word} className="flex items-center rounded-sm border border-border pl-2 text-sm">
              {word}
              <button type="button" aria-label={`移除 ${word}`} onClick={() => onChange(value.filter((w) => w !== word))} className="rounded-sm p-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50">
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <input aria-label="新增專長" value={typed} disabled={full} placeholder={full ? `最多 ${LIMITS.strengths} 項` : '輸入後按 Enter，例如：除錯'} onChange={(event) => setTyped(event.target.value)} onKeyDown={onKeyDown} onBlur={add} className={FIELD} />
    </div>
  )
}

/** Everything about an agent its person decides; the same form makes a new one. */
export function AgentForm({ start, themeId, theme, onDraft, onSaved, onCancel, onDeleted }: {
  /** Read once, when the form opens. */
  start: AgentDraft
  themeId: string
  theme: Pick<HabitatTheme, 'name' | 'characters'> | null
  /** Every change, and null when nothing is unsaved: the scene shows it, and leaving asks first. */
  onDraft: (draft: AgentDraft | null) => void
  onSaved: (id: string) => void
  onCancel?: () => void
  onDeleted?: () => void
}) {
  const [saved, setSaved] = useState(start)
  const [draft, setDraft] = useState(start)
  const [recent, setRecent] = useState<RecentProjectEntry[]>([])
  const { busy, error, run } = useAction()
  const patch = (next: Partial<AgentDraft>) => setDraft((prev) => ({ ...prev, ...next }))
  const changed = !sameDraft(draft, saved)

  useEffect(() => { void listRecentProjects().then(setRecent, () => undefined) }, [])
  useEffect(() => onDraft(changed ? draft : null), [draft, changed, onDraft])
  useEffect(() => () => onDraft(null), [onDraft])

  const save = async () => {
    const next = { ...draft, name: draft.name.trim() }
    let id = ''
    const done = await run(async () => {
      const { characters, ...profile } = next
      id = (await agentServer().saveAgent(profile)).id
      if (JSON.stringify(characters) !== JSON.stringify(saved.characters)) await habitat().setCharacters(id, characters)
    })
    if (!done) return
    setDraft(next)
    setSaved(next)
    onDraft(null)
    onSaved(id)
  }

  const { [themeId]: character = '', ...elsewhere } = draft.characters
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        if (draft.name.trim() && !busy) void save()
      }}
    >
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <Field label="名字">
          <input value={draft.name} maxLength={LIMITS.name} onChange={(event) => patch({ name: event.target.value })} className={FIELD} />
        </Field>
        {theme && (
          <Field label={`在「${theme.name}」的角色`}>
            <Select
              aria-label="角色"
              value={character}
              onChange={(next) => patch({ characters: next ? { ...elsewhere, [themeId]: next } : elsewhere })}
              className={FIELD}
              options={[{ value: '', label: '自動分配' }, ...Object.entries(theme.characters).map(([value, { label }]) => ({ value, label }))]}
            />
          </Field>
        )}
        <div role="group" aria-label="代表色" className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">代表色</span>
          <div className="flex flex-wrap items-center gap-2">
            {AGENT_COLORS.map((color, i) => (
              <button
                key={color}
                type="button"
                aria-label={`顏色 ${i + 1}`}
                aria-pressed={draft.color === color}
                onClick={() => patch({ color })}
                className={cn('size-6 rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', draft.color === color && 'border-2 border-background ring-2 ring-foreground')}
                style={{ background: color }}
              />
            ))}
            <input type="color" aria-label="自訂顏色" title="自訂顏色" value={draft.color} onChange={(event) => patch({ color: event.target.value })} className="h-7 w-9 cursor-pointer rounded-sm border border-border bg-background p-0.5 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />
          </div>
        </div>
        <Field label="個性">
          <textarea rows={3} value={draft.personality} maxLength={LIMITS.personality} placeholder="它怎麼說話、怎麼做事、在意什麼" onChange={(event) => patch({ personality: event.target.value })} className={FIELD} />
        </Field>
        <div role="group" aria-label="性情" className="space-y-3">
          {TRAITS.map(({ key, label, ends }) => (
            <Slider key={key} label={label} ends={ends} value={draft.temperament[key]} onInput={(value) => patch({ temperament: { ...draft.temperament, [key]: value } })} />
          ))}
        </div>
        <StrengthsField value={draft.strengths} onChange={(strengths) => patch({ strengths })} />
        <Field label="固定指示" note="每次對話都會遵守">
          <textarea rows={3} value={draft.instructions} maxLength={LIMITS.instructions} placeholder="例如：回答用條列；改檔案前先問我" onChange={(event) => patch({ instructions: event.target.value })} className={FIELD} />
        </Field>
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">可以使用的資料夾</span>
          <div className="flex items-center gap-2">
            <ProjectSelect value={draft.projectPath ?? null} recent={recent} disabled={busy} label="可以使用的資料夾" placeholder="選擇資料夾" onChange={(projectPath) => patch({ projectPath })} />
            {draft.projectPath && <Button type="button" size="sm" variant="ghost" className="text-sm" onClick={() => patch({ projectPath: undefined })}>清除</Button>}
          </div>
          {draft.projectPath && <span className="break-all font-mono text-xs text-muted-foreground">{draft.projectPath}</span>}
          <span className="text-xs text-muted-foreground">可以選一個專案，或放了好幾個專案的上層資料夾。它能讀裡面的檔案，並替其中任何一個專案開工廠訂單，但不會直接修改。沒有選擇時，它只有自己的資料夾</span>
        </div>
        <RunFields value={draft} onChange={patch} />
        {draft.id && onDeleted && (
          <div className="flex flex-col gap-2 border-t border-border pt-4">
            <p className="text-sm text-muted-foreground">刪除會停止它的工作，並刪掉它的目標、對話和所有記憶，無法復原。</p>
            <HoldButton disabled={busy} title="按住以刪除" className={cn(DANGER, 'self-start')} onConfirm={() => void run(async () => { await agentServer().deleteAgent(draft.id!); await habitat().setCharacters(draft.id!, null) }).then((ok) => { if (ok) onDeleted() })}>按住刪除 {saved.name}</HoldButton>
          </div>
        )}
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        <Problem>{error}</Problem>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" className="text-sm" disabled={busy || !draft.name.trim() || (Boolean(draft.id) && !changed)}>{draft.id ? '儲存' : '建立'}</Button>
          {draft.id
            ? changed && <Button type="button" size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => setDraft(saved)}>復原變更</Button>
            : <Button type="button" size="sm" variant="ghost" className="text-sm" onClick={onCancel}>取消</Button>}
          {draft.id && !changed && <span className="text-xs text-muted-foreground">下一次回應時生效</span>}
        </div>
      </div>
    </form>
  )
}
