import { useEffect, useMemo, useRef, useState } from 'react'

import { frameDocument } from '@/lib/skin-template'
import { cn } from '@/lib/utils'

import { ANIMATION_CLASS, CREW_VARS } from './skin-style'

export interface SkinFrameData {
  /** Text for `data-bind` / `data-if`; an empty one hides its element. */
  values: Record<string, string>
  /** CSS variables on the template's root. */
  vars?: Record<string, string | number>
  /** `data-*` attributes on the template's root. */
  attrs?: Record<string, string | undefined>
  avatar?: { src: string; animationClass: string }
}

const ANIMATIONS = Object.values(ANIMATION_CLASS).filter(Boolean)

/** Data goes in as text and attributes only: nothing a task says becomes markup. */
function fill(doc: Document, { values, vars, attrs, avatar }: SkinFrameData) {
  const root = doc.documentElement
  for (const [name, value] of Object.entries(vars ?? {})) root.style.setProperty(name, String(value))
  for (const [name, value] of Object.entries(attrs ?? {})) {
    if (value) root.setAttribute(`data-${name}`, value)
    else root.removeAttribute(`data-${name}`)
  }
  doc.querySelectorAll('[data-bind]').forEach((el) => {
    const key = el.getAttribute('data-bind')!
    if (key === 'avatar') {
      if (el.tagName !== 'IMG' || !avatar) return
      if (el.getAttribute('src') !== avatar.src) el.setAttribute('src', avatar.src)
      for (const name of ANIMATIONS) el.classList.toggle(name, name === avatar.animationClass)
      return
    }
    const value = values[key] ?? ''
    // Rewriting the same text would restart the skin's animations.
    if (el.textContent !== value) el.textContent = value
    el.toggleAttribute('hidden', value === '')
  })
  doc.querySelectorAll('[data-if]').forEach((el) => el.toggleAttribute('hidden', !values[el.getAttribute('data-if')!]))
}

/**
 * A skin's HTML/CSS. The sandbox grants no scripts, and the document's CSP no
 * network; `allow-same-origin` is only so the page can fill in the data.
 * Purely a picture: it takes no focus or clicks and is hidden from assistive
 * technology, so the caller says the same things in its own markup.
 */
export function SkinFrame({ template, data, className }: { template: string; data: SkinFrameData; className?: string }) {
  const ref = useRef<HTMLIFrameElement>(null)
  const [loads, setLoads] = useState(0)
  const srcDoc = useMemo(() => frameDocument(template), [template])

  useEffect(() => {
    const frame = ref.current
    const doc = frame?.contentDocument
    if (!frame || !doc?.body) return
    // The page's palette, defaults included, carries into the template.
    const page = getComputedStyle(frame)
    const palette = Object.fromEntries(CREW_VARS.map((name) => [name, page.getPropertyValue(name).trim()]))
    fill(doc, { ...data, vars: { ...palette, ...data.vars } })
  }, [data, loads, srcDoc])

  return (
    <iframe
      ref={ref}
      title=""
      srcDoc={srcDoc}
      sandbox="allow-same-origin"
      inert
      aria-hidden
      tabIndex={-1}
      onLoad={() => setLoads((n) => n + 1)}
      className={cn('pointer-events-none block border-0 [color-scheme:normal]', className)}
    />
  )
}
