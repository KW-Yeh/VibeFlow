/*
 * Moves stage pipeline cards along (docs/features/agent-pipeline/spec.md): a
 * stage's session reports, its turn ends, the host checks the stage's
 * conditions and hands the card to the next member, or opens a gate and waits
 * for a person. Every dependency comes in through `PipelineDeps`, so service.ts
 * only wires it up.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { Activity } from './progress'
import type { AgentSeat, BoardState, Task } from './store'
import type { ColumnId } from './store'
import type { PrStatus } from './git'
import { runGit } from './git'
import {
  CHILD_TEMPLATES,
  GATE_COPY,
  STAGE_LABELS,
  MASTER_STAGES,
  PIPELINE_FILES,
  childDepsDone,
  clampRounds,
  masterProgress,
  migratePipeline,
  nextStage,
  normalizeStages,
  parseFeedback,
  parseSplit,
  splitOrder,
  stageConfig,
  stageMemberId,
  type ChildTemplate,
  type FeedbackItem,
  type MasterPipeline,
  type SplitItem,
  type PersonChoice,
  type PipelineGate,
  type PipelineGateKind,
  type PipelineLaunchExtras,
  type PipelineRun,
  type PipelineStageId,
  type PipelineStagesConfig,
  type PipelineStep,
  type PipelineVerdict,
  type TaskPipeline,
} from './pipeline'
import { headSha, lockedDrift, planProblem, readArtifactText, stageGitFacts } from './pipeline-checks'
import { stageBrief } from './pipeline-brief'
import type { PrWatchEvent, PrWatcher, ReviewReply } from './pr-watcher'

export interface PipelineDeps {
  now(): number
  findTask(taskId: string): Task | undefined
  columnOf(taskId: string): ColumnId | null
  board(): BoardState
  seats(): AgentSeat[]
  updateTask(taskId: string, patch: Partial<Task>): void
  changed(): void
  /** Whether the member can take one more card now (this card not counted). */
  slotFree(seat: AgentSeat, taskId: string): boolean
  reserve(seatId: string): () => void
  startFromBacklog(taskId: string, brief: string): Promise<void>
  continueWith(taskId: string, brief: string): Promise<void>
  stopSession(taskId: string): Promise<void>
  sessionAlive(taskId: string): Promise<boolean>
  /** The card's latest activity, for a turn end that arrived while the card was busy. */
  activity(taskId: string): Activity | null
  deliver(taskId: string, text: string): Promise<void>
  runTranscripts(task: Task): string[]
  artifactsDir(task: Task): string | undefined
  prStatus(worktree: string): Promise<PrStatus | null>
  watcher: PrWatcher
  watchStateFile(taskId: string): string
  fetchPending(worktree: string, pr: number): Promise<string>
  postReplies(worktree: string, pr: number, rows: ReviewReply[]): Promise<void>
  createCard(from: Task, title: string, description: string): Promise<void>
  retro(memberId: string, taskId: string, runEntryId: string): void
  /** 下班派工 sent this card (or its master) in the batch still open. */
  isNight(taskId: string): boolean
  /** 下班派工 is on: a card that becomes startable goes out with it. */
  nightRunning(): boolean
  /** The card's status tag (night shift): ready, running, needs_review, pr_opened. */
  markStatus(taskId: string, status: 'ready' | 'running' | 'needs_review' | 'pr_opened', reason: string): void
  /** Why a split cannot be created (repos, branches), or null. */
  checkSplit(master: Task, items: SplitItem[]): Promise<string | null>
  /** Create one card of a split; returns its id. */
  createChild(master: Task, item: SplitItem, after: string[]): Promise<string>
}

export class PipelineError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

const SESSION_GATES: readonly PipelineGateKind[] = ['confirm_plan', 'confirm_split', 'check_failed', 'no_report', 'rounds_exhausted', 'confirm_replies']

export type GateAction =
  | 'approve' | 'revise' | 'retry_stage' | 'force' | 'remind' | 'treat_done'
  | 'more_round' | 'replan' | 'assign' | 'retry' | 'stop'
  | 'continue' | 'redispatch' | 'skip' | 'fix_cards' | 'finish' | 'start_watch'

const ACTIONS: Record<PipelineGateKind, readonly GateAction[]> = {
  confirm_plan: ['approve', 'revise', 'stop'],
  rounds_exhausted: ['more_round', 'replan', 'stop'],
  check_failed: ['retry_stage', 'force', 'stop'],
  no_report: ['remind', 'treat_done', 'stop'],
  confirm_replies: ['stop'],
  member_missing: ['assign', 'stop'],
  launch_failed: ['retry', 'stop'],
  watch_failed: ['retry', 'stop'],
  flow_updated: ['continue', 'stop'],
  confirm_split: ['approve', 'revise', 'stop'],
  child_dropped: ['redispatch', 'skip', 'stop'],
  integration_failed: ['fix_cards', 'finish', 'stop'],
  night_pr: ['start_watch', 'stop'],
}

export interface StartInput {
  taskId: string
  stages: PipelineStageId[]
  config: PipelineStagesConfig
  /** A master: confirm the split; a repo card: confirm the plan. */
  confirmPlan: boolean
  maxRounds?: number
  /** A master card (D10): what its cards run with. */
  child?: MasterPipeline['child']
  /** 今晚派工 (D13): wait for 下班派工 instead of starting now. */
  tonight?: boolean
}

export interface DecideInput {
  taskId: string
  gateAt: number
  action: GateAction
  note?: string
  memberId?: string
  /** confirm_split: a template per split key, as the person changed them. */
  templates?: Record<string, ChildTemplate>
}

export interface RepliesInput {
  taskId: string
  gateAt: number
  /** Per item: the reply text and whether it goes out. */
  replies: { id: number; body: string; send: boolean }[]
  /** Items marked 需要你決定: what the person chose. */
  decisions: Record<number, PersonChoice>
}

const CLIP = 4000
function clip(text: string): string {
  return text.length > CLIP ? `${text.slice(0, CLIP)}…` : text
}

