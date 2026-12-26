import { ExternalLink, Loader2, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

import { sameCloud } from '../../../packages/core/src/canvas'
import { AGENT_LABELS } from '@/components/canvas/cloud-select'
import { CliTerminal } from '@/components/cli-terminal'
import { Button } from '@/components/ui/button'
import { fieldClass } from '@/components/ui/field'
import { IconButton } from '@/components/ui/icon-button'
import { Select } from '@/components/ui/select'
import { canvasApi, openExternal } from '@/lib/api'
import type { CloudEnvironment } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

export const CLOUD_SETTINGS_ID = 'canvas-cloud-environments'

const INPUT = cn(fieldClass, 'h-8 px-2 py-1 text-sm')

/** Where each provider makes and edits its environments: neither offers a link to a single one. */
const PAGES = [
  { label: '建立或編輯 Claude 環境', url: 'https://claude.ai/code' },
  { label: '組織共用的 Claude 環境', url: 'https://claude.ai/admin-settings/cloud-environments' },
  { label: '建立或編輯 Codex 環境', url: 'https://chatgpt.com/codex/settings/environments' },
]

function EnvironmentRow({ env, disabled, onRename, onRemove }: { env: CloudEnvironment; disabled: boolean; onRename: (name: string) => void; onRemove: () => void }) {
  const [name, setName] = useState(env.name)
  useEffect(() => setName(env.name), [env.name])
  const save = () => {
    const next = name.trim()
    if (next && next !== env.name) onRename(next)
    else setName(env.name)
  }
  return (
    <li data-cloud-environment={env.id} className="flex flex-wrap items-center gap-2">
      <input
        aria-label={`「${env.name}」的名稱`}
        value={name}
        maxLength={60}
        disabled={disabled}
        onChange={(event) => setName(event.target.value)}
        onBlur={save}
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.currentTarget.blur() }}
        className={cn(INPUT, 'min-w-0 flex-[1_1_160px]')}
      />
      <span className="min-w-0 flex-[1_1_200px] truncate text-xs text-muted-foreground" title={env.id}>{AGENT_LABELS[env.agent]} · {env.id}</span>
      <IconButton aria-label={`移除「${env.name}」`} title="從這份清單移除，雲端的環境不受影響" disabled={disabled} onClick={onRemove}><X className="size-4" /></IconButton>
    </li>
  )
}

/**
 * 雲端環境: the ones a task can be sent to. The CLIs give no list to read, so
 * the person adds each once, by picking it in Claude's own list or by its id.
 */
