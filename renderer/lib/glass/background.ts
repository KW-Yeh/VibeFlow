import type { ResolvedAppearance } from '@/lib/types'

export function backgroundUrl(appearance: ResolvedAppearance): string | null {
  return appearance.background ? `/appearance/background?v=${appearance.background.version}` : null
}
