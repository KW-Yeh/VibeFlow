/*
 * The habitat's sessions, handlers and theme files (docs/features/agent-habitat).
 * An agent and a theme's designer are both a `Resident`: one folder, one
 * conversation, one session key. Everything outside comes in as `HabitatDeps`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import {
  BUILTIN_THEMES, directRoomId, HABITAT_LIMITS, habitatAgentKey, habitatDesignerKey,
  type HabitatAgent, type HabitatCli, type HabitatSnapshot, type HabitatStatus, type HabitatThemeEntry,
} from './habitat'
import { checkTheme, LOOK_KEYS, THEME_LIMITS, type HabitatTheme, type Look, type ThemeProblem } from './habitat-theme'
import {
  agentFirstPrompt, agentSystemPrompt, designerFirstPrompt, designerSystemPrompt, isPass, NEW_MEMORY, problemsText, themeGuide,
} from './habitat-prompts'
import { createRooms } from './habitat-rooms'
import { agentDir, habitatExists, keptThemePath, mutateHabitat, readHabitat, removeFolder, sharedDir, sharedRoot, themeDir, writeWhole } from './habitat-store'
import { endsOnQuestion } from './canvas'
import { isAgentEffort, type AgentEffort } from './effort'
import type { LaunchSpec } from './launch'
import { frameMessage } from './mailbox'
import type { Activity, TaskProgress } from './progress'
import type { ProgressTarget } from './progress-tracker'

const THEME_FILE = 'theme.json'
const SETTLE_MS = 200
/** An agent that shows nothing this long after it starts is on a dialog only its terminal shows. */
const SILENT_MS = 60_000
const EXIT_MS = 300
const LINE_MAX = 160
const TEXT_MAX = 20_000

export interface HabitatDeps {
  now(): number
  enabled(): boolean
  builtins: Record<(typeof BUILTIN_THEMES)[number], HabitatTheme>
  changed(snapshot: HabitatSnapshot): void
  command(key: string, spec: LaunchSpec): Promise<string>
  startSession(key: string, cwd: string, command: string): Promise<void>
  killSession(key: string): Promise<void>
  runningKeys(): Promise<string[]>
  isAlive(key: string): Promise<boolean>
  /** Hands text to a running agent through the mailbox; `still` as in DeliverOptions. */
  deliver(key: string, text: string, still: () => boolean): Promise<void>
  /** Why a message would not be read now, in the person's words; null = it would. */
  unready(key: string): Promise<string | null>
  conversationExists(cwd: string, sessionId: string): boolean
  track(target: ProgressTarget): void
  untrack(key: string): void
  progress(key: string): TaskProgress | null
  /** How long a resumed conversation takes until it reads what is typed. */
  settleMs: number
}

/** What it is told, or what makes it: `fresh` = it starts without the conversation it had. */
type Said = string | ((fresh: boolean) => string)

interface Resident {
  key: string
  cwd: string
  cli: HabitatCli
  model?: string
  effort?: string
  sessionId?: string
  startedAt?: number
  systemPrompt: string
  firstPrompt(said?: string): string
  readDirs: string[]
  /** The one file it may write without asking, whatever the permission mode. */
  ownFile: string
  /** And a folder where it may write any, made when it is not there. */
  ownDir?: string
  keep(patch: { sessionId?: string; startedAt: number }): void
}

interface LoadedTheme {
  good: HabitatTheme | null
  problems: ThemeProblem[]
  revision: number
  /** The file as last read; null = there was none, undefined = not read yet. */
  text: string | null | undefined
  watcher: fs.FSWatcher | null
  timer?: ReturnType<typeof setTimeout>
}

function fail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code })
}
const invalid = (message: string): never => fail('INVALID_REQUEST', message)

function record(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(`${name} must be an object`)
  return value as Record<string, unknown>
}

function text(value: unknown, name: string, max: number, min = 0): string {
  if (typeof value !== 'string') invalid(`${name} must be a string`)
  const trimmed = (value as string).trim()
  if (trimmed.length < min) invalid(`${name} must not be empty`)
  if (trimmed.length > max) invalid(`${name} must be at most ${max} characters`)
  return trimmed
}

const line = (value: unknown, name: string, max: number, min = 0): string => text(value, name, max, min).replace(/\s+/g, ' ')

