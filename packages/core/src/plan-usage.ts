import fs from 'fs'
import os from 'os'
import path from 'path'

export interface PlanUsageWindow {
  usedPercent: number
  /** ms since epoch */
  resetsAt: number | null
  reset: boolean
}

export type PlanUsageSnapshot =
  | { status: 'missing'; path: string }
  | { status: 'invalid'; path: string }
  | {
      status: 'ok'
      path: string
      /** ms since epoch */
      capturedAt: number | null
      fiveHour: PlanUsageWindow | null
      sevenDay: PlanUsageWindow | null
    }

/** Written by the user's own Claude Code status line script; VibeFlow only reads it (docs/features/plan-usage). */
export function planUsagePath(home = os.homedir()): string {
  return path.join(home, '.claude', 'usage-snapshot.json')
}

function seconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value * 1000 : null
}

export function planWindow(usedPercent: unknown, resetsAt: number | null, now: number): PlanUsageWindow | null {
  if (typeof usedPercent !== 'number' || !Number.isFinite(usedPercent)) return null
  const reset = resetsAt !== null && now >= resetsAt
  return { usedPercent: reset ? 0 : Math.min(100, Math.max(0, usedPercent)), resetsAt, reset }
}

function readWindow(value: unknown, now: number): PlanUsageWindow | null {
  if (!value || typeof value !== 'object') return null
  const { used_percentage, resets_at } = value as Record<string, unknown>
  return planWindow(used_percentage, seconds(resets_at), now)
}

export function readPlanUsage(file = planUsagePath(), now = Date.now()): PlanUsageSnapshot {
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { status: 'missing', path: file }
    return { status: 'invalid', path: file }
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return { status: 'invalid', path: file }
  }
  if (!data || typeof data !== 'object') return { status: 'invalid', path: file }
  const { captured_at, rate_limits } = data as Record<string, unknown>
  if (!rate_limits || typeof rate_limits !== 'object') return { status: 'invalid', path: file }
  const limits = rate_limits as Record<string, unknown>
  const fiveHour = readWindow(limits.five_hour, now)
  const sevenDay = readWindow(limits.seven_day, now)
  if (!fiveHour && !sevenDay) return { status: 'invalid', path: file }
  return { status: 'ok', path: file, capturedAt: seconds(captured_at), fiveHour, sevenDay }
}
