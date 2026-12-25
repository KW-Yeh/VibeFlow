import { useMemo } from 'react'

import type { CanvasState } from '@/lib/types'
import { useCanvasState } from '@/lib/use-canvas'

const URL_IN_TEXT = /https?:\/\/[^\s<>()"'「」（）]+/g
/** The line `draftFromItem` and `draftFromTicket` write: what the work is about, not something it mentions. */
const REFERENCE = /^參考 (?:GitHub (?:Issue|PR)|Jira) \S+：(https?:\/\/\S+)$/gm

/** The same page written another way (a trailing slash, a comment anchor) is the same link. */
const plain = (url: string) => {
  const page = url.replace(/[?#].*$/, '').toLowerCase()
  let end = page.length
  while (end && '/.,;:，。；：'.includes(page[end - 1])) end -= 1
  return page.slice(0, end)
}

/** What a text was handed over from: its reference lines, else its link when it has only one. */
function sources(text: string): string[] {
  const named = [...text.matchAll(REFERENCE)].map((m) => plain(m[1]))
  if (named.length) return named
  const all = [...new Set((text.match(URL_IN_TEXT) ?? []).map(plain))]
  return all.length === 1 ? all : []
}

/** Links the factory was given, and the plan or task that has each: the task while it exists, else its plan. */
export function factoryLinks(state: Pick<CanvasState, 'researches' | 'tasks'> | null): ReadonlyMap<string, string> {
  const found = new Map<string, string>()
  if (!state) return found
  for (const plan of state.researches) {
    const made = plan.taskIds?.find((id) => state.tasks.some((t) => t.id === id))
    for (const url of sources(plan.background || plan.title)) found.set(url, made ?? plan.id)
  }
  for (const task of state.tasks) if (task.pr) found.set(plain(task.pr.url), task.id)
  return found
}

/** Looks up what the factory already has for a link; undefined when nothing. */
export function useFactoryLink(): (url: string) => string | undefined {
  const { state } = useCanvasState()
  const links = useMemo(() => factoryLinks(state), [state])
  return (url) => links.get(plain(url))
}