function agentChoice(p: Record<string, unknown>): { agentCli: HabitatCli; model?: string; effort?: AgentEffort } {
  const { agentCli, model, effort } = p
  if (agentCli !== 'claude' && agentCli !== 'codex') invalid('agentCli must be claude or codex')
  const blank = (v: unknown) => v === undefined || v === null || v === ''
  // It goes into a shell command as it is.
  if (!blank(model) && (typeof model !== 'string' || !/^[A-Za-z0-9][\w.:/@[\]-]{0,99}$/.test(model))) invalid('invalid model')
  if (!blank(effort) && !isAgentEffort(effort)) invalid('invalid effort')
  return {
    agentCli: agentCli as HabitatCli,
    ...(blank(model) ? {} : { model: model as string }),
    ...(blank(effort) ? {} : { effort: effort as AgentEffort }),
  }
}

/** An absolute path as Claude's permission rules write it: `//` in front, and C:\\x as /c/x. */
const rulePath = (dir: string): string => `/${dir.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`)}`

/** One line for a label: a question is asked at the end, anything else is told at the start. */
function oneLine(said: string, end: boolean): string {
  const lines = said.split('\n').map((l) => l.replace(/^[\s#>*-]+/, '').replace(/\*\*|`/g, '').trim()).filter(Boolean)
  const chosen = (end ? lines.at(-1) : lines[0]) ?? ''
  return chosen.length > LINE_MAX ? `${chosen.slice(0, LINE_MAX)}…` : chosen
}

/** JSON a person or an agent can edit: what fits on a line stays on one. */
function formatJson(value: unknown, indent = ''): string {
  const flat = JSON.stringify(value)
  if (typeof value !== 'object' || value === null || flat.length + indent.length <= 140) return flat
  const inner = `${indent}  `
  const [open, close, items] = Array.isArray(value)
    ? ['[', ']', value.map((item) => inner + formatJson(item, inner))]
    : ['{', '}', Object.entries(value).filter(([, v]) => v !== undefined).map(([key, v]) => `${inner}${JSON.stringify(key)}: ${formatJson(v, inner)}`)]
  return `${open}\n${(items as string[]).join(',\n')}\n${indent}${close}`
}

export function parseThemeText(source: string): { theme: HabitatTheme | null; problems: ThemeProblem[] } {
  if (Buffer.byteLength(source) > THEME_LIMITS.bytes) return { theme: null, problems: [{ path: '(root)', message: `the file is over ${THEME_LIMITS.bytes} bytes` }] }
  let value: unknown
  try {
    value = JSON.parse(source)
  } catch (err) {
    return { theme: null, problems: [{ path: '(root)', message: `is not JSON: ${(err as Error).message.slice(0, 200)}` }] }
  }
  return checkTheme(value)
}

/** A file's text; null when there is none. One too big to be a theme is not read to its end. */
function readThemeText(file: string): string | null {
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile()) return null
    return stat.size > THEME_LIMITS.bytes ? ' '.repeat(THEME_LIMITS.bytes + 1) : fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

