/*
 * Moves canvas work along (docs/features/agent-canvas/spec.md). A research
 * session writes its outputs and reports; a task placed on a loop runs one
 * node session at a time, and each hand-off waits for the node's report and
 * the end of its turn, then checks the node and moves on, sends the task
 * back, or stops for the person. Every dependency comes in through
 * CanvasDeps, so service.ts only wires it up.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  LOOP_FOR_KIND,
  RESEARCH_KINDS,
  SESSIONLESS,
  builtinNodes,
  builtinTemplateId,
  currentNode,
  currentRun,
  criteriaContract,
  criteriaIds,
  criteriaReportProblems,
  deliverableProblems,
  parseNodes,
  BUILTIN_REVISION,
  extractCriteria,
  gatePass,
  judgeOutcome,
  lockOutcome,
  newTemplateNodes,
  nodeSessionKey,
  parseCanvasKey,
  parseCriteriaReport,
  parseProposals,
  parseScope,
  repeatedFailure,
  researchProblems,
  adjustSessionKey,
  researchSessionKey,
  scopeSize,
  startable,
  stoppedDeps,
  validateTemplate,
  type BuiltinLoopId,
  type CanvasState,
  type CanvasTask,
  type CanvasWaiting,
  type CriteriaContract,
  type LoopNode,
  type LoopTemplate,
  type KindChoice,
  type NodeRun,
  type PlanApproval,
  type PlanGate,
  type PlanningAgent,
  type PlanSchedule,
  type Research,
  type ResearchKind,
  type RunResult,
  type TaskProposal,
  type WaitKind,
} from './canvas'
import {
  criteriaReportFormat,
  deliverableFormat,
  kindChangedMessage,
  nodeBrief,
  prEventMessage,
  researchPrompt,
  researchSystemPrompt,
  runLine,
  type PriorReport,
} from './canvas-brief'
import { checkNode, researchChanges, workingFiles } from './canvas-checks'
import { currentVersion, type AdjustAction, type AdjustEffect } from './canvas-adjust'
import { createAdjusting } from './canvas-adjusting'
import { nightOpenings } from './canvas-night'
import type { PreflightResult } from './canvas-preflight'
import { createShift } from './canvas-shift'
import { scopeViolations, taskChanges } from './canvas-scope'
import type { AgentCliId } from './agents'
import type { AgentEffort } from './effort'
import type { PrStatus } from './git'
import type { LaunchSpec } from './launch'
import type { Activity, TokenUsage } from './progress'
import type { ProgressTarget } from './progress-tracker'
import type { ResumeResult } from './heartbeat'
import type { QuotaWait } from './store'
import type { PrWatchEvent, PrWatcher } from './pr-watcher'

export class CanvasError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

function fail(code: string, message: string): never {
  throw new CanvasError(code, message)
}

export interface ProvisionedTask {
  branch: string
  worktreePath: string
  workspacePath: string
  baseBranch?: string
}

export interface CanvasDeps {
  now(): number
  read(): CanvasState
  mutate(fn: (state: CanvasState) => CanvasState): CanvasState
  /** Something on the canvas changed: tell the frontends. */
  changed(): void
  /** A task stopped for the person, or finished. */
  notify(kind: 'waiting' | 'done', task: CanvasTask): void
  researchDir(id: string): string
  taskDir(id: string): string
  readText(file: string): string | null

  /** A launch command for the spec, with the library, Auto Mode and CLI environment added. */
  command(spec: Omit<LaunchSpec, 'library' | 'autoMode' | 'claudeFullscreen'> & { key: string; projectPath: string }): Promise<string>
  /** Whether the agent can reach the VibeFlow CLI. */
  canWrite(): Promise<boolean>
  startSession(key: string, cwd: string, command: string): Promise<void>
  killSession(key: string): Promise<void>
  sessionAlive(key: string): Promise<boolean>
  /** Hand text to the agent as a person's message. */
  deliver(key: string, text: string): Promise<void>
  /** Raw keys, for answering a permission prompt. */
  keys(key: string, data: string): void
  track(target: ProgressTarget): void
  untrack(key: string): void
  activity(key: string): Activity | null
  transcripts(key: string): string[]
  usage(key: string): TokenUsage | undefined
  /** What the agent asks permission to run, out of its transcript. */
  pendingTool(key: string): string | undefined
  /** The agent's last reply in the session, out of its transcript. */
  lastReply(key: string): string | undefined

  provision(task: CanvasTask): Promise<ProvisionedTask>
  removeWorktree(projectPath: string, worktreePath: string): Promise<void>
  deleteBranch(projectPath: string, branch: string): Promise<void>
  git(cwd: string, args: string[]): Promise<string>
  prStatus(worktree: string): Promise<PrStatus | null>
  /** An existing PR's branch and link, for taking it over. */
  lookUpPr(projectPath: string, pr: number): Promise<{ number: number; url: string; title: string; branch: string; base: string; repo: string; mine: boolean }>
  /** A session began or ended a wait on a usage limit. */
  quotaChanged(): void
  /** Why the project's pull requests cannot be opened from here; null = they can. */
  pushProblem(projectPath: string): Promise<string | null>
  /** The plan's own checks on a throwaway worktree of the task's base. */
  preflight(task: CanvasTask, commands: string[], signal: AbortSignal): Promise<PreflightResult>
  /** The board's 下班派工 is on: the two never run together. */
  boardShift(): boolean
  keepAwake(on: boolean): void
  watcher: PrWatcher
  /** The PR watcher's state file for the task. */
  watchStateFile(taskId: string): string
  /** Hand the finished task to the taste scorer (D21); false when there was nothing to score. */
  scoreTaste(input: { id: string; title: string; projectPath: string; prUrl?: string; diff: string }, transcripts: string[]): Promise<boolean>
}

export interface CreateResearchInput {
  title: string
  background: string
  projectPath: string
  agent: AgentCliId
  model?: string
  effort?: AgentEffort
  schedule?: PlanSchedule
}

export interface SubmitInput {
  text: string
  projectPath: string
  agent: AgentCliId
  model?: string
  effort?: AgentEffort
  schedule?: PlanSchedule
}

export type DecideAction =
  | 'allow' | 'deny' | 'retry' | 'force' | 'stop' | 'more' | 'back'
  | 'remind' | 'treat_done' | 'pass' | 'start' | 'reply'
  | AdjustAction

const ACTIONS: Record<WaitKind, readonly DecideAction[]> = {
  permission: ['allow', 'deny', 'stop'],
  check_failed: ['retry', 'force', 'back', 'stop'],
  rounds_exhausted: ['more', 'back', 'stop'],
  no_report: ['reply', 'remind', 'treat_done', 'stop'],
  question: ['reply', 'remind', 'treat_done', 'stop'],
  confirm: ['pass', 'back', 'stop'],
  deps_stopped: ['start', 'stop'],
  launch_failed: ['retry', 'stop'],
  session_lost: ['retry', 'stop'],
  pr_watch_failed: ['retry', 'stop'],
  repeated_failure: ['more', 'back', 'stop'],
  scope_exceeded: ['pass', 'back', 'stop'],
  adjust: ['adjust_apply', 'adjust_apply_all', 'adjust_separate', 'adjust_merge', 'adjust_drop', 'adjust_retry'],
  preflight: ['retry', 'start', 'stop'],
}

export const REMIND_MESSAGE = '這個節點還沒回報結果。做完了請執行 VF canvas node done（判定節點加 --verdict 與 --report）；還沒做完就繼續。如果你在等使用者回答，就把問題寫在最後的回覆裡停下，不要回報完成。'

export const QUOTA_RESUME_MESSAGE = '用量額度已經重置。請從中斷的地方繼續剛才的工作。'

const PR_LINK = /https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/i
const TITLE_MAX = 80
const REASON_MAX = 500

const REPORT_MAX = 64 * 1024
const DIFF_MAX = 60_000

