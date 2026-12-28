import fs from 'node:fs'
import { parseArgs } from 'node:util'
import { RESEARCH_KINDS, RESEARCH_ROUTES, type ResearchKind, type ResearchRoute } from '../../core/src/canvas'
import { ROLE_IDS, type RoleId } from '../../core/src/canvas-roles'
import { STAGE_LABELS, type StageRole } from '../../core/src/canvas-stages'
import { GUIDE_FILE } from '../../core/src/canvas-brief'
import { ADJUST_EFFECTS, type AdjustEffect } from '../../core/src/canvas-adjust'
import { liveHost } from '../../core/src/lock'
import { connectToHost } from './remote'
import { CliFailure, fail, resolveStorePath } from './task-command'

export const CANVAS_USAGE = `
VibeFlow canvas — what a research or node session reports

Usage:
  vibeflow canvas research route <quick|standard|large|clarify> [--kind <kind>] [--with ux,architect] [--reason <text>]
                                    How big the order is (refused when the person chose another),
                                    and its kind; writes guide.md, which says what to hand in.
                                    large and clarify hand over to the planning roles
  vibeflow canvas research back <pm|ux|architect> --reason <text>
                                    A role of a large order sends an earlier part back
  vibeflow canvas research kind <feature|bug|refactor|investigation> [--reason <text>]
                                    The research's kind (ignored once the person chose one)
  vibeflow canvas research done     The research's outputs are written; prints what is missing
  vibeflow canvas node done [--verdict pass|fail] [--report <file>|-]
                                    The node is done. A judging node needs --verdict; - reads
                                    the report from stdin. Checked once this turn ends.
  vibeflow canvas adjust done --effect none|spec|separate|flow [--kind <kind>] [--reason <text>]
                                    What a change to a task comes to; prints what is missing

  The session is found through VIBEFLOW_CANVAS_KEY, which VibeFlow exports in every canvas
  session. Every command needs the running VibeFlow host.

Options:
  --key <session key>    Defaults to VIBEFLOW_CANVAS_KEY
  --store-path <dir>     Defaults to VIBEFLOW_STORE_DIR
  --profile <name>       dev | prod
  -h, --help             Show this help
`.trim()

const REPORT_MAX = 64 * 1024
const handedOver = (role: StageRole) => `接下來由${STAGE_LABELS[role]}接手。你的工作到這裡結束，不用寫檔案，直接結束這一回合。`
const NEXT = `讀工作目錄的 ${GUIDE_FILE}，依它寫出產出。`

export async function runCanvasCommand(argv: string[], stdin: () => string = () => fs.readFileSync(0, 'utf8')): Promise<number> {
  try {
    const result = await canvasCommand(argv, stdin)
    if (result === null) {
      console.log(CANVAS_USAGE)
      return 0
    }
    process.stdout.write(JSON.stringify({ ok: true, ...result }, null, 2) + '\n')
    return result.problems && Array.isArray(result.problems) && result.problems.length ? 1 : 0
  } catch (err) {
    const e = err as { code?: string; message?: string }
    process.stdout.write(JSON.stringify({ ok: false, error: { code: e.code ?? 'UNKNOWN_ERROR', message: e.message ?? String(err) } }) + '\n')
    return 1
  }
}

