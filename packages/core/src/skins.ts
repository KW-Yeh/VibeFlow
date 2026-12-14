/*
 * Agent page skins (docs/features/agent-crew/spec.md「造型」, plan §4–§5a).
 * A skin is a folder `<storeDir>/skins/<name>/` holding `skin.json` and images.
 * Everything a skin says is data: text is shown as text, images only through
 * <img src="data:…">, colours only on the page's own CSS variables. This module
 * validates a skin, loads one for the page, and edits one (init, fork, rename,
 * upload, clear) with a read → change → validate → atomic write cycle.
 */
import fs from 'fs'
import path from 'path'
import { createHash } from 'crypto'
import {
  BUILTIN_CARD_TEMPLATE,
  CARD_SIZE,
  MAX_TEMPLATE_BYTES,
  inlineTemplateAssets,
  templateAssetRefs,
  templateProblems,
  type TemplateKind,
} from './skin-template'

export const SKIN_SCHEMA_VERSION = 1
export const SKIN_STATES = ['idle', 'working', 'waiting', 'stopped', 'error'] as const
export type SkinState = (typeof SKIN_STATES)[number]
export const SKIN_ANIMATIONS = ['none', 'bob', 'wander', 'sleep', 'pulse'] as const
export type SkinAnimation = (typeof SKIN_ANIMATIONS)[number]
export const SKIN_LAYOUTS = ['grid', 'scatter', 'list', 'card'] as const
export type SkinLayout = (typeof SKIN_LAYOUTS)[number]
export const SKIN_WIDGETS = ['status-counts', 'tokens-by-seat', 'waiting-list', 'done-by-seat', 'plan-usage'] as const
export type SkinWidget = (typeof SKIN_WIDGETS)[number]
export const PALETTE_KEYS = ['accent', 'surface', 'idle', 'working', 'waiting', 'stopped', 'error'] as const
export type PaletteKey = (typeof PALETTE_KEYS)[number]

export const MAX_ASSET_BYTES = 512 * 1024
export const MAX_SKIN_BYTES = 5 * 1024 * 1024
export const MAX_AVATARS = 12
const NAME = /^[a-z0-9-]{1,32}$/
const ID = /^[a-z0-9-]{1,32}$/
const COLOR = /^#[0-9a-fA-F]{6}$/

export interface SkinAvatar {
  id: string
  label: string
  sprites: Partial<Record<SkinState, string>> & { idle: string }
  animation?: Partial<Record<SkinState, SkinAnimation>>
}

export interface SkinFile {
  schemaVersion: 1
  name?: string
  title?: string
  unit?: string
  states?: Partial<Record<SkinState, { label?: string; hint?: string }>>
  avatars: SkinAvatar[]
  scene?: { background?: string; layout?: SkinLayout; html?: string }
  /** Layout `card` only: the skin's own card template and its size in px. */
  card?: { html?: string; width?: number; height?: number }
  palette?: Partial<Record<PaletteKey, string>>
  dashboard?: Array<{ widget: SkinWidget; title?: string }>
}

export interface SkinProblem {
  /** JSON path of the field, e.g. `avatars[0].sprites.idle`. */
  path: string
  message: string
}

export interface SkinValidation {
  ok: boolean
  skin?: SkinFile
  errors: SkinProblem[]
  /** Colours that fail the contrast check: they fall back to the default, the skin still applies. */
  warnings: SkinProblem[]
}

/** A skin as the page draws it: every image a data URL, every gap filled from the default. */
export interface ResolvedSkin {
  /** Folder name; null = the built-in default. */
  name: string | null
  title: string
  unit: string
  states: Record<SkinState, { label: string; hint: string }>
  avatars: Array<{
    id: string
    label: string
    sprites: Record<SkinState, string>
    animation: Record<SkinState, SkinAnimation>
  }>
  /** `html`: the background template, its images inlined. */
  scene: { background?: string; layout: SkinLayout; html?: string }
  /** Present in layout `card`: the skin's template, else the built-in trading card. */
  card?: { html: string; width: number; height: number }
  /** Only colours that passed the contrast check. */
  palette: Partial<Record<PaletteKey, string>>
  dashboard: Array<{ widget: SkinWidget; title?: string }>
}

export interface ActiveSkin {
  skin: ResolvedSkin
  /** The skin settings name, though it failed to load and the default is shown. */
  requested: string | null
  /** Why the requested skin is not shown. */
  error?: string
  problems?: SkinProblem[]
  warnings?: SkinProblem[]
}

export interface SkinListEntry {
  name: string
  title?: string
  ok: boolean
  /** First error, for the menu. */
  error?: string
}

// --- the built-in default ---

