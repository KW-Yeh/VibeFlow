export const BACKGROUND_EXTS = ['png', 'jpg', 'webp'] as const
export type BackgroundExt = (typeof BACKGROUND_EXTS)[number]

export interface AppearanceSettings {
  /** The uploaded image in `<storeDir>/appearance/background.<ext>`; `version` busts browser caches. */
  background?: { ext: BackgroundExt; version: number }
  /** 0–100: how much of the background shows through the glass. */
  visibility?: number
}

export interface ResolvedAppearance {
  background: { ext: BackgroundExt; version: number } | null
  visibility: number
}

export const DEFAULT_BACKGROUND_VISIBILITY = 35

export function resolveAppearanceSettings(settings?: { appearance?: AppearanceSettings }): ResolvedAppearance {
  const a = (settings?.appearance ?? {}) as Record<string, unknown>
  const v = a.visibility
  const visibility = typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : DEFAULT_BACKGROUND_VISIBILITY
  const bg = a.background as Record<string, unknown> | undefined
  const background =
    bg && typeof bg === 'object' && BACKGROUND_EXTS.includes(bg.ext as BackgroundExt) && typeof bg.version === 'number' && Number.isFinite(bg.version)
      ? { ext: bg.ext as BackgroundExt, version: bg.version }
      : null
  return { background, visibility }
}
