#!/usr/bin/env node
// Draws every built-in thing of the habitat's library on one picture, so the page need not build them to show them
// (docs/features/habitat-baking): renderer/public/habitat/things.webp and renderer/lib/habitat/things.ts.
// Usage: node scripts/draw-habitat-things.mjs   (after a built-in theme's furniture changed, or habitat-builtin-assets.ts)
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { chromium } from 'playwright-core'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), lib = path.join(root, 'renderer', 'lib', 'habitat')
const SIDE = 128, ACROSS = 12

const { outputFiles } = await esbuild.build({
  bundle: true, write: false, format: 'iife', platform: 'browser',
  stdin: { resolveDir: lib, loader: 'ts', contents: `
    import * as THREE from 'three'
    import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
    import { BUILTIN, BUILTIN_ASSETS } from '../../../packages/core/src/habitat-builtin-assets'
    import { buildWorld } from './world'
    import { takeMeshes } from './world/meshes'
    ;(window as any).draw = (shapes: string) => {
      if (!takeMeshes(Uint8Array.from(atob(shapes), (c) => c.charCodeAt(0)))) throw new Error('meshes.bin is of another version: run node scripts/make-habitat-meshes.mjs')
      const side = ${SIDE}, scale = 3, renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true })
      renderer.setSize(side * scale, side * scale)
      renderer.toneMapping = THREE.AgXToneMapping
      renderer.toneMappingExposure = 1.5
      const sky = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
      const names = BUILTIN_ASSETS.map((a) => a.name), sheet = document.createElement('canvas')
      sheet.width = side * ${ACROSS}
      sheet.height = side * Math.ceil(names.length / ${ACROSS})
      const pen = sheet.getContext('2d')!
      pen.imageSmoothingQuality = 'high'
      names.forEach((name, at) => {
        const [from, key] = name.split('.') as ['farm', string], theme = BUILTIN[from]
        const shared = { uTime: { value: 0 }, uSunDir: { value: new THREE.Vector3(0.3, 0.7, 0.6).normalize() }, uSunColor: { value: new THREE.Color(2, 1.9, 1.75) }, uWind: { value: new THREE.Vector2() } }
        const world = buildWorld({ ...theme, objects: { [key]: theme.objects[key] }, placements: [{ object: key }], stations: [], mirrors: [], ground: { size: [2, 2], material: theme.ground.material } }, shared)
        const thing = new THREE.Group()
        world.group.traverse((o) => { if (o.name === 'ground') o.visible = false })
        thing.add(world.group)
        const box = new THREE.Box3(), part = new THREE.Box3()
        world.group.updateMatrixWorld(true)
        world.group.traverse((o) => { const m = o as THREE.InstancedMesh; if (!m.isInstancedMesh) return; m.computeBoundingBox(); box.union(part.copy(m.boundingBox!)) })
        const scene = new THREE.Scene(), sun = new THREE.DirectionalLight('#fff4e4', 2.4), middle = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3())
        scene.environment = sky; scene.environmentIntensity = 0.6
        // A picture or sheet is looked at from its front, everything else from a corner.
        const around = size.z < size.x * 0.12 ? 0.3 : 0.6, look = new THREE.Vector3(Math.sin(around) * Math.cos(0.38), Math.sin(0.38), Math.cos(around) * Math.cos(0.38))
        const camera = new THREE.PerspectiveCamera(20, 1, 0.01, 1000)
        // As near as every corner of its box allows.
        const right = new THREE.Vector3(Math.cos(around), 0, -Math.sin(around)), over = new THREE.Vector3().crossVectors(look, right), half = Math.tan(Math.PI / 18)
        let away = 0
        for (let i = 0; i < 8; i++) { const p = new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).sub(middle); away = Math.max(away, Math.max(Math.abs(p.dot(right)), Math.abs(p.dot(over))) / half + p.dot(look)) }
        camera.position.copy(middle).addScaledVector(look, away * 1.06)
        camera.lookAt(middle)
        sun.position.copy(look).applyAxisAngle(new THREE.Vector3(0, 1, 0), -0.7).setY(1.1)
        scene.add(thing, sun)
        camera.updateMatrixWorld(true)
        renderer.render(scene, camera)
        pen.drawImage(renderer.domElement, (at % ${ACROSS}) * side, Math.floor(at / ${ACROSS}) * side, side, side)
        world.dispose()
      })
      return { names, data: sheet.toDataURL('image/webp', 0.86) }
    }` },
})
// The browser is found as the end-to-end tests find theirs.
const executablePath = process.env.VIBEFLOW_E2E_EXECUTABLE
const browser = await chromium.launch({ ...(executablePath ? { executablePath } : { channel: process.env.VIBEFLOW_E2E_BROWSER ?? (process.platform === 'win32' ? 'msedge' : 'chrome') }), args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] })
try {
  const page = await browser.newPage()
  page.on('pageerror', (err) => console.error(err))
  await page.setContent('<!doctype html><title>things</title>')
  await page.addScriptTag({ content: outputFiles[0].text })
  const { names, data } = await page.evaluate((shapes) => window.draw(shapes), zlib.gunzipSync(fs.readFileSync(path.join(root, 'renderer', 'public', 'habitat', 'meshes.bin'))).toString('base64'))
  const picture = Buffer.from(data.split(',')[1], 'base64')
  fs.writeFileSync(path.join(root, 'renderer', 'public', 'habitat', 'things.webp'), picture)
  fs.writeFileSync(path.join(lib, 'things.ts'), `// Written by scripts/draw-habitat-things.mjs: where each built-in thing is in public/habitat/things.webp.\nexport const THINGS_ACROSS = ${ACROSS}\nexport const THINGS: readonly string[] = [\n${names.map((n) => `  '${n}',\n`).join('')}]\n`)
  console.log(`${names.length} things, ${Math.round(picture.length / 1000)} KB`)
} finally {
  await browser.close()
}
