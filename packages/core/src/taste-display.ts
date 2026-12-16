import type { Task, TaskTasteVerify } from './store'
import type { TasteEntry, TasteLayer } from './taste/types'

export type VerifyTone = 'active' | 'passed' | 'needs_you'
export interface VerifyDisplay { tone: VerifyTone; label: string; detail?: string }

const EIGHT_WEEKS_MS = 8 * 7 * 24 * 60 * 60 * 1000

export function verifyDisplay(v: TaskTasteVerify | undefined): VerifyDisplay | null {
  if (!v) return null
  const rounds = `${v.round}/${v.maxRounds}`
  switch (v.status) {
    case 'checking':
    case 'reviewing':
      return { tone: 'active', label: `驗收中 ${rounds}` }
    case 'fixing':
      return { tone: 'active', label: `修正中 ${rounds}` }
    case 'passed':
      return { tone: 'passed', label: '驗收通過' }
    case 'needs_you':
      return { tone: 'needs_you', label: '需要你', detail: `驗收 ${rounds}：${v.findings} 項待你決定` }
    case 'stalled':
      return { tone: 'needs_you', label: '需要你', detail: '驗收停住：agent 沒有結束回合' }
    case 'failed':
      return { tone: 'needs_you', label: '需要你', detail: `驗收失敗：${v.error ?? '未知原因'}` }
  }
}

export interface TasteQueueItem {
  kind: 'taste_verify' | 'taste_proposal'
  /** Verify: the card's id. Proposal: the entry's id. */
  id: string
  title: string
  /** At most three lines: the judgement's basis. */
  facts: string[]
  /** 「還有 n 項」, absent when there is nothing more. */
  more?: string
  /** Scores, evidence and history: folded away until opened. */
  details: string[]
}

const MAX_FACTS = 3

export const LAYER_LABELS: Record<TasteLayer, string> = {
  code: '程式碼',
  static: '靜態檢查',
  verify: '驗收',
  doc: '文件',
}

export function verifyQueueItem(task: Pick<Task, 'id' | 'title' | 'tasteVerify'>, tasteOf: (entryId: string) => string | null = () => null): TasteQueueItem | null {
  const display = verifyDisplay(task.tasteVerify)
  if (!task.tasteVerify || display?.tone !== 'needs_you') return null
  const v = task.tasteVerify
  const items = v.items ?? []
  const facts: string[] = []
  if (v.status === 'needs_you' && items.length > 0) {
    const first = items[0]
    facts.push(first.problem)
    if (first.file) facts.push(first.file)
    const cited = first.entryId ? tasteOf(first.entryId) : null
    facts.push(cited ? `品味：${cited}` : '新候選')
  } else if (display.detail) {
    facts.push(display.detail)
  }
  const rest = Math.max(0, v.findings - 1)
  return {
    kind: 'taste_verify',
    id: task.id,
    title: task.title,
    facts: facts.slice(0, MAX_FACTS),
    ...(v.status === 'needs_you' && rest > 0 ? { more: `還有 ${rest} 項` } : {}),
    details: items.slice(1).map((i) => `${i.file ? `${i.file}：` : ''}${i.problem}`),
  }
}

export function isReproposal(entry: TasteEntry): boolean {
  return entry.status === 'proposed' && entry.layer === 'doc' && entry.repropose?.outcome === 'proposed'
}

export function proposalQueueItem(entry: TasteEntry, sourceTitle?: string, now = Date.now()): TasteQueueItem {
  const p = entry.proposal
  const facts: string[] = []
  if (p) {
    facts.push(`${entry.why || entry.statement}`)
    facts.push(`落實在${LAYER_LABELS[p.targetLayer]}層；為什麼不能更高：${p.whyNotHigher}`)
    facts.push(`必須抓到：${p.badExample}`)
  } else {
    facts.push(entry.why || entry.statement)
  }
  if (isReproposal(entry)) {
    const n = entry.catches.filter((c) => now - c.at < EIGHT_WEEKS_MS).length
    facts.splice(1, 0, `文件層近 8 週被抓到 ${n} 次`)
  }
  const details: string[] = []
  if (entry.score) details.push(`分數：重複出現 ${entry.score.recurs}、無法從程式推出 ${entry.score.notDerivable}、代價高 ${entry.score.costly}`)
  if (p) details.push(`具體變更：${p.change}`)
  for (const ev of entry.evidence.slice(0, 5)) details.push(`證據（${ev.kind}）：${ev.excerpt ?? ev.ref ?? ''}`.trim())
  if (sourceTitle) details.push(`來源卡片：${sourceTitle}`)
  return {
    kind: 'taste_proposal',
    id: entry.id,
    title: entry.statement,
    facts: facts.slice(0, MAX_FACTS),
    details,
  }
}
