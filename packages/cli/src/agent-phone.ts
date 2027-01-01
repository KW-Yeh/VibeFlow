/*
 * What a phone sees of the Agent Server and may do there (docs/features/agent-server),
 * built field by field like the rest of the phone's view. It goes through the same
 * handlers as the page. No file of an agent's is listed, only its report.
 */
import { createHash } from 'node:crypto'
import path from 'node:path'
import type { CoreHandlers } from '../../core/src/service'
import type { AgentsPort } from '../../core/src/remote/gateway'
import { itemKey, MAX_DONE, MAX_TURNS, type RemoteAction, type RemoteAsk, type RemoteItem, type RemoteTurn } from '../../core/src/remote/protocol'
import { cutText, type AgentTarget } from '../../core/src/remote/snapshot'
import { goalThreadId, VIBEFLOW, type AssignmentView, type Goal, type PermissionRequest, type ServerSnapshot, type ThreadEvent, type ThreadView } from '../../agent-server/src/types'
import { ASSIGNMENT_WORD, CRITERION_WORD, doneText, goalWord, isOver, needsPerson } from '../../agent-server/src/words'

const TURN_MAX = 6_000
/** Rounds a room discusses in when its person writes from the phone, as on the page. */
const ROUNDS = 3
const MORE = '…（後面略過，完整內容在電腦上）'

const refuse = (code: string, message: string): never => { throw Object.assign(new Error(message), { code }) }
const askId = (...parts: unknown[]) => createHash('sha256').update(JSON.stringify(parts)).digest('base64url').slice(0, 22)
const REPLY: RemoteAction = { id: 'reply', label: '回覆', local: 'reply', primary: true }

function permission(request: PermissionRequest, who: string, inGoal: boolean): Pick<RemoteAsk, 'question' | 'evidence' | 'body' | 'actions'> {
  return {
    question: request.tool === 'Bash' ? `${who}要執行指令，要允許嗎？` : `${who}要使用 ${request.tool}，要允許嗎？`,
    evidence: [],
    body: { kind: 'code', text: request.text },
    actions: [
      { id: 'deny', label: '拒絕並說明', input: { kind: 'text', placeholder: '告訴 agent 為什麼不行、要改成怎麼做', submitLabel: '拒絕並送出', optional: true } },
      ...(inGoal ? [{ id: 'allow_goal', label: `這個工作都允許：${request.scope}` }] : []),
      { id: 'allow', label: '允許一次', primary: true },
    ],
  }
}

function goalAsk(goal: Goal, who: string): RemoteAsk | undefined {
  if (!needsPerson(goal)) return undefined
  const { waiting } = goal
  const since = waiting?.at ?? goal.createdAt
  if (goal.status === 'draft') {
    return {
      id: askId('draft', goal.id, goal.criteria), order: 2, since, question: '這樣算完成嗎？',
      evidence: goal.criteria.map((c) => `${CRITERION_WORD[c.kind]}：${c.text}`),
      actions: [{ ...REPLY, primary: false, label: '要改' }, { id: 'confirm', label: '確認並開始', primary: true }],
    }
  }
  const id = askId('goal', goal.id, waiting!.kind, waiting!.at, waiting!.request?.id)
  if (waiting!.request) return { id, order: 1, since, ...permission(waiting!.request, who, true) }
  if (waiting!.kind === 'error') return { id, order: 2, since, question: `${who}停下來了`, evidence: [waiting!.reason], actions: [REPLY, { id: 'resume', label: '再試一次' }] }
  return { id, order: 2, since, question: `${who}有問題要問你`, evidence: [], body: { kind: 'text', text: waiting!.reason }, actions: [REPLY] }
}

/** A split to confirm, all of it: what is confirmed here runs on the computer. */
function splitAsk(a: AssignmentView, nameOf: (id: string) => string): RemoteAsk {
  const titleOf = (id: string) => a.parts.find((p) => p.id === id)?.title ?? ''
  const parts = a.parts.map((p, i) => [
    `**${i + 1}. ${p.title}**`,
    [p.agentId ? nameOf(p.agentId) : '沒有負責人', p.projectPath && `改 ${path.basename(p.projectPath)} 的程式碼`, p.after.length && `等${p.after.map((id) => `「${titleOf(id)}」`).join('、')}完成`].filter(Boolean).join('・'),
    p.text, ...p.criteria.map((c) => (c.kind === 'command' ? '- 指令成功（列在上面）' : `- ${c.kind === 'judge' ? '' : `${CRITERION_WORD[c.kind]}：`}${c.text}`)),
  ].join('\n\n'))
  return {
    id: askId('assignment', a.id, a.revision), order: 2, since: a.createdAt, question: a.instead ? '這樣修改分工可以嗎？' : '這樣分工可以嗎？',
    evidence: [
      ...a.clashes.map((c) => `會同時改 ${path.basename(c.projectPath)}：${c.parts.map((id) => `「${titleOf(id)}」`).join('、')}`),
      // Plainly and in full: as Markdown a command could look like another one.
      ...a.parts.flatMap((p) => p.criteria.filter((c) => c.kind === 'command').map((c) => `確認後會在電腦上執行：${c.text}`)),
    ],
    body: { kind: 'text', text: [a.summary, ...parts].join('\n\n') },
    actions: [{ id: 'drop', label: '不做了' }, { ...REPLY, primary: false, label: '要改' }, { id: 'confirm', label: '確認並開始', primary: true }],
  }
}

