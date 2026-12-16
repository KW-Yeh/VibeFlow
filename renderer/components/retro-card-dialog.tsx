import { Loader2 } from 'lucide-react'
import { useState } from 'react'

import { ProjectFolderPicker, isProjectMissing } from '@/components/project-folder-picker'
import { Button } from '@/components/ui/button'
import { DialogShell } from '@/components/ui/dialog-shell'
import { fieldClass } from '@/components/ui/field'
import { createTasteRetro, pickFolder } from '@/lib/api'
import type { RecentProjectEntry, VibeFlowState } from '@/lib/types'
import { cn } from '@/lib/utils'

/** 開回溯卡: an error found after release becomes a Backlog card that traces it (taste-loop §6.6). */
export function RetroCardDialog({
  recentProjects,
  onCreated,
  onClose,
}: {
  recentProjects: RecentProjectEntry[]
  onCreated: (state: VibeFlowState) => void
  onClose: () => void
}) {
  const [projectPath, setProjectPath] = useState<string | null>(null)
  const [errorText, setErrorText] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const missing = isProjectMissing(recentProjects, projectPath)

  const submit = async () => {
    if (!projectPath || !errorText.trim()) return
    setSaving(true)
    setError(null)
    try {
      const created = await createTasteRetro({ projectPath, errorText })
      if (created) onCreated(created.state)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <DialogShell
      title="開回溯卡"
      description="上線後才發現的錯誤：建一張待辦卡找出原因並修正，順便記下能更早抓到它的品味。"
      showHeader
      saving={saving}
      onClose={onClose}
      contentClassName="max-w-lg"
      bodyClassName="space-y-4"
      footer={
        <div className="flex items-center justify-end gap-2">
          {error && <p role="alert" className="mr-auto text-sm text-destructive">{error}</p>}
          <Button variant="ghost" onClick={onClose} disabled={saving}>取消</Button>
          <Button onClick={() => void submit()} disabled={saving || !projectPath || missing || !errorText.trim()}>
            {saving && <Loader2 className="animate-spin" />}
            建立回溯卡
          </Button>
        </div>
      }
    >
      <div className="space-y-1.5">
        <p className="text-sm font-medium">專案資料夾</p>
        <ProjectFolderPicker
          projectPath={projectPath}
          recentProjects={recentProjects}
          disabled={saving}
          onSelect={setProjectPath}
          onBrowse={() => { void pickFolder('選擇專案資料夾').then((path) => { if (path) setProjectPath(path) }) }}
        />
      </div>
      <label className="block space-y-1.5">
        <span className="block text-sm font-medium">錯誤描述</span>
        <textarea
          aria-label="錯誤描述"
          value={errorText}
          disabled={saving}
          onChange={(event) => setErrorText(event.target.value)}
          rows={5}
          placeholder="發生了什麼、在哪裡看到、錯誤訊息或 stack"
          className={cn(fieldClass, 'resize-y text-sm')}
        />
      </label>
    </DialogShell>
  )
}
