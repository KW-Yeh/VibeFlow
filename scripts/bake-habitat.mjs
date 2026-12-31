#!/usr/bin/env node
// Works out the light of a built-in habitat theme and writes it where the page finds it
// (docs/features/habitat-baking): renderer/public/habitat/<name>.bin and renderer/lib/habitat/bake/baked.ts.
// Usage: node scripts/bake-habitat.mjs [name…] [--rays 600]
// The world is built in a headless browser, as the page builds it; the light is followed in worker threads.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import zlib from 'node:zlib'
import * as esbuild from 'esbuild'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const lib = path.join(root, 'renderer', 'lib', 'habitat')

/** The themes that have a bake, and the box each one covers: where people look, not the far hills. */
const THEMES = {
  farm: { file: 'habitat-farm', name: 'FARM_THEME', from: [-16, -0.35, -17], to: [16.5, 6.2, 15.5], cell: 0.27 },
  office: { file: 'habitat-office', name: 'OFFICE_THEME', from: [-10.7, -0.15, -8], to: [12.9, 4.6, 8], cell: 0.19 },
  washitsu: { file: 'habitat-washitsu', name: 'WASHITSU_THEME', from: [-5.7, -0.15, -6.7], to: [14.3, 3.35, 6.7], cell: 0.165 },
}

async function load(contents, options = {}) {
  const { outputFiles } = await esbuild.build({ stdin: { contents, resolveDir: lib, loader: 'ts' }, bundle: true, write: false, format: 'esm', platform: 'node', ...options })
  return outputFiles[0].text
}
const module = async (contents) => import(`data:text/javascript;base64,${Buffer.from(await load(contents)).toString('base64')}`)

if (!isMainThread) {
  const { scene, tree, grid, rays } = workerData
  const { gather } = await module(`export { gather } from './bake/trace'`)
  parentPort.on('message', (z) => parentPort.postMessage({ z, cells: gather(scene, tree, grid, rays, z, z + 1) }))
  parentPort.postMessage(null)
} else {
  const args = process.argv.slice(2)
  const raysAt = args.indexOf('--rays')
  const rays = raysAt >= 0 ? Number(args.splice(raysAt, 2)[1]) : 600
  const names = args.length ? args : Object.keys(THEMES)
  const unknown = names.find((name) => !THEMES[name])
  if (unknown || !(rays >= 16)) {
    console.error(unknown ? `No theme "${unknown}" to bake; there are: ${Object.keys(THEMES).join(', ')}` : '--rays takes a number from 16')
    process.exit(1)
  }
  const format = await module(`export * from './bake/format'; export { buildTree, fillBuried } from './bake/trace'; export { BAKED } from './bake/baked'`)
  const { BAKED } = format
  for (const name of names) {
    const [fingerprint, file] = await bake(name, THEMES[name], format, rays)
    for (const [key, value] of Object.entries(BAKED)) if (value === file) delete BAKED[key]
    BAKED[fingerprint] = file
  }
  const list = path.join(lib, 'bake', 'baked.ts')
  const lines = Object.entries(BAKED).map(([key, file]) => `  '${key}': '${file}',\n`).join('')
  fs.writeFileSync(list, fs.readFileSync(list, 'utf8').replace(/= \{[^]*\}\n$/, `= {\n${lines}}\n`))
}

