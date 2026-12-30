import * as THREE from 'three'

import type { CameraMode, HabitatTheme } from '../../../packages/core/src/habitat-theme'

import type { Inset, World } from './contract'
import type { FollowSpot } from './residents'
import { createNav, pushOut, type Circle, type Nav } from './residents/nav'

/** Both views of the scene and every way a person steers them. */
export interface CameraRig {
  setTheme(theme: HabitatTheme, world: World): void
  setMode(mode: CameraMode): void
  /** Fills in where to look each frame, false when it is gone; null goes back to the whole scene. */
  follow(target: ((out: FollowSpot) => boolean) | null): void
  /** Nearer (below 0) or farther, round what is looked at; one step of the wheel is about 0.3. */
  zoom(amount: number): void
  /** The whole scene, as at the start. */
  home(): void
  /** Forgets keys and pointers held down. */
  release(): void
  resize(width: number, height: number): void
  setInset(inset: Inset): void
  setReducedMotion(reduced: boolean): void
  update(dt: number): void
  dispose(): void
}

export interface CameraHooks {
  /** A press that did not drag, in normalised device coordinates. */
  onClick(x: number, y: number): void
  onCamera(mode: CameraMode): void
  /** The person moved off the one it followed. */
  onLetGo(): void
  /** Whether something under the pointer can be clicked; null when the pointer left. */
  hit(at: { x: number; y: number } | null): boolean
  /** Others on the ground a walking person bumps into. */
  crowd(): readonly Circle[]
}

/** Walking through the scene has no way in for now (agent-habitat, D14); `true` brings it back. */
const FIRST_PERSON: boolean = false
const FROM_ABOVE = 48 * Math.PI / 180
/** What an arrow key turns the scene by. */
const KEY_TURN = Math.PI / 12

const EYE = 1.6
const WALK = 2.3
const RUN = 4.4
const SHOULDERS = 0.3
/** Pixels a press may wander and still be a click. */
const SLOP = 5
/** Field of view is given for this shape of canvas; narrower ones widen it. */
const ASPECT = 1.5
const RAD = Math.PI / 180

const KEYS: Record<string, [side: number, ahead: number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1],
  KeyA: [-1, 0], ArrowLeft: [-1, 0], KeyD: [1, 0], ArrowRight: [1, 0],
}

/** What a key does to the view of the whole scene. */
const ORBIT_KEYS: Record<string, { turn?: number; lift?: number; zoom?: number } | 'home'> = {
  ArrowLeft: { turn: -KEY_TURN }, ArrowRight: { turn: KEY_TURN }, ArrowUp: { lift: KEY_TURN / 2 }, ArrowDown: { lift: -KEY_TURN / 2 },
  '+': { zoom: -0.5 }, '=': { zoom: -0.5 }, '-': { zoom: 0.5 }, 0: 'home', Home: 'home',
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2))

interface Orbit { x: number; y: number; z: number; turn: number; lift: number; far: number }

