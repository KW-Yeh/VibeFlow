import type { Task, UnsavedWork } from '@/lib/types'

/** A master and a card run in the person's own folder have no worktree for completing to delete. */
export function canLoseWork(task: Pick<Task, 'role' | 'inPlace'>): boolean {
  return task.role !== 'master' && !task.inPlace
}

export interface UnsavedSummary {
  tone: 'clear' | 'lost' | 'unknown'
  text: string
}

/** `null` is an answer that never came: it reads as unknown, never as nothing to lose. */
export function describeUnsavedWork(work: UnsavedWork | null): UnsavedSummary {
  const uncommitted = work?.uncommitted ?? null
  const unpushed = work?.unpushed ?? null
  if (uncommitted === null && unpushed === null) {
    return { tone: 'unknown', text: '讀不到未 commit 的檔案數與未推送的 commit 數' }
  }
  const files = uncommitted === null
    ? '讀不到未 commit 的檔案數'
    : uncommitted === 0 ? '沒有未 commit 的檔案' : `${uncommitted} 個檔案還沒 commit`
  const commits = unpushed === null
    ? '讀不到未推送的 commit 數'
    : unpushed === 0 ? '沒有未推送的 commit' : `${unpushed} 個 commit 還沒推送`
  const tone = uncommitted === null || unpushed === null ? 'unknown' : uncommitted + unpushed > 0 ? 'lost' : 'clear'
  return { tone, text: `${files}，${commits}` }
}
