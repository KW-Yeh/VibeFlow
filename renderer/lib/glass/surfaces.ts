import { buildGlassMaps, type GlassMaps } from './displacement'

const SVG_NS = 'http://www.w3.org/2000/svg'
const SIZE_STEP = 8
const MAX_FILTERS = 96
const IOR = 1.5
const THICKNESS = 0.5

/**
 * Chromium is the only engine that renders an SVG filter referenced from
 * `backdrop-filter`; WebKit can accept `url()` there and draw nothing, so
 * CSS.supports alone cannot tell them apart.
 */
export function supportsRefraction(): boolean {
  if (typeof window === 'undefined' || !window.CSS?.supports?.('backdrop-filter', 'url(#a)')) return false
  const brands = (navigator as Navigator & { userAgentData?: { brands?: { brand: string }[] } }).userAgentData?.brands
  return !!brands?.some((b) => b.brand === 'Chromium')
}

function toDataUrl(data: Uint8ClampedArray, width: number, height: number): string {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0)
  return canvas.toDataURL('image/png')
}

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, name)
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
  return node
}

interface FilterEntry {
  id: string
  node: SVGFilterElement
  blur: SVGFEGaussianBlurElement
  users: number
  lastUsed: number
}

export interface GlassController {
  setVisibility(visibility: number): void
  stop(): void
}

/** Lens blur in px for a 0–1 visibility: clearer glass shows more of the background. */
export function glassBlur(visibility: number): number {
  return 0.5 + (1 - visibility) * 2.5
}

export function startGlass(defs: SVGDefsElement, initialVisibility: number): GlassController {
  const filters = new Map<string, FilterEntry>()
  const assigned = new Map<HTMLElement, string>()
  let visibility = initialVisibility
  let seq = 0

  const sizeOf = (element: HTMLElement) => {
    const w = Math.max(SIZE_STEP, Math.round(element.offsetWidth / SIZE_STEP) * SIZE_STEP)
    const h = Math.max(SIZE_STEP, Math.round(element.offsetHeight / SIZE_STEP) * SIZE_STEP)
    const radius = Math.round(parseFloat(getComputedStyle(element).borderTopLeftRadius) || 0)
    return { w, h, radius }
  }

  const makeFilter = (key: string, w: number, h: number, radius: number): FilterEntry => {
    const bezel = Math.max(4, Math.min(10, Math.min(w, h) * 0.08))
    const maps: GlassMaps = buildGlassMaps({ width: w, height: h, radius, bezel, ior: IOR, thickness: THICKNESS })
    const id = `vf-glass-${++seq}`
    const box = { x: 0, y: 0, width: w, height: h }
    const node = el('filter', { id, ...box, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })
    const blur = el('feGaussianBlur', { in: 'SourceGraphic', stdDeviation: glassBlur(visibility), result: 'blurred' })
    const map = el('feImage', { ...box, href: toDataUrl(maps.displacement, maps.width, maps.height), preserveAspectRatio: 'none', result: 'map' })
    const displace = el('feDisplacementMap', { in: 'blurred', in2: 'map', scale: maps.maxDisplacement * 2, xChannelSelector: 'R', yChannelSelector: 'G', result: 'bent' })
    const saturate = el('feColorMatrix', { in: 'bent', type: 'saturate', values: 1.5 })
    node.append(blur, map, displace, saturate)
    defs.append(node)
    const entry = { id, node, blur, users: 0, lastUsed: performance.now() }
    filters.set(key, entry)
    return entry
  }

  const evict = () => {
    if (filters.size <= MAX_FILTERS) return
    const idle = [...filters.entries()].filter(([, f]) => f.users === 0).sort((a, b) => a[1].lastUsed - b[1].lastUsed)
    for (const [key, f] of idle.slice(0, filters.size - MAX_FILTERS)) {
      f.node.remove()
      filters.delete(key)
    }
  }

  const release = (element: HTMLElement) => {
    const key = assigned.get(element)
    if (!key) return
    assigned.delete(element)
    const f = filters.get(key)
    if (f) {
      f.users--
      f.lastUsed = performance.now()
    }
  }

  const apply = (element: HTMLElement) => {
    if (!element.isConnected || element.offsetWidth === 0) return
    const { w, h, radius } = sizeOf(element)
    const key = `${w}x${h}r${radius}`
    if (assigned.get(element) === key) return
    release(element)
    const f = filters.get(key) ?? makeFilter(key, w, h, radius)
    f.users++
    f.lastUsed = performance.now()
    assigned.set(element, key)
    element.style.backdropFilter = `url(#${f.id})`
    element.dataset.glassRefract = ''
    evict()
  }

  const resize = new ResizeObserver((entries) => {
    for (const entry of entries) apply(entry.target as HTMLElement)
  })

  const watch = (element: HTMLElement) => {
    if (assigned.has(element)) return
    resize.observe(element)
    apply(element)
  }

  const unwatch = (element: HTMLElement) => {
    resize.unobserve(element)
    release(element)
    element.style.backdropFilter = ''
    delete element.dataset.glassRefract
  }

  const scan = (root: ParentNode) => {
    if (root instanceof HTMLElement && root.matches('[data-glass]')) watch(root)
    root.querySelectorAll?.<HTMLElement>('[data-glass]').forEach(watch)
  }

  const mutations = new MutationObserver((records) => {
    for (const r of records) {
      r.removedNodes.forEach((n) => {
        if (!(n instanceof HTMLElement)) return
        if (assigned.has(n)) unwatch(n)
        n.querySelectorAll<HTMLElement>('[data-glass]').forEach((child) => assigned.has(child) && unwatch(child))
      })
      r.addedNodes.forEach((n) => n instanceof HTMLElement && scan(n))
      if (r.type === 'attributes' && r.target instanceof HTMLElement) {
        if (r.target.hasAttribute('data-glass')) watch(r.target)
        else if (assigned.has(r.target)) unwatch(r.target)
      }
    }
  })
  mutations.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-glass'] })
  scan(document.body)

  return {
    setVisibility(next) {
      visibility = next
      for (const f of filters.values()) f.blur.setAttribute('stdDeviation', String(glassBlur(visibility)))
    },
    stop() {
      mutations.disconnect()
      resize.disconnect()
      for (const element of [...assigned.keys()]) unwatch(element)
      for (const f of filters.values()) f.node.remove()
      filters.clear()
    },
  }
}
