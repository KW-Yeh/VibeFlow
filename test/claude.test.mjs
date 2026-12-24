import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execSync } from 'node:child_process'
import {
  buildAgentCommand,
  buildLaunchCommand,
  executorSessionId,
  PROGRESS_EVENTS_DIR,
  resolveSystemPrompt,
} from '../packages/core/src/launch.ts'

const TASK = {
  id: 'abcd1234',
  title: '修復登入流程',
  description: '使用者無法登入。',
  agentCli: /** @type {'claude'} */ ('claude'),
  branch: 'fix/login-flow',
  worktreePath: '/tmp/vibeflow/vf-abc123',
}

const CODEX_TASK = {
  ...TASK,
  agentCli: /** @type {'codex'} */ ('codex'),
  model: 'gpt-5.5',
}

test('resolveSystemPrompt — blank custom prompt stays blank', () => {
  assert.equal(resolveSystemPrompt(''), '')
  assert.equal(resolveSystemPrompt('   '), '')
  assert.equal(resolveSystemPrompt(undefined), '')
  assert.equal(resolveSystemPrompt(null), '')
})

test('buildAgentCommand — no longer asks for a decision record', () => {
  // The 決策 tab shows the branch's spec.md now; a record nobody reads is waste.
  const cmd = buildAgentCommand(TASK, '', undefined, '/workspace/project')
  assert.ok(!cmd.includes('DECISIONS.md'))
  assert.ok(!cmd.includes('決策書'))
})

test('buildAgentCommand — Claude receives only card content without a custom system prompt', () => {
  const cmd = buildAgentCommand(TASK, '', undefined, '/workspace/project')
  assert.ok(cmd.startsWith('claude '))
  assert.ok(!cmd.includes('--append-system-prompt'))
  assert.ok(!cmd.includes('Artifact 設定'))
  assert.ok(cmd.includes('任務標題：修復登入流程'))
  assert.ok(!cmd.includes('進度追蹤'))
  assert.ok(!cmd.includes('PLAN.md'))
})