const ROBOT_SVG = (body: string, eye: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
<rect x="60" y="10" width="8" height="16" rx="4" fill="#8a8a8a"/><circle cx="64" cy="10" r="7" fill="${eye}"/>
<rect x="22" y="26" width="84" height="64" rx="18" fill="${body}"/>
<rect x="34" y="40" width="60" height="32" rx="12" fill="#1b1b1b"/>
<circle cx="50" cy="56" r="7" fill="${eye}"/><circle cx="78" cy="56" r="7" fill="${eye}"/>
<rect x="38" y="94" width="52" height="22" rx="10" fill="${body}"/>
<rect x="12" y="48" width="10" height="26" rx="5" fill="#8a8a8a"/><rect x="106" y="48" width="10" height="26" rx="5" fill="#8a8a8a"/>
</svg>`

/** Neutral robot art, one per state; `skin init` writes these files. */
export const DEFAULT_SPRITE_SVGS: Record<SkinState, string> = {
  idle: ROBOT_SVG('#5f6b73', '#9fe0c0'),
  working: ROBOT_SVG('#4f6d8f', '#8ec5ff'),
  waiting: ROBOT_SVG('#7a6a4f', '#ffd27a'),
  stopped: ROBOT_SVG('#4a4a4a', '#6f6f6f'),
  error: ROBOT_SVG('#7a4a4a', '#ff8a80'),
}

const DEFAULT_STATES: Record<SkinState, { label: string; hint: string }> = {
  idle: { label: '閒置', hint: '可以派工' },
  working: { label: '工作中', hint: '正在執行任務' },
  waiting: { label: '等待中', hint: '在等你回覆或允許' },
  stopped: { label: '已停止', hint: 'session 已結束' },
  error: { label: '錯誤', hint: '啟動失敗' },
}

const DEFAULT_ANIMATION: Record<SkinState, SkinAnimation> = {
  idle: 'bob', working: 'bob', waiting: 'pulse', stopped: 'sleep', error: 'none',
}

const DEFAULT_DASHBOARD: Array<{ widget: SkinWidget }> = SKIN_WIDGETS.map((widget) => ({ widget }))

/** The skeleton `skin init` writes, and what the built-in default materialises to. */
export function defaultSkinFile(): SkinFile {
  return {
    schemaVersion: 1,
    title: 'Agent',
    unit: 'Agent',
    states: Object.fromEntries(SKIN_STATES.map((s) => [s, { ...DEFAULT_STATES[s] }])) as SkinFile['states'],
    avatars: [{
      id: 'robot',
      label: '機器人',
      sprites: Object.fromEntries(SKIN_STATES.map((s) => [s, `img/robot-${s}.svg`])) as SkinAvatar['sprites'],
      animation: { ...DEFAULT_ANIMATION },
    }],
    scene: { layout: 'grid' },
    palette: {},
    dashboard: DEFAULT_DASHBOARD.map((d) => ({ ...d })),
  }
}

function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`
}

export function defaultResolvedSkin(): ResolvedSkin {
  return {
    name: null,
    title: 'Agent',
    unit: 'Agent',
    states: Object.fromEntries(SKIN_STATES.map((s) => [s, { ...DEFAULT_STATES[s] }])) as ResolvedSkin['states'],
    avatars: [{
      id: 'robot',
      label: '機器人',
      sprites: Object.fromEntries(SKIN_STATES.map((s) => [s, svgDataUrl(DEFAULT_SPRITE_SVGS[s])])) as Record<SkinState, string>,
      animation: { ...DEFAULT_ANIMATION },
    }],
    scene: { layout: 'grid' },
    palette: {},
    dashboard: DEFAULT_DASHBOARD.map((d) => ({ ...d })),
  }
}

// --- paths ---

export function skinsRoot(storeDir: string): string {
  return path.join(storeDir, 'skins')
}

export function isSkinName(name: unknown): name is string {
  return typeof name === 'string' && NAME.test(name)
}

export function skinDir(storeDir: string, name: string): string {
  if (!isSkinName(name)) throw skinError(`造型名稱只能用 a-z、0-9、-（1–32 字）：${String(name)}`, 'INVALID_SKIN_NAME')
  return path.join(skinsRoot(storeDir), name)
}

function skinError(message: string, code: string, problems?: SkinProblem[]): Error {
  return Object.assign(new Error(message), { code, ...(problems ? { problems } : {}) })
}

// --- assets ---

export type AssetKind = 'png' | 'webp' | 'gif' | 'svg'
const EXT_KIND: Record<string, AssetKind> = { '.png': 'png', '.webp': 'webp', '.gif': 'gif', '.svg': 'svg' }
export const ASSET_MIME: Record<AssetKind, string> = {
  png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
}

/** What the bytes are, from their content — never from the name. */
export function sniffImage(bytes: Buffer): AssetKind | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(bytes.subarray(0, 6).toString('latin1'))) return 'gif'
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp'
  const head = bytes.subarray(0, 2048).toString('utf8').replace(/^﻿/, '').trimStart()
  if (/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head)) return 'svg'
  return null
}

