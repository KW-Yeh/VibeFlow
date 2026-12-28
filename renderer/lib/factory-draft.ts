import { useSyncExternalStore } from 'react'

import type { AttachmentInput, ResearchKind, ResearchRoute } from '@/lib/types'

/** What is written in the factory's box and not sent yet. */
export interface FactoryDraft {
  text: string
  /** null = the last used project; '' = known to have none here, so the person picks one. */
  projectPath: string | null
  /** '' = the planning agent decides. */
  kind: ResearchKind | ''
  /** '' = the planning agent sizes it. */
  route: ResearchRoute | ''
  /** Kept until the page is reloaded. */
  files: AttachmentInput[]
}

interface Box extends FactoryDraft {
  /** What the person had written when something else was handed over; it comes back once that is sent. */
  shelved: FactoryDraft[]
}

export type FactoryFocus = 'composer' | 'search'

const KEY = 'vibeflow:factory-draft'
const KINDS: readonly string[] = ['feature', 'bug', 'refactor', 'investigation']
const ROUTES: readonly string[] = ['quick', 'standard', 'large', 'clarify']
const BLANK: FactoryDraft = { text: '', projectPath: null, kind: '', route: '', files: [] }
const EMPTY: Box = { ...BLANK, shelved: [] }

function parse(value: unknown): FactoryDraft {
  const raw = (value ?? {}) as Partial<Record<keyof FactoryDraft, unknown>>
  return {
    text: typeof raw.text === 'string' ? raw.text : '',
    projectPath: typeof raw.projectPath === 'string' ? raw.projectPath : null,
    kind: KINDS.includes(raw.kind as string) ? (raw.kind as ResearchKind) : '',
    route: ROUTES.includes(raw.route as string) ? (raw.route as ResearchRoute) : '',
    files: [],
  }
}

function read(): Box {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as { shelved?: unknown } | null
    return { ...parse(raw), shelved: Array.isArray(raw?.shelved) ? raw.shelved.map(parse).filter((d) => d.text) : [] }
  } catch {
    return EMPTY
  }
}

let box: Box | null = null
let focus: { target: FactoryFocus; nonce: number } | null = null
const listeners = new Set<() => void>()

const current = (): Box => (box ??= read())

function emit(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function put(next: Box): void {
  box = next
  const bare = ({ text, projectPath, kind, route }: FactoryDraft) => ({ text, projectPath, kind, route })
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ ...bare(next), shelved: next.shelved.map(bare) }))
  } catch {
    // Blocked or full storage: the box still works, it just forgets on a reload.
  }
  emit()
}

export const setFactoryDraft = (patch: Partial<FactoryDraft>): void => put({ ...current(), ...patch })

/** Read from disk one after another, so each joins whatever is there by then. */
export const addFactoryFiles = (files: AttachmentInput[]): void => setFactoryDraft({ files: [...current().files, ...files] })

export const useFactoryDraft = (): Box => useSyncExternalStore(subscribe, current, () => EMPTY)

/** Back to what the person had written before something was handed over. */
export function unshelve(): void {
  const { shelved } = current()
  const last = shelved.at(-1)
  if (last) put({ ...last, shelved: shelved.slice(0, -1) })
}

/** `sent` went out. What was written or attached meanwhile is not part of it and stays. */
export function factorySent(sent: FactoryDraft, projectPath: string): void {
  const now = current()
  const files = now.files.filter((f) => !sent.files.includes(f))
  if (now.text !== sent.text || files.length) return put({ ...now, files })
  if (now.shelved.length) return unshelve()
  put({ ...BLANK, projectPath, shelved: [] })
}

/** Put the cursor in the factory's box or search; the page does it once it is on screen. */
export function requestFactoryFocus(target: FactoryFocus): void {
  focus = { target, nonce: (focus?.nonce ?? 0) + 1 }
  emit()
}

export const useFactoryFocus = () => useSyncExternalStore(subscribe, () => focus, () => null)

/**
 * Bring something into the factory's box for the person to read, add to and send.
 * It never joins what is already there: two pieces of work would be planned as
 * one, and a PR's link only counts at the start.
 */
export function handToFactory(input: { text: string; projectPath?: string | null }): void {
  const { shelved, ...mine } = current()
  const busy = Boolean(mine.text.trim() || mine.files.length) && mine.text !== input.text
  put({
    ...BLANK,
    text: input.text,
    projectPath: input.projectPath === undefined ? mine.projectPath : input.projectPath,
    shelved: busy ? [...shelved, mine] : shelved,
  })
  requestFactoryFocus('composer')
}
