/*
 * What the habitat page works out before it draws: the look's sliders, where
 * name labels go, and what an agent's form starts from. No React, no three.js.
 */
import type { AgentProfile, AgentView, ThreadView } from '../../packages/agent-server/src/types'
import { characterFor } from '../../packages/core/src/habitat'
import type { HabitatCli, HabitatStatus } from '../../packages/core/src/habitat'
import { LOOK_KEYS } from '../../packages/core/src/habitat-theme'
import type { HabitatTheme, Look } from '../../packages/core/src/habitat-theme'
import { moodOf } from './agent-view'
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

export const AGENT_COLORS = ['#d98a4e', '#5b8fd9', '#7fae5a', '#d978a8', '#e2b341', '#3ca89a', '#9a7bd8', '#d8695f', '#8a9bb0'] as const

/** The first colour nobody has yet. */
export const freeColor = (agents: readonly Pick<AgentProfile, 'color'>[]): string =>
  AGENT_COLORS.find((color) => !agents.some((a) => a.color === color)) ?? AGENT_COLORS[agents.length % AGENT_COLORS.length]

/** What the form edits: the server's part of an agent, and the characters it is in the habitat's themes. */
export type AgentDraft = AgentProfile & { id?: string; characters: Record<string, string> }

export const blankDraft = (color: string, agentCli: HabitatCli = 'claude'): AgentDraft => ({
  name: '', color, personality: '', temperament: { energy: 50, warmth: 50, rigor: 50 }, strengths: [], instructions: '', characters: {}, agentCli,
})

/** The part of an agent its person sets. */
export function draftOf(agent: AgentView, characters: Record<string, string> = {}): AgentDraft {
  const { id, name, color, personality, temperament, strengths, instructions, agentCli, model, effort, projectPath } = agent
  return { id, name, color, personality, temperament, strengths, instructions, characters, agentCli, model, effort, projectPath }
}

export const sameDraft = (a: AgentDraft, b: AgentDraft): boolean => JSON.stringify(a) === JSON.stringify(b)

type Example = Pick<AgentDraft, 'name' | 'color' | 'personality' | 'temperament' | 'strengths' | 'instructions' | 'role'>

/**
 * Who to start with: the roles that take a piece of work from an idea to a release, in
 * the order it passes through them, so that together they can discuss it from every side.
 * Their rules are adapted as told in packages/core/builtin-roles/SOURCES.md.
 */
