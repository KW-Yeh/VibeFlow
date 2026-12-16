import type { Activity } from './progress'
import { isRepolessTask, type Task, type TaskTasteVerify, type TasteVerifyItem, type TasteVerifyStatus } from './store'
import { activeTastes, addCandidate, findEntry, recordCatch } from './taste/ledger'
import { parseVerifyFindings, type CheckResult, type VerifyFinding } from './taste/parse'
import { findingsMessage, verifierPrompt } from './taste/prompts'
import { tasteError, type TasteEntry, type TasteLedger } from './taste/types'

export const VERIFY_MAX_ROUNDS = 2
export const VERIFY_TURN_TIMEOUT_MS = 30 * 60_000

export interface VerifyDeps {
  task(id: string): Task | null
  /** In 進行中 and its session is alive. */
  isRunning(id: string): boolean
  ledger(task: Task): TasteLedger
  saveLedger(task: Task, l: TasteLedger): void
  runChecks(cwd: string, entries: TasteEntry[]): Promise<CheckResult[]>
  runVerifier(task: Task, prompt: string): Promise<string>
  diff(task: Task): Promise<string>
  cwd(task: Task): string | null
  saveArtifact(task: Task, name: string, content: string): void
  deliver(taskId: string, text: string): Promise<void>
  setState(taskId: string, s: TaskTasteVerify): void
  /** Entries that just got a catch, so the service can look for re-proposals. */
  caught?(task: Task, entryIds: string[]): void
  now(): number
  setTimer(fn: () => void, ms: number): () => void
}

export interface VerifyLoop {
  start(taskId: string): Promise<void>
  onActivity(taskId: string, a: Activity): void
  /** The person takes the card as it is (taste:dismissVerify). */
  accept(taskId: string): void
  stop(taskId: string): void
  busy(taskId: string): boolean
}

const ITEMS_KEPT = 5

function verifyItems(findings: VerifyFinding[]): TasteVerifyItem[] {
  return findings.slice(0, ITEMS_KEPT).map((f) => ({ entryId: f.entryId, ...(f.file ? { file: f.file } : {}), problem: f.problem }))
}

const WAITING_FOR_YOU: TasteVerifyStatus[] = ['needs_you', 'stalled', 'failed']

interface Run {
  round: number
  deliveredAt?: number
  cancelTimer?: () => void
  stepping: boolean
}

