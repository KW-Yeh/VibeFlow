import { parseArgs } from 'node:util'
import path from 'node:path'
import { liveHost } from '../../core/src/lock'
import { CATCH_MOMENTS, TASTE_LAYERS } from '../../core/src/taste/types'
import { connectToHost } from './remote'
import { CliFailure, fail, requireOneOf, resolveStorePath } from './task-command'

const SUBCOMMANDS = ['list', 'show', 'metrics', 'add', 'approve', 'reject', 'retire', 'enforce', 'retro', 'scoring']
/** Only a person decides what becomes a rule (spec D6). */
const HUMAN_ONLY = ['approve', 'reject', 'retire']

export const TASTE_USAGE = `
VibeFlow taste loop

Usage:
  vibeflow taste list [--status <status>]   Every taste entry, grouped by personal and project
  vibeflow taste show --id <id>             One entry with its evidence, catches and decisions
  vibeflow taste metrics [--json]           The one-line taste digest (--json: the full metrics)
  vibeflow taste add --statement <text> --moment <moment> [--why <text>] [--task <id> | --project <path>]
                                            Record a taste candidate. Without --task or --project
                                            it is a personal taste
  vibeflow taste approve --id <id> [--layer <layer>] [--project <path>]
                                            Approve a proposal: creates a Backlog upgrade card.
                                            A personal taste needs --project
  vibeflow taste reject --id <id> --reason <text>
  vibeflow taste retire --id <id> --reason <text>
                                            Retire a taste; one already enforced in a repo also
                                            gets a Backlog card that removes the enforcement
  vibeflow taste enforce --layer <layer> --where <file|rule|test> [--command <cmd>] [--task <id>]
                                            From an upgrade card: where the taste is now enforced.
                                            --task defaults to VIBEFLOW_TASK_ID
  vibeflow taste scoring --task <id> --on|--off
                                            Turn the AI taste scoring of one card on or off. --task
                                            defaults to VIBEFLOW_TASK_ID
  vibeflow taste retro --project <path> --text <error>
                                            A Backlog card that traces an error found after release

  layers:  ${TASTE_LAYERS.join(' | ')}
  moments: ${CATCH_MOMENTS.join(' | ')}

  Every command needs the running VibeFlow host. approve / reject / retire refuse to run in a
  card's shell (VIBEFLOW_TASK_ID set) with TASTE_HUMAN_ONLY. That only stops an agent calling
  them by mistake; it is not a security boundary.

Options:
  --store-path <dir>     Store directory (defaults to VIBEFLOW_STORE_DIR in a task shell)
  --profile <name>       dev | prod
  -h, --help             Show this help
`.trim()

export async function runTasteCommand(argv: string[]): Promise<number> {
  try {
    const result = await tasteCommand(argv)
    if (result === null) {
      console.log(TASTE_USAGE)
      return 0
    }
    if (typeof result === 'string') {
      console.log(result)
      return 0
    }
    process.stdout.write(JSON.stringify({ ok: true, ...result }, null, 2) + '\n')
    return 0
  } catch (err) {
    const e = err as { code?: string; message?: string }
    process.stdout.write(JSON.stringify({ ok: false, error: { code: e.code ?? 'UNKNOWN_ERROR', message: e.message ?? String(err) } }) + '\n')
    return 1
  }
}

function need(value: string | undefined, flag: string): string {
  if (!value || !value.trim()) fail('MISSING_ARGUMENT', `Missing required argument: ${flag}`)
  return value
}

