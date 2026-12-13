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
    // A call made while the socket is still connecting can fail: ask again shortly.
    let tries = 0
    const ask = () => {
      void getActiveSkin().then(
        (next) => { if (next) setActive(next); else if (tries++ < 10) setTimeout(ask, 500) },
        () => { if (tries++ < 10) setTimeout(ask, 500) }
      )
    }
    ask()
  }, [])
  useEffect(() => { reload() }, [reload, requested])
  useEffect(() => onSkinsChanged(reload), [reload])
  return { active, reload }
}
