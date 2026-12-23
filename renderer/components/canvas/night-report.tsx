import { nightReport } from '../../../packages/core/src/canvas-night'
import { Button } from '@/components/ui/button'
import { canvasApi } from '@/lib/api'
import { clock } from '@/lib/canvas-view'
import type { CanvasState } from '@/lib/types'

/** 昨晚的結果, until the person has read it; also says when a night went by without VibeFlow. */
export function NightReportPanel({ state, onOpen, run, connected }: { state: CanvasState; onOpen: (id: string) => void; run: (work: () => Promise<unknown> | undefined) => void; connected: boolean }) {
  const { shift, nightMissed } = state
  const ended = shift?.endedAt && !shift.seen ? shift : null
  const missed = nightMissed && !nightMissed.seen ? nightMissed : null
  if (!ended && !missed) return null
  const report = ended ? nightReport(ended, state.tasks) : null
  const title = (id: string, text: string) =>
    state.tasks.some((t) => t.id === id) ? <button type="button" onClick={() => onOpen(id)} className="rounded-sm text-left outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">{text}</button> : <span>{text}</span>

  return (
    <section aria-label="昨晚的結果" data-canvas-night-report className="flex flex-col gap-2 rounded-xl border border-border bg-card px-4 py-4 text-sm sm:px-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-base font-semibold">昨晚的結果</h2>
        {ended && <span className="text-xs text-muted-foreground">{clock(ended.startedAt)} 到 {clock(ended.endedAt!)}，開始了 {ended.started.length} 張</span>}
        <span className="flex-1" />
        <Button size="sm" variant="outline" disabled={!connected} onClick={() => run(() => canvasApi()?.nightSeen())}>看完了</Button>
      </div>
      {missed && <p className="text-warning">{new Date(missed.start).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })} {clock(missed.start)} 的夜班沒有執行：那段時間電腦在睡眠，或 VibeFlow 沒有開著。任務還在清單裡。</p>}
      {ended?.stopped && <p className="text-warning">夜班中途停止啟動新任務：{ended.stopped}</p>}
      {report && (
        <dl className="grid grid-cols-[88px_minmax(0,1fr)] gap-x-3 gap-y-1.5">
          {report.prs.length > 0 && (
            <>
              <dt className="text-muted-foreground">已開 PR</dt>
              <dd className="flex flex-col gap-0.5">
                {report.prs.map((x) => <span key={x.id}>{title(x.id, x.title)} · <a href={x.pr.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">PR #{x.pr.number}</a></span>)}
              </dd>
            </>
          )}
          {report.aside.length > 0 && (
            <>
              <dt className="text-muted-foreground">等你決定</dt>
              <dd className="flex flex-col gap-0.5">{report.aside.map((x) => <span key={x.id}>{title(x.id, x.title)}：{x.reason}</span>)}</dd>
            </>
          )}
          {report.others.length > 0 && (
            <>
              <dt className="text-muted-foreground">其他</dt>
              <dd className="flex flex-col gap-0.5">{report.others.map((x) => <span key={x.id}>{title(x.id, x.title)}：{x.state}</span>)}</dd>
            </>
          )}
          {report.notStarted.length > 0 && (
            <>
              <dt className="text-muted-foreground">沒有開始</dt>
              <dd className="flex flex-col gap-0.5">{report.notStarted.map((x) => <span key={x.id}>{title(x.id, x.title)}：{x.reason}</span>)}</dd>
            </>
          )}
          {report.quota.length > 0 && (
            <>
              <dt className="text-muted-foreground">等待額度</dt>
              <dd>{report.quota.map((q) => `${q.agent === 'codex' ? 'Codex' : 'Claude'} ${Math.max(1, Math.round(q.ms / 60_000))} 分`).join('、')}</dd>
            </>
          )}
        </dl>
      )}
    </section>
  )
}