export function CloudSettings({ environments = [] }: { environments: readonly CloudEnvironment[] | undefined }) {
  const [picking, setPicking] = useState(false)
  const [output, setOutput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [usual, setUsual] = useState<string | null>(null)
  const [agent, setAgent] = useState<CloudEnvironment['agent']>('claude')
  const [id, setId] = useState('')
  const [name, setName] = useState('')
  const mine = useRef(false)

  const save = async (next: CloudEnvironment[], done?: string) => {
    setBusy(true)
    setError(null)
    setSaved(null)
    try {
      await canvasApi()?.saveSettings({ cloudEnvironments: next })
      if (done) setSaved(done)
      return true
    } catch (err) {
      setError(errorText(err))
      return false
    } finally {
      setBusy(false)
    }
  }
  const add = (env: CloudEnvironment) => {
    if (environments.some((e) => sameCloud(e, env))) {
      setSaved('這個環境已經在清單裡。')
      return Promise.resolve(true)
    }
    return save([...environments, env], `已加入「${env.name || env.id}」。`)
  }
  const added = useRef(add)
  added.current = add

  useEffect(() => { void canvasApi()?.cloudDefault().then(setUsual, () => {}) }, [])
  useEffect(() => {
    const off = canvasApi()?.onCloudPick((event) => {
      // Another window may be picking.
      if (!mine.current) return
      if (event.type === 'output') return setOutput((prev) => prev + event.data)
      if (event.type === 'starting') return
      mine.current = false
      setPicking(false)
      if (event.type === 'error') setError(event.error)
      if (event.type === 'picked') void added.current({ agent: 'claude', id: event.id, name: event.name })
    })
    return () => {
      off?.()
      if (mine.current) void canvasApi()?.cancelCloudPick()
    }
  }, [])

  const pick = () => {
    mine.current = true
    setOutput('')
    setError(null)
    setSaved(null)
    setPicking(true)
    canvasApi()?.startCloudPick().catch((err: unknown) => {
      mine.current = false
      setPicking(false)
      setError(errorText(err))
    })
  }

  const offered = usual && !environments.some((e) => e.agent === 'claude' && e.id === usual) ? usual : null

  return (
    <section id={CLOUD_SETTINGS_ID} aria-label="雲端環境" className="flex scroll-mt-4 flex-col gap-3 border-t border-border py-3">
      <div className="flex flex-col">
        <h3 className="text-sm font-semibold">雲端環境</h3>
        <p className="text-xs text-muted-foreground">加到這裡的環境，交辦或編輯任務時可以選。選了雲端，規劃仍在本機；寫程式到開好 Draft PR 都在雲端，不占同時執行的名額。會用到你帳號的雲端額度。</p>
      </div>
      {environments.length > 0
        ? (
          <ul aria-label="已加入的雲端環境" className="flex flex-col gap-2">
            {environments.map((env) => (
              <EnvironmentRow
                key={`${env.agent}:${env.id}`}
                env={env}
                disabled={busy}
                onRename={(next) => void save(environments.map((e) => (sameCloud(e, env) ? { ...e, name: next } : e)))}
                onRemove={() => void save(environments.filter((e) => !sameCloud(e, env)))}
              />
            ))}
          </ul>
        )
        : <p className="text-sm text-muted-foreground">還沒有加入環境。</p>}
      <div className="flex flex-wrap items-center gap-2">
        {picking
          ? <Button size="sm" variant="outline" className="text-sm" onClick={() => void canvasApi()?.cancelCloudPick()}>取消</Button>
          : <Button size="sm" className="text-sm" disabled={busy} onClick={pick}>從 Claude 帳號加入</Button>}
        {offered && !picking && <Button size="sm" variant="outline" className="text-sm" disabled={busy} title={offered} onClick={() => void add({ agent: 'claude', id: offered, name: 'Claude 預設環境' })}>加入 Claude Code 目前的預設環境</Button>}
      </div>
      {picking && (
        <>
          <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 aria-hidden="true" className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" />在下方用上下鍵選一個環境再按 Enter。選好後，Claude Code 原本的預設環境會改回來。</p>
          <CliTerminal output={output} active={picking} label="Claude Code 的環境清單" onInput={(data) => void canvasApi()?.inputCloudPick(data)} />
        </>
      )}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!id.trim()) return
          void add({ agent, id: id.trim(), name: name.trim() }).then((ok) => {
            if (!ok) return
            setId('')
            setName('')
          })
        }}
      >
        <Select aria-label="環境屬於哪個 CLI" value={agent} onChange={(next) => setAgent(next as CloudEnvironment['agent'])} className={cn(INPUT, 'w-28')} options={[{ value: 'claude', label: 'Claude' }, { value: 'codex', label: 'Codex' }]} />
        <input aria-label="環境 ID" value={id} onChange={(event) => setId(event.target.value)} placeholder={agent === 'claude' ? '環境 ID（env_…）' : '環境 ID'} spellCheck={false} className={cn(INPUT, 'min-w-0 flex-[1_1_200px]')} />
        <input aria-label="顯示名稱" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} placeholder="顯示名稱" className={cn(INPUT, 'min-w-0 flex-[1_1_140px]')} />
        <Button type="submit" size="sm" variant="outline" className="text-sm" disabled={busy || !id.trim()}>用 ID 加入</Button>
      </form>
      <p className="text-xs text-muted-foreground">Codex 沒有可以匯入的清單，從 Codex 的環境設定頁複製 ID 貼上來。</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {PAGES.map(({ label, url }) => (
          <Button key={url} type="button" size="sm" variant="ghost" className="text-sm" onClick={() => void openExternal(url)}><ExternalLink className="size-4" />{label}</Button>
        ))}
      </div>
      {saved && <p role="status" className="text-sm text-muted-foreground">{saved}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </section>
  )
}
