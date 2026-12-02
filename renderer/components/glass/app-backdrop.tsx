import { useEffect, useRef } from 'react'

import { backgroundUrl } from '@/lib/glass/background'
import { startGlass, supportsRefraction, type GlassController } from '@/lib/glass/surfaces'
import type { ResolvedAppearance } from '@/lib/types'

/** The background image (or the built-in gradient) under the whole app, and the filters its glass panels refract it through. */
export function AppBackdrop({ appearance }: { appearance: ResolvedAppearance }) {
  const defsRef = useRef<SVGDefsElement>(null)
  const controller = useRef<GlassController | null>(null)
  const visibility = appearance.visibility / 100
  const initialVisibility = useRef(visibility)

  useEffect(() => {
    const root = document.documentElement
    root.dataset.glass = supportsRefraction() ? 'refract' : 'soft'
    if (root.dataset.glass === 'refract' && defsRef.current) {
      controller.current = startGlass(defsRef.current, initialVisibility.current)
    }
    return () => {
      controller.current?.stop()
      controller.current = null
      delete root.dataset.glass
    }
  }, [])

  useEffect(() => {
    document.documentElement.style.setProperty('--glass-visibility', String(visibility))
    controller.current?.setVisibility(visibility)
  }, [visibility])

  const url = backgroundUrl(appearance)
  return (
    <>
      <div aria-hidden className="app-backdrop">
        {url ? (
          <div className="absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url("${url}")` }} />
        ) : (
          <div className="glass-default-backdrop absolute inset-0" />
        )}
        <div className="app-backdrop-frost absolute inset-0" />
      </div>
      <svg aria-hidden width="0" height="0" className="pointer-events-none fixed">
        <defs ref={defsRef} />
      </svg>
    </>
  )
}
