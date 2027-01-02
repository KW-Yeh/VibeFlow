import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { LocateFixed, Maximize, ZoomIn, ZoomOut } from 'lucide-react'

import type { HabitatStatus } from '../../../packages/core/src/habitat'
import type { HabitatTheme, Look } from '../../../packages/core/src/habitat-theme'
import { Status, SURFACE } from '@/components/habitat/parts'
import { IconButton } from '@/components/ui/icon-button'
import { loadBake, type Lit } from '@/lib/habitat/bake/load'
import type { HabitatEngine, Inset, LabelSpot, Pace, Resident } from '@/lib/habitat/contract'
import { insetOf, labelReach, placeLabels, STATUS_WORD, type LabelBox } from '@/lib/habitat-view'
import { errorText } from '@/lib/use-canvas'
import { cn } from '@/lib/utils'

/** After an error, how long without a frame before the scene counts as gone. */
const STILL_MS = 2000

/** How near the pointer must be, in pixels, for a small name to open. */
const POINT_AT = 48

interface LabelNode {
  root: HTMLButtonElement
  words: HTMLElement
  /** What it is doing: written here, never by React, as it can change on any frame. */
  doing: HTMLElement
  /** 0 = to be measured again: its words changed, or it was never on screen. */
  width: number
  height: number
  /** How far above its agent it hangs now; eased, so making way is not a jump. */
  lift: number
}

/**
 * The drawing and the names over it. The engine lives as long as this does;
 * everything else reaches it as calls. Names are moved straight in the DOM,
 * every frame, without React.
 */