async function tasteCommand(argv: string[]): Promise<Record<string, unknown> | string | null> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        id:           { type: 'string' },
        status:       { type: 'string' },
        statement:    { type: 'string' },
        why:          { type: 'string' },
        moment:       { type: 'string' },
        task:         { type: 'string' },
        project:      { type: 'string' },
        layer:        { type: 'string' },
        reason:       { type: 'string' },
        where:        { type: 'string' },
        command:      { type: 'string' },
        text:         { type: 'string' },
        json:         { type: 'boolean' },
        on:           { type: 'boolean' },
        off:          { type: 'boolean' },
        'store-path': { type: 'string' },
        profile:      { type: 'string' },
        help:         { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
      strict: true,
    })
  } catch (err) {
    fail('INVALID_ARGUMENT', (err as Error).message)
  }
  const { values, positionals } = parsed
  const [sub] = positionals
  if (values.help || !sub) return null
  if (!SUBCOMMANDS.includes(sub)) fail('UNKNOWN_COMMAND', `Unknown command: "taste ${sub}". Use: ${SUBCOMMANDS.map((s) => `taste ${s}`).join(' | ')}`)
  if (HUMAN_ONLY.includes(sub) && process.env.VIBEFLOW_TASK_ID) {
    fail('TASTE_HUMAN_ONLY', `taste ${sub} is the person's decision; run it outside a card's shell`)
  }
  requireOneOf('--layer', values.layer, TASTE_LAYERS)
  requireOneOf('--moment', values.moment, CATCH_MOMENTS)

  const storePath = resolveStorePath(values['store-path'] ?? process.env.VIBEFLOW_STORE_DIR, values.profile)
  const lock = liveHost(storePath)
  if (!lock) fail('HOST_NOT_RUNNING', `No VibeFlow host is running for ${storePath}. Start it with \`vibeflow\` first.`)
  const remote = connectToHost(lock)
  const taste = remote.api.taste
  try {
    switch (sub) {
      case 'list': {
        const views = await taste.list()
        return {
          ledgers: views.map((v) => ({
            project: v.project ? { path: v.project.path, origin: v.project.origin } : null,
            entries: v.entries
              .filter((e) => !e.mergedInto && (!values.status || e.status === values.status))
              .map((e) => ({ id: e.id, status: e.status, layer: e.layer, statement: e.statement, score: e.score ?? null, proposedLayer: e.proposal?.targetLayer ?? null })),
          })),
        }
      }
      case 'show': {
        const id = need(values.id, '--id')
        const entry = (await taste.list()).flatMap((v) => v.entries).find((e) => e.id === id)
        if (!entry) fail('TASTE_NOT_FOUND', `No taste entry ${id}`)
        return { entry }
      }
      case 'metrics': {
        const { metrics, line } = await taste.metrics()
        return values.json ? { metrics, line } : (line ?? '品味：還沒有紀錄')
      }
      case 'add': {
        if (values.task && values.project) fail('INVALID_ARGUMENT', 'Give --task or --project, not both')
        const taskId = values.task ?? process.env.VIBEFLOW_TASK_ID
        const entry = await taste.add({
          statement: need(values.statement, '--statement'),
          why: values.why ?? '',
          moment: need(values.moment, '--moment') as (typeof CATCH_MOMENTS)[number],
          ...(values.project ? { projectPath: path.resolve(values.project) } : taskId ? { taskId } : {}),
        })
        return { entry: { id: entry.id, status: entry.status, scope: entry.scope, statement: entry.statement } }
      }
      case 'approve': {
        const r = await taste.approve({
          entryId: need(values.id, '--id'),
          ...(values.layer ? { layer: values.layer as (typeof TASTE_LAYERS)[number] } : {}),
          ...(values.project ? { projectPath: path.resolve(values.project) } : {}),
        })
        return { entry: { id: r.entry.id, status: r.entry.status }, upgradeTaskId: r.upgradeTaskId }
      }
      case 'reject': {
        const entry = await taste.reject({ entryId: need(values.id, '--id'), reason: need(values.reason, '--reason') })
        return { entry: { id: entry.id, status: entry.status } }
      }
      case 'retire': {
        const r = await taste.retire({ entryId: need(values.id, '--id'), reason: need(values.reason, '--reason') })
        return { entry: { id: r.entry.id, status: r.entry.status }, withdrawTaskId: r.withdrawTaskId ?? null }
      }
      case 'enforce': {
        const taskId = need(values.task ?? process.env.VIBEFLOW_TASK_ID, '--task (or VIBEFLOW_TASK_ID)')
        const entry = await taste.enforce({
          taskId,
          layer: need(values.layer, '--layer') as (typeof TASTE_LAYERS)[number],
          where: need(values.where, '--where'),
          ...(values.command ? { command: values.command } : {}),
        })
        return { entry: { id: entry.id, status: entry.status, pendingEnforcement: entry.pendingEnforcement ?? null } }
      }
      case 'scoring': {
        if (values.on === values.off) fail('INVALID_ARGUMENT', 'Give exactly one of --on or --off')
        const taskId = need(values.task ?? process.env.VIBEFLOW_TASK_ID, '--task (or VIBEFLOW_TASK_ID)')
        const r = await taste.setScoring({ taskId, enabled: values.on === true })
        return { taskId, scoring: r.tasteScoringOff ? 'off' : 'on' }
      }
      default: {
        const r = await taste.createRetro({ projectPath: path.resolve(need(values.project, '--project')), errorText: need(values.text, '--text') })
        return { taskId: r.taskId }
      }
    }
  } catch (err) {
    if (err instanceof CliFailure) throw err
    const e = err as { code?: string; message?: string }
    fail(e.code ?? 'HOST_ERROR', e.message ?? String(err))
  } finally {
    remote.close()
  }
}
