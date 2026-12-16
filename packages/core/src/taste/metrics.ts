import { TASTE_LAYERS, type CatchMoment, type TasteEntry, type TasteLayer, type TasteLedger } from './types'

export const WEEK_MS = 7 * 86_400_000
export const TREND_WEEKS = 8

export interface TasteMetrics {
  total: number
  layerCounts: Record<TasteLayer, number>
  docTrend: { weekStart: number; count: number }[]
  agreement: { decided: number; agreed: number; rate: number | null }
  recentCatches: { entryId: string; moments: CatchMoment[] }[]
  measured: CatchMoment[]
  inferred: CatchMoment[]
}

const SHORT_LABELS: Record<TasteLayer, string> = { code: '程式碼', static: '靜態', verify: '驗證', doc: '文件' }

const live = (e: TasteEntry) => !e.mergedInto

function retiredAt(e: TasteEntry): number | null {
  return e.status === 'retired' ? ([...e.decisions].reverse().find((d) => d.verdict === 'retired')?.at ?? e.updatedAt) : null
}

function layerAt(e: TasteEntry, t: number): TasteLayer | null {
  const gone = retiredAt(e)
  if (gone !== null && gone <= t) return null
  let layer: TasteLayer | null = null
  for (const h of e.layerHistory) if (h.at <= t) layer = h.layer
  return layer
}

export function tasteMetrics(ledgers: TasteLedger[], now: number): TasteMetrics {
  const entries = ledgers.flatMap((l) => l.entries).filter(live)
  const layerCounts = Object.fromEntries(TASTE_LAYERS.map((l) => [l, 0])) as Record<TasteLayer, number>
  for (const e of entries) {
    if (e.layer && e.status !== 'retired' && e.status !== 'rejected') layerCounts[e.layer] += 1
  }
  const docTrend = Array.from({ length: TREND_WEEKS }, (_, i) => {
    const weekStart = now - (TREND_WEEKS - i) * WEEK_MS
    const weekEnd = weekStart + WEEK_MS
    return { weekStart, count: entries.filter((e) => layerAt(e, weekEnd) === 'doc').length }
  })
  let decided = 0
  let agreed = 0
  for (const e of entries) {
    for (const d of e.decisions) {
      if (d.verdict === 'retired') continue
      decided += 1
      if (d.verdict === 'approved' && d.layer === d.proposedLayer) agreed += 1
    }
  }
  return {
    total: entries.length,
    layerCounts,
    docTrend,
    agreement: { decided, agreed, rate: decided ? agreed / decided : null },
    recentCatches: entries
      .filter((e) => e.catches.length)
      .map((e) => ({ entryId: e.id, moments: [...e.catches].sort((a, b) => a.at - b.at).slice(-5).map((c) => c.moment) })),
    measured: ['production', 'review', 'diff', 'verify', 'static'],
    inferred: ['structure'],
  }
}

export function metricsLine(m: TasteMetrics): string | null {
  if (m.total === 0) return null
  const layers = TASTE_LAYERS.map((l) => `${SHORT_LABELS[l]} ${m.layerCounts[l]}`).join(' · ')
  const first = m.docTrend[0]?.count ?? 0
  const last = m.docTrend.at(-1)?.count ?? 0
  const parts = [`品味：${layers}`, `文件層近 ${TREND_WEEKS} 週 ${first} → ${last}`]
  if (m.agreement.decided) parts.push(`AI 與你一致 ${m.agreement.agreed}/${m.agreement.decided}`)
  return parts.join('｜')
}