export function HabitatScene({ themeId, changing, loadingName, loadingColors, theme, models, look, residents, selected, active, following, light, measuring, onPace, onFollowing, onLetGo, onPick, onTrouble, onFail }: {
  themeId: string
  /** Another theme was picked and is on its way. */
  changing: boolean
  /** For the wait: the theme being built (null = something covers the scene, so nothing is said), and the colours of who lives there. */
  loadingName: string | null
  loadingColors: readonly string[]
  theme: HabitatTheme
  /** The version of each of the library's models it uses. */
  models: Readonly<Record<string, string>>
  look: Look
  residents: Resident[]
  /** The one the view goes to and stays with. */
  selected: string | null
  active: boolean
  /** The view goes to `selected`; off = it stays where the person has it. */
  following: boolean
  /** The theme's light worked out beforehand; null = lit live. */
  light: Lit | null
  measuring: boolean
  onPace: (pace: Pace) => void
  onFollowing: (on: boolean) => void
  /** The person moved the view off the one it followed. */
  onLetGo: () => void
  onPick: (id: string | null) => void
  /** Something went wrong, and what was there is still drawn. */
  onTrouble: (message: string) => void
  /** The scene cannot be drawn. */
  onFail: (reason: string) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const nodes = useRef(new Map<string, LabelNode>())
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const [engine, setEngine] = useState<HabitatEngine | null>(null)
  /** The theme the engine has, and the one a frame was drawn of since: between the two it builds and compiles shaders. */
  const [built, setBuilt] = useState<string | null>(null)
  const [shown, setShown] = useState<string | null>(null)
  /** The theme the engine has, and where the light on it came from. */
  const lit = useRef<{ theme: HabitatTheme | null; url: string | null }>({ theme: null, url: null })
  const [builds, setBuilds] = useState(0)
  const awaited = useRef<string | null>(null)
  const reducedMotion = useReducedMotion() ?? false

  const now = useRef({ light, theme, residents, selected, active, onPace, onLetGo, onPick, onTrouble, onFail })
  now.current = { light, theme, residents, selected, active, onPace, onLetGo, onPick, onTrouble, onFail }

  useEffect(() => {
    let live = true
    let made: HabitatEngine | null = null
    const full = new Set<string>()
    const boxes = new Map<string, LabelBox>()

    let drawnAt = 0
    let check: ReturnType<typeof setTimeout> | undefined

    // The engine says what is wrong, not whether it goes on: frames that keep coming do.
    const onError = (message: string) => {
      if (!drawnAt) return now.current.onFail(message)
      const since = drawnAt
      now.current.onTrouble(message)
      clearTimeout(check)
      check = setTimeout(() => {
        if (drawnAt === since && now.current.active && !document.hidden) now.current.onFail(message)
      }, STILL_MS)
    }

    const onLabels = (spots: readonly LabelSpot[]) => {
      // A theme that could not be shown leaves the one before it drawing, which ends the wait as well.
      if (awaited.current) setShown(awaited.current)
      awaited.current = null
      drawnAt = performance.now()
      const { theme: shown, residents: all, selected: chosen } = now.current
      const always = shown.ui.labels === 'always'
      boxes.clear()
      for (const spot of spots) {
        const node = nodes.current.get(spot.id)
        if (!node) continue
        const doing = spot.activity ?? STATUS_WORD[all.find((r) => r.id === spot.id)?.mood ?? 'idle']
        if (node.doing.textContent !== doing) {
          node.doing.textContent = doing
          node.width = 0
        }
        if (!node.width) {
          node.width = node.words.offsetWidth
          node.height = node.words.offsetHeight
        }
        const at = pointer.current
        const near = at !== null && Math.abs(at.x - spot.x) < POINT_AT && at.y > spot.y - POINT_AT && at.y < spot.y + POINT_AT * 2
        const waits = all.some((r) => r.id === spot.id && r.mood === 'waiting')
        boxes.set(spot.id, { width: node.width, height: node.height, rank: spot.id === chosen ? 3 : near ? 2 : waits ? 1 : 0 })
      }
      const far = always ? labelReach(shown) : 0
      const places = placeLabels(spots, boxes, { width: canvas.current?.clientWidth ?? 0, far, full })
      full.clear()
      for (const place of places) {
        const node = nodes.current.get(place.id)
        if (!node) continue
        if (place.mode === 'full') full.add(place.id)
        if (node.root.dataset.mode !== place.mode) node.root.dataset.mode = place.mode
        if (place.mode === 'hidden') continue
        const anchor = spots.find((s) => s.id === place.id)!.y
        node.lift += (anchor - place.y - node.lift) * 0.25
        node.root.style.transform = `translate3d(${place.x.toFixed(1)}px, ${(anchor - node.lift).toFixed(1)}px, 0)`
      }
    }

    void (async () => {
      if (!document.createElement('canvas').getContext('webgl2')) throw new Error('這個瀏覽器沒有 WebGL2')
      const { createEngine } = await import('@/lib/habitat/engine')
      if (!live || !canvas.current) return
      made = createEngine(canvas.current, {
        onPick: (id) => now.current.onPick(id),
        onLabels,
        // First person has no way in for now (camera.ts, FIRST_PERSON).
        onCamera: () => undefined,
        onLetGo: () => now.current.onLetGo(),
        onError,
        onPace: (pace) => now.current.onPace(pace),
      })
      setEngine(made)
    })().catch((err: unknown) => { if (live) now.current.onFail(errorText(err)) })

    return () => {
      live = false
      clearTimeout(check)
      made?.dispose()
      setEngine(null)
    }
  }, [])

  // A theme that breaks the drawing must not break the page around it.
  const tell = (work: (e: HabitatEngine) => void) => {
    if (!engine) return
    try {
      work(engine)
    } catch (err) {
      now.current.onFail(errorText(err))
    }
  }
  useEffect(() => tell((e) => e.setReducedMotion(reducedMotion)), [engine, reducedMotion])
  useEffect(() => {
    if (!engine) return
    let current = true
    let frame = 0
    const from = now.current.light
    const bake = from ? loadBake(from) : Promise.resolve(null)
    // With the engine's own code: three.js has no place in the first bundle.
    const things = Object.keys(models).length ? import('@/lib/habitat/assets/models').then((m) => m.loadModels(models)) : Promise.resolve(undefined)
    const shapes = import('@/lib/habitat/world/meshes').then((m) => m.loadMeshes(theme))
    const bodies = import('@/lib/habitat/world/refine-ahead').then((m) => m.refineAhead(theme))
    const build = () => void Promise.all([bake, things, shapes, bodies]).then(([light, found]) => {
      if (!current) return
      awaited.current = themeId
      tell((e) => e.setTheme(theme, light, found))
      setBuilt(themeId)
      lit.current = { theme, url: light && from ? from.url : null }
      setBuilds((n) => n + 1)
    }, (err: unknown) => { if (current) now.current.onTrouble(errorText(err)) })
    const stop = () => { current = false; cancelAnimationFrame(frame) }
    // A designer's change to the theme on screen shows at once.
    if (built === themeId) { build(); return stop }
    // Building holds up the page: the waiting screen has to be painted before it.
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(build) })
    return stop
  }, [engine, theme, models, themeId])
  // Light that came later, or was switched, goes onto what is there: nothing is built again.
  useEffect(() => {
    const url = light?.url ?? null
    if (!engine || lit.current.theme !== theme || lit.current.url === url) return
    let current = true
    void (light ? loadBake(light) : Promise.resolve(null)).then((bake) => {
      if (!current || (light && !bake)) return
      lit.current.url = url
      tell((e) => e.setLight(bake))
    })
    return () => { current = false }
  }, [engine, theme, builds, light?.url])
  useEffect(() => tell((e) => e.setLook(look)), [engine, look])
  useEffect(() => tell((e) => e.setResidents(residents)), [engine, residents])
  // Another theme starts from its whole view, so the one looked at is gone to again.
  useEffect(() => tell((e) => e.focus(following ? selected : null)), [engine, selected, following, built, theme.name])
  useEffect(() => tell((e) => e.setActive(active)), [engine, active])
  useEffect(() => tell((e) => e.setMeasuring(measuring)), [engine, measuring])

  // After every render, as the page moves its panels by rendering; between renders, when one or the window changes size.
  const measure = useRef<() => void>(() => undefined)
  useEffect(() => {
    if (!engine || !canvas.current) return
    const stage = canvas.current
    const page = stage.closest('[data-habitat-page]')
    let told: Inset | null = null
    const watched = new Set<Element>([stage])
    const read = () => {
      const covers = [...(page?.querySelectorAll('[data-habitat-cover]') ?? [])]
      for (const cover of covers) {
        if (watched.has(cover)) continue
        watched.add(cover)
        observer.observe(cover)
      }
      const inset = insetOf(stage.getBoundingClientRect(), covers.map((cover) => cover.getBoundingClientRect()))
      if (told && told.left === inset.left && told.right === inset.right && told.bottom === inset.bottom) return
      told = inset
      tell((e) => e.setInset(inset))
    }
    const observer = new ResizeObserver(read)
    observer.observe(stage)
    measure.current = read
    return () => {
      observer.disconnect()
      measure.current = () => undefined
    }
  }, [engine])
  useEffect(() => measure.current())

  return (
    <div
      className="absolute inset-0 overflow-hidden bg-card"
      onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect()
        pointer.current = { x: event.clientX - box.left, y: event.clientY - box.top }
      }}
      onPointerLeave={() => { pointer.current = null }}
    >
      <canvas ref={canvas} role="application" aria-label={`${theme.name}：${residents.length} 個 agent。方向鍵轉動，加號與減號縮放，0 看全景；用名冊選取每一個。`} className="absolute inset-0 size-full touch-none outline-none focus-visible:outline-3 focus-visible:-outline-offset-3 focus-visible:outline-ring/50" />
      {residents.map((resident) => (
        <SceneLabel key={resident.id} id={resident.id} name={resident.name} color={resident.color} status={resident.mood} selected={resident.id === selected} nodes={nodes.current} onPick={onPick} />
      ))}
      {engine && (
        <div role="group" aria-label="視角" className={cn(SURFACE, 'absolute right-3 top-3 flex items-center gap-0.5 p-1')}>
          <IconButton aria-label="跟著說話的人" aria-pressed={following} title={following ? '跟著說話的人：開。移動畫面會暫停' : '跟著說話的人：關'} onClick={() => onFollowing(!following)} className={cn(following && 'bg-accent text-foreground')}><LocateFixed className="size-4" /></IconButton>
          <IconButton aria-label="放大" title="放大（滾輪或 +）" onClick={() => tell((e) => e.zoom(-0.7))}><ZoomIn className="size-4" /></IconButton>
          <IconButton aria-label="縮小" title="縮小（滾輪或 -）" onClick={() => tell((e) => e.zoom(0.7))}><ZoomOut className="size-4" /></IconButton>
          <IconButton aria-label="看全景" title="看全景（0）。按住空白鍵拖曳可以平移" onClick={() => tell((e) => e.home())}><Maximize className="size-4" /></IconButton>
        </div>
      )}
      <SceneLoading name={loadingName} colors={loadingColors} done={!changing && shown === themeId} />
    </div>
  )
}

