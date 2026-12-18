import { exec } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { GhRunner } from './github'
import type { Activity } from './progress'
import type { Task, TaskTasteVerify } from './store'
import type { CreateTaskInput } from './tasks'
import { createVerifyLoop, type VerifyLoop } from './taste-verify'
import {
  addCandidate,
  applyScore,
  approve as approveEntry,
  findEntry,
  linkWithdrawTask,
  mergeCandidate,
  needsRepropose,
  projectKey,
  promote,
  readLedger,
  recordPendingEnforcement,
  reject as rejectEntry,
  reopen,
  repropose,
  retire as retireEntry,
  tastePaths,
  writeLedger,
} from './taste/ledger'
import { metricsLine, tasteMetrics, type TasteMetrics } from './taste/metrics'
import { parseScoring, type CheckResult, type ScoredItem } from './taste/parse'
import { reproposePrompt, retroCardText, scorerPrompt, upgradeCardText, withdrawCardText, type ScoringMaterial } from './taste/prompts'
import {
  CATCH_MOMENTS,
  TASTE_LAYERS,
  tasteError,
  type CatchMoment,
  type TasteEnforcement,
  type TasteEntry,
  type TasteLayer,
  type TasteLedger,
  type TasteProjectRef,
} from './taste/types'

export const SCORE_TIMEOUT_MS = 5 * 60_000
export const VERIFY_RUN_TIMEOUT_MS = 10 * 60_000
export const CHECK_TIMEOUT_MS = 5 * 60_000
const DIFF_SUMMARY_MAX = 20_000
const FINDINGS_PREFIX = '品味驗收第'

export interface TasteServiceDeps {
  userDataDir(): string
  findTask(id: string): Task | null
  /** In 進行中 with a live session. */
  isRunning(id: string): boolean
  updateTask(id: string, patch: Partial<Task>): void
  /** A task that is not a card (a 工廠 task): keeps its scoring status. */
  updateOtherTask?(id: string, patch: Partial<Pick<Task, 'tasteScoring' | 'tasteCandidates'>>): void
  createTask(input: CreateTaskInput): Promise<string>
  /** One headless agent run; returns the agent's answer text. */
  runAgent(task: Task | null, prompt: string, timeoutMs: number): Promise<string>
  gh: GhRunner
  origin(projectPath: string): Promise<string | null>
  /** The card's diff against its base, as text. */
  diff(task: Task): Promise<string>
  cwd(task: Task): string | null
  readUserTurns(transcripts: string[]): string[]
  deliver(taskId: string, text: string): Promise<void>
  saveArtifact(task: Task, name: string, content: string): void
  /** The upgrade card's PR state: OPEN | MERGED | CLOSED, or null when it has none. */
  prState(task: Task): Promise<string | null>
  emit(channel: string, payload: unknown): void
  now(): number
  runChecks?(cwd: string, entries: TasteEntry[]): Promise<CheckResult[]>
  setTimer?(fn: () => void, ms: number): () => void
}

export interface TasteLedgerView { project: TasteProjectRef | null; entries: TasteEntry[] }

export interface TasteService {
  verify: VerifyLoop & { start(taskId: string): Promise<void> }
  onActivity(taskId: string, a: Activity): void
  captureForScoring(task: Task, transcripts: string[]): Promise<boolean>
  /** Material that is not a board card's: a finished canvas task (agent-canvas D21). */
  captureMaterial(input: ScoringInput, transcripts: string[]): Promise<boolean>
  queueScoring(taskId: string): Promise<void>
  /** Turn the card's AI scoring on or off; off drops material still waiting to be scored. */
  setScoring(taskId: string, enabled: boolean): Task
  mark(taskId: string, i: { file: string; excerpt: string; note: string; polarity: 'good' | 'bad' }): Promise<TasteEntry>
  add(i: { statement: string; why: string; moment: CatchMoment; taskId?: string; projectPath?: string }): Promise<TasteEntry>
  list(): TasteLedgerView[]
  pendingCount(): number
  approve(entryId: string, i: { layer?: TasteLayer; projectPath?: string }): Promise<{ entry: TasteEntry; upgradeTaskId: string }>
  reject(entryId: string, reason: string): TasteEntry
  enforce(upgradeTaskId: string, e: TasteEnforcement): TasteEntry
  refresh(): Promise<void>
  createRetro(projectPath: string, errorText: string): Promise<string>
  retire(entryId: string, reason: string): Promise<{ entry: TasteEntry; withdrawTaskId?: string }>
  metrics(): { metrics: TasteMetrics; line: string | null }
  /** Wait for every queued scoring job (tests, shutdown). */
  idle(): Promise<void>
  /** After this a running scoring job writes nothing: the store folder may be gone. */
  stop(): void
}

