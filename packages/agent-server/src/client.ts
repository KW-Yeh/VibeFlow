/* What a frontend calls: the same over the browser's socket, the CLI's and inside the host. Renderer-safe. */
import type { BridgeTransport } from '../../core/src/client'
import type {
  AgentProfile, AssignmentView, CriterionKind, Decision, GoalLimits, MemoryStat, MemoryVersion, NoticePayload, RoomFile, Schedule, ServerSettings, ServerSnapshot, ThreadEvent, TriggerAction,
} from './types'

export type CriterionInput = { kind: CriterionKind; text: string }
export interface GoalInput {
  agentId: string
  text: string
  title?: string
  /** None = the agent drafts them, and the goal waits for them to be confirmed. */
  criteria?: CriterionInput[]
  limits?: Partial<GoalLimits>
  priority?: boolean
}
/** A part as its card has it; the project only when there is code to change. */
export type PartInput = Pick<AssignmentView['parts'][number], 'id' | 'agentId' | 'title' | 'text' | 'projectPath' | 'after'> & { criteria: CriterionInput[] }

export interface ScheduleInput extends Pick<Schedule, 'name' | 'when' | 'action'> {
  id?: string
  missed?: Schedule['missed']
  enabled?: boolean
}

export interface Follow {
  /** Ask again for whatever came since: after the connection was away. */
  resync(): void
  stop(): void
}

