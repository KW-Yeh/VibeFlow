/*
 * What a node must satisfy before the hand-off: its completion checks, its
 * write access and the locks of earlier nodes (AC-8, AC-16).
 */
import fs from 'node:fs'
import { writeViolations, type CanvasLock, type LoopNode } from './canvas'
import { collectWorkingEntries, type PrStatus } from './git'
import { lockedDrift, stageGitFacts, type StageGitFacts } from './pipeline-checks'

export interface NodeCheckInput {
  worktree: string
  node: LoopNode
  startSha?: string
  /** Where locked files are judged from: the last hand-off; changes before it were accepted. */
  lockBase?: string
  locks: readonly CanvasLock[]
  hasReport: boolean
  pr: () => Promise<PrStatus | null>
}

export interface NodeCheckResult {
  /** Each check that failed, in words. */
  problems: string[]
  files: string[]
  /** Locked files this node changed: a failure that may send the node back to itself. */
  lockedChanged: string[]
  facts: StageGitFacts
  pr: PrStatus | null
}

export async function checkNode(input: NodeCheckInput): Promise<NodeCheckResult> {
  const { node, worktree } = input
  const facts = await stageGitFacts(worktree, input.startSha)
  const problems: string[] = []
  const files = new Set<string>()
  const changed = [...new Set([...facts.changed, ...facts.dirty])].sort()
  const violations = writeViolations(node, changed)
  if (violations.length) {
    problems.push(node.write === 'none' ? '唯讀節點改了檔案' : '只改測試的節點改了測試以外的檔案')
    violations.forEach((f) => files.add(f))
  }
  const lockedChanged: string[] = []
  for (const lock of input.locks) {
    if (lock.nodeId === node.id) continue
    lockedChanged.push(...(await lockedDrift(worktree, input.lockBase ?? lock.sha, lock.files)))
  }
  if (lockedChanged.length) {
    problems.push('改到了鎖定的檔案')
    lockedChanged.forEach((f) => files.add(f))
  }
  if (node.checks.includes('commit') && facts.commits === 0) problems.push('這個節點沒有 commit')
  if (node.checks.includes('clean') && facts.dirty.length) {
    problems.push('worktree 還有沒 commit 的變更')
    facts.dirty.forEach((f) => files.add(f))
  }
  if (node.checks.includes('report') && !input.hasReport) problems.push('沒有交報告（--report）')
  if (node.checks.includes('pushed') && facts.unpushed !== 0) {
    problems.push(facts.unpushed === null ? 'branch 還沒 push' : `還有 ${facts.unpushed} 個 commit 沒 push`)
  }
  let pr: PrStatus | null = null
  if (node.checks.includes('pr_open')) {
    pr = await input.pr().catch(() => null)
    if (!pr || pr.state !== 'OPEN') problems.push('這個 branch 沒有開著的 PR')
  }
  return { problems, files: [...files].sort(), lockedChanged: [...new Set(lockedChanged)].sort(), facts, pr }
}

/** Project files changed since the research began, leaving out those already dirty then. */
export async function researchChanges(projectPath: string, baseline: readonly string[]): Promise<string[]> {
  const now = await collectWorkingEntries(projectPath).catch(() => [])
  const before = new Set(baseline)
  return now.map((e) => e.path).filter((p) => !before.has(p)).sort()
}

export async function workingFiles(projectPath: string): Promise<string[]> {
  return (await collectWorkingEntries(projectPath).catch(() => [])).map((e) => e.path).sort()
}

const TAIL_BYTES = 256 * 1024

/** The tool call a Claude agent is waiting on permission for, from the end of its transcript. */
export function pendingToolCall(files: readonly string[]): string | undefined {
  const file = files[files.length - 1]
  if (!file) return undefined
  let text: string
  try {
    const fd = fs.openSync(file, 'r')
    try {
      const size = fs.fstatSync(fd).size
      const start = Math.max(0, size - TAIL_BYTES)
      const buf = Buffer.alloc(size - start)
      fs.readSync(fd, buf, 0, buf.length, start)
      text = buf.toString('utf8')
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return undefined
  }
  const lines = text.split('\n').reverse()
  for (const line of lines) {
    let entry: { type?: string; message?: { content?: unknown } }
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry.type !== 'assistant' || !Array.isArray(entry.message?.content)) continue
    const call = [...(entry.message!.content as Array<{ type?: string; name?: string; input?: Record<string, unknown> }>)]
      .reverse()
      .find((c) => c.type === 'tool_use')
    if (!call) continue
    const input = call.input ?? {}
    const detail = [input.command, input.file_path, input.path, input.url, input.pattern].find((v) => typeof v === 'string')
    return `${call.name ?? 'tool'}${detail ? `: ${String(detail).slice(0, 500)}` : ''}`
  }
  return undefined
}
