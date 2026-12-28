import { FileText, Image as ImageIcon, Paperclip, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { RESEARCH_KINDS, RESEARCH_KIND_LABELS, RESEARCH_ROUTES, ROUTE_LABELS, sameCloud } from '../../../packages/core/src/canvas'
import { AGENT_LABELS, CloudSelect } from '@/components/canvas/cloud-select'
import { ProjectNotice, ProjectSelect } from '@/components/canvas/project-select'
import type { OpenItem } from '@/components/canvas/task-row'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { Select } from '@/components/ui/select'
import { canvasApi, detectAgents, listRecentProjects } from '@/lib/api'
import { readCloud, readSchedule, writeCloud, writeSchedule } from '@/lib/canvas-view'
import { addFactoryFiles, factorySent, setFactoryDraft, unshelve, useFactoryDraft } from '@/lib/factory-draft'
import { filesToAttachmentInputs } from '@/lib/file-attachments'
import type { AgentCliId, CanvasState, CloudEnvironment, PlanSchedule, RecentProjectEntry, ResearchKind, ResearchRoute } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

export const COMPOSER_ID = 'canvas-submit-text'
const MAX_FILES = 10
const MAX_BYTES = 10 * 1024 * 1024
const CONTROL = 'h-8 px-2 py-1 text-sm'

/** 要完成什麼: one text with what it refers to; the flow and the CLI come from the settings. */
export function TaskComposer({ state, onOpen, onManageCloud }: { state: CanvasState; onOpen: OpenItem; onManageCloud: () => void }) {
  const { text, projectPath, kind, route, files, shelved } = useFactoryDraft()
  const [dragging, setDragging] = useState(false)
  const [recent, setRecent] = useState<RecentProjectEntry[]>([])
  const [fallback, setFallback] = useState<AgentCliId | null>(null)
  const [schedule, setSchedule] = useState<PlanSchedule>('now')
  const [picked, setPicked] = useState<CloudEnvironment | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [made, setMade] = useState<{ id: string; title: string } | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const count = state.researches.length + state.tasks.length

  useEffect(() => {
    setSchedule(readSchedule())
    setPicked(readCloud(state.settings.cloudEnvironments))
    void detectAgents().then((found) => {
      if (found.length && !found.some((a) => a.id === 'claude')) setFallback(found[0].id)
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  // Each new piece of work puts its project first.
  useEffect(() => { void listRecentProjects().then(setRecent) }, [count])
  // By its id: renamed, or taken off the list, it is not what was picked here.
  const cloud = state.settings.cloudEnvironments?.find((e) => sameCloud(e, picked)) ?? null
  const chosen = projectPath ?? recent.find((p) => !p.missing)?.path ?? null
  const missing = [text.trim() ? null : '寫想完成什麼', chosen ? null : '選擇專案'].filter(Boolean)

  const add = (picked: FileList | File[]) => {
    const list = Array.from(picked)
    setError(null)
    const big = list.find((f) => f.size > MAX_BYTES)
    if (big) return setError(`「${big.name}」超過 10 MB，放不進來`)
    if (files.length + list.length > MAX_FILES) return setError(`最多附 ${MAX_FILES} 個檔案`)
    filesToAttachmentInputs(list).then(addFactoryFiles, (err: unknown) => setError(errorText(err)))
  }

  const submit = () => {
    const api = canvasApi()
    if (!api || !chosen || missing.length || busy) return
    setBusy(true)
    setError(null)
    const agent = state.settings.planning ? undefined : fallback ?? undefined
    const title = text.trim().split('\n')[0]
    api.submit({ text: text.trim(), projectPath: chosen, agent, schedule, ...(kind ? { kind } : {}), ...(route && kind !== 'investigation' ? { route } : {}), ...(cloud ? { cloud: { agent: cloud.agent, id: cloud.id } } : {}), ...(files.length ? { attachments: files } : {}) })
      .then(({ id }) => {
        writeSchedule(schedule)
        writeCloud(cloud)
        factorySent({ text, projectPath, kind, route, files }, chosen)
        setMade({ id, title })
      })
      .catch((err: unknown) => setError(errorText(err)))
      .finally(() => setBusy(false))
  }

  return (
    <section aria-label="交辦任務" className="flex flex-col gap-2.5">
      <label htmlFor={COMPOSER_ID} className="text-xl font-semibold">要完成什麼？</label>
      <form
        className={cn('flex flex-col gap-2 rounded-xl border border-border bg-card p-3 transition-colors focus-within:border-primary/50 motion-reduce:transition-none', dragging && 'border-primary')}
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false) }}
        onDrop={(event) => {
          if (!event.dataTransfer.files.length) return
          event.preventDefault()
          setDragging(false)
          add(event.dataTransfer.files)
        }}
      >
        <textarea
          id={COMPOSER_ID}
          name={COMPOSER_ID}
          rows={2}
          maxLength={20000}
          value={text}
          onChange={(event) => {
            setFactoryDraft({ text: event.target.value })
            setMade(null)
          }}
          onPaste={(event) => {
            // A copied screenshot; text copied with files around it stays text.
            if (!event.clipboardData.files.length || event.clipboardData.types.includes('text/plain')) return
            event.preventDefault()
            add(event.clipboardData.files)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
              event.preventDefault()
              submit()
            }
          }}
          placeholder="直接描述，或貼上 ticket、截圖、你自己的 PR 連結"
          className="field-sizing-content max-h-80 min-h-14 w-full resize-none rounded-sm bg-transparent px-1 py-0.5 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-0"
        />
        {files.length > 0 && (
          <ul aria-label="附件" className="flex flex-wrap gap-1.5">
            {files.map((file, i) => (
              <li key={`${file.name}-${i}`} className="flex max-w-60 items-center gap-1.5 rounded-md border border-border bg-background py-0.5 pl-2 text-xs">
                {file.mime.startsWith('image/') ? <ImageIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" /> : <FileText aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />}
                <span className="min-w-0 truncate">{file.name}</span>
                <IconButton aria-label={`移除附件「${file.name}」`} className="p-1" disabled={busy} onClick={() => setFactoryDraft({ files: files.filter((_, at) => at !== i) })}><X className="size-3" /></IconButton>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <ProjectSelect value={chosen} recent={recent} disabled={busy} onChange={(path) => setFactoryDraft({ projectPath: path })} />
          <Select
            aria-label="類型"
            value={kind}
            disabled={busy}
            onChange={(next) => setFactoryDraft({ kind: next as ResearchKind | '' })}
            className={cn(CONTROL, 'w-32')}
            options={[{ value: '', label: '自動判斷類型' }, ...RESEARCH_KINDS.map((k) => ({ value: k, label: RESEARCH_KIND_LABELS[k] }))]}
          />
          <Select
            aria-label="規模"
            title={kind === 'investigation' ? '調查不分規模' : '規模'}
            value={kind === 'investigation' ? '' : route}
            disabled={busy || kind === 'investigation'}
            onChange={(next) => setFactoryDraft({ route: next as ResearchRoute | '' })}
            className={cn(CONTROL, 'w-32')}
            options={[{ value: '', label: '自動判斷規模' }, ...RESEARCH_ROUTES.map((r) => ({ value: r, label: ROUTE_LABELS[r] }))]}
          />
          <Select
            aria-label="規格通過後"
            title="規格通過後"
            value={schedule}
            disabled={busy}
            onChange={(next) => setSchedule(next as PlanSchedule)}
            className={cn(CONTROL, 'w-40')}
            options={[{ value: 'now', label: '通過後現在開始' }, { value: 'night', label: '通過後排進夜班' }]}
          />
          <CloudSelect value={cloud} environments={state.settings.cloudEnvironments} disabled={busy} onChange={setPicked} onManage={onManageCloud} className={cn(CONTROL, 'w-40')} />
          <input ref={picker} type="file" multiple hidden aria-label="選擇附件" onChange={(event) => { if (event.target.files) add(event.target.files); event.target.value = '' }} />
          <IconButton aria-label="附上檔案" title="附上檔案，也可以直接貼上截圖或拖進來" disabled={busy} onClick={() => picker.current?.click()}><Paperclip className="size-4" /></IconButton>
          <Button type="submit" size="sm" className="ml-auto text-sm" title="⌘／Ctrl＋Enter" disabled={busy || missing.length > 0}>開始規劃</Button>
        </div>
      </form>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {shelved.length > 0 && (
        <p role="status" className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">你原本寫的「{shelved.at(-1)!.text.trim().split('\n')[0] || '附件'}」先收起來了，送出後會放回來。</span>
          <button type="button" onClick={unshelve} className="rounded-sm text-primary outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">現在放回來</button>
        </p>
      )}
      <ProjectNotice path={chosen} recent={recent} />
      {made ? (
        <p role="status" className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">已交辦「{made.title}」。</span>
          <button type="button" onClick={() => onOpen(made.id)} className="rounded-sm text-primary outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50">打開</button>
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">
          {missing.length ? `還要先${missing.join('、')}。` : cloud
            ? `會先在本機寫好規格，通過後交給 ${AGENT_LABELS[cloud.agent]} 雲端做到 Draft PR。${files.length ? '雲端看不到附件，需要的內容要寫進規格。' : '之後的 PR 照護仍在本機。'}`
            : '會先判斷類型並寫好規格，再依流程設定的關卡等你確認或直接開始。'}
        </p>
      )}
    </section>
  )
}
