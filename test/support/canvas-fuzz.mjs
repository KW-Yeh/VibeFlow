/*
 * A seeded fuzzer for the canvas engine. It plays the person, the agents and
 * the world against the real engine, with git, files, time and ids in memory,
 * and checks what must always hold. The same seed plays the same sequence.
 *
 *   node --experimental-strip-types test/support/canvas-fuzz.mjs --seeds 1-500 --steps 60
 *   node --experimental-strip-types test/support/canvas-fuzz.mjs --seeds 42 --shrink --trace
 *
 *   --steps n         operations per sequence (default 60; `10-90` varies it by seed)
 *   --skip a,b        step over findings already known, by their code
 *   --without a,b     leave operations out, by name
 *   --shrink          cut a failing sequence down to what it needs
 *   --trace           print what happened, for one seed
 *   --ops file.json   play a sequence from a file instead of a seed's own
 *
 * Every dependency call is a gate that the driver opens in a random order, so
 * operations overlap the way they do on a slow disk. A finding here is a lead:
 * reproduce it on `harness()` in canvas.mjs before believing it.
 */
import fs from 'node:fs'
import { registerHooks } from 'node:module'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

// ------------------------------------------------------------------- modules

/** The world being played; the stand-ins for git, fs and crypto read it at call time. */
let W = null

const FAKES = {
  git: `const w = () => globalThis.__canvasFuzz()
export const runGit = (cwd, args) => w().io('git', () => w().git(cwd, args))
export const collectWorkingEntries = (cwd) => w().io('git', () => w().dirty(cwd).map((path) => ({ path })))
export const contentIds = (cwd, files) => w().io('git', () => w().contents(cwd, files))
export const readUnsavedWork = (cwd) => w().io('git', () => ({ uncommitted: w().worktree(cwd) ? w().dirty(cwd).length : null, unpushed: 0 })).catch(() => ({ uncommitted: null, unpushed: null }))`,
  fs: `const w = () => globalThis.__canvasFuzz()
const names = ['existsSync', 'mkdirSync', 'writeFileSync', 'readFileSync', 'copyFileSync', 'cpSync']
const fake = Object.fromEntries(names.map((n) => [n, (...a) => w().fs[n](...a)]))
fake.promises = { rm: (dir) => w().io('rm', () => w().fs.rm(dir)) }
export default fake`,
  crypto: `export const randomUUID = () => globalThis.__canvasFuzz().uuid()`,
}
globalThis.__canvasFuzz = () => W

const FAKED = /\/packages\/core\/src\/(canvas[\w-]*|attachments|pipeline-checks)\.ts$/
registerHooks({
  resolve(specifier, context, next) {
    const name = specifier.replace(/^(node:|\.\/)/, '')
    if (FAKED.test(context.parentURL ?? '') && name in FAKES && (name === 'git') === specifier.startsWith('./')) {
      return { url: `canvas-fuzz:${name}`, shortCircuit: true }
    }
    try {
      return next(specifier, context)
    } catch (err) {
      if (/^[./]/.test(specifier) && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context)
      throw err
    }
  },
  load(url, context, next) {
    return url.startsWith('canvas-fuzz:') ? { format: 'module', source: FAKES[url.slice('canvas-fuzz:'.length)], shortCircuit: true } : next(url, context)
  },
})

const core = (file) => import(new URL(`../../packages/core/src/${file}.ts`, import.meta.url).href)
const { createCanvasEngine } = await core('canvas-engine')
const C = await core('canvas')
const { nightTasks, shiftOpen } = await core('canvas-night')
const V = await core('factory-view')
const G = await core('canvas-stages')
const { buildState, buildDetail } = await core('remote/snapshot')
const { createGateway } = await core('remote/gateway')

// -------------------------------------------------------------------- chance

/** mulberry32 */
export function random(seed) {
  let a = seed >>> 0
  const next = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    next,
    int: (n) => Math.floor(next() * n),
    chance: (p) => next() < p,
    pick: (list) => list[Math.floor(next() * list.length)],
    /** One key of `{ key: weight }`. */
    weigh(table) {
      let at = next() * Object.values(table).reduce((a, b) => a + b, 0)
      for (const [key, weight] of Object.entries(table)) if ((at -= weight) < 0) return key
      return Object.keys(table)[0]
    },
  }
}

// --------------------------------------------------------------------- world

const HOME = 'C:\\Users\\someone'
const PROJECT = `${HOME}\\code\\shop`
const STORE = `${HOME}\\AppData\\Roaming\\vibeflow\\canvas`
const WORKSPACE = `${HOME}\\Desktop\\shop`
const norm = (p) => String(p).replace(/\//g, '\\')
const START = new Date(2026, 6, 1, 14).getTime()
const NO_BOARD = { backlog: [], in_progress: [], done: [] }

const coded = (code, message) => Object.assign(new Error(message), { code })
const injected = (what) => Object.assign(new Error(`EIO: ${what} failed at ${STORE}\\x`), { injected: true })

function freeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const child of Object.values(value)) freeze(child)
  }
  return value
}

/** Everything a restart or a copy of the world has to carry. */
function freshData(backend) {
  const state = JSON.parse(JSON.stringify(C.defaultCanvasState(0)))
  const tree = { 'README.md': 'one', 'src/a.ts': 'one', 'test/a.test.ts': 'one' }
  return {
    now: START, uid: 0, sha: 1, prSeq: 0, dialogs: 0, backend, state,
    files: new Map(), dirs: new Set(),
    commits: { c1: { parents: [], tree } }, heads: { main: 'c1' }, remotes: { main: 'c1' },
    worktrees: { [PROJECT]: { branch: 'main', head: 'c1', tree: { ...tree } } },
    sessions: {}, activities: {}, replies: {}, tracking: {}, conversations: {}, watching: {},
    prs: {}, pushProblem: null, preflight: { ok: true }, fail: {}, injected: false, killFailed: {},
    /** Files the person changed while no agent had the step in hand, by task; an agent that touches one takes it over. */
    byHand: {},
    /** Locked files as an agent of another step left them, by task. */
    broken: {},
    /** Tasks each plan made, to see that it happens once. */
    made: {},
    /** Every reading there was, for hearing one late. */
    said: [],
    /** Tasks the person ran again by hand, whatever they waited for. */
    started: {},
  }
}

export class World {
  constructor(data, seed, { trace = false, skip = new Set() } = {}) {
    this.d = data
    this.rng = random(seed)
    this.skip = skip
    this.trace = trace ? [] : null
    this.pending = []
    this.installs = new Map()
    this.events = []
    this.open = 0
    this.violations = []
    this.stats = new Map()
    this.gen = 0
    this.sent = {}
    this.boot()
  }

