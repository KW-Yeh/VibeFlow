const two = (n: number) => String(n).padStart(2, '0')
const clock = (d: Date) => `${two(d.getHours())}:${two(d.getMinutes())}`
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()

/** A moment as people say it: 14:02, 昨天 23:41, 12月2日 09:10. */
export function moment(at: number, now: number): string {
  const d = new Date(at)
  const today = dayStart(new Date(now))
  if (dayStart(d) >= today) return clock(d)
  if (dayStart(d) === dayStart(new Date(today - 1))) return `昨天 ${clock(d)}`
  return `${d.getMonth() + 1}月${d.getDate()}日 ${clock(d)}`
}

/** How long ago, on this phone's clock. The computer's may run ahead, so the future reads as now. */
export function ago(at: number, now: number): string {
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return '剛剛'
  if (minutes < 60) return `${minutes} 分鐘前`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} 小時前`
  return moment(at, now)
}
