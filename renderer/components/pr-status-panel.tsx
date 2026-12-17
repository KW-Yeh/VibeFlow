import { useState, type MouseEvent, type ReactNode } from 'react'
import { Check, ChevronDown, CircleSlash, Clock, GitPullRequest, Loader2, RefreshCw, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { IconButton } from '@/components/ui/icon-button'
import { SECTION_LABEL } from '@/components/ui/section-label'
import { markPrReady, openExternal } from '@/lib/api'
import { ago } from '@/lib/card-state'
import { isCommentUnread, markPrCommentsSeen, unreadCount, type SeenPr } from '@/lib/seen-pr-comments'
import type { PrPanelHandle } from '@/lib/use-pr-panel'
import { cn } from '@/lib/utils'
import type { GithubPrState, PrCheck, PrCheckBucket, PrComment, PrPanel } from '@/lib/types'

const STATE_LABEL: Record<GithubPrState, string> = {
  draft: 'Draft',
  open: 'Ready for review',
  merged: 'Merged',
  closed: 'Closed',
}

const STATE_TONE: Record<GithubPrState, string> = {
  draft: 'border-border',
  open: 'border-success/70',
  merged: 'border-tag-purple/70',
  closed: 'border-border',
}

const REVIEW_LABEL: Record<string, string> = {
  APPROVED: '核准',
  CHANGES_REQUESTED: '要求修改',
  COMMENTED: 'Review',
  DISMISSED: '已撤銷的 review',
}

function hasProblem(pr: PrPanel): boolean {
  return pr.merge === 'conflict' || pr.checks.some((c) => c.bucket === 'fail')
}

function frameTone(pr: PrPanel): string {
  return hasProblem(pr) && (pr.state === 'open' || pr.state === 'draft') ? 'border-destructive/70' : STATE_TONE[pr.state]
}

function count(checks: PrCheck[], bucket: PrCheckBucket): number {
  return checks.filter((c) => c.bucket === bucket).length
}

function External({ href, className, title, children }: { href: string; className?: string; title?: string; children: ReactNode }) {
  const open = (event: MouseEvent) => {
    event.preventDefault()
    void openExternal(href)
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={title}
      onClick={open}
      className={cn('outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50', className)}
    >
      {children}
    </a>
  )
}

function CheckIcon({ bucket }: { bucket: PrCheckBucket }) {
  switch (bucket) {
    case 'fail':
      return <X className="size-3.5 shrink-0 text-destructive" aria-label="失敗" />
    case 'pending':
      return <Clock className="size-3.5 shrink-0 text-warning" aria-label="執行中" />
    case 'cancel':
      return <CircleSlash className="size-3.5 shrink-0 text-muted-foreground" aria-label="取消" />
    case 'pass':
      return <Check className="size-3.5 shrink-0 text-success" aria-label="通過" />
    case 'skip':
      return <CircleSlash className="size-3.5 shrink-0 text-muted-foreground/60" aria-label="略過" />
  }
}

const MERGE_LABEL: Record<PrPanel['merge'], string | null> = {
  ok: null,
  conflict: '有衝突',
  behind: '落後 base',
  unknown: '計算中',
}

/** The one-line PR summary at the right of the resume summary. */
export function PrChip({
  panel,
  seen,
  expanded,
  onToggle,
  canHavePr,
}: {
  panel: PrPanelHandle
  seen: SeenPr | undefined
  expanded: boolean
  onToggle: () => void
  canHavePr: boolean
}) {
  const pr = panel.pr
  if (!pr && canHavePr && (panel.status === 'no-pr' || panel.status === 'not-applicable')) {
    return (
      <span className="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
        沒有找到 PR
        <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" disabled={panel.loading} onClick={panel.refresh}>
          {panel.loading ? <Loader2 className="size-3.5 animate-spin" /> : <GitPullRequest className="size-3.5" />}
          查看 PR
        </Button>
      </span>
    )
  }
  if (!pr) {
    const reason =
      panel.status === 'gh-missing'
        ? '沒有安裝 gh'
        : panel.status === 'unauthenticated'
          ? 'gh 未登入'
          : panel.status === 'error' && panel.error
            ? panel.error.message
            : null
    if (!reason) return null
    return (
      <span className="ml-auto flex min-w-0 shrink items-center gap-1.5 text-xs text-muted-foreground">
        <span className="truncate" title={reason}>無法讀取 PR：{reason}</span>
        <IconButton aria-label="刷新 PR 狀態" onClick={panel.refresh} disabled={panel.loading}>
          <RefreshCw className={cn('size-3.5', panel.loading && 'animate-spin')} />
        </IconButton>
      </span>
    )
  }

  const fail = count(pr.checks, 'fail')
  const pending = count(pr.checks, 'pending')
  const pass = count(pr.checks, 'pass')
  const unread = unreadCount(seen, pr.number, pr.comments)
  const merge = pr.state === 'open' || pr.state === 'draft' ? MERGE_LABEL[pr.merge] : null

  return (
    <div
      className={cn(
        'ml-auto flex min-w-0 items-center gap-2 rounded-full border py-0.5 pl-2.5 pr-0.5 text-xs',
        frameTone(pr)
      )}
    >
      <External href={pr.url} title={pr.title} className="inline-flex shrink-0 items-center gap-1 rounded-sm font-semibold text-foreground hover:underline">
        <GitPullRequest className="size-3.5" />
        PR #{pr.number}
      </External>
      <span className="min-w-0 truncate text-muted-foreground">{STATE_LABEL[pr.state]}</span>
      {pr.checks.length > 0 && (
        <span className="flex shrink-0 items-center gap-1.5 tabular-nums" aria-label="CI checks">
          {fail > 0 && <span className="inline-flex items-center text-destructive"><X className="size-3" />{fail}</span>}
          {pending > 0 && <span className="inline-flex items-center text-warning"><Clock className="size-3" />{pending}</span>}
          {pass > 0 && <span className="inline-flex items-center text-success"><Check className="size-3" />{pass}</span>}
        </span>
      )}
      {unread > 0 && <span className="shrink-0 font-semibold text-primary">{unread} 則未讀</span>}
      {merge && (
        <span className={cn('shrink-0', pr.merge === 'unknown' ? 'text-muted-foreground' : 'text-destructive')}>{merge}</span>
      )}
      <IconButton aria-label={expanded ? '收合 PR 狀態' : '展開 PR 狀態'} aria-expanded={expanded} onClick={onToggle}>
        <ChevronDown className={cn('size-3.5 transition-transform', expanded && 'rotate-180')} />
      </IconButton>
    </div>
  )
}

function commentLabel(c: PrComment): string {
  if (c.kind === 'review') return REVIEW_LABEL[c.reviewState ?? ''] ?? 'Review'
  if (c.kind === 'inline') return c.path ? `行內 · ${c.path}` : '行內'
  return '留言'
}

/** What the chip expands into: actions, checks and comments. */
export function PrDetails({
  taskId,
  panel,
  seen,
  onMarkReady,
}: {
  /** Also the key read-marks are kept under. */
  taskId: string
  panel: PrPanelHandle
  seen: SeenPr | undefined
  /** Default: the board card's `gh pr ready`. */
  onMarkReady?: () => Promise<void>
}) {
  const [readyBusy, setReadyBusy] = useState(false)
  const [readyError, setReadyError] = useState<string | null>(null)
  const pr = panel.pr
  if (!pr) return null
  const unread = unreadCount(seen, pr.number, pr.comments)

  const ready = async () => {
    setReadyBusy(true)
    setReadyError(null)
    try {
      await (onMarkReady ? onMarkReady() : markPrReady(taskId))
      panel.refresh()
    } catch (err) {
      setReadyError(err instanceof Error ? err.message : String(err))
    } finally {
      setReadyBusy(false)
    }
  }

  const fetched = ago(panel.fetchedAt ?? undefined)
  return (
    <div
      className={cn(
        'absolute right-0 top-full z-30 mt-1.5 max-h-80 w-96 max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-lg',
        frameTone(pr)
      )}
    >
      <p className="truncate font-medium text-foreground" title={pr.title}>{pr.title}</p>
      <p className="truncate text-muted-foreground" title={`${pr.headRefName} → ${pr.baseRefName}`}>
        {pr.headRefName} → {pr.baseRefName}
      </p>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-muted-foreground">{fetched ? `上次刷新：${fetched}` : null}</span>
        <IconButton aria-label="刷新 PR 狀態" onClick={panel.refresh} disabled={panel.loading}>
          <RefreshCw className={cn('size-3.5', panel.loading && 'animate-spin')} />
        </IconButton>
        <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" disabled={unread === 0} onClick={() => markPrCommentsSeen(taskId, pr.number, pr.comments)}>
          已讀
        </Button>
        {pr.state === 'draft' && (
          <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={readyBusy} onClick={() => void ready()}>
            {readyBusy && <Loader2 className="size-3.5 animate-spin" />}
            Ready for review
          </Button>
        )}
      </div>
      {panel.error && (
        <p className="mt-1 text-destructive">
          刷新失敗（{ago(panel.error.at) ?? '剛剛'}）：{panel.error.message}
        </p>
      )}
      {readyError && <p className="mt-1 text-destructive">Ready for review 失敗：{readyError}</p>}

      {pr.checks.length > 0 && (
        <section aria-label="CI checks" className="mt-2">
          <h3 className={SECTION_LABEL}>CI checks</h3>
          <ul className="mt-1 space-y-0.5">
            {pr.checks.map((c, i) => (
              <li key={`${c.name}-${i}`} className="flex min-w-0 items-center gap-1.5">
                <CheckIcon bucket={c.bucket} />
                {c.url ? (
                  <External href={c.url} className="truncate rounded-sm hover:underline">{c.name}</External>
                ) : (
                  <span className="truncate">{c.name}</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="留言" className="mt-2">
        <h3 className={SECTION_LABEL}>留言</h3>
        {pr.comments.length === 0 ? (
          <p className="mt-1 text-muted-foreground">沒有其他人的留言</p>
        ) : (
          <ul className="mt-1 space-y-0.5">
            {pr.comments.map((c, i) => {
              const isUnread = isCommentUnread(seen, pr.number, c)
              return (
                <li key={`${c.url}-${i}`}>
                  <External href={c.url} className="flex min-w-0 items-center gap-1.5 rounded-sm px-1 py-0.5 hover:bg-accent">
                    <span
                      className={cn('size-1.5 shrink-0 rounded-full', isUnread ? 'bg-primary' : 'bg-transparent')}
                      aria-label={isUnread ? '未讀' : undefined}
                    />
                    <span className={cn('shrink-0', isUnread ? 'font-semibold text-foreground' : 'text-foreground/80')}>{c.author}</span>
                    <span className="max-w-[40%] shrink-0 truncate text-muted-foreground">{commentLabel(c)}</span>
                    <span className="shrink-0 text-muted-foreground">{ago(Date.parse(c.createdAt))}</span>
                    {c.summary && <span className="min-w-0 truncate text-muted-foreground">{c.summary}</span>}
                  </External>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
