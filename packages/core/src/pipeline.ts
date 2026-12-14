/*
 * Stage pipeline rules (docs/features/agent-pipeline/spec.md): the fixed
 * stages, a card's pipeline state, what comes next, and how a pipeline row
 * reads on the Agent page. The renderer bundles this module, so it imports
 * types only; the host engine (pipeline-engine.ts) uses the same functions.
 */
import type { AgentSeat, BoardState, Task } from './store'
import type { AgentCliId } from './agents'
import type { AgentEffort } from './effort'

export const PIPELINE_STAGES = ['plan', 'tests', 'implement', 'verify', 'pr', 'feedback'] as const
export type PipelineStageId = (typeof PIPELINE_STAGES)[number]

export const STAGE_LABELS: Record<PipelineStageId, string> = {
  plan: '規劃',
  tests: '驗收測試',
  implement: '實作',
  verify: '驗收',
  pr: '開 PR',
  feedback: 'PR 回饋',
}

export const DEFAULT_MAX_ROUNDS = 3
export const MIN_ROUNDS = 1
export const MAX_ROUNDS = 5

/** What a stage runs with; blank fields fall back to the card's own settings (D3). */
export interface PipelineStageConfig {
  memberId?: string
  agentCli?: AgentCliId
  model?: string
  effort?: AgentEffort
}

export type PipelineStagesConfig = Partial<Record<PipelineStageId, PipelineStageConfig>>

/** `settings.agentCrew.pipeline`: the defaults a pipeline dispatch starts from. */
export interface PipelineSettings {
  stages?: PipelineStagesConfig
  maxRounds?: number
}

/** Steps inside PR feedback: sort the comments, fix, verify the fix, catch up with the base. */
export type PipelineStep = 'triage' | 'fix' | 'reverify' | 'rebase'

export const STEP_LABELS: Record<PipelineStep, string> = {
  triage: '分流',
  fix: '修正',
  reverify: '重新驗收',
  rebase: '跟上 base',
}

export type PipelinePhase = 'running' | 'gate' | 'waiting_slot' | 'watching' | 'ended'

export type PipelineGateKind =
  | 'confirm_plan'
  | 'rounds_exhausted'
  | 'check_failed'
  | 'no_report'
  | 'confirm_replies'
  | 'member_missing'
  | 'launch_failed'
  | 'watch_failed'

export interface PipelineGate {
  kind: PipelineGateKind
  /** Epoch ms the gate opened; a decision names it so a stale one is refused. */
  at: number
  reason?: string
  /** check_failed: the files behind the reason (locked files touched, files outside the lock). */
  files?: string[]
}

export type PipelineVerdict = 'pass' | 'fail'

export interface PipelineRunRetro {
  state: 'running' | 'done' | 'failed'
  version?: number
  error?: string
}

/** One session of the pipeline: a stage (or a feedback step), its member and how it ended. */
export interface PipelineRun {
  id: string
  stage: PipelineStageId
  step?: PipelineStep
  round: number
  memberId?: string
  /** The card's `launchedAt` for this run's session: set once the session started. */
  launchedAt?: number
  startedAt: number
  endedAt?: number
  result?: 'passed' | 'failed' | 'returned' | 'stopped'
  verdict?: PipelineVerdict
  /** Artifact names this run produced (spec.md, verify-r1.md, …). */
  reports?: string[]
  commits?: number
  /** Transcript files of this run, kept when it ended, for its retro. */
  transcripts?: string[]
  /** Correction signals for its retro: a failed verify report, rejected replies. */
  signals?: string[]
  /** Held until the run after it says how it went (implement before verify, feedback before replies). */
  retroDeferred?: boolean
  retro?: PipelineRunRetro
}

/** What the next session's brief carries besides the card: set when a stage has to wait for a slot. */
export interface PipelineLaunchExtras {
  note?: string
  failedReport?: string
  touchedLocked?: { files: string[]; sha?: string }
  decisions?: { id: number; choice: 'fix' | 'reply' }[]
}