export function createAgentServerClient(t: BridgeTransport) {
  const events = (threadId: string, after?: number, limit?: number): Promise<{ events: ThreadEvent[]; last: number }> => t.invoke('agentServer:events', { threadId, ...(after ? { after } : {}), ...(limit ? { limit } : {}) })
  return {
    state: (): Promise<ServerSnapshot> => t.invoke('agentServer:state'),
    onChanged: (callback: (snapshot: ServerSnapshot) => void) => t.on('agentServer:changed', (p) => callback(p as ServerSnapshot)),
    onDelta: (callback: (delta: { threadId: string; agentId: string; text: string }) => void) => t.on('agentServer:delta', (p) => callback(p as never)),
    onNotify: (callback: (notice: NoticePayload) => void) => t.on('agentServer:notify', (p) => callback(p as NoticePayload)),
    events,

    /** A thread's record from after `from`, then live, each event once and in order whatever the connection does. */
    follow(threadId: string, from: number, onEvents: (events: ThreadEvent[]) => void, onError: (err: Error) => void = () => {}): Follow {
      let last = from
      let stopped = false
      let asking = false
      let again = false
      const take = (list: ThreadEvent[]) => {
        const fresh = list.filter((e) => e.seq > last)
        if (!fresh.length || stopped) return
        last = fresh.at(-1)!.seq
        onEvents(fresh)
      }
      const ask = () => {
        if (asking) {
          again = true
          return
        }
        asking = true
        again = false
        void events(threadId, last).then((r) => {
          take(r.events)
          if (last < r.last) again = true
        }).catch((err: Error) => stopped || onError(err)).finally(() => {
          asking = false
          if (again && !stopped) ask()
        })
      }
      const off = t.on('agentServer:event', (p) => {
        const { threadId: id, event } = p as { threadId: string; event: ThreadEvent }
        if (id !== threadId || stopped) return
        // Ahead of what is known, or while that is being asked for: the answer has it in its place.
        if (asking || event.seq !== last + 1) return event.seq > last ? ask() : undefined
        take([event])
      })
      ask()
      return {
        resync: ask,
        stop() {
          stopped = true
          off()
        },
      }
    },
    output: (threadId: string, file: string): Promise<string> => t.invoke('agentServer:output', { threadId, file }),

    saveAgent: (agent: AgentProfile & { id?: string }): Promise<{ id: string }> => t.invoke('agentServer:agent:save', agent),
    deleteAgent: (id: string): Promise<void> => t.invoke('agentServer:agent:delete', id),
    stopAgent: (id: string): Promise<void> => t.invoke('agentServer:agent:stop', id),
    saveRoom: (room: { id?: string; name: string; members: string[] }): Promise<{ id: string }> => t.invoke('agentServer:room:save', room),
    deleteRoom: (id: string): Promise<void> => t.invoke('agentServer:room:delete', id),

    setLead: (threadId: string, agentId: string | null): Promise<void> => t.invoke('agentServer:room:lead', { threadId, agentId }),

    /** Has what was agreed split into parts; `text` is what the person adds to it. */
    requestAssignment: (threadId: string, text?: string): Promise<{ seq: number }> => t.invoke('agentServer:assignment:request', { threadId, ...(text ? { text } : {}) }),
    /** Each of these names the revision it was made from, and is refused when that is not the latest. */
    updateAssignment: (id: string, revision: number, next: { summary: string; parts: PartInput[] }): Promise<{ revision: number }> => t.invoke('agentServer:assignment:update', { id, revision, ...next }),
    confirmAssignment: (id: string, revision: number): Promise<void> => t.invoke('agentServer:assignment:confirm', { id, revision }),
    stopAssignment: (id: string): Promise<void> => t.invoke('agentServer:assignment:stop', id),
    changePart: (id: string, part: string, act: { do: 'start' | 'cancel' } | { do: 'give'; agentId: string }): Promise<void> => t.invoke('agentServer:assignment:part', { id, part, ...act }),

    post: (threadId: string, text: string, o: { rounds?: number; mode?: 'steer' | 'queue' | 'instead' } = {}): Promise<{ seq: number }> => t.invoke('agentServer:post', { threadId, text, ...o }),
    stopTalk: (threadId: string): Promise<void> => t.invoke('agentServer:talk:stop', threadId),
    answer: (requestId: string, decision: Decision): Promise<void> => t.invoke('agentServer:answer', { requestId, decision }),
    listFiles: (threadId: string): Promise<{ dir: string; files: RoomFile[] }> => t.invoke('agentServer:files', threadId),
    readFile: (threadId: string, name: string): Promise<string> => t.invoke('agentServer:file:read', { threadId, name }),
    addFile: (threadId: string, file: { name: string; dataBase64: string }): Promise<{ name: string }> => t.invoke('agentServer:file:add', { threadId, ...file }),
    deleteFile: (threadId: string, name: string): Promise<void> => t.invoke('agentServer:file:delete', { threadId, name }),

    createGoal: (goal: GoalInput): Promise<{ id: string }> => t.invoke('agentServer:goal:create', goal),
    /** Confirms what counts as done, and starts the goal if it waited for that. */
    setCriteria: (id: string, criteria: CriterionInput[]): Promise<void> => t.invoke('agentServer:goal:criteria', { id, criteria }),
    resumeGoal: (id: string, limits?: Partial<GoalLimits>): Promise<void> => t.invoke('agentServer:goal:resume', { id, ...(limits ? { limits } : {}) }),
    setPriority: (id: string, priority: boolean): Promise<void> => t.invoke('agentServer:goal:priority', { id, priority }),
    stopGoal: (id: string): Promise<void> => t.invoke('agentServer:goal:stop', id),
    deleteGoal: (id: string): Promise<void> => t.invoke('agentServer:goal:delete', id),
    goalReport: (id: string): Promise<string> => t.invoke('agentServer:goal:report', id),
    goalFiles: (id: string): Promise<{ dir: string; files: string[] }> => t.invoke('agentServer:goal:files', id),
    goalFile: (id: string, name: string): Promise<string> => t.invoke('agentServer:goal:file', { id, name }),

    /** `id` is an agent's, or `user` for what every agent knows of the person. */
    readMemory: (id: string): Promise<string> => t.invoke('agentServer:memory:read', id),
    writeMemory: (id: string, text: string): Promise<void> => t.invoke('agentServer:memory:write', { id, text }),
    memoryVersions: (id: string): Promise<{ versions: MemoryVersion[]; stats: MemoryStat[] }> => t.invoke('agentServer:memory:versions', id),
    memoryVersion: (id: string, version: number): Promise<string> => t.invoke('agentServer:memory:version', { id, version }),
    acceptProposal: (id: string, text?: string): Promise<void> => t.invoke('agentServer:proposal:accept', { id, ...(text === undefined ? {} : { text }) }),
    rejectProposal: (id: string): Promise<void> => t.invoke('agentServer:proposal:reject', id),

    saveSchedule: (schedule: ScheduleInput): Promise<{ id: string }> => t.invoke('agentServer:schedule:save', schedule),
    enableSchedule: (id: string, enabled: boolean): Promise<void> => t.invoke('agentServer:schedule:enable', { id, enabled }),
    deleteSchedule: (id: string): Promise<void> => t.invoke('agentServer:schedule:delete', id),
    createHook: (hook: { name: string; action: TriggerAction }): Promise<{ id: string; secret: string; path: string }> => t.invoke('agentServer:hook:create', hook),
    enableHook: (id: string, enabled: boolean): Promise<void> => t.invoke('agentServer:hook:enable', { id, enabled }),
    deleteHook: (id: string): Promise<void> => t.invoke('agentServer:hook:delete', id),
    saveSettings: (settings: Partial<Omit<ServerSettings, 'limits'>> & { limits?: Partial<GoalLimits> }): Promise<void> => t.invoke('agentServer:settings', settings),

    openTerminal: (agentId: string): Promise<{ key: string }> => t.invoke('agentServer:terminal:open', agentId),
    closeTerminal: (agentId: string): Promise<void> => t.invoke('agentServer:terminal:close', agentId),

    /** For an agent's own command, with the token of the run it is in. */
    report: (report: { token: string; kind: string } & Record<string, unknown>): Promise<Record<string, unknown>> => t.invoke('agentServer:report', report),
  }
}
export type AgentServerClient = ReturnType<typeof createAgentServerClient>
