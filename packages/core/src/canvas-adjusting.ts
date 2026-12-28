/*
 * The engine's side of changing a task on the way: pause, have an agent assess
 * the text against the spec, then hand it to the session, bring in a new
 * version, open another task, or put everything back.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  ADJUST_EFFECTS,
  adjustActions,
  adjustProblems,
  adjustReason,
  currentVersion,
  mergeTexts,
  nextCriteria,
  parseAdjustPlan,
  restartAt,
  type AdjustAction,
  type AdjustEffect,
} from './canvas-adjust'
import { withRoleAgents } from './canvas-roles'
import { adjustPrompt, adjustSystemPrompt } from './canvas-brief'
import type { CanvasDeps } from './canvas-engine'
import {
  LOOP_FOR_KIND,
  RESEARCH_KINDS,
  RESEARCH_KIND_LABELS,
  SESSIONLESS,
  adjustSessionKey,
  currentNode,
  currentRun,
  endsOnQuestion,
  gatePass,
  inCloud,
  nodeSessionKey,
  parseScope,
  scopeSize,
  type AdjustmentRecord,
  type CanvasTask,
  type CanvasWaiting,
  type LoopNode,
  type NodeRun,
  type PlanGate,
  type Research,
  type ResearchKind,
} from './canvas'
import { frameMessage } from './mailbox'
import type { Activity } from './progress'
import type { ProgressTarget } from './progress-tracker'

export interface AdjustContext {
  deps: CanvasDeps
  fail(code: string, message: string): never
  guarded<T>(id: string, fn: () => Promise<T>): Promise<T>
  /** The same, for work nobody waits for. */
  soon(id: string, fn: () => Promise<unknown>): void
  findTask(id: string): CanvasTask | undefined
  requireTask(id: string): CanvasTask
  patchTask(id: string, fn: (t: CanvasTask) => CanvasTask): CanvasTask | undefined
  wait(taskId: string, w: Omit<CanvasWaiting, 'at'>): void
  pump(): void
  startTask(taskId: string): Promise<void>
  startWatch(taskId: string): void
  handPrEvent(taskId: string, node: LoopNode, event: string): Promise<void>
  /** False when the step has no conversation to go on with. */
  tellRun(taskId: string, message: string, note?: Partial<NodeRun>): Promise<boolean>
  rerun(taskId: string, feedback?: string): Promise<void>
  /** Follow a session an earlier host started. */
  follow(target: ProgressTarget): void
  /** From here on what changes in the worktree is the person's. */
  rest(taskId: string): Promise<void>
  deliver(id: string, key: string, text: string): Promise<void>
  endRun(taskId: string, result: 'sent_back' | 'stopped'): Promise<void>
  stopLoop(taskId: string): Promise<void>
  workBlocker(task: CanvasTask): Promise<string | null>
  startSession(key: string, cwd: string, command: string): Promise<void>
  /** What the agent said as its turn ended. */
  replyAt(key: string): Promise<string | undefined>
  siblingsOf(task: CanvasTask): CanvasTask[]
  gateOf(templateId: string | undefined): PlanGate | undefined
  newTask(from: CanvasTask, text: string): Promise<Research>
  tellCloud(taskId: string, text: string): Promise<void>
}

type Adjustment = NonNullable<CanvasTask['adjustment']>

const FILES = ['spec.md', 'plan.md', 'scope.json'] as const
const GO_ON = '使用者取消了調整。規格沒有改變，從剛才中斷的地方繼續；完成後照常回報，之前回報過也要再回報一次。'
const RETRY = '接著完成這次評估，做完照格式回報。'
/** Times an assessment is brought back by itself before the person is asked. */
const MAX_REOPENS = 3
const TEXT_MAX = 20_000

