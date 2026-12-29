/*
 * The habitat (docs/features/agent-habitat): the scene the Agent Server's agents are
 * shown in, its themes and who designs them. The agents themselves, what they do and
 * what is said to them are the server's (docs/features/agent-server); here is only
 * which character each one is. Types and rules only, so the renderer can use them.
 */
import type { HabitatTheme, Look, ThemeProblem } from './habitat-theme'

export type HabitatCli = 'claude' | 'codex'

/** What a theme's characters show, and how a designer is doing; asleep = no session runs. */
export type HabitatStatus = 'asleep' | 'idle' | 'working' | 'waiting'

export interface HabitatThemeEntry {
  id: string
  name: string
  description: string
  builtin: boolean
  /** Raised when the version to draw changes, never by a broken file, so the page knows to fetch it again. */
  revision: number
  /** What is wrong with the file as it stands; the last version that worked stays on screen. */
  problems: ThemeProblem[]
  /** The agent that designs it (own themes only). */
  designer?: { agentCli: HabitatCli; model?: string; effort?: string; status: HabitatStatus }
}

/** Kept in `<store>/habitat-state.json`. */
export interface HabitatState {
  version: 1
  themes: { id: string; createdAt: number; agentCli: HabitatCli; model?: string; effort?: string; sessionId?: string; startedAt?: number }[]
  activeTheme: string
  /** The person's own strengths over a theme's look, by theme id. */
  looks: Record<string, Partial<Look>>
  /** Which character an agent is, by agent id and theme id; one without a choice is given one. */
  characters?: Record<string, Record<string, string>>
  /** From before the Agent Server, which has taken them over; left as they were. */
  agents?: readonly { id: string; characters?: Record<string, string> }[]
}

/** What a frontend gets: the state plus what is running. */
export interface HabitatSnapshot {
  themes: HabitatThemeEntry[]
  activeTheme: string
  looks: Record<string, Partial<Look>>
  characters: Record<string, Record<string, string>>
}

export interface HabitatApi {
  state(): Promise<HabitatSnapshot>
  onChanged(callback: (snapshot: HabitatSnapshot) => void): () => void
  /** The theme to draw: the last version of it that passed the check. */
  readTheme(id: string): Promise<{ theme: HabitatTheme; revision: number } | null>
  selectTheme(id: string): Promise<void>
  /** Start an agent on a copy of `base`, told what to make of it. */
  createTheme(input: { name: string; brief: string; base: string; agentCli: HabitatCli; model?: string; effort?: string }): Promise<{ id: string }>
  /** Ask its designer for a change; wakes it first when asleep. */
  tellDesigner(id: string, text: string): Promise<void>
  stopDesigner(id: string): Promise<void>
  /** Built-in themes cannot be deleted; deleting the one shown goes back to the farm. */
  deleteTheme(id: string): Promise<void>
  /** What an agent is in each theme; null forgets it. */
  setCharacters(agentId: string, characters: Record<string, string> | null): Promise<void>
  /** null = back to the theme's own look. */
  setLook(themeId: string, look: Partial<Look> | null): Promise<void>
}

export const BUILTIN_THEMES = ['farm', 'office', 'washitsu'] as const
export const HABITAT_LIMITS = { themes: 24, name: 24, brief: 4000 } as const

/** Session keys: also what the page attaches a terminal to. */
export const habitatDesignerKey = (themeId: string): string => `habitat_t_${themeId}`
export const isHabitatKey = (key: string): boolean => /^habitat_t_[A-Za-z0-9-]+$/.test(key)

/** The character an agent is in a theme: the one chosen, else one that stays the same for that agent. */
export function characterFor(agentId: string, own: string | undefined, theme: Pick<HabitatTheme, 'characters'>): string {
  const names = Object.keys(theme.characters)
  if (own && names.includes(own)) return own
  let sum = 0
  for (const char of agentId) sum = (sum * 31 + char.charCodeAt(0)) >>> 0
  return names[sum % names.length]
}
