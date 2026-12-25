import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import {
  collectAttention,
  type AttentionAction,
  type AttentionActions,
  type AttentionItem,
} from '@/lib/attention'
import { replyToTask } from '@/lib/api'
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
  /** Most urgent first. */
  items: AttentionItem[]
  /** Runs an action; a failure is reported here instead of thrown. Resolves whether it went through. */
  perform(item: AttentionItem, action: AttentionAction, value?: string): Promise<boolean>
  /** Being settled, or settled and not gone from the items yet. */
  settledKeys: ReadonlySet<string>
  failure: AttentionFailure | null
  dismissFailure(): void
  /** Set by 看留言: the card whose PR panel should open, and a counter so asking twice works. */
  commentsRequest: { taskId: string; nonce: number } | null
  /** Set by 看這段 diff: the card and the file whose diff should open. */
  diffRequest: { taskId: string; file?: string; nonce: number } | null
}

const EMPTY: AttentionValue = {
  items: [],
  perform: async () => false,
  settledKeys: new Set(),
  failure: null,
  dismissFailure: () => undefined,
  commentsRequest: null,
  diffRequest: null,
}

const AttentionContext = createContext<AttentionValue>(EMPTY)

export const useAttention = () => useContext(AttentionContext)

export function AttentionProvider({
  board,
  progress,
  view,
  selectedTaskId,
  openTerminal,
  children,
}: {
  board: BoardState
  progress: Record<string, TaskProgress | undefined>
  view: string
  selectedTaskId: string | null
  /** Selects the card in 任務詳情. */
  openTerminal: (taskId: string) => void
  children: ReactNode
}) {
  const seenStops = useSeenStops()
  const seenPrs = useSeenPrComments()
  const prs = usePrComments(board)
  const [failure, setFailure] = useState<AttentionFailure | null>(null)
  const [settledKeys, setSettledKeys] = useState<ReadonlySet<string>>(new Set())
  const [commentsRequest, setCommentsRequest] = useState<AttentionValue['commentsRequest']>(null)
  const [diffRequest, setDiffRequest] = useState<AttentionValue['diffRequest']>(null)
  const nonce = useRef(0)
  const taste = useTasteEntries()

  const viewingTaskId = view === 'workspace' ? selectedTaskId : null
  const items = useMemo(
    () => collectAttention({ board, progress, seenStops, seenPrs, prs, viewingTaskId, taste, now: Date.now() }),
    [board, progress, seenStops, seenPrs, prs, viewingTaskId, taste]
  )

  // A card's next stop has the same key as its last one, which must not still count as settled.
  useEffect(() => {
    setSettledKeys((current) => {
      const next = [...current].filter((key) => items.some((item) => item.key === key))
      return next.length === current.size ? current : new Set(next)
    })
  }, [items])

  const actions = useMemo<AttentionActions>(
    () => ({
      openTerminal,
      reply: async (taskId, text) => {
        if (!(await replyToTask(taskId, text))) throw new Error('沒有連上 VibeFlow，回覆沒有送出')
      },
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
        return Promise.resolve()
          .then(() => action.run(actions, value))
          .then(() => true, (err: unknown) => {
            setSettledKeys((current) => {
              const next = new Set(current)
              next.delete(item.key)
              return next
            })
            setFailure({ itemKey: item.key, message: err instanceof Error ? err.message : String(err), retry: () => void run() })
            return false
          })
      }
      return run()
    },
    [actions]
  )

  const value = useMemo<AttentionValue>(
    () => ({
      items,
      perform,
      settledKeys,
      failure,
      dismissFailure: () => setFailure(null),
      commentsRequest,
      diffRequest,
    }),
    [items, perform, settledKeys, failure, commentsRequest, diffRequest]
  )
  return <AttentionContext.Provider value={value}>{children}</AttentionContext.Provider>
}
