import { useEffect, useState } from 'react'
import { Sparkles } from 'lucide-react'

import { AutoModeSwitch } from '@/components/task-auto-mode-toggle'
import { setTasteScoring } from '@/lib/api'
import type { Task } from '@/lib/types'

export function canScoreTaste(task: Task): boolean {
  return Boolean(task.projectPath) && task.role !== 'master' && task.role !== 'skin'
}

const SCORING_STATE_LABEL: Record<NonNullable<Task['tasteScoring']>, string> = {
  queued: '排隊打分中',
  running: '正在打分',
  done: '已打分',
  failed: '上次打分失敗',
}

/** Applies at once: the switch is a card setting that works in every column, not a draft of the edit form. */
export function TasteScoringToggle({ task }: { task: Task }) {
  const [enabled, setEnabled] = useState(!task.tasteScoringOff)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setEnabled(!task.tasteScoringOff)
  }, [task.tasteScoringOff])

  if (!canScoreTaste(task)) return null

  const change = async (next: boolean) => {
    const previous = enabled
    setEnabled(next)
    setError(null)
    try {
      const result = await setTasteScoring({ taskId: task.id, enabled: next })
      if (!result) setEnabled(previous)
    } catch (err) {
      setEnabled(previous)
      setError((err as Error).message)
    }
  }

  return (
    <div className="space-y-2.5 rounded-lg border border-border/50 p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-base font-medium">
          <Sparkles className="size-4 text-muted-foreground" />
          品味評分
        </span>
        <AutoModeSwitch value={enabled} onChange={change} label="品味評分" />
      </div>
      <p className="text-sm text-muted-foreground">
        {enabled
          ? `開啟：卡片完成後，AI 會從你的修正與標記找出值得升級的品味。${task.tasteScoring ? `（${SCORING_STATE_LABEL[task.tasteScoring]}）` : ''}`
          : '關閉：這張卡完成後不會打分；手動標記與驗收發現照常記錄。'}
      </p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  )
}