export interface TaskPipeline {
  stages: PipelineStageId[]
  config: PipelineStagesConfig
  confirmPlan: boolean
  maxRounds: number
  stage: PipelineStageId
  step?: PipelineStep
  phase: PipelinePhase
  gate?: PipelineGate
  round: number
  reported?: { at: number; verdict?: PipelineVerdict }
  /** Epoch ms the current session began; 0 = the first stage has not started. */
  stageStartedAt: number
  stageStartSha?: string
  locked?: string[]
  /** HEAD when the tests stage ended: where a locked file is restored from. */
  lockedSha?: string
  /** The brief extras of a stage waiting for a slot. */
  queued?: PipelineLaunchExtras
  pr?: { number: number; url?: string }
  /** How many rounds of PR feedback have started. */
  feedback: number
  /** What the person wrote at the last gate, for the next session's brief. */
  note?: string
  /** The card's own settings before the pipeline changed them, put back when it ends. */
  cardDefaults: { agentId?: string; agentCli?: AgentCliId; model?: string; effort?: AgentEffort }
  history: PipelineRun[]
  startedAt: number
  ended?: { reason: 'merged' | 'closed' | 'completed' | 'card_done'; at: number }
}

/** Artifact names each stage writes, fixed so the host can check them and the page can link them. */
export const PIPELINE_FILES = {
  spec: 'spec.md',
  plan: 'plan.md',
  tests: 'tests.md',
  verify: (round: number) => `verify-r${round}.md`,
  feedback: (n: number) => `pr-feedback-${n}.json`,
  verifyFeedback: (n: number, round: number) => `pr-verify-${n}-r${round}.md`,
} as const

export function isPipelineStage(value: unknown): value is PipelineStageId {
  return typeof value === 'string' && (PIPELINE_STAGES as readonly string[]).includes(value)
}

/** The enabled stages in their fixed order; implement is always on (D4). */
export function normalizeStages(stages: readonly PipelineStageId[]): PipelineStageId[] {
  const on = new Set<PipelineStageId>([...stages, 'implement'])
  if (!on.has('pr')) on.delete('feedback')
  return PIPELINE_STAGES.filter((s) => on.has(s))
}

export function nextStage(pipeline: Pick<TaskPipeline, 'stages'>, after: PipelineStageId): PipelineStageId | null {
  const at = PIPELINE_STAGES.indexOf(after)
  return pipeline.stages.find((s) => PIPELINE_STAGES.indexOf(s) > at) ?? null
}

/**
 * Who runs a stage: its own member; PR feedback sorts with its member (the
 * verify member when none is set) and fixes and catches up with the implement member.
 */
export function stageMemberId(pipeline: Pick<TaskPipeline, 'config'>, stage: PipelineStageId, step?: PipelineStep): string | undefined {
  if (stage !== 'feedback') return pipeline.config[stage]?.memberId
  if (step === 'fix' || step === 'rebase') return pipeline.config.implement?.memberId
  return pipeline.config.feedback?.memberId ?? pipeline.config.verify?.memberId
}

/** The config a stage's session runs with (the feedback steps borrow their member's stage). */
export function stageConfig(pipeline: Pick<TaskPipeline, 'config'>, stage: PipelineStageId, step?: PipelineStep): PipelineStageConfig {
  if (stage === 'feedback' && (step === 'fix' || step === 'rebase')) return pipeline.config.implement ?? {}
  if (stage === 'feedback' && step === 'reverify') return pipeline.config.verify ?? pipeline.config.feedback ?? {}
  return pipeline.config[stage] ?? {}
}

/** Why a pipeline cannot be dispatched with these stages and members, or null. */
export function pipelineConfigProblem(
  stages: readonly PipelineStageId[],
  config: PipelineStagesConfig,
  seats: readonly Pick<AgentSeat, 'id' | 'name'>[]
): string | null {
  const known = new Set(seats.map((s) => s.id))
  for (const stage of normalizeStages(stages)) {
    const id = stageMemberId({ config }, stage, stage === 'feedback' ? 'triage' : undefined)
    if (!id) return `「${STAGE_LABELS[stage]}」還沒指定成員`
    if (!known.has(id)) return `「${STAGE_LABELS[stage]}」的成員已被移除，請重新指定`
  }
  return null
}

