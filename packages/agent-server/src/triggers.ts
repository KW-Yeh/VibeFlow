/* When a schedule is due. Its own reading of five-field cron, in the time zone it was written for. */
import { LIMITS } from './types'

const FIELDS: readonly [name: string, min: number, max: number][] = [['分', 0, 59], ['時', 0, 23], ['日', 1, 31], ['月', 1, 12], ['星期', 0, 7]]

function field(text: string, i: number): Set<number> {
  const [name, min, max] = FIELDS[i]
  const out = new Set<number>()
  for (const part of text.split(',')) {
    const m = /^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/.exec(part)
    const [from, to] = !m ? [NaN, NaN] : m[1] === '*' ? [min, max] : m[1].includes('-') ? m[1].split('-').map(Number) : [Number(m[1]), m[2] ? max : Number(m[1])]
    const step = Number(m?.[2] ?? 1)
    if (!(from >= min && to <= max && from <= to && step >= 1)) throw new Error(`排程的「${name}」看不懂：${text}`)
    for (let v = from; v <= to; v += step) out.add(i === 4 ? v % 7 : v)
  }
  return out
}

/** The zone's clock at `at`, as if it were UTC. */
function wall(at: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(at)
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second'))
}

/** When the zone's clock shows `local`; a time skipped in spring comes an hour later, one that comes twice counts once. */
function instant(local: number, timezone: string): number {
  const first = local - (wall(local, timezone) - local)
  const at = local - (wall(first, timezone) - first)
  return wall(at, timezone) === local ? at : Math.max(first, at)
}

/** The next time after `after`; null when there is none within five years. */
export function nextCron(cron: string, timezone: string, after: number): number | null {
  const parts = cron.trim().split(/\s+/)
  if (parts.length !== 5) throw new Error('排程要有五個欄位：分 時 日 月 星期')
  const [minutes, hours, days, months, weekdays] = parts.map(field)
  const inOrder = (set: Set<number>) => [...set].sort((a, b) => a - b)
  const [anyDay, anyWeekday] = [parts[2].startsWith('*'), parts[4].startsWith('*')]
  const start = new Date(wall(after, timezone))
  for (let i = 0; i < 5 * 366; i += 1) {
    const day = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + i))
    if (!months.has(day.getUTCMonth() + 1)) continue
    const [byDay, byWeekday] = [days.has(day.getUTCDate()), weekdays.has(day.getUTCDay())]
    // As cron has it: with both given, either will do.
    if (!(anyDay || anyWeekday ? byDay && byWeekday : byDay || byWeekday)) continue
    for (const h of inOrder(hours)) {
      for (const m of inOrder(minutes)) {
        const at = instant(day.getTime() + (h * 60 + m) * 60_000, timezone)
        if (at > after) return at
      }
    }
  }
  return null
}

/** What is wrong with it, or null. */
export function checkCron(cron: string, timezone: string, now: number): string | null {
  try {
    let at = nextCron(cron, timezone, now)
    if (at === null) return '這個排程永遠不會到'
    // Enough to pass through every hour of a day at the shortest interval there is.
    for (let i = 0; i < 100 && at !== null; i += 1) {
      const next = nextCron(cron, timezone, at)
      if (next !== null && next - at < LIMITS.minIntervalMs) return '週期最短是 15 分鐘'
      at = next
    }
    return null
  } catch (err) {
    return err instanceof RangeError ? `不認得的時區：${timezone}` : (err as Error).message
  }
}
