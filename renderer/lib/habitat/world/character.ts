import * as THREE from 'three'

import type { HabitatTheme, ThemePart } from '../../../../packages/core/src/habitat-theme'
import type { CharacterRig } from '../contract'
import { MeshBuffer, type Stuff } from './buffer'
import { apparent, centreOf, drawLevels, type Level } from './levels'
import { FUR_SHELLS, type MaterialKit } from './materials'
import { melt, meltArea } from './melt'
import { clamp, smooth } from './noise'
import { addPart, melts, toned } from './parts'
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

interface Build { solid: THREE.BufferGeometry | null; foliage: THREE.BufferGeometry | null; glass: THREE.BufferGeometry | null; fur: THREE.BufferGeometry | null; skinLevels: Level[]; furLevels: Level[]; names: string[]; parents: number[]; pivots: [number, number, number][]; eyes: number }

const EYE: Stuff = { surface: 'plain', layer: 0, a: [20, 14, 12, 12], b: [20, 14, 12, 0], grain: 1, subsurface: 0, glow: 0, accent: 0 }
const GLINT: Stuff = { ...EYE, a: [255, 255, 255, 60], b: [255, 255, 255, 0], glow: 0.9 }

export interface CharacterMaker {
  build(key: string, accent: string): CharacterRig
  dispose(): void
}