export function createAdjusting(c: AdjustContext) {
  const { deps } = c
  const fail: AdjustContext['fail'] = c.fail

  const keyOf = (taskId: string, a: Adjustment) => adjustSessionKey(taskId, a.n)
  const dirOf = (taskId: string, n: number) => path.join(deps.taskDir(taskId), 'adjust', String(n))
  const versionDir = (taskId: string, version: number) => path.join(deps.taskDir(taskId), 'versions', String(version))

  function read(dir: string) {
    const text = (name: string) => deps.readText(path.join(dir, name))
    return { spec: text('spec.md'), plan: text('plan.md'), scope: text('scope.json'), adjust: text('adjust.json') }
  }

  function copy(from: string, to: string): void {
    fs.mkdirSync(to, { recursive: true })
    for (const name of FILES) {
      const source = path.join(from, name)
      if (fs.existsSync(source)) fs.copyFileSync(source, path.join(to, name))
    }
  }

  // Windows refuses to remove a folder while the agent that worked in it is still going away.
  // The task goes on either way; what stays behind is removed with the task.
  function discard(dir: string): void {
    void fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {})
  }

  function patch(taskId: string, fn: (a: Adjustment) => Adjustment): void {
    c.patchTask(taskId, (t) => (t.adjustment ? { ...t, adjustment: fn(t.adjustment) } : t))
  }

  function kindOf(task: CanvasTask): ResearchKind | undefined {
    const loop = task.placement?.templateId ?? task.suggestedLoop
    return task.kind ?? RESEARCH_KINDS.find((k) => LOOP_FOR_KIND[k] === loop)
  }

  /** The person's text. It never needs to say whether the spec changes. */
  async function adjust(taskId: string, input: string, kind?: ResearchKind): Promise<CanvasTask> {
    const text = input.trim().slice(0, TEXT_MAX)
    if (!text) fail('MISSING_TEXT', '要先寫想追加或調整什麼')
    return c.guarded(taskId, async () => {
      const task = c.requireTask(taskId)
      if (task.status === 'done') fail('TASK_DONE', '已完成的任務不能調整，改用「以這張為基礎開新任務」')
      // Its session cannot be paused from here, so nothing may change under it.
      if (inCloud(task) && currentRun(task)) fail('IN_CLOUD', '這張任務在雲端執行，直接傳訊息給雲端 session；要改規格就先停止')
      const said = { text, at: deps.now() }
      if (task.adjustment) {
        patch(taskId, (a) => ({ ...a, texts: [...a.texts, said], ...(kind ? { kind } : {}) }))
        await assess(taskId, `使用者又補充了一段，併入同一次調整，重新評估並再回報一次：\n\n${text}`)
      } else if (!deps.readText(path.join(deps.taskDir(taskId), 'spec.md'))) {
        await pause(task)
        note(taskId, { at: said.at, texts: [text], effect: 'none', by: 'user' })
        await goOn(taskId, { status: task.status, waiting: task.waiting }, text)
      } else {
        const n = (task.adjusted ?? 0) + 1
        await pause(task)
        const origin = deps.read().researches.find((r) => r.id === task.researchId)
        const by = origin ?? currentNode(task)
        copy(deps.taskDir(taskId), dirOf(taskId, n))
        const draftOfScope = path.join(dirOf(taskId, n), 'scope.json')
        // As its agent has to hand it in: a list with nothing in it is left out of the task's own.
        if (task.scope && !fs.existsSync(draftOfScope)) fs.writeFileSync(draftOfScope, JSON.stringify({ checks: [], ...task.scope }, null, 2))
        c.patchTask(taskId, (t) => ({
          ...t,
          adjusted: n,
          adjustment: {
            n,
            texts: [said],
            status: 'assessing',
            agent: by?.agent ?? 'claude',
            ...(by?.model ? { model: by.model } : {}),
            ...(by?.effort ? { effort: by.effort } : {}),
            sessionId: randomUUID(),
            startedAt: deps.now(),
            paused: { status: task.status, ...(task.waiting ? { waiting: task.waiting } : {}) },
            ...(kind ? { kind } : {}),
          },
        }))
        deps.changed()
        await assess(taskId)
      }
      return c.requireTask(taskId)
    })
  }

  /** The session stays; it only stops what it was doing. */
  async function pause(task: CanvasTask): Promise<void> {
    deps.watcher.stop(task.id)
    const run = currentRun(task)
    const node = currentNode(task)
    if (!run || run.idleAt || !node || SESSIONLESS.includes(node.kind)) return
    const key = nodeSessionKey(task.id, run.seq)
    const doing = deps.activity(key)
    // One that was told something a moment ago is about to begin on it.
    const told = task.status === 'running' && doing?.state === 'waiting' && (doing.at ?? 0) <= (run.resumedAt ?? 0)
    if (doing?.state === 'working' || doing?.waitingFor === 'permission' || told) deps.keys(key, '\x1b')
    // Once this is under way, so that the agent has had time to stop.
    c.soon(task.id, () => c.rest(task.id))
  }

  /** Start the assessment, or go on in its conversation. */
  async function assess(taskId: string, more?: string): Promise<void> {
    const task = c.requireTask(taskId)
    const a = task.adjustment!
    const key = keyOf(taskId, a)
    c.patchTask(taskId, (t) => ({
      ...t,
      status: back(t),
      waiting: undefined,
      adjustment: { ...t.adjustment!, status: 'assessing', effect: undefined, plan: undefined, reportedAt: undefined, askedAt: deps.now() },
    }))
    deps.changed()
    try {
      // A turn under way could still report on the text it had, so it is started again instead.
      if (more && deps.activity(key)?.state !== 'working' && (await deps.sessionAlive(key))) {
        await c.deliver(taskId, key, frameMessage('person', more))
        return
      }
      const cwd = dirOf(taskId, a.n)
      const resume = Boolean(more) && a.agent === 'claude' && deps.conversationExists(cwd, a.sessionId)
      const current = c.requireTask(taskId)
      const brief = {
        title: task.title,
        text: mergeTexts(current.adjustment!.texts),
        kind: a.kind,
        currentKind: kindOf(task),
        version: currentVersion(task),
        projectPath: task.projectPath,
        worktreePath: task.worktreePath,
        baseSha: task.baseSha,
        stage: currentNode(task)?.name,
        ownCriteria: task.criteria,
        note: task.note,
        quick: task.quick,
        siblings: c.siblingsOf(task).map((t) => t.title),
        canWrite: await deps.canWrite(),
      }
      const folders = [task.projectPath, ...(task.worktreePath ? [task.worktreePath] : [])]
      const command = await deps.command({
        key,
        projectPath: task.projectPath,
        agent: a.agent,
        model: a.model,
        effort: a.effort,
        systemPrompt: adjustSystemPrompt(brief),
        prompt: [adjustPrompt(brief), !resume && more].filter(Boolean).join('\n\n'),
        ...(resume && more ? { resumePrompt: frameMessage('person', more) } : {}),
        cwd,
        sessionId: a.sessionId,
        resume,
        readDirs: a.agent === 'claude' ? folders : [],
        denyWrite: folders,
        codexSandbox: 'workspace-write',
      })
      await c.startSession(key, cwd, command)
      deps.track(target(current))
    } catch (err) {
      failed(taskId, `評估沒能啟動：${(err as Error).message.slice(0, 300)}`)
    }
  }

  function failed(taskId: string, reason: string, message?: string): void {
    patch(taskId, (a) => ({ ...a, status: 'failed' }))
    c.wait(taskId, { kind: 'adjust', reason, ...(message ? { message } : {}) })
  }

  /** `vibeflow canvas adjust done`: checked at once, acted on when the turn ends. */
  function report(taskId: string, n: number, input: { effect: AdjustEffect; kind?: ResearchKind; reason?: string }): { ok: boolean; problems: string[] } {
    const task = c.requireTask(taskId)
    const a = task.adjustment
    if (!a || a.n !== n) fail('NOT_CURRENT', '這次調整已經結束')
    if (!ADJUST_EFFECTS.includes(input.effect)) fail('INVALID_EFFECT', `effect 要是 ${ADJUST_EFFECTS.join('、')}`)
    const kind = input.effect === 'flow' ? input.kind ?? a.kind : kindOf(task)
    if (input.effect === 'flow' && (!kind || !LOOP_FOR_KIND[kind])) fail('MISSING_KIND', '--effect flow 要帶 --kind feature、bug 或 refactor')
    const files = read(dirOf(taskId, n))
    const plan = parseAdjustPlan(files.adjust)
    const problems = adjustProblems(input.effect, kind, read(deps.taskDir(taskId)), { spec: files.spec, plan: files.plan, tasks: null, conclusion: null, scope: files.scope }, plan, task.quick)
    if (problems.length) return { ok: false, problems }
    patch(taskId, (x) => ({
      ...x,
      effect: input.effect,
      ...(input.effect === 'flow' ? { kind } : {}),
      ...(input.reason?.trim() ? { reason: input.reason.trim().slice(0, 500) } : {}),
      ...('plan' in plan ? { plan: plan.plan } : {}),
      reportedAt: deps.now(),
    }))
    deps.changed()
    return { ok: true, problems: [] }
  }

  function onActivity(taskId: string, n: number, activity: Activity): void {
    const a = c.findTask(taskId)?.adjustment
    if (!a || a.n !== n) return
    const at = activity.at ?? 0
    if (a.status !== 'assessing') {
      if (activity.state === 'working' && at > (a.settledAt ?? 0)) {
        c.soon(taskId, async () => {
          if (c.findTask(taskId)?.adjustment?.n !== n) return
          c.patchTask(taskId, (t) => ({ ...t, status: back(t), waiting: undefined, adjustment: { ...t.adjustment!, status: 'assessing', reportedAt: undefined, askedAt: at } }))
          deps.changed()
        })
      }
      return
    }
    if (activity.state !== 'waiting' || at <= (a.askedAt ?? a.startedAt)) return
    if (activity.waitingFor === 'permission') return c.soon(taskId, async () => failed(taskId, '評估調整的 agent 等你確認權限，在 Terminal 處理'))
    if (activity.waitingFor !== 'input') return
    c.soon(taskId, async () => {
      const mine = () => {
        const now = c.findTask(taskId)?.adjustment
        return now && now.n === n && now.status === 'assessing' && now.askedAt === a.askedAt ? now : null
      }
      const now = mine()
      if (!now) return
      if (now.reportedAt) return settle(taskId)
      const reply = await c.replyAt(keyOf(taskId, now))
      const after = mine()
      if (!after) return
      if (after.reportedAt) return settle(taskId)
      // One that left something running carries on by itself when that ends, unless it asked first.
      if (activity.background && !(reply && endsOnQuestion(reply))) return
      failed(taskId, '評估停下來了，還沒有結果', reply)
    })
  }

  function back(task: CanvasTask): CanvasTask['status'] {
    const was = task.adjustment!.paused.status
    return !task.placement ? 'confirmed' : was === 'queued' ? 'queued' : 'running'
  }

  /** The assessment is in and its turn is over. */
  async function settle(taskId: string): Promise<void> {
    const task = c.requireTask(taskId)
    const a = task.adjustment!
    if (a.effect === 'none') {
      const text = mergeTexts(a.texts)
      note(taskId, { at: deps.now(), texts: a.texts.map((t) => t.text), effect: 'none', by: 'user', ...(a.reason ? { reason: a.reason } : {}) })
      return close(taskId, text)
    }
    // A small change that grew keeps what it has; the bigger flow only adds to it.
    const hasWork = a.effect === 'flow' && !task.quick && Boolean(task.worktreePath) && Boolean(await c.workBlocker(task))
    patch(taskId, (x) => ({ ...x, hasWork, status: 'proposed', settledAt: deps.now() }))
    const loop = a.effect === 'flow' ? LOOP_FOR_KIND[a.kind!] ?? undefined : task.placement?.templateId ?? task.suggestedLoop
    const gate = c.gateOf(loop)
    if (a.effect === 'separate') {
      if (gate === 'auto') return separate(taskId, '關卡設定為「全自動」')
    } else if (!hasWork && !a.plan?.affects.length) {
      const scope = draftScope(taskId, a.n)
      const pass = gatePass([gate], scopeSize(scope, 1), scope)
      if (pass) return apply(taskId, pass.reason)
    }
    propose(taskId)
  }

  /** The person decides about the new version. */
  function propose(taskId: string): void {
    const { adjustment: a, placement: p, worktreePath } = c.requireTask(taskId)
    const restart = p && worktreePath ? p.nodes[restartAt(p, a!.plan?.tests ?? false).index]?.name ?? null : null
    c.wait(taskId, { kind: 'adjust', reason: adjustReason(a!, restart) })
  }

  /** It is over, and the person was never asked: that could not be written down. */
  async function askAgain(taskId: string): Promise<void> {
    if (c.requireTask(taskId).adjustment!.status === 'proposed') propose(taskId)
    else c.wait(taskId, { kind: 'adjust', reason: '評估停下來了，還沒有結果' })
  }

  function draftScope(taskId: string, n: number) {
    const parsed = parseScope(read(dirOf(taskId, n)).scope ?? '')
    return 'scope' in parsed ? parsed.scope : undefined
  }

  function note(taskId: string, record: AdjustmentRecord): void {
    c.patchTask(taskId, (t) => ({ ...t, adjustments: [...(t.adjustments ?? []), record] }))
  }

  async function endSession(taskId: string, a: Adjustment): Promise<void> {
    deps.untrack(keyOf(taskId, a))
    await deps.killSession(keyOf(taskId, a)).catch(() => {})
  }

  /** Nothing about the spec changed: back to where it was, with the text when there is one. */
  async function close(taskId: string, text?: string): Promise<void> {
    // Its session first: a host that ends in between must not leave one that nobody knows of.
    await endSession(taskId, c.requireTask(taskId).adjustment!)
    const a = c.requireTask(taskId).adjustment!
    c.patchTask(taskId, (t) => ({ ...t, adjustment: undefined, status: a.paused.status, waiting: a.paused.waiting }))
    deps.changed()
    discard(dirOf(taskId, a.n))
    await goOn(taskId, a.paused, text)
  }

  /** From where the task stands: what it waits for has not changed. */
  async function goOn(taskId: string, paused: Adjustment['paused'], text?: string): Promise<void> {
    const task = c.requireTask(taskId)
    const node = currentNode(task)
    const run = currentRun(task)
    const keep = () => {
      if (text) c.patchTask(taskId, (t) => ({ ...t, hints: [...(t.hints ?? []), text] }))
      deps.changed()
    }
    // It stood outside its flow, or waits its turn; the person may have started it since.
    if (!node || task.placement!.queued || paused.status === 'confirmed') {
      keep()
      return c.pump()
    }
    const inSession = run && !SESSIONLESS.includes(node.kind) && !run.idleAt
    if (node.kind === 'watch_pr' && !inSession) {
      if (text) return c.handPrEvent(taskId, node, `使用者要你處理：\n${text}`)
      if (!paused.waiting) c.startWatch(taskId)
      return
    }
    if (inSession && (text || !paused.waiting || paused.waiting.kind === 'permission')) {
      const message = text ? `使用者補充（規格沒有改變）：\n\n${text}\n\n接著做剛才的工作；完成後照常回報，之前回報過也要再回報一次。` : GO_ON
      try {
        if (!(await c.tellRun(taskId, message, { hasReport: undefined }))) await c.rerun(taskId, message)
      } catch (err) {
        // Told with whatever it hears next.
        c.patchTask(taskId, (t) => ({ ...t, runs: t.runs.map((r) => (r.seq === run.seq ? { ...r, telling: message } : r)) }))
        if (c.requireTask(taskId).status !== 'waiting') c.wait(taskId, { kind: 'session_lost', reason: `「${node.name}」沒能接著做：${(err as Error).message.slice(0, 300)}` })
      }
      return
    }
    keep()
    if (!paused.waiting) await c.startTask(taskId)
  }

  /** The new version takes over: the old one is kept, its reviews no longer count, and coding starts again. */
  async function apply(taskId: string, auto?: string): Promise<void> {
    const task = c.requireTask(taskId)
    const a = task.adjustment!
    const dir = deps.taskDir(taskId)
    const version = currentVersion(task) + 1
    const before = read(dir)
    const draft = read(dirOf(taskId, a.n))
    copy(dir, versionDir(taskId, version - 1))
    copy(dirOf(taskId, a.n), dir)
    const scope = draftScope(taskId, a.n)
    const approval = { by: auto ? 'auto' as const : 'user' as const, ...(auto ? { reason: auto } : {}), ...(scope ? { size: scopeSize(scope, 1) } : {}), at: deps.now() }
    const flow = a.effect === 'flow' && !a.hasWork ? LOOP_FOR_KIND[a.kind!] : null
    const template = flow ? deps.read().templates.find((t) => t.id === flow) : undefined
    // Grown out of the small flow: its commits stay, and coding goes on in the new one.
    const grown = Boolean(template && task.quick && task.worktreePath)
    const nodes = template && withRoleAgents(structuredClone(template.nodes), deps.read().settings.roles)
    const restart = task.placement ? restartAt(task.placement, a.plan?.tests ?? false) : null
    // It has not begun, or not begun again: a dependency, a free slot or the night comes first.
    const queued = Boolean(task.placement?.queued)
    await endSession(taskId, a)
    if (task.placement && !queued) await c.endRun(taskId, 'sent_back')
    const news = [
      `規格更新成 v${version}，以這一版為準；舊版的驗收與審查結果不算數。`,
      ...(a.plan?.changes ?? []).map((x) => `- ${x}`),
      ...(a.plan?.keeps.length ? ['', '已完成而且要保留的部分：', ...a.plan.keeps.map((x) => `- ${x}`)] : []),
      '',
      '已有的 commit 和還沒 commit 的變動都還在。不再需要的程式碼用新的 commit 移除，不要改寫歷史。',
    ].join('\n')
    c.patchTask(taskId, (t) => ({
      ...t,
      status: !t.placement ? 'confirmed' : queued ? 'queued' : 'running',
      waiting: undefined,
      adjustment: undefined,
      scope,
      approval,
      scopeAccepted: undefined,
      criteria: nextCriteria(t.criteria, before.spec, draft.spec ?? '', a.plan?.criteria),
      ...(template ? { kind: a.kind, quick: undefined, suggestedLoop: template.id, kindReason: a.reason } : {}),
      adjustments: [...(t.adjustments ?? []), {
        at: deps.now(),
        texts: a.texts.map((x) => x.text),
        effect: a.effect!,
        version,
        changes: a.plan?.changes ?? [],
        by: auto ? 'auto' : 'user',
        ...(auto ? { reason: auto } : {}),
      }],
      ...(t.placement && restart ? {
        placement: {
          ...t.placement,
          ...(template
            ? { templateId: template.id, templateName: template.name, version: template.version, nodes: nodes!, locks: [], ...(grown ? { index: Math.max(0, nodes!.findIndex((n) => n.kind === 'implement')) } : { index: 0, handoffSha: undefined, theirs: undefined, left: undefined }) }
            : { index: restart.index, locks: restart.locks }),
          rounds: {},
          feedback: t.worktreePath ? news : undefined,
          prEvent: undefined,
        },
      } : {}),
      // Stopped by the person: when it goes on, it starts from the coding step with the news.
      ...(t.parked ? { parked: template ? undefined : { ...t.parked, ...restartAt(t.parked, a.plan?.tests ?? false), rounds: {}, feedback: news } } : {}),
    }))
    discard(dirOf(taskId, a.n))
    deps.changed()
    if (!task.placement || queued) return c.pump()
    await c.startTask(taskId)
  }

  async function separate(taskId: string, auto?: string): Promise<void> {
    const task = c.requireTask(taskId)
    const a = task.adjustment!
    const made = await c.newTask(task, a.plan?.separate ?? mergeTexts(a.texts))
    note(taskId, { at: deps.now(), texts: a.texts.map((t) => t.text), effect: 'separate', by: auto ? 'auto' : 'user', madeId: made.id })
    // One the person had stopped already stands outside its flow.
    if (a.effect === 'flow' && task.placement) {
      await endSession(taskId, a)
      c.patchTask(taskId, (t) => ({ ...t, adjustment: undefined }))
      return c.stopLoop(taskId)
    }
    await close(taskId)
  }

  /** The person's answer to an assessment. */
  async function decide(taskId: string, action: AdjustAction): Promise<void> {
    const task = c.requireTask(taskId)
    const a = task.adjustment
    if (!a) fail('NOT_ADJUSTING', '這張任務沒有在調整')
    if (action === 'adjust_drop') return close(taskId)
    if (a.status === 'assessing' || !adjustActions(a).includes(action)) fail('INVALID_ACTION', `「${action}」不適用於這次調整`)
    switch (action) {
      case 'adjust_retry':
        patch(taskId, (x) => ({ ...x, reopened: undefined }))
        return assess(taskId, RETRY)
      case 'adjust_merge':
        return assess(taskId, '使用者決定併入這張任務，不另開。請把這段內容寫進 spec.md、plan.md 與 scope.json，用 --effect spec 回報。')
      case 'adjust_separate':
        return separate(taskId)
      case 'adjust_apply':
        return apply(taskId)
      case 'adjust_apply_all': {
        const text = mergeTexts(a.texts)
        const others = c.siblingsOf(task).filter((t) => a.plan!.affects.includes(t.title) && t.status !== 'done')
        await apply(taskId)
        for (const other of others) {
          const say = `「${task.title}」調整了規格，這張也要跟著更新：\n\n${text}`
          void (inCloud(other) && currentRun(other) ? c.tellCloud(other.id, say) : adjust(other.id, say)).catch(() => {})
        }
      }
    }
  }

  async function flowBlocker(task: CanvasTask): Promise<string | null> {
    if (task.status === 'done') return '任務已經完成'
    if (!deps.readText(path.join(deps.taskDir(task.id), 'spec.md'))) return '這張任務沒有規格'
    return task.worktreePath && !task.quick ? c.workBlocker(task) : null
  }

  /** Only a task whose branch holds none of its work can take another flow. */
  async function changeFlow(taskId: string, kind: ResearchKind): Promise<CanvasTask> {
    const task = c.requireTask(taskId)
    if (!LOOP_FOR_KIND[kind]) fail('INVALID_KIND', '只能改成新功能、Bug 修正或重構')
    if (kindOf(task) === kind && !task.quick) fail('SAME_FLOW', '已經是這個流程')
    const blocker = await flowBlocker(task)
    if (blocker) fail('HAS_CHANGES', `不能改流程：${blocker}`)
    if (task.quick) return upgrade(taskId, kind)
    return adjust(taskId, `使用者要把流程改成「${RESEARCH_KIND_LABELS[kind]}」。用 --effect flow --kind ${kind} 回報，並補齊這個類型需要的規格段落。`, kind)
  }

  /** 改成一般流程: a small change that turned out bigger gets the full spec, and what is committed stays. */
  function upgrade(taskId: string, kind = kindOf(c.requireTask(taskId)) ?? 'feature'): Promise<CanvasTask> {
    return adjust(taskId, `這張任務原本是「小改動」，實際的範圍比較大，要改成「${RESEARCH_KIND_LABELS[kind]}」流程。已經 commit 的內容會保留。照目前的改動補齊規格、plan.md 與 scope.json，用 --effect flow --kind ${kind} 回報。`, kind)
  }

  /** Every version's files, the latest last, and the draft in hand. */
  async function versions(taskId: string) {
    const task = c.requireTask(taskId)
    const latest = currentVersion(task)
    const list = Array.from({ length: latest }, (_, i) => {
      const version = i + 1
      const files = read(version === latest ? deps.taskDir(taskId) : versionDir(taskId, version))
      const record = task.adjustments?.find((x) => x.version === version)
      return { version, spec: files.spec, plan: files.plan, ...(record ? { record } : {}) }
    })
    const a = task.adjustment
    const files = a && a.effect !== 'none' && a.effect !== 'separate' && a.reportedAt ? read(dirOf(taskId, a.n)) : null
    return { versions: list, draft: files ? { spec: files.spec, plan: files.plan } : null, flowBlocker: await flowBlocker(task) }
  }

  /** The assessment's own session. */
  function target(task: CanvasTask): ProgressTarget {
    const a = task.adjustment!
    return { taskId: keyOf(task.id, a), agent: a.agent, worktreePath: dirOf(task.id, a.n), sessionId: a.agent === 'claude' ? a.sessionId : undefined, since: a.startedAt }
  }

  /** After a host restart. */
  async function resume(task: CanvasTask): Promise<void> {
    const a = task.adjustment!
    if (await deps.sessionAlive(keyOf(task.id, a))) return c.follow(target(task))
    if (a.status !== 'assessing' || a.quotaWait) return
    await c.guarded(task.id, async () => {
      const now = c.findTask(task.id)?.adjustment
      if (now?.n !== a.n || now.status !== 'assessing') return
      if (now.reportedAt) return settle(task.id)
      const times = now.reopened ?? 0
      if (times >= MAX_REOPENS) return failed(task.id, '評估調整的 session 已經結束（VibeFlow 重新啟動過）')
      patch(task.id, (x) => ({ ...x, reopened: times + 1 }))
      // What was added last may never have reached it.
      await assess(task.id, now.texts.length > 1 ? `${RETRY}\n\n使用者到目前為止的要求：\n${mergeTexts(now.texts)}` : RETRY)
    })
  }

  /** Carry on with an assessment something else had stopped. */
  const goOnAssessing = (taskId: string) => assess(taskId, RETRY)

  /** Its session ended while the host is up; the engine calls it inside the task's turn. */
  async function sessionEnded(taskId: string, n: number): Promise<void> {
    const a = c.findTask(taskId)?.adjustment
    if (!a || a.n !== n || a.status !== 'assessing' || a.quotaWait) return
    if (a.reportedAt) return settle(taskId)
    failed(taskId, '評估的 session 結束了，還沒有結果', deps.lastReply(keyOf(taskId, a))?.trim())
  }

  return { target, sessionEnded, failed, askAgain, goOn: goOnAssessing, adjust, report, onActivity, decide, changeFlow, upgrade, versions, resume, dirOf, endSession }
}