/** D6: allowed, only flagged. */
export function sameVerifier(config: PipelineStagesConfig): boolean {
  const a = config.implement?.memberId
  return Boolean(a && a === config.verify?.memberId)
}

export function clampRounds(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= MIN_ROUNDS && value <= MAX_ROUNDS ? value : DEFAULT_MAX_ROUNDS
}

/** A gate is open and someone has to decide. */
export function pipelineWaiting(task: Pick<Task, 'pipeline'>): boolean {
  return task.pipeline?.phase === 'gate'
}

export function isPipelineCard(task: Pick<Task, 'pipeline'>): boolean {
  return Boolean(task.pipeline)
}

/** The cards the pipeline area lists: running or waiting for a slot; a Done card has left it. */
export function pipelineCards(board: BoardState): Task[] {
  return [...board.in_progress, ...board.backlog].filter((t) => t.pipeline)
}

export type StageCellState = 'done' | 'running' | 'gate' | 'waiting_slot' | 'watching' | 'skipped' | 'pending'

export interface GateCopy {
  title: string
  action: string
  /** What happens once the person lets it through. */
  next: string
}

export const GATE_COPY: Record<PipelineGateKind, GateCopy> = {
  confirm_plan: { title: '確認規劃', action: '確認規劃', next: '確認後結束規劃 session、為規劃成員覆盤，交給下一個階段。' },
  rounds_exhausted: { title: '驗收輪數用完', action: '決定下一步', next: '依你的選擇再給一輪、回到規劃，或停止流程。' },
  check_failed: { title: '完成條件沒通過', action: '處理', next: '退回本階段時，原因與你的意見會送進同一個 session。' },
  no_report: { title: '沒有回報階段結果', action: '處理', next: '提醒它回報、視為完成（照常檢查完成條件），或停止流程。' },
  confirm_replies: { title: '確認 PR 回覆', action: '確認回覆', next: '送出勾選的回覆後回到監聽 PR。' },
  member_missing: { title: '成員已被移除', action: '指定成員', next: '指定成員後開始這個階段。' },
  launch_failed: { title: '啟動失敗', action: '處理', next: '重試會用同一個成員再開一次 session。' },
  watch_failed: { title: '監聽 PR 失敗', action: '處理', next: '重試會重新開始監聽。' },
}

export interface PipelineRowModel {
  taskId: string
  cells: { stage: PipelineStageId; state: StageCellState }[]
  stage: PipelineStageId
  step?: PipelineStep
  /** One line for the 目前 column. */
  status: string
  tone: 'working' | 'waiting' | 'slot' | 'watching' | 'ended' | 'error'
  memberId?: string
  round: number
  maxRounds: number
  /** The one primary action. */
  action: string
}

function currentCell(p: TaskPipeline): StageCellState {
  if (p.phase === 'gate') return 'gate'
  if (p.phase === 'waiting_slot') return 'waiting_slot'
  if (p.phase === 'watching') return 'watching'
  if (p.phase === 'ended') return 'done'
  return 'running'
}

