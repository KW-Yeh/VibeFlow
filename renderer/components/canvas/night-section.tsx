import { ChevronDown, ChevronUp, Settings2 } from 'lucide-react'
import { useEffect, useState } from 'react'

import { pendingDeps } from '../../../packages/core/src/canvas'
import { checked, nightTasks, overlaps, resolveNightSettings, shiftOpen } from '../../../packages/core/src/canvas-night'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { IconButton } from '@/components/ui/icon-button'
import { canvasApi } from '@/lib/api'
import { clock } from '@/lib/canvas-view'
import type { CanvasState, CanvasTask, NightSettings } from '@/lib/types'
import { cn } from '@/lib/utils'

const FIELD = cn(fieldClass, 'h-8 w-auto px-2 py-1 text-sm')

function headline(state: CanvasState, night: NightSettings): string {
  const { shift } = state
  if (shift && shiftOpen(state)) {
    return shift.stopped ? `停止啟動新任務：${shift.stopped}` : `進行中，${clock(shift.endsAt)} 之後不再開始新任務`
  }
  return night.auto ? `每天 ${night.start} 自動開始，到 ${night.end}` : `按「開始夜班」後依序執行，到 ${night.end}`
}

function lineOf(task: CanvasTask, state: CanvasState, list: readonly CanvasTask[]): { text: string; warn: boolean }[] {
  const out: { text: string; warn: boolean }[] = []
  if (task.status === 'waiting') out.push({ text: '入夜檢查沒過，點開處理', warn: true })
  else if (!checked(task)) out.push({ text: '入夜檢查中…', warn: false })
  else out.push({ text: '入夜檢查通過', warn: false })
  const deps = pendingDeps(task, state.tasks)
  if (deps.length) out.push({ text: `等${deps.map((d) => `「${d.title}」`).join('、')}合併，今晚可能不會開始`, warn: true })
  for (const o of overlaps(task, list)) out.push({ text: `和「${o.title}」都會改 ${o.files.join('、')}，可能衝突`, warn: true })
  return out
}

export function NightSettingsForm({ night, run }: { night: NightSettings; run: (work: () => Promise<unknown> | undefined) => void }) {
  const [draft, setDraft] = useState(night)
  useEffect(() => setDraft(night), [night.start, night.end, night.concurrency])
  const save = (patch: Partial<Omit<NightSettings, 'autoSince'>>) => run(() => canvasApi()?.nightSettings(patch))
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={night.auto} onChange={(e) => save({ auto: e.target.checked })} />每天自動開始
      </label>
      <span className="flex items-center gap-2">
        <input type="time" aria-label="夜班開始時間" value={draft.start} onChange={(e) => setDraft({ ...draft, start: e.target.value })} onBlur={() => draft.start && draft.start !== night.start && save({ start: draft.start })} className={FIELD} />
        到
        <input type="time" aria-label="夜班結束時間" value={draft.end} onChange={(e) => setDraft({ ...draft, end: e.target.value })} onBlur={() => draft.end && draft.end !== night.end && save({ end: draft.end })} className={FIELD} />
      </span>
      <label className="flex items-center gap-2">
        最多同時
        <input
          type="number"
          min={1}
          max={20}
          aria-label="夜班同時張數"
          value={draft.concurrency || ''}
          onChange={(e) => setDraft({ ...draft, concurrency: Number(e.target.value) })}
          onBlur={() => (draft.concurrency ? draft.concurrency !== night.concurrency && save({ concurrency: draft.concurrency }) : setDraft(night))}
          className={cn(FIELD, 'w-16')}
        />
        張
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={night.keepAwake} onChange={(e) => save({ keepAwake: e.target.checked })} />夜班時保持喚醒
      </label>
      <span className="text-xs text-muted-foreground">在 macOS 與 Windows 有效；闔上螢幕仍可能睡眠。</span>
    </div>
  )
}

