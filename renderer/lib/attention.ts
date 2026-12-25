import { ago, cardState, type CardState } from '@/lib/card-state'
import { CANVAS_KIND_LABELS } from '@/lib/canvas-view'
import { isCommentUnread, type SeenPr } from '@/lib/seen-pr-comments'
import { isStopUnread } from '@/lib/seen-stops'
import type { TasteEntry } from '@/lib/taste'
import type { BoardState, PrPanel, Task, TaskProgress } from '@/lib/types'

export const KIND_LABELS: Record<string, string> = {
  stuck: '卡住',
  verify: '驗收需要你',
  stopped: '已停下',
  pr_comments: 'PR 新留言',
  taste_proposal: '品味提案',
  ...CANVAS_KIND_LABELS,
}

export const BUILTIN_KINDS = {
  stuck: 'stuck',
  stopped: 'stopped',
  prComments: 'pr_comments',
} as const

/** What an action can do to the app; the page provides it, tests pass a fake. */
export interface AttentionActions {
  openTerminal(taskId: string): void
  /** The person's answer, typed into the card's agent; rejects with the reason when it could not be. */
  reply(taskId: string, text: string): Promise<void>
  openComments(taskId: string): void
  markStopSeen(taskId: string, at: number | undefined): void
  markPrSeen(taskId: string, pr: PrPanel): void
  /** Opens the card's Git diff, on this file when given. */
  openDiff(taskId: string, file?: string): void
}

export interface AttentionAction {
  id: string
  label: string
  /** The one button that settles the item; the rest are secondary. */
  primary?: boolean
  /** Settling the item from the page: the queue moves on to the next one at once. */
  settles?: boolean
  /** Drawn plainest: it gives the work up rather than moving it on. */
  quiet?: boolean
  /** Asks for something before it runs: a reason in words, or one pick out of a few. */
  input?:
    /** `open`: the field is the action, shown without a button to open it. `multiline`: Enter sends, Shift+Enter breaks the line. */
    | { kind: 'text'; placeholder: string; submitLabel: string; open?: boolean; multiline?: boolean; optional?: boolean }
    | { kind: 'choice'; options: { value: string; label: string }[] }
  run(actions: AttentionActions, value?: string): void | Promise<void>
}

export interface AttentionItem {
  /** `<kind>:<card id>`; stable across refreshes, used in the address. */
  key: string
  kind: string
  taskId: string | null
  title: string
  /** At most three lines. */
  evidence: string[]
  /** What the agent said or asks, in full, for places with room for it. */
  message?: string
  /** Scores, evidence and history; folded away under 依據 until opened. */
  details?: string[]
  /** Epoch ms the wait began; older ones come first within a kind. */
  since: number
  actions: AttentionAction[]
}

export interface AttentionSnapshot {
  board: Pick<BoardState, 'backlog' | 'in_progress' | 'done'>
  progress: Record<string, TaskProgress | undefined>
  seenStops: Record<string, number>
  seenPrs: Record<string, SeenPr | undefined>
  prs: Record<string, PrPanel | null | undefined>
  /** The card whose workspace is on screen: looking at it counts as seeing its stop. */
  viewingTaskId: string | null
  /** Every taste entry of every ledger, with the project its ledger belongs to. */
  taste?: TasteSnapshotEntry[]
  now: number
}

export interface TasteSnapshotEntry {
  entry: TasteEntry
  projectPath: string | null
}

export interface AttentionSource {
  kind: string
  /** Position among the kinds: 1 stuck, 2 verify, 3 stopped, 4 PR comments, 5 taste proposals. */
  order: number
  collect(snapshot: AttentionSnapshot): AttentionItem[]
}

const MAX_EVIDENCE = 3

function projectOf(task: Task): string | null {
  return task.projectName ?? null
}

function trimEvidence(lines: Array<string | null | undefined>): string[] {
  return lines.filter((l): l is string => Boolean(l && l.trim())).slice(0, MAX_EVIDENCE)
}

function firstLine(text: string | undefined): string | null {
  const line = text?.split('\n').find((l) => l.trim())
  return line ? line.trim() : null
}

function openTerminalAction(taskId: string): AttentionAction {
  return { id: 'open-terminal', label: '打開終端機', primary: true, run: (a) => a.openTerminal(taskId) }
}

function runningCards(snapshot: AttentionSnapshot): Task[] {
  return snapshot.board.in_progress
}

function stuckReason(state: CardState): string {
  return state.detail ?? state.label
}

const stuckSource: AttentionSource = {
  kind: BUILTIN_KINDS.stuck,
  order: 1,
  collect(snapshot) {
    const items: AttentionItem[] = []
    for (const task of runningCards(snapshot)) {
      const progress = snapshot.progress[task.id]
      const state = cardState(task, progress)
      if (state.kind !== 'stuck') continue
      const question = progress?.activity.question
      items.push({
        key: `${BUILTIN_KINDS.stuck}:${task.id}`,
        kind: BUILTIN_KINDS.stuck,
        taskId: task.id,
        title: task.title,
        evidence: trimEvidence([stuckReason(state), ago(state.at, snapshot.now), projectOf(task)]),
        ...(question?.includes('\n') ? { message: question } : {}),
        since: state.at ?? task.launchedAt ?? 0,
        actions: [openTerminalAction(task.id)],
      })
    }
    return items
  },
}

