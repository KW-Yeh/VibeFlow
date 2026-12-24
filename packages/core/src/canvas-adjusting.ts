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
  gatePass,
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

export interface AdjustContext {
  deps: CanvasDeps
  fail(code: string, message: string): never
  guarded<T>(id: string, fn: () => Promise<T>): Promise<T>
  findTask(id: string): CanvasTask | undefined
  requireTask(id: string): CanvasTask
  patchTask(id: string, fn: (t: CanvasTask) => CanvasTask): CanvasTask | undefined
  patchRun(taskId: string, seq: number, fn: (r: NodeRun) => NodeRun): void
  wait(taskId: string, w: Omit<CanvasWaiting, 'at'>): void
  pump(): void
  enterNode(taskId: string, index: number, feedback?: string): Promise<void>
  startTask(taskId: string): Promise<void>
  startWatch(taskId: string): void
  handPrEvent(taskId: string, node: LoopNode, event: string): Promise<void>
  reopenRun(task: CanvasTask, node: LoopNode, run: NodeRun, message: string): Promise<void>
  endRun(taskId: string, result: 'sent_back' | 'stopped'): Promise<void>
  stopLoop(taskId: string): Promise<void>
  workBlocker(task: CanvasTask): Promise<string | null>
  siblingsOf(task: CanvasTask): CanvasTask[]
  gateOf(templateId: string | undefined): PlanGate | undefined
  newTask(from: CanvasTask, text: string): Promise<Research>
}

type Adjustment = NonNullable<CanvasTask['adjustment']>

