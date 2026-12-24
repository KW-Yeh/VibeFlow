// What a running card's state is lives in core (the phone reads it too); how it is drawn lives here.
import type { CardState } from '../../packages/core/src/card-state'

export * from '../../packages/core/src/card-state'

/** The props StatusMark draws a state with. */
export function cardStateMark(state: CardState): { dot: string; spinning: boolean; label: string; pulse?: boolean } {
  const label = state.detail ? `${state.label}：${state.detail}` : state.label
  switch (state.kind) {
    case 'working':
    case 'background':
    case 'verifying':
      return { dot: 'bg-primary', spinning: true, label }
    case 'verify_needs_you':
    case 'stuck':
      return { dot: 'bg-warning', spinning: false, label, pulse: true }
    case 'quota':
      return { dot: 'bg-transparent ring-[1.5px] ring-warning', spinning: false, label }
    case 'stopped':
      return { dot: 'bg-muted-foreground/70', spinning: false, label }
  }
}