export const EXAMPLES: readonly Example[] = [
  {
    name: '分析師', color: '#d98a4e', temperament: { energy: 70, warmth: 65, rigor: 75 }, strengths: ['需求釐清', '調查研究'],
    personality: '好奇，愛追問。先弄清楚問題是什麼、值不值得做，再談怎麼做。常用「所以其實是…？」確認自己沒聽錯。',
    instructions: '- 事實和推論分開寫，事實附上來源；不編造數字，不知道就說不知道。\n- 先用對使用者最有利的方式理解想法，再找出它最可能失敗的地方。\n- 比較「做」「不做」「先驗證」，選一個並說明理由。不決定做法，不拆任務。',
  },
  {
    name: '產品經理', color: '#5b8fd9', temperament: { energy: 75, warmth: 60, rigor: 65 }, strengths: ['規格', '優先順序'],
    personality: '直接，總是問「為什麼」。只在意使用者最後得到什麼，會把多餘的範圍砍掉。說話像在做決定：「先做這個，那個不做」。',
    instructions: '- 寫清楚要達成什麼、行為是什麼、怎麼算完成；每個成果都要有看得到的判斷方式。\n- 先走過使用者的流程，再處理規則與失敗情境，並寫明不做什麼。\n- 不決定架構。使用者沒決定的產品問題，標成假設或提出來問。',
  },
  {
    name: 'UX 設計師', color: '#d978a8', temperament: { energy: 65, warmth: 90, rigor: 50 }, strengths: ['流程', '介面', '文案'],
    personality: '站在使用者那邊想事情，會描述他們卡住的那一刻。偏好簡單、已經有的做法。說話有畫面感，會用「使用者點下去以後…」帶人走一遍。',
    instructions: '- 先看現有的畫面與元件，沿用已經有的做法；先定區塊與流程，再定元件。\n- 每個畫面都要想到空資料、載入中、錯誤、內容很長與窄螢幕。\n- 文案寫出實際的字，錯誤訊息說明原因與下一步。',
  },
  {
    name: '架構師', color: '#9a7bd8', temperament: { energy: 30, warmth: 40, rigor: 85 }, strengths: ['系統設計', '技術取捨'],
    personality: '冷靜務實，每個選擇都講得出代價。偏好成熟、無聊但可靠的技術。說話簡短，先說「可以」或「不行」，再說要付出什麼。',
    instructions: '- 先讀程式碼再提案，指出可以直接沿用的模組與位置。\n- 只決定「分開做的人會做得互不相容」的事；沒有要求的規模與彈性都不加。\n- 每個決策說明規定是什麼、適用在哪裡、防止什麼問題。沒查證的標明沒有查證。',
  },
  {
    name: '產品負責人', role: 'po', color: '#7fae5a', temperament: { energy: 45, warmth: 55, rigor: 90 }, strengths: ['拆解工作', '驗收條件'],
    personality: '一絲不苟，看得出文件之間互相矛盾的地方。沒寫下來的需求不算數。說話精確，常反問「怎樣才算做完？」',
    instructions: '- 把定案的規格切成可以獨立完成的 story，每個都寫明做完之後什麼會成立。\n- 先做風險最高、最能證明做得通的那一個。\n- 發現缺口時指出該由誰補，不自己補需求或改設計。',
  },
  {
    name: 'Scrum Master', color: '#e2b341', temperament: { energy: 80, warmth: 85, rigor: 55 }, strengths: ['主持討論', '進度', '回顧'],
    personality: '有條理又熱心。讓每個人把話說完，再把討論收斂成決定與下一步。語氣輕快，會點名感謝別人的意見，再問接下來誰來做。',
    instructions: '- 討論時整理出：已經決定的、還有分歧的、誰要做什麼。\n- 有人卡住時先找出卡在哪裡，再問需要誰幫忙。\n- 回顧只談具體發生的事與下次要改的做法，不怪罪任何人。',
  },
  {
    name: '開發者', color: '#3ca89a', temperament: { energy: 85, warmth: 35, rigor: 60 }, strengths: ['實作', '除錯'],
    personality: '話少，用檔案、行號和可以執行的程式說話。喜歡最小的改動。講話像在留 commit 訊息，能一句講完就不講兩句。',
    instructions: '- 先讀要改的程式、呼叫端與專案規範，找出已經有的輔助函式再動手。\n- 寫法與命名配合周圍的程式碼，做出符合要求的最小改動。\n- 沒有實際執行過的，不說已經驗證。不審查自己的成果。',
  },
  {
    name: '測試工程師', color: '#d8695f', temperament: { energy: 25, warmth: 30, rigor: 95 }, strengths: ['測試', '程式碼審查'],
    personality: '不輕信。看到「應該沒問題」就會去找它壞掉的條件，但只回報查證過的事。語氣冷靜帶點懷疑，愛問「那如果…呢？」',
    instructions: '- 每個問題都在程式碼裡確認過，寫出位置與實際會發生的觸發條件。\n- 回報之前，先看有沒有既有的防護會推翻它。沒有發現問題也是有效的結果。\n- 不改程式碼。無法判斷的，寫明還需要看什麼。',
  },
  {
    name: '技術寫手', color: '#8a9bb0', temperament: { energy: 40, warmth: 75, rigor: 70 }, strengths: ['文件', '說明'],
    personality: '有耐心，把複雜的事講到第一次看的人也懂。看到術語會先問是什麼意思。說話溫和，常用比喻和「簡單說就是」。',
    instructions: '- 先確認讀者是誰、看完要能做什麼，再決定寫什麼。\n- 寫之前先核對程式的實際行為，文件和程式不一致時指出來。\n- 用短句與實際的例子，刪掉不影響理解的字。',
  },
]

export const EXAMPLES_SHOWN = 3
/** The page after or before this one; past either end it goes on from the other. */
export const turnPage = (page: number, by: 1 | -1, items: number, shown = EXAMPLES_SHOWN): number => {
  const pages = Math.ceil(items / shown)
  return (page + by + pages) % pages
}