export function createHabitat(deps: HabitatDeps) {
  const running = new Set<string>()
  const readings = new Map<string, TaskProgress>()
  /** Sessions started with something to do, by when; one that only came back is idle until told. */
  const launched = new Map<string, { at: number; busy: boolean }>()
  const queues = new Map<string, Promise<unknown>>()
  const themes = new Map<string, LoadedTheme>()
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let closed = false
  let sent = ''
  let sending = false

  /** One thing at a time for each resident: a stop waits for the start before it. */
  function guarded<T>(key: string, job: () => Promise<T>): Promise<T> {
    const run = (queues.get(key) ?? Promise.resolve()).catch(() => {}).then(job)
    queues.set(key, run)
    void run.catch(() => {}).finally(() => {
      if (queues.get(key) === run) queues.delete(key)
    })
    return run
  }

  function later(ms: number, job: () => void): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (!closed) job()
    }, ms)
    timer.unref?.()
    timers.add(timer)
    return timer
  }

  // ---------------------------------------------------------------- residents

  const findAgent = (id: unknown) => readHabitat().agents.find((a) => a.id === id)
  const findOwnTheme = (id: unknown) => readHabitat().themes.find((t) => t.id === id)

  function requireAgent(id: unknown): HabitatAgent {
    return findAgent(id) ?? fail('UNKNOWN_AGENT', '找不到這個 agent')
  }

  function requireOwnTheme(id: unknown) {
    if (isBuiltin(id)) fail('BUILTIN_THEME', '內建主題不能修改或刪除')
    return findOwnTheme(id) ?? fail('UNKNOWN_THEME', '找不到這個主題')
  }

  function agentResident(agent: HabitatAgent): Resident {
    return {
      key: habitatAgentKey(agent.id),
      cwd: agentDir(agent.id),
      cli: agent.agentCli, model: agent.model, effort: agent.effort, sessionId: agent.sessionId, startedAt: agent.startedAt,
      systemPrompt: agentSystemPrompt(agent, sharedDir(directRoomId(agent.id))),
      firstPrompt: agentFirstPrompt,
      readDirs: [sharedRoot(), ...(agent.projectPath ? [agent.projectPath] : [])],
      ownFile: 'MEMORY.md',
      ownDir: sharedRoot(),
      keep: (patch) => mutateHabitat((s) => ({ agents: s.agents.map((a) => (a.id === agent.id ? { ...a, ...patch } : a)) })),
    }
  }

  function designerResident(own: ReturnType<typeof requireOwnTheme>): Resident {
    return {
      key: habitatDesignerKey(own.id),
      cwd: themeDir(own.id),
      cli: own.agentCli, model: own.model, effort: own.effort, sessionId: own.sessionId, startedAt: own.startedAt,
      systemPrompt: designerSystemPrompt(loaded(own.id).good?.name ?? own.id),
      firstPrompt: designerFirstPrompt,
      readDirs: [],
      ownFile: THEME_FILE,
      keep: (patch) => mutateHabitat((s) => ({ themes: s.themes.map((t) => (t.id === own.id ? { ...t, ...patch } : t)) })),
    }
  }

  function residents(): Resident[] {
    const s = readHabitat()
    return [...s.agents.map(agentResident), ...s.themes.map(designerResident)]
  }

  const residentOf = (key: string) => residents().find((r) => r.key === key)

  // ---------------------------------------------------------------- sessions

  /**
   * A conversation that came back still shows how its last session ended. Until
   * something newer is read, what counts is whether it was given anything to do.
   */
  function current(key: string, startedAt: number | undefined, p: TaskProgress | null | undefined): Activity | null {
    if (!p) return null
    const start = launched.get(key)
    if ((p.activity.at ?? 0) >= (start?.at ?? startedAt ?? 0)) return p.activity
    return start?.busy ? { state: 'working' } : { state: 'waiting', waitingFor: 'input' }
  }

  function statusOf(key: string, startedAt: number | undefined): { status: HabitatStatus; line?: string } {
    if (!running.has(key)) return { status: 'asleep' }
    const p = readings.get(key)
    const activity = current(key, startedAt, p)
    if (!p || !activity) {
      const since = launched.get(key)?.at ?? startedAt ?? 0
      return deps.now() - since < SILENT_MS ? { status: 'working' } : { status: 'waiting', line: '還沒有動靜，請打開終端機看看' }
    }
    const reply = isPass(p.lastReply ?? '') ? undefined : p.lastReply?.trim()
    const said = (end: boolean) => (reply ? { line: oneLine(reply, end) } : {})
    if (activity.state === 'working') return { status: 'working', ...said(false) }
    if (activity.state === 'unknown') return { status: 'idle', ...said(false) }
    if (activity.waitingFor === 'permission') {
      const asks = activity.question ?? (activity.request ? `${activity.request.tool}: ${activity.request.text}` : '等你在終端機確認')
      return { status: 'waiting', line: oneLine(asks, false) }
    }
    if (activity.waitingFor === 'quota') return { status: 'waiting', line: '用量額度已滿，重置後再叫它' }
    // What it asks in a room is for the others there too.
    if (reply && endsOnQuestion(reply) && !rooms.spokenTo(agentOf(key)?.id ?? '', p.lastPrompt)) return { status: 'waiting', ...said(true) }
    return { status: activity.background ? 'working' : 'idle', ...said(false) }
  }

  function follow(r: Resident, since: number | undefined): void {
    deps.untrack(r.key)
    readings.delete(r.key)
    deps.track({ taskId: r.key, agent: r.cli, worktreePath: r.cwd, sessionId: r.cli === 'claude' ? r.sessionId : undefined, since })
  }

  function forget(key: string): void {
    running.delete(key)
    readings.delete(key)
    launched.delete(key)
    deps.untrack(key)
    const agent = agentOf(key)
    if (agent) rooms.gone(agent.id)
  }

  async function launch(r: Resident, tells?: Said): Promise<void> {
    if (r.ownDir) fs.mkdirSync(r.ownDir, { recursive: true })
    for (const dir of r.readDirs) if (!fs.existsSync(dir)) fail('NO_PROJECT', `找不到專案資料夾 ${dir}，請先在設定裡改掉`)
    fs.mkdirSync(r.cwd, { recursive: true })
    // Codex has no conversation to return to: it starts from what its folder says.
    const sessionId = r.cli === 'claude' ? r.sessionId ?? randomUUID() : undefined
    const resume = Boolean(sessionId && r.sessionId && deps.conversationExists(r.cwd, sessionId))
    const said = typeof tells === 'function' ? tells(!resume) : tells
    const command = await deps.command(r.key, {
      agent: r.cli,
      model: r.model,
      effort: r.effort as AgentEffort | undefined,
      systemPrompt: r.systemPrompt,
      prompt: r.firstPrompt(said),
      cwd: r.cwd,
      sessionId,
      resume,
      ...(said ? { resumePrompt: said } : {}),
      readDirs: r.readDirs,
      allowedTools: [`./${r.ownFile}`, ...(r.ownDir ? [`${rulePath(r.ownDir)}/**`] : [])].flatMap((where) => [`Edit(${where})`, `Write(${where})`]),
      codexSandbox: 'workspace-write',
    })
    const at = deps.now()
    launched.set(r.key, { at, busy: !resume || Boolean(said) })
    running.add(r.key)
    try {
      await deps.startSession(r.key, r.cwd, command)
    } catch (err) {
      forget(r.key)
      throw err
    }
    const patch = { ...(sessionId ? { sessionId } : {}), startedAt: at }
    r.keep(patch)
    follow({ ...r, ...patch }, at)
    later(SILENT_MS + 100, () => {
      rooms.tick()
      changed()
    })
    changed()
  }

  function requireEnabled(): void {
    if (!deps.enabled()) fail('HABITAT_OFF', 'Agent 棲地沒有打開，請到「設定 › 實驗功能」打開')
  }

  /** `find` is asked in turn: it may have been deleted or changed while this waited. */
  async function wake(key: string, find: () => Resident): Promise<void> {
    await guarded(key, async () => {
      const r = find()
      if (!(await deps.isAlive(key))) await launch(r)
    })
  }

  async function tell(key: string, find: () => Resident, said: Said, heard?: () => void): Promise<void> {
    const started = await guarded(key, async () => {
      const r = find()
      if (!(await deps.isAlive(key))) {
        heard?.()
        await launch(r, said)
        return true
      }
      const since = launched.get(key)?.at ?? 0
      // Woken a moment ago: give it time to come up.
      while (deps.now() < since + deps.settleMs || (!deps.progress(key) && deps.now() < since + 3 * deps.settleMs)) {
        await new Promise((resolve) => setTimeout(resolve, 200))
      }
      // Typed without a sign of life it could answer the dialog that a new folder opens with.
      if (!deps.progress(key)) fail('NOT_READY', '它還在啟動，等它有回應再說；一直沒有動靜就打開終端機看看')
      const why = await deps.unready(key)
      if (why) fail('NOT_READY', why)
      return false
    })
    // Out of its turn: it may wait for the person to stop typing, and a stop must not wait for that.
    if (started) return
    await deps.deliver(key, typeof said === 'function' ? said(false) : said, () => running.has(key))
    heard?.()
  }

  async function end(key: string): Promise<void> {
    await deps.killSession(key)
    forget(key)
  }

  const stop = (key: string) => guarded(key, async () => {
    await end(key)
    changed()
  })

  /** A session's client went away: with the session, or only the client. */
  function clientGone(key: string): void {
    later(EXIT_MS, () => {
      void guarded(key, async () => {
        if (!running.has(key) || (await deps.isAlive(key))) return
        forget(key)
        changed()
      }).catch(() => {})
    })
  }

  // ---------------------------------------------------------------- rooms

  const agentOf = (key: string) => readHabitat().agents.find((a) => habitatAgentKey(a.id) === key)

  const rooms = createRooms({
    now: deps.now,
    enabled: deps.enabled,
    later,
    settleMs: Math.min(deps.settleMs, 1000),
    changed,
    state(id) {
      const key = habitatAgentKey(id)
      const agent = findAgent(id)
      if (!running.has(key) || !agent) return 'ready'
      const activity = current(key, agent.startedAt, readings.get(key))
      if (!activity) return statusOf(key, agent.startedAt).status === 'waiting' ? 'blocked' : 'busy'
      if (activity.state === 'working') return 'busy'
      return activity.waitingFor === 'permission' || activity.waitingFor === 'quota' ? 'blocked' : 'ready'
    },
    tell: (id, said) => tell(habitatAgentKey(id), () => agentResident(requireAgent(id)), said),
    reading(id, again) {
      const key = habitatAgentKey(id)
      const p = (again ? deps.progress(key) : null) ?? readings.get(key)
      return p && running.has(key) ? { ...p, activity: current(key, findAgent(id)?.startedAt, p) } : null
    },
  })

  // ---------------------------------------------------------------- themes

  const isBuiltin = (id: unknown): id is (typeof BUILTIN_THEMES)[number] => (BUILTIN_THEMES as readonly unknown[]).includes(id)
  const isTheme = (id: unknown): id is string => isBuiltin(id) || Boolean(findOwnTheme(id))

  function requireTheme(id: unknown): string {
    return isTheme(id) ? id : fail('UNKNOWN_THEME', '找不到這個主題')
  }

  function loaded(id: string): LoadedTheme {
    const known = themes.get(id)
    if (known) return known
    const kept = readThemeText(keptThemePath(id))
    const good = kept === null ? null : parseThemeText(kept).theme
    // From the clock, so a page that outlives this host still sees a higher one next time.
    const entry: LoadedTheme = { good, problems: [], revision: deps.now(), text: good ? kept : undefined, watcher: null }
    themes.set(id, entry)
    readFile(id, entry)
    watch(id, entry)
    return entry
  }

  function readFile(id: string, entry: LoadedTheme): void {
    const source = readThemeText(path.join(themeDir(id), THEME_FILE))
    if (source === entry.text) return
    const { theme, problems } = source === null ? { theme: null, problems: [{ path: THEME_FILE, message: 'is missing' }] } : parseThemeText(source)
    entry.text = source
    entry.problems = problems
    if (theme) {
      entry.good = theme
      entry.revision += 1
      writeWhole(keptThemePath(id), source!)
    }
    // Not for a folder that is gone: writing would bring it back.
    if (fs.existsSync(themeDir(id))) writeWhole(path.join(themeDir(id), 'PROBLEMS.md'), problemsText(problems, new Date(deps.now())))
  }

  function reread(id: string): void {
    const entry = themes.get(id)
    if (!entry || !findOwnTheme(id)) return
    try {
      readFile(id, entry)
    } catch (err) {
      console.error('[habitat]', err)
    }
    changed()
  }

  function watch(id: string, entry: LoadedTheme): void {
    try {
      // The folder, not the file: an editor that saves by renaming replaces the file.
      entry.watcher = fs.watch(themeDir(id), (_event, name) => {
        if (name !== null && name !== THEME_FILE) return
        if (entry.timer) clearTimeout(entry.timer)
        entry.timer = later(SETTLE_MS, () => reread(id))
      })
      entry.watcher.on('error', () => entry.watcher?.close())
      entry.watcher.unref?.()
    } catch {
      // No folder, or a file system without events: check() reads it on the clock.
    }
  }

  function dropTheme(id: string): void {
    const entry = themes.get(id)
    entry?.watcher?.close()
    if (entry?.timer) clearTimeout(entry.timer)
    themes.delete(id)
    removeFolder(themeDir(id))
    removeFolder(keptThemePath(id))
  }

  const drawable = (id: string): HabitatTheme | null => (isBuiltin(id) ? deps.builtins[id] : loaded(id).good)

  // ---------------------------------------------------------------- what a frontend sees

  function snapshot(): HabitatSnapshot {
    const s = readHabitat()
    return {
      agents: s.agents.map((a) => ({ ...a, ...statusOf(habitatAgentKey(a.id), a.startedAt) })),
      themes: [
        ...BUILTIN_THEMES.map((id): HabitatThemeEntry => ({
          id, name: deps.builtins[id].name, description: deps.builtins[id].description, builtin: true, revision: 1, problems: [],
        })),
        ...s.themes.map((t): HabitatThemeEntry => {
          const { good, revision, problems } = loaded(t.id)
          return {
            id: t.id, name: good?.name ?? '無法顯示的主題', description: good?.description ?? '', builtin: false, revision, problems,
            designer: {
              agentCli: t.agentCli, ...(t.model ? { model: t.model } : {}), ...(t.effort ? { effort: t.effort } : {}),
              status: statusOf(habitatDesignerKey(t.id), t.startedAt).status,
            },
          }
        }),
      ],
      rooms: rooms.entries(),
      activeTheme: isTheme(s.activeTheme) ? s.activeTheme : 'farm',
      looks: s.looks,
    }
  }

  /** Changes made in one go are told once, and never from inside the reading that found them. */
  function changed(): void {
    if (closed || sending) return
    sending = true
    queueMicrotask(() => {
      sending = false
      if (closed) return
      try {
        const next = snapshot()
        const json = JSON.stringify(next)
        if (json === sent) return
        sent = json
        deps.changed(next)
      } catch (err) {
        console.error('[habitat]', err)
      }
    })
  }

  // ---------------------------------------------------------------- handlers

  function agentInput(value: unknown): Omit<HabitatAgent, 'id' | 'createdAt' | 'updatedAt'> {
    const p = record(value, 'draft')
    const L = HABITAT_LIMITS
    const color = p.color
    if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) invalid('color must be like #a1b2c3')
    const t = record(p.temperament, 'temperament')
    const level = (key: string): number => {
      const v = t[key]
      if (typeof v !== 'number' || !(v >= 0 && v <= 100)) invalid(`temperament.${key} must be 0 to 100`)
      return Math.round(v as number)
    }
    if (!Array.isArray(p.strengths) || p.strengths.length > L.strengths) invalid(`strengths must be a list of at most ${L.strengths}`)
    const strengths = [...new Set((p.strengths as unknown[]).map((s) => line(s, 'strength', L.strength)).filter(Boolean))]
    const characters: Record<string, string> = {}
    for (const [themeId, name] of Object.entries(record(p.characters, 'characters'))) {
      if (typeof name !== 'string' || !/^[A-Za-z][\w-]{0,39}$/.test(name)) invalid('characters must name characters')
      // One chosen in a theme that was deleted meanwhile is no reason to refuse the rest.
      if (isTheme(themeId)) characters[themeId] = name as string
    }
    let projectPath: string | undefined
    if (p.projectPath !== undefined && p.projectPath !== null && p.projectPath !== '') {
      projectPath = text(p.projectPath, 'projectPath', 4096)
      if (!path.isAbsolute(projectPath) || !fs.statSync(projectPath, { throwIfNoEntry: false })?.isDirectory()) invalid('projectPath must be an existing absolute directory')
    }
    return {
      name: line(p.name, 'name', L.name, 1),
      color: (color as string).toLowerCase(),
      personality: text(p.personality, 'personality', L.personality),
      temperament: { energy: level('energy'), warmth: level('warmth'), rigor: level('rigor') },
      strengths,
      instructions: text(p.instructions, 'instructions', L.instructions),
      characters,
      ...agentChoice(p),
      ...(projectPath ? { projectPath } : {}),
    }
  }

  function saveAgent(draft: unknown): { id: string } {
    const input = agentInput(draft)
    const { id: given } = draft as { id?: unknown }
    const now = deps.now()
    if (given !== undefined) {
      const { id, createdAt, sessionId, startedAt } = requireAgent(given)
      const next: HabitatAgent = { id, ...input, createdAt, updatedAt: now, ...(sessionId ? { sessionId } : {}), ...(startedAt ? { startedAt } : {}) }
      mutateHabitat((s) => ({ agents: s.agents.map((a) => (a.id === id ? next : a)) }))
      changed()
      return { id }
    }
    if (readHabitat().agents.length >= HABITAT_LIMITS.agents) fail('TOO_MANY', `最多 ${HABITAT_LIMITS.agents} 個 agent`)
    const id = randomUUID().slice(0, 8)
    writeWhole(path.join(agentDir(id), 'MEMORY.md'), NEW_MEMORY)
    mutateHabitat((s) => ({ agents: [...s.agents, { id, ...input, createdAt: now, updatedAt: now }] }))
    changed()
    return { id }
  }

  const memoryFile = (id: unknown) => path.join(agentDir(requireAgent(id).id), 'MEMORY.md')

  function readMemory(id: unknown): string {
    const file = memoryFile(id)
    try {
      return fs.readFileSync(file, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return ''
      throw err
    }
  }

  function writeMemory(payload: unknown): void {
    const p = record(payload, 'payload')
    const file = memoryFile(p.id)
    if (typeof p.text !== 'string') invalid('text must be a string')
    if ((p.text as string).length > HABITAT_LIMITS.memory) invalid(`記憶最多 ${HABITAT_LIMITS.memory} 字`)
    writeWhole(file, p.text as string)
  }

  function lookInput(value: unknown): Partial<Look> {
    const p = record(value, 'look')
    const look: Partial<Look> = {}
    for (const [key, v] of Object.entries(p)) {
      if (!(LOOK_KEYS as readonly string[]).includes(key)) invalid(`unknown look ${key.slice(0, 40)}`)
      if (typeof v !== 'number' || !(v >= 0 && v <= 1)) invalid(`look.${key} must be 0 to 1`)
      look[key as keyof Look] = v as number
    }
    return look
  }

  const briefFile = (id: string) => path.join(themeDir(id), 'BRIEF.md')

  /** What the person asked for, for a designer that has no conversation to go back to. */
  const noteBrief = (id: string, said: string) => fs.appendFileSync(briefFile(id), `\n## ${new Date(deps.now()).toISOString()}\n\n${said}\n`)

  async function createTheme(payload: unknown): Promise<{ id: string }> {
    requireEnabled()
    const p = record(payload, 'payload')
    const name = line(p.name, 'name', HABITAT_LIMITS.name, 1)
    const brief = text(p.brief, 'brief', HABITAT_LIMITS.brief, 1)
    const choice = agentChoice(p)
    const base = drawable(requireTheme(p.base)) ?? fail('UNKNOWN_THEME', '底稿目前無法使用，請換一個')
    if (readHabitat().themes.length >= HABITAT_LIMITS.themes) fail('TOO_MANY', `最多 ${HABITAT_LIMITS.themes} 個自己的主題`)
    const id = randomUUID().slice(0, 8)
    const source = `${formatJson({ ...base, name, description: '' })}\n`
    const key = habitatDesignerKey(id)
    try {
      writeWhole(path.join(themeDir(id), THEME_FILE), source)
      writeWhole(keptThemePath(id), source)
      writeWhole(briefFile(id), `# 使用者的要求\n`)
      mutateHabitat((s) => ({ themes: [...s.themes, { id, createdAt: deps.now(), ...choice }] }))
      await tell(key, () => designerFor(id), frameMessage('person', brief), () => noteBrief(id, brief))
    } catch (err) {
      // The page has no id to try again with, so nothing of it stays.
      await end(key).catch(() => {})
      mutateHabitat((s) => ({ themes: s.themes.filter((t) => t.id !== id) }))
      dropTheme(id)
      changed()
      throw err
    }
    return { id }
  }

  /** The guide follows this version of VibeFlow, not the one that made the theme. */
  function designerFor(id: string): Resident {
    const own = requireOwnTheme(id)
    writeWhole(path.join(themeDir(id), 'GUIDE.md'), themeGuide())
    return designerResident(own)
  }

  async function deleteAgent(value: unknown): Promise<void> {
    const { id } = requireAgent(value)
    const key = habitatAgentKey(id)
    await guarded(key, async () => {
      await end(key)
      removeFolder(agentDir(id))
      mutateHabitat((s) => ({ agents: s.agents.filter((a) => a.id !== id) }))
      rooms.forget(id)
      changed()
    })
  }

  async function deleteTheme(value: unknown): Promise<void> {
    const { id } = requireOwnTheme(value)
    const key = habitatDesignerKey(id)
    const without = <T>(map: Record<string, T>) => Object.fromEntries(Object.entries(map).filter(([k]) => k !== id))
    await guarded(key, async () => {
      await end(key)
      dropTheme(id)
      mutateHabitat((s) => ({
        themes: s.themes.filter((t) => t.id !== id),
        looks: without(s.looks),
        agents: s.agents.map((a) => (Object.hasOwn(a.characters, id) ? { ...a, characters: without(a.characters) } : a)),
        ...(s.activeTheme === id ? { activeTheme: 'farm' } : {}),
      }))
      changed()
    })
  }

  function message(payload: unknown): { id: unknown; said: string } {
    const p = record(payload, 'payload')
    return { id: p.id, said: text(p.text, 'text', TEXT_MAX, 1) }
  }

  const handlers = {
    'habitat:state': async () => {
      await ready
      return snapshot()
    },
    'habitat:agent:save': (draft: unknown) => saveAgent(draft),
    'habitat:agent:delete': (id: unknown) => deleteAgent(id),
    'habitat:agent:start': async (id: unknown) => {
      requireEnabled()
      const agent = requireAgent(id)
      await wake(habitatAgentKey(agent.id), () => agentResident(requireAgent(id)))
    },
    'habitat:agent:stop': (id: unknown) => stop(habitatAgentKey(requireAgent(id).id)),
    'habitat:agent:tell': async (payload: unknown) => {
      requireEnabled()
      const { id, said } = message(payload)
      const agent = requireAgent(id)
      await tell(habitatAgentKey(agent.id), () => agentResident(requireAgent(id)), frameMessage('person', said))
    },
    'habitat:room:save': (payload: unknown) => {
      const p = record(payload, 'payload')
      const name = line(p.name, 'name', HABITAT_LIMITS.name, 1)
      if (!Array.isArray(p.members) || p.members.length > HABITAT_LIMITS.agents) invalid('members must be a list of agents')
      const members = [...new Set((p.members as unknown[]).map((id) => requireAgent(id).id))]
      if (p.id === undefined && readHabitat().rooms.length >= HABITAT_LIMITS.rooms) fail('TOO_MANY', `最多 ${HABITAT_LIMITS.rooms} 個聊天室`)
      return rooms.save(p.id, name, members)
    },
    'habitat:room:delete': (id: unknown) => rooms.remove(id),
    'habitat:room:read': (id: unknown) => rooms.read(id),
    'habitat:room:post': (payload: unknown) => {
      requireEnabled()
      const { id, said } = message(payload)
      const { rounds } = payload as { rounds?: unknown }
      if (!Number.isInteger(rounds) || (rounds as number) < 1 || (rounds as number) > HABITAT_LIMITS.rounds) invalid(`rounds must be 1 to ${HABITAT_LIMITS.rounds}`)
      rooms.post(id, said, rounds as number)
    },
    'habitat:room:files': (id: unknown) => rooms.files(id),
    'habitat:room:file:read': (payload: unknown) => {
      const p = record(payload, 'payload')
      return rooms.readFile(p.id, p.name)
    },
    'habitat:room:file:add': (payload: unknown) => {
      const p = record(payload, 'payload')
      if (typeof p.dataBase64 !== 'string') invalid('dataBase64 must be a string')
      return rooms.addFile(p.id, p.name, Buffer.from(p.dataBase64 as string, 'base64'))
    },
    'habitat:room:file:delete': (payload: unknown) => {
      const p = record(payload, 'payload')
      rooms.deleteFile(p.id, p.name)
    },
    'habitat:room:stop': (id: unknown) => rooms.stop(id),
    'habitat:memory:read': (id: unknown) => readMemory(id),
    'habitat:memory:write': (payload: unknown) => writeMemory(payload),
    'habitat:theme:read': (id: unknown) => {
      if (!isTheme(id)) return null
      const theme = drawable(id)
      return theme && { theme, revision: isBuiltin(id) ? 1 : loaded(id).revision }
    },
    'habitat:theme:select': (value: unknown) => {
      const id = requireTheme(value)
      mutateHabitat(() => ({ activeTheme: id }))
      changed()
    },
    'habitat:theme:create': (payload: unknown) => createTheme(payload),
    'habitat:theme:tell': async (payload: unknown) => {
      requireEnabled()
      const { id: value, said } = message(payload)
      const { id } = requireOwnTheme(value)
      await tell(habitatDesignerKey(id), () => designerFor(id), frameMessage('person', said), () => noteBrief(id, said))
    },
    'habitat:theme:stop': (id: unknown) => stop(habitatDesignerKey(requireOwnTheme(id).id)),
    'habitat:theme:delete': (id: unknown) => deleteTheme(id),
    'habitat:look:set': (payload: unknown) => {
      const p = record(payload, 'payload')
      const id = requireTheme(p.themeId)
      const look = p.look === null ? {} : lookInput(p.look)
      mutateHabitat((s) => {
        const { [id]: _old, ...rest } = s.looks
        return { looks: Object.keys(look).length ? { ...rest, [id]: look } : rest }
      })
      changed()
    },
  }

  /** Sessions a host before this one left running are followed again. */
  async function resume(): Promise<void> {
    if (!habitatExists()) return
    const alive = new Set(await deps.runningKeys())
    if (closed) return
    for (const r of residents()) {
      if (!alive.has(r.key) || running.has(r.key)) continue
      running.add(r.key)
      follow(r, r.startedAt)
    }
    changed()
  }

  const ready = Promise.resolve().then(resume).catch((err: unknown) => console.error('[habitat]', err))

  return {
    handlers,
    knowsKey: (key: string) => Boolean(residentOf(key)),
    sessionCwd: (key: string) => residentOf(key)?.cwd ?? null,
    stop,
    clientGone,
    onProgress(key: string, p: TaskProgress): void {
      if (!running.has(key)) return
      readings.set(key, p)
      const agent = agentOf(key)
      if (agent) rooms.heard(agent.id)
      changed()
    },
    /** What the mailbox goes by: never how an earlier session ended. */
    activity: (key: string): Activity | null => current(key, residentOf(key)?.startedAt, deps.progress(key)),
    /** On the host's clock: sessions that ended unseen, and theme files no event told about. */
    async check(): Promise<void> {
      if (running.size) {
        const alive = new Set(await deps.runningKeys())
        for (const key of [...running]) if (!alive.has(key)) clientGone(key)
      }
      rooms.tick()
      for (const id of themes.keys()) reread(id)
    },
    stopAll(): void {
      closed = true
      for (const timer of timers) clearTimeout(timer)
      for (const entry of themes.values()) entry.watcher?.close()
    },
  }
}
