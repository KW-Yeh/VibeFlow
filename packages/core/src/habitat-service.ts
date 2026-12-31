/*
 * The habitat's themes, who designs them, and its handlers (docs/features/agent-habitat).
 * A designer has one folder, one conversation and one session key. Everything
 * outside comes in as `HabitatDeps`; the agents are the Agent Server's.
 */
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { createHash, randomUUID } from 'node:crypto'
import { ASSET_LIMITS, BUILTIN_THEMES, HABITAT_LIMITS, HABITAT_MAKER_KEY, habitatDesignerKey, type HabitatCli, type HabitatMaker, type HabitatSession, type HabitatSnapshot, type HabitatState, type HabitatStatus, type HabitatThemeEntry, type HabitatThemeLight } from './habitat'
import { createAssets, type AssetWords } from './habitat-assets'
import { assetsOf, BUILTIN_ASSETS, isBuiltinAsset, withBuiltinAssets } from './habitat-builtin-assets'
import { MAKER_KIT } from './habitat-maker-kit'
import { LIGHT_HEAD, LIGHT_LIMITS, readLightHead } from './habitat-light'
import { MODEL_LIMITS } from './habitat-model'
import { ASSET_NAME, checkTheme, LOOK_KEYS, THEME_LIMITS, type HabitatTheme, type Look, type ThemeProblem } from './habitat-theme'
import { assetsText, designerFirstPrompt, designerSystemPrompt, makerFirstPrompt, makerGuide, makerSystemPrompt, problemsText, themeGuide, workshopProblemsText } from './habitat-prompts'
import { habitatExists, habitatFolder, isHabitatId, keptThemePath, mutateHabitat, readHabitat, removeFolder, themeDir, themeLightPath, writeWhole } from './habitat-store'
import { endsOnQuestion } from './canvas'
import { isAgentEffort, type AgentEffort } from './effort'
import type { LaunchSpec } from './launch'
import { frameMessage } from './mailbox'
import type { Activity, TaskProgress } from './progress'
import type { ProgressTarget } from './progress-tracker'

const THEME_FILE = 'theme.json'
const SETTLE_MS = 200
/** A designer that shows nothing this long after it starts is on a dialog only its terminal shows. */
const SILENT_MS = 60_000
const EXIT_MS = 300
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
  /** Hands text to a running designer through the mailbox; `still` as in DeliverOptions. */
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

type OwnTheme = HabitatState['themes'][number]

