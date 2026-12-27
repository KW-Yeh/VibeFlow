/*
 * The habitat (docs/features/agent-habitat): persistent agents and the scene they
 * live in. Types and rules only, so the renderer can use them; files and sessions
 * are habitat-store.ts and habitat-service.ts. The board and the factory never read it.
 */
import type { HabitatTheme, Look, ThemeProblem } from './habitat-theme'

export type HabitatCli = 'claude' | 'codex'

/** How an agent carries itself, 0 to 100 each: told to the agent, and seen in how it moves. */
export interface Temperament {
  energy: number
  warmth: number
  rigor: number
}

export interface HabitatAgent {
  id: string
  name: string
  /** Its own colour, `#rrggbb`. */
  color: string
  /** In its person's words. */
  personality: string
  temperament: Temperament
  /** What it is good at, as short tags. */
  strengths: string[]
  /** Standing instructions beyond its character. */
  instructions: string
  /** Which of a theme's characters it is, by theme id; a theme it has no choice for gives it one. */
  characters: Record<string, string>
  agentCli: HabitatCli
  model?: string
  effort?: string
  /** A project it may read and, when asked, change. */
  projectPath?: string
  /** Its Claude conversation, so it goes on where it was. */
  sessionId?: string
  createdAt: number
  updatedAt: number
  /** It has run at least once. */
  startedAt?: number
}

export type HabitatAgentDraft = Omit<HabitatAgent, 'id' | 'createdAt' | 'updatedAt' | 'startedAt' | 'sessionId'> & { id?: string }

/** asleep = no session runs. */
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
  agents: HabitatAgent[]
  themes: { id: string; createdAt: number; agentCli: HabitatCli; model?: string; effort?: string; sessionId?: string; startedAt?: number }[]
  activeTheme: string
  /** The person's own strengths over a theme's look, by theme id. */
  looks: Record<string, Partial<Look>>
}

/** What a frontend gets: the state plus what is running. */
export interface HabitatSnapshot {
  agents: (HabitatAgent & { status: HabitatStatus; /** What it asks, or last said, in one line. */ line?: string })[]
  themes: HabitatThemeEntry[]
  activeTheme: string
  looks: Record<string, Partial<Look>>
}

export interface HabitatApi {
  state(): Promise<HabitatSnapshot>
  onChanged(callback: (snapshot: HabitatSnapshot) => void): () => void
  /** Create without an id, change with one. Answers the agent's id. */
  saveAgent(draft: HabitatAgentDraft): Promise<{ id: string }>
  /** Ends its session and deletes its folder, memory included. */
  deleteAgent(id: string): Promise<void>
  /** Wake it: a new conversation, or the one it had. Safe on one that runs. */
  startAgent(id: string): Promise<void>
  stopAgent(id: string): Promise<void>
  /** Wakes it first when asleep. */
  tellAgent(id: string, text: string): Promise<void>
  readMemory(id: string): Promise<string>
  writeMemory(id: string, text: string): Promise<void>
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
  /** null = back to the theme's own look. */
  setLook(themeId: string, look: Partial<Look> | null): Promise<void>
}

export const BUILTIN_THEMES = ['farm', 'office'] as const
export const HABITAT_LIMITS = { agents: 24, themes: 24, name: 24, personality: 2000, instructions: 4000, strengths: 8, strength: 16, memory: 64_000, brief: 4000 } as const

export const DEFAULT_TEMPERAMENT: Temperament = { energy: 50, warmth: 50, rigor: 50 }

/** Session keys: also what the page attaches a terminal to. */
export const habitatAgentKey = (id: string): string => `habitat_a_${id}`
export const habitatDesignerKey = (themeId: string): string => `habitat_t_${themeId}`
export const isHabitatKey = (key: string): boolean => /^habitat_[at]_[A-Za-z0-9-]+$/.test(key)

/** The character an agent is in a theme: its own choice, else one that stays the same for that agent. */
export function characterFor(agent: Pick<HabitatAgent, 'id' | 'characters'>, themeId: string, theme: Pick<HabitatTheme, 'characters'>): string {
  const names = Object.keys(theme.characters)
  const own = agent.characters[themeId]
  if (own && names.includes(own)) return own
  let sum = 0
  for (const char of agent.id) sum = (sum * 31 + char.charCodeAt(0)) >>> 0
  return names[sum % names.length]
}