export interface ScoringInput {
  id: string
  title: string
  projectPath: string
  prUrl?: string
  diff: () => Promise<string>
}

interface PendingMaterial {
  taskId: string
  title: string
  projectPath: string
  diffSummary: string
  userMessages: string[]
  pr: { repo: string; number: number } | null
  candidateIds: string[]
}

export function prRef(url: string | undefined): { repo: string; number: number } | null {
  const m = url ? /github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/.exec(url) : null
  return m ? { repo: m[1], number: Number(m[2]) } : null
}

export function runShellChecks(cwd: string, entries: TasteEntry[]): Promise<CheckResult[]> {
  const withCommand = entries.filter((e) => e.enforcement?.command)
  return Promise.all(withCommand.map((e) => new Promise<CheckResult>((resolve) => {
    const command = e.enforcement!.command!
    exec(command, { cwd, timeout: CHECK_TIMEOUT_MS, maxBuffer: 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      resolve({ entryId: e.id, command, ok: !err, output: `${stdout}${stderr}`.slice(-4000) })
    })
  })))
}

export function createTasteService(deps: TasteServiceDeps): TasteService {
  const paths = () => tastePaths(deps.userDataDir())
  const refs = new Map<string, TasteProjectRef>()
  const queues = new Map<string, Promise<void>>()

  async function projectRef(projectPath: string): Promise<TasteProjectRef> {
    const cached = refs.get(projectPath)
    if (cached) return cached
    const origin = await deps.origin(projectPath).catch(() => null)
    const ref = { key: projectKey(origin, projectPath), path: projectPath, origin }
    refs.set(projectPath, ref)
    return ref
  }

  function cachedRef(projectPath: string): TasteProjectRef {
    const ref = refs.get(projectPath)
    if (!ref) throw tasteError('TASTE_PROJECT_UNRESOLVED', `Project not resolved yet: ${projectPath}`)
    return ref
  }

  function fileOf(ref: TasteProjectRef | null): string {
    return ref ? paths().project(ref.key) : paths().personal
  }

  function read(ref: TasteProjectRef | null): TasteLedger {
    return readLedger(fileOf(ref), ref)
  }

  function save(ref: TasteProjectRef | null, l: TasteLedger): void {
    writeLedger(fileOf(ref), l)
    deps.emit('taste:changed', { project: ref?.key ?? null })
  }

  function allLedgers(): TasteLedger[] {
    const dir = path.join(paths().dir, 'projects')
    let files: string[] = []
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    } catch {
      files = []
    }
    return [readLedger(paths().personal, null), ...files.map((f) => readLedger(path.join(dir, f), null))]
  }

  function locate(entryId: string): { ref: TasteProjectRef | null; ledger: TasteLedger; entry: TasteEntry } {
    for (const ledger of allLedgers()) {
      const entry = findEntry(ledger, entryId)
      if (entry) return { ref: ledger.project, ledger, entry }
    }
    throw tasteError('TASTE_NOT_FOUND', `No taste entry ${entryId}`)
  }

  function mutate(ref: TasteProjectRef | null, fn: (l: TasteLedger) => TasteLedger): TasteLedger {
    const next = fn(read(ref))
    save(ref, next)
    return next
  }

  function enqueue(projectPath: string, job: () => Promise<void>): Promise<void> {
    const prev = queues.get(projectPath) ?? Promise.resolve()
    const next = prev.then(job, job).catch(() => undefined)
    queues.set(projectPath, next)
    void next.then(() => {
      if (queues.get(projectPath) === next) queues.delete(projectPath)
    })
    return next
  }

  function setTaskField(taskId: string, patch: Partial<Task>): void {
    if (deps.findTask(taskId)) deps.updateTask(taskId, patch)
    else if (deps.updateOtherTask && (patch.tasteScoring || patch.tasteCandidates !== undefined)) {
      const { tasteScoring, tasteCandidates } = patch
      deps.updateOtherTask(taskId, { ...(tasteScoring ? { tasteScoring } : {}), ...(tasteCandidates !== undefined ? { tasteCandidates } : {}) })
    }
  }

  function queueReproposals(task: Task, entryIds: string[]): void {
    if (!task.projectPath) return
    const ref = cachedRef(task.projectPath)
    const now = deps.now()
    const due = read(ref).entries.filter((e) => entryIds.includes(e.id) && needsRepropose(e, now))
    for (const due1 of due) {
      void enqueue(task.projectPath, async () => {
        const entry = findEntry(read(ref), due1.id)
        if (!entry || !needsRepropose(entry, deps.now())) return
        const recent = entry.evidence.slice(-3).map((e) => e.excerpt || e.ref || e.kind)
        const answer = await deps.runAgent(task, reproposePrompt(entry, recent), SCORE_TIMEOUT_MS)
        const item = parseScoring(answer).find((i) => i.id === entry.id)
        if (!item) throw tasteError('TASTE_BAD_OUTPUT', 'The re-proposal did not answer for the entry')
        mutate(ref, (l) => repropose(l, entry.id, item.proposal ?? null, item.reason ?? '', deps.now()))
      })
    }
  }

  const loop = createVerifyLoop({
    task: deps.findTask,
    isRunning: deps.isRunning,
    ledger: (task) => read(cachedRef(task.projectPath!)),
    saveLedger: (task, l) => save(cachedRef(task.projectPath!), l),
    runChecks: deps.runChecks ?? runShellChecks,
    runVerifier: (task, prompt) => deps.runAgent(task, prompt, VERIFY_RUN_TIMEOUT_MS),
    diff: deps.diff,
    cwd: deps.cwd,
    saveArtifact: deps.saveArtifact,
    deliver: deps.deliver,
    setState: (taskId, s: TaskTasteVerify) => setTaskField(taskId, { tasteVerify: s }),
    caught: queueReproposals,
    now: deps.now,
    setTimer: deps.setTimer ?? ((fn, ms) => {
      const t = setTimeout(fn, ms)
      t.unref?.()
      return () => clearTimeout(t)
    }),
  })

  async function prComments(pr: PendingMaterial['pr']): Promise<string[]> {
    if (!pr) return []
    try {
      const raw = JSON.parse(await deps.gh(['api', `repos/${pr.repo}/pulls/${pr.number}/comments`, '--paginate'])) as unknown
      return Array.isArray(raw) ? raw.map((c) => (c && typeof c === 'object' && typeof (c as { body?: unknown }).body === 'string' ? (c as { body: string }).body : '')).filter(Boolean) : []
    } catch {
      return []
    }
  }

  function applyItem(l: TasteLedger, item: ScoredItem, taskId: string, now: number): TasteLedger {
    let id = item.id && findEntry(l, item.id)?.status === 'candidate' ? item.id : null
    if (!id) {
      const added = addCandidate(l, { statement: item.statement, why: item.why, scope: item.scope, evidence: { kind: 'retro', taskId, at: now } }, now)
      l = added.ledger
      id = added.entry.id
    }
    if (item.mergeInto && item.mergeInto !== id && findEntry(l, item.mergeInto)) return mergeCandidate(l, id, item.mergeInto, now)
    try {
      return applyScore(l, id, item.score, item.proposal ?? null, now)
    } catch (err) {
      if ((err as { code?: string }).code !== 'TASTE_PROPOSAL_INCOMPLETE') throw err
      return applyScore(l, id, item.score, null, now)
    }
  }

  let stopped = false
  const gone = () => stopped || !fs.existsSync(deps.userDataDir())

  async function score(taskId: string): Promise<void> {
    if (stopped) return
    const file = paths().pending(taskId)
    let material: PendingMaterial
    try {
      material = JSON.parse(fs.readFileSync(file, 'utf8')) as PendingMaterial
    } catch {
      return
    }
    const ref = await projectRef(material.projectPath)
    if (gone()) return
    setTaskField(taskId, { tasteScoring: 'running' })
    try {
      const prCommentsText = await prComments(material.pr)
      const ledger = read(ref)
      const candidates = ledger.entries.filter((e) => material.candidateIds.includes(e.id) && e.status === 'candidate' && !e.mergedInto)
      const known = ledger.entries.filter((e) => e.status !== 'candidate' && e.status !== 'rejected' && e.status !== 'retired' && !e.mergedInto)
      const m: ScoringMaterial = { taskTitle: material.title, diffSummary: material.diffSummary, userMessages: material.userMessages, prComments: prCommentsText }
      const answer = await deps.runAgent(deps.findTask(taskId), scorerPrompt({ candidates, known, material: m }), SCORE_TIMEOUT_MS)
      if (gone()) return
      const items = parseScoring(answer)
      const now = deps.now()
      const personal = items.filter((i) => i.scope === 'personal' && !i.id)
      const projectItems = items.filter((i) => !(i.scope === 'personal' && !i.id))
      mutate(ref, (l) => projectItems.reduce((acc, item) => applyItem(acc, item, taskId, now), l))
      if (personal.length) mutate(null, (l) => personal.reduce((acc, item) => applyItem(acc, item, taskId, now), l))
      setTaskField(taskId, { tasteScoring: 'done', tasteCandidates: items.length })
    } catch {
      if (!gone()) setTaskField(taskId, { tasteScoring: 'failed', tasteCandidates: material.candidateIds.length })
    } finally {
      fs.rmSync(file, { force: true })
    }
  }

  /** Each group's first user turn is the brief VibeFlow wrote, not the person: a canvas node session is a group of its own. */
  async function capture(input: ScoringInput, groups: string[][]): Promise<boolean> {
    const ref = await projectRef(input.projectPath)
    const candidateIds = read(ref).entries
      .filter((e) => e.status === 'candidate' && !e.mergedInto && e.evidence.some((ev) => ev.taskId === input.id))
      .map((e) => e.id)
    const userMessages = groups
      .flatMap((files) => deps.readUserTurns(files).slice(1))
      .filter((t) => !t.startsWith(FINDINGS_PREFIX))
    const pr = prRef(input.prUrl)
    if (!candidateIds.length && !userMessages.length && !pr) return false
    const diffSummary = (await input.diff().catch(() => '')).slice(0, DIFF_SUMMARY_MAX)
    const material: PendingMaterial = { taskId: input.id, title: input.title, projectPath: input.projectPath, diffSummary, userMessages, pr, candidateIds }
    const file = paths().pending(input.id)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${JSON.stringify(material, null, 2)}\n`)
    return true
  }

  function requireProjectTask(taskId: string): Task & { projectPath: string } {
    const task = deps.findTask(taskId)
    if (!task) throw tasteError('UNKNOWN_TASK', `unknown task ${taskId}`)
    if (!task.projectPath) throw tasteError('NOT_A_REPO_CARD', '這張卡沒有專案')
    return task as Task & { projectPath: string }
  }

  return {
    verify: {
      ...loop,
      async start(taskId) {
        const task = deps.findTask(taskId)
        if (task?.projectPath) await projectRef(task.projectPath)
        await loop.start(taskId)
      },
    },

    onActivity: loop.onActivity,

    async captureForScoring(task, transcripts) {
      if (task.tasteScoringOff || !task.projectPath) return false
      return capture({ id: task.id, title: task.title, projectPath: task.projectPath, prUrl: task.outcome?.pr?.url, diff: () => deps.diff(task) }, [transcripts])
    },

    captureMaterial: (input, transcripts) => capture(input, transcripts.map((file) => [file])),

    queueScoring(taskId) {
      let material: PendingMaterial
      try {
        material = JSON.parse(fs.readFileSync(paths().pending(taskId), 'utf8')) as PendingMaterial
      } catch {
        return Promise.resolve()
      }
      setTaskField(taskId, { tasteScoring: 'queued' })
      return enqueue(material.projectPath, () => score(taskId))
    },

    setScoring(taskId, enabled) {
      const task = requireProjectTask(taskId)
      if (enabled) {
        setTaskField(taskId, { tasteScoringOff: undefined })
      } else {
        const patch: Partial<Task> = { tasteScoringOff: true }
        if (task.tasteScoring === 'queued') {
          fs.rmSync(paths().pending(taskId), { force: true })
          patch.tasteScoring = undefined
          patch.tasteCandidates = undefined
        }
        setTaskField(taskId, patch)
      }
      return deps.findTask(taskId)!
    },

    async mark(taskId, i) {
      const task = requireProjectTask(taskId)
      const note = i.note.trim()
      if (!note) throw tasteError('TASTE_BAD_INPUT', '標記需要一句說明')
      if (i.polarity !== 'good' && i.polarity !== 'bad') throw tasteError('TASTE_BAD_INPUT', 'polarity must be good or bad')
      const ref = await projectRef(task.projectPath)
      const now = deps.now()
      let entry!: TasteEntry
      mutate(ref, (l) => {
        const added = addCandidate(l, {
          statement: note,
          why: '',
          scope: 'project',
          moment: 'diff',
          evidence: { kind: 'diff_mark', taskId, ref: i.file, excerpt: i.excerpt.slice(0, 2000), polarity: i.polarity, at: now },
        }, now)
        entry = added.entry
        return added.ledger
      })
      return entry
    },

    async add(i) {
      if (!CATCH_MOMENTS.includes(i.moment)) throw tasteError('TASTE_BAD_INPUT', `moment must be one of ${CATCH_MOMENTS.join(', ')}`)
      const projectPath = i.taskId ? requireProjectTask(i.taskId).projectPath : i.projectPath
      const ref = projectPath ? await projectRef(projectPath) : null
      const now = deps.now()
      let entry!: TasteEntry
      mutate(ref, (l) => {
        const added = addCandidate(l, {
          statement: i.statement,
          why: i.why,
          scope: ref ? 'project' : 'personal',
          moment: i.moment,
          evidence: { kind: i.moment === 'production' ? 'retro' : 'manual', ...(i.taskId ? { taskId: i.taskId } : {}), at: now },
        }, now)
        entry = added.entry
        return added.ledger
      })
      return entry
    },

    list() {
      return allLedgers().map((l) => ({ project: l.project, entries: l.entries }))
    },

    pendingCount() {
      return allLedgers().reduce((n, l) => n + l.entries.filter((e) => e.status === 'proposed' && !e.mergedInto).length, 0)
    },

    async approve(entryId, i) {
      if (i.layer && !TASTE_LAYERS.includes(i.layer)) throw tasteError('TASTE_BAD_INPUT', `layer must be one of ${TASTE_LAYERS.join(', ')}`)
      const found = locate(entryId)
      if (found.entry.status !== 'proposed') throw tasteError('TASTE_BAD_TRANSITION', `Cannot approve a taste entry that is ${found.entry.status}`)
      let ref = found.ref
      let projectEntryId = entryId
      if (!ref) {
        if (!i.projectPath) throw tasteError('TASTE_PROJECT_REQUIRED', '個人品味要指定落實到哪個專案')
        ref = await projectRef(i.projectPath)
        const now = deps.now()
        mutate(ref, (l) => {
          const added = addCandidate(l, { statement: found.entry.statement, why: found.entry.why, scope: 'project', evidence: { kind: 'manual', ref: `personal:${entryId}`, at: now }, personalId: entryId }, now)
          projectEntryId = added.entry.id
          const copied = { ...added.entry, status: 'proposed' as const, score: found.entry.score, proposal: found.entry.proposal }
          return { ...added.ledger, entries: added.ledger.entries.map((e) => (e.id === copied.id ? copied : e)) }
        })
      }
      const projectEntry = findEntry(read(ref), projectEntryId)!
      const text = upgradeCardText({ ...projectEntry, proposal: projectEntry.proposal && i.layer ? { ...projectEntry.proposal, targetLayer: i.layer } : projectEntry.proposal })
      const upgradeTaskId = await deps.createTask({ projectPath: ref.path, title: text.title, description: text.description, status: 'backlog' })
      const now = deps.now()
      const next = mutate(ref, (l) => approveEntry(l, projectEntryId, { layer: i.layer, upgradeTaskId }, now))
      if (!found.ref) mutate(null, (l) => approveEntry(l, entryId, { layer: i.layer, upgradeTaskId }, now))
      return { entry: findEntry(next, projectEntryId)!, upgradeTaskId }
    },

    reject(entryId, reason) {
      const { ref } = locate(entryId)
      return findEntry(mutate(ref, (l) => rejectEntry(l, entryId, reason, deps.now())), entryId)!
    },

    enforce(upgradeTaskId, e) {
      if (!TASTE_LAYERS.includes(e.layer)) throw tasteError('TASTE_BAD_INPUT', `layer must be one of ${TASTE_LAYERS.join(', ')}`)
      if (!e.where.trim()) throw tasteError('TASTE_BAD_INPUT', '--where is required')
      let result: TasteEntry | undefined
      for (const ledger of allLedgers()) {
        const hits = ledger.entries.filter((x) => x.upgradeTaskId === upgradeTaskId && x.status === 'approved')
        if (!hits.length) continue
        const next = mutate(ledger.project, (l) => hits.reduce((acc, h) => recordPendingEnforcement(acc, h.id, e, deps.now()), l))
        result ??= findEntry(next, hits[0].id)
      }
      if (!result) throw tasteError('NOT_AN_UPGRADE_CARD', '這張卡不是品味升級卡，或升級已經結束')
      return result
    },

    async refresh() {
      for (const ledger of allLedgers()) {
        for (const e of ledger.entries.filter((x) => x.status === 'approved' && x.upgradeTaskId)) {
          const task = deps.findTask(e.upgradeTaskId!)
          if (!task) continue
          const state = await deps.prState(task).catch(() => null)
          if (state === 'MERGED') mutate(ledger.project, (l) => promote(l, e.id, deps.now()))
          else if (state === 'CLOSED') mutate(ledger.project, (l) => reopen(l, e.id, deps.now()))
        }
      }
    },

    async createRetro(projectPath, errorText) {
      if (!errorText.trim()) throw tasteError('TASTE_BAD_INPUT', '請描述上線後發現的錯誤')
      const text = retroCardText(errorText)
      return deps.createTask({ projectPath, title: text.title, description: text.description, status: 'backlog' })
    },

    async retire(entryId, reason) {
      const found = locate(entryId)
      const wasEnforced = found.entry.status === 'promoted' && !!found.entry.enforcement
      const now = deps.now()
      let next = mutate(found.ref, (l) => retireEntry(l, entryId, reason, now))
      let withdrawTaskId: string | undefined
      if (wasEnforced && found.ref) {
        const text = withdrawCardText(found.entry, reason.trim())
        withdrawTaskId = await deps.createTask({ projectPath: found.ref.path, title: text.title, description: text.description, status: 'backlog' })
        next = mutate(found.ref, (l) => linkWithdrawTask(l, entryId, withdrawTaskId!, deps.now()))
      }
      return { entry: findEntry(next, entryId)!, ...(withdrawTaskId ? { withdrawTaskId } : {}) }
    },

    metrics() {
      const metrics = tasteMetrics(allLedgers(), deps.now())
      return { metrics, line: metricsLine(metrics) }
    },

    stop() {
      stopped = true
    },

    async idle() {
      while (queues.size) await Promise.all([...queues.values()])
    },
  }
}

