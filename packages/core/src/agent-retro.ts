/*
 * The retro a member runs after one of its cards reaches Done
 * (docs/features/agent-team/spec.md D5): what the agent is shown, how it is
 * run, and how its answer is checked before anything is written. The agent
 * only answers with JSON; the host writes the files.
 */
import fs from 'fs'
import type { AgentCliId } from './agents'
import type { TokenUsage } from './progress'
import { RETRO_EXPERIENCE_MAX, SKILL_COUNT_MAX, contentProblem, entryKey, experienceEntries, textLength, type RetroChangeRecord, type SkillFiles } from './agent-members'
import { guardPromptLines } from './launch'
import { PROPOSAL_MAX, parseProposal, proposalKey, type GuardSpec, type ProposalBody } from './agent-guards'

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
  guards?: GuardSpec[]
  /** Proposals the person has not answered yet, and the keys of those they turned down. */
  pending?: ProposalBody[]
  rejected?: string[]
  card: { title: string; description?: string; outcome?: string }
  transcript: string
  /** Stage pipeline: the stage this member ran; the transcript covers only that session. */
  stage?: string
  /** Corrections from later in the pipeline: a failed verify report, replies the person rewrote. */
  signals?: string[]
}

export type TidyInput = Omit<RetroInput, 'card' | 'transcript' | 'stage' | 'signals'>

const ANSWER_SHAPE = [
  '只回一段 JSON，不要有其他文字或 code fence：',
  '{"changed": true, "summary": "一句話說這次改了什麼", "changes": [...], "proposals": [...]}',
  'changes 每項是下列其中一種，每項都要有 reason（一句話說為什麼）：',
  '- {"op": "addEntry", "text": "新的一條經驗", "reason": "…"}',
  '- {"op": "editEntry", "from": "原本那條的全文", "text": "改寫後", "reason": "…"}',
  '- {"op": "removeEntry", "from": "原本那條的全文", "reason": "…"}',
  '- {"op": "saveSkill", "name": "skill-name", "content": "SKILL.md 全文", "reason": "…"}（新增或改寫）',
  '- {"op": "removeSkill", "name": "skill-name", "reason": "…"}',
  '- {"op": "mergeIntoSkill", "name": "skill-name", "content": "SKILL.md 全文", "entries": ["要收進來的經驗全文"], "skills": ["要併進來的既有 skill"], "reason": "…"}（收進來的經驗與 skill 會一起移除）',
  'proposals 是要使用者核准才生效的提議，沒有就給空陣列：',
  '- {"kind": "guard", "guard": {"type": "command", "match": "指令裡會出現的文字", "reason": "為什麼禁止"}, "quote": "對話裡的依據原文", "instructionLine": "指示裡講同一件事的那一行（沒有就省略）"}（type 也可以是 "skill"，match 填 skill 名稱）',
  '- {"kind": "promote", "entry": "經驗原文", "text": "建議加進指示的句子", "reason": "…"}',
  'from、entries 要逐字照抄目前經驗裡的那一條，否則整份覆盤不會寫入。沒有要改的就回 {"changed": false, "summary": "…", "changes": [], "proposals": []}。',
]

function layeringRules(experienceOver: boolean): string[] {
  return [
    '你學到的東西分四層，放到對的那一層：',
    '- 指示：使用者寫的，你不能改。重要且穩定的經驗可以用 promote 提議升格。',
    `- 經驗：換到別的主題也成立的做法，一行一條，全文不得超過 ${RETRO_EXPERIENCE_MAX} 字。`,
    `- skill：只跟某個技術、工具、repo 或某類任務有關的做法，寫成一個主題 skill，最多 ${SKILL_COUNT_MAX} 個。skill 只能是一個 SKILL.md，開頭要有含 name 與 description 的 frontmatter，name 只用小寫英文、數字和連字號；description 要寫清楚什麼情況該用它。`,
    '- 守則：能用「指令裡出現某段文字」或「某個 skill 名稱」判斷的禁止事項，用 guard 提議，由系統擋下；不要寫成經驗。',
    '規則：',
    '- 使用者在對話中的修正、偏好與抱怨是最重要的訊號。',
    '- 不要寫這張卡的摘要或個案細節；寫下次遇到類似情況該怎麼做。',
    '- 同一個主題已經有兩條以上經驗，就用 mergeIntoSkill 收成一個 skill；已有相關 skill 時改寫那個 skill，不要另開新的。',
    '- 跟指示或守則重複的經驗刪掉。',
    '- 使用者拒絕過的提議不要再提；待確認中的提議也不要重複提。',
    ...(experienceOver ? [`- 目前經驗已超過 ${RETRO_EXPERIENCE_MAX} 字：先把主題知識移進 skill、刪掉重複，再加新的東西。不要靠把句子縮短硬塞。`] : []),
  ]
}

