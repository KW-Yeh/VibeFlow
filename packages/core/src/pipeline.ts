/*
 * Stage pipeline rules (docs/features/agent-pipeline/spec.md): the fixed
 * stages, a card's pipeline state, what comes next, and how a pipeline row
 * reads on the Agent page. The renderer bundles this module, so it imports
 * types only; the host engine (pipeline-engine.ts) uses the same functions.
 */
import type { AgentSeat, BoardState, Task } from './store'
import type { AgentCliId } from './agents'
import type { AgentEffort } from './effort'

export const PIPELINE_STAGES = ['plan', 'implement', 'verify', 'pr', 'feedback'] as const
export type CardStageId = (typeof PIPELINE_STAGES)[number]
/** A master card's pipeline (D10): it splits, the host creates the cards, they run, the master checks them together. */
export const MASTER_STAGES = ['split', 'dispatch', 'children', 'integrate'] as const
export type MasterStageId = (typeof MASTER_STAGES)[number]
export type PipelineStageId = CardStageId | MasterStageId

export const STAGE_LABELS: Record<PipelineStageId, string> = {
  plan: '規劃',
  implement: '實作',
  verify: '驗收',
  pr: '開 PR',
  feedback: 'PR 回饋',
  split: '拆分',
  dispatch: '派出子卡',
  children: '等子卡',
  integrate: '整合驗收',
}

/** What a master picks for each of its cards (D11). */
export type ChildTemplate = 'full' | 'implement'
export const CHILD_TEMPLATES: Record<ChildTemplate, { label: string; stages: readonly CardStageId[] }> = {
  full: { label: '完整', stages: ['plan', 'implement', 'verify', 'pr', 'feedback'] },
  implement: { label: '直接實作', stages: ['implement', 'verify', 'pr', 'feedback'] },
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

/**
 * scheduled: 排進今晚, started by 下班派工. waiting_deps: a master's card whose earlier
 * cards have not finished. waiting_children: a master with no session while its cards run.
 */
export type PipelinePhase = 'running' | 'gate' | 'waiting_slot' | 'watching' | 'ended' | 'scheduled' | 'waiting_deps' | 'waiting_children'

export type PipelineGateKind =
  | 'confirm_plan'
  | 'rounds_exhausted'
  | 'check_failed'
  | 'no_report'
  | 'confirm_replies'
  | 'member_missing'
  | 'launch_failed'
  | 'watch_failed'
  | 'flow_updated'
  | 'confirm_split'
  | 'child_dropped'
  | 'integration_failed'
  | 'night_pr'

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
  /** A master's split session adding fix cards after a failed integration check. */
  fixCards?: boolean
  touchedLocked?: { files: string[]; sha?: string }
  decisions?: { id: number; choice: 'fix' | 'reply' }[]
}

/** One card of a master's split, as `split.json` lists it and the host creates it. */
export interface SplitItem {
  key: string
  title: string
  description: string
  projectPath: string
  baseBranch?: string
  branch?: string
  after: string[]
  template: ChildTemplate
}

export interface MasterPipeline {
  /** What every card of the split runs with. */
  child: { config: PipelineStagesConfig; confirmPlan: boolean; maxRounds: number }
  items?: SplitItem[]
  /** Split key → the card the host created for it. */
  childIds?: Record<string, string>
  /** Cards the person chose not to wait for. */
  skipped?: string[]
  /** The split session is adding fix cards after a failed integration check. */
  fixing?: boolean
}

export interface TaskPipeline {
  /** Absent = a repo card's pipeline. */
  kind?: 'master'
  master?: MasterPipeline
  /** A master's card: the template it runs. */
  child?: { template: ChildTemplate }
  /** Confirmations let through while 下班派工 ran (D13): the morning report lists them. */
  autoApproved?: string[]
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
  /** HEAD when the plan stage committed its tests: where a locked file is restored from. */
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
  split: 'split.json',
  integration: 'integration.md',
  verify: (round: number) => `verify-r${round}.md`,
  feedback: (n: number) => `pr-feedback-${n}.json`,
  verifyFeedback: (n: number, round: number) => `pr-verify-${n}-r${round}.md`,
} as const

/** A repo card's stage id (what 流程派工 sends). */
export function isPipelineStage(value: unknown): value is CardStageId {
  return typeof value === 'string' && (PIPELINE_STAGES as readonly string[]).includes(value)
}

export function isChildTemplate(value: unknown): value is ChildTemplate {
  return value === 'full' || value === 'implement'
}

export function stageOrder(p: Pick<TaskPipeline, 'kind'>): readonly PipelineStageId[] {
  return p.kind === 'master' ? MASTER_STAGES : PIPELINE_STAGES
}

