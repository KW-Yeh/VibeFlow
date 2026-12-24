/*
 * What a phone may see, built field by field (spec.md, S4). Nothing here is a
 * copy of a card or a task: a field added to those stays on the computer until
 * someone adds it below. Free text goes through `hide`, which takes this
 * computer's folders out of it.
 */
import { createHash } from 'node:crypto'
import { adjustSessionKey, currentRun, nodeSessionKey, researchSessionKey, type CanvasState } from '../canvas'
import { nightTasks, shiftOpen } from '../canvas-night'
import { cardState } from '../card-state'
import {
  clock, confirmChoices, confirmLabel, factoryLists, outcomeLine, planAsk, statusLine, stepsOf, taskAsk, typeLabel, type FactoryItem,
} from '../factory-view'
import type { TaskProgress } from '../progress'
import type { BoardState, Task } from '../store'
import { verifyQueueItem } from '../taste-display'
import { itemKey, MAX_DONE, type RemoteDetail, type RemoteTurn, type ItemKey, type RemoteAction, type RemoteAsk, type RemoteComposer, type RemoteItem, type RemoteState } from './protocol'

export interface SnapshotSource {
  board: BoardState
  canvas: CanvasState
  progress(sessionKey: string): TaskProgress | null
  /** Sessions running now. */
  alive: ReadonlySet<string>
  projects: readonly { path: string; name: string }[]
  /** The home folder, hidden with every project and worktree. */
  home: string
  tasteOf(entryId: string): string | null
  now: number
}

const hash = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('base64url').slice(0, 22)

/** A project's name on the wire; the host turns it back into the folder. */
export const projectId = (path: string) => hash('project', path)

/** The session whose terminal and conversation an item has. */
export function sessionKeyOf(item: { kind: 'card'; card: Task } | FactoryItem): string | null {
  if (item.kind === 'card') return item.card.id
  if (item.kind === 'plan') return researchSessionKey(item.id)
  if (item.task.adjustment) return adjustSessionKey(item.id, item.task.adjustment.n)
  const run = currentRun(item.task)
  return run ? nodeSessionKey(item.id, run.seq) : null
}

// ---------------------------------------------------------------- folders

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Every way this machine's tools write a folder: C:\a, C:/a, C:\\a in JSON, /c/a in Git Bash. */
function spellings(folder: string): string[] {
  const plain = folder.replace(/[\\/]+$/, '')
  if (plain.length < 2) return []
  const drive = plain.match(/^([A-Za-z]):[\\/]/)
  const parts = plain.split(/[\\/]+/)
  const any = parts.map(escape).join('[\\\\/]+')
  if (!drive) return [any]
  return [any, `/${drive[1]}/${parts.slice(1).map(escape).join('/')}`]
}

export function createHider(source: Pick<SnapshotSource, 'board' | 'canvas' | 'projects' | 'home'>): (text: string) => string {
  const labels = new Map<string, string>()
  const add = (folder: string | undefined, label: string) => { if (folder) labels.set(folder, label) }
  add(source.home, '~')
  for (const p of source.projects) add(p.path, `<${p.name}>`)
  for (const t of [...source.board.backlog, ...source.board.in_progress, ...source.board.done, ...source.canvas.tasks]) {
    add(t.projectPath, `<${t.projectName ?? '專案'}>`)
    add(t.workspacePath, '<工作區>')
    add(t.worktreePath, '<工作目錄>')
  }
  for (const r of source.canvas.researches) add(r.projectPath, `<${r.projectName}>`)
  // The longest first, so a worktree is not half-hidden by its project.
  const rules = [...labels].sort((a, b) => b[0].length - a[0].length)
    .flatMap(([folder, label]) => spellings(folder).map((s) => ({ re: new RegExp(`${s}(?![A-Za-z0-9_-])`, 'gi'), label })))
  return (text) => rules.reduce((out, { re, label }) => out.replace(re, () => label), text)
}

// ---------------------------------------------------------------- cards

const DENY: RemoteAction = {
  id: 'deny', label: '拒絕並說明',
  input: { kind: 'text', placeholder: '告訴 agent 為什麼不行、要改成怎麼做', submitLabel: '拒絕並送出', optional: true },
}
const TERMINAL: RemoteAction = { id: 'terminal', label: '打開終端機畫面', local: 'terminal' }
const REPLY: RemoteAction = { id: 'reply', label: '回覆', local: 'reply' }
const UNKNOWN_DIALOG = '這是選擇題，或 VibeFlow 看不到它要做什麼，所以不提供「允許」。'

