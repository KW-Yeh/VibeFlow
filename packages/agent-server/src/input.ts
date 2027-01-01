/* What a frontend may send, checked: the handlers are reachable by anything that holds the host's token. */
import fs from 'node:fs'
import path from 'node:path'
import { isAgentEffort } from '../../core/src/effort'
import { LIMITS, type AgentProfile, type GoalLimits, type Schedule, type TriggerAction } from './types'
import { checkCron } from './triggers'
import { parseCriteria } from './verify'

export function fail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code })
}
export const invalid = (message: string): never => fail('INVALID_REQUEST', message)

export function record(value: unknown, name = 'payload'): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(`${name} must be an object`)
  return value as Record<string, unknown>
}

export function text(value: unknown, name: string, max: number, min = 0): string {
  if (typeof value !== 'string') invalid(`${name} must be a string`)
  const trimmed = (value as string).trim()
  if (trimmed.length < min) invalid(`${name} must not be empty`)
  if (trimmed.length > max) invalid(`${name} must be at most ${max} characters`)
  return trimmed
}

export const line = (value: unknown, name: string, max: number, min = 0): string => text(value, name, max, min).replace(/\s+/g, ' ')

export function whole(value: unknown, name: string, min: number, max: number): number {
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) invalid(`${name} must be ${min} to ${max}`)
  return value as number
}

const blank = (v: unknown) => v === undefined || v === null || v === ''

export function profile(value: unknown): AgentProfile {
  const p = record(value, 'agent')
  if (typeof p.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(p.color)) invalid('color must be like #a1b2c3')
  const t = record(p.temperament, 'temperament')
  const level = (key: string): number => {
    const v = t[key]
    if (typeof v !== 'number' || !(v >= 0 && v <= 100)) invalid(`temperament.${key} must be 0 to 100`)
    return Math.round(v as number)
  }
  if (!Array.isArray(p.strengths) || p.strengths.length > LIMITS.strengths) invalid(`strengths must be a list of at most ${LIMITS.strengths}`)
  if (p.agentCli !== 'claude' && p.agentCli !== 'codex') invalid('agentCli must be claude or codex')
  // It goes into a command line as it is.
  if (!blank(p.model) && (typeof p.model !== 'string' || !/^[A-Za-z0-9][\w.:/@[\]-]{0,99}$/.test(p.model))) invalid('invalid model')
  if (!blank(p.effort) && !isAgentEffort(p.effort)) invalid('invalid effort')
  let projectPath: string | undefined
  if (!blank(p.projectPath)) {
    projectPath = text(p.projectPath, 'projectPath', 4096)
    if (!path.isAbsolute(projectPath) || !fs.statSync(projectPath, { throwIfNoEntry: false })?.isDirectory()) invalid('projectPath must be an existing absolute directory')
  }
  return {
    name: line(p.name, 'name', LIMITS.name, 1),
    color: (p.color as string).toLowerCase(),
    personality: text(p.personality ?? '', 'personality', LIMITS.personality),
    temperament: { energy: level('energy'), warmth: level('warmth'), rigor: level('rigor') },
    strengths: [...new Set((p.strengths as unknown[]).map((s) => line(s, 'strength', LIMITS.strength)).filter(Boolean))],
    instructions: text(p.instructions ?? '', 'instructions', LIMITS.instructions),
    agentCli: p.agentCli as AgentProfile['agentCli'],
    ...(blank(p.model) ? {} : { model: p.model as string }),
    ...(blank(p.effort) ? {} : { effort: p.effort as AgentProfile['effort'] }),
    ...(projectPath ? { projectPath } : {}),
    ...(p.role === 'po' ? { role: 'po' as const } : {}),
  }
}

export function limits(value: unknown): Partial<GoalLimits> {
  if (value === undefined || value === null) return {}
  const p = record(value, 'limits')
  const out: Partial<GoalLimits> = {}
  if (p.steps !== undefined) out.steps = whole(p.steps, 'limits.steps', 1, 1000)
  if (p.verifies !== undefined) out.verifies = whole(p.verifies, 'limits.verifies', 1, 100)
  if (p.activeMs !== undefined) out.activeMs = whole(p.activeMs, 'limits.activeMs', 60_000, 7 * 24 * 3600_000)
  // 0 = no limit.
  if (p.outputTokens !== undefined && p.outputTokens !== null) out.outputTokens = whole(p.outputTokens, 'limits.outputTokens', 0, 1e9)
  return out
}

export function criteria(value: unknown): ReturnType<typeof parseCriteria> {
  try {
    return parseCriteria(value ?? [])
  } catch (err) {
    return invalid((err as Error).message)
  }
}

export function action(value: unknown, known: { agent(id: unknown): string; thread(id: unknown): string }): TriggerAction {
  const p = record(value, 'action')
  const said = text(p.text, 'action.text', LIMITS.text, 1)
  if (p.kind === 'say') return { kind: 'say', threadId: known.thread(p.threadId), text: said, ...(p.rounds === undefined ? {} : { rounds: whole(p.rounds, 'rounds', 1, LIMITS.rounds) }) }
  if (p.kind !== 'goal') invalid('action.kind must be say or goal')
  const list = criteria(p.criteria)
  // Nobody is there to confirm what it would write itself.
  if (!list.length) invalid('自動開始的工作要先寫好完成條件')
  return { kind: 'goal', agentId: known.agent(p.agentId), text: said, criteria: list }
}

export function when(value: unknown, now: number): Schedule['when'] {
  const p = record(value, 'when')
  if (p.kind === 'once') {
    if (typeof p.at !== 'number' || !Number.isFinite(p.at) || p.at <= now) invalid('時間要在現在之後')
    return { kind: 'once', at: p.at as number }
  }
  if (p.kind !== 'cron') invalid('when.kind must be cron or once')
  const cron = line(p.cron, 'when.cron', 100, 1)
  const timezone = line(p.timezone, 'when.timezone', 100, 1)
  const problem = checkCron(cron, timezone, now)
  if (problem) invalid(problem)
  return { kind: 'cron', cron, timezone }
}
