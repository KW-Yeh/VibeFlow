import { useEffect } from 'react'

import type { HabitatAsset } from '../../packages/core/src/habitat'
import { habitatApi } from '@/lib/api'

/** A name for the library out of a file's: `Old Sofa (2)` → `old-sofa-2`; one that is taken gets a number. */
export function assetNameFrom(file: string, taken: readonly string[]): string {
  const base = file.normalize('NFKD').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36).replace(/-+$/, '') || 'model'
  if (!taken.includes(base)) return base
  let n = 2
  while (taken.includes(`${base}-${n}`)) n++
  return `${base}-${n}`
}

export function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve((reader.result as string).split(',')[1] ?? '')
    reader.onerror = () => reject(reader.error ?? new Error('無法讀取檔案'))
    reader.readAsDataURL(blob)
  })
}

/** Versions already tried here; one that cannot be drawn is not tried again and again. */
const tried = new Set<string>()
let queue: Promise<unknown> = Promise.resolve()

/** Draws the picture of each model that has none yet, one after another, for core to keep. */
export function useAssetPictures(assets: readonly HabitatAsset[]): void {
  useEffect(() => {
    for (const { name, version, picture } of assets) {
      const key = `${name}@${version}`
      if (picture || tried.has(key)) continue
      tried.add(key)
      queue = queue.then(async () => {
        const [{ fetchModel }, { pictureOf }] = await Promise.all([import('@/lib/habitat/assets/models'), import('@/lib/habitat/assets/viewer')])
        await habitatApi()?.setAssetPicture(name, version, await base64Of(await pictureOf(await fetchModel(name, version))))
      }).catch((err: unknown) => console.warn(`[habitat] no picture of ${name}:`, err))
    }
  }, [assets])
}