/** The dialog's buttons and content, the same for a card and a factory step. */
function permission(request: { tool: string; text: string; note?: string; truncated?: boolean } | undefined, hide: (t: string) => string): Pick<RemoteAsk, 'question' | 'evidence' | 'body' | 'actions'> {
  if (!request || request.truncated) {
    return { question: 'agent 跳出對話框，要請你回答', evidence: [request ? '內容太長，手機上看不完整，所以不提供「允許」。' : UNKNOWN_DIALOG], actions: [{ ...TERMINAL, primary: true }] }
  }
  return {
    question: request.tool === 'Bash' ? 'agent 要執行指令，要允許嗎？' : `agent 要使用 ${request.tool}，要允許嗎？`,
    evidence: request.note ? [hide(request.note)] : [],
    body: { kind: 'code', text: hide(request.text) },
    actions: [DENY, { id: 'allow', label: '允許一次', primary: true }],
  }
}

function cardAsk(task: Task, progress: TaskProgress | null, source: SnapshotSource, hide: (t: string) => string): RemoteAsk | undefined {
  const state = cardState(task, progress)
  const activity = progress?.activity
  const since = state.at ?? task.launchedAt ?? 0
  const id = (...parts: unknown[]) => hash('card', task.id, state.kind, ...parts)
  if (state.kind === 'stuck') {
    if (!task.launchError && activity?.waitingFor === 'permission') {
      return { id: id('permission', activity.request?.id ?? activity.at), order: 1, since, ...permission(activity.request, hide) }
    }
    return {
      id: id(state.detail), order: 1, since, question: 'agent 卡住了', evidence: state.detail ? [hide(state.detail)] : [],
      actions: source.alive.has(task.id) ? [TERMINAL, { ...REPLY, primary: true }] : [],
    }
  }
  if (state.kind === 'verify_needs_you') {
    const shown = verifyQueueItem(task, source.tasteOf)
    return {
      id: id(task.tasteVerify?.updatedAt), order: 3, since, question: '驗收後需要你決定',
      evidence: [...(shown?.facts ?? []), ...(shown?.details ?? []), ...(shown?.more ? [shown.more] : [])].map(hide),
      actions: [{ id: 'verify_accept', label: '接受現況' }, { id: 'verify_again', label: '交給 agent 再修一次', primary: true }],
    }
  }
  if (state.kind === 'stopped' && state.at) {
    return {
      id: id(state.at), order: 4, since, question: 'agent 做完停下來了', evidence: [],
      ...(progress?.lastReply ? { body: { kind: 'text' as const, text: hide(progress.lastReply) } } : {}),
      actions: [{ id: 'seen', label: '標成已讀', local: 'seen' }, { ...REPLY, primary: true }],
    }
  }
  return undefined
}

function runningCard(task: Task, source: SnapshotSource, hide: (t: string) => string): RemoteItem {
  const progress = source.progress(task.id)
  const state = cardState(task, progress)
  const alive = source.alive.has(task.id)
  const ask = cardAsk(task, progress, source, hide)
  const blocked = progress?.activity.waitingFor === 'permission'
  const todos = progress?.todos
  const composer: RemoteComposer = {
    mode: 'card',
    placeholder: '傳訊息給 agent',
    ...(!alive ? { off: 'agent 沒有在執行，訊息送不進去。' } : blocked ? { off: '先處理上面的請求，才能傳訊息。' } : {}),
  }
  const base = card(task, state.kind === 'stopped' ? 'stopped' : ask ? 'waiting' : 'working')
  return {
    ...base,
    line: hide(state.kind === 'working' ? state.detail ?? state.label : state.detail ? `${state.label} · ${state.detail}` : state.label),
    ...(state.at && state.kind !== 'working' ? { at: state.at } : {}),
    ...(todos?.length ? { todos: { done: todos.filter((t) => t.status === 'completed').length, total: todos.length } } : {}),
    ...(ask ? { ask } : {}),
    composer,
    ...(alive ? { hasScreen: true } : { canResume: true }),
  }
}

const card = (task: Task, state: RemoteItem['state']): RemoteItem => ({
  key: itemKey('card', task.id), kind: 'card', title: task.title, project: task.projectName ?? '', state, line: '',
  ...(task.outcome?.pr ? { pr: { number: task.outcome.pr.number, url: task.outcome.pr.url } } : {}),
})

