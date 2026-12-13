import type { AgentSeat, ResolvedSkin, SeatStatus, SeatStatusKind, UsageTotals } from '@/lib/types'
import { cn } from '@/lib/utils'

import { ANIMATION_CLASS, STATUS_DOT, STATUS_TONE } from './skin-style'

/** The skin avatar a seat shows: its own pick, or one by position when the skin has no such id. */
export function avatarFor(skin: ResolvedSkin, seat: Pick<AgentSeat, 'avatar'>, index: number) {
  return skin.avatars.find((a) => a.id === seat.avatar) ?? skin.avatars[index % skin.avatars.length]
}

export function SeatAvatar({
  skin,
  seat,
  index,
  status,
  size = 56,
  className,
}: {
  skin: ResolvedSkin
  seat: Pick<AgentSeat, 'avatar' | 'name'>
  index: number
  status: SeatStatusKind
  size?: number
  className?: string
}) {
  const avatar = avatarFor(skin, seat, index)
  if (!avatar) return null
  return (
    <img
      src={avatar.sprites[status]}
      alt=""
      width={size}
      height={size}
      draggable={false}
      className={cn('shrink-0 select-none object-contain', ANIMATION_CLASS[avatar.animation[status]], className)}
    />
  )
}

/** Status text: the skin names the state; how it waits is the app's own words. */
export function statusLabel(skin: ResolvedSkin, status: SeatStatus | { status: SeatStatusKind; waitingFor?: SeatStatus['waitingFor'] }): string {
  const base = skin.states[status.status].label
  if (status.status !== 'waiting') return base
  if (status.waitingFor === 'permission') return `${base}・等待權限`
  if (status.waitingFor === 'quota') return `${base}・用量上限`
  return `${base}・等你輸入`
}

export function StatusPill({
  skin,
  status,
  className,
}: {
  skin: ResolvedSkin
  status: SeatStatus | { status: SeatStatusKind; waitingFor?: SeatStatus['waitingFor'] }
  className?: string
}) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium', STATUS_TONE[status.status], className)}>
      <span aria-hidden className={cn('size-1.5 rounded-full', STATUS_DOT[status.status])} />
      {statusLabel(skin, status)}
    </span>
  )
}

export function tokensTotal(u: UsageTotals | undefined): number {
  if (!u) return 0
  return u.input + u.output + u.cacheRead + u.cacheWrite
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

export function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error)
  // Core errors arrive as "CODE: message" over the bridge; the person reads the message.
  return raw.replace(/^Error invoking remote method '[^']+': /, '').replace(/^[A-Z_]+: /, '')
}

export function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code === 'string') return code
  const m = /^([A-Z_]{3,}):/.exec(error instanceof Error ? error.message : '')
  return m?.[1]
}
