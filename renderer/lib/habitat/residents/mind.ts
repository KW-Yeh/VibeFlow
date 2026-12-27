import type { HabitatTheme, ThemeStation } from '../../../../packages/core/src/habitat-theme'

import type { Mood } from '../contract'
import type { Body } from './body'
import { createNav, findPath, isFree, nearestFree, pushOut, type Circle, type Nav, type Point } from './nav'
import { GESTURE_SECONDS, type PoseName } from './poses'

/*
 * Who goes where and does what. Pure: positions, headings and the name of a
 * pose; drawing them is somebody else's work.
 */

export interface Person {
  id: string
  mood: Mood
  energy: number
  warmth: number
  rigor: number
}

/** Somewhere to be, and how to be there. */
export interface Place extends Point {
  /** Above the ground. */
  y: number
  heading: number | null
  pose: PoseName
  seat: number | null
  /** Free ground next to it: how to get in and out. The place itself when that is free. */
  exit: Point
  rest: number
}

export interface Walker extends Person {
  body: Body
  x: number
  z: number
  /** Radians about y; 0 looks along +z. */
  heading: number
  speed: number
  turning: number
  act: PoseName
  seat: number | null
  /** Seconds into the act. */
  since: number
  /** Where it is, or null on open ground. */
  at: Place | null
  goal: Place | null
  path: Point[]
  /** The place it is stepping out of. */
  left: Place | null
  station: number
  slot: number
  partner: string | null
  lookAt: string | 'camera' | null
  /** Height above the ground given by the place under it. */
  rise: number
  /** Private: timers and flags. */
  until: number
  gestureUntil: number
  pause: number
  ghost: number
  nearest: number
  stuckFor: number
  squaring: boolean
  greetAfter: number
  settledMood: Mood | null
  random: () => number
}

export interface Ground {
  nav: Nav
  stations: ThemeStation[]
  rests: NonNullable<HabitatTheme['rests']>
  roam: HabitatTheme['roam']
}

export interface Flock {
  readonly walkers: Walker[]
  setGround(ground: Ground, keep: boolean): void
  set(people: readonly Person[], bodyOf: (id: string) => Body): void
  setReducedMotion(reduced: boolean): void
  step(dt: number, camera: { x: number; z: number }): void
}

const TAU = Math.PI * 2
const RAD = Math.PI / 180
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const wrap = (a: number) => a - TAU * Math.round(a / TAU)
const apart = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.z - b.z)
/** Bodies are rounded so few grids are built. */
const girth = (body: Body) => Math.ceil(Math.min(body.radius, 0.7) * 10) / 10

