import * as THREE from 'three'

import type { HabitatTheme, Look, Surface, ThemePlacement, ThemeStation } from '../../../../packages/core/src/habitat-theme'
import { geometryOf, texturesOf, type Models } from '../assets/models'
import type { Bake } from '../bake/format'
import { createVolume, type Volume } from '../bake/volume'
import type { BuildWorld, World } from '../contract'
import { MeshBuffer, resolveStuff, type Stuff } from './buffer'
import { characterMaker } from './character'
import { buildGrass } from './grass'
import { apparent, drawLevels, type Level } from './levels'
import { createMaterials, type LookUniforms } from './materials'
import { melt, meltArea } from './melt'
import { clamp, hashText, mix, seeded } from './noise'
import { addPart, addText, melts, toned } from './parts'
import { expandParts } from './repeat'
import { buildLeafTexture, buildSurfaceMaps } from './surfaces'
import { buildTerrain, mirrorDistance, type Terrain } from './terrain'
import { buildWriting } from './writing'

/** Triangles for everything that stands on the ground, before it is cut by the camera. */
const OBJECT_TRIANGLES = 320_000
/** Things lower on screen than this (2 is all of it) are drawn in their plain form, which has this much detail. */
const PLAIN_BELOW = 0.3
const PLAIN_DETAIL = 0.42
/** Copies are drawn in groups, so that those out of sight or far away cost less; a group is worth a draw at this many triangles. */
const GROUP_TRIANGLES = 12_000

/** Models of one kind that come to more than this together are drawn in their plain form throughout. */
const MODEL_TRIANGLES = 150_000

interface Spot { x: number; z: number; /** Above the ground. */ y: number; turn: number; scale: number; /** Where the ground is measured, when not under it. */ from?: [number, number]; /** Metres its foot reaches; sunk that much into a slope. */ foot?: number; /** Radians; see ThemePlacement.cutaway. */ side?: number }

const usedSurfaces = (theme: HabitatTheme): Set<Surface> => new Set<Surface>(['plain', 'fabric', ...Object.values(theme.materials).map((m) => m.surface)])

/** The copies along a line, evenly apart, each facing across it. */
function rowOf({ row, ...item }: ThemePlacement): ThemePlacement[] {
  const points = row!.points, ends = [0]
  for (let i = 1; i < points.length; i++) ends.push(ends[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]))
  const long = ends[ends.length - 1]
  return Array.from({ length: row!.count }, (_, n) => {
    const way = (long * n) / (row!.count - 1)
    let i = 1
    while (i < points.length - 1 && ends[i] < way) i++
    const [ax, az] = points[i - 1], [bx, bz] = points[i], t = clamp((way - ends[i - 1]) / Math.max(1e-6, ends[i] - ends[i - 1]), 0, 1)
    return { ...item, at: [mix(ax, bx, t), item.at?.[1] ?? 0, mix(az, bz, t)], turn: (item.turn ?? 0) - (Math.atan2(bz - az, bx - ax) * 180) / Math.PI }
  })
}