/** The enabled stages in their fixed order; implement is always on (D4). */
export function normalizeStages(stages: readonly PipelineStageId[]): CardStageId[] {
  const on = new Set<string>([...stages, 'implement'])
  if (!on.has('pr')) on.delete('feedback')
  return PIPELINE_STAGES.filter((s) => on.has(s))
}

export function nextStage(pipeline: Pick<TaskPipeline, 'stages' | 'kind'>, after: PipelineStageId): PipelineStageId | null {
  const order = stageOrder(pipeline)
  const at = order.indexOf(after)
  return pipeline.stages.find((s) => order.indexOf(s) > at) ?? null
}

/**
 * A pipeline written by an older version, read as this one (AC-19): the
 * acceptance-test stage became part of planning (D9). A card standing in it
 * waits for the person at `flow_updated`.
 */
export function migratePipeline(p: TaskPipeline): TaskPipeline {
  const legacy = p.stages as string[]
  if (!legacy.includes('tests') && (p.stage as string) !== 'tests') return p
  const stages = p.stages.filter((s) => (s as string) !== 'tests')
  if ((p.stage as string) !== 'tests') return { ...p, stages }
  return { ...p, stages, phase: 'gate', gate: { kind: 'flow_updated', at: p.gate?.at ?? p.stageStartedAt ?? 0, reason: '驗收測試已併入規劃。這張卡停在舊的驗收測試階段。' }, reported: undefined }
}

/**
 * Who runs a stage: its own member; PR feedback sorts with its member (the
 * verify member when none is set) and fixes and catches up with the implement member.
 */
