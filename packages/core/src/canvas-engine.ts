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
  RESEARCH_KIND_LABELS,
  RESEARCH_ROUTES,
  ROUTE_LABELS,
  SESSIONLESS,
  builtinNodes,
  builtinTemplateId,
  cloudNodes,
  currentNode,
  currentRun,
  criteriaContract,
  criteriaIds,
  criteriaReportProblems,
  deliverableProblems,
  parseNodes,
  BUILTIN_REVISION,
  asksPerson,
  endsOnQuestion,
  extractCriteria,
  gatePass,
  inCloud,
  judgeOutcome,
  lockOutcome,
  newTemplateNodes,
  nodeSessionKey,
  parseCanvasKey,
  parseCriteriaReport,
  parseProposals,
  parseScope,
  repeatedFailure,
  repeatedKeys,
  section,
  quickProblems,
  researchProblems,
  adjustSessionKey,
  researchSessionKey,
  sameCloud,
  scopeSize,
  startable,
  stoppedDeps,
  waitingRing,
  FILES_KEPT,
  validateTemplate,
  writeViolations,
  type BuiltinLoopId,
  type CanvasPlacement,
  type CanvasState,
  type CanvasTask,
  type CanvasWaiting,
  type CloudEnvironment,
  type CloudSession,
  type CriteriaContract,
  type LoopNode,
  type LoopTemplate,
  type KindChoice,
  type NodeRun,
  type PlanApproval,
  type PlanGate,
  type PlanningAgent,
  type PlanSchedule,
  type PlanWaiting,
  type Research,
  type ResearchKind,
  type ResearchRoute,
  type RouteChoice,
  type RunResult,
  type WorktreeMark,
  type TaskProposal,
} from './canvas'
import { writeAttachmentsTo, type AttachmentInput } from './attachments'
import {
  PLAN_GO_ON,
  STEP_GO_ON,
  cloudBrief,
  criteriaReportFormat,
  deliverableFormat,
  planChangedMessage,
  planGuide,
  stageGuide,
  GUIDE_FILE,
  nodeBrief,
  planReminder,
  prEventMessage,
  researchPrompt,
  researchSystemPrompt,
  runLine,
  unfinishedMessage,
  type PriorReport,
  type Restore,
} from './canvas-brief'
import { brokenLocks, changesSince, checkNode, foundFiles, researchChanges, workingFiles, worktreeMark } from './canvas-checks'
import { currentVersion, type AdjustAction, type AdjustEffect } from './canvas-adjust'
import { WAIT_ACTIONS, planActions, type DecideAction, type PlanAction } from './factory-view'
import { createAdjusting } from './canvas-adjusting'
import { QUIT_AT_ONCE, nightOpenings } from './canvas-night'
import type { PreflightResult } from './canvas-preflight'
import type { InstallResult, WorktreeDependencies } from './worktree-deps'
import { batchViews, givenFiles, MAX_SEND_BACKS, parseBatches, storyProblems, nextRole, planOrder, rolesBefore, sizeOf, STAGE_FILES, STAGE_LABELS, stageOf, stageProblems, type StageFiles, type StageRole } from './canvas-stages'
import { plannerOf, readsCold, roleAgent, stepMethods, withRoleAgents, type MethodId, type RoleId, type RolesSettings } from './canvas-roles'
import { createShift } from './canvas-shift'
import { scopeViolations, taskChanges } from './canvas-scope'
import type { AgentCliId } from './agents'
import { SCRATCH_DIR_NAME } from './artifacts'
import type { AgentEffort } from './effort'
import { readUnsavedWork, type PrStatus } from './git'
import type { LaunchSpec } from './launch'
import { frameMessage } from './mailbox'
import type { PermissionRequest } from './permission-request'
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
  dependencies?: WorktreeDependencies
}

export interface CanvasDeps {
  now(): number
  read(): CanvasState
  mutate(fn: (state: CanvasState) => CanvasState): CanvasState
  /** Something on the canvas changed: tell the frontends. */
  changed(): void
  /** A plan or a task stopped for the person or finished, or a plan is ready to be confirmed. */
  notify(kind: 'waiting' | 'done' | 'ready', item: CanvasTask | Research): void
  researchDir(id: string): string
  taskDir(id: string): string
  readText(file: string): string | null
  /** The shipped duty and method of a role, with what the person added to it. */
  roleText(role: RoleId, methods: readonly MethodId[], extra?: string): string

  /** A launch command for the spec, with the library, Auto Mode and CLI environment added. */
  command(spec: Omit<LaunchSpec, 'library' | 'autoMode' | 'claudeFullscreen'> & { key: string; projectPath: string }): Promise<string>
  /** Whether the agent can reach the VibeFlow CLI. */
  canWrite(): Promise<boolean>
  startSession(key: string, cwd: string, command: string): Promise<void>
  killSession(key: string): Promise<void>
  sessionAlive(key: string): Promise<boolean>
  /** Hand text to the agent as a person's message, once its input box is free; given up as soon as `still` says no. */
  deliver(key: string, text: string, still?: () => boolean): Promise<void>
  /** Why a person's words would have to wait, or could not go to the agent at all; null = they go out at once. */
  unready(key: string): Promise<string | null>
  /** Raw keys, for answering a permission prompt. */
  keys(key: string, data: string): void
  track(target: ProgressTarget): void
  untrack(key: string): void
  activity(key: string): Activity | null
  /** Let a moment pass; tests do not wait. */
  pause(ms: number): Promise<void>
  /** Claude wrote this conversation down, so `--resume` finds it. */
  conversationExists(cwd: string, sessionId: string): boolean
  transcripts(key: string): string[]
  usage(key: string): TokenUsage | undefined
  /** The agent's last reply in the session, out of its transcript. */
  lastReply(key: string): string | undefined

