/*
 * An item's conversation for the phone: what was said, without tool output.
 * Read again only when a transcript grew.
 */
import fs from 'node:fs'
import { readTurns } from '../headless-answer'
import { MAX_TURNS, type RemoteTurn } from './protocol'
import { cutText } from './snapshot'

const TURN_MAX = 6_000

/** What VibeFlow wrapped around a person's words on their way to the agent. */
function unframe(text: string): string {
  return text.replace(/^<vibeflow from="[^"\n]*">\n([\s\S]*?)\n<\/vibeflow>$/gm, '$1')
}

export function createConversationReader() {
  const cache = new Map<string, { stamp: string; turns: RemoteTurn[] }>()

  /** `brief` = the session's first message was VibeFlow's own instructions, not the person's. */
  return (key: string, files: readonly string[], brief: boolean): RemoteTurn[] => {
    const stamp = files.map((file) => {
      try {
        const { size, mtimeMs } = fs.statSync(file)
        return `${file}:${size}:${mtimeMs}`
      } catch {
        return `${file}:gone`
      }
    }).join('|')
    const kept = cache.get(key)
    if (kept?.stamp === stamp) return kept.turns
    const all = readTurns(files)
    const first = brief ? all.findIndex((t) => t.role === 'user') : -1
    const turns = all
      .filter((_, i) => i !== first)
      .slice(-MAX_TURNS)
      .map((t): RemoteTurn => ({ role: t.role, text: cutText(unframe(t.text).trim(), TURN_MAX, '…（後面略過，完整內容在電腦上）') }))
    // One conversation is open at a time per phone; the rest is not worth holding.
    if (cache.size > 8) cache.clear()
    cache.set(key, { stamp, turns })
    return turns
  }
}