const NOBODY = ['var(--muted-foreground)', 'var(--muted-foreground)', 'var(--muted-foreground)']

/**
 * What stands in for the scene until it is drawn: the first agents, in their colours, hopping in turn.
 * Only transform and opacity move, which goes on while building holds up the page.
 */
export function SceneLoading({ name, colors, done = false }: { name: string | null; colors: readonly string[]; done?: boolean }) {
  const [gone, setGone] = useState(false)
  useEffect(() => {
    if (!done) return setGone(false)
    const faded = setTimeout(() => setGone(true), 500)
    return () => clearTimeout(faded)
  }, [done])
  if (gone && done) return null
  return (
    <div data-habitat-loading className={cn('pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-4 bg-card px-6 text-center', done && 'opacity-0 transition-opacity duration-500 motion-reduce:duration-0')}>
      {name !== null && (
        <>
          <div aria-hidden="true" className="flex gap-3.5">
            {[...colors, ...NOBODY].slice(0, 3).map((color, i) => (
              <span key={i} className="flex w-5 flex-col items-center gap-1.5">
                <span className="habitat-hop size-5 rounded-full" style={{ background: color, animationDelay: `${i * 160}ms` }} />
                <span className="habitat-hop-shadow h-1 w-4 rounded-full bg-foreground/25" style={{ animationDelay: `${i * 160}ms` }} />
              </span>
            ))}
          </div>
          <div role="status" className="space-y-1">
            <p className="text-sm font-medium text-foreground">正在布置「{name}」</p>
            <p className="text-xs leading-5 text-muted-foreground">正在準備模型與光影，畫好就會出現。</p>
          </div>
        </>
      )}
    </div>
  )
}

