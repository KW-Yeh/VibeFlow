import fs from 'node:fs'
import path from 'node:path'

import { BACKGROUND_EXTS, resolveAppearanceSettings, type AppSettings, type BackgroundExt } from './store'

export const MAX_BACKGROUND_BYTES = 20 * 1024 * 1024

const MIME_EXT: Record<string, BackgroundExt> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
}

export const BACKGROUND_CONTENT_TYPES: Record<BackgroundExt, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
}

export function appearanceDir(storeDir: string): string {
  return path.join(storeDir, 'appearance')
}

function sniff(bytes: Buffer): BackgroundExt | null {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg'
  if (bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return null
}

function backgroundError(code: 'UNSUPPORTED_IMAGE' | 'IMAGE_TOO_LARGE', message: string): Error {
  return Object.assign(new Error(message), { code })
}

/** Validates and writes the image, replacing any earlier background. Returns its extension. */
export function writeBackground(storeDir: string, input: { mime: string; dataBase64: string }): BackgroundExt {
  const declared = MIME_EXT[input.mime]
  if (!declared) throw backgroundError('UNSUPPORTED_IMAGE', '只接受 PNG、JPEG、WebP 圖檔')
  if (input.dataBase64.length > Math.ceil((MAX_BACKGROUND_BYTES * 4) / 3) + 4) {
    throw backgroundError('IMAGE_TOO_LARGE', '圖檔超過 20 MB')
  }
  const bytes = Buffer.from(input.dataBase64, 'base64')
  if (bytes.length > MAX_BACKGROUND_BYTES) throw backgroundError('IMAGE_TOO_LARGE', '圖檔超過 20 MB')
  const ext = sniff(bytes)
  if (ext !== declared) throw backgroundError('UNSUPPORTED_IMAGE', '檔案內容不是可用的 PNG、JPEG、WebP 圖片')

  const dir = appearanceDir(storeDir)
  fs.mkdirSync(dir, { recursive: true })
  const target = path.join(dir, `background.${ext}`)
  const tmp = `${target}.${process.pid}.tmp`
  fs.writeFileSync(tmp, bytes)
  fs.renameSync(tmp, target)
  for (const other of BACKGROUND_EXTS) {
    if (other !== ext) fs.rmSync(path.join(dir, `background.${other}`), { force: true })
  }
  return ext
}

export function removeBackground(storeDir: string): void {
  for (const ext of BACKGROUND_EXTS) fs.rmSync(path.join(appearanceDir(storeDir), `background.${ext}`), { force: true })
}

/** The background file the settings point at, if it is on disk. */
export function backgroundFile(storeDir: string, settings: AppSettings | undefined): { file: string; contentType: string } | null {
  const bg = resolveAppearanceSettings(settings).background
  if (!bg) return null
  const file = path.join(appearanceDir(storeDir), `background.${bg.ext}`)
  return fs.existsSync(file) ? { file, contentType: BACKGROUND_CONTENT_TYPES[bg.ext] } : null
}