// ---------------------------------------------------------------- factory

/** Held down before they run: they end something or skip a check. */
const HOLD = new Set(['stop', 'force', 'treat_done'])

function factoryAsk(item: FactoryItem, source: SnapshotSource, hide: (t: string) => string): RemoteAsk | undefined {
  if (item.kind === 'plan') {
    const { plan } = item
    const ready = plan.status === 'awaiting_confirm' && !plan.autoPass
    if (!ready && plan.status !== 'waiting') return undefined
    const asked = planAsk(plan)
    const proposals = plan.proposals ?? []
    const startable = proposals.filter((p) => p.loop).length
    const spec: RemoteAction = { id: 'spec', label: '看完整規格', local: 'spec' }
    return {
      id: hash('plan', plan.id, plan.status, plan.reportedAt, plan.waiting?.at, proposals),
      order: 2, since: plan.waiting?.at ?? plan.reportedAt ?? 0, question: asked.title,
      evidence: [asked.stopped, asked.summary, ...(ready ? proposals.map((p, i) => `任務 ${i + 1}：${p.title}`) : [])].filter((x): x is string => Boolean(x)).map(hide),
      ...(asked.questions.length ? { questions: asked.questions.map((q) => ({ question: hide(q.question), suggestion: hide(q.suggestion) })) } : {}),
      actions: ready
        ? [spec, ...(proposals.length ? confirmChoices(plan, startable).map((s, i, all): RemoteAction => ({ id: `confirm_${s}`, label: confirmLabel(s, startable, proposals.length), ...(i === all.length - 1 ? { primary: true } : {}) })) : [])]
        : [{ id: 'continue', label: '繼續規劃', primary: true }],
    }
  }
  const { task } = item
  const w = task.waiting
  const asked = taskAsk(task)
  if (!w || !asked) return undefined
  const id = hash('task', task.id, w.kind, w.at, w.request?.id, task.placement?.index, task.adjustment?.n, task.adjustment?.texts.length)
  const base = { id, order: w.kind === 'permission' ? 1 : 2, since: w.at }
  const actions = asked.offers.map((o): RemoteAction => ({
    id: o.id, label: o.label.replace(/…$/, ''),
    ...(o.primary ? { primary: true } : {}),
    ...(HOLD.has(o.id) ? { hold: true } : {}),
    ...(o.input ? { input: o.input } : {}),
  }))
  if (w.kind === 'permission') {
    return { ...base, ...permission(w.request, hide), actions: [...permission(w.request, hide).actions, ...actions.filter((a) => a.id === 'stop')] }
  }
  const spec: RemoteAction[] = w.kind === 'adjust' ? [{ id: 'spec', label: '看規格', local: 'spec' }] : []
  const alive = source.alive.has(sessionKeyOf(item) ?? '')
  return {
    ...base,
    question: asked.title,
    evidence: asked.evidence.map(hide),
    ...(w.message ? { body: { kind: 'text' as const, text: hide(w.message) } } : {}),
    // A session that ended cannot take an answer.
    actions: [...spec, ...actions.filter((a) => a.id !== 'reply' || alive)],
  }
}

function factoryComposer(item: FactoryItem): RemoteComposer | undefined {
  if (item.kind === 'plan') {
    return item.plan.status === 'confirmed' || item.plan.status === 'concluded'
      ? undefined
      : { mode: 'plan', placeholder: '補充規劃', hint: '補充的內容會讓規劃更新規格。' }
  }
  const { task } = item
  if (task.status === 'done') return undefined
  const kind = task.waiting?.kind
  if (kind === 'permission') return { mode: 'adjust', placeholder: '傳訊息給 agent', off: '先處理上面的請求，才能傳訊息。' }
  if (kind === 'question' || kind === 'no_report') return { mode: 'answer', placeholder: '回答 agent' }
  return { mode: 'adjust', placeholder: '追加或調整', hint: task.status === 'running' ? '送出後會暫停目前的步驟，先評估要不要改規格。' : '送出後會先評估要不要改規格。' }
}