function memberState(input: TidyInput): string[] {
  const skills = Object.entries(input.skills)
  const guards = input.guards ?? []
  return [
    '使用者給你的指示：',
    input.instructions.trim() || '（無）',
    '',
    `你目前的經驗（${textLength(input.experience.trim())} 字）：`,
    input.experience.trim() || '（還沒有）',
    '',
    '你目前的 skill：',
    skills.length ? skills.map(([name, files]) => `--- ${name}/SKILL.md ---\n${files['SKILL.md'] ?? ''}`).join('\n') : '（沒有）',
    '',
    '生效中的守則：',
    guards.length ? guardPromptLines(guards).join('\n') : '（沒有）',
    ...(input.pending?.length ? ['', '待使用者確認的提議：', ...input.pending.map((p) => `- ${JSON.stringify(p)}`)] : []),
    ...(input.rejected?.length ? ['', '使用者拒絕過的提議：', ...input.rejected.map((k) => `- ${k}`)] : []),
  ]
}

function squeeze(lines: string[]): string {
  return lines.filter((line, i, all) => line !== '' || all[i - 1] !== '').join('\n')
}

export function retroPrompt(input: RetroInput): string {
  return squeeze([
    `你是 VibeFlow 團隊成員「${input.memberName}」。你剛完成一張卡片，現在做覆盤：從這次工作裡找出下次做類似任務時值得記住的事，整理你自己的經驗與 skill。`,
    '',
    ...layeringRules(textLength(input.experience.trim()) > RETRO_EXPERIENCE_MAX),
    '',
    ...ANSWER_SHAPE,
    '',
    ...memberState(input),
    '',
    input.stage ? `你在這張卡的階段流程裡負責「${input.stage}」；下面的對話只有你這一段，前後階段由其他成員負責，只從你這一段學習。` : '',
    `卡片：${input.card.title}`,
    input.card.description?.trim() ? `卡片描述：\n${input.card.description.trim()}` : '',
    input.card.outcome ? `變更摘要：${input.card.outcome}` : '',
    ...(input.signals?.length ? ['', '後續階段對你這一段的回饋（導正訊號，和使用者的修正一樣重要）：', ...input.signals.map((s) => `- ${s}`)] : []),
    '',
    '這張卡片的對話（工具輸出已略過）：',
    input.transcript || '（找不到對話紀錄）',
  ])
}

/** A retro without a card (D19): only the member's own content, to fold it into the right layers. */
export function tidyPrompt(input: TidyInput): string {
  return squeeze([
    `你是 VibeFlow 團隊成員「${input.memberName}」。現在做整理：不看任何新卡片，只把你現有的經驗與 skill 放到對的那一層，合併重複、刪掉過時的。`,
    '',
    ...layeringRules(textLength(input.experience.trim()) > RETRO_EXPERIENCE_MAX),
    '',
    ...ANSWER_SHAPE,
    '',
    ...memberState(input),
  ])
}

export interface RetroResult {
  changed: boolean
  summary: string
  experience: string
  /** The member's whole skill set after the retro. */
  skills: Record<string, SkillFiles>
  changes: RetroChangeRecord[]
  /** New proposals, already checked and without the ones asked before. */
  proposals: ProposalBody[]
  /** Proposals left out: malformed, or past the pending limit. */
  droppedProposals: number
}

export interface RetroCurrent {
  experience: string
  skills: Record<string, SkillFiles>
  pending?: ProposalBody[]
  rejected?: string[]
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

function needText(value: unknown, what: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`覆盤的變更缺少 ${what}`)
  return value.trim()
}

function needList(value: unknown, what: string): string[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.some((v) => typeof v !== 'string')) throw new Error(`覆盤的變更 ${what} 格式錯誤`)
  return (value as string[]).map((v) => v.trim())
}

function asEntry(text: string): string {
  return /^[-*]\s/.test(text) ? text : `- ${text}`
}

/**
 * Apply a retro's changes to the member's current content and check the
 * result. Throws with a reason the page can show; nothing is half-applied.
 */