export function createVerifyLoop(deps: VerifyDeps, opts: { maxRounds?: number; turnTimeoutMs?: number } = {}): VerifyLoop {
  const maxRounds = opts.maxRounds ?? VERIFY_MAX_ROUNDS
  const turnTimeoutMs = opts.turnTimeoutMs ?? VERIFY_TURN_TIMEOUT_MS
  const runs = new Map<string, Run>()

  function set(taskId: string, status: TasteVerifyStatus, round: number, extra: Partial<TaskTasteVerify> = {}): void {
    deps.setState(taskId, { status, round, maxRounds, findings: 0, updatedAt: deps.now(), ...extra })
  }

  function end(taskId: string): void {
    runs.get(taskId)?.cancelTimer?.()
    runs.delete(taskId)
  }

  function stillOn(taskId: string): Task | null {
    if (!runs.has(taskId)) return null
    const task = deps.task(taskId)
    if (!task || !deps.isRunning(taskId)) {
      end(taskId)
      return null
    }
    return task
  }

  function record(task: Task, checks: CheckResult[], findings: VerifyFinding[]): void {
    const now = deps.now()
    let ledger = deps.ledger(task)
    const caught: string[] = []
    for (const c of checks) {
      if (c.ok || !findEntry(ledger, c.entryId)) continue
      ledger = recordCatch(ledger, c.entryId, { at: now, moment: 'static', taskId: task.id })
      caught.push(c.entryId)
    }
    for (const f of findings) {
      if (f.entryId && findEntry(ledger, f.entryId)) {
        if (f.fromCheck) continue
        ledger = recordCatch(ledger, f.entryId, { at: now, moment: 'verify', taskId: task.id })
        caught.push(f.entryId)
      } else {
        ledger = addCandidate(ledger, {
          statement: f.problem,
          why: f.fix,
          scope: 'project',
          moment: 'verify',
          evidence: { kind: 'verify_finding', taskId: task.id, ...(f.file ? { ref: f.file } : {}), excerpt: f.problem, at: now },
        }, now).ledger
      }
    }
    if (!checks.some((c) => !c.ok) && !findings.length) return
    deps.saveLedger(task, ledger)
    if (caught.length) deps.caught?.(task, [...new Set(caught)])
  }

  async function round(taskId: string, n: number): Promise<void> {
    const run = runs.get(taskId)
    if (!run) return
    run.round = n
    run.deliveredAt = undefined
    run.stepping = true
    try {
      let task = stillOn(taskId)
      if (!task) return
      const cwd = deps.cwd(task)
      if (!cwd) throw tasteError('NOT_A_REPO_CARD', '這張卡沒有工作目錄')
      set(taskId, 'checking', n)
      const entries = activeTastes(deps.ledger(task))
      const checks = await deps.runChecks(cwd, entries)
      if (!(task = stillOn(taskId))) return
      set(taskId, 'reviewing', n)
      const diff = await deps.diff(task)
      const answer = await deps.runVerifier(task, verifierPrompt({ entries, checks, diff }))
      if (!(task = stillOn(taskId))) return
      const findings = parseVerifyFindings(answer)
      deps.saveArtifact(task, `taste-verify-${n}.json`, `${JSON.stringify({ round: n, checks, findings }, null, 2)}\n`)
      record(task, checks, findings)
      if (!findings.length) {
        set(taskId, 'passed', n)
        end(taskId)
        return
      }
      if (n >= maxRounds) {
        set(taskId, 'needs_you', n, { findings: findings.length, items: verifyItems(findings) })
        end(taskId)
        return
      }
      set(taskId, 'fixing', n, { findings: findings.length, items: verifyItems(findings) })
      await deps.deliver(taskId, findingsMessage(findings, n, maxRounds))
      const live = runs.get(taskId)
      if (!live) return
      live.deliveredAt = deps.now()
      live.cancelTimer = deps.setTimer(() => {
        if (runs.get(taskId) !== live) return
        set(taskId, 'stalled', n, { findings: findings.length, items: verifyItems(findings) })
        end(taskId)
      }, turnTimeoutMs)
    } catch (err) {
      if (runs.has(taskId)) {
        set(taskId, 'failed', n, { error: err instanceof Error ? err.message : String(err) })
        end(taskId)
      }
    } finally {
      const live = runs.get(taskId)
      if (live) live.stepping = false
    }
  }

  return {
    async start(taskId) {
      const task = deps.task(taskId)
      if (task?.pipeline) throw tasteError('TASTE_PIPELINE_CARD', '流程卡有自己的驗收階段，不能啟動品味驗收')
      if (task && isRepolessTask(task)) throw tasteError('NOT_A_REPO_CARD', '這張卡沒有專案，不能驗收')
      if (!task || !deps.isRunning(taskId)) throw tasteError('TASK_NOT_RUNNING', '只有進行中的卡片能驗收')
      if (!deps.cwd(task)) throw tasteError('NOT_A_REPO_CARD', '這張卡沒有專案，不能驗收')
      if (runs.has(taskId)) throw tasteError('VERIFY_BUSY', '這張卡正在驗收')
      runs.set(taskId, { round: 1, stepping: false })
      await round(taskId, 1)
    },

    onActivity(taskId, a) {
      const run = runs.get(taskId)
      if (!run || run.stepping || run.deliveredAt === undefined) return
      if (!deps.isRunning(taskId)) {
        end(taskId)
        return
      }
      if (a.state !== 'waiting' || a.waitingFor !== 'input' || a.background) return
      if ((a.at ?? 0) <= run.deliveredAt) return
      run.cancelTimer?.()
      run.cancelTimer = undefined
      void round(taskId, run.round + 1)
    },

    accept(taskId) {
      const task = deps.task(taskId)
      const v = task?.tasteVerify
      if (!task || !v || !WAITING_FOR_YOU.includes(v.status)) throw tasteError('TASTE_VERIFY_NOT_WAITING', '這張卡的驗收沒有在等你')
      end(taskId)
      const now = deps.now()
      deps.setState(taskId, { ...v, status: 'passed', acceptedAt: now, updatedAt: now })
    },

    stop: end,

    busy: (taskId) => runs.has(taskId),
  }
}