function factoryItem(item: FactoryItem, source: SnapshotSource, hide: (t: string) => string): RemoteItem {
  const ask = factoryAsk(item, source, hide)
  const done = item.kind === 'task' ? item.task.status === 'done' : ['confirmed', 'concluded'].includes(item.plan.status)
  const idle = item.kind === 'task' && (item.task.status === 'confirmed' || item.task.status === 'queued')
  const composer = factoryComposer(item)
  const session = sessionKeyOf(item)
  const pr = item.kind === 'task' ? item.task.pr : undefined
  const at = item.kind === 'task' ? item.task.doneAt : undefined
  return {
    key: itemKey(item.kind, item.id), kind: item.kind, title: item.title, project: item.projectName,
    state: done ? 'done' : ask ? 'waiting' : idle ? 'idle' : 'working',
    line: hide(done ? outcomeLine(item) : statusLine(item, source.canvas.tasks, source.now)),
    ...(at ? { at } : {}),
    type: typeLabel(item, source.canvas.templates),
    steps: stepsOf(item, source.canvas.templates).map((s) => s.state),
    ...(pr ? { pr: { number: pr.number, url: pr.url } } : {}),
    ...(ask ? { ask } : {}),
    ...(composer ? { composer } : {}),
    ...(item.kind === 'task' && item.task.status === 'confirmed' && item.task.suggestedLoop && !item.task.adjustment ? { canStart: true } : {}),
    ...(session && source.alive.has(session) && !done ? { hasScreen: true } : {}),
    hasSpec: true,
  }
}

// ---------------------------------------------------------------- all of it

const doneFirst = (tasks: readonly Task[]) => [...tasks].sort((a, b) => (b.outcome?.capturedAt ?? 0) - (a.outcome?.capturedAt ?? 0)).slice(0, MAX_DONE)

export function buildState(source: SnapshotSource): RemoteState {
  const hide = createHider(source)
  const items: Record<ItemKey, RemoteItem> = {}
  const put = (item: RemoteItem): ItemKey => { items[item.key] = { ...item, title: hide(item.title).slice(0, 200) }; return item.key }
  const { board, canvas } = source

  const todo = board.backlog.map((t) => put({
    ...card(t, 'idle'),
    line: hide(t.launchError ? `開始失敗：${t.launchError}` : (t.description ?? '').split('\n').find((l) => l.trim())?.trim().slice(0, 140) ?? ''),
    canStart: true,
  }))
  const running = board.in_progress.map((t) => put(runningCard(t, source, hide)))
  const done = doneFirst(board.done).map((t) => put({ ...card(t, 'done'), line: t.outcome?.pr ? `完成 · PR #${t.outcome.pr.number}` : '完成', ...(t.outcome ? { at: t.outcome.capturedAt } : {}) }))

  const lists = factoryLists(canvas)
  const factory = (list: FactoryItem[]) => list.map((i) => put(factoryItem(i, source, hide)))
  const night = nightTasks(canvas).filter((t) => t.status !== 'waiting').map((task, i) => {
    const item: FactoryItem = { kind: 'task', id: task.id, title: task.title, projectName: task.projectName, projectPath: task.projectPath, task }
    return put({ ...factoryItem(item, source, hide), line: `夜班第 ${i + 1} 張` })
  })
  const shift = shiftOpen(canvas) ? canvas.shift : null
  return {
    items,
    lists: {
      board: { todo, running, done },
      factory: { waiting: factory(lists.waiting), running: factory(lists.running), night, done: factory(lists.done.slice(0, MAX_DONE)) },
    },
    night: { active: Boolean(shift), ...(shift ? { until: clock(shift.endsAt) } : {}) },
    projects: source.projects.map((p) => ({ id: projectId(p.path), name: p.name })),
  }
}


/** An open item: what the list has no room for. */
export function buildDetail(source: SnapshotSource, target: { kind: 'card'; id: string; card: Task } | FactoryItem, turns: RemoteTurn[]): RemoteDetail {
  const hide = createHider(source)
  const description = target.kind === 'card' ? target.card.description : target.kind === 'plan' ? target.plan.background : undefined
  const said = turns.map((t) => ({ role: t.role, text: hide(t.text) }))
  if (target.kind === 'card') return { item: itemKey('card', target.id), ...(description ? { description: hide(description) } : {}), turns: said }
  const reports = target.kind === 'task' ? target.task.runs.filter((r) => r.hasReport).map((r) => ({ seq: r.seq, label: r.nodeName })) : []
  return {
    item: itemKey(target.kind, target.id),
    ...(description ? { description: hide(description) } : {}),
    steps: stepsOf(target, source.canvas.templates).map((s) => ({ label: s.label, state: s.state })),
    turns: said,
    ...(reports.length ? { reports } : {}),
  }
}
