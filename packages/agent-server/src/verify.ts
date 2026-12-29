/* Whether a goal's conditions hold: files and commands first, by the server itself. */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Criterion, CriterionKind, CriterionResult, Goal } from './types'
import { LIMITS } from './types'

export const COMMAND_MS = 5 * 60_000

export function checkFile(work: string, name: string): { pass: boolean; evidence: string } {
  const root = fs.realpathSync(work)
  const full = path.resolve(root, name)
  if (path.isAbsolute(name) || (full !== root && !full.startsWith(root + path.sep))) return { pass: false, evidence: `${name} 不在工作資料夾裡` }
  let real: string
  try {
    real = fs.realpathSync(full)
  } catch {
    return { pass: false, evidence: `沒有 ${name} 這個檔案` }
  }
  if (!real.startsWith(root + path.sep)) return { pass: false, evidence: `${name} 是連到工作資料夾外面的連結` }
  const stat = fs.statSync(real)
  if (!stat.isFile()) return { pass: false, evidence: `${name} 不是檔案` }
  return stat.size ? { pass: true, evidence: `${name}，${stat.size} 位元組` } : { pass: false, evidence: `${name} 是空的` }
}

export function runCheck(command: string, cwd: string, env: Record<string, string>, onPid: (pid: number) => void, signal: AbortSignal): Promise<{ pass: boolean; evidence: string }> {
  return new Promise((resolve) => {
    let out = ''
    let timedOut = false
    const proc = spawn(command, { cwd, env, shell: true, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] })
    if (proc.pid !== undefined) onPid(proc.pid)
    const take = (chunk: Buffer) => { out = (out + chunk.toString()).slice(-4000) }
    proc.stdout.on('data', take)
    proc.stderr.on('data', take)
    const kill = () => {
      try {
        if (process.platform !== 'win32' && proc.pid) process.kill(-proc.pid, 'SIGKILL')
        else proc.kill()
      } catch {
        // It just ended.
      }
    }
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, COMMAND_MS)
    signal.addEventListener('abort', kill, { once: true })
    const end = (code: number | null, error?: string) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', kill)
      const tail = out.trim().slice(-1500)
      resolve({ pass: code === 0, evidence: [error ?? (timedOut ? '超過 5 分鐘，已停止' : `結束碼 ${code}`), tail].filter(Boolean).join('\n') })
    }
    proc.on('error', (err) => end(null, err.message))
    proc.on('exit', (code) => setImmediate(() => end(code)))
  })
}

/** A run of the same check differs in times and counts even when it fails for the same reason. */
const plain = (evidence: string) => evidence.replace(/\d+/g, '#').replace(/\s+/g, ' ')

export function sameFailure(goal: Goal, id: string, evidence: string): boolean {
  const before = goal.results?.find((r) => r.id === id)
  return Boolean(before && !before.pass && plain(before.evidence) === plain(evidence))
}

/** The verifier's answer as results; one it left out has no evidence, so it did not pass. */
export function judged(criteria: readonly Criterion[], structured: unknown, goal: Goal): CriterionResult[] | null {
  const list = (structured as { results?: unknown } | undefined)?.results
  if (!Array.isArray(list)) return null
  return criteria.map((c) => {
    const r = list.find((x): x is { pass: unknown; evidence: unknown; sameAsBefore: unknown } => (x as { id?: unknown })?.id === c.id)
    if (!r) return { id: c.id, pass: false, evidence: '檢查者沒有回答這個條件' }
    const pass = r.pass === true
    const failedBefore = goal.results?.some((b) => b.id === c.id && !b.pass)
    return { id: c.id, pass, evidence: String(r.evidence ?? '').slice(0, 4000), ...(!pass && failedBefore && r.sameAsBefore === true ? { again: true } : {}) }
  })
}

const KINDS: readonly CriterionKind[] = ['file', 'command', 'judge']

/** Throws a plain message about the first thing that is wrong. */
export function parseCriteria(value: unknown): { kind: CriterionKind; text: string }[] {
  if (!Array.isArray(value) || value.length > LIMITS.criteria) throw new Error(`完成條件要是陣列，最多 ${LIMITS.criteria} 個`)
  return value.map((item, i) => {
    const { kind, text } = (item ?? {}) as { kind?: unknown; text?: unknown }
    if (!KINDS.includes(kind as CriterionKind)) throw new Error(`第 ${i + 1} 個條件的 kind 要是 file、command 或 judge`)
    if (typeof text !== 'string' || !text.trim() || text.length > LIMITS.criterion) throw new Error(`第 ${i + 1} 個條件的 text 要有 1 到 ${LIMITS.criterion} 字`)
    if (kind === 'file' && (path.isAbsolute(text.trim()) || text.trim().split(/[\\/]/).includes('..'))) throw new Error(`第 ${i + 1} 個條件的檔案要是工作資料夾裡的相對路徑`)
    return { kind: kind as CriterionKind, text: text.trim() }
  })
}

export const numbered = (items: readonly { kind: CriterionKind; text: string }[]): Criterion[] => items.map((c, i) => ({ id: `C${i + 1}`, ...c }))