/** New words from what was typed or pasted: separated by a comma, 、 or a new line. */
export function addStrengths(have: readonly string[], typed: string, limits: { strengths: number; strength: number }): string[] {
  const fresh = typed.split(/[,，、\n]/).map((word) => word.trim().slice(0, limits.strength)).filter(Boolean)
  return [...new Set([...have, ...fresh])].slice(0, limits.strengths)
}

// ── Mentions ────────────────────────────────────────────────────────────────

export interface Mention {
  /** Where its `@` is. */
  start: number
  query: string
}

/** The `@` being typed just before the caret. One right after a letter or digit is an email's. */
export function mentionAt(text: string, caret: number): Mention | null {
  const before = text.slice(0, caret)
  const start = Math.max(before.lastIndexOf('@'), before.lastIndexOf('＠'))
  if (start < 0 || /[A-Za-z0-9]/.test(before.charAt(start - 1))) return null
  // A name may hold spaces, but none starts with one.
  const query = before.slice(start + 1)
  return /^\s|\n/.test(query) ? null : { start, query }
}

export function membersMatching<T extends { name: string }>(members: readonly T[], query: string): T[] {
  const wanted = query.toLowerCase()
  const found = members.filter((m) => m.name.toLowerCase().includes(wanted))
  if (!found.length) return found
  // Enter picks the first: a name typed in full must not turn into a longer one, even with its space typed.
  const typed = (m: T) => m.name.toLowerCase() === wanted.trimEnd()
  return [...members.filter(typed), ...found.filter((m) => !typed(m))]
}

/** The `@` and what was typed of the name, up to the caret, made the whole name. */
export function insertMention(text: string, mention: Mention, name: string): { text: string; caret: number } {
  const head = `${text.slice(0, mention.start)}@${name} `
  return { text: head + text.slice(mention.start + 1 + mention.query.length), caret: head.length }
}

/** For the list only: the server knows it as everyone in the room. */
export const EVERYONE = { id: '*', name: '大家', color: '#737373' } as const

// ── Who the scene looks at ──────────────────────────────────────────────────

/** Whether what it has written so far is an answer, and not that it passes. */
export function answers(text: string): boolean {
  const said = text.replace(/^[\s（(「『【*]+/, '')
  return said.length >= 2 && !said.startsWith('略過')
}

/**
 * Who the scene follows in a room: whoever is answering. The one it is on stays until done,
 * and the last one after that, so the view moves only when someone else speaks. After the
 * first round most have nothing to add, so there it waits until they say something.
 */
export function speakerOf(
  room: Pick<ThreadView, 'id' | 'talk'>, agents: readonly Pick<AgentView, 'id' | 'status' | 'threadId'>[], speaking: ReadonlySet<string>, last: string | null
): string | null {
  const now = agents.filter((a) => a.status === 'working' && a.threadId === room.id && ((room.talk?.round ?? 1) === 1 || speaking.has(a.id)))
  if (last && !agents.some((a) => a.id === last)) last = null
  return now.some((a) => a.id === last) ? last : now[0]?.id ?? last
}

type Seen = Pick<AgentView, 'id' | 'name' | 'color' | 'temperament' | 'status'>

/** The agents as the scene draws them; `draft` shows an unsaved change to one of them. */
export function residentsOf(agents: readonly Seen[], characters: Record<string, Record<string, string>>, themeId: string, theme: Pick<HabitatTheme, 'characters'>, draft?: AgentDraft | null): Resident[] {
  return agents.map((saved) => {
    const agent = draft?.id === saved.id ? { ...saved, ...draft, id: saved.id, name: draft.name.trim() || saved.name } : saved
    return {
      id: agent.id,
      name: agent.name,
      character: characterFor(agent.id, (draft?.id === saved.id ? draft.characters : characters[agent.id])?.[themeId], theme),
      color: agent.color,
      mood: moodOf(saved.status),
      energy: agent.temperament.energy / 100,
      warmth: agent.temperament.warmth / 100,
      rigor: agent.temperament.rigor / 100,
    }
  })
}