function SceneLabel({ id, name, color, status, selected, nodes, onPick }: {
  id: string
  name: string
  color: string
  status: HabitatStatus
  selected: boolean
  nodes: Map<string, LabelNode>
  onPick: (id: string) => void
}) {
  const root = useRef<HTMLButtonElement>(null)
  const words = useRef<HTMLSpanElement>(null)
  const doing = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (!root.current || !words.current || !doing.current) return
    nodes.set(id, { root: root.current, words: words.current, doing: doing.current, width: 0, height: 0, lift: nodes.get(id)?.lift ?? 0 })
  }, [id, name, nodes])
  useEffect(() => () => { nodes.delete(id) }, [id, nodes])
  return (
    // The roster holds the same agents for the keyboard and for screen readers.
    <button
      ref={root}
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      data-mode="hidden"
      data-habitat-label={id}
      onClick={() => onPick(id)}
      className="group absolute left-0 top-0 size-0 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[mode=hidden]:invisible"
    >
      <span
        ref={words}
        className="absolute bottom-0 left-0 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-background/85 ring-1 ring-border py-1 pl-2 pr-2.5 text-xs opacity-0 transition-opacity group-data-[mode=dot]:pointer-events-none group-data-[mode=full]:opacity-100 motion-reduce:transition-none"
        style={selected ? { boxShadow: `0 0 0 1.5px ${color}` } : undefined}
      >
        <span className="font-medium text-foreground">{name}</span>
        <Status status={status} wordRef={doing} />
      </span>
      <span
        className="absolute bottom-0 left-0 size-3 -translate-x-1/2 rounded-full border-2 border-background opacity-0 transition-opacity group-data-[mode=dot]:opacity-100 group-data-[mode=full]:pointer-events-none motion-reduce:transition-none"
        style={{ background: color }}
      />
    </button>
  )
}