/** Why these bytes cannot be a skin image, or null. The extension must agree with the content. */
export function assetProblem(fileName: string, bytes: Buffer): string | null {
  const ext = path.extname(fileName).toLowerCase()
  const declared = EXT_KIND[ext]
  if (!declared) return '只接受 PNG、WebP、GIF、SVG'
  if (bytes.length > MAX_ASSET_BYTES) return `檔案 ${(bytes.length / 1024).toFixed(0)} KB，超過 512 KB`
  const actual = sniffImage(bytes)
  if (!actual) return `副檔名是 ${ext}，但內容不是圖片`
  if (actual !== declared) return `副檔名是 ${ext}，但內容是 ${actual.toUpperCase()}`
  return null
}

function isInside(root: string, target: string): boolean {
  const rel = path.relative(root, target)
  return rel === '' ? false : !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** Resolve a skin-relative asset path, or say why it cannot be one. */
function resolveAsset(dir: string, ref: string): { file: string } | { error: string } {
  if (ref.includes('://') || /^[a-z]+:/i.test(ref)) return { error: '不能用網址' }
  if (path.isAbsolute(ref) || ref.startsWith('/') || ref.startsWith('\\')) return { error: '必須是造型資料夾內的相對路徑' }
  const file = path.resolve(dir, ref)
  if (!isInside(dir, file)) return { error: '路徑在造型資料夾之外' }
  let real: string
  try {
    real = fs.realpathSync(file)
  } catch {
    return { error: '找不到檔案' }
  }
  let realDir = dir
  try {
    realDir = fs.realpathSync(dir)
  } catch {
    // The folder itself was checked by the caller.
  }
  if (!isInside(realDir, real)) return { error: '是指向造型資料夾外的連結' }
  if (!fs.statSync(real).isFile()) return { error: '不是檔案' }
  return { file: real }
}

// --- validation ---

type Json = Record<string, unknown>

function isObj(v: unknown): v is Json {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

/** Relative luminance per WCAG 2. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrastRatio(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

/** The page's own dark-theme colours (renderer/styles/globals.css). */
export const THEME_BACKGROUND = '#191919'
export const THEME_FOREGROUND = '#ededed'
export const MIN_CONTRAST = 4.5

/** Colours that pass: surface against the page's text, the rest against the surface. */
export function checkPalette(palette: Partial<Record<PaletteKey, string>>): { ok: Partial<Record<PaletteKey, string>>; warnings: SkinProblem[] } {
  const ok: Partial<Record<PaletteKey, string>> = {}
  const warnings: SkinProblem[] = []
  let surface = THEME_BACKGROUND
  if (palette.surface) {
    const ratio = contrastRatio(palette.surface, THEME_FOREGROUND)
    if (ratio >= MIN_CONTRAST) {
      ok.surface = palette.surface
      surface = palette.surface
    } else {
      warnings.push({ path: 'palette.surface', message: `與文字對比 ${ratio.toFixed(2)}:1，低於 ${MIN_CONTRAST}:1，改用預設色` })
    }
  }
  for (const key of PALETTE_KEYS) {
    if (key === 'surface' || !palette[key]) continue
    const ratio = contrastRatio(palette[key]!, surface)
    if (ratio >= MIN_CONTRAST) ok[key] = palette[key]
    else warnings.push({ path: `palette.${key}`, message: `與背景對比 ${ratio.toFixed(2)}:1，低於 ${MIN_CONTRAST}:1，改用預設色` })
  }
  return { ok, warnings }
}

function unknownKeys(obj: Json, allowed: readonly string[], at: string, errors: SkinProblem[]): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) errors.push({ path: at ? `${at}.${key}` : key, message: '不允許的欄位' })
  }
}

function text(obj: Json, key: string, max: number, at: string, errors: SkinProblem[], required = false): void {
  const v = obj[key]
  if (v === undefined) {
    if (required) errors.push({ path: at, message: '必填' })
    return
  }
  if (typeof v !== 'string') errors.push({ path: at, message: '必須是文字' })
  else if (!v.trim() && required) errors.push({ path: at, message: '不能空白' })
  else if ([...v].length > max) errors.push({ path: at, message: `最多 ${max} 字` })
  else if (/[\u0000-\u001f]/.test(v)) errors.push({ path: at, message: '不能含控制字元或換行' })
}

/** A template file's text, or why it cannot be one. */
function readTemplate(dir: string, ref: string): { html: string } | { error: string } {
  const r = resolveAsset(dir, ref)
  if ('error' in r) return r
  if (path.extname(r.file).toLowerCase() !== '.html') return { error: '樣板必須是 .html 檔' }
  const size = fs.statSync(r.file).size
  if (size > MAX_TEMPLATE_BYTES) return { error: `檔案 ${(size / 1024).toFixed(0)} KB，超過 ${MAX_TEMPLATE_BYTES / 1024} KB` }
  return { html: fs.readFileSync(r.file, 'utf8') }
}

/** Check one template field; the images it names join the skin's assets. */
function template(dir: string, ref: unknown, kind: TemplateKind, at: string, assets: Array<{ ref: string; at: string }>, errors: SkinProblem[]): void {
  if (typeof ref !== 'string' || !ref) {
    errors.push({ path: at, message: '必須是樣板檔路徑' })
    return
  }
  const read = readTemplate(dir, ref)
  if ('error' in read) {
    errors.push({ path: at, message: `${ref}：${read.error}` })
    return
  }
  for (const problem of templateProblems(read.html, kind)) errors.push({ path: at, message: `${ref}：${problem}` })
  for (const asset of templateAssetRefs(read.html)) assets.push({ ref: asset, at })
}

