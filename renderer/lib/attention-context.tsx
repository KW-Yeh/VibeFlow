import { createContext, useCallback, useContext, useMemo, useRef, useState, type MutableRefObject, type ReactNode } from 'react'

import {
  applyDeferred,
  collectAttention,
  type AttentionAction,
  type AttentionActions,
  type AttentionItem,
} from '@/lib/attention'
import { markPrCommentsSeen, useSeenPrComments } from '@/lib/seen-pr-comments'
import { markStopSeen, useSeenStops } from '@/lib/seen-stops'
import { useTasteEntries } from '@/lib/taste-attention'
import { usePrComments } from '@/lib/use-pr-comments'
import type { BoardState, TaskProgress } from '@/lib/types'

export interface AttentionFailure {
  itemKey: string
  message: string
  retry: () => void
}

export interface AttentionValue {
  /** In queue order, 稍後 applied. */
  items: AttentionItem[]
  count: number
  /** Pushes an item to the end of the queue until the page is reloaded. */
  defer(key: string): void
  /** Runs an action; one that settles the item reports a failure instead of throwing. */
  perform(item: AttentionItem, action: AttentionAction, value?: string): void
  /** Settled here, so the page can tell that from an item some other place took care of. */
  settledKeys: ReadonlySet<string>
  failure: AttentionFailure | null
  dismissFailure(): void
  /** Set by 看留言: the card whose PR panel should open, and a counter so asking twice works. */
  commentsRequest: { taskId: string; nonce: number } | null
  /** Set by 看這段 diff: the card and the file whose diff should open. */
  diffRequest: { taskId: string; file?: string; nonce: number } | null
  /** Opens 等你 on the given item. */
  openQueue(itemKey: string): void
}

const EMPTY: AttentionValue = {
  items: [],
  count: 0,
  defer: () => undefined,
  perform: () => undefined,
  settledKeys: new Set(),
  failure: null,
  dismissFailure: () => undefined,
  commentsRequest: null,
  diffRequest: null,
  openQueue: () => undefined,
}

const AttentionContext = createContext<AttentionValue>(EMPTY)

export const useAttention = () => useContext(AttentionContext)

export function AttentionProvider({
  board,
  progress,
  view,
  selectedTaskId,
  openTerminal,
  onOpenQueue,
  valueRef,
  children,
}: {
  board: BoardState
  progress: Record<string, TaskProgress | undefined>
  view: string
  selectedTaskId: string | null
  /** Selects the card in 任務詳情. */
  openTerminal: (taskId: string) => void
  onOpenQueue: (itemKey: string) => void
  /** Lets the page, which sits above this provider, read the queue (a notification opens the item). */
  valueRef?: MutableRefObject<AttentionValue | null>
  children: ReactNode
}) {
  const seenStops = useSeenStops()
  const seenPrs = useSeenPrComments()
  const prs = usePrComments(board)
  const [deferred, setDeferred] = useState<string[]>([])
  const [failure, setFailure] = useState<AttentionFailure | null>(null)
  const [settledKeys, setSettledKeys] = useState<ReadonlySet<string>>(new Set())
  const [commentsRequest, setCommentsRequest] = useState<AttentionValue['commentsRequest']>(null)
  const [diffRequest, setDiffRequest] = useState<AttentionValue['diffRequest']>(null)
  const nonce = useRef(0)
  const taste = useTasteEntries()

  const viewingTaskId = view === 'workspace' ? selectedTaskId : null
  const collected = useMemo(
    () => collectAttention({ board, progress, seenStops, seenPrs, prs, viewingTaskId, taste, now: Date.now() }),
    [board, progress, seenStops, seenPrs, prs, viewingTaskId, taste]
  )
  const items = useMemo(() => applyDeferred(collected, deferred), [collected, deferred])

  const actions = useMemo<AttentionActions>(
    () => ({
      openTerminal,
      openComments: (taskId) => {
        openTerminal(taskId)
        setCommentsRequest({ taskId, nonce: ++nonce.current })
      },
      markStopSeen,
      openDiff: (taskId, file) => {
        openTerminal(taskId)
        setDiffRequest({ taskId, ...(file ? { file } : {}), nonce: ++nonce.current })
      },
      markPrSeen: (taskId, pr) => markPrCommentsSeen(taskId, pr.number, pr.comments),
    }),
    [openTerminal]
  )

  const perform = useCallback(
    (item: AttentionItem, action: AttentionAction, value?: string) => {
      const run = () => {
        setFailure(null)
        if (action.settles) setSettledKeys((current) => new Set(current).add(item.key))
        Promise.resolve()
          .then(() => action.run(actions, value))
          .catch((err: unknown) => {
            setSettledKeys((current) => {
              const next = new Set(current)
              next.delete(item.key)
              return next
            })
            setFailure({ itemKey: item.key, message: err instanceof Error ? err.message : String(err), retry: run })
          })
      }
      run()
    },
    [actions]
  )

  const value = useMemo<AttentionValue>(
    () => ({
      items,
      count: items.length,
      defer: (key) => setDeferred((current) => [...current.filter((k) => k !== key), key]),
      perform,
      settledKeys,
      failure,
      dismissFailure: () => setFailure(null),
      commentsRequest,
      diffRequest,
      openQueue: onOpenQueue,
    }),
    [items, perform, settledKeys, failure, commentsRequest, diffRequest, onOpenQueue]
  )
  if (valueRef) valueRef.current = value
  return <AttentionContext.Provider value={value}>{children}</AttentionContext.Provider>
}
