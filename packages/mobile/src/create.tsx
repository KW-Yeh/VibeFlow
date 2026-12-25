import { useState } from 'react'
import { MAX_TEXT } from '../../core/src/remote/protocol'
import { actions } from './app'
import { useGrow } from './composer'
import { canRetry, pending, stageText } from './ops'
import { cn, Segments, Sheet, Switch, useApp, useOnline, useShown } from './ui'

const TITLE_MAX = 200
/** As they were left, for as long as the app is open. */
const choice = { project: '', schedule: 'now' as 'now' | 'night', start: true }

const label = 'flex flex-col gap-1.5 text-sm text-muted-foreground'

export function Create() {
  const { makeKind } = useApp()
  const { host, drafts, ops, view } = useShown()
  const online = useOnline()
  const [{ project, schedule, start }, setChoice] = useState({ ...choice })
  const pick = (change: Partial<typeof choice>) => setChoice({ ...Object.assign(choice, change) })
  const factory = makeKind === 'factory'
  const projects = view.state?.projects ?? []
  const chosen = projects.find((p) => p.id === project)?.id ?? projects[0]?.id ?? ''
  const op = ops.create
  const busy = pending(op)
  const text = drafts['create:text'] ?? ''
  const title = drafts['create:title'] ?? ''
  const description = drafts['create:description'] ?? ''
  const write = (name: string) => (e: { target: { value: string } }) => actions.draft(host.room, `create:${name}`, e.target.value)
  const textBox = useGrow(text, 260)
  const descriptionBox = useGrow(description, 200)
  const long = (factory ? text : description).length > MAX_TEXT
  const ready = online && !busy && !long && Boolean(chosen) && Boolean((factory ? text : title).trim())
  const failed = op?.stage === 'failed'
  const go = () => {
    if (!ready) return
    actions.create(host.room, factory
      ? { name: 'create', kind: 'factory', project: chosen, text: text.trim(), schedule }
      : { name: 'create', kind: 'card', project: chosen, title: title.trim(), ...(description.trim() ? { description: description.trim() } : {}), start })
  }
  return (
    <Sheet title="新增">
      <div className="[&_.seg]:bg-background"><Segments label="種類" value={makeKind} options={[['factory', '工廠任務'], ['card', '看板卡片']]} onChange={actions.setKind} /></div>
      {factory ? (
        <label className={label}>要完成什麼？
          <textarea ref={textBox} rows={4} className="field min-h-28" placeholder="直接描述，或貼上 ticket 或你自己的 PR 連結" value={text} readOnly={busy} onChange={write('text')} />
        </label>
      ) : (
        <>
          <label className={label}>標題
            <input type="text" className="field" maxLength={TITLE_MAX} value={title} readOnly={busy} onChange={write('title')} />
          </label>
          <label className={label}>描述
            <textarea ref={descriptionBox} rows={3} className="field min-h-22" value={description} readOnly={busy} onChange={write('description')} />
          </label>
        </>
      )}
      <label className={label}>專案
        <select className="field min-h-12 py-0" value={chosen} disabled={busy || !projects.length} onChange={(e) => pick({ project: e.target.value })}>
          {projects.length ? projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>) : <option value="">電腦上還沒有用過的專案</option>}
        </select>
      </label>
      {factory
        ? <div className={cn(label, '[&_.seg]:bg-background')}><span>規格通過後</span><Segments label="規格通過後" value={schedule} options={[['now', '現在開始'], ['night', '排進夜班']]} onChange={(s) => pick({ schedule: s })} /></div>
        : <Switch on={start} label="建立後立刻開始" onChange={(on) => pick({ start: on })} />}
      <div role="status" className="text-sm empty:hidden">
        {long && <p className="text-danger">最多 {MAX_TEXT.toLocaleString()} 字，現在有 {(factory ? text : description).length.toLocaleString()} 字。</p>}
        {!online && <p className="text-muted-foreground">連上電腦後才能送出，寫好的內容會留著。</p>}
        {failed && <p className="text-danger">{op.message}</p>}
      </div>
      <button type="button" className="btn btn-primary" disabled={!ready} aria-busy={busy} onClick={go}>{stageText(op) ?? (op && canRetry(op) ? '重試' : factory ? '開始規劃' : '建立卡片')}</button>
    </Sheet>
  )
}