/** An agent of the habitat's: a theme's designer, or the maker of models. */
interface Seat {
  key: string
  dir: string
  session: HabitatSession
  system: () => string
  first: (said: string) => string
  /** What it may do without asking, whatever the permission mode. */
  tools: string[]
  save: (patch: Partial<HabitatSession>) => void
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

/** JSON a person or an agent can edit: what fits on a line stays on one. */
export function formatJson(value: unknown, indent = ''): string {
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
  const assets = createAssets(deps.now)

  /** One thing at a time for each designer: a stop waits for the start before it. */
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

  // ---------------------------------------------------------------- designers

  const findOwnTheme = (id: unknown) => readHabitat().themes.find((t) => t.id === id)

  function requireOwnTheme(id: unknown): OwnTheme {
    if (isBuiltin(id)) fail('BUILTIN_THEME', '內建主題不能修改或刪除')
    return findOwnTheme(id) ?? fail('UNKNOWN_THEME', '找不到這個主題')
  }

  const designerSeat = (own: OwnTheme): Seat => ({
    key: habitatDesignerKey(own.id), dir: themeDir(own.id), session: own,
    system: () => designerSystemPrompt(loaded(own.id).good?.name ?? own.id), first: designerFirstPrompt,
    tools: [`Edit(./${THEME_FILE})`, `Write(./${THEME_FILE})`],
    save: (patch) => mutateHabitat((s) => ({ themes: s.themes.map((t) => (t.id === own.id ? { ...t, ...patch } : t)) })),
  })
  const makerSeat = (session: HabitatSession): Seat => ({
    key: HABITAT_MAKER_KEY, dir: habitatFolder('workshop'), session, system: makerSystemPrompt, first: makerFirstPrompt,
    // Writing is its work; running what it wrote goes by the person's permission mode, as anywhere.
    tools: ['Edit(./**)', 'Write(./**)'],
    save: (patch) => mutateHabitat((s) => ({ maker: { ...(s.maker ?? session), ...patch } })),
  })
  const seats = (): Seat[] => {
    const { themes: own, maker } = readHabitat()
    return [...own.map(designerSeat), ...(maker ? [makerSeat(maker)] : [])]
  }
  const seatOf = (key: string) => seats().find((seat) => seat.key === key)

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

  function statusOf(key: string, { startedAt }: HabitatSession): HabitatStatus {
    if (!running.has(key)) return 'asleep'
    const p = readings.get(key)
    const activity = current(key, startedAt, p)
    if (!p || !activity) return deps.now() - (launched.get(key)?.at ?? startedAt ?? 0) < SILENT_MS ? 'working' : 'waiting'
    if (activity.state === 'working') return 'working'
    if (activity.state === 'unknown') return 'idle'
    if (activity.waitingFor === 'permission' || activity.waitingFor === 'quota' || endsOnQuestion(p.lastReply?.trim() ?? '')) return 'waiting'
    return activity.background ? 'working' : 'idle'
  }

  function follow({ key, dir, session: own }: Seat): void {
    deps.untrack(key)
    readings.delete(key)
    deps.track({ taskId: key, agent: own.agentCli, worktreePath: dir, sessionId: own.agentCli === 'claude' ? own.sessionId : undefined, since: own.startedAt })
  }

  function forget(key: string): void {
    running.delete(key)
    readings.delete(key)
    launched.delete(key)
    deps.untrack(key)
  }

  async function launch(seat: Seat, said: string): Promise<void> {
    const { key, dir: cwd, session: own } = seat
    fs.mkdirSync(cwd, { recursive: true })
    // Codex has no conversation to return to: it starts from what its folder says.
    const sessionId = own.agentCli === 'claude' ? own.sessionId ?? randomUUID() : undefined
    const command = await deps.command(key, {
      agent: own.agentCli,
      model: own.model,
      effort: own.effort as AgentEffort | undefined,
      systemPrompt: seat.system(),
      prompt: seat.first(said),
      cwd,
      sessionId,
      resume: Boolean(sessionId && own.sessionId && deps.conversationExists(cwd, sessionId)),
      resumePrompt: said,
      readDirs: [],
      allowedTools: seat.tools,
      codexSandbox: 'workspace-write',
    })
    const at = deps.now()
    launched.set(key, { at, busy: true })
    running.add(key)
    try {
      await deps.startSession(key, cwd, command)
    } catch (err) {
      forget(key)
      throw err
    }
    const patch = { ...(sessionId ? { sessionId } : {}), startedAt: at }
    seat.save(patch)
    follow({ ...seat, session: { ...own, ...patch } })
    later(SILENT_MS + 100, changed)
    changed()
  }

  function requireEnabled(): void {
    if (!deps.enabled()) fail('HABITAT_OFF', 'Agent 棲地沒有打開，請到「設定 › 實驗功能」打開')
  }

  /** `find` is asked in turn: it may have been deleted or changed while this waited. */
  async function tell(key: string, find: () => Seat, said: string, heard: () => void): Promise<void> {
    const started = await guarded(key, async () => {
      const seat = find()
      if (!(await deps.isAlive(key))) {
        heard()
        await launch(seat, said)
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
    await deps.deliver(key, said, () => running.has(key))
    heard()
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
    noteProblems(id, entry)
  }

  const noteProblems = (id: string, entry: LoadedTheme) => {
    if (fs.existsSync(themeDir(id))) writeWhole(path.join(themeDir(id), 'PROBLEMS.md'), problemsText(entry.problems, new Date(deps.now()), missingOf(entry.good)))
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
    lights.delete(id)
    removeFolder(themeLightPath(id))
  }

  // ---------------------------------------------------------------- light worked out by the page

  /** What is kept for each theme, looked at once: only this host writes there. */
  const lights = new Map<string, HabitatThemeLight | null>()

  function lightIn(packed: Uint8Array): HabitatThemeLight | null {
    try {
      const head = readLightHead(zlib.gunzipSync(packed, { maxOutputLength: LIGHT_HEAD + LIGHT_LIMITS.cells * 8 }))
      return head && { fingerprint: head.fingerprint, rough: head.rough, version: createHash('sha256').update(packed).digest('hex').slice(0, 12) }
    } catch {
      return null
    }
  }

  function lightOf(id: string): HabitatThemeLight | null {
    let light = lights.get(id)
    if (light === undefined) {
      try { light = lightIn(fs.readFileSync(themeLightPath(id))) } catch { light = null }
      lights.set(id, light)
    }
    return light
  }

  /** Which theme it fits is told by its fingerprint: one that comes late, for the theme as it was, does no harm. */
  function saveLight(payload: unknown): void {
    const p = record(payload, 'payload'), { id } = requireOwnTheme(p.themeId)
    const packed = base64(p.dataBase64, LIGHT_LIMITS.bytes), light = lightIn(packed) ?? invalid('not light worked out for a theme')
    const before = lightOf(id)
    // Another window may have been quicker.
    if (before?.fingerprint === light.fingerprint && !before.rough && light.rough) return
    writeWhole(themeLightPath(id), packed)
    lights.set(id, light)
    changed()
  }

  const drawable = (id: string): HabitatTheme | null => (isBuiltin(id) ? deps.builtins[id] : loaded(id).good)

  // ---------------------------------------------------------------- the library

  const missingOf = (theme: HabitatTheme | null) => (theme ? assetsOf(theme).filter((name) => !isBuiltinAsset(name) && !assets.get(name)) : [])
  const usersOf = (name: string) => readHabitat().themes.filter((t) => { const { good } = loaded(t.id); return good !== null && assetsOf(good).includes(name) })
  const writeAssets = (id: string) => writeWhole(path.join(themeDir(id), 'ASSETS.md'), assetsText(assets.list().map((a) => ({ ...a, usedBy: [] })), BUILTIN_ASSETS))

  /** Themes that name it are drawn again, and designers read what there is now. */
  function assetsChanged(name: string): void {
    for (const { id } of usersOf(name)) {
      const entry = loaded(id)
      entry.revision += 1
      noteProblems(id, entry)
    }
    for (const { id } of readHabitat().themes) if (fs.existsSync(themeDir(id))) writeAssets(id)
    changed()
  }

  function assetWords(p: Record<string, unknown>, name: string): AssetWords {
    const word = (key: keyof AssetWords) => (p[key] === undefined ? '' : line(p[key], key, ASSET_LIMITS.words))
    return { label: word('label') || name, source: word('source'), author: word('author'), license: word('license') }
  }

  function base64(value: unknown, max: number): Buffer {
    if (typeof value !== 'string') return invalid('dataBase64 must be a string')
    if (value.length > max * 1.4) fail('TOO_LARGE', `檔案超過 ${max / 1e6} MB`)
    return Buffer.from(value, 'base64')
  }

  function addAsset(payload: unknown): void {
    const p = record(payload, 'payload'), { name } = p
    if (typeof name !== 'string' || !ASSET_NAME.test(name)) return invalid('名稱只能用小寫英文、數字和 -，最多 40 字')
    if (assets.get(name) && p.replace !== true) fail('NAME_TAKEN', `素材庫已經有「${name}」`)
    assets.add(name, base64(p.dataBase64, MODEL_LIMITS.bytes), assetWords(p, name), 'import')
    assetsChanged(name)
  }

  function requireAsset(value: unknown): string {
    return typeof value === 'string' && assets.get(value) ? value : fail('UNKNOWN_ASSET', '素材庫裡沒有這個素材')
  }

  // What the maker has written to its out/: `seen` holds each file as it was last looked at.
  const seen = new Map<string, { stamp: string; problem: string | null }>()
  let workshopWatcher: fs.FSWatcher | null = null
  let workshopTimer: ReturnType<typeof setTimeout> | undefined
  const outDir = () => path.join(habitatFolder('workshop'), 'out')

  function readWorkshop(): void {
    let files: string[]
    try { files = fs.readdirSync(outDir()).filter((f) => f.endsWith('.glb')).sort() } catch { return }
    let looked = false
    for (const file of [...seen.keys()]) if (!files.includes(file)) { seen.delete(file); looked = true }
    for (const file of files) {
      const full = path.join(outDir(), file), name = file.slice(0, -4)
      try {
        const stat = fs.statSync(full), stamp = `${stat.size} ${stat.mtimeMs}`
        if (seen.get(file)?.stamp === stamp) continue
        looked = true
        seen.set(file, { stamp, problem: null })
        const before = assets.get(name)
        if (!ASSET_NAME.test(name)) fail('NAME', '檔名只能用小寫英文、數字和 -，最多 40 字')
        if (before?.by === 'import') fail('NAME_TAKEN', '使用者匯入的素材已經用了這個名稱，請換一個')
        // The same file as before this host started.
        if (before && before.bytes === stat.size && before.addedAt >= stat.mtimeMs) continue
        if (stat.size > MODEL_LIMITS.bytes) fail('TOO_LARGE', `檔案超過 ${MODEL_LIMITS.bytes / 1e6} MB`)
        let words: Record<string, unknown> = {}
        try { words = record(JSON.parse(fs.readFileSync(path.join(outDir(), `${name}.json`), 'utf8')), 'about') } catch { /* It says nothing about itself. */ }
        const own = (key: string) => (typeof words[key] === 'string' ? (words[key] as string).slice(0, ASSET_LIMITS.words) : undefined)
        assets.add(name, fs.readFileSync(full), assetWords({ label: own('label'), source: own('source'), author: own('author'), license: own('license') }, name), 'agent')
        assetsChanged(name)
      } catch (err) {
        if (seen.has(file)) seen.get(file)!.problem = (err as Error).message
      }
    }
    if (!looked) return
    writeWhole(path.join(habitatFolder('workshop'), 'PROBLEMS.md'), workshopProblemsText(workshopProblems(), new Date(deps.now())))
    changed()
  }
  const workshopProblems = () => [...seen].flatMap(([file, { problem }]) => (problem ? [{ file, message: problem }] : []))

  function watchWorkshop(): void {
    if (workshopWatcher || closed) return
    try {
      workshopWatcher = fs.watch(outDir(), () => {
        if (workshopTimer) clearTimeout(workshopTimer)
        workshopTimer = later(SETTLE_MS * 2, readWorkshop)
      })
      workshopWatcher.on('error', () => { workshopWatcher?.close(); workshopWatcher = null })
      workshopWatcher.unref?.()
    } catch {
      // As with a theme's folder: check() reads it on the clock.
    }
  }

  /** Its folder as this version of VibeFlow has it, and the choice of agent, which one that is awake keeps. */
  function makerFor(choice: HabitatSession): Seat {
    const dir = habitatFolder('workshop'), before = readHabitat().maker
    fs.mkdirSync(outDir(), { recursive: true })
    writeWhole(path.join(dir, 'GUIDE.md'), makerGuide())
    writeWhole(path.join(dir, 'glb.mjs'), MAKER_KIT)
    watchWorkshop()
    if (before && running.has(HABITAT_MAKER_KEY)) return makerSeat(before)
    // Another CLI cannot go on with the conversation.
    const session: HabitatSession = { ...choice, ...(before?.sessionId && before.agentCli === choice.agentCli ? { sessionId: before.sessionId } : {}) }
    mutateHabitat(() => ({ maker: session }))
    return makerSeat(session)
  }

  async function tellMaker(payload: unknown): Promise<void> {
    requireEnabled()
    const p = record(payload, 'payload'), said = text(p.text, 'text', TEXT_MAX, 1), choice = agentChoice(p)
    const brief = path.join(habitatFolder('workshop'), 'BRIEF.md')
    await tell(HABITAT_MAKER_KEY, () => makerFor(choice), frameMessage('person', said), () => {
      if (!fs.existsSync(brief)) writeWhole(brief, '# 使用者的要求\n')
      fs.appendFileSync(brief, `\n## ${new Date(deps.now()).toISOString()}\n\n${said}\n`)
    })
  }

  function deleteAsset(value: unknown): void {
    const name = requireAsset(value)
    // Or what its maker wrote would bring it back.
    if (assets.get(name)!.by === 'agent') for (const ext of ['glb', 'json']) fs.rmSync(path.join(outDir(), `${name}.${ext}`), { force: true })
    seen.delete(`${name}.glb`)
    assets.remove(name)
    assetsChanged(name)
  }

  // ---------------------------------------------------------------- what a frontend sees

  const makerEntry = (own: HabitatSession): HabitatMaker => ({
    agentCli: own.agentCli, ...(own.model ? { model: own.model } : {}), ...(own.effort ? { effort: own.effort } : {}), status: statusOf(HABITAT_MAKER_KEY, own), problems: workshopProblems(),
  })

  function snapshot(): HabitatSnapshot {
    const s = readHabitat()
    return {
      themes: [
        ...BUILTIN_THEMES.map((id): HabitatThemeEntry => ({
          id, name: deps.builtins[id].name, description: deps.builtins[id].description, builtin: true, revision: 1, problems: [], missing: [],
        })),
        ...s.themes.map((t): HabitatThemeEntry => {
          const { good, revision, problems } = loaded(t.id)
          return {
            id: t.id, name: good?.name ?? '無法顯示的主題', description: good?.description ?? '', builtin: false, revision, problems, missing: missingOf(good), light: lightOf(t.id),
            designer: {
              agentCli: t.agentCli, ...(t.model ? { model: t.model } : {}), ...(t.effort ? { effort: t.effort } : {}),
              status: statusOf(habitatDesignerKey(t.id), t),
            },
          }
        }),
      ],
      activeTheme: isTheme(s.activeTheme) ? s.activeTheme : 'farm',
      looks: s.looks,
      characters: charactersOf(s),
      assets: assets.list().map((a) => ({ ...a, usedBy: usersOf(a.name).map((t) => loaded(t.id).good!.name) })),
      maker: s.maker ? makerEntry(s.maker) : null,
    }
  }

  /** Until one is chosen here, what each was before the agents moved to the Agent Server. */
  const charactersOf = (s: HabitatState) => s.characters ?? Object.fromEntries((s.agents ?? []).map((a) => [a.id, { ...a.characters }]))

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

  function setCharacters(payload: unknown): void {
    const p = record(payload, 'payload')
    const { agentId } = p
    if (typeof agentId !== 'string' || !isHabitatId(agentId) || agentId.length > 64) return invalid('invalid agentId')
    const characters: Record<string, string> = {}
    for (const [themeId, name] of Object.entries(p.characters === null ? {} : record(p.characters, 'characters'))) {
      if (typeof name !== 'string' || !/^[A-Za-z][\w-]{0,39}$/.test(name)) invalid('characters must name characters')
      // One chosen in a theme that was deleted meanwhile is no reason to refuse the rest.
      if (isTheme(themeId)) characters[themeId] = name as string
    }
    mutateHabitat((s) => {
      const { [agentId]: _old, ...rest } = charactersOf(s)
      return { characters: Object.keys(characters).length ? { ...rest, [agentId]: characters } : rest }
    })
    changed()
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
  function designerFor(id: string): Seat {
    const own = requireOwnTheme(id)
    writeWhole(path.join(themeDir(id), 'GUIDE.md'), themeGuide())
    writeAssets(id)
    return designerSeat(own)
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
        characters: Object.fromEntries(Object.entries(charactersOf(s)).map(([agentId, own]) => [agentId, without(own)])),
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
    'habitat:theme:read': (id: unknown) => {
      if (!isTheme(id)) return null
      const theme = drawable(id)
      if (!theme) return null
      const models = Object.fromEntries(assetsOf(theme).flatMap((name) => { const own = assets.get(name); return own ? [[name, own.version]] : [] }))
      return { theme: withBuiltinAssets(theme), revision: isBuiltin(id) ? 1 : loaded(id).revision, models }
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
    'habitat:light:save': (payload: unknown) => saveLight(payload),
    'habitat:asset:builtins': () => BUILTIN_ASSETS,
    'habitat:asset:add': (payload: unknown) => addAsset(payload),
    'habitat:asset:picture': (payload: unknown) => {
      const p = record(payload, 'payload')
      assets.setPicture(requireAsset(p.name), String(p.version), base64(p.dataBase64, ASSET_LIMITS.picture))
      changed()
    },
    'habitat:asset:delete': (name: unknown) => deleteAsset(name),
    'habitat:maker:tell': (payload: unknown) => tellMaker(payload),
    'habitat:maker:stop': () => stop(HABITAT_MAKER_KEY),
    'habitat:characters:set': (payload: unknown) => setCharacters(payload),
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
    for (const seat of seats()) {
      if (!alive.has(seat.key) || running.has(seat.key)) continue
      running.add(seat.key)
      follow(seat)
    }
    if (readHabitat().maker) {
      readWorkshop()
      watchWorkshop()
    }
    changed()
  }

  const ready = Promise.resolve().then(resume).catch((err: unknown) => console.error('[habitat]', err))

  return {
    handlers,
    knowsKey: (key: string) => Boolean(seatOf(key)),
    sessionCwd: (key: string): string | null => seatOf(key)?.dir ?? null,
    stop,
    clientGone,
    onProgress(key: string, p: TaskProgress): void {
      if (!running.has(key)) return
      readings.set(key, p)
      changed()
    },
    /** What the mailbox goes by: never how an earlier session ended. */
    activity: (key: string): Activity | null => current(key, seatOf(key)?.session.startedAt, deps.progress(key)),
    /** On the host's clock: sessions that ended unseen, and theme files no event told about. */
    async check(): Promise<void> {
      if (running.size) {
        const alive = new Set(await deps.runningKeys())
        for (const key of [...running]) if (!alive.has(key)) clientGone(key)
      }
      for (const id of themes.keys()) reread(id)
      if (running.has(HABITAT_MAKER_KEY)) readWorkshop()
    },
    stopAll(): void {
      closed = true
      for (const timer of timers) clearTimeout(timer)
      for (const entry of themes.values()) entry.watcher?.close()
      workshopWatcher?.close()
    },
  }
}