  count(name, n = 1) { this.stats.set(name, (this.stats.get(name) ?? 0) + n) }
  log(...parts) { this.trace?.push(`${String(this.d.now - START).padStart(9)}  ${parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' ')}`) }
  violation(code, detail = '') {
    if (this.skip.has(code)) return void this.count(`skipped ${code}`)
    this.log('!!', code, detail)
    if (!this.violations.some((v) => v.code === code)) this.violations.push({ code, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) })
  }

  uuid() {
    const n = Math.imul(++this.d.uid, 0x9e3779b1) >>> 0
    return `${n.toString(16).padStart(8, '0')}-0000-4000-8000-${String(this.d.uid).padStart(12, '0')}`
  }

  // ---- gates

  /** A dependency at work: what it does happens when the driver lets it. */
  io(name, effect, due) {
    return new Promise((resolve, reject) => {
      this.pending.push({ name, due, run: () => {
        if (this.fails(name)) return reject(injected(name))
        try {
          resolve(effect?.())
        } catch (err) {
          reject(err)
        }
      } })
    })
  }
  fails(name) {
    if (!this.d.fail[name]) return false
    this.d.fail[name] -= 1
    this.d.injected = true
    this.log('   (injected)', name)
    // Where git cannot say who did what, it is the person's: an agent may get away with something, never the other way round.
    if (name === 'git') {
      this.d.broken = {}
      this.d.gitFailed = true
    }
    return true
  }
  async release(rng = this.rng) {
    const at = rng.int(this.pending.length)
    let i = at
    if (this.pending[at].due !== undefined) i = this.pending.reduce((best, p, j) => (p.due !== undefined && p.due < this.pending[best].due ? j : best), at)
    const [gate] = this.pending.splice(i, 1)
    this.d.now = Math.max(this.d.now + rng.int(20), gate.due ?? 0)
    gate.run()
    await breathe()
  }
  /** The tracker looks now and then, so no two readings are heard in one go. */
  async flushEvents() {
    while (this.events.length) {
      this.hear(this.events.shift())
      await breathe()
    }
  }
  hear({ key, activity }) {
    try {
      this.engine.onActivity(key, structuredClone(activity))
    } catch (err) {
      this.badError('onActivity', err)
    }
  }
  /** Until nothing is under way. */
  async settle(rng = this.rng) {
    for (let i = 0; i < 4000; i += 1) {
      await breathe()
      if (this.events.length) await this.flushEvents()
      else if (this.pending.length) await this.release(rng)
      else return
    }
    this.violation('never-settles', this.pending.slice(0, 5).map((p) => p.name))
  }

  // ---- files

  fs = {
    existsSync: (p) => { const n = norm(p); return this.d.files.has(n) || this.d.dirs.has(n) || Boolean(this.d.worktrees[n]) },
    mkdirSync: (p) => { for (let n = norm(p); n.length > 3 && !this.d.dirs.has(n); n = path.win32.dirname(n)) this.d.dirs.add(n) },
    writeFileSync: (p, text) => {
      if (this.fails('write')) throw injected('write')
      this.d.files.set(norm(p), String(text))
    },
    readFileSync: (p) => this.d.files.get(norm(p)) ?? (() => { throw coded('ENOENT', `ENOENT: ${p}`) })(),
    copyFileSync: (a, b) => this.fs.writeFileSync(b, this.fs.readFileSync(a)),
    cpSync: (a, b) => { for (const [f, text] of [...this.d.files]) if (f.startsWith(`${norm(a)}\\`)) this.fs.writeFileSync(norm(b) + f.slice(norm(a).length), text) },
    rm: (dir) => {
      const n = norm(dir)
      for (const f of [...this.d.files.keys()]) if (f === n || f.startsWith(`${n}\\`)) this.d.files.delete(f)
      for (const f of [...this.d.dirs]) if (f === n || f.startsWith(`${n}\\`)) this.d.dirs.delete(f)
    },
  }
  write(dir, name, text) { this.d.files.set(norm(`${dir}\\${name}`), text) }
  text(dir, name) { return this.d.files.get(norm(`${dir}\\${name}`)) ?? null }

  // ---- git

  worktree(cwd) { return this.d.worktrees[norm(cwd)] }
  needTree(cwd) { return this.worktree(cwd) ?? (() => { throw coded('ENOENT', `spawn git ENOENT: ${cwd}`) })() }
  headOf(w) { return w.branch ? this.d.heads[w.branch] : w.head }
  dirty(cwd) {
    const w = this.needTree(cwd)
    return differ(this.d.commits[this.headOf(w)].tree, w.tree)
  }
  contents(cwd, files) {
    const { tree } = this.needTree(cwd)
    return Object.fromEntries(files.map((f) => [f, tree[f] === undefined ? '' : `blob ${tree[f]}`]))
  }
  ancestors(sha) {
    const seen = new Set()
    const todo = [sha]
    while (todo.length) {
      const at = todo.pop()
      if (!at || seen.has(at)) continue
      seen.add(at)
      todo.push(...this.d.commits[at].parents)
    }
    return seen
  }
  resolve(ref, w) {
    const { heads, remotes, commits } = this.d
    if (ref === 'HEAD') return this.headOf(w)
    const sha = commits[ref] ? ref : heads[ref.replace(/^refs\/heads\//, '')] ?? remotes[ref.replace(/^origin\//, '')]
    return sha ?? (() => { throw coded('128', `fatal: bad revision '${ref}'`) })()
  }
  git(cwd, args) {
    const w = this.needTree(cwd)
    const [cmd, ...rest] = args
    const at = (ref) => this.resolve(ref, w)
    const range = (text) => text.split('..').map((r) => (r === '@{u}' ? this.d.remotes[w.branch] ?? (() => { throw coded('128', 'fatal: no upstream') })() : at(r)))
    const names = (a, b, nul) => differ(a, b).join(nul ? '\0' : '\n')
    if (cmd === 'rev-parse') return `${at(rest.at(-1))}\n`
    if (cmd === 'merge-base' && rest[0] === '--is-ancestor') {
      if (this.ancestors(at(rest[2])).has(at(rest[1]))) return ''
      throw coded('1', 'not an ancestor')
    }
    if (cmd === 'merge-base') {
      const mine = this.ancestors(at(rest[1]))
      return [...this.ancestors(at(rest[0]))].find((c) => mine.has(c)) ?? ''
    }
    if (cmd === 'rev-list' && rest[0] === '--count') {
      const not = rest.indexOf('--not')
      if (not === -1) {
        const [from, to] = range(rest[1])
        const known = this.ancestors(from)
        return String([...this.ancestors(to)].filter((c) => !known.has(c)).length)
      }
      const known = new Set(rest.slice(not + 1).flatMap((r) => (r === '--branches' ? Object.values(this.d.heads) : r === '--remotes' ? Object.values(this.d.remotes) : [at(r)])).flatMap((c) => [...this.ancestors(c)]))
      return String(new Set(rest.slice(1, not).flatMap((r) => [...this.ancestors(at(r))]).filter((c) => !known.has(c))).size)
    }
    if (cmd === 'diff' && rest[0] === '--name-only') {
      const nul = rest.includes('-z')
      const refs = rest.slice(1).filter((r) => r !== '-z' && r !== '--no-renames')
      const cut = refs.indexOf('--')
      const only = cut === -1 ? null : refs.slice(cut + 1)
      const [a, b] = cut === -1 ? refs : refs.slice(0, cut)
      const trees = a.includes('..') ? range(a).map((c) => this.d.commits[c].tree) : b ? [a, b].map((r) => this.d.commits[at(r)].tree) : [this.d.commits[at(a)].tree, w.tree]
      const out = names(trees[0], trees[1], nul)
      return only ? out.split('\n').filter((f) => only.includes(f)).join('\n') : out
    }
    if (cmd === 'diff') return names(...range(rest[0]).map((c) => this.d.commits[c].tree))
    throw new Error(`the fuzzer does not know: git ${args.join(' ')}`)
  }
  commit(cwd) {
    const w = this.worktree(cwd)
    const sha = `c${++this.d.sha}`
    this.d.commits[sha] = { parents: [this.headOf(w)], tree: { ...w.tree } }
    if (w.branch) this.d.heads[w.branch] = sha
    else w.head = sha
  }
  push(cwd) {
    const w = this.worktree(cwd)
    if (w.branch) this.d.remotes[w.branch] = this.headOf(w)
  }
  addWorktree(branch, from) {
    const dir = `${WORKSPACE}\\${branch.replace(/\//g, '-')}`
    if (Object.values(this.d.worktrees).some((w) => w.branch === branch)) throw coded('128', `fatal: '${branch}' is already used by worktree at '${dir}'`)
    this.d.heads[branch] ??= from
    this.d.worktrees[dir] = { branch, head: null, tree: { ...this.d.commits[this.d.heads[branch]].tree } }
    return dir
  }
  dropWorktree(dir) {
    const w = this.worktree(dir)
    if (!w) return
    const lost = this.dirty(dir)
    if (lost.length) this.violation('lost-uncommitted', lost)
    if (!w.branch) {
      const kept = new Set([...Object.values(this.d.heads), ...Object.values(this.d.remotes)].flatMap((c) => [...this.ancestors(c)]))
      if (!kept.has(w.head)) this.violation('lost-commit', w.head)
    }
    delete this.d.worktrees[norm(dir)]
  }
  dropBranch(branch) {
    const { heads, remotes, worktrees } = this.d
    if (!heads[branch] || Object.values(worktrees).some((w) => w.branch === branch)) return
    const mine = heads[branch]
    delete heads[branch]
    const kept = new Set([...Object.values(heads), ...Object.values(remotes)].flatMap((c) => [...this.ancestors(c)]))
    if (!kept.has(mine)) this.violation(this.tasks.some((t) => t.branch === branch && !t.baseSha) ? 'lost-branch (base never read)' : 'lost-branch', branch)
  }

  // ---- the engine

  boot() {
    this.gen += 1
    this.pending = []
    this.installs = new Map()
    this.events = []
    this.open = 0
    this.engine = createCanvasEngine(this.deps())
  }

  deps() {
    const d = () => this.d
    return {
      now: () => d().now,
      read: () => d().state,
      mutate: (fn) => {
        if (this.fails('store')) throw injected('store')
        const next = fn(d().state)
        const { shift, nightOrder, nightMissed, researches, tasks, templates, settings } = next
        const prev = d().state
        // As canvas-store.ts and json-store.ts write and read it back.
        d().state = freeze(JSON.parse(JSON.stringify({ ...prev, researches, tasks, templates, settings, ...(shift ? { shift } : {}), ...(nightOrder ? { nightOrder } : {}), ...(nightMissed !== undefined ? { nightMissed } : {}) })))
        this.watchChange(prev, d().state)
        return next
      },
      changed: () => {},
      notify: (kind, item) => this.log('   notify', kind, item.id, item.waiting?.kind ?? ''),
      researchDir: (id) => `${STORE}\\research\\${id}`,
      taskDir: (id) => `${STORE}\\tasks\\${id}`,
      readText: (file) => d().files.get(norm(file)) ?? null,
      roleText: () => '',
      command: (spec) => {
        if (spec.resume && d().conversations[spec.sessionId] !== norm(spec.cwd)) this.violation(`resumes-nothing (${/調整|補充/.test(spec.resumePrompt) ? 'after an adjustment' : /額度/.test(spec.resumePrompt) ? 'after a usage limit' : /PR/.test(spec.resumePrompt) ? 'PR event' : 'going on'})`, { key: spec.key, agent: spec.agent, sessionId: spec.sessionId })
        return this.io('command', () => JSON.stringify(spec))
      },
      canWrite: () => this.io('canWrite', () => true),
      startSession: (key, cwd, command) => {
        const waiting = this.tasks.find((x) => x.worktreePath === cwd && x.dependencies?.status === 'pending')
        if (waiting) this.violation('starts-before-its-dependencies-are-installed', { id: waiting.id, key })
        const go = () => this.startSession(key, norm(cwd), JSON.parse(command))
        // node-pty spawns at once, tmux when its server answers.
        if (d().backend === 'tmux') return this.io('start', go)
        if (this.fails('start')) return Promise.reject(injected('start'))
        try {
          go()
        } catch (err) {
          return Promise.reject(err)
        }
        return this.io('started')
      },
      killSession: (key) => {
        if (this.fails('kill')) {
          d().killFailed[key] = true
          return Promise.reject(injected('kill'))
        }
        if (d().backend === 'tmux') return this.io('killed', () => this.endSession(key))
        delete d().sessions[key]
        return this.io('killed')
      },
      sessionAlive: (key) => this.io('alive', () => Boolean(d().sessions[key])),
      unready: (key) => this.io('unready', () => (d().sessions[key]?.state === 'dialog' ? '請到終端機處理' : null)),
      deliver: (key, text, still = () => true) => this.io('deliver', () => {
        if (!still()) throw coded('NOT_ALLOWED', 'the sender may no longer send')
        const s = d().sessions[key]
        if (s?.state === 'dialog') throw coded('TARGET_BLOCKED', 'the agent is on a permission dialog; typing could answer it')
        this.log('   deliver', key, text.replace(/\s+/g, ' ').slice(0, 90))
        this.sent[key] = (this.sent[key] ?? 0) + 1
        s?.inbox.push(text)
      }),
      keys: (key, data) => this.keys(key, data),
      track: (target) => {
        d().tracking[target.taskId] = true
        if (d().activities[target.taskId]) this.events.push({ key: target.taskId, activity: d().activities[target.taskId] })
      },
      untrack: (key) => { delete d().tracking[key] },
      activity: (key) => (d().tracking[key] ? d().activities[key] ?? null : null),
      pause: (ms) => this.io('pause', undefined, d().now + ms),
      conversationExists: (cwd, sessionId) => d().conversations[sessionId] === norm(cwd),
      transcripts: (key) => (d().tracking[key] ? [`${HOME}\\.claude\\${key}.jsonl`] : []),
      usage: (key) => (d().tracking[key] ? { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, reasoning: 0 } : undefined),
      lastReply: (key) => (d().tracking[key] ? d().replies[key] : undefined),
      provision: (task) => this.io('provision', () => {
        const pending = C.pendingDeps(this.task(task.id) ?? task, this.tasks)
        if (pending.length && !this.d.started[task.id]) this.violation('starts-before-its-dependency', { id: task.id, waitsFor: pending.map((t) => [t.id, t.status]) })
        if (this.fails('provision')) throw injected('provision')
        const kept = task.adoptedBranch ?? task.branch
        let branch = kept ?? `vf-${task.id}`
        if (!kept) while (d().heads[branch]) branch += 'x'
        const base = task.baseBranch ?? 'main'
        const worktreePath = this.addWorktree(branch, d().remotes[branch] ?? this.resolve(base, this.worktree(PROJECT)))
        return { branch, worktreePath, workspacePath: WORKSPACE, baseBranch: base, dependencies: { status: 'pending' } }
      }),
      installDependencies: (task) => {
        const install = { cancelled: false }
        this.installs.set(task.worktreePath, install)
        return this.io('install', () => ({ status: install.cancelled ? 'cancelled' : 'installed' })).catch((err) => ({ status: 'failed', reason: err.message }))
      },
      cancelInstall: async (dir) => { const install = this.installs.get(dir); if (install) install.cancelled = true },
      // Both are best effort in git.ts: they never throw.
      removeWorktree: (_project, dir) => this.io('removeWorktree', () => this.dropWorktree(dir)).catch(() => {}),
      deleteBranch: (_project, branch) => this.io('deleteBranch', () => this.dropBranch(branch)).catch(() => {}),
      git: (cwd, args) => this.io('git', () => this.git(cwd, args)),
      prStatus: (cwd) => this.io('pr', () => d().prs[this.needTree(cwd).branch] ?? null),
      lookUpPr: (_project, number) => this.io('pr', () => {
        const branch = `pr-${number}`
        d().remotes[branch] ??= 'c1'
        if ((d().prs[branch]?.state ?? 'OPEN') !== 'OPEN') throw coded('PR_NOT_OPEN', `PR #${number} 不是開著的`)
        d().prs[branch] ??= { number, url: `https://github.com/o/shop/pull/${number}`, state: 'OPEN' }
        return { number, url: `https://github.com/o/shop/pull/${number}`, title: `PR ${number}`, branch, base: 'main', repo: 'o/shop', mine: number !== 13 }
      }),
      quotaChanged: () => {},
      pushProblem: () => this.io('gh', () => d().pushProblem),
      preflight: (_task, _commands, signal) => this.io('preflight', () => (signal.aborted ? { ok: false, output: 'stopped' } : d().preflight)),
      boardShift: () => false,
      keepAwake: () => {},
      watcher: {
        start: (key, target, onEvent) => { d().watching[key] = { pr: target.pr, cwd: target.cwd }; (this.watchers ??= {})[key] = onEvent },
        stop: (key) => { delete d().watching[key] },
        stopAll: () => { d().watching = {} },
        isWatching: (key) => Boolean(d().watching[key]),
      },
      watchStateFile: (id) => `${STORE}\\tasks\\${id}\\pr-watch.json`,
      scoreTaste: () => this.io('taste', () => true),
    }
  }

  // ---- sessions

  startSession(key, cwd, spec) {
    const { sessions, state } = this.d
    const about = C.parseCanvasKey(key)
    const task = state.tasks.find((t) => t.id === about.taskId)
    const plan = state.researches.find((r) => r.id === about.id)
    this.sent[key] = (this.sent[key] ?? 0) + 1
    this.log('   start', key, spec.resume ? 'resume' : 'new', (spec.resume ? spec.resumePrompt ?? '' : '').replace(/\s+/g, ' ').slice(0, 60))
    if (about.kind === 'research' ? !plan : !task) this.violation('starts-for-deleted', key)
    if (about.kind === 'node') {
      if (!this.worktree(cwd)) throw coded('ENOENT', `spawn bash ENOENT: ${cwd}`)
      const run = task && C.currentRun(task)
      if (task && run?.seq !== about.seq) this.violation('starts-for-ended-run', { key, status: task.status })
      const other = Object.values(sessions).find((s) => s.cwd === cwd && s.key !== key && !this.d.killFailed[s.key])
      if (other) this.violation('two-agents', [key, other.key])
    }
    // An assessment is started again on purpose when the person adds to it.
    const old = sessions[key]
    if (old && about.kind !== 'adjust' && !['boot', 'idle', 'quota'].includes(old.state)) this.violation('replaces-working-session', { key, state: old.state })
    const said = old?.inbox.map((text) => /<vibeflow from="person">\n([^<]*)/.exec(text)?.[1]).filter(Boolean) ?? []
    if (about.kind !== 'adjust' && said.some((text) => !JSON.stringify(spec).includes(text.trim()))) this.violation('person-text-lost', { key, said })
    sessions[key] = {
      key, cwd, agent: spec.agent, sessionId: spec.sessionId, about, state: 'boot', silent: this.rng.chance(this.calm ? 0 : 0.05), since: this.d.now,
      inbox: !spec.resume || spec.resumePrompt ? [spec.resume ? spec.resumePrompt : spec.prompt] : [], reporting: 0,
    }
  }
  /** The agent's process is gone and the backend says so. */
  endSession(key) {
    if (!this.d.sessions[key]) return
    delete this.d.sessions[key]
    this.log('   exit', key)
    this.background(`sessionEnded ${key}`, () => this.engine.sessionEnded(key))
  }
  /** `soon`: in answer to a key, so after the engine has gone on. */
  emit(s, activity, soon = 0) {
    this.d.now += soon ? 0 : 1 + this.rng.int(50)
    const a = { ...activity, at: Math.max(this.d.now + soon, (this.d.activities[s.key]?.at ?? 0) + 1) }
    this.d.activities[s.key] = a
    this.d.said.push({ key: s.key, activity: a })
    if (this.d.tracking[s.key]) this.events.push({ key: s.key, activity: a })
  }
  begin(s) {
    s.state = 'working'
    s.inbox = []
    if (s.agent === 'claude') this.d.conversations[s.sessionId] = s.cwd
    this.d.now += 200
    this.emit(s, { state: 'working' })
    this.d.now += this.rng.int(60_000)
  }
  endTurn(s, said, background, soon) {
    s.state = 'idle'
    this.d.replies[s.key] = said
    this.log('   turn ends', s.key, said, background ? '(background)' : '')
    this.emit(s, { state: 'waiting', waitingFor: 'input', ...(background ? { background: 1 } : {}) }, soon)
  }
  ask(s, how) {
    s.state = 'dialog'
    const id = `d${++this.d.dialogs}`
    this.emit(s, { state: 'waiting', waitingFor: 'permission', ...(how === 'unknown' ? {} : { request: { id, tool: 'Bash', text: `rm -rf ${s.cwd}`, ...(how === 'long' ? { truncated: true } : {}) } }) })
  }
  keys(key, data) {
    const s = this.d.sessions[key]
    this.log('   keys', key, JSON.stringify(data), s?.state ?? 'gone')
    if (!s) return
    if (s.state === 'boot' && s.silent) {
      if (data === '\x1b') this.endSession(key)
      return
    }
    if (data === '\r' && s.state === 'dialog') {
      s.state = 'working'
      this.emit(s, { state: 'working' }, 40)
    } else if (data === '\x1b' && ['dialog', 'working'].includes(s.state)) {
      this.endTurn(s, this.d.replies[key] ?? '', false, 40)
    }
  }

  // ---- errors

  badError(where, err) {
    if (err?.injected) return
    if (err instanceof TypeError || err instanceof RangeError || err instanceof ReferenceError) this.violation('crash', `${where}: ${err.stack?.split('\n').slice(0, 3).join(' ')}`)
    else if (typeof err?.code !== 'string') this.violation('uncoded-error', `${where}: ${err?.message ?? err}`)
  }
  /** Somebody asks the engine for something and does not wait for the answer. */
  call(what, fn, onDone) {
    const { gen } = this
    this.log('>', what)
    this.open += 1
    const done = (outcome, err) => {
      if (gen !== this.gen) return
      this.open -= 1
      if (err) {
        this.log('   refused', what, err.code ?? err.message)
        this.count(`refused ${err.injected ? 'injected' : err.code}`)
        this.badError(what, err)
      }
      onDone?.(outcome, err)
    }
    try {
      const out = fn()
      if (out?.then) out.then((v) => done(v), (e) => done(undefined, e))
      else done(out)
    } catch (err) {
      done(undefined, err)
    }
  }
  background(what, fn) {
    this.call(what, fn)
  }

  // ---- looking around

  get busy() { return Boolean(this.open || this.pending.length || this.events.length) }
  get plans() { return this.d.state.researches }
  get tasks() { return this.d.state.tasks }
  task(id) { return this.tasks.find((t) => t.id === id) }
  taskDir(id) { return `${STORE}\\tasks\\${id}` }
  /** No agent has a step of this task in hand. */
  unattended(task) {
    const run = C.currentRun(task)
    return !run || Boolean(run.idleAt)
  }
  source() {
    const { d } = this
    return {
      board: NO_BOARD, canvas: d.state, alive: new Set(Object.keys(d.sessions)), home: HOME, projects: [{ path: PROJECT, name: 'shop' }], tasteOf: () => null, now: d.now,
      progress: (key) => (d.tracking[key] && d.activities[key] ? { todos: null, activity: d.activities[key], lastReply: d.replies[key] } : null),
    }
  }
}

const breathe = () => new Promise((resolve) => setImmediate(resolve))
const differ = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((f) => a[f] !== b[f]).sort()

/** A second world in the same state, with an engine of its own that remembers nothing. */
function copyOf(world, seed) {
  const other = new World(structuredClone({ ...world.d, state: null }), seed, { skip: world.skip, trace: Boolean(world.trace) })
  other.d.state = freeze(structuredClone(world.d.state))
  return other
}

// ------------------------------------------------------------- what must hold

World.prototype.watchChange = function watchChange(prev, next) {
  const all = [...next.tasks, ...next.researches].map((x) => x.id)
  if (new Set(all).size !== all.length) this.violation('same-id-twice', all)
  for (const t of next.tasks) {
    const was = prev.tasks.find((x) => x.id === t.id)
    const open = t.runs.filter((r) => !r.endedAt)
    if (open.length > 1 || (open.length && open[0] !== t.runs.at(-1))) this.violation('two-open-runs', { id: t.id, runs: t.runs.map((r) => [r.seq, r.result ?? 'open']) })
    if (t.runs.some((r, i) => i && r.seq <= t.runs[i - 1].seq)) this.violation('seq-not-growing', t.runs.map((r) => r.seq))
    if (!was) continue
    if (was.status !== t.status) this.count(`task ${was.status}→${t.status}${t.waiting ? `(${t.waiting.kind})` : ''}`)
    else if (t.waiting && was.waiting?.kind !== t.waiting.kind) this.count(`task waits again(${t.waiting.kind})`)
    if (was.status === 'done' && t.status !== 'done') this.violation('done-undone', { id: t.id, status: t.status })
    if (was.night && !was.night.afterStep && t.status === 'running' && was.status === 'queued') this.count('night starts a task')
    if (was.status === 'queued' && t.status === 'running' && !was.adjustment && !t.adjustment) this.checkStart(was, prev)
    this.checkBlame(t, was)
    this.checkLocks(t, was)
  }
  for (const r of next.researches) {
    const was = prev.researches.find((x) => x.id === r.id)
    if (was && was.status !== r.status) this.count(`plan ${was.status}→${r.status}${r.waiting ? `(${r.waiting.kind})` : ''}`)
    if (was?.status === 'confirmed' && r.status !== 'confirmed') this.violation('confirmed-plan-reopened', r.status)
    if (r.taskIds && was && JSON.stringify(was.taskIds) !== JSON.stringify(r.taskIds)) {
      this.d.made[r.id] = (this.d.made[r.id] ?? 0) + 1
      if (this.d.made[r.id] > 1) this.violation('plan-confirmed-twice', r.id)
    }
  }
}

/** What may leave the queue. */
World.prototype.checkStart = function checkStart(task, state) {
  const pending = C.pendingDeps(task, state.tasks)
  if (pending.length) this.violation('starts-before-its-dependency', { id: task.id, waitsFor: pending.map((t) => [t.id, t.status]) })
  const { maxRunning } = state.settings
  if (maxRunning !== null && state.tasks.filter(C.holdsSlot).length >= maxRunning) this.violation('over-the-running-limit', { maxRunning })
  if (task.night && !shiftOpen(state)) this.violation('night-task-by-day', task.id)
}

/** What the person changed while no step was at work is never held against one. */
World.prototype.checkBlame = function checkBlame(task, was) {
  const mine = this.d.byHand[task.id]
  if (!mine?.length) return
  const blamed = (files) => (files ?? []).filter((f) => mine.includes(f))
  if (task.waiting?.kind === 'check_failed' && task.waiting !== was.waiting && was.waiting?.at !== task.waiting.at && /唯讀|鎖定|測試以外/.test(task.waiting.reason) && !/沒 commit 的變更/.test(task.waiting.reason) && blamed(task.waiting.files).length) {
    this.violation('blames-the-person', { reason: task.waiting.reason, files: blamed(task.waiting.files) })
  }
  if (task.waiting?.kind === 'check_failed' && was.waiting?.at !== task.waiting.at && /沒 commit 的變更/.test(task.waiting.reason) && task.waiting.files?.length && blamed(task.waiting.files).length === task.waiting.files.length) {
    this.violation('blames-the-person-for-dirt', { reason: task.waiting.reason, files: task.waiting.files })
  }
  const run = task.runs.at(-1)
  if (run?.restore && run.seq !== was.runs.at(-1)?.seq) {
    const files = mine.filter((f) => run.restore.includes(f))
    if (files.length) this.violation('undoes-the-person', files)
  }
}

/** What an agent did to a locked file does not get past the hand-off, whatever happened in between. */
World.prototype.checkLocks = function checkLocks(task, was) {
  const run = was.runs.at(-1)
  const now = run && !run.endedAt && task.runs.find((r) => r.seq === run.seq)
  if (!now?.endedAt || !['done', 'pass', 'fail'].includes(now.result) || run.idleAt) return
  const { tree } = this.worktree(task.worktreePath) ?? {}
  const locked = was.placement.locks.filter((l) => l.nodeId !== run.nodeId).flatMap((l) => l.files)
  const passed = Object.entries(this.d.broken[task.id] ?? {}).filter(([f, text]) => locked.includes(f) && tree?.[f] === text).map(([f]) => f)
  if (passed.length) this.violation('locked-change-passed', { id: task.id, step: run.nodeName, files: passed })
  delete this.d.broken[task.id]
}

/** Nothing is under way: everything has to fit together. */
World.prototype.check = function check() {
  const { d } = this
  const bad = (code, item, extra) => this.violation(code, { id: item.id, status: item.status, waiting: item.waiting?.kind, adjustment: item.adjustment?.status, ...extra })
  if (this.open) this.violation('operation-never-ends', this.open)
  for (const t of d.state.tasks) {
    const run = C.currentRun(t)
    const node = C.currentNode(t)
    const a = t.adjustment
    if ((t.status === 'waiting') !== Boolean(t.waiting)) bad('waiting-mismatch', t)
    if (t.placement && t.parked) bad('placed-and-parked', t)
    if (t.parked && t.status !== 'confirmed' && !a) bad('parked-but-not-stopped', t)
    if (['queued', 'running'].includes(t.status) && !t.placement) bad('no-placement', t)
    if (t.status === 'waiting' && !t.placement && !a) bad('waits-outside-its-flow', t)
    if (t.status === 'confirmed' && t.placement) bad('confirmed-but-placed', t)
    if (t.status === 'done' && (run || a || t.night || t.quotaWait)) bad('done-but-open', t, { run: run?.seq, night: t.night, quota: t.quotaWait })
    if (['confirmed', 'queued'].includes(t.status) && run && !a) bad('open-run-while-not-running', t)
    const place = t.placement ?? t.parked
    const rests = t.status === 'waiting' || t.parked || (t.status === 'running' && C.idleWatch(t))
    if (place && rests && !a && !place.left && t.worktreePath && this.worktree(t.worktreePath)) bad('rest-not-noted', t)
    if (t.status === 'running' && !a && run && !run.idleAt && node?.kind !== 'confirm' && !t.quotaWait && place.left && !d.gitFailed && !d.midway) bad('works-while-noted-as-resting', t)
    if (t.status === 'waiting' && t.placement?.queued && t.waiting && !['deps_stopped', 'preflight', 'adjust'].includes(t.waiting.kind)) bad('waits-as-queued', t, { queued: t.placement.queued })
    if (t.status === 'running' && t.placement?.queued && !a) bad('runs-as-queued', t, { queued: t.placement.queued })
    if (t.night && t.status === 'confirmed' && !a) bad('stopped-but-on-the-night-list', t)
    if (t.night && !t.night.afterStep && t.status === 'running' && !a) bad('runs-while-on-the-night-list', t)
    if (t.quotaWait && !run) bad('quota-without-a-run', t)
    if (t.status === 'running' && !a) {
      if (C.idleWatch(t) || (!run && node?.kind === 'watch_pr')) {
        if (!d.watching[t.id]) bad('pr-not-watched', t)
      } else if (!run) bad('runs-without-a-step', t, { node: node?.kind })
    }
    if (d.watching[t.id] && !((t.status === 'running' || (t.waiting?.kind === 'permission' && run?.idleAt)) && node?.kind === 'watch_pr' && !a)) bad('watches-for-nothing', t, { node: node?.kind })
  }
  for (const id of Object.keys(d.watching)) if (!this.task(id)) this.violation('watches-a-deleted-task', id)
  for (const r of d.state.researches) {
    if ((r.status === 'waiting') !== Boolean(r.waiting)) bad('plan-waiting-mismatch', r)
    if (r.status === 'awaiting_confirm' && !r.proposals?.length) bad('nothing-to-confirm', r)
  }
  for (const s of Object.values(d.sessions)) {
    if (d.killFailed[s.key]) continue
    const { about } = s
    const t = this.task(about.taskId)
    const used = about.kind === 'research' ? this.plans.some((r) => C.researchSessionKey(r) === s.key)
      : about.kind === 'adjust' ? t?.adjustment?.n === about.n : t && C.currentRun(t)?.seq === about.seq
    if (!used) this.violation('orphan-session', { key: s.key, state: s.state, task: t?.status })
  }
  this.checkViews()
}

World.prototype.checkViews = function checkViews() {
  const { state, now } = this.d
  try {
    const lists = V.factoryLists(state)
    for (const item of [...lists.waiting, ...lists.running, ...lists.done]) {
      V.statusLine(item, state.tasks, now, state.researches); V.stepsOf(item, state.templates, state); V.waitedFor(item, now); V.typeLabel(item, state.templates); V.outcomeLine(item)
      const asks = item.kind === 'task' ? V.taskAsk(item.task) : V.planStop(item.plan)
      if (item.kind === 'task' ? item.task.status === 'waiting' : item.plan.status === 'waiting') {
        const silent = (item.task ?? item.plan).waiting?.kind === 'permission'
        if (!asks?.offers.length && !silent) this.violation('waits-with-nothing-offered', item.id)
        if (asks?.offers.length && !silent && !asks.offers.some((o) => o.primary)) this.violation('no-primary-offer', { kind: (item.task ?? item.plan).waiting?.kind, offers: asks.offers.map((o) => o.id) })
      }
      buildDetail(this.source(), item, [])
    }
    const shown = JSON.stringify(buildState(this.source()))
    const leak = /(?<![a-z])[a-z]:(\\\\|\/)+(?!\/)[\w.]+/i.exec(shown.replace(/https?:\/\//g, ''))
    if (leak) this.violation('path-on-the-phone', shown.slice(Math.max(0, leak.index - 60), leak.index + 80))
  } catch (err) {
    this.violation('view-throws', err.stack?.split('\n').slice(0, 3).join(' '))
  }
}

// -------------------------------------------------------------- what is played

const SPEC = (n, note) => `# 規格 ${note}\n| 情境 | 預期 |\n|---|---|\n| a | b |\n## 範圍\n包含：a\n不包含：b\n## 重現步驟\n1. a\n## 實際與預期\n實際 a，預期 b\n## 根因\nsrc/a.ts:3 空值\n所有既有行為不變。測試覆蓋盤點：有。\n## 不能改變的行為\n無\n## 要改什麼\n文案\n## 怎麼驗證\nnpm test\n## 驗收條件\n${Array.from({ length: n }, (_, i) => `- AC-${i + 1}：第 ${i + 1} 條`).join('\n')}\n`
const CONCLUSION = '# 調查\n## 結論\n是快取\n## 證據\nsrc/a.ts:3\n## 排除了哪些可能\n網路\n## 還不確定的部分\n無\n'
const QUESTION = '要用哪一種格式？'
const DONE = '做完了。'

const pickPlan = (w, rng, ok = () => true) => rng.pick(w.plans.filter(ok))
const pickTask = (w, rng, ok = () => true) => rng.pick(w.tasks.filter(ok))
const sessionsOf = (w, ok = () => true) => Object.values(w.d.sessions).filter(ok)

/** What a plan leaves in its folder; `flaw` names what is wrong with it. */
function writePlan(w, id, rng, flaw) {
  const dir = `${STORE}\\research\\${id}`
  const criteria = 1 + rng.int(3)
  const small = !flaw && w.plans.find((r) => r.id === id)?.route === 'quick'
  const count = Math.min(criteria, rng.weigh({ 1: 5, 2: 2, 3: 1 }))
  const tasks = Array.from({ length: count }, (_, i) => ({
    key: 'abc'[i], title: `任務 ${'abc'[i]} ${w.d.uid}`,
    criteria: Array.from({ length: criteria }, (_, c) => c).filter((c) => c % count === i).map((c) => `AC-${c + 1}`),
    ...(i && rng.chance(0.6) ? { after: ['abc'[rng.int(i)]] } : {}),
    ...(rng.chance(0.25) ? { loop: rng.pick([...w.d.state.templates.map((t) => t.id), 'nowhere']) } : {}),
  }))
  if (flaw === 'ring') tasks.forEach((t, i) => { t.after = ['abc'[(i + 1) % count]] })
  if (flaw === 'keys') tasks.forEach((t) => { t.key = 'a' })
  w.write(dir, 'spec.md', SPEC(criteria, w.d.uid))
  w.write(dir, 'plan.md', '# 計畫\n呼叫端：無\n')
  w.write(dir, 'conclusion.md', CONCLUSION)
  w.write(dir, 'tasks.json', flaw === 'json' ? '{"tasks": [' : JSON.stringify({ tasks }))
  w.write(dir, 'scope.json', JSON.stringify({
    files: small ? ['src/a.ts'] : rng.pick([['src/a.ts'], ['src/a.ts', 'test/a.test.ts'], ['src/**']]), contract: false, data: !small && rng.chance(0.2), deps: !small && rng.chance(0.2), reversible: true,
    checks: rng.chance(0.4) ? ['npm test'] : [], questions: rng.chance(0.3) ? [{ question: '編碼？', suggestion: 'UTF-8' }] : [],
  }))
  if (flaw === 'missing') w.d.files.delete(norm(`${dir}\\${rng.pick(['spec.md', 'plan.md', 'tasks.json', 'scope.json'])}`))
}

/** A plan's agent does its job, or does it badly. */
function workOnPlan(w, s, rng, right) {
  const { id } = s.about
  const plan = w.plans.find((r) => r.id === id)
  if (!plan || C.researchSessionKey(plan) !== s.key) return
  if (G.stageOf(plan) !== 'intake') return workOnStage(w, s, plan, rng, right)
  if (G.sizeOf(plan) === 'large' || (!right && !plan.kind && rng.chance(0.25))) {
    const route = G.sizeOf(plan) === 'large' ? 'large' : rng.pick(C.RESEARCH_ROUTES)
    w.count(`agent sizes ${route}`)
    w.call(`agent says route ${route} ${s.key}`, () => w.engine.reportRoute(id, route, { kind: plan.kind ?? 'feature', with: rng.pick([[], ['ux'], ['architect'], ['ux', 'architect']]), reason: '因為' }))
    if (route === 'large' || route === 'clarify') return
  }
  if (!plan.kind || (!right && rng.chance(0.1))) w.call(`agent says kind ${s.key}`, () => w.engine.reportKind(id, right ? 'feature' : rng.weigh({ feature: 5, bug: 3, refactor: 2, investigation: 2 }), '因為'))
  writePlan(w, id, rng, right ? null : rng.weigh({ none: 8, missing: 2, ring: 1, json: 1, keys: 0.3 }))
  if (right || rng.chance(0.75)) reportPlan(w, s)
}
/** One role of a large order, or the analyst. */
function workOnStage(w, s, plan, rng, right) {
  const role = G.stageOf(plan)
  const dir = `${STORE}\\research\\${plan.id}`
  const body = (names) => names.map((n) => `## ${n}\nAC-1\n`).join('')
  const back = G.rolesBefore(plan, role)
  if (!right && back.length && rng.chance(0.15)) {
    w.count('agent sends the plan back')
    return w.call(`agent sends back ${s.key}`, () => w.engine.reportBack(plan.id, rng.pick(back), '缺少失敗情境'))
  }
  for (const { file } of G.givenFiles(plan, role)) {
    const was = w.text(`${dir}\\given`, file)
    if (was !== null) w.write(dir, file, was)
  }
  if (!right && back.length && rng.chance(0.1)) w.write(dir, 'spec.md', '改了別人的檔案')
  const flawed = !right && rng.chance(0.2)
  if (role === 'analyst') w.write(dir, 'brief.md', flawed ? '不完整' : body(G.BRIEF_SECTIONS))
  if (role === 'pm') w.write(dir, 'spec.md', flawed ? '不完整' : SPEC(2, ++w.d.uid))
  if (role === 'ux') w.write(dir, 'ux.md', flawed ? '不完整' : body(G.UX_SECTIONS))
  if (role === 'architect') w.write(dir, 'architecture.md', flawed ? '不完整' : body(G.ARCHITECTURE_SECTIONS))
  if (role === 'po') {
    w.write(dir, 'plan.md', '# 計畫\n呼叫端：無\n')
    const ids = C.criteriaIds(w.text(dir, 'spec.md'))
    const split = ids.length > 1 && rng.chance(0.7)
    if (split) w.write(dir, 'batches.json', JSON.stringify({ batches: ids.map((c, i) => ({ key: `b${i}`, title: `批 ${i}`, after: i && rng.chance(0.8) ? ['b0'] : [], criteria: [c] })) }))
    else w.d.files.delete(norm(`${dir}\\batches.json`))
    w.write(dir, 'tasks.json', flawed ? '[' : JSON.stringify({ tasks: [{ key: 'a', title: `批次 ${++w.d.uid}`, criteria: split ? ids.slice(0, 1) : ids }] }))
    w.write(dir, 'scope.json', JSON.stringify({ files: ['src/a.ts'], contract: false, data: false, deps: false, reversible: true, checks: [], questions: [] }))
  }
  w.count(`agent works as ${role}`)
  if (right || rng.chance(0.8)) reportPlan(w, s)
}
function reportPlan(w, s) {
  s.reporting += 1
  w.call(`agent reports ${s.key}`, () => w.engine.researchDone(s.about.id), () => { if (w.d.sessions[s.key]) w.d.sessions[s.key].reporting -= 1 })
}

function touch(w, s, file) {
  const tree = w.worktree(s.cwd)
  if (!tree) return
  tree.tree[file] = `${s.key} ${++w.d.uid}`;
  (w.d.broken[s.about.taskId] ??= {})[file] = tree.tree[file]
  const mine = w.d.byHand[s.about.taskId]
  if (mine) w.d.byHand[s.about.taskId] = mine.filter((f) => f !== file)
}

function workOnStep(w, s, rng, right) {
  const task = w.task(s.about.taskId)
  const node = task && C.currentNode(task)
  const run = task && C.currentRun(task)
  if (!node || run?.seq !== s.about.seq || !w.worktree(s.cwd)) return
  const locked = new Set(task.placement.locks.flatMap((l) => l.files))
  const file = node.write === 'tests' ? `test/new-${run.seq}.test.ts` : ['src/a.ts', 'src/b.ts', 'src/c.ts'].find((f) => !locked.has(f)) ?? 'src/z.ts'
  const flaw = right ? 'none' : rng.weigh(MOODS[w.mood]?.flaws ?? { none: 8, uncommitted: 2, forbidden: 2, locked: 2, lockfile: 1, idle: 2, fail: 3, bare: 1 })
  // A cooperative agent sees to what the message it was sent asks for.
  if (right) {
    if (node.write !== 'code') for (const f of w.dirty(s.cwd)) if (!(w.d.byHand[task.id] ?? []).includes(f) && w.d.byAgent?.[s.key]?.includes(f)) restore(w, s.cwd, f)
  }
  // Told which locked files to put back, it does that first; a careless one does not.
  if (right || flaw === 'none') putBack(w, s, task, locked)
  if (flaw !== 'idle' && node.write !== 'none') touch(w, s, file)
  const extra = { forbidden: 'src/forbidden.ts', locked: [...locked][0], lockfile: 'package-lock.json' }[flaw]
  if (extra) {
    touch(w, s, extra);
    ((w.d.byAgent ??= {})[s.key] ??= []).push(extra)
  }
  if (w.dirty(s.cwd).length && flaw !== 'uncommitted' && (node.write !== 'none' || rng.chance(0.3))) commitOwn(w, s, task, right || rng.chance(0.7))
  if (node.checks.includes('pushed') && (right || rng.chance(0.85))) w.push(s.cwd)
  if (node.checks.includes('pr_open') && (right || rng.chance(0.85))) {
    const { branch } = w.worktree(s.cwd)
    if (branch) w.d.prs[branch] ??= { number: 100 + ++w.d.prSeq, url: `https://github.com/o/shop/pull/${100 + w.d.prSeq}`, state: 'OPEN' }
  }
  if (right || rng.chance(0.85)) reportStep(w, s, rng, flaw)
}
function putBack(w, s, task, locked) {
  const { tree } = w.worktree(s.cwd)
  const { theirs = {}, handoffSha } = task.placement
  for (const f of locked) {
    if (tree[f] === undefined || tree[f] !== w.d.broken[task.id]?.[f]) continue
    const holds = f in theirs ? theirs[f].replace(/^blob /, '') : w.d.commits[handoffSha]?.tree[f]
    if (holds) tree[f] = holds
    else delete tree[f]
  }
}
/** `git add` of its own files, or of everything, which takes over what the person had left. */
function commitOwn(w, s, task, own) {
  const tree = w.worktree(s.cwd)
  const theirs = (w.d.byHand[task.id] ?? []).filter((f) => w.dirty(s.cwd).includes(f))
  if (!own) w.d.byHand[task.id] = (w.d.byHand[task.id] ?? []).filter((f) => !theirs.includes(f))
  const kept = own ? theirs.map((f) => [f, tree.tree[f]]) : []
  for (const [f] of kept) restore(w, s.cwd, f)
  if (w.dirty(s.cwd).length) w.commit(s.cwd)
  for (const [f, text] of kept) if (text === undefined) delete tree.tree[f]; else tree.tree[f] = text
}
/** Undo a change of the agent's own. */
function restore(w, cwd, file) {
  const tree = w.worktree(cwd)
  const was = w.d.commits[w.headOf(tree)].tree[file]
  if (was === undefined) delete tree.tree[file]
  else tree.tree[file] = was
}
function reportStep(w, s, rng, flaw = 'none') {
  const task = w.task(s.about.taskId)
  const node = task && C.currentNode(task)
  if (!node) return
  const contract = C.criteriaContract(node, w.text(w.taskDir(task.id), 'spec.md'), task.criteria, true)
  const verdict = node.judge ? (flaw === 'fail' ? 'fail' : 'pass') : undefined
  const lines = (contract?.ids ?? []).map((id, i) => `- ${id}: ${verdict === 'fail' && !i ? 'fail' : 'pass'}｜看過了`)
  const text = [...(node.deliverable?.sections ?? []).map((x) => `## ${x}\n無`), ...lines].join('\n')
  w.call(`agent reports ${s.key} ${verdict ?? ''} (${flaw})`, () => w.engine.report(s.key, { ...(verdict ? { verdict } : {}), ...(flaw === 'bare' ? {} : { report: text || '好了' }) }))
}

function workOnAdjusting(w, s, rng, right) {
  const task = w.task(s.about.taskId)
  if (task?.adjustment?.n !== s.about.n) return
  const n = C.criteriaIds(w.text(s.cwd, 'spec.md')).length || 1
  const effect = right ? 'spec' : rng.weigh({ none: 3, spec: 4, separate: 1, flow: 2 })
  const siblings = w.tasks.filter((t) => t.researchId && t.researchId === task.researchId && t.id !== task.id).map((t) => t.title)
  if (right || rng.chance(0.85)) {
    w.write(s.cwd, 'spec.md', SPEC(Math.min(5, n + rng.int(2)), `v ${++w.d.uid}`))
    w.write(s.cwd, 'plan.md', `# 計畫 ${w.d.uid}\n呼叫端：無\n`)
    w.write(s.cwd, 'scope.json', JSON.stringify({ files: ['src/a.ts'], checks: [], questions: [], contract: false, data: false, deps: false, reversible: true }))
    w.write(s.cwd, 'adjust.json', JSON.stringify({ changes: ['改了一條'], keeps: ['原本的'], tests: rng.chance(0.3), affects: rng.chance(0.4) ? siblings : [], ...(effect === 'separate' ? { separate: '另外做這件事' } : {}) }))
  }
  if (right || rng.chance(0.9)) w.call(`agent reports ${s.key} ${effect}`, () => w.engine.adjustDone(s.key, { effect, ...(effect === 'flow' ? { kind: rng.pick(['feature', 'bug', 'refactor']) } : {}) }), (out) => { if (out?.problems.length) { w.log('   ', out.problems); w.count(`adjustment lacks: ${out.problems[0].slice(0, 40)}`) } })
}
const work = (w, s, rng, right) => ({ research: workOnPlan, node: workOnStep, adjust: workOnAdjusting })[s.about.kind](w, s, rng, right)

/** One thing one agent does. */
function agentActs(w, rng) {
  const s = rng.pick(sessionsOf(w, (x) => !x.reporting && !(x.silent && x.state === 'boot')))
  if (!s) return
  if (s.state === 'boot' && !s.inbox.length) s.state = 'idle'
  if (s.state === 'boot' && rng.chance(0.05)) return void (w.count('agent quits at once'), w.endSession(s.key))
  if (['boot', 'idle', 'quota'].includes(s.state)) {
    if (s.inbox.length || rng.chance(0.15)) {
      w.count(s.inbox.length ? 'agent begins' : 'agent wakes by itself')
      w.begin(s)
    }
    return
  }
  if (s.state === 'dialog') return
  const what = rng.weigh({ work: 40, end: 30, ask: 6, exit: 4, quota: 4, late: 4 })
  w.count(`agent ${what}`)
  if (what === 'work') work(w, s, rng, rng.chance(0.55))
  else if (what === 'late') {
    if (s.about.kind === 'research') reportPlan(w, s)
    else if (s.about.kind === 'node') reportStep(w, s, rng)
  } else if (what === 'end') {
    const how = rng.weigh({ done: 6, question: 2, please: 1, empty: 0.5 })
    w.endTurn(s, { done: DONE, question: QUESTION, please: '寫好了，請確認。', empty: '' }[how], rng.chance(0.12))
  } else if (what === 'ask') w.ask(s, rng.weigh({ known: 3, unknown: 1, long: 1 }))
  else if (what === 'exit') w.endSession(s.key)
  else {
    s.state = 'quota'
    w.emit(s, { state: 'waiting', waitingFor: 'quota', resetsAt: w.d.now + 3_600_000 })
  }
}
/** The usual good turn: begin, do it right, end. */
function goodTurn(w, s, rng, right = true) {
  if (s.reporting || (s.silent && s.state === 'boot') || s.state === 'dialog') return false
  if (s.state !== 'working') {
    if (!s.inbox.length) return false
    w.begin(s)
  }
  work(w, s, rng, right)
  s.ending = true
  return true
}
const endGoodTurns = (w) => { for (const s of sessionsOf(w, (x) => x.ending)) { s.ending = false; if (s.state === 'working') w.endTurn(s, DONE) } }

function randomNodes(w, rng) {
  const kinds = Array.from({ length: 1 + rng.int(4) }, () => rng.weigh({ implement: 5, verify: 3, review: 2, reproduce: 2, confirm: 2, open_pr: 2, watch_pr: 2, retro: 1, blank: 1 }))
  const id = `n${++w.d.uid}`
  return [...kinds.map((kind, i) => {
    const judge = ['verify', 'review'].includes(kind)
    return C.makeNode(kind, `${id}-${i}`, rng.chance(0.25) ? 'codex' : 'claude', {
      ...(judge && i && rng.chance(0.8) ? { sendBack: { to: `${id}-${rng.int(i)}`, max: 1 + rng.int(2) } } : {}),
    })
  }), C.makeNode('finish', `${id}-end`)]
}

function choose(offer, rng) {
  if (offer.input?.kind === 'choice') {
    const { options } = offer.input
    return { nodeId: (rng ? rng.pick(options) : options.at(-1))?.value }
  }
  return offer.input?.kind === 'text' ? { note: '照你的建議' } : {}
}

const ACTIONS = ['allow', 'deny', 'retry', 'force', 'stop', 'more', 'back', 'remind', 'treat_done', 'pass', 'start', 'reply', 'go_on', 'fix', 'finish', 'adjust_apply', 'adjust_apply_all', 'adjust_separate', 'adjust_merge', 'adjust_drop', 'adjust_retry']

/** name: [weight, what it does with the world and its own chance] */
export const OPS = {
  agent: [40, agentActs],
  goodTurn: [14, async (w, rng) => {
    const s = rng.pick(sessionsOf(w))
    if (!s || !goodTurn(w, s, rng, w.mood !== 'strict' || rng.chance(0.3))) return
    await w.settle(rng)
    endGoodTurns(w)
  }],
  submit: [5, (w, rng) => {
    if (w.plans.length > 5) return
    const agent = rng.chance(0.2) ? 'codex' : 'claude'
    w.call('submit', () => w.engine.submit({
      text: `匯出月報 ${++w.d.uid}`, projectPath: PROJECT, agent, schedule: rng.chance(0.25) ? 'night' : 'now',
      ...(rng.chance(0.3) ? { kind: rng.pick(C.RESEARCH_KINDS) } : {}), ...(rng.chance(0.3) ? { route: rng.pick(C.RESEARCH_ROUTES) } : {}), ...(rng.chance(0.2) ? { attachments: [{ name: 'a.txt', mime: 'text/plain', dataBase64: 'aGk=' }] } : {}),
    }))
  }],
  adopt: [2, (w, rng) => {
    if (w.tasks.length > 8) return
    const n = 7 + rng.int(3)
    w.call(`submit PR ${n}`, () => w.engine.submit({ text: `https://github.com/o/shop/pull/${n}${rng.chance(0.5) ? ' 把測試修好' : ''}`, projectPath: PROJECT, agent: 'claude' }))
  }],
  /** A task as an old plan left it, so tasks do not all wait for planning. */
  task: [6, (w, rng) => {
    if (w.tasks.length > 8) return
    const id = w.uuid().slice(0, 8)
    const others = w.tasks.map((t) => t.id)
    const template = rng.pick(w.d.state.templates.filter((t) => t.id !== 'builtin:pr'))
    w.write(w.taskDir(id), 'spec.md', SPEC(1 + rng.int(2), id))
    w.d.state = freeze(JSON.parse(JSON.stringify({ ...w.d.state, tasks: [...w.d.state.tasks, {
      id, title: `任務 ${id}`, projectPath: PROJECT, projectName: 'shop', after: others.length && rng.chance(0.3) ? [rng.pick(others)] : [], suggestedLoop: template.id, status: 'confirmed', createdAt: w.d.now, runs: [],
      ...(rng.chance(0.4) ? { kind: 'feature', scope: { files: ['src/a.ts'], questions: [], ...(rng.chance(0.5) ? { checks: ['npm test'] } : {}) }, approval: { by: 'auto', size: 'small', at: 0 } } : {}),
    }] })))
    if (rng.chance(0.85)) w.call(`place ${id} on ${template.id}`, () => w.engine.place(id, template.id))
  }],
  decidePlan: [8, (w, rng) => {
    const plan = pickPlan(w, rng, (r) => r.status === 'waiting') ?? (rng.chance(0.2) ? pickPlan(w, rng) : undefined)
    if (!plan) return
    const offer = rng.pick(V.planStop(plan)?.offers ?? [])
    const action = offer && rng.chance(0.85) ? offer.id : rng.pick(['allow', 'deny', 'reply', 'go_on', 'recheck'])
    w.call(`plan ${plan.id} ${action}`, () => w.engine.decideResearch(plan.id, action, { note: action === 'deny' && rng.chance(0.5) ? undefined : '用 UTF-8', requestId: plan.waiting?.request?.id }))
  }],
  talkToPlan: [3, (w, rng) => {
    const plan = pickPlan(w, rng)
    if (plan) w.call(`talk to plan ${plan.id} (${plan.status})`, () => w.engine.continueResearch(plan.id, rng.chance(0.7) ? '再加一條' : undefined, plan.roles && plan.status === 'awaiting_confirm' && rng.chance(0.5) ? rng.pick(plan.roles) : undefined))
  }],
  recheckPlan: [2, (w, rng) => {
    const plan = pickPlan(w, rng, (r) => r.status !== 'confirmed')
    if (plan) w.call(`recheck plan ${plan.id} (${plan.status})`, () => w.engine.recheckResearch(plan.id))
  }],
  planKind: [2, (w, rng) => {
    const plan = pickPlan(w, rng)
    if (plan) w.call(`plan kind ${plan.id} (${plan.status})`, () => w.engine.setResearchKind(plan.id, rng.pick(C.RESEARCH_KINDS)))
  }],
  batch: [3, (w, rng) => {
    const plan = pickPlan(w, rng, (r) => r.batches?.length && r.status === 'confirmed')
    if (!plan) return
    const [key, action] = [rng.pick(plan.batches).key, rng.pick(['cancel', 'start'])]
    w.count(`batch ${action}`)
    w.call(`batch ${plan.id} ${key} ${action}`, () => w.engine.setBatch(plan.id, key, action))
  }],
  planRoute: [2, (w, rng) => {
    const plan = pickPlan(w, rng)
    if (plan) w.call(`plan route ${plan.id} (${plan.status})`, () => w.engine.setResearchRoute(plan.id, rng.pick(C.RESEARCH_ROUTES)))
  }],
  editPlan: [2, (w, rng) => {
    const plan = pickPlan(w, rng, (r) => r.proposals?.length)
    if (!plan) return
    const list = plan.proposals.filter((p, i) => !i || rng.chance(0.8)).map((p) => ({ ...p, title: rng.chance(0.3) ? '改過的標題' : p.title, after: rng.chance(0.2) ? plan.proposals.map((x) => x.key) : p.after }))
    w.call(`edit plan ${plan.id} (${plan.status})`, () => w.engine.saveProposals(plan.id, list))
  }],
  confirm: [8, (w, rng) => {
    const plan = pickPlan(w, rng, (r) => r.status === 'awaiting_confirm') ?? (rng.chance(0.1) ? pickPlan(w, rng, (r) => r.proposals) : undefined)
    if (plan && w.tasks.length < 12) w.call(`confirm ${plan.id} (${plan.status})`, () => w.engine.confirmResearch(plan.id, plan.proposals ?? [], { start: rng.chance(0.9), schedule: rng.chance(0.25) ? 'night' : 'now' }))
  }],
  deletePlan: [1.5, (w, rng) => {
    const plan = pickPlan(w, rng)
    if (plan) w.call(`delete plan ${plan.id} (${plan.status})`, () => w.engine.deleteResearch(plan.id))
  }],
  decide: [22, (w, rng) => {
    const task = pickTask(w, rng, (t) => t.waiting) ?? (rng.chance(0.2) ? pickTask(w, rng) : undefined)
    if (!task) return
    const offers = V.taskAsk(task)?.offers ?? []
    const offer = rng.chance(0.4) ? offers.find((o) => o.primary) : rng.pick(offers)
    const action = offer && rng.chance(0.92) ? offer.id : rng.pick(ACTIONS)
    // From here on what an agent did to a locked file has been let pass.
    if (action === 'force') delete w.d.broken[task.id]
    w.count(`decide ${task.waiting?.kind ?? 'nothing'}:${action}`)
    w.call(`decide ${task.id} (${task.waiting?.kind}) ${action}`, () => w.engine.decide(task.id, action, { ...(offer ? choose(offer, rng) : { note: '好' }), requestId: task.waiting?.request?.id }))
  }],
  place: [4, (w, rng) => {
    const task = pickTask(w, rng, (t) => t.status === 'confirmed') ?? (rng.chance(0.1) ? pickTask(w, rng) : undefined)
    if (task) w.call(`place ${task.id} (${task.status})`, () => w.engine.place(task.id, rng.chance(0.6) && task.suggestedLoop ? task.suggestedLoop : rng.pick(w.d.state.templates).id))
  }],
  goOn: [5, (w, rng) => {
    const task = pickTask(w, rng, (t) => t.parked) ?? (rng.chance(0.1) ? pickTask(w, rng) : undefined)
    if (task) w.call(`continue ${task.id} (${task.status})`, () => w.engine.continueTask(task.id))
  }],
  stop: [5, (w, rng) => {
    const task = pickTask(w, rng, (t) => t.placement)
    if (task) w.call(`stop ${task.id} (${task.status})`, () => w.engine.stopLoop(task.id))
  }],
  rerun: [3, (w, rng) => {
    // As the drawer offers it: a step at work or waiting, not on the night list.
    const task = pickTask(w, rng, (t) => ['running', 'waiting'].includes(t.status) && !t.night && t.placement && !t.placement.queued)
    if (task) w.d.started[task.id] = true
    if (task) w.call(`rerun ${task.id} (${task.status} ${task.waiting?.kind ?? ''})`, () => w.engine.rerun(task.id))
  }],
  goBack: [3, (w, rng) => {
    const task = pickTask(w, rng, (t) => ['running', 'waiting'].includes(t.status) && !t.night && !t.placement?.queued && V.backTargets(t).length)
    if (task) w.d.started[task.id] = true
    if (task) w.call(`back ${task.id} (${task.status})`, () => w.engine.goBack(task.id, rng.pick(V.backTargets(task)).id, rng.chance(0.5) ? '改一下' : undefined))
  }],
  deleteTask: [3, (w, rng) => {
    const task = pickTask(w, rng, (t) => ['confirmed', 'done'].includes(t.status)) ?? pickTask(w, rng)
    if (task) w.call(`delete ${task.id} (${task.status})`, () => w.engine.deleteTask(task.id))
  }],
  editTask: [2, (w, rng) => {
    const task = pickTask(w, rng, (t) => t.status === 'confirmed') ?? pickTask(w, rng)
    if (task) w.call(`edit ${task.id} (${task.status})`, () => w.engine.editTask(task.id, { ...(rng.chance(0.5) ? { after: w.tasks.filter(() => rng.chance(0.3)).map((t) => t.id) } : { title: '新的標題' }) }))
  }],
  adjust: [6, (w, rng) => {
    const task = pickTask(w, rng, (t) => t.status !== 'done')
    if (task) w.call(`adjust ${task.id} (${task.status} ${task.waiting?.kind ?? ''}${task.adjustment ? ' again' : ''})`, () => w.engine.adjust(task.id, '也要支援 xlsx'))
  }],
  changeFlow: [1.5, (w, rng) => {
    const task = pickTask(w, rng)
    if (task) w.call(`flow ${task.id} (${task.status})`, () => w.engine.changeFlow(task.id, rng.pick(['feature', 'bug', 'refactor'])))
  }],
  basedOn: [0.5, (w, rng) => {
    const task = pickTask(w, rng)
    if (task && w.plans.length < 6) w.call(`based on ${task.id}`, () => w.engine.basedOn(task.id, '再做一張'))
  }],
  look: [1, (w, rng) => {
    const task = pickTask(w, rng)
    if (task) w.call(`versions ${task.id}`, () => w.engine.versions(task.id))
    if (task) w.call(`check PR ${task.id}`, () => w.engine.checkPrNow(task.id))
  }],
  nightAdd: [5, (w, rng) => {
    const task = pickTask(w, rng, (t) => !t.night && t.status !== 'done')
    if (task) w.call(`night add ${task.id} (${task.status})`, () => w.engine.night.add(task.id, rng.chance(0.3) ? rng.pick(w.d.state.templates).id : undefined))
  }],
  nightRemove: [2, (w, rng) => {
    const task = pickTask(w, rng, (t) => t.night)
    if (task) w.call(`night remove ${task.id} (${task.status} ${task.waiting?.kind ?? ''})`, () => w.engine.night.remove(task.id))
  }],
  nightNow: [2, (w, rng) => {
    const task = pickTask(w, rng, (t) => t.night || t.placement?.queued === 'held')
    if (task) w.call(`start now ${task.id} (${task.status})`, () => w.engine.night.startNow(task.id))
  }],
  shift: [4, (w, rng) => {
    const what = rng.weigh({ start: 5, end: 2, order: 1, seen: 1, settings: 2 })
    w.call(`shift ${what}`, () => ({
      start: () => w.engine.night.start(), end: () => w.engine.night.end(), seen: () => w.engine.night.seen(),
      order: () => w.engine.night.order(nightTasks(w.d.state).map((t) => t.id).reverse()),
      settings: () => w.engine.night.settings({ auto: rng.chance(0.5), concurrency: 1 + rng.int(3), ...(rng.chance(0.3) ? { start: '13:00', end: '18:00' } : {}) }),
    })[what]())
  }],
  template: [4, (w, rng) => {
    const t = rng.pick(w.d.state.templates)
    const what = rng.weigh({ create: w.d.state.templates.length < 8 ? 4 : 0, gate: 3, restore: 1, remove: 1, limit: 2, planning: 1 })
    w.call(`template ${what}`, () => ({
      create: () => { const made = w.engine.createTemplate('我的流程'); return w.engine.saveTemplate(made.id, { nodes: randomNodes(w, rng), signals: '要' }) },
      gate: () => w.engine.setGate(t.id, rng.pick(C.PLAN_GATES)),
      restore: () => w.engine.restoreTemplate(t.id),
      remove: () => w.engine.deleteTemplate(t.id),
      limit: () => w.engine.setMaxRunning(rng.pick([1, 2, 5, null])),
      planning: () => w.engine.setPlanning({ agent: rng.pick(['claude', 'codex']) }),
    })[what]())
  }],
  handEdit: [6, (w, rng) => {
    // At work or waiting, the person can do this any time; it is only theirs for sure while no agent has the step in hand.
    if (w.pending.length) return
    const task = pickTask(w, rng, (t) => t.worktreePath && w.worktree(t.worktreePath) && (t.placement ?? t.parked)?.left && !sessionsOf(w, (s) => s.cwd === norm(t.worktreePath) && ['boot', 'working'].includes(s.state)).length)
    if (!task) return
    const tree = w.worktree(task.worktreePath)
    const locked = (task.placement ?? task.parked)?.locks.flatMap((l) => l.files) ?? []
    const what = rng.weigh({ file: 5, commit: 5, detach: 0.7, attach: 1, clean: 2, gone: 0.4 })
    w.log('> by hand', task.id, what)
    w.count(`by hand ${what}`)
    if (what === 'gone') return void delete w.d.worktrees[norm(task.worktreePath)]
    if (what === 'clean') return void (tree.tree = { ...w.d.commits[w.headOf(tree)].tree })
    if (what === 'attach') {
      if (!tree.branch && !w.dirty(task.worktreePath).length && task.branch && w.d.heads[task.branch] && w.ancestors(tree.head).has(w.d.heads[task.branch])) { w.d.heads[task.branch] = tree.head; tree.branch = task.branch }
      return
    }
    if (what === 'detach') { tree.head = w.headOf(tree); tree.branch = null }
    const file = locked.length && rng.chance(0.5) ? rng.pick(locked) : rng.pick(['src/hand.ts', 'test/hand.test.ts', 'src/a.ts'])
    tree.tree[file] = `by hand ${++w.d.uid}`
    // Committing takes over what else lies there.
    const taken = what === 'file' ? [file] : w.dirty(task.worktreePath)
    w.d.byHand[task.id] = [...new Set([...(w.d.byHand[task.id] ?? []), ...taken])]
    for (const f of taken) delete w.d.broken[task.id]?.[f]
    if (what !== 'file') w.commit(task.worktreePath)
  }],
  projectEdit: [1.5, (w, rng) => {
    const { tree } = w.worktree(PROJECT)
    if (rng.chance(0.5)) tree['notes.md'] = `mine ${++w.d.uid}`
    else { delete tree['notes.md']; tree['src/a.ts'] = `two ${++w.d.uid}`; w.commit(PROJECT); w.push(PROJECT) }
  }],
  /** The person deals with a session in its terminal. */
  terminal: [5, (w, rng) => {
    const s = rng.pick(sessionsOf(w, (x) => x.state === 'dialog' || x.silent)) ?? rng.pick(sessionsOf(w))
    if (!s) return
    w.log('> terminal', s.key, s.state)
    if (s.silent && s.state === 'boot') s.silent = false
    else if (s.state === 'dialog') w.keys(s.key, rng.pick(['\r', '\x1b']))
    else if (s.state === 'idle') { s.inbox.push('from the terminal'); w.begin(s) } else if (rng.chance(0.3)) w.endSession(s.key)
    else if (s.state === 'working') w.keys(s.key, '\x1b')
  }],
  pr: [6, (w, rng) => {
    const id = rng.pick(Object.keys(w.d.watching))
    if (!id) return
    const event = rng.weigh({ comments: 4, checks: 3, base: 2, merged: 2, closed: 1, error: 1 })
    prEvent(w, id, event)
  }],
  /** A reading heard twice, or only now. */
  repeatEvent: [3, (w, rng) => {
    const recent = w.d.said.slice(-6)
    // The tracker only ever repeats its latest reading.
    const old = rng.pick(recent.filter((e) => e.activity === w.d.activities[e.key]))
    if (!old) return
    w.log('> heard again', old.key, old.activity)
    w.hear(old)
  }],
  quota: [3, (w, rng) => {
    const wait = rng.pick(w.engine.quotaWaits())
    if (wait) w.call(`quota resets ${wait.taskId}`, () => w.engine.resumeQuota(wait.taskId))
  }],
  clock: [6, (w, rng) => {
    w.d.now += rng.weigh({ 16_000: 5, 100_000: 3, 960_000: 2, 14_400_000: 1 }) * 1
    w.log('> clock')
    w.call('tick', () => w.engine.night.tick())
    w.call('check sessions', () => w.engine.checkSessions())
  }],
  restart: [2.5, (w, rng) => restart(w, rng)],
  fail: [3, (w, rng) => {
    // Failing between two writes of one step leaves it half done, which hides everything else.
    const what = rng.pick(['deliver', 'start', 'provision', 'install', 'git', 'pr', 'gh', 'command', 'rm', 'preflight', 'taste', 'kill', 'removeWorktree', 'store', 'write', 'canWrite', 'alive'])
    w.d.fail[what] = 1 + rng.int(2)
    w.log('> will fail', what, w.d.fail[what])
    w.count(`will fail ${what}`)
  }],
  gh: [1, (w, rng) => { w.d.pushProblem = rng.pick([null, null, C.NO_REMOTE, 'gh 沒有登入']); w.d.preflight = rng.pick([{ ok: true }, { ok: true }, { ok: false, command: 'npm test', output: `failed in ${PROJECT}` }]) }],
}

function prEvent(w, id, event) {
  const watch = w.d.watching[id]
  const heard = w.watchers?.[id]
  if (!watch || !heard) return
  delete w.d.watching[id]
  if (event === 'merged' || event === 'closed') for (const pr of Object.values(w.d.prs)) if (pr.number === watch.pr) pr.state = event.toUpperCase()
  w.log('> PR', id, event)
  w.count(`PR ${event}`)
  heard({ event, pr: watch.pr, ...(event === 'comments' ? { count: 2 } : {}) })
}

async function restart(w, rng) {
  // What the old engine had begun reaches its next gate, which then never opens.
  await breathe()
  const kept = w.d.backend === 'tmux' && rng.chance(0.8)
  w.log('> restart', kept ? 'sessions live' : 'sessions dead', w.pending.length ? `mid-way: ${w.pending.map((p) => p.name)}` : '')
  w.count(`restart ${kept ? 'live' : 'dead'}${w.pending.length ? ' mid-way' : ''}`)
  if (w.pending.length) w.d.midway = true
  w.engine.stopAll()
  if (!kept) w.d.sessions = {}
  for (const s of sessionsOf(w)) s.reporting = 0
  w.d.tracking = {}
  w.d.watching = {}
  w.d.now += 1000
  w.boot()
  w.call('resume', () => w.engine.resume())
}

// ------------------------------------------------------------- how it all ends

/** From here on nothing fails, the agents do their work and the person takes what is offered first. */
async function finishAll(w, rng, limit = 160) {
  w.calm = true
  w.d.fail = {}
  w.d.preflight = { ok: true }
  if (w.d.pushProblem !== C.NO_REMOTE) w.d.pushProblem = null
  const tries = {}
  const left = () => [...w.tasks.filter((t) => t.status !== 'done'), ...w.plans.filter((r) => !['confirmed', 'concluded'].includes(r.status))]
  const quiet = async () => { await w.settle(rng) }
  await quiet()
  for (let i = 0; i < limit && left().length; i += 1) {
    if (w.violations.length) return
    if (i === 10) w.engine.night.end()
    for (const s of sessionsOf(w)) goodTurn(w, s, rng)
    await quiet()
    endGoodTurns(w)
    await quiet()
    for (const item of left()) {
      const task = 'runs' in item ? w.task(item.id) : null
      const plan = task ? null : w.plans.find((r) => r.id === item.id)
      if (!task && !plan) continue
      const ask = task ? V.taskAsk(task) : V.planStop(plan)
      if (ask) {
        const kind = (task ?? plan).waiting.kind
        const offers = ask.offers.filter((o) => o.id !== 'stop')
        const key = V.sessionOf(V.findItem(w.d.state, item.id))
        const n = (tries[`${item.id} ${kind}`] = (tries[`${item.id} ${kind}`] ?? 0) + 1)
        const primary = offers.find((o) => o.primary)
        // Its branch is still out in the folder of a task that finished with work left behind: the person clears that.
        if (kind === 'launch_failed' && task && !task.worktreePath) for (const [dir, tree] of Object.entries(w.d.worktrees)) if (tree.branch === task.adoptedBranch && dir !== PROJECT) delete w.d.worktrees[dir]
        if (kind === 'permission' && !primary) {
          const s = w.d.sessions[key]
          if (s?.silent) s.silent = false
          else if (s?.state === 'dialog') w.keys(key, '\r')
          else if (s?.state === 'idle' && offers.some((o) => o.id === 'deny')) answer(w, task, plan, offers.find((o) => o.id === 'deny'))
          else if (n > 3 && s) { s.inbox.push('go on'); w.begin(s) }
        } else {
          // Three times the same answer: the person tries the next one.
          const offer = n <= 3 && primary ? primary : offers[n % offers.length]
          if (n > 3) w.count(`needs another answer than the first: ${kind}`)
          answer(w, task, plan, offer)
        }
      } else if (plan?.status === 'awaiting_confirm' && !plan.autoPass) w.call(`confirm ${plan.id}`, () => w.engine.confirmResearch(plan.id, C.waitingRing(plan.proposals).length ? plan.proposals.map((p) => ({ ...p, after: [] })) : plan.proposals, { start: true }))
      else if (task?.status === 'confirmed' && !task.adjustment) {
        const loop = w.d.state.templates.some((t) => t.id === task.suggestedLoop) ? task.suggestedLoop : 'builtin:feature'
        w.call(`go on ${task.id}`, () => (task.parked ? w.engine.continueTask(task.id) : w.engine.place(task.id, loop)))
      } else if (task?.status === 'queued' && !task.adjustment && ((task.night && !task.night.afterStep) || task.placement.queued === 'held')) w.call(`start now ${task.id}`, () => w.engine.night.startNow(task.id))
      else if (task && C.idleWatch(task) && w.d.watching[task.id]) prEvent(w, task.id, 'merged')
      await quiet()
    }
    for (const { taskId } of w.engine.quotaWaits()) w.call('quota resets', () => w.engine.resumeQuota(taskId))
    await quiet()
    w.d.now += i % 6 === 5 ? 960_000 : 16_000
    w.call('check sessions', () => w.engine.checkSessions())
    await quiet()
    w.check()
  }
  for (const order of w.plans.filter((r) => r.status === 'confirmed' && r.batches)) {
    const views = G.batchViews(order, w.d.state)
    w.count(`order ends: ${views.map((v) => v.state).join(' ')}`)
    const held = views.find((v) => v.state === 'waiting' && !v.waitsFor.length)
    if (held && !w.violations.length) w.violation('batch-never-opened', held.batch)
  }
  const stuck = left()
  if (stuck.length && !w.violations.length) {
    const s = stuck.map((x) => `${x.runs ? 'task' : 'plan'} ${x.id} ${x.status} ${x.waiting?.kind ?? ''} ${x.placement?.queued ?? ''} ${x.adjustment ? `adjusting:${x.adjustment.status}` : ''} ${x.runs ? C.currentNode(x)?.kind ?? '' : ''} session:${w.d.sessions[V.sessionOf(V.findItem(w.d.state, x.id))]?.state ?? 'none'}`)
    w.violation('stuck', s)
  }
}
function answer(w, task, plan, offer) {
  if (!offer) return
  if (offer.id === 'force') delete w.d.broken[task.id]
  const key = V.sessionOf(V.findItem(w.d.state, (task ?? plan).id))
  // Told that a dialog is open, the person goes and answers it.
  const refused = (_out, err) => { if (err?.code === 'NOT_READY' && w.d.sessions[key]?.state === 'dialog') w.keys(key, '\r') }
  if (task) w.call(`decide ${task.id} (${task.waiting.kind}) ${offer.id}`, () => w.engine.decide(task.id, offer.id, { ...choose(offer), requestId: task.waiting.request?.id }), refused)
  else w.call(`plan ${plan.id} (${plan.waiting.kind}) ${offer.id}`, () => w.engine.decideResearch(plan.id, offer.id, { ...choose(offer), requestId: plan.waiting.request?.id }), refused)
}

/** Nobody does anything, and the agents never get anywhere: VibeFlow has to give up by itself. */
async function leaveAlone(w, rng) {
  w.calm = true
  w.d.fail = {}
  const mode = rng.pick(['says done', 'reports nothing done', 'quits', 'says nothing'])
  w.log('== left alone:', mode)
  await w.settle(rng)
  w.sent = {}
  let rounds = 0
  for (let still = 0; rounds < 120 && still < 3; rounds += 1) {
    const before = JSON.stringify(w.sent)
    for (const s of sessionsOf(w)) {
      if (s.reporting || s.silent || s.state === 'dialog') continue
      if (s.state !== 'working') {
        if (!s.inbox.length) continue
        w.begin(s)
      }
      if (mode === 'quits') w.endSession(s.key)
      else {
        if (mode === 'reports nothing done' && s.about.kind === 'node') reportStep(w, s, rng)
        w.endTurn(s, mode === 'says nothing' ? '' : DONE)
      }
    }
    await w.settle(rng)
    w.d.now += 960_000
    w.call('tick', () => w.engine.night.tick())
    w.call('check sessions', () => w.engine.checkSessions())
    await w.settle(rng)
    still = JSON.stringify(w.sent) === before ? still + 1 : 0
  }
  const most = Object.entries(w.sent).sort((a, b) => b[1] - a[1])[0]
  if (rounds >= 120 || (most && most[1] > 8)) w.violation('never-gives-up', { mode, rounds, most })
}

/** Every answer the page and the phone offer is taken. */
async function tryOffers(world, rng) {
  const asked = [...world.tasks.filter((t) => V.taskAsk(t)), ...world.plans.filter((r) => V.planStop(r) || (r.status === 'awaiting_confirm' && !r.autoPass))]
  for (const item of asked.filter(() => rng.chance(0.5)).slice(0, 3)) {
    const task = 'runs' in item
    const ask = task ? V.taskAsk(item) : V.planStop(item)
    const refused = (err, how) => {
      // Its session may have ended since, or a dialog may have come up in it; anything else should not have been offered.
      if (err && !err.injected && err.code !== 'NOT_READY') world.violation('offer-refused', { how, status: item.status, kind: item.waiting?.kind, code: err.code, message: err.message })
    }
    for (const offer of ask?.offers ?? []) {
      const w = (W = copyOf(world, rng.int(1e9)))
      w.d.fail = {}
      w.calm = true
      const pick = offer.input?.kind === 'choice' ? offer.input.options.map((o) => o.value) : [null]
      if (!pick.length) continue
      const nodeId = rng.pick(pick)
      const opts = { ...(offer.input?.kind === 'text' ? { note: '好' } : {}), ...(nodeId ? { nodeId } : {}), requestId: item.waiting?.request?.id }
      w.call(`offer ${item.id} (${item.waiting.kind}) ${offer.id} ${nodeId ?? ''}`, () => (task ? w.engine.decide(item.id, offer.id, opts) : w.engine.decideResearch(item.id, offer.id, opts)), (_o, err) => refused(err?.code === 'STALE_PROMPT' || err?.code === 'TARGET_BLOCKED' ? null : err, `${offer.id} ${nodeId ?? ''}`))
      await w.settle(rng)
      w.check()
      merge(world, w)
    }
    const shown = buildState(world.source()).items[`${task ? 'task' : 'plan'}:${item.id}`]
    for (const action of shown?.ask?.actions.filter((a) => !a.local) ?? []) {
      if (action.input?.kind === 'choice' && !action.input.options.length) continue
      const w = (W = copyOf(world, rng.int(1e9)))
      w.d.fail = {}
      w.calm = true
      const gateway = createGateway({
        source: async () => w.source(), decide: (...a) => w.engine.decide(...a), decidePlan: (...a) => w.engine.decideResearch(...a),
        confirmPlan: async (id, schedule) => { await w.engine.confirmResearch(id, w.plans.find((r) => r.id === id).proposals, { start: true, schedule }) },
      })
      const value = action.input?.kind === 'choice' ? rng.pick(action.input.options)?.value : action.input ? '好' : undefined
      w.call(`phone ${item.id} ${action.id}`, () => gateway.run({ name: 'act', item: shown.key, ask: shown.ask.id, action: action.id, ...(value ? { value } : {}) }), (out) => {
        if (out?.outcome.state === 'failed' && !['STALE_PROMPT', 'BLOCKED'].includes(out.outcome.error.code) && !/互相等待|終端機處理/.test(out.outcome.error.message)) world.violation('phone-offer-refused', { action: action.id, kind: item.waiting?.kind, ...out.outcome.error })
      })
      await w.settle(rng)
      merge(world, w)
    }
  }
  W = world
}
function merge(world, w) {
  for (const v of w.violations) if (!world.violations.some((x) => x.code === v.code)) world.violations.push(v)
  if (w.violations.length) world.trace?.push('-- in a copy', ...(w.trace ?? []))
  for (const [k, n] of w.stats) world.count(k, n)
}

// -------------------------------------------------------------------- playing

const NAMES = Object.keys(OPS)

/** What a sequence leans to, so that the far ends are reached too. `flaws` says how the agents fail. */
const MOODS = {
  even: {},
  night: { nightAdd: 4, shift: 3, clock: 2, task: 2 },
  strict: { goodTurn: 8, agent: 0.5, task: 2, decide: 2, rest: 0.4, flaws: { none: 6, fail: 12, forbidden: 1 } },
  deep: { goodTurn: 5, agent: 0.5, task: 1.5, pr: 2, rest: 0.4 },
  change: { goodTurn: 4, adjust: 4, changeFlow: 4, task: 1.5, decide: 1.5, rest: 0.5 },
}
const moodOf = (seed) => Object.keys(MOODS)[Math.floor(seed / 2) % 5]

/** The seed's own sequence: names, each with the chance it plays with. */
export function sequence(seed, steps, without = new Set()) {
  const rng = random(seed)
  const mood = MOODS[moodOf(seed)]
  const table = Object.fromEntries(NAMES.filter((n) => !without.has(n)).map((n) => [n, OPS[n][0] * (mood[n] ?? mood.rest ?? 1)]))
  return Array.from({ length: steps }, () => [rng.weigh(table), Math.floor(rng.next() * 2 ** 32)])
}

const errors = []
console.error = (first, ...rest) => {
  if (first === '[canvas]') errors.push(rest[0])
}
process.on('unhandledRejection', (err) => W?.violation('unhandled-rejection', err?.stack?.split('\n').slice(0, 4).join(' ') ?? String(err)))

/** A few of the things under way get on with it. */
async function someWay(w, rng) {
  for (let n = rng.int(12); n > 0; n -= 1) {
    if (w.events.length && rng.chance(0.5)) await w.flushEvents()
    else if (w.pending.length) await w.release(rng)
  }
}

export async function play(seed, ops, opts = {}) {
  const w = (W = new World(freshData(seed % 2 ? 'pty' : 'tmux'), seed, opts))
  w.mood = moodOf(seed)
  errors.length = 0
  const quiet = async (rng) => {
    await w.settle(rng)
    if (w.d.injected) {
      // Something failed half-way: what is left lying is picked up at the clock's next look.
      const { fail } = w.d
      w.d.fail = {}
      w.call('check sessions', () => w.engine.checkSessions())
      await w.settle(rng)
      w.d.fail = fail
    }
    w.check()
    for (const err of errors.splice(0)) {
      if (!err?.injected && !w.d.injected) w.violation('console-error', err?.stack?.split('\n').slice(0, 4).join(' '))
      else if (err instanceof TypeError) w.violation('crash', err.stack.split('\n').slice(0, 3).join(' '))
    }
    w.d.injected = false
  }
  for (const [name, r] of ops) {
    const rng = random(r)
    w.rng = rng
    w.count(`op ${name}`)
    await OPS[name][1](w, rng)
    await breathe()
    const pace = rng.next()
    if (pace < 0.6) await quiet(rng)
    else if (pace < 0.92) await someWay(w, rng)
    if (w.violations.length) return w
  }
  const rng = random(seed ^ 0x5bd1e995)
  w.rng = rng
  await quiet(rng)
  w.d.fail = {}
  if (!w.violations.length && !opts.short) await tryOffers(w, rng)
  if (!w.violations.length && !opts.short) {
    const alone = (W = copyOf(w, seed))
    await leaveAlone(alone, rng)
    merge(w, alone)
    W = w
  }
  if (!w.violations.length) {
    w.log('== everybody cooperates')
    await finishAll(w, rng)
    if (!w.violations.length) await quiet(rng)
  }
  return w
}

/** Leave operations out while the same thing still goes wrong. */
export async function shrink(seed, ops, code, opts) {
  const fails = async (list) => (await play(seed, list, { ...opts, trace: false })).violations.some((v) => v.code === code)
  let best = ops
  for (let size = Math.ceil(best.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
    for (let at = 0; at < best.length;) {
      const less = [...best.slice(0, at), ...best.slice(at + size)]
      if (await fails(less)) best = less
      else at += size
    }
  }
  return best
}

async function main(argv) {
  const arg = (name, fallback) => { const i = argv.indexOf(`--${name}`); return i === -1 ? fallback : argv[i + 1] ?? true }
  const has = (name) => argv.includes(`--${name}`)
  const span = (text) => { const [a, b = a] = String(text).split('-').map(Number); return [a, b] }
  const set = (text) => new Set(text ? String(text).split(',') : [])
  const [from, to] = span(arg('seeds', '1-200'))
  const [short, long] = span(arg('steps', '60'))
  const opts = { skip: set(arg('skip')), trace: has('trace') }
  const found = new Map()
  const stats = new Map()
  const began = performance.now()
  let steps = 0
  for (let seed = from; seed <= to; seed += 1) {
    let ops = arg('ops') ? JSON.parse(fs.readFileSync(arg('ops'), 'utf8')) : sequence(seed, short + (seed % (long - short + 1)), set(arg('without')))
    let w = await play(seed, ops, opts)
    steps += ops.length
    for (const [k, n] of w.stats) stats.set(k, (stats.get(k) ?? 0) + n)
    const [first] = w.violations
    if (!first) continue
    if (!found.has(first.code)) {
      if (has('shrink')) {
        ops = await shrink(seed, ops, first.code, opts)
        w = await play(seed, ops, { ...opts, trace: true })
      }
      console.log(`\nseed ${seed}: ${first.code}  ${(w.violations[0] ?? first).detail}`)
      if (has('shrink')) console.log(`  ops: ${JSON.stringify(ops)}`)
      if (w.trace) console.log(w.trace.map((l) => `  ${l}`).join('\n'))
    }
    found.set(first.code, [...(found.get(first.code) ?? []), seed])
  }
  const n = to - from + 1
  console.log(`\n${n} sequences, ${steps} operations, ${Math.round(performance.now() - began)} ms`)
  for (const [code, seeds] of [...found].sort((a, b) => b[1].length - a[1].length)) console.log(`  ${code}: ${seeds.length} (${seeds.slice(0, 8).join(', ')}${seeds.length > 8 ? ', …' : ''})`)
  if (has('stats')) for (const [k, v] of [...stats].sort()) console.log(`    ${k}: ${v}`)
  process.exitCode = found.size ? 1 : 0
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main(process.argv.slice(2))
