import { parseArgs } from 'node:util'
import path from 'node:path'
import { claudeTitleTranslator } from '../../core/src/branch-name'
import { createTaskFromInput, moveTaskFromInput, updateTaskFromInput } from '../../core/src/tasks'
import { setTaskStatus, setTaskTagsWithStatus, statusChoices, ensureStatusTags } from '../../core/src/status-tags'
import { addTaskArtifact } from '../../core/src/artifacts'
import { fileToAttachmentInput, type AttachmentInput } from '../../core/src/attachments'
import { AGENT_CLIS, AGENT_EFFORTS, type AgentCliId, type AgentEffort } from '../../core/src/agents'
import { createNodePlatform, defaultUserDataDir, setPlatform } from '../../core/src/platform'
import { findTask, getStoreAtPath, isMasterTask } from '../../core/src/store'
import { liveHost } from '../../core/src/lock'
import { connectToHost } from './remote'
import type { ColumnId } from '../../core/src/store'
import { TAG_COLORS } from '../../core/src/tag-colors'

const AGENT_IDS: string[] = AGENT_CLIS.map((agent) => agent.id)
const STATUSES = ['backlog', 'in_progress', 'done']
const SUBCOMMANDS = ['create', 'update', 'tag', 'status', 'move', 'start', 'list', 'show', 'send', 'fork', 'artifact', 'stage', 'verify']
/** Write the store directly, so they work without a host — and default to the calling card's store. */
const SHELL_COMMANDS = ['artifact', 'tag', 'status', 'move']
const ROLES = ['slave', 'master']
const MODES = ['existing', 'new']
const AUTO_MODES = ['on', 'off']