function statusLine(p: TaskPipeline): { status: string; tone: PipelineRowModel['tone'] } {
  const label = STAGE_LABELS[p.stage] + (p.step ? `・${STEP_LABELS[p.step]}` : '')
  if (p.phase === 'ended') {
    const reason = p.ended?.reason
    if (reason === 'merged') return { status: 'PR 已合併，可以完成卡片', tone: 'ended' }
    if (reason === 'closed') return { status: 'PR 已關閉', tone: 'ended' }
    if (reason === 'card_done') return { status: '卡片已完成', tone: 'ended' }
    return { status: '流程完成，等你驗收', tone: 'ended' }
  }
  if (p.phase === 'gate' && p.gate) {
    const error = p.gate.kind === 'launch_failed' || p.gate.kind === 'watch_failed'
    return { status: `等你：${GATE_COPY[p.gate.kind].title}`, tone: error ? 'error' : 'waiting' }
  }
  if (p.phase === 'waiting_slot') return { status: `${label}・等成員空位`, tone: 'slot' }
  if (p.phase === 'watching') return { status: `監聽 PR${p.pr ? ` #${p.pr.number}` : ''}`, tone: 'watching' }
  return { status: `${label}進行中`, tone: 'working' }
}

export function pipelineRow(task: Task): PipelineRowModel | null {
  const p = task.pipeline
  if (!p) return null
  const at = PIPELINE_STAGES.indexOf(p.stage)
  const cells = PIPELINE_STAGES.map((stage, i) => {
    let state: StageCellState
    if (!p.stages.includes(stage)) state = 'skipped'
    else if (p.phase === 'ended') state = i <= at ? 'done' : 'skipped'
    else if (i < at) state = 'done'
    else if (i === at) state = currentCell(p)
    else state = 'pending'
    return { stage, state }
  })
  const { status, tone } = statusLine(p)
  return {
    taskId: task.id,
    cells,
    stage: p.stage,
    step: p.step,
    status,
    tone,
    memberId: stageMemberId(p, p.stage, p.step),
    round: p.round,
    maxRounds: p.maxRounds,
    action: p.phase === 'gate' && p.gate ? GATE_COPY[p.gate.kind].action : '查看',
  }
}

/** Waiting rows first, then the rest in board order (AC-16). */
export function sortPipelineCards(cards: readonly Task[]): Task[] {
  return [...cards].sort((a, b) => Number(pipelineWaiting(b)) - Number(pipelineWaiting(a)))
}

export type TriageDecision = 'fix' | 'wrong' | 'out_of_scope' | 'ask'

export const TRIAGE_LABELS: Record<TriageDecision, string> = {
  fix: '要改',
  wrong: '誤判',
  out_of_scope: '超出範圍',
  ask: '需要你決定',
}

/** One review item of a feedback round, as the triage writes it and the fix fills in. */
export interface FeedbackItem {
  id: number
  kind: 'inline' | 'conversation' | 'review'
  author?: string
  path?: string
  line?: number
  body: string
  decision: TriageDecision
  reason: string
  reply?: string
  commit?: string
}

export type PersonChoice = 'fix' | 'reply' | 'card'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const DECISIONS: readonly TriageDecision[] = ['fix', 'wrong', 'out_of_scope', 'ask']

/** The feedback file of one round, or the reason it cannot be read. */
export function parseFeedback(text: string): { items: FeedbackItem[] } | { error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { error: '分流報告不是合法的 JSON' }
  }
  const list = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.items) ? raw.items : null
  if (!list) return { error: '分流報告要有 items 陣列' }
  const items: FeedbackItem[] = []
  for (const entry of list) {
    if (!isRecord(entry)) return { error: '分流報告的每一項都要是物件' }
    const id = typeof entry.id === 'number' ? entry.id : Number(entry.id)
    if (!Number.isInteger(id)) return { error: '分流報告的每一項都要有 comment id' }
    const decision = entry.decision as TriageDecision
    if (!DECISIONS.includes(decision)) return { error: `comment ${id} 的 decision 要是 ${DECISIONS.join(' / ')}` }
    const kind = entry.kind === 'review' || entry.kind === 'conversation' ? entry.kind : 'inline'
    items.push({
      id,
      kind,
      decision,
      body: typeof entry.body === 'string' ? entry.body : '',
      reason: typeof entry.reason === 'string' ? entry.reason : '',
      ...(typeof entry.author === 'string' ? { author: entry.author } : {}),
      ...(typeof entry.path === 'string' ? { path: entry.path } : {}),
      ...(typeof entry.line === 'number' ? { line: entry.line } : {}),
      ...(typeof entry.reply === 'string' ? { reply: entry.reply } : {}),
      ...(typeof entry.commit === 'string' ? { commit: entry.commit } : {}),
    })
  }
  return { items }
}
