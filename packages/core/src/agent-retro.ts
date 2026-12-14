/*
 * The retro a member runs after one of its cards reaches Done
 * (docs/features/agent-team/spec.md D5): what the agent is shown, how it is
 * run, and how its answer is checked before anything is written. The agent
 * only answers with JSON; the host writes the files.
 */
import fs from 'fs'
import type { AgentCliId } from './agents'
import type { TokenUsage } from './progress'
import { EXPERIENCE_MAX, contentProblem, type SkillFiles } from './agent-members'

/** Kept from the end of the conversation, where the corrections usually are. */
export const TRANSCRIPT_BUDGET = 60_000
const USER_TURN_MAX = 4_000
const AGENT_TURN_MAX = 1_500

export interface Turn {
  role: 'user' | 'agent'
  text: string
}

function textOf(content: unknown, partTypes: readonly string[]): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((part): part is { type: string; text: string } => Boolean(part) && partTypes.includes((part as { type?: string }).type ?? '') && typeof (part as { text?: unknown }).text === 'string')
    .map((part) => part.text)
    .join('\n')
}

/** One transcript line as a turn: Claude's `user` / `assistant` entries, Codex's `event_msg` messages. */
export function turnOf(line: string): Turn | null {
  let entry: Record<string, unknown>
  try {
    entry = JSON.parse(line) as Record<string, unknown>
  } catch {
    return null
  }
  if (entry.isMeta === true || entry.isSidechain === true) return null
  const message = entry.message as { content?: unknown } | undefined
  if (entry.type === 'user' && message) {
    const text = textOf(message.content, ['text']).trim()
    if (!text || text.startsWith('<command-') || text.startsWith('<local-command')) return null
    return { role: 'user', text }
  }
  if (entry.type === 'assistant' && message) {
    const text = textOf(message.content, ['text']).trim()
    return text ? { role: 'agent', text } : null
  }
  const payload = entry.payload as { type?: string; message?: unknown } | undefined
  if (entry.type === 'event_msg' && typeof payload?.message === 'string' && payload.message.trim()) {
    if (payload.type === 'user_message') return { role: 'user', text: payload.message.trim() }
    if (payload.type === 'agent_message') return { role: 'agent', text: payload.message.trim() }
  }
  return null
}

function clip(text: string, max: number): string {
  const chars = [...text]
  return chars.length > max ? `${chars.slice(0, max).join('')}…（略）` : text
}

/** The conversation as plain turns, newest kept when it is too long. */
export function condenseTurns(turns: Turn[], budget = TRANSCRIPT_BUDGET): string {
  const out: string[] = []
  let used = 0
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i]
    const block = `${t.role === 'user' ? '【使用者】' : '【agent】'}\n${clip(t.text, t.role === 'user' ? USER_TURN_MAX : AGENT_TURN_MAX)}`
    if (used + block.length > budget) {
      out.push('（更早的對話略過）')
      break
    }
    out.push(block)
    used += block.length + 2
  }
  return out.reverse().join('\n\n')
}

export function readTurns(files: readonly string[]): Turn[] {
  const turns: Turn[] = []
  for (const file of files) {
    let text: string
    try {
      text = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      const turn = line.trim() ? turnOf(line) : null
      if (turn) turns.push(turn)
    }
  }
  return turns
}

export interface RetroInput {
  memberName: string
  instructions: string
  experience: string
  skills: Record<string, SkillFiles>
  card: { title: string; description?: string; outcome?: string }
  transcript: string
  /** Stage pipeline: the stage this member ran; the transcript covers only that session. */
  stage?: string
  /** Corrections from later in the pipeline: a failed verify report, replies the person rewrote. */
  signals?: string[]
}

export function retroPrompt(input: RetroInput): string {
  const skills = Object.entries(input.skills)
  return [
    `你是 VibeFlow 團隊成員「${input.memberName}」。你剛完成一張卡片，現在做覆盤：從這次工作裡找出下次做類似任務時值得記住的事，更新你自己的「經驗」，必要時新增或修改你自己的 skill。`,
    '',
    '規則：',
    '- 使用者在對話中的修正、偏好與抱怨是最重要的訊號，一定要記下來。',
    '- 經驗是給未來的你看的具體做法，不是這張卡的摘要；寫成條列，刪掉過時或重複的條目。',
    `- 經驗全文不得超過 ${EXPERIENCE_MAX} 字；接近上限時合併、精簡舊條目。`,
    '- 「使用者給你的指示」只有使用者能改，你不能改它，經驗也不能和它衝突。',
    '- skill 只在某個做法會重複用到、而且需要較長步驟時才新增；skill 只能是一個 SKILL.md，開頭要有含 name 與 description 的 frontmatter，name 只用小寫英文、數字和連字號。',
    '- 沒有值得記住的事就回報 changed: false。',
    '',
    '只回一段 JSON，不要有其他文字或 code fence：',
    '{"changed": true, "summary": "一句話說這次學到什麼", "experience": "完整的新版經驗", "skills": [{"name": "skill-name", "content": "SKILL.md 全文"}], "removeSkills": ["要刪掉的 skill 名稱"]}',
    'skills 只列要新增或修改的；不改 skill 時給空陣列。',
    '',
    '使用者給你的指示：',
    input.instructions.trim() || '（無）',
    '',
    '你目前的經驗：',
    input.experience.trim() || '（還沒有）',
    '',
    '你目前的 skill：',
    skills.length ? skills.map(([name, files]) => `--- ${name}/SKILL.md ---\n${files['SKILL.md'] ?? ''}`).join('\n') : '（沒有）',
    '',
    input.stage ? `你在這張卡的階段流程裡負責「${input.stage}」；下面的對話只有你這一段，前後階段由其他成員負責，只從你這一段學習。` : '',
    `卡片：${input.card.title}`,
    input.card.description?.trim() ? `卡片描述：\n${input.card.description.trim()}` : '',
    input.card.outcome ? `變更摘要：${input.card.outcome}` : '',
    ...(input.signals?.length ? ['', '後續階段對你這一段的回饋（導正訊號，和使用者的修正一樣重要）：', ...input.signals.map((s) => `- ${s}`)] : []),
    '',
    '這張卡片的對話（工具輸出已略過）：',
    input.transcript || '（找不到對話紀錄）',
  ].filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n')
}

