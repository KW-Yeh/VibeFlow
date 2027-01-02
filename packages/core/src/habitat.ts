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
  /** Things of the library it names that are not there: a plain box stands in for each. */
  missing: string[]
  /** Light the page has worked out for it, maybe for how it was before (own themes only). */
  light?: HabitatThemeLight | null
  /** The agent that designs it (own themes only). */
  designer?: { agentCli: HabitatCli; model?: string; effort?: string; status: HabitatStatus }
}

export interface HabitatThemeLight {
  /** Of the theme and models it was worked out for (renderer/lib/habitat/bake/format.ts). */
  fingerprint: string
  /** A quick first version; a finer one is to follow. */
  rough: boolean
  /** Changes with the file. */
  version: string
}

/** A model of the person's own library (docs/features/habitat-baking). */
export interface HabitatAsset {
  /** What a theme calls it, and its folder. */
  name: string
  label: string
  /** Where it came from, who made it and under what terms; empty when nobody said. */
  source: string
  author: string
  license: string
  by: 'import' | 'agent'
  /** Metres. */
  size: [width: number, height: number, depth: number]
  triangles: number
  bytes: number
  /** Changes with the model. */
  version: string
  addedAt: number
  /** Whether its picture has been drawn. */
  picture: boolean
  /** Names of the themes that use it. */
  usedBy: string[]
}

/** The agent that makes models, once it was asked for one. */
export interface HabitatMaker {
  agentCli: HabitatCli
  model?: string
  effort?: string
  status: HabitatStatus
  /** Files it wrote that cannot be used, and why. */
  problems: { file: string; message: string }[]
}

/** Something a designer or maker is, and its conversation. */
export interface HabitatSession { agentCli: HabitatCli; model?: string; effort?: string; sessionId?: string; startedAt?: number }

/** Kept in `<store>/habitat-state.json`. */
export interface HabitatState {
  version: 1
  themes: (HabitatSession & { id: string; createdAt: number })[]
  /** Makes models for the library. */
  maker?: HabitatSession | null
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
  /** The person's own; the built-in ones never change and are asked for once. */
  assets: HabitatAsset[]
  maker: HabitatMaker | null
}

export interface HabitatApi {
  state(): Promise<HabitatSnapshot>
  onChanged(callback: (snapshot: HabitatSnapshot) => void): () => void
  /** The theme to draw: the last version of it that passed the check. `models`: the version of each of the library's models it uses. */
  readTheme(id: string): Promise<{ theme: HabitatTheme; revision: number; models: Record<string, string> } | null>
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
  /** Keeps the light worked out for a theme of the person's: a packed file, base64. It takes the place of the one before. */
  saveLight(themeId: string, dataBase64: string): Promise<void>
  builtinAssets(): Promise<readonly { name: string; label: string; theme: string }[]>
  /** A GLB that core checks before keeping. A name that is taken is refused unless `replace`. */
  addAsset(input: { name: string; label: string; source: string; author: string; license: string; dataBase64: string; replace?: boolean }): Promise<void>
  /** A picture the page has drawn of it. */
  setAssetPicture(name: string, version: string, dataBase64: string): Promise<void>
  /** Themes that use it go on with a box in its place. */
  deleteAsset(name: string): Promise<void>
  /** Ask for a model; starts the agent, or wakes it. The run choices count only when it has none yet or is asleep. */
  tellMaker(input: { text: string; agentCli: HabitatCli; model?: string; effort?: string }): Promise<void>
  stopMaker(): Promise<void>
}

export const BUILTIN_THEMES = ['farm', 'office', 'washitsu'] as const
export const HABITAT_LIMITS = { themes: 24, name: 24, brief: 4000 } as const

export const ASSET_LIMITS = { assets: 200, words: 200, picture: 400_000 } as const

/** The agent that makes models; there is one. */
export const HABITAT_MAKER_KEY = 'habitat_m_maker'
/** Session keys: also what the page attaches a terminal to. */
export const habitatDesignerKey = (themeId: string): string => `habitat_t_${themeId}`
export const isHabitatKey = (key: string): boolean => key === HABITAT_MAKER_KEY || /^habitat_t_[A-Za-z0-9-]+$/.test(key)

/** The character an agent is in a theme: the one chosen, else one that stays the same for that agent. */
export function characterFor(agentId: string, own: string | undefined, theme: Pick<HabitatTheme, 'characters'>): string {
  const names = Object.keys(theme.characters)
  if (own && names.includes(own)) return own
  // One on trial is only for who picks it, and does not change what the others were given.
  const given = names.filter((name) => !theme.characters[name].trial)
  if (given.length) names.splice(0, names.length, ...given)
  let sum = 0
  for (const char of agentId) sum = (sum * 31 + char.charCodeAt(0)) >>> 0
  return names[sum % names.length]
}
