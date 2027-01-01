/*
 * What becomes of a split: offered as a card, confirmed by the person, its parts
 * started as goals one after another, and summed up. Every change is made inside
 * a commit of the engine's, together with the goals and jobs that go with it.
 */
import { randomUUID } from 'node:crypto'
import type { Paths } from './files'
import { allOver, inPlaceOf, isVibeFlow, partState, partText, readSplit, ready, type NewSplit } from './assignments'
import { projectFor } from './scope'
import type { Draft } from './store'
import {
  GOAL_OVER, LIMITS, VIBEFLOW,
  type Assignment, type Criterion, type Goal, type Job, type NoticePayload, type Part, type ServerAgent, type ThreadKind,
} from './types'

export interface SplittingPort {
  now(): number
  paths: Paths
  enqueue(d: Draft, job: Omit<Job, 'id' | 'at'>): void
  addGoal(d: Draft, o: { agentId: string; text: string; title: string; criteria: Omit<Criterion, 'id'>[]; assignment: Goal['assignment'] }): string
  stopGoal(d: Draft, goal: Goal, reason?: string): void
  /** Told once the commit is on the disk. */
  notice(payload: NoticePayload): void
  threadOf(id: string): { id: string; kind: ThreadKind; members: string[] } | null
}

function fail(code: string, message: string): never {
  throw Object.assign(new Error(message), { code })
}

const ENDED: readonly Assignment['status'][] = ['over', 'replaced', 'stopped']

export type Splitting = ReturnType<typeof createSplitting>

