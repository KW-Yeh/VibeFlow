/*
 * What the habitat page works out before it draws: the look's sliders, where
 * name labels go, and what an agent's form starts from. No React, no three.js.
 */
import { characterFor, DEFAULT_TEMPERAMENT } from '../../packages/core/src/habitat'
import type { HabitatAgent, HabitatAgentDraft, HabitatCli, HabitatStatus } from '../../packages/core/src/habitat'
import { LOOK_KEYS } from '../../packages/core/src/habitat-theme'
import type { HabitatTheme, Look } from '../../packages/core/src/habitat-theme'
import type { Inset, LabelSpot, Resident } from './habitat/contract'

export const STATUS_WORD: Record<HabitatStatus, string> = { asleep: '睡著', idle: '閒晃', working: '工作中', waiting: '等你' }

// ── Look ────────────────────────────────────────────────────────────────────

const round = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 100) / 100

/** 真實度: the mean strength of the twelve aspects, 0 to 1. */
export const realismOf = (look: Look): number => LOOK_KEYS.reduce((sum, key) => sum + look[key], 0) / LOOK_KEYS.length

/** `from` made weaker or stronger as a whole until its realism is `target`; what stood out still does. */
export function lookAtRealism(from: Look, target: number): Look {
  const now = realismOf(from)
  const change = target <= now
    ? (value: number) => (now === 0 ? 0 : value * (target / now))
    : (value: number) => value + (1 - value) * ((target - now) / (1 - now))
  return Object.fromEntries(LOOK_KEYS.map((key) => [key, round(change(from[key]))])) as Look
}

/** What to keep of `look` over the theme's own: only the aspects that differ, null when none does. */
export function ownLook(theme: Look, look: Look): Partial<Look> | null {
  const changed = LOOK_KEYS.filter((key) => Math.abs(theme[key] - look[key]) >= 0.005)
  return changed.length ? Object.fromEntries(changed.map((key) => [key, look[key]])) : null
}

// ── Labels ──────────────────────────────────────────────────────────────────

export interface LabelBox {
  width: number
  height: number
  /** Above 0 it keeps its words however far or crowded; higher places first. */
  rank: number
}

export interface LabelPlace {
  id: string
  /** Middle of the bottom edge, in CSS pixels. */
  x: number
  y: number
  mode: 'full' | 'dot' | 'hidden'
}

const GAP = 4
const MAX_LIFTS = 3

/**
 * Where every name goes this frame. A name in another's way moves up, and
 * becomes a dot when there is no room. The order never depends on distance, so
 * two agents side by side do not trade places from frame to frame.
 */
export function placeLabels(
  spots: readonly LabelSpot[],
  boxes: ReadonlyMap<string, LabelBox>,
  view: { width: number; far: number; /** Ids whose words show now. */ full: ReadonlySet<string> }
): LabelPlace[] {
  const taken: { left: number; right: number; top: number; bottom: number }[] = []
  const rank = (spot: LabelSpot) => boxes.get(spot.id)?.rank ?? 0
  const ordered = [...spots].sort((a, b) => rank(b) - rank(a) || (a.id < b.id ? -1 : 1))
  return ordered.map((spot) => {
    const box = boxes.get(spot.id)
    if (!box || spot.hidden) return { id: spot.id, x: spot.x, y: spot.y, mode: 'hidden' }
    const dot: LabelPlace = { id: spot.id, x: spot.x, y: spot.y, mode: 'dot' }
    // A name already shown stays a little farther out, so it does not blink at the limit.
    if (box.rank <= 0 && spot.distance > view.far * (view.full.has(spot.id) ? 1.1 : 1)) return dot
    const half = box.width / 2
    const x = Math.max(half + GAP, Math.min(view.width - half - GAP, spot.x))
    for (let lift = 0; lift <= MAX_LIFTS; lift += 1) {
      const y = Math.max(box.height + GAP, spot.y) - lift * (box.height + GAP)
      const rect = { left: x - half - GAP / 2, right: x + half + GAP / 2, top: y - box.height, bottom: y }
      const free = taken.every((t) => rect.right <= t.left || rect.left >= t.right || rect.bottom <= t.top || rect.top >= t.bottom)
      if (!free && !(box.rank > 0 && lift === MAX_LIFTS)) continue
      taken.push(rect)
      return { id: spot.id, x, y, mode: 'full' }
    }
    return dot
  })
}

/** Names shrink to dots once the camera is well past the theme's own view of the place. */
export function labelReach(theme: Pick<HabitatTheme, 'camera'>): number {
  const { from, to } = theme.camera.orbit
  return Math.max(12, Math.hypot(from[0] - to[0], from[1] - to[1], from[2] - to[2]) * 1.5)
}

// ── What covers the scene ───────────────────────────────────────────────────

type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