const stoppedSource: AttentionSource = {
  kind: BUILTIN_KINDS.stopped,
  order: 3,
  collect(snapshot) {
    const items: AttentionItem[] = []
    for (const task of runningCards(snapshot)) {
      if (task.id === snapshot.viewingTaskId) continue
      const progress = snapshot.progress[task.id]
      const state = cardState(task, progress)
      if (state.kind !== 'stopped' || !isStopUnread(snapshot.seenStops, task.id, state.at)) continue
      items.push({
        key: `${BUILTIN_KINDS.stopped}:${task.id}`,
        kind: BUILTIN_KINDS.stopped,
        taskId: task.id,
        title: task.title,
        evidence: trimEvidence([firstLine(progress?.lastReply), ago(state.at, snapshot.now), projectOf(task)]),
        ...(progress?.lastReply?.trim() ? { message: progress.lastReply } : {}),
        since: state.at ?? 0,
        actions: [
          {
            id: 'reply',
            label: '回覆',
            settles: true,
            input: { kind: 'text', placeholder: '回覆 agent', submitLabel: '送出', open: true },
            run: async (a, text) => {
              await a.reply(task.id, text ?? '')
              a.markStopSeen(task.id, state.at)
            },
          },
          { ...openTerminalAction(task.id), primary: false },
          { id: 'mark-read', label: '標成已讀', settles: true, run: (a) => a.markStopSeen(task.id, state.at) },
        ],
      })
    }
    return items
  },
}

function waitsOnReviewers(pr: PrPanel): boolean {
  return pr.state === 'open' || pr.state === 'draft'
}

const prCommentsSource: AttentionSource = {
  kind: BUILTIN_KINDS.prComments,
  order: 4,
  collect(snapshot) {
    const items: AttentionItem[] = []
    for (const task of [...snapshot.board.in_progress, ...snapshot.board.done]) {
      const pr = snapshot.prs[task.id]
      if (!pr || !waitsOnReviewers(pr)) continue
      const unread = pr.comments.filter((c) => isCommentUnread(snapshot.seenPrs[task.id], pr.number, c))
      if (unread.length === 0) continue
      const newest = unread.reduce((a, b) => (b.createdAt > a.createdAt ? b : a))
      const oldest = unread.reduce((a, b) => (b.createdAt < a.createdAt ? b : a))
      const latest = newest.summary ? `${newest.author}：${newest.summary}` : newest.author
      items.push({
        key: `${BUILTIN_KINDS.prComments}:${task.id}`,
        kind: BUILTIN_KINDS.prComments,
        taskId: task.id,
        title: task.title,
        evidence: trimEvidence([latest, `${unread.length} 則未讀`, `PR #${pr.number}`]),
        since: Date.parse(oldest.createdAt) || 0,
        actions: [
          { id: 'open-comments', label: '看留言', primary: true, run: (a) => a.openComments(task.id) },
          { id: 'mark-read', label: '標成已讀', settles: true, run: (a) => a.markPrSeen(task.id, pr) },
        ],
      })
    }
    return items
  },
}

const sources: AttentionSource[] = [stuckSource, stoppedSource, prCommentsSource]

/** Another feature's items (taste verify, taste proposals) join the queue through this. */
export function registerAttentionSource(source: AttentionSource): () => void {
  sources.push(source)
  return () => {
    const at = sources.indexOf(source)
    if (at >= 0) sources.splice(at, 1)
  }
}

export function collectAttention(snapshot: AttentionSnapshot, from: readonly AttentionSource[] = sources): AttentionItem[] {
  const order = new Map(from.map((s) => [s.kind, s.order]))
  const items: AttentionItem[] = []
  for (const source of from) {
    try {
      items.push(...source.collect(snapshot))
    } catch {
      // One broken source must not blank the whole queue.
    }
  }
  return items.sort((a, b) => (order.get(a.kind) ?? 99) - (order.get(b.kind) ?? 99) || a.since - b.since)
}


export function itemsFor(items: readonly AttentionItem[], taskId: string): { first: AttentionItem; rest: number } | null {
  const mine = items.filter((i) => i.taskId === taskId)
  return mine.length ? { first: mine[0], rest: mine.length - 1 } : null
}

/** Cards that wait on the person, in queue order, each once. */
export function waitingTaskIds(items: readonly AttentionItem[]): string[] {
  const ids: string[] = []
  for (const item of items) if (item.taskId && !ids.includes(item.taskId)) ids.push(item.taskId)
  return ids
}

/** The column shown with waiting cards first; the stored order is left alone. */
export function pinWaiting<T extends { id: string }>(tasks: readonly T[], waitingIds: readonly string[]): T[] {
  const byId = new Map(tasks.map((t) => [t.id, t]))
  const pinned = waitingIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
  const pinnedIds = new Set(pinned.map((t) => t.id))
  return [...pinned, ...tasks.filter((t) => !pinnedIds.has(t.id))]
}

export const PR_POLL_MS = 60_000
export const PR_NO_PR_POLL_MS = 5 * 60_000

export interface PrPollEntry {
  /** When the last request for this card was sent; absent = never. */
  at?: number
  /** What the last answer said. */
  result?: 'pr' | 'no-pr' | 'closed' | 'error'
}

/** Which cards to ask `gh` about now: running cards, and Done cards whose PR is still open. */
export function prPollTargets(
  board: Pick<BoardState, 'in_progress' | 'done'>,
  seen: Record<string, PrPollEntry | undefined>,
  now: number
): string[] {
  const due = (id: string): boolean => {
    const entry = seen[id]
    if (!entry?.at) return true
    if (entry.result === 'closed') return false
    const wait = entry.result === 'no-pr' ? PR_NO_PR_POLL_MS : PR_POLL_MS
    return now - entry.at >= wait
  }
  const running = board.in_progress
    .filter((t) => t.role !== 'master' && t.worktreePath && !t.noBranch && !t.inPlace)
    .map((t) => t.id)
  const finished = board.done.filter((t) => t.outcome?.pr?.state === 'OPEN').map((t) => t.id)
  return [...running, ...finished].filter(due)
}