test('buildAgentCommand — the card prompt is not swallowed by the variadic --add-dir', () => {
  const cmd = buildAgentCommand(TASK, '', undefined, '/workspace/project')
  assert.match(cmd, /--add-dir '\/workspace\/project' -- '任務標題：修復登入流程/)
})

const LIBRARY = {
  promptText: 'LIBRARY_MARKER',
  pluginDir: '/tmp/library/plugin',
  libraryDir: '/tmp/library',
  codexHome: '/tmp/library/codex-home',
  scripts: [],
}

test('buildAgentCommand — no enabled Library entry adds no Library flag', () => {
  const claude = buildAgentCommand(TASK, 'CUSTOM_MARKER', undefined, '/workspace/project')
  assert.ok(claude.includes(`--append-system-prompt 'CUSTOM_MARKER'`))
  assert.ok(claude.includes('任務標題：修復登入流程'))
  assert.ok(!claude.includes('--plugin-dir'))
  const codex = buildAgentCommand(CODEX_TASK, 'CUSTOM_MARKER', undefined, '/workspace/project')
  assert.ok(codex.startsWith('codex '))
  assert.ok(!codex.includes('CODEX_HOME'))
  assert.ok(codex.includes('CUSTOM_MARKER'))
})

test('buildAgentCommand — Claude loads the Library as a plugin, prompts before the custom one', () => {
  const cmd = buildAgentCommand(TASK, 'CUSTOM_MARKER', { library: LIBRARY }, '/workspace/project')
  assert.ok(cmd.includes(`--plugin-dir '/tmp/library/plugin' --add-dir '/tmp/library'`))
  assert.ok(cmd.indexOf('LIBRARY_MARKER') < cmd.indexOf('CUSTOM_MARKER'))
  assert.ok(cmd.indexOf('--plugin-dir') < cmd.indexOf(' -- '), 'the prompt stays after the variadic --add-dir')
})

test('buildAgentCommand — Codex gets the Library CODEX_HOME and its prompts', () => {
  const cmd = buildAgentCommand(CODEX_TASK, '', { library: LIBRARY }, '/workspace/project')
  assert.ok(cmd.startsWith(`CODEX_HOME='/tmp/library/codex-home' codex `))
  assert.ok(cmd.includes('LIBRARY_MARKER'))
})

test('buildAgentCommand — a master\'s card gets Library skills and prompts like any card', () => {
  const cmd = buildAgentCommand({ ...TASK, masterId: 'm1234567' }, 'CUSTOM_MARKER', { library: LIBRARY }, '/workspace/project')
  assert.ok(cmd.includes('--plugin-dir'))
  assert.ok(cmd.includes('LIBRARY_MARKER'))
  assert.ok(cmd.includes('CUSTOM_MARKER'))
})

test('buildAgentCommand — Codex receives only card content without a custom prompt', () => {
  const cmd = buildAgentCommand(CODEX_TASK, '', undefined, '/workspace/project')
  assert.ok(cmd.startsWith('codex --model gpt-5.5 '))
  assert.ok(!cmd.includes('--append-system-prompt'))
  assert.ok(!cmd.includes('Artifact 設定'))
  assert.ok(cmd.includes('任務標題：修復登入流程'))
})

test('buildAgentCommand — agent-only Claude launch omits card content and pinned session', () => {
  const cmd = buildAgentCommand(
    TASK,
    'CUSTOM_MARKER',
    { includeTaskPrompt: false },
    '/workspace/project'
  )
  assert.ok(cmd.startsWith('claude '))
  assert.ok(cmd.includes('--append-system-prompt'))
  assert.ok(cmd.includes('CUSTOM_MARKER'))
  assert.ok(!cmd.includes('Artifact 設定'))
  assert.ok(!cmd.includes('--session-id'))
  assert.ok(!cmd.includes('任務標題'))
  assert.ok(!cmd.includes('修復登入流程'))
  assert.ok(!cmd.includes('使用者無法登入'))
})

test('buildAgentCommand — agent-only Codex launch includes settings but no card content', () => {
  const cmd = buildAgentCommand(
    CODEX_TASK,
    'CUSTOM_MARKER',
    { includeTaskPrompt: false },
    '/workspace/project'
  )
  assert.ok(cmd.startsWith('codex --model gpt-5.5 '))
  assert.ok(cmd.includes('CUSTOM_MARKER'))
  assert.ok(!cmd.includes('Artifact 設定'))
  assert.ok(!cmd.includes('任務標題'))
  assert.ok(!cmd.includes('修復登入流程'))
  assert.ok(!cmd.includes('使用者無法登入'))
})

test('buildAgentCommand — passes effort to both CLIs', () => {
  assert.ok(buildAgentCommand({ ...TASK, effort: 'high' }).includes('--effort high'))
  assert.ok(
    buildAgentCommand({ ...CODEX_TASK, effort: 'xhigh' }).startsWith(
      `codex -c 'model_reasoning_effort="xhigh"' --model gpt-5.5 `
    )
  )
})

test('buildAgentCommand — never passes auto as a CLI effort', () => {
  assert.ok(!buildAgentCommand({ ...TASK, effort: 'auto' }).includes('--effort auto'))
  assert.ok(!buildAgentCommand({ ...CODEX_TASK, effort: 'auto' }).includes('model_reasoning_effort'))
})

test('buildAgentCommand — a card without a model leaves the choice to the CLI', () => {
  assert.ok(!buildAgentCommand({ ...TASK, model: undefined }).includes('--model'))
  const codex = buildAgentCommand({ ...CODEX_TASK, model: undefined, effort: 'high' })
  assert.ok(!codex.includes('--model'), codex)
  assert.ok(codex.startsWith(`codex -c 'model_reasoning_effort="high"' '`), codex)
})

test('buildAgentCommand — a retired codex model runs on the CLI default', () => {
  for (const model of ['gpt-5', 'gpt-5-codex']) {
    assert.ok(!buildAgentCommand({ ...CODEX_TASK, model }).includes('--model'), model)
  }
})

test('buildAgentCommand — a picked model is passed as is', () => {
  assert.ok(buildAgentCommand({ ...TASK, model: 'fable' }).includes('--model fable'))
  assert.ok(buildAgentCommand({ ...CODEX_TASK, model: 'gpt-6-astra' }).includes('--model gpt-6-astra'))
})

test('buildAgentCommand — passes the deepest levels through unchanged', () => {
  assert.ok(buildAgentCommand({ ...TASK, effort: 'max' }).includes('--effort max'))
  assert.ok(
    buildAgentCommand({ ...CODEX_TASK, effort: 'ultra' }).startsWith(
      `codex -c 'model_reasoning_effort="ultra"' --model gpt-5.5 `
    )
  )
})

test('buildAgentCommand — unknown agent falls back to Claude', () => {
  const cmd = buildAgentCommand({ ...TASK, agentCli: /** @type {'claude'} */ ('gemini') })
  assert.ok(cmd.startsWith('claude '))
  assert.ok(!cmd.includes('--model gemini'))
})

test('buildAgentCommand — restart uses a fresh pinned session', () => {
  const runId = '11111111-1111-4111-8111-111111111111'
  const cmd = buildAgentCommand(
    { ...TASK, runId },
    '',
    undefined,
    '/workspace/project'
  )
  assert.ok(cmd.includes(`--session-id ${executorSessionId(TASK.id, runId)}`))
  assert.ok(!cmd.includes('Artifact 設定'))
})

test('buildAgentCommand — Claude resume adds no new message or system prompt', () => {
  const cmd = buildAgentCommand(TASK, '', { resume: true }, '/workspace/project')
  assert.ok(!cmd.includes('--append-system-prompt'))
  assert.ok(!cmd.includes('Artifact 設定'))
  assert.ok(!cmd.includes('請接續這個任務'))
  assert.ok(!cmd.includes('任務標題'))
  assert.ok(!cmd.includes('修復登入流程'))
  assert.ok(!cmd.includes('使用者無法登入'))
})

test('buildAgentCommand — a continuation sends its brief instead of the card text, on a fresh pinned session', () => {
  const runId = '33333333-3333-4333-8333-333333333333'
  const brief = '任務標題：修復登入流程\n\n## 接續指示\n先確認 git status'
  const cmd = buildAgentCommand({ ...TASK, runId }, '', { continuation: brief }, '/workspace/project')
  assert.ok(cmd.includes(`--session-id ${executorSessionId(TASK.id, runId)}`), cmd)
  assert.ok(!cmd.includes('--resume'), cmd)
  assert.ok(cmd.includes('## 接續指示'), cmd)
  assert.ok(!cmd.includes('使用者無法登入'), 'the card text comes from the brief alone')

  const codex = buildAgentCommand({ ...CODEX_TASK, runId }, 'sys', { continuation: brief })
  assert.ok(codex.includes('## 接續指示'), codex)
  assert.ok(codex.includes('sys'), 'the system prompt still leads for Codex')
  assert.ok(!codex.includes('使用者無法登入'), codex)
})

test('buildAgentCommand — a continuation keeps the role prompts', () => {
  const brief = 'brief'
  const slave = buildAgentCommand({ ...TASK, masterId: 'mmmm1111' }, 'custom prompt', { continuation: brief, boardCli: undefined })
  assert.ok(slave.includes('custom prompt'), 'a master\'s card keeps the user prompt')
  assert.ok(slave.includes('VIBEFLOW_MASTER_ID'), 'and its plan background')
  assert.ok(slave.includes('--append-system-prompt'), slave)
  const master = buildAgentCommand({ ...TASK, role: 'master' }, '', { continuation: brief })
  assert.ok(master.includes('Master agent'), master)
})

test('buildAgentCommand — without a continuation the card text is sent as before', () => {
  assert.ok(buildAgentCommand(TASK, '', undefined, '/workspace/project').includes('使用者無法登入'))
})

test('executorSessionId — is valid, stable, and unique per run', () => {
  const first = executorSessionId('abcd1234', '11111111-1111-4111-8111-111111111111')
  const second = executorSessionId('abcd1234', '22222222-2222-4222-8222-222222222222')
  assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(first, executorSessionId('abcd1234', '11111111-1111-4111-8111-111111111111'))
  assert.notEqual(first, second)
})

const BOARD_TASK = {
  ...TASK,
  projectPath: '/Users/dev/project',
  baseBranch: 'main',
}

const BOARD_CLI = {
  storeDir: '/Users/dev/Library/Application Support/VibeFlow (development)',
  cliPath: '/Users/dev/Desktop/VibeFlow/scripts/vibeflow.mjs',
  loaderPath: '/Users/dev/Desktop/VibeFlow/test/support/register.mjs',
}

test('buildAgentCommand — board access is exported into the launch shell', () => {
  const cmd = buildAgentCommand(
    BOARD_TASK,
    '',
    { boardCli: BOARD_CLI, autoMode: true },
    '/workspace/project'
  )

  assert.ok(cmd.startsWith('export VIBEFLOW_TASK_ID='))
  assert.ok(cmd.includes(`VIBEFLOW_TASK_ID='abcd1234'`))
  assert.ok(cmd.includes(`VIBEFLOW_PROJECT_PATH='/Users/dev/project'`))
  assert.ok(cmd.includes(`VIBEFLOW_BRANCH='fix/login-flow'`))
  assert.ok(cmd.includes(`VIBEFLOW_BASE_BRANCH='main'`))
  assert.ok(cmd.includes(`VIBEFLOW_CLI='${BOARD_CLI.cliPath}'`))
  assert.ok(cmd.includes(`VIBEFLOW_CLI_LOADER='${BOARD_CLI.loaderPath}'`))
  assert.ok(cmd.includes(`VIBEFLOW_AUTO_MODE='1'`))
  assert.ok(cmd.includes(`VIBEFLOW_ARTIFACTS_DIR='/workspace/project/vf-abc123.artifacts'`))
  assert.ok(cmd.includes(`VIBEFLOW_SCRATCH_DIR='/workspace/project/vf-abc123.artifacts/scratch'`))
  assert.ok(cmd.includes(`; claude `), 'the agent command still follows the exports')
})

test('buildAgentCommand — a store dir with spaces stays one quoted value', () => {
  const cmd = buildAgentCommand(BOARD_TASK, '', { boardCli: BOARD_CLI })

  assert.ok(cmd.includes(`VIBEFLOW_STORE_DIR='${BOARD_CLI.storeDir}'`))
  assert.ok(cmd.includes(`VIBEFLOW_AUTO_MODE='0'`), 'Auto Mode off is reported, not omitted')
})

test('buildAgentCommand — no board info exports nothing', () => {
  const cmd = buildAgentCommand(BOARD_TASK, '', undefined, '/workspace/project')

  assert.ok(cmd.startsWith('claude '))
  assert.ok(!cmd.includes('VIBEFLOW_'))
})

test('buildAgentCommand — a board with no CLI exports identity but no CLI path', () => {
  const cmd = buildAgentCommand(BOARD_TASK, '', {
    boardCli: { storeDir: BOARD_CLI.storeDir },
  })

  assert.ok(cmd.includes(`VIBEFLOW_TASK_ID='abcd1234'`))
  assert.ok(!cmd.includes('VIBEFLOW_CLI='))
  assert.ok(!cmd.includes('VIBEFLOW_CLI_LOADER='))
})

test('buildAgentCommand — exports precede the resume `if`, not just one branch', () => {
  const cmd = buildAgentCommand(BOARD_TASK, '', {
    resume: true,
    boardCli: BOARD_CLI,
  })

  assert.ok(cmd.startsWith('export VIBEFLOW_TASK_ID='))
  assert.ok(cmd.includes('; if [ -f '), 'the resume test must run inside the exported env')
})

test('buildAgentCommand — Codex gets the same board exports', () => {
  const cmd = buildAgentCommand(
    { ...CODEX_TASK, projectPath: '/Users/dev/project', baseBranch: 'main' },
    '',
    { boardCli: BOARD_CLI }
  )

  assert.ok(cmd.startsWith('export VIBEFLOW_TASK_ID='))
  assert.ok(cmd.includes('; codex '))
})

test('buildAgentCommand — Auto Mode decides whether Claude may act unprompted', () => {
  const permissive = buildAgentCommand(TASK, '', { autoMode: true })
  const guarded = buildAgentCommand(TASK, '', { autoMode: false })

  assert.ok(permissive.includes('--permission-mode auto'))
  assert.ok(
    !guarded.includes('--permission-mode'),
    'without Auto Mode the CLI default must stand, so every action waits for the user'
  )
})

test('buildAgentCommand — a card with no Auto Mode never launches permissively', () => {
  const cmd = buildAgentCommand(TASK, '')
  assert.ok(!cmd.includes('--permission-mode'))
})

test('buildAgentCommand — Auto Mode drives Codex authorization the same way', () => {
  const permissive = buildAgentCommand(CODEX_TASK, '', { autoMode: true })
  const guarded = buildAgentCommand(CODEX_TASK, '', { autoMode: false })

  assert.ok(permissive.includes('--dangerously-bypass-approvals-and-sandbox'))
  assert.ok(!guarded.includes('--dangerously-bypass-approvals-and-sandbox'))
})

/** The inline `--settings` JSON of a claude launch command. */
function claudeSettings(cmd) {
  const m = cmd.match(/--settings '((?:[^']|'\\'')*)'/)
  assert.ok(m, 'command carries --settings')
  return JSON.parse(m[1].replace(/'\\''/g, "'"))
}

test('buildAgentCommand — Claude --settings adds passive progress hooks next to the sub-agent ones', () => {
  const settings = claudeSettings(buildAgentCommand(TASK))
  assert.equal(settings.theme, 'dark')
  const hooks = settings.hooks
  // Sub-agent recording is untouched.
  assert.equal(hooks.PreToolUse.length, 1)
  assert.equal(hooks.PreToolUse[0].matcher, 'Task')
  assert.equal(hooks.PostToolUse[0].matcher, 'Task')
  assert.match(hooks.PostToolUse[0].hooks[0].command, /\.vibeflow-subagents/)
  // Progress: todo tools, end of turn, prompts, and the user's replies.
  assert.equal(hooks.PostToolUse[1].matcher, 'TodoWrite|TaskCreate|TaskUpdate')
  for (const event of ['Stop', 'Notification', 'UserPromptSubmit']) {
    assert.equal(hooks[event].length, event === 'Notification' ? 1 : 2, event)
    assert.equal(hooks[event][0].matcher, undefined, `${event} has no matcher`)
  }
  const command = hooks.Stop[0].hooks[0].command
  assert.equal(hooks.PermissionRequest[0].hooks[0].command, command, 'the request is recorded, never decided')
  assert.ok(command.includes(`/tmp/vibeflow/vf-abc123/${PROGRESS_EVENTS_DIR}/`), command)
  assert.match(command, /; exit 0$/, 'a failed write never blocks a Stop')
  assert.equal(hooks.PostToolUse[1].hooks[0].command, command)
})

test('buildAgentCommand — no worktree, no hooks; Codex gets none either', () => {
  assert.equal(claudeSettings(buildAgentCommand({ ...TASK, worktreePath: undefined })).hooks, undefined)
  const codex = buildAgentCommand(CODEX_TASK)
  assert.ok(!codex.includes(PROGRESS_EVENTS_DIR))
  // Overriding notify would replace the user's own Codex notify program.
  assert.ok(!codex.includes('notify'))
})

test('buildAgentCommand — Claude launches turn on the todo tools card progress reads', () => {
  for (const task of [TASK, { ...TASK, worktreePath: undefined }]) {
    const settings = claudeSettings(buildAgentCommand(task))
    assert.equal(settings.env.CLAUDE_CODE_ENABLE_TODO_TOOLS, '1')
  }
  const resumed = buildAgentCommand(TASK, undefined, { resume: true })
  assert.equal(resumed.match(/CLAUDE_CODE_ENABLE_TODO_TOOLS/g)?.length, 2, 'both resume branches')
  assert.ok(!buildAgentCommand(CODEX_TASK).includes('CLAUDE_CODE_ENABLE_TODO_TOOLS'))
})

test('buildAgentCommand — Claude launches stay off the alternate screen so tmux keeps history', () => {
  for (const task of [TASK, { ...TASK, worktreePath: undefined }]) {
    const settings = claudeSettings(buildAgentCommand(task))
    assert.equal(settings.env.CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN, '1')
  }
  assert.ok(!buildAgentCommand(CODEX_TASK).includes('CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN'))
  assert.equal(claudeSettings(buildAgentCommand(TASK, undefined, { claudeFullscreen: false })).tui, undefined)
})

test('buildAgentCommand — the fullscreen setting asks Claude for its fullscreen renderer', () => {
  const off = claudeSettings(buildAgentCommand(TASK))
  const launches = [
    buildAgentCommand(TASK, undefined, { claudeFullscreen: true }),
    buildAgentCommand(TASK, undefined, { claudeFullscreen: true, resume: true }),
    buildAgentCommand(TASK, undefined, { claudeFullscreen: true, includeTaskPrompt: false }),
    buildAgentCommand(TASK, undefined, { claudeFullscreen: true, resume: true, forkSessionId: '11111111-2222-4333-8444-555555555555' }),
  ]
  for (const cmd of launches) {
    assert.ok(!cmd.includes('CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN'))
    const settings = claudeSettings(cmd)
    assert.equal(settings.tui, 'fullscreen')
    assert.equal(settings.theme, off.theme)
    assert.equal(settings.env.CLAUDE_CODE_ENABLE_TODO_TOOLS, '1')
  }
  assert.deepEqual(claudeSettings(launches[0]).hooks, off.hooks)
  assert.equal(claudeSettings(launches[3]).hooks, undefined, 'a fork still gets no hooks')
  assert.equal(
    buildAgentCommand(CODEX_TASK, undefined, { claudeFullscreen: true }),
    buildAgentCommand(CODEX_TASK)
  )
})

/** Claude Code runs hooks with sh; on Windows that is Git's bash. */
const HOOK_SHELL = process.platform === 'win32' ? 'C:\\Program Files\\Git\\bin\\bash.exe' : '/bin/sh'

test('buildAgentCommand — Claude inbox hooks hand waiting messages to the agent, then empty the inbox', { skip: !fs.existsSync(HOOK_SHELL) && `no hook shell at ${HOOK_SHELL}` }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-inbox-hook-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10 }))
  const hooks = claudeSettings(buildAgentCommand({ ...TASK, worktreePath: root })).hooks
  const inbox = path.join(root, '.vibeflow-inbox')
  const run = (entry, event) => {
    const command = entry.hooks[0].command
    assert.match(command, /exit 0$/, `${event} never fails the agent`)
    return execSync(command, { shell: HOOK_SHELL }).toString()
  }
  const [postTool] = hooks.PostToolUse.slice(-1)
  const [stop] = hooks.Stop.slice(-1)
  const [prompt] = hooks.UserPromptSubmit.slice(-1)
  assert.equal(postTool.matcher, undefined, 'every tool call can carry a message')

  run(hooks.SessionStart[0], 'SessionStart')
  assert.ok(fs.existsSync(path.join(inbox, '.ready')), 'the session marks that it reads the inbox')
  assert.equal(run(postTool, 'PostToolUse'), '', 'an empty inbox says nothing')

  fs.writeFileSync(path.join(inbox, '0001'), 'first "quoted"\nline')
  fs.writeFileSync(path.join(inbox, '0002'), "it's second")
  assert.deepEqual(JSON.parse(run(postTool, 'PostToolUse')), {
    hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: 'first "quoted"\nline\n\nit\'s second' },
  })
  assert.deepEqual(fs.readdirSync(inbox).filter((n) => !n.startsWith('.')), [], 'read once')

  fs.writeFileSync(path.join(inbox, '0003'), 'keep going')
  assert.deepEqual(JSON.parse(run(stop, 'Stop')), { decision: 'block', reason: 'keep going' })
  fs.writeFileSync(path.join(inbox, '0004'), 'with your prompt')
  assert.equal(JSON.parse(run(prompt, 'UserPromptSubmit')).hookSpecificOutput.additionalContext, 'with your prompt')
})

