import * as THREE from 'three'

import { FLAT_LOOK, type HabitatTheme, type Look, type ThemeLamp } from '../../../../packages/core/src/habitat-theme'
import type { CreateStage, SharedUniforms, Stage } from '../contract'
import { Mirrors } from './mirrors'
import { Motion } from './motion'
import { type ParticleLight, Particles } from './particles'
import { Post } from './post'
import { Screen } from './screen'
import { installChunks, SPOT_NEAR, Sun } from './shadow'
import { Sky } from './sky'
import { StillShadow } from './still'

/** More pixels than this are drawn smaller and enlarged: about 1080p. */
const MOST_PIXELS = 1920 * 1080

/** Penumbra of the sun at full softness: the tangent of its half angle. */
const SUN_WIDTH = 0.09
const LAMP_WIDTH = 0.05

const box = new THREE.Vector3()
const facing = new THREE.Vector3()
const shade = new THREE.Color()

class HabitatStage implements Stage {
  private readonly renderer: THREE.WebGLRenderer
  private readonly scene: THREE.Scene
  private readonly shared: SharedUniforms
  private readonly group = new THREE.Group()
  private readonly screen: Screen
  private readonly sky: Sky
  private readonly sun = new Sun()
  private readonly still: StillShadow
  /** The theme's lamps and sky come from its bake; only the sun is drawn live. */
  private baked = false
  private readonly mirrors: Mirrors
  private readonly particles: Particles
  private readonly motion: Motion
  private readonly post: Post
  private readonly lamps: (THREE.PointLight | THREE.SpotLight)[] = []
  private shadedLamps: THREE.SpotLight[] = []
  private readonly drift = { value: new THREE.Vector2() }
  private readonly ambient = new THREE.Color()
  private readonly particleLight: ParticleLight = {
    uAmbient: { value: this.ambient }, tShadow: { value: null }, uShadowMatrix: { value: new THREE.Matrix4() },
    uHasShadow: { value: 0 }, uPixel: { value: 0.001 }, uScreen: { value: new THREE.Vector2() },
  }
  private readonly hdr: boolean
  private theme: HabitatTheme | null = null
  private look: Look = FLAT_LOOK
  private reduced = false
  private size = { width: 1, height: 1, ratio: 1 }
  private fresh = true
  private frame = 0
  private readonly viewProjection = new THREE.Matrix4()
  private readonly lastViewProjection = new THREE.Matrix4()
  private readonly lastEye = new THREE.Vector3()
  private readonly lastFacing = new THREE.Vector3()
  private readonly before = new THREE.Matrix4()

  constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, shared: SharedUniforms) {
    installChunks()
    this.renderer = renderer
    this.scene = scene
    this.shared = shared
    // Either extension lets a half float target be drawn into; the first also covers blending.
    this.hdr = renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float')
    renderer.toneMapping = THREE.NoToneMapping
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = THREE.BasicShadowMap
    renderer.shadowMap.autoUpdate = false
    this.screen = new Screen(renderer)
    this.still = new StillShadow(renderer, this.sun.light)
    this.sky = new Sky(renderer, this.screen, scene, this.hdr, shared.uTime)
    this.post = new Post(renderer, this.screen, this.hdr)
    this.mirrors = new Mirrors(shared, this.drift, this.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType)
    this.particles = new Particles({ ...shared, uDrift: this.drift }, this.post.view, this.particleLight)
    this.motion = new Motion(this.post.view)
    this.group.name = 'stage'
    this.group.add(this.sky.dome, this.sky.hemisphere, this.sun.light, this.sun.light.target, this.mirrors.group)
    scene.add(this.group)
  }

  setTheme(theme: HabitatTheme, heightAt: (x: number, z: number) => number, baked = false): void {
    this.theme = theme
    this.baked = baked
    this.sky.setTheme(theme)
    const { light } = this.sun
    light.color.copy(this.sky.sunTint)
    light.intensity = this.sky.sunPower
    light.castShadow = this.sky.sunPower > 0
    this.shared.uSunDir.value.copy(this.sky.towards)
    this.shared.uSunColor.value.copy(this.sky.sunTint).multiplyScalar(this.sky.sunPower)
    this.sun.forget()
    this.still.forget()
    this.motion.clear()
    this.setLamps(theme.lamps)
    this.mirrors.setTheme(theme.mirrors, heightAt)
    this.particles.setTheme(theme.particles)
    this.post.setMiddle(theme.camera.orbit.to)
    this.post.setLamps(this.lamps, this.shadedLamps.length)
    this.post.setFloor(heightAt(0, 0))
    this.setLook(this.look)
    this.fresh = true
  }

  setBaked(baked: boolean): void {
    if (!this.theme || baked === this.baked) return
    this.baked = baked
    this.still.forget()
    this.setLamps(this.theme.lamps)
    this.post.setLamps(this.lamps, this.shadedLamps.length)
    this.setLook(this.look)
    this.fresh = true
  }

  prepareBaked(camera: THREE.Camera): void {
    const { renderer } = this, target = renderer.getRenderTarget(), lit = this.lamps.filter((lamp) => lamp.visible)
    // The number of lamps is written into every shader, and so is what is drawn into.
    for (const lamp of lit) lamp.visible = false
    renderer.setRenderTarget(this.post.scene)
    try {
      renderer.compile(this.scene, camera)
    } finally {
      for (const lamp of lit) lamp.visible = true
      renderer.setRenderTarget(target)
    }
  }

  private setLamps(lamps: readonly ThemeLamp[]): void {
    this.dropLamps()
    // Only an aimed lamp can cast a shadow at the price of one more drawing; the strongest two do.
    const shaded = lamps.filter((lamp) => lamp.to && (lamp.angle ?? 60) <= 150).sort((a, b) => b.power - a.power).slice(0, 2)
    for (const lamp of [...shaded, ...lamps.filter((other) => !shaded.includes(other))]) {
      const light = lamp.to
        ? new THREE.SpotLight(lamp.color, lamp.power, lamp.range, THREE.MathUtils.degToRad(Math.min((lamp.angle ?? 60) / 2, 85)), 0.6, 2)
        : new THREE.PointLight(lamp.color, lamp.power, lamp.range, 2)
      light.position.set(...lamp.at)
      if (light instanceof THREE.SpotLight) {
        light.target.position.set(...lamp.to!)
        this.group.add(light.target)
        if (shaded.includes(lamp) && !this.baked) {
          light.castShadow = true
          light.shadow.mapSize.set(1024, 1024)
          light.shadow.camera.near = lamp.range * SPOT_NEAR
          light.shadow.bias = -0.0002
          light.shadow.normalBias = 0.004
          light.shadow.autoUpdate = false
          this.shadedLamps.push(light)
        }
      }
      light.visible = !this.baked
      this.group.add(light)
      this.lamps.push(light)
    }
  }

  private dropLamps(): void {
    for (const lamp of this.lamps) {
      this.group.remove(lamp)
      if (lamp instanceof THREE.SpotLight) this.group.remove(lamp.target)
      lamp.dispose()
    }
    this.lamps.length = 0
    this.shadedLamps = []
  }

  setLook(look: Look): void {
    this.look = look
    this.still.forget()
    if (!this.theme) return
    this.sky.apply(look.sky)
    const { above, below } = this.sky.light
    this.ambient.copy(above).multiplyScalar(0.7).add(shade.copy(below).multiplyScalar(0.3)).multiplyScalar(this.theme.sky.ambient)
    for (const lamp of this.shadedLamps) lamp.shadow.radius = look.shadow === 0 ? 0 : -LAMP_WIDTH * look.shadow
    this.mirrors.setStrength(look.reflection)
    this.particles.setAmount(look.particles * (this.reduced ? 0.35 : 1))
    this.post.setLook(look, this.theme.style)
  }

  setReducedMotion(reduced: boolean): void {
    this.reduced = reduced
    this.fresh = true
    this.setLook(this.look)
  }

  resize(width: number, height: number, pixelRatio: number): void {
    this.size = { width: Math.max(1, width), height: Math.max(1, height), ratio: pixelRatio }
    this.renderer.setPixelRatio(pixelRatio)
    this.renderer.setSize(this.size.width, this.size.height, false)
    this.fit()
  }

  private fit(): void {
    const w = this.size.width * this.size.ratio, h = this.size.height * this.size.ratio
    const k = Math.min(1, Math.sqrt(MOST_PIXELS / (w * h)))
    const width = Math.max(2, Math.round(w * k)), height = Math.max(2, Math.round(h * k))
    this.post.resize(width, height)
    this.mirrors.resize(width, height)
    this.particleLight.uScreen.value.set(1 / width, 1 / height)
  }

  private advance(dt: number): void {
    const { uTime, uWind } = this.shared
    const pace = this.reduced ? dt * 0.3 : dt
    uTime.value += pace
    const t = uTime.value
    const gust = 0.5 + 0.24 * Math.sin(t * 0.37) + 0.14 * Math.sin(t * 0.91 + 1.7) + 0.1 * Math.sin(t * 2.3 + 0.4)
    const turn = 0.65 + 0.35 * Math.sin(t * 0.11)
    uWind.value.set(Math.cos(turn), Math.sin(turn)).multiplyScalar(gust * (this.reduced ? 0.4 : 1))
    this.drift.value.addScaledVector(uWind.value, pace)
  }

  render(camera: THREE.PerspectiveCamera, dt: number): void {
    const { renderer, scene, theme, post, look, sun } = this
    if (!theme) return
    this.advance(dt)
    this.frame++
    scene.updateMatrixWorld()
    if (camera.parent === null) camera.updateMatrixWorld()
    const auto = scene.matrixWorldAutoUpdate
    scene.matrixWorldAutoUpdate = false

    if (sun.light.castShadow) sun.fit(scene, camera, this.sky.towards, theme.ground.size, look.shadow * SUN_WIDTH)
    // The lamps take turns; the sun is drawn anew every frame.
    this.shadedLamps.forEach((lamp, i) => { lamp.shadow.needsUpdate = this.fresh || this.frame % this.shadedLamps.length === i })
    if (this.baked && sun.light.castShadow) this.still.draw(scene, camera)
    else renderer.shadowMap.needsUpdate = true

    this.mirrors.update(renderer, scene, camera)
    renderer.setRenderTarget(post.scene)
    renderer.render(scene, camera)

    post.setCamera(camera)
    const before = this.moved(camera, dt)
    this.lightParticles(camera)
    const map = sun.light.castShadow ? sun.light.shadow.map?.depthTexture ?? null : null
    post.run(
      { sunMap: map, sunMatrix: sun.light.shadow.matrix, sunDir: this.sky.towards, sunColor: this.shared.uSunColor.value, ambient: this.ambient, time: this.shared.uTime.value },
      this.shadedLamps.map((lamp) => lamp.shadow), this.particles.empty ? null : this.particles.scene, camera, before, this.shutter(dt)
    )
    scene.matrixWorldAutoUpdate = auto
    this.fresh = false
  }

  /** How many of the last frame's steps the open shutter covers: 1/20 s at full strength, whatever the frame rate. */
  private shutter(dt: number): number {
    return Math.min(4, (this.look.motionBlur * 0.05) / Math.max(dt, 1 / 240))
  }

  /** Draws what moved; returns the way back to the last frame's screen, or null where nothing may smear. */
  private moved(camera: THREE.PerspectiveCamera, dt: number): THREE.Matrix4 | null {
    const { motion, post, viewProjection, lastViewProjection, lastEye, lastFacing } = this
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    box.setFromMatrixPosition(camera.matrixWorld)
    camera.getWorldDirection(facing)
    let result: THREE.Matrix4 | null = null
    if (this.look.motionBlur > 0 && !this.reduced && this.hdr) {
      // A cut is not a movement: a new theme, another view, a pause.
      const cut = this.fresh || dt > 0.25 || box.distanceTo(lastEye) > 2.5 || facing.dot(lastFacing) < 0.86
      if (cut) motion.forget()
      const shutter = this.shutter(dt)
      const any = motion.collect(this.scene, camera, this.group, shutter, post.scene.height)
      const still = maxDifference(viewProjection, lastViewProjection) < 1e-5
      if (!cut && (any || !still)) {
        motion.draw(this.renderer, camera, lastViewProjection, shutter, post.moved)
        result = this.before.multiplyMatrices(lastViewProjection, camera.matrixWorld)
      }
    }
    lastViewProjection.copy(viewProjection)
    lastEye.copy(box)
    lastFacing.copy(facing)
    return result
  }

  private lightParticles(camera: THREE.PerspectiveCamera): void {
    const light = this.particleLight
    const shadow = this.sun.light.shadow
    const map = this.sun.light.castShadow ? shadow.map?.depthTexture ?? null : null
    light.tShadow.value = map
    light.uHasShadow.value = map ? 1 : 0
    light.uShadowMatrix.value.copy(shadow.matrix)
    light.uPixel.value = 2 / (camera.projectionMatrix.elements[5] * this.post.scene.height)
  }

  dispose(): void {
    this.dropLamps()
    this.mirrors.clear()
    this.mirrors.setStrength(0)
    this.particles.clear()
    this.motion.dispose()
    this.post.dispose()
    this.sky.dispose()
    this.still.dispose()
    this.sun.light.dispose()
    this.screen.dispose()
    this.scene.remove(this.group)
  }
}

function maxDifference(a: THREE.Matrix4, b: THREE.Matrix4): number {
  let most = 0
  for (let i = 0; i < 16; i++) most = Math.max(most, Math.abs(a.elements[i] - b.elements[i]))
  return most
}

export const createStage: CreateStage = (renderer, scene, shared) => new HabitatStage(renderer, scene, shared)