export const TASK_USAGE = `
VibeFlow task commands

Usage:
  vibeflow task create [options]
  vibeflow task update [options]
  vibeflow task tag --task <id> [--add <tag>]… [--remove <tag>]… [options]
  vibeflow task status --set <status> [--reason <text>] [--task <id>] [options]
  vibeflow task move --task <id> (--before <id> | --after <id> | --top | --bottom) [options]
  vibeflow task start --task <id> [options]
  vibeflow task list [--master <id>] [options]
  vibeflow task show --task <id> [options]
  vibeflow task send --task <id> --text <text> [options]
  vibeflow task fork [--task <id>] [options]
  vibeflow task artifact add --file <path> [options]
  vibeflow task stage done [--verdict pass|fail] [--task <id>] [options]
  vibeflow task verify [--task <id>] [options]

task create options:
  --role <role>          ${ROLES.join(' | ')}  (default: slave). A master has no project:
                         it runs in its own folder and dispatches other cards.
  --project <path>       Target project directory (required for a slave). For a
                         master: a related project its agent may read while
                         planning; repeat the flag for several
  --work-dir <path>      Master only: run in this existing folder (git or not)
                         instead of one VibeFlow creates
  --night-prep           Master only: plan every request with the night-prep skill
                         (今晚派工): confirm first, then cards marked 準備開工
  --master <id>          Dispatch the new card under this master card (default: the
                         calling card, when a master runs this from its own shell)
  --after <id>           Start this card only once that card of the same master is
                         Done (repeat for several); the host starts it then when the
                         master runs in auto mode
  --title <text>         Task title (required)
  --prompt <text>        Task prompt / description (required)
  --status <column>      ${STATUSES.join(' | ')}  (default: backlog)
  --ready                Mark the card 準備開工: it goes out with the next 下班派工
                         (vibeflow dispatch)
  --base-branch <name>   Branch the worktree is created from (default: repo's current branch)
  --branch <name>        Branch to create for the task (default: derived from the title).
                         If origin already publishes it, the branch is fetched and
                         checked out instead of being created.
  --no-branch            Do not create a branch: a git project gets a detached
                         worktree, any other folder is used as is.
  --mode <mode>          ${MODES.join(' | ')}  (default: existing; "new" runs git init first)
  --agent <id>           Task agent: ${AGENT_IDS.join(' | ')}  (default: claude)
  --model <id>           Task model (default: the agent's own default)
  --effort <level>       ${AGENT_EFFORTS.join(' | ')}  (default: auto, same as the UI)
  --no-taste-scoring     Do not score this card for taste after it is Done (on by default;
                         change later with: vibeflow taste scoring)
  --auto-mode <on|off>   Let the agent act without asking for approval
                         (default: the board-wide setting, same as the UI)
  --attach <path>        Attach a file; repeat the flag for several files
  --store-path <dir>     Explicit store directory
  --profile <name>       dev | prod — shorthand for common store paths
  -h, --help             Show this help

task update options:
  --task <id>            Card to update (required)
  --title <text>         New card title
  --prompt <text>        New card description (empty string clears it)
  --status <column>      ${STATUSES.join(' | ')}  — moves the card between columns
  --master <id|none>     Put the card under a master, or "none" to take it out
  --after <id|none>      Cards of the same master this one waits on (repeat for
                         several), or "none" to clear them
  --store-path <dir>     Explicit store directory
  --profile <name>       dev | prod — shorthand for common store paths

  At least one of --title / --prompt / --status / --master / --after is required. Branch,
  worktree and project path are provisioned on disk and cannot be changed here.

task tag options (no host needed; see also \`vibeflow tag --help\`):
  --task <id>            Card to tag (defaults to VIBEFLOW_TASK_ID in a task shell)
  --add <tag>            Tag name or id to put on the card; repeat for several.
                         A name no tag has yet creates that tag
  --remove <tag>         Tag name or id to take off the card; repeat for several
  --color <color>        Colour for tags --add creates: ${TAG_COLORS.join(' | ')}
                         (default: the least used one)
  Names match ignoring case. A Done card carries no tags: they are cleared when it
  reaches Done, and --add on it fails.

task stage options (needs the running host; agent-pipeline):
  done                   The card's current pipeline stage is finished. The host acts
                         once the agent's turn ends: it checks the stage and hands the
                         card to the next member, or stops for the person.
  --verdict <pass|fail>  Required in a verify or integration stage, refused elsewhere
  --task <id>            Card (defaults to VIBEFLOW_TASK_ID in a task shell)

task status options (no host needed):
  --task <id>            Card to set (defaults to VIBEFLOW_TASK_ID in a task shell)
  --set <status>         One of the reserved statuses, by key or by its tag's name:
                         ready（準備開工）, running（執行中）, quota_wait（等待額度）,
                         needs_review（待你確認）, stuck（卡住）, pr_opened（已開 PR）
  --reason <text>        Why; kept on the card and in the release batch's history
  --clear                Remove the card's status instead
  The card's other status tag is removed: a card has at most one. An unknown
  status fails and creates no tag. Ordinary tags are left alone.

task move options (no host needed):
  --task <id>            Card to move (defaults to VIBEFLOW_TASK_ID in a task shell)
  --before <id>          Put it right before this card of the same column
  --after <id>           Put it right after this card of the same column
  --top / --bottom       Put it first / last in its column
  Only the order within the card's column changes; use task update --status or
  task start to move it between columns.

task start / list / show / send (need the running VibeFlow host):
  start --task <id>      Move a Backlog card to In Progress and start its agent,
                         the same as dragging it in the app
  start --task <id> --new-session [--force]
                         An In Progress card that has run carries on in a NEW agent
                         session: it starts from a short brief (card text, branch and
                         PR state, todos, the last reply), not the old conversation,
                         and its usage so far is kept. Nothing the card produced is
                         touched. --force interrupts an agent that is still working
  list [--master <id>]   Every card, or one master's cards, with column, whether
                         its agent is running, todo progress, activity and PR
  show --task <id>       The same summary for one card
  send --task <id> --text <text> [--force] [--from <id>]
                         Type a message into that card's agent, tagged with the
                         sender. Only a master and its own cards can message each
                         other. --from defaults to VIBEFLOW_TASK_ID; --force types
                         even into a permission dialog
  verify [--task <id>]   Check an In Progress card against the project's taste:
                         run the enforcement checks, have an agent review the diff
                         and send it the findings, up to 2 rounds. Refused for
                         pipeline, master and non-running cards
  fork [--task <id>]     Fork a running Claude card's conversation into a new
                         terminal (side chat) beside the card's own, in its
                         worktree. --task defaults to VIBEFLOW_TASK_ID

task artifact add options:
  --file <path>         Copy a file into the card's user-facing Artifacts folder
  --task <id>           Card ID (defaults to VIBEFLOW_TASK_ID in a task shell)
  --store-path <dir>    Store directory (defaults to VIBEFLOW_STORE_DIR in a task shell)
  --profile <name>      dev | prod — when no store path is given

Notes:
  A card created with --status in_progress does NOT start running by itself.
  Use "task start" on a Backlog card, or start it from the app.

Examples:
  vibeflow task create \\
    --project /path/to/project \\
    --title "Fix login bug" \\
    --prompt "Investigate and fix the login failure" \\
    --effort high \\
    --attach ./screenshot.png \\
    --profile dev
`.trim()

