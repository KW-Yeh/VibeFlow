// The canvas engine with every dependency faked except git: the checks run on
// a real worktree. Shared by the suites that drive it.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createCanvasEngine } from '../../packages/core/src/canvas-engine.ts'
import { currentNode, defaultCanvasState, nodeSessionKey, parseCanvasKey } from '../../packages/core/src/canvas.ts'
import { roleText } from '../../packages/core/src/roles.ts'
import { cancelInstall, installDependencies } from '../../packages/core/src/worktree-deps.ts'
import { deleteBranch, npmInstallsFor, provisionExistingBranch, provisionWorktree, removeWorktree, runGit } from '../../packages/core/src/git.ts'
import { git, makeRepo, writeFile } from './repo.mjs'

const tick = () => new Promise((r) => setTimeout(r, 0))

export async function harness(t, { templates, withRemote = false } = {}) {
  const { root, projectPath, remotePath, cleanup } = await makeRepo({ withRemote })
  // First of all: a step that is still starting would make the folders below again. Some tests hold one back for good.
  t.after(() => Promise.race([engine.idle(), new Promise((resolve) => setTimeout(resolve, 1500))]))
  t.after(cleanup)
  const store = fs.mkdtempSync(path.join(os.tmpdir(), 'vf-canvas-'))
  t.after(() => fs.rmSync(store, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  let now = 1000
  let state = defaultCanvasState(0)
  if (templates) state.templates.push(...templates)
  const log = { starts: [], killed: [], delivered: [], keys: [], notes: [], tracked: [], scored: [], watching: [], scoreResult: true, pushProblem: null, preflights: [], preflightResult: { ok: true }, boardShift: false, awake: [], opened: [], told: [], cloudPrs: [], cloudAsked: 0 }
  const alive = new Set()
  const activity = new Map()
  const replies = new Map()
  /** Conversations that were never written down: they cannot be resumed. */
  const unwritten = new Set()
  const usage = new Map()
  const watched = new Map()
  const deps = {
    now: () => (now += 10),
    read: () => structuredClone(state),
    mutate: (fn) => (state = fn(structuredClone(state))),
    changed() {},
    notify: (kind, item) => log.notes.push({ kind, id: item.id, waiting: item.waiting?.kind }),
    researchDir: (id) => path.join(store, 'research', id),
    taskDir: (id) => path.join(store, 'tasks', id),
    readText: (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null),
    command: async (spec) => `agent ${JSON.stringify(spec)}`,
    canWrite: async () => true,
    async startSession(key, cwd, command) { log.starts.push({ key, cwd, command }); alive.add(key) },
    async killSession(key) { log.killed.push(key); alive.delete(key) },
    sessionAlive: async (key) => alive.has(key),
    async deliver(key, text) { log.delivered.push({ key, text }) },
    unready: async () => null,
    async pause() {},
    keys: (key, data) => log.keys.push({ key, data }),
    track: (target) => log.tracked.push(target),
    untrack() {},
    activity: (key) => activity.get(key) ?? null,
    conversationExists: (_cwd, sessionId) => !unwritten.has(sessionId),
    transcripts: (key) => [`/transcripts/${key}.jsonl`],
    usage: (key) => usage.get(key),
    lastReply: (key) => replies.get(key),
    provision: async (task) => {
      const workspacePath = path.join(root, 'ws')
      const branch = task.adoptedBranch ?? task.branch
      const made = branch
        ? await provisionExistingBranch(task.projectPath, workspacePath, branch, task.baseBranch ?? 'main')
        : await provisionWorktree(task.projectPath, workspacePath, task.id, task.baseBranch ?? null, null)
      return { branch: made.branch, worktreePath: made.worktreePath, workspacePath, baseBranch: made.baseBranch, dependencies: made.dependencies }
    },
    installDependencies: (task) => installDependencies(task.worktreePath, () => npmInstallsFor(task.projectPath, task.worktreePath)),
    cancelInstall,
    removeWorktree,
    deleteBranch,
    git: runGit,
    prStatus: async () => ({ number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN' }),
    lookUpPr: async (_p, number) => ({ number, url: `https://github.com/o/r/pull/${number}`, title: 'Fix it', branch: 'fix-it', base: 'main', repo: 'o/r', mine: true }),
    async openCloud(target, cwd, prompt, ended) {
      log.opened.push({ target, cwd, prompt, ended })
      const id = `session_${log.opened.length}`
      return { id, url: `https://claude.ai/code/${id}` }
    },
    async tellCloud(session, cwd, text) { log.told.push({ id: session.id, text }) },
    async cloudPr(_task, find) {
      log.cloudAsked += 1
      return log.cloudPrs.find((pr) => ('number' in find ? pr.number === find.number : pr.mark === find.mark)) ?? null
    },
    quotaChanged() {},
    roleText: (role, methods, extra) => roleText(role, methods, extra, path.resolve('packages/core/builtin-roles')),
    pushProblem: async () => log.pushProblem,
    preflight: async (task, commands) => {
      log.preflights.push({ id: task.id, commands })
      return log.preflightResult
    },
    boardShift: () => log.boardShift,
    keepAwake: (on) => log.awake.push(on),
    watcher: {
      // As the real one: it reports one thing and is over.
      start: (key, target, onEvent) => {
        const mine = Symbol(key)
        watched.set(key, mine)
        log.watching.push({ key, target, onEvent: (event) => {
          if (watched.get(key) === mine) watched.delete(key)
          onEvent(event)
        } })
      },
      stop: (key) => watched.delete(key),
      stopAll: () => watched.clear(),
      isWatching: (key) => watched.has(key),
    },
    watchStateFile: (id) => path.join(store, 'tasks', id, 'pr-watch.json'),
    scoreTaste: async (input, transcripts) => {
      log.scored.push({ input, transcripts })
      return log.scoreResult
    },
  }
  const engine = createCanvasEngine(deps)
  const task = (id) => state.tasks.find((x) => x.id === id)
  /** The agent ends its turn; the engine reacts as it would to the tracker. */
  async function turnEnds(key, extra = {}) {
    const a = { state: 'waiting', waitingFor: 'input', at: (now += 10), ...extra }
    activity.set(key, a)
    engine.onActivity(key, a)
    await settle()
  }
  async function settle() {
    for (let round = 0; round < 3; round += 1) {
      for (let i = 0; i < 10; i += 1) await tick()
      await engine.idle()
    }
  }
  function currentKey(id) {
    const run = task(id).runs.at(-1)
    return nodeSessionKey(id, run.seq)
  }
  /** A confirmed task, as if a research produced it. */
  function addTask(id, extra = {}) {
    state.tasks.push({ id, title: `task ${id}`, projectPath, projectName: 'project', after: [], status: 'confirmed', createdAt: 0, runs: [], ...extra })
    fs.mkdirSync(deps.taskDir(id), { recursive: true })
    fs.writeFileSync(path.join(deps.taskDir(id), 'spec.md'), '# spec\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1 works\n')
  }
  /** What the current step owes, every section answered. */
  function filled(key) {
    const parsed = parseCanvasKey(key)
    const node = parsed?.kind === 'node' ? currentNode(task(parsed.taskId)) : null
    return node?.deliverable?.sections.map((s) => `## ${s}\n無\n`).join('') || undefined
  }
  const reporting = { ...engine, report: (key, input) => engine.report(key, { report: filled(key), ...input }) }
  return { engine: reporting, bare: engine, deps, log, state: () => state, task, turnEnds, settle, currentKey, addTask, projectPath, remotePath, root, alive, activity, replies, unwritten, usage, setNow: (at) => (now = at), setState: (s) => (state = s) }
}

export const SMALL = { files: ['src/a.ts', 'test/a.test.ts'], contract: false, data: false, deps: false, reversible: true, checks: [], questions: [] }

export function writeScope(h, researchId, scope = SMALL) {
  fs.writeFileSync(path.join(h.deps.researchDir(researchId), 'scope.json'), JSON.stringify(scope))
}

export const FEATURE_SPEC = '# Export\n| 情境 | 預期 |\n|---|---|\n| a | b |\n## 範圍\n包含：csv\n不包含：xlsx\n## 不能改變的行為\n無\n## 驗收條件\n- AC-1 csv\n'

/** A feature research that has written everything it owes, not reported yet. */
export async function plannedFeature(h, { scope = SMALL, tasks = [{ key: 'a', title: 'export', criteria: ['AC-1'] }] } = {}) {
  const r = await h.engine.createResearch({ title: 'Add export', background: '', projectPath: h.projectPath, agent: 'claude' })
  h.engine.reportKind(r.id, 'feature', '要新增匯出')
  const dir = h.deps.researchDir(r.id)
  fs.writeFileSync(path.join(dir, 'spec.md'), FEATURE_SPEC)
  fs.writeFileSync(path.join(dir, 'plan.md'), '# plan')
  fs.writeFileSync(path.join(dir, 'tasks.json'), JSON.stringify({ tasks }))
  if (scope) writeScope(h, r.id, scope)
  return { id: r.id, key: `canvas_r_${r.id}` }
}

export function loop(id, nodes) {
  return { id, name: id, version: 1, nodes, updatedAt: 0 }
}

export async function commitIn(worktree, file, content, message = 'work') {
  await writeFile(worktree, file, content)
  await git(worktree, 'add', '-A')
  await git(worktree, '-c', 'user.email=a@b.c', '-c', 'user.name=a', '-c', 'commit.gpgsign=false', 'commit', '-m', message)
}
