import { Check, TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'

import { HABITAT_LIMITS, type HabitatSnapshot, type HabitatThemeEntry } from '../../../packages/core/src/habitat'
import { DANGER, Field, FIELD, Problem, RunFields, Status, TellBox, type RunChoice } from '@/components/habitat/parts'
import { Button } from '@/components/ui/button'
import { HoldButton } from '@/components/ui/hold-button'
import { Select } from '@/components/ui/select'
import type { LightWork } from '@/lib/habitat-bake'
import type { Pace } from '@/lib/habitat/contract'
import { habitat, useAction } from '@/lib/use-habitat'
import { cn } from '@/lib/utils'

/** The agent behind a theme the person had made: what it is doing, and a place to ask for changes. */
function Designer({ theme, onTerminal }: { theme: HabitatThemeEntry; onTerminal: () => void }) {
  const { busy, error, run } = useAction()
  const { designer, problems, missing } = theme
  const awake = designer !== undefined && designer.status !== 'asleep'
  return (
    <div className="space-y-3 border-t border-border/70 px-3 py-3">
      {designer && (
        <>
          <div className="flex items-center gap-2 text-sm">
            <span>設計者</span>
            <Status status={designer.status} />
            <span className="flex-1" />
            {awake && <Button size="sm" variant="ghost" className="text-sm" onClick={onTerminal}>終端機</Button>}
            {awake && <Button size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={() => void run(() => habitat().stopDesigner(theme.id))}>停止</Button>}
          </div>
          {designer.status === 'waiting' && <p className="text-xs text-warning">它在等你回答，請打開終端機。</p>}
          <TellBox of={`theme-${theme.id}`} label={`告訴設計者要改什麼`} placeholder="還要改什麼？例如：天色再暗一點" busy={busy} onSend={(text) => run(() => habitat().tellDesigner(theme.id, text))} />
        </>
      )}
      <Problem>{error}</Problem>
      {missing.length > 0 && <p className="text-xs leading-5 text-warning">素材庫裡沒有 {missing.join('、')}，場景裡先用方塊代替。請設計者換成別的，或把素材加回來。</p>}
      {problems.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer rounded-sm text-warning outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            <TriangleAlert aria-hidden="true" className="mr-1.5 inline size-3.5 align-[-2px]" />theme.json 有 {problems.length} 個問題，畫面停在上一個可用的版本
          </summary>
          <ul className="mt-2 space-y-1.5 text-xs">
            {problems.map((problem, i) => (
              <li key={i} className="break-words"><code className="text-foreground">{problem.path}</code> <span className="text-muted-foreground">{problem.message}</span></li>
            ))}
          </ul>
        </details>
      )}
      <HoldButton disabled={busy} title="按住以刪除這個主題和它的設計者對話" className={DANGER} onConfirm={() => void run(() => habitat().deleteTheme(theme.id))}>按住刪除主題</HoldButton>
    </div>
  )
}

interface Light {
  baked: boolean
  onBaked: (on: boolean) => void
  pace: Pace | null
  /** What is being worked out for a theme of the person's. */
  work: LightWork
  /** The version in use is the quick first one. */
  rough: boolean
}

function workText(work: LightWork, rough: boolean): string | null {
  if (work.state === 'none') return null
  if (work.state === 'failed') return `沒辦法在背景計算光影：${work.reason}。${rough ? '先用粗略的版本。' : '場景照常即時計算。'}`
  if (work.state === 'waiting') return '主題停止修改後，會在背景計算它的光影。'
  if (work.done >= 1) return '光影算好了，正在換上。'
  const left = work.left === null ? '' : `，大約還要 ${Math.max(1, Math.round(work.left / 60_000))} 分鐘`
  return `${rough ? '已經換上粗略的版本，正在背景計算細緻的' : '正在背景計算這個主題的光影'}：${Math.floor(work.done * 100)}%${left}。算好會自動換上，離開這一頁也會繼續。`
}

/** Still a trial (docs/features/habitat-baking): the same scene with its light worked out beforehand or live, and what each costs here. */
function BakedLight({ baked, onBaked, pace, work, rough }: Light) {
  const doing = workText(work, rough)
  return (
    <div className="space-y-2 border-t border-border/70 px-3 py-3">
      <label className="flex cursor-pointer items-center gap-2 text-sm">
        <input type="checkbox" checked={baked} onChange={(event) => onBaked(event.target.checked)} className="size-4 accent-primary outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50" />
        使用預先算好的光影（試驗）
      </label>
      <p className="text-xs leading-5 text-muted-foreground">關掉再打開可以比較畫面與速度。</p>
      {doing && <p data-habitat-light-work={work.state} className="text-xs leading-5 text-muted-foreground">{doing}</p>}
      <dl data-habitat-pace className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs tabular-nums">
        <dt className="text-muted-foreground">顯示卡每幀</dt><dd>{!pace ? '測量中…' : pace.gpu === null ? '這個瀏覽器不提供' : `${pace.gpu.toFixed(1)} 毫秒`}</dd>
        <dt className="text-muted-foreground">畫面更新</dt><dd>{pace ? `每秒 ${Math.round(1000 / pace.frame)} 幀` : '測量中…'}</dd>
        <dt className="text-muted-foreground">解析度</dt><dd>{pace ? `${Math.round(pace.scale * 100)}%` : '測量中…'}</dd>
      </dl>
    </div>
  )
}

