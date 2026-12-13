import { useCallback, useEffect, useState } from 'react'

import { getActiveSkin, onSkinsChanged } from '@/lib/api'
import type { ActiveSkin } from '@/lib/types'

/**
 * The Agent page's active skin. Fetched again whenever a skin file changes on
 * disk (CLI, a skin card, an upload) and whenever settings name another skin,
 * so a switch shows without a reload (AC-8).
 */
export function useAgentSkin(requested: string | null): { active: ActiveSkin | null; reload: () => void } {
  const [active, setActive] = useState<ActiveSkin | null>(null)
  const reload = useCallback(() => {
    void getActiveSkin().then((next) => { if (next) setActive(next) }).catch(() => {})
  }, [])
  useEffect(() => { reload() }, [reload, requested])
  useEffect(() => onSkinsChanged(reload), [reload])
  return { active, reload }
}