/**
 * Check a parsed skin.json against the schema and its assets against the
 * folder. Pure apart from reading the referenced files.
 */
export function validateSkinData(data: unknown, dir: string): SkinValidation {
  const errors: SkinProblem[] = []
  if (!isObj(data)) return { ok: false, errors: [{ path: '', message: 'skin.json 必須是 JSON 物件' }], warnings: [] }
  unknownKeys(data, ['schemaVersion', 'name', 'title', 'unit', 'states', 'avatars', 'scene', 'card', 'palette', 'dashboard'], '', errors)
  if (data.schemaVersion !== SKIN_SCHEMA_VERSION) errors.push({ path: 'schemaVersion', message: `必須是 ${SKIN_SCHEMA_VERSION}` })
  if (data.name !== undefined && !isSkinName(data.name)) errors.push({ path: 'name', message: '只能用 a-z、0-9、-（1–32 字）' })
  text(data, 'title', 24, 'title', errors)
  text(data, 'unit', 12, 'unit', errors)

  if (data.states !== undefined) {
    if (!isObj(data.states)) errors.push({ path: 'states', message: '必須是物件' })
    else {
      unknownKeys(data.states, SKIN_STATES, 'states', errors)
      for (const s of SKIN_STATES) {
        const v = data.states[s]
        if (v === undefined) continue
        if (!isObj(v)) { errors.push({ path: `states.${s}`, message: '必須是物件' }); continue }
        unknownKeys(v, ['label', 'hint'], `states.${s}`, errors)
        text(v, 'label', 12, `states.${s}.label`, errors)
        text(v, 'hint', 40, `states.${s}.hint`, errors)
      }
    }
  }

  const assets: Array<{ ref: string; at: string }> = []
  if (!Array.isArray(data.avatars) || data.avatars.length === 0) {
    errors.push({ path: 'avatars', message: '至少要有 1 個形象' })
  } else {
    if (data.avatars.length > MAX_AVATARS) errors.push({ path: 'avatars', message: `最多 ${MAX_AVATARS} 個形象` })
    const ids = new Set<string>()
    data.avatars.forEach((a, i) => {
      const at = `avatars[${i}]`
      if (!isObj(a)) { errors.push({ path: at, message: '必須是物件' }); return }
      unknownKeys(a, ['id', 'label', 'sprites', 'animation'], at, errors)
      if (typeof a.id !== 'string' || !ID.test(a.id)) errors.push({ path: `${at}.id`, message: '只能用 a-z、0-9、-（1–32 字）' })
      else if (ids.has(a.id)) errors.push({ path: `${at}.id`, message: `重複的 id：${a.id}` })
      else ids.add(a.id)
      text(a, 'label', 12, `${at}.label`, errors, true)
      if (!isObj(a.sprites)) errors.push({ path: `${at}.sprites`, message: '必須是物件，至少有 idle' })
      else {
        unknownKeys(a.sprites, SKIN_STATES, `${at}.sprites`, errors)
        if (a.sprites.idle === undefined) errors.push({ path: `${at}.sprites.idle`, message: '必填' })
        for (const s of SKIN_STATES) {
          const ref = a.sprites[s]
          if (ref === undefined) continue
          if (typeof ref !== 'string' || !ref) errors.push({ path: `${at}.sprites.${s}`, message: '必須是圖片路徑' })
          else assets.push({ ref, at: `${at}.sprites.${s}` })
        }
      }
      if (a.animation !== undefined) {
        if (!isObj(a.animation)) errors.push({ path: `${at}.animation`, message: '必須是物件' })
        else {
          unknownKeys(a.animation, SKIN_STATES, `${at}.animation`, errors)
          for (const s of SKIN_STATES) {
            const v = a.animation[s]
            if (v !== undefined && !SKIN_ANIMATIONS.includes(v as SkinAnimation)) {
              errors.push({ path: `${at}.animation.${s}`, message: `只能是 ${SKIN_ANIMATIONS.join(' | ')}` })
            }
          }
        }
      }
    })
  }

  if (data.scene !== undefined) {
    if (!isObj(data.scene)) errors.push({ path: 'scene', message: '必須是物件' })
    else {
      unknownKeys(data.scene, ['background', 'layout', 'html'], 'scene', errors)
      if (data.scene.html !== undefined) template(dir, data.scene.html, 'scene', 'scene.html', assets, errors)
      if (data.scene.background !== undefined) {
        if (typeof data.scene.background !== 'string' || !data.scene.background) errors.push({ path: 'scene.background', message: '必須是圖片路徑' })
        else assets.push({ ref: data.scene.background, at: 'scene.background' })
      }
      if (data.scene.layout !== undefined && !SKIN_LAYOUTS.includes(data.scene.layout as SkinLayout)) {
        errors.push({ path: 'scene.layout', message: `只能是 ${SKIN_LAYOUTS.join(' | ')}` })
      }
    }
  }

  if (data.card !== undefined) {
    if (!isObj(data.card)) errors.push({ path: 'card', message: '必須是物件' })
    else {
      unknownKeys(data.card, ['html', 'width', 'height'], 'card', errors)
      if (!isObj(data.scene) || data.scene.layout !== 'card') errors.push({ path: 'card', message: '只在 scene.layout 是 card 時使用' })
      for (const side of ['width', 'height'] as const) {
        const v = data.card[side]
        const { min, max } = CARD_SIZE[side]
        if (v !== undefined && !(Number.isInteger(v) && (v as number) >= min && (v as number) <= max)) {
          errors.push({ path: `card.${side}`, message: `必須是 ${min}–${max} 的整數` })
        }
      }
      if (data.card.html !== undefined) template(dir, data.card.html, 'card', 'card.html', assets, errors)
    }
  }

  let warnings: SkinProblem[] = []
  if (data.palette !== undefined) {
    if (!isObj(data.palette)) errors.push({ path: 'palette', message: '必須是物件' })
    else {
      unknownKeys(data.palette, PALETTE_KEYS, 'palette', errors)
      for (const key of PALETTE_KEYS) {
        const v = data.palette[key]
        if (v !== undefined && (typeof v !== 'string' || !COLOR.test(v))) errors.push({ path: `palette.${key}`, message: '必須是 #rrggbb 色碼' })
      }
      if (!errors.some((e) => e.path.startsWith('palette'))) warnings = checkPalette(data.palette as Partial<Record<PaletteKey, string>>).warnings
    }
  }

  if (data.dashboard !== undefined) {
    if (!Array.isArray(data.dashboard)) errors.push({ path: 'dashboard', message: '必須是陣列' })
    else {
      const seen = new Set<string>()
      data.dashboard.forEach((d, i) => {
        const at = `dashboard[${i}]`
        if (!isObj(d)) { errors.push({ path: at, message: '必須是物件' }); return }
        unknownKeys(d, ['widget', 'title'], at, errors)
        if (!SKIN_WIDGETS.includes(d.widget as SkinWidget)) errors.push({ path: `${at}.widget`, message: `只能是 ${SKIN_WIDGETS.join(' | ')}` })
        else if (seen.has(d.widget as string)) errors.push({ path: `${at}.widget`, message: '同一種 widget 只能出現一次' })
        else seen.add(d.widget as string)
        text(d, 'title', 24, `${at}.title`, errors)
      })
    }
  }

  let total = 0
  const counted = new Set<string>()
  for (const { ref, at } of assets) {
    const r = resolveAsset(dir, ref)
    if ('error' in r) { errors.push({ path: at, message: `${ref}：${r.error}` }); continue }
    const bytes = fs.readFileSync(r.file)
    const problem = assetProblem(r.file, bytes)
    if (problem) { errors.push({ path: at, message: `${ref}：${problem}` }); continue }
    if (!counted.has(r.file)) {
      counted.add(r.file)
      total += bytes.length
    }
  }
  if (total > MAX_SKIN_BYTES) errors.push({ path: '', message: `圖片合計 ${(total / 1024 / 1024).toFixed(1)} MB，超過 5 MB` })

  return errors.length ? { ok: false, errors, warnings } : { ok: true, skin: data as unknown as SkinFile, errors, warnings }
}

