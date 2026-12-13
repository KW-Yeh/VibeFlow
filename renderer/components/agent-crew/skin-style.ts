import type { CSSProperties } from 'react'

import type { PaletteKey, ResolvedSkin, SkinAnimation } from '@/lib/types'

// A skin only ever reaches the page as data: images through <img src="data:…">,
// words as text nodes, colours as the page-scoped CSS variables below, and
// motion as one of the predefined classes in globals.css (agent-crew D6).

const VAR: Record<PaletteKey, string> = {
  accent: '--crew-accent',
  surface: '--crew-surface',
  idle: '--crew-idle',
  working: '--crew-working',
  waiting: '--crew-waiting',
  stopped: '--crew-stopped',
  error: '--crew-error',
}

/** Every palette variable, to carry into a skin template's frame. */
export const CREW_VARS = Object.values(VAR)

export function paletteStyle(skin: ResolvedSkin | null | undefined): CSSProperties {
  const style: Record<string, string> = {}
  if (!skin) return style
  for (const key of Object.keys(VAR) as PaletteKey[]) {
    const value = skin.palette[key]
    // Only #rrggbb passes validation; anything else is ignored rather than trusted.
    if (value && /^#[0-9a-fA-F]{6}$/.test(value)) style[VAR[key]] = value
  }
  return style as CSSProperties
}

export const ANIMATION_CLASS: Record<SkinAnimation, string> = {
  none: '',
  bob: 'crew-anim-bob',
  wander: 'crew-anim-wander',
  sleep: 'crew-anim-sleep',
  pulse: 'crew-anim-pulse',
}

export const STATUS_TONE = {
  idle: 'text-[var(--crew-idle)] bg-[var(--crew-idle)]/15',
  working: 'text-[var(--crew-working)] bg-[var(--crew-working)]/15',
  waiting: 'text-[var(--crew-waiting)] bg-[var(--crew-waiting)]/15',
  stopped: 'text-[var(--crew-stopped)] bg-[var(--crew-stopped)]/15',
  error: 'text-[var(--crew-error)] bg-[var(--crew-error)]/15',
} as const

export const STATUS_DOT = {
  idle: 'bg-[var(--crew-idle)]',
  working: 'bg-[var(--crew-working)]',
  waiting: 'bg-[var(--crew-waiting)]',
  stopped: 'bg-[var(--crew-stopped)]',
  error: 'bg-[var(--crew-error)]',
} as const