export function characterMaker(theme: HabitatTheme, kit: MaterialKit, stuffOf: (name: string) => Stuff, plainLayer: number): CharacterMaker {
  const builds = new Map<string, Build>()

  const make = (key: string): Build => {
    const character = theme.characters[key]
    const names = ['body', ...Object.keys(character.joints).filter((name) => name !== 'body')]
    const pivots = names.map((name) => character.joints[name]?.pivot ?? [0, 0, 0]) as [number, number, number][]
    const parents = names.map((name, i) => (i === 0 ? -1 : Math.max(0, names.indexOf(character.joints[name].parent ?? 'body'))))
    const eyes = character.eyes ?? []
    const boneOf = (joint?: string) => Math.max(0, names.indexOf(joint ?? 'body'))
    /** Triangles of `solid`, once for each level. */
    const levels: number[][] = LEVELS.map(() => [])
    /** Of a body of rings, close by: the skin in full, its coat on the next level. */
    const nearSkin: number[] = [], nearCoat: number[] = []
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
      const skin = ringSkin(character.skin, Object.fromEntries(names.map((name, i) => [name, pivots[i]])))
      const bones = skin.joints.map(boneOf), stuffs = skin.materials.map(stuff), start = solid.count
      const { grain } = stuffs[skin.materials.indexOf(character.skin.limbs[0].material)]
      const own = bones.map((bone, j) => ({ bone, weight: 0, j }))
      for (let v = 0; v < skin.thin.length; v++) {
        const p = [0, 1, 2].map((k) => skin.position[v * 3 + k]), n = [0, 1, 2].map((k) => skin.normal[v * 3 + k])
        const mixed: Stuff = { ...stuffs[0], a: [0, 0, 0, 0], b: [0, 0, 0, 0], subsurface: 0, glow: 0, accent: 0 }
        let most = 0, coat = 0
        stuffs.forEach((s, i) => {
          const w = skin.shares[v * stuffs.length + i]
          if (w > most) { most = w; mixed.layer = s.layer }
          for (let k = 0; k < 4; k++) { mixed.a[k] += s.a[k] * w; mixed.b[k] += s.b[k] * w }
          mixed.subsurface += s.subsurface * w; mixed.glow += s.glow * w; mixed.accent += s.accent * w
          if (s.surface === 'fur') coat += Math.min(s.grain * 0.2, skin.thin[v] * 0.22) * w
        })
        // Hollows are darker and their hair shorter, or the coat would fill them up again.
        const open = skin.open[v]
        for (let k = 0; k < 3; k++) { mixed.a[k] *= 0.6 + 0.4 * open; mixed.b[k] *= 0.6 + 0.4 * open }
        solid.vertex(p, n, p.map((c) => c / grain), n, mixed, open)
        // The graphics card takes four joints for each point; the four that matter most.
        for (const one of own) one.weight = skin.weights[v * own.length + one.j]
        const four = [...own].sort((a, b) => b.weight - a.weight).slice(0, 4), sum = four.reduce((s, one) => s + one.weight, 0) || 1
        for (let k = 0; k < 4; k++) { solid.bones.push(four[k]?.bone ?? 0); solid.weights.push((four[k]?.weight ?? 0) / sum) }
        solid.fur.push(coat * bare(p[0], p[1], p[2]) * (0.25 + 0.75 * open))
      }
      for (const v of skin.levels[0]) nearSkin.push(start + v)
      for (const v of skin.levels[1]) { nearCoat.push(start + v); levels[1].push(start + v) }
      for (const v of skin.levels[2]) levels[2].push(start + v)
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

    eyes.forEach((eye, i) => {
      const tag = () => { solid.bones.push(names.length + i, 0, 0, 0); solid.weights.push(1, 0, 0, 0); solid.fur.push(0) }
      plain({ shape: 'sphere', size: [eye.size, eye.size, eye.size], at: eye.at, material: '' }, { ...EYE, layer: plainLayer }, 0.8, tag)
      const r = eye.size * 0.5
      plain({ shape: 'sphere', size: [r * 0.5, r * 0.5, r * 0.3], at: [eye.at[0] + r * 0.28, eye.at[1] + r * 0.42, eye.at[2] + r * 0.82], material: '' }, { ...GLINT, layer: plainLayer }, 0.4, tag)
    })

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
      coat.instanceCount = FUR_SHELLS
      fur = coat
    }
    return { solid: body, foliage: foliage.count ? foliage.geometry() : null, glass: glass.count ? glass.geometry() : null, fur, skinLevels, furLevels, names, parents, pivots, eyes: eyes.length }
  }

  return {
    build(key, accent) {
      const known = Object.hasOwn(theme.characters, key) ? key : Object.keys(theme.characters)[0]
      const character = theme.characters[known]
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
      const inverses = [...build.pivots, ...(character.eyes ?? []).map((spec) => spec.at)].map((p) => new THREE.Matrix4().makeTranslation(-p[0], -p[1], -p[2]))
      const skeleton = new THREE.Skeleton([...bones, ...eyes], inverses)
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
      const skin = add(build.solid, () => kit.solid(colour, { skinned: true }), 'skin', true)
      if (skin) drawLevels(skin, build.skinLevels, (camera) => levelAt(sizeFor(camera)))
      const leaves = add(build.foliage, () => kit.foliage(colour, { skinned: true }), 'leaves', true)
      if (leaves) leaves.customDepthMaterial = kit.leafDepth()
      const pane = add(build.glass, () => kit.glass(colour, { skinned: true }), 'glass', false)
      if (pane) pane.renderOrder = 2
      const coat = add(build.fur, () => kit.fur(colour), 'coat', false)
      if (coat) {
        const geometry = coat.geometry as THREE.InstancedBufferGeometry
        drawLevels(coat, build.furLevels, (camera) => {
          const size = sizeFor(camera)
          geometry.instanceCount = size > 0.7 ? FUR_SHELLS : size > 0.4 ? 10 : size > 0.2 ? 6 : size > 0.08 ? 4 : 0
          return levelAt(size)
        })
      }
      return {
        root,
        joints: Object.fromEntries(build.names.map((name, i) => [name, bones[i]])),
        eyes,
        dispose() {
          root.removeFromParent()
          skeleton.dispose()
          for (const material of materials) material.dispose()
        },
      }
    },
    dispose() {
      for (const build of builds.values()) { build.solid?.dispose(); build.foliage?.dispose(); build.glass?.dispose(); build.fur?.dispose() }
      builds.clear()
    },
  }
}