const goalState = (goal: Goal): RemoteItem['state'] =>
  isOver(goal) ? 'done' : needsPerson(goal) ? 'waiting' : goal.status === 'waiting' ? 'stopped' : goal.status === 'queued' ? 'idle' : 'working'

function goalItem(goal: Goal, who: string): RemoteItem {
  const ask = goalAsk(goal, who)
  const why = goal.status === 'waiting' ? goal.waiting?.reason : goal.note
  return {
    key: itemKey('goal', goal.id), kind: 'goal', title: goal.title, project: who, type: '工作', state: goalState(goal),
    line: cutText([goalWord(goal), why].filter(Boolean).join(' · '), 300, '…'),
    ...(goal.endedAt ? { at: goal.endedAt } : {}),
    ...(ask ? { ask } : {}),
    composer: { mode: 'agent', placeholder: isOver(goal) ? '問關於這個工作的事' : goal.status === 'draft' ? '條件要怎麼改' : goal.waiting?.kind === 'question' ? `回答${who}` : '補充或改方向' },
    ...(isOver(goal) ? {} : { canStop: true }),
  }
}

/** The one that has waited longest; the next one follows once it is settled. */
const draftIn = (thread: ThreadView, state: ServerSnapshot) => state.assignments.filter((a) => a.threadId === thread.id && a.status === 'draft').at(-1)

function chatItem(thread: ThreadView, state: ServerSnapshot): RemoteItem {
  const nameOf = (id: string) => (id === VIBEFLOW ? 'VibeFlow' : state.agents.find((a) => a.id === id)?.name ?? '')
  const first = thread.waiting?.[0]
  const draft = draftIn(thread, state)
  const going = state.assignments.find((a) => a.threadId === thread.id && (a.status === 'running' || a.status === 'closing'))
  const agent = thread.kind === 'direct' ? state.agents.find((a) => a.id === thread.members[0]) : undefined
  const talking = thread.talking.map(nameOf).filter(Boolean).join('、')
  const off = thread.broken ? '這個對話的記錄讀不到，請在電腦上處理。' : thread.takeover ? '正在電腦的終端機裡對話，交還後才能傳訊息。' : !thread.members.length ? '聊天室裡沒有 agent。' : undefined
  return {
    key: itemKey('chat', thread.id), kind: 'chat', title: thread.name, project: '', type: agent ? agent.agentCli === 'codex' ? 'Codex' : 'Claude' : '聊天室',
    state: first || draft ? 'waiting' : talking ? 'working' : 'idle',
    line: thread.takeover ? '終端機中' : talking ? `${talking}回應中` : thread.splitting ? `${nameOf(thread.splitting)}分工中` : draft ? '分工等你確認' : going ? cutText(`分工${ASSIGNMENT_WORD[going.status]}：${going.summary}（${doneText(going)}）`, 300, '…') : agent?.line ? cutText(agent.line, 300, '…') : agent ? agent.strengths.join('、') : `${thread.members.length} 個 agent`,
    ...(first ? { ask: { id: askId('chat', thread.id, first.request.id), order: 1, since: 0, ...permission(first.request, nameOf(first.agentId), false) } } : draft ? { ask: splitAsk(draft, nameOf) } : {}),
    composer: { mode: 'agent', placeholder: agent ? `跟${agent.name}說話` : '傳訊息到聊天室', ...(off ? { off } : {}) },
    ...(talking ? { canStop: true } : {}),
  }
}

/** What was said, without the work in between. Who said it is written where more than one agent can. */
function turnsOf(events: readonly ThreadEvent[], named: boolean): RemoteTurn[] {
  const turns: RemoteTurn[] = []
  let said = ''
  for (const e of events) {
    if (e.type === 'said') {
      said = e.text.trim()
      turns.push({ role: 'agent', text: said })
    } else if (e.type === 'goal' && e.status === 'waiting' && e.reason) {
      // What it asked, or why it stopped, so an answer below it makes sense.
      turns.push({ role: 'agent', text: e.reason })
    } else if (e.type === 'message') {
      const text = [e.text, e.external].filter(Boolean).join('\n\n').trim()
      if (e.from === 'agent' && text === said) continue
      turns.push({ role: e.from === 'person' ? 'user' : 'agent', text: named && e.from === 'agent' && e.name ? `**${e.name}**\n\n${text}` : text })
    }
  }
  return turns.slice(-MAX_TURNS).map((t) => ({ ...t, text: cutText(t.text, TURN_MAX, MORE) }))
}

