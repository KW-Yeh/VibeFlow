import path from 'node:path'
import { createAgentServer } from '../../packages/agent-server/src/server.ts'
import { makeTmpDirSync } from './tmp.mjs'

export const NOW = Date.parse('2026-03-02T04:00:00Z')
export const PROFILE = { name: '小麥', color: '#aabbcc', personality: '', temperament: { energy: 50, warmth: 50, rigor: 50 }, strengths: [], instructions: '', agentCli: 'claude' }

export async function until(check, what = 'it') {
  for (let i = 0; i < 400; i += 1) {
    const value = await check()
    if (value) return value
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error(`waited too long for ${what}`)
}

/**
 * A server over a store of its own whose CLI is `act`: called for every turn
 * with the options and what a CLI can do. What it returns is the reply, or a
 * whole TurnResult. Never answering = a turn that goes on until stopped.
 * Who answers in a room is asked of `over.route` instead, and kept in `routes`:
 * it returns names or [name, part]s, or 'start' for words that want the work handed out; without it nothing is decided, so everyone is asked.
 */
export function makeAgents(act, over = {}) {
  const dir = over.dir ?? makeTmpDirSync('vf-agents-')
  const h = { dir, now: over.now ?? NOW, turns: [], routes: [], events: [], emitted: [], ended: [] }
  const usage = { input: 10, output: 5 }
  const executor = {
    start(options, on) {
      let settle
      const done = new Promise((resolve) => { settle = resolve })
      const answers = new Map()
      const turn = { options, prompt: options.prompt, steered: [], interrupted: false, on }
      const finish = (r) => settle(typeof r === 'string' ? { outcome: 'done', text: r, usage } : { text: '', usage, ...r })
      turn.finish = finish
      if (options.schema?.properties.replies) {
        h.routes.push(turn)
        queueMicrotask(async () => {
          const who = await (over.route ? over.route(turn, h.routes.length) : null)
          const idOf = (name) => h.state().agents.find((a) => a.name === name)?.id ?? name
          if (who === 'start') finish({ outcome: 'done', structured: { replies: [], start: true } })
          else if (who !== undefined) finish({ outcome: 'done', ...(who ? { structured: { replies: who.map((w) => (Array.isArray(w) ? { id: idOf(w[0]), part: w[1] } : { id: idOf(w), part: '' })) } } : {}) })
        })
        return { done, steer: async () => false, answer: () => false, interrupt: () => { turn.interrupted = true; finish({ outcome: 'interrupted' }) } }
      }
      h.turns.push(turn)
      on({ type: 'session', id: options.sessionId ?? `session-${h.turns.length}` })
      const report = (kind, more = {}) => h.server.handlers['agentServer:report']({ token: options.env.VIBEFLOW_AGENT_RUN, kind, ...more })
      const ask = (command) => new Promise((resolve) => {
        const id = `ask-${h.turns.length}-${answers.size}`
        answers.set(id, resolve)
        on({ type: 'permission', ask: { id, tool: 'Bash', text: command, command } })
      })
      queueMicrotask(async () => {
        try {
          const result = await act(turn, { report, ask, n: h.turns.length })
          if (result !== undefined) finish(result)
        } catch (err) {
          finish({ outcome: 'error', error: err.message })
        }
      })
      return {
        done,
        async steer(id, text) {
          if (over.noSteer) return false
          turn.steered.push(text)
          on({ type: 'steered', id })
          return true
        },
        answer(id, decision) {
          answers.get(id)?.(decision)
          return answers.delete(id)
        },
        interrupt() {
          turn.interrupted = true
          finish({ outcome: 'interrupted' })
        },
      }
    },
  }
  h.server = createAgentServer({
    dir,
    now: () => h.now,
    emit: (channel, payload) => {
      h.emitted.push([channel, payload])
      if (channel === 'agentServer:event') h.events.push(payload)
    },
    executors: { claude: executor, codex: executor },
    autoMode: () => false,
    env: () => ({ PATH: process.env.PATH }),
    library: async () => null,
    cli: { node: process.execPath, args: ['cli.mjs'] },
    startedAt: async () => '1',
    endRun: async (run) => {
      h.ended.push(run.mark)
      return over.endRun ? over.endRun(run) : true
    },
    probe: over.probe ?? (async () => true),
    clock: over.clock ?? { now: () => h.now, setTimer: () => ({}), clearTimer() {} },
    ...(over.deps ?? {}),
  })
  h.call = (name, payload) => h.server.handlers[`agentServer:${name}`](payload)
  h.state = () => h.server.store.state
  h.goal = (id) => h.state().goals.find((g) => g.id === id)
  h.agent = (more = {}) => h.call('agent:save', { ...PROFILE, ...more }).id
  h.said = (threadId) => h.server.store.events(threadId).filter((e) => e.type === 'message').map((e) => `${e.from === 'agent' ? e.name : e.from}: ${e.text}`)
  h.idle = () => until(() => h.state().runs.length === 0 && h.state().jobs.length === 0, 'the queue to empty')
  h.status = (id, status) => until(() => h.goal(id)?.status === status, `the goal to be ${status}, it is ${h.goal(id)?.status}: ${h.goal(id)?.waiting?.reason}`)
  h.work = (id) => path.join(dir, 'goals', id, 'work')
  return h
}
