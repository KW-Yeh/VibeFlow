import { useId, useRef, type KeyboardEvent } from 'react'
import { LayoutGroup } from 'motion/react'
import { TabIndicator } from '@/components/ui/tab-indicator'
import { ViewTabs, type BoardView } from '@/components/ui/view-tabs'
import { GithubView } from '@/components/github-view'
import { JiraPanel } from '@/components/jira-panel'
import type { GithubFilters } from '@/lib/github-filter'
import type { GithubInbox, GithubItem, JiraInbox, JiraTicket, JiraScope } from '@/lib/types'
import { AppHeaderActions } from '@/components/app-header-actions'
import { cn } from '@/lib/utils'

export type InboxTab = 'jira' | 'issues' | 'prs'
const TABS: { id: InboxTab; label: string }[] = [
  { id: 'jira', label: 'Jira' }, { id: 'issues', label: 'Issues' }, { id: 'prs', label: 'Pull Requests' },
]

export function InboxView({ view, onViewChange, tab, onTabChange, jira, github, githubFilters, onGithubFiltersChange, jiraCards, githubCards, onCreateJira, onConvertGithub, onOpenTask, onHandToFactory, onOpenInFactory, onOpenSettings, onNewTask }: {
  view: BoardView
  onViewChange: (view: BoardView) => void
  tab: InboxTab
  onTabChange: (tab: InboxTab) => void
  jira: { inbox: JiraInbox | null; loading: boolean; error: string | null; refresh: () => void; scope: JiraScope; onScopeChange: (scope: JiraScope) => void }
  github: { inbox: GithubInbox | null; loading: boolean; error: string | null; refresh: () => void }
  githubFilters: Record<'issues' | 'prs', GithubFilters>
  onGithubFiltersChange: (kind: 'issues' | 'prs', filters: GithubFilters) => void
  jiraCards: Map<string, string>
  githubCards: Map<string, string>
  onCreateJira: (ticket: JiraTicket) => void
  onConvertGithub: (item: GithubItem, projectPath?: string) => void
  onOpenTask: (taskId: string) => void
  onHandToFactory: (text: string, projectPath?: string) => void
  onOpenInFactory: (id: string) => void
  onOpenSettings: () => void
  onNewTask: () => void
}) {
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const tabGroup = useId()
  const counts = {
    jira: jira.inbox?.status === 'ok' ? jira.inbox.tickets.length : null,
    issues: github.inbox?.status === 'ok' ? github.inbox.repos.reduce((n, repo) => n + repo.issues.length, 0) : null,
    prs: github.inbox?.status === 'ok' ? github.inbox.repos.reduce((n, repo) => n + repo.prs.length, 0) : null,
  }
  const move = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!direction) return
    event.preventDefault()
    const next = (index + direction + TABS.length) % TABS.length
    tabRefs.current[next]?.focus()
    onTabChange(TABS[next].id)
  }
  return <div className="flex h-full min-h-0 flex-col">
    <div className="flex h-12 shrink-0 items-center gap-3 border-b border-border px-5"><ViewTabs value={view} onChange={onViewChange} /><AppHeaderActions onNewTask={onNewTask} /></div>
    <LayoutGroup id={tabGroup}><div role="tablist" aria-label="來源" className="flex h-10 shrink-0 items-stretch gap-5 border-b border-border px-5">
      {TABS.map((entry, index) => <button key={entry.id} ref={(node) => { tabRefs.current[index] = node }} type="button" role="tab"
        aria-selected={tab === entry.id} tabIndex={tab === entry.id ? 0 : -1} onKeyDown={(event) => move(event, index)} onClick={() => onTabChange(entry.id)}
        className={cn('relative flex items-center gap-1.5 px-1 text-sm font-medium outline-none transition-colors motion-reduce:transition-none focus-visible:ring-[3px] focus-visible:ring-ring/50', tab === entry.id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground')}>
        {entry.label}{counts[entry.id] !== null && <span className="text-xs tabular-nums text-muted-foreground/80">{counts[entry.id]}</span>}
        {tab === entry.id && <TabIndicator layoutId="inbox-tab" className="inset-x-0 -bottom-px h-0.5 rounded-full bg-primary" />}
      </button>)}
    </div></LayoutGroup>
    {tab === 'jira' ? <JiraPanel {...jira} onRefresh={jira.refresh}
      boardCards={jiraCards} onCreate={onCreateJira} onOpenTask={onOpenTask} onOpenSettings={onOpenSettings}
      onHandToFactory={onHandToFactory} onOpenInFactory={onOpenInFactory} />
      : <GithubView view={view} onViewChange={onViewChange} inbox={github.inbox} loading={github.loading} error={github.error}
        onRefresh={github.refresh} filters={githubFilters[tab]} onFiltersChange={(filters) => onGithubFiltersChange(tab, filters)}
        boardCards={githubCards} onConvert={onConvertGithub} onOpenTask={onOpenTask} onOpenSettings={onOpenSettings}
        onHandToFactory={onHandToFactory} onOpenInFactory={onOpenInFactory}
        sourceKind={tab} embedded />}
  </div>
}
