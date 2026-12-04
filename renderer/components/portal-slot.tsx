import { useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

/** A detached element to portal into, created once per component. */
export function useDetachedContainer(className: string): HTMLDivElement | null {
  const [container] = useState(() => {
    if (typeof document === 'undefined') return null
    const element = document.createElement('div')
    element.className = className
    return element
  })
  return container
}

/** Adopts a detached container, so what is portalled into it moves here without remounting. */
export function PortalSlot({ container, className }: { container: HTMLDivElement | null; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const slot = ref.current
    if (slot && container && container.parentElement !== slot) slot.appendChild(container)
  })
  return <div ref={ref} className={cn('flex min-h-0 min-w-0 flex-1 flex-col', className)} />
}
