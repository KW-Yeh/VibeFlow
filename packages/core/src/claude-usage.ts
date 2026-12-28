import fs from 'fs'
import os from 'os'
import path from 'path'
import { spawnJsonLines, type OpenJsonLinesChannel } from './json-lines-process'
import { planWindow, readPlanUsage, type PlanUsageSnapshot, type PlanUsageWindow } from './plan-usage'

const TIMEOUT_MS = 20_000
/** The usage endpoint behind the CLI answers 429 when asked every minute or so. */
const INTERVAL_MS = 5 * 60_000
const MAX_BACKOFF_MS = 30 * 60_000
const REQUEST_ID = 'vibeflow-usage'
const SETTINGS_FILE = 'settings.json'

/**
 * This runs on a timer, so nothing of the user's may run with it: no hooks, no
 * MCP servers, no transcript. The settings file is relative to the cwd because
 * arguments must stay plain tokens on Windows.
 */
const CLAUDE_ARGS = [
  '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  '--no-session-persistence', '--strict-mcp-config', '--settings', SETTINGS_FILE,
]

export type ClaudeUsageSnapshot =
  | { status: 'unavailable' }
  | { status: 'ok'; capturedAt: number | null; fiveHour: PlanUsageWindow | null; sevenDay: PlanUsageWindow | null }

type Reading = Extract<ClaudeUsageSnapshot, { status: 'ok' }>

function openClaude(): ReturnType<OpenJsonLinesChannel> {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-claude-usage-'))
  fs.writeFileSync(path.join(cwd, SETTINGS_FILE), JSON.stringify({ disableAllHooks: true }))
  return spawnJsonLines('claude', CLAUDE_ARGS, {
    cwd,
    timeoutMs: TIMEOUT_MS,
    onExit: () => fs.rmSync(cwd, { recursive: true, force: true }),
  })
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function parseWindow(value: unknown, now: number): PlanUsageWindow | null {
  if (!record(value)) return null
  const end = typeof value.resets_at === 'string' ? Date.parse(value.resets_at) : NaN
  return planWindow(value.utilization, Number.isFinite(end) ? end : null, now)
}

/** Null when the CLI is too old, has no subscription login, or could not reach the endpoint. */
export function parseClaudeUsage(message: unknown, now = Date.now()): Reading | null {
  const outer = record(message) && record(message.response) ? message.response : null
  const body = outer?.subtype === 'success' && record(outer.response) ? outer.response : null
  if (!body || !record(body.rate_limits)) return null
  const fiveHour = parseWindow(body.rate_limits.five_hour, now)
  const sevenDay = parseWindow(body.rate_limits.seven_day, now)
  return fiveHour || sevenDay ? { status: 'ok', capturedAt: now, fiveHour, sevenDay } : null
}

/**
 * The control request behind `/usage`: it starts no model turn, so it costs no
 * tokens. The Agent SDK marks its shape experimental, hence the fallback to
 * the status line's snapshot in `createClaudeUsageReader`.
 */
export async function fetchClaudeUsage(open: OpenJsonLinesChannel = openClaude): Promise<Reading | null> {
  try {
    const channel = open()
    try {
      channel.send({
        type: 'control_request',
        request_id: REQUEST_ID,
        request: { subtype: 'get_usage', skip_behaviors: true },
      })
      return parseClaudeUsage(await channel.next((message) =>
        record(message) && message.type === 'control_response'
          && record(message.response) && message.response.request_id === REQUEST_ID))
    } finally {
      channel.close()
    }
  } catch {
    return null
  }
}

/** The newer of the CLI's last answer and the status line's snapshot. */
export function createClaudeUsageReader(
  fetch: () => Promise<Reading | null> = fetchClaudeUsage,
  readSnapshot: () => PlanUsageSnapshot = readPlanUsage
) {
  let last: Reading | null = null
  let inFlight: Promise<void> | undefined
  let nextAt = 0
  let failures = 0

  const ask = async () => {
    const reading = await fetch()
    if (reading) last = reading
    failures = reading ? 0 : failures + 1
    nextAt = Date.now() + Math.min(MAX_BACKOFF_MS, INTERVAL_MS * 2 ** Math.max(0, failures - 1))
  }

  return async (): Promise<ClaudeUsageSnapshot> => {
    if (!inFlight && Date.now() >= nextAt) inFlight = ask().finally(() => { inFlight = undefined })
    await inFlight

    const now = Date.now()
    const snapshot = readSnapshot()
    if (snapshot.status === 'ok' && (!last || (snapshot.capturedAt ?? 0) > (last.capturedAt ?? 0))) {
      const { capturedAt, fiveHour, sevenDay } = snapshot
      return { status: 'ok', capturedAt, fiveHour, sevenDay }
    }
    if (!last) return { status: 'unavailable' }
    // A kept answer can outlive its window.
    const again = (w: PlanUsageWindow | null) => w && planWindow(w.usedPercent, w.resetsAt, now)
    return { ...last, fiveHour: again(last.fiveHour), sevenDay: again(last.sevenDay) }
  }
}