export interface RetroResult {
  changed: boolean
  summary: string
  experience: string
  /** The member's whole skill set after the retro. */
  skills: Record<string, SkillFiles>
}

function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('覆盤沒有回傳 JSON')
  try {
    return JSON.parse(trimmed.slice(start, end + 1))
  } catch {
    throw new Error('覆盤回傳的 JSON 無法解析')
  }
}

/**
 * Check the agent's answer against the member's current skills and return
 * what to write. Throws with a reason the page can show.
 */
export function parseRetro(answer: string, current: { experience: string; skills: Record<string, SkillFiles> }): RetroResult {
  const raw = extractJson(answer) as Record<string, unknown>
  if (!raw || typeof raw !== 'object') throw new Error('覆盤格式錯誤')
  if (raw.changed === false) return { changed: false, summary: typeof raw.summary === 'string' ? raw.summary : '', experience: current.experience, skills: current.skills }
  if (raw.changed !== true) throw new Error('覆盤缺少 changed')
  if (typeof raw.summary !== 'string' || !raw.summary.trim()) throw new Error('覆盤缺少 summary')
  if (typeof raw.experience !== 'string') throw new Error('覆盤缺少 experience')
  const skills: Record<string, SkillFiles> = { ...current.skills }
  const removals = raw.removeSkills === undefined ? [] : raw.removeSkills
  if (!Array.isArray(removals) || removals.some((n) => typeof n !== 'string')) throw new Error('removeSkills 格式錯誤')
  for (const name of removals as string[]) delete skills[name]
  const updates = raw.skills === undefined ? [] : raw.skills
  if (!Array.isArray(updates)) throw new Error('skills 格式錯誤')
  for (const item of updates as Array<Record<string, unknown>>) {
    if (!item || typeof item.name !== 'string' || typeof item.content !== 'string') throw new Error('skills 格式錯誤')
    // A retro writes text only; a skill it rewrites keeps no scripts it cannot see.
    skills[item.name] = { 'SKILL.md': item.content }
  }
  const experience = raw.experience.trim()
  const problem = contentProblem(experience, skills)
  if (problem) throw new Error(problem)
  return { changed: true, summary: raw.summary.trim(), experience, skills }
}

/** CLI flags for a headless retro. Plain tokens only: the prompt goes in on stdin (agent-print.ts). */
export function retroArgs(agent: AgentCliId, model: string | undefined): string[] {
  return agent === 'claude'
    ? ['-p', '--permission-mode', 'dontAsk', '--no-session-persistence', '--output-format', 'json', ...(model ? ['--model', model] : [])]
    : ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--json', ...(model ? ['--model', model] : []), '-']
}

/** The agent's answer and what it cost, from the CLI's machine-readable output. */
export function readRetroOutput(agent: AgentCliId, stdout: string): { answer: string; usage?: TokenUsage } {
  if (agent === 'claude') {
    let out: Record<string, unknown>
    try {
      out = JSON.parse(stdout.trim()) as Record<string, unknown>
    } catch {
      throw new Error('Claude 的輸出不是 JSON')
    }
    if (out.is_error === true || typeof out.result !== 'string') throw new Error(typeof out.result === 'string' ? out.result : 'Claude 沒有回覆')
    const u = out.usage as Record<string, unknown> | undefined
    const n = (v: unknown) => (typeof v === 'number' ? v : 0)
    return {
      answer: out.result,
      ...(u ? { usage: { input: n(u.input_tokens), output: n(u.output_tokens), cacheRead: n(u.cache_read_input_tokens), cacheWrite: n(u.cache_creation_input_tokens), reasoning: 0 } } : {}),
    }
  }
  let answer = ''
  let usage: TokenUsage | undefined
  let failure = ''
  for (const line of stdout.split('\n')) {
    let event: Record<string, unknown>
    try {
      event = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const item = event.item as { type?: string; text?: unknown } | undefined
    if (event.type === 'item.completed' && item?.type === 'agent_message' && typeof item.text === 'string') answer = item.text
    if (event.type === 'turn.completed') {
      const u = event.usage as Record<string, number> | undefined
      if (u) {
        const cached = u.cached_input_tokens ?? 0
        usage = { input: (u.input_tokens ?? 0) - cached, output: u.output_tokens ?? 0, cacheRead: cached, cacheWrite: u.cache_write_input_tokens ?? 0, reasoning: u.reasoning_output_tokens ?? 0 }
      }
    }
    if (event.type === 'turn.failed' || event.type === 'error') {
      const err = (event.error as { message?: string } | undefined)?.message ?? (event.message as string | undefined)
      if (err) failure = err
    }
  }
  if (!answer) throw new Error(failure || 'Codex 沒有回覆')
  return { answer, ...(usage ? { usage } : {}) }
}