/** First parent of the canvas engine: researches, tasks and loop templates. */
export function createCanvasEngine(deps: CanvasDeps) {
  const busy = new Map<string, Promise<unknown>>()

  /** One operation per task or research at a time, in order. */
  function guarded<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prior = busy.get(id) ?? Promise.resolve()
    const mine = prior.catch(() => {}).then(fn)
    const tail = mine.catch(() => {})
    busy.set(id, tail)
    void tail.then(() => { if (busy.get(id) === tail) busy.delete(id) })
    return mine
  }

  const state = () => deps.read()
  const findTask = (id: string) => state().tasks.find((t) => t.id === id)
  const findResearch = (id: string) => state().researches.find((r) => r.id === id)

  function requireTask(id: string): CanvasTask {
    return findTask(id) ?? fail('UNKNOWN_CANVAS_TASK', `找不到工廠任務 ${id}`)
  }
  function requireResearch(id: string): Research {
    return findResearch(id) ?? fail('UNKNOWN_RESEARCH', `找不到研究 ${id}`)
  }

  function patchTask(id: string, fn: (t: CanvasTask) => CanvasTask): CanvasTask | undefined {
    let out: CanvasTask | undefined
    deps.mutate((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? (out = fn(t)) : t)) }))
    return out
  }
  function patchResearch(id: string, fn: (r: Research) => Research): Research | undefined {
    let out: Research | undefined
    deps.mutate((s) => ({ ...s, researches: s.researches.map((r) => (r.id === id ? (out = fn(r)) : r)) }))
    return out
  }
  function patchRun(taskId: string, seq: number, fn: (r: NodeRun) => NodeRun): void {
    patchTask(taskId, (t) => ({ ...t, runs: t.runs.map((r) => (r.seq === seq ? fn(r) : r)) }))
  }

  function wait(taskId: string, w: Omit<CanvasWaiting, 'at'>): void {
    const task = patchTask(taskId, (t) => ({ ...t, status: 'waiting', stops: (t.stops ?? 0) + 1, quotaWait: undefined, waiting: { ...w, at: deps.now() } }))
    deps.changed()
    if (task) deps.notify('waiting', task)
    night.noteWait(taskId, w)
    pump()
  }

  // ---------------------------------------------------------------- research

  function researchFiles(id: string) {
    const dir = deps.researchDir(id)
    const read = (name: string) => deps.readText(path.join(dir, name))
    return { spec: read('spec.md'), plan: read('plan.md'), tasks: read('tasks.json'), conclusion: read('conclusion.md'), scope: read('scope.json') }
  }

  async function launchResearch(r: Research, resume: boolean): Promise<void> {
    const key = researchSessionKey(r.id)
    const cwd = deps.researchDir(r.id)
    fs.mkdirSync(cwd, { recursive: true })
    const brief = { title: r.title, background: r.background, projectPath: r.projectPath, kind: r.kindByUser ? r.kind : undefined, templates: state().templates, canWrite: await deps.canWrite() }
    const command = await deps.command({
      key,
      projectPath: r.projectPath,
      agent: r.agent,
      model: r.model,
      effort: r.effort,
      systemPrompt: researchSystemPrompt(brief),
      prompt: researchPrompt(brief),
      cwd,
      sessionId: r.sessionId,
      resume,
      readDirs: r.agent === 'claude' ? [r.projectPath] : [],
      denyWrite: [r.projectPath],
      codexSandbox: 'workspace-write',
    })
    await deps.startSession(key, cwd, command)
    deps.track({ taskId: key, agent: r.agent, worktreePath: cwd, sessionId: r.agent === 'claude' ? r.sessionId : undefined, since: r.createdAt })
  }

  async function createResearch(input: CreateResearchInput, seed?: (dir: string) => void): Promise<Research> {
    const id = randomUUID().slice(0, 8)
    seed?.(deps.researchDir(id))
    const planSha = (await deps.git(input.projectPath, ['rev-parse', 'HEAD']).catch(() => '')).trim()
    const research: Research = {
      id,
      title: input.title.trim(),
      background: input.background.trim(),
      projectPath: input.projectPath,
      projectName: path.basename(input.projectPath),
      agent: input.agent,
      ...(input.model ? { model: input.model } : {}),
      ...(input.effort ? { effort: input.effort } : {}),
      status: 'researching',
      createdAt: deps.now(),
      sessionId: randomUUID(),
      asksScope: true,
      ...(input.schedule === 'night' ? { schedule: 'night' as const } : {}),
      ...(planSha ? { planSha } : {}),
      baseline: await workingFiles(input.projectPath),
    }
    deps.mutate((s) => ({ ...s, researches: [...s.researches, research] }))
    deps.changed()
    try {
      await launchResearch(research, false)
    } catch (err) {
      patchResearch(id, (r) => ({ ...r, status: 'waiting', waiting: { reason: `研究啟動失敗：${(err as Error).message}`, at: deps.now() } }))
      deps.changed()
    }
    return findResearch(id) ?? research
  }

  function withKind(r: Research, kind: ResearchKind, by: KindChoice['by'], reason?: string): KindChoice[] {
    const text = reason?.trim().slice(0, REASON_MAX)
    return [...(r.kindHistory ?? []), { kind, by, at: deps.now(), ...(text ? { reason: text } : {}) }].slice(-20)
  }

  /** `vibeflow canvas research kind`: the agent's own guess, unless the person chose. */
  function reportKind(id: string, kind: ResearchKind, reason?: string): Research {
    if (!RESEARCH_KINDS.includes(kind)) fail('INVALID_KIND', `未知的研究類型 ${kind}`)
    const r = requireResearch(id)
    if (r.kindByUser) return r
    const next = patchResearch(id, (q) => ({ ...q, kind, kindHistory: withKind(q, kind, 'agent', reason) }))!
    deps.changed()
    return next
  }

  /** `vibeflow canvas research done`: checked at once, so the agent reads what is missing. */
  async function researchDone(id: string, opts: { settledAt?: number; when?: (r: Research) => boolean } = {}): Promise<{ ok: boolean; problems: string[]; files?: string[] }> {
    const result = await guarded(id, async () => {
      const r = requireResearch(id)
      if (opts.when && !opts.when(r)) return { ok: false, problems: [] }
      if (r.status === 'confirmed') fail('RESEARCH_CONFIRMED', '這個研究已經確認，不能再回報')
      const changed = await researchChanges(r.projectPath, r.baseline)
      if (changed.length) {
        patchResearch(id, (q) => ({ ...q, status: 'waiting', waiting: { reason: '研究改到了專案資料夾裡的檔案', files: changed, at: deps.now() } }))
        deps.changed()
        return { ok: false, problems: ['研究不能修改專案資料夾；已停下等使用者處理'], files: changed }
      }
      const files = researchFiles(id)
      const problems = researchProblems(r.kind, { ...files, scope: r.asksScope ? files.scope : undefined })
      if (problems.length) {
        patchResearch(id, (q) => ({ ...q, status: 'researching', problems, waiting: undefined }))
        deps.changed()
        return { ok: false, problems }
      }
      const parsed = files.tasks && r.kind !== 'investigation' ? parseProposals(files.tasks) : null
      const suggested = r.kind ? LOOP_FOR_KIND[r.kind] : null
      const known = (loop: string | undefined) => state().templates.some((t) => t.id === loop)
      const proposals = parsed && 'proposals' in parsed
        ? parsed.proposals.map((p) => ({ ...p, ...(known(p.loop) || !suggested ? {} : { loop: suggested }) }))
        : undefined
      const read = files.scope && r.kind !== 'investigation' ? parseScope(files.scope) : null
      const scope = read && 'scope' in read ? read.scope : undefined
      const gates = proposals?.map((p) => gateOf(p.loop)) ?? []
      const autoPass = gatePass(gates, scopeSize(scope, gates.length), scope) ?? undefined
      patchResearch(id, (q) => ({
        ...q,
        scope,
        autoPass,
        status: q.kind === 'investigation' ? 'concluded' : 'awaiting_confirm',
        problems: undefined,
        waiting: undefined,
        reportedAt: deps.now(),
        settledAt: opts.settledAt,
        reopenedAt: undefined,
        ...(proposals ? { proposals } : {}),
      }))
      deps.changed()
      return { ok: true, problems: [] }
    })
    if (result.ok && opts.settledAt) await passGate(id)
    return result
  }

  function gateOf(templateId: string | undefined): PlanGate | undefined {
    return state().templates.find((t) => t.id === templateId)?.gate
  }

  /** The plan its gate let through starts by itself; only after the reporting turn, since confirming ends that session. */
  async function passGate(id: string): Promise<void> {
    const r = findResearch(id)
    if (r?.status !== 'awaiting_confirm' || !r.autoPass || !r.proposals?.length) return
    try {
      await confirmResearch(id, r.proposals, { start: true, auto: r.autoPass.reason, schedule: r.schedule })
    } catch {
      patchResearch(id, (q) => ({ ...q, autoPass: undefined }))
      deps.changed()
    }
  }

  /** 重新檢查: the person asks for the check the agent did not report for. */
  async function recheckResearch(id: string): Promise<{ ok: boolean; problems: string[]; files?: string[] }> {
    const working = deps.activity(researchSessionKey(id))?.state === 'working'
    return researchDone(id, working ? {} : { settledAt: deps.now() })
  }

  /** The person changes the kind: the outputs it needs change with it (AC-15). */
  async function setResearchKind(id: string, kind: ResearchKind): Promise<Research> {
    if (!RESEARCH_KINDS.includes(kind)) fail('INVALID_KIND', `未知的研究類型 ${kind}`)
    const r = requireResearch(id)
    if (r.status === 'confirmed') fail('RESEARCH_CONFIRMED', '研究已經確認，不能改類型')
    const next = patchResearch(id, (q) => ({
      ...q,
      kind,
      kindByUser: true,
      kindHistory: withKind(q, kind, 'user'),
      autoPass: undefined,
      status: q.status === 'waiting' ? 'waiting' : 'researching',
      reportedAt: undefined,
      reopenedAt: undefined,
      problems: undefined,
      proposals: undefined,
    }))!
    deps.changed()
    if (await deps.sessionAlive(researchSessionKey(id))) await deps.deliver(researchSessionKey(id), kindChangedMessage(kind)).catch(() => {})
    return next
  }

  /** 繼續研究, or a follow-up from a task (回到研究追問): the session comes back if it ended. */
  async function continueResearch(id: string, text?: string): Promise<Research> {
    const r = requireResearch(id)
    const key = researchSessionKey(id)
    await guarded(id, async () => {
      requireResearch(id)
      if (!(await deps.sessionAlive(key))) await launchResearch(r, r.agent === 'claude')
    })
    const next = r.status === 'confirmed'
      ? patchResearch(id, (q) => ({ ...q, sessionClosed: undefined }))!
      : patchResearch(id, (q) => ({
          ...q,
          status: 'researching',
          waiting: undefined,
          autoPass: undefined,
          reportedAt: undefined,
          settledAt: undefined,
          ...(q.status === 'awaiting_confirm' || q.reopenedAt ? { reopenedAt: deps.now() } : {}),
        }))!
    deps.changed()
    if (text?.trim()) await deps.deliver(key, text.trim())
    return next
  }

  /** The person edits the proposed split before confirming. */
  function saveProposals(id: string, proposals: TaskProposal[]): Research {
    const r = requireResearch(id)
    if (r.status !== 'awaiting_confirm') fail('NOT_AWAITING', '研究還沒到「等你確認」')
    const next = patchResearch(id, (q) => ({ ...q, proposals }))!
    deps.changed()
    return next
  }

  /** Codex has no pinned conversation to resume, so closing its session would lose it (D28). */
  async function closeResearchSession(id: string): Promise<void> {
    await guarded(id, async () => {
      const r = findResearch(id)
      if (r?.status !== 'confirmed' || r.agent !== 'claude' || r.sessionClosed) return
      const key = researchSessionKey(id)
      try {
        await deps.killSession(key)
      } catch {
        return
      }
      deps.untrack(key)
      patchResearch(id, (q) => ({ ...q, sessionClosed: true }))
      deps.changed()
    })
  }

  /** 確認，產出 N 張任務 (AC-2). */
  async function confirmResearch(id: string, proposals: TaskProposal[], opts: { start?: boolean; auto?: string; schedule?: PlanSchedule } = {}): Promise<CanvasTask[]> {
    const r = requireResearch(id)
    if (r.status !== 'awaiting_confirm') fail('NOT_AWAITING', '研究還沒到「等你確認」')
    if (!proposals.length) fail('NO_TASKS', '至少要產出一張任務')
    const files = researchFiles(id)
    const known = criteriaIds(files.spec)
    const ids = new Map(proposals.map((p) => [p.key, randomUUID().slice(0, 8)]))
    const now = deps.now()
    const approval: PlanApproval = {
      by: opts.auto ? 'auto' : 'user',
      ...(opts.auto ? { reason: opts.auto } : {}),
      ...(r.scope ? { size: scopeSize(r.scope, proposals.length) } : {}),
      at: now,
    }
    const kindReason = r.kindHistory?.at(-1)?.reason
    const tasks: CanvasTask[] = proposals.map((p) => ({
      id: ids.get(p.key)!,
      title: p.title.trim() || r.title,
      researchId: r.id,
      ...(p.note?.trim() ? { note: p.note.trim() } : {}),
      ...(p.criteria?.some((c) => known.includes(c)) ? { criteria: known.filter((c) => p.criteria!.includes(c)) } : {}),
      projectPath: r.projectPath,
      projectName: r.projectName,
      ...(p.baseBranch ? { baseBranch: p.baseBranch } : {}),
      after: p.after.flatMap((k) => (ids.has(k) && k !== p.key ? [ids.get(k)!] : [])),
      ...(p.loop ? { suggestedLoop: p.loop } : {}),
      ...(kindReason ? { kindReason } : {}),
      ...(r.kind ? { kind: r.kind } : {}),
      ...(r.scope ? { scope: r.scope } : {}),
      ...(r.planSha ? { planSha: r.planSha } : {}),
      approval,
      status: 'confirmed',
      createdAt: now,
      runs: [],
    }))
    for (const task of tasks) {
      const dir = deps.taskDir(task.id)
      fs.mkdirSync(dir, { recursive: true })
      if (files.spec !== null) fs.writeFileSync(path.join(dir, 'spec.md'), files.spec)
      if (files.plan !== null) fs.writeFileSync(path.join(dir, 'plan.md'), files.plan)
    }
    deps.mutate((s) => ({
      ...s,
      tasks: [...s.tasks, ...tasks],
      researches: s.researches.map((q) => (q.id === id ? { ...q, status: 'confirmed', proposals, taskIds: tasks.map((t) => t.id), confirmedAt: now } : q)),
    }))
    deps.changed()
    if (opts.start) startOnSuggested(tasks, opts.schedule === 'night')
    await closeResearchSession(id)
    return tasks.map((t) => findTask(t.id) ?? t)
  }

  async function deleteResearch(id: string): Promise<void> {
    requireResearch(id)
    const key = researchSessionKey(id)
    deps.untrack(key)
    await deps.killSession(key)
    deps.mutate((s) => ({ ...s, researches: s.researches.filter((r) => r.id !== id) }))
    deps.changed()
    // Windows refuses to remove a folder while the agent that worked in it is still going away.
    await fs.promises.rm(deps.researchDir(id), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  }

  /** Every task with a known loop goes in, except one that waits on a task left out. */
  function startOnSuggested(tasks: readonly CanvasTask[], tonight: boolean): void {
    const templates = state().templates
    let going = tasks.filter((t) => templates.some((x) => x.id === t.suggestedLoop))
    for (;;) {
      const next = going.filter((t) => t.after.every((id) => !tasks.some((o) => o.id === id) || going.some((o) => o.id === id)))
      if (next.length === going.length) break
      going = next
    }
    placeAll(going.map((t) => ({ taskId: t.id, templateId: t.suggestedLoop! })), tonight)
  }

  /** One text says what to get done: a link to the person's own PR goes straight to PR 照護, the rest is planned first. */
  async function submit(input: SubmitInput): Promise<{ id: string }> {
    const text = input.text.trim()
    if (!text) fail('MISSING_TEXT', '要先寫想完成什麼')
    const link = PR_LINK.exec(text)
    if (link) {
      const task = await adoptPr(input.projectPath, Number(link[2]), link[1])
      return place(task.id, builtinTemplateId('pr'))
    }
    const first = text.split('\n')[0].trim()
    const title = first.length > TITLE_MAX ? `${first.slice(0, TITLE_MAX - 1)}…` : first
    return createResearch({ ...input, title, background: title === text ? '' : text })
  }

  /** 接手既有 PR (AC-18): straight to a confirmed task bound to the PR's branch. */
  async function adoptPr(projectPath: string, prNumber: number, repo?: string): Promise<CanvasTask> {
    const pr = await deps.lookUpPr(projectPath, prNumber)
    if (repo && repo.toLowerCase() !== pr.repo.toLowerCase()) fail('OTHER_REPO', `這個 PR 屬於 ${repo}，不是選擇的專案（${pr.repo}）`)
    if (!pr.mine) fail('NOT_YOUR_PR', `PR #${pr.number} 不是你開的，工廠只處理你自己的 PR`)
    if (state().tasks.some((t) => t.status !== 'done' && t.projectPath === projectPath && t.pr?.number === pr.number)) {
      fail('PR_TAKEN', `工廠裡已經有處理 PR #${pr.number} 的任務`)
    }
    const task: CanvasTask = {
      id: randomUUID().slice(0, 8),
      title: pr.title || `PR #${pr.number}`,
      projectPath,
      projectName: path.basename(projectPath),
      baseBranch: pr.base,
      adoptedBranch: pr.branch,
      pr: { number: pr.number, url: pr.url },
      after: [],
      suggestedLoop: builtinTemplateId('pr'),
      status: 'confirmed',
      createdAt: deps.now(),
      runs: [],
    }
    deps.mutate((s) => ({ ...s, tasks: [...s.tasks, task] }))
    deps.changed()
    return task
  }

  function onResearchActivity(id: string, activity: Activity): void {
    const r = findResearch(id)
    if (!r) return
    if (noteQuota(researchSessionKey(id), activity)) return
    const turnEnded = activity.state === 'waiting' && activity.waitingFor === 'input' && !activity.background
    if (r.status === 'researching' && r.reopenedAt && turnEnded && (activity.at ?? 0) > r.reopenedAt) {
      void researchDone(id, { settledAt: activity.at, when: (q) => q.status === 'researching' && q.reopenedAt === r.reopenedAt }).catch(() => {})
      return
    }
    if (!r.reportedAt || r.status !== 'awaiting_confirm') return
    // Talking to the research again after it reported sends it back to 研究中.
    if (activity.state === 'working' && (activity.at ?? 0) > r.reportedAt + 1000) {
      const settled = r.settledAt
      if (!settled || (activity.at ?? 0) <= settled) return
      patchResearch(id, (q) => ({ ...q, status: 'researching', autoPass: undefined, reportedAt: undefined, settledAt: undefined, reopenedAt: activity.at }))
      deps.changed()
    } else if (activity.state === 'waiting' && activity.waitingFor === 'input' && !r.settledAt) {
      patchResearch(id, (q) => ({ ...q, settledAt: activity.at ?? deps.now() }))
    }
    if (r.autoPass && turnEnded) void passGate(id)
  }

  // ----------------------------------------------------------- usage limits

  /** When each session's limit was last dealt with: the same reading arriving late is not a new one. */
  const quotaSettled = new Map<string, number>()

  function quotaWaitOf(key: string): QuotaWait | undefined {
    const parsed = parseCanvasKey(key)
    if (!parsed) return undefined
    if (parsed.kind === 'research') return findResearch(parsed.id)?.quotaWait
    if (parsed.kind === 'adjust') return findTask(parsed.taskId)?.adjustment?.n === parsed.n ? findTask(parsed.taskId)!.adjustment!.quotaWait : undefined
    const task = findTask(parsed.taskId)
    return task && currentRun(task)?.seq === parsed.seq ? task.quotaWait : undefined
  }

  function setQuotaWait(key: string, quotaWait: QuotaWait | undefined): void {
    const parsed = parseCanvasKey(key)
    if (parsed?.kind === 'research') patchResearch(parsed.id, (r) => ({ ...r, quotaWait }))
    else if (parsed?.kind === 'adjust') patchTask(parsed.taskId, (t) => (t.adjustment ? { ...t, adjustment: { ...t.adjustment, quotaWait } } : t))
    else if (parsed) patchTask(parsed.taskId, (t) => ({ ...t, quotaWait }))
    if (!quotaWait) quotaSettled.set(key, deps.now())
    deps.changed()
    deps.quotaChanged()
    pump()
  }

  /** True while the session is stopped by a usage limit. */
  function noteQuota(key: string, activity: Activity): boolean {
    const current = quotaWaitOf(key)
    const at = activity.at ?? 0
    if (activity.state === 'waiting' && activity.waitingFor === 'quota') {
      if (!current && at > (quotaSettled.get(key) ?? 0)) {
        const parsed = parseCanvasKey(key)!
        const agent = parsed.kind === 'research' ? findResearch(parsed.id)!.agent : parsed.kind === 'adjust' ? findTask(parsed.taskId)!.adjustment!.agent : currentNode(findTask(parsed.taskId)!)!.agent
        setQuotaWait(key, { agent, phase: 'run', since: at || deps.now(), ...(activity.resetsAt ? { resetsAt: activity.resetsAt } : {}) })
      }
      return true
    }
    if (current && activity.state !== 'unknown' && at > current.since) setQuotaWait(key, undefined)
    return false
  }

  function quotaWaits(): { taskId: string; wait: QuotaWait }[] {
    const s = state()
    return [
      ...s.researches.flatMap((r) => (r.quotaWait ? [{ taskId: researchSessionKey(r.id), wait: r.quotaWait }] : [])),
      ...s.tasks.flatMap((t) => {
        const run = currentRun(t)
        return [
          ...(t.quotaWait && run ? [{ taskId: nodeSessionKey(t.id, run.seq), wait: t.quotaWait }] : []),
          ...(t.adjustment?.quotaWait ? [{ taskId: adjustSessionKey(t.id, t.adjustment.n), wait: t.adjustment.quotaWait }] : []),
        ]
      }),
    ]
  }

  function deferQuota(key: string, nextProbeAt: number): void {
    const parsed = parseCanvasKey(key)
    const put = <T extends { quotaWait?: QuotaWait }>(x: T): T => (x.quotaWait ? { ...x, quotaWait: { ...x.quotaWait, nextProbeAt } } : x)
    if (parsed?.kind === 'research') patchResearch(parsed.id, put)
    else if (parsed?.kind === 'adjust') patchTask(parsed.taskId, (t) => (t.adjustment ? { ...t, adjustment: put(t.adjustment) } : t))
    else if (parsed) patchTask(parsed.taskId, put)
    deps.changed()
  }

  /** The limit has reset: the same session carries on, or the conversation comes back if it ended. */
  async function resumeQuota(key: string): Promise<ResumeResult> {
    const parsed = parseCanvasKey(key)
    if (!parsed) return 'done'
    return guarded(parsed.kind === 'research' ? parsed.id : parsed.taskId, async (): Promise<ResumeResult> => {
      if (!quotaWaitOf(key)) return 'done'
      if (parsed.kind === 'node' && findTask(parsed.taskId)?.adjustment) {
        setQuotaWait(key, undefined)
        return 'done'
      }
      if (await deps.sessionAlive(key)) {
        const now = deps.activity(key)
        if (!now || now.waitingFor === 'quota') await deps.deliver(key, QUOTA_RESUME_MESSAGE)
      } else if (parsed.kind === 'research') {
        await launchResearch(requireResearch(parsed.id), true)
        await deps.deliver(key, QUOTA_RESUME_MESSAGE)
      } else if (parsed.kind === 'adjust') {
        await adjusting.decide(parsed.taskId, 'adjust_retry').catch(() => {})
      } else {
        const task = requireTask(parsed.taskId)
        await reopenRun(task, currentNode(task)!, currentRun(task)!, QUOTA_RESUME_MESSAGE)
      }
      setQuotaWait(key, undefined)
      return 'done'
    })
  }

  // ------------------------------------------------------------------- tasks

  function placementOf(task: CanvasTask) {
    return task.placement ?? fail('NOT_PLACED', '這張任務不在流程裡')
  }

  /** Drop the task on a loop's start node (AC-3): the template's latest version goes with it. */
  function place(taskId: string, templateId: string): CanvasTask {
    placeAll([{ taskId, templateId }])
    return requireTask(taskId)
  }

  /** Placed together, then started: a task whose dependency comes later in the list must find it in the loop. */
  function placeAll(entries: readonly { taskId: string; templateId: string }[], tonight = false): void {
    const templates = state().templates
    const ready = entries.map(({ taskId, templateId }) => {
      const task = requireTask(taskId)
      requireSteady(taskId)
      if (task.status !== 'confirmed' || task.placement) fail('NOT_CONFIRMED', '只有「已確認」的任務可以放進流程')
      return { taskId, template: templates.find((t) => t.id === templateId) ?? fail('UNKNOWN_TEMPLATE', `找不到流程 ${templateId}`) }
    })
    for (const { taskId, template } of ready) {
      patchTask(taskId, (t) => ({
        ...t,
        status: 'queued',
        launchError: undefined,
        waiting: undefined,
        ...(tonight ? { night: { at: deps.now() } } : {}),
        placement: {
          templateId: template.id,
          templateName: template.name,
          version: template.version,
          nodes: structuredClone(template.nodes),
          index: 0,
          placedAt: deps.now(),
          queued: tonight ? 'night' : 'deps',
          rounds: {},
          locks: [],
        },
      }))
    }
    deps.changed()
    pump()
  }

  /** Start what can start; queued tasks learn why they wait. */
  function pump(): void {
    const s = state()
    const plan = startable(s, nightOpenings(s))
    let touched = false
    for (const task of s.tasks.filter((t) => t.status === 'queued' && t.placement && !t.adjustment)) {
      if (plan.deps.includes(task.id)) {
        const stopped = stoppedDeps(task, s.tasks)
        if (stopped.length) {
          const names = stopped.map((id) => s.tasks.find((t) => t.id === id)?.title ?? id)
          patchTask(task.id, (t) => ({ ...t, status: 'waiting', waiting: { kind: 'deps_stopped', reason: `相依的任務被停止或刪除：${names.join('、')}`, at: deps.now() } }))
          const t = findTask(task.id)
          if (t) deps.notify('waiting', t)
          touched = true
          continue
        }
      }
      const queued = plan.deps.includes(task.id) ? 'deps' : plan.slot.includes(task.id) ? 'slot' : plan.quota.includes(task.id) ? 'quota' : undefined
      if (queued && task.placement!.queued !== queued) {
        if (!task.night) {
          patchTask(task.id, (t) => ({ ...t, placement: { ...t.placement!, queued } }))
          touched = true
        }
      }
    }
    for (const id of plan.start) {
      // One write: a restart must never find a task started but still on the night list.
      deps.mutate((x) => {
        const starting = x.tasks.find((t) => t.id === id)!
        return {
          ...x,
          tasks: x.tasks.map((t) => (t.id === id ? { ...t, status: 'running' as const, night: undefined, placement: { ...t.placement!, queued: undefined } } : t)),
          ...(starting.night && x.shift ? { shift: { ...x.shift, started: [...x.shift.started, id], titles: { ...x.shift.titles, [id]: starting.title } } } : {}),
        }
      })
      touched = true
      void guarded(id, () => startTask(id))
    }
    if (touched) deps.changed()
    night.sync()
  }

  async function startTask(taskId: string): Promise<void> {
    let task = findTask(taskId)
    if (!task?.placement) return
    if (!task.worktreePath) {
      try {
        const made = await deps.provision(task)
        const baseSha = (await deps.git(made.worktreePath, ['rev-parse', 'HEAD']).catch(() => '')).trim() || undefined
        const baseMoved = await movedSince(task, made.worktreePath, baseSha)
        task = patchTask(taskId, (t) => ({ ...t, ...made, ...(baseSha ? { baseSha } : {}), ...(baseMoved.length ? { baseMoved } : {}), provisionedAt: deps.now() }))!
      } catch (err) {
        wait(taskId, { kind: 'launch_failed', reason: `建立 worktree 失敗：${(err as Error).message.slice(0, 500)}` })
        return
      }
      deps.changed()
    }
    const { index, feedback } = task.placement!
    if (feedback) patchTask(taskId, (t) => ({ ...t, placement: { ...t.placement!, feedback: undefined } }))
    await enterNode(taskId, index, feedback)
  }

  async function movedSince(task: CanvasTask, worktree: string, baseSha: string | undefined): Promise<string[]> {
    const files = task.scope?.files ?? []
    if (!task.planSha || !baseSha || task.planSha === baseSha || !files.length) return []
    const changed = (await deps.git(worktree, ['diff', '--name-only', '-z', task.planSha, baseSha]).catch(() => '')).split('\0')
    return files.filter((f) => changed.includes(f))
  }

  function stamp(task: CanvasTask): Pick<NodeRun, 'specVersion'> {
    const version = currentVersion(task)
    return version > 1 ? { specVersion: version } : {}
  }

  /** A review of an older spec says nothing about the current one. */
  function counts(task: CanvasTask, r: NodeRun): boolean {
    return !r.verdict || (r.specVersion ?? 1) === currentVersion(task)
  }

  function priorReports(task: CanvasTask): PriorReport[] {
    return task.runs
      .filter((r) => r.hasReport && r.endedAt && counts(task, r))
      .map((r) => ({ nodeName: r.nodeName, seq: r.seq, verdict: r.verdict, text: runReport(task.id, r.seq), fromWriter: task.placement?.nodes.find((n) => n.id === r.nodeId)?.write === 'code' }))
      .filter((r) => r.text.trim())
  }

  /** The other tasks of the same research. */
  function siblingsOf(task: CanvasTask): CanvasTask[] {
    return task.researchId ? state().tasks.filter((t) => t.researchId === task.researchId && t.id !== task.id) : []
  }

  function runReport(taskId: string, seq: number): string {
    return deps.readText(path.join(deps.taskDir(taskId), 'runs', `${seq}.md`)) ?? ''
  }

  function contractOf(task: CanvasTask, node: LoopNode): CriteriaContract | undefined {
    return criteriaContract(node, deps.readText(path.join(deps.taskDir(task.id), 'spec.md')), task.criteria, siblingsOf(task).length > 0)
  }

  /** The criteria this node failed the last time it judged the task. */
  function lastFailed(task: CanvasTask, node: LoopNode): string[] {
    const last = task.runs.filter((r) => r.nodeId === node.id && r.endedAt && r.hasReport && counts(task, r)).at(-1)
    if (last?.verdict !== 'fail') return []
    return parseCriteriaReport(runReport(task.id, last.seq)).filter((r) => r.result === 'fail').map((r) => r.id)
  }

  function lastReport(task: CanvasTask): string | undefined {
    const reports = priorReports(task)
    return reports[reports.length - 1]?.text
  }

  async function enterNode(taskId: string, index: number, feedback?: string, prEvent?: string): Promise<void> {
    const task = findTask(taskId)
    if (!task?.placement) return
    const node = task.placement.nodes[index]
    if (!node) return finish(taskId)
    if (night.parks(task, index)) return night.park(taskId, index, feedback)
    if (task.night) patchTask(taskId, (t) => ({ ...t, night: index === t.placement!.index ? t.night : undefined }))
    patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined, placement: { ...t.placement!, index } }))
    deps.changed()
    if (node.kind === 'finish') return finish(taskId)
    if (node.kind === 'confirm') {
      const seq = nextSeq(task)
      patchTask(taskId, (t) => ({ ...t, runs: [...t.runs, { seq, nodeId: node.id, nodeName: node.name, startedAt: deps.now(), ...stamp(task) }] }))
      wait(taskId, { kind: 'confirm', reason: `「${node.name}」等你確認前一個步驟的產出`, report: lastReport(task) })
      return
    }
    if (node.kind === 'watch_pr' && !prEvent && !feedback) return startWatch(taskId)
    if (node.kind === 'open_pr' && !(await withinScope(taskId))) return
    await launchRun(taskId, node, feedback, prEvent)
  }

  /** Before the PR opens, the real diff answers for the plan's scope; what it did not allow stops for the person. */
  async function withinScope(taskId: string): Promise<boolean> {
    const task = findTask(taskId)
    if (!task?.scope || !task.worktreePath || !task.baseSha) return true
    let changed: string[]
    try {
      changed = await taskChanges(deps.git, task.worktreePath, task.baseSha, task.baseBranch)
    } catch (err) {
      wait(taskId, { kind: 'launch_failed', reason: `開 PR 前讀不到這張任務的 diff：${(err as Error).message.slice(0, 300)}` })
      return false
    }
    const { reasons, files } = scopeViolations(task, changed)
    if (!reasons.length) return true
    wait(taskId, { kind: 'scope_exceeded', reason: `開 PR 前的範圍複查沒過：${reasons.join('；')}`, files })
    return false
  }

  function nextSeq(task: CanvasTask): number {
    return (task.runs[task.runs.length - 1]?.seq ?? 0) + 1
  }

  async function launchRun(taskId: string, node: LoopNode, feedback?: string, prEvent?: string): Promise<void> {
    const task = findTask(taskId)
    if (!task?.placement || !task.worktreePath) return
    const seq = nextSeq(task)
    const key = nodeSessionKey(taskId, seq)
    const sessionId = node.agent === 'claude' ? randomUUID() : undefined
    const startSha = (await deps.git(task.worktreePath, ['rev-parse', 'HEAD']).catch(() => '')).trim() || undefined
    const dir = deps.taskDir(taskId)
    const spec = deps.readText(path.join(dir, 'spec.md'))
    const p = task.placement
    const brief = nodeBrief({
      taskTitle: task.title,
      note: task.note,
      siblings: siblingsOf(task).map((t) => ({ title: t.title, note: t.note, criteria: t.criteria })),
      ownCriteria: task.criteria,
      contract: contractOf(task, node),
      lastFailed: lastFailed(task, node),
      loopName: p.templateName,
      node,
      position: p.index + 1,
      total: p.nodes.length,
      spec,
      plan: deps.readText(path.join(dir, 'plan.md')),
      criteria: extractCriteria(spec),
      reports: priorReports(task),
      baseSha: task.baseSha,
      branch: task.branch,
      feedback,
      locks: p.locks,
      lockNames: Object.fromEntries(p.nodes.map((n) => [n.id, n.name])),
      pr: task.pr,
      prEvent,
      specVersion: currentVersion(task),
      hints: task.hints,
      unattended: night.onDuty(taskId),
      baseMoved: task.runs.some((r) => r.result === 'done' || r.result === 'pass') ? undefined : task.baseMoved,
      assumptions: task.scope?.questions,
      assumptionsConfirmed: task.approval?.by === 'user',
      history: node.kind === 'retro' ? task.runs.filter((r) => r.endedAt).map((r) => runLine(r, p.rounds[r.nodeId])) : undefined,
      canWrite: await deps.canWrite(),
    })
    const run: NodeRun = {
      seq,
      nodeId: node.id,
      nodeName: node.name,
      startedAt: deps.now(),
      ...stamp(task),
      ...(sessionId ? { sessionId } : {}),
      ...(startSha ? { startSha } : {}),
      ...(feedback ? { feedback } : {}),
      ...(prEvent ? { prEvent, prEventAt: deps.now(), prEvents: 1 } : {}),
    }
    patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined, runs: [...t.runs, run] }))
    deps.changed()
    try {
      const command = await deps.command({
        key,
        projectPath: task.projectPath,
        agent: node.agent,
        model: node.model,
        effort: node.effort,
        systemPrompt: '',
        prompt: brief,
        cwd: task.worktreePath,
        sessionId,
        allowedTools: node.tools,
        disallowedTools: node.write === 'none' ? ['Edit', 'Write', 'NotebookEdit'] : undefined,
      })
      await deps.startSession(key, task.worktreePath, command)
      deps.track({ taskId: key, agent: node.agent, worktreePath: task.worktreePath, sessionId, since: run.startedAt })
    } catch (err) {
      patchRun(taskId, seq, (r) => ({ ...r, endedAt: deps.now(), result: 'stopped' }))
      wait(taskId, { kind: 'launch_failed', reason: `「${node.name}」的 session 啟動失敗：${(err as Error).message.slice(0, 300)}` })
    }
  }

  /** A run whose session ended goes on in the same Claude conversation. */
  async function reopenRun(task: CanvasTask, node: LoopNode, run: NodeRun, message: string): Promise<void> {
    const key = nodeSessionKey(task.id, run.seq)
    const cwd = task.worktreePath!
    const command = await deps.command({
      key,
      projectPath: task.projectPath,
      agent: node.agent,
      model: node.model,
      effort: node.effort,
      systemPrompt: '',
      prompt: '',
      resumePrompt: message,
      cwd,
      sessionId: run.sessionId,
      resume: true,
      allowedTools: node.tools,
      disallowedTools: node.write === 'none' ? ['Edit', 'Write', 'NotebookEdit'] : undefined,
    })
    await deps.startSession(key, cwd, command)
    deps.track({ taskId: key, agent: node.agent, worktreePath: cwd, sessionId: run.sessionId, since: run.startedAt })
  }

  /** Close the current run: its session ends, its transcripts and usage are kept. */
  async function endRun(taskId: string, result: RunResult, extra: Partial<NodeRun> = {}): Promise<void> {
    const task = findTask(taskId)
    const run = task && currentRun(task)
    if (!task || !run) return
    const key = nodeSessionKey(taskId, run.seq)
    const transcripts = deps.transcripts(key)
    const usage = deps.usage(key)
    deps.untrack(key)
    await deps.killSession(key).catch(() => {})
    patchRun(taskId, run.seq, (r) => ({
      ...r,
      ...extra,
      endedAt: deps.now(),
      result,
      ...(transcripts.length ? { transcripts } : {}),
      ...(usage ? { usage } : {}),
    }))
    if (task.quotaWait) setQuotaWait(key, undefined)
  }

  /** `vibeflow canvas node done`: noted now, acted on once the turn ends. */
  function report(key: string, input: { verdict?: 'pass' | 'fail'; report?: string }): { taskId: string; node: string } {
    const parsed = parseCanvasKey(key)
    if (!parsed || parsed.kind !== 'node') fail('NOT_A_NODE', '這不是工廠步驟的 session')
    const task = requireTask(parsed.taskId)
    if (task.adjustment) fail('ADJUSTING', '使用者正在調整這張任務，先停下來等通知，不要回報')
    const run = currentRun(task)
    const node = currentNode(task)
    if (!run || run.seq !== parsed.seq || !node) fail('NOT_CURRENT', '這個 session 已經不是任務目前的步驟')
    if (node.judge && !input.verdict) fail('MISSING_VERDICT', `「${node.name}」要帶 --verdict pass 或 --verdict fail`)
    if (!node.judge && input.verdict) fail('NO_VERDICT_HERE', `「${node.name}」不需要 --verdict`)
    const text = input.report?.slice(0, REPORT_MAX)
    // Refused here, not at the hand-off: the agent is still in its turn and can send it again.
    const contract = input.verdict && contractOf(task, node)
    if (contract) {
      const problems = criteriaReportProblems(contract, input.verdict!, text ?? '')
      if (problems.length) fail('CRITERIA_REPORT', `驗收報告不完整，沒有記下：${problems.join('；')}\n${criteriaReportFormat(contract).join('\n')}`)
    }
    const missing = deliverableProblems(node.deliverable, text ?? '')
    if (missing.length) fail('DELIVERABLE', `${node.deliverable!.name}不完整，沒有記下：${missing.join('；')}\n${deliverableFormat(node).join('\n')}`)
    if (text?.trim()) {
      const file = path.join(deps.taskDir(task.id), 'runs', `${run.seq}.md`)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, node.kind === 'watch_pr' ? withEvent(deps.readText(file) ?? '', run.prEvents ?? 1, text) : text)
    }
    patchRun(task.id, run.seq, (r) => ({
      ...r,
      reportedAt: deps.now(),
      ...(input.verdict ? { verdict: input.verdict } : {}),
      ...(text?.trim() ? { hasReport: true } : {}),
    }))
    deps.changed()
    return { taskId: task.id, node: node.name }
  }

  /** One record per PR event in the same report; reporting an event again replaces only its own. */
  function withEvent(before: string, n: number, text: string): string {
    const head = `# 第 ${n} 次狀況\n\n`
    const at = before.indexOf(head)
    return `${at === -1 ? before : before.slice(0, at)}${head}${text.trim()}\n\n`
  }

  /** The node reported and its turn ended: check it and move on (or not). */
  async function complete(taskId: string, force = false): Promise<void> {
    const task = findTask(taskId)
    const run = task && currentRun(task)
    const node = task && currentNode(task)
    if (!task?.placement || !run || !node || !task.worktreePath || task.adjustment) return
    const p = task.placement
    const lockBase = p.handoffSha ?? run.startSha
    const result = await checkNode({
      worktree: task.worktreePath,
      node,
      startSha: run.startSha,
      lockBase,
      locks: p.locks,
      hasReport: Boolean(run.hasReport),
      pr: () => deps.prStatus(task.worktreePath!),
    })
    if (!force && result.problems.length) {
      const onlyLock = result.lockedChanged.length && result.problems.length === 1
      if (onlyLock) {
        const outcome = lockOutcome(p)
        if (outcome.kind === 'retry') {
          const feedback = `換手前的檢查發現你改到了鎖定的檔案，這些檔案不能改：\n${result.lockedChanged.map((f) => `- ${f}`).join('\n')}\n請把這些檔案還原成上一次換手時的內容（git checkout ${lockBase ?? '<上一次換手時的 commit>'} -- <檔案>），用別的方式完成這個節點。`
          await endRun(taskId, 'sent_back')
          patchTask(taskId, (t) => ({ ...t, placement: { ...t.placement!, rounds: { ...t.placement!.rounds, [outcome.ruleNode]: outcome.round } } }))
          await enterNode(taskId, p.index, feedback)
          return
        }
      }
      wait(taskId, { kind: 'check_failed', reason: `換手前的檢查沒過：${result.problems.join('；')}`, files: result.files })
      return
    }
    const handoff = (await deps.git(task.worktreePath, ['rev-parse', 'HEAD']).catch(() => '')).trim()
    if (handoff) patchTask(taskId, (t) => ({ ...t, placement: { ...t.placement!, handoffSha: handoff } }))
    const pr = result.pr ?? (node.kind === 'open_pr' ? await deps.prStatus(task.worktreePath).catch(() => null) : null)
    if (pr && pr.state === 'OPEN') patchTask(taskId, (t) => ({ ...t, pr: { number: pr.number, url: pr.url } }))
    if (node.lock && result.facts.changed.length && handoff) {
      patchTask(taskId, (t) => ({
        ...t,
        placement: { ...t.placement!, locks: [...t.placement!.locks.filter((l) => l.nodeId !== node.id), { nodeId: node.id, sha: handoff, files: result.facts.changed }] },
      }))
    }
    if (node.kind === 'watch_pr') {
      // One event handled: the session stays for the next one (D30).
      patchRun(taskId, run.seq, (r) => ({ ...r, prEvent: undefined, idleAt: deps.now() }))
      deps.changed()
      startWatch(taskId)
      return
    }
    const outcome = node.judge ? judgeOutcome(p, run.verdict) : { kind: 'next' as const, index: p.index + 1 }
    if (outcome.kind === 'next') {
      await endRun(taskId, run.verdict === 'pass' ? 'pass' : 'done')
      await enterNode(taskId, outcome.index)
      return
    }
    const reportText = runReport(taskId, run.seq)
    const again = outcome.kind === 'send_back' && contractOf(task, node)
      ? repeatedFailure(lastFailed(task, node), parseCriteriaReport(reportText).filter((r) => r.result === 'fail').map((r) => r.id))
      : []
    if (again.length) {
      await endRun(taskId, 'fail')
      wait(taskId, { kind: 'repeated_failure', reason: `「${node.name}」連續兩次因為 ${again.join('、')} 沒通過，再退回一次可能也不會過`, report: reportText })
      return
    }
    if (outcome.kind === 'send_back') {
      await endRun(taskId, 'fail')
      patchTask(taskId, (t) => ({ ...t, placement: { ...t.placement!, rounds: { ...t.placement!.rounds, [node.id]: outcome.round } } }))
      const failed = contractOf(task, node) ? parseCriteriaReport(reportText).filter((r) => r.result === 'fail') : []
      const summary = failed.length ? `要修正的項目：\n${failed.map((r) => `- ${r.id}：${r.evidence}`).join('\n')}\n\n完整報告：\n` : ''
      await enterNode(taskId, outcome.index, `「${node.name}」判定沒通過（第 ${outcome.round} 次退回）：\n\n${summary}${reportText}`)
      return
    }
    await endRun(taskId, 'fail')
    wait(taskId, { kind: 'rounds_exhausted', reason: `「${node.name}」判定沒通過，退回次數用完了`, report: reportText })
  }

  // ---------------------------------------------------------------- PR watch

  function startWatch(taskId: string): void {
    const task = findTask(taskId)
    if (!task?.worktreePath || task.adjustment) return
    const held = night.nextHeld(taskId)
    if (held) return void guarded(taskId, () => onPrEvent(taskId, held))
    void guarded(`watch:${taskId}`, async () => {
      let pr = task.pr
      if (!pr) {
        const found = await deps.prStatus(task.worktreePath!).catch(() => null)
        if (found) {
          pr = { number: found.number, url: found.url }
          patchTask(taskId, (t) => ({ ...t, pr }))
          deps.changed()
        }
      }
      if (!pr) {
        wait(taskId, { kind: 'pr_watch_failed', reason: '這個 branch 沒有 PR，無法監看' })
        return
      }
      deps.watcher.start(taskId, { cwd: task.worktreePath!, pr: pr.number, stateFile: deps.watchStateFile(taskId) }, (event) => {
        void guarded(taskId, () => onPrEvent(taskId, event))
      })
    })
    pump()
  }

  /** Hand a PR event to the node's session: the PR is one continuous piece of work, so every event joins the same conversation (D30). */
  async function handPrEvent(taskId: string, node: LoopNode, event: string): Promise<void> {
    const task = findTask(taskId)
    if (!task?.worktreePath) return
    const run = currentRun(task)
    if (!run) return launchRun(taskId, node, undefined, event)
    const key = nodeSessionKey(taskId, run.seq)
    const alive = await deps.sessionAlive(key)
    if (!alive && !run.sessionId) {
      // Codex has no pinned conversation to resume.
      await endRun(taskId, 'done')
      return launchRun(taskId, node, undefined, event)
    }
    const startSha = (await deps.git(task.worktreePath, ['rev-parse', 'HEAD']).catch(() => '')).trim() || run.startSha
    patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined }))
    patchRun(taskId, run.seq, (r) => ({
      ...r,
      startSha,
      idleAt: undefined,
      reportedAt: undefined,
      hasReport: undefined,
      prEvent: event,
      prEventAt: deps.now(),
      // The same event handed over again is not another one.
      prEvents: (r.prEvents ?? 0) + (r.prEvent === undefined ? 1 : 0),
    }))
    deps.changed()
    try {
      const message = prEventMessage(event, await deps.canWrite(), node)
      if (alive) {
        await deps.deliver(key, message)
        return
      }
      await reopenRun(task, node, run, message)
    } catch (err) {
      wait(taskId, { kind: 'pr_watch_failed', reason: `PR 的新狀況沒有送進「${node.name}」的 session：${(err as Error).message.slice(0, 300)}` })
    }
  }

  /** Whether the task's node session is at work, rather than waiting for the next PR event. */
  function atWork(task: CanvasTask): boolean {
    const run = currentRun(task)
    return Boolean(run && !run.idleAt)
  }

  /** The person refreshed the PR: a watch waiting between rounds checks now instead of at its next poll. */
  function checkPrNow(taskId: string): boolean {
    const task = requireTask(taskId)
    if (task.status !== 'running' || currentNode(task)?.kind !== 'watch_pr' || atWork(task)) return false
    startWatch(taskId)
    return true
  }

  async function onPrEvent(taskId: string, event: PrWatchEvent): Promise<void> {
    const task = findTask(taskId)
    const node = task && currentNode(task)
    if (!task || node?.kind !== 'watch_pr' || atWork(task) || task.adjustment) return
    if (event.event === 'merged' || event.event === 'closed') {
      if (currentRun(task)) {
        await endRun(taskId, 'done')
      } else {
        const seq = nextSeq(task)
        patchTask(taskId, (t) => ({
          ...t,
          runs: [...t.runs, { seq, nodeId: node.id, nodeName: node.name, startedAt: deps.now(), endedAt: deps.now(), result: 'done', ...stamp(task) }],
        }))
      }
      await enterNode(taskId, task.placement!.index + 1)
      return
    }
    if (event.event === 'error') {
      wait(taskId, { kind: 'pr_watch_failed', reason: `PR 監看失敗：${event.message ?? '未知的錯誤'}` })
      return
    }
    if (night.holds(taskId, event)) return startWatch(taskId)
    const what = event.event === 'comments'
      ? `PR #${event.pr ?? task.pr?.number} 有 ${event.count ?? ''} 則新的 review comment。用 address-review skill 讀取並處理。skill 要你確認時，把問題和回覆草稿完整寫在最後的回覆裡停下，不要回報完成；使用者會在工廠上回答，回答後照答覆發出回覆再回報。`
      : event.event === 'checks'
        ? `PR 的 CI 沒過${event.reason ? `：${event.reason}` : ''}。找出原因並修正。`
        : `PR 跟 base 有衝突${event.reason ? `：${event.reason}` : ''}。合併 base 並解決衝突。`
    await handPrEvent(taskId, node, what)
  }

  // ---------------------------------------------------------------- finish

  async function finish(taskId: string): Promise<void> {
    deps.watcher.stop(taskId)
    await endRun(taskId, 'stopped')
    const task = findTask(taskId)
    if (!task?.placement) return
    const node = task.placement.nodes[task.placement.index]
    const transcripts = task.runs.flatMap((r) => r.transcripts ?? [])
    let diff = ''
    if (task.worktreePath && task.baseSha) {
      diff = (await deps.git(task.worktreePath, ['diff', `${task.baseSha}..HEAD`]).catch(() => '')).slice(0, DIFF_MAX)
    }
    const scored = await deps.scoreTaste({ id: task.id, title: task.title, projectPath: task.projectPath, ...(task.pr ? { prUrl: task.pr.url } : {}), diff }, transcripts).catch(() => true)
    if (task.worktreePath) await deps.removeWorktree(task.projectPath, task.worktreePath).catch(() => {})
    const seq = nextSeq(task)
    const done = patchTask(taskId, (t) => ({
      ...t,
      status: 'done',
      waiting: undefined,
      doneAt: deps.now(),
      worktreePath: undefined,
      ...(scored ? {} : { tasteScoring: 'skipped' as const }),
      runs: [...t.runs, { seq, nodeId: node?.id ?? 'finish', nodeName: node?.name ?? '收工', startedAt: deps.now(), endedAt: deps.now(), result: 'done', ...stamp(task) }],
    }))
    deps.changed()
    if (done) deps.notify('done', done)
    pump()
  }

  // ------------------------------------------------------------ the person

  async function stopLoop(taskId: string): Promise<void> {
    const task = requireTask(taskId)
    if (!task.placement) return
    if (task.adjustment) await adjusting.endSession(taskId, task.adjustment)
    deps.watcher.stop(taskId)
    await endRun(taskId, 'stopped')
    patchTask(taskId, (t) => ({ ...t, status: 'confirmed', placement: undefined, waiting: undefined, adjustment: undefined, night: undefined }))
    deps.changed()
    pump()
  }

  /** Everything else waits until the change is settled or dropped. */
  function requireSteady(taskId: string): void {
    if (requireTask(taskId).adjustment) fail('ADJUSTING', '正在評估調整，先確認或放棄調整')
  }

  /** Plan another task from what this one was about. */
  function newTaskFrom(task: CanvasTask, text: string): Promise<Research> {
    const origin = findResearch(task.researchId ?? '')
    const first = text.split('\n')[0].trim()
    const agent = origin?.agent ?? currentNode(task)?.agent ?? 'claude'
    return createResearch({
      title: first.length > TITLE_MAX ? `${first.slice(0, TITLE_MAX - 1)}…` : first,
      background: `${text}\n\n以任務「${task.title}」為基礎${task.pr ? `（PR ${task.pr.url}）` : ''}。它的規格在工作目錄的 base/，只供參考；這次的產出另外寫。`,
      projectPath: task.projectPath,
      agent,
      ...(origin?.model ? { model: origin.model } : {}),
      ...(origin?.effort ? { effort: origin.effort } : {}),
    }, (dir) => {
      fs.mkdirSync(path.join(dir, 'base'), { recursive: true })
      for (const name of ['spec.md', 'plan.md']) {
        const source = path.join(deps.taskDir(task.id), name)
        if (fs.existsSync(source)) fs.copyFileSync(source, path.join(dir, 'base', name))
      }
    })
  }

  async function basedOn(taskId: string, text: string): Promise<Research> {
    if (!text.trim()) fail('MISSING_TEXT', '要先寫新任務想完成什麼')
    return newTaskFrom(requireTask(taskId), text.trim())
  }

  async function rerun(taskId: string, feedback?: string): Promise<void> {
    requireSteady(taskId)
    const task = requireTask(taskId)
    const p = placementOf(task)
    // A PR event the watcher already reported comes only once: the new session takes it over.
    const last = task.runs.at(-1)
    const prEvent = last?.nodeId === p.nodes[p.index]?.id ? last?.prEvent : undefined
    deps.watcher.stop(taskId)
    await endRun(taskId, 'stopped')
    if (!task.worktreePath) {
      patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined }))
      return startTask(taskId)
    }
    await enterNode(taskId, p.index, feedback, prEvent)
  }

  async function goBack(taskId: string, nodeId: string, note?: string): Promise<void> {
    requireSteady(taskId)
    const task = requireTask(taskId)
    const p = placementOf(task)
    const target = p.nodes.findIndex((n) => n.id === nodeId)
    if (target === -1 || target > p.index) fail('INVALID_TARGET', '只能退回到目前或前面的步驟')
    if (SESSIONLESS.includes(p.nodes[target].kind)) fail('INVALID_TARGET', '不能退回到這個步驟')
    deps.watcher.stop(taskId)
    await endRun(taskId, 'sent_back')
    const report = note?.trim() || lastReport(task)
    await enterNode(taskId, target, report ? `使用者把任務退回到這個節點：\n\n${report}` : '使用者把任務退回到這個節點重做。')
  }

  async function decide(taskId: string, action: DecideAction, opts: { note?: string; nodeId?: string } = {}): Promise<void> {
    return guarded(taskId, async () => {
      const task = requireTask(taskId)
      if (action.startsWith('adjust_')) return adjusting.decide(taskId, action as AdjustAction)
      const w = task.waiting
      if (!w) fail('NOT_WAITING', '這張任務沒有在等你')
      if (!ACTIONS[w.kind].includes(action)) fail('INVALID_ACTION', `「${action}」不適用於這個狀況`)
      if (w.kind === 'preflight') return action === 'retry' ? night.recheck(taskId) : action === 'start' ? night.begin(taskId) : night.take(taskId)
      const run = currentRun(task)
      const key = run ? nodeSessionKey(taskId, run.seq) : null
      const node = currentNode(task)
      const clear = () => {
        patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined }))
        deps.changed()
      }
      switch (action) {
        case 'stop':
          return stopLoop(taskId)
        case 'allow':
          if (key) deps.keys(key, node?.agent === 'codex' ? 'y' : '\r')
          return clear()
        case 'deny':
          if (key) {
            deps.keys(key, '\x1b')
            clear()
            if (opts.note?.trim()) await deps.deliver(key, opts.note.trim())
          }
          return
        case 'reply': {
          const text = opts.note?.trim()
          if (!text) fail('MISSING_NOTE', '回覆不能是空的')
          if (!key || !(await deps.sessionAlive(key))) fail('SESSION_LOST', '這個步驟的 session 已經結束，改用重跑或停止')
          clear()
          await deps.deliver(key, text)
          return
        }
        case 'remind':
          clear()
          if (key) await deps.deliver(key, REMIND_MESSAGE)
          return
        case 'treat_done':
          clear()
          return complete(taskId)
        case 'force':
          clear()
          return complete(taskId, true)
        case 'retry':
          if (w.kind === 'check_failed' && run?.reportedAt && key && (await deps.sessionAlive(key))) {
            clear()
            return complete(taskId)
          }
          if (node?.kind === 'watch_pr') {
            // Retrying goes on with the same conversation; 重跑 is how the person asks for a new one.
            if (run?.prEvent && (w.kind === 'pr_watch_failed' || w.kind === 'session_lost')) return handPrEvent(taskId, node, run.prEvent)
            if (w.kind === 'pr_watch_failed') {
              clear()
              return startWatch(taskId)
            }
          }
          return rerun(taskId)
        case 'more': {
          if (!node?.sendBack) return rerun(taskId)
          const target = task.placement!.nodes.findIndex((n) => n.id === node.sendBack!.to)
          patchTask(taskId, (t) => ({ ...t, placement: { ...t.placement!, rounds: { ...t.placement!.rounds, [node.id]: Math.max(0, (t.placement!.rounds[node.id] ?? 0) + (w.kind === 'repeated_failure' ? 1 : -1)) } } }))
          return enterNode(taskId, target, w.report ? `「${node.name}」判定沒通過：\n\n${w.report}` : undefined)
        }
        case 'back': {
          const nodeId = opts.nodeId ?? (node?.sendBack?.to)
          if (!nodeId) fail('MISSING_TARGET', '要指定退回到哪個步驟')
          return goBack(taskId, nodeId, opts.note ?? (w.kind === 'scope_exceeded' ? `${w.reason}：\n${(w.files ?? []).map((f) => `- ${f}`).join('\n')}` : undefined))
        }
        case 'pass': {
          if (w.kind === 'scope_exceeded') {
            patchTask(taskId, (t) => ({ ...t, scopeAccepted: [...new Set([...(t.scopeAccepted ?? []), ...(w.files ?? [])])] }))
            return enterNode(taskId, task.placement!.index)
          }
          await endRun(taskId, 'pass')
          return enterNode(taskId, task.placement!.index + 1)
        }
        case 'start':
          patchTask(taskId, (t) => ({ ...t, after: [], status: 'queued', waiting: undefined }))
          deps.changed()
          return pump()
      }
    })
  }

  /** Out of its loop (AC-5): only while nothing on the branch is the task's work. */
  async function unplace(taskId: string): Promise<CanvasTask> {
    return guarded(taskId, async () => {
      const task = requireTask(taskId)
      requireSteady(taskId)
      if (!task.placement && !task.worktreePath) fail('NOT_PLACED', '這張任務不在流程裡')
      if (task.status === 'done') fail('TASK_DONE', '已經收工的任務不能移出流程')
      if (task.worktreePath) {
        const reason = await unplaceBlocker(task)
        if (reason) fail('HAS_CHANGES', `${reason}，不能移出流程`)
      }
      deps.watcher.stop(taskId)
      await endRun(taskId, 'stopped')
      if (task.worktreePath) {
        await deps.removeWorktree(task.projectPath, task.worktreePath)
        if (task.branch && !task.adoptedBranch) await deps.deleteBranch(task.projectPath, task.branch)
      }
      const next = patchTask(taskId, (t) => ({
        ...t,
        status: 'confirmed',
        placement: undefined,
        waiting: undefined,
        night: undefined,
        baseMoved: undefined,
        branch: undefined,
        worktreePath: undefined,
        workspacePath: undefined,
        provisionedAt: undefined,
        baseSha: undefined,
      }))!
      deps.changed()
      pump()
      return next
    })
  }

  async function unplaceBlocker(task: CanvasTask): Promise<string | null> {
    const wt = task.worktreePath!
    // A taken-over PR's branch had commits before the task; only new ones count.
    const commits = task.baseSha
      ? Number.parseInt(await deps.git(wt, ['rev-list', '--count', `${task.baseSha}..HEAD`]).catch(() => '0'), 10) || 0
      : 0
    if (commits) return `branch 上已經有 ${commits} 個 commit`
    const dirty = await workingFiles(wt)
    if (dirty.length) return `worktree 有變動（${dirty.slice(0, 5).join('、')}${dirty.length > 5 ? '…' : ''}）`
    return null
  }

  function deleteTask(taskId: string): void {
    const task = requireTask(taskId)
    requireSteady(taskId)
    if (task.placement || task.worktreePath) fail('TASK_IN_LOOP', '任務還在流程裡或還有 worktree，先停止或移出流程')
    deps.mutate((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== taskId) }))
    fs.rmSync(deps.taskDir(taskId), { recursive: true, force: true })
    deps.changed()
    pump()
  }

  function editTask(taskId: string, patch: { title?: string; baseBranch?: string; after?: string[] }): CanvasTask {
    const task = requireTask(taskId)
    if (task.status !== 'confirmed' || task.placement) fail('NOT_CONFIRMED', '只有還沒開始的任務可以修改')
    const ids = new Set(state().tasks.map((t) => t.id))
    const next = patchTask(taskId, (t) => ({
      ...t,
      ...(patch.title?.trim() ? { title: patch.title.trim() } : {}),
      ...(patch.baseBranch !== undefined ? { baseBranch: patch.baseBranch.trim() || undefined } : {}),
      ...(patch.after ? { after: patch.after.filter((id) => ids.has(id) && id !== taskId) } : {}),
    }))!
    deps.changed()
    return next
  }

  // ------------------------------------------------------------- activity

  function onActivity(key: string, activity: Activity): void {
    const parsed = parseCanvasKey(key)
    if (!parsed) return
    if (parsed.kind === 'research') return onResearchActivity(parsed.id, activity)
    if (parsed.kind === 'adjust') {
      if (findTask(parsed.taskId)?.adjustment?.n === parsed.n && !noteQuota(key, activity)) adjusting.onActivity(parsed.taskId, parsed.n, activity)
      return
    }
    const task = findTask(parsed.taskId)
    const run = task && currentRun(task)
    if (!task || !run || run.seq !== parsed.seq || task.adjustment) return
    if (noteQuota(key, activity)) return
    const at = activity.at ?? 0
    const w = task.waiting
    if (activity.state === 'waiting' && activity.waitingFor === 'permission') {
      if (w?.kind === 'permission') return
      wait(task.id, { kind: 'permission', reason: 'agent 等你確認權限', command: deps.pendingTool(key) })
      return
    }
    if (w && (w.kind === 'permission' || w.kind === 'no_report' || w.kind === 'question' || w.kind === 'check_failed') && activity.state === 'working' && at > w.at) {
      patchTask(task.id, (t) => ({ ...t, status: 'running', waiting: undefined }))
      deps.changed()
      return
    }
    // Between PR events a turn is the person talking to the agent: it hands nothing off.
    if (task.status !== 'running' || run.idleAt) return
    if (activity.state !== 'waiting' || activity.waitingFor !== 'input') return
    // A report is the agent's word that the node is done: a shell it left running must not hold the hand-off.
    if (activity.background && !run.reportedAt) return
    if (at <= Math.max(run.prEventAt ?? run.startedAt, run.resumedAt ?? 0)) return
    void guarded(task.id, async () => {
      const fresh = findTask(task.id)
      const r = fresh && currentRun(fresh)
      if (!fresh || fresh.status !== 'running' || fresh.adjustment || !r || r.resumedAt !== run.resumedAt || r.seq !== run.seq || r.idleAt || r.prEventAt !== run.prEventAt) return
      if (r.reportedAt) return complete(task.id)
      const message = deps.lastReply(nodeSessionKey(task.id, r.seq))?.trim()
      if (message) wait(task.id, { kind: 'question', reason: `「${currentNode(fresh)?.name ?? '步驟'}」停下來等你回覆，還沒回報結果`, message })
      else wait(task.id, { kind: 'no_report', reason: '沒有回報步驟結果' })
    })
  }

  // -------------------------------------------------------------- templates

  function saveTemplate(id: string, input: { name?: string; nodes: LoopNode[]; signals?: string }): LoopTemplate {
    const template = state().templates.find((t) => t.id === id) ?? fail('UNKNOWN_TEMPLATE', `找不到流程 ${id}`)
    const problems = validateTemplate(input.nodes)
    if (problems.errors.length) fail('INVALID_TEMPLATE', problems.errors.join('；'))
    const next: LoopTemplate = {
      ...template,
      name: input.name?.trim() || template.name,
      nodes: structuredClone(input.nodes),
      ...(input.signals === undefined ? {} : { signals: input.signals.trim() || undefined }),
      version: template.version + 1,
      updatedAt: deps.now(),
      ...(template.builtin && JSON.stringify(parseNodes(input.nodes)) !== JSON.stringify(parseNodes(template.nodes)) ? { modified: true } : {}),
    }
    deps.mutate((s) => ({ ...s, templates: s.templates.map((t) => (t.id === id ? next : t)) }))
    deps.changed()
    return next
  }

  function setGate(id: string, gate: PlanGate): LoopTemplate {
    const template = state().templates.find((t) => t.id === id) ?? fail('UNKNOWN_TEMPLATE', `找不到流程 ${id}`)
    if (id === builtinTemplateId('pr')) fail('NO_GATE', 'PR 照護沒有規格，不需要關卡')
    const next: LoopTemplate = { ...template, gate }
    deps.mutate((s) => ({ ...s, templates: s.templates.map((t) => (t.id === id ? next : t)) }))
    deps.changed()
    return next
  }

  function restoreTemplate(id: string): LoopTemplate {
    const template = state().templates.find((t) => t.id === id) ?? fail('UNKNOWN_TEMPLATE', `找不到流程 ${id}`)
    if (!template.builtin) fail('NOT_BUILTIN', '只有內建流程可以恢復內建')
    const next: LoopTemplate = { ...template, nodes: builtinNodes(template.builtin as BuiltinLoopId), signals: undefined, version: template.version + 1, modified: false, builtinRevision: BUILTIN_REVISION, updatedAt: deps.now() }
    deps.mutate((s) => ({ ...s, templates: s.templates.map((t) => (t.id === id ? next : t)) }))
    deps.changed()
    return next
  }

  function createTemplate(name: string): LoopTemplate {
    const id = `loop-${randomUUID().slice(0, 8)}`
    const template: LoopTemplate = { id, name: name.trim() || '新的流程', version: 1, nodes: newTemplateNodes(id), updatedAt: deps.now() }
    deps.mutate((s) => ({ ...s, templates: [...s.templates, template] }))
    deps.changed()
    return template
  }

  function deleteTemplate(id: string): void {
    const template = state().templates.find((t) => t.id === id) ?? fail('UNKNOWN_TEMPLATE', `找不到流程 ${id}`)
    if (template.builtin) fail('BUILTIN_TEMPLATE', '內建流程不能刪除')
    if (state().tasks.some((t) => t.placement?.templateId === id && t.status !== 'done')) {
      fail('TEMPLATE_IN_USE', '還有任務在這個流程裡執行或排隊，不能刪除')
    }
    deps.mutate((s) => ({ ...s, templates: s.templates.filter((t) => t.id !== id) }))
    deps.changed()
  }

  function setPlanning(planning: PlanningAgent): void {
    deps.mutate((s) => ({ ...s, settings: { ...s.settings, planning } }))
    deps.changed()
  }

  function setMaxRunning(max: number | null): void {
    if (max !== null && (!Number.isInteger(max) || max < 1 || max > 50)) fail('INVALID_LIMIT', '同時執行上限要是 1 到 50，或不限')
    deps.mutate((s) => ({ ...s, settings: { ...s.settings, maxRunning: max } }))
    deps.changed()
    pump()
  }

  // ------------------------------------------------------------- lifecycle

  /** After a host restart: re-follow live sessions, flag the ones that died, restart PR watches. */
  async function resume(): Promise<void> {
    night.expire()
    const s = state()
    for (const r of s.researches) {
      const key = researchSessionKey(r.id)
      if (await deps.sessionAlive(key)) {
        deps.track({ taskId: key, agent: r.agent, worktreePath: deps.researchDir(r.id), sessionId: r.agent === 'claude' ? r.sessionId : undefined, since: r.createdAt })
      }
      const doing = deps.activity(key)
      if (doing?.state !== 'working') await closeResearchSession(r.id)
      if (r.autoPass && (doing?.state === 'waiting' || !(await deps.sessionAlive(key)))) await passGate(r.id)
    }
    for (const task of s.tasks) {
      if (task.adjustment) {
        await adjusting.resume(task)
        continue
      }
      if (!task.placement || task.status === 'done' || task.status === 'confirmed' || task.status === 'queued') continue
      const run = currentRun(task)
      const node = currentNode(task)
      if (run && node && !SESSIONLESS.includes(node.kind)) {
        const key = nodeSessionKey(task.id, run.seq)
        if (run.idleAt) {
          // Between PR events: the next one resumes a session that ended meanwhile.
          deps.track({ taskId: key, agent: node.agent, worktreePath: task.worktreePath!, sessionId: run.sessionId, since: run.startedAt })
          if (task.status === 'running') startWatch(task.id)
        } else if (await deps.sessionAlive(key)) {
          deps.track({ taskId: key, agent: node.agent, worktreePath: task.worktreePath!, sessionId: run.sessionId, since: run.startedAt })
          const a = deps.activity(key)
          if (a) onActivity(key, a)
        } else if (task.status === 'running' && !(task.quotaWait && run.sessionId)) {
          if (night.mayRerun(task.id)) await guarded(task.id, () => rerun(task.id))
          else wait(task.id, { kind: 'session_lost', reason: `「${node.name}」的 session 已經結束（VibeFlow 重新啟動過）` })
        }
      } else if (node?.kind === 'watch_pr' && task.status === 'running') {
        startWatch(task.id)
      } else if (!run && task.status === 'running') {
        // The last host ended while making its worktree.
        await guarded(task.id, () => startTask(task.id))
      }
    }
    pump()
    night.tick()
    deps.quotaChanged()
  }

  /** Whether a session key is one the canvas is using now. */
  function knowsKey(key: string): boolean {
    const parsed = parseCanvasKey(key)
    if (!parsed) return false
    if (parsed.kind === 'research') return Boolean(findResearch(parsed.id))
    const task = findTask(parsed.taskId)
    if (parsed.kind === 'adjust') return task?.adjustment?.n === parsed.n
    return Boolean(task?.runs.some((r) => r.seq === parsed.seq))
  }

  /** The working folder of a canvas session, for attaching to it. */
  function sessionCwd(key: string): string | null {
    const parsed = parseCanvasKey(key)
    if (!parsed) return null
    if (parsed.kind === 'research') return findResearch(parsed.id) ? deps.researchDir(parsed.id) : null
    if (parsed.kind === 'adjust') return findTask(parsed.taskId) ? adjusting.dirOf(parsed.taskId, parsed.n) : null
    return findTask(parsed.taskId)?.worktreePath ?? null
  }

  const adjusting = createAdjusting({
    deps, fail, guarded, findTask, requireTask, patchTask, patchRun, wait, pump, enterNode, startTask, startWatch,
    handPrEvent, reopenRun, endRun, stopLoop, workBlocker: unplaceBlocker, siblingsOf, gateOf, newTask: newTaskFrom,
  })

  const night = createShift({
    deps, fail, state, guarded, findTask, requireTask, requireSteady, patchTask, wait, pump, startWatch,
    placeForNight: (taskId, templateId) => placeAll([{ taskId, templateId }], true),
  })

  return {
    night: {
      add: night.add,
      remove: night.remove,
      startNow: night.startNow,
      order: night.order,
      start: () => night.start('user'),
      end: () => night.end('user'),
      tick: night.tick,
      settings: night.settings,
      seen: night.seen,
      checksDone: night.checksDone,
    },
    adjust: adjusting.adjust,
    changeFlow: adjusting.changeFlow,
    versions: adjusting.versions,
    basedOn,
    adjustDone(key: string, input: { effect: AdjustEffect; kind?: ResearchKind; reason?: string }) {
      const parsed = parseCanvasKey(key)
      if (parsed?.kind !== 'adjust') fail('NOT_AN_ADJUSTMENT', '這不是評估調整的 session')
      return adjusting.report(parsed.taskId, parsed.n, input)
    },
    submit,
    createResearch,
    reportKind,
    researchDone: (id: string) => researchDone(id),
    recheckResearch,
    setResearchKind,
    continueResearch,
    saveProposals,
    confirmResearch,
    deleteResearch,
    adoptPr,
    place,
    unplace,
    stopLoop: (id: string) => guarded(id, () => stopLoop(id)),
    rerun: (id: string) => guarded(id, () => rerun(id)),
    goBack: (id: string, nodeId: string, note?: string) => guarded(id, () => goBack(id, nodeId, note)),
    decide,
    deleteTask,
    editTask,
    checkPrNow,
    report,
    onActivity,
    saveTemplate,
    setGate,
    setPlanning,
    restoreTemplate,
    createTemplate,
    deleteTemplate,
    setMaxRunning,
    quotaWaits,
    deferQuota,
    resumeQuota,
    resume,
    pump,
    knowsKey,
    sessionCwd,
    setTasteScoring(taskId: string, patch: Partial<Pick<CanvasTask, 'tasteScoring' | 'tasteCandidates'>>): boolean {
      if (!findTask(taskId)) return false
      patchTask(taskId, (t) => ({ ...t, ...patch }))
      deps.changed()
      return true
    },
    stopAll: () => {
      night.stopChecks()
      deps.watcher.stopAll()
    },
    /** Resolves once no task or research has an operation in flight. */
    async idle(): Promise<void> {
      while (busy.size) await Promise.all([...busy.values()])
    },
  }
}

export type CanvasEngine = ReturnType<typeof createCanvasEngine>
