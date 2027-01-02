import type { ThemeCharacter } from '../../../../packages/core/src/habitat-theme'
import { refine, type Refined } from './refine'

/* Makes bodies of rings beside the page: each takes most of a second. */

export interface RefineOrder { key: string; character: ThemeCharacter; surfaces: Record<string, string> }
export interface RefineNews { key: string; made: Refined | null }

// The DOM's types are those of a page.
const page = self as unknown as { postMessage(news: RefineNews): void; onmessage: ((event: MessageEvent<RefineOrder>) => void) | null }

page.onmessage = ({ data: { key, character, surfaces } }) => {
  let made: Refined | null = null
  try { made = refine(character, (name) => surfaces[name] ?? 'plain') } catch { /* It keeps its melted body. */ }
  page.postMessage({ key, made })
}