export function NightSection({ state, selected, shows, onOpen, run, connected }: {
  state: CanvasState
  selected: string | null
  /** Whether the page's search lets a task through; the order stays the whole list's. */
  shows: (task: CanvasTask) => boolean
  onOpen: (id: string) => void
  run: (work: () => Promise<unknown> | undefined) => void
  connected: boolean
}) {
  const [settingsOpen, setSettingsOpen] = useState(false)
  const night = resolveNightSettings(state.settings)
  const list = nightTasks(state)
  const joining = state.tasks.filter((t) => t.night?.afterStep)
  const unconfirmed = state.researches.filter((r) => r.schedule === 'night' && r.status !== 'confirmed' && r.status !== 'concluded').length
  const open = shiftOpen(state)
  if (!list.length && !joining.length && !night.auto && !open) return null
  const move = (index: number, by: number) => {
    const ids = list.map((t) => t.id)
    const [id] = ids.splice(index, 1)
    ids.splice(index + by, 0, id)
    run(() => canvasApi()?.nightOrder(ids))
  }

  return (
    <section aria-label="夜班" data-canvas-night className="flex flex-col gap-2 [&_button]:text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold">夜班 <span className="font-normal text-muted-foreground">{list.length}</span></h2>
        <span className={cn('min-w-0 flex-[1_1_200px] text-sm', state.shift?.stopped && open ? 'text-warning' : 'text-muted-foreground')}>{headline(state, night)}</span>
        <IconButton aria-label="夜班設定" aria-expanded={settingsOpen} onClick={() => setSettingsOpen((v) => !v)}><Settings2 className="size-4" /></IconButton>
        {open ? (
          <Button size="sm" variant="outline" disabled={!connected} onClick={() => run(() => canvasApi()?.nightEnd())}>結束夜班</Button>
        ) : (
          <Button size="sm" variant="outline" disabled={!connected || !list.length} title={list.length ? undefined : '清單是空的，先把任務排進夜班'} onClick={() => run(() => canvasApi()?.nightStart())}>開始夜班</Button>
        )}
      </div>
      {!open && !list.length && <p className="text-xs text-muted-foreground">清單是空的。交辦任務或確認規格時選「排進夜班」，才能開始。</p>}
      {unconfirmed > 0 && <p className="text-xs text-warning">還有 {unconfirmed} 張沒確認，今晚不會開始</p>}
      {joining.length > 0 && <p className="text-xs text-muted-foreground">做完目前這一步後加入：{joining.map((t) => `「${t.title}」`).join('、')}</p>}
      {list.length > 0 && (
        <ol className="flex flex-col">
          {list.map((task, i) => shows(task) && (
            <li key={task.id} data-canvas-night-task={task.id} className={cn('flex flex-wrap items-center gap-2 border-t border-border px-3 py-2.5', selected === task.id && 'bg-accent')}>
              <span aria-hidden="true" className="w-4 text-sm text-muted-foreground">{i + 1}</span>
              <button type="button" data-canvas-open={task.id} onClick={() => onOpen(task.id)} className="min-w-0 flex-[1_1_220px] rounded-sm text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
                <span className="block break-words text-[15px] font-semibold">{task.title}<span className="ml-2 text-xs font-normal text-muted-foreground">{task.projectName}</span></span>
                {lineOf(task, state, list).map((l) => <span key={l.text} className={cn('block text-xs', l.warn ? 'text-warning' : 'text-muted-foreground')}>{l.text}</span>)}
              </button>
              <IconButton aria-label={`「${task.title}」往前`} disabled={!connected || i === 0} onClick={() => move(i, -1)}><ChevronUp className="size-4" /></IconButton>
              <IconButton aria-label={`「${task.title}」往後`} disabled={!connected || i === list.length - 1} onClick={() => move(i, 1)}><ChevronDown className="size-4" /></IconButton>
              <Button size="sm" variant="ghost" disabled={!connected || Boolean(task.adjustment)} title={task.adjustment ? '正在評估調整，先確認或放棄調整' : undefined} onClick={() => run(() => canvasApi()?.nightStartNow(task.id))}>現在開始</Button>
              <Button size="sm" variant="ghost" disabled={!connected} onClick={() => run(() => canvasApi()?.nightRemove(task.id))}>移出</Button>
            </li>
          ))}
        </ol>
      )}
      {settingsOpen && <fieldset disabled={!connected} className="rounded-md border border-border px-3 py-2"><NightSettingsForm night={night} run={run} /></fieldset>}
    </section>
  )
}