async function bake(name, { file, name: exported, from, to, cell }, format, rays) {
  const started = Date.now()
  const { scene, theme } = await readScene(file, exported)
  const grid = { from, cell, count: from.map((v, i) => Math.ceil((to[i] - v) / cell)) }
  const tree = format.buildTree(scene.triangles)
  const [nx, ny, nz] = grid.count
  console.log(`${name}: ${scene.triangles.count} triangles, ${nx} × ${ny} × ${nz} cells, ${rays} rays each`)

  const cells = new Float32Array(nx * ny * nz * 7)
  let next = 0, done = 0
  await Promise.all(Array.from({ length: os.availableParallelism() }, () => new Promise((resolve, reject) => {
    const worker = new Worker(fileURLToPath(import.meta.url), { workerData: { scene, tree, grid, rays } })
    worker.on('error', reject)
    worker.on('message', (slice) => {
      if (slice) {
        cells.set(slice.cells, slice.z * nx * ny * 7)
        if (++done % 10 === 0 || done === nz) console.log(`  ${done} / ${nz}`)
      }
      if (next < nz) worker.postMessage(next++)
      else worker.terminate().then(resolve)
    })
  })))
  const buried = cells.reduce((n, v, i) => n + (i % 7 === 0 && v < 0 ? 1 : 0), 0)
  format.fillBuried(cells, grid.count)
  const fingerprint = format.fingerprintOf(theme)
  const packed = zlib.gzipSync(format.packBake(format.encodeBake(cells, grid, scene.open, fingerprint, false)), { level: 9 })
  const out = path.join(root, 'renderer', 'public', 'habitat', `${name}.bin`)
  fs.mkdirSync(path.dirname(out), { recursive: true })
  fs.writeFileSync(out, packed)
  console.log(`  ${path.relative(root, out)}: ${(packed.length / 1e6).toFixed(2)} MB (${((nx * ny * nz * 8) / 1e6).toFixed(2)} MB in memory), ${buried} cells inside things, ${Math.round((Date.now() - started) / 1000)} s`)
  return [fingerprint, `${name}.bin`]
}

/** Builds the theme as the page does and reads back its triangles, sky and lamps. */
async function readScene(file, exported) {
  const { chromium } = await import('playwright-core')
  const script = await load(`
    import { ${exported} as theme } from '../../../packages/core/src/${file}'
    import { openSky, surveyTheme } from './bake/survey'
    import { takeMeshes } from './world/meshes'
    const encode = (array: Float32Array) => {
      const bytes = new Uint8Array(array.buffer)
      let text = ''
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768))
      return btoa(text)
    }
    ;(window as any).read = (shapes: string) => {
      if (!takeMeshes(Uint8Array.from(atob(shapes), (c) => c.charCodeAt(0)))) throw new Error('meshes.bin is of another version: run node scripts/make-habitat-meshes.mjs')
      const scene = surveyTheme(theme, new Map())!
      return { ...scene, theme, corners: encode(scene.triangles.corners), stuff: encode(scene.triangles.stuff), sky: encode(scene.sky.data), open: openSky(scene.sky), triangles: null }
    }`, { platform: 'browser', format: 'iife' })
  // The browser is found as the end-to-end tests find theirs.
  const executablePath = process.env.VIBEFLOW_E2E_EXECUTABLE
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : { channel: process.env.VIBEFLOW_E2E_BROWSER ?? (process.platform === 'win32' ? 'msedge' : 'chrome') }),
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  })
  try {
    const page = await browser.newPage()
    page.on('pageerror', (err) => console.error(err))
    await page.setContent('<!doctype html><title>bake</title>')
    await page.addScriptTag({ content: script })
    const got = await page.evaluate((shapes) => window.read(shapes), zlib.gunzipSync(fs.readFileSync(path.join(root, 'renderer', 'public', 'habitat', 'meshes.bin'))).toString('base64'))
    const floats = (text) => {
      const bytes = Buffer.from(text, 'base64')
      const shared = new Float32Array(new SharedArrayBuffer(bytes.length))
      new Uint8Array(shared.buffer).set(bytes)
      return shared
    }
    const corners = floats(got.corners)
    return {
      theme: got.theme,
      scene: { triangles: { count: corners.length / 9, corners, stuff: floats(got.stuff) }, open: got.open, sun: got.sun, lamps: got.lamps, sky: { width: 256, height: 128, data: floats(got.sky) } },
    }
  } finally {
    await browser.close()
  }
}
