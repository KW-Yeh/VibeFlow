#!/usr/bin/env node
// Build the phone's app (packages/mobile) into ./dist-mobile, which the relay
// serves (packages/relay/wrangler.jsonc). Everything but index.html, sw.js and
// what public/ holds has its content's hash in its name.
//
//   npm run build:mobile
import { build, transform } from 'esbuild'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwind from '@tailwindcss/postcss'
import postcss from 'postcss'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const from = path.join(root, 'packages', 'mobile')
const out = path.join(root, 'dist-mobile')
// The oldest browsers the spec supports: iOS 16.4 brought push to installed apps.
const target = ['safari16.4', 'chrome111']
const sha256 = (data, encoding) => createHash('sha256').update(data).digest(encoding)

fs.rmSync(out, { recursive: true, force: true })
fs.cpSync(path.join(from, 'public'), out, { recursive: true })
fs.mkdirSync(path.join(out, 'assets'))

const app = await build({
  absWorkingDir: root,
  entryPoints: [path.join(from, 'src', 'main.tsx')],
  outdir: path.join(out, 'assets'),
  entryNames: 'app-[hash]',
  chunkNames: '[name]-[hash]',
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  target,
  jsx: 'automatic',
  define: { 'process.env.NODE_ENV': '"production"' },
  legalComments: 'external',
  metafile: true,
  logLevel: 'warning',
})
const js = Object.entries(app.metafile.outputs).find(([, o]) => o.entryPoint?.endsWith('main.tsx'))[0].replace(/^dist-mobile/, '')

const cssFile = path.join(from, 'src', 'styles.css')
const { css } = await postcss([tailwind({ base: from, optimize: false })]).process(fs.readFileSync(cssFile, 'utf8'), { from: cssFile })
const styles = (await transform(css, { loader: 'css', minify: true, target })).code
const cssName = `/assets/app-${sha256(styles, 'hex').slice(0, 8).toUpperCase()}.css`
fs.writeFileSync(path.join(out, cssName), styles)

const page = fs.readFileSync(path.join(from, 'index.html'), 'utf8').replace('%CSS%', cssName).replace('%JS%', js)
fs.writeFileSync(path.join(out, 'index.html'), page)

// What opens the app without a network, each with the hash the service worker checks.
const kept = [...fs.readdirSync(path.join(out, 'assets')).filter((name) => !name.endsWith('.txt')).map((name) => `/assets/${name}`), '/icon-192.png', '/manifest.webmanifest']
const files = { '/': null, ...Object.fromEntries(kept.sort().map((name) => [name, sha256(fs.readFileSync(path.join(out, name)), 'base64')])) }
await build({
  entryPoints: [path.join(from, 'src', 'sw.ts')],
  outfile: path.join(out, 'sw.js'),
  bundle: true,
  format: 'iife',
  minify: true,
  target,
  define: {
    __FILES__: JSON.stringify(files),
    __ENTRY__: JSON.stringify([js, cssName]),
    __VERSION__: JSON.stringify(sha256(page + JSON.stringify(files), 'hex').slice(0, 12)),
  },
  logLevel: 'warning',
})

const size = (name) => `${(fs.statSync(path.join(out, name)).size / 1024).toFixed(0)} KB`
console.log(['Built dist-mobile/', ...kept.map((name) => `  ${name}  ${size(name)}`)].join('\n'))
