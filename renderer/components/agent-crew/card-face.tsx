import { contextShare, type CrewDashboard } from '@/lib/agent-crew'
import type { AgentSeat, ResolvedSkin, SeatStatus, Task, TaskProgress } from '@/lib/types'

import { avatarFor, formatTokens, tokensTotal } from './crew-parts'
import { SkinFrame, type SkinFrameData } from './skin-frame'
import { ANIMATION_CLASS } from './skin-style'

export interface CardFaceProps {
  skin: ResolvedSkin
  seat: AgentSeat
  index: number
  status: SeatStatus
  statusText: string
  hint?: string
  /** The card whose work the face shows. */
  task?: Task
  progress?: TaskProgress | null
  todos?: { done: number; total: number } | null
  row?: CrewDashboard['rows'][number]
  onSelect: () => void
}

/**
 * One seat drawn by the skin's card template (layout `card`). The template is a
 * picture: the button over it opens the seat, and the hidden text says what the
 * picture shows.
 */
export function CardFace({ skin, seat, index, status, statusText, hint, task, progress, todos, row, onSelect }: CardFaceProps) {
  const card = skin.card!
  const captain = seat.kind === 'captain'
  const avatar = avatarFor(skin, seat, index)
  const hp = Math.round((1 - contextShare(progress?.contextTokens)) * 100)
  const used = tokensTotal(progress?.totalUsage ?? task?.usage)
  const seatTokens = tokensTotal(row?.tokens) + tokensTotal(row?.coordination)
  const done = row?.done ?? 0
  // A captain's task is its own master card; its title says nothing new.
  const title = !captain && task ? task.title : ''
  const data: SkinFrameData = {
    values: {
      name: seat.name,
      tag: captain ? '隊長' : '基礎',
      unit: skin.unit,
      status: statusText,
      hint: hint ?? '',
      hp: String(hp),
      task: title,
      project: title ? task?.projectName ?? '' : '',
      branch: title ? task?.branch ?? '' : '',
      todos: todos ? `${todos.done}/${todos.total}` : '',
      damage: used ? formatTokens(used) : '',
      model: [seat.agentCli, seat.model, seat.effort].filter(Boolean).join(' · '),
      done: String(done),
      running: String(status.running),
      limit: String(status.limit),
      tokens: formatTokens(seatTokens),
    },
    vars: { '--hp': hp, '--running': status.running, '--limit': status.limit, '--done': done, '--status-color': `var(--crew-${status.status})` },
    attrs: { status: status.status, kind: captain ? 'captain' : 'worker', waiting: status.waitingFor },
    ...(avatar ? { avatar: { src: avatar.sprites[status.status], animationClass: ANIMATION_CLASS[avatar.animation[status.status]] } } : {}),
  }
  return (
    <div className="relative" style={{ height: card.height }}>
      <SkinFrame template={card.html} data={data} className="absolute inset-0 size-full" />
      <button
        type="button"
        onClick={onSelect}
        aria-label={`${seat.name} 詳情`}
        className="absolute inset-0 rounded-xl outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      />
      <div className="sr-only">
        <p>{statusText}</p>
        {hint && <p>{hint}</p>}
        {title && <p>{title}</p>}
        <p>{status.running} / {status.limit}</p>
        <p>HP {hp}，完成 {done}</p>
      </div>
    </div>
  )
}
