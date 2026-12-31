import { TriangleAlert } from 'lucide-react'
import { useEffect, useState } from 'react'

import { isProjectMissing } from '@/components/project-folder-picker'
import { Button } from '@/components/ui/button'
import { Select } from '@/components/ui/select'
import { getGitInfo, initRepository, pickFolder } from '@/lib/api'
import type { GitInfo, RecentProjectEntry } from '@/lib/types'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'
import { basenameFromPath } from '@/lib/workspace-path'

const PICK = '\0pick'

/** The project of new work in one control: a recent one, or any other folder. */
export function ProjectSelect({ value, recent, disabled, label = '專案資料夾', placeholder = '選擇專案', onChange }: {
  value: string | null
  recent: RecentProjectEntry[]
  disabled: boolean
  label?: string
  placeholder?: string
  onChange: (path: string) => void
}) {
  const known = value && !recent.some((p) => p.path === value) ? [{ path: value, name: basenameFromPath(value) }, ...recent] : recent
  const twice = (name: string) => known.filter((p) => p.name === name).length > 1
  return (
    <Select
      name="project-folder"
      aria-label={label}
      title={value ?? undefined}
      value={value ?? ''}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(next) => {
        if (next !== PICK) onChange(next)
        else void pickFolder(`選擇${label}`).then((path) => path && onChange(path))
      }}
      className="h-8 w-44 px-2 py-1 text-sm"
      options={[
        ...known.map((p) => ({
          value: p.path,
          title: p.path,
          text: p.name,
          label: `${p.name}${twice(p.name) ? ` — ${p.path}` : ''}${'missing' in p && p.missing ? '（路徑遺失）' : ''}`,
        })),
        { value: PICK, label: '選擇其他資料夾…' },
      ]}
    />
  )
}

const onGithub = (info: GitInfo) => /github\.com[:/]/i.test(info.remoteUrl ?? '')

/** What will stand in the way in this project, said before the work is sent rather than an hour into it. */
export function ProjectNotice({ path, recent }: { path: string | null; recent: RecentProjectEntry[] }) {
  const [info, setInfo] = useState<{ path: string; git: GitInfo } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const missing = isProjectMissing(recent, path)
  useEffect(() => {
    setError(null)
    if (!path || missing) return
    let active = true
    void getGitInfo(path).then((git) => { if (active && git) setInfo({ path, git }) }, () => undefined)
    return () => {
      active = false
    }
  }, [path, missing])

  const git = info && info.path === path ? info.git : null
  const text = missing
    ? `找不到 ${path}，專案可能已被移動或刪除。請重新選擇資料夾。`
    : !git ? null
    : !git.isRepo ? '這個資料夾還不是 Git repo，任務沒辦法建立分支。'
    : !onGithub(git) ? '這個專案沒有 GitHub remote：任務會做到審查為止，到「開 PR」時停下，可以直接收工並保留分支。'
    : null
  if (!text) return null
  const blocks = missing || !git?.isRepo
  return (
    <div role="status" className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 text-xs', blocks ? 'text-warning' : 'text-muted-foreground')}>
      <span className="flex min-w-0 flex-[1_1_240px] items-start gap-1.5">{blocks && <TriangleAlert aria-hidden="true" className="mt-px size-3.5 shrink-0" />}<span className="min-w-0 break-words">{text}</span></span>
      {git && !git.isRepo && path && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="text-sm text-foreground"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            initRepository(path)
              .then((next) => next && setInfo({ path, git: next }), (err: unknown) => setError(errorText(err)))
              .finally(() => setBusy(false))
          }}
        >
          初始化 Git
        </Button>
      )}
      {error && <span role="alert" className="w-full text-destructive">{error}</span>}
    </div>
  )
}