export class CliFailure extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

export function fail(code: string, message: string): never {
  throw new CliFailure(code, message)
}

/** Reject a flag whose value is outside the allowed set. */
export function requireOneOf(flag: string, value: string | undefined, allowed: readonly string[]): void {
  if (value !== undefined && !allowed.includes(value)) {
    fail('INVALID_ARGUMENT', `${flag} must be one of: ${allowed.join(', ')}`)
  }
}

/** Resolve the store directory from --store-path or --profile. */
export function resolveStorePath(storePath: string | undefined, profile: string | undefined): string {
  return storePath || defaultUserDataDir(profile === 'dev' ? 'dev' : 'prod')
}

/**
 * `vibeflow task create|update …`. Writes one JSON object to stdout, with
 * `ok: false` and an error code on failure, and resolves to the exit code.
 */
export async function runTaskCommand(argv: string[]): Promise<number> {
  try {
    const result = await taskCommand(argv)
    if (result === null) {
      console.log(TASK_USAGE)
      return 0
    }
    process.stdout.write(JSON.stringify({ ok: true, ...result }, null, 2) + '\n')
    return 0
  } catch (err) {
    const e = err as { code?: string; message?: string }
    process.stdout.write(
      JSON.stringify({ ok: false, error: { code: e.code ?? 'UNKNOWN_ERROR', message: e.message ?? String(err) } }) + '\n'
    )
    return 1
  }
}