export function createSplitting(port: SplittingPort) {
  const goalsIn = (d: Draft) => (id: string) => d.state.goals.find((g) => g.id === id)
  const nameIn = (d: Draft, id: string | undefined) => (id === VIBEFLOW ? 'VibeFlow' : d.state.agents.find((a) => a.id === id)?.name ?? '')
  const find = (d: Draft, id: string) => d.state.assignments.find((a) => a.id === id)

  function note(d: Draft, a: Assignment, text: string): void {
    // The room may be gone; its work is done all the same.
    if (port.threadOf(a.threadId)) d.add(a.threadId, { type: 'message', from: 'note', text })
  }

  function setStatus(d: Draft, a: Assignment, status: Assignment['status']): void {
    a.status = status
    if (ENDED.includes(status)) a.endedAt = port.now()
    if (port.threadOf(a.threadId)) d.add(a.threadId, { type: 'assignment', id: a.id, status })
    if (status === 'over' && !a.instead) tell(a, 'done')
  }

  const tell = (a: Assignment, kind: 'waiting' | 'done') => port.notice({ assignment: { id: a.id, threadId: a.threadId }, title: a.summary, kind, reason: kind === 'waiting' ? '分工好了，等你確認' : null })

  /** The members of a room as they are now, and the folder a project is in. */
  const read = (agents: readonly ServerAgent[], threadId: string, value: unknown): NewSplit => {
    const members = port.threadOf(threadId)?.members ?? []
    return readSplit(value, agents.filter((a) => members.includes(a.id)), projectFor)
  }

  /** A card for the person to confirm. `again` = the one this run handed in before: changed in its place. */
  function offer(d: Draft, split: NewSplit, o: { threadId: string; by: string; seq: number; instead?: Assignment['instead']; again?: string }): Assignment {
    const mine = o.again ? find(d, o.again) : undefined
    if (mine?.status === 'draft') return Object.assign(mine, split, { revision: mine.revision + 1 })
    for (const old of d.state.assignments) if (old.status === 'draft' && old.threadId === o.threadId && old.instead?.part === o.instead?.part && old.instead?.id === o.instead?.id) setStatus(d, old, 'replaced')
    const made: Assignment = { id: randomUUID().slice(0, 8), threadId: o.threadId, by: o.by, fromSeq: o.seq, ...split, status: 'draft', revision: 1, ...(o.instead ? { instead: o.instead } : {}), createdAt: port.now() }
    d.state.assignments.push(made)
    d.add(o.threadId, { type: 'assignment', id: made.id, status: 'draft' })
    tell(made, 'waiting')
    // Old ones are only kept to be looked at.
    const ended = d.state.assignments.filter((a) => ENDED.includes(a.status))
    const gone = new Set(ended.slice(0, Math.max(0, d.state.assignments.length - LIMITS.assignments)).map((a) => a.id))
    if (gone.size) d.state.assignments = d.state.assignments.filter((a) => !gone.has(a.id))
    return made
  }

  function startReady(d: Draft, a: Assignment): void {
    const goalOf = goalsIn(d)
    for (const p of ready(a, goalOf)) {
      if (d.state.goals.length >= LIMITS.goals) return note(d, a, `工作已經有 ${LIMITS.goals} 個，「${p.title}」還不能開始。刪除不需要的工作後，在分工卡上按「直接開始」。`)
      const came = (q: Part) => {
        const g = q.goalId ? goalOf(q.goalId) : undefined
        const done = partState(a, q, goalOf).state === 'done'
        return [done ? '已完成' : '還沒完成，使用者要你先開始', ...(g?.note ? [g.note.replace(/\s+/g, ' ').slice(0, 500)] : []), ...(g && done ? [`報告在 ${port.paths.report(g)}，成果在 ${port.paths.work(g)}`] : [])].join('。')
      }
      // Set in the write that makes the goal: a restart finds both or neither.
      p.goalId = port.addGoal(d, {
        agentId: p.agentId!, title: p.title, text: partText(a, p, { nameOf: (id) => nameIn(d, id), came }), assignment: { id: a.id, part: p.id },
        criteria: p.projectPath ? [{ kind: 'orders', text: '每一張工廠訂單都做完，PR 都合併了' }] : p.criteria.map(({ kind, text }) => ({ kind, text })),
      })
    }
  }

  /** After anything changed: start what can be started, or have the summary written. */
  function goOn(d: Draft, a: Assignment): void {
    startReady(d, a)
    if (a.status !== 'running' || !allOver(a, goalsIn(d))) return
    const thread = port.threadOf(a.threadId)
    if (!thread || a.parts.every((p) => p.cancelled)) return setStatus(d, a, 'over')
    setStatus(d, a, 'closing')
    port.enqueue(d, { kind: 'split', agentId: isVibeFlow(a.by) || thread.members.includes(a.by) ? a.by : VIBEFLOW, threadId: a.threadId, level: 2, split: { seq: a.fromSeq, closes: a.id } })
  }

  /** The part a goal does, unless it was given to someone else since. */
  function partOf(d: Draft, goal: Goal): { a: Assignment; p: Part } | null {
    const a = goal.assignment && find(d, goal.assignment.id)
    const p = a?.parts.find((x) => x.id === goal.assignment!.part && x.goalId === goal.id)
    return a && p ? { a, p } : null
  }

  function needRunning(d: Draft, id: string): Assignment {
    const a = find(d, id) ?? fail('UNKNOWN_ASSIGNMENT', '找不到這份分工')
    return a.status === 'running' ? a : fail('ALREADY_SETTLED', a.status === 'draft' ? '這份分工還沒確認' : '這份分工已經結束了')
  }
  function needDraft(d: Draft, id: string, revision: number): Assignment {
    const a = find(d, id) ?? fail('UNKNOWN_ASSIGNMENT', '找不到這份分工')
    if (a.status !== 'draft') fail('ALREADY_SETTLED', a.status === 'replaced' ? '這份分工已經換成新的了' : '這份分工已經確認過了')
    return a.revision === revision ? a : fail('CHANGED', '分工的內容剛被改過，請看過新的內容再確認')
  }

  return {
    read, offer, goOn, find, partOf, note,

    update(d: Draft, id: string, revision: number, value: unknown): number {
      const a = needDraft(d, id, revision)
      const split = read(d.state.agents, a.threadId, value)
      Object.assign(a, split, { left: a.left.filter((l) => !split.parts.some((p) => p.agentId === l.agentId)), revision: a.revision + 1 })
      return a.revision
    },

    confirm(d: Draft, id: string, revision: number): void {
      const a = needDraft(d, id, revision)
      // Who is here and what they may use can be different from when it was written.
      const { parts } = read(d.state.agents, a.threadId, { summary: a.summary, parts: a.parts })
      if (a.instead) {
        const whole = find(d, a.instead.id)
        const old = whole?.parts.find((p) => p.id === a.instead!.part)
        if (whole?.status !== 'running' || !old?.returned || old.cancelled) fail('ALREADY_SETTLED', '原本的分工已經不需要這項修改了')
        whole!.parts = inPlaceOf(whole!.parts, old!.id, parts)
        whole!.revision += 1
        a.confirmedAt = port.now()
        setStatus(d, a, 'over')
        return goOn(d, whole!)
      }
      a.parts = parts
      a.confirmedAt = port.now()
      setStatus(d, a, 'running')
      goOn(d, a)
    },

    /** Ends all of it. What is in the factory already stays there for the person to decide on. */
    stop(d: Draft, id: string, ordersOf: (goalId: string) => readonly string[]): void {
      const a = find(d, id) ?? fail('UNKNOWN_ASSIGNMENT', '找不到這份分工')
      if (ENDED.includes(a.status)) return
      const draft = a.status === 'draft'
      setStatus(d, a, 'stopped')
      d.state.jobs = d.state.jobs.filter((j) => j.split?.closes !== id && j.split?.returned?.id !== id)
      for (const other of d.state.assignments) if (other.status === 'draft' && other.instead?.id === id) setStatus(d, other, 'stopped')
      const orders = a.parts.flatMap((p) => (p.goalId ? ordersOf(p.goalId) : []))
      for (const p of a.parts) {
        const goal = p.goalId && goalsIn(d)(p.goalId)
        if (goal && !GOAL_OVER.includes(goal.status)) port.stopGoal(d, goal)
      }
      if (!draft) note(d, a, `分工「${a.summary}」停止了。${orders.length ? `這些訂單還在工廠，要不要停由你到工廠決定：\n${orders.map((o) => `- ${o}`).join('\n')}` : ''}`)
    },

    /** What the person decides about one part while the others go on. */
    change(d: Draft, id: string, partId: string, act: { do: 'start' } | { do: 'cancel' } | { do: 'give'; agentId: string }): void {
      const a = needRunning(d, id)
      const p = a.parts.find((x) => x.id === partId) ?? fail('UNKNOWN_PART', '找不到這一項')
      const { state } = partState(a, p, goalsIn(d))
      if (state === 'done' || state === 'cancelled') fail('ALREADY_SETTLED', '這一項已經結束了')
      if (act.do === 'start') {
        if (state !== 'waiting' && state !== 'blocked') fail('ALREADY_SETTLED', '這一項沒有在等別的項目')
        if (!p.agentId) fail('NO_OWNER', '先選一個負責人')
        p.early = true
      } else {
        const goal = p.goalId ? goalsIn(d)(p.goalId) : undefined
        if (act.do === 'give') {
          const [given] = read(d.state.agents, a.threadId, { summary: a.summary, parts: [{ ...p, agentId: act.agentId, after: [] }] }).parts
          const before = goal
          delete p.goalId
          delete p.over
          delete p.returned
          delete p.said
          p.agentId = given.agentId
          if (before && !GOAL_OVER.includes(before.status)) port.stopGoal(d, before, '改由別人做')
        } else {
          p.cancelled = true
          if (goal && !GOAL_OVER.includes(goal.status)) port.stopGoal(d, goal, '使用者取消了這一項')
        }
        // Settled by hand: what would have been proposed for it is not needed.
        d.state.jobs = d.state.jobs.filter((j) => j.split?.returned?.id !== id || j.split.returned.part !== partId)
        for (const other of d.state.assignments) if (other.status === 'draft' && other.instead?.id === id && other.instead.part === partId) setStatus(d, other, 'replaced')
      }
      a.revision += 1
      goOn(d, a)
    },

    /** Its goal is over, in the same write. */
    ended(d: Draft, goal: Goal, reason?: string): void {
      const at = partOf(d, goal)
      if (!at) return
      const { a, p } = at
      p.over = goal.status as Part['over']
      if (a.status === 'stopped') return
      const who = nameIn(d, goal.agentId)
      if (p.cancelled) note(d, a, `「${p.title}」取消了。`)
      else if (p.returned) {
        note(d, a, `${who}退回了「${p.title}」：${p.returned}`)
        const thread = port.threadOf(a.threadId)
        if (thread && a.status === 'running') port.enqueue(d, { kind: 'split', agentId: isVibeFlow(a.by) || thread.members.includes(a.by) ? a.by : VIBEFLOW, threadId: a.threadId, level: 2, split: { seq: a.fromSeq, returned: { id: a.id, part: p.id } } })
      } else if (goal.status === 'done') note(d, a, `${who}完成了「${p.title}」。`)
      else note(d, a, `${who}的「${p.title}」${goal.status === 'incomplete' ? '沒有完成' : '停下了'}${reason ? `：${reason}` : '。'}${a.status === 'running' ? ' 可以讓它接著做，或在分工卡上改派、取消。' : ''}`)
      if (a.status === 'running') goOn(d, a)
    },

    needs(d: Draft, goal: Goal, reason: string): void {
      const at = partOf(d, goal)
      if (at) note(d, at.a, `${nameIn(d, goal.agentId)}的「${at.p.title}」要你處理：${reason.slice(0, 300)}`)
    },

    /** Its owner's own words in the room, once. */
    took(d: Draft, goal: Goal, text: string): void {
      const at = partOf(d, goal)
      if (!at || at.p.said || !port.threadOf(at.a.threadId)) return
      at.p.said = true
      d.add(at.a.threadId, { type: 'message', from: 'agent', agentId: goal.agentId, name: nameIn(d, goal.agentId), text })
    },

    closed(d: Draft, id: string): void {
      const a = find(d, id)
      if (a?.status === 'closing') setStatus(d, a, 'over')
    },

    /** An agent is deleted, its goals with it: what it had left to do has no owner now. */
    left(d: Draft, agentId: string): void {
      for (const a of d.state.assignments) {
        if (a.by === agentId) a.by = VIBEFLOW
        a.left = a.left.filter((l) => l.agentId !== agentId)
        for (const p of a.parts) {
          if (p.agentId !== agentId || p.over === 'done') continue
          delete p.agentId
          if (!p.cancelled) {
            delete p.goalId
            delete p.over
          }
        }
      }
    },

  }
}
