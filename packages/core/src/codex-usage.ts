import { withCodexAppServer } from './codex-models'
import type { OpenJsonLinesChannel } from './json-lines-process'
import type { PlanUsageWindow } from './plan-usage'

export type CodexUsageSnapshot =
  | { status: 'unavailable' }
  | { status: 'ok'; capturedAt: number; fiveHour: PlanUsageWindow | null; sevenDay: PlanUsageWindow | null }

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export function parseCodexUsage(result: Record<string, unknown>, now = Date.now()): CodexUsageSnapshot {
  const buckets = result.rateLimitsByLimitId
  const bucket = (record(buckets) ? buckets.codex : null) ?? result.rateLimits
  if (!record(bucket) || (bucket.limitId != null && bucket.limitId !== 'codex')) return { status: 'unavailable' }
  let fiveHour: PlanUsageWindow | null = null
  let sevenDay: PlanUsageWindow | null = null
  for (const entry of [bucket.primary, bucket.secondary]) {
    if (!record(entry)) continue
    const { usedPercent, resetsAt, windowDurationMins } = entry
    if (typeof usedPercent !== 'number' || !Number.isFinite(usedPercent)) continue
    const end = typeof resetsAt === 'number' && Number.isFinite(resetsAt) && resetsAt > 0 ? resetsAt * 1000 : null
    const reset = end !== null && now >= end
    const window = { usedPercent: reset ? 0 : Math.min(100, Math.max(0, usedPercent)), resetsAt: end, reset }
    if (windowDurationMins === 300) fiveHour = window
    if (windowDurationMins === 10080) sevenDay = window
  }
  if (!fiveHour && !sevenDay) return { status: 'unavailable' }
  return { status: 'ok', capturedAt: now, fiveHour, sevenDay }
}

export async function fetchCodexUsage(version: string, open?: OpenJsonLinesChannel): Promise<CodexUsageSnapshot> {
  try {
    return await withCodexAppServer(version, async (request) =>
      parseCodexUsage(await request('account/rateLimits/read')), open)
  } catch {
    return { status: 'unavailable' }
  }
}

export function createCodexUsageReader(version: string, fetch = fetchCodexUsage) {
  let cached: Promise<CodexUsageSnapshot> | undefined
  let expiresAt = 0
  return () => {
    const now = Date.now()
    if (!cached || now >= expiresAt) {
      expiresAt = now + 30_000
      cached = fetch(version)
    }
    return cached
  }
}