export function validateSkinDir(dir: string): SkinValidation {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) return { ok: false, errors: [{ path: '', message: `找不到造型資料夾：${dir}` }], warnings: [] }
  const file = path.join(dir, 'skin.json')
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch {
    return { ok: false, errors: [{ path: 'skin.json', message: '找不到 skin.json' }], warnings: [] }
  }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch (err) {
    return { ok: false, errors: [{ path: 'skin.json', message: `不是合法的 JSON：${(err as Error).message}` }], warnings: [] }
  }
  return validateSkinData(data, dir)
}

// --- loading ---

function dataUrl(file: string): string {
  const kind = sniffImage(fs.readFileSync(file))!
  return `data:${ASSET_MIME[kind]};base64,${fs.readFileSync(file).toString('base64')}`
}

/** A valid skin as the page draws it. */
export function resolveSkin(name: string, dir: string, skin: SkinFile): ResolvedSkin {
  const base = defaultResolvedSkin()
  const cache = new Map<string, string>()
  const url = (ref: string): string => {
    const r = resolveAsset(dir, ref)
    if ('error' in r) throw skinError(r.error, 'INVALID_SKIN')
    if (!cache.has(r.file)) cache.set(r.file, dataUrl(r.file))
    return cache.get(r.file)!
  }
  const states = { ...base.states }
  for (const s of SKIN_STATES) {
    const v = skin.states?.[s]
    states[s] = { label: v?.label?.trim() || base.states[s].label, hint: v?.hint?.trim() ?? base.states[s].hint }
  }
  const templateHtml = (ref: string): string => {
    const read = readTemplate(dir, ref)
    if ('error' in read) throw skinError(read.error, 'INVALID_SKIN')
    return inlineTemplateAssets(read.html, url)
  }
  const layout = skin.scene?.layout ?? 'grid'
  return {
    name,
    title: skin.title?.trim() || base.title,
    unit: skin.unit?.trim() || base.unit,
    states,
    avatars: skin.avatars.map((a) => {
      const idle = url(a.sprites.idle)
      return {
        id: a.id,
        label: a.label,
        sprites: Object.fromEntries(SKIN_STATES.map((s) => [s, a.sprites[s] ? url(a.sprites[s]!) : idle])) as Record<SkinState, string>,
        animation: Object.fromEntries(SKIN_STATES.map((s) => [s, a.animation?.[s] ?? DEFAULT_ANIMATION[s]])) as Record<SkinState, SkinAnimation>,
      }
    }),
    scene: {
      ...(skin.scene?.background ? { background: url(skin.scene.background) } : {}),
      ...(skin.scene?.html ? { html: templateHtml(skin.scene.html) } : {}),
      layout,
    },
    ...(layout === 'card'
      ? {
          card: {
            html: skin.card?.html ? templateHtml(skin.card.html) : BUILTIN_CARD_TEMPLATE,
            width: skin.card?.width ?? CARD_SIZE.width.default,
            height: skin.card?.height ?? CARD_SIZE.height.default,
          },
        }
      : {}),
    palette: checkPalette(skin.palette ?? {}).ok,
    dashboard: skin.dashboard ?? base.dashboard,
  }
}