/** Where every copy of every object stands. */
function placeAll(theme: HabitatTheme, terrain: Terrain): { spots: Map<string, Spot[]>; obstacles: { x: number; z: number; radius: number }[] } {
  const spots = new Map<string, Spot[]>()
  const obstacles: { x: number; z: number; radius: number }[] = []
  const put = (name: string, spot: Spot) => {
    const list = spots.get(name)
    if (list) list.push(spot); else spots.set(name, [spot])
    const solid = theme.objects[name].solid
    if (solid) obstacles.push({ x: spot.x, z: spot.z, radius: solid * spot.scale })
  }
  const scattered: { item: ThemePlacement; station?: ThemeStation }[] = []
  const one = (item: ThemePlacement, station?: ThemeStation) => {
    if (item.row) { for (const each of rowOf(item)) one(each, station); return }
    const side = item.cutaway === undefined ? {} : { side: (item.cutaway * Math.PI) / 180 }
    if (item.scatter) { scattered.push({ item, station }); return }
    const [x, y, z] = item.at ?? [0, 0, 0]
    if (!station) { put(item.object, { x, y, z, turn: item.turn ?? 0, scale: item.scale ?? 1, ...side }); return }
    const a = ((station.turn ?? 0) * Math.PI) / 180
    put(item.object, {
      x: station.at[0] + x * Math.cos(a) + z * Math.sin(a), z: station.at[2] - x * Math.sin(a) + z * Math.cos(a), y: station.at[1] + y,
      turn: (station.turn ?? 0) + (item.turn ?? 0), scale: item.scale ?? 1,
      // A lamp on a desk stands on the desk's ground, not on its own.
      from: [station.at[0], station.at[2]], ...side,
    })
  }
  for (const item of theme.placements) one(item)
  for (const station of theme.stations) for (const item of station.props ?? []) one(item, station)

  const kept = [...theme.stations.map((s) => [s.at[0], s.at[2], 1]), ...(theme.rests ?? []).map((r) => [r.at[0], r.at[2], 0.6])]
  scattered.forEach(({ item, station }, n) => {
    const { count, area, seed, scale, keepOff = 0.5 } = item.scatter!
    const random = seeded(seed ?? hashText(item.object) + n)
    const [ox, oz] = station ? [station.at[0], station.at[2]] : [0, 0]
    const solid = theme.objects[item.object].solid ?? 0
    const free = (x: number, z: number, size: number) => {
      for (const [kx, kz, r] of kept) if (Math.hypot(x - kx, z - kz) < r + keepOff + solid * size) return false
      if (terrain.pathDistance(x, z) < Math.min(keepOff, 2.5) + solid * size) return false
      for (const mirror of theme.mirrors) if (Math.abs(mirror.at[1]) < 0.35 && mirrorDistance(mirror, x, z) < Math.min(keepOff, 0.6) + solid * size) return false
      for (const o of obstacles) if ((x - o.x) ** 2 + (z - o.z) ** 2 < (o.radius + solid * size + (solid ? 0.4 : 0.05)) ** 2) return false
      return true
    }
    for (let i = 0; i < count; i++) for (let attempt = 0; attempt < 12; attempt++) {
      const x = ox + area[0] + (random() - 0.5) * area[2], z = oz + area[1] + (random() - 0.5) * area[3]
      const size = (item.scale ?? 1) * (scale ? mix(scale[0], scale[1], random()) : 1), turn = (item.turn ?? 0) + random() * 360
      if (!free(x, z, size)) continue
      put(item.object, { x, z, y: item.at?.[1] ?? 0, turn, scale: size, foot: Math.max(solid * size, 0.08) })
      break
    }
  })
  return { spots, obstacles }
}

/** Who names a model knows neither its size nor whether it is there: characters go round it, and a box stands in for one that is not. */
function withModels(theme: HabitatTheme, models: Models): HabitatTheme {
  const objects = Object.entries(theme.objects)
  if (!objects.some(([, o]) => o.asset)) return theme
  return { ...theme, objects: Object.fromEntries(objects.map(([name, object]) => {
    if (!object.asset) return [name, object]
    const model = models.get(object.asset)
    if (!model) return [name, { parts: [{ shape: 'box', size: [0.6, 0.6, 0.6], at: [0, 0.3, 0], material: theme.ground.material, round: 0.1 }], solid: object.solid ?? 0.4 }]
    const [w, h, d] = model.size
    return [name, { ...object, solid: object.solid ?? (h > 0.3 ? Math.min(w, d) / 2 : 0) }]
  })) }
}