test('buildLaunchCommand — a resumed session gets resumePrompt, never the fresh prompt', () => {
  const spec = { agent: 'claude', systemPrompt: '', prompt: 'the brief', cwd: '/tmp/w', sessionId: 's-1', resume: true }
  const silent = buildLaunchCommand(spec)
  assert.match(silent, /--resume s-1/)
  assert.ok(!silent.includes('the brief'), silent)
  const told = buildLaunchCommand({ ...spec, resumePrompt: 'CI failed' })
  assert.match(told, / -- 'CI failed'; else claude --session-id s-1 /)
  assert.ok(!told.includes('the brief'), told)
})

/** The argv a shell hands `codex` for this launch command. */
function codexArgv(cmd) {
  const probe = `codex() { node -e 'console.log(JSON.stringify(process.argv.slice(1)))' -- "$@"; }; `
  return JSON.parse(execSync(probe + cmd.replace(/\r$/, ''), { encoding: 'utf8', shell: '/bin/sh' }))
}

test('Codex launches carry their identity as session config, not only as exports', { skip: process.platform === 'win32' }, () => {
  const card = codexArgv(buildAgentCommand(
    { ...CODEX_TASK, projectPath: "/Users/dev/it's here", baseBranch: 'main' },
    '',
    { boardCli: BOARD_CLI }
  ))
  assert.ok(card.includes('shell_environment_policy.set.VIBEFLOW_TASK_ID="abcd1234"'))
  assert.ok(card.includes(`shell_environment_policy.set.VIBEFLOW_PROJECT_PATH="/Users/dev/it's here"`))
  assert.ok(card.includes(`shell_environment_policy.set.VIBEFLOW_STORE_DIR="${BOARD_CLI.storeDir}"`))

  const node = codexArgv(buildLaunchCommand({
    agent: 'codex',
    systemPrompt: '',
    prompt: 'verify',
    cwd: '/tmp/wt',
    env: { VIBEFLOW_CANVAS_KEY: 'canvas_n_7d09a9df_2', VIBEFLOW_CLI: undefined },
  }))
  assert.deepEqual(node, ['-c', 'shell_environment_policy.set.VIBEFLOW_CANVAS_KEY="canvas_n_7d09a9df_2"', 'verify'])
})