/**
 * The skin the page should draw. A broken skin never blanks the page: the
 * default is returned with the reason, and the page says so.
 */
export function loadActiveSkin(storeDir: string, name: string | undefined | null): ActiveSkin {
  if (!name) return { skin: defaultResolvedSkin(), requested: null }
  if (!isSkinName(name)) return { skin: defaultResolvedSkin(), requested: name, error: '造型名稱不合法' }
  const dir = skinDir(storeDir, name)
  const v = validateSkinDir(dir)
  if (!v.ok || !v.skin) {
    return { skin: defaultResolvedSkin(), requested: name, error: v.errors[0] ? `${v.errors[0].path}：${v.errors[0].message}` : '造型無效', problems: v.errors }
  }
  try {
    return { skin: resolveSkin(name, dir, v.skin), requested: name, ...(v.warnings.length ? { warnings: v.warnings } : {}) }
  } catch (err) {
    return { skin: defaultResolvedSkin(), requested: name, error: (err as Error).message }
  }
}

export function listSkins(storeDir: string): SkinListEntry[] {
  const root = skinsRoot(storeDir)
  if (!fs.existsSync(root)) return []
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && isSkinName(e.name))
    .map((e) => {
      const v = validateSkinDir(path.join(root, e.name))
      const title = v.skin?.title
      return {
        name: e.name,
        ...(title ? { title } : {}),
        ok: v.ok,
        ...(v.ok ? {} : { error: v.errors[0] ? `${v.errors[0].path}：${v.errors[0].message}` : '造型無效' }),
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

// --- writing ---

function writeAtomic(file: string, content: string | Buffer): void {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, content)
  fs.renameSync(tmp, file)
}

function writeSkinJson(dir: string, skin: SkinFile): void {
  writeAtomic(path.join(dir, 'skin.json'), `${JSON.stringify(skin, null, 2)}\n`)
}

const GUIDE_MD = (name: string) => `# 造型 ${name}

這個資料夾是 VibeFlow Agent 頁的一份造型。完整格式：\`vibeflow skin schema\`。

1. 編輯 skin.json，把圖片放進 img/（PNG／WebP／GIF／SVG，單檔 ≤ 512 KB）。
   要改整張卡片：skin.json 設 "scene": { "layout": "card" } 與 "card": { "html": "card.html" }，
   然後任意改 card.html（已放一份內建卡牌樣板）。背景區域可另寫 scene.html。
2. \`vibeflow skin validate ${name}\` 檢查到沒有錯誤。
3. \`vibeflow skin apply ${name}\` 套用，Agent 頁會即時換上。

所有指令都要帶上與看板相同的 --store-path（或 --profile）。
`

/** Write the default skeleton into `dir` (which must not hold a skin yet). */
function writeSkeleton(dir: string, name: string): void {
  fs.mkdirSync(path.join(dir, 'img'), { recursive: true })
  for (const s of SKIN_STATES) fs.writeFileSync(path.join(dir, 'img', `robot-${s}.svg`), DEFAULT_SPRITE_SVGS[s])
  writeSkinJson(dir, { ...defaultSkinFile(), name })
  fs.writeFileSync(path.join(dir, 'card.html'), BUILTIN_CARD_TEMPLATE)
  fs.writeFileSync(path.join(dir, 'GUIDE.md'), GUIDE_MD(name))
}

export function initSkin(storeDir: string, name: string): string {
  const dir = skinDir(storeDir, name)
  if (fs.existsSync(dir)) throw skinError(`造型「${name}」已經存在：${dir}`, 'SKIN_EXISTS')
  writeSkeleton(dir, name)
  return dir
}

/** A free name: `base`, else `base-2`, `base-3`… */
export function freeSkinName(storeDir: string, base: string): string {
  const root = skinsRoot(storeDir)
  if (!fs.existsSync(path.join(root, base))) return base
  for (let i = 2; ; i++) {
    const name = `${base}-${i}`.slice(0, 32)
    if (!fs.existsSync(path.join(root, name))) return name
  }
}

/** Copy a skin (null = the built-in default) into a new one. */
export function forkSkin(storeDir: string, from: string | null, to: string): string {
  const dir = skinDir(storeDir, to)
  if (fs.existsSync(dir)) throw skinError(`造型「${to}」已經存在`, 'SKIN_EXISTS')
  if (!from) {
    writeSkeleton(dir, to)
    return dir
  }
  const src = skinDir(storeDir, from)
  if (!fs.existsSync(src)) throw skinError(`找不到造型「${from}」`, 'SKIN_NOT_FOUND')
  fs.cpSync(src, dir, { recursive: true, dereference: false, verbatimSymlinks: true })
  const raw = readSkinFile(dir)
  if (raw && isObj(raw)) writeSkinJson(dir, { ...(raw as unknown as SkinFile), name: to })
  return dir
}

export function renameSkin(storeDir: string, from: string, to: string): string {
  const src = skinDir(storeDir, from)
  const dir = skinDir(storeDir, to)
  if (!fs.existsSync(src)) throw skinError(`找不到造型「${from}」`, 'SKIN_NOT_FOUND')
  if (fs.existsSync(dir)) throw skinError(`造型「${to}」已經存在`, 'SKIN_EXISTS')
  fs.renameSync(src, dir)
  const raw = readSkinFile(dir)
  if (raw && isObj(raw) && raw.name !== undefined) writeSkinJson(dir, { ...(raw as unknown as SkinFile), name: to })
  return dir
}

function readSkinFile(dir: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, 'skin.json'), 'utf8'))
  } catch {
    return null
  }
}