export const buildWorld: BuildWorld = (given, shared, bake = null, models = new Map()): World => {
  const theme = withModels(given, models)
  const group = new THREE.Group()
  group.name = 'world'
  const maps = buildSurfaceMaps(usedSurfaces(theme))
  const leaves = buildLeafTexture()
  const look: LookUniforms = { uNoise: { value: 0 }, uNormal: { value: 0 }, uRough: { value: 0 }, uSub: { value: 0 }, uCaustic: { value: theme.style.effects?.caustics ?? 0 }, uRim: { value: new THREE.Color(theme.style.effects?.rim?.color ?? '#000000').multiplyScalar((theme.style.effects?.rim?.strength ?? 0) * 0.9) } }
  let light = bake
  const volumes = new Map<Bake, Volume>()
  const volumeOf = (from: Bake | null): Volume | null => {
    if (!from) return null
    let volume = volumes.get(from)
    if (!volume) { volume = createVolume(from); volumes.set(from, volume) }
    return volume
  }
  const kit = createMaterials(shared, look, maps.texture, leaves, theme.materials && Object.values(theme.materials).some((m) => m.surface === 'screen') ? maps.layer('screen') : -1, volumeOf(bake))
  const known = new Map<string, Stuff>()
  const stuffOf = (name: string): Stuff => {
    let stuff = known.get(name)
    if (!stuff) { stuff = resolveStuff(theme, name, maps); known.set(name, stuff) }
    return stuff
  }

  const terrain = buildTerrain(theme, kit, stuffOf)
  group.add(terrain.group)
  const { spots, obstacles } = placeAll(theme, terrain)

  // ---- objects ----
  const accent = new THREE.Color(theme.ui.accent)
  const writing = buildWriting(theme)
  const materialsFor = (kind?: { cut: { value: number } }) => ({ solid: kit.solid(accent, kind), foliage: kit.foliage(accent, kind), glass: kit.glass(accent, kind), text: kit.text(accent, writing.texture, kind) })
  const materials = materialsFor()
  /** Walls that step aside, by the side they stand on. */
  const sides = new Map<number, { cut: { value: number }; materials: ReturnType<typeof materialsFor> }>()
  const sideOf = (side: number) => {
    let found = sides.get(side)
    if (!found) { const cut = { value: 0 }; found = { cut, materials: materialsFor({ cut }) }; sides.set(side, found) }
    return found
  }
  const partsOf = new Map(Object.entries(theme.objects).flatMap(([name, object]) => (object.parts ? [[name, expandParts(object.parts)] as const] : [])))
  const depths = { sway: kit.swayDepth(), leaf: kit.leafDepth() }
  const geometries: THREE.BufferGeometry[] = []
  const meshes: THREE.InstancedMesh[] = []
  const standing: { mesh: THREE.InstancedMesh; index: number; y: number; base: number; relief: number }[] = []

  const build = (name: string, detail: number, buffers = { solid: new MeshBuffer(), foliage: new MeshBuffer(), glass: new MeshBuffer(), text: new MeshBuffer() }, dots?: number) => {
    const object = theme.objects[name]
    const sway = object.sway ? (y: number) => object.sway! * 0.05 * Math.pow(Math.max(0, y), 1.35) : undefined
    const parts = partsOf.get(name)!
    const melted = parts.filter((p) => melts(p) && stuffOf(p.material).surface !== 'glass')
    for (const part of parts) {
      if (melted.length > 1 && melted.includes(part)) continue
      if (part.shape === 'foliage' && dots !== undefined) continue
      const stuff = stuffOf(part.material)
      if (part.shape === 'text') { if (dots === undefined) addText(buffers.text, part, stuff, writing, { detail, sway }); continue }
      addPart(part.shape === 'foliage' ? buffers.foliage : stuff.surface === 'glass' ? buffers.glass : buffers.solid, part, stuff, { detail, dots, sway })
    }
    if (melted.length > 1) {
      const least = Math.min(...melted.map((p) => Math.min(...p.size)))
      const cell = clamp(Math.sqrt((2.2 * meltArea(melted)) / (6000 * detail * detail)), least * 0.3, 0.6)
      const skin = melt({ own: melted }, cell)
      const buffer = buffers.solid, start = buffer.count
      const stuffs = melted.map((p) => toned(stuffOf(p.material), p.tone))
      for (let v = 0; v < skin.own.length; v++) {
        const p = [skin.position[v * 3], skin.position[v * 3 + 1], skin.position[v * 3 + 2]], n = [skin.normal[v * 3], skin.normal[v * 3 + 1], skin.normal[v * 3 + 2]]
        const mixed: Stuff = { ...stuffs[0], a: [0, 0, 0, 0], b: [0, 0, 0, 0], subsurface: 0, glow: 0, accent: 0 }
        let most = 0
        stuffs.forEach((s, i) => {
          const w = skin.shares[v * skin.parts + i]
          if (w > most) { most = w; mixed.layer = s.layer }
          for (let k = 0; k < 4; k++) { mixed.a[k] += s.a[k] * w; mixed.b[k] += s.b[k] * w }
          mixed.subsurface += s.subsurface * w; mixed.glow += s.glow * w; mixed.accent += s.accent * w
        })
        buffer.vertex(p, n, p.map((c) => c / stuffs[0].grain), n, mixed, 1, sway?.(p[1]) ?? 0)
      }
      for (const i of skin.index) buffer.index.push(start + i)
    }
    return buffers
  }
  const weigh = (buffers: ReturnType<typeof build>) => (buffers.solid.index.length + buffers.foliage.index.length + buffers.glass.index.length + buffers.text.index.length) / 3

  // Copies share what triangles there are: many of a thing are each drawn more plainly.
  const plans = [...spots].filter(([name]) => partsOf.has(name)).map(([name, list]) => {
    const buffers = build(name, 1)
    return { name, list, buffers, detail: 1, cost: weigh(buffers) * list.length }
  })
  const total = plans.reduce((sum, p) => sum + p.cost, 0)
  if (total > OBJECT_TRIANGLES) {
    // The heaviest give way first: everything is held to the same level, found by halving.
    let lo = 0, hi = Math.max(...plans.map((p) => p.cost))
    for (let i = 0; i < 24; i++) { const level = (lo + hi) / 2; if (plans.reduce((sum, p) => sum + Math.min(p.cost, level), 0) > OBJECT_TRIANGLES) hi = level; else lo = level }
    for (const plan of plans) if (plan.cost > lo * 1.05) { plan.detail = clamp(Math.sqrt(lo / plan.cost), 0.12, 1); plan.buffers = build(plan.name, plan.detail) }
  }

  const turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), size = new THREE.Vector3(), whole = new THREE.Matrix4()
  /** Neighbours stay together: halved across the longer side until a group is small. */
  const groupsOf = (list: Spot[], each: number): Spot[][] => {
    const own = [...new Set(list.map((s) => s.side))]
    if (own.length > 1) return own.flatMap((side) => groupsOf(list.filter((s) => s.side === side), each))
    if (list.length < 6 || list.length * each <= GROUP_TRIANGLES) return [list]
    const spread = (k: 'x' | 'z') => Math.max(...list.map((s) => s[k])) - Math.min(...list.map((s) => s[k]))
    const k = spread('x') > spread('z') ? 'x' : 'z'
    if (spread(k) < 8) return [list]
    const sorted = [...list].sort((p, q) => p[k] - q[k]), half = sorted.length >> 1
    return [...groupsOf(sorted.slice(0, half), each), ...groupsOf(sorted.slice(half), each)]
  }
  /** One surface of a thing, at every place it stands. */
  const stand = (name: string, kind: string, geometry: THREE.BufferGeometry, levels: Level[], groups: Spot[][], surface: (side?: number) => THREE.Material, fit: (mesh: THREE.InstancedMesh) => void) => {
    geometry.computeBoundingSphere()
    const tall = geometry.boundingSphere!.radius * 2
    for (const copies of groups) {
      const mesh = new THREE.InstancedMesh(geometry, surface(copies[0].side), copies.length)
      mesh.name = name
      mesh.userData.kind = kind
      mesh.receiveShadow = true
      fit(mesh)
      const largest = tall * Math.max(...copies.map((spot) => spot.scale))
      // Nothing turns or moves the world, so the group's sphere is where it stands.
      drawLevels(mesh, levels, (camera) => (apparent(camera, mesh.boundingSphere!.center, mesh.boundingSphere!.radius, largest) < PLAIN_BELOW ? 1 : 0))
      copies.forEach((spot, i) => {
        const [base, relief] = spot.from ? terrain.terms(spot.from[0], spot.from[1]) : terrain.terms(spot.x, spot.z)
        const steep = spot.foot ? Math.hypot(terrain.terms(spot.x + 0.3, spot.z)[1] - relief, terrain.terms(spot.x, spot.z + 0.3)[1] - relief) / 0.3 : 0
        whole.compose(at.set(spot.x, 0, spot.z), turn.setFromAxisAngle(up, (spot.turn * Math.PI) / 180), size.setScalar(spot.scale))
        mesh.setMatrixAt(i, whole)
        standing.push({ mesh, index: i, y: spot.y, base, relief: relief - steep * (spot.foot ?? 0) })
      })
      meshes.push(mesh)
      group.add(mesh)
    }
  }
  for (const { name, list, buffers, detail } of plans) {
    const kinds = ['solid', 'foliage', 'glass', 'text'] as const
    const near = kinds.map((kind) => buffers[kind].index.length)
    if (near[0] > 300) {
      const [xs, ys, zs] = [0, 1, 2].map((k) => { let low = Infinity, high = -Infinity; for (let i = k; i < buffers.solid.position.length; i += 3) { low = Math.min(low, buffers.solid.position[i]); high = Math.max(high, buffers.solid.position[i]) } return high - low })
      // Without its leaves: another set of them would jump about.
      build(name, detail * PLAIN_DETAIL, buffers, Math.max(xs, ys, zs) * 0.2)
    }
    const groups = groupsOf(list, near.reduce((sum, count) => sum + count, 0) / 3)
    kinds.forEach((kind, n) => {
      const buffer = buffers[kind]
      if (!buffer.count) return
      const geometry = buffer.geometry()
      geometries.push(geometry)
      const levels: Level[] = [{ start: 0, count: near[n] }]
      if (kind !== 'foliage' && kind !== 'text' && buffer.index.length > near[n]) levels.push({ start: near[n], count: buffer.index.length - near[n] })
      stand(name, kind, geometry, levels, groups, (side) => (side === undefined ? materials : sideOf(side).materials)[kind], (mesh) => {
        mesh.userData.still = !theme.objects[name].sway
        mesh.castShadow = kind !== 'glass' && kind !== 'text'
        if (kind === 'foliage') mesh.customDepthMaterial = depths.leaf
        else if (theme.objects[name].sway) mesh.customDepthMaterial = depths.sway
        if (kind === 'glass') mesh.renderOrder = 2
      })
    })
  }

  // ---- models of the library ----
  const pictures: { dispose(): void }[] = []
  for (const [name, list] of spots) {
    const model = models.get(theme.objects[name].asset ?? '')
    if (!model) continue
    const each = model.parts.reduce((sum, part) => sum + part.index.length / 3, 0), coarse = each * list.length > MODEL_TRIANGLES
    const textures = texturesOf(model), groups = groupsOf(list, each)
    pictures.push(textures)
    model.parts.forEach((part, n) => {
      const plain = model.plain[n], geometry = geometryOf(part, plain), all = part.index.length, own = model.materials[part.material], clear = own.alpha === 'blend'
      geometries.push(geometry)
      const near = { start: 0, count: all }, far = plain && { start: all, count: plain.length }
      const surfaces = new Map<number | undefined, THREE.Material>()
      const surface = (side?: number) => {
        let found = surfaces.get(side)
        if (!found) { found = kit.model({ ...textures.of(own), vertexColors: part.colour !== null }, side === undefined ? undefined : { cut: sideOf(side).cut }); surfaces.set(side, found) }
        return found
      }
      stand(name, 'model', geometry, far ? (coarse ? [far] : [near, far]) : [near], groups, surface, (mesh) => {
        mesh.userData.still = true
        mesh.castShadow = !clear
        if (clear) mesh.renderOrder = 2
      })
    })
  }

  const grass = theme.ground.cover && theme.ground.cover.density > 0 ? buildGrass(theme, kit, stuffOf(theme.ground.cover.material), terrain, obstacles) : null
  if (grass) group.add(grass.group)
  const characters = characterMaker(theme, kit, stuffOf, maps.layer('plain'))

  let noise = -1, started = false
  const setLook = (next: Look) => {
    look.uNormal.value = next.normal
    look.uRough.value = next.roughness
    look.uSub.value = next.subsurface
    if (next.noise === noise) return
    noise = look.uNoise.value = next.noise
    terrain.setNoise(noise)
    for (const s of standing) s.mesh.instanceMatrix.array[s.index * 16 + 13] = s.y + s.base + s.relief * noise
    for (const mesh of meshes) { mesh.instanceMatrix.needsUpdate = true; mesh.computeBoundingSphere() }
  }
  setLook(theme.look)

  return {
    group,
    heightAt: terrain.heightAt,
    obstacles,
    setLook,
    setLight(next, keep = false) {
      kit.setVolume(volumeOf(next))
      light = next
      if (!keep) for (const [each, volume] of volumes) if (each !== light) { volume.dispose(); volumes.delete(each) }
    },
    buildCharacter: characters.build,
    // Wind and light arrive through the shared uniforms; only walls that step aside keep time here.
    update(dt, camera) {
      if (!sides.size) return
      const x = camera.position.x - theme.camera.orbit.to[0], z = camera.position.z - theme.camera.orbit.to[2], away = Math.hypot(x, z) || 1
      for (const [side, { cut }] of sides) {
        const goal = (x * Math.sin(side) + z * Math.cos(side)) / away > 0.2 ? 1 : 0
        cut.value = started ? cut.value + (goal - cut.value) * (1 - Math.exp(-dt * 7)) : goal
        if (Math.abs(goal - cut.value) < 0.01) cut.value = goal
      }
      started = true
    },
    dispose() {
      group.removeFromParent()
      characters.dispose()
      grass?.dispose()
      terrain.dispose()
      for (const mesh of meshes) mesh.dispose()
      for (const geometry of geometries) geometry.dispose()
      for (const each of pictures) each.dispose()
      kit.dispose()
      for (const volume of volumes.values()) volume.dispose()
      maps.texture.dispose()
      leaves.dispose()
      writing.dispose()
    },
  }
}
