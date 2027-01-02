import * as THREE from 'three'

import type { HabitatTheme, ThemePart } from '../../../../packages/core/src/habitat-theme'
import type { CharacterRig } from '../contract'
import { MeshBuffer, type Stuff } from './buffer'
import { combed, pictureOf, type Picture } from './coat'
import { cutter } from './cut'
import { apparent, centreOf, drawLevels, type Level } from './levels'
import { FINE_SHELLS, FUR_SHELLS, type MaterialKit } from './materials'
import { melt, meltArea, partField } from './melt'
import { clamp, smooth } from './noise'
import { addPart, melts, toned } from './parts'
import { refined } from './refine'
import { expandParts } from './repeat'
import { ringSkin } from './rings'
import { simplify } from './simplify'

/*
 * A character is one skinned mesh whose bones are its joints, so however many
 * joints it has it costs one draw (a second for its coat). Where a joint melts
 * into its parent the seam is weighted to both and bends like skin. A theme may
 * instead give the body as rings round its limbs (rings.ts).
 */

/** Triangles spent on the melted parts of one character. */
const MELT_TRIANGLES = 3000
/** What is left of those triangles at each level, and the height on screen (2 is all of it) below which the next one is drawn. */
const LEVELS = [0.75, 0.45, 0.2]
const LEVEL_BELOW = [0.55, 0.24]
const levelAt = (size: number) => (size > LEVEL_BELOW[0] ? 0 : size > LEVEL_BELOW[1] ? 1 : 2)

const soft = (s: Stuff) => s.surface === 'fur' || s.surface === 'feather' || s.surface === 'skin'

interface Build { solid: THREE.BufferGeometry | null; foliage: THREE.BufferGeometry | null; glass: THREE.BufferGeometry | null; fur: THREE.BufferGeometry | null; skinLevels: Level[]; furLevels: Level[]; names: string[]; parents: number[]; pivots: [number, number, number][]; eyes: number; picture: Picture | null }

const EYE: Stuff = { surface: 'plain', layer: 0, a: [20, 14, 12, 12], b: [20, 14, 12, 0], grain: 1, subsurface: 0, glow: 0, accent: 0 }
const GLINT: Stuff = { ...EYE, a: [255, 255, 255, 60], b: [255, 255, 255, 0], glow: 0.9 }

/** How high the edges of open lids lie, and how far their corners are turned back along the head; radians about the eye. */
const LID_OPEN = 1.5, LID_LOW = -1.45, LID_TURN = 0.3

export interface CharacterMaker {
  build(key: string, accent: string): CharacterRig
  dispose(): void
}

