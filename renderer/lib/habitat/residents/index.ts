import * as THREE from 'three'

import type { HabitatTheme } from '../../../../packages/core/src/habitat-theme'

import { refined } from '../world/refine'
import type { CharacterRig, LabelSpot, Resident, World } from '../contract'
import { measureBody, type Body, type LegShape } from './body'
import { createSteps, reachLeg, reachPaw, stepLegs, type ChainPose, type LegPose, type Steps } from './legs'
import { createFlock, groundOf, type Walker } from './mind'
import type { Circle } from './nav'
import { addPose, blink, CH, jointOffset, share, POSE_SIZE, type PoseInput, type PoseName } from './poses'

export interface Residents {
  setTheme(theme: HabitatTheme, world: World): void
  set(residents: readonly Resident[]): void
  setReducedMotion(reduced: boolean): void
  update(dt: number, camera: THREE.PerspectiveCamera): void
  /** The resident under a point in normalised device coordinates. */
  pick(camera: THREE.PerspectiveCamera, x: number, y: number): string | null
  /** Marks the one under the pointer; it looks back. Returns whether there is one. */
  hover(id: string | null): boolean
  /** Writes where one is for the camera to follow; false when it is gone. */
  place(id: string, out: FollowSpot): boolean
  /** Where they stand, for a person walking among them. */
  bodies(): readonly Circle[]
  labels(camera: THREE.PerspectiveCamera, width: number, height: number, out: LabelSpot[]): void
  dispose(): void
}

export interface FollowSpot {
  /** Middle of the body. */
  at: THREE.Vector3
  heading: number
  height: number
}

interface Joint {
  node: THREE.Object3D
  offset: number
  rest: THREE.Vector3
  turned: THREE.Quaternion
}

interface Layer { name: PoseName; weight: number; since: number; seat: number | null }

interface Doll {
  id: string
  character: string
  color: string
  walker: Walker
  body: Body
  rig: CharacterRig
  steps: Steps
  joints: Joint[]
  byName: Map<string, Joint>
  eyeHeights: number[]
  layers: Layer[]
  pose: Float32Array
  /** Where it was drawn last, to know how it really moved. */
  x: number
  z: number
  heading: number
  y: number
  slope: number
  tilt: number
  pace: number
  lookX: number
  lookY: number
  clock: number
  /** Grows in when it first appears. */
  size: number
  top: number
}

const X = new THREE.Vector3(1, 0, 0)
const Z = new THREE.Vector3(0, 0, 1)
const FULL_STEP = 1 / 30
const BLEND_SECONDS = 0.38
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const wrap = (a: number) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2))

/** How far an upper lid comes down and the lower one, with the ball, up: they meet about the middle, where the line shows from above. */
const LID_SHUT = 1.33, LID_RISE = 1.55

