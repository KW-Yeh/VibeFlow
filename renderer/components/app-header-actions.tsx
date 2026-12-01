import { createContext, useContext } from 'react'
import { Settings } from 'lucide-react'

import { NewTaskButton } from '@/components/new-task-button'
import { IconButton } from '@/components/ui/icon-button'
import { cn } from '@/lib/utils'

/** What the page header's app-wide buttons do; provided once by the home page. */
export const AppHeaderContext = createContext<{ onOpenSettings?: () => void }>({})

/** The right end of every view's tab row: settings, then the new-task button. */
export function AppHeaderActions({ onNewTask, className }: { onNewTask: () => void; className?: string }) {
  const { onOpenSettings } = useContext(AppHeaderContext)
  return (
    <div className={cn('ml-auto flex shrink-0 items-center gap-1.5', className)}>
      {onOpenSettings && (
        <IconButton aria-label="設定" title="設定（System Prompt）" className="size-8" onClick={onOpenSettings}>
          <Settings className="size-4" />
        </IconButton>
      )}
      <NewTaskButton onClick={onNewTask} className="ml-0" />
    </div>
  )
}