  /** A worktree for the task: on its own `branch` where that is set, which exists then, else on a new one. */
  provision(task: CanvasTask): Promise<ProvisionedTask>
  installDependencies(task: CanvasTask): Promise<InstallResult>
  cancelInstall(worktreePath: string): Promise<void>
  removeWorktree(projectPath: string, worktreePath: string): Promise<void>
  deleteBranch(projectPath: string, branch: string): Promise<void>
  git(cwd: string, args: string[]): Promise<string>
  prStatus(worktree: string): Promise<PrStatus | null>
  /** An existing PR's branch and link, for taking it over. */
  lookUpPr(projectPath: string, pr: number): Promise<{ number: number; url: string; title: string; branch: string; base: string; repo: string; mine: boolean }>
  /** Hand the task to a new session in the cloud. `cwd` has the branch checked out that it starts from; `ended` is called when it is known to be over. */
  openCloud(target: CloudEnvironment, cwd: string, prompt: string, ended: () => void): Promise<{ id: string; url?: string }>
  tellCloud(session: CloudSession, cwd: string, text: string, ended: () => void): Promise<void>
  /** The PR a cloud session opened, by its number once that is known; null = none yet. */
  cloudPr(task: CanvasTask, find: { number: number } | { mark: string; since: number }): Promise<CloudPr | null>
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

export interface CloudPr {
  number: number
  url: string
  state: string
  branch: string
  base: string
}

export interface CreateResearchInput {
  title: string
  background: string
  projectPath: string
  agent: AgentCliId
  model?: string
  effort?: AgentEffort
  schedule?: PlanSchedule
  /** The person said what kind of work it is; the agent does not judge it. */
  kind?: ResearchKind
  /** The person said how big it is. */
  route?: ResearchRoute
  attachments?: AttachmentInput[]
  /** One batch of a large order. */
  batch?: { parentId: string; batchKey: string }
  /** Where its tasks run once the plan is confirmed. */
  cloud?: CloudEnvironment
  /** The number the order is found again by; see factory-orders.ts. */
  origin?: string
}

export interface SubmitInput extends Omit<CreateResearchInput, 'title' | 'background'> {
  text: string
}

export type { DecideAction, PlanAction }

export const REMIND_MESSAGE = '這個節點還沒回報結果。做完了請執行 VF canvas node done（判定節點加 --verdict 與 --report）；還沒做完就繼續。如果你在等使用者回答，就把問題寫在最後的回覆裡停下，不要回報完成。'

export const QUOTA_RESUME_MESSAGE = '用量額度已經重置。請從中斷的地方繼續剛才的工作。'

/** Only at the start: a link further on is something the text refers to. */
const PR_LINK = /^<?https?:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)(?:[/?#][\w/?#=&.%+~-]*)?/i
const ATTACHMENTS = 'attachments'
const ARTIFACTS = 'artifacts'
/** Times one step or plan is brought back by itself before the person is asked. */
const MAX_REOPENS = 3
/** Times a step is sent back to finish what the hand-off check missed. */
const MAX_FIXES = 2
/** An agent that shows nothing this long after its process began is held up by something. */
const SILENT_MS = 90_000
/** A turn's end can be heard before its last words are on the disk. */
const REPLY_MS = 500
/** A computer that shuts down ends the agents before the host: only an exit the host outlives is one to tell of. */
const EXIT_MS = 3000
/** Lets everything in a worktree pass: nobody can tell what it held before. */
const UNKNOWN: WorktreeMark = { files: {} }
/** How long a turn that left something running is taken to wait for it. */
const BACKGROUND_MS = 15 * 60_000
const UNREADABLE = 'git 讀不到這個 worktree 的狀態，沒辦法確認有沒有還沒保存的內容'
const AT_ONCE = `的 agent ${QUIT_AT_ONCE}了，可能沒有安裝、沒有登入，或設定有問題`
const SILENT = 'agent 一直沒有動靜，可能停在信任資料夾或登入的畫面'
/** The person acted: what VibeFlow tried by itself starts over. */
const FRESH = { fixes: undefined, reminded: undefined, firstReply: undefined, reopened: undefined }
/** What a batch's plan is given of its order, in its own folder. */
const ORDER_FILES = ['order-spec.md', 'ux.md', 'architecture.md', 'previous.md']
const CHANGED_DECISIONS = '共用決策的變更'
const PLAN_FRESH = { handoff: undefined, reminded: undefined, firstReply: undefined, reopened: undefined }
/** At work again without the page: maybe the person in the terminal, maybe the agent by itself, so the limits stay. */
const TALKED = { firstReply: undefined }
/** Waits that end by themselves when the agent is seen at work again. */
const PLAN_TALKS: readonly (PlanWaiting['kind'])[] = ['question', 'no_report', 'permission']
const STEP_TALKS: readonly CanvasWaiting['kind'][] = ['question', 'no_report', 'permission', 'check_failed']
const TITLE_MAX = 80
const REASON_MAX = 500

const CHECK_FAILED = '換手前的檢查沒過：'
/** How often GitHub is asked whether a cloud session has opened its PR. */
const CLOUD_POLL_MS = 60_000
/** A cloud session says nothing on its own: this long without a PR, the person is asked. */
const CLOUD_QUIET_MS = 2 * 60 * 60_000
/** Its turn is over; a PR it just opened can take a moment to show. */
const CLOUD_ENDED_MS = 3 * 60_000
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

  /** Work nobody waits for. An error in it is written down: left alone it would end the host. */
  function later(work: Promise<unknown>): void {
    work.catch((err: unknown) => console.error('[canvas]', err))
  }

  const soon = (id: string, fn: () => Promise<unknown>) => later(guarded(id, fn))

  /** What the person wants done at once: a message still waiting for the input box to be free is given up for it. */
  const cutting = new Set<string>()
  function atOnce<T>(id: string, fn: () => Promise<T>): Promise<T> {
    cutting.add(id)
    return guarded(id, () => {
      cutting.delete(id)
      return fn()
    })
  }
  const deliver = (id: string, key: string, text: string) => deps.deliver(key, text, () => !cutting.has(id))

  const state = () => deps.read()
  const findTask = (id: string) => state().tasks.find((t) => t.id === id)
  const findResearch = (id: string) => state().researches.find((r) => r.id === id)

  function requireTask(id: string): CanvasTask {
    return findTask(id) ?? fail('UNKNOWN_CANVAS_TASK', `找不到工廠任務 ${id}`)
  }
  function requireResearch(id: string): Research {
    return findResearch(id) ?? fail('UNKNOWN_RESEARCH', `找不到研究 ${id}`)
  }

  /** The session at work on the plan now: a role that took over has one of its own. */
  const planKey = (id: string) => researchSessionKey(findResearch(id) ?? { id })
  /** A session of a role that has handed over is history. */
  const isCurrent = (key: string, id: string) => planKey(id) === key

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
  function patchPlace(taskId: string, fn: (p: CanvasPlacement) => CanvasPlacement): void {
    patchTask(taskId, (t) => (t.placement ? { ...t, placement: fn(t.placement) } : t))
  }

  function wait(taskId: string, w: Omit<CanvasWaiting, 'at'>): void {
    const task = patchTask(taskId, (t) => ({ ...t, status: 'waiting', stops: (t.stops ?? 0) + 1, quotaWait: undefined, waiting: { ...w, at: deps.now() } }))
    deps.changed()
    // Not for a stop the person is ending the task over this very moment.
    if (task && !cutting.has(taskId)) deps.notify('waiting', task)
    night.noteWait(taskId, w)
    soon(taskId, () => rest(taskId))
    pump()
  }

  // ----------------------------------------------------- whose change it is
  //
  // A step answers for what its agents change, never for what the person does.
  // Git cannot tell the two apart, but time can: while no agent has the step in
  // hand, every change is the person's. `rest` takes down how an agent left the
  // worktree, and `settle` notes what is different once one goes on. Everything
  // that sends a step on goes through `launchRun`, `tellRun`, `complete` or
  // `answerDialog`, which settle first.

  /** An agent has the task's step in hand, as far as anybody knows. */
  function inHand(task: CanvasTask): boolean {
    return task.status === 'running' && atWork(task) && !SESSIONLESS.includes(currentNode(task)?.kind ?? 'finish') && !task.quotaWait && !task.adjustment
  }

  /** No agent has the step in hand from here on: it waits, was stopped, or is between two events of its PR. */
  async function rest(taskId: string): Promise<void> {
    const resting = () => {
      const task = findTask(taskId)
      return task?.placement && !task.placement.left && task.worktreePath && !inHand(task) ? task : null
    }
    const task = resting()
    if (!task) return
    const left = (await worktreeMark(task.worktreePath!)) ?? UNKNOWN
    if (resting()) patchPlace(taskId, (p) => ({ ...p, left }))
  }

  /** An agent, or the check of its work, comes next: what changed since the last one stopped is the person's. False when git cannot say. */
  async function settle(taskId: string): Promise<boolean> {
    const task = findTask(taskId)
    const p = task?.placement
    if (!p?.left || !task?.worktreePath) return true
    const now = await worktreeMark(task.worktreePath)
    // Asked again before the next check, which then counts all until there as the person's: never the other way round.
    if (!now) return false
    const locked = new Set(p.locks.flatMap((l) => l.files))
    const changed = p.left.sha ? await changesSince(task.worktreePath, p.left, now, locked, atWork(task)).catch(() => null) : null
    patchPlace(taskId, (q) => ({
      ...q,
      left: undefined,
      ...(changed ? { theirs: Object.fromEntries(Object.entries({ ...q.theirs, ...changed }).slice(-2 * FILES_KEPT)) } : { handoffSha: now.sha, theirs: now.files }),
    }))
    return true
  }

  /** The step is done, or the person lets it pass: the next one starts from how everything is now. Null when git cannot say. */
  async function handOver(taskId: string): Promise<string | null> {
    const { worktreePath } = requireTask(taskId)
    const now = worktreePath ? await worktreeMark(worktreePath) : null
    if (!now?.sha) return null
    patchPlace(taskId, (p) => ({ ...p, handoffSha: now.sha, theirs: now.files, left: undefined }))
    return now.sha
  }

  // ---------------------------------------------------------------- sessions

  /** Sessions this host follows: since when the process runs, since when anybody watches it, and whether it has shown any sign of life. */
  const followed = new Map<string, { since: number; watched: number; lives?: boolean }>()

  async function startSession(key: string, cwd: string, command: string): Promise<void> {
    const now = deps.now()
    followed.set(key, { since: now, watched: now })
    await deps.startSession(key, cwd, command)
  }

  /** Follow a session that an earlier host started. */
  function follow(target: ProgressTarget): void {
    followed.set(target.taskId, { since: target.since ?? 0, watched: deps.now() })
    deps.track(target)
  }

  function targetOf(key: string): ProgressTarget | null {
    const parsed = parseCanvasKey(key)!
    if (parsed.kind === 'research') {
      const r = findResearch(parsed.id)
      return r && isCurrent(key, r.id) ? planTarget(r) : null
    }
    const task = findTask(parsed.taskId)
    if (parsed.kind === 'adjust') return task?.adjustment ? adjusting.target(task) : null
    const run = task && currentRun(task)
    const node = task && currentNode(task)
    return run && node && task.worktreePath ? runTarget(task, node, run) : null
  }

  /** An agent went on without the page: what the person changed before that is still theirs. */
  async function settleAtWork(taskId: string): Promise<void> {
    const task = findTask(taskId)
    if (task && inHand(task)) await settle(taskId)
  }

  /** A person's words are refused where they would have to wait: they would take them as sent. */
  async function requireReady(key: string): Promise<void> {
    const why = (await deps.sessionAlive(key)) ? await deps.unready(key) : null
    if (!why) return
    showDialog(key)
    fail('NOT_READY', why)
  }

  /** A dialog that came up while nobody asked about the session is what holds it up. */
  function showDialog(key: string): void {
    const a = deps.activity(key)
    if (a?.state === 'waiting' && a.waitingFor === 'permission') onActivity(key, a)
  }

  /** What the agent said as its turn ended; undefined also when it is at work again. */
  async function replyAt(key: string): Promise<string | undefined> {
    await deps.pause(REPLY_MS)
    return deps.lastReply(key)?.trim() || undefined
  }

  /**
   * Whether a session can come back as the same conversation. One that ended
   * before it was written down has nothing to return to: resuming it would
   * start an agent that was told only to go on.
   */
  const canResume = ({ worktreePath, sessionId }: ProgressTarget): boolean => Boolean(sessionId && deps.conversationExists(worktreePath, sessionId))

  /** Answer the dialog the person read and no other: Enter takes whatever is up. */
  async function answerDialog(id: string, key: string, action: 'allow' | 'deny', request: PermissionRequest | undefined, opts: { note?: string; requestId?: string }, clear: () => void): Promise<void> {
    if (action === 'allow') {
      if (!request || request.truncated) fail('UNKNOWN_PROMPT', '看不到完整的請求，請在終端機裡處理')
      if ((opts.requestId && opts.requestId !== request.id) || deps.activity(key)?.request?.id !== request.id) fail('STALE_PROMPT', '請求已經換了，請看新的內容')
      deps.keys(key, '\r')
      return clear()
    }
    deps.keys(key, '\x1b')
    clear()
    if (opts.note?.trim()) await deliver(id, key, frameMessage('person', opts.note.trim()))
  }

  // ---------------------------------------------------------------- research

  /** The plan cannot go on without the person. */
  function planWait(id: string, w: Omit<PlanWaiting, 'at'>): void {
    const plan = patchResearch(id, (r) => ({ ...r, status: 'waiting', waiting: { ...w, at: deps.now() } }))
    deps.changed()
    if (plan) deps.notify('waiting', plan)
  }

  function researchFiles(id: string): StageFiles & { scope: string | null } {
    const dir = deps.researchDir(id)
    const read = (name: string) => deps.readText(path.join(dir, name))
    return { spec: read('spec.md'), plan: read('plan.md'), tasks: read('tasks.json'), conclusion: read('conclusion.md'), scope: read('scope.json'), brief: read('brief.md'), ux: read('ux.md'), architecture: read('architecture.md'), batches: read('batches.json') }
  }

  /** What the plan still lacks for its size and kind, in the agent's words. */
  function planProblems(r: Research, files = researchFiles(r.id)): string[] {
    const role = stageOf(r)
    if (role !== 'intake') return [...takenOver(r, role), ...stageProblems(role, r.kind, files)]
    if (r.parentId) return [...researchProblems(r.kind, files), ...storyProblems(files.tasks)]
    if (sizeOf(r) === 'large') return ['還沒回報這次需要哪些角色：VF canvas research route large --kind <類型> --with <角色> --reason "<理由>"']
    if (r.route !== 'quick' || !r.kind || r.kind === 'investigation') return researchProblems(r.kind, { ...files, scope: r.asksScope ? files.scope : undefined })
    const { problems, tooBig } = quickProblems(files)
    if (!tooBig) return problems
    return [...problems, r.routeByUser
      ? '範圍已經超過「小改動」，但這個規模是使用者指定的，不要自己改。把超出的部分寫在最後的回覆停下來問使用者'
      : `範圍已經超過「小改動」：改報 VF canvas research route standard --reason "<理由>"，再依更新後的 ${GUIDE_FILE} 補齊規格`]
  }

  const given = (id: string, file = '') => path.join(deps.researchDir(id), 'given', file)

  /** Files of an earlier role that were changed since this one began. */
  function takenOver(r: Research, role: StageRole): string[] {
    return givenFiles(r, role).flatMap(({ file, owner }) => {
      const before = deps.readText(given(r.id, file))
      if (before === null || before === deps.readText(path.join(deps.researchDir(r.id), file))) return []
      return [`${file} 由${STAGE_LABELS[owner]}負責，不能改。用 given/${file} 蓋回去${owner === 'analyst' ? '' : `；真的有缺口就用 VF canvas research back ${owner} --reason "<理由>" 退回`}`]
    })
  }

  /** Null while the kind is still open, or when the roles take over. */
  function guideOf(r: Research): string | null {
    const role = stageOf(r)
    const { templates, settings } = state()
    if (role !== 'intake') {
      const methods: MethodId[] = role === 'po' ? ['slicing', 'readiness'] : role === 'pm' && r.kind === 'bug' ? ['debug'] : role === 'pm' && r.kind === 'refactor' ? ['refactor'] : []
      return stageGuide({ role, text: deps.roleText(role, methods, settings.roles?.[role]?.extra), kind: r.kind, roles: r.roles ?? [], templates })
    }
    const route = sizeOf(r) ?? 'standard'
    if (!r.kind || route === 'large' || route === 'clarify') return null
    const by = r.parentId ? { role: 'po' as const, methods: ['slicing', 'readiness'] as MethodId[] } : plannerOf(route, r.kind)
    return planGuide({ route, kind: r.kind, batch: Boolean(r.parentId), role: by ? deps.roleText(by.role, by.methods, settings.roles?.[by.role]?.extra) : '', templates })
  }

  function writeGuide(id: string): void {
    const text = guideOf(requireResearch(id))
    if (text === null) return
    fs.mkdirSync(deps.researchDir(id), { recursive: true })
    fs.writeFileSync(path.join(deps.researchDir(id), GUIDE_FILE), text)
  }

  function planTarget(r: Research): ProgressTarget {
    return { taskId: researchSessionKey(r), agent: r.agent, worktreePath: deps.researchDir(r.id), sessionId: r.agent === 'claude' ? r.sessionId : undefined, since: r.stages?.at(-1)?.startedAt ?? r.createdAt }
  }

  /** What a batch's plan is told of its order. */
  function batchBrief(r: Research) {
    const order = r.parentId ? findResearch(r.parentId) : undefined
    const batch = order?.batches?.find((b) => b.key === r.batchKey)
    if (!order || !batch) return undefined
    const files = ORDER_FILES.filter((f) => deps.readText(path.join(deps.researchDir(r.id), f)) !== null)
    return { order: order.title, title: batch.title, goal: batch.goal, criteria: batch.criteria, files }
  }

  /** Start planning, or with `back` go on in its own conversation where there is one; `say` is the next thing it is told. */
  async function launchResearch(id: string, { back = false, say }: { back?: boolean; say?: string } = {}): Promise<void> {
    const r = findResearch(id)
    // Deleted while this waited its turn.
    if (!r) return
    const key = researchSessionKey(r)
    const cwd = deps.researchDir(r.id)
    fs.mkdirSync(cwd, { recursive: true })
    const target = planTarget(r)
    const resume = back && canResume(target)
    // With what it was being told when its session went away.
    const owed = [r.telling === say ? undefined : r.telling, say].filter(Boolean).join('\n\n')
    // A confirmed plan is only opened for the person to ask it things.
    const told = resume ? owed || (r.status === 'confirmed' ? '' : PLAN_GO_ON) : ''
    const canWrite = await deps.canWrite()
    // Nothing is left for the agent to judge.
    const role = stageOf(r)
    const guided = canWrite && role === 'intake' && Boolean(r.parentId || (r.kindByUser && (r.routeByUser || r.kind === 'investigation'))) && sizeOf(r) !== 'large'
    if (guided || role !== 'intake') writeGuide(id)
    const own = role === 'intake' ? [] : STAGE_FILES[role] ?? []
    const brief = {
      title: r.title, background: r.background, projectPath: r.projectPath, kind: r.kindByUser ? r.kind : undefined, route: r.routeByUser ? r.route : undefined, guided, templates: state().templates,
      attachments: r.attachments?.map((name) => path.join(cwd, ATTACHMENTS, name)), canWrite,
      batch: batchBrief(r),
      briefed: r.stages?.some((x) => x.role === 'analyst'),
      ...(role === 'intake' ? {} : {
        stage: {
          role, given: givenFiles(r, role).filter((g) => deps.readText(path.join(cwd, g.file)) !== null), back: rolesBefore(r, role), note: r.stages!.at(-1)!.note,
          again: own.some((file) => deps.readText(path.join(cwd, file)) !== null),
        },
      }),
    }
    const command = await deps.command({
      key,
      projectPath: r.projectPath,
      agent: r.agent,
      model: r.model,
      effort: r.effort,
      systemPrompt: researchSystemPrompt(brief),
      // Started from the beginning it knows the brief, not what was said since.
      prompt: [researchPrompt(brief), !resume && owed].filter(Boolean).join('\n\n'),
      cwd,
      sessionId: r.sessionId,
      resume,
      ...(told ? { resumePrompt: told } : {}),
      readDirs: r.agent === 'claude' ? [r.projectPath] : [],
      denyWrite: [r.projectPath],
      codexSandbox: 'workspace-write',
    })
    patchResearch(r.id, (q) => ({ ...q, askedAt: deps.now(), ...(owed ? { telling: owed } : {}) }))
    await startSession(key, cwd, command)
    deps.track(target)
    if (owed) heard(r.id)
  }

  /** It went out. */
  function heard(id: string): void {
    patchResearch(id, (q) => ({ ...q, telling: undefined }))
  }

  /** The files as they are named in `<dir>/attachments/`. */
  function keepAttachments(dir: string, inputs: readonly AttachmentInput[] | undefined): string[] {
    return inputs?.length ? writeAttachmentsTo(path.join(dir, ATTACHMENTS), [...inputs]).map((a) => path.basename(a.path)) : []
  }

  async function createResearch(input: CreateResearchInput, seed?: (dir: string) => void): Promise<Research> {
    const id = randomUUID().slice(0, 8)
    seed?.(deps.researchDir(id))
    const attachments = keepAttachments(deps.researchDir(id), input.attachments)
    const planSha = (await deps.git(input.projectPath, ['rev-parse', 'HEAD']).catch(() => '')).trim()
    const route = input.kind === 'investigation' ? undefined : input.route
    const planner: PlanningAgent = { agent: input.agent, ...(input.model ? { model: input.model } : {}), ...(input.effort ? { effort: input.effort } : {}) }
    const analyst = roleAgent(state().settings.roles, 'analyst', planner)
    const sessionId = randomUUID()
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
      sessionId,
      asksScope: true,
      ...(input.kind ? { kind: input.kind, kindByUser: true, kindHistory: [{ kind: input.kind, by: 'user' as const, at: deps.now() }] } : {}),
      ...(route ? { route, routeByUser: true, routeHistory: [{ route, by: 'user' as const, at: deps.now() }] } : {}),
      ...(route === 'clarify' ? { planner, ...analyst, stages: [{ n: 1, role: 'analyst' as const, ...analyst, startedAt: deps.now(), sessionId }] } : {}),
      ...(attachments.length ? { attachments } : {}),
      ...(input.schedule === 'night' ? { schedule: 'night' as const } : {}),
      ...(input.cloud ? { cloud: input.cloud } : {}),
      ...(input.origin ? { origin: input.origin } : {}),
      ...(input.batch ?? {}),
      ...(planSha ? { planSha } : {}),
      baseline: await workingFiles(input.projectPath),
    }
    const { batch } = input
    // In one write: a host that ends in between must not plan the batch twice, or never.
    deps.mutate((s) => ({
      ...s,
      researches: [
        ...s.researches.map((r) => (r.id === batch?.parentId ? { ...r, batches: r.batches?.map((b) => (b.key === batch.batchKey ? { ...b, researchId: id, cancelled: undefined } : b)) } : r)),
        research,
      ],
    }))
    deps.changed()
    await guarded(id, () => launchResearch(id)).catch((err: unknown) => {
      planWait(id, { kind: 'launch_failed', reason: `規劃啟動失敗：${(err as Error).message.slice(0, REASON_MAX)}` })
    })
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
    requireIntake(r)
    if (r.route === 'large' && kind !== 'investigation') fail('ROLES_MISSING', '這份規劃是大型，連同需要的角色一起回報：VF canvas research route large --kind <類型> --with <角色> --reason "<理由>"')
    if (!r.kindByUser) patchResearch(id, (q) => ({ ...q, kind, kindHistory: withKind(q, kind, 'agent', reason), handoff: undefined, roles: undefined, rolesReason: undefined, batches: undefined }))
    writeGuide(id)
    deps.changed()
    return requireResearch(id)
  }

  function withRoute(r: Research, route: ResearchRoute, by: RouteChoice['by'], reason?: string): RouteChoice[] {
    const text = reason?.trim().slice(0, REASON_MAX)
    return [...(r.routeHistory ?? []), { route, by, at: deps.now(), ...(text ? { reason: text } : {}) }].slice(-20)
  }

  /** `vibeflow canvas research route`: how big the order is, unless the person said so. */
  function reportRoute(id: string, route: ResearchRoute, opts: { kind?: ResearchKind; with?: RoleId[]; reason?: string } = {}): Research {
    if (!RESEARCH_ROUTES.includes(route)) fail('INVALID_ROUTE', `未知的規模 ${route}`)
    const r = requireResearch(id)
    if (r.status === 'confirmed') fail('RESEARCH_CONFIRMED', '這個規劃已經確認，不能改規模')
    requireIntake(r)
    if (r.routeByUser && route !== r.route) fail('ROUTE_CHOSEN', `使用者指定了「${ROUTE_LABELS[r.route!]}」，不能改。覺得不適合時，把原因寫在最後的回覆停下來問使用者`)
    if (route === 'clarify') {
      if (r.stages) fail('ALREADY_CLEAR', '這件事已經釐清過，結論在 brief.md。選小改動、一般或大型')
      patchResearch(id, (q) => ({ ...q, route, ...(q.routeByUser ? {} : { routeHistory: withRoute(q, route, 'agent', opts.reason) }), handoff: { role: 'analyst' } }))
      deps.changed()
      return requireResearch(id)
    }
    const kind = r.kindByUser ? r.kind : opts.kind ?? r.kind
    if (!kind) fail('MISSING_KIND', '還沒有判斷類型，加上 --kind feature、bug 或 refactor')
    if (kind === 'investigation') fail('NO_ROUTE', '調查不分規模，用 VF canvas research kind investigation 回報')
    patchResearch(id, (q) => ({
      ...q,
      route,
      ...(q.routeByUser ? {} : { routeHistory: withRoute(q, route, 'agent', opts.reason) }),
      ...(q.kind === kind ? {} : { kind, kindHistory: withKind(q, kind, 'agent', opts.reason) }),
      ...(route === 'large'
        ? { roles: planOrder(opts.with ?? [], state().settings.roles), rolesReason: opts.reason?.trim().slice(0, REASON_MAX) || undefined, handoff: { role: 'pm' as const } }
        : { roles: undefined, rolesReason: undefined, batches: undefined, handoff: undefined }),
    }))
    if (route !== 'large') writeGuide(id)
    deps.changed()
    return requireResearch(id)
  }

  function requireIntake(r: Research): void {
    if (r.parentId) fail('NOT_YOUR_PART', '這是大型訂單的一批，類型與規模已經決定了。照 guide.md 寫出產出，再執行 VF canvas research done')
    if (stageOf(r) !== 'intake') fail('NOT_YOUR_PART', '規模已經決定了。照 guide.md 做完你負責的部分，再執行 VF canvas research done')
  }

  /** `vibeflow canvas research back`: an earlier role's part does not hold up. */
  function reportBack(id: string, to: RoleId, reason: string): Research {
    const r = requireResearch(id)
    const role = stageOf(r)
    const allowed = rolesBefore(r, role)
    if (!allowed.includes(to)) fail('INVALID_ROLE', allowed.length ? `只能退回給 ${allowed.join('、')}` : '前面沒有可以退回的角色')
    if (!reason.trim()) fail('MISSING_REASON', '寫出缺什麼、為什麼擋住：--reason')
    const why = `${STAGE_LABELS[role]}退回：${reason.trim().slice(0, REASON_MAX)}`
    if ((r.sendBacks ?? 0) >= MAX_SEND_BACKS) {
      planWait(id, { kind: 'sent_back', role: to, reason: `${STAGE_LABELS[role]}要把規劃退回給${STAGE_LABELS[to]}，已經退回 ${r.sendBacks} 次：${reason.trim().slice(0, REASON_MAX)}` })
      return requireResearch(id)
    }
    patchResearch(id, (q) => ({ ...q, sendBacks: (q.sendBacks ?? 0) + 1, handoff: { role: to, note: why } }))
    deps.changed()
    return requireResearch(id)
  }

  /**
   * The next role begins, in a session of its own, with the files of those
   * before it set aside to compare with. In the plan's turn.
   */
  async function beginStage(id: string, role: StageRole, note?: string): Promise<void> {
    const r = findResearch(id)
    if (!r || r.status === 'confirmed') return
    const key = researchSessionKey(r)
    const usage = deps.usage(key)
    try {
      await deps.killSession(key)
    } catch (err) {
      // 重試 hands over again, with the same words.
      patchResearch(id, (q) => ({ ...q, handoff: { role, ...(note ? { note } : {}) } }))
      return planWait(id, { kind: 'launch_failed', reason: `前一個角色的 session 沒能結束：${(err as Error).message.slice(0, REASON_MAX)}` })
    }
    deps.untrack(key)
    if (!findResearch(id)) return
    const at = deps.now()
    const planner = r.planner ?? { agent: r.agent, model: r.model, effort: r.effort }
    const past = r.stages ?? [{ n: 1, role: 'intake' as const, ...planner, startedAt: r.createdAt, sessionId: r.sessionId }]
    const last = past.at(-1)!
    const set = role === 'intake' ? planner : roleAgent(state().settings.roles, role, planner)
    const sessionId = randomUUID()
    const next = { ...r, stages: [...past.slice(0, -1), { ...last, endedAt: at, ...(usage ? { usage } : {}) }, { n: last.n + 1, role, ...set, startedAt: at, sessionId, ...(note ? { note } : {}) }] }
    for (const { file } of givenFiles(next, role)) {
      const text = deps.readText(path.join(deps.researchDir(id), file))
      if (text === null) continue
      fs.mkdirSync(given(id), { recursive: true })
      fs.writeFileSync(given(id, file), text)
    }
    patchResearch(id, (q) => ({
      ...q,
      ...PLAN_FRESH,
      agent: set.agent,
      model: set.model,
      effort: set.effort,
      planner,
      sessionId,
      stages: next.stages,
      status: 'researching',
      waiting: undefined,
      autoPass: undefined,
      askedAt: at,
      telling: undefined,
      quotaWait: undefined,
      usage: undefined,
      reportedAt: undefined,
      settledAt: undefined,
      problems: undefined,
      sessionClosed: undefined,
    }))
    deps.changed()
    deps.quotaChanged()
    try {
      await launchResearch(id)
    } catch (err) {
      planWait(id, { kind: 'launch_failed', reason: `${STAGE_LABELS[role]}沒能啟動：${(err as Error).message.slice(0, REASON_MAX)}` })
    }
  }

  /** Its turn is over, so whoever it handed over to begins. In the plan's turn. */
  async function takeOver(id: string): Promise<boolean> {
    const next = findResearch(id)?.handoff
    if (!next) return false
    await beginStage(id, next.role, next.note)
    return true
  }

  /** `vibeflow canvas research done`: checked at once, so the agent reads what is missing. */
  async function researchDone(id: string, opts: { settledAt?: number; when?: (r: Research) => boolean } = {}): Promise<{ ok: boolean; problems: string[]; files?: string[]; next?: string }> {
    const result = await guarded(id, async () => {
      const before = requireResearch(id)
      const changed = await researchChanges(before.projectPath, before.baseline)
      // Read again: while git was asked it may have been confirmed, or told something else to do.
      const r = requireResearch(id)
      if (opts.when && !opts.when(r)) return { ok: false, problems: [] }
      if (r.status === 'confirmed') fail('RESEARCH_CONFIRMED', '這個研究已經確認，不能再回報')
      if (r.askedAt !== before.askedAt) return { ok: false, problems: ['使用者剛才又補充了內容，先處理再回報一次'] }
      if (changed.length) {
        planWait(id, { kind: 'files_changed', reason: '規劃開始之後，專案資料夾裡的檔案有變動。是你自己改的就繼續；不是的話先還原', files: changed.slice(0, FILES_KEPT) })
        return { ok: false, problems: ['規劃期間專案資料夾有變動；已停下等使用者處理'], files: changed }
      }
      const files = researchFiles(id)
      const problems = r.handoff ? [] : planProblems(r, files)
      if (problems.length) {
        patchResearch(id, (q) => ({ ...q, status: 'researching', problems, waiting: undefined }))
        deps.changed()
        return { ok: false, problems }
      }
      const role = stageOf(r)
      const after = r.handoff?.role ?? nextRole(r)
      if (after) {
        patchResearch(id, (q) => ({ ...q, status: 'researching', waiting: undefined, problems: undefined, handoff: q.handoff ?? { role: after } }))
        deps.changed()
        if (opts.settledAt) await takeOver(id)
        return { ok: true, problems: [], next: `接下來由${STAGE_LABELS[after]}接手，直接結束這一回合。` }
      }
      if (role === 'analyst') {
        planWait(id, { kind: 'brief', reason: section(files.brief!, /建議/)?.slice(0, REASON_MAX) || '釐清好了' })
        return { ok: true, problems: [] }
      }
      const parsed = files.tasks && r.kind !== 'investigation' ? parseProposals(files.tasks) : null
      const split = role === 'po' && files.batches ? parseBatches(files.batches) : null
      const batches = split && 'batches' in split && split.batches.length > 1 ? split.batches : undefined
      const suggested = r.kind ? LOOP_FOR_KIND[r.kind] : null
      const known = (loop: string | undefined) => state().templates.some((t) => t.id === loop)
      const proposals = r.route === 'quick' && r.kind !== 'investigation'
        ? [{ key: 'a', title: r.title, after: [], loop: builtinTemplateId('quick'), ...(r.cloud ? { cloud: r.cloud } : {}) }]
        : parsed && 'proposals' in parsed
        ? parsed.proposals.map((p) => ({ ...p, ...(batches && !p.criteria?.length ? { criteria: batches[0].criteria } : {}), ...(known(p.loop) || !suggested ? {} : { loop: suggested }), ...(r.cloud ? { cloud: r.cloud } : {}) }))
        : undefined
      const read = files.scope && r.kind !== 'investigation' ? parseScope(files.scope) : null
      const scope = read && 'scope' in read ? read.scope : undefined
      const gates = proposals?.map((p) => gateOf(p.loop)) ?? []
      // A large order commits to a direction, so its first plan is always the person's to confirm.
      const autoPass = r.roles ? undefined : gatePass(gates, scopeSize(scope, gates.length), scope) ?? undefined
      const ready = patchResearch(id, (q) => ({
        ...q,
        ...PLAN_FRESH,
        scope,
        autoPass,
        status: q.kind === 'investigation' ? 'concluded' : 'awaiting_confirm',
        problems: undefined,
        waiting: undefined,
        reportedAt: deps.now(),
        settledAt: opts.settledAt,
        reopenedAt: undefined,
        ...(proposals ? { proposals } : {}),
        batches,
      }))
      deps.changed()
      if (ready && !ready.autoPass) deps.notify('ready', ready)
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
      // It cannot start by itself, so the person is asked after all.
      const asked = patchResearch(id, (q) => ({ ...q, autoPass: undefined }))
      deps.changed()
      if (asked) deps.notify('ready', asked)
    }
  }

  /** 重新檢查: the person asks for the check the agent did not report for. */
  async function recheckResearch(id: string): Promise<{ ok: boolean; problems: string[]; files?: string[] }> {
    const working = deps.activity(planKey(id))?.state === 'working'
    const r = requireResearch(id)
    if (r.waiting?.kind === 'permission') fail('TARGET_BLOCKED', 'agent 正在等你處理請求，先回答再檢查')
    const result = await researchDone(id, working ? {} : { settledAt: deps.now() })
    const now = findResearch(id)
    // It stopped before the check, and nothing has told it to go on.
    if (!result.ok && !result.files && r.status === 'waiting' && !working && now?.status === 'researching' && now.askedAt === r.askedAt) {
      planWait(id, { kind: 'no_report', reason: `規劃還缺：${result.problems.join('、')}` })
    }
    return result
  }

  /** What a plan is told goes out one at a time. Its own queue stays free: the agent may be reporting meanwhile. */
  const telling = <T>(id: string, fn: () => Promise<T>) => guarded(`tell:${id}`, fn)

  /** It never heard it, so the plan stands as it did, unless something happened meanwhile. */
  function unheard(before: Research, told: Research): void {
    const now = findResearch(before.id)
    if (!now || now.askedAt !== told.askedAt || now.status !== told.status || now.reportedAt) return
    patchResearch(before.id, (q) => ({ ...before, baseline: q.baseline, quotaWait: q.quotaWait }))
    deps.changed()
  }

  /** The person changes the kind: the outputs it needs change with it (AC-15). */
  async function setResearchKind(id: string, kind: ResearchKind): Promise<Research> {
    if (!RESEARCH_KINDS.includes(kind)) fail('INVALID_KIND', `未知的研究類型 ${kind}`)
    return changePlan(id, `「${RESEARCH_KIND_LABELS[kind]}」類型`, (q) => ({ kind, kindByUser: true, kindHistory: withKind(q, kind, 'user') }))
  }

  /** The person changes the size, before the plan is confirmed. */
  async function setResearchRoute(id: string, route: ResearchRoute): Promise<Research> {
    if (!RESEARCH_ROUTES.includes(route)) fail('INVALID_ROUTE', `未知的規模 ${route}`)
    if (requireResearch(id).kind === 'investigation') fail('NO_ROUTE', '調查不分規模')
    return changePlan(id, `「${ROUTE_LABELS[route]}」規模`, (q) => ({ route, routeByUser: true, routeHistory: withRoute(q, route, 'user') }))
  }

  async function changePlan(id: string, what: string, change: (r: Research) => Partial<Research>): Promise<Research> {
    const now = requireResearch(id)
    if (now.parentId) fail('BATCH_PLAN', '這是大型訂單的一批，類型與規模跟著訂單')
    const wanted = { ...now, ...change(now) }
    const staged = stageOf(now) !== 'intake'
    // Finding out what it is about goes on whatever kind it turns out to be.
    if (staged && wanted.route === 'clarify' && wanted.kind !== 'investigation' && now.route === 'clarify' && now.status !== 'concluded') {
      const next = patchResearch(id, (q) => ({ ...q, ...change(q) }))!
      deps.changed()
      return next
    }
    const to = sizeOf(wanted)
    if (now.status !== 'confirmed' && (staged || (to === 'clarify' && now.route !== 'clarify'))) {
      // Another role's session cannot be told to be somebody else.
      const role = to === 'clarify' && now.route !== 'clarify' ? 'analyst' : to === 'large' && now.roles && now.kind ? 'pm' : 'intake'
      return guarded(id, async () => {
        patchResearch(id, (q) => ({
          ...q,
          ...change(q),
          proposals: undefined,
          batches: undefined,
          ...(role === 'pm' ? {} : { roles: undefined, rolesReason: undefined }),
          ...(role === 'intake' && to === 'clarify' ? { route: undefined, routeByUser: undefined } : {}),
        }))
        await beginStage(id, role, `使用者把這份規劃改成${what}。`)
        return requireResearch(id)
      })
    }
    return telling(id, async () => {
      const key = planKey(id)
      await requireReady(key)
      const alive = await deps.sessionAlive(key)
      const r = requireResearch(id)
      if (r.status === 'confirmed') fail('RESEARCH_CONFIRMED', '規劃已經確認，不能改類型或規模')
      // It could not be told over an open dialog, and would go on with the kind it had.
      if (r.waiting?.kind === 'permission') fail('TARGET_BLOCKED', 'agent 正在等你處理請求，先回答再改流程')
      const held = r.status === 'waiting' && !PLAN_TALKS.includes(r.waiting?.kind)
      const canWrite = await deps.canWrite()
      const guide = guideOf({ ...r, ...change(r) })
      const say = planChangedMessage(what, canWrite, guide, sizeOf({ ...r, ...change(r) }) === 'large')
      const next = patchResearch(id, (q) => ({
        ...q,
        ...PLAN_FRESH,
        ...change(q),
        autoPass: undefined,
        ...(held ? {} : { status: 'researching' as const, waiting: undefined }),
        askedAt: deps.now(),
        // Without a session it hears it with the next one.
        telling: say,
        reportedAt: undefined,
        reopenedAt: undefined,
        problems: undefined,
        proposals: undefined,
        batches: undefined,
        roles: undefined,
        rolesReason: undefined,
      }))!
      if (canWrite) writeGuide(id)
      deps.changed()
      if (alive) {
        await deliver(id, key, say).catch((err: unknown) => {
          unheard(r, next)
          throw err
        })
        heard(id)
      } else if (!held) {
        await guarded(id, () => launchResearch(id, { back: true, say })).catch((err: unknown) => {
          planWait(id, { kind: 'launch_failed', reason: `規劃沒能接著做：${(err as Error).message.slice(0, REASON_MAX)}` })
        })
      }
      return findResearch(id) ?? next
    })
  }

  /** 繼續研究, or a follow-up from a task (回到研究追問): the session comes back if it ended. */
  async function continueResearch(id: string, text?: string, role?: RoleId): Promise<Research> {
    const said = text?.trim() ? frameMessage('person', text.trim()) : undefined
    return telling(id, async () => {
      const before = requireResearch(id)
      if (role && !(before.status === 'awaiting_confirm' && before.roles?.includes(role))) fail('INVALID_ROLE', '只有等你確認的大型規劃可以指定由誰處理')
      // What the person wants changed goes to whoever answers for it; the roles after that look again.
      const to = said && before.roles && before.status === 'awaiting_confirm' ? role ?? 'pm' : stageOf(before)
      if (to !== stageOf(before) || (!said && before.handoff)) {
        await guarded<unknown>(id, () => (to === stageOf(before) ? takeOver(id) : beginStage(id, to, said)))
        return requireResearch(id)
      }
      const key = planKey(id)
      await requireReady(key)
      if (before.waiting?.files?.length) {
        // The person looked at the changes and goes on with them.
        const baseline = await workingFiles(before.projectPath)
        patchResearch(id, (q) => ({ ...q, baseline }))
        if (!said && (await researchDone(id, { settledAt: deps.now() })).ok) return requireResearch(id)
      }
      const started = await guarded(id, async () => {
        if (await deps.sessionAlive(key)) return false
        await launchResearch(id, { back: true, say: said })
        return true
      }).catch((err: unknown) => {
        unheard(before, requireResearch(id))
        throw err
      })
      // Asked now: it may have been confirmed while this waited its turn, and a confirmed plan stays that way.
      const talk = requireResearch(id).status === 'confirmed'
      const say = started ? undefined : said ?? (talk ? undefined : PLAN_GO_ON)
      const next = patchResearch(id, (q) => (talk ? { ...q, sessionClosed: undefined, telling: say } : {
        ...q,
        ...PLAN_FRESH,
        status: 'researching',
        waiting: undefined,
        autoPass: undefined,
        askedAt: deps.now(),
        telling: say,
        reportedAt: undefined,
        settledAt: undefined,
        ...(q.status === 'awaiting_confirm' || q.reopenedAt ? { reopenedAt: deps.now() } : {}),
      }))!
      deps.changed()
      if (say) {
        await deliver(id, key, say).catch((err: unknown) => {
          if (talk) heard(id)
          else unheard(before, next)
          throw err
        })
        heard(id)
      }
      return findResearch(id) ?? next
    })
  }

  /** The person's answer to a plan that stopped. */
  async function decideResearch(id: string, action: PlanAction, opts: { note?: string; requestId?: string } = {}): Promise<void> {
    const r = requireResearch(id)
    const w = r.waiting
    if (r.status !== 'waiting' || !w) fail('NOT_WAITING', '這份規劃沒有在等你')
    if (!planActions(r).includes(action)) fail('INVALID_ACTION', `「${action}」不適用於這個狀況`)
    switch (action) {
      case 'allow':
      case 'deny':
        return answerDialog(id, planKey(id), action, w.request, opts, () => {
          patchResearch(id, (q) => ({ ...q, ...PLAN_FRESH, status: 'researching', waiting: undefined, askedAt: deps.now() }))
          deps.changed()
        })
      case 'reply':
        if (!opts.note?.trim()) fail('MISSING_NOTE', '回覆不能是空的')
        await continueResearch(id, opts.note)
        return
      case 'go_on':
        await continueResearch(id)
        return
      case 'recheck':
        await recheckResearch(id)
        return
      case 'plan_it':
        await guarded(id, async () => {
          if (requireResearch(id).waiting?.kind !== 'brief') return
          patchResearch(id, (q) => ({ ...q, route: undefined, routeByUser: undefined }))
          await beginStage(id, 'intake')
        })
        return
      case 'close':
        patchResearch(id, (q) => ({ ...q, ...PLAN_FRESH, status: 'concluded', waiting: undefined, reportedAt: deps.now() }))
        deps.changed()
        return
      case 'send_back':
        await guarded(id, async () => {
          const now = requireResearch(id).waiting
          if (now?.kind !== 'sent_back' || !now.role) return
          patchResearch(id, (q) => ({ ...q, sendBacks: (q.sendBacks ?? 0) + 1 }))
          await beginStage(id, now.role, now.reason)
        })
    }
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
      const key = planKey(id)
      const usage = deps.usage(key)
      try {
        await deps.killSession(key)
      } catch {
        return
      }
      deps.untrack(key)
      patchResearch(id, (q) => ({ ...q, sessionClosed: true, ...(usage ? { usage } : {}) }))
      deps.changed()
    })
  }

  /** Tasks are given a spec and a plan, so what else was decided goes with the plan. */
  function sharedPlan({ plan, ux, architecture }: StageFiles): string | null {
    const shared = [ux && `# 畫面（ux.md）\n\n${ux}`, architecture && `# 共用決策（architecture.md）\n\n${architecture}`].filter(Boolean)
    return shared.length ? [plan, `以下是整張訂單共用的決定，每張任務都照它做。做的時候發現其中一條不成立，就在報告最後加上「## ${CHANGED_DECISIONS}」寫出改成什麼、為什麼，之後的批次會照它做。`, ...shared].filter(Boolean).join('\n\n') : plan
  }

  /** 確認，產出 N 張任務 (AC-2). */
  async function confirmResearch(id: string, proposals: TaskProposal[], opts: { start?: boolean; auto?: string; schedule?: PlanSchedule } = {}): Promise<CanvasTask[]> {
    // Before anything is looked at: reading it can bring news of this very plan.
    const usage = deps.usage(planKey(id))
    const r = requireResearch(id)
    if (r.status !== 'awaiting_confirm') fail('NOT_AWAITING', '研究還沒到「等你確認」')
    if (!proposals.length) fail('NO_TASKS', '至少要產出一張任務')
    if (repeatedKeys(proposals).length) fail('SAME_KEY', '規劃把兩張任務寫成同一個代號，分不出誰等誰。請回覆規劃，讓它重新拆分')
    const ring = waitingRing(proposals)
    if (ring.length) fail('WAITING_RING', `這些任務互相等待，沒有一張能開始：${ring.map((key) => `「${proposals.find((p) => p.key === key)!.title}」`).join('、')}`)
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
      ...(p.cloud ? { cloud: p.cloud } : {}),
      ...(kindReason ? { kindReason } : {}),
      ...(r.kind ? { kind: r.kind } : {}),
      ...(r.route === 'quick' && p.loop === builtinTemplateId('quick') ? { quick: true } : {}),
      ...(r.scope ? { scope: r.scope } : {}),
      ...(r.planSha ? { planSha: r.planSha } : {}),
      ...(r.attachments?.length ? { attachments: r.attachments } : {}),
      approval,
      status: 'confirmed',
      createdAt: now,
      runs: [],
    }))
    for (const task of tasks) {
      const dir = deps.taskDir(task.id)
      fs.mkdirSync(dir, { recursive: true })
      if (files.spec !== null) fs.writeFileSync(path.join(dir, 'spec.md'), files.spec)
      const plan = sharedPlan(files)
      if (plan !== null) fs.writeFileSync(path.join(dir, 'plan.md'), plan)
      // A copy of its own: the plan can be deleted while the task goes on.
      const attached = path.join(deps.researchDir(id), ATTACHMENTS)
      if (r.attachments?.length && fs.existsSync(attached)) fs.cpSync(attached, path.join(dir, ATTACHMENTS), { recursive: true })
    }
    deps.mutate((s) => ({
      ...s,
      tasks: [...s.tasks, ...tasks],
      researches: s.researches.map((q) => (q.id === id ? { ...q, status: 'confirmed', proposals, taskIds: tasks.map((t) => t.id), confirmedAt: now, ...(usage ? { usage } : {}) } : q)),
    }))
    deps.changed()
    if (opts.start) startOnSuggested(tasks, opts.schedule === 'night')
    await closeResearchSession(id)
    return tasks.map((t) => findTask(t.id) ?? t)
  }

  /** What was done in the batches before, for the next one to go by. */
  function pastBatches(order: Research): string {
    const s = state()
    return batchViews(order, s).flatMap((v, i) => {
      if (v.state !== 'done') return []
      const spec = v.plan && researchFiles(v.plan.id).spec
      const changed = spec && section(spec, new RegExp(CHANGED_DECISIONS))
      return [[
        `# 第 ${i + 1} 批：${v.batch.title}`,
        ...(changed ? [`## ${CHANGED_DECISIONS}\n${changed}`] : []),
        ...v.tasks.flatMap((t) => {
          const reports = t.runs.map((r) => runReport(t.id, r.seq))
          const changes = reports.flatMap((text) => section(text, new RegExp(CHANGED_DECISIONS)) ?? [])
          const made = [...t.runs].reverse().find((r) => t.placement?.nodes.find((n) => n.id === r.nodeId)?.kind === 'implement')
          return [
            `## ${t.title}`,
            t.pr ? `PR：${t.pr.url}` : '沒有 PR',
            ...(changes.length ? [`${CHANGED_DECISIONS}：\n${changes.join('\n')}`] : []),
            ...(made ? [`實作報告：\n${runReport(t.id, made.seq).slice(0, 4000)}`] : []),
          ]
        }),
      ].join('\n\n')]
    }).join('\n\n')
  }

  const openingBatches = new Set<string>()

  /** Split the next batch, now that what it builds on is there. */
  async function openBatch(orderId: string, key: string): Promise<void> {
    const name = `${orderId}:${key}`
    if (openingBatches.has(name)) return
    openingBatches.add(name)
    // In the order's turn: one that is deleted meanwhile must not leave a plan that knows nothing of it.
    await guarded(orderId, async () => {
      const order = findResearch(orderId)
      const batch = order?.batches?.find((b) => b.key === key)
      if (!order || !batch) return
      const planner = order.planner ?? { agent: order.agent, model: order.model, effort: order.effort }
      const files = researchFiles(orderId)
      const past = pastBatches(order)
      await createResearch({
        title: `${order.title}：${batch.title}`,
        background: order.background,
        projectPath: order.projectPath,
        ...roleAgent(state().settings.roles, 'po', planner),
        kind: order.kind,
        schedule: order.schedule,
        cloud: order.cloud,
        batch: { parentId: orderId, batchKey: key },
      }, (dir) => {
        fs.mkdirSync(dir, { recursive: true })
        const give = { 'order-spec.md': files.spec, 'ux.md': files.ux, 'architecture.md': files.architecture, 'previous.md': past }
        for (const [file, text] of Object.entries(give)) if (text) fs.writeFileSync(path.join(dir, file), text)
      })
    }).finally(() => openingBatches.delete(name))
  }

  /** Batches whose turn it is. */
  function nextBatches(): void {
    const s = state()
    for (const order of s.researches) {
      if (order.status !== 'confirmed' || !order.batches) continue
      for (const v of batchViews(order, s)) {
        if (v.state === 'waiting' && !v.waitsFor.length && !openingBatches.has(`${order.id}:${v.batch.key}`)) later(openBatch(order.id, v.batch.key))
      }
    }
  }

  /** 取消這一批, or 直接開始 one that would go on waiting. */
  async function setBatch(orderId: string, key: string, action: 'cancel' | 'start'): Promise<void> {
    const order = requireResearch(orderId)
    const view = batchViews(order, state()).find((v) => v.batch.key === key)
    if (order.status !== 'confirmed' || !view) fail('UNKNOWN_BATCH', '找不到這一批')
    const first = order.batches![0].key === key
    if (action === 'cancel') {
      if (view.state !== 'waiting' || openingBatches.has(`${orderId}:${key}`)) fail('BATCH_STARTED', '這一批已經開始，直接處理它的規劃與任務')
      patchResearch(orderId, (q) => ({ ...q, batches: q.batches!.map((b) => (b.key === key ? { ...b, cancelled: true } : b)) }))
      return deps.changed()
    }
    if (first || !['waiting', 'cancelled', 'lost'].includes(view.state)) fail('BATCH_STARTED', '這一批已經開始了')
    await openBatch(orderId, key)
  }

  async function deleteResearch(id: string): Promise<void> {
    // In its turn: a session that is still starting would outlive the plan.
    await atOnce(id, async () => {
      requireResearch(id)
      const key = planKey(id)
      deps.untrack(key)
      await deps.killSession(key)
      deps.mutate((s) => ({ ...s, researches: s.researches.filter((r) => r.id !== id) }))
      deps.changed()
    })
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

  /** One text says what to get done: one that opens with a link to the person's own PR goes straight to PR 照護, the rest is planned first. */
  async function submit(input: SubmitInput): Promise<{ id: string }> {
    const text = input.text.trim()
    if (!text) fail('MISSING_TEXT', '要先寫想完成什麼')
    const link = PR_LINK.exec(text)
    if (link) {
      const task = await adoptPr(input.projectPath, Number(link[2]), link[1], input.attachments, input.origin)
      // Chinese follows a link without a space, often after a comma.
      const wanted = text.slice(link[0].length).replace(/^[\s>)\]，。；：、）」』,.;:]+/, '').trim()
      // The first event of its watch: the person asked for this now, whatever the PR says.
      placeAll([{ taskId: task.id, templateId: builtinTemplateId('pr'), ...(wanted ? { prEvent: `使用者要你處理：\n${wanted}` } : {}) }])
      return requireTask(task.id)
    }
    const first = text.split('\n')[0].trim()
    const title = first.length > TITLE_MAX ? `${first.slice(0, TITLE_MAX - 1)}…` : first
    return createResearch({ ...input, title, background: title === text ? '' : text })
  }

  /** 接手既有 PR (AC-18): straight to a confirmed task bound to the PR's branch. */
  async function adoptPr(projectPath: string, prNumber: number, repo?: string, files?: AttachmentInput[], origin?: string): Promise<CanvasTask> {
    const pr = await deps.lookUpPr(projectPath, prNumber)
    if (repo && repo.toLowerCase() !== pr.repo.toLowerCase()) fail('OTHER_REPO', `這個 PR 屬於 ${repo}，不是選擇的專案（${pr.repo}）`)
    if (!pr.mine) fail('NOT_YOUR_PR', `PR #${pr.number} 不是你開的，工廠只處理你自己的 PR`)
    if (state().tasks.some((t) => t.status !== 'done' && t.projectPath === projectPath && t.pr?.number === pr.number)) {
      fail('PR_TAKEN', `工廠裡已經有處理 PR #${pr.number} 的任務`)
    }
    const id = randomUUID().slice(0, 8)
    const attachments = keepAttachments(deps.taskDir(id), files)
    const task: CanvasTask = {
      id,
      title: pr.title || `PR #${pr.number}`,
      projectPath,
      projectName: path.basename(projectPath),
      baseBranch: pr.base,
      adoptedBranch: pr.branch,
      pr: { number: pr.number, url: pr.url },
      ...(origin ? { origin } : {}),
      after: [],
      ...(attachments.length ? { attachments } : {}),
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
    if (noteQuota(planKey(id), activity)) return
    const at = activity.at ?? 0
    const stopped = activity.state === 'waiting' && activity.waitingFor === 'input'
    if (r.status === 'researching' || r.status === 'waiting') {
      if (activity.state === 'waiting' && activity.waitingFor === 'permission') {
        const { request } = activity
        if (r.waiting?.kind === 'permission' && r.waiting.request?.id === request?.id) return
        planWait(id, { kind: 'permission', reason: request ? 'agent 等你確認權限' : 'agent 跳出對話框，VibeFlow 看不到完整的內容', ...(request ? { request } : {}) })
      } else if (r.status === 'researching') {
        if (stopped && at > (r.askedAt ?? r.createdAt)) later(planTurnEnded(id, r.askedAt, at, Boolean(activity.background)))
      } else if (stopped && r.waiting?.kind === 'permission' && at > r.waiting.at) {
        // The dialog was closed in the terminal, and the turn ended with it.
        patchResearch(id, (q) => ({ ...q, status: 'researching', waiting: undefined }))
        deps.changed()
        later(planTurnEnded(id, r.askedAt, at, Boolean(activity.background)))
      } else if (activity.state === 'working' && r.waiting && PLAN_TALKS.includes(r.waiting.kind) && at > r.waiting.at) {
        // Answered in the terminal, or it went on by itself.
        patchResearch(id, (q) => ({ ...q, ...TALKED, status: 'researching', waiting: undefined, askedAt: at }))
        deps.changed()
      }
      return
    }
    if (!r.reportedAt || r.status !== 'awaiting_confirm') return
    // Talking to the research again after it reported sends it back to 研究中.
    if (activity.state === 'working' && at > r.reportedAt + 1000) {
      const settled = r.settledAt
      if (!settled || at <= settled) return
      patchResearch(id, (q) => ({ ...q, status: 'researching', autoPass: undefined, reportedAt: undefined, settledAt: undefined, reopenedAt: activity.at, askedAt: activity.at }))
      deps.changed()
    } else if (activity.state === 'waiting' && activity.waitingFor === 'input' && !r.settledAt) {
      patchResearch(id, (q) => ({ ...q, settledAt: activity.at ?? deps.now() }))
    }
    // Nothing of the agent's own is cut off: its turn is over, or it wants to do something the finished plan does not need.
    if (r.autoPass && activity.state === 'waiting') later(passGate(id))
  }

  /**
   * Planning ended a turn without reporting. It may have written everything and
   * only forgotten to say so, or be asking; anything else is told once what is
   * missing before the person hears of it. One that left something running
   * carries on by itself when that ends, unless it asked first.
   */
  async function planTurnEnded(id: string, askedAt: number | undefined, at: number, background: boolean): Promise<void> {
    const same = (q: Research) => q.status === 'researching' && q.askedAt === askedAt
    const key = planKey(id)
    const complete = await guarded(id, async (): Promise<boolean> => {
      if (!findResearch(id) || !same(requireResearch(id))) return false
      if (await takeOver(id)) return false
      const reply = await replyAt(key)
      const r = findResearch(id)
      if (!r || !same(r) || deps.activity(key)?.state === 'working') return false
      const question = Boolean(reply && endsOnQuestion(reply))
      if (background && !question) return false
      const missing = planProblems(r)
      if (!missing.length && !question) return true
      const asks = question || Boolean(reply && asksPerson(reply))
      if (!asks && !r.reminded) {
        const told = patchResearch(id, (q) => ({ ...q, problems: missing, reminded: true, ...(reply ? { firstReply: reply } : {}), askedAt: deps.now() }))!
        deps.changed()
        if (await deliver(id, key, planReminder(missing)).then(() => true, () => false)) return false
        const now = findResearch(id)
        // The person told it something themself while this waited for the input box.
        if (!now || now.status !== 'researching' || now.askedAt !== told.askedAt) return false
      }
      const message = said(r.firstReply, reply)
      planWait(id, {
        kind: asks ? 'question' : 'no_report',
        reason: asks ? '規劃停下來等你回覆' : `規劃停下來了，還缺：${missing.join('、')}`,
        ...(message ? { message } : {}),
      })
      return false
    })
    if (complete) await researchDone(id, { settledAt: at, when: same }).catch(() => {})
  }

  /** What the agent said before and after it was reminded: the second often only points back at the first. */
  function said(first: string | undefined, last: string | undefined): string | undefined {
    return [...new Set([first, last].filter(Boolean))].join('\n\n') || undefined
  }

  // ----------------------------------------------------------- usage limits

  /** When each session's limit was last dealt with: the same reading arriving late is not a new one. */
  const quotaSettled = new Map<string, number>()

  function quotaWaitOf(key: string): QuotaWait | undefined {
    const parsed = parseCanvasKey(key)
    if (!parsed) return undefined
    if (parsed.kind === 'research') return isCurrent(key, parsed.id) ? findResearch(parsed.id)?.quotaWait : undefined
    if (parsed.kind === 'adjust') return findTask(parsed.taskId)?.adjustment?.n === parsed.n ? findTask(parsed.taskId)!.adjustment!.quotaWait : undefined
    const task = findTask(parsed.taskId)
    return task && currentRun(task)?.seq === parsed.seq ? task.quotaWait : undefined
  }

  function setQuotaWait(key: string, quotaWait: QuotaWait | undefined): void {
    const parsed = parseCanvasKey(key)
    if (parsed?.kind === 'research') patchResearch(parsed.id, (r) => ({ ...r, quotaWait }))
    else if (parsed?.kind === 'adjust') patchTask(parsed.taskId, (t) => (t.adjustment ? { ...t, adjustment: { ...t.adjustment, quotaWait } } : t))
    else if (parsed) {
      patchTask(parsed.taskId, (t) => ({ ...t, quotaWait }))
      soon(parsed.taskId, () => (quotaWait ? rest(parsed.taskId) : settleAtWork(parsed.taskId)))
    }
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
      ...s.researches.flatMap((r) => (r.quotaWait ? [{ taskId: researchSessionKey(r), wait: r.quotaWait }] : [])),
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
        if (parsed.kind === 'node') await settle(parsed.taskId)
        if (!now || now.waitingFor === 'quota') await deliver(parsed.kind === 'research' ? parsed.id : parsed.taskId, key, QUOTA_RESUME_MESSAGE)
      } else if (parsed.kind === 'research') {
        await launchResearch(parsed.id, { back: true, say: QUOTA_RESUME_MESSAGE })
      } else if (parsed.kind === 'adjust') {
        await adjusting.goOn(parsed.taskId)
      } else if (currentRun(requireTask(parsed.taskId))!.reportedAt) {
        await complete(parsed.taskId)
      } else if (!(await tellRun(parsed.taskId, QUOTA_RESUME_MESSAGE))) {
        await rerun(parsed.taskId)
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
  function placeAll(entries: readonly { taskId: string; templateId: string; prEvent?: string }[], tonight = false): void {
    const templates = state().templates
    const ready = entries.map(({ taskId, templateId, prEvent }) => {
      const task = requireTask(taskId)
      requireSteady(taskId)
      if (task.status !== 'confirmed' || task.placement) fail('NOT_CONFIRMED', '只有「已確認」的任務可以放進流程')
      return { taskId, prEvent, template: templates.find((t) => t.id === templateId) ?? fail('UNKNOWN_TEMPLATE', `找不到流程 ${templateId}`) }
    })
    for (const { taskId, prEvent, template } of ready) {
      patchTask(taskId, (t) => ({
        ...t,
        status: 'queued',
        launchError: undefined,
        waiting: undefined,
        parked: undefined,
        // In another flow it is an ordinary task.
        ...(t.quick && template.id !== builtinTemplateId('quick') ? { quick: undefined } : {}),
        ...(tonight ? { night: { at: deps.now() } } : {}),
        placement: {
          templateId: template.id,
          templateName: template.name,
          version: template.version,
          // One that has a PR is past what the cloud does.
          nodes: t.cloud && !t.pr && !t.adoptedBranch ? cloudNodes(template.nodes, t.cloud) : withRoleAgents(structuredClone(template.nodes), state().settings.roles),
          index: 0,
          placedAt: deps.now(),
          queued: tonight ? 'night' : 'deps',
          rounds: {},
          locks: [],
          // Begun anew in the worktree it had: what is in there is no step's doing.
          ...(t.worktreePath ? { left: UNKNOWN } : {}),
          ...(prEvent ? { prEvent } : {}),
        },
      }))
    }
    deps.changed()
    pump()
  }

  /** 接著做: back in its flow where the person stopped it. */
  async function continueTask(taskId: string): Promise<void> {
    return guarded(taskId, async () => {
      const task = requireTask(taskId)
      requireSteady(taskId)
      const { parked } = task
      if (task.status !== 'confirmed' || !parked) fail('NOT_STOPPED', '這張任務沒有停在流程裡')
      patchTask(taskId, (t) => ({ ...t, status: 'queued', launchError: undefined, parked: undefined, placement: { ...parked, placedAt: deps.now(), queued: 'deps' } }))
      deps.changed()
      pump()
    })
  }

  /** Start what can start; queued tasks learn why they wait. */
  function pump(): void {
    // Whatever stopped them goes on again, so they are back to waiting for it.
    for (const task of state().tasks) {
      if (task.waiting?.kind !== 'deps_stopped' || !task.placement || stoppedDeps(task, state().tasks).length) continue
      patchTask(task.id, (t) => ({ ...t, status: 'queued', waiting: undefined, placement: { ...t.placement!, queued: t.night ? 'night' : 'deps' } }))
      deps.changed()
    }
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
      soon(id, () => startTask(id))
    }
    if (touched) deps.changed()
    night.sync()
    nextBatches()
  }

  /** Begin, or go on, at the step the task stands at, with what that was sent with. */
  async function startTask(taskId: string): Promise<void> {
    const task = findTask(taskId)
    // Two things may ask for it, one behind the other.
    if (!task?.placement || atWork(task)) return
    if (task.status !== 'running' || task.waiting) {
      patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined }))
      deps.changed()
    }
    if (!hasFolder(task) && !(await makeWorktree(task))) return
    const { index, feedback, prEvent } = requireTask(taskId).placement!
    await enterNode(taskId, index, feedback, prEvent)
  }

  /** Its worktree is there: somebody can have deleted it. */
  const hasFolder = (task: CanvasTask) => Boolean(task.worktreePath && fs.existsSync(task.worktreePath))

  /** False when it could not be made, and the task waits for the person. */
  async function makeWorktree(task: CanvasTask): Promise<boolean> {
    // Its folder was deleted by hand: what was committed is still on the branch.
    const lost = Boolean(task.worktreePath)
    const kept = lost && task.branch && (await deps.git(task.projectPath, ['rev-parse', '--verify', '--quiet', `refs/heads/${task.branch}`]).then(() => true, () => false)) ? task.branch : undefined
    if (lost && !kept && !task.adoptedBranch && task.placement!.index > 0) {
      wait(task.id, { kind: 'launch_failed', reason: `worktree 和分支「${task.branch}」都不在了，找不到前面步驟的成果。可以停止後從頭開始` })
      return false
    }
    try {
      const made = await deps.provision({ ...task, branch: kept })
      const head = (await deps.git(made.worktreePath, ['rev-parse', 'HEAD']).catch(() => '')).trim() || undefined
      const baseSha = kept ? task.baseSha ?? head : head
      const baseMoved = kept ? [] : await movedSince(task, made.worktreePath, baseSha)
      patchTask(task.id, (t) => ({
        ...t,
        ...made,
        ...(baseSha ? { baseSha } : {}),
        ...(baseMoved.length ? { baseMoved } : {}),
        provisionedAt: deps.now(),
        // What was never committed went with the folder.
        ...(lost && t.placement ? { placement: { ...t.placement, theirs: undefined, left: UNKNOWN } } : {}),
      }))
    } catch (err) {
      wait(task.id, { kind: 'launch_failed', reason: `建立 worktree 失敗：${(err as Error).message.slice(0, 500)}` })
      return false
    }
    deps.changed()
    return true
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

  /** What the step at hand was sent with, for the session that takes it over: one that ended before it was done, or never began, had it. */
  function assigned(task: CanvasTask): { feedback?: string; prEvent?: string } {
    const p = task.placement!
    const last = task.runs.at(-1)
    const over = last?.result && !['stopped', 'sent_back'].includes(last.result)
    // Still with the task: no session has had it yet.
    const { feedback, prEvent } = p.feedback || p.prEvent || !last || over || last.nodeId !== p.nodes[p.index]?.id ? p : last
    return { feedback, prEvent }
  }

  /** The step is over: its run is closed and the next one assigned in one write, so that nothing can come between; then that one begins. */
  async function moveOn(taskId: string, result: RunResult, index: number, { feedback, rounds }: { feedback?: string; rounds?: Record<string, number> } = {}): Promise<void> {
    const task = requireTask(taskId)
    const elsewhere = index !== task.placement!.index
    const parks = night.parks(task, index)
    await endRun(taskId, result, { index, feedback, prEvent: undefined, ...(rounds ? { rounds } : {}) })
    if (parks) {
      night.park(taskId)
      return rest(taskId)
    }
    if (elsewhere && task.night) patchTask(taskId, (t) => ({ ...t, night: undefined }))
    await enterNode(taskId, index, feedback)
  }

  async function enterNode(taskId: string, index: number, feedback?: string, prEvent?: string): Promise<void> {
    const task = findTask(taskId)
    if (!task?.placement) return
    const node = task.placement.nodes[index]
    if (!node) return finish(taskId)
    // Kept with the task until the step's session has it.
    patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined, placement: { ...t.placement!, index, queued: undefined, feedback, prEvent } }))
    deps.changed()
    if (node.kind === 'finish') return finish(taskId)
    if (node.kind === 'confirm') {
      const seq = nextSeq(task)
      patchTask(taskId, (t) => ({ ...t, runs: [...t.runs, { seq, nodeId: node.id, nodeName: node.name, startedAt: deps.now(), ...stamp(task) }] }))
      wait(taskId, { kind: 'confirm', reason: `「${node.name}」等你確認前一個步驟的產出`, report: lastReport(task) })
      return
    }
    if (node.kind === 'cloud') return enterCloud(taskId, node, feedback)
    if (node.kind === 'watch_pr' && !prEvent && !feedback) return startWatch(taskId)
    if (node.kind === 'open_pr') {
      if (!(await withinScope(taskId))) return
      // Known before an agent spends a session finding out.
      const problem = task.pr ? null : await deps.pushProblem(task.projectPath).catch(() => null)
      if (problem) return wait(taskId, { kind: 'pr_blocked', reason: problem })
    }
    await launchRun(taskId, node, feedback, prEvent)
  }

  /** Before the PR opens, or as it comes back from the cloud, the real diff answers for the plan's scope; what it did not allow stops for the person. */
  async function withinScope(taskId: string, when = '開 PR 前'): Promise<boolean> {
    const task = findTask(taskId)
    if (!task?.scope || !task.worktreePath || !task.baseSha) return true
    let changed: string[]
    try {
      changed = await taskChanges(deps.git, task.worktreePath, task.baseSha, task.baseBranch)
    } catch (err) {
      wait(taskId, { kind: 'launch_failed', reason: `${when}讀不到這張任務的 diff：${(err as Error).message.slice(0, 300)}` })
      return false
    }
    const { reasons, files } = scopeViolations(task, changed)
    if (!reasons.length) return true
    wait(taskId, { kind: 'scope_exceeded', reason: `${when}的範圍複查沒過：${reasons.join('；')}`, files })
    return false
  }

  function nextSeq(task: CanvasTask): number {
    return (task.runs[task.runs.length - 1]?.seq ?? 0) + 1
  }

  /** What every launch of a step has in common, its first and any that brings it back. */
  function stepLaunch(task: CanvasTask, node: LoopNode, key: string) {
    const dir = deps.taskDir(task.id)
    const artifacts = path.join(dir, ARTIFACTS)
    fs.mkdirSync(path.join(artifacts, SCRATCH_DIR_NAME), { recursive: true })
    return {
      key,
      projectPath: task.projectPath,
      agent: node.agent,
      model: node.model,
      effort: node.effort,
      systemPrompt: '',
      cwd: task.worktreePath!,
      allowedTools: node.tools,
      disallowedTools: node.write === 'none' ? ['Edit', 'Write', 'NotebookEdit'] : undefined,
      readDirs: node.agent === 'claude' ? [artifacts, ...(readsCold(node) ? [dir] : []), ...(task.attachments?.length ? [path.join(dir, ATTACHMENTS)] : [])] : [],
      env: { VIBEFLOW_ARTIFACTS_DIR: shellPath(artifacts), VIBEFLOW_SCRATCH_DIR: `${shellPath(artifacts)}/${SCRATCH_DIR_NAME}` },
    }
  }

  const runTarget = (task: CanvasTask, node: LoopNode, run: NodeRun): ProgressTarget =>
    ({ taskId: nodeSessionKey(task.id, run.seq), agent: node.agent, worktreePath: task.worktreePath!, sessionId: run.sessionId, since: run.startedAt })

  const restoreOf = (p: CanvasPlacement, files: string[]): Restore => ({ files, sha: p.handoffSha, theirs: p.theirs })

  async function launchRun(taskId: string, node: LoopNode, feedback?: string, prEvent?: string): Promise<void> {
    try {
      await beginRun(taskId, node, feedback, prEvent)
    } catch (err) {
      const run = currentRun(requireTask(taskId))
      if (run) patchRun(taskId, run.seq, (r) => ({ ...r, endedAt: deps.now(), result: 'stopped' }))
      wait(taskId, { kind: 'launch_failed', reason: `「${node.name}」的 session 啟動失敗：${(err as Error).message.slice(0, 300)}` })
    }
  }

  /** False when it was cancelled: the task was stopped, or the host is ending, and the next start installs again. */
  async function installPending(taskId: string): Promise<boolean> {
    const task = requireTask(taskId)
    if (!task.dependencies) return true
    // A failure is told for as long as the step that began without them.
    let failed: WorktreeDependencies | undefined
    if (task.dependencies.status === 'pending' && hasFolder(task)) {
      const result = await deps.installDependencies(task)
      if (result.status === 'cancelled') return false
      if (result.status === 'failed') failed = result
    }
    patchTask(taskId, (t) => ({ ...t, dependencies: failed }))
    deps.changed()
    return true
  }

  async function beginRun(taskId: string, node: LoopNode, feedback?: string, prEvent?: string): Promise<void> {
    if (!(await installPending(taskId))) return
    const settled = await settle(taskId)
    const task = findTask(taskId)
    if (!task?.placement || !task.worktreePath) return
    const seq = nextSeq(task)
    const key = nodeSessionKey(taskId, seq)
    const sessionId = node.agent === 'claude' ? randomUUID() : undefined
    const startSha = (await deps.git(task.worktreePath, ['rev-parse', 'HEAD']).catch(() => '')).trim() || undefined
    const dir = deps.taskDir(taskId)
    const spec = deps.readText(path.join(dir, 'spec.md'))
    const p = task.placement
    const broken = settled && p.locks.length ? await brokenLocks(task.worktreePath, node, p) : []
    const found = settled ? await foundFiles(task.worktreePath, p.theirs) : { others: [], unfinished: [] }
    const brief = nodeBrief({
      taskTitle: task.title,
      role: node.role && deps.roleText(node.role, stepMethods(node, task.kind), state().settings.roles?.[node.role]?.extra),
      specFile: spec === null ? undefined : shellPath(path.join(dir, 'spec.md')),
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
      restore: broken.length ? restoreOf(p, broken) : undefined,
      // What it may not write itself it can neither finish nor put back.
      found: { others: found.others, unfinished: found.unfinished.filter((f) => !broken.includes(f) && !writeViolations(node, [f]).length) },
      pr: task.pr,
      prEvent,
      specVersion: currentVersion(task),
      hints: task.hints,
      attachments: task.attachments?.map((name) => path.join(dir, ATTACHMENTS, name)),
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
      ...(broken.length ? { restore: broken.slice(0, FILES_KEPT) } : {}),
      ...(prEvent ? { prEvent, prEventAt: deps.now(), prEvents: 1 } : {}),
    }
    patchTask(taskId, (t) => ({
      ...t,
      status: 'running',
      waiting: undefined,
      runs: [...t.runs, run],
      placement: { ...t.placement!, feedback: undefined, prEvent: undefined },
      // Not readable when the worktree was made: before the first step ran it is the same.
      ...(!t.baseSha && !t.runs.length && startSha ? { baseSha: startSha } : {}),
    }))
    deps.changed()
    const command = await deps.command({ ...stepLaunch(task, node, key), prompt: brief, sessionId })
    await startSession(key, task.worktreePath, command)
    deps.track(runTarget(task, node, run))
  }

  /** A run whose session ended goes on in the same Claude conversation. */
  async function reopenRun(task: CanvasTask, node: LoopNode, run: NodeRun, message: string): Promise<void> {
    const key = nodeSessionKey(task.id, run.seq)
    // What its transcript says so far is from before: only a turn after this answers.
    patchRun(task.id, run.seq, (r) => ({ ...r, resumedAt: deps.now() }))
    const command = await deps.command({ ...stepLaunch(task, node, key), prompt: '', resumePrompt: message, sessionId: run.sessionId, resume: true })
    await startSession(key, task.worktreePath!, command)
    deps.track(runTarget(task, node, run))
  }

  /**
   * Give the step's own session something more to do, bringing it back when it
   * ended; false when there is no conversation, or no folder, to go on with. What the run had
   * reported no longer counts, but its written report is kept.
   */
  async function tellRun(taskId: string, say: string, note: Partial<NodeRun> = {}): Promise<boolean> {
    const task = requireTask(taskId)
    const node = currentNode(task)
    const run = currentRun(task)
    // Without its folder no session can go on; a new one is given both.
    if (!node || !run || !hasFolder(task)) return false
    // With what it was told before and never got.
    const message = [...new Set([run.telling, say].filter(Boolean))].join('\n\n')
    const key = nodeSessionKey(taskId, run.seq)
    const alive = await deps.sessionAlive(key)
    if (!alive && !canResume(runTarget(task, node, run))) return false
    await settle(taskId)
    const told = deps.now()
    patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined }))
    patchRun(taskId, run.seq, (r) => ({ ...r, ...note, reportedAt: undefined, verdict: undefined, resumedAt: told, telling: message }))
    deps.changed()
    try {
      if (alive) await deliver(taskId, key, message)
      else await reopenRun(task, node, run, message)
      patchRun(taskId, run.seq, (r) => ({ ...r, telling: undefined }))
      return true
    } catch (err) {
      // It never heard it: everything stands as it did, unless something happened meanwhile.
      const now = findTask(taskId)
      const last = now && currentRun(now)
      if (now?.status === 'running' && last?.seq === run.seq && !last.reportedAt) {
        patchTask(taskId, (t) => ({ ...t, status: task.status, waiting: task.waiting }))
        patchRun(taskId, run.seq, () => run)
        deps.changed()
        await rest(taskId)
        showDialog(key)
      }
      throw err
    }
  }

  /** Close the current run: its session ends, its transcripts and usage are kept. `to` is where the task stands from here on, taken down in the same write. */
  async function endRun(taskId: string, result: RunResult, to?: Partial<CanvasPlacement>): Promise<void> {
    const task = findTask(taskId)
    const run = task && currentRun(task)
    if (!task || !run) return to && patchPlace(taskId, (p) => ({ ...p, ...to }))
    const key = nodeSessionKey(taskId, run.seq)
    const transcripts = deps.transcripts(key)
    const usage = deps.usage(key)
    deps.untrack(key)
    await deps.killSession(key).catch(() => {})
    patchTask(taskId, (t) => ({
      ...t,
      runs: t.runs.map((r) => (r.seq === run.seq ? {
        ...r,
        telling: undefined,
        endedAt: deps.now(),
        result,
        ...(transcripts.length ? { transcripts } : {}),
        ...(usage ? { usage } : {}),
      } : r)),
      ...(to && t.placement ? { placement: { ...t.placement, ...to } } : {}),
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
    const given = input.report?.slice(0, REPORT_MAX)
    // Sent back to finish something, it need not write the same report again.
    const text = given ?? (run.hasReport ? runReport(task.id, run.seq) : undefined)
    // Refused here, not at the hand-off: the agent is still in its turn and can send it again.
    const contract = input.verdict && contractOf(task, node)
    if (contract) {
      const problems = criteriaReportProblems(contract, input.verdict!, text ?? '')
      if (problems.length) fail('CRITERIA_REPORT', `驗收報告不完整，沒有記下：${problems.join('；')}\n${criteriaReportFormat(contract).join('\n')}`)
    }
    const missing = deliverableProblems(node.deliverable, text ?? '')
    if (missing.length) fail('DELIVERABLE', `${node.deliverable!.name}不完整，沒有記下：${missing.join('；')}\n${deliverableFormat(node).join('\n')}`)
    if (given?.trim()) {
      const file = path.join(deps.taskDir(task.id), 'runs', `${run.seq}.md`)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, node.kind === 'watch_pr' ? withEvent(deps.readText(file) ?? '', run.prEvents ?? 1, given) : given)
    }
    patchRun(task.id, run.seq, (r) => ({
      ...r,
      reportedAt: deps.now(),
      ...(input.verdict ? { verdict: input.verdict } : {}),
      ...(given?.trim() ? { hasReport: true } : {}),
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

  /** The node reported and its turn ended, or the person wants its work looked at again: check it and move on (or not). */
  async function complete(taskId: string, how: 'check' | 'force' | 'fix' = 'check'): Promise<void> {
    const settled = await settle(taskId)
    const task = findTask(taskId)
    const run = task && currentRun(task)
    const node = task && currentNode(task)
    if (!task?.placement || !run || !node || !task.worktreePath || task.adjustment) return
    if (!hasFolder(task)) return wait(taskId, { kind: 'session_lost', reason: `「${node.name}」的 worktree 被刪除了，還沒 commit 的變動也不在了` })
    // Without it nobody could tell the step's doing from the person's, nor from what comes next.
    const unreadable = () => wait(taskId, { kind: 'check_failed', reason: `${CHECK_FAILED}${UNREADABLE}` })
    if (!settled) return unreadable()
    const p = task.placement
    const result = await checkNode({
      worktree: task.worktreePath,
      node,
      startSha: run.startSha,
      grounds: p,
      hasReport: Boolean(run.hasReport),
      pr: () => deps.prStatus(task.worktreePath!),
    })
    const { files, lockedChanged } = result
    // Sent to the agent, it goes to the agent: with what stopped it, should the person have seen to that themself.
    const problems = how === 'fix' && !result.problems.length ? (task.waiting?.reason ?? '').replace(CHECK_FAILED, '').split('；') : result.problems
    if (how !== 'force' && problems.length) {
      if (how === 'check' && lockedChanged.length && problems.length === 1) {
        const outcome = lockOutcome(p)
        // The next session is told as it starts what to put back.
        if (outcome.kind === 'retry') return moveOn(taskId, 'sent_back', p.index, { feedback: run.feedback, rounds: { ...p.rounds, [outcome.ruleNode]: outcome.round } })
      }
      const message = unfinishedMessage(problems, files, Boolean(node.judge), lockedChanged.length ? restoreOf(p, lockedChanged) : undefined)
      if (how === 'fix') {
        if (!(await tellRun(taskId, message, FRESH))) await rerun(taskId, message)
        return
      }
      if (result.unfinished && (run.fixes ?? 0) < MAX_FIXES) {
        const told = await tellRun(taskId, message, { fixes: (run.fixes ?? 0) + 1 }).catch(() => false)
        if (told || findTask(taskId)?.status === 'waiting') return
      }
      wait(taskId, { kind: 'check_failed', reason: `${CHECK_FAILED}${problems.join('；')}`, files: files.slice(0, FILES_KEPT) })
      return
    }
    if (!(await handOver(taskId))) return unreadable()
    const pr = result.pr ?? (node.kind === 'open_pr' ? await deps.prStatus(task.worktreePath).catch(() => null) : null)
    if (pr && pr.state === 'OPEN') patchTask(taskId, (t) => ({ ...t, pr: { number: pr.number, url: pr.url } }))
    if (node.lock && result.written.length) {
      patchPlace(taskId, (q) => ({ ...q, locks: [...q.locks.filter((l) => l.nodeId !== node.id), { nodeId: node.id, sha: q.handoffSha!, files: result.written }] }))
    }
    if (node.kind === 'watch_pr') {
      // One event handled: the session stays for the next one (D30).
      patchRun(taskId, run.seq, (r) => ({ ...r, prEvent: undefined, idleAt: deps.now() }))
      deps.changed()
      return startWatch(taskId)
    }
    const outcome = node.judge ? judgeOutcome(p, run.verdict) : { kind: 'next' as const, index: p.index + 1 }
    if (outcome.kind === 'next') return moveOn(taskId, run.verdict === 'pass' ? 'pass' : 'done', outcome.index)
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
      const failed = contractOf(task, node) ? parseCriteriaReport(reportText).filter((r) => r.result === 'fail') : []
      const summary = failed.length ? `要修正的項目：\n${failed.map((r) => `- ${r.id}：${r.evidence}`).join('\n')}\n\n完整報告：\n` : ''
      return moveOn(taskId, 'fail', outcome.index, {
        feedback: `「${node.name}」判定沒通過（第 ${outcome.round} 次退回）：\n\n${summary}${reportText}`,
        rounds: { ...p.rounds, [node.id]: outcome.round },
      })
    }
    await endRun(taskId, 'fail')
    wait(taskId, { kind: 'rounds_exhausted', reason: `「${node.name}」判定沒通過，退回次數用完了`, report: reportText })
  }

  // ------------------------------------------------------------------- cloud
  //
  // One cloud session does everything up to the Draft PR. The CLIs can open it
  // and send it words, but cannot say how it is doing, so the PR is what tells
  // that it is done; from there the task goes on here as any other.

  /** Runs whose session is being opened by this host. */
  const opening = new Set<string>()
  const askedGithub = new Map<string, number>()

  /** The task's run at the cloud step, while it stands there. */
  function cloudRun(task: CanvasTask | undefined, seq?: number): NodeRun | undefined {
    const run = task && inCloud(task) && !task.adjustment ? currentRun(task) : undefined
    return run && (seq === undefined || run.seq === seq) ? run : undefined
  }

  async function enterCloud(taskId: string, node: LoopNode, feedback?: string): Promise<void> {
    const task = requireTask(taskId)
    if (task.pr) return land(taskId)
    const refuse = (reason: string) => wait(taskId, { kind: 'launch_failed', reason })
    if (!task.cloud) return refuse('這張任務沒有指定雲端環境')
    const kept = task.placement!.cloud
    const hints = task.hints?.length ?? 0
    const same = kept && kept.version === currentVersion(task) && kept.hints === hints
    if (!same) {
      const problem = (await deps.pushProblem(task.projectPath).catch(() => null)) ?? (await unsaved(task).then((loss) => loss && `${loss}，雲端看不到。先處理好再重試`))
      if (problem) return refuse(problem)
    }
    const seq = nextSeq(task)
    patchTask(taskId, (t) => ({
      ...t,
      runs: [...t.runs, { seq, nodeId: node.id, nodeName: node.name, startedAt: deps.now(), ...stamp(task), ...(feedback ? { feedback } : {}), ...(same ? { cloud: { ...kept, toldAt: deps.now() } } : {}) }],
      placement: { ...t.placement!, feedback: undefined, cloud: undefined },
    }))
    if (!same) {
      opening.add(`${taskId}:${seq}`)
      // Not in the task's own turn: it takes a while, and the person may stop the task meanwhile.
      soon(`cloud:${taskId}`, () => openCloud(taskId, seq).finally(() => opening.delete(`${taskId}:${seq}`)))
    }
    deps.changed()
    pump()
  }

  async function openCloud(taskId: string, seq: number): Promise<void> {
    const task = findTask(taskId)
    const run = cloudRun(task, seq)
    if (!task?.cloud || !task.worktreePath || !run) return
    const dir = deps.taskDir(taskId)
    const at = deps.now()
    const session = { agent: task.cloud.agent, mark: `vibeflow-task: ${taskId}-${seq}`, version: currentVersion(task), hints: task.hints?.length ?? 0 }
    try {
      // The cloud starts from what GitHub has.
      await deps.git(task.worktreePath, ['push', '-u', 'origin', `HEAD:refs/heads/${task.branch}`])
      const prompt = cloudBrief({
        taskTitle: task.title,
        note: task.note,
        siblings: siblingsOf(task).map((t) => ({ title: t.title, note: t.note, criteria: t.criteria })),
        ownCriteria: task.criteria,
        spec: deps.readText(path.join(dir, 'spec.md')),
        plan: deps.readText(path.join(dir, 'plan.md')),
        branch: task.branch,
        base: task.baseBranch,
        feedback: run.feedback,
        hints: task.hints,
        assumptions: task.scope?.questions,
        baseMoved: task.baseMoved,
        attachments: task.attachments,
        mark: session.mark,
      })
      const opened = await deps.openCloud(task.cloud, task.worktreePath, prompt, () => cloudEnded(taskId, seq))
      const cloud: CloudSession = { ...session, ...opened, at }
      // Also when it was stopped meanwhile: the session is there, and 接著做 follows it.
      patchRun(taskId, seq, (r) => ({ ...r, cloud: { ...cloud, ...r.cloud } }))
      patchTask(taskId, (t) => (t.parked && inCloud({ placement: t.parked }) && t.runs.at(-1)?.seq === seq ? { ...t, parked: { ...t.parked, cloud } } : t))
      deps.changed()
    } catch (err) {
      await guarded(taskId, async () => {
        if (!cloudRun(findTask(taskId), seq)) return
        await endRun(taskId, 'stopped', assigned(requireTask(taskId)))
        wait(taskId, { kind: 'launch_failed', reason: `雲端 session 沒有開成：${(err as Error).message.slice(0, REASON_MAX)}` })
      })
    }
  }

  /** Heard only while the host that opened it is up. */
  function cloudEnded(taskId: string, seq: number): void {
    const run = findTask(taskId)?.runs.find((r) => r.seq === seq)
    if (run?.cloud) patchRun(taskId, seq, (r) => ({ ...r, cloud: { ...r.cloud!, endedAt: deps.now() } }))
  }

  /** The person's words to the session; the task waits on with it. */
  async function tellCloud(taskId: string, input: string): Promise<void> {
    const text = input.trim()
    if (!text) fail('MISSING_TEXT', '要先寫想說什麼')
    const task = requireTask(taskId)
    const run = cloudRun(task)
    if (!run) fail('NOT_IN_CLOUD', '這張任務不在雲端執行')
    if (!run.cloud) fail('NOT_READY', '雲端 session 還在開，等一下再傳')
    if (!hasFolder(task)) fail('NOT_READY', 'worktree 不在了，沒辦法從這裡傳訊息。到雲端 session 的網頁處理')
    patchRun(taskId, run.seq, (r) => ({ ...r, cloud: { ...r.cloud!, endedAt: undefined } }))
    await deps.tellCloud(run.cloud, task.worktreePath!, text, () => cloudEnded(taskId, run.seq)).catch((err: unknown) => {
      patchRun(taskId, run.seq, (r) => ({ ...r, cloud: { ...r.cloud!, endedAt: run.cloud!.endedAt } }))
      throw err
    })
    waitOnCloud(taskId, run.seq)
  }

  function waitOnCloud(taskId: string, seq: number): void {
    if (!cloudRun(findTask(taskId), seq)) return
    patchRun(taskId, seq, (r) => ({ ...r, cloud: { ...r.cloud!, toldAt: deps.now() } }))
    patchTask(taskId, (t) => (t.waiting?.kind === 'cloud_quiet' ? { ...t, status: 'running', waiting: undefined } : t))
    deps.changed()
  }

  /** On the clock: has a cloud session opened its PR, or been quiet for too long? */
  function watchCloud(): void {
    for (const task of state().tasks) {
      const run = cloudRun(task)
      if (!run || (task.status !== 'running' && task.waiting?.kind !== 'cloud_quiet')) continue
      if (!run.cloud) {
        if (opening.has(`${task.id}:${run.seq}`) || busy.has(task.id)) continue
        soon(task.id, async () => {
          if (cloudRun(findTask(task.id), run.seq)?.cloud !== undefined || !cloudRun(findTask(task.id), run.seq)) return
          await endRun(task.id, 'stopped', assigned(requireTask(task.id)))
          wait(task.id, { kind: 'launch_failed', reason: 'VibeFlow 在開雲端 session 的途中重新啟動，不確定有沒有開成。先到雲端的網頁看一下，再決定要不要重試' })
        })
      } else if (!busy.has(`cloud:${task.id}`) && deps.now() - (askedGithub.get(task.id) ?? -CLOUD_POLL_MS) >= CLOUD_POLL_MS) {
        askedGithub.set(task.id, deps.now())
        soon(`cloud:${task.id}`, () => lookForPr(task.id, run.seq))
      }
    }
  }

  async function lookForPr(taskId: string, seq: number): Promise<void> {
    const asked = findTask(taskId)
    const session = cloudRun(asked, seq)?.cloud
    if (!asked || !session) return
    let trouble = ''
    const pr = await deps.cloudPr(asked, { mark: session.mark, since: session.at }).catch((err: unknown) => {
      trouble = `，GitHub 也讀不到（${(err as Error).message.slice(0, 200)}）`
      return null
    })
    await guarded(taskId, async () => {
      const task = findTask(taskId)
      const cloud = cloudRun(task, seq)?.cloud
      if (!task || !cloud) return
      if (pr) return takePr(taskId, pr)
      if (task.status !== 'running') return
      const now = deps.now()
      const told = Math.max(cloud.at, cloud.toldAt ?? 0)
      const ended = cloud.endedAt && cloud.endedAt > told && now - cloud.endedAt > CLOUD_ENDED_MS
      if (!ended && now - told < CLOUD_QUIET_MS) return
      wait(taskId, {
        kind: 'cloud_quiet',
        reason: `${ended ? '雲端 session 已經停下，但還沒看到它的 PR' : `已經 ${Math.round((now - told) / 3_600_000)} 小時沒有新的狀況，還沒看到它的 PR`}${trouble}。可以打開雲端 session 看它做到哪裡；已經有 PR 的話，把連結貼在「追加或調整」的位置`,
      })
    })
  }

  /** What the person writes to a task that is in the cloud: words for the session, or a link to the PR that lacks its mark. */
  async function sayToCloud(taskId: string, text: string): Promise<void> {
    const link = PR_LINK.exec(text.trim())
    return link?.[0] === text.trim() ? linkCloudPr(taskId, link[1], Number(link[2])) : tellCloud(taskId, text)
  }

  async function linkCloudPr(taskId: string, repo: string, number: number): Promise<void> {
    const task = requireTask(taskId)
    if (!cloudRun(task)) fail('NOT_IN_CLOUD', '這張任務不在雲端執行')
    const pr = await deps.cloudPr(task, { number })
    if (!pr || !pr.url.toLowerCase().includes(`/${repo.toLowerCase()}/pull/`)) fail('NO_PR', `這個專案沒有 PR ${repo}#${number}`)
    if (state().tasks.some((t) => t.id !== taskId && t.status !== 'done' && t.projectPath === task.projectPath && t.pr?.number === number)) fail('PR_TAKEN', `工廠裡已經有處理 PR #${number} 的任務`)
    await guarded(taskId, async () => {
      if (!cloudRun(findTask(taskId))) fail('NOT_IN_CLOUD', '這張任務不在雲端執行')
      await takePr(taskId, pr)
    })
  }

  async function takePr(taskId: string, pr: CloudPr): Promise<void> {
    askedGithub.delete(taskId)
    patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined, pr: { number: pr.number, url: pr.url } }))
    await endRun(taskId, 'done')
    deps.changed()
    await land(taskId, pr)
  }

  /** The PR is there: its branch takes the place of the one the cloud started from, and the task goes on here. Can be done again when it failed half way. */
  async function land(taskId: string, seen?: CloudPr): Promise<void> {
    const task = requireTask(taskId)
    const { nodes, index } = task.placement!
    const number = task.pr!.number
    try {
      const pr = seen ?? (await deps.cloudPr(task, { number }))
      if (!pr) throw new Error('GitHub 上找不到這個 PR')
      if (pr.state === 'OPEN') await deps.git(task.projectPath, ['fetch', 'origin', pr.branch, pr.base])
      if (hasFolder(task)) {
        const loss = await unsaved(task)
        if (loss) throw new Error(`${loss}。先處理好再重試`)
        await deps.removeWorktree(task.projectPath, task.worktreePath!)
      }
      if (task.branch) {
        const local = Number.parseInt(await deps.git(task.projectPath, ['rev-list', '--count', `refs/heads/${task.branch}`, '--not', '--remotes']).catch(() => '0'), 10)
        if (local) throw new Error(`分支「${task.branch}」有 ${local} 個 commit 還沒推上去。先處理好再重試`)
        await deps.deleteBranch(task.projectPath, task.branch)
        if (task.branch !== pr.branch) await dropStart(task)
      }
      patchTask(taskId, (t) => ({ ...t, branch: pr.branch, adoptedBranch: pr.branch, baseBranch: pr.base, worktreePath: undefined, placement: { ...t.placement!, handoffSha: undefined, theirs: undefined, left: undefined } }))
      // Merged or closed over there: its branch may be gone, and there is nothing left to look after.
      if (pr.state !== 'OPEN') return moveOn(taskId, 'done', nodes.length - 1)
      const made = await deps.provision({ ...requireTask(taskId), branch: undefined })
      const baseSha = (await deps.git(made.worktreePath, ['merge-base', 'HEAD', `origin/${pr.base}`]).catch(() => '')).trim() || task.baseSha
      patchTask(taskId, (t) => ({ ...t, ...made, baseBranch: pr.base, ...(baseSha ? { baseSha } : {}), provisionedAt: deps.now() }))
      await handOver(taskId)
    } catch (err) {
      wait(taskId, { kind: 'launch_failed', reason: `雲端已經開好 PR #${number}，但帶回本機失敗：${(err as Error).message.slice(0, REASON_MAX)}` })
      return
    }
    patchPlace(taskId, (p) => ({ ...p, index: index + 1 }))
    deps.changed()
    if (await withinScope(taskId, 'PR 帶回本機後')) await enterNode(taskId, index + 1)
  }

  /** The branch pushed only for the cloud to start from, as long as nobody added to it. */
  async function dropStart(task: CanvasTask): Promise<void> {
    if (!task.cloud || !task.branch || !task.baseSha || task.adoptedBranch) return
    await deps.git(task.projectPath, ['push', `--force-with-lease=refs/heads/${task.branch}:${task.baseSha}`, 'origin', `:refs/heads/${task.branch}`]).catch(() => {})
  }

  // ---------------------------------------------------------------- PR watch

  /** Nothing is left to do but wait for news of the PR. */
  function awaitsPr(task: CanvasTask): boolean {
    const p = task.placement
    return Boolean(task.worktreePath && p && !p.prEvent && !p.feedback) && task.status === 'running' && !task.adjustment && currentNode(task)?.kind === 'watch_pr' && !atWork(task)
  }

  function startWatch(taskId: string): void {
    // Not in the task's own turn: GitHub can take its time to answer.
    soon(`watch:${taskId}`, async () => {
      const asked = findTask(taskId)
      const found = asked?.worktreePath && !asked.pr ? await deps.prStatus(asked.worktreePath).catch(() => null) : null
      await guarded(taskId, async () => {
        const task = findTask(taskId)
        // Stopped, or given something to do, in the meantime.
        if (!task || !awaitsPr(task)) return
        await rest(taskId)
        const held = night.nextHeld(taskId)
        if (held) return onPrEvent(taskId, held)
        const pr = task.pr ?? (found ? { number: found.number, url: found.url } : undefined)
        if (!pr) return wait(taskId, { kind: 'pr_watch_failed', reason: '這個 branch 沒有 PR，無法監看' })
        if (!task.pr) {
          patchTask(taskId, (t) => ({ ...t, pr }))
          deps.changed()
        }
        deps.watcher.start(taskId, { cwd: task.worktreePath!, pr: pr.number, stateFile: deps.watchStateFile(taskId) }, (event) => {
          soon(taskId, () => onPrEvent(taskId, event))
        })
      })
    })
    pump()
  }

  /** Hand a PR event to the node's session: the PR is one continuous piece of work, so every event joins the same conversation (D30). */
  async function handPrEvent(taskId: string, node: LoopNode, event: string): Promise<void> {
    // A watch that goes on would report what nobody can take now, and it reports a thing only once.
    deps.watcher.stop(taskId)
    const task = findTask(taskId)
    if (!task?.worktreePath) return
    const run = currentRun(task)
    if (!run) return launchRun(taskId, node, undefined, event)
    // Before HEAD is read: from there on it is the session's own work.
    await settle(taskId)
    const startSha = (await deps.git(task.worktreePath, ['rev-parse', 'HEAD']).catch(() => '')).trim() || run.startSha
    const given: Partial<NodeRun> = {
      startSha,
      idleAt: undefined,
      hasReport: undefined,
      prEvent: event,
      prEventAt: deps.now(),
      // The same event handed over again is not another one.
      prEvents: (run.prEvents ?? 0) + (run.prEvent === undefined ? 1 : 0),
    }
    try {
      if (await tellRun(taskId, prEventMessage(event, await deps.canWrite(), node), given)) return
    } catch (err) {
      // The event comes only once, so it stays with the run for the retry.
      patchRun(taskId, run.seq, (r) => ({ ...r, ...given }))
      wait(taskId, { kind: 'pr_watch_failed', reason: `PR 的新狀況沒有送進「${node.name}」的 session：${(err as Error).message.slice(0, 300)}` })
      return
    }
    // No conversation to go on with.
    await endRun(taskId, 'done')
    await launchRun(taskId, node, undefined, event)
  }

  /** Whether the task's node session is at work, rather than waiting for the next PR event. */
  function atWork(task: CanvasTask): boolean {
    const run = currentRun(task)
    return Boolean(run && !run.idleAt)
  }

  /** A dialog that came up between two PR events is gone: the PR is waited on again. */
  function watchAgain(taskId: string): void {
    const task = findTask(taskId)
    if (task && awaitsPr(task) && !deps.watcher.isWatching(taskId)) startWatch(taskId)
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
    if (!task || task.status === 'done') return
    const over = event.event === 'merged' || event.event === 'closed'
    // The watcher reports a thing once: what nobody can take now is kept until the watch goes on.
    if (node?.kind !== 'watch_pr' || atWork(task) || task.adjustment || (task.status !== 'running' && !over)) return event.event === 'error' ? undefined : night.hold(taskId, event)
    if (over) {
      patchTask(taskId, (t) => (t.pr ? { ...t, pr: { ...t.pr, over: event.event as 'merged' | 'closed' } } : t))
      if (!currentRun(task)) {
        const seq = nextSeq(task)
        patchTask(taskId, (t) => ({
          ...t,
          runs: [...t.runs, { seq, nodeId: node.id, nodeName: node.name, startedAt: deps.now(), endedAt: deps.now(), result: 'done', ...stamp(task) }],
        }))
      }
      return moveOn(taskId, 'done', task.placement!.index + 1)
    }
    if (event.event === 'error') {
      wait(taskId, { kind: 'pr_watch_failed', reason: `PR 監看失敗：${event.message ?? '未知的錯誤'}` })
      return
    }
    if (night.holds(event)) {
      night.hold(taskId, event)
      return startWatch(taskId)
    }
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
    // A skipped check can leave work behind that only the worktree holds; unreadable counts as work.
    const left = task.worktreePath && fs.existsSync(task.worktreePath) ? await unsaved(task) : null
    if (task.worktreePath && !left) await deps.removeWorktree(task.projectPath, task.worktreePath).catch(() => {})
    const seq = nextSeq(task)
    const done = patchTask(taskId, (t) => ({
      ...t,
      status: 'done',
      waiting: undefined,
      night: undefined,
      heldPrEvents: undefined,
      doneAt: deps.now(),
      ...(t.pr && !t.pr.over ? { pr: { ...t.pr, over: 'left' as const } } : {}),
      placement: { ...t.placement!, theirs: undefined, left: undefined },
      worktreePath: left ? t.worktreePath : undefined,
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
    if (task.status === 'done') fail('TASK_DONE', '這張任務已經收工了')
    if (!task.placement) return
    if (task.adjustment) await adjusting.endSession(taskId, task.adjustment)
    deps.watcher.stop(taskId)
    // Its place, and what the step had been sent with. A task that never began has none to keep.
    // A session in the cloud cannot be ended from here: it is followed again when the task goes on.
    const cloud = cloudRun(task)?.cloud
    await endRun(taskId, 'stopped', { ...assigned(task), ...(cloud ? { cloud } : {}) })
    await rest(taskId)
    patchTask(taskId, (t) => ({ ...t, status: 'confirmed', placement: undefined, parked: t.worktreePath ? { ...t.placement!, queued: undefined } : undefined, waiting: undefined, adjustment: undefined, night: undefined }))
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

  /** A task with a step to run again or to go back from. It may have finished, or gone back into the queue, while the person's click waited its turn. */
  function begun(taskId: string): CanvasPlacement {
    requireSteady(taskId)
    const task = requireTask(taskId)
    if (task.status === 'done') fail('TASK_DONE', '這張任務已經收工了')
    const p = placementOf(task)
    if (p.queued) fail('NOT_BEGUN', '這張任務還沒開始，沒有可以重跑或退回的步驟')
    return p
  }

  /** The step again, in a new session: it gets what the last one was given, a PR event included, which the watcher reports only once. */
  async function rerun(taskId: string, feedback?: string): Promise<void> {
    begun(taskId)
    const sent = assigned(requireTask(taskId))
    deps.watcher.stop(taskId)
    await endRun(taskId, 'stopped', { ...sent, feedback: [...new Set([feedback, sent.feedback].filter(Boolean))].join('\n\n') || undefined })
    await startTask(taskId)
  }

  async function goBack(taskId: string, nodeId: string, note?: string): Promise<void> {
    const p = begun(taskId)
    const target = p.nodes.findIndex((n) => n.id === nodeId)
    if (target === -1 || target > p.index) fail('INVALID_TARGET', '只能退回到目前或前面的步驟')
    if (SESSIONLESS.includes(p.nodes[target].kind)) fail('INVALID_TARGET', '不能退回到這個步驟')
    deps.watcher.stop(taskId)
    const report = note?.trim() || lastReport(requireTask(taskId))
    await moveOn(taskId, 'sent_back', target, { feedback: report ? `使用者把任務退回到這個節點：\n\n${report}` : '使用者把任務退回到這個節點重做。' })
  }

  async function decide(taskId: string, action: DecideAction, opts: { note?: string; nodeId?: string; requestId?: string } = {}): Promise<void> {
    // It takes as long as the CLI does, so not in the task's turn.
    if (action === 'upgrade') {
      const task = requireTask(taskId)
      if (task.waiting?.kind !== 'scope_exceeded' || !task.quick) fail('INVALID_ACTION', '只有超出範圍的「小改動」可以改成一般流程')
      return void (await adjusting.upgrade(taskId))
    }
    if (action === 'reply' && findTask(taskId)?.waiting?.kind === 'cloud_quiet') return sayToCloud(taskId, opts.note ?? '')
    return guarded(taskId, async () => {
      const task = requireTask(taskId)
      if (action.startsWith('adjust_')) return adjusting.decide(taskId, action as AdjustAction)
      const w = task.waiting
      if (!w) fail('NOT_WAITING', '這張任務沒有在等你')
      if (!WAIT_ACTIONS[w.kind].includes(action)) fail('INVALID_ACTION', `「${action}」不適用於這個狀況`)
      if (w.kind === 'preflight') return action === 'retry' ? night.recheck(taskId) : action === 'start' ? night.begin(taskId) : night.take(taskId)
      const run = currentRun(task)
      if (w.kind === 'cloud_quiet' && action === 'go_on') return run && waitOnCloud(taskId, run.seq)
      const key = run ? nodeSessionKey(taskId, run.seq) : null
      if (key && (action === 'reply' || action === 'remind' || action === 'go_on' || action === 'fix')) await requireReady(key)
      const node = currentNode(task)
      const clear = () => {
        patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined }))
        if (run) patchRun(taskId, run.seq, (r) => ({ ...r, ...FRESH }))
        deps.changed()
      }
      switch (action) {
        case 'stop':
          return stopLoop(taskId)
        case 'allow':
        case 'deny':
          if (!key) return
          // Between two PR events whatever it does is asked of it by the person.
          if (!run?.idleAt) await settle(taskId)
          await answerDialog(taskId, key, action, w.request, opts, clear).catch(async (err: unknown) => {
            await rest(taskId)
            throw err
          })
          return watchAgain(taskId)
        case 'reply': {
          const text = opts.note?.trim()
          if (!text) fail('MISSING_NOTE', '回覆不能是空的')
          // Framed: text that starts with ! or / would be run by Claude Code itself.
          if (await tellRun(taskId, frameMessage('person', text), FRESH)) return
          return rerun(taskId, `上一次的 session 已經結束。使用者回答了你最後的問題：\n${w.message ? `\n你問的是：\n${w.message}\n\n使用者的回答：\n` : ''}${text}`)
        }
        case 'remind':
          if (await tellRun(taskId, REMIND_MESSAGE, FRESH)) return
          return rerun(taskId)
        case 'go_on':
          if (await tellRun(taskId, STEP_GO_ON, FRESH)) return
          return rerun(taskId)
        case 'fix':
          return complete(taskId, 'fix')
        case 'finish': {
          const p = task.placement!
          if (w.kind === 'check_failed' && node?.kind !== 'open_pr') fail('INVALID_ACTION', '這一步不是開 PR')
          const next = p.nodes.findIndex((n, i) => i >= p.index && n.kind !== 'open_pr' && n.kind !== 'watch_pr')
          deps.watcher.stop(taskId)
          await endRun(taskId, 'skipped')
          // Every step passed over is on record: nobody should read it as done.
          const to = next === -1 ? p.nodes.length : next
          patchTask(taskId, (t) => ({
            ...t,
            runs: p.nodes.slice(p.index, to).reduce((runs, n) => (runs.at(-1)?.nodeId === n.id && runs.at(-1)?.result === 'skipped' ? runs
              : [...runs, { seq: (runs.at(-1)?.seq ?? 0) + 1, nodeId: n.id, nodeName: n.name, startedAt: deps.now(), endedAt: deps.now(), result: 'skipped' as const, ...stamp(t) }]), t.runs),
          }))
          return moveOn(taskId, 'skipped', to)
        }
        case 'treat_done':
          clear()
          return complete(taskId)
        case 'force':
          clear()
          return complete(taskId, 'force')
        case 'retry':
          if (w.kind === 'check_failed' && run) {
            patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined }))
            deps.changed()
            return complete(taskId)
          }
          if (w.kind === 'pr_watch_failed' && node?.kind === 'watch_pr') {
            // Retrying goes on with the same conversation; 重跑 is how the person asks for a new one.
            if (run?.prEvent) return handPrEvent(taskId, node, run.prEvent)
            clear()
            return startWatch(taskId)
          }
          return rerun(taskId)
        case 'more': {
          if (!node?.sendBack) return rerun(taskId)
          const { nodes, rounds } = task.placement!
          return moveOn(taskId, 'sent_back', nodes.findIndex((n) => n.id === node.sendBack!.to), {
            feedback: w.report ? `「${node.name}」判定沒通過：\n\n${w.report}` : undefined,
            rounds: { ...rounds, [node.id]: Math.max(0, (rounds[node.id] ?? 0) + (w.kind === 'repeated_failure' ? 1 : -1)) },
          })
        }
        case 'back': {
          const nodeId = opts.nodeId ?? (node?.sendBack?.to)
          if (!nodeId) fail('MISSING_TARGET', '要指定退回到哪個步驟')
          return goBack(taskId, nodeId, opts.note ?? (w.kind === 'scope_exceeded' ? `${w.reason}：\n${(w.files ?? []).map((f) => `- ${f}`).join('\n')}` : undefined))
        }
        case 'pass': {
          if (w.kind === 'scope_exceeded') {
            patchTask(taskId, (t) => ({ ...t, scopeAccepted: [...new Set([...(t.scopeAccepted ?? []), ...(w.files ?? [])])] }))
            return startTask(taskId)
          }
          return moveOn(taskId, 'pass', task.placement!.index + 1)
        }
        case 'start':
          patchTask(taskId, (t) => ({ ...t, after: [], status: 'queued', waiting: undefined }))
          deps.changed()
          return pump()
      }
    })
  }

  /** The task's own commits, on its branch or under HEAD wherever that stands. A taken-over PR's branch had commits before it; only new ones count. Null when git cannot say. */
  async function commitsOf(task: CanvasTask): Promise<number | null> {
    if (!task.baseSha) return null
    // A worktree somebody deleted by hand still has its branch to ask.
    const there = fs.existsSync(task.worktreePath!)
    const cwd = there ? task.worktreePath! : task.projectPath
    const branch = task.branch && (await deps.git(cwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${task.branch}`]).catch(() => '')).trim()
    const tips = [...(there ? ['HEAD'] : []), ...(branch ? [branch] : [])]
    if (!tips.length) return 0
    const count = Number.parseInt(await deps.git(cwd, ['rev-list', '--count', ...tips, '--not', task.baseSha]).catch(() => ''), 10)
    return Number.isNaN(count) ? null : count
  }

  /** What removing the worktree would lose, in words: files never committed, commits no branch holds, or nobody can say. */
  async function unsaved(task: CanvasTask): Promise<string | null> {
    const worktree = task.worktreePath!
    // `workingFiles` answers nothing where git fails, which must not read as clean.
    if ((await readUnsavedWork(worktree, task.baseBranch)).uncommitted === null) return UNREADABLE
    const dirty = await workingFiles(worktree)
    if (dirty.length) return `worktree 有變動（${dirty.slice(0, 5).join('、')}${dirty.length > 5 ? '…' : ''}），還沒 commit`
    const loose = Number.parseInt(await deps.git(worktree, ['rev-list', '--count', 'HEAD', '--not', '--branches', '--remotes']).catch(() => ''), 10)
    return Number.isNaN(loose) ? UNREADABLE : loose ? `有 ${loose} 個 commit 不在任何分支上` : null
  }

  /** What of the task's own is on its branch or in its worktree, in words. */
  async function workOn(task: CanvasTask): Promise<string | null> {
    const commits = await commitsOf(task)
    if (commits === null) return UNREADABLE
    if (commits) return `branch 上已經有 ${commits} 個 commit`
    return fs.existsSync(task.worktreePath!) ? unsaved(task) : null
  }

  /** Gone from the list; what it committed stays on its branch, and work never committed keeps the task. */
  async function deleteTask(taskId: string): Promise<void> {
    return atOnce(taskId, async () => {
      const task = requireTask(taskId)
      requireSteady(taskId)
      if (task.status !== 'done' && task.status !== 'confirmed') fail('TASK_IN_LOOP', '任務還在流程裡，先停止再刪除')
      if (task.worktreePath && fs.existsSync(task.worktreePath)) {
        const loss = await unsaved(task)
        if (loss) fail('HAS_CHANGES', `${loss}，刪除會遺失`)
        const commits = await commitsOf(task)
        await deps.removeWorktree(task.projectPath, task.worktreePath)
        if (commits === 0 && task.branch && !task.adoptedBranch) {
          await deps.deleteBranch(task.projectPath, task.branch)
          await dropStart(task)
        }
      }
      // A finished one no longer holds anybody up; a missing one would read as a dependency that was deleted.
      const release = (t: CanvasTask) => (task.status === 'done' && t.after.includes(taskId) ? { ...t, after: t.after.filter((id) => id !== taskId) } : t)
      deps.mutate((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== taskId).map(release) }))
      deps.changed()
      pump()
      await fs.promises.rm(deps.taskDir(taskId), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    })
  }

  function editTask(taskId: string, patch: { title?: string; baseBranch?: string; after?: string[]; cloud?: CloudEnvironment | null }): CanvasTask {
    const task = requireTask(taskId)
    if (task.status !== 'confirmed' || task.placement) fail('NOT_CONFIRMED', '只有還沒開始的任務可以修改')
    if (patch.cloud && task.pr) fail('HAS_PR', '這張任務已經有 PR，只能在本機接著處理')
    const moved = patch.cloud !== undefined && !sameCloud(patch.cloud, task.cloud)
    const ids = new Set(state().tasks.map((t) => t.id))
    if (patch.after && waitingRing(state().tasks.map((t) => ({ key: t.id, after: t.id === taskId ? patch.after! : t.after }))).includes(taskId)) {
      fail('WAITING_RING', '這樣會讓任務互相等待，沒有一張能開始')
    }
    const next = patchTask(taskId, (t) => ({
      ...t,
      ...(patch.title?.trim() ? { title: patch.title.trim() } : {}),
      ...(patch.baseBranch !== undefined ? { baseBranch: patch.baseBranch.trim() || undefined } : {}),
      ...(patch.after ? { after: patch.after.filter((id) => ids.has(id) && id !== taskId) } : {}),
      // Its place belongs to the steps of the other side, so it begins anew, on the branch it has.
      ...(moved ? { cloud: patch.cloud ?? undefined, parked: undefined } : {}),
    }))!
    deps.changed()
    return next
  }

  // ------------------------------------------------------------- activity

  function onActivity(key: string, activity: Activity): void {
    const parsed = parseCanvasKey(key)
    if (!parsed) return
    if (parsed.kind === 'research') return isCurrent(key, parsed.id) ? onResearchActivity(parsed.id, activity) : undefined
    if (parsed.kind === 'adjust') {
      if (findTask(parsed.taskId)?.adjustment?.n === parsed.n && !noteQuota(key, activity)) adjusting.onActivity(parsed.taskId, parsed.n, activity)
      return
    }
    const task = findTask(parsed.taskId)
    const run = task && currentRun(task)
    if (!task || !run || run.seq !== parsed.seq) return
    if (task.adjustment) {
      // Paused, yet it had just been told something: nothing comes of its turn, but what it changes is its own.
      if (activity.state === 'working') soon(task.id, () => settle(task.id))
      else if (activity.state === 'waiting') soon(task.id, () => rest(task.id))
      return
    }
    if (noteQuota(key, activity)) return
    const at = activity.at ?? 0
    const w = task.waiting
    if (activity.state === 'waiting' && activity.waitingFor === 'permission') {
      const { request } = activity
      if (w?.kind === 'permission' && w.request?.id === request?.id) return
      wait(task.id, {
        kind: 'permission',
        reason: request ? 'agent 等你確認權限' : 'agent 跳出對話框，VibeFlow 看不到完整的內容',
        ...(request ? { command: `${request.tool}: ${request.text}`.slice(0, REASON_MAX), request } : {}),
      })
      return
    }
    const ended = activity.state === 'waiting' && activity.waitingFor === 'input'
    // It went on without the page, or its dialog was closed in the terminal and the turn ended with it.
    const over = w && at > w.at && (activity.state === 'working' ? STEP_TALKS.includes(w.kind) : w.kind === 'permission' && ended)
    if (over) {
      patchTask(task.id, (t) => ({ ...t, status: 'running', waiting: undefined }))
      if (activity.state === 'working') patchRun(task.id, run.seq, (r) => ({ ...r, ...TALKED }))
      deps.changed()
      if (run.idleAt) watchAgain(task.id)
      else soon(task.id, () => settleAtWork(task.id))
    }
    // Between PR events a turn is the person talking to the agent: it hands nothing off.
    if (run.idleAt || !ended || (!over && task.status !== 'running')) return
    if (at <= Math.max(run.prEventAt ?? run.startedAt, run.resumedAt ?? 0)) return
    soon(task.id, async () => {
      const fresh = findTask(task.id)
      const r = fresh && currentRun(fresh)
      if (!fresh || fresh.status !== 'running' || fresh.adjustment || !r || r.resumedAt !== run.resumedAt || r.seq !== run.seq || r.idleAt || r.prEventAt !== run.prEventAt) return
      // A report is the agent's word that the node is done: a shell it left running must not hold the hand-off.
      if (r.reportedAt) return complete(task.id)
      const node = currentNode(fresh)
      const reply = await replyAt(key)
      const now = findTask(task.id)
      if (!now || now.status !== 'running' || now.adjustment || currentRun(now)?.seq !== r.seq || deps.activity(key)?.state === 'working') return
      if (currentRun(now)!.reportedAt) return complete(task.id)
      // One that left something running carries on by itself when that ends, unless it asked first.
      if (activity.background && !(reply && endsOnQuestion(reply))) return
      // A PR watch stops to show the person its draft, whatever words it ends on.
      const asks = Boolean(reply && (node?.kind === 'watch_pr' || asksPerson(reply)))
      if (!asks && !r.reminded && (await deps.canWrite())) {
        const told = await tellRun(task.id, REMIND_MESSAGE, { reminded: true, ...(reply ? { firstReply: reply } : {}) }).catch(() => false)
        if (told || findTask(task.id)?.status === 'waiting') return
      }
      const message = said(r.firstReply, reply)
      wait(task.id, {
        ...(asks ? { kind: 'question', reason: `「${node?.name ?? '步驟'}」停下來等你回覆，還沒回報結果` } : { kind: 'no_report', reason: '沒有回報步驟結果' }),
        ...(message ? { message } : {}),
      })
    })
  }

  // ------------------------------------------------------ sessions that end

  /** The step's session is gone while the task still needs it; `why` follows the step's name. */
  async function runLost(taskId: string, why: string): Promise<void> {
    const task = requireTask(taskId)
    const run = currentRun(task)
    const node = currentNode(task)
    if (!run || !node) return
    // It had said it was done: what is left is the hand-off.
    if (run.reportedAt) return complete(taskId)
    if (night.mayRerun(taskId)) {
      if (await tellRun(taskId, STEP_GO_ON, { reopened: (run.reopened ?? 0) + 1 }).catch(() => false)) return
      return rerun(taskId)
    }
    const message = said(run.firstReply, deps.lastReply(nodeSessionKey(taskId, run.seq))?.trim())
    wait(taskId, { kind: 'session_lost', reason: `「${node.name}」${why}`, ...(message ? { message } : {}) })
  }

  /**
   * A session ended. The engine's own kills happen inside the task's turn, so by
   * the time this one comes, a run that is still open was ended by something else:
   * the agent crashed, or the person closed it.
   */
  async function sessionEnded(key: string): Promise<void> {
    await deps.pause(EXIT_MS)
    // The next host brings it back.
    if (!closed) await settleEnd(key)
  }

  async function settleEnd(key: string): Promise<void> {
    const parsed = parseCanvasKey(key)
    if (!parsed) return
    const id = parsed.kind === 'research' ? parsed.id : parsed.taskId
    await guarded(id, async () => {
      if (await deps.sessionAlive(key)) return
      if (parsed.kind === 'adjust') return adjusting.sessionEnded(id, parsed.n)
      if (parsed.kind === 'research') {
        const r = findResearch(id)
        if (!r || r.quotaWait || !isCurrent(key, id)) return
        if (r.status !== 'researching' && r.waiting?.kind !== 'permission') return
        if (await takeOver(id)) return
        const message = said(r.firstReply, deps.lastReply(key)?.trim())
        return planWait(id, { kind: 'session_lost', reason: deps.activity(key) ? '規劃的 session 結束了，規格還沒寫完' : `規劃${AT_ONCE}`, ...(message ? { message } : {}) })
      }
      const task = findTask(id)
      const run = task && currentRun(task)
      if (!task || !run || run.seq !== parsed.seq || task.adjustment || task.quotaWait) return
      // Between two PR events the next one brings it back; a dialog went with it.
      if (run.idleAt) return task.waiting?.kind === 'permission' ? dialogGone(id) : undefined
      if (task.status === 'running' || task.waiting?.kind === 'permission') await runLost(id, deps.activity(key) ? '的 session 結束了，還沒回報結果' : AT_ONCE)
    })
    const r = parsed.kind === 'research' ? findResearch(id) : undefined
    if (r?.autoPass) await passGate(id)
  }

  function dialogGone(taskId: string): void {
    patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined }))
    deps.changed()
    watchAgain(taskId)
  }

  /** Sessions that should be there: at work, or on a dialog the person was asked about. */
  function neededSessions(): { key: string; id: string; asks: boolean }[] {
    const s = state()
    const asks = (x: CanvasTask | Research) => x.status === 'waiting' && x.waiting?.kind === 'permission'
    return [
      ...s.researches.filter((r) => (r.status === 'researching' || asks(r)) && !r.quotaWait).map((r) => ({ key: researchSessionKey(r), id: r.id, asks: asks(r) })),
      ...s.tasks.flatMap((t) => {
        const a = t.adjustment
        if (a) return a.status === 'assessing' && !a.quotaWait ? [{ key: adjustSessionKey(t.id, a.n), id: t.id, asks: false }] : []
        const run = currentRun(t)
        return run && !t.quotaWait && (asks(t) || (t.status === 'running' && !run.idleAt)) && !SESSIONLESS.includes(currentNode(t)?.kind ?? 'finish')
          ? [{ key: nodeSessionKey(t.id, run.seq), id: t.id, asks: asks(t) }] : []
      }),
    ]
  }

  /** Not one sign of life since its process began. One told something later may be deep in a long command. */
  function isSilent(key: string): boolean {
    const s = followed.get(key)
    if (!s || s.lives || deps.now() - s.watched <= SILENT_MS) return false
    s.lives = (deps.activity(key)?.at ?? 0) >= s.since
    return !s.lives
  }

  /** When a session was last given something to do. */
  function toldAt(key: string): number {
    const parsed = parseCanvasKey(key)!
    if (parsed.kind === 'research') {
      const r = findResearch(parsed.id)
      return r?.askedAt ?? r?.createdAt ?? 0
    }
    const task = findTask(parsed.taskId)
    if (parsed.kind === 'adjust') return task?.adjustment?.askedAt ?? 0
    const run = task && currentRun(task)
    return run ? Math.max(run.prEventAt ?? run.startedAt, run.resumedAt ?? 0) : 0
  }

  /**
   * A turn that ended and nothing came of it: a server it left running holds it
   * up for longer than one waits for that, or its end could not be written down;
   * nor could a dialog. One that sits at its prompt since before it was told
   * something never got it.
   */
  function hearAgain(key: string): void {
    showDialog(key)
    const a = deps.activity(key)
    if (a?.state !== 'waiting' || a.waitingFor !== 'input') return
    const now = deps.now()
    const at = a.at ?? 0
    const told = toldAt(key)
    if (at <= told ? now - told > SILENT_MS : !a.background || now - at > BACKGROUND_MS) onActivity(key, { ...a, background: undefined, at: Math.max(at, told + 1) })
  }

  /** Nobody is at work on it, and it waits for nothing: the host ended, or a write failed, between two steps. */
  function adrift(task: CanvasTask): boolean {
    if (task.adjustment) return task.adjustment.status !== 'assessing' && task.status !== 'waiting'
    return Boolean(task.placement) && task.status === 'running' && !atWork(task) && !(awaitsPr(task) && deps.watcher.isWatching(task.id))
  }

  async function pickUp(id: string): Promise<void> {
    const task = findTask(id)
    if (!task || !adrift(task)) return
    if (task.adjustment) return adjusting.askAgain(id)
    if (awaitsPr(task)) return startWatch(id)
    await startTask(id)
  }

  /**
   * Called now and then, for what no event tells: an exit nobody heard, as with
   * tmux once the host that started the session is gone, a turn's end nothing came
   * of, a task nobody is at work on, and an agent held up by a trust or login
   * screen, which leaves neither a transcript nor a hook.
   */
  async function checkSessions(): Promise<void> {
    if (resuming) return
    for (const { key, id, asks } of neededSessions()) {
      if (!(await deps.sessionAlive(key))) {
        await settleEnd(key)
        continue
      }
      // Alive, and unknown to this host: it could not be looked up when that started.
      const target = followed.has(key) ? null : targetOf(key)
      if (target) follow(target)
      if (asks) continue
      if (isSilent(key)) {
        await guarded(id, async () => {
          if (!neededSessions().some((x) => x.key === key && !x.asks) || !isSilent(key)) return
          const parsed = parseCanvasKey(key)!
          if (parsed.kind === 'research') planWait(id, { kind: 'permission', reason: SILENT, silent: true })
          else if (parsed.kind === 'adjust') adjusting.failed(id, SILENT)
          else wait(id, { kind: 'permission', reason: SILENT, silent: true })
        })
      } else if (!busy.has(id) && !busy.has(`tell:${id}`)) hearAgain(key)
    }
    for (const t of state().tasks) {
      if (busy.has(t.id) || busy.has(`watch:${t.id}`)) continue
      if (adrift(t)) soon(t.id, () => pickUp(t.id))
      else if (t.status === 'waiting' && t.placement && !t.placement.left && hasFolder(t)) soon(t.id, () => rest(t.id))
    }
    watchCloud()
  }

  /** The host ended while this step was at work: its own conversation goes on, within limits. */
  async function bringRunBack(taskId: string): Promise<void> {
    const task = requireTask(taskId)
    const run = currentRun(task)
    // Stopped, or sent on by the person, while this waited its turn.
    if (!run || task.adjustment || (await deps.sessionAlive(nodeSessionKey(taskId, run.seq)))) return
    if (!run.reportedAt && (run.reopened ?? 0) < MAX_REOPENS) {
      if (await tellRun(taskId, STEP_GO_ON, { reopened: (run.reopened ?? 0) + 1 }).catch(() => false)) return
    }
    await runLost(taskId, '的 session 已經結束（VibeFlow 重新啟動過）')
  }

  /** The host ended while it was planning. Planning only reads the project, so without a conversation it can simply begin again. */
  async function bringPlanBack(id: string): Promise<void> {
    const r = requireResearch(id)
    if (await deps.sessionAlive(planKey(id))) return
    if (await takeOver(id)) return
    const times = r.reopened ?? 0
    if (times >= MAX_REOPENS) return planWait(id, { kind: 'session_lost', reason: '規劃的 session 已經結束（VibeFlow 重新啟動過）' })
    patchResearch(id, (q) => ({ ...q, status: 'researching', waiting: undefined, reopened: times + 1 }))
    deps.changed()
    try {
      await launchResearch(id, { back: true })
    } catch (err) {
      planWait(id, { kind: 'launch_failed', reason: `規劃沒能接著做：${(err as Error).message.slice(0, REASON_MAX)}` })
    }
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

  function setCloudEnvironments(list: CloudEnvironment[]): void {
    deps.mutate((s) => ({ ...s, settings: { ...s.settings, cloudEnvironments: list } }))
    deps.changed()
  }

  function setRoles(roles: RolesSettings): void {
    deps.mutate((s) => ({ ...s, settings: { ...s.settings, roles } }))
    deps.changed()
  }

  function setMaxRunning(max: number | null): void {
    if (max !== null && (!Number.isInteger(max) || max < 1 || max > 50)) fail('INVALID_LIMIT', '同時執行上限要是 1 到 50，或不限')
    deps.mutate((s) => ({ ...s, settings: { ...s.settings, maxRunning: max } }))
    deps.changed()
    pump()
  }

  // ------------------------------------------------------------- lifecycle

  /** While the last host's sessions are brought back one by one, the clock must not take the rest for lost. */
  let resuming = false
  /** The host is ending. */
  let closed = false

  /** After a host restart: re-follow live sessions, bring back the ones that ended, restart PR watches. */
  async function resume(): Promise<void> {
    resuming = true
    try {
      await bringBack()
    } finally {
      resuming = false
    }
    pump()
    night.tick()
    deps.quotaChanged()
  }

  async function bringBack(): Promise<void> {
    night.expire()
    const s = state()
    // One that cannot come back must not keep the rest from it.
    for (const { id } of s.researches) {
      await resumePlan(id).catch((err: unknown) => {
        if (findResearch(id)?.status === 'researching') planWait(id, { kind: 'launch_failed', reason: `規劃沒能接著做：${(err as Error).message.slice(0, REASON_MAX)}` })
      })
    }
    for (const { id } of s.tasks) {
      await resumeTask(id).catch((err: unknown) => {
        if (findTask(id)?.status === 'running') wait(id, { kind: 'launch_failed', reason: `沒能接著做：${(err as Error).message.slice(0, REASON_MAX)}` })
      })
    }
  }

  async function resumePlan(id: string): Promise<void> {
    const r = findResearch(id)
    if (!r) return
    const key = planKey(id)
    const alive = await deps.sessionAlive(key)
    if (alive) follow(planTarget(r))
    const doing = deps.activity(key)
    if (doing?.state !== 'working') await closeResearchSession(id)
    if (r.autoPass && (doing?.state === 'waiting' || !alive)) await passGate(id)
    if (alive && r.telling) {
      await telling(id, async () => {
        const { telling: say } = requireResearch(id)
        if (!say) return
        await deliver(id, key, say)
        heard(id)
      })
    }
    // The dialog went with the session, so whoever asked has to ask again.
    if (!alive && !r.quotaWait && (r.status === 'researching' || r.waiting?.kind === 'permission')) await guarded(id, () => bringPlanBack(id))
  }

  async function resumeTask(id: string): Promise<void> {
    const task = findTask(id)
    const run = task && currentRun(task)
    const node = task && currentNode(task)
    if (!task) return
    const session = run && node && !SESSIONLESS.includes(node.kind) ? runTarget(task, node, run) : null
    const alive = Boolean(session && (await deps.sessionAlive(session.taskId)))
    // Between PR events the next one brings a session back that ended meanwhile; one that is paused is needed again afterwards.
    if (session && (alive || run!.idleAt)) follow(session)
    if (task.adjustment) return adjusting.resume(task)
    if (!task.placement || !['running', 'waiting'].includes(task.status)) return
    // One that waits since a version that did not take this down.
    if (task.status === 'waiting') await guarded(id, () => rest(id))
    // The last host ended while making its worktree, or between two steps. A free slot may have started it by now.
    if (!session || !run) return guarded(id, () => pickUp(id))
    if (run.idleAt) return task.waiting?.kind === 'permission' && !alive ? dialogGone(id) : watchAgain(id)
    if (alive && run.telling) {
      await guarded(id, async () => {
        const now = requireTask(id)
        const say = currentRun(now)?.telling
        if (say && now.status === 'running') await tellRun(id, say)
      })
    } else if (alive) {
      const a = deps.activity(session.taskId)
      if (a) onActivity(session.taskId, a)
    } else if ((task.status === 'running' && !(task.quotaWait && run.sessionId)) || task.waiting?.kind === 'permission') {
      await guarded(id, () => bringRunBack(id))
    }
  }

  /** Whether a session key is one the canvas is using now. */
  function knowsKey(key: string): boolean {
    const parsed = parseCanvasKey(key)
    if (!parsed) return false
    if (parsed.kind === 'research') return Boolean(findResearch(parsed.id)) && isCurrent(key, parsed.id)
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
    deps, fail, guarded, findTask, requireTask, patchTask, wait, pump, startTask, startWatch, follow, rest, deliver,
    handPrEvent, tellRun, tellCloud, rerun, endRun, stopLoop, workBlocker: workOn, startSession, replyAt, soon, siblingsOf, gateOf, newTask: newTaskFrom,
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
    /** The person's words, wherever the task is: a session in the cloud gets them as they are. */
    adjust: async (taskId: string, text: string): Promise<CanvasTask> => {
      if (!cloudRun(findTask(taskId))) return adjusting.adjust(taskId, text)
      await sayToCloud(taskId, text)
      return requireTask(taskId)
    },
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
    reportRoute,
    reportBack,
    setBatch,
    setResearchRoute,
    researchDone: (id: string) => researchDone(id),
    recheckResearch,
    setResearchKind,
    continueResearch,
    decideResearch,
    saveProposals,
    confirmResearch,
    deleteResearch,
    adoptPr,
    place,
    continueTask,
    stopLoop: (id: string) => {
      const worktree = findTask(id)?.worktreePath
      if (worktree) later(deps.cancelInstall(worktree))
      return atOnce(id, () => stopLoop(id))
    },
    rerun: (id: string) => atOnce(id, () => rerun(id)),
    goBack: (id: string, nodeId: string, note?: string) => atOnce(id, () => goBack(id, nodeId, note)),
    decide,
    deleteTask,
    editTask,
    checkPrNow,
    report,
    onActivity,
    sessionEnded,
    checkSessions,
    saveTemplate,
    setGate,
    setPlanning,
    setRoles,
    restoreTemplate,
    createTemplate,
    deleteTemplate,
    setMaxRunning,
    setCloudEnvironments,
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
      closed = true
      night.stopChecks()
      deps.watcher.stopAll()
    },
    /** Resolves once no task or research has an operation in flight. */
    async idle(): Promise<void> {
      while (busy.size) await Promise.all([...busy.values()])
    },
  }
}

/** As the agent's shell writes a folder, on Windows too. */
const shellPath = (dir: string) => dir.replace(/\\/g, '/')

export type CanvasEngine = ReturnType<typeof createCanvasEngine>