/** Read a skin that must currently be valid: edits never start from a broken file. */
function readValid(storeDir: string, name: string): { dir: string; skin: SkinFile } {
  const dir = skinDir(storeDir, name)
  const v = validateSkinDir(dir)
  if (!v.ok || !v.skin) {
    throw skinError(`造型「${name}」目前無效，請先修正：${v.errors.map((e) => `${e.path} ${e.message}`).join('；')}`, 'INVALID_SKIN', v.errors)
  }
  return { dir, skin: JSON.parse(JSON.stringify(v.skin)) as SkinFile }
}

/** Every asset path the skin refers to, its templates' included. */
function referenced(dir: string, skin: SkinFile): Set<string> {
  const refs = new Set<string>()
  for (const file of [skin.card?.html, skin.scene?.html]) {
    const read = file ? readTemplate(dir, file) : null
    if (read && 'html' in read) for (const ref of templateAssetRefs(read.html)) refs.add(path.normalize(ref))
  }
  for (const a of skin.avatars) for (const s of SKIN_STATES) if (a.sprites[s]) refs.add(path.normalize(a.sprites[s]!))
  if (skin.scene?.background) refs.add(path.normalize(skin.scene.background))
  return refs
}

/**
 * Write the changed skin.json only if the whole skin still validates; on
 * failure the previous file goes back and new files are removed.
 */
function commit(dir: string, before: SkinFile, next: SkinFile, added: string[]): void {
  writeSkinJson(dir, next)
  const v = validateSkinDir(dir)
  if (!v.ok) {
    writeSkinJson(dir, before)
    for (const f of added) fs.rmSync(path.join(dir, f), { force: true })
    throw skinError(`造型驗證失敗：${v.errors.map((e) => `${e.path} ${e.message}`).join('；')}`, 'INVALID_SKIN', v.errors)
  }
  // Files the skin no longer points at, and that only an upload made, go.
  const still = referenced(dir, next)
  for (const ref of referenced(dir, before)) {
    if (!still.has(ref) && ref.startsWith(`img${path.sep}up-`)) fs.rmSync(path.join(dir, ref), { force: true })
  }
}

/** `avatar:<id>:<state>`, `avatar:new:idle` or `background`. */
export type SkinSlot = string

export interface UploadInput {
  slot: SkinSlot
  fileName: string
  dataBase64: string
  /** For `avatar:new:idle`: the new avatar's label. */
  label?: string
}

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

/**
 * Put an uploaded image into one slot of a skin. The bytes are checked by
 * content and size first, then the whole skin must still validate.
 * Returns the avatar id the slot belongs to (a new one for `avatar:new:idle`).
 */