export function createAgentPhone(handlers: CoreHandlers, dir: string): AgentsPort {
  /** Now, or not at all: between looking and doing nothing may change. */
  function now(): ServerSnapshot {
    const state = handlers['agentServer:state']() as ServerSnapshot | Promise<ServerSnapshot>
    return state instanceof Promise ? refuse('FAILED', '電腦上的 agent 還在準備，請稍後再試') : state
  }
  const nameIn = (state: ServerSnapshot, id: string) => state.agents.find((a) => a.id === id)?.name ?? 'agent'
  const threadOf = (item: AgentTarget) => (item.kind === 'goal' ? goalThreadId(item.id) : item.id)
  const goalIn = (state: ServerSnapshot, id: string) => state.goals.find((g) => g.id === id) ?? refuse('UNKNOWN_ITEM', '這個工作已經不在了')

  return {
    async view() {
      let state: ServerSnapshot
      try {
        state = await (handlers['agentServer:state']() as Promise<ServerSnapshot>)
      } catch {
        return null
      }
      if (!state.agents.length) return null
      const goals = [...state.goals].sort((a, b) => Number(isOver(a)) - Number(isOver(b)) || (b.endedAt ?? b.createdAt) - (a.endedAt ?? a.createdAt))
      const open = goals.filter((g) => !isOver(g))
      return {
        items: [
          ...state.threads.filter((t) => t.kind !== 'goal').map((t) => chatItem(t, state)),
          ...[...open, ...goals.slice(open.length, open.length + MAX_DONE)].map((g) => goalItem(g, nameIn(state, g.agentId))),
        ],
        folders: [
          { folder: dir, label: 'agent 的資料夾' },
          ...state.agents.flatMap((a) => [a.dir, a.projectPath].flatMap((folder, i) => (folder ? [{ folder, label: i ? path.basename(folder) || '專案' : `${a.name}的資料夾` }] : []))),
        ],
      }
    },
    detail(item) {
      const state = now()
      const thread = state.threads.find((t) => t.id === threadOf(item))
      if (!thread) return null
      const { events } = handlers['agentServer:events']({ threadId: thread.id, limit: 1000 }) as { events: ThreadEvent[] }
      const turns = turnsOf(events, thread.kind === 'lobby' || thread.kind === 'group')
      if (item.kind === 'chat') return { item: itemKey('chat', item.id), turns }
      const goal = goalIn(state, item.id)
      // The order itself is the first message, shown above as the description.
      const rest = turns[0]?.role === 'user' && turns[0].text === cutText(goal.text.trim(), TURN_MAX, MORE) ? turns.slice(1) : turns
      return {
        item: itemKey('goal', item.id),
        description: cutText(goal.text, TURN_MAX, MORE),
        steps: goal.criteria.map((c) => ({ label: `${CRITERION_WORD[c.kind]}：${cutText(c.text, 500, '…')}`, state: goal.results?.find((r) => r.id === c.id)?.pass ? 'done' : 'todo' })),
        turns: rest,
        ...(isOver(goal) ? { reports: [{ seq: 0, label: '報告' }] } : {}),
      }
    },
    act(item, ask, action, note) {
      const state = now()
      const goal = item.kind === 'goal' ? goalIn(state, item.id) : null
      const thread = state.threads.find((t) => t.id === threadOf(item)) ?? refuse('UNKNOWN_ITEM', '這一項已經不在了')
      const asked = goal ? goalAsk(goal, '') : chatItem(thread, state).ask
      if (asked?.id !== ask) refuse('STALE_PROMPT', '請求已經換了，請看新的內容')
      const draft = goal || thread.waiting?.length ? undefined : draftIn(thread, state)
      if (draft && action === 'confirm') return void handlers['agentServer:assignment:confirm']({ id: draft.id, revision: draft.revision })
      if (draft && action === 'drop') return void handlers['agentServer:assignment:stop'](draft.id)
      if (action === 'confirm') return void handlers['agentServer:goal:criteria']({ id: goal!.id, criteria: goal!.criteria.map(({ kind, text }) => ({ kind, text })) })
      if (action === 'resume') return void handlers['agentServer:goal:resume']({ id: goal!.id })
      const request = goal ? goal.waiting!.request! : thread.waiting![0].request
      handlers['agentServer:answer']({ requestId: request.id, decision: action === 'allow' ? 'once' : action === 'allow_goal' ? 'goal' : 'deny' })
      if (action === 'deny' && note) handlers['agentServer:post']({ threadId: thread.id, text: note })
    },
    message(item, text) {
      const thread = now().threads.find((t) => t.id === threadOf(item)) ?? refuse('UNKNOWN_ITEM', '這一項已經不在了')
      handlers['agentServer:post']({ threadId: thread.id, text, ...(thread.kind === 'lobby' || thread.kind === 'group' ? { rounds: ROUNDS } : {}) })
      return thread.talking.length ? 'agent 忙碌中，下一步會讀到' : 'agent 已收到'
    },
    stop(item) {
      if (item.kind === 'goal') return void handlers['agentServer:goal:stop'](item.id)
      const thread = now().threads.find((t) => t.id === item.id) ?? refuse('UNKNOWN_ITEM', '這一項已經不在了')
      if (thread.kind === 'direct') return void handlers['agentServer:agent:stop'](thread.members[0])
      handlers['agentServer:talk:stop'](thread.id)
    },
    report: (goalId) => handlers['agentServer:goal:report'](goalId) as string | null,
  }
}
