import { useEffect, useState } from 'react'

import {
  registerAttentionSource,
  type AttentionAction,
  type AttentionItem,
  type AttentionSnapshot,
  type TasteSnapshotEntry,
} from '@/lib/attention'
import { approveTaste, dismissTasteVerify, listTaste, onTasteChanged, rejectTaste, retireTaste, verifyTaste } from '@/lib/api'
import { LAYER_LABELS, TASTE_LAYERS, proposalQueueItem, verifyQueueItem } from '@/lib/taste'

export const TASTE_KINDS = { verify: 'verify', proposal: 'taste_proposal' } as const

/** Every taste entry of every ledger, kept fresh while the ledgers change. */
export function useTasteEntries(): TasteSnapshotEntry[] {
  const [entries, setEntries] = useState<TasteSnapshotEntry[]>([])
  useEffect(() => {
    let active = true
    const load = () => {
      void listTaste().then(
        (views) => {
          if (!active) return
          setEntries(views.flatMap((v) => v.entries.map((entry) => ({ entry, projectPath: v.project?.path ?? null }))))
        },
        () => undefined
      )
    }
    load()
    const off = onTasteChanged(load)
    return () => {
      active = false
      off()
    }
  }, [])
  return entries
}

function cardOf(snapshot: AttentionSnapshot, taskId: string | undefined) {
  if (!taskId) return undefined
  return [...snapshot.board.backlog, ...snapshot.board.in_progress, ...snapshot.board.done].find((t) => t.id === taskId)
}

function verifySource(snapshot: AttentionSnapshot): AttentionItem[] {
  const taste = snapshot.taste ?? []
  const statement = (id: string) => taste.find((t) => t.entry.id === id && t.entry.status !== 'retired')?.entry.statement ?? null
  const items: AttentionItem[] = []
  for (const task of snapshot.board.in_progress) {
    const shown = verifyQueueItem(task, statement)
    if (!shown || !task.tasteVerify) continue
    const first = task.tasteVerify.items?.[0]
    const actions: AttentionAction[] = [
      { id: 'open-diff', label: '看這段 diff', primary: true, run: (a) => a.openDiff(task.id, first?.file) },
      { id: 'verify-again', label: '交給 agent 再修一次', settles: true, run: () => void verifyTaste(task.id) },
      { id: 'accept', label: '接受現況', settles: true, run: () => void dismissTasteVerify(task.id) },
    ]
    if (first?.entryId && statement(first.entryId)) {
      const entryId = first.entryId
      actions.push({
        id: 'retire',
        label: '這條不對？',
        input: { kind: 'text', placeholder: '一句理由', submitLabel: '廢除這條品味' },
        run: async (_a, reason) => {
          await retireTaste({ entryId, reason: reason ?? '' })
          if (task.tasteVerify!.findings <= 1) await dismissTasteVerify(task.id)
        },
      })
    }
    items.push({
      key: `${TASTE_KINDS.verify}:${task.id}`,
      kind: TASTE_KINDS.verify,
      taskId: task.id,
      title: shown.title,
      evidence: [...shown.facts, ...(shown.more ? [shown.more] : [])],
      details: shown.details,
      since: task.tasteVerify.updatedAt,
      actions,
    })
  }
  return items
}

function proposalSource(snapshot: AttentionSnapshot): AttentionItem[] {
  const items: AttentionItem[] = []
  for (const { entry, projectPath } of snapshot.taste ?? []) {
    if (entry.status !== 'proposed' || entry.mergedInto) continue
    const sourceTask = cardOf(snapshot, entry.evidence.find((e) => e.taskId)?.taskId)
    const project = projectPath ?? sourceTask?.projectPath
    const shown = proposalQueueItem(entry, sourceTask?.title, snapshot.now)
    const approve = (layer?: string) => approveTaste({
      entryId: entry.id,
      ...(layer ? { layer: layer as (typeof TASTE_LAYERS)[number] } : {}),
      ...(project ? { projectPath: project } : {}),
    })
    const actions: AttentionAction[] = []
    if (entry.scope !== 'personal' || project) {
      actions.push(
        { id: 'approve', label: '核准並建立升級卡', primary: true, settles: true, run: async () => void (await approve()) },
        {
          id: 'change-layer',
          label: '改層級…',
          settles: true,
          input: { kind: 'choice', options: TASTE_LAYERS.map((l) => ({ value: l, label: LAYER_LABELS[l] })) },
          run: async (_a, layer) => void (await approve(layer)),
        }
      )
    }
    actions.push({
      id: 'reject',
      label: '拒絕…',
      settles: true,
      input: { kind: 'text', placeholder: '拒絕的理由（必填）', submitLabel: '拒絕' },
      run: async (_a, reason) => void (await rejectTaste({ entryId: entry.id, reason: reason ?? '' })),
    })
    items.push({
      key: `${TASTE_KINDS.proposal}:${entry.id}`,
      kind: TASTE_KINDS.proposal,
      // Decided on the card it came from; with no running or done card it waits under 更多 › 品味提案.
      taskId: sourceTask && !snapshot.board.backlog.includes(sourceTask) ? sourceTask.id : null,
      title: shown.title,
      evidence: shown.facts,
      details: shown.details,
      since: entry.proposal?.at ?? entry.updatedAt,
      actions,
    })
  }
  return items
}

registerAttentionSource({ kind: TASTE_KINDS.verify, order: 2, collect: verifySource })
registerAttentionSource({ kind: TASTE_KINDS.proposal, order: 5, collect: proposalSource })
