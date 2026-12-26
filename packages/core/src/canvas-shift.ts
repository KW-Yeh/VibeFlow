/*
 * The engine's side of the night shift: the list, the check before it, starting
 * and ending, what waits for the morning, and the record the results come from.
 */
import { randomUUID } from 'node:crypto'
import { currentVersion } from './canvas-adjust'
import type { CanvasDeps } from './canvas-engine'
import {
  SESSIONLESS,
  currentNode,
  limitedAgents,
  type CanvasShift,
  type CanvasState,
  type CanvasTask,
  type CanvasWaiting,
  type NightSettings,
} from './canvas'
import {
  checked,
  environmentCause,
  failureCause,
  nextEnd,
  nightDue,
  nightSettingsProblem,
  nightTasks,
  notStartedReason,
  repeatedCause,
  resolveNightSettings,
  shiftOpen,
} from './canvas-night'
import type { PrWatchEvent } from './pr-watcher'

export interface ShiftContext {
  deps: CanvasDeps
  fail(code: string, message: string): never
  state(): CanvasState
  guarded<T>(id: string, fn: () => Promise<T>): Promise<T>
  findTask(id: string): CanvasTask | undefined
  requireTask(id: string): CanvasTask
  requireSteady(id: string): void
  patchTask(id: string, fn: (t: CanvasTask) => CanvasTask): CanvasTask | undefined
  wait(taskId: string, w: Omit<CanvasWaiting, 'at'>): void
  pump(): void
  placeForNight(taskId: string, templateId: string): void
  startWatch(taskId: string): void
}