export function uploadSkinAsset(storeDir: string, name: string, input: UploadInput): { avatarId?: string } {
  if (!BASE64.test(input.dataBase64)) throw skinError('圖片資料不是 base64', 'INVALID_ASSET')
  const bytes = Buffer.from(input.dataBase64, 'base64')
  const ext = path.extname(input.fileName).toLowerCase()
  const problem = assetProblem(input.fileName, bytes)
  if (problem) throw skinError(problem, 'INVALID_ASSET')
  const { dir, skin } = readValid(storeDir, name)
  const before = JSON.parse(JSON.stringify(skin)) as SkinFile
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 8)
  const parsed = parseSlot(input.slot)
  let avatarId: string | undefined
  const slotName = parsed.kind === 'background' ? 'background' : `${parsed.avatar === 'new' ? 'new' : parsed.avatar}-${parsed.state}`
  const rel = path.join('img', `up-${slotName}-${hash}${ext}`)
  fs.mkdirSync(path.join(dir, 'img'), { recursive: true })
  const ref = rel.split(path.sep).join('/')
  if (parsed.kind === 'background') {
    skin.scene = { ...(skin.scene ?? {}), background: ref }
  } else if (parsed.avatar === 'new') {
    if (skin.avatars.length >= MAX_AVATARS) throw skinError(`最多 ${MAX_AVATARS} 個形象`, 'INVALID_SKIN')
    const ids = new Set(skin.avatars.map((a) => a.id))
    let n = skin.avatars.length + 1
    while (ids.has(`custom-${n}`)) n++
    avatarId = `custom-${n}`
    const label = (input.label?.trim() || `形象 ${n}`).slice(0, 12)
    skin.avatars.push({ id: avatarId, label, sprites: { idle: ref } })
  } else {
    const avatar = skin.avatars.find((a) => a.id === parsed.avatar)
    if (!avatar) throw skinError(`找不到形象：${parsed.avatar}`, 'INVALID_SLOT')
    avatar.sprites = { ...avatar.sprites, [parsed.state]: ref }
    avatarId = avatar.id
  }
  writeAtomic(path.join(dir, rel), bytes)
  commit(dir, before, skin, [rel])
  return avatarId ? { avatarId } : {}
}

function parseSlot(slot: unknown): { kind: 'background' } | { kind: 'avatar'; avatar: string; state: SkinState } {
  if (slot === 'background') return { kind: 'background' }
  const m = typeof slot === 'string' ? /^avatar:([a-z0-9-]{1,32}):([a-z]+)$/.exec(slot) : null
  if (!m || !SKIN_STATES.includes(m[2] as SkinState)) throw skinError(`不認得的圖片位置：${String(slot)}`, 'INVALID_SLOT')
  if (m[1] === 'new' && m[2] !== 'idle') throw skinError('新形象只能先上傳閒置圖', 'INVALID_SLOT')
  return { kind: 'avatar', avatar: m[1], state: m[2] as SkinState }
}

/** Empty one slot: a non-idle sprite falls back to idle; the background goes. Idle cannot be cleared. */
export function clearSkinSlot(storeDir: string, name: string, slot: SkinSlot): void {
  const { dir, skin } = readValid(storeDir, name)
  const before = JSON.parse(JSON.stringify(skin)) as SkinFile
  const parsed = parseSlot(slot)
  if (parsed.kind === 'background') {
    if (skin.scene) delete skin.scene.background
  } else {
    if (parsed.state === 'idle') throw skinError('閒置圖不能清除；要換掉請直接上傳新的', 'INVALID_SLOT')
    const avatar = skin.avatars.find((a) => a.id === parsed.avatar)
    if (!avatar) throw skinError(`找不到形象：${parsed.avatar}`, 'INVALID_SLOT')
    delete avatar.sprites[parsed.state]
  }
  commit(dir, before, skin, [])
}

export function removeSkinAvatar(storeDir: string, name: string, avatarId: string): void {
  const { dir, skin } = readValid(storeDir, name)
  const before = JSON.parse(JSON.stringify(skin)) as SkinFile
  if (!skin.avatars.some((a) => a.id === avatarId)) throw skinError(`找不到形象：${avatarId}`, 'INVALID_SLOT')
  if (skin.avatars.length <= 1) throw skinError('至少要保留 1 個形象', 'INVALID_SKIN')
  skin.avatars = skin.avatars.filter((a) => a.id !== avatarId)
  commit(dir, before, skin, [])
}

/** Raw editor view of a skin: which slot holds which file, for the image editor. */
export function skinSlots(storeDir: string, name: string): { avatars: Array<{ id: string; label: string; sprites: Partial<Record<SkinState, string>> }>; background?: string } {
  const { dir, skin } = readValid(storeDir, name)
  // The editor draws these, so they go out as data URLs, never as paths (D6).
  const url = (ref: string) => dataUrl(path.join(dir, ref))
  return {
    avatars: skin.avatars.map((a) => ({
      id: a.id,
      label: a.label,
      sprites: Object.fromEntries(Object.entries(a.sprites).map(([state, ref]) => [state, url(ref as string)])) as Partial<Record<SkinState, string>>,
    })),
    ...(skin.scene?.background ? { background: url(skin.scene.background) } : {}),
  }
}
