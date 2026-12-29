/*
 * What a phone may see, built field by field (spec.md, S4). Nothing here is a
 * copy of a card or a task: a field added to those stays on the computer until
 * someone adds it below. Free text goes through `hide`, which takes this
 * computer's folders out of it.
 */
import { createHash } from 'node:crypto'
import type { CanvasState } from '../canvas'
import { orderOpen } from '../canvas-stages'
import { nightTasks, shiftOpen } from '../canvas-night'
import { cardState } from '../card-state'
import {
  LEFT_WORK, clock, confirmChoices, confirmLabel, doingNow, factoryLists, leftWork, outcomeLine, planAsk, planStop, sessionOf, statusLine, stepsOf, taskAsk, typeLabel, type FactoryItem, type Offer, type StepView,
} from '../factory-view'
import type { TaskProgress } from '../progress'
import type { BoardState, Task } from '../store'
import { verifyQueueItem } from '../taste-display'
import { itemKey, MAX_DONE, type RemoteDetail, type RemoteTurn, type ItemKey, type RemoteAction, type RemoteAsk, type RemoteComposer, type RemoteItem, type RemoteState, type StepState as RemoteStep } from './protocol'

/** What the Agent Server lets a phone see, already picked field by field; folders are still in its texts. */
export interface AgentItems {
  items: RemoteItem[]
  /** Folders to hide, and what to say instead. */
  folders: { folder: string; label: string }[]
}
/** An item of the Agent Server. */
export type AgentTarget = { kind: 'goal'; id: string; title: string } | { kind: 'chat'; id: string; title: string }

export interface SnapshotSource {
  agents?: AgentItems | null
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
export function sessionKeyOf(item: { kind: 'card'; card: Task } | FactoryItem | AgentTarget): string | null {
  if (item.kind === 'goal' || item.kind === 'chat') return null
  return item.kind === 'card' ? item.card.id : sessionOf(item)
}

// ---------------------------------------------------------------- folders

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Shorter without leaving half of a word: half a folder's name would no longer be hidden. Cut first, then hide. */
export function cutText(text: string, max: number, note: string): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const space = Math.max(cut.lastIndexOf(' '), cut.lastIndexOf('\n'))
  return `${space > max - Math.min(1000, max / 2) ? cut.slice(0, space) : cut.slice(0, max - Math.min(1000, max / 2))}${note}`
}

/** Every way this machine's tools write a folder: C:\a, C:/a, C:\\a in JSON, /c/a in Git Bash. */
function spellings(folder: string): string[] {
  const plain = folder.replace(/[\\/]+$/, '')
  if (plain.length < 2) return []
  const drive = plain.match(/^([A-Za-z]):[\\/]/)
  const parts = plain.split(/[\\/]+/)
  const any = parts.map(escape).join('[\\\\/]+')
  // From where a run of slashes starts, or a long run would be tried again at each of them.
  if (!drive) return [`(?<![\\\\/])${any}`]
  return [any, `/${drive[1]}/${parts.slice(1).map(escape).join('/')}`]
}

/** The same folder, however it is written. */
const sameFolder = (folder: string) => folder.replace(/[\\/]+/g, '/').replace(/\/$/, '').toLowerCase()

type Places = Pick<SnapshotSource, 'board' | 'canvas' | 'projects' | 'home' | 'agents'>

/** One name per folder: a person who allows a command must see which one it touches. */
function distinct(folders: Iterable<readonly [folder: string | undefined, name: string]>): Map<string, string> {
  const found = new Map<string, { folder: string; name: string }>()
  for (const [folder, name] of folders) if (folder && !found.has(sameFolder(folder))) found.set(sameFolder(folder), { folder, name })
  const used = new Map<string, number>()
  // In the order of their paths, so a number stays with its folder.
  return new Map([...found.keys()].sort().map((key) => {
    const { folder, name } = found.get(key)!
    const n = (used.get(name) ?? 0) + 1
    used.set(name, n)
    return [folder, n === 1 ? name : `${name} ${n}`]
  }))
}