export function createShift(c: ShiftContext) {
  const { deps } = c
  const fail: ShiftContext['fail'] = c.fail
  /** Checks under way in this process; one left by an earlier host is simply run again. */
  const checking = new Map<string, { token: number; stop: AbortController }>()
  let queue: Promise<unknown> = Promise.resolve()

  const patchShift = (fn: (s: CanvasShift) => CanvasShift) => deps.mutate((s) => (s.shift ? { ...s, shift: fn(s.shift) } : s))
  const open = () => shiftOpen(c.state())
  const onDuty = (taskId: string) => {
    const { shift } = c.state()
    return Boolean(shift && !shift.endedAt && shift.started.includes(taskId))
  }

  // ---------------------------------------------------------------- the list

  async function add(taskId: string, templateId?: string): Promise<void> {
    return c.guarded(taskId, async () => {
      const task = c.requireTask(taskId)
      c.requireSteady(taskId)
      if (task.night) return
      if (task.status === 'done') fail('TASK_DONE', '已完成的任務不能排進夜班')
      if (task.status === 'waiting') fail('TASK_WAITING', '這張任務在等你決定，先處理再排進夜班')
      if (task.status === 'running') {
        const node = currentNode(task)
        if (node?.kind === 'cloud') fail('IN_CLOUD', '這張任務在雲端執行，不用排進夜班')
        if (!node || node.kind === 'watch_pr' || node.kind === 'finish') fail('NOTHING_LEFT', '這張任務已經沒有要執行的步驟')
        const problem = await pushProblem(task)
        if (problem) fail('PREFLIGHT_FAILED', problem)
        c.patchTask(taskId, (t) => ({ ...t, night: { at: deps.now(), afterStep: true } }))
      } else if (task.status === 'queued') {
        c.patchTask(taskId, (t) => ({ ...t, night: { at: deps.now() }, placement: { ...t.placement!, queued: 'night' } }))
      } else if (task.parked && (templateId ?? task.parked.templateId) === task.parked.templateId) {
        // Stopped with work done: tonight it goes on from there.
        c.patchTask(taskId, (t) => ({ ...t, status: 'queued', night: { at: deps.now() }, parked: undefined, placement: { ...t.parked!, placedAt: deps.now(), queued: 'night' } }))
      } else {
        const loop = templateId ?? task.suggestedLoop
        if (!loop) fail('NO_LOOP', '這張任務還沒有指定流程')
        c.placeForNight(taskId, loop)
      }
      deps.changed()
      c.pump()
    })
  }

  /** Off the list: 待開始. Work already on the branch keeps its place in the loop. */
  async function remove(taskId: string): Promise<void> {
    return c.guarded(taskId, async () => take(taskId))
  }

  function take(taskId: string): void {
    const task = c.requireTask(taskId)
    if (!task.night) fail('NOT_ON_LIST', '這張任務不在夜班清單')
    c.patchTask(taskId, (t) => {
      if (task.night!.afterStep) return { ...t, night: undefined }
      const status = t.worktreePath ? 'queued' as const : 'confirmed' as const
      const off = { ...t, night: undefined, placement: t.worktreePath ? { ...t.placement!, queued: 'held' as const } : undefined }
      // A change to it is still being settled: that goes on, and then the task is where it is put now.
      if (t.adjustment) return { ...off, status: t.status === 'waiting' ? t.status : status, adjustment: { ...t.adjustment, paused: { status } } }
      return { ...off, status, waiting: undefined }
    })
    deps.changed()
    c.pump()
  }

  /** 現在開始: by day's rules, whatever the check said. */
  async function startNow(taskId: string): Promise<void> {
    return c.guarded(taskId, async () => begin(taskId))
  }

  function begin(taskId: string): void {
    const task = c.requireTask(taskId)
    c.requireSteady(taskId)
    const held = task.status === 'queued' && task.placement?.queued === 'held'
    if (!held && (!task.night || task.night.afterStep)) fail('NOT_ON_LIST', '這張任務不在夜班清單')
    c.patchTask(taskId, (t) => ({ ...t, night: undefined, status: 'queued', waiting: undefined, placement: { ...t.placement!, queued: 'deps' } }))
    deps.changed()
    c.pump()
  }

  function order(ids: string[]): void {
    const known = nightTasks(c.state()).map((t) => t.id)
    const wanted = [...new Set(ids)].filter((id) => known.includes(id))
    deps.mutate((s) => ({ ...s, nightOrder: [...wanted, ...known.filter((id) => !wanted.includes(id))] }))
    deps.changed()
    c.pump()
  }

  /** 做完這一步後排進夜班: the step handed off and the next one is assigned, so the task leaves the floor here. */
  function park(taskId: string): void {
    c.patchTask(taskId, (t) => ({ ...t, status: 'queued', waiting: undefined, night: { at: t.night!.at }, placement: { ...t.placement!, queued: 'night' } }))
    deps.changed()
    c.pump()
  }

  // --------------------------------------------------------- the check before

  async function pushProblem(task: CanvasTask): Promise<string | null> {
    const left = task.placement?.nodes.slice(task.placement.index) ?? []
    return left.some((n) => n.kind === 'open_pr' || n.kind === 'cloud') && !task.pr ? deps.pushProblem(task.projectPath) : null
  }

  async function check(taskId: string, token: number, signal: AbortSignal): Promise<void> {
    const task = c.findTask(taskId)
    if (!task?.night || signal.aborted) return
    const version = currentVersion(task)
    const problem = await pushProblem(task).catch((err: unknown) => (err as Error).message)
    // A branch with work on it is past what a clean base can say; the cloud runs the checks on its own.
    const result = problem
      ? { ok: false as const, output: problem }
      : task.worktreePath || currentNode(task)?.kind === 'cloud' || !task.scope?.checks?.length ? { ok: true as const } : await deps.preflight(task, task.scope.checks, signal)
    const now = c.findTask(taskId)
    if (signal.aborted || !now?.night || now.night.at !== token || now.adjustment || currentVersion(now) !== version) return
    c.patchTask(taskId, (t) => ({ ...t, night: { ...t.night!, preflight: { ok: result.ok, version, at: deps.now() } } }))
    deps.changed()
    if (result.ok) return
    c.wait(taskId, {
      kind: 'preflight',
      reason: 'command' in result && result.command ? '入夜檢查沒過，夜班不會執行這張任務' : `入夜檢查沒過：${result.output}`,
      ...('command' in result && result.command ? { command: result.command, report: result.output } : {}),
    })
  }

  function recheck(taskId: string): void {
    c.patchTask(taskId, (t) => ({ ...t, status: 'queued', waiting: undefined, night: { at: deps.now() }, placement: { ...t.placement!, queued: 'night' } }))
    deps.changed()
    c.pump()
  }

  // --------------------------------------------------------------- the shift

  function start(by: CanvasShift['by'], endsAt?: number): void {
    const s = c.state()
    if (shiftOpen(s)) fail('SHIFT_OPEN', '夜班已經在進行')
    if (!nightTasks(s).length) fail('NOTHING_TONIGHT', '夜班清單是空的，先排進任務')
    if (deps.boardShift()) fail('BOARD_SHIFT', '看板的「下班派工」正在進行，先停止它再開始工廠夜班')
    const now = deps.now()
    deps.mutate((x) => ({
      ...x,
      nightMissed: null,
      shift: { id: randomUUID().slice(0, 8), by, startedAt: now, endsAt: endsAt ?? nextEnd(resolveNightSettings(x.settings), now), started: [], reran: [], titles: {}, quota: [], failures: [] },
    }))
    deps.changed()
    c.pump()
  }

  /** Nothing more starts; what is running goes on by day's rules, and the PR comments held back are handed over. */
  function end(by: 'time' | 'user'): void {
    const s = c.state()
    const shift = s.shift
    if (!shift || shift.endedAt) return
    const now = deps.now()
    const left = nightTasks(s)
    deps.mutate((x) => ({
      ...x,
      shift: {
        ...x.shift!,
        endedAt: now,
        notStarted: Object.fromEntries(left.map((t) => [t.id, notStartedReason(t, s, shift, by)])),
        titles: { ...x.shift!.titles, ...Object.fromEntries(left.map((t) => [t.id, t.title])) },
        quota: x.shift!.quota.map((q) => (q.until ? q : { ...q, until: now })),
      },
    }))
    deps.changed()
    for (const t of s.tasks) if (t.heldPrEvents?.length && t.status === 'running') c.startWatch(t.id)
    c.pump()
  }

  /** The clock: called now and then, and after a restart. */
  function tick(): void {
    const s = c.state()
    const due = nightDue(s, deps.now())
    if (due?.kind === 'end') end('time')
    else if (due?.kind === 'start' && !deps.boardShift()) start('auto', due.endsAt)
    else if (due?.kind === 'missed') {
      deps.mutate((x) => ({ ...x, nightMissed: { start: due.start } }))
      deps.changed()
    }
  }

  /** A restart must not carry on a night that is already over. */
  function expire(): void {
    if (nightDue(c.state(), deps.now())?.kind === 'end') end('time')
  }

  /** Follows every change: checks still owed, waits to record, and the machine kept awake. */
  function sync(): void {
    const s = c.state()
    for (const [id, c] of checking) {
      if (s.tasks.find((t) => t.id === id)?.night?.at === c.token) continue
      c.stop.abort()
      checking.delete(id)
    }
    for (const t of nightTasks(s)) {
      if (t.status !== 'queued' || t.adjustment || checked(t) || checking.has(t.id)) continue
      const mine = { token: t.night!.at, stop: new AbortController() }
      checking.set(t.id, mine)
      queue = queue.then(() => check(t.id, mine.token, mine.stop.signal)).catch(() => {}).finally(() => {
        if (checking.get(t.id) === mine) checking.delete(t.id)
        c.pump()
      })
    }
    if (shiftOpen(s)) {
      const limited = limitedAgents(s)
      const now = deps.now()
      const quota = s.shift!.quota
      const opened = [...limited].filter((agent) => !quota.some((q) => q.agent === agent && !q.until))
      if (opened.length || quota.some((q) => !q.until && !limited.has(q.agent))) {
        patchShift((x) => ({
          ...x,
          quota: [...x.quota.map((q) => (q.until || limited.has(q.agent) ? q : { ...q, until: now })), ...opened.map((agent) => ({ agent, since: now }))],
        }))
        deps.changed()
      }
    }
    deps.keepAwake(shiftOpen(s) && resolveNightSettings(s.settings).keepAwake)
  }

  /** The same trouble starting task after task is the machine's, not theirs. */
  function noteWait(taskId: string, w: Omit<CanvasWaiting, 'at'>): void {
    if (!onDuty(taskId)) return
    const cause = w.silent ? w.reason : w.kind === 'launch_failed' ? failureCause(w.reason) : environmentCause(`${w.reason}\n${w.message ?? ''}`)
    if (!cause) return
    patchShift((s) => {
      const failures = [...s.failures, cause]
      const repeated = s.stopped ?? repeatedCause(failures)
      return { ...s, failures, ...(repeated ? { stopped: repeated } : {}) }
    })
    deps.changed()
  }

  /** True once per shift: a session the restart ended is run again, the second time it waits for the person. */
  function mayRerun(taskId: string): boolean {
    const { shift } = c.state()
    if (!onDuty(taskId) || shift!.reran.includes(taskId)) return false
    patchShift((s) => ({ ...s, reran: [...s.reran, taskId] }))
    return true
  }

  /** Review comments wait for the morning; CI and conflicts do not. */
  const holds = (event: PrWatchEvent) => event.event === 'comments' && open()

  /** Kept until `nextHeld` hands it out. */
  function hold(taskId: string, event: PrWatchEvent): void {
    c.patchTask(taskId, (t) => ({ ...t, heldPrEvents: [...(t.heldPrEvents ?? []), event] }))
    deps.changed()
  }

  /** One thing at a time, all its comments together; once the PR is closed nothing else about it matters. */
  function nextHeld(taskId: string): PrWatchEvent | null {
    const held = c.findTask(taskId)?.heldPrEvents ?? []
    const over = held.find((e) => e.event === 'merged' || e.event === 'closed')
    const due = over ?? held.find((e) => !holds(e))
    if (!due) return null
    const same = held.filter((e) => e.event === due.event)
    const rest = over ? [] : held.filter((e) => e.event !== due.event)
    c.patchTask(taskId, (t) => ({ ...t, heldPrEvents: rest.length ? rest : undefined }))
    deps.changed()
    const count = same.reduce((n, e) => n + (e.count ?? 0), 0)
    return { ...same[same.length - 1], ...(count ? { count } : {}) }
  }

  function settings(patch: Partial<Omit<NightSettings, 'autoSince'>>): void {
    const problem = nightSettingsProblem(patch)
    if (problem) fail('INVALID_NIGHT', problem)
    deps.mutate((s) => {
      const was = resolveNightSettings(s.settings)
      const next = { ...was, ...patch }
      if (next.start === next.end) fail('INVALID_NIGHT', '開始和結束時間不能相同')
      return { ...s, settings: { ...s.settings, night: { ...next, ...(next.auto && !was.auto ? { autoSince: deps.now() } : {}) } } }
    })
    deps.changed()
    c.pump()
    tick()
  }

  /** 看完了: the results, and a night that was missed. */
  function seen(): void {
    deps.mutate((s) => ({ ...s, ...(s.nightMissed ? { nightMissed: { ...s.nightMissed, seen: true } } : {}), ...(s.shift?.endedAt ? { shift: { ...s.shift, seen: true } } : {}) }))
    deps.changed()
  }

  /** A step that has a session to run; the rest end by themselves. */
  const parks = (task: CanvasTask, index: number) => {
    const node = task.placement!.nodes[index]
    return Boolean(task.night?.afterStep && index !== task.placement!.index && node && !SESSIONLESS.includes(node.kind) && node.kind !== 'watch_pr')
  }

  const stopChecks = () => {
    for (const c of checking.values()) c.stop.abort()
  }

  return { stopChecks, add, remove, take, startNow, begin, order, park, parks, recheck, start, end, tick, expire, sync, noteWait, mayRerun, holds, hold, nextHeld, onDuty, settings, seen, checksDone: () => queue }
}