async function taskCommand(argv: string[]): Promise<Record<string, unknown> | null> {
  let parsed
  try {
    parsed = parseArgs({
      args: argv,
      options: {
        project:       { type: 'string', multiple: true },
        after:         { type: 'string', multiple: true },
        role:          { type: 'string' },
        ready:         { type: 'boolean' },
        'work-dir':    { type: 'string' },
        'night-prep':  { type: 'boolean' },
        master:        { type: 'string' },
        title:         { type: 'string' },
        prompt:        { type: 'string' },
        task:          { type: 'string' },
        status:        { type: 'string' },
        'base-branch': { type: 'string' },
        branch:        { type: 'string' },
        'no-branch':   { type: 'boolean' },
        'no-taste-scoring': { type: 'boolean' },
        mode:          { type: 'string' },
        agent:         { type: 'string' },
        model:         { type: 'string' },
        effort:        { type: 'string' },
        'auto-mode':   { type: 'string' },
        attach:        { type: 'string', multiple: true },
        add:           { type: 'string', multiple: true },
        remove:        { type: 'string', multiple: true },
        color:         { type: 'string' },
        set:           { type: 'string' },
        reason:        { type: 'string' },
        clear:         { type: 'boolean' },
        before:        { type: 'string' },
        top:           { type: 'boolean' },
        bottom:        { type: 'boolean' },
        file:          { type: 'string' },
        text:          { type: 'string' },
        from:          { type: 'string' },
        force:         { type: 'boolean' },
        'new-session': { type: 'boolean' },
        verdict:       { type: 'string' },
        'store-path':  { type: 'string' },
        profile:       { type: 'string' },
        help:          { type: 'boolean', short: 'h' },
      },
      allowPositionals: true,
      strict: true,
    })
  } catch (err) {
    fail('INVALID_ARGUMENT', (err as Error).message)
  }

  const { values, positionals } = parsed
  const [sub, action] = positionals
  if (values.help || !sub) return null

  const storePath = resolveStorePath(
    values['store-path'] ?? (SHELL_COMMANDS.includes(sub) || HOST_COMMANDS.includes(sub) ? process.env.VIBEFLOW_STORE_DIR : undefined),
    values.profile
  )
  setPlatform(createNodePlatform({ userDataDir: storePath }))

  if (!SUBCOMMANDS.includes(sub)) {
    fail('UNKNOWN_COMMAND', `Unknown command: "task ${sub}". Use: ${SUBCOMMANDS.map((s) => `task ${s}`).join(' | ')}`)
  }

  if (sub === 'artifact') {
    if (action !== 'add') fail('UNKNOWN_COMMAND', 'Use: task artifact add --file <path>')
    const taskId = values.task ?? process.env.VIBEFLOW_TASK_ID
    if (!taskId || !values.file) fail('MISSING_ARGUMENT', 'task artifact add needs --file and --task (or VIBEFLOW_TASK_ID)')
    const task = findTask(taskId)
    if (!task) fail('TASK_NOT_FOUND', `Task not found: ${taskId}`)
    return { taskId, path: addTaskArtifact(task, values.file) }
  }

  if (sub === 'tag') {
    const taskId = values.task ?? process.env.VIBEFLOW_TASK_ID
    if (!taskId) fail('MISSING_ARGUMENT', 'task tag needs --task (or VIBEFLOW_TASK_ID)')
    if (!values.add?.length && !values.remove?.length) fail('MISSING_ARGUMENT', 'task tag needs --add or --remove')
    requireOneOf('--color', values.color, TAG_COLORS)
    const store = getStoreAtPath(storePath)
    const { task, tags } = setTaskTagsWithStatus(store, { taskId, add: values.add, remove: values.remove, color: values.color }, 'cli')
    return {
      storePath: store.path,
      task: { id: task.id, title: task.title, tags: (task.tags ?? []).map((id) => tags.find((t) => t.id === id)) },
    }
  }

  if (sub === 'status') {
    const taskId = values.task ?? process.env.VIBEFLOW_TASK_ID
    if (!taskId) fail('MISSING_ARGUMENT', 'task status needs --task (or VIBEFLOW_TASK_ID)')
    if ((values.set === undefined) === !values.clear) fail('MISSING_ARGUMENT', 'task status needs exactly one of --set <status> or --clear')
    const store = getStoreAtPath(storePath)
    if (values.set !== undefined && !values.set.trim()) {
      fail('UNKNOWN_STATUS', `--set needs a status. 可用的狀態：${statusChoices(ensureStatusTags(store))}`)
    }
    const { task, status } = setTaskStatus(store, { taskId, status: values.clear ? null : values.set!, reason: values.reason, source: 'cli' })
    return { storePath: store.path, task: { id: task.id, title: task.title, status, reason: task.statusNote?.reason ?? null } }
  }

  if (sub === 'move') {
    const taskId = values.task ?? process.env.VIBEFLOW_TASK_ID
    if (!taskId) fail('MISSING_ARGUMENT', 'task move needs --task (or VIBEFLOW_TASK_ID)')
    const afterId = values.after?.length === 1 ? values.after[0] : undefined
    if ((values.after?.length ?? 0) > 1) fail('INVALID_ARGUMENT', 'task move takes one --after')
    const targets = [values.before, afterId, values.top, values.bottom].filter((v) => v !== undefined)
    if (targets.length !== 1) fail('MISSING_ARGUMENT', 'task move needs exactly one of --before, --after, --top, --bottom')
    const column = Object.values(getStoreAtPath(storePath).get('board')).find((c) => c.some((t) => t.id === taskId))
    if (!column) fail('TASK_NOT_FOUND', `Task not found: ${taskId}`)
    const others = column.filter((t) => t.id !== taskId)
    let beforeId: string | null
    if (values.top) beforeId = others[0]?.id ?? null
    else if (values.bottom) beforeId = null
    else if (values.before !== undefined) beforeId = values.before
    else {
      const index = others.findIndex((t) => t.id === afterId)
      if (index === -1) fail('INVALID_MOVE', `Card ${afterId} is not in the same column`)
      beforeId = others[index + 1]?.id ?? null
    }
    const result = moveTaskFromInput({ taskId, beforeId, storePath })
    const order = getStoreAtPath(storePath).get('board')[result.column].map((t) => t.id)
    return { storePath: result.storePath, task: { id: result.task.id, column: result.column, position: order.indexOf(taskId) } }
  }

  if (values['new-session'] && sub !== 'start') fail('INVALID_ARGUMENT', '--new-session only goes with task start')
  if (sub === 'start' && values.force && !values['new-session']) fail('INVALID_ARGUMENT', '--force goes with task start --new-session')

  if (sub === 'stage') {
    if (action !== 'done') fail('UNKNOWN_COMMAND', 'Use: task stage done [--verdict pass|fail]')
    if (values.verdict !== undefined) requireOneOf('--verdict', values.verdict, ['pass', 'fail'])
  } else if (values.verdict !== undefined) {
    fail('INVALID_ARGUMENT', '--verdict only goes with task stage done')
  }

  if (HOST_COMMANDS.includes(sub)) return hostCommand(sub, values, storePath)

  if (sub === 'update') {
    if (!values.task) fail('MISSING_ARGUMENT', 'Missing required arguments: --task')
    requireOneOf('--status', values.status, STATUSES)
    if (values.title === undefined && values.prompt === undefined && values.status === undefined && values.master === undefined && values.after === undefined) {
      fail('MISSING_ARGUMENT', 'task update needs at least one of: --title, --prompt, --status, --master, --after')
    }
    if (values.project !== undefined) fail('INVALID_ARGUMENT', 'task update cannot change --project')
    const { task, storePath: resolvedPath } = updateTaskFromInput({
      taskId: values.task,
      title: values.title,
      description: values.prompt,
      status: values.status as ColumnId | undefined,
      masterId: values.master === undefined ? undefined : values.master === 'none' ? null : values.master,
      after: values.after === undefined ? undefined : values.after.filter((id) => id !== 'none'),
      storePath,
    })
    return {
      storePath: resolvedPath,
      task: {
        id: task.id,
        title: task.title,
        description: task.description,
        branch: task.branch,
        worktreePath: task.worktreePath ?? null,
        masterId: task.masterId ?? null,
        after: task.after ?? [],
      },
    }
  }

  requireOneOf('--role', values.role, ROLES)
  const master = values.role === 'master'
  if (!master && values['work-dir'] !== undefined) fail('INVALID_ARGUMENT', '--work-dir is only for --role master')
  if (!master && values['night-prep']) fail('INVALID_ARGUMENT', '--night-prep is only for --role master')
  if (master && (values['base-branch'] || values.branch || values.mode)) {
    fail('INVALID_ARGUMENT', 'A master card has no project of its own: drop --base-branch / --branch / --mode')
  }
  if (master && values.after) fail('INVALID_ARGUMENT', 'A master card cannot wait on other cards: drop --after')
  if (master && values.ready) fail('INVALID_ARGUMENT', 'A master card never goes out with the night shift: drop --ready')
  if (values.ready && values.status !== undefined && values.status !== 'backlog') {
    fail('INVALID_ARGUMENT', '--ready is for a card in backlog')
  }
  if (!master && (values.project?.length ?? 0) > 1) fail('INVALID_ARGUMENT', 'A card has one project: give --project once')
  if (master && values['no-branch']) fail('INVALID_ARGUMENT', 'A master card has no branch already: drop --no-branch')
  if (values['no-branch'] && values.branch !== undefined) fail('INVALID_ARGUMENT', '--branch and --no-branch cannot be used together')
  const missing = []
  if (!master && !values.project) missing.push('--project')
  if (!values.title) missing.push('--title')
  if (!values.prompt) missing.push('--prompt')
  if (missing.length) fail('MISSING_ARGUMENT', `Missing required arguments: ${missing.join(', ')}`)

  requireOneOf('--status', values.status, STATUSES)
  requireOneOf('--mode', values.mode, MODES)
  requireOneOf('--agent', values.agent, AGENT_IDS)
  requireOneOf('--effort', values.effort, AGENT_EFFORTS)
  requireOneOf('--auto-mode', values['auto-mode'], AUTO_MODES)

  let attachments: AttachmentInput[] = []
  try {
    attachments = (values.attach ?? []).map(fileToAttachmentInput)
  } catch (err) {
    fail('ATTACHMENT_READ_FAILED', `無法讀取附件：${(err as Error).message}`)
  }

  // A master dispatching from its own shell owns what it creates.
  const caller = process.env.VIBEFLOW_TASK_ID ? findTask(process.env.VIBEFLOW_TASK_ID) : undefined
  const masterId = values.master ?? (!master && caller && isMasterTask(caller) ? caller.id : undefined)

  const { task, storePath: resolvedPath } = await createTaskFromInput({
    projectPath: master ? undefined : values.project?.[0],
    projects: master ? values.project?.map((dir) => path.resolve(dir)) : undefined,
    after: values.after,
    role: master ? 'master' : undefined,
    workDir: values['work-dir'],
    nightPrep: values['night-prep'],
    masterId,
    title: values.title!,
    description: values.prompt,
    status: (values.status ?? 'backlog') as ColumnId,
    baseBranch: values['base-branch'] ?? null,
    branch: values.branch,
    createBranch: values['no-branch'] ? false : undefined,
    mode: (values.mode ?? 'existing') as 'existing' | 'new',
    agentCli: values.agent as AgentCliId | undefined,
    model: values.model,
    effort: values.effort as AgentEffort | undefined,
    autoMode: values['auto-mode'] ? values['auto-mode'] === 'on' : undefined,
    tasteScoringOff: values['no-taste-scoring'] ? true : undefined,
    attachments,
    storePath,
  }, { translateTitle: claudeTitleTranslator })
  const ready = values.ready
    ? setTaskStatus(getStoreAtPath(storePath), { taskId: task.id, status: 'ready', reason: '排進今晚', source: 'cli' }).status
    : null
  return {
    storePath: resolvedPath,
    task: {
      id: task.id,
      title: task.title,
      status: ready,
      role: task.role ?? 'slave',
      nightPrep: task.nightPrep === true,
      masterId: task.masterId ?? null,
      after: task.after ?? [],
      projects: task.projects ?? [],
      projectPath: task.projectPath ?? null,
      branch: task.branch,
      noBranch: task.noBranch === true,
      worktreePath: task.worktreePath ?? null,
      baseBranch: task.baseBranch,
      agentCli: task.agentCli,
      model: task.model,
      effort: task.effort,
      autoMode: task.autoMode,
    },
  }
}