export function stageMemberId(pipeline: Pick<TaskPipeline, 'config'>, stage: PipelineStageId, step?: PipelineStep): string | undefined {
  if (stage === 'dispatch' || stage === 'children') return undefined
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
  const list = stages.some((s) => (MASTER_STAGES as readonly string[]).includes(s)) ? stages.filter((s) => s === 'split' || s === 'integrate') : normalizeStages(stages)
  for (const stage of list) {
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

/**
 * Why a Backlog card cannot start a pipeline, or null. A master may (D10); a
 * master's own card is started by its master's pipeline, never by hand.
 */
export function pipelineStartProblem(board: BoardState, taskId: string): string | null {
  const task = board.backlog.find((t) => t.id === taskId)
  if (!task) return '這張卡片已經不在待辦'
  if (task.role === 'skin') return '造型卡不能走階段流程'
  if (task.masterId) return '這張卡片由它的 master 啟動'
  if (task.pipeline) return '這張卡片已經在走階段流程'
  if (task.role === 'master') return null
  if (task.noBranch || task.inPlace) return '階段流程需要卡片有自己的 git branch'
  const done = new Set(board.done.map((t) => t.id))
  if ((task.after ?? []).some((id) => !done.has(id))) return '這張卡片的前置卡片還沒完成'
  return null
}

/** A master's cards and where each stands, for its row and its integration check. */
export interface MasterProgress {
  total: number
  /** PR opened or pipeline over: what integration waits for. */
  ready: number
  waiting: number
  /** Cards whose pipeline was stopped or that left the board, not yet skipped. */
  dropped: string[]
}

/** A card of a master counts as ready for integration once its PR is open, or its pipeline is over. */
export function childReady(child: Task | undefined): boolean {
  const p = child?.pipeline
  if (!p) return false
  if (p.phase === 'ended') return true
  if (p.gate?.kind === 'night_pr') return true
  return p.stage === 'feedback'
}

export function masterProgress(master: Task, board: BoardState): MasterProgress {
  const ids = Object.values(master.pipeline?.master?.childIds ?? {})
  const skipped = new Set(master.pipeline?.master?.skipped ?? [])
  const all = [...board.backlog, ...board.in_progress, ...board.done]
  const byId = new Map(all.map((t) => [t.id, t]))
  let ready = 0
  let waiting = 0
  const dropped: string[] = []
  for (const id of ids) {
    if (skipped.has(id)) continue
    const child = byId.get(id)
    if (childReady(child)) ready += 1
    else if (!child?.pipeline) dropped.push(id)
    if (child?.pipeline?.phase === 'gate') waiting += 1
  }
  return { total: ids.length - [...skipped].filter((id) => ids.includes(id)).length, ready, waiting, dropped }
}

/**
 * Whether a master's card may start: each card it waits on has finished its
 * pipeline, or — in another repo — has opened its PR. In the same repo the
 * branch is cut from the base, so an earlier card counts only once merged.
 */
export function childDepsDone(child: Task, board: BoardState, skipped: readonly string[] = []): boolean {
  const all = [...board.backlog, ...board.in_progress, ...board.done]
  const byId = new Map(all.map((t) => [t.id, t]))
  return (child.after ?? []).every((id) => {
    if (skipped.includes(id)) return true
    const before = byId.get(id)
    if (!before) return true
    if (board.done.some((t) => t.id === id)) return true
    const p = before.pipeline
    if (!p) return false
    if (p.phase === 'ended') return true
    if (before.projectPath === child.projectPath) return false
    return childReady(before)
  })
}

/** `split.json` as the master's split session wrote it, or why it cannot be used. */
export function parseSplit(text: string): { items: SplitItem[] } | { error: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { error: 'split.json 不是合法的 JSON' }
  }
  const list = Array.isArray(raw) ? raw : isRecord(raw) && Array.isArray(raw.cards) ? raw.cards : null
  if (!list) return { error: 'split.json 要有 cards 陣列' }
  if (!list.length) return { error: 'split.json 沒有任何卡片' }
  const items: SplitItem[] = []
  const keys = new Set<string>()
  for (const [i, entry] of list.entries()) {
    const at = `第 ${i + 1} 張卡`
    if (!isRecord(entry)) return { error: `${at}要是物件` }
    const key = typeof entry.key === 'string' ? entry.key.trim() : ''
    if (!key) return { error: `${at}沒有 key` }
    if (keys.has(key)) return { error: `key「${key}」重複` }
    keys.add(key)
    const title = typeof entry.title === 'string' ? entry.title.trim() : ''
    if (!title) return { error: `「${key}」沒有標題` }
    const projectPath = typeof entry.project === 'string' ? entry.project.trim() : ''
    if (!projectPath || !(projectPath.startsWith('/') || /^[A-Za-z]:[\\/]/.test(projectPath))) return { error: `「${key}」的 project 要是專案的絕對路徑` }
    const template = entry.template ?? 'full'
    if (!isChildTemplate(template)) return { error: `「${key}」的 template 要是 full 或 implement` }
    const after = entry.after === undefined ? [] : entry.after
    if (!Array.isArray(after) || !after.every((a) => typeof a === 'string')) return { error: `「${key}」的 after 要是 key 的陣列` }
    const branch = typeof entry.branch === 'string' && entry.branch.trim() ? entry.branch.trim() : undefined
    const baseBranch = typeof entry.baseBranch === 'string' && entry.baseBranch.trim() ? entry.baseBranch.trim() : undefined
    items.push({
      key,
      title: title.slice(0, 200),
      description: typeof entry.description === 'string' ? entry.description : '',
      projectPath,
      ...(baseBranch ? { baseBranch } : {}),
      ...(branch ? { branch } : {}),
      after: [...new Set(after as string[])],
      template,
    })
  }
  for (const item of items) {
    const unknown = item.after.find((a) => !keys.has(a))
    if (unknown) return { error: `「${item.key}」的 after 指向不存在的「${unknown}」` }
    if (item.after.includes(item.key)) return { error: `「${item.key}」不能等自己` }
  }
  const order = splitOrder(items)
  if (!order) return { error: 'after 有循環' }
  const branches = new Map<string, string>()
  for (const item of items) {
    if (!item.branch) continue
    const id = `${item.projectPath}\n${item.branch}`
    const other = branches.get(id)
    if (other) return { error: `「${other}」與「${item.key}」在同一個專案用了同一個 branch ${item.branch}` }
    branches.set(id, item.key)
  }
  return { items: order }
}

/** Items in an order where each comes after the ones it waits on, or null on a cycle. */
export function splitOrder(items: readonly SplitItem[]): SplitItem[] | null {
  const byKey = new Map(items.map((i) => [i.key, i]))
  const out: SplitItem[] = []
  const state = new Map<string, 'visiting' | 'done'>()
  const visit = (item: SplitItem): boolean => {
    const s = state.get(item.key)
    if (s === 'done') return true
    if (s === 'visiting') return false
    state.set(item.key, 'visiting')
    for (const a of item.after) {
      const dep = byKey.get(a)
      if (dep && !visit(dep)) return false
    }
    state.set(item.key, 'done')
    out.push(item)
    return true
  }
  for (const item of items) if (!visit(item)) return null
  return out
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
  flow_updated: { title: '流程已更新', action: '處理', next: '驗收測試已併入規劃：繼續會把這段 commit 的測試鎖定，交給實作。' },
  confirm_split: { title: '確認拆分', action: '確認拆分', next: '確認後系統建出子卡，各自照流程範本開始。' },
  child_dropped: { title: '有子卡離開流程', action: '處理', next: '重新派這張，或不等它直接進整合驗收。' },
  integration_failed: { title: '整合驗收沒有通過', action: '決定下一步', next: '開修正卡會讓拆分成員加上修正卡，建好後回到等子卡。' },
  night_pr: { title: 'PR 已開（夜班）', action: '開始監聽 PR', next: '開始監聽後，PR 的 review comment 照常分流、修正、等你確認回覆。' },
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

function statusLine(p: TaskPipeline, master?: MasterProgress): { status: string; tone: PipelineRowModel['tone'] } {
  const label = STAGE_LABELS[p.stage] + (p.step ? `・${STEP_LABELS[p.step]}` : '')
  if (p.phase === 'scheduled') return { status: '排進今晚', tone: 'slot' }
  if (p.phase === 'waiting_deps') return { status: '等前置子卡', tone: 'slot' }
  if (p.phase === 'waiting_children' && master) {
    return { status: `子卡 ${master.ready} / ${master.total} 已開 PR${master.waiting ? `・${master.waiting} 張等你` : ''}`, tone: master.waiting ? 'waiting' : 'working' }
  }
  if (p.phase === 'ended') {
    const reason = p.ended?.reason
    if (reason === 'merged') return { status: 'PR 已合併，可以完成卡片', tone: 'ended' }
    if (reason === 'closed') return { status: 'PR 已關閉', tone: 'ended' }
    if (reason === 'card_done') return { status: '卡片已完成', tone: 'ended' }
    if (p.kind === 'master') return { status: '整合驗收通過', tone: 'ended' }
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

/**
 * wrapping: the stage reported done and ended its turn; the host checks it before moving on.
 * waiting_slot: the next stage's member has no free slot.
 * starting: the next stage's session is starting and its agent has not done anything yet.
 */
export type PipelineHandoffStep = 'wrapping' | 'waiting_slot' | 'starting'

export interface PipelineHandoff {
  step: PipelineHandoffStep
  /** The stage handing over; absent when the first session has not run yet. */
  from?: string
  /** The stage taking over; absent while wrapping, since the host has not decided yet. */
  to?: string
  memberId?: string
  /** Epoch ms this step began. */
  since: number
}

export const HANDOFF_STEP_LABELS: Record<PipelineHandoffStep, string> = {
  wrapping: '整理交接',
  waiting_slot: '等成員空位',
  starting: '啟動新 agent',
}

function runLabel(run: Pick<PipelineRun, 'stage' | 'step'>): string {
  return STAGE_LABELS[run.stage] + (run.step ? `・${STEP_LABELS[run.step]}` : '')
}

/**
 * The gap between two pipeline sessions of a card in progress, derived from
 * its pipeline and the agent's latest activity; null outside a hand-off.
 */
export function pipelineHandoff(
  task: Pick<Task, 'pipeline'>,
  activity: { state: string; waitingFor?: string; background?: number; at?: number } | null | undefined
): PipelineHandoff | null {
  const p = task.pipeline
  if (!p || p.history.length === 0) return null
  const current = { stage: p.stage, step: p.step }
  const last = p.history[p.history.length - 1]
  const memberId = stageMemberId(p, p.stage, p.step)
  if (p.phase === 'waiting_slot') {
    return { step: 'waiting_slot', from: runLabel(last), to: runLabel(current), memberId, since: last.endedAt ?? p.stageStartedAt }
  }
  if (p.phase !== 'running') return null
  const freshActivity = activity && activity.state !== 'unknown' && (activity.at ?? 0) > p.stageStartedAt
  if (p.reported) {
    const turnEnded = freshActivity && activity.state === 'waiting' && activity.waitingFor === 'input' && !activity.background
    return turnEnded ? { step: 'wrapping', from: runLabel(current), since: activity.at ?? p.reported.at } : null
  }
  if (p.history.length < 2 || last.endedAt || freshActivity) return null
  return { step: 'starting', from: runLabel(p.history[p.history.length - 2]), to: runLabel(current), memberId, since: p.stageStartedAt }
}

export function pipelineRow(task: Task, board?: BoardState): PipelineRowModel | null {
  const p = task.pipeline
  if (!p) return null
  const order = stageOrder(p)
  const at = order.indexOf(p.stage)
  const cells = order.map((stage, i) => {
    let state: StageCellState
    if (!p.stages.includes(stage)) state = 'skipped'
    else if (p.phase === 'ended') state = i <= at ? 'done' : 'skipped'
    else if (i < at) state = 'done'
    else if (i === at) state = p.phase === 'scheduled' || p.phase === 'waiting_deps' ? 'waiting_slot' : currentCell(p)
    else state = 'pending'
    return { stage, state }
  })
  const { status, tone } = statusLine(p, p.kind === 'master' && board ? masterProgress(task, board) : undefined)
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
