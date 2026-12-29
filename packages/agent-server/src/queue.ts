/* What is done next. Pure: everything it goes by comes in. */
import type { AgentCliId } from '../../core/src/agents'
import type { Job, Level, RunRecord } from './types'

export const PROMOTE_MS = 30 * 60_000

/** One level up for each half hour of waiting; a person's words stay ahead of all of it. */
export const levelNow = (job: Job, now: number): Level => (job.level <= 2 ? job.level : (Math.max(2, job.level - Math.floor((now - job.at) / PROMOTE_MS)) as Level))

/** Best first. */
export function inOrder(jobs: readonly Job[], now: number): Job[] {
  return jobs
    .map((job, i) => ({ job, i, level: levelNow(job, now) }))
    .sort((a, b) => a.level - b.level || Number(b.job.priority ?? false) - Number(a.job.priority ?? false) || a.job.at - b.job.at || a.i - b.i)
    .map(({ job }) => job)
}

export interface QueueView {
  jobs: readonly Job[]
  runs: readonly RunRecord[]
  now: number
  maxRunning: number
  /** Why this one cannot start now whatever the slots say (limit, terminal, …). */
  held(job: Job): boolean
}

/** A run that waits for the person holds no slot, and its agent is free for something else. */
export const occupies = (run: RunRecord): boolean => !run.waiting

export function slotFor(level: Level, runs: readonly RunRecord[], maxRunning: number): boolean {
  // One more than the setting, only for what a person said.
  return runs.filter(occupies).length < maxRunning + (level === 1 ? 1 : 0)
}

export function pickNext({ jobs, runs, now, maxRunning, held }: QueueView): Job | null {
  const busy = new Set(runs.filter(occupies).map((r) => r.job.agentId))
  // A thread's conversation is one session: what waits in it is not talked over.
  const talking = new Set(runs.map((r) => `${r.job.agentId} ${r.job.threadId}`))
  return inOrder(jobs, now).find((job) => !busy.has(job.agentId) && !talking.has(`${job.agentId} ${job.threadId}`) && !held(job) && slotFor(job.level, runs, maxRunning)) ?? null
}

export const cliHeld = (cli: AgentCliId, quota: Partial<Record<AgentCliId, unknown>>): boolean => quota[cli] !== undefined
