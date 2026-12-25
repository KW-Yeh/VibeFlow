import { useSyncExternalStore } from 'react'

import { repeatedKeys, waitingRing } from '../../packages/core/src/canvas'
import { answersText } from '@/lib/canvas-view'
import type { Research, ScopeQuestion, TaskProposal } from '@/lib/types'

/** What the person changed on a finished plan and has not sent. */
interface Changes {
  /** The report it belongs to: a plan written again starts over. */
  of: number | undefined
  answers: Record<number, string>
  proposals?: TaskProposal[]
}

// Shared by the plan's card and its drawer, which can both be on screen:
// confirming from one must not drop what was changed in the other.
const kept = new Map<string, Changes>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export interface PlanDraft {
  questions: ScopeQuestion[]
  /** They start as what the agent suggested. */
  answers: string[]
  setAnswer(index: number, answer: string): void
  resetAnswers(): void
  /** The person wants something other than what the agent suggested. */
  changed: boolean
  /** The answers as they go back to planning. */
  text: string
  proposals: TaskProposal[]
  setProposals(next: TaskProposal[]): void
  /** Why the split cannot be confirmed as the person left it; null = it can. */
  blocker: string | null
}

function blockerOf(proposals: readonly TaskProposal[]): string | null {
  if (repeatedKeys(proposals).length) return '規劃把兩張任務寫成同一個代號，分不出誰等誰。請回覆規劃，讓它重新拆分。'
  const ring = proposals.filter((p) => waitingRing(proposals).includes(p.key))
  if (ring.length) return `${ring.map((p) => `「${p.title}」`).join('、')}互相等待，沒有一張能開始。先取消其中一個「等…」。`
  return proposals.some((p) => !p.title.trim()) ? '有任務還沒有標題。' : null
}

export function usePlanDraft(plan: Research): PlanDraft {
  const { id, reportedAt } = plan
  const stored = useSyncExternalStore(subscribe, () => kept.get(id), () => undefined)
  const mine: Changes = stored?.of === reportedAt && stored ? stored : { of: reportedAt, answers: {} }
  const set = (patch: Partial<Changes>) => {
    kept.set(id, { ...mine, ...patch })
    for (const listener of listeners) listener()
  }
  const questions = plan.scope?.questions ?? []
  const answers = questions.map((q, i) => mine.answers[i] ?? q.suggestion)
  const proposals = mine.proposals ?? plan.proposals ?? []
  return {
    questions,
    answers,
    setAnswer: (index, answer) => set({ answers: { ...mine.answers, [index]: answer } }),
    resetAnswers: () => set({ answers: {} }),
    changed: questions.some((q, i) => answers[i].trim() !== '' && answers[i].trim() !== q.suggestion),
    text: answersText(questions, answers),
    proposals,
    setProposals: (next) => set({ proposals: next }),
    blocker: blockerOf(proposals),
  }
}
