import { useEffect, useRef, useState } from 'react'

import { ProjectFolderPicker } from '@/components/project-folder-picker'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { canvasApi, detectAgents, listRecentProjects, pickFolder } from '@/lib/api'
import { readSchedule, writeSchedule } from '@/lib/canvas-view'
import type { AgentCliId, CanvasState, PlanSchedule, RecentProjectEntry } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'

const EXAMPLES = [
  '匯出報表時，加上目前的篩選條件',
  '搜尋結果超過 200 筆時畫面會卡住，不能改 API 格式',
  '為什麼首頁第一次打開要等 5 秒？',
]

/** 要完成什麼: one text, a project and when to start; the flow and the CLI come from the settings. */
export function TaskComposer({ state, examples }: { state: CanvasState; examples: boolean }) {
  const [text, setText] = useState('')
  const [projectPath, setProjectPath] = useState<string | null>(null)
  const [recent, setRecent] = useState<RecentProjectEntry[]>([])
  const [fallback, setFallback] = useState<AgentCliId | null>(null)
  const [schedule, setSchedule] = useState<PlanSchedule>('now')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    setSchedule(readSchedule())
    void listRecentProjects().then((list) => {
      setRecent(list)
      setProjectPath((current) => current ?? list.find((p) => !p.missing)?.path ?? null)
    })
    void detectAgents().then((found) => {
      if (found.length && !found.some((a) => a.id === 'claude')) setFallback(found[0].id)
    })
  }, [])

  const missing = [text.trim() ? null : '寫想完成什麼', projectPath ? null : '選擇專案'].filter(Boolean)

  const submit = () => {
    const api = canvasApi()
    if (!api || !projectPath || missing.length || busy) return
    setBusy(true)
    setError(null)
    const agent = state.settings.planning ? undefined : fallback ?? undefined
    api.submit({ text: text.trim(), projectPath, agent, schedule })
      .then(() => {
        writeSchedule(schedule)
        setText('')
      })
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false))
  }

  return (
    <section aria-label="交辦任務" className="flex flex-col gap-2.5">
      <label htmlFor="canvas-submit-text" className="text-xl font-semibold">要完成什麼？</label>
      <form
        className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <textarea
          ref={box}
          id="canvas-submit-text"
          name="canvas-submit-text"
          rows={2}
          maxLength={20000}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault()
              submit()
            }
          }}
          placeholder="直接描述，或貼上 ticket 或你自己的 PR 連結"
          className="field-sizing-content max-h-80 min-h-14 w-full resize-y rounded-sm bg-transparent text-base outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        />
        <div className="flex flex-wrap items-end gap-x-4 gap-y-3">
          <div className="min-w-0 flex-[1_1_280px]">
            <ProjectFolderPicker
              compact
              projectPath={projectPath}
              recentProjects={recent}
              disabled={busy}
              onSelect={setProjectPath}
              onBrowse={() => void pickFolder('選擇專案資料夾').then((p) => p && setProjectPath(p))}
            />
          </div>
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className="shrink-0">規格通過後</span>
            <Select
              aria-label="規格通過後"
              value={schedule}
              disabled={busy}
              onChange={(next) => setSchedule(next as PlanSchedule)}
              className="h-9 w-32 px-2 py-1 text-sm"
              options={[{ value: 'now', label: '現在開始' }, { value: 'night', label: '排進夜班' }]}
            />
          </label>
          <Button type="submit" disabled={busy || missing.length > 0}>開始規劃</Button>
        </div>
        <p className="text-xs text-muted-foreground">
          {missing.length ? `還要先${missing.join('、')}。` : '會先判斷類型並寫好規格，再依流程設定的關卡等你確認或直接開始。'}
        </p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </form>
      {examples && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">試試看：</span>
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => {
                setText(example)
                box.current?.focus()
              }}
              className="rounded-full border border-border px-3 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {example}
            </button>
          ))}
        </div>
      )}
    </section>
  )
}