function seeded(text: string): () => number {
  let a = 2166136261
  for (let i = 0; i < text.length; i++) a = Math.imul(a ^ text.charCodeAt(i), 16777619)
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function groundOf(theme: HabitatTheme, obstacles: readonly Circle[]): Ground {
  const rests = theme.rests ?? []
  const spots = [
    ...theme.stations.map((s) => s.at), ...rests.map((r) => r.at),
    ...theme.roam.flatMap(([x, z, w, d]) => [[x - w / 2, 0, z - d / 2], [x + w / 2, 0, z + d / 2]]),
  ]
  const [halfX, halfZ] = [theme.ground.size[0] / 2 - 0.4, theme.ground.size[1] / 2 - 0.4]
  const margin = 4
  return {
    stations: theme.stations, rests, roam: theme.roam,
    nav: createNav({
      minX: Math.max(-halfX, Math.min(...spots.map((s) => s[0])) - margin),
      maxX: Math.min(halfX, Math.max(...spots.map((s) => s[0])) + margin),
      minZ: Math.max(-halfZ, Math.min(...spots.map((s) => s[2])) - margin),
      maxZ: Math.min(halfZ, Math.max(...spots.map((s) => s[2])) + margin),
      circles: obstacles,
      waters: theme.mirrors.filter((m) => m.kind === 'water').map((m) => ({ shape: m.shape, x: m.at[0], z: m.at[2], hx: m.size[0] / 2, hz: m.size[1] / 2 })),
    }),
  }
}

export type Urge = 'stay' | 'stroll' | 'station' | 'visit'

/** What an idle one feels like next: its three traits as weights. */
export function chooseUrge(who: Pick<Person, 'energy' | 'warmth' | 'rigor'>, company: boolean, random: () => number): Urge {
  const weights: [Urge, number][] = [
    ['stay', 0.4 + 0.8 * (1 - who.energy)],
    ['stroll', 0.25 + who.energy],
    ['station', 2.6 * who.rigor ** 2],
    ['visit', company ? 2.6 * who.warmth ** 2 : 0],
  ]
  let left = random() * weights.reduce((n, [, w]) => n + w, 0)
  for (const [urge, weight] of weights) if ((left -= weight) < 0) return urge
  return 'stroll'
}

function chooseGesture(w: Walker): [PoseName, number] {
  const { gait } = w.body
  const options: [PoseName, number, number][] = [
    ['look', 1.2, 2.5 + 2 * w.random()],
    ['stand', 0.5, 2 + 2 * w.random()],
    ['stretch', 0.35, GESTURE_SECONDS.stretch],
    ['shake', gait === 'biped' ? 0.2 : 0.25 + 0.4 * w.energy, GESTURE_SECONDS.shake],
  ]
  if (gait === 'quadruped' || gait === 'bird') options.push(['sniff', 1, 3 + 3 * w.random()], ['sit', 1.3 * (1 - w.energy), 5 + 5 * w.random()])
  let left = w.random() * options.reduce((n, [, weight]) => n + weight, 0)
  for (const [name, weight, seconds] of options) if ((left -= weight) < 0) return [name, seconds]
  return ['look', 3]
}

/** Poses to get up from before the first step. */
const LOW: ReadonlySet<PoseName> = new Set(['type', 'perch', 'sit', 'sleep', 'slump'])

export function createFlock(): Flock {
  let ground: Ground | null = null
  let walkers: Walker[] = []
  let reduced = false
  let now = 0

  const act = (w: Walker, name: PoseName, seat: number | null = null) => {
    if (w.act !== name) { w.act = name; w.since = 0 }
    w.seat = seat
  }

  const spot = (w: Walker, x: number, z: number): Place => {
    const free = nearestFree(ground!.nav, x, z, girth(w.body))
    return { ...free, y: 0, heading: null, pose: 'stand', seat: null, exit: free, rest: -1 }
  }

  const stationPlace = (w: Walker): Place => {
    const s = ground!.stations[w.station]
    const heading = (s.turn ?? 0) * RAD
    const sin = Math.sin(heading), cos = Math.cos(heading)
    const [x, y, z] = s.at
    if (w.slot > 0) {
      // Sharers stand beside the one whose station it is, left and right in turn.
      const side = (w.slot % 2 ? 1 : -1) * Math.ceil(w.slot / 2) * Math.max(0.9, w.body.radius * 2.2)
      const p = nearestFree(ground!.nav, x + cos * side - sin * 0.15, z - sin * side - cos * 0.15, girth(w.body))
      return { ...p, y: 0, heading: Math.atan2(x + sin * 0.5 - p.x, z + cos * 0.5 - p.z), pose: 'busy', seat: null, exit: p, rest: -1 }
    }
    const inTheWay = !isFree(ground!.nav, x, z, girth(w.body))
    // In from behind: what it works at stands in front.
    const exit = inTheWay || s.seat ? nearestFree(ground!.nav, x - sin * 0.75, z - cos * 0.75, girth(w.body)) : { x, z }
    return {
      x, y, z, heading, exit, rest: -1,
      pose: s.pose === 'stand' ? 'busy' : s.pose,
      seat: s.seat ?? (s.pose === 'type' ? 0.45 : null),
    }
  }

  const bed = (w: Walker): Place => {
    const taken = new Set(walkers.filter((o) => o !== w).map((o) => (o.goal ?? o.at)?.rest ?? -1))
    let best = -1, bestD = Infinity
    ground!.rests.forEach((r, i) => {
      // Beds and sofas are for people first, the ground for animals.
      const fits = r.at[1] > 0.15 === (w.body.gait === 'biped')
      const d = Math.hypot(r.at[0] - w.x, r.at[2] - w.z) + (fits ? 0 : 1000)
      if (!taken.has(i) && d < bestD) { best = i; bestD = d }
    })
    if (best < 0) return { ...stationPlace(w), pose: 'slump' }
    const { at: [x, y, z], turn } = ground!.rests[best]
    return { x, y, z, heading: (turn ?? 0) * RAD, pose: 'sleep', seat: null, exit: nearestFree(ground!.nav, x, z, girth(w.body)), rest: best }
  }

  const settle = (w: Walker, place: Place) => {
    w.x = place.x
    w.z = place.z
    if (place.heading !== null) w.heading = place.heading
    w.at = w.goal = place
    w.path = []
    w.left = null
    w.speed = w.turning = 0
    w.rise = place.y
    act(w, place.pose, place.seat)
  }

  const send = (w: Walker, place: Place) => {
    if (reduced) return settle(w, place)
    const nav = ground!.nav
    const here = w.at && w.at.exit !== w.at && apart(w.at, w.at.exit) > 0.01 ? w.at : null
    const from = here ? here.exit : w
    const wide = girth(w.body)
    const way = findPath(nav, from, place.exit, wide) ?? findPath(nav, from, place.exit, 0.15) ?? [place.exit]
    w.path = here ? [here.exit, ...way] : way
    if (apart(place, place.exit) > 0.01) w.path.push({ x: place.x, z: place.z })
    if (LOW.has(w.act)) w.pause = 0.55
    w.left = here
    w.at = null
    w.goal = place
    w.partner = null
    w.nearest = Infinity
    w.stuckFor = 0
    act(w, 'stand')
  }

  const strollTo = (w: Walker): Place => {
    const { roam, nav } = ground!
    const total = roam.reduce((n, r) => n + r[2] * r[3], 0)
    let best: Point | null = null, bestScore = -Infinity
    for (let i = 0; i < 5; i++) {
      let left = w.random() * total
      const area = roam.find((r) => (left -= r[2] * r[3]) < 0) ?? roam[0]
      const p = { x: area[0] + (w.random() - 0.5) * area[2], z: area[1] + (w.random() - 0.5) * area[3] }
      // The lively go far, the calm take the nearest nice spot.
      const score = apart(p, w) * (w.energy - 0.5) - (isFree(nav, p.x, p.z, girth(w.body)) ? 0 : 100)
      if (score > bestScore) { best = p; bestScore = score }
    }
    return spot(w, best!.x, best!.z)
  }

  const nearStation = (w: Walker): Place => {
    const { exit } = stationPlace(w)
    const a = w.random() * TAU, r = 0.3 + w.random() * 1.1
    return spot(w, exit.x + Math.sin(a) * r, exit.z + Math.cos(a) * r)
  }

  const company = (w: Walker) => walkers.filter((o) => o !== w && o.mood === 'idle' && !o.partner && o.path.length === 0)

  const idle = (w: Walker, camera: Point) => {
    if (w.path.length) return
    const partner = w.partner ? walkers.find((o) => o.id === w.partner) : null
    if (partner) {
      const there = partner.mood === 'idle' && partner.partner === w.id
      if (there && now < w.until) {
        w.lookAt = partner.id
        return act(w, 'chat')
      }
      w.partner = null
      if (there) partner.partner = null
      w.until = Math.min(w.until, now)
    }
    // Someone close by is worth a look, and a wave the first time.
    if (apart(camera, w) < 3.4) {
      w.lookAt = 'camera'
      if (now > w.greetAfter) {
        w.greetAfter = now + 30
        w.gestureUntil = now + 2.6
        w.until = Math.max(w.until, now + 4)
        act(w, 'greet')
      }
    }
    if (now >= w.until && now >= w.gestureUntil) {
      const others = company(w)
      const urge = chooseUrge(w, others.length > 0, w.random)
      w.until = now + mix(11, 3.5, w.energy) * (0.6 + 0.8 * w.random())
      if (urge === 'visit') {
        const to = others.reduce((a, b) => (apart(a, w) < apart(b, w) ? a : b))
        const gap = to.body.radius + w.body.radius + 0.3
        const away = Math.atan2(w.x - to.x, w.z - to.z)
        send(w, spot(w, to.x + Math.sin(away) * gap, to.z + Math.cos(away) * gap))
        // The other one waits for it.
        w.partner = to.id
        to.partner = w.id
        w.until = to.until = now + apart(w, to) / Math.max(0.2, w.body.speed) + mix(4, 11, (w.warmth + to.warmth) / 2)
        return
      }
      if (urge === 'stroll') return send(w, strollTo(w))
      if (urge === 'station' && (apart(w, stationPlace(w).exit) > 1.8 || w.random() < 0.3)) return send(w, nearStation(w))
    }
    if (now >= w.gestureUntil) {
      const [name, seconds] = chooseGesture(w)
      w.gestureUntil = now + seconds
      // The same gesture twice starts over.
      w.act = 'stand'
      act(w, name)
    }
  }

  const think = (w: Walker, camera: Point) => {
    w.lookAt = null
    if (w.settledMood !== w.mood) {
      w.settledMood = w.mood
      const partner = walkers.find((o) => o.id === w.partner)
      if (partner) partner.partner = null
      w.partner = null
      if (w.mood === 'working') send(w, stationPlace(w))
      else if (w.mood === 'asleep') send(w, bed(w))
      else if (w.mood === 'waiting') {
        // Out of its seat, so the gesture has room.
        const { x, z } = w.at?.exit ?? w.left?.exit ?? w
        send(w, { ...spot(w, x, z), pose: 'ask' })
      } else {
        w.until = w.gestureUntil = 0
        send(w, w.rigor > 0.5 ? nearStation(w) : strollTo(w))
      }
    }
    if (w.path.length) return
    if (w.mood === 'idle') {
      if (reduced) act(w, 'stand')
      else idle(w, camera)
    } else if (w.mood === 'waiting') {
      w.lookAt = 'camera'
      act(w, 'ask')
    }
  }

  /** The way it should face now; null = whichever. */
  const facing = (w: Walker, camera: Point): number | null => {
    if (w.mood === 'waiting') return Math.atan2(camera.x - w.x, camera.z - w.z)
    const partner = w.partner ? walkers.find((o) => o.id === w.partner) : null
    if (partner && apart(partner, w) < 4) return Math.atan2(partner.x - w.x, partner.z - w.z)
    if (w.act === 'greet') return Math.atan2(camera.x - w.x, camera.z - w.z)
    return w.at?.heading ?? null
  }

  const steer = (w: Walker, dt: number, want: number | null, most: number) => {
    const error = want === null ? 0 : wrap(want - w.heading)
    w.turning += (clamp(error * 7, -most, most) - w.turning) * Math.min(1, dt * 12)
    if (want === null && Math.abs(w.turning) < 0.02) w.turning = 0
    w.heading = wrap(w.heading + w.turning * dt)
    return error
  }

  const move = (w: Walker, dt: number, camera: Point) => {
    const agile = mix(2.4, 4.6, w.energy)
    if (w.pause > 0) { w.pause -= dt; w.speed = 0; return }
    if (!w.path.length) {
      w.speed = Math.max(0, w.speed - dt * 4)
      const want = facing(w, camera)
      const off = want === null ? 0 : Math.abs(wrap(want - w.heading))
      // Small differences are left to the head.
      const slack = w.at?.heading != null && want === w.at.heading ? 0.02 : 0.45
      if (off > slack) w.squaring = true
      if (off < 0.06) w.squaring = false
      steer(w, dt, w.squaring ? want : null, agile)
      return
    }

    const next = w.path[0], last = w.path.length === 1
    const into = last && !!w.goal && apart(w.goal, w.goal.exit) > 0.01
    const loose = into || w.left !== null || w.ghost > 0
    if (w.ghost > 0) w.ghost -= dt
    const dist = apart(w, next)
    const reach = last ? 0.03 : Math.min(0.25, w.body.radius)
    if (dist < reach || (last && dist < 0.12 && w.speed < 0.05)) {
      w.path.shift()
      w.nearest = Infinity
      w.stuckFor = 0
      if (w.left && next.x === w.left.exit.x && next.z === w.left.exit.z) w.left = null
      if (!w.path.length) {
        w.at = w.goal
        w.gestureUntil = now + 0.4
        if (w.at && w.at.pose !== 'stand') act(w, w.at.pose, w.at.seat)
      }
      return
    }

    let want = Math.atan2(next.x - w.x, next.z - w.z)
    if (!loose) for (const o of walkers) {
      if (o === w || (o.id === w.partner && dist < 1.5)) continue
      const dx = o.x - w.x, dz = o.z - w.z
      const ahead = dx * Math.sin(want) + dz * Math.cos(want)
      const aside = dx * Math.cos(want) - dz * Math.sin(want)
      const room = o.body.radius + w.body.radius + 0.15
      if (ahead < 0 || ahead > room + 1.1 || ahead > dist + room || Math.abs(aside) > room) continue
      // Head on, both keep to the same hand and so pass each other.
      const hand = Math.abs(aside) < 0.12 ? -1 : -Math.sign(aside)
      want += hand * (1 - Math.abs(aside) / room * 0.5) * clamp(1.6 - ahead / (room + 1.1), 0, 1.2)
    }
    const error = steer(w, dt, want, agile)
    const cruise = w.body.speed * mix(0.72, 1.3, w.energy) * (w.mood === 'idle' ? 1 : 1.2)
    const align = clamp((Math.cos(error) - 0.25) / 0.75, 0, 1)
    const target = Math.min(cruise * align, last ? Math.sqrt(2 * 1.4 * dist) + 0.04 : cruise)
    w.speed += clamp(target - w.speed, -5 * dt, 2.2 * dt)
    const stepLength = Math.min(w.speed * dt, dist)
    // The last stretch goes straight to the spot; feet can step sideways.
    const near = last ? clamp(1 - dist / 0.35, 0, 1) : 0
    const line = Math.atan2(next.x - w.x, next.z - w.z)
    const along = w.heading + wrap(line - w.heading) * near
    const least = last ? Math.min(dist, 0.05 * dt) : 0
    w.x += Math.sin(along) * Math.max(stepLength, least)
    w.z += Math.cos(along) * Math.max(stepLength, least)
    if (!loose) pushOut(ground!.nav, w, girth(w.body) * 0.9)

    if (dist < w.nearest - 0.04) { w.nearest = dist; w.stuckFor = 0 } else w.stuckFor += dt
    // Boxed in by others or by a corner: walk through rather than march on the spot.
    if (w.stuckFor > 2.5) { w.ghost = 2; w.stuckFor = 0; w.nearest = Infinity }
  }

  /** Nobody stands in anybody. Those in a place of their own do not give way. */
  const separate = () => {
    const moves = (w: Walker) => w.ghost <= 0 && w.left === null && w.pause <= 0 && !(w.path.length <= 1 && w.goal && apart(w.goal, w.goal.exit) > 0.01)
    for (let i = 0; i < walkers.length; i++) for (let j = i + 1; j < walkers.length; j++) {
      const a = walkers[i], b = walkers[j]
      const least = (a.body.radius + b.body.radius) * 0.95
      const dx = b.x - a.x, dz = b.z - a.z
      const d = Math.hypot(dx, dz)
      if (d >= least) continue
      const am = moves(a) ? 1 : 0, bm = moves(b) ? 1 : 0
      if (!am && !bm) continue
      const nx = d > 1e-4 ? dx / d : 1, nz = d > 1e-4 ? dz / d : 0
      const by = Math.min(0.03, least - d) / (am + bm)
      a.x -= nx * by * am; a.z -= nz * by * am
      b.x += nx * by * bm; b.z += nz * by * bm
      if (am) pushOut(ground!.nav, a, girth(a.body) * 0.9)
      if (bm) pushOut(ground!.nav, b, girth(b.body) * 0.9)
    }
  }

  const climb = (w: Walker) => {
    let rise = 0
    for (const p of [w.at, w.goal, w.left]) if (p?.y) {
      const k = clamp(1 - apart(p, w) / 0.6, 0, 1)
      rise += (p.y - rise) * k * k * (3 - 2 * k)
    }
    w.rise = rise
  }

  const enter = (w: Walker) => {
    w.settledMood = w.mood
    if (w.mood === 'working') settle(w, stationPlace(w))
    else if (w.mood === 'asleep') settle(w, bed(w))
    else {
      const place = w.rigor > 0.5 || w.mood === 'waiting' ? nearStation(w) : strollTo(w)
      // Not on top of someone who is already there.
      for (let i = 0; i < 12 && walkers.some((o) => o !== w && apart(o, place) < o.body.radius + w.body.radius); i++) Object.assign(place, strollTo(w))
      w.heading = w.random() * TAU - Math.PI
      settle(w, place)
      if (w.mood === 'waiting') act(w, 'ask')
      w.until = now + w.random() * 5
    }
  }

  const assign = () => {
    const count = ground!.stations.length
    for (const w of walkers) {
      if (w.station >= 0 && w.station < count) continue
      const used = Array.from({ length: count }, (_, i) => walkers.filter((o) => o !== w && o.station === i).map((o) => o.slot))
      const least = Math.min(...used.map((u) => u.length))
      w.station = used.findIndex((u) => u.length === least)
      w.slot = 0
      while (used[w.station].includes(w.slot)) w.slot++
    }
  }

  return {
    get walkers() { return walkers },
    setGround(next, keep) {
      const { stations } = next
      const same = keep && ground?.stations.length === stations.length
      ground = next
      if (!same) for (const w of walkers) w.station = -1
      assign()
      for (const w of walkers) {
        if (!keep || w.mood === 'working' || w.mood === 'asleep' || !isFree(next.nav, w.x, w.z, girth(w.body) * 0.8)) enter(w)
        else { w.path = []; w.at = w.goal = w.left = null; w.rise = 0 }
      }
    },
    set(people, bodyOf) {
      const known = new Map(walkers.map((w) => [w.id, w]))
      const fresh: Walker[] = []
      walkers = people.map((p) => {
        const { id, mood, energy, warmth, rigor } = p
        const old = known.get(id)
        if (old) return Object.assign(old, { mood, energy, warmth, rigor, body: bodyOf(id) })
        const w: Walker = {
          id, mood, energy, warmth, rigor, body: bodyOf(id), x: 0, z: 0, heading: 0, speed: 0, turning: 0,
          act: 'stand', seat: null, since: 0, at: null, goal: null, path: [], left: null, station: -1, slot: 0, partner: null, lookAt: null, rise: 0,
          until: 0, gestureUntil: 0, pause: 0, ghost: 0, nearest: Infinity, stuckFor: 0, squaring: false, greetAfter: 0, settledMood: null, random: seeded(id),
        }
        fresh.push(w)
        return w
      })
      if (!ground) return
      assign()
      fresh.forEach(enter)
    },
    setReducedMotion(next) {
      reduced = next
      if (next && ground) for (const w of walkers) if (w.goal && w.path.length) settle(w, w.goal)
    },
    step(dt, camera) {
      if (!ground) return
      now += dt
      for (const w of walkers) {
        w.since += dt
        think(w, camera)
        move(w, dt, camera)
      }
      separate()
      for (const w of walkers) climb(w)
    },
  }
}