async function canvasCommand(argv: string[], stdin: () => string): Promise<Record<string, unknown> | null> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        verdict: { type: 'string' },
        report: { type: 'string' },
        reason: { type: 'string' },
        effect: { type: 'string' },
        kind: { type: 'string' },
        with: { type: 'string' },
        key: { type: 'string' },
        'store-path': { type: 'string' },
        profile: { type: 'string' },
        help: { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
      strict: true,
    })
  } catch (err) {
    fail('INVALID_ARGUMENT', (err as Error).message)
  }
  const { values, positionals } = parsed
  const [scope, action, arg] = positionals
  if (values.help || !scope) return null
  const command = `${scope} ${action ?? ''}`.trim()
  if (!['research route', 'research kind', 'research back', 'research done', 'node done', 'adjust done'].includes(command)) {
    fail('UNKNOWN_COMMAND', `Unknown command: "canvas ${command}". Use: canvas research route | canvas research kind | canvas research back | canvas research done | canvas node done | canvas adjust done`)
  }
  const sessionKey = values.key ?? process.env.VIBEFLOW_CANVAS_KEY
  if (!sessionKey) fail('MISSING_ARGUMENT', 'No canvas session: run this inside a canvas session or pass --key')
  if (command === 'research kind' && !RESEARCH_KINDS.includes(arg as ResearchKind)) {
    fail('INVALID_ARGUMENT', `kind must be one of ${RESEARCH_KINDS.join(' | ')}`)
  }
  if (command === 'research route' && !RESEARCH_ROUTES.includes(arg as ResearchRoute)) {
    fail('INVALID_ARGUMENT', `route must be one of ${RESEARCH_ROUTES.join(' | ')}`)
  }
  if (command === 'research back' && !ROLE_IDS.includes(arg as RoleId)) fail('INVALID_ARGUMENT', 'role must be pm | ux | architect')
  if (command === 'research back' && !values.reason?.trim()) fail('MISSING_ARGUMENT', '--reason is required')
  if (values.verdict !== undefined && values.verdict !== 'pass' && values.verdict !== 'fail') {
    fail('INVALID_ARGUMENT', '--verdict must be pass or fail')
  }
  if (command === 'adjust done' && !ADJUST_EFFECTS.includes(values.effect as AdjustEffect)) fail('INVALID_ARGUMENT', `--effect must be one of ${ADJUST_EFFECTS.join(' | ')}`)
  if (command === 'adjust done' || command === 'research route') {
    if (values.kind !== undefined && !RESEARCH_KINDS.includes(values.kind as ResearchKind)) fail('INVALID_ARGUMENT', `--kind must be one of ${RESEARCH_KINDS.join(' | ')}`)
  }
  let report: string | undefined
  if (values.report !== undefined) {
    report = values.report === '-' ? stdin() : readReport(values.report)
    if (report.length > REPORT_MAX) report = report.slice(0, REPORT_MAX)
  }

  const storePath = resolveStorePath(values['store-path'] ?? process.env.VIBEFLOW_STORE_DIR, values.profile)
  const lock = liveHost(storePath)
  if (!lock) fail('HOST_NOT_RUNNING', `No VibeFlow host is running for ${storePath}. Start it with \`vibeflow\` first.`)
  const remote = connectToHost(lock)
  try {
    if (command === 'node done') {
      const r = await remote.api.canvas.report({ sessionKey, ...(values.verdict ? { verdict: values.verdict as 'pass' | 'fail' } : {}), ...(report !== undefined ? { report } : {}) })
      return { ...r, note: '已記下，這一回合結束後 VibeFlow 會檢查並換手。' }
    }
    if (command === 'adjust done') {
      const r = await remote.api.canvas.adjustReport({
        sessionKey,
        effect: values.effect as AdjustEffect,
        ...(values.kind ? { kind: values.kind as ResearchKind } : {}),
        ...(values.reason ? { reason: values.reason } : {}),
      })
      return { ...r }
    }
    if (command === 'research kind') {
      const r = await remote.api.canvas.researchReport({ sessionKey, kind: arg as ResearchKind, ...(values.reason ? { reason: values.reason } : {}) })
      return { kind: 'kind' in r ? r.kind ?? null : null, next: NEXT }
    }
    if (command === 'research route') {
      const r = await remote.api.canvas.researchReport({ sessionKey, route: arg as ResearchRoute, ...(values.kind ? { kind: values.kind as ResearchKind } : {}), ...(values.with ? { with: values.with.split(/[,\s]+/).filter(Boolean) as RoleId[] } : {}), ...(values.reason ? { reason: values.reason } : {}) })
      return 'route' in r ? { route: r.route ?? null, kind: r.kind ?? null, next: r.handoff ? handedOver(r.handoff.role) : NEXT } : { ...r }
    }
    if (command === 'research back') {
      const r = await remote.api.canvas.researchReport({ sessionKey, back: arg as RoleId, reason: values.reason })
      return { next: 'handoff' in r && r.handoff ? handedOver(r.handoff.role) : '已經退回太多次，先停下來等使用者決定。直接結束這一回合。' }
    }
    const r = await remote.api.canvas.researchReport({ sessionKey })
    return r as Record<string, unknown>
  } catch (err) {
    if (err instanceof CliFailure) throw err
    const e = err as { code?: string; message?: string }
    fail(e.code ?? 'HOST_ERROR', e.message ?? String(err))
  } finally {
    remote.close()
  }
}

function readReport(file: string): string {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (err) {
    fail('INVALID_ARGUMENT', `Cannot read --report ${file}: ${(err as Error).message}`)
  }
}