/** Every theme; the chosen one opens to its designer. `light` when the one on screen has light worked out beforehand. */
export function ThemeList({ state, light, onNew, onTerminal }: { state: HabitatSnapshot; light: Light | null; onNew: () => void; onTerminal: (themeId: string) => void }) {
  const { busy, error, run } = useAction()
  const full = state.themes.length >= HABITAT_LIMITS.themes
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto px-4 py-4">
        {state.themes.map((theme) => {
          const chosen = theme.id === state.activeTheme
          return (
            <li key={theme.id} className={cn('rounded-md border', chosen ? 'border-primary' : 'border-border')}>
              <button
                type="button"
                aria-pressed={chosen}
                disabled={busy}
                onClick={() => { if (!chosen) void run(() => habitat().selectTheme(theme.id)) }}
                className="flex w-full items-start gap-2 rounded-md px-3 py-2.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-reduce:transition-none"
              >
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="flex items-center gap-2 text-sm font-medium">
                    <span className="truncate">{theme.name}</span>
                    {theme.builtin && <span className="shrink-0 text-xs font-normal text-muted-foreground">內建</span>}
                    {!chosen && theme.designer && theme.designer.status !== 'asleep' && <Status status={theme.designer.status} />}
                  </span>
                  {theme.description && <span className="line-clamp-2 text-xs leading-5 text-muted-foreground">{theme.description}</span>}
                </span>
                {chosen && <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-primary" />}
              </button>
              {chosen && light && <BakedLight {...light} />}
              {chosen && !theme.builtin && <Designer key={theme.id} theme={theme} onTerminal={() => onTerminal(theme.id)} />}
            </li>
          )
        })}
      </ul>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        <Problem>{error}</Problem>
        <Button size="sm" variant="outline" className="w-full text-sm" disabled={full} onClick={onNew}>{full ? '已達主題數量上限' : '用 Agent 設計新主題'}</Button>
      </div>
    </div>
  )
}

export function ThemeForm({ state, onDirty, onCreated, onCancel }: { state: HabitatSnapshot; onDirty: (dirty: boolean) => void; onCreated: () => void; onCancel: () => void }) {
  const [name, setName] = useState('')
  const [brief, setBrief] = useState('')
  const [base, setBase] = useState(state.activeTheme)
  const [choice, setChoice] = useState<RunChoice>({ agentCli: 'claude' })
  const { busy, error, run } = useAction()
  const ready = Boolean(name.trim() && brief.trim())
  const changed = Boolean(name || brief)
  useEffect(() => onDirty(changed), [changed, onDirty])
  useEffect(() => () => onDirty(false), [onDirty])
  const create = async () => {
    const made = await run(async () => {
      const { id } = await habitat().createTheme({ name: name.trim(), brief: brief.trim(), base, ...choice })
      await habitat().selectTheme(id)
    })
    if (!made) return
    onDirty(false)
    onCreated()
  }
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        if (ready && !busy) void create()
      }}
    >
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-4">
        <Field label="名稱">
          <input value={name} maxLength={HABITAT_LIMITS.name} placeholder="例如：深夜辦公室" onChange={(event) => setName(event.target.value)} className={FIELD} />
        </Field>
        <Field label="想要的樣子" note="寫場景、角色、時間和氣氛就好，細節之後可以再改">
          <textarea rows={6} value={brief} maxLength={HABITAT_LIMITS.brief} placeholder="一間靠海的小辦公室，傍晚的光從落地窗照進來。每個 agent 是坐在位子上的同事，窗邊有很多植物。" onChange={(event) => setBrief(event.target.value)} className={cn(FIELD, 'leading-6')} />
        </Field>
        <Field label="從哪個主題開始改">
          <Select aria-label="底稿" value={base} onChange={setBase} className={FIELD} options={state.themes.map((t) => ({ value: t.id, label: t.name }))} />
        </Field>
        <RunFields value={choice} onChange={(patch) => setChoice((prev) => ({ ...prev, ...patch }))} />
      </div>
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        <Problem>{error}</Problem>
        <div className="flex items-center gap-2">
          <Button type="submit" size="sm" className="text-sm" disabled={!ready || busy}>{busy ? '建立中…' : '開始設計'}</Button>
          <Button type="button" size="sm" variant="ghost" className="text-sm" disabled={busy} onClick={onCancel}>取消</Button>
        </div>
        <p className="text-xs text-muted-foreground">Agent 每存檔一次，畫面就會更新一次。</p>
      </div>
    </form>
  )
}