const FILES = ['spec.md', 'plan.md', 'scope.json'] as const
const GO_ON = '使用者取消了調整。規格沒有改變，從剛才中斷的地方繼續；完成後照常回報，之前回報過也要再回報一次。'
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
        if (task.scope && !fs.existsSync(draftOfScope)) fs.writeFileSync(draftOfScope, JSON.stringify(task.scope, null, 2))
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
    if (doing?.state === 'working' || doing?.waitingFor === 'permission') deps.keys(key, '\x1b')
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
        await deps.deliver(key, frameMessage('person', more))
        return
      }
      const resume = Boolean(more) && a.agent === 'claude'
      const cwd = dirOf(taskId, a.n)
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
        prompt: adjustPrompt(brief),
        ...(resume && more ? { resumePrompt: frameMessage('person', more) } : {}),
        cwd,
        sessionId: a.sessionId,
        resume,
        readDirs: a.agent === 'claude' ? folders : [],
        denyWrite: folders,
        codexSandbox: 'workspace-write',
      })
      await deps.startSession(key, cwd, command)
      deps.track({ taskId: key, agent: a.agent, worktreePath: cwd, sessionId: a.agent === 'claude' ? a.sessionId : undefined, since: a.startedAt })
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
    const problems = adjustProblems(input.effect, kind, read(deps.taskDir(taskId)), { spec: files.spec, plan: files.plan, tasks: null, conclusion: null, scope: files.scope }, plan)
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
        void c.guarded(taskId, async () => {
          if (c.findTask(taskId)?.adjustment?.n !== n) return
          c.patchTask(taskId, (t) => ({ ...t, status: back(t), waiting: undefined, adjustment: { ...t.adjustment!, status: 'assessing', reportedAt: undefined, askedAt: at } }))
          deps.changed()
        })
      }
      return
    }
    if (activity.state !== 'waiting' || at <= (a.askedAt ?? a.startedAt)) return
    if (activity.waitingFor === 'permission') return void c.guarded(taskId, async () => failed(taskId, '評估調整的 agent 等你確認權限，在 Terminal 處理'))
    if (activity.waitingFor !== 'input' || (activity.background && !a.reportedAt)) return
    void c.guarded(taskId, async () => {
      const now = c.findTask(taskId)?.adjustment
      if (!now || now.n !== n || now.status !== 'assessing' || now.askedAt !== a.askedAt) return
      if (now.reportedAt) return settle(taskId)
      failed(taskId, '評估停下來了，還沒有結果', deps.lastReply(keyOf(taskId, now))?.trim())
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
    const hasWork = a.effect === 'flow' && Boolean(task.worktreePath) && Boolean(await c.workBlocker(task))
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
    const next = c.requireTask(taskId)
    const p = next.placement
    const restart = p && next.adjustment!.paused.status !== 'queued' ? p.nodes[restartAt(p, a.plan?.tests ?? false).index]?.name ?? null : null
    c.wait(taskId, { kind: 'adjust', reason: adjustReason(next.adjustment!, restart) })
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
    const a = c.requireTask(taskId).adjustment!
    c.patchTask(taskId, (t) => ({ ...t, adjustment: undefined, waiting: undefined, status: a.paused.status }))
    deps.changed()
    await endSession(taskId, a)
    discard(dirOf(taskId, a.n))
    await goOn(taskId, a.paused, text)
  }

  async function goOn(taskId: string, paused: Adjustment['paused'], text?: string): Promise<void> {
    const task = c.requireTask(taskId)
    const node = currentNode(task)
    const run = currentRun(task)
    const keep = () => {
      if (text) c.patchTask(taskId, (t) => ({ ...t, hints: [...(t.hints ?? []), text] }))
    }
    const restore = () => {
      if (paused.waiting) c.patchTask(taskId, (t) => ({ ...t, status: 'waiting', waiting: paused.waiting }))
      deps.changed()
      c.pump()
    }
    if (!task.placement || !node || paused.status === 'queued' || paused.status === 'confirmed') {
      keep()
      return restore()
    }
    const inSession = run && !SESSIONLESS.includes(node.kind) && !run.idleAt
    if (node.kind === 'watch_pr' && !inSession) {
      if (text) return c.handPrEvent(taskId, node, `使用者要你處理：\n${text}`)
      if (paused.waiting) return restore()
      return c.startWatch(taskId)
    }
    if (inSession && (text || !paused.waiting || paused.waiting.kind === 'permission')) {
      const message = text ? `使用者補充（規格沒有改變）：\n\n${text}\n\n接著做剛才的工作；完成後照常回報，之前回報過也要再回報一次。` : GO_ON
      c.patchTask(taskId, (t) => ({ ...t, status: 'running', waiting: undefined }))
      c.patchRun(taskId, run.seq, (r) => ({ ...r, resumedAt: deps.now(), reportedAt: undefined, hasReport: undefined, verdict: undefined }))
      deps.changed()
      const key = nodeSessionKey(taskId, run.seq)
      try {
        if (await deps.sessionAlive(key)) await deps.deliver(key, message)
        else if (run.sessionId) await c.reopenRun(task, node, run, message)
        else {
          await c.endRun(taskId, 'stopped')
          await c.enterNode(taskId, task.placement.index, message)
        }
      } catch (err) {
        c.wait(taskId, { kind: 'session_lost', reason: `「${node.name}」沒能接著做：${(err as Error).message.slice(0, 300)}` })
      }
      return
    }
    keep()
    if (paused.waiting) return restore()
    if (!task.worktreePath) return c.startTask(taskId)
    return c.enterNode(taskId, task.placement.index)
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
    const restart = task.placement ? restartAt(task.placement, a.plan?.tests ?? false) : null
    await endSession(taskId, a)
    if (task.placement && a.paused.status !== 'queued') await c.endRun(taskId, 'sent_back')
    c.patchTask(taskId, (t) => ({
      ...t,
      status: a.paused.status === 'waiting' ? 'running' : a.paused.status,
      waiting: undefined,
      adjustment: undefined,
      scope,
      approval,
      scopeAccepted: undefined,
      criteria: nextCriteria(t.criteria, before.spec, draft.spec ?? '', a.plan?.criteria),
      ...(template ? { kind: a.kind, suggestedLoop: template.id, kindReason: a.reason } : {}),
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
            ? { templateId: template.id, templateName: template.name, version: template.version, nodes: structuredClone(template.nodes), index: 0, locks: [], handoffSha: undefined }
            : a.paused.status === 'queued' ? {} : { index: restart.index, locks: restart.locks }),
          rounds: {},
        },
      } : {}),
    }))
    discard(dirOf(taskId, a.n))
    deps.changed()
    const next = c.requireTask(taskId)
    if (!next.placement || a.paused.status === 'queued') return c.pump()
    if (!next.worktreePath) return c.startTask(taskId)
    const lines = [
      `規格更新成 v${version}，以這一版為準；舊版的驗收與審查結果不算數。`,
      ...(a.plan?.changes ?? []).map((x) => `- ${x}`),
      ...(a.plan?.keeps.length ? ['', '已完成而且要保留的部分：', ...a.plan.keeps.map((x) => `- ${x}`)] : []),
      '',
      '已有的 commit 和還沒 commit 的變動都還在。不再需要的程式碼用新的 commit 移除，不要改寫歷史。',
    ]
    await c.enterNode(taskId, next.placement.index, lines.join('\n'))
  }

  async function separate(taskId: string, auto?: string): Promise<void> {
    const task = c.requireTask(taskId)
    const a = task.adjustment!
    const made = await c.newTask(task, a.plan?.separate ?? mergeTexts(a.texts))
    note(taskId, { at: deps.now(), texts: a.texts.map((t) => t.text), effect: 'separate', by: auto ? 'auto' : 'user', madeId: made.id })
    if (a.effect === 'flow') {
      c.patchTask(taskId, (t) => ({ ...t, adjustment: undefined }))
      await endSession(taskId, a)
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
        return assess(taskId, '接著完成這次評估，做完照格式回報。')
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
        for (const other of others) void adjust(other.id, `「${task.title}」調整了規格，這張也要跟著更新：\n\n${text}`).catch(() => {})
      }
    }
  }

  async function flowBlocker(task: CanvasTask): Promise<string | null> {
    if (task.status === 'done') return '任務已經完成'
    if (!deps.readText(path.join(deps.taskDir(task.id), 'spec.md'))) return '這張任務沒有規格'
    return task.worktreePath ? c.workBlocker(task) : null
  }

  /** Only a task whose branch holds none of its work can take another flow. */
  async function changeFlow(taskId: string, kind: ResearchKind): Promise<CanvasTask> {
    const task = c.requireTask(taskId)
    if (!LOOP_FOR_KIND[kind]) fail('INVALID_KIND', '只能改成新功能、Bug 修正或重構')
    if (kindOf(task) === kind) fail('SAME_FLOW', '已經是這個流程')
    const blocker = await flowBlocker(task)
    if (blocker) fail('HAS_CHANGES', `不能改流程：${blocker}`)
    return adjust(taskId, `使用者要把流程改成「${RESEARCH_KIND_LABELS[kind]}」。用 --effect flow --kind ${kind} 回報，並補齊這個類型需要的規格段落。`, kind)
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

  /** After a host restart. */
  async function resume(task: CanvasTask): Promise<void> {
    const a = task.adjustment!
    const key = keyOf(task.id, a)
    if (await deps.sessionAlive(key)) {
      deps.track({ taskId: key, agent: a.agent, worktreePath: dirOf(task.id, a.n), sessionId: a.agent === 'claude' ? a.sessionId : undefined, since: a.startedAt })
      return
    }
    if (a.status !== 'assessing') return
    if (a.reportedAt) return c.guarded(task.id, () => settle(task.id))
    failed(task.id, '評估調整的 session 已經結束（VibeFlow 重新啟動過）')
  }

  return { adjust, report, onActivity, decide, changeFlow, versions, resume, dirOf, endSession }
}
