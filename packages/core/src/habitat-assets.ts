/*
 * The person's library of models (docs/features/habitat-baking): a folder each in
 * `<store>/habitat/assets/<name>/` with `model.glb`, `asset.json` and `picture.png`,
 * so one can be copied to another computer as it is. Themes name them, never their path.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { ASSET_LIMITS, type HabitatAsset } from './habitat'
import { ASSET_NAME } from './habitat-theme'
import { measureModel, pictureSize, readModel } from './habitat-model'
import { habitatFolder, isHabitatId, removeFolder, themeLightPath, writeWhole } from './habitat-store'
import { renameWithRetry } from './json-store'

type Kept = Omit<HabitatAsset, 'usedBy'>
export type AssetWords = Pick<HabitatAsset, 'label' | 'source' | 'author' | 'license'>

const folder = () => habitatFolder('assets')
export function assetDir(name: string): string {
  if (!ASSET_NAME.test(name)) throw new Error('invalid asset name')
  return path.join(folder(), name)
}

function readKept(name: string): Kept | null {
  try {
    const dir = assetDir(name), value = JSON.parse(fs.readFileSync(path.join(dir, 'asset.json'), 'utf8')) as Partial<Kept>
    const { size, triangles, bytes, version, addedAt, by } = value
    if (!Array.isArray(size) || size.length !== 3 || ![...size, triangles, bytes, addedAt].every((n) => typeof n === 'number') || typeof version !== 'string' || !fs.existsSync(path.join(dir, 'model.glb'))) return null
    const words = (key: keyof AssetWords) => (typeof value[key] === 'string' ? (value[key] as string).slice(0, ASSET_LIMITS.words) : '')
    return {
      name, label: words('label') || name, source: words('source'), author: words('author'), license: words('license'), by: by === 'agent' ? 'agent' : 'import',
      size: size as Kept['size'], triangles: triangles!, bytes: bytes!, version, addedAt: addedAt!, picture: fs.existsSync(path.join(dir, 'picture.png')),
    }
  } catch {
    return null
  }
}

export function createAssets(now: () => number) {
  let known: Map<string, Kept> | null = null
  /** Read once: only this host writes there. */
  function all(): Map<string, Kept> {
    if (known) return known
    known = new Map()
    let names: string[] = []
    try { names = fs.readdirSync(folder()) } catch { /* Nothing was ever added. */ }
    for (const name of names.filter((n) => ASSET_NAME.test(n)).sort()) {
      const kept = readKept(name)
      if (kept) known.set(name, kept)
    }
    return known
  }

  return {
    list: (): Kept[] => [...all().values()].sort((a, b) => b.addedAt - a.addedAt || a.name.localeCompare(b.name)),
    get: (name: string): Kept | undefined => all().get(name),

    /** Checked, then put in place whole; the one of that name before it is replaced. Throws ModelError when it cannot be used. */
    add(name: string, data: Uint8Array, words: AssetWords, by: Kept['by']): Kept {
      const { size, triangles } = measureModel(readModel(data)), before = all().get(name)
      if (!before && all().size >= ASSET_LIMITS.assets) throw Object.assign(new Error(`素材庫最多放 ${ASSET_LIMITS.assets} 個模型`), { code: 'TOO_MANY' })
      const kept: Kept = { name, ...words, by, size, triangles, bytes: data.byteLength, version: createHash('sha256').update(data).digest('hex').slice(0, 12), addedAt: now(), picture: false }
      const dir = assetDir(name), next = `${dir}.${randomUUID().slice(0, 8)}.tmp`
      try {
        fs.mkdirSync(next, { recursive: true })
        fs.writeFileSync(path.join(next, 'model.glb'), data)
        const { name: _name, picture: _picture, ...rest } = kept
        fs.writeFileSync(path.join(next, 'asset.json'), `${JSON.stringify(rest, null, 2)}\n`)
        // The one before is moved aside, and back when the new one cannot take its place.
        const old = `${next}.old`
        if (fs.existsSync(dir)) renameWithRetry(dir, old)
        try {
          renameWithRetry(next, dir)
        } catch (err) {
          if (fs.existsSync(old)) renameWithRetry(old, dir)
          throw err
        }
        removeFolder(old)
      } catch (err) {
        removeFolder(next)
        throw err
      }
      all().set(name, kept)
      return kept
    },

    /** The page draws it once, when it first shows the thing. */
    setPicture(name: string, version: string, data: Uint8Array): void {
      const kept = all().get(name)
      // A picture of the model before this one is not wanted.
      if (!kept || kept.version !== version) return
      const found = pictureSize(data)
      if (found?.mime !== 'image/png' || Math.max(found.width, found.height) > 512 || data.byteLength > ASSET_LIMITS.picture) throw Object.assign(new Error('invalid picture'), { code: 'INVALID_REQUEST' })
      writeWhole(path.join(assetDir(name), 'picture.png'), data)
      all().set(name, { ...kept, picture: true })
    },

    remove(name: string): void {
      if (!all().delete(name)) return
      removeFolder(assetDir(name))
    },
  }
}

/** What the web server sends for `/habitat-assets/<name>/<model.glb|picture.png>`, and for `/habitat-assets/<theme id>/light.bin`. */
export function assetFile(name: string, file: string): { file: string; contentType: string } | null {
  if (file === 'light.bin') {
    const light = isHabitatId(name) ? themeLightPath(name) : null
    return light && fs.existsSync(light) ? { file: light, contentType: 'application/octet-stream' } : null
  }
  const contentType = file === 'model.glb' ? 'model/gltf-binary' : file === 'picture.png' ? 'image/png' : null
  if (!contentType || !ASSET_NAME.test(name)) return null
  const full = path.join(assetDir(name), file)
  return fs.existsSync(full) ? { file: full, contentType } : null
}