export function createCameraRig(canvas: HTMLCanvasElement, camera: THREE.PerspectiveCamera, hooks: CameraHooks): CameraRig {
  let theme: HabitatTheme | null = null
  let world: World | null = null
  let nav: Nav | null = null
  let mode: CameraMode = 'orbit'
  let width = 1
  let height = 1
  /** What panels cover now, and what it is easing to. */
  const cover: Inset = { left: 0, right: 0, bottom: 0 }
  let covered: Inset = { ...cover }
  let reduced = false
  let target: ((out: FollowSpot) => boolean) | null = null
  const spot: FollowSpot = { at: new THREE.Vector3(), heading: 0, height: 1 }
  /** Where the orbit is and where it is going. */
  const now: Orbit = { x: 0, y: 0, z: 0, turn: 0, lift: 0.5, far: 10 }
  const goal: Orbit = { ...now }
  /** How fast `now` closes on `goal`: slow for a flight, quick under the hand. */
  let haste = 12
  let farthest = 60
  const eye = { x: 0, z: 0, y: EYE, turn: 0, tilt: 0, goalTurn: 0, goalTilt: 0, vx: 0, vz: 0, stride: 0 }
  /** Metres still to walk from the wheel or a pinch. */
  let push = 0

  const keys = new Set<string>()
  const pointers = new Map<number, { x: number; y: number }>()
  let travelled = 0
  let panning = false
  /** Space is down: a drag moves the picture instead of turning it. */
  let space = false
  let pinch = 0
  let hover: { x: number; y: number } | null = null

  const orbitFrom = (from: readonly number[], to: readonly number[]): Orbit => {
    const dx = from[0] - to[0], dy = from[1] - to[1], dz = from[2] - to[2]
    const far = Math.max(0.5, Math.hypot(dx, dy, dz))
    return { x: to[0], y: to[1], z: to[2], turn: Math.atan2(dx, dz), lift: Math.asin(clamp(dy / far, -1, 1)), far }
  }

  /** Where the whole scene is seen from; `now` still has to go there. */
  const overview = () => {
    if (!theme) return
    const { orbit } = theme.camera
    Object.assign(goal, orbitFrom(orbit.from, orbit.to))
    goal.lift = FROM_ABOVE
    farthest = Math.max(goal.far * 1.8, 6)
    limit()
  }

  /** At once, for a scene just built. */
  const place = () => {
    if (!theme) return
    overview()
    Object.assign(now, goal)
    const { first } = theme.camera
    eye.x = first.from[0]
    eye.z = first.from[2]
    eye.turn = eye.goalTurn = Math.atan2(first.to[0] - eye.x, first.to[2] - eye.z)
    eye.tilt = eye.goalTilt = Math.atan2(first.to[1] - first.from[1], Math.hypot(first.to[0] - eye.x, first.to[2] - eye.z))
    eye.vx = eye.vz = 0
    eye.y = NaN
  }

  const limit = () => {
    goal.lift = clamp(goal.lift, 3 * RAD, 86 * RAD)
    goal.far = clamp(goal.far, 1.2, farthest)
    if (!theme) return
    // Where people walk, not the ground: that runs on far past everything there is to see.
    const { bounds: [w, d], orbit: { to } } = theme.camera
    goal.x = clamp(goal.x, Math.min(-w, to[0]), Math.max(w, to[0]))
    goal.z = clamp(goal.z, Math.min(-d, to[2]), Math.max(d, to[2]))
  }

  const applyFov = () => {
    const fov = theme ? theme.camera[mode].fov : camera.fov
    const aspect = Math.max(0.3, (width - cover.left - cover.right) / height)
    camera.fov = aspect >= ASPECT ? fov : Math.min(100, (2 * Math.atan((Math.tan((fov * RAD) / 2) * ASPECT) / aspect)) / RAD)
    // The middle of the picture goes to the middle of the free part. This updates the projection too.
    camera.setViewOffset(width, height, (cover.right - cover.left) / 2, cover.bottom / 2, width, height)
  }

  const easeCover = (dt: number) => {
    const k = reduced ? 1 : 1 - Math.exp(-dt * 7)
    let moved = false
    for (const side of ['left', 'right', 'bottom'] as const) {
      const gap = covered[side] - cover[side]
      if (gap === 0) continue
      cover[side] = Math.abs(gap) < 0.5 ? covered[side] : cover[side] + gap * k
      moved = true
    }
    if (moved) applyFov()
  }

  const change = (next: CameraMode) => {
    if (next === mode || (!FIRST_PERSON && next === 'first')) return
    mode = next
    if (next === 'first') target = null
    push = 0
    keys.clear()
    applyFov()
  }

  /** The person took over: stay where the camera is now. */
  const letGo = () => {
    if (!target) return
    target = null
    Object.assign(goal, now)
    hooks.onLetGo()
  }

  const goHome = () => {
    const followed = target !== null
    target = null
    // The short way round.
    now.turn = wrap(now.turn)
    overview()
    goal.turn = now.turn + wrap(goal.turn - now.turn)
    haste = 4
    if (followed) hooks.onLetGo()
  }

  const device = (e: MouseEvent) => {
    const box = canvas.getBoundingClientRect()
    return { x: ((e.clientX - box.left) / box.width) * 2 - 1, y: 1 - ((e.clientY - box.top) / box.height) * 2 }
  }

  const turnBy = (dx: number, dy: number) => {
    if (mode === 'first') {
      // The scene follows the hand, as in a street view.
      const rate = (camera.fov * RAD) / height
      eye.goalTurn += dx * rate * 1.3
      eye.goalTilt = clamp(eye.goalTilt + dy * rate * 1.3, -80 * RAD, 80 * RAD)
      return
    }
    // Round the one it follows too: only panning lets go.
    haste = 14
    goal.turn -= (dx / height) * Math.PI * 1.2
    goal.lift += (dy / height) * Math.PI * 0.9
    limit()
  }

  const panBy = (dx: number, dy: number) => {
    if (mode === 'first') return turnBy(dx, dy)
    letGo()
    haste = 14
    const metres = (2 * goal.far * Math.tan((camera.fov * RAD) / 2)) / height
    const sin = Math.sin(goal.turn), cos = Math.cos(goal.turn)
    const ahead = (dy * metres) / Math.max(0.35, Math.sin(goal.lift))
    goal.x += -dx * metres * cos - ahead * sin
    goal.z += dx * metres * sin - ahead * cos
    limit()
  }

  /** Only the distance: the point the scene turns round stays put, and panning is what moves it. */
  const zoomBy = (amount: number) => {
    if (mode === 'first') { push = clamp(push - amount * 1.6, -4, 4); return }
    haste = 12
    goal.far *= Math.exp(amount * 0.55)
    limit()
  }

  const spread = () => {
    const [p, q] = [...pointers.values()]
    return Math.hypot(p.x - q.x, p.y - q.y)
  }

  const onDown = (e: PointerEvent) => {
    canvas.focus({ preventScroll: true })
    canvas.setPointerCapture(e.pointerId)
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.size === 1) {
      travelled = 0
      panning = e.button === 2 || e.button === 1 || e.shiftKey || space
    } else {
      travelled = SLOP + 1
      if (pointers.size === 2) pinch = spread()
    }
  }

  const onMove = (e: PointerEvent) => {
    const held = pointers.get(e.pointerId)
    if (!held) {
      hover = e.pointerType === 'mouse' ? device(e) : null
      return
    }
    const dx = e.clientX - held.x, dy = e.clientY - held.y
    held.x = e.clientX
    held.y = e.clientY
    const before = travelled
    travelled += Math.hypot(dx, dy)
    if (travelled <= SLOP) return
    if (before <= SLOP) canvas.style.cursor = 'grabbing'
    if (pointers.size === 1) {
      if (panning) panBy(dx, dy)
      else turnBy(dx, dy)
    } else if (pointers.size === 2) {
      const next = spread()
      if (pinch > 0 && next > 0) zoomBy(-Math.log(next / pinch) * 1.8)
      pinch = next
      // A pinch on the one it follows only comes nearer.
      if (mode === 'orbit' && !target) panBy(dx / 2, dy / 2)
    }
  }

  const onUp = (e: PointerEvent) => {
    if (!pointers.delete(e.pointerId)) return
    // One finger left of a pinch goes on turning, not panning.
    panning = false
    if (pointers.size) return
    canvas.style.cursor = 'grab'
    if (e.type === 'pointerup' && travelled <= SLOP && e.button === 0 && !space) {
      const { x, y } = device(e)
      hooks.onClick(x, y)
    }
  }

  const onLeave = () => { hover = null; hooks.hit(null) }

  const onWheel = (e: WheelEvent) => {
    e.preventDefault()
    const lines = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? height : 1
    // A trackpad pinch arrives as a wheel with ctrl held, in much smaller steps.
    zoomBy(clamp((e.deltaY * lines * (e.ctrlKey ? 6 : 1)) / 300, -0.6, 0.6))
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    if (mode === 'orbit') {
      const does = Object.hasOwn(ORBIT_KEYS, e.key) ? ORBIT_KEYS[e.key] : null
      if (!does) return
      e.preventDefault()
      if (does === 'home') return goHome()
      haste = 8
      goal.turn += does.turn ?? 0
      goal.lift += does.lift ?? 0
      if (does.zoom) zoomBy(does.zoom)
      return limit()
    }
    if (!Object.hasOwn(KEYS, e.code)) return
    e.preventDefault()
    keys.add(e.code)
  }
  const onKeyUp = (e: KeyboardEvent) => { keys.delete(e.code) }
  let running = false
  const onShift = (e: KeyboardEvent) => { running = e.shiftKey }
  // On the window: the scene is often pointed at while the focus is still elsewhere.
  const onSpace = (e: KeyboardEvent) => {
    if (e.code !== 'Space') return
    space = e.type === 'keydown'
    // Elsewhere it still types a space or presses a button.
    if (e.target === canvas) e.preventDefault()
  }
  const noSpace = () => { space = false }
  const release = () => { keys.clear(); pointers.clear(); running = false; push = 0 }
  const noMenu = (e: Event) => e.preventDefault()

  if (canvas.tabIndex < 0) canvas.tabIndex = 0
  const { touchAction, cursor } = canvas.style
  canvas.style.touchAction = 'none'
  canvas.style.cursor = 'grab'
  const listeners: [string, (e: never) => void, AddEventListenerOptions?][] = [
    ['pointerdown', onDown], ['pointermove', onMove], ['pointerup', onUp], ['pointercancel', onUp], ['pointerleave', onLeave],
    ['wheel', onWheel, { passive: false }], ['contextmenu', noMenu],
    ['keydown', onKeyDown], ['keyup', onKeyUp], ['keydown', onShift], ['keyup', onShift], ['blur', release],
  ]
  for (const [name, fn, options] of listeners) canvas.addEventListener(name, fn as EventListener, options)
  window.addEventListener('keydown', onSpace)
  window.addEventListener('keyup', onSpace)
  window.addEventListener('blur', noSpace)

  const updateOrbit = (dt: number) => {
    if (target) {
      if (target(spot)) {
        goal.x = spot.at.x
        goal.y = spot.at.y
        goal.z = spot.at.z
      } else target = null
    }
    const k = reduced ? 1 : 1 - Math.exp(-dt * haste)
    // Once it has arrived, a flight becomes a close escort.
    if (target && haste < 6) haste = Math.min(6, haste + dt * 1.2)
    now.x += (goal.x - now.x) * k
    now.y += (goal.y - now.y) * k
    now.z += (goal.z - now.z) * k
    now.turn += (goal.turn - now.turn) * k
    now.lift += (goal.lift - now.lift) * k
    now.far += (goal.far - now.far) * k
    const flat = Math.cos(now.lift) * now.far
    const x = now.x + Math.sin(now.turn) * flat, z = now.z + Math.cos(now.turn) * flat
    const y = now.y + Math.sin(now.lift) * now.far
    camera.position.set(x, Math.max(y, world ? world.heightAt(x, z) + 0.35 : y), z)
    camera.lookAt(now.x, now.y, now.z)
  }

  const updateFirst = (dt: number) => {
    let side = 0, ahead = 0
    for (const code of keys) { side += KEYS[code][0]; ahead += KEYS[code][1] }
    const long = Math.hypot(side, ahead)
    let speed = long > 0 ? (running ? RUN : WALK) : 0
    if (long > 0) { side /= long; ahead /= long; push = 0 } else if (Math.abs(push) > 0.01) {
      ahead = Math.sign(push)
      speed = Math.min(RUN, 1 + Math.abs(push) * 3)
      push -= Math.sign(push) * Math.min(Math.abs(push), speed * dt)
    }
    const look = reduced ? 1 : 1 - Math.exp(-dt * 18)
    eye.turn += (eye.goalTurn - eye.turn) * look
    eye.tilt += (eye.goalTilt - eye.tilt) * look
    const sin = Math.sin(eye.turn), cos = Math.cos(eye.turn)
    const k = 1 - Math.exp(-dt * 10)
    // Seen from behind the eyes, right is -x when looking along +z.
    eye.vx += ((sin * ahead - cos * side) * speed - eye.vx) * k
    eye.vz += ((cos * ahead + sin * side) * speed - eye.vz) * k
    const fromX = eye.x, fromZ = eye.z
    eye.x += eye.vx * dt
    eye.z += eye.vz * dt
    if (nav) {
      for (const o of hooks.crowd()) {
        const dx = eye.x - o.x, dz = eye.z - o.z, d = Math.hypot(dx, dz), least = o.radius + SHOULDERS
        if (d < least && d > 1e-4) { eye.x = o.x + (dx / d) * least; eye.z = o.z + (dz / d) * least }
      }
      pushOut(nav, eye, SHOULDERS)
    }
    const moved = Math.hypot(eye.x - fromX, eye.z - fromZ)
    eye.stride += moved
    const ground = world ? world.heightAt(eye.x, eye.z) : 0
    const level = ground + EYE
    eye.y = Number.isNaN(eye.y) ? level : eye.y + (level - eye.y) * (1 - Math.exp(-dt * 12))
    const bob = reduced ? 0 : Math.sin(eye.stride * 4.4) * 0.018 * Math.min(1, moved / dt / WALK)
    camera.position.set(eye.x, eye.y + bob, eye.z)
    const flat = Math.cos(eye.tilt)
    camera.lookAt(eye.x + sin * flat, eye.y + bob + Math.sin(eye.tilt), eye.z + cos * flat)
  }

  return {
    setTheme(next, built) {
      const same = theme?.name === next.name && JSON.stringify(theme.camera) === JSON.stringify(next.camera)
      const start = !theme || theme.name !== next.name ? (FIRST_PERSON ? next.camera.start : 'orbit') : mode
      theme = next
      world = built
      const [x, z] = next.camera.bounds
      nav = createNav({
        minX: -x, maxX: x, minZ: -z, maxZ: z, circles: built.obstacles,
        waters: next.mirrors.filter((m) => m.kind === 'water').map((m) => ({ shape: m.shape, x: m.at[0], z: m.at[2], hx: m.size[0] / 2, hz: m.size[1] / 2 })),
      })
      if (!same) {
        target = null
        place()
      }
      if (start !== mode) {
        change(start)
        hooks.onCamera(start)
      }
      applyFov()
    },
    setMode: change,
    follow(next) {
      if (!next) {
        if (!target) return
        target = null
        return goHome()
      }
      if (!next(spot)) return
      if (mode === 'first') {
        change('orbit')
        // Out of the eyes it was just looking through, not from wherever the orbit was left.
        const { x, y, z } = camera.position
        Object.assign(now, orbitFrom([x, y, z], [x + Math.sin(eye.turn), y + Math.tan(eye.tilt), z + Math.cos(eye.turn)]))
        hooks.onCamera('orbit')
      }
      target = next
      haste = 2.6
      goal.far = clamp(spot.height * 2.4 + 1.6, 2.2, farthest)
      goal.lift = clamp(now.lift, 10 * RAD, 22 * RAD)
      // Round to where its face shows, no farther than needed.
      now.turn = wrap(now.turn)
      const off = wrap(now.turn - spot.heading)
      goal.turn = now.turn - off + clamp(off, -45 * RAD, 45 * RAD)
    },
    zoom: (amount) => zoomBy(amount),
    home: goHome,
    release,
    resize(w, h) {
      width = w
      height = h
      applyFov()
    },
    setInset(next) { covered = { ...next } },
    setReducedMotion(next) { reduced = next },
    update(dt) {
      easeCover(dt)
      if (mode === 'first') updateFirst(dt)
      else updateOrbit(dt)
      camera.updateMatrixWorld()
      if (!pointers.size) canvas.style.cursor = space ? 'move' : hover && hooks.hit(hover) ? 'pointer' : 'grab'
    },
    dispose() {
      for (const [name, fn] of listeners) canvas.removeEventListener(name, fn as EventListener)
      window.removeEventListener('keydown', onSpace)
      window.removeEventListener('keyup', onSpace)
      window.removeEventListener('blur', noSpace)
      canvas.style.touchAction = touchAction
      canvas.style.cursor = cursor
    },
  }
}