export function createPipelineEngine(deps: PipelineDeps) {
  const busy = new Set<string>()

  function pipelineOf(taskId: string): TaskPipeline | undefined {
    return deps.findTask(taskId)?.pipeline
  }

  /** Read-modify-write of a card's pipeline in one synchronous step. */
  function patch(taskId: string, fn: (p: TaskPipeline) => TaskPipeline, extra: Partial<Task> = {}): TaskPipeline | undefined {
    const p = pipelineOf(taskId)
    if (!p) return undefined
    const next = fn(p)
    deps.updateTask(taskId, { ...extra, pipeline: next })
    return next
  }

  function patchRun(taskId: string, runId: string, fn: (r: PipelineRun) => PipelineRun): void {
    patch(taskId, (p) => ({ ...p, history: p.history.map((r) => (r.id === runId ? fn(r) : r)) }))
  }

  function currentRun(p: TaskPipeline): PipelineRun | undefined {
    const last = p.history[p.history.length - 1]
    return last && !last.endedAt ? last : undefined
  }

  function openGate(taskId: string, kind: PipelineGateKind, reason?: string, files?: string[]): void {
    const gate: PipelineGate = { kind, at: deps.now(), ...(reason ? { reason } : {}), ...(files?.length ? { files } : {}) }
    patch(taskId, (p) => ({ ...p, phase: 'gate', gate, reported: undefined }))
    if (kind !== 'night_pr' && deps.isNight(taskId)) deps.markStatus(taskId, 'needs_review', `流程停在「${GATE_COPY[kind].title}」${reason ? `：${reason}` : ''}`)
    deps.changed()
  }

  /** At night a confirmation counts as given (D13); the morning report lists it. */
  function autoApprove(taskId: string, kind: PipelineGateKind): void {
    patch(taskId, (q) => ({ ...q, autoApproved: [...(q.autoApproved ?? []), GATE_COPY[kind].title] }))
  }

  function masterOf(task: Task): Task | undefined {
    return task.masterId ? deps.findTask(task.masterId) : undefined
  }

  function nightFor(task: Task): boolean {
    const master = masterOf(task)
    return deps.isNight(task.id) || Boolean(master && deps.isNight(master.id))
  }

  function restoreFields(p: TaskPipeline): Partial<Task> {
    return { agentId: p.cardDefaults.agentId, agentCli: p.cardDefaults.agentCli, model: p.cardDefaults.model, effort: p.cardDefaults.effort }
  }

  function queueRetro(taskId: string, run: PipelineRun): void {
    if (!run.memberId || run.retroDeferred || run.retro || !run.transcripts?.length) return
    if (!deps.seats().some((s) => s.id === run.memberId)) return
    deps.retro(run.memberId, taskId, run.id)
  }

  /** Close the session's run: what it produced, its transcripts for the retro, and the retro itself unless held. */
  async function endRun(
    taskId: string,
    result: NonNullable<PipelineRun['result']>,
    opts: { verdict?: PipelineVerdict; reports?: string[]; signals?: string[]; deferRetro?: boolean } = {}
  ): Promise<void> {
    const task = deps.findTask(taskId)
    const p = task?.pipeline
    const run = p && currentRun(p)
    if (!task || !p || !run) return
    const transcripts = run.launchedAt && run.launchedAt === task.launchedAt ? deps.runTranscripts(task) : []
    const commits = task.worktreePath && p.stageStartSha
      ? await runGit(task.worktreePath, ['rev-list', '--count', `${p.stageStartSha}..HEAD`]).then((n) => Number.parseInt(n, 10) || 0, () => undefined)
      : undefined
    const ended: PipelineRun = {
      ...run,
      endedAt: deps.now(),
      result,
      ...(opts.verdict ? { verdict: opts.verdict } : {}),
      ...(opts.reports?.length ? { reports: opts.reports } : {}),
      ...(commits !== undefined ? { commits } : {}),
      ...(transcripts.length ? { transcripts } : {}),
      ...(opts.signals?.length ? { signals: [...(run.signals ?? []), ...opts.signals] } : {}),
      ...(opts.deferRetro ? { retroDeferred: true } : {}),
    }
    patchRun(taskId, run.id, () => ended)
    queueRetro(taskId, ended)
  }

  /** Let the held retros of earlier runs go, with what the later run found. */
  function releaseDeferred(taskId: string, match: (r: PipelineRun) => boolean, signals: (r: PipelineRun) => string[]): void {
    const p = pipelineOf(taskId)
    if (!p) return
    for (const run of p.history.filter((r) => r.retroDeferred && match(r))) {
      const extra = signals(run)
      const next: PipelineRun = { ...run, retroDeferred: undefined, ...(extra.length ? { signals: [...(run.signals ?? []), ...extra] } : {}) }
      patchRun(taskId, run.id, () => next)
      queueRetro(taskId, next)
    }
  }

  function childrenOf(p: TaskPipeline) {
    const ids = p.master?.childIds ?? {}
    return (p.master?.items ?? []).filter((i) => ids[i.key]).map((item) => {
      const child = deps.findTask(ids[item.key])
      return {
        key: item.key,
        title: child?.title ?? item.title,
        projectPath: child?.projectPath ?? item.projectPath,
        ...(child?.branch ? { branch: child.branch } : {}),
        ...(child?.worktreePath ? { worktreePath: child.worktreePath } : {}),
        ...(child && deps.artifactsDir(child) ? { artifactsDir: deps.artifactsDir(child) } : {}),
        ...(child?.pipeline?.pr?.url ? { pr: child.pipeline.pr.url } : child?.pipeline?.pr ? { pr: `#${child.pipeline.pr.number}` } : {}),
        template: CHILD_TEMPLATES[item.template].label,
      }
    })
  }

  function briefFor(task: Task, p: TaskPipeline, stage: PipelineStageId, step: PipelineStep | undefined, extras: PipelineLaunchExtras, pending?: string): string {
    return stageBrief({
      projects: task.projects,
      fixCards: extras.fixCards,
      ...(stage === 'integrate' ? { children: childrenOf(p) } : {}),
      night: nightFor(task),
      title: task.title,
      description: task.description,
      stage,
      step,
      round: p.round,
      maxRounds: p.maxRounds,
      artifactsDir: deps.artifactsDir(task) ?? '"$VIBEFLOW_ARTIFACTS_DIR"',
      baseBranch: task.baseBranch ?? 'main',
      stages: p.stages,
      locked: p.locked,
      note: extras.note,
      failedReport: extras.failedReport,
      touchedLocked: extras.touchedLocked,
      decisions: extras.decisions,
      pr: p.pr,
      feedback: p.feedback,
      pending,
    })
  }

  /**
   * Start a stage's session with its member, or park the card until the member
   * has a slot. The previous run must already be ended.
   */
  async function launch(taskId: string, stage: PipelineStageId, step: PipelineStep | undefined, extras: PipelineLaunchExtras = {}): Promise<void> {
    const task = deps.findTask(taskId)
    const p = task?.pipeline
    if (!task || !p) return
    const memberId = stageMemberId(p, stage, step)
    const seat = deps.seats().find((s) => s.id === memberId)
    const column = deps.columnOf(taskId)
    if (!seat) {
      patch(taskId, (q) => ({ ...q, stage, step, queued: extras }))
      openGate(taskId, 'member_missing', memberId ? '這個階段的成員已被移除' : '這個階段沒有指定成員')
      return
    }
    if (!deps.slotFree(seat, taskId)) {
      if (column === 'in_progress' && (await deps.sessionAlive(taskId))) await deps.stopSession(taskId)
      patch(taskId, (q) => ({ ...q, stage, step, phase: 'waiting_slot', gate: undefined, reported: undefined, queued: extras }), column === 'in_progress' ? { agentId: undefined } : {})
      deps.changed()
      return
    }
    const release = deps.reserve(seat.id)
    try {
      let pending: string | undefined
      if (stage === 'feedback' && (step ?? 'triage') === 'triage' && task.worktreePath && p.pr) {
        pending = await deps.fetchPending(task.worktreePath, p.pr.number).catch((err: Error) => `（取得 review 清單失敗：${err.message}）`)
      }
      const cfg = stageConfig(p, stage, step)
      const agentCli = cfg.agentCli ?? p.cardDefaults.agentCli
      const cliChanged = (agentCli ?? 'claude') !== (task.agentCli ?? 'claude')
      const model = cfg.model ?? ((cfg.agentCli && cfg.agentCli !== p.cardDefaults.agentCli) ? undefined : p.cardDefaults.model)
      const repo = p.kind !== 'master'
      const startSha = repo && task.worktreePath && column === 'in_progress' ? await headSha(task.worktreePath) : undefined
      const run: PipelineRun = { id: randomUUID().slice(0, 8), stage, ...(step ? { step } : {}), round: p.round, memberId: seat.id, startedAt: deps.now() }
      const fresh = deps.findTask(taskId)?.pipeline ?? p
      const next = patch(taskId, (q) => ({
        ...q,
        stage,
        step,
        phase: 'running',
        gate: undefined,
        reported: undefined,
        queued: undefined,
        stageStartedAt: run.startedAt,
        stageStartSha: startSha,
        history: [...q.history, run],
      }), { agentId: seat.id, agentCli, model, effort: cfg.effort ?? p.cardDefaults.effort, ...(cliChanged ? { jevRoute: undefined } : {}) })
      if (deps.isNight(taskId)) deps.markStatus(taskId, 'running', `流程：${STAGE_LABELS[stage]}`)
      deps.changed()
      const brief = briefFor(deps.findTask(taskId) ?? task, next ?? fresh, stage, step, extras, pending)
      try {
        const launching = column === 'backlog' ? deps.startFromBacklog(taskId, brief) : deps.continueWith(taskId, brief)
        // From here the card is In Progress under this member and counts against the slot by itself.
        release()
        await launching
      } catch (err) {
        patchRun(taskId, run.id, (r) => ({ ...r, endedAt: deps.now(), result: 'stopped' }))
        patch(taskId, (q) => ({ ...q, queued: extras }))
        openGate(taskId, 'launch_failed', (err as Error).message.slice(0, 500))
        return
      }
      const started = deps.findTask(taskId)
      const sha = startSha ?? (repo && started?.worktreePath ? await headSha(started.worktreePath) : undefined)
      patch(taskId, (q) => ({ ...q, ...(sha ? { stageStartSha: sha } : {}) }))
      patchRun(taskId, run.id, (r) => ({ ...r, launchedAt: deps.findTask(taskId)?.launchedAt }))
      deps.changed()
    } finally {
      release()
    }
  }

  async function watch(taskId: string): Promise<void> {
    const task = deps.findTask(taskId)
    const p = task?.pipeline
    if (!task || !p) return
    if (!p.pr || !task.worktreePath) {
      openGate(taskId, 'watch_failed', '找不到這張卡的 PR')
      return
    }
    if (await deps.sessionAlive(taskId)) await deps.stopSession(taskId)
    patch(taskId, (q) => ({ ...q, stage: 'feedback', step: undefined, phase: 'watching', gate: undefined, reported: undefined }), { agentId: undefined })
    deps.changed()
    startWatcher(taskId)
  }

  function startWatcher(taskId: string): void {
    const task = deps.findTask(taskId)
    const p = task?.pipeline
    if (!task?.worktreePath || !p?.pr) return
    deps.watcher.start(taskId, { cwd: task.worktreePath, pr: p.pr.number, stateFile: deps.watchStateFile(taskId) }, (event) => {
      void onPrEvent(taskId, event)
    })
  }

  function end(taskId: string, reason: NonNullable<TaskPipeline['ended']>['reason']): void {
    deps.watcher.stop(taskId)
    const p = pipelineOf(taskId)
    if (!p) return
    patch(taskId, (q) => ({ ...q, phase: 'ended', gate: undefined, reported: undefined, queued: undefined, ended: { reason, at: deps.now() } }), restoreFields(p))
    deps.changed()
  }

  async function advance(taskId: string, from: PipelineStageId, extras: PipelineLaunchExtras = {}): Promise<void> {
    const p = pipelineOf(taskId)
    if (!p) return
    const next = nextStage(p, from)
    if (!next) {
      end(taskId, 'completed')
      return
    }
    if (next === 'feedback') {
      const task = deps.findTask(taskId)
      if (task && nightFor(task)) {
        if (await deps.sessionAlive(taskId)) await deps.stopSession(taskId)
        patch(taskId, (q) => ({ ...q, stage: 'feedback', step: undefined }), { agentId: undefined })
        openGate(taskId, 'night_pr', p.pr ? `PR #${p.pr.number}` : undefined)
        deps.markStatus(taskId, 'pr_opened', p.pr?.url ?? 'PR 已開，早上開始監聽')
        return
      }
      await watch(taskId)
      return
    }
    await launch(taskId, next, undefined, extras)
  }

  function verifyReportName(p: TaskPipeline): string {
    return p.step === 'reverify' ? PIPELINE_FILES.verifyFeedback(p.feedback, p.round) : PIPELINE_FILES.verify(p.round)
  }

  /** The stage reported and its turn ended: check its conditions and move on. */
  async function complete(taskId: string, force = false): Promise<void> {
    const task = deps.findTask(taskId)
    const p = task?.pipeline
    const worktree = task?.worktreePath
    if (!task || !p || !worktree) return
    const dir = deps.artifactsDir(task)
    const facts = p.kind === 'master' ? { commits: 0, changed: [], dirty: [], unpushed: null } : await stageGitFacts(worktree, p.stageStartSha)
    const locked = new Set(p.locked ?? [])
    const fail = (reason: string, files?: string[]) => (force ? false : (openGate(taskId, 'check_failed', reason, files), true))

    if (p.stage === 'plan') {
      const problem = planProblem(dir)
      if (problem && fail(problem)) return
      if (facts.dirty.length && fail('worktree 還有沒 commit 的變更', facts.dirty)) return
      await lockTests(taskId, worktree, facts)
      if (p.confirmPlan && !force) {
        if (!nightFor(task)) {
          openGate(taskId, 'confirm_plan')
          return
        }
        autoApprove(taskId, 'confirm_plan')
      }
      await endRun(taskId, 'passed', { reports: [PIPELINE_FILES.spec, PIPELINE_FILES.plan, PIPELINE_FILES.tests] })
      await advance(taskId, 'plan')
      return
    }

    if (p.stage === 'split') {
      await completeSplit(task, p, dir, fail, force)
      return
    }

    if (p.stage === 'integrate') {
      const verdict = p.reported?.verdict ?? (force ? 'pass' : undefined)
      if (!verdict && fail('整合驗收要用 --verdict pass|fail 回報')) return
      const text = readArtifactText(dir, PIPELINE_FILES.integration)
      if (text === null && fail(`Artifacts 缺少 ${PIPELINE_FILES.integration}`)) return
      const passed = verdict !== 'fail'
      await endRun(taskId, passed ? 'passed' : 'failed', { verdict: verdict ?? 'pass', reports: text !== null ? [PIPELINE_FILES.integration] : [] })
      if (passed) end(taskId, 'completed')
      else openGate(taskId, 'integration_failed', '整合驗收判定沒有通過')
      return
    }

    const fixing = p.stage === 'implement' || (p.stage === 'feedback' && p.step === 'fix')
    if (fixing) {
      const touched = await lockedDrift(worktree, p.lockedSha, p.locked)
      if (touched.length && !force) {
        await endRun(taskId, 'returned', { signals: [`動到了鎖定檔案：${touched.join('、')}`] })
        if (p.round >= p.maxRounds) {
          openGate(taskId, 'rounds_exhausted', `第 ${p.round} 輪動到了鎖定檔案`, touched)
          return
        }
        patch(taskId, (q) => ({ ...q, round: q.round + 1 }))
        await launch(taskId, p.stage, p.step, { touchedLocked: { files: touched, sha: p.lockedSha } })
        return
      }
      if (facts.commits === 0 && fail('這個階段沒有 commit')) return
      if (facts.dirty.length && fail('worktree 還有沒 commit 的變更', facts.dirty)) return
      if (p.step === 'fix' && facts.unpushed !== 0 && fail('修正還沒 push')) return
      const verifyNext = p.stages.includes('verify')
      await endRun(taskId, 'passed', { deferRetro: verifyNext || p.step === 'fix' })
      if (p.step === 'fix') {
        if (verifyNext) await launch(taskId, 'feedback', 'reverify')
        else openGate(taskId, 'confirm_replies')
        return
      }
      if (verifyNext) await launch(taskId, 'verify', undefined)
      else await advance(taskId, 'verify')
      return
    }

    const verifying = p.stage === 'verify' || (p.stage === 'feedback' && p.step === 'reverify')
    if (verifying) {
      const verdict = p.reported?.verdict ?? (force ? 'pass' : undefined)
      if (!verdict && fail('驗收要用 --verdict pass|fail 回報')) return
      const report = verifyReportName(p)
      const text = readArtifactText(dir, report)
      if (text === null && fail(`Artifacts 缺少驗收報告 ${report}`)) return
      const outside = facts.changed.filter((f) => !locked.has(f))
      if (outside.length && fail('驗收改到了鎖定檔案以外的檔案', outside)) return
      const passed = verdict !== 'fail'
      if (facts.changed.length) {
        const sha = await headSha(worktree)
        if (sha) patch(taskId, (q) => ({ ...q, lockedSha: sha }))
      }
      await endRun(taskId, passed ? 'passed' : 'failed', { verdict: verdict ?? 'pass', reports: text !== null ? [report] : [] })
      const fixStage = p.stage === 'verify' ? 'implement' : 'feedback'
      releaseDeferred(
        taskId,
        (r) => r.stage === fixStage && (p.stage === 'verify' || r.step === 'fix'),
        () => (passed ? [] : [`驗收沒有通過（${report}）：\n${clip(text ?? '')}`])
      )
      if (passed) {
        if (p.step === 'reverify') openGate(taskId, 'confirm_replies')
        else await advance(taskId, 'verify')
        return
      }
      if (p.round >= p.maxRounds) {
        openGate(taskId, 'rounds_exhausted', `第 ${p.round} 輪驗收沒有通過`)
        return
      }
      patch(taskId, (q) => ({ ...q, round: q.round + 1 }))
      await launch(taskId, p.stage === 'verify' ? 'implement' : 'feedback', p.stage === 'verify' ? undefined : 'fix', { failedReport: report })
      return
    }

    if (p.stage === 'pr') {
      const pr = await deps.prStatus(worktree).catch(() => null)
      const open = pr && pr.state.toUpperCase() === 'OPEN'
      if (!open && fail('這個 branch 沒有開著的 PR')) return
      if (pr) patch(taskId, (q) => ({ ...q, pr: { number: pr.number, url: pr.url } }))
      await endRun(taskId, 'passed')
      await advance(taskId, 'pr')
      return
    }

    if (p.stage === 'feedback' && p.step === 'rebase') {
      if (facts.dirty.length && fail('worktree 還有沒 commit 的變更', facts.dirty)) return
      if (facts.unpushed !== 0 && fail('合併後還沒 push')) return
      const base = `origin/${task.baseBranch ?? 'main'}`
      const caughtUp = await runGit(worktree, ['merge-base', '--is-ancestor', base, 'HEAD']).then(() => true, () => false)
      if (!caughtUp && fail(`還沒合併 ${base}`)) return
      await endRun(taskId, 'passed')
      await watch(taskId)
      return
    }

    if (p.stage === 'feedback') {
      const name = PIPELINE_FILES.feedback(p.feedback)
      const text = readArtifactText(dir, name)
      const parsed = text === null ? { error: `Artifacts 缺少分流報告 ${name}` } : parseFeedback(text)
      if ('error' in parsed) {
        if (fail(parsed.error)) return
        await endRun(taskId, 'passed', { deferRetro: true })
        await watch(taskId)
        return
      }
      await endRun(taskId, 'passed', { reports: [name], deferRetro: true })
      if (parsed.items.some((i) => i.decision === 'fix')) {
        patch(taskId, (q) => ({ ...q, round: 1 }))
        await launch(taskId, 'feedback', 'fix')
      } else {
        openGate(taskId, 'confirm_replies')
      }
    }
  }

  /** The plan stage's commits are its acceptance tests (D9): those files are locked for implement. */
  async function lockTests(taskId: string, worktree: string, facts: { commits: number; changed: string[] }): Promise<void> {
    if (!facts.commits) {
      patch(taskId, (q) => ({ ...q, locked: undefined, lockedSha: undefined }))
      return
    }
    const sha = await headSha(worktree)
    patch(taskId, (q) => ({ ...q, locked: facts.changed, ...(sha ? { lockedSha: sha } : {}) }))
  }

  async function completeSplit(task: Task, p: TaskPipeline, dir: string | undefined, fail: (reason: string, files?: string[]) => boolean, force: boolean): Promise<void> {
    const taskId = task.id
    if (readArtifactText(dir, PIPELINE_FILES.spec) === null && fail(`Artifacts 缺少 ${PIPELINE_FILES.spec}`)) return
    const text = readArtifactText(dir, PIPELINE_FILES.split)
    const parsed = text === null ? { error: `Artifacts 缺少 ${PIPELINE_FILES.split}` } : parseSplit(text)
    // A split that cannot be read or created is never forced through: there would be no cards.
    const refuse = (reason: string) => openGate(taskId, 'check_failed', reason)
    if ('error' in parsed) {
      refuse(parsed.error)
      return
    }
    const created = p.master?.childIds ?? {}
    if (p.master?.fixing) {
      const lost = (p.master.items ?? []).filter((i) => !parsed.items.some((n) => n.key === i.key))
      if (lost.length) return refuse(`修正時不能刪掉原有的卡：${lost.map((i) => i.key).join('、')}`)
      if (!parsed.items.some((i) => !created[i.key])) return refuse('split.json 沒有新加的修正卡')
    }
    const fresh = parsed.items.filter((i) => !created[i.key])
    const problem = await deps.checkSplit(task, fresh)
    if (problem) return refuse(problem)
    const keep = new Map((p.master?.items ?? []).map((i) => [i.key, i]))
    const items = parsed.items.map((i) => (created[i.key] ? keep.get(i.key) ?? i : i))
    patch(taskId, (q) => ({ ...q, master: { ...q.master!, items } }))
    if (p.confirmPlan && !force) {
      if (!deps.isNight(taskId)) {
        openGate(taskId, 'confirm_split')
        return
      }
      autoApprove(taskId, 'confirm_split')
    }
    await endRun(taskId, 'passed', { reports: [PIPELINE_FILES.spec, PIPELINE_FILES.split] })
    await dispatchChildren(taskId)
  }

  function childPipeline(child: Task, master: TaskPipeline, template: ChildTemplate): TaskPipeline {
    const stages = [...CHILD_TEMPLATES[template].stages]
    const cfg = master.master!.child
    return {
      stages,
      config: cfg.config,
      confirmPlan: cfg.confirmPlan && stages.includes('plan'),
      maxRounds: clampRounds(cfg.maxRounds),
      stage: stages[0],
      phase: 'waiting_slot',
      round: 1,
      stageStartedAt: 0,
      feedback: 0,
      child: { template },
      cardDefaults: { agentId: child.agentId, agentCli: child.agentCli, model: child.model, effort: child.effort },
      history: [],
      startedAt: deps.now(),
    }
  }

  /** Put a master's card on its pipeline: now, tonight, or once the cards it waits on are done. */
  async function startChild(childId: string, masterTask: Task, template: ChildTemplate): Promise<void> {
    const child = deps.findTask(childId)
    const mp = masterTask.pipeline
    if (!child || !mp?.master) return
    const pipeline = childPipeline(child, mp, template)
    if (!childDepsDone(child, deps.board(), mp.master.skipped)) {
      deps.updateTask(childId, { pipeline: { ...pipeline, phase: 'waiting_deps' } })
      return
    }
    if (deps.nightRunning() && deps.isNight(masterTask.id)) {
      deps.updateTask(childId, { pipeline: { ...pipeline, phase: 'scheduled' } })
      deps.markStatus(childId, 'ready', '排進今晚（master 拆出）')
      return
    }
    deps.updateTask(childId, { pipeline })
    await guarded(childId, () => launch(childId, pipeline.stage, undefined))
  }

  /** The host creates the split's cards (D10) and each starts its own pipeline. */
  async function dispatchChildren(taskId: string): Promise<void> {
    const master = deps.findTask(taskId)
    const p = master?.pipeline
    if (!master || !p?.master) return
    if (await deps.sessionAlive(taskId)) await deps.stopSession(taskId)
    patch(taskId, (q) => ({ ...q, stage: 'dispatch', step: undefined, phase: 'running', gate: undefined, reported: undefined }), { agentId: undefined })
    deps.changed()
    const order = splitOrder(p.master.items ?? []) ?? []
    const ids: Record<string, string> = { ...(p.master.childIds ?? {}) }
    const fresh: { id: string; template: ChildTemplate }[] = []
    for (const item of order) {
      if (ids[item.key]) continue
      try {
        ids[item.key] = await deps.createChild(master, item, item.after.map((k) => ids[k]).filter(Boolean))
      } catch (err) {
        patch(taskId, (q) => ({ ...q, master: { ...q.master!, childIds: ids } }))
        openGate(taskId, 'launch_failed', `建立「${item.key}」失敗：${(err as Error).message.slice(0, 400)}`)
        return
      }
      fresh.push({ id: ids[item.key], template: item.template })
      patch(taskId, (q) => ({ ...q, master: { ...q.master!, childIds: { ...ids } } }))
    }
    patch(taskId, (q) => ({ ...q, stage: 'children', phase: 'waiting_children', master: { ...q.master!, fixing: undefined } }))
    deps.changed()
    const current = deps.findTask(taskId) ?? master
    for (const c of fresh) await startChild(c.id, current, c.template)
    deps.changed()
  }

  async function guarded(taskId: string, fn: () => Promise<void>): Promise<void> {
    if (busy.has(taskId)) return
    busy.add(taskId)
    try {
      await fn()
    } finally {
      busy.delete(taskId)
    }
  }

  async function onPrEvent(taskId: string, event: PrWatchEvent): Promise<void> {
    const p = pipelineOf(taskId)
    if (!p || p.phase !== 'watching') return
    await guarded(taskId, async () => {
      if (event.event === 'merged' || event.event === 'closed') {
        end(taskId, event.event)
        return
      }
      if (event.event === 'error') {
        openGate(taskId, 'watch_failed', event.message ?? 'pr-watch 失敗')
        return
      }
      if (event.event === 'checks') {
        startWatcher(taskId)
        return
      }
      if (event.event === 'base') {
        await launch(taskId, 'feedback', 'rebase')
        return
      }
      patch(taskId, (q) => ({ ...q, feedback: q.feedback + 1, round: 1 }))
      await launch(taskId, 'feedback', 'triage')
    })
  }

  async function stopFlow(taskId: string): Promise<void> {
    const task = deps.findTask(taskId)
    const p = task?.pipeline
    if (!task || !p) return
    deps.watcher.stop(taskId)
    if (p.phase === 'running' || p.phase === 'gate') {
      await endRun(taskId, 'stopped')
      if (deps.columnOf(taskId) === 'in_progress' && (await deps.sessionAlive(taskId))) await deps.stopSession(taskId)
    }
    deps.updateTask(taskId, { ...restoreFields(p), pipeline: undefined })
    deps.changed()
  }

  function feedbackItems(task: Task, p: TaskPipeline): FeedbackItem[] {
    const text = readArtifactText(deps.artifactsDir(task), PIPELINE_FILES.feedback(p.feedback))
    const parsed = text === null ? null : parseFeedback(text)
    return parsed && 'items' in parsed ? parsed.items : []
  }

  function onActivity(taskId: string, activity: Activity): void {
    const p = pipelineOf(taskId)
    if (!p || busy.has(taskId)) return
    const at = activity.at ?? 0
    if (p.phase === 'gate' && p.gate && SESSION_GATES.includes(p.gate.kind) && p.gate.kind !== 'confirm_replies' && activity.state === 'working' && at > p.gate.at) {
      patch(taskId, (q) => ({ ...q, phase: 'running', gate: undefined, reported: undefined }))
      deps.changed()
      return
    }
    if (p.phase !== 'running') return
    if (activity.state !== 'waiting' || activity.waitingFor !== 'input' || activity.background) return
    if (at <= p.stageStartedAt) return
    void guarded(taskId, async () => {
      const fresh = pipelineOf(taskId)
      if (!fresh || fresh.phase !== 'running') return
      if (!fresh.reported) openGate(taskId, 'no_report', 'agent 結束了這一回合，但沒有執行 task stage done')
      else await complete(taskId)
    })
  }

  return {
    async start(input: StartInput): Promise<void> {
      const task = deps.findTask(input.taskId)
      if (!task) throw new PipelineError('UNKNOWN_TASK', `unknown task ${input.taskId}`)
      const isMaster = task.role === 'master'
      const stages: PipelineStageId[] = isMaster ? [...MASTER_STAGES] : normalizeStages(input.stages)
      const pipeline: TaskPipeline = {
        ...(isMaster ? { kind: 'master' as const, master: { child: input.child ?? { config: {}, confirmPlan: true, maxRounds: clampRounds(input.maxRounds) } } } : {}),
        stages,
        config: input.config,
        confirmPlan: input.confirmPlan && (isMaster || stages.includes('plan')),
        maxRounds: clampRounds(input.maxRounds),
        stage: stages[0],
        phase: 'waiting_slot',
        round: 1,
        stageStartedAt: 0,
        feedback: 0,
        cardDefaults: { agentId: task.agentId, agentCli: task.agentCli, model: task.model, effort: task.effort },
        history: [],
        startedAt: deps.now(),
      }
      if (input.tonight) {
        deps.updateTask(task.id, { pipeline: { ...pipeline, phase: 'scheduled' } })
        deps.markStatus(task.id, 'ready', '排進今晚（階段流程）')
        deps.changed()
        return
      }
      deps.updateTask(task.id, { pipeline })
      deps.changed()
      // The first stage launches in the background: the person who started the flow is not held for it.
      void guarded(task.id, () => launch(task.id, stages[0], undefined)).catch((err: Error) => {
        openGate(task.id, 'launch_failed', err.message.slice(0, 500))
      })
    },

    /** 下班派工 sends a card that was 排進今晚: its first stage starts. */
    async launchScheduled(taskId: string): Promise<void> {
      const p = pipelineOf(taskId)
      if (!p || p.phase !== 'scheduled') throw new PipelineError('NOT_SCHEDULED', '這張卡沒有排進今晚的階段流程')
      patch(taskId, (q) => ({ ...q, phase: 'waiting_slot' }))
      await guarded(taskId, () => launch(taskId, p.stage, undefined))
    },

    /** `vibeflow task stage done`: noted now, acted on when the turn ends. */
    report(taskId: string, verdict: PipelineVerdict | undefined): TaskPipeline {
      const p = pipelineOf(taskId)
      if (!p) throw new PipelineError('NOT_PIPELINE', '這張卡沒有在走階段流程')
      const verifying = p.stage === 'verify' || p.stage === 'integrate' || (p.stage === 'feedback' && p.step === 'reverify')
      if (verifying && !verdict) throw new PipelineError('MISSING_VERDICT', '驗收階段要帶 --verdict pass 或 --verdict fail')
      if (!verifying && verdict) throw new PipelineError('NO_VERDICT_HERE', `「${p.stage}」階段不需要 --verdict`)
      const sessionGate = p.phase === 'gate' && p.gate && SESSION_GATES.includes(p.gate.kind)
      if (p.phase !== 'running' && !sessionGate) throw new PipelineError('NOT_RUNNING_STAGE', '這張卡目前沒有在執行中的階段')
      return patch(taskId, (q) => ({ ...q, phase: 'running', gate: undefined, reported: { at: deps.now(), ...(verdict ? { verdict } : {}) } }))!
    },

    /** Every activity change of a card: a session gate reopens when the person talks to it, a turn end moves the stage. */
    onActivity,

    async decide(input: DecideInput): Promise<void> {
      const task = deps.findTask(input.taskId)
      const p = task?.pipeline
      if (!task || !p) throw new PipelineError('NOT_PIPELINE', '這張卡沒有在走階段流程')
      if (input.action === 'stop') {
        await guarded(task.id, () => stopFlow(task.id))
        return
      }
      if (p.phase !== 'gate' || !p.gate || p.gate.at !== input.gateAt) throw new PipelineError('GATE_GONE', '這個關卡已經處理')
      if (!ACTIONS[p.gate.kind].includes(input.action)) throw new PipelineError('INVALID_ACTION', `「${input.action}」不適用於這個關卡`)
      const note = input.note?.trim() || undefined
      const gate = p.gate
      if (busy.has(task.id)) throw new PipelineError('BUSY', '流程正在處理這張卡，稍後再試')
      await guarded(task.id, async () => {
        switch (input.action) {
          case 'approve':
            if (gate.kind === 'confirm_split') {
              const templates = input.templates ?? {}
              patch(task.id, (q) => ({ ...q, ...(note ? { note } : {}), master: { ...q.master!, items: (q.master?.items ?? []).map((i) => (templates[i.key] ? { ...i, template: templates[i.key] } : i)) } }))
              await endRun(task.id, 'passed', { reports: [PIPELINE_FILES.spec, PIPELINE_FILES.split], ...(note ? { signals: [`使用者確認拆分時的意見：${note}`] } : {}) })
              await dispatchChildren(task.id)
              return
            }
            await endRun(task.id, 'passed', { reports: [PIPELINE_FILES.spec, PIPELINE_FILES.plan, PIPELINE_FILES.tests], ...(note ? { signals: [`使用者確認規劃時的意見：${note}`] } : {}) })
            await advance(task.id, 'plan', { note })
            return
          case 'continue': {
            const worktree = task.worktreePath
            if (worktree) await lockTests(task.id, worktree, await stageGitFacts(worktree, p.stageStartSha))
            await endRun(task.id, 'passed')
            await launch(task.id, 'implement', undefined, { note })
            return
          }
          case 'redispatch':
          case 'skip': {
            const progress = masterProgress(task, deps.board())
            if (input.action === 'skip') {
              patch(task.id, (q) => ({ ...q, phase: 'waiting_children', gate: undefined, master: { ...q.master!, skipped: [...(q.master?.skipped ?? []), ...progress.dropped] } }))
            } else {
              patch(task.id, (q) => ({ ...q, phase: 'waiting_children', gate: undefined }))
              const byId = Object.entries(p.master?.childIds ?? {})
              const gone: string[] = []
              for (const id of progress.dropped) {
                const key = byId.find(([, v]) => v === id)?.[0]
                const item = p.master?.items?.find((i) => i.key === key)
                if (!deps.findTask(id) || !item) gone.push(id)
                else await startChild(id, deps.findTask(task.id) ?? task, item.template)
              }
              if (gone.length) patch(task.id, (q) => ({ ...q, master: { ...q.master!, skipped: [...(q.master?.skipped ?? []), ...gone] } }))
            }
            deps.changed()
            return
          }
          case 'fix_cards':
            patch(task.id, (q) => ({ ...q, master: { ...q.master!, fixing: true } }))
            await launch(task.id, 'split', undefined, { note, fixCards: true })
            return
          case 'finish':
            end(task.id, 'completed')
            return
          case 'start_watch':
            await watch(task.id)
            return
          case 'revise':
          case 'retry_stage':
          case 'remind': {
            const text = input.action === 'remind'
              ? `${note ? `${note}\n\n` : ''}這個階段做完了嗎？做完請執行 VF task stage done --store-path "$VIBEFLOW_STORE_DIR"${p.stage === 'verify' || p.stage === 'integrate' || p.step === 'reverify' ? ' --verdict pass|fail' : ''} 回報，然後結束這一回合。`
              : [
                input.action === 'retry_stage' && gate.reason ? `系統檢查沒有通過：${gate.reason}${gate.files?.length ? `\n${gate.files.map((f) => `- ${f}`).join('\n')}` : ''}` : '',
                note ? `使用者的意見：${note}` : '',
                '改完後再執行 VF task stage done 回報，然後結束這一回合。',
              ].filter(Boolean).join('\n\n')
            if (!(await deps.sessionAlive(task.id))) {
              await endRun(task.id, 'returned')
              await launch(task.id, p.stage, p.step, { note: text })
              return
            }
            patch(task.id, (q) => ({ ...q, phase: 'running', gate: undefined, reported: undefined }))
            deps.changed()
            await deps.deliver(task.id, text)
            return
          }
          case 'treat_done':
            patch(task.id, (q) => ({ ...q, phase: 'running', gate: undefined, reported: { at: deps.now() } }))
            await complete(task.id)
            return
          case 'force':
            patch(task.id, (q) => ({ ...q, phase: 'running', gate: undefined }))
            await complete(task.id, true)
            return
          case 'more_round': {
            const last = [...p.history].reverse().find((r) => r.stage === 'verify' || r.step === 'reverify')
            patch(task.id, (q) => ({ ...q, round: q.round + 1 }))
            await endRun(task.id, 'stopped')
            const inFeedback = p.stage === 'feedback'
            await launch(task.id, inFeedback ? 'feedback' : 'implement', inFeedback ? 'fix' : undefined, { note, failedReport: last?.reports?.[0] })
            return
          }
          case 'replan':
            if (!p.stages.includes('plan')) throw new PipelineError('NO_PLAN_STAGE', '這個流程沒有規劃階段')
            await endRun(task.id, 'stopped')
            patch(task.id, (q) => ({ ...q, round: 1, locked: undefined, lockedSha: undefined }))
            await launch(task.id, 'plan', undefined, { note })
            return
          case 'assign': {
            const memberId = input.memberId
            if (!memberId || !deps.seats().some((s) => s.id === memberId)) throw new PipelineError('UNKNOWN_MEMBER', '找不到這個成員')
            const target: PipelineStageId = p.stage === 'feedback' && (p.step === 'fix' || p.step === 'rebase') ? 'implement' : p.stage === 'feedback' && p.step === 'reverify' ? 'verify' : p.stage
            patch(task.id, (q) => ({ ...q, config: { ...q.config, [target]: { ...q.config[target], memberId } } }))
            await launch(task.id, p.stage, p.step, p.queued ?? {})
            return
          }
          case 'retry':
            if (gate.kind === 'watch_failed') await watch(task.id)
            else if (p.stage === 'dispatch') await dispatchChildren(task.id)
            else await launch(task.id, p.stage, p.step, p.queued ?? {})
            return
        }
      })
    },

    async confirmReplies(input: RepliesInput): Promise<void> {
      const task = deps.findTask(input.taskId)
      const p = task?.pipeline
      if (!task || !p) throw new PipelineError('NOT_PIPELINE', '這張卡沒有在走階段流程')
      if (p.phase !== 'gate' || p.gate?.kind !== 'confirm_replies' || p.gate.at !== input.gateAt) throw new PipelineError('GATE_GONE', '這個關卡已經處理')
      if (!task.worktreePath || !p.pr) throw new PipelineError('NO_PR', '找不到這張卡的 PR')
      const items = feedbackItems(task, p)
      const undecided = items.filter((i) => i.decision === 'ask' && !input.decisions[i.id])
      if (undecided.length) throw new PipelineError('UNDECIDED', `還有 ${undecided.length} 則需要你決定`)
      const decisions = Object.entries(input.decisions).map(([id, choice]) => ({ id: Number(id), choice }))
      const worktree = task.worktreePath
      const pr = p.pr
      await guarded(task.id, async () => {
        const toFix = decisions.filter((d) => d.choice === 'fix')
        if (toFix.length) {
          await endRun(task.id, 'returned')
          patch(task.id, (q) => ({ ...q, round: 1 }))
          await launch(task.id, 'feedback', 'fix', { decisions: decisions.filter((d): d is { id: number; choice: 'fix' | 'reply' } => d.choice !== 'card') })
          return
        }
        for (const d of decisions.filter((x) => x.choice === 'card')) {
          const item = items.find((i) => i.id === d.id)
          if (item) await deps.createCard(task, `PR #${pr.number} 回饋：${item.body.split('\n')[0].slice(0, 60)}`, `${item.path ? `${item.path}${item.line ? `:${item.line}` : ''}\n\n` : ''}${item.body}\n\n分流理由：${item.reason}`)
        }
        const byId = new Map(items.map((i) => [i.id, i]))
        const sent = input.replies.filter((r) => r.send && r.body.trim())
        await deps.postReplies(worktree, pr.number, sent.map((r) => (byId.get(r.id)?.kind === 'inline' ? { id: r.id, body: r.body } : { body: r.body })))
        const signals: string[] = []
        for (const r of input.replies) {
          const drafted = byId.get(r.id)?.reply?.trim() ?? ''
          if (!r.send) signals.push(`使用者沒有送出對 comment ${r.id} 的回覆：${clip(drafted)}`)
          else if (drafted && r.body.trim() !== drafted) signals.push(`使用者改寫了對 comment ${r.id} 的回覆。\n原本：${clip(drafted)}\n送出：${clip(r.body.trim())}`)
        }
        await endRun(task.id, 'passed')
        releaseDeferred(task.id, (r) => r.stage === 'feedback', () => signals)
        await watch(task.id)
      })
    },

    /** Board changes: a parked card takes a freed slot; a card dragged back to 待辦 or started by hand leaves the pipeline. */
    async tick(): Promise<void> {
      const board = deps.board()
      const cards = [...board.backlog, ...board.in_progress, ...board.done].filter((t) => t.pipeline)
      for (const card of cards) {
        const column = deps.columnOf(card.id)
        if (busy.has(card.id)) continue
        const migrated = migratePipeline(card.pipeline!)
        if (migrated !== card.pipeline) {
          deps.updateTask(card.id, { pipeline: migrated })
          deps.changed()
        }
        const p = migrated
        const ran = p.history.some((r) => r.launchedAt)
        if (column === 'done') {
          if (p.phase !== 'ended') end(card.id, 'card_done')
          continue
        }
        if (column === 'backlog' && ran) {
          await guarded(card.id, async () => {
            deps.watcher.stop(card.id)
            deps.updateTask(card.id, { ...restoreFields(p), pipeline: undefined })
            deps.changed()
          })
          continue
        }
        if (column === 'in_progress' && !ran && p.kind !== 'master' && (p.phase === 'waiting_slot' || p.phase === 'scheduled' || p.phase === 'waiting_deps' || p.gate?.kind === 'member_missing')) {
          deps.updateTask(card.id, { pipeline: undefined })
          deps.changed()
          continue
        }
        if (p.phase === 'waiting_slot') {
          const seat = deps.seats().find((s) => s.id === stageMemberId(p, p.stage, p.step))
          if (!seat || deps.slotFree(seat, card.id)) await guarded(card.id, () => launch(card.id, p.stage, p.step, p.queued ?? {}))
          continue
        }
        if (p.phase === 'waiting_deps') {
          const master = masterOf(card)
          if (!childDepsDone(card, deps.board(), master?.pipeline?.master?.skipped)) continue
          if (master && deps.nightRunning() && deps.isNight(master.id)) {
            patch(card.id, (q) => ({ ...q, phase: 'scheduled' }))
            deps.markStatus(card.id, 'ready', '排進今晚（前置已完成）')
            deps.changed()
            continue
          }
          patch(card.id, (q) => ({ ...q, phase: 'waiting_slot' }))
          await guarded(card.id, () => launch(card.id, p.stage, undefined))
          continue
        }
        if (p.phase === 'waiting_children') {
          const progress = masterProgress(card, deps.board())
          if (progress.dropped.length) {
            const names = progress.dropped.map((id) => deps.findTask(id)?.title ?? id)
            openGate(card.id, 'child_dropped', names.join('、'), progress.dropped)
            continue
          }
          if (progress.total > 0 && progress.ready === progress.total) await guarded(card.id, () => launch(card.id, 'integrate', undefined))
          continue
        }
        if (p.phase === 'running') {
          const activity = deps.activity(card.id)
          if (activity) onActivity(card.id, activity)
        }
      }
    },

    /** After a host restart: watched PRs are watched again. */
    resume(): void {
      for (const card of deps.board().in_progress) {
        if (card.pipeline?.phase === 'watching') startWatcher(card.id)
      }
    },

    /** A pipeline card is cleaned up in Done: the session that was still open gets its retro. */
    async closeOnDone(taskId: string): Promise<void> {
      const p = pipelineOf(taskId)
      if (!p) return
      deps.watcher.stop(taskId)
      if (currentRun(p)) await endRun(taskId, 'stopped')
      releaseDeferred(taskId, () => true, () => [])
      if (p.phase !== 'ended') end(taskId, 'card_done')
    },

    stopAll(): void {
      deps.watcher.stopAll()
    },

    isBusy: (taskId: string) => busy.has(taskId),
  }
}

export type PipelineEngine = ReturnType<typeof createPipelineEngine>

export function ensureDir(dir: string): string {
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

export function pipelineDir(storeDir: string, taskId: string): string {
  return path.join(storeDir, 'pipeline', taskId)
}