const allTasks = ({ board, canvas }: Places) => [...board.backlog, ...board.in_progress, ...board.done, ...canvas.tasks]

/** A project's name, the same everywhere on the phone. */
export function projectNames(source: Places): (folder: string | undefined, name?: string) => string {
  const names = distinct([
    ...source.projects.map((p) => [p.path, p.name] as const),
    ...allTasks(source).map((t) => [t.projectPath, t.projectName ?? '專案'] as const),
    ...source.canvas.researches.map((r) => [r.projectPath, r.projectName] as const),
  ])
  const byFolder = new Map([...names].map(([folder, name]) => [sameFolder(folder), name]))
  return (folder, name = '') => (folder ? byFolder.get(sameFolder(folder)) : undefined) ?? name
}

/** Takes this computer's folders out of a text. `own` is the item's own worktree. */
export type Hide = (text: string, own?: string) => string

export function createHider(source: Places): Hide {
  const tasks = allTasks(source)
  const projects = projectNames(source)
  const labels = new Map<string, { folder: string; label: string; worktree?: boolean }>()
  const add = (folder: string | undefined, label: string, worktree = false) => {
    // The first one stays: a card that works in the project's own folder is not a worktree.
    if (folder && !labels.has(sameFolder(folder))) labels.set(sameFolder(folder), { folder, label, worktree })
  }
  add(source.home, '~')
  for (const { path } of source.projects) add(path, `<${projects(path)}>`)
  for (const { projectPath } of [...tasks, ...source.canvas.researches]) add(projectPath, `<${projects(projectPath)}>`)
  for (const [folder, name] of distinct(tasks.map((t) => [t.worktreePath, t.worktreePath?.split(/[\\/]/).filter(Boolean).pop() ?? '']))) add(folder, `<其他工作目錄 ${name}>`, true)
  for (const [folder, name] of distinct(tasks.map((t) => [t.workspacePath, `${projects(t.projectPath)} 的工作區`]))) add(folder, `<${name}>`)
  for (const { folder, label } of source.agents?.folders ?? []) add(folder, `<${label}>`)
  // The longest first, so a worktree is not half-hidden by its project.
  const rules = [...labels].sort((a, b) => b[0].length - a[0].length)
    .flatMap(([key, { folder, label, worktree }]) => spellings(folder).map((s) => ({ re: new RegExp(`${s}(?![A-Za-z0-9_-])`, 'gi'), key, label, worktree })))
  return (text, own) => {
    const mine = own ? sameFolder(own) : null
    return rules.reduce((out, { re, key, label, worktree }) => out.replace(re, () => (worktree && key === mine ? '<工作目錄>' : label)), text)
  }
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

/** No dialog is known to be up: say what was seen instead. */
const silent = (w: { silent?: boolean; reason: string }) => (w.silent ? { question: 'agent 沒有動靜，請看一下終端機', evidence: [w.reason] } : {})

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

type ProjectNames = ReturnType<typeof projectNames>

function runningCard(task: Task, source: SnapshotSource, hide: (t: string) => string, projects: ProjectNames): RemoteItem {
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
  const base = card(task, state.kind === 'stopped' ? 'stopped' : ask ? 'waiting' : 'working', projects)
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

const card = (task: Task, state: RemoteItem['state'], projects: ProjectNames): RemoteItem => ({
  key: itemKey('card', task.id), kind: 'card', title: task.title, project: projects(task.projectPath, task.projectName), state, line: '',
  ...(task.outcome?.pr ? { pr: { number: task.outcome.pr.number, url: task.outcome.pr.url } } : {}),
})

// ---------------------------------------------------------------- factory

/** Held down before they run: they end something or skip a check. */
const HOLD = new Set(['stop', 'force', 'treat_done', 'finish'])

/** A phone app from before steps could be skipped draws only the four it knows. */
const stepState = ({ state }: StepView): RemoteStep => (state === 'skipped' ? 'todo' : state)

const offered = (o: Offer<string>): RemoteAction => ({
  id: o.id, label: o.label.replace(/…$/, ''),
  ...(o.primary ? { primary: true } : {}),
  ...(HOLD.has(o.id) ? { hold: true } : {}),
  ...(o.input ? { input: o.input } : {}),
})

function factoryAsk(item: FactoryItem, source: SnapshotSource, hide: (t: string) => string): RemoteAsk | undefined {
  if (item.kind === 'plan') {
    const { plan } = item
    const w = plan.waiting
    const stopped = planStop(plan)
    if (w && stopped) {
      const base = { id: hash('plan', plan.id, plan.status, w.kind, w.at, w.request?.id), order: w.kind === 'permission' ? 1 : 2, since: w.at }
      if (w.kind === 'permission') return { ...base, ...permission(w.request, hide), ...silent(w) }
      return { ...base, question: stopped.title, evidence: stopped.evidence.map(hide), ...(w.message ? { body: { kind: 'text' as const, text: hide(w.message) } } : {}), actions: stopped.offers.map(offered) }
    }
    if (plan.status !== 'awaiting_confirm' || plan.autoPass) return undefined
    const asked = planAsk(plan)
    const proposals = plan.proposals ?? []
    const startable = proposals.filter((p) => p.loop).length
    const spec: RemoteAction = { id: 'spec', label: '看完整規格', local: 'spec' }
    return {
      id: hash('plan', plan.id, plan.status, plan.reportedAt, proposals),
      order: 2, since: plan.reportedAt ?? 0, question: asked.title,
      evidence: [asked.summary, ...proposals.map((p, i) => `任務 ${i + 1}：${p.title}`)].filter(Boolean).map(hide),
      ...(asked.questions.length ? { questions: asked.questions.map((q) => ({ question: hide(q.question), suggestion: hide(q.suggestion) })) } : {}),
      actions: [spec, ...(proposals.length ? confirmChoices(plan, startable).map((s, i, all): RemoteAction => ({ id: `confirm_${s}`, label: confirmLabel(s, startable, proposals.length), ...(i === all.length - 1 ? { primary: true } : {}) })) : [])],
    }
  }
  const { task } = item
  const w = task.waiting
  const asked = taskAsk(task)
  if (!w || !asked) return undefined
  const id = hash('task', task.id, w.kind, w.at, w.request?.id, task.placement?.index, task.adjustment?.n, task.adjustment?.texts.length)
  const base = { id, order: w.kind === 'permission' ? 1 : 2, since: w.at }
  const actions = asked.offers.map(offered)
  if (w.kind === 'permission') {
    return { ...base, ...permission(w.request, hide), ...silent(w), actions: [...permission(w.request, hide).actions, ...actions.filter((a) => a.id === 'stop')] }
  }
  const spec: RemoteAction[] = w.kind === 'adjust' ? [{ id: 'spec', label: '看規格', local: 'spec' }] : []
  return {
    ...base,
    question: asked.title,
    evidence: asked.evidence.map(hide),
    ...(w.message ? { body: { kind: 'text' as const, text: hide(w.message) } } : {}),
    actions: [...spec, ...actions],
  }
}

function factoryComposer(item: FactoryItem): RemoteComposer | undefined {
  if (item.kind === 'plan') {
    const { status, waiting } = item.plan
    if (status === 'confirmed' || status === 'concluded') return undefined
    if (waiting?.kind === 'permission') return { mode: 'plan', placeholder: '補充規劃', off: '先處理上面的請求，才能傳訊息。' }
    return waiting?.kind === 'question' ? { mode: 'plan', placeholder: '回答 agent' } : { mode: 'plan', placeholder: '補充規劃', hint: '補充的內容會讓規劃更新規格。' }
  }
  const { task } = item
  if (task.status === 'done') return undefined
  const kind = task.waiting?.kind
  if (kind === 'permission') return { mode: 'adjust', placeholder: '傳訊息給 agent', off: '先處理上面的請求，才能傳訊息。' }
  if (kind === 'question' || kind === 'no_report') return { mode: 'answer', placeholder: '回答 agent' }
  return { mode: 'adjust', placeholder: '追加或調整', hint: task.status === 'running' ? '送出後會暫停目前的步驟，先評估要不要改規格。' : '送出後會先評估要不要改規格。' }
}

function factoryItem(item: FactoryItem, source: SnapshotSource, hide: (t: string) => string, projects: ProjectNames): RemoteItem {
  const ask = factoryAsk(item, source, hide)
  // A large order goes on after it is confirmed, without a session of its own.
  const order = item.kind === 'plan' && orderOpen(item.plan, source.canvas)
  const done = item.kind === 'task' ? item.task.status === 'done' : !order && ['confirmed', 'concluded'].includes(item.plan.status)
  const idle = item.kind === 'task' && (item.task.status === 'confirmed' || item.task.status === 'queued')
  const composer = factoryComposer(item)
  const session = sessionKeyOf(item)
  const doing = !done && !ask && !idle && !order && session ? doingNow(source.progress(session)) : null
  const pr = item.kind === 'task' ? item.task.pr : undefined
  const at = item.kind === 'task' ? item.task.doneAt : undefined
  return {
    key: itemKey(item.kind, item.id), kind: item.kind, title: item.title, project: projects(item.projectPath, item.projectName),
    state: done ? 'done' : ask ? 'waiting' : idle ? 'idle' : 'working',
    line: hide(done ? [leftWork(item) && LEFT_WORK, outcomeLine(item)].filter(Boolean).join(' · ') : [statusLine(item, source.canvas.tasks, source.now, source.canvas.researches), doing?.text].filter(Boolean).join(' · ')),
    ...(at ? { at } : {}),
    ...(doing?.total ? { todos: { done: doing.done, total: doing.total } } : {}),
    type: typeLabel(item, source.canvas.templates),
    steps: stepsOf(item, source.canvas.templates, source.canvas).map(stepState),
    ...(pr ? { pr: { number: pr.number, url: pr.url } } : {}),
    ...(ask ? { ask } : {}),
    ...(composer ? { composer } : {}),
    ...(item.kind === 'task' && item.task.status === 'confirmed' && (item.task.parked || item.task.suggestedLoop) && !item.task.adjustment ? { canStart: true } : {}),
    ...(session && source.alive.has(session) && !done ? { hasScreen: true } : {}),
    hasSpec: true,
  }
}

// ---------------------------------------------------------------- agents

const hideItem = (item: RemoteItem, hide: (t: string) => string): RemoteItem => ({
  ...item,
  line: hide(item.line),
  project: hide(item.project),
  ...(item.ask ? { ask: { ...item.ask, question: hide(item.ask.question), evidence: item.ask.evidence.map(hide), ...(item.ask.body ? { body: { ...item.ask.body, text: hide(item.ask.body.text) } } : {}) } } : {}),
})

// ---------------------------------------------------------------- all of it

const doneFirst = (tasks: readonly Task[]) => [...tasks].sort((a, b) => (b.outcome?.capturedAt ?? 0) - (a.outcome?.capturedAt ?? 0)).slice(0, MAX_DONE)

export function buildState(source: SnapshotSource): RemoteState {
  const hideAll = createHider(source)
  const projects = projectNames(source)
  const hideFor = (own?: string) => (text: string) => hideAll(text, own)
  const hide = hideFor()
  const items: Record<ItemKey, RemoteItem> = {}
  const put = (item: RemoteItem): ItemKey => { items[item.key] = { ...item, title: hide(cutText(item.title, 2000, '')).slice(0, 200) }; return item.key }
  const { board, canvas } = source

  const todo = board.backlog.map((t) => put({
    ...card(t, 'idle', projects),
    line: hide(cutText(t.launchError ? `開始失敗：${t.launchError}` : (t.description ?? '').split('\n').find((l) => l.trim())?.trim() ?? '', 1000, '…')).slice(0, t.launchError ? 1000 : 140),
    canStart: true,
  }))
  const running = board.in_progress.map((t) => put(runningCard(t, source, hideFor(t.worktreePath), projects)))
  const done = doneFirst(board.done).map((t) => put({ ...card(t, 'done', projects), line: t.outcome?.pr ? `完成 · PR #${t.outcome.pr.number}` : '完成', ...(t.outcome ? { at: t.outcome.capturedAt } : {}) }))

  const lists = factoryLists(canvas)
  const factory = (list: FactoryItem[]) => list.map((i) => put(factoryItem(i, source, hideFor(i.kind === 'task' ? i.task.worktreePath : undefined), projects)))
  const night = nightTasks(canvas).filter((t) => t.status !== 'waiting').map((task, i) => {
    const item: FactoryItem = { kind: 'task', id: task.id, title: task.title, projectName: task.projectName, projectPath: task.projectPath, task }
    return put({ ...factoryItem(item, source, hideFor(task.worktreePath), projects), line: `夜班第 ${i + 1} 張` })
  })
  const agents = (source.agents?.items ?? []).map((i) => put(hideItem(i, hide)))
  const shift = shiftOpen(canvas) ? canvas.shift : null
  return {
    items,
    lists: {
      board: { todo, running, done },
      factory: { waiting: factory(lists.waiting), running: factory(lists.running), night, done: factory(lists.done.slice(0, MAX_DONE)) },
      ...(agents.length ? { agents: { chats: agents.filter((k) => k.startsWith('chat:')), goals: agents.filter((k) => k.startsWith('goal:')) } } : {}),
    },
    night: { active: Boolean(shift), ...(shift ? { until: clock(shift.endsAt) } : {}) },
    projects: source.projects.map((p) => ({ id: projectId(p.path), name: projects(p.path, p.name) })),
  }
}


/** An open item: what the list has no room for. */
export function buildDetail(source: SnapshotSource, target: { kind: 'card'; id: string; card: Task } | FactoryItem, turns: RemoteTurn[]): RemoteDetail {
  const hideAll = createHider(source)
  const own = target.kind === 'card' ? target.card.worktreePath : target.kind === 'task' ? target.task.worktreePath : undefined
  const hide = (text: string) => hideAll(text, own)
  const description = target.kind === 'card' ? target.card.description : target.kind === 'plan' ? target.plan.background : undefined
  const said = turns.map((t) => ({ role: t.role, text: hide(t.text) }))
  if (target.kind === 'card') return { item: itemKey('card', target.id), ...(description ? { description: hide(description) } : {}), turns: said }
  const reports = target.kind === 'task' ? target.task.runs.filter((r) => r.hasReport).map((r) => ({ seq: r.seq, label: r.nodeName })) : []
  return {
    item: itemKey(target.kind, target.id),
    ...(description ? { description: hide(description) } : {}),
    steps: stepsOf(target, source.canvas.templates, source.canvas).map((s) => ({ label: s.state === 'skipped' ? `${s.label}（略過）` : s.label, state: stepState(s) })),
    turns: said,
    ...(reports.length ? { reports } : {}),
  }
}

/** The same for an item of the Agent Server: its texts with the folders taken out. */
export function hideDetail(source: SnapshotSource, detail: RemoteDetail): RemoteDetail {
  const hide = createHider(source)
  return {
    ...detail,
    ...(detail.description ? { description: hide(detail.description) } : {}),
    ...(detail.steps ? { steps: detail.steps.map((s) => ({ ...s, label: hide(s.label) })) } : {}),
    turns: detail.turns.map((t) => ({ ...t, text: hide(t.text) })),
  }
}
