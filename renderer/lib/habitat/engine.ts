import * as THREE from 'three'

import type { HabitatTheme, Look } from '../../../packages/core/src/habitat-theme'
import type { Models } from './assets/models'
import type { Bake } from './bake/format'
import { createCameraRig } from './camera'
import type { CreateEngine, HabitatEngine, LabelSpot, Resident, SharedUniforms, Stage, World } from './contract'
import { createGpuTimer, type GpuTimer } from './gpu'
import { createStage } from './light'
import { createPacer } from './pacer'
import { createResidents } from './residents'
import { buildWorld } from './world'

/** Longest step the scene advances by; slower than this and it runs in slow motion rather than jumping. */
const MAX_STEP = 0.1

const reason = (err: unknown) => (err instanceof Error ? err.message : String(err))

const INERT: HabitatEngine = {
  setTheme() {}, setLight() {}, setLook() {}, setResidents() {}, setCamera() {}, focus() {}, zoom() {}, home() {}, setInset() {}, setActive() {}, setReducedMotion() {}, setMeasuring() {}, dispose() {},
}

export const createEngine: CreateEngine = (canvas, events) => {
  let renderer: THREE.WebGLRenderer
  try {
    // The stage draws to its own targets and smooths edges there.
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
  } catch (err) {
    events.onError(`這台電腦無法顯示 3D 場景：${reason(err)}`)
    return INERT
  }

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 600)
  const shared: SharedUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.8, 0.4).normalize() },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uWind: { value: new THREE.Vector2(0.5, 0.2) },
  }

  let stage: Stage | null = null
  let world: World | null = null
  let theme: HabitatTheme | null = null
  let look: Look | null = null
  let bake: Bake | null = null
  let models: Models = new Map()
  let people: Resident[] = []
  /** Counts what `setLight` was asked for; an older one gives up. */
  let asked = 0
  let reduced = false
  let active = false
  let lost = false
  /** Drawing threw; it waits for the next theme instead of throwing every frame. */
  let broken = false
  let disposed = false
  let width = 0
  let height = 0
  let frame = 0
  let last = 0
  const spots: LabelSpot[] = []
  let timer: GpuTimer | null = null
  let measured = { frames: 0, ms: 0 }

  const deviceRatio = () => Math.min(window.devicePixelRatio || 1, 2)
  const pacer = createPacer(deviceRatio())
  const residents = createResidents(scene)
  const rig = createCameraRig(canvas, camera, {
    onClick: (x, y) => events.onPick(residents.pick(camera, x, y)),
    onCamera: (mode) => events.onCamera(mode),
    onLetGo: () => events.onLetGo(),
    hit: (at) => residents.hover(at && residents.pick(camera, at.x, at.y)),
    crowd: residents.bodies,
  })

  const applySize = () => {
    renderer.setPixelRatio(pacer.ratio)
    renderer.setSize(width, height, false)
    stage?.resize(width, height, pacer.ratio)
  }

  const measure = () => {
    width = canvas.clientWidth
    height = canvas.clientHeight
    if (!width || !height) return
    pacer.setMax(deviceRatio())
    rig.resize(width, height)
    applySize()
  }

  /** Puts a theme on screen, or leaves everything as it was and says why. */
  const show = (next: HabitatTheme, light: Bake | null, things: Models) => {
    const before = world
    const beforeTheme = theme
    let built: World | null = null
    try {
      if (!stage) {
        stage = createStage(renderer, scene, shared)
        stage.setReducedMotion(reduced)
        if (width && height) stage.resize(width, height, pacer.ratio)
      }
      const fresh = built = buildWorld(next, shared, light, things)
      fresh.setLook(look ?? next.look)
      if (before) scene.remove(before.group)
      scene.add(fresh.group)
      stage.setTheme(next, fresh.heightAt, light !== null)
      stage.setLook(look ?? next.look)
      residents.setTheme(next, fresh)
      rig.setTheme(next, fresh)
    } catch (err) {
      if (built) {
        scene.remove(built.group)
        built.dispose()
      }
      if (before && beforeTheme) {
        scene.add(before.group)
        try {
          stage?.setTheme(beforeTheme, before.heightAt, bake !== null)
          stage?.setLook(look ?? beforeTheme.look)
        } catch { broken = true }
      }
      events.onError(`無法顯示主題「${next.name}」：${reason(err)}`)
      return
    }
    world = built
    theme = next
    bake = light
    models = things
    broken = false
    before?.dispose()
  }

  /** Shaders for baked light are made beside the frames: only once they all are is it put on. */
  const relight = (next: Bake | null) => {
    const mine = ++asked, on = world!, before = bake
    if (next === before) return
    const put = () => {
      if (mine !== asked || disposed || world !== on) return
      try {
        on.setLight(next)
        stage!.setBaked(next !== null)
        bake = next
      } catch (err) {
        events.onError(`無法換上光影：${reason(err)}`)
      }
    }
    if (before || !next || lost || broken) return put()
    try {
      on.setLight(next, true)
      stage!.prepareBaked(camera)
    } finally {
      on.setLight(before, true)
    }
    const fresh = [...(renderer.info.programs ?? [])] as unknown as { isReady(): boolean }[]
    const wait = () => {
      if (mine !== asked || disposed || world !== on) return
      if (lost || fresh.every((program) => program.isReady())) put()
      else setTimeout(wait, 50)
    }
    setTimeout(wait, 50)
  }

  const canDraw = () => active && !lost && !broken && !disposed && !document.hidden && width > 0 && height > 0 && world !== null

  const draw = (now: number) => {
    frame = 0
    if (!canDraw()) return
    frame = requestAnimationFrame(draw)
    const passed = now - last
    last = now
    if (pacer.sample(passed)) applySize()
    const dt = Math.min(MAX_STEP, Math.max(0.001, passed / 1000))
    try {
      residents.update(dt, camera)
      rig.update(dt)
      world!.update(dt, camera)
      timer?.begin()
      try { stage!.render(camera, dt) } finally { timer?.end() }
      residents.labels(camera, width, height, spots)
    } catch (err) {
      broken = true
      events.onError(`場景繪製失敗：${reason(err)}`)
      return
    }
    events.onLabels(spots)
    if (!timer) return
    // The first frame after a pause or a new theme measures the wait.
    if (passed < 1000) { measured.frames++; measured.ms += passed }
    if (measured.ms < 1000) return
    events.onPace({ frame: measured.ms / measured.frames, gpu: timer.take(), scale: pacer.ratio / deviceRatio() })
    measured = { frames: 0, ms: 0 }
  }

  const wake = () => {
    if (frame || !canDraw()) return
    last = performance.now()
    frame = requestAnimationFrame(draw)
  }

  // three restores its own state first (its listener is older); what was drawn
  // into render targets (sky light, mirrors, shadows) is gone and is made again.
  const onLost = () => { lost = true }
  const onRestored = () => {
    lost = false
    if (timer) timer = createGpuTimer(renderer.getContext() as WebGL2RenderingContext)
    stage?.dispose()
    stage = null
    if (theme) show(theme, bake, models)
    wake()
  }

  canvas.addEventListener('webglcontextlost', onLost)
  canvas.addEventListener('webglcontextrestored', onRestored)
  document.addEventListener('visibilitychange', wake)
  const observer = new ResizeObserver(() => { measure(); wake() })
  observer.observe(canvas)
  measure()

  return {
    setTheme(next, light = null, things = new Map()) {
      if (disposed) return
      asked++
      show(next, light, things)
      wake()
    },
    setLight(next) {
      if (!disposed && world && stage) relight(next)
    },
    setLook(next) {
      look = next
      world?.setLook(next)
      stage?.setLook(next)
    },
    setResidents(next) {
      people = next
      try {
        residents.set(people)
      } catch (err) {
        events.onError(`無法建立角色：${reason(err)}`)
      }
    },
    setCamera: rig.setMode,
    focus(id) {
      rig.follow(id === null ? null : (out) => residents.place(id, out))
    },
    zoom: rig.zoom,
    home: rig.home,
    setInset: rig.setInset,
    setActive(next) {
      active = next
      if (!next) rig.release()
      wake()
    },
    setReducedMotion(next) {
      reduced = next
      stage?.setReducedMotion(next)
      residents.setReducedMotion(next)
      rig.setReducedMotion(next)
    },
    setMeasuring(on) {
      if (on === (timer !== null)) return
      timer = on ? createGpuTimer(renderer.getContext() as WebGL2RenderingContext) : null
      measured = { frames: 0, ms: 0 }
    },
    dispose() {
      if (disposed) return
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      document.removeEventListener('visibilitychange', wake)
      canvas.removeEventListener('webglcontextlost', onLost)
      canvas.removeEventListener('webglcontextrestored', onRestored)
      rig.dispose()
      residents.dispose()
      world?.dispose()
      stage?.dispose()
      renderer.dispose()
    },
  }
}