export function createResidents(scene: THREE.Scene): Residents {
  const flock = createFlock()
  const group = new THREE.Group()
  group.name = 'residents'
  scene.add(group)

  let theme: HabitatTheme | null = null
  let world: World | null = null
  let people: readonly Resident[] = []
  let bodies: Record<string, Body> = {}
  const dolls = new Map<string, Doll>()
  const circles: Circle[] = []
  let hovered: string | null = null
  let motion = 1

  const legPose: LegPose = { hipX: 0, hipZ: 0, knee: 0, stretch: 0 }
  const chainPose: ChainPose = { out: 0, hip: 0, knee: 0, heel: 0, paw: 0, stretch: 0 }
  const v = new THREE.Vector3()
  const w3 = new THREE.Vector3()
  const pivot = new THREE.Vector3()
  const q = new THREE.Quaternion()
  const bent = new THREE.Quaternion()
  const e = new THREE.Euler()
  const at2 = new THREE.Vector2()
  const ray = new THREE.Raycaster()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()

  /** A resident may name a character of another theme; it gets one of this theme's all the same. */
  const characterOf = (r: Resident) => {
    if (Object.hasOwn(theme!.characters, r.character)) return r.character
    const all = Object.keys(theme!.characters), given = all.filter((key) => !theme!.characters[key].trial), keys = given.length ? given : all
    let n = 0
    for (const ch of r.id) n = (n * 31 + ch.charCodeAt(0)) >>> 0
    return keys[n % keys.length]
  }

  const buildDoll = (r: Resident, character: string, walker: Walker, size: number): Doll => {
    const rig = world!.buildCharacter(character, r.color)
    const body = bodies[character]
    const joints: Joint[] = Object.entries(rig.joints).flatMap(([name, node]) => {
      const offset = jointOffset(name)
      return offset === undefined ? [] : [{ node, offset, rest: node.position.clone(), turned: node.quaternion.clone() }]
    })
    const names = Object.entries(rig.joints).filter(([name]) => jointOffset(name) !== undefined).map(([name]) => name)
    let seed = 0
    for (const ch of r.id) seed = (seed * 31 + ch.charCodeAt(0)) % 9973
    group.add(rig.root)
    return {
      id: r.id, character, color: r.color, walker, body, rig, joints, size,
      steps: createSteps(body), byName: new Map(joints.map((j, i) => [names[i], j])),
      eyeHeights: rig.eyes.map((eye) => eye.scale.y),
      layers: [{ name: walker.act, weight: 1, since: 0, seat: walker.seat }], pose: new Float32Array(POSE_SIZE),
      x: walker.x, z: walker.z, heading: walker.heading, y: NaN, slope: 0, tilt: 0, pace: 0, lookX: 0, lookY: 0, clock: seed * 0.37, top: body.height,
    }
  }

  const drop = (doll: Doll) => {
    group.remove(doll.rig.root)
    doll.rig.dispose()
  }

  const sync = () => {
    if (!theme || !world) return
    flock.set(people, (id) => bodies[characterOf(people.find((r) => r.id === id)!)])
    const walkers = new Map(flock.walkers.map((w) => [w.id, w]))
    for (const [id, doll] of dolls) if (!walkers.has(id)) { drop(doll); dolls.delete(id) }
    for (const r of people) {
      const old = dolls.get(r.id)
      const character = characterOf(r)
      if (old && old.character === character && old.color === r.color) continue
      const doll = buildDoll(r, character, walkers.get(r.id)!, old || dolls.size === 0 || !motion ? 1 : 0.02)
      if (old) drop(old)
      dolls.set(r.id, doll)
    }
  }

  const layersOf = (doll: Doll, dt: number) => {
    const { walker, layers } = doll
    let current = layers.find((l) => l.name === walker.act)
    if (!current) layers.push(current = { name: walker.act, weight: 0, since: 0, seat: null })
    // Started over while still fading: from its beginning again.
    if (current.since > walker.since + 0.1) current.since = 0
    if (walker.seat !== null) current.seat = walker.seat
    for (const l of layers) {
      l.since += dt
      const step = dt / BLEND_SECONDS
      l.weight = clamp(l.weight + (l === current ? step : -step), 0, 1)
    }
    doll.layers = layers.filter((l) => l === current || l.weight > 0)
  }

  const blendPose = (doll: Doll) => {
    const { walker, body, pose, layers } = doll
    pose.fill(0)
    const smooth = (t: number) => t * t * (3 - 2 * t)
    const total = layers.reduce((n, l) => n + smooth(l.weight), 0) || 1
    const input: PoseInput = {
      body, t: doll.clock, since: 0, energy: walker.energy, warmth: walker.warmth, motion,
      phase: doll.steps.phase, pace: doll.pace, seat: null,
    }
    for (const l of layers) {
      input.since = l.since
      input.seat = l.seat
      addPose(pose, l.name, layers.length === 1 ? 1 : smooth(l.weight) / total, input)
    }
  }

  /** Head and eyes towards what it looks at, as far as a neck goes. */
  const lookAt = (doll: Doll, camera: THREE.Vector3, dt: number) => {
    const { walker, body, pose } = doll
    const target = doll.id === hovered && walker.act !== 'sleep' && walker.act !== 'slump' ? 'camera' : walker.lookAt
    let yaw = 0, pitch = 0
    if (target) {
      if (target === 'camera') v.copy(camera)
      else {
        const other = dolls.get(target)
        if (other && !Number.isNaN(other.y)) v.set(other.x, other.y + other.body.headY, other.z)
        else v.set(doll.x, doll.y + body.headY, doll.z + 1)
      }
      const dx = v.x - doll.x, dz = v.z - doll.z
      yaw = wrap(Math.atan2(dx, dz) - doll.heading)
      yaw = Math.abs(yaw) > 2.3 ? 0 : clamp(yaw, -1.1, 1.1)
      pitch = clamp(-Math.atan2(v.y - doll.y - body.headY, Math.hypot(dx, dz)), -0.7, 0.6)
    }
    const k = 1 - Math.exp(-dt * 5)
    doll.lookX += (pitch - doll.lookX) * k
    doll.lookY += (yaw - doll.lookY) * k
    const much = target === 'camera' && doll.id === hovered ? Math.max(0.8, pose[CH.look]) : pose[CH.look]
    const at = jointOffset('head')!
    pose[at] += doll.lookX * much
    pose[at + 1] += doll.lookY * much
  }

  /** From the character's own axes to those of a joint's parent. */
  const intoParent = (node: THREE.Object3D, root: THREE.Object3D, out: THREE.Vector3) => {
    const parent = node.parent
    if (!parent || parent === root) return
    intoParent(parent, root, out)
    out.sub(parent.position).applyQuaternion(q.copy(parent.quaternion).conjugate())
  }

  /** A leg down to its paw: the paw goes where the step or the pose wants it, the rest follows. */
  const plantPaw = (doll: Doll, leg: LegShape, i: number, planted: number) => {
    const { body, pose, byName, steps, rig } = doll
    const chain = leg.chain!, foot = steps.feet[i], side = Math.sign(leg.x) || 1
    const nodes = chain.joints.map((name) => byName.get(name)!)
    const [hip] = nodes
    // A paw is lifted less than a leg without a knee must be.
    const lift = foot.lift * 0.75 + (leg.front ? pose[side > 0 ? CH.tapL : CH.tapR] : 0)
    const ahead = pose[leg.front ? CH.frontZ : CH.hindZ]
    v.set(leg.x + foot.x + side * pose[leg.front ? CH.footX : CH.hindX], chain.sole + lift, leg.z + foot.z + ahead)
    w3.copy(v)
    w3.y += 1
    intoParent(hip.node, rig.root, v)
    intoParent(hip.node, rig.root, w3)
    w3.sub(v)
    v.sub(hip.rest)
    // What is upright for the character leans this much for the trunk the leg hangs from.
    const level = Math.atan2(w3.z, w3.y)
    const raised = clamp(lift / (body.hip * 0.18), 0, 1)
    const tilt = (leg.front ? 1.15 : 0.55) * raised - 0.55 * Math.atan2(foot.z, body.hip) * (1 - raised) + pose[leg.front ? CH.frontTilt : CH.hindTilt]
    reachPaw(chain, v.x, v.y, v.z, level + tilt, level + raised * 0.45, chainPose)
    q.setFromAxisAngle(Z, chainPose.out).multiply(bent.setFromAxisAngle(X, chainPose.hip))
    hip.node.quaternion.slerp(q.premultiply(hip.turned), planted)
    const long = leg.upper + leg.lower
    hip.node.position.copy(hip.rest).addScaledVector(v.normalize(), clamp(chainPose.stretch, -long * 0.2, long * 0.15) * planted)
    for (const [k, turn] of [[1, chainPose.knee], [2, chainPose.heel], [3, chainPose.paw]] as const) {
      const { node, turned } = nodes[k]
      node.quaternion.slerp(q.copy(turned).multiply(bent.setFromAxisAngle(X, turn)), planted)
    }
  }

  const plantLegs = (doll: Doll) => {
    const { body, pose, byName, steps, rig } = doll
    const back = body.gait === 'bird'
    const seated = 1 - Math.min(1, Math.abs(pose[CH.footZ]) / body.hip)
    body.legs.forEach((leg, i) => {
      const hip = byName.get(leg.joint)
      const planted = clamp(leg.front ? pose[CH.plantFront] : pose[CH.plant], 0, 1)
      if (!hip || planted < 0.001) return
      if (leg.chain) return plantPaw(doll, leg, i, planted)
      const foot = steps.feet[i]
      const side = Math.sign(leg.x) || 1
      const tap = body.legs.length === 2 || leg.front ? pose[side > 0 ? CH.tapL : CH.tapR] : 0
      const z = leg.z + foot.z * seated + pose[CH.footZ]
      v.set(leg.x + foot.x * seated + side * pose[CH.footX], foot.lift + tap + (body.gait === 'biped' ? z * doll.slope : 0), z)
      intoParent(hip.node, rig.root, v)
      v.sub(hip.rest)
      reachLeg(leg, v.x, v.y, v.z, back, legPose)
      // The pose's own turn stays for the part that is not planted.
      e.set(legPose.hipX, 0, legPose.hipZ)
      hip.node.quaternion.slerp(q.copy(hip.turned).multiply(bent.setFromEuler(e)), planted)
      const slide = clamp(legPose.stretch, -leg.upper * 0.6, leg.upper * 0.25) * planted
      hip.node.position.copy(hip.rest).addScaledVector(v.normalize(), slide)
      const knee = leg.knee ? byName.get(leg.knee) : null
      if (knee) knee.node.quaternion.slerp(q.copy(knee.turned).multiply(bent.setFromAxisAngle(X, legPose.knee)), planted)
    })
  }

  const draw = (doll: Doll, dt: number, camera: THREE.Vector3) => {
    const { walker, body, rig, pose } = doll
    const { root } = rig
    doll.clock += dt * (0.85 + 0.3 * walker.energy)
    layersOf(doll, dt)
    blendPose(doll)

    // Ground under it, and how it slopes ahead and to the side.
    const sin = Math.sin(walker.heading), cos = Math.cos(walker.heading)
    const long = Math.max(0.15, body.length / 2 || body.radius * 0.6)
    const height = (x: number, z: number) => world!.heightAt(x, z)
    const ahead = height(walker.x + sin * long, walker.z + cos * long)
    const behind = height(walker.x - sin * long, walker.z - cos * long)
    const flat = walker.rise > 0.02 ? 0 : 1
    const ease = 1 - Math.exp(-dt * 8)
    doll.slope += (clamp((flat * (ahead - behind)) / (2 * long), -0.8, 0.8) - doll.slope) * ease
    if (body.gait === 'quadruped') {
      const left = height(walker.x + cos * body.radius, walker.z - sin * body.radius)
      const right = height(walker.x - cos * body.radius, walker.z + sin * body.radius)
      doll.tilt += (clamp((flat * (left - right)) / (2 * body.radius), -0.5, 0.5) - doll.tilt) * ease
    }
    const ground = height(walker.x, walker.z) + walker.rise
    doll.y = Number.isNaN(doll.y) ? ground : doll.y + (ground - doll.y) * (1 - Math.exp(-dt * 18))
    lookAt(doll, camera, dt)
    share(pose, body)

    doll.size += (1 - doll.size) * (1 - Math.exp(-dt * 7))
    root.scale.setScalar(doll.size > 0.995 ? 1 : doll.size)
    root.position.set(doll.x, doll.y + pose[CH.lift], doll.z)
    const steep = body.gait === 'quadruped' ? 1 : 0
    root.rotation.set(-Math.atan(doll.slope) * steep, doll.heading, Math.atan(doll.tilt) * steep, 'YXZ')

    for (const { node, offset, rest, turned } of doll.joints) {
      node.position.copy(rest)
      node.quaternion.copy(turned).multiply(q.setFromEuler(e.set(pose[offset], pose[offset + 1], pose[offset + 2])))
    }
    const trunk = doll.byName.get('body')
    if (trunk) {
      pivot.set(0, pose[CH.pivotY], pose[CH.pivotZ]).sub(trunk.rest)
      trunk.node.position.add(pivot).sub(v.copy(pivot).applyQuaternion(trunk.node.quaternion))
      trunk.node.position.x += pose[CH.bodyX]
      trunk.node.position.y += pose[CH.bodyY]
      trunk.node.position.z += pose[CH.bodyZ]
    }
    const head = doll.byName.get('head')
    if (head) head.node.position.z += pose[CH.headZ]
    plantLegs(doll)

    const open = clamp(pose[CH.eyes] * (pose[CH.eyes] > 0.5 ? blink(doll.clock) : 1), 0.05, 1.3)
    rig.eyes.forEach((eye, i) => {
      const lid = rig.lids[i]
      if (lid) {
        const shut = Math.max(0, 1 - open)
        lid.rotation.x = LID_SHUT * shut
        eye.rotation.x = -LID_RISE * shut
        // Shut, the ball draws back, or it stands out of the face like a bead.
        eye.position.z = lid.position.z = THREE.MathUtils.lerp(lid.userData.open, lid.userData.shut, shut)
        return
      }
      eye.scale.y = doll.eyeHeights[i] * open
      // Between lids a shut eye also draws back, or it shows as a disc from above.
      if (body.supple) eye.scale.z = eye.scale.x * (0.45 + 0.55 * Math.min(1, open))
    })
    doll.top = body.height * pose[CH.top] + pose[CH.lift]
  }

  const middle = (doll: Doll, out: THREE.Vector3) => out.set(doll.x, doll.y + doll.top * 0.55, doll.z)

  return {
    setTheme(next, built) {
      // Everything that can fail comes first: the engine keeps the old theme then.
      // As it is drawn; only who is here is measured, for a body of rings takes a moment to make.
      const measured: Record<string, Body> = {}
      for (const key of Object.keys(next.characters)) { let body: Body | undefined; Object.defineProperty(measured, key, { enumerable: true, get: () => (body ??= measureBody(refined(next, next.characters[key])?.character ?? next.characters[key])) }) }
      const before = { theme, world, bodies }
      const old = [...dolls.values()]
      theme = next
      world = built
      bodies = measured
      const fresh: Doll[] = []
      const chosen = people.map((r) => ({ r, character: characterOf(r) }))
      try {
        for (const { r, character } of chosen) {
          const walker = dolls.get(r.id)?.walker
          if (walker) fresh.push(buildDoll(r, character, walker, 1))
        }
      } catch (err) {
        fresh.forEach(drop)
        ;({ theme, world, bodies } = before)
        throw err
      }
      old.forEach(drop)
      dolls.clear()
      for (const doll of fresh) {
        doll.walker.body = doll.body
        dolls.set(doll.id, doll)
      }
      flock.setGround(groundOf(next, built.obstacles), before.theme?.name === next.name)
      for (const doll of fresh) {
        const { walker } = doll
        Object.assign(doll, { x: walker.x, z: walker.z, heading: walker.heading })
        doll.layers = [{ name: walker.act, weight: 1, since: walker.since, seat: walker.seat }]
      }
      sync()
    },
    set(next) {
      people = next
      sync()
    },
    setReducedMotion(reduced) {
      motion = reduced ? 0 : 1
      flock.setReducedMotion(reduced)
    },
    update(dt, camera) {
      const steps = Math.max(1, Math.ceil(dt / FULL_STEP))
      for (let i = 0; i < steps; i++) {
        flock.step(dt / steps, camera.position)
        for (const doll of dolls.values()) {
          const { walker, body } = doll
          const dx = walker.x - doll.x, dz = walker.z - doll.z, turn = wrap(walker.heading - doll.heading)
          doll.x = walker.x
          doll.z = walker.z
          doll.heading = walker.heading
          const moved = Math.hypot(dx, dz)
          // Placed elsewhere at once, not walked there.
          if (moved > 0.5) { doll.steps = createSteps(body); doll.y = NaN; continue }
          const sin = Math.sin(walker.heading), cos = Math.cos(walker.heading)
          stepLegs(doll.steps, body, dx * cos - dz * sin, dx * sin + dz * cos, turn, dt / steps)
          const pace = moved / (dt / steps) / body.speed
          doll.pace += (pace - doll.pace) * Math.min(1, (dt / steps) * 8)
        }
      }
      for (const doll of dolls.values()) draw(doll, dt, camera.position)
    },
    pick(camera, x, y) {
      ray.setFromCamera(at2.set(x, y), camera)
      let best: string | null = null, bestD = Infinity
      for (const doll of dolls.values()) {
        const { body } = doll
        const lying = doll.walker.act === 'sleep' && body.gait === 'biped'
        const r = Math.min(body.radius, body.height * 0.45)
        if (lying) {
          const s = Math.sin(doll.heading) * body.height * 0.4, c = Math.cos(doll.heading) * body.height * 0.4
          a.set(doll.x - s, doll.y + body.thick, doll.z - c)
          b.set(doll.x + s, doll.y + body.thick, doll.z + c)
        } else {
          a.set(doll.x, doll.y + Math.min(r, doll.top / 2), doll.z)
          b.set(doll.x, doll.y + Math.max(doll.top - r * 0.6, doll.top / 2), doll.z)
        }
        const gap = Math.sqrt(ray.ray.distanceSqToSegment(a, b, w3))
        const distance = w3.distanceTo(ray.ray.origin)
        // Far ones stay as easy to hit as a finger needs.
        if (gap < r * 1.05 + distance * 0.008 && distance < bestD) { best = doll.id; bestD = distance }
      }
      return best
    },
    hover(id) {
      hovered = id
      return id !== null
    },
    place(id, out) {
      const doll = dolls.get(id)
      if (!doll || Number.isNaN(doll.y)) return false
      middle(doll, out.at)
      out.heading = doll.heading
      out.height = doll.body.height
      return true
    },
    bodies() {
      circles.length = 0
      for (const doll of dolls.values()) circles.push({ x: doll.x, z: doll.z, radius: doll.body.radius * 0.8 })
      return circles
    },
    labels(camera, width, height, out) {
      let i = 0
      for (const r of people) {
        const doll = dolls.get(r.id)
        if (!doll) continue
        const spot = (out[i++] ??= { id: '', x: 0, y: 0, distance: 0, hidden: false })
        v.set(doll.x, doll.y + doll.top + 0.12 + doll.body.height * 0.04, doll.z)
        spot.id = doll.id
        spot.distance = v.distanceTo(camera.position)
        const ahead = w3.copy(v).applyMatrix4(camera.matrixWorldInverse).z < -camera.near
        v.project(camera)
        spot.x = (v.x * 0.5 + 0.5) * width
        spot.y = (0.5 - v.y * 0.5) * height
        spot.hidden = !ahead || Math.abs(v.x) > 1.05 || Math.abs(v.y) > 1.05
        // At the place itself, not on the way there.
        spot.activity = doll.walker.mood === 'working' && doll.walker.at ? theme!.stations[doll.walker.station]?.activity : undefined
      }
      out.length = i
    },
    dispose() {
      dolls.forEach(drop)
      dolls.clear()
      scene.remove(group)
    },
  }
}
