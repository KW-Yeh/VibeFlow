import { useEffect, useState } from 'react'

import { getUnsavedWork } from '@/lib/api'
import { describeUnsavedWork } from '@/lib/unsaved-work'
import type { UnsavedWork } from '@/lib/types'
import { cn } from '@/lib/utils'

/** What completing this card would lose, read when the confirmation opens. */
export function UnsavedWorkNote({ taskId, brief = false }: { taskId: string; brief?: boolean }) {
  const [work, setWork] = useState<UnsavedWork | null | undefined>(undefined)
  useEffect(() => {
    let active = true
    getUnsavedWork(taskId).then(
      (next) => { if (active) setWork(next) },
      () => { if (active) setWork(null) }
    )
    return () => { active = false }
  }, [taskId])

  const size = brief ? 'text-xs leading-5' : 'pt-2 text-sm leading-6'
  if (work === undefined) {
    return <p role="status" className={cn(size, 'text-muted-foreground')}>正在檢查還沒 commit 或推送的變更…</p>
  }
  const { tone, text } = describeUnsavedWork(work)
  return (
    <p
      role="status"
      data-unsaved={tone}
      className={cn(size, tone === 'clear' ? 'text-muted-foreground' : tone === 'lost' ? 'font-medium text-destructive' : 'text-warning')}
    >
      {text}。
      {!brief && tone === 'lost' && '完成後這些變更會一起消失。'}
      {!brief && tone === 'unknown' && '尚未 commit 的變更會一起消失，請先確認要保留的變更都已經 commit 或 push。'}
    </p>
  )
}