export function applyRetro(answer: string, current: RetroCurrent): RetroResult {
  const raw = extractJson(answer) as Record<string, unknown>
  if (!raw || typeof raw !== 'object') throw new Error('覆盤格式錯誤')
  if (raw.changed !== true && raw.changed !== false) throw new Error('覆盤缺少 changed')
  const summary = typeof raw.summary === 'string' ? raw.summary.trim() : ''
  let entries = experienceEntries(current.experience)
  const skills: Record<string, SkillFiles> = { ...current.skills }
  const changes: RetroChangeRecord[] = []
  const list = raw.changed === true ? (raw.changes ?? []) : []
  if (!Array.isArray(list)) throw new Error('changes 格式錯誤')
  if (raw.changed === true && !summary) throw new Error('覆盤缺少 summary')

  const takeEntry = (quoted: string): void => {
    const i = entries.findIndex((e) => entryKey(e) === entryKey(quoted))
    if (i < 0) throw new Error(`找不到要改的經驗：${clip(quoted, 40)}`)
    entries = [...entries.slice(0, i), ...entries.slice(i + 1)]
  }
  const needSkill = (name: string): void => {
    if (!(name in skills)) throw new Error(`找不到要改的 skill：${name}`)
  }

  for (const item of list as Array<Record<string, unknown>>) {
    if (!item || typeof item !== 'object') throw new Error('changes 格式錯誤')
    const reason = needText(item.reason, 'reason')
    switch (item.op) {
      case 'addEntry': {
        const text = needText(item.text, 'text')
        entries = [...entries, asEntry(text)]
        changes.push({ op: 'addEntry', text, reason })
        break
      }
      case 'editEntry': {
        const from = needText(item.from, 'from')
        const text = needText(item.text, 'text')
        const i = entries.findIndex((e) => entryKey(e) === entryKey(from))
        if (i < 0) throw new Error(`找不到要改的經驗：${clip(from, 40)}`)
        entries = entries.map((e, j) => (j === i ? asEntry(text) : e))
        changes.push({ op: 'editEntry', from, text, reason })
        break
      }
      case 'removeEntry': {
        const from = needText(item.from, 'from')
        takeEntry(from)
        changes.push({ op: 'removeEntry', from, reason })
        break
      }
      case 'saveSkill': {
        const name = needText(item.name, 'name')
        skills[name] = { 'SKILL.md': needText(item.content, 'content') }
        changes.push({ op: 'saveSkill', name, reason })
        break
      }
      case 'removeSkill': {
        const name = needText(item.name, 'name')
        needSkill(name)
        delete skills[name]
        changes.push({ op: 'removeSkill', name, reason })
        break
      }
      case 'mergeIntoSkill': {
        const name = needText(item.name, 'name')
        const content = needText(item.content, 'content')
        const fromEntries = needList(item.entries, 'entries')
        const fromSkills = needList(item.skills, 'skills')
        if (!fromEntries.length && !fromSkills.length) throw new Error('mergeIntoSkill 沒有指出要合併什麼')
        for (const e of fromEntries) takeEntry(e)
        for (const n of fromSkills) {
          needSkill(n)
          delete skills[n]
        }
        skills[name] = { 'SKILL.md': content }
        changes.push({ op: 'mergeIntoSkill', name, entries: fromEntries, skills: fromSkills, reason })
        break
      }
      default:
        throw new Error(`覆盤不能做這種變更：${String(item.op)}`)
    }
  }

  const experience = entries.join('\n')
  if (changes.length) {
    if (textLength(experience) > RETRO_EXPERIENCE_MAX) throw new Error(`覆盤後經驗 ${textLength(experience)} 字，超過 ${RETRO_EXPERIENCE_MAX} 字`)
    const before = Object.keys(current.skills).length
    const after = Object.keys(skills).length
    if (after > SKILL_COUNT_MAX && after > before) throw new Error(`覆盤後有 ${after} 個 skill，超過 ${SKILL_COUNT_MAX} 個`)
    const problem = contentProblem(experience, skills)
    if (problem) throw new Error(problem)
  }

  const asked = new Set([...(current.pending ?? []).map(proposalKey), ...(current.rejected ?? [])])
  const room = Math.max(0, PROPOSAL_MAX - (current.pending?.length ?? 0))
  const offered = raw.proposals === undefined ? [] : raw.proposals
  if (!Array.isArray(offered)) throw new Error('proposals 格式錯誤')
  const proposals: ProposalBody[] = []
  let dropped = 0
  for (const item of offered) {
    const p = parseProposal(item)
    if (!p) {
      dropped++
      continue
    }
    const key = proposalKey(p)
    if (asked.has(key)) continue
    asked.add(key)
    if (proposals.length >= room) {
      dropped++
      continue
    }
    proposals.push(p)
  }

  return {
    changed: changes.length > 0,
    summary,
    experience: changes.length ? experience : current.experience,
    skills: changes.length ? skills : current.skills,
    changes,
    proposals,
    droppedProposals: dropped,
  }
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