export function characterMaker(theme: HabitatTheme, kit: MaterialKit, stuffOf: (name: string) => Stuff, plainLayer: number): CharacterMaker {
  const builds = new Map<string, Build>()

  const make = (key: string): Build => {
    const better = refined(theme, theme.characters[key]), character = better?.character ?? theme.characters[key]
    const names = ['body', ...Object.keys(character.joints).filter((name) => name !== 'body')]
    const pivots = names.map((name) => character.joints[name]?.pivot ?? [0, 0, 0]) as [number, number, number][]
    const parents = names.map((name, i) => (i === 0 ? -1 : Math.max(0, names.indexOf(character.joints[name].parent ?? 'body'))))
    const eyes = character.eyes ?? []
    const boneOf = (joint?: string) => Math.max(0, names.indexOf(joint ?? 'body'))
    /** Triangles of `solid`, once for each level. */
    const levels: number[][] = LEVELS.map(() => [])
    /** Of a body of rings, close by: the skin in full, its coat on the next level. */
    const nearSkin: number[] = [], nearCoat: number[] = []
    let picture: Picture | null = null
    const solid = new MeshBuffer(), foliage = new MeshBuffer(), glass = new MeshBuffer()
    /** Fur by its own grain, else in proportion: a cat's hair is shorter than a cow's. */
    const ownStuff = new Map<string, Stuff>()
    const stuff = (name: string): Stuff => {
      let found = ownStuff.get(name)
      if (!found) {
        found = stuffOf(name)
        if (theme.materials[name]?.grain === undefined && ['fur', 'feather', 'skin', 'fabric'].includes(found.surface)) found = { ...found, grain: found.grain * clamp(character.height, 0.3, 1.2) }
        ownStuff.set(name, found)
      }
      return found
    }
    /** Thin parts keep their outline: an ear is not a brush. */
    const furLength = (s: Stuff, part: ThemePart) => (s.surface === 'fur' ? Math.min(s.grain * 0.2, Math.min(...part.size) * 0.22) : 0)
    // Hair stays out of the eyes.
    const bare = (x: number, y: number, z: number) => eyes.reduce((k, eye) => Math.min(k, smooth(eye.size * 0.55, eye.size * 1.5, Math.hypot(x - eye.at[0], y - eye.at[1], z - eye.at[2]))), 1)

    if (character.skin) {
      const skin = better?.skin ?? ringSkin(character.skin, Object.fromEntries(names.map((name, i) => [name, pivots[i]])))
      // Hair keeps off a nose, a collar, a bell: whatever hard stands on the body.
      const hard = better ? character.parts.filter((p) => !['tube', 'petal', 'mesh', 'foliage', 'text', 'drape', 'curtain', 'cushion'].includes(p.shape) && !p.repeat && stuff(p.material).surface !== 'fur').map((p) => partField(p, 1e-4)) : []
      const clear = (p: number[], hair: number) => hard.reduce((k, f) => Math.min(k, smooth(hair * 0.1, hair * 0.7, f.distance(p[0], p[1], p[2]))), 1)
      const bones = skin.joints.map(boneOf), stuffs = skin.materials.map(stuff), start = solid.count
      const { chart } = skin, comb = character.skin.coat ? combed(character.skin.coat, skin.position, skin.normal) : null
      const { grain } = stuffs[skin.materials.indexOf(character.skin.limbs[0].material)]
      const own = bones.map((bone, j) => ({ bone, weight: 0, j }))
      // Fur fades into fur, but a shirt ends where the trousers begin.
      const kinds = stuffs.map((s, i) => (soft(s) ? s.surface : skin.materials[i])), groups = [...new Set(kinds)], sides = kinds.map((k) => groups.indexOf(k))
      // Each has its own weave; what fades into another has to share one.
      const grains = groups.map((g) => (better && g !== kinds[skin.materials.indexOf(character.skin!.limbs[0].material)] ? stuffs[kinds.indexOf(g)].grain : grain))
      const parted = (v: number) => { const sum = groups.map(() => 0); sides.forEach((g, i) => { sum[g] += skin.shares[v * stuffs.length + i] }); return sum }
      /** The point `v`, or the spot `t` of the way from it to `b`, made of what `of` is. */
      const put = (v: number, b = v, t = 0, of = v, at = -1) => {
        const between = (list: ArrayLike<number>, wide: number, k: number) => list[v * wide + k] * (1 - t) + list[b * wide + k] * t
        const p = [0, 1, 2].map((k) => between(skin.position, 3, k)), n = [0, 1, 2].map((k) => between(skin.normal, 3, k)), long = Math.hypot(n[0], n[1], n[2]) || 1
        const mixed: Stuff = { ...stuffs[0], a: [0, 0, 0, 0], b: [0, 0, 0, 0], subsurface: 0, glow: 0, accent: 0 }
        const sums = parted(of), side = better ? sums.indexOf(Math.max(...sums)) : -1, whole = side < 0 ? 1 : sums[side]
        let most = 0, coat = 0
        stuffs.forEach((s, i) => {
          if (side >= 0 && sides[i] !== side) return
          const w = skin.shares[of * stuffs.length + i] / whole
          if (w > most) { most = w; mixed.layer = s.layer }
          for (let k = 0; k < 4; k++) { mixed.a[k] += s.a[k] * w; mixed.b[k] += s.b[k] * w }
          mixed.subsurface += s.subsurface * w; mixed.glow += s.glow * w; mixed.accent += s.accent * w
          if (s.surface === 'fur') coat += Math.min(s.grain * 0.2, between(skin.thin, 1, 0) * 0.22) * w
        })
        // Hollows are darker and their hair shorter, or the coat would fill them up again.
        const open = between(skin.open, 1, 0), shade = better ? 0.85 + 0.15 * open : 0.6 + 0.4 * open
        if (!chart) for (let k = 0; k < 3; k++) { mixed.a[k] *= shade; mixed.b[k] *= shade }
        solid.vertex(p, n.map((c) => c / long), p.map((c) => c / (grains[side] ?? grain)), n, mixed, open)
        // The graphics card takes four joints for each point; the four that matter most.
        for (const one of own) one.weight = between(skin.weights, own.length, one.j)
        const four = [...own].sort((a, b) => b.weight - a.weight).slice(0, 4), sum = four.reduce((s, one) => s + one.weight, 0) || 1
        for (let k = 0; k < 4; k++) { solid.bones.push(four[k]?.bone ?? 0); solid.weights.push((four[k]?.weight ?? 0) / sum) }
        solid.fur.push(coat * bare(p[0], p[1], p[2]) * (0.25 + 0.75 * open) * (comb?.length[v] ?? 1) * (coat > 0 && hard.length ? Math.max(0.3, clear(p, coat)) : 1))
        if (chart && comb) { solid.place.push(chart.uv[at * 2], chart.uv[at * 2 + 1]); solid.lie.push(comb.lie[v * 3], comb.lie[v * 3 + 1], comb.lie[v * 3 + 2]) }
      }
      for (let i = 0; i < (chart?.of ?? skin.thin).length; i++) { const v = chart ? chart.of[i] : i; put(v, v, 0, v, i) }
      if (chart && comb) {
        const of = (wide: number, get: (v: number, k: number, i: number) => number) => Float32Array.from({ length: chart.of.length * wide }, (_, j) => get(chart.of[Math.floor(j / wide)], j % wide, Math.floor(j / wide)))
        picture = pictureOf(character.skin, {
          chart, position: of(3, (v, k) => skin.position[v * 3 + k]), normal: of(3, (v, k) => skin.normal[v * 3 + k]), lie: of(3, (v, k) => comb.lie[v * 3 + k]), open: of(1, (v) => skin.open[v]),
          toneA: of(3, (_, k, i) => solid.a[(start + i) * 4 + k] / 255), toneB: of(3, (_, k, i) => solid.b[(start + i) * 4 + k] / 255),
        }, stuff)
      }
      const index = chart?.levels ?? skin.levels
      const cut = better ? cutter(parted, groups.length, (a, b, t, of) => { put(a, b, t, of); return solid.count - 1 - start }) : (list: readonly number[]) => list
      for (const v of cut(index[0])) nearSkin.push(start + v)
      // Where a small patch would fall between its points the coat is as fine as the skin.
      const tone = (v: number, k: number) => solid.a[(start + v) * 4 + k]
      for (let f = 0; f < index[1].length; f += 6) {
        const few = index[1].slice(f, f + 6), many = index[0].slice(f * 4, f * 4 + 24)
        const spread = better ? Math.max(...[0, 2].map((k) => { const all = many.map((v) => tone(v, k)); return Math.max(...all) - Math.min(...all) })) : 0
        for (const v of spread > 28 ? many : few) nearCoat.push(start + v)
      }
      for (const k of [1, 2]) for (const v of cut(index[k])) levels[k].push(start + v)
    }

    const groups = new Map<number, { melted: ThemePart[]; plain: ThemePart[] }>()
    for (const part of expandParts(character.parts)) {
      const bone = boneOf(part.joint)
      const group = groups.get(bone) ?? { melted: [], plain: [] }
      groups.set(bone, group)
      const one = melts(part) && stuff(part.material).surface !== 'glass'
      ;(one ? group.melted : group.plain).push(part)
    }
    const cell = Math.sqrt((2 * [...groups.values()].reduce((sum, g) => sum + meltArea(g.melted), 0)) / MELT_TRIANGLES)

    const plain = (part: ThemePart, s: Stuff, detail: number, each: () => void) => LEVELS.forEach((_, i) => {
      addPart(solid, part, s, { detail: detail * [1, 0.65, 0.4][i], each })
      for (const v of solid.index.splice(0)) levels[i].push(v)
    })
    for (const [bone, group] of groups) {
      const tag = (buffer: MeshBuffer, s: Stuff, part: ThemePart) => () => {
        const at = buffer.position.length - 3
        const [x, y, z] = [buffer.position[at], buffer.position[at + 1], buffer.position[at + 2]]
        buffer.bones.push(bone, 0, 0, 0)
        buffer.weights.push(1, 0, 0, 0)
        buffer.fur.push(furLength(s, part) * bare(x, y, z))
      }
      for (const part of group.plain) {
        const s = stuff(part.material)
        const buffer = part.shape === 'foliage' ? foliage : s.surface === 'glass' ? glass : solid
        const detail = Math.max(...part.size) < 0.06 ? 0.6 : 0.85
        if (buffer !== solid) addPart(buffer, part, s, { detail, each: tag(buffer, s, part) })
        else plain(part, s, detail, tag(solid, s, part))
      }
      if (!group.melted.length) continue

      const above = parents[bone] >= 0 ? (groups.get(parents[bone])?.melted ?? []) : []
      // One joint may take finer cells than the rest, for ears and toes, but not without end.
      const own = clamp(Math.min(cell, Math.min(...group.melted.map((p) => Math.min(...p.size))) * 0.4), cell * 0.6, cell)
      const skin = melt({ own: group.melted, parent: above.length ? { parts: above, pivot: pivots[bone] } : undefined }, own)
      const shapes = [...group.melted, ...above]
      const stuffs = shapes.map((part) => toned(stuff(part.material), part.tone)), lengths = shapes.map((part, i) => furLength(stuffs[i], part))
      // The picture runs on across a seam, so one joint has one scale: that of its longest fur, else of its largest part.
      const lead = group.melted.map((part, i) => ({ grain: stuffs[i].grain, weight: lengths[i] * 1e3 + meltArea([part]) }))
      const { grain } = lead.reduce((p, q) => (q.weight > p.weight ? q : p))
      const start = solid.count
      const share = new Float32Array(skin.parts), traits: number[] = []
      for (let v = 0; v < skin.own.length; v++) {
        const p = [skin.position[v * 3], skin.position[v * 3 + 1], skin.position[v * 3 + 2]]
        const n = [skin.normal[v * 3], skin.normal[v * 3 + 1], skin.normal[v * 3 + 2]]
        const mixed: Stuff = { ...stuffs[0], a: [0, 0, 0, 0], b: [0, 0, 0, 0], subsurface: 0, glow: 0, accent: 0 }
        let most = 0, coat = 0
        // Fur fades into fur; a shirt ends where the trousers begin.
        let first = 0
        for (let i = 1; i < skin.parts; i++) if (skin.shares[v * skin.parts + i] > skin.shares[v * skin.parts + first]) first = i
        let sum = 0
        for (let i = 0; i < skin.parts; i++) sum += share[i] = Math.pow(skin.shares[v * skin.parts + i], stuffs[i] === stuffs[first] || (soft(stuffs[i]) && stuffs[i].surface === stuffs[first].surface) ? 1 : 3)
        for (let i = 0; i < skin.parts; i++) {
          const w = share[i] / sum, s = stuffs[i]
          if (w > most) { most = w; mixed.layer = s.layer }
          for (let k = 0; k < 4; k++) { mixed.a[k] += s.a[k] * w; mixed.b[k] += s.b[k] * w }
          mixed.subsurface += s.subsurface * w; mixed.glow += s.glow * w; mixed.accent += s.accent * w
          coat += lengths[i] * w
        }
        solid.vertex(p, n, p.map((c) => c / grain), n, mixed)
        solid.bones.push(bone, Math.max(0, parents[bone]), 0, 0)
        solid.weights.push(skin.own[v], 1 - skin.own[v], 0, 0)
        solid.fur.push(coat * bare(p[0], p[1], p[2]))
        traits.push(mixed.a[0] / 30, mixed.a[1] / 30, mixed.a[2] / 30, skin.own[v], coat * 20, mixed.layer * 4)
      }
      simplify(skin.position, skin.index, traits, 6, LEVELS).forEach((index, i) => { for (const v of index) levels[i].push(start + v) })
    }

    /** Whatever was added since without a place on the picture has none. */
    const placed = () => { if (picture) while (solid.lie.length < solid.count * 3) { solid.place.push(-1, -1); solid.lie.push(0, 0, 0) } }
    placed()
    const fineEye = (eye: NonNullable<typeof character.eyes>[number], i: number) => {
      const iris = eye.iris ? stuff(eye.iris) : EYE, r = eye.size / 2, side = Math.sign(eye.at[0])
      /** Rows of points by turn and lift, on every level alike: an eye is small and there are two. */
      const sheet = (rows: number, cols: number, bone: number, s: (row: number) => Stuff, point: (u: number, v: number) => { way: number[]; far: number }, eyeball: boolean) => {
        const first = solid.count
        for (let y = 0; y <= rows; y++) for (let x = 0; x <= cols; x++) {
          const { way, far } = point(x / cols, y / rows), turn = eyeball ? 0.24 * side : 0, c = Math.cos(turn), d = Math.sin(turn)
          solid.vertex(way.map((w, k) => eye.at[k] + w * far), way, eyeball ? [c * way[0] - d * way[2], way[1], d * way[0] + c * way[2]] : way.map((w) => w * 0.2), way, s(y), 1, turn)
          solid.bones.push(bone, 0, 0, 0); solid.weights.push(1, 0, 0, 0); solid.fur.push(0)
          if (picture) { solid.place.push(eyeball ? -2 : -1, -1); solid.lie.push(0, 0, 0) }
        }
        for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
          const a = first + y * (cols + 1) + x, b = a + 1, c = a + cols + 1, d = c + 1
          // A ball is seen from ahead of its rows, a lid from beside them.
          for (const level of levels) level.push(...(eyeball ? [a, c, b, b, c, d] : [a, b, c, b, d, c]))
        }
      }
      const black: Stuff = { ...EYE, layer: plainLayer, a: [14, 9, 8, 10], b: [14, 9, 8, 0] }
      if (!picture || !eye.iris) ball(eye, i)
      else sheet(20, 28, names.length + i, () => ({ ...black, a: [iris.a[0], iris.a[1], iris.a[2], 10] }), (u, v) => {
        // Seen from ahead: the pole looks forward, where the iris needs its points.
        const a = u * Math.PI * 2, b = v * Math.PI * 0.72
        return { way: [Math.sin(b) * Math.cos(a), Math.sin(b) * Math.sin(a), Math.cos(b)], far: r }
      }, true)
      if (!eye.lid) return
      const lid = stuff(eye.lid), rim: Stuff = { ...stuff(eye.lid), surface: 'plain', layer: plainLayer, a: [20, 12, 10, 200], b: [16, 10, 8, 0], subsurface: 0.1 }
      const skinned: Stuff = { ...lid, a: [lid.a[0] * 0.86, lid.a[1] * 0.8, lid.a[2] * 0.76, 225], b: [lid.b[0] * 0.86, lid.b[1] * 0.8, lid.b[2] * 0.76, 0] }
      // Half a shell each, from its edge back over the ball; both run together in the corners of the eye.
      for (const [edge, up, bone] of [[LID_OPEN, 1, names.length + eyes.length + i], [LID_LOW, -1, names.length + i]]) sheet(11, 24, bone, (row) => (row < 4 ? rim : skinned), (u, v) => {
        const over = Math.max(0, v - 0.12) / 0.88, lift = edge + up * over ** 1.7 * 2.5, along = (u - 0.5) * Math.PI * up, x = Math.sin(along), z = Math.cos(along) * Math.cos(lift), c = Math.cos(LID_TURN), d = Math.sin(LID_TURN) * side
        return { way: [c * x + d * z, Math.cos(along) * Math.sin(lift), c * z - d * x], far: r * (v < 0.12 ? 0.95 + (v / 0.12) * 0.13 : 1.06 + 0.03 * Math.sin(Math.min(1, over * 5) * Math.PI)) }
      }, false)
    }
    const ball = (eye: NonNullable<typeof character.eyes>[number], i: number) => {
      const tag = () => { solid.bones.push(names.length + i, 0, 0, 0); solid.weights.push(1, 0, 0, 0); solid.fur.push(0) }
      plain({ shape: 'sphere', size: [eye.size, eye.size, eye.size], at: eye.at, material: '' }, { ...EYE, layer: plainLayer }, 0.8, tag)
      const r = eye.size * 0.5
      plain({ shape: 'sphere', size: [r * 0.5, r * 0.5, r * 0.3], at: [eye.at[0] + r * 0.28, eye.at[1] + r * 0.42, eye.at[2] + r * 0.82], material: '' }, { ...GLINT, layer: plainLayer }, 0.4, tag)
    }
    eyes.forEach((eye, i) => (eye.lid || (picture && eye.iris) ? fineEye(eye, i) : ball(eye, i)))

    placed()
    // The coat reuses the skin's vertices; only its triangles are its own.
    const hairy: number[] = [], furLevels: Level[] = [], skinLevels: Level[] = []
    levels.forEach((index, level) => {
      const start = hairy.length, skinStart = solid.index.length
      const bare = level === 0 ? nearSkin : [], coat = level === 0 ? [...index, ...nearCoat] : index
      for (const list of [bare, index]) for (const v of list) solid.index.push(v)
      skinLevels.push({ start: skinStart, count: solid.index.length - skinStart })
      for (let i = 0; i < coat.length; i += 3) {
        const a = coat[i], b = coat[i + 1], c = coat[i + 2]
        if (Math.max(solid.fur[a], solid.fur[b], solid.fur[c]) > 0.0005) hairy.push(a, b, c)
      }
      furLevels.push({ start, count: hairy.length - start })
    })
    let fur: THREE.BufferGeometry | null = null
    const body = solid.count ? solid.geometry() : null
    if (body && hairy.length) {
      const coat = new THREE.InstancedBufferGeometry()
      for (const [name, attribute] of Object.entries(body.attributes)) coat.setAttribute(name, attribute)
      coat.setIndex(solid.count > 65535 ? new THREE.BufferAttribute(new Uint32Array(hairy), 1) : new THREE.BufferAttribute(new Uint16Array(hairy), 1))
      coat.instanceCount = picture ? FINE_SHELLS : FUR_SHELLS
      fur = coat
    }
    return { solid: body, foliage: foliage.count ? foliage.geometry() : null, glass: glass.count ? glass.geometry() : null, fur, skinLevels, furLevels, names, parents, pivots, eyes: eyes.length, picture }
  }

  return {
    build(key, accent) {
      const known = Object.hasOwn(theme.characters, key) ? key : Object.keys(theme.characters)[0]
      const character = refined(theme, theme.characters[known])?.character ?? theme.characters[known]
      let build = builds.get(known)
      if (!build) { build = make(known); builds.set(known, build) }

      const root = new THREE.Group()
      const bones = build.names.map((name) => { const bone = new THREE.Bone(); bone.name = name; return bone })
      const pivotOf = (i: number) => build.pivots[i]
      build.names.forEach((_, i) => {
        const up = build.parents[i], p = pivotOf(i), q = up < 0 ? [0, 0, 0] : pivotOf(up)
        bones[i].position.set(p[0] - q[0], p[1] - q[1], p[2] - q[2])
        ;(up < 0 ? root : bones[up]).add(bones[i])
      })
      const eyes = (character.eyes ?? []).map((spec) => {
        const joint = Math.max(0, build.names.indexOf(spec.joint ?? 'body')), p = pivotOf(joint)
        const bone = new THREE.Bone()
        bone.name = 'eye'
        bone.position.set(spec.at[0] - p[0], spec.at[1] - p[1], spec.at[2] - p[2])
        bones[joint].add(bone)
        return bone
      })
      const lids = (character.eyes ?? []).map((spec, i) => {
        const bone = new THREE.Bone()
        bone.position.copy(eyes[i].position)
        bone.rotation.order = 'YXZ'
        bone.userData = { open: bone.position.z, shut: bone.position.z - spec.size * 0.22 }
        bone.rotation.y = LID_TURN * Math.sign(spec.at[0])
        eyes[i].parent!.add(bone)
        return bone
      })
      const sockets = (character.eyes ?? []).map((spec) => spec.at)
      const inverses = [...build.pivots, ...sockets, ...sockets].map((p) => new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2]))
      lids.forEach((lid, i) => inverses[inverses.length - lids.length + i].premultiply(new THREE.Matrix4().makeRotationY(-lid.rotation.y)))
      const skeleton = new THREE.Skeleton([...bones, ...eyes, ...lids], inverses)
      const colour = new THREE.Color(accent)
      const materials: THREE.Material[] = []
      const reach = new THREE.Sphere(new THREE.Vector3(0, character.height * 0.5, 0), character.height * 1.6 + 0.4)
      const add = (geometry: THREE.BufferGeometry | null, material: () => THREE.Material, name: string, shadow: boolean) => {
        if (!geometry) return null
        const made = material()
        materials.push(made)
        const mesh = new THREE.SkinnedMesh(geometry, made)
        mesh.name = name
        mesh.bind(skeleton, new THREE.Matrix4())
        mesh.boundingSphere = reach
        mesh.castShadow = shadow
        mesh.receiveShadow = true
        root.add(mesh)
        return mesh
      }
      const sizeFor = (camera: THREE.Camera) => apparent(camera, centreOf(root), 0, character.height)
      const skin = add(build.solid, () => kit.solid(colour, { skinned: true, picture: build.picture?.texture }), 'skin', true)
      if (skin) {
        drawLevels(skin, build.skinLevels, (camera) => levelAt(sizeFor(camera)))
        const { picture } = build, choose = skin.onBeforeRender
        if (picture) skin.onBeforeRender = (...all) => { choose.apply(skin, all); picture.paint(all[0]) }
      }
      const leaves = add(build.foliage, () => kit.foliage(colour, { skinned: true }), 'leaves', true)
      if (leaves) leaves.customDepthMaterial = kit.leafDepth()
      const pane = add(build.glass, () => kit.glass(colour, { skinned: true }), 'glass', false)
      if (pane) pane.renderOrder = 2
      const coat = add(build.fur, () => kit.fur(colour, build.picture?.texture), 'coat', false)
      if (coat) {
        const geometry = coat.geometry as THREE.InstancedBufferGeometry
        drawLevels(coat, build.furLevels, (camera) => {
          const size = sizeFor(camera)
          geometry.instanceCount = build.picture && size > 0.55 ? (size > 1 ? FINE_SHELLS : 24) : size > 0.7 ? FUR_SHELLS : size > 0.4 ? 10 : size > 0.2 ? 6 : size > 0.08 ? 4 : 0
          return levelAt(size)
        })
      }
      return {
        root,
        joints: Object.fromEntries(build.names.map((name, i) => [name, bones[i]])),
        eyes,
        lids: lids.map((lid, i) => (character.eyes![i].lid ? lid : null)),
        dispose() {
          root.removeFromParent()
          skeleton.dispose()
          for (const material of materials) material.dispose()
        },
      }
    },
    dispose() {
      for (const build of builds.values()) { build.solid?.dispose(); build.foliage?.dispose(); build.glass?.dispose(); build.fur?.dispose(); build.picture?.dispose() }
      builds.clear()
    },
  }
}