/** How much of each edge of the canvas is covered: a drawer or a low strip takes from the bottom, a column from its side. */
export function insetOf(canvas: Box, covers: readonly Box[]): Inset {
  const inset: Inset = { left: 0, right: 0, bottom: 0 }
  const width = canvas.right - canvas.left
  const height = canvas.bottom - canvas.top
  for (const cover of covers) {
    const left = Math.max(cover.left, canvas.left)
    const right = Math.min(cover.right, canvas.right)
    const top = Math.max(cover.top, canvas.top)
    const bottom = Math.min(cover.bottom, canvas.bottom)
    if (right <= left || bottom <= top) continue
    const low = canvas.bottom - bottom < 24 && bottom - top < height / 2
    if (low || right - left > width * 0.9) inset.bottom = Math.max(inset.bottom, canvas.bottom - top)
    else if (left - canvas.left < canvas.right - right) inset.left = Math.max(inset.left, right - canvas.left)
    else inset.right = Math.max(inset.right, canvas.right - left)
  }
  return inset
}

// ── Colour ──────────────────────────────────────────────────────────────────

const channels = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
const luminance = (rgb: number[]) => {
  const [r, g, b] = rgb.map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrast(a: string, b: string): number {
  const [low, high] = [luminance(channels(a)), luminance(channels(b))].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

const INK = '#10151b'
/** Text on a fill of this colour. */
export const inkOn = (fill: string): string => (contrast(fill, INK) >= contrast(fill, '#ffffff') ? INK : '#ffffff')

/** The lightest surface accent text stands on (`--popover`). */
const SURFACE = '#262626'

/** The theme's accent, lifted until it can be read as text on the page's dark surfaces. */
export function readableAccent(accent: string): string {
  let colour = accent
  for (let step = 1; step <= 20 && contrast(colour, SURFACE) < 4.5; step += 1) {
    colour = `#${channels(accent).map((c) => Math.round(c + (255 - c) * (step / 20)).toString(16).padStart(2, '0')).join('')}`
  }
  return colour
}

// ── Agents ──────────────────────────────────────────────────────────────────

export const AGENT_COLORS = ['#d98a4e', '#5b8fd9', '#7fae5a', '#d978a8', '#e2b341', '#3ca89a', '#9a7bd8', '#d8695f'] as const

/** The first colour nobody has yet. */
export const freeColor = (agents: readonly Pick<HabitatAgent, 'color'>[]): string =>
  AGENT_COLORS.find((color) => !agents.some((a) => a.color === color)) ?? AGENT_COLORS[agents.length % AGENT_COLORS.length]

export const blankDraft = (color: string, agentCli: HabitatCli = 'claude'): HabitatAgentDraft => ({
  name: '', color, personality: '', temperament: { ...DEFAULT_TEMPERAMENT }, strengths: [], instructions: '', characters: {}, agentCli,
})

/** The part of an agent its person sets. */
export function draftOf(agent: HabitatAgent): HabitatAgentDraft {
  const { id, name, color, personality, temperament, strengths, instructions, characters, agentCli, model, effort, projectPath } = agent
  return { id, name, color, personality, temperament, strengths, instructions, characters, agentCli, model, effort, projectPath }
}

export const sameDraft = (a: HabitatAgentDraft, b: HabitatAgentDraft): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Three to start with, unlike enough that the scene shows it. */
export const EXAMPLES: readonly Pick<HabitatAgentDraft, 'name' | 'color' | 'personality' | 'temperament' | 'strengths'>[] = [
  { name: '阿豆', color: '#d98a4e', personality: '好奇又急性子。先動手做出一個能看的版本，再回頭修正。說話熱情，會主動提出三個不同的點子。', temperament: { energy: 90, warmth: 85, rigor: 25 }, strengths: ['快速試做', '找點子'] },
  { name: '石頭', color: '#5b8fd9', personality: '話少、不急。每個結論都附上依據，不確定的事會直說不確定。看到含糊的說法會追問。', temperament: { energy: 20, warmth: 30, rigor: 95 }, strengths: ['除錯', '程式碼審查'] },
  { name: '小滿', color: '#7fae5a', personality: '有耐心，先聽懂再回答。擅長把亂成一團的事整理成清單，並提醒你漏掉的部分。', temperament: { energy: 50, warmth: 75, rigor: 65 }, strengths: ['整理文件', '拆解工作'] },
]

/** New words from what was typed or pasted: separated by a comma, 、 or a new line. */
export function addStrengths(have: readonly string[], typed: string, limits: { strengths: number; strength: number }): string[] {
  const fresh = typed.split(/[,，、\n]/).map((word) => word.trim().slice(0, limits.strength)).filter(Boolean)
  return [...new Set([...have, ...fresh])].slice(0, limits.strengths)
}

type Seen = Pick<HabitatAgent, 'id' | 'name' | 'color' | 'temperament' | 'characters'> & { status: HabitatStatus }

/** The agents as the scene draws them; `draft` shows an unsaved change to one of them. */
export function residentsOf(agents: readonly Seen[], themeId: string, theme: Pick<HabitatTheme, 'characters'>, draft?: HabitatAgentDraft | null): Resident[] {
  return agents.map((saved) => {
    const agent = draft?.id === saved.id ? { ...saved, ...draft, id: saved.id, name: draft.name.trim() || saved.name } : saved
    return {
      id: agent.id,
      name: agent.name,
      character: characterFor(agent, themeId, theme),
      color: agent.color,
      mood: agent.status,
      energy: agent.temperament.energy / 100,
      warmth: agent.temperament.warmth / 100,
      rigor: agent.temperament.rigor / 100,
    }
  })
}