const HOST_COMMANDS = ['start', 'list', 'show', 'send', 'fork', 'stage', 'verify']

/**
 * Starting a card runs its agent, and only the host owns sessions; summaries
 * need the host's live progress. So these go to the running host instead of
 * writing the store — and fail rather than half-work without one.
 */
async function hostCommand(
  sub: string,
  values: { task?: string; master?: string; text?: string; from?: string; force?: boolean; 'new-session'?: boolean; verdict?: string },
  storePath: string
): Promise<Record<string, unknown>> {
  if (sub === 'fork' || sub === 'stage' || sub === 'verify') values = { ...values, task: values.task ?? process.env.VIBEFLOW_TASK_ID }
  if (sub !== 'list' && !values.task) fail('MISSING_ARGUMENT', 'Missing required arguments: --task')
  const from = values.from ?? process.env.VIBEFLOW_TASK_ID
  if (sub === 'send' && (!values.text || !from)) {
    fail('MISSING_ARGUMENT', 'task send needs --text and --from (or VIBEFLOW_TASK_ID)')
  }
  const lock = liveHost(storePath)
  if (!lock) fail('HOST_NOT_RUNNING', `No VibeFlow host is running for ${storePath}. Start it with \`vibeflow\` first.`)
  const remote = connectToHost(lock)
  try {
    if (sub === 'start' && values['new-session']) {
      try {
        const { task } = await remote.api.continueTask({ taskId: values.task!, force: values.force === true })
        return { task: { id: task.id, title: task.title, worktreePath: task.worktreePath ?? null }, newSession: true }
      } catch (err) {
        // The caller acts on why it was refused (not running, busy, …).
        const e = err as { code?: string; message?: string }
        fail(e.code ?? 'HOST_ERROR', e.message ?? String(err))
      }
    }
    if (sub === 'start') {
      const { task } = await remote.api.startTask(values.task!)
      return { task: { id: task.id, title: task.title, worktreePath: task.worktreePath ?? null } }
    }
    if (sub === 'send') {
      try {
        return await remote.api.sendMessage({ from: from!, to: values.task!, text: values.text!, force: values.force === true })
      } catch (err) {
        // The agent acts on why it was refused (blocked, not running, …).
        const e = err as { code?: string; message?: string }
        fail(e.code ?? 'HOST_ERROR', e.message ?? String(err))
      }
    }
    if (sub === 'stage') {
      try {
        return await remote.api.pipeline.report({ taskId: values.task!, ...(values.verdict ? { verdict: values.verdict as 'pass' | 'fail' } : {}) })
      } catch (err) {
        // The agent acts on why it was refused (no pipeline, verdict missing, …).
        const e = err as { code?: string; message?: string }
        fail(e.code ?? 'HOST_ERROR', e.message ?? String(err))
      }
    }
    if (sub === 'verify') {
      try {
        return { taskId: values.task!, verify: await remote.api.taste.verify(values.task!) }
      } catch (err) {
        const e = err as { code?: string; message?: string }
        fail(e.code ?? 'HOST_ERROR', e.message ?? String(err))
      }
    }
    if (sub === 'fork') {
      try {
        return { ...(await remote.api.forkTask(values.task!)) }
      } catch (err) {
        const e = err as { code?: string; message?: string }
        fail(e.code ?? 'HOST_ERROR', e.message ?? String(err))
      }
    }
    if (sub === 'show') {
      const [task] = await remote.api.taskSummaries({ taskId: values.task })
      return { task }
    }
    return { tasks: await remote.api.taskSummaries(values.master ? { masterId: values.master } : undefined) }
  } catch (err) {
    if (err instanceof CliFailure) throw err
    fail('HOST_ERROR', (err as Error).message)
  } finally {
    remote.close()
  }
}
